import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DRAFT_WATERMARK_TEXT,
  DEFAULT_IDENTITY_SLOT_PLACEHOLDER,
  F1040_2025_LINES,
  type Form1040FilingStatus,
  type Form1040Tier0PdfInput,
  PdfTextOverflowError,
  centsToWholeDollars,
  finalizeXfaSafeForm,
  formatWholeDollars,
  hasRawXfa,
  loadPinnedForm1040Template2025,
  loadXfaSafePdf,
  renderForm1040Pdf,
  setTextFieldValue,
} from '../src/index.js';
import { extractPageTextTokens } from './pdf-text-helper.js';

function buildCompleteTier0Input(
  filingStatus: Form1040FilingStatus = 'SINGLE',
): Form1040Tier0PdfInput {
  return {
    filingStatus,
    usMainHomeMoreThanHalfYear: true,
    digitalAssets: 'no',
    scheduleDNotRequired: true,
    taxpayerCanBeClaimedAsDependent: false,
    spouseCanBeClaimedAsDependent: false,
    spouseItemizesSeparately: false,
    dualStatusAlien: false,
    taxpayerAge65OrOlder: true,
    taxpayerIsBlind: false,
    spouseAge65OrOlder: filingStatus === 'MFJ',
    spouseIsBlind: false,
    line1aWages: 85432,
    line1bHouseholdWages: 0,
    line1zTotalWages: 85432,
    line2aTaxExemptInterest: 250,
    line2bTaxableInterest: 1200,
    line3aQualifiedDividends: 800,
    line3bOrdinaryDividends: 1500,
    line7aCapitalGainOrLoss: -3000,
    line8AdditionalIncome: 0,
    line9TotalIncome: 85132,
    line10AdjustmentsToIncome: 0,
    line11aAdjustedGrossIncome: 85132,
    line12eDeductions: 18150,
    line13aQbiDeduction: 0,
    line13bAdditionalDeductions: 0,
    line15TaxableIncome: 66982,
    line16Tax: 9450,
    line17Schedule2Line3Tax: 0,
    line19ChildTaxCredit: 0,
    line20Schedule3Line8Credits: 0,
    line23OtherTaxes: 0,
    line24TotalTax: 9450,
    line25aWithheldW2: 10500,
    line25bWithheld1099: 150,
    line25cWithheldOther: 0,
    line25dTotalWithheld: 10650,
    line26EstimatedTaxPayments: 0,
    line32TotalOtherPayments: 0,
    line33TotalPayments: 10650,
    line34Overpaid: 1200,
    line35aRefunded: 1200,
    line36AppliedToNextYearEstimatedTax: 0,
    line37AmountYouOwe: 0,
    line38EstimatedTaxPenalty: 0,
  };
}

describe('XFA-safe Form 1040 Tier 0 rendering, formatting, watermarks & slots', () => {
  it('formats whole dollars and rounds cents with IRS HALF_UP rules', () => {
    expect(centsToWholeDollars(8543249)).toBe(85432);
    expect(centsToWholeDollars(8543250)).toBe(85433);
    expect(centsToWholeDollars(-50)).toBe(-1);
    expect(centsToWholeDollars(-49)).toBe(0);

    expect(formatWholeDollars(85432)).toBe('85,432');
    expect(formatWholeDollars(0)).toBe('0');
    expect(formatWholeDollars(0, { blankIfZero: true })).toBe('');
    expect(formatWholeDollars(-3000)).toBe('(3,000)');
    expect(formatWholeDollars(-3000, { negativeStyle: 'minus' })).toBe('-3,000');
  });

  it('strips XFA, flattens AcroForm widgets, and applies diagonal draft watermark', async () => {
    const result = await renderForm1040Pdf(buildCompleteTier0Input('SINGLE'), {
      mode: 'draft_watermarked',
    });

    expect(result.hadXfa).toBe(true);
    expect(result.pageCount).toBe(2);
    expect(result.mode).toBe('draft_watermarked');
    expect(result.filledFieldCount).toBeGreaterThan(40);

    const rendered = await PDFDocument.load(result.primaryPdfBytes);
    expect(hasRawXfa(rendered)).toBe(false);
    expect(rendered.getForm().hasXFA()).toBe(false);
    expect(rendered.getForm().getFields()).toHaveLength(0);

    const page1Tokens = await extractPageTextTokens(result.primaryPdfBytes, 0);
    const page2Tokens = await extractPageTextTokens(result.primaryPdfBytes, 1);

    expect(page1Tokens).toContain(DEFAULT_DRAFT_WATERMARK_TEXT);
    expect(page2Tokens).toContain(DEFAULT_DRAFT_WATERMARK_TEXT);
    expect(page1Tokens).toContain('85,432');
    expect(page1Tokens).toContain('(3,000)');
    expect(page2Tokens).toContain('9,450');
    expect(page2Tokens).toContain('1,200');
  });

  it('omits watermark in clean_flattened mode and supports custom watermarkText', async () => {
    const clean = await renderForm1040Pdf(buildCompleteTier0Input('SINGLE'), {
      mode: 'clean_flattened',
    });

    const cleanPage1 = await extractPageTextTokens(clean.primaryPdfBytes, 0);
    const cleanPage2 = await extractPageTextTokens(clean.primaryPdfBytes, 1);
    expect(cleanPage1).not.toContain(DEFAULT_DRAFT_WATERMARK_TEXT);
    expect(cleanPage2).not.toContain(DEFAULT_DRAFT_WATERMARK_TEXT);
    expect(cleanPage1).toContain('85,432');

    const customWatermark = 'REVIEW COPY — INTERNAL';
    const customDraft = await renderForm1040Pdf(buildCompleteTier0Input('SINGLE'), {
      mode: 'draft_watermarked',
      watermarkText: customWatermark,
    });
    const customPage1 = await extractPageTextTokens(customDraft.primaryPdfBytes, 0);
    const customPage2 = await extractPageTextTokens(customDraft.primaryPdfBytes, 1);
    expect(customPage1).toContain(customWatermark);
    expect(customPage2).toContain(customWatermark);
  });

  it('applies [ENTER AT FILING] slotOverlay defaults and supports custom/suppressed overlays', async () => {
    const singleResult = await renderForm1040Pdf(buildCompleteTier0Input('SINGLE'), {
      mode: 'clean_flattened',
    });
    expect(singleResult.appliedSlots['f1040.header.slot_primary_name']).toBe(
      DEFAULT_IDENTITY_SLOT_PLACEHOLDER,
    );
    expect(singleResult.appliedSlots['f1040.header.slot_primary_id']).toBe(
      DEFAULT_IDENTITY_SLOT_PLACEHOLDER,
    );
    expect(singleResult.appliedSlots['f1040.header.slot_spouse_name']).toBeUndefined();

    const singlePage1Tokens = await extractPageTextTokens(singleResult.primaryPdfBytes, 0);
    expect(singlePage1Tokens).toContain(DEFAULT_IDENTITY_SLOT_PLACEHOLDER);

    const mfjResult = await renderForm1040Pdf(buildCompleteTier0Input('MFJ'), {
      mode: 'clean_flattened',
    });
    expect(mfjResult.appliedSlots['f1040.header.slot_spouse_name']).toBe(
      DEFAULT_IDENTITY_SLOT_PLACEHOLDER,
    );
    expect(mfjResult.appliedSlots['f1040.header.slot_spouse_surname']).toBe(
      DEFAULT_IDENTITY_SLOT_PLACEHOLDER,
    );
    expect(mfjResult.appliedSlots['f1040.header.slot_spouse_id']).toBe(
      DEFAULT_IDENTITY_SLOT_PLACEHOLDER,
    );

    const customOverlay = await renderForm1040Pdf(buildCompleteTier0Input('MFS'), {
      mode: 'clean_flattened',
      slotOverlay: {
        'f1040.header.slot_primary_name': 'TAXPAYER-A',
        'f1040.header.slot_primary_surname': '',
        'f1040.header.slot_mfs_spouse_name': 'SPOUSE-REF-1',
      },
    });
    expect(customOverlay.appliedSlots['f1040.header.slot_primary_name']).toBe('TAXPAYER-A');
    expect(customOverlay.appliedSlots['f1040.header.slot_primary_surname']).toBeUndefined();
    expect(customOverlay.appliedSlots['f1040.header.slot_mfs_spouse_name']).toBe('SPOUSE-REF-1');
    const customTokens = await extractPageTextTokens(customOverlay.primaryPdfBytes, 0);
    expect(customTokens).toContain('TAXPAYER-A');
    expect(customTokens).toContain('SPOUSE-REF-1');
  });

  it('supports all five filing statuses without errors', async () => {
    const statuses: readonly Form1040FilingStatus[] = ['SINGLE', 'MFJ', 'MFS', 'HOH', 'QSS'];
    for (const status of statuses) {
      const result = await renderForm1040Pdf(buildCompleteTier0Input(status), {
        mode: 'clean_flattened',
      });
      expect(result.pageCount).toBe(2);
    }
  });

  it('has zero text-width overflow across boundary dollar figures on all Tier 0 lines', async () => {
    const boundaryAmounts = [0, 1, 99999, 100000, 9999999, 999999999, -999999999, 9999999999];
    for (const amount of boundaryAmounts) {
      const result = await renderForm1040Pdf(
        {
          filingStatus: 'MFJ',
          line1aWages: amount,
          line1zTotalWages: amount,
          line2aTaxExemptInterest: amount,
          line2bTaxableInterest: amount,
          line3aQualifiedDividends: amount,
          line3bOrdinaryDividends: amount,
          line7aCapitalGainOrLoss: amount,
          line9TotalIncome: amount,
          line11aAdjustedGrossIncome: amount,
          line12eDeductions: amount,
          line15TaxableIncome: amount,
          line16Tax: amount,
          line19ChildTaxCredit: amount,
          line24TotalTax: amount,
          line25aWithheldW2: amount,
          line25dTotalWithheld: amount,
          line33TotalPayments: amount,
          line34Overpaid: amount,
          line35aRefunded: amount,
          line37AmountYouOwe: amount,
        },
        { mode: 'clean_flattened' },
      );
      expect(result.pageCount).toBe(2);
    }
  });

  it('throws PdfTextOverflowError when widget text exceeds bounding box width prior to flatten', async () => {
    const templateBytes = await loadPinnedForm1040Template2025();
    const { form, font } = await loadXfaSafePdf(templateBytes);

    // line1a box is 72pt wide; this string is far wider than 68pt usable width
    setTextFieldValue(form, F1040_2025_LINES.line1a, '999,999,999,999,999', { fontSize: 9 });

    expect(() => finalizeXfaSafeForm(form, font)).toThrow(PdfTextOverflowError);
  });
});
