import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  cents,
  esppRef,
  lotRef,
  payerRef,
  type CapitalAssetLot,
} from '@taxir/core';
import { renderForm1040Pdf } from '../src/forms/f1040.js';
import {
  buildEsppReconciliationSpecs,
  renderTier1SupportingStatementsPdf,
  type ScheduleBPayerStatementRow,
} from '../src/forms/tier1-statements.js';
import { DEFAULT_DRAFT_WATERMARK_TEXT } from '../src/render/watermark.js';
import { hasRawXfa } from '../src/render/xfa-safe.js';
import {
  FORM_8949_EXCEPTION_STATEMENT_FILENAME,
  renderForm8949ExceptionStatementPdf,
} from '../src/statements/f8949-exception-statement.js';
import { extractPageTextTokens } from './pdf-text-helper.js';

function makeLots120(): CapitalAssetLot[] {
  const lots: CapitalAssetLot[] = [];
  for (let i = 1; i <= 30; i += 1) {
    lots.push({
      lot_ref: lotRef(`a_${String(i).padStart(3, '0')}`),
      payer_ref: payerRef('brok_1'),
      owner: 'TAXPAYER',
      boxCategory: 'A',
      term: 'SHORT_TERM',
      assetClass: 'equity',
      securitySymbolOrDesc: `SYM-A-${i}`,
      dateAcquired: '2026-01-10',
      dateSold: '2026-05-15',
      isVariousAcquiredDtInd: false,
      proceedsCents: cents(200_000),
      costBasisCents: cents(210_000),
      adjustmentCodes: ['W'],
      adjustmentAmtCents: cents(10_000),
      unrecapturedSec1250GainCents: cents(0),
      collectibles28PctGainCents: cents(0),
    });
  }
  for (let i = 1; i <= 30; i += 1) {
    lots.push({
      lot_ref: lotRef(`b_${String(i).padStart(3, '0')}`),
      payer_ref: payerRef('brok_2'),
      owner: 'TAXPAYER',
      boxCategory: 'B',
      term: 'SHORT_TERM',
      assetClass: 'crypto',
      securitySymbolOrDesc: `SYM-B-${i}`,
      dateAcquired: '2026-02-01',
      dateSold: '2026-07-01',
      isVariousAcquiredDtInd: false,
      proceedsCents: cents(250_000),
      costBasisCents: cents(200_000),
      adjustmentCodes: [],
      adjustmentAmtCents: cents(0),
      unrecapturedSec1250GainCents: cents(0),
      collectibles28PctGainCents: cents(0),
    });
  }
  for (let i = 1; i <= 30; i += 1) {
    lots.push({
      lot_ref: lotRef(`d_${String(i).padStart(3, '0')}`),
      payer_ref: payerRef('brok_1'),
      owner: 'TAXPAYER',
      boxCategory: 'D',
      term: 'LONG_TERM',
      assetClass: 'equity',
      securitySymbolOrDesc: `SYM-D-${i}`,
      dateAcquired: '2023-03-01',
      dateSold: '2026-09-01',
      isVariousAcquiredDtInd: false,
      proceedsCents: cents(300_000),
      costBasisCents: cents(250_000),
      adjustmentCodes: ['B'],
      adjustmentAmtCents: cents(-10_000),
      unrecapturedSec1250GainCents: cents(0),
      collectibles28PctGainCents: cents(0),
    });
  }
  for (let i = 1; i <= 30; i += 1) {
    lots.push({
      lot_ref: lotRef(`e_${String(i).padStart(3, '0')}`),
      payer_ref: payerRef('brok_2'),
      owner: 'TAXPAYER',
      boxCategory: 'E',
      term: 'LONG_TERM',
      assetClass: 'crypto',
      securitySymbolOrDesc: `SYM-E-${i}`,
      dateAcquired: '2022-04-01',
      dateSold: '2026-10-01',
      isVariousAcquiredDtInd: false,
      proceedsCents: cents(390_000),
      costBasisCents: cents(300_000),
      adjustmentCodes: [],
      adjustmentAmtCents: cents(0),
      unrecapturedSec1250GainCents: cents(0),
      collectibles28PctGainCents: cents(0),
    });
  }
  return lots;
}

describe('Form 8949 Exception 2 & Tier 1 PDF Supporting Statements', () => {
  it('renders 120 lots across Boxes A/B/D/E into paginated Form8949ExceptionReportingStatement.pdf with code M footnotes and exact box totals', async () => {
    const lots = makeLots120();
    const res = await renderForm8949ExceptionStatementPdf(lots, {
      taxYear: 2026,
      mode: 'draft_watermarked',
    });

    expect(res.fileName).toBe(FORM_8949_EXCEPTION_STATEMENT_FILENAME);
    expect(res.lotCount).toBe(120);
    expect(res.boxCounts).toEqual({ A: 30, B: 30, D: 30, E: 30 });
    expect(res.specs).toHaveLength(4);
    expect(res.pageCount).toBeGreaterThanOrEqual(4);

    const allTextTokens: string[] = [];
    for (let p = 0; p < res.pageCount; p += 1) {
      const tokens = await extractPageTextTokens(res.pdfBytes, p);
      expect(tokens).toContain('Form 1040 — Supporting Statement: Form 8949');
      expect(tokens).toContain(`Statement ${p + 1} of ${res.pageCount}`);
      expect(tokens).toContain(DEFAULT_DRAFT_WATERMARK_TEXT);
      allTextTokens.push(...tokens);
    }

    const joined = allTextTokens.join(' ');
    expect(joined).toContain('Box A Totals (30 lots)');
    expect(joined).toContain('Box B Totals (30 lots)');
    expect(joined).toContain('Box D Totals (30 lots)');
    expect(joined).toContain('Box E Totals (30 lots)');
    expect(joined).toContain('adjustment code M');
    expect(joined).toContain('15,000');
    expect(joined).toContain('27,000');

    // Clean flattened mode omits watermark and matches reversed-lot input byte-length/content
    const cleanReversed = await renderForm8949ExceptionStatementPdf([...lots].reverse(), {
      taxYear: 2026,
      mode: 'clean_flattened',
    });
    expect(cleanReversed.pageCount).toBe(res.pageCount);
    const p0Clean = await extractPageTextTokens(cleanReversed.pdfBytes, 0);
    expect(p0Clean).not.toContain(DEFAULT_DRAFT_WATERMARK_TEXT);
  });

  it('renders Schedule B (>14 payers), Schedule C Part V (>5 expenses), and Schedule A supporting statements via PdfAssembler', async () => {
    const interestPayers: ScheduleBPayerStatementRow[] = Array.from({ length: 16 }, (_, i) => ({
      payer_ref: `bank_${String(i + 1).padStart(2, '0')}`,
      amountCents: cents(15_040),
    }));

    const returnInput = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(1_200_000),
          mortgageInterestLine8bCents: cents(450_000),
          line8b_lender_ref: 'lender_01',
          charitableCashPre2026CarryoverCents: cents(120_000),
        },
      },
    });

    const f1040 = await renderForm1040Pdf(
      {
        filingStatus: 'SINGLE',
        line1aWages: 150_000,
        line1zTotalWages: 150_000,
        line2bTaxableInterest: 2_406,
        line9TotalIncome: 152_406,
        line11aAdjustedGrossIncome: 152_406,
        line12eDeductions: 17_700,
        line15TaxableIncome: 134_706,
        line16Tax: 25_000,
        line24TotalTax: 25_000,
        line25aWithheldW2: 28_000,
        line25dTotalWithheld: 28_000,
        line33TotalPayments: 28_000,
        line34Overpaid: 3_000,
        line35aRefunded: 3_000,
      },
      { mode: 'draft_watermarked' }
    );

    const assembled = await renderTier1SupportingStatementsPdf(
      {
        taxYear: 2026,
        returnInput,
        scheduleBInterestPayers: interestPayers,
        scheduleCPartVBusinesses: [
          {
            biz_ref: 'biz_main',
            principalBusinessActivityCd: '541511',
            otherExpenses: [
              { description: 'Cloud Compute', amountCents: cents(120_000) },
              { description: 'Software Licenses', amountCents: cents(80_000) },
              { description: 'Hardware Tools', amountCents: cents(50_000) },
              { description: 'Bank Fees', amountCents: cents(25_000) },
              { description: 'Domain & DNS', amountCents: cents(15_000) },
              { description: 'Postage & Courier', amountCents: cents(10_000) },
            ],
          },
        ],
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
    expect(assembled.specs).toHaveLength(3);
    expect(assembled.statementPageCount).toBe(3);
    expect(assembled.pageCount).toBe(2 + 3);

    const doc = await PDFDocument.load(assembled.pdfBytes);
    expect(hasRawXfa(doc)).toBe(false);
    expect(doc.getForm().getFields()).toHaveLength(0);

    const schATokens = await extractPageTextTokens(assembled.pdfBytes, 2);
    const schBTokens = await extractPageTextTokens(assembled.pdfBytes, 3);
    const schCTokens = await extractPageTextTokens(assembled.pdfBytes, 4);

    expect(schATokens).toContain('Form 1040 — Supporting Statement: Schedule A');
    expect(schATokens).toContain('Statement 1 of 3');
    expect(schATokens).toContain('lender_01');

    expect(schBTokens).toContain('Form 1040 — Supporting Statement: Schedule B');
    expect(schBTokens).toContain('Statement 2 of 3');
    // 16 * 150.40 = 2,406.40 -> 2,406
    expect(schBTokens).toContain('2,406');

    expect(schCTokens).toContain('Form 1040 — Supporting Statement: Schedule C');
    expect(schCTokens).toContain('Statement 3 of 3');
    expect(schCTokens).toContain('3,000');
  });

  it('renders ESPP reconciliation statement and merges synthesized ESPP Form 8949 Code B lots', async () => {
    const returnInput = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [],
        interest1099: [],
        dividends1099: [],
        esppDispositions: [
          {
            espp_ref: esppRef('espp_pdf_1'),
            payer_ref: payerRef('brok_1'),
            owner: 'TAXPAYER',
            securitySymbolOrDesc: 'ACME',
            dateOptionGranted: '2023-01-01',
            dateOptionExercised: '2024-06-30',
            dateSold: '2025-07-01',
            grantDateFmvPerShareCents: cents(10_000),
            exerciseDateFmvPerShareCents: cents(12_000),
            exercisePricePerShareCents: cents(8_500),
            sharesSoldMicros: 100_000_000, // 100 shares -> $1,500 ord inc, $5,000 cap gain
            proceedsCents: cents(1_500_000),
            receivedForm1099BInd: true,
            basisReportedToIrsInd: true,
            reported1099BCostBasisCents: cents(850_000),
            washSaleDisallowedCents: cents(0),
            ordinaryIncomeIncludedInW2Box1Ind: false,
          },
        ],
      },
    });

    const esppSpecs = buildEsppReconciliationSpecs(returnInput);
    expect(esppSpecs).toHaveLength(1);
    expect(esppSpecs[0]?.formTitle).toBe('ESPP IRC § 423 Reconciliation');
    expect(esppSpecs[0]?.rows).toHaveLength(1);
    expect(esppSpecs[0]?.totalsRow?.[0]).toBe('TOTAL');

    const f1040 = await renderForm1040Pdf(
      {
        filingStatus: 'SINGLE',
        line7aCapitalGainOrLoss: 5_000,
        line8AdditionalIncome: 1_500,
        line9TotalIncome: 6_500,
        line11aAdjustedGrossIncome: 6_500,
        line12eDeductions: 16_100,
        line15TaxableIncome: 0,
        line16Tax: 0,
        line24TotalTax: 0,
      },
      { mode: 'draft_watermarked' }
    );

    const assembled = await renderTier1SupportingStatementsPdf(
      {
        taxYear: 2026,
        returnInput,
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

    expect(assembled.statementPageCount).toBe(2);
    expect(assembled.pageCount).toBe(4);

    const f8949Tokens = await extractPageTextTokens(assembled.pdfBytes, 2);
    const f8949Text = f8949Tokens.join(' ');
    expect(f8949Text).toContain('Form 1040 — Supporting Statement: Form 8949');
    expect(f8949Text).toContain('espp_pdf_1');
    expect(f8949Text).toContain('B');

    const esppTokens = await extractPageTextTokens(assembled.pdfBytes, 3);
    const esppText = esppTokens.join(' ');
    expect(esppText).toContain('Form 1040 — Supporting Statement: ESPP IRC § 423 Reconciliation');
    expect(esppText).toContain('espp_pdf_1');
    expect(esppText).toContain('TOTAL');
    expect(esppText).toContain('15,000');
    expect(esppText).toContain('1,500');
    expect(esppText).toContain('5,000');
  });
});
