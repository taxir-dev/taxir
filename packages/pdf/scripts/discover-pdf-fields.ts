import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PDFArray,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFTextField,
  StandardFonts,
  decodePDFRawStream,
  rgb,
} from 'pdf-lib';

export interface DiscoveredWidget {
  readonly index: number;
  readonly fieldName: string;
  readonly fieldType: string;
  readonly pageIndex: number;
  readonly rect: readonly [number, number, number, number];
  readonly maxLength?: number;
  readonly combed?: boolean;
  readonly onValue?: string;
  readonly tooltip?: string;
}

export interface DiscoveredFieldsReport {
  readonly sourceFile: string;
  readonly sha256: string;
  readonly pageCount: number;
  readonly hadXfa: boolean;
  readonly widgetCount: number;
  readonly widgets: readonly DiscoveredWidget[];
}

export interface DiscoverPdfFieldsOptions {
  readonly sourceFile?: string;
  readonly includeDebugPdf?: boolean;
}

export interface DiscoverPdfFieldsResult {
  readonly report: DiscoveredFieldsReport;
  readonly debugPdfBytes?: Uint8Array;
}

interface XfaFieldMetadata {
  readonly somPath: string;
  readonly tooltip: string;
}

interface RawWidgetRecord {
  readonly fieldName: string;
  readonly fieldType: string;
  readonly pageIndex: number;
  readonly rect: readonly [number, number, number, number];
  readonly maxLength?: number;
  readonly combed?: boolean;
  readonly onValue?: string;
  readonly tooltip?: string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function extractXfaTemplateXml(acroForm: PDFDict | undefined): string {
  if (!acroForm) return '';
  const xfa = acroForm.lookup(PDFName.of('XFA'));
  if (!xfa) return '';

  if (xfa instanceof PDFRawStream) {
    return Buffer.from(decodePDFRawStream(xfa).decode()).toString('utf8');
  }

  if (xfa instanceof PDFArray) {
    for (let i = 0; i + 1 < xfa.size(); i += 2) {
      const keyObj = xfa.lookup(i);
      const key =
        keyObj && 'decodeText' in keyObj && typeof keyObj.decodeText === 'function'
          ? keyObj.decodeText()
          : '';
      if (key === 'template') {
        const stream = xfa.lookup(i + 1);
        if (stream instanceof PDFRawStream) {
          return Buffer.from(decodePDFRawStream(stream).decode()).toString('utf8');
        }
      }
    }
  }

  return '';
}

function parseXfaFieldTooltips(templateXml: string): Map<string, XfaFieldMetadata> {
  const result = new Map<string, XfaFieldMetadata>();
  if (!templateXml) return result;

  const stack: Array<{ readonly tag: string; readonly seg: string | null }> = [];
  const countsStack: Array<Map<string, number>> = [new Map()];
  const tagRe = /<(\/?)(subform|exclGroup|field)\b([^>]*?)(\/?)>/g;

  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(templateXml)) !== null) {
    const isClose = match[1] === '/';
    const tag = match[2];
    const attrs = match[3] ?? '';
    const isSelfClose = match[4] === '/';

    if (!isClose) {
      const nameMatch = attrs.match(/\bname="([^"]+)"/);
      const name = nameMatch ? nameMatch[1] : null;
      const parentCounts = countsStack[countsStack.length - 1];
      let seg: string | null = null;
      if (name && parentCounts) {
        const idx = parentCounts.get(name) ?? 0;
        parentCounts.set(name, idx + 1);
        seg = `${name}[${idx}]`;
      }

      if (tag === 'field') {
        const endIdx = templateXml.indexOf('</field', tagRe.lastIndex);
        const body = endIdx !== -1 ? templateXml.slice(tagRe.lastIndex, endIdx) : '';
        const tip = (body.match(/<toolTip\b[^>]*>([\s\S]*?)<\/toolTip\s*>/)?.[1] ?? '')
          .replace(/\s+/g, ' ')
          .trim();
        const speak = (body.match(/<speak\b[^>]*>([\s\S]*?)<\/speak\s*>/)?.[1] ?? '')
          .replace(/\s+/g, ' ')
          .trim();
        const cap = (
          body.match(/<caption\b[^>]*>[\s\S]*?<text\b[^>]*>([\s\S]*?)<\/text\s*>/)?.[1] ?? ''
        )
          .replace(/\s+/g, ' ')
          .trim();

        const somPath = [...stack.filter((x) => x.seg !== null).map((x) => x.seg), seg]
          .filter((x): x is string => x !== null)
          .join('.');
        const tooltip = tip || speak || cap;
        if (somPath && tooltip) {
          result.set(somPath, { somPath, tooltip });
        }
        if (!isSelfClose) {
          stack.push({ tag, seg });
          countsStack.push(new Map());
        }
      } else if (!isSelfClose) {
        stack.push({ tag, seg });
        countsStack.push(new Map());
      }
    } else if (stack.length > 0) {
      stack.pop();
      countsStack.pop();
    }
  }

  return result;
}

function compareWidgetsTopToBottomLeftToRight(a: RawWidgetRecord, b: RawWidgetRecord): number {
  if (a.pageIndex !== b.pageIndex) {
    return a.pageIndex - b.pageIndex;
  }
  const aTop = a.rect[1] + a.rect[3];
  const bTop = b.rect[1] + b.rect[3];
  const aBand = Math.round(aTop / 4);
  const bBand = Math.round(bTop / 4);
  if (aBand !== bBand) {
    return bBand - aBand;
  }
  if (a.rect[0] !== b.rect[0]) {
    return a.rect[0] - b.rect[0];
  }
  if (aTop !== bTop) {
    return bTop - aTop;
  }
  return a.fieldName < b.fieldName ? -1 : a.fieldName > b.fieldName ? 1 : 0;
}

export async function discoverPdfFields(
  pdfBytes: Uint8Array,
  options: DiscoverPdfFieldsOptions = {},
): Promise<DiscoverPdfFieldsResult> {
  const sha256 = createHash('sha256').update(pdfBytes).digest('hex');
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });

  const acroForm = pdfDoc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  const hadXfa = Boolean(acroForm?.has(PDFName.of('XFA')));
  const xfaTooltips = hadXfa
    ? parseXfaFieldTooltips(extractXfaTemplateXml(acroForm))
    : new Map<string, XfaFieldMetadata>();

  if (acroForm && hadXfa) {
    acroForm.delete(PDFName.of('XFA'));
  }

  const form = pdfDoc.getForm();
  if (form.hasXFA()) {
    form.deleteXFA();
  }

  const pages = pdfDoc.getPages();
  const pageRefMap = new Map(pages.map((page, index) => [page.ref.toString(), index]));

  const rawRecords: RawWidgetRecord[] = [];
  for (const field of form.getFields()) {
    const fieldName = field.getName();
    const fieldType = field.constructor.name;
    const widgets = field.acroField.getWidgets();

    let maxLength: number | undefined;
    let combed: boolean | undefined;
    if (field instanceof PDFTextField) {
      const ml = field.getMaxLength();
      if (ml !== undefined) maxLength = ml;
      if (field.isCombed()) combed = true;
    }

    let onValue: string | undefined;
    if (field instanceof PDFCheckBox) {
      const rawOn = field.acroField.getOnValue();
      if (rawOn) {
        onValue = rawOn.decodeText();
      }
    }

    const tooltip = xfaTooltips.get(fieldName)?.tooltip;

    for (const widget of widgets) {
      const rect = widget.getRectangle();
      const pageRef = widget.P();
      let pageIndex = pageRef ? (pageRefMap.get(pageRef.toString()) ?? -1) : -1;

      if (pageIndex === -1) {
        for (let pi = 0; pi < pages.length; pi += 1) {
          const annots = pages[pi]?.node.Annots();
          if (!annots) continue;
          for (let ai = 0; ai < annots.size(); ai += 1) {
            if (pdfDoc.context.lookup(annots.get(ai)) === widget.dict) {
              pageIndex = pi;
              break;
            }
          }
          if (pageIndex !== -1) break;
        }
      }

      const record: RawWidgetRecord = {
        fieldName,
        fieldType,
        pageIndex,
        rect: [round2(rect.x), round2(rect.y), round2(rect.width), round2(rect.height)],
        ...(maxLength !== undefined ? { maxLength } : {}),
        ...(combed !== undefined ? { combed } : {}),
        ...(onValue !== undefined ? { onValue } : {}),
        ...(tooltip !== undefined ? { tooltip } : {}),
      };
      rawRecords.push(record);
    }
  }

  rawRecords.sort(compareWidgetsTopToBottomLeftToRight);

  const widgets: DiscoveredWidget[] = rawRecords.map((record, index) => ({
    index,
    ...record,
  }));

  let debugPdfBytes: Uint8Array | undefined;
  if (options.includeDebugPdf) {
    const labelFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    for (const w of widgets) {
      if (w.pageIndex < 0 || w.pageIndex >= pages.length) continue;
      const page = pages[w.pageIndex];
      if (!page) continue;
      const [x, y, width, height] = w.rect;
      page.drawRectangle({
        x,
        y,
        width,
        height,
        borderColor: rgb(0.85, 0.1, 0.1),
        borderWidth: 0.6,
        opacity: 0.08,
        color: rgb(0.95, 0.2, 0.2),
      });
      const tag = `[#${w.index}]`;
      const fontSize = Math.min(7, Math.max(4.5, height * 0.65));
      page.drawText(tag, {
        x: x + 1,
        y: y + Math.max(1, (height - fontSize) / 2),
        size: fontSize,
        font: labelFont,
        color: rgb(0.8, 0.05, 0.05),
      });
    }
    form.updateFieldAppearances(labelFont);
    form.flatten({ updateFieldAppearances: false });
    debugPdfBytes = await pdfDoc.save();
  }

  return {
    report: {
      sourceFile: options.sourceFile ?? 'unknown.pdf',
      sha256,
      pageCount: pages.length,
      hadXfa,
      widgetCount: widgets.length,
      widgets,
    },
    ...(debugPdfBytes !== undefined ? { debugPdfBytes } : {}),
  };
}

function parseCliArgs(argv: readonly string[]): {
  inputPath: string;
  outJsonPath: string;
  debugPdfPath?: string;
} {
  const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  let inputPath = join(pkgRoot, 'assets/irs/2025/f1040.pdf');
  let outJsonPath = '';
  let debugPdfPath: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--input' && next) {
      inputPath = resolve(next);
      i += 1;
    } else if (arg === '--out-json' && next) {
      outJsonPath = resolve(next);
      i += 1;
    } else if (arg === '--debug-pdf' && next) {
      debugPdfPath = resolve(next);
      i += 1;
    }
  }

  if (!outJsonPath) {
    const stem = basename(inputPath, extname(inputPath));
    outJsonPath = join(dirname(inputPath), `${stem}.fields.discovered.json`);
  }

  return {
    inputPath,
    outJsonPath,
    ...(debugPdfPath ? { debugPdfPath } : {}),
  };
}

async function runCli(): Promise<void> {
  const { inputPath, outJsonPath, debugPdfPath } = parseCliArgs(process.argv.slice(2));
  const pdfBytes = new Uint8Array(await readFile(inputPath));
  const { report, debugPdfBytes } = await discoverPdfFields(pdfBytes, {
    sourceFile: basename(inputPath),
    includeDebugPdf: Boolean(debugPdfPath),
  });

  await mkdir(dirname(outJsonPath), { recursive: true });
  await writeFile(outJsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(
    `Discovered ${report.widgetCount} widgets across ${report.pageCount} pages (hadXfa=${report.hadXfa}) -> ${outJsonPath}`,
  );

  if (debugPdfPath && debugPdfBytes) {
    await mkdir(dirname(debugPdfPath), { recursive: true });
    await writeFile(debugPdfPath, debugPdfBytes);
    console.log(`Wrote annotated debug PDF -> ${debugPdfPath}`);
  }
}

const isCliEntry =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isCliEntry) {
  await runCli();
}
