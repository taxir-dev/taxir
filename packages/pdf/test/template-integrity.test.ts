import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { discoverPdfFields, type DiscoveredFieldsReport } from '../scripts/discover-pdf-fields.js';
import {
  ALL_F1040_2025_MAPPED_FIELDS,
  F1040_2025_TEMPLATE_META,
  hasRawXfa,
  loadPinnedForm1040Manifest2025,
  loadPinnedForm1040Template2025,
  loadXfaSafePdf,
  verifyTemplateSha256,
} from '../src/index.js';

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('IRS TY 2025 f1040.pdf template pinning & discovery integrity', () => {
  it('verifies pinned f1040.pdf SHA-256 against manifest.json and template metadata', async () => {
    const [pdfBytes, manifest] = await Promise.all([
      loadPinnedForm1040Template2025(),
      loadPinnedForm1040Manifest2025(),
    ]);

    const entry = manifest.templates['f1040'];
    expect(entry).toBeDefined();
    expect(manifest.taxYear).toBe(2025);
    expect(entry?.taxYear).toBe(2025);
    expect(entry?.byteLength).toBe(pdfBytes.byteLength);
    expect(entry?.sha256).toBe(F1040_2025_TEMPLATE_META.sha256);

    const actualSha = verifyTemplateSha256(pdfBytes, F1040_2025_TEMPLATE_META.sha256);
    expect(actualSha).toBe(entry?.sha256);

    const rawDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    expect(rawDoc.getTitle()).toContain('2025 Form 1040');
    expect(rawDoc.getPageCount()).toBe(2);
    expect(hasRawXfa(rawDoc)).toBe(true);
  });

  it('matches committed f1040.fields.discovered.json and generates an annotated debug PDF', async () => {
    const pdfBytes = await loadPinnedForm1040Template2025();
    const committedJson = JSON.parse(
      await readFile(join(PKG_ROOT, 'assets/irs/2025/f1040.fields.discovered.json'), 'utf8'),
    ) as DiscoveredFieldsReport;

    const { report, debugPdfBytes } = await discoverPdfFields(pdfBytes, {
      sourceFile: 'f1040.pdf',
      includeDebugPdf: true,
    });

    expect(report).toEqual(committedJson);
    expect(report.hadXfa).toBe(true);
    expect(report.pageCount).toBe(2);
    expect(report.widgetCount).toBe(F1040_2025_TEMPLATE_META.fieldCount);

    expect(debugPdfBytes).toBeDefined();
    const debugDoc = await PDFDocument.load(debugPdfBytes!, { ignoreEncryption: true });
    expect(debugDoc.getPageCount()).toBe(2);
    expect(hasRawXfa(debugDoc)).toBe(false);
    expect(debugDoc.getForm().getFields()).toHaveLength(0);
  });

  it('confirms 100% of mapped Tier 0 widgets exist in f1040.pdf with expected field types', async () => {
    const pdfBytes = await loadPinnedForm1040Template2025();
    const committedJson = JSON.parse(
      await readFile(join(PKG_ROOT, 'assets/irs/2025/f1040.fields.discovered.json'), 'utf8'),
    ) as DiscoveredFieldsReport;
    const discoveredByName = new Map(committedJson.widgets.map((w) => [w.fieldName, w]));

    const { form } = await loadXfaSafePdf(pdfBytes);

    const seenKeys = new Set<string>();
    for (const mapped of ALL_F1040_2025_MAPPED_FIELDS) {
      expect(seenKeys.has(mapped.key)).toBe(false);
      seenKeys.add(mapped.key);

      const discovered = discoveredByName.get(mapped.fieldName);
      expect(discovered, `Missing discovered widget for ${mapped.key}`).toBeDefined();
      expect(discovered?.fieldType).toBe(mapped.expectedType);

      const field = form.getField(mapped.fieldName);
      expect(field.constructor.name).toBe(mapped.expectedType);
    }
  });
});
