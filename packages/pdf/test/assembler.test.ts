import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DRAFT_WATERMARK_TEXT,
  type OverflowTableSpec,
  PdfAssembler,
  hasRawXfa,
  renderForm1040Pdf,
  renderOverflowStatements,
} from '../src/index.js';
import { extractPageTextTokens } from './pdf-text-helper.js';

function makeForm8949OverflowSpec(rowCount: number): OverflowTableSpec {
  const rows: string[][] = [];
  for (let i = 1; i <= rowCount; i += 1) {
    rows.push([
      `LOT-${String(i).padStart(3, '0')} (${i} shs EQUITY)`,
      '2025-01-15',
      '2025-11-20',
      '1,250',
      '1,000',
      '250',
    ]);
  }
  return {
    formTitle: 'Form 8949',
    taxYear: 2025,
    subtitle: 'Part I — Short-Term Transactions (Exception 2 Summary Statement)',
    columns: [
      { header: '(a) Description of property', widthRatio: 0.34, align: 'left' },
      { header: '(b) Date acquired', widthRatio: 0.14, align: 'center' },
      { header: '(c) Date sold', widthRatio: 0.14, align: 'center' },
      { header: '(d) Proceeds', widthRatio: 0.13, align: 'right' },
      { header: '(e) Cost basis', widthRatio: 0.13, align: 'right' },
      { header: '(h) Gain/(loss)', widthRatio: 0.12, align: 'right' },
    ],
    rows,
    totalsRow: ['Totals', '', '', '106,250', '85,000', '21,250'],
    footnotes: [
      'Exception 2 summary reporting: individual lots summarized on Form 8949 with adjustment code M.',
    ],
  };
}

describe('PdfAssembler & paginated vector overflow statements', () => {
  it('renders paginated continuation statements with Form 1040 headers and Statement 1 of N', async () => {
    const spec = makeForm8949OverflowSpec(85);
    const statementBytes = await renderOverflowStatements([spec], {
      mode: 'draft_watermarked',
    });

    const doc = await PDFDocument.load(statementBytes);
    const totalPages = doc.getPageCount();
    expect(totalPages).toBeGreaterThanOrEqual(2);

    for (let i = 0; i < totalPages; i += 1) {
      const tokens = await extractPageTextTokens(statementBytes, i);
      expect(tokens).toContain('Form 1040 — Supporting Statement: Form 8949');
      expect(tokens).toContain(`Statement ${i + 1} of ${totalPages}`);
      expect(tokens).toContain(DEFAULT_DRAFT_WATERMARK_TEXT);
    }

    const firstPageTokens = await extractPageTextTokens(statementBytes, 0);
    const lastPageTokens = await extractPageTextTokens(statementBytes, totalPages - 1);
    expect(firstPageTokens.some((t) => t.startsWith('LOT-001'))).toBe(true);
    expect(lastPageTokens.some((t) => t.startsWith('LOT-085'))).toBe(true);
    expect(lastPageTokens).toContain('Totals');
    expect(lastPageTokens).toContain('21,250');
  });

  it('omits watermark on clean_flattened overflow statements', async () => {
    const statementBytes = await renderOverflowStatements([makeForm8949OverflowSpec(12)], {
      mode: 'clean_flattened',
    });
    const doc = await PDFDocument.load(statementBytes);
    expect(doc.getPageCount()).toBe(1);

    const tokens = await extractPageTextTokens(statementBytes, 0);
    expect(tokens).toContain('Statement 1 of 1');
    expect(tokens).not.toContain(DEFAULT_DRAFT_WATERMARK_TEXT);
  });

  it('assembles primary Form 1040 with multi-page overflow statements in attachment order', async () => {
    const f1040 = await renderForm1040Pdf(
      {
        filingStatus: 'SINGLE',
        line1aWages: 120000,
        line1zTotalWages: 120000,
        line7aCapitalGainOrLoss: 21250,
        line9TotalIncome: 141250,
        line11aAdjustedGrossIncome: 141250,
        line12eDeductions: 16100,
        line15TaxableIncome: 125150,
        line16Tax: 22800,
        line24TotalTax: 22800,
        line25aWithheldW2: 24000,
        line25dTotalWithheld: 24000,
        line33TotalPayments: 24000,
        line34Overpaid: 1200,
        line35aRefunded: 1200,
        overflowStatements: [makeForm8949OverflowSpec(85)],
      },
      { mode: 'draft_watermarked' },
    );

    const extraScheduleB: OverflowTableSpec = {
      formTitle: 'Schedule B',
      taxYear: 2025,
      subtitle: 'Part I — Interest Income Continuation',
      columns: [
        { header: 'Payer Ref', widthRatio: 0.7, align: 'left' },
        { header: 'Amount', widthRatio: 0.3, align: 'right' },
      ],
      rows: [
        ['payer_1', '1,200'],
        ['payer_2', '850'],
      ],
      totalsRow: ['Total Interest', '2,050'],
    };

    const schBMockPrimary = new Uint8Array(await (await PDFDocument.create()).save());
    const assembler = new PdfAssembler()
      .addForm('schedule_b_overflow', schBMockPrimary, [extraScheduleB], 20)
      .addForm('f1040', f1040.primaryPdfBytes, f1040.overflowStatements, 1);

    const assembled = await assembler.assemble({ mode: 'draft_watermarked' });
    expect(assembled.includedFormIds).toEqual(['f1040', 'schedule_b_overflow']);
    expect(assembled.statementPageCount).toBeGreaterThanOrEqual(3);
    expect(assembled.pageCount).toBe(2 + 1 + assembled.statementPageCount);

    const assembledDoc = await PDFDocument.load(assembled.pdfBytes);
    expect(assembledDoc.getPageCount()).toBe(assembled.pageCount);
    expect(hasRawXfa(assembledDoc)).toBe(false);
    expect(assembledDoc.getForm().getFields()).toHaveLength(0);
  });
});
