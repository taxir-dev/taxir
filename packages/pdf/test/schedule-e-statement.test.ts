import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  cents,
  rentalRef,
  type ScheduleERentalProperty,
} from '@taxir/core';
import { renderForm1040Pdf } from '../src/forms/f1040.js';
import {
  SCHEDULE_E_DIRECT_PROPERTY_LIMIT,
  SCHEDULE_E_OVERFLOW_STATEMENT_FILENAME,
  buildScheduleEOverflowSpecs,
  renderScheduleEStatementPdf,
} from '../src/forms/schedule-e-statement.js';
import { DEFAULT_DRAFT_WATERMARK_TEXT } from '../src/render/watermark.js';
import { hasRawXfa } from '../src/render/xfa-safe.js';
import { extractPageTextTokens } from './pdf-text-helper.js';

function makeProperties(count: number): ScheduleERentalProperty[] {
  return TaxIRReturnInputSchema.parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: {
      scheduleERentals: Array.from({ length: count }, (_, idx) => ({
        rental_ref: rentalRef(`prop_${String(idx + 1).padStart(2, '0')}`),
        owner: idx % 2 === 0 ? 'TAXPAYER' : 'SPOUSE',
        propertyType: idx === 3 ? 'MULTI_FAMILY' : 'SINGLE_FAMILY',
        fairRentalDays: 365,
        personalUseDays: 0,
        rentsReceivedCents: cents((idx + 1) * 1_000_000), // $10k, $20k, $30k, $40k, $50k...
        taxesCents: cents(200_000),
        repairsCents: cents(150_000),
        priorYearContinuingDepreciationCents: cents(300_000), // $6,500 expenses each
      })),
    },
  }).income.scheduleERentals;
}

describe('Schedule E Part I overflow PDF statement (> 3 properties)', () => {
  it('enforces SCHEDULE_E_DIRECT_PROPERTY_LIMIT = 3 threshold (0 pages at <= 3, overflow pages > 3)', async () => {
    expect(SCHEDULE_E_DIRECT_PROPERTY_LIMIT).toBe(3);

    const props3 = makeProperties(3);
    expect(buildScheduleEOverflowSpecs({ taxYear: 2026, properties: props3 })).toEqual([]);

    const res3 = await renderScheduleEStatementPdf(
      { taxYear: 2026, properties: props3 },
      { mode: 'clean_flattened' }
    );
    expect(res3.requiresOverflowStatementPdf).toBe(false);
    expect(res3.directPropertyCount).toBe(3);
    expect(res3.overflowPropertyCount).toBe(0);
    expect(res3.specs).toHaveLength(0);
    expect(res3.statementPageCount).toBe(0);
    // pdf-lib creates a 1-page blank container when saving an unpopulated PDFDocument
    expect(res3.pageCount).toBe(1);
    expect(res3.pdfBytes.byteLength).toBeGreaterThan(0);

    // At 4 properties: prop_01..prop_03 direct, prop_04 overflow!
    const props4 = makeProperties(4);
    const res4 = await renderScheduleEStatementPdf(
      { taxYear: 2026, properties: props4 },
      { mode: 'draft_watermarked' }
    );
    expect(res4.fileName).toBe(SCHEDULE_E_OVERFLOW_STATEMENT_FILENAME);
    expect(res4.requiresOverflowStatementPdf).toBe(true);
    expect(res4.totalPropertyCount).toBe(4);
    expect(res4.directPropertyCount).toBe(3);
    expect(res4.overflowPropertyCount).toBe(1);
    expect(res4.specs).toHaveLength(1);
    expect(res4.pageCount).toBe(1);
    expect(res4.statementPageCount).toBe(1);

    const doc = await PDFDocument.load(res4.pdfBytes);
    expect(doc.getPageCount()).toBe(1);

    const tokens = await extractPageTextTokens(res4.pdfBytes, 0);
    expect(tokens).toContain('Form 1040 — Supporting Statement: Schedule E');
    expect(tokens).toContain('Statement 1 of 1');
    expect(tokens).toContain(DEFAULT_DRAFT_WATERMARK_TEXT);

    const joined = tokens.join(' ');
    expect(joined).toContain('prop_04');
    expect(joined).not.toContain('prop_01');
    expect(joined).not.toContain('prop_03');
    expect(joined).toContain('Overflow Totals (1)');
    expect(joined).not.toContain('...');
    // prop_04: $40,000 rents, $6,500 expenses, $3,000 deprec, $33,500 net
    expect(joined).toContain('40,000');
    expect(joined).toContain('6,500');
    expect(joined).toContain('33,500');
    // Combined all 4 properties: $100,000 rents, $26,000 expenses, $74,000 net
    expect(joined).toContain('100,000');
    expect(joined).toContain('74,000');
  });

  it('paginates multi-page overflow statements (> 40 properties), strips watermarks in clean_flattened mode, and integrates with PdfAssembler', async () => {
    const props45 = makeProperties(45); // 42 overflow properties -> multi-page statement
    const multiPage = await renderScheduleEStatementPdf(
      { taxYear: 2026, properties: [...props45].reverse() },
      { mode: 'clean_flattened' }
    );
    expect(multiPage.overflowPropertyCount).toBe(42);
    expect(multiPage.pageCount).toBeGreaterThanOrEqual(2);
    const p0Tokens = await extractPageTextTokens(multiPage.pdfBytes, 0);
    expect(p0Tokens).not.toContain(DEFAULT_DRAFT_WATERMARK_TEXT);
    // Sorted deterministically: prop_04 is first overflow row on page 0, prop_45 is on final page
    expect(p0Tokens.join(' ')).toContain('prop_04');
    expect(p0Tokens.join(' ')).not.toContain('...');
    const lastPageTokens = await extractPageTextTokens(multiPage.pdfBytes, multiPage.pageCount - 1);
    expect(lastPageTokens).toContain(`Statement ${multiPage.pageCount} of ${multiPage.pageCount}`);
    expect(lastPageTokens.join(' ')).toContain('prop_45');
    expect(lastPageTokens.join(' ')).toContain('Overflow Totals (42)');
    expect(lastPageTokens.join(' ')).not.toContain('...');

    // Assemble onto primary Form 1040 via PdfAssembler
    const f1040 = await renderForm1040Pdf(
      {
        filingStatus: 'SINGLE',
        line1aWages: 100_000,
        line1zTotalWages: 100_000,
        line2aTaxExemptInterest: 0,
        line2bTaxableInterest: 0,
        line3aQualifiedDividends: 0,
        line3bOrdinaryDividends: 0,
        line7aCapitalGainOrLoss: 0,
        line8AdditionalIncome: 112_500,
        line9TotalIncome: 212_500,
        line10AdjustmentsToIncome: 0,
        line11aAdjustedGrossIncome: 212_500,
        line11bAdjustedGrossIncome: 212_500,
        line12eDeductions: 16_100,
        line13aQbiDeduction: 0,
        line13bAdditionalDeductions: 0,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 196_400,
        line16Tax: 40_000,
        line17Schedule2Line3Tax: 0,
        line18TaxPlusSchedule2: 40_000,
        line19ChildTaxCredit: 0,
        line20Schedule3Line8Credits: 0,
        line21TotalCredits: 0,
        line22TaxAfterCredits: 40_000,
        line23OtherTaxes: 0,
        line24TotalTax: 40_000,
        line25aWithheldW2: 40_000,
        line25bWithheld1099: 0,
        line25cWithheldOther: 0,
        line25dTotalWithheld: 40_000,
        line26EstimatedTaxPayments: 0,
        line31Schedule3Line15Payments: 0,
        line32TotalOtherPayments: 0,
        line33TotalPayments: 40_000,
        line34Overpaid: 0,
        line35aRefunded: 0,
        line36AppliedToNextYearEstimatedTax: 0,
        line37AmountYouOwe: 0,
        line38EstimatedTaxPenalty: 0,
      },
      { mode: 'draft_watermarked' }
    );

    const props5 = makeProperties(5);
    const assembled = await renderScheduleEStatementPdf(
      {
        taxYear: 2026,
        properties: props5,
        primaryParts: [
          {
            formId: 'f1040',
            attachmentOrder: 1,
            primaryPdfBytes: f1040.primaryPdfBytes,
          },
        ],
      },
      { mode: 'draft_watermarked' }
    );

    expect(assembled.includedFormIds).toEqual(['f1040']);
    expect(assembled.statementPageCount).toBe(1);
    expect(assembled.pageCount).toBe(3); // 2 pages F1040 + 1 Schedule E overflow statement

    const assembledDoc = await PDFDocument.load(assembled.pdfBytes);
    expect(hasRawXfa(assembledDoc)).toBe(false);
    expect(assembledDoc.getForm().getFields()).toHaveLength(0);

    const stmtTokens = await extractPageTextTokens(assembled.pdfBytes, 2);
    expect(stmtTokens).toContain('Form 1040 — Supporting Statement: Schedule E');
    expect(stmtTokens.join(' ')).toContain('prop_04');
    expect(stmtTokens.join(' ')).toContain('prop_05');
  });

  it('renders VACATION_SHORT_TERM and IRC § 280A capped/excluded overflow rows without text truncation', async () => {
    const props = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleERentals: [
          ...makeProperties(3),
          {
            rental_ref: rentalRef('prop_04_vac'),
            owner: 'TAXPAYER',
            propertyType: 'VACATION_SHORT_TERM',
            fairRentalDays: 100,
            personalUseDays: 20, // § 280A(c)(5) cap
            rentsReceivedCents: cents(1_000_000), // $10,000
            repairsCents: cents(1_500_000), // capped at $10,000
          },
          {
            rental_ref: rentalRef('prop_05_demin'),
            owner: 'SPOUSE',
            propertyType: 'VACATION_SHORT_TERM',
            fairRentalDays: 10,
            personalUseDays: 20, // § 280A(g) excluded
            rentsReceivedCents: cents(600_000),
            repairsCents: cents(200_000),
          },
        ],
      },
    }).income.scheduleERentals;

    const rendered = await renderScheduleEStatementPdf(
      { taxYear: 2026, properties: props },
      { mode: 'clean_flattened' }
    );
    expect(rendered.overflowPropertyCount).toBe(2);
    const tokens = await extractPageTextTokens(rendered.pdfBytes, 0);
    const joined = tokens.join(' ');
    expect(joined).toContain('VACATION_SHORT_TERM (TP)');
    expect(joined).toContain('VACATION_SHORT_TERM (SP)');
    expect(joined).not.toContain('...');
    expect(joined).toContain('Overflow Totals (2)');
    expect(joined).toContain('10,000');
  });
});
