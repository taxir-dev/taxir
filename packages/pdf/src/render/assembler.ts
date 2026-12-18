import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from 'pdf-lib';
import type { PdfRenderMode } from './slot-overlay.js';
import { applyDraftWatermark } from './watermark.js';

export interface OverflowTableColumn {
  readonly header: string;
  readonly widthRatio: number;
  readonly align?: 'left' | 'right' | 'center';
}

export interface OverflowTableSpec {
  readonly formTitle: string;
  readonly taxYear?: number;
  readonly subtitle?: string;
  readonly columns: readonly OverflowTableColumn[];
  readonly rows: readonly (readonly string[])[];
  readonly totalsRow?: readonly string[];
  readonly footnotes?: readonly string[];
}

export interface OverflowRenderOptions {
  readonly mode?: PdfRenderMode;
  readonly watermarkText?: string;
}

export interface RenderedFormPart {
  readonly formId: string;
  readonly attachmentOrder?: number;
  readonly primaryPdfBytes: Uint8Array;
  readonly overflowStatements?: readonly OverflowTableSpec[];
}

export interface AssembledPdfResult {
  readonly pdfBytes: Uint8Array;
  readonly pageCount: number;
  readonly statementPageCount: number;
  readonly includedFormIds: readonly string[];
}

const LETTER_WIDTH = 612;
const LETTER_HEIGHT = 792;
const MARGIN_X = 36;
const MARGIN_TOP = 36;
const MARGIN_BOTTOM = 40;
const USABLE_WIDTH = LETTER_WIDTH - 2 * MARGIN_X;
const HEADER_HEIGHT = 44;
const TABLE_HEADER_HEIGHT = 20;
const ROW_HEIGHT = 16;
const TOTALS_ROW_HEIGHT = 18;
const FOOTER_RESERVE = 24;
const CELL_PAD_X = 4;

interface PreparedColumn {
  readonly header: string;
  readonly widthPt: number;
  readonly xPt: number;
  readonly align: 'left' | 'right' | 'center';
}

interface StatementPagePlan {
  readonly spec: OverflowTableSpec;
  readonly columns: readonly PreparedColumn[];
  readonly rows: readonly (readonly string[])[];
  readonly includeTotals: boolean;
  readonly includeFootnotes: boolean;
  readonly isContinuation: boolean;
}

function prepareColumns(columns: readonly OverflowTableColumn[]): PreparedColumn[] {
  if (columns.length === 0) {
    throw new RangeError('OverflowTableSpec must declare at least one column');
  }
  const totalRatio = columns.reduce((acc, col) => acc + col.widthRatio, 0);
  if (!(totalRatio > 0)) {
    throw new RangeError('OverflowTableSpec column widthRatios must sum to a positive number');
  }

  let cursorX = MARGIN_X;
  return columns.map((col, idx) => {
    const isLast = idx === columns.length - 1;
    const widthPt = isLast
      ? MARGIN_X + USABLE_WIDTH - cursorX
      : (col.widthRatio / totalRatio) * USABLE_WIDTH;
    const prepared: PreparedColumn = {
      header: col.header,
      widthPt,
      xPt: cursorX,
      align: col.align ?? 'left',
    };
    cursorX += widthPt;
    return prepared;
  });
}

function fitTextToWidth(text: string, font: PDFFont, fontSize: number, maxWidth: number): string {
  if (maxWidth <= 0) return '';
  if (font.widthOfTextAtSize(text, fontSize) <= maxWidth) {
    return text;
  }

  const ellipsis = '...';
  if (font.widthOfTextAtSize(ellipsis, fontSize) > maxWidth) {
    return '';
  }

  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = `${text.slice(0, mid)}${ellipsis}`;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return `${text.slice(0, lo)}${ellipsis}`;
}

function drawAlignedCellText(
  page: PDFPage,
  rawText: string,
  col: PreparedColumn,
  baselineY: number,
  font: PDFFont,
  fontSize: number,
  color = rgb(0.1, 0.1, 0.1),
): void {
  const maxWidth = Math.max(0, col.widthPt - 2 * CELL_PAD_X);
  const text = fitTextToWidth(rawText, font, fontSize, maxWidth);
  if (!text) return;

  const textWidth = font.widthOfTextAtSize(text, fontSize);
  let x = col.xPt + CELL_PAD_X;
  if (col.align === 'right') {
    x = col.xPt + col.widthPt - CELL_PAD_X - textWidth;
  } else if (col.align === 'center') {
    x = col.xPt + (col.widthPt - textWidth) / 2;
  }

  page.drawText(text, {
    x,
    y: baselineY,
    size: fontSize,
    font,
    color,
  });
}

function planStatementPages(specs: readonly OverflowTableSpec[]): StatementPagePlan[] {
  const plans: StatementPagePlan[] = [];

  for (const spec of specs) {
    const columns = prepareColumns(spec.columns);
    const bodyTop = LETTER_HEIGHT - MARGIN_TOP - HEADER_HEIGHT - TABLE_HEADER_HEIGHT;
    const bodyBottom = MARGIN_BOTTOM + FOOTER_RESERVE;
    const footnoteReserve =
      spec.footnotes && spec.footnotes.length > 0 ? spec.footnotes.length * 12 + 10 : 0;
    const totalsReserve = spec.totalsRow ? TOTALS_ROW_HEIGHT + 4 : 0;

    const maxRowsRegularPage = Math.max(1, Math.floor((bodyTop - bodyBottom) / ROW_HEIGHT));
    const maxRowsFinalPage = Math.max(
      1,
      Math.floor((bodyTop - bodyBottom - totalsReserve - footnoteReserve) / ROW_HEIGHT),
    );

    if (spec.rows.length === 0) {
      plans.push({
        spec,
        columns,
        rows: [],
        includeTotals: Boolean(spec.totalsRow),
        includeFootnotes: Boolean(spec.footnotes && spec.footnotes.length > 0),
        isContinuation: false,
      });
      continue;
    }

    let offset = 0;
    let pageNumberWithinSpec = 0;
    while (offset < spec.rows.length) {
      const remaining = spec.rows.length - offset;
      const isLastChunk = remaining <= maxRowsFinalPage;
      const take = isLastChunk ? remaining : Math.min(remaining, maxRowsRegularPage);
      const chunk = spec.rows.slice(offset, offset + take);
      const isFinalPage = offset + take >= spec.rows.length && isLastChunk;

      plans.push({
        spec,
        columns,
        rows: chunk,
        includeTotals: isFinalPage && Boolean(spec.totalsRow),
        includeFootnotes: isFinalPage && Boolean(spec.footnotes && spec.footnotes.length > 0),
        isContinuation: pageNumberWithinSpec > 0,
      });

      offset += take;
      pageNumberWithinSpec += 1;
    }

    // If the final row chunk exactly filled a regular page without leaving room for totals/footnotes,
    // emit a trailing summary page for totals/footnotes.
    const lastPlan = plans[plans.length - 1];
    if (
      lastPlan &&
      ((spec.totalsRow && !lastPlan.includeTotals) ||
        (spec.footnotes && spec.footnotes.length > 0 && !lastPlan.includeFootnotes))
    ) {
      plans.push({
        spec,
        columns,
        rows: [],
        includeTotals: Boolean(spec.totalsRow),
        includeFootnotes: Boolean(spec.footnotes && spec.footnotes.length > 0),
        isContinuation: true,
      });
    }
  }

  return plans;
}

/**
 * Generates paginated, vector-drawn supporting continuation statement PDFs
 * (`"Form 1040 — Supporting Statement: <Form>"`, `"Statement 1 of N"`).
 */
export async function renderOverflowStatements(
  specs: readonly OverflowTableSpec[],
  options: OverflowRenderOptions = {},
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  if (specs.length === 0) {
    return pdfDoc.save();
  }

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const plans = planStatementPages(specs);
  const totalStatements = plans.length;

  plans.forEach((plan, pageIdx) => {
    const page = pdfDoc.addPage([LETTER_WIDTH, LETTER_HEIGHT]);
    const statementLabel = `Statement ${pageIdx + 1} of ${totalStatements}`;
    const headerTitle = `Form 1040 — Supporting Statement: ${plan.spec.formTitle}`;

    const topY = LETTER_HEIGHT - MARGIN_TOP;
    page.drawText(headerTitle, {
      x: MARGIN_X,
      y: topY - 12,
      size: 11,
      font: fontBold,
      color: rgb(0.08, 0.08, 0.08),
    });

    const labelWidth = fontBold.widthOfTextAtSize(statementLabel, 9.5);
    page.drawText(statementLabel, {
      x: MARGIN_X + USABLE_WIDTH - labelWidth,
      y: topY - 12,
      size: 9.5,
      font: fontBold,
      color: rgb(0.25, 0.25, 0.25),
    });

    const subParts: string[] = [];
    if (plan.spec.taxYear !== undefined) {
      subParts.push(`Tax Year ${plan.spec.taxYear}`);
    }
    if (plan.spec.subtitle) {
      subParts.push(plan.spec.subtitle);
    }
    if (plan.isContinuation) {
      subParts.push('(Continued)');
    }
    if (subParts.length > 0) {
      page.drawText(subParts.join(' • '), {
        x: MARGIN_X,
        y: topY - 27,
        size: 8.5,
        font: fontRegular,
        color: rgb(0.32, 0.32, 0.32),
      });
    }

    page.drawLine({
      start: { x: MARGIN_X, y: topY - HEADER_HEIGHT + 8 },
      end: { x: MARGIN_X + USABLE_WIDTH, y: topY - HEADER_HEIGHT + 8 },
      thickness: 1,
      color: rgb(0.18, 0.18, 0.18),
    });

    // Table column header bar
    const tableHeaderTop = topY - HEADER_HEIGHT;
    const tableHeaderBottom = tableHeaderTop - TABLE_HEADER_HEIGHT;
    page.drawRectangle({
      x: MARGIN_X,
      y: tableHeaderBottom,
      width: USABLE_WIDTH,
      height: TABLE_HEADER_HEIGHT,
      color: rgb(0.92, 0.93, 0.95),
      borderColor: rgb(0.45, 0.45, 0.45),
      borderWidth: 0.6,
    });

    for (const col of plan.columns) {
      drawAlignedCellText(
        page,
        col.header,
        col,
        tableHeaderBottom + 6,
        fontBold,
        8.5,
        rgb(0.1, 0.1, 0.1),
      );
    }

    // Table data rows
    let cursorY = tableHeaderBottom;
    plan.rows.forEach((row, rowIndex) => {
      const rowBottom = cursorY - ROW_HEIGHT;
      if (rowIndex % 2 === 1) {
        page.drawRectangle({
          x: MARGIN_X,
          y: rowBottom,
          width: USABLE_WIDTH,
          height: ROW_HEIGHT,
          color: rgb(0.975, 0.975, 0.985),
        });
      }
      page.drawLine({
        start: { x: MARGIN_X, y: rowBottom },
        end: { x: MARGIN_X + USABLE_WIDTH, y: rowBottom },
        thickness: 0.35,
        color: rgb(0.84, 0.84, 0.86),
      });

      plan.columns.forEach((col, colIndex) => {
        const cellText = row[colIndex] ?? '';
        drawAlignedCellText(page, cellText, col, rowBottom + 4.5, fontRegular, 8);
      });

      cursorY = rowBottom;
    });

    // Totals row
    if (plan.includeTotals && plan.spec.totalsRow) {
      const totalsBottom = cursorY - TOTALS_ROW_HEIGHT;
      page.drawRectangle({
        x: MARGIN_X,
        y: totalsBottom,
        width: USABLE_WIDTH,
        height: TOTALS_ROW_HEIGHT,
        color: rgb(0.93, 0.94, 0.96),
      });
      page.drawLine({
        start: { x: MARGIN_X, y: cursorY },
        end: { x: MARGIN_X + USABLE_WIDTH, y: cursorY },
        thickness: 0.9,
        color: rgb(0.2, 0.2, 0.2),
      });
      page.drawLine({
        start: { x: MARGIN_X, y: totalsBottom },
        end: { x: MARGIN_X + USABLE_WIDTH, y: totalsBottom },
        thickness: 0.9,
        color: rgb(0.2, 0.2, 0.2),
      });

      plan.columns.forEach((col, colIndex) => {
        const cellText = plan.spec.totalsRow?.[colIndex] ?? '';
        drawAlignedCellText(page, cellText, col, totalsBottom + 5, fontBold, 8.5);
      });
      cursorY = totalsBottom;
    }

    // Footnotes
    if (plan.includeFootnotes && plan.spec.footnotes && plan.spec.footnotes.length > 0) {
      let noteY = cursorY - 14;
      for (const note of plan.spec.footnotes) {
        const fittedNote = fitTextToWidth(note, fontRegular, 7.5, USABLE_WIDTH);
        page.drawText(fittedNote, {
          x: MARGIN_X,
          y: noteY,
          size: 7.5,
          font: fontRegular,
          color: rgb(0.3, 0.3, 0.3),
        });
        noteY -= 12;
      }
    }

    // Page footer
    page.drawText(statementLabel, {
      x: MARGIN_X + USABLE_WIDTH - fontRegular.widthOfTextAtSize(statementLabel, 8),
      y: MARGIN_BOTTOM - 16,
      size: 8,
      font: fontRegular,
      color: rgb(0.35, 0.35, 0.35),
    });
  });

  if (options.mode === 'draft_watermarked') {
    await applyDraftWatermark(pdfDoc, { text: options.watermarkText });
  }

  return pdfDoc.save();
}

/**
 * Combines primary IRS form PDFs and overflow continuation statements in deterministic
 * attachment order into a single assembled PDF package.
 */
export class PdfAssembler {
  private readonly parts: RenderedFormPart[] = [];

  addPart(part: RenderedFormPart): this {
    this.parts.push(part);
    return this;
  }

  addForm(
    formId: string,
    primaryPdfBytes: Uint8Array,
    overflowStatements?: readonly OverflowTableSpec[],
    attachmentOrder?: number,
  ): this {
    this.parts.push({
      formId,
      primaryPdfBytes,
      ...(attachmentOrder !== undefined ? { attachmentOrder } : {}),
      ...(overflowStatements !== undefined ? { overflowStatements } : {}),
    });
    return this;
  }

  getParts(): readonly RenderedFormPart[] {
    return this.parts;
  }

  async assemble(options: OverflowRenderOptions = {}): Promise<AssembledPdfResult> {
    const ordered = this.parts
      .map((part, originalIndex) => ({ part, originalIndex }))
      .sort((a, b) => {
        const orderA = a.part.attachmentOrder ?? Number.MAX_SAFE_INTEGER;
        const orderB = b.part.attachmentOrder ?? Number.MAX_SAFE_INTEGER;
        if (orderA !== orderB) return orderA - orderB;
        return a.originalIndex - b.originalIndex;
      })
      .map((entry) => entry.part);

    const outDoc = await PDFDocument.create();
    const allOverflowStatements: OverflowTableSpec[] = [];
    const includedFormIds: string[] = [];

    for (const part of ordered) {
      includedFormIds.push(part.formId);
      const srcDoc = await PDFDocument.load(part.primaryPdfBytes, { ignoreEncryption: true });
      const copiedPages = await outDoc.copyPages(srcDoc, srcDoc.getPageIndices());
      for (const copiedPage of copiedPages) {
        outDoc.addPage(copiedPage);
      }
      if (part.overflowStatements && part.overflowStatements.length > 0) {
        allOverflowStatements.push(...part.overflowStatements);
      }
    }

    let statementPageCount = 0;
    if (allOverflowStatements.length > 0) {
      const statementPdfBytes = await renderOverflowStatements(allOverflowStatements, options);
      const statementDoc = await PDFDocument.load(statementPdfBytes);
      statementPageCount = statementDoc.getPageCount();
      const copiedStatementPages = await outDoc.copyPages(
        statementDoc,
        statementDoc.getPageIndices(),
      );
      for (const statementPage of copiedStatementPages) {
        outDoc.addPage(statementPage);
      }
    }

    const pdfBytes = await outDoc.save();
    return {
      pdfBytes,
      pageCount: outDoc.getPageCount(),
      statementPageCount,
      includedFormIds,
    };
  }
}
