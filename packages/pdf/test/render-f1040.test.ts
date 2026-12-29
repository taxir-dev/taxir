import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  StandardFonts,
  decodePDFRawStream,
} from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { calculateReturn, toForm1040Tier0PdfInput } from '@taxir/calc';
import {
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  bizRef,
  careProviderRef,
  cents,
  depAssetRef,
  depRef,
  employerRef,
  f1095aRef,
  f1098tRef,
  f1099gRef,
  gift8283Ref,
  homeOfficeRef,
  isoRef,
  k1Ref,
  payerRef,
  propDispRef,
  qbiAggRef,
  rentalRef,
  schoolRef,
  trumpAccountRef,
  w2Ref,
  w2gRef,
} from '@taxir/core';
import {
  DEFAULT_DRAFT_WATERMARK_TEXT,
  DEFAULT_IDENTITY_SLOT_PLACEHOLDER,
  F1040_2025_FILING_STATUS_CHECKBOXES,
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
  setCheckboxValue,
  setTextFieldValue,
} from '../src/index.js';
import { F1040_2025_FILING_STATUS_ON_VALUES } from '../src/templates/f1040-2025-field-map.js';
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

  it('renders Wave 3 Lines 1b/1c/1h/1z, 8, 10, 20 (Form 8880), 25b (1099-G/W-2G), and 27a (EIC) cleanly', async () => {
    const computed = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: {
        filingStatus: 'HOH',
        taxpayerAgeBand: '24_to_54',
        qualifyingChildrenCount: 1,
      },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(1_800_000),
            box12: [{ code: 'D', amountCents: cents(100_000) }],
          },
        ],
        form1099G: [
          {
            f1099g_ref: f1099gRef('g_1'),
            payer_ref: payerRef('pay_g'),
            box1UnemploymentCompensationCents: cents(200_000),
            box4FedTaxWithheldCents: cents(20_000),
          },
        ],
        gamblingW2G: [
          {
            w2g_ref: w2gRef('w2g_1'),
            payer_ref: payerRef('pay_w'),
            box1GrossWinningsCents: cents(100_000),
            box4FedTaxWithheldCents: cents(24_000),
          },
        ],
        otherIncome: {
          householdEmployeeWagesLine1bCents: cents(50_000),
          unreportedTipIncomeLine1cCents: cents(30_000),
          otherEarnedIncomeLine1hCents: cents(40_000),
        },
      },
      adjustments: {
        educatorExpenses: {
          taxpayerEducatorExpensesCents: cents(35_000),
          taxpayerIsEligibleEducatorInd: true,
        },
      },
      dependents: [
        {
          dep_ref: depRef('dep_1'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          hasValidWorkSsnInd: true,
        },
      ],
    });

    expect(computed.forms.f1040.line1bHouseholdWages).toBe(500);
    expect(computed.forms.f1040.line1cTipIncome).toBe(300);
    expect(computed.forms.f1040.line1hOtherEarnedIncome).toBe(400);
    expect(computed.forms.f1040.line1zTotalWages).toBe(19_200);
    expect(computed.forms.f1040.line8AdditionalIncome).toBe(3_000);
    expect(computed.forms.f1040.line10AdjustmentsToIncome).toBe(350);
    expect(computed.forms.f1040.line25bWithheld1099).toBe(440);
    expect(computed.forms.f1040.line27EarnedIncomeCredit).toBeGreaterThan(0);

    const pdfInput = toForm1040Tier0PdfInput(computed);
    expect(pdfInput.line1bHouseholdWages).toBe(500);
    expect(pdfInput.line1cTipIncome).toBe(300);
    expect(pdfInput.line1hOtherEarnedIncome).toBe(400);
    expect(pdfInput.line27aEarnedIncomeCredit).toBe(computed.forms.f1040.line27EarnedIncomeCredit);

    const rendered = await renderForm1040Pdf(pdfInput, { mode: 'clean_flattened' });
    expect(rendered.pageCount).toBe(2);
    const page1 = await extractPageTextTokens(rendered.primaryPdfBytes, 0);
    const page2 = await extractPageTextTokens(rendered.primaryPdfBytes, 1);
    expect(page1).toContain('19,200');
    expect(page1).toContain('3,000');
    expect(page1).toContain('350');
    expect(page2).toContain('440');
    expect(page2).toContain(formatWholeDollars(computed.forms.f1040.line27EarnedIncomeCredit!));
  });
});

interface FlattenedCheckboxInspection {
  readonly found: boolean;
  readonly hasCheckmarkGlyph: boolean;
  readonly zapfDingbatsBaseFont?: string;
}

const FILING_STATUS_COORDS: Readonly<Record<Form1040FilingStatus, readonly [number, number]>> = {
  SINGLE: [97.599, 578],
  MFJ: [97.599, 566.001],
  MFS: [97.599, 554.002],
  HOH: [349.599, 578],
  QSS: [349.599, 566.001],
};

async function inspectFlattenedCheckboxAtCoord(
  pdfBytes: Uint8Array,
  pageIndex: number,
  targetX: number,
  targetY: number,
): Promise<FlattenedCheckboxInspection> {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const page = pdfDoc.getPage(pageIndex);

  const contents = page.node.lookup(PDFName.of('Contents'));
  const streams: PDFRawStream[] = [];
  if (contents instanceof PDFRawStream) {
    streams.push(contents);
  } else if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i += 1) {
      const item = pdfDoc.context.lookup(contents.get(i));
      if (item instanceof PDFRawStream) {
        streams.push(item);
      }
    }
  }

  const combined = streams
    .map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1'))
    .join('\n');

  const resources = page.node.lookupMaybe(PDFName.of('Resources'), PDFDict);
  const xObjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  if (!xObjects) {
    return { found: false, hasCheckmarkGlyph: false };
  }

  const drawRe =
    /1\s+0\s+0\s+1\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+cm[\s\S]{0,80}?\/([^\s/]+)\s+Do/g;
  let match: RegExpExecArray | null;
  let found = false;
  let hasCheckmarkGlyph = false;
  let zapfDingbatsBaseFont: string | undefined;

  while ((match = drawRe.exec(combined)) !== null) {
    const x = Number.parseFloat(match[1] ?? '');
    const y = Number.parseFloat(match[2] ?? '');
    const xObjName = match[3] ?? '';
    if (Math.abs(x - targetX) > 0.1 || Math.abs(y - targetY) > 0.1) {
      continue;
    }

    const xObjRef = xObjects.get(PDFName.of(xObjName));
    const xObj = xObjRef ? pdfDoc.context.lookup(xObjRef) : undefined;
    if (!(xObj instanceof PDFRawStream)) continue;
    found = true;

    const xStreamText = Buffer.from(decodePDFRawStream(xObj).decode()).toString('latin1');
    if (/<34>\s*Tj/.test(xStreamText)) {
      hasCheckmarkGlyph = true;
      const xRes = xObj.dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
      const xFonts = xRes?.lookupMaybe(PDFName.of('Font'), PDFDict);
      const zaDb = xFonts?.lookupMaybe(PDFName.of('ZaDb'), PDFDict);
      const baseFont = zaDb?.lookup(PDFName.of('BaseFont'));
      if (baseFont instanceof PDFName) {
        zapfDingbatsBaseFont = baseFont.decodeText();
      }
    }
  }

  return { found, hasCheckmarkGlyph, zapfDingbatsBaseFont };
}

describe('Form 1040 checkbox pre-flatten, post-flatten & multi-widget hardening', () => {
  it('maps 5 distinct single-widget filing-status checkboxes and sets /V and /AS accurately pre-flatten', async () => {
    const statuses: readonly Form1040FilingStatus[] = ['SINGLE', 'MFJ', 'MFS', 'HOH', 'QSS'];
    expect(new Set(Object.values(F1040_2025_FILING_STATUS_CHECKBOXES)).size).toBe(5);

    const templateBytes = await loadPinnedForm1040Template2025();
    for (const activeStatus of statuses) {
      const { form } = await loadXfaSafePdf(templateBytes);
      for (const status of statuses) {
        setCheckboxValue(
          form,
          F1040_2025_FILING_STATUS_CHECKBOXES[status],
          status === activeStatus,
          { onValue: F1040_2025_FILING_STATUS_ON_VALUES[status] },
        );
      }

      for (const status of statuses) {
        const cb = form.getCheckBox(F1040_2025_FILING_STATUS_CHECKBOXES[status]);
        const widgets = cb.acroField.getWidgets();
        expect(widgets).toHaveLength(1);
        const widget = widgets[0]!;
        const expectedOn = F1040_2025_FILING_STATUS_ON_VALUES[status];
        const vName = cb.acroField.getValue();
        const asName = widget.getAppearanceState();

        if (status === activeStatus) {
          expect(cb.isChecked()).toBe(true);
          expect(vName instanceof PDFName ? vName.decodeText() : undefined).toBe(expectedOn);
          expect(asName?.decodeText()).toBe(expectedOn);
        } else {
          expect(cb.isChecked()).toBe(false);
          expect(vName instanceof PDFName ? vName.decodeText() : undefined).toBe('Off');
          expect(asName?.decodeText()).toBe('Off');
        }
      }
    }
  });

  it('flattens ZapfDingbats <34> Tj checkmark strictly onto the selected filing-status box for all 5 statuses', async () => {
    const statuses: readonly Form1040FilingStatus[] = ['SINGLE', 'MFJ', 'MFS', 'HOH', 'QSS'];
    for (const activeStatus of statuses) {
      const rendered = await renderForm1040Pdf(buildCompleteTier0Input(activeStatus), {
        mode: 'clean_flattened',
      });

      for (const status of statuses) {
        const [x, y] = FILING_STATUS_COORDS[status];
        const inspected = await inspectFlattenedCheckboxAtCoord(rendered.primaryPdfBytes, 0, x, y);
        expect(inspected.found, `${activeStatus} render should flatten widget for ${status}`).toBe(
          true,
        );
        if (status === activeStatus) {
          expect(
            inspected.hasCheckmarkGlyph,
            `${activeStatus} must render <34> Tj checkmark at (${x}, ${y})`,
          ).toBe(true);
          expect(inspected.zapfDingbatsBaseFont).toBe('ZapfDingbats');
        } else {
          expect(
            inspected.hasCheckmarkGlyph,
            `${activeStatus} must NOT render checkmark on inactive ${status} at (${x}, ${y})`,
          ).toBe(false);
        }
      }
    }
  });

  it('renders digitalAssets yes/no/undefined and Page 2 taxpayerAge65OrOlder checkboxes accurately post-flatten', async () => {
    const yesRender = await renderForm1040Pdf(
      { ...buildCompleteTier0Input('SINGLE'), digitalAssets: 'yes', taxpayerAge65OrOlder: true },
      { mode: 'clean_flattened' },
    );
    expect((await inspectFlattenedCheckboxAtCoord(yesRender.primaryPdfBytes, 0, 518.4, 497)).hasCheckmarkGlyph).toBe(true);
    expect((await inspectFlattenedCheckboxAtCoord(yesRender.primaryPdfBytes, 0, 554.4, 497)).hasCheckmarkGlyph).toBe(false);
    expect((await inspectFlattenedCheckboxAtCoord(yesRender.primaryPdfBytes, 1, 153.2, 710.001)).hasCheckmarkGlyph).toBe(true);

    const noRender = await renderForm1040Pdf(
      { ...buildCompleteTier0Input('SINGLE'), digitalAssets: 'no', taxpayerAge65OrOlder: false },
      { mode: 'clean_flattened' },
    );
    expect((await inspectFlattenedCheckboxAtCoord(noRender.primaryPdfBytes, 0, 518.4, 497)).hasCheckmarkGlyph).toBe(false);
    expect((await inspectFlattenedCheckboxAtCoord(noRender.primaryPdfBytes, 0, 554.4, 497)).hasCheckmarkGlyph).toBe(true);
    expect((await inspectFlattenedCheckboxAtCoord(noRender.primaryPdfBytes, 1, 153.2, 710.001)).hasCheckmarkGlyph).toBe(false);

    const unsetRender = await renderForm1040Pdf(
      { ...buildCompleteTier0Input('SINGLE'), digitalAssets: undefined },
      { mode: 'clean_flattened' },
    );
    expect((await inspectFlattenedCheckboxAtCoord(unsetRender.primaryPdfBytes, 0, 518.4, 497)).hasCheckmarkGlyph).toBe(false);
    expect((await inspectFlattenedCheckboxAtCoord(unsetRender.primaryPdfBytes, 0, 554.4, 497)).hasCheckmarkGlyph).toBe(false);
  });

  it('validates expected onValue at runtime and safely handles synthetic multi-widget checkboxes without sibling clobber', async () => {
    // 1. Runtime mismatch rejection on real template
    const templateBytes = await loadPinnedForm1040Template2025();
    const { form: irsForm } = await loadXfaSafePdf(templateBytes);
    expect(() =>
      setCheckboxValue(irsForm, F1040_2025_FILING_STATUS_CHECKBOXES.SINGLE, true, {
        onValue: '99',
      }),
    ).toThrow(/does not expose expected onValue "99"/);

    // 2. Synthetic 2-widget PDFCheckBox with distinct onValues '1' and '4'
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const form = doc.getForm();
    const cb = form.createCheckBox('test.multi');
    cb.addToPage(page, { x: 20, y: 100, width: 10, height: 10 });
    cb.addToPage(page, { x: 60, y: 100, width: 10, height: 10 });

    const [w0, w1] = cb.acroField.getWidgets();
    expect(w0).toBeDefined();
    expect(w1).toBeDefined();

    // Wire distinct `/AP /N` on-state dicts ('1' for widget 0, '4' for widget 1)
    const makeOnStream = () =>
      doc.context.register(
        doc.context.flateStream('q 0 0 10 10 re S Q', {
          Type: 'XObject',
          Subtype: 'Form',
          BBox: [0, 0, 10, 10],
        }),
      );
    const makeOffStream = () =>
      doc.context.register(
        doc.context.flateStream('q Q', {
          Type: 'XObject',
          Subtype: 'Form',
          BBox: [0, 0, 10, 10],
        }),
      );

    w0!.dict.set(
      PDFName.of('AP'),
      doc.context.obj({ N: { '1': makeOnStream(), Off: makeOffStream() } }),
    );
    w1!.dict.set(
      PDFName.of('AP'),
      doc.context.obj({ N: { '4': makeOnStream(), Off: makeOffStream() } }),
    );

    // Select widget 1 ('4'), then uncheck sibling widget 0 ('1') -> widget 1 MUST stay selected
    setCheckboxValue(form, 'test.multi', true, { onValue: '4' });
    setCheckboxValue(form, 'test.multi', false, { onValue: '1' });

    const vName = cb.acroField.getValue();
    expect(vName instanceof PDFName ? vName.decodeText() : undefined).toBe('4');
    expect(w0!.getAppearanceState()?.decodeText()).toBe('Off');
    expect(w1!.getAppearanceState()?.decodeText()).toBe('4');

    // Wrong onValue throws
    expect(() => setCheckboxValue(form, 'test.multi', true, { onValue: '9' })).toThrow(
      /does not expose expected onValue "9"/,
    );

    // Flattens cleanly without throwing
    expect(() => finalizeXfaSafeForm(form, font)).not.toThrow();
    const bytes = await doc.save();
    expect(bytes.byteLength).toBeGreaterThan(0);
  });

  it('renders Form 1040 Lines 6a and 6b Social Security benefits and flattens cleanly', async () => {
    const templateBytes = await loadPinnedForm1040Template2025();
    const { form: templateForm } = await loadXfaSafePdf(templateBytes);
    expect(() => templateForm.getTextField(F1040_2025_LINES.line6a)).not.toThrow();
    expect(() => templateForm.getTextField(F1040_2025_LINES.line6b)).not.toThrow();

    const ssInput: Form1040Tier0PdfInput = {
      ...buildCompleteTier0Input('SINGLE'),
      line6aSocialSecurityBenefits: 40000,
      line6bTaxableSocialSecurity: 34000,
      line9TotalIncome: 119132,
      line11aAdjustedGrossIncome: 119132,
    };

    const flattened = await renderForm1040Pdf(ssInput, { mode: 'clean_flattened' });
    expect(flattened.primaryPdfBytes.byteLength).toBeGreaterThan(0);
    const page1Tokens = await extractPageTextTokens(flattened.primaryPdfBytes, 0);
    expect(page1Tokens).toContain('40,000');
    expect(page1Tokens).toContain('34,000');
  });

  it('renders combined Schedule 1-A Parts II-V total on Form 1040 Line 13b and flattens cleanly', async () => {
    // Combined Part II Tips ($10,000) + Part III Overtime ($8,000) + Part IV Vehicle Loan ($3,500)
    // + Part V Senior ($6,000) = $27,500 total additional deductions flowing to Line 13b.
    const sch1AInput: Form1040Tier0PdfInput = {
      ...buildCompleteTier0Input('SINGLE'),
      line12eDeductions: 18150,
      line13aQbiDeduction: 0,
      line13bAdditionalDeductions: 27500,
      line14TotalDeductions: 45650,
      line15TaxableIncome: 39482,
    };

    const flattened = await renderForm1040Pdf(sch1AInput, { mode: 'clean_flattened' });
    expect(flattened.primaryPdfBytes.byteLength).toBeGreaterThan(0);
    const page1Tokens = await extractPageTextTokens(flattened.primaryPdfBytes, 0);
    const page2Tokens = await extractPageTextTokens(flattened.primaryPdfBytes, 1);
    const allTokens = [...page1Tokens, ...page2Tokens];
    expect(allTokens).toContain('27,500');
    expect(allTokens).toContain('45,650');
    expect(allTokens).toContain('39,482');
  });

  it('renders Wave 4 lines (1e, 17, 20, 23, 29, and 31/32) from calculateReturn -> toForm1040Tier0PdfInput', async () => {
    const wave4Input = TaxIRReturnInputSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        taxpayerHasValidWorkSsnInd: true,
        spouseHasValidWorkSsnInd: true,
      },
      dependents: [
        {
          dep_ref: depRef('dep_1'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          hasValidWorkSsnInd: true,
        },
        {
          dep_ref: depRef('dep_2'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'student_19_to_23',
          hasValidWorkSsnInd: true,
        },
      ],
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(5_500_000),
            box2FedTaxWithheldCents: cents(500_000),
            box10DependentCareBenefitsCents: cents(400_000),
          },
          {
            w2_ref: w2Ref('w2_2'),
            employer_ref: employerRef('emp_2'),
            owner: 'SPOUSE',
            box1WagesCents: cents(4_500_000),
            box2FedTaxWithheldCents: cents(400_000),
          },
        ],
      },
      credits: {
        childCare2441: {
          providers: [
            {
              care_provider_ref: careProviderRef('prov_1'),
              amountPaidCents: cents(600_000),
              providerIdFurnishedInd: true,
            },
          ],
          qualifyingPersons: [
            {
              dep_ref: depRef('dep_1'),
              expensesPaidCents: cents(300_000),
            },
          ],
        },
        education8863: {
          form1098T: [
            {
              f1098t_ref: f1098tRef('t_1'),
              school_ref: schoolRef('sch_1'),
              studentRole: 'DEPENDENT',
              dep_ref: depRef('dep_2'),
              box1PaymentsReceivedCents: cents(400_000),
              box8HalfTimeStudentInd: true,
              box9GraduateStudentInd: false,
            },
          ],
          students: [
            {
              studentRole: 'DEPENDENT',
              dep_ref: depRef('dep_2'),
              f1098t_ref: f1098tRef('t_1'),
              school_ref: schoolRef('sch_1'),
              creditType: 'AOTC',
              hasValidWorkSsnInd: true,
            },
          ],
        },
        aca8962: {
          form1095A: [
            {
              f1095a_ref: f1095aRef('aca_1'),
              annualEnrollmentPremiumCents: cents(600_000),
              annualSlcspPremiumCents: cents(600_000),
              annualAptcPaidCents: cents(500_000),
              all12MonthsIdenticalInd: true,
            },
          ],
        },
      },
      form5329: {
        partIEarlyDistributions: [
          {
            owner: 'TAXPAYER',
            earlyDistributionCents: cents(500_000),
            exceptionCode: 'NONE',
          },
        ],
      },
    });

    const computed = calculateReturn(wave4Input);
    const pdfInput = toForm1040Tier0PdfInput(computed);
    expect(pdfInput.line1eDependentCareBenefits).toBeGreaterThan(0);
    expect(pdfInput.line17Schedule2Line3Tax).toBeGreaterThan(0);
    expect(pdfInput.line20Schedule3Line8Credits).toBeGreaterThan(0);
    expect(pdfInput.line23OtherTaxes).toBeGreaterThan(0);
    expect(pdfInput.line29AmericanOpportunityCredit).toBeGreaterThan(0);

    const rendered = await renderForm1040Pdf(pdfInput, { mode: 'clean_flattened' });
    const page1Tokens = await extractPageTextTokens(rendered.primaryPdfBytes, 0);
    const page2Tokens = await extractPageTextTokens(rendered.primaryPdfBytes, 1);

    expect(page1Tokens).toContain(formatWholeDollars(pdfInput.line1eDependentCareBenefits!));
    expect(page2Tokens).toContain(formatWholeDollars(pdfInput.line17Schedule2Line3Tax));
    expect(page2Tokens).toContain(formatWholeDollars(pdfInput.line20Schedule3Line8Credits));
    expect(page2Tokens).toContain(formatWholeDollars(pdfInput.line23OtherTaxes));
    expect(page2Tokens).toContain(formatWholeDollars(pdfInput.line29AmericanOpportunityCredit!));

    // Second sub-case: net PTC (Schedule 3 Line 9 -> Form 1040 Line 31 / Line 32)
    const netPtcInput = TaxIRReturnInputSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '24_to_54',
      },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(3_000_000),
            box2FedTaxWithheldCents: cents(200_000),
          },
        ],
      },
      credits: {
        aca8962: {
          form1095A: [
            {
              f1095a_ref: f1095aRef('aca_2'),
              annualEnrollmentPremiumCents: cents(720_000),
              annualSlcspPremiumCents: cents(720_000),
              annualAptcPaidCents: cents(200_000),
              all12MonthsIdenticalInd: true,
            },
          ],
        },
      },
    });

    const netPtcComputed = calculateReturn(netPtcInput);
    const netPtcPdfInput = toForm1040Tier0PdfInput(netPtcComputed);
    expect(netPtcComputed.forms.schedule3.line9NetPremiumTaxCreditDollars).toBeGreaterThan(0);
    expect(netPtcPdfInput.line31Schedule3Line15Payments).toBe(
      netPtcComputed.forms.schedule3.line9NetPremiumTaxCreditDollars
    );
    expect(netPtcPdfInput.line32TotalOtherPayments).toBeGreaterThanOrEqual(
      netPtcPdfInput.line31Schedule3Line15Payments!
    );

    const netPtcRendered = await renderForm1040Pdf(netPtcPdfInput, { mode: 'clean_flattened' });
    const netPtcPage2Tokens = await extractPageTextTokens(netPtcRendered.primaryPdfBytes, 1);
    expect(netPtcPage2Tokens).toContain(
      formatWholeDollars(netPtcPdfInput.line31Schedule3Line15Payments!)
    );
    expect(netPtcPage2Tokens).toContain(
      formatWholeDollars(netPtcPdfInput.line32TotalOtherPayments)
    );
  });

  it('renders Wave 5 Schedule C + Form 4562 (AMT 2l) + Form 8829 + Form 4797 onto Form 1040 Pages 1 and 2', async () => {
    const wave5Input = TaxIRReturnInputSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '24_to_54',
      },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(22_000_000),
            box2FedTaxWithheldCents: cents(3_500_000),
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(15_000_000),
          },
        ],
      },
      depreciation4562: {
        electOutBonusClasses: ['5_YR'],
        assets: [
          {
            dep_asset_ref: depAssetRef('asset_5yr'),
            activityType: 'SCHEDULE_C',
            biz_ref: bizRef('biz_1'),
            recoveryClass: '5_YR',
            placedInServiceYear: 2026,
            placedInServiceMonth: 3,
            costBasisCents: cents(10_000_000),
          },
        ],
      },
      homeOffice8829: [
        {
          home_office_ref: homeOfficeRef('ho_1'),
          biz_ref: bizRef('biz_1'),
          officeSqFt: 300,
          totalHomeSqFt: 1_500,
          indirectUtilitiesCents: cents(600_000),
        },
      ],
      businessPropertySales4797: {
        dispositions: [
          {
            prop_disp_ref: propDispRef('disp_1245'),
            activityType: 'SCHEDULE_C',
            biz_ref: bizRef('biz_1'),
            propertyClass: 'SEC_1245_PERSONAL',
            heldMoreThanOneYearInd: true,
            grossSalesPriceCents: cents(8_000_000),
            costOrOtherBasisCents: cents(7_000_000),
            depreciationAllowedOrAllowableCents: cents(2_000_000),
          },
          {
            prop_disp_ref: propDispRef('disp_1250'),
            activityType: 'SCHEDULE_E_RENTAL',
            rental_ref: rentalRef('rent_1'),
            propertyClass: 'SEC_1250_REAL',
            heldMoreThanOneYearInd: true,
            isPassiveActivityInd: true,
            grossSalesPriceCents: cents(25_000_000),
            costOrOtherBasisCents: cents(20_000_000),
            depreciationAllowedOrAllowableCents: cents(3_000_000),
          },
        ],
      },
    });

    const computed = calculateReturn(wave5Input);
    expect(computed.forms.form4562?.amtDepreciationAdjustmentLine2lDollars).toBeGreaterThan(0);
    expect(computed.forms.form8829?.totalAllowableHomeOfficeDollars).toBe(1_200);
    expect(computed.forms.form4797?.partIIIRecaptureOrdinaryLine13Dollars).toBe(20_000);
    expect(computed.forms.scheduleD?.unrecapturedSec1250GainDollars).toBe(30_000);

    const pdfInput = toForm1040Tier0PdfInput(computed);
    const rendered = await renderForm1040Pdf(pdfInput, { mode: 'clean_flattened' });
    const page1Tokens = await extractPageTextTokens(rendered.primaryPdfBytes, 0);
    const page2Tokens = await extractPageTextTokens(rendered.primaryPdfBytes, 1);

    expect(page1Tokens).toContain(formatWholeDollars(pdfInput.line7aCapitalGainOrLoss));
    expect(page1Tokens).toContain(formatWholeDollars(pdfInput.line8AdditionalIncome));
    expect(page1Tokens).toContain(formatWholeDollars(pdfInput.line11aAdjustedGrossIncome));
    expect(page2Tokens).toContain(formatWholeDollars(pdfInput.line16Tax));
    expect(page2Tokens).toContain(formatWholeDollars(pdfInput.line24TotalTax));
  });

  it('renders Wave 6 Schedule K-1 (1065/1120-S/1041) + QBI Sch B aggregation + Form 461 onto Form 1040 Pages 1 and 2', async () => {
    const wave6Input = TaxIRReturnInputSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '24_to_54',
      },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(45_000_000),
            box2FedTaxWithheldCents: cents(9_000_000),
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(10_000_000),
            w2WagesPaidForQbiCents: cents(2_000_000),
          },
        ],
        scheduleK1: [
          {
            k1_ref: k1Ref('k1_1065'),
            owner: 'TAXPAYER',
            entityType: 'PARTNERSHIP_1065',
            isGeneralPartnerOrActiveLlcMemberInd: true,
            ordinaryBusinessIncomeCents: cents(8_000_000),
            selfEmploymentEarningsBox14ACents: cents(8_000_000),
            qbiW2WagesCents: cents(4_000_000),
            qbi_agg_ref: qbiAggRef('agg_1'),
            stockOrOutsideBasisBeforeLossCents: cents(20_000_000),
            atRiskAmountBeforeLossCents: cents(20_000_000),
          },
          {
            k1_ref: k1Ref('k1_1120s'),
            owner: 'TAXPAYER',
            entityType: 'SCORP_1120S',
            ordinaryBusinessIncomeCents: cents(-50_000_000),
            stockOrOutsideBasisBeforeLossCents: cents(45_000_000),
            atRiskAmountBeforeLossCents: cents(45_000_000),
          },
          {
            k1_ref: k1Ref('k1_1041'),
            owner: 'TAXPAYER',
            entityType: 'ESTATE_TRUST_1041',
            otherPortfolioOrOrdinaryIncomeCents: cents(1_500_000),
            interestIncomeCents: cents(500_000),
            ordinaryDividendsCents: cents(600_000),
            qualifiedDividendsCents: cents(400_000),
            netLongTermCapitalGainCents: cents(1_000_000),
          },
        ],
      },
      qbiAggregations: [
        {
          qbi_agg_ref: qbiAggRef('agg_1'),
          bizRefs: [bizRef('biz_1')],
          k1Refs: [k1Ref('k1_1065')],
          samePersonOrGroup50PctOwnershipInd: true,
          meetsAtLeastTwoOperationalFactorsInd: true,
        },
      ],
    });

    const computed = calculateReturn(wave6Input);
    expect(computed.forms.scheduleK1?.isAttached).toBe(true);
    expect(computed.forms.form461?.isAttached).toBe(true);
    expect(computed.forms.form461?.excessBusinessLossLine16Dollars).toBeGreaterThan(0);
    expect(computed.forms.form8995?.usedScheduleBAggregation).toBe(true);

    const pdfInput = toForm1040Tier0PdfInput(computed);
    const rendered = await renderForm1040Pdf(pdfInput, { mode: 'clean_flattened' });
    const page1Tokens = await extractPageTextTokens(rendered.primaryPdfBytes, 0);
    const page2Tokens = await extractPageTextTokens(rendered.primaryPdfBytes, 1);

    expect(page1Tokens).toContain(formatWholeDollars(pdfInput.line7aCapitalGainOrLoss));
    expect(page1Tokens).toContain(formatWholeDollars(pdfInput.line8AdditionalIncome));
    expect(page1Tokens).toContain(formatWholeDollars(pdfInput.line11aAdjustedGrossIncome));
    expect(page2Tokens).toContain(formatWholeDollars(pdfInput.line16Tax));
    expect(page2Tokens).toContain(formatWholeDollars(pdfInput.line24TotalTax));
  });

  it('renders Wave 7 Forms 3921 + 8801 + 4952 (Line 4g) + 8283 + 4547 onto Form 1040 Pages 1 and 2', async () => {
    const wave7Input = TaxIRReturnInputSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '24_to_54',
      },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(25_000_000),
            box2FedTaxWithheldCents: cents(4_500_000),
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('int_1'),
            owner: 'TAXPAYER',
            box1InterestIncomeCents: cents(400_000),
            box9SpecifiedPrivateActivityBondInterestCents: cents(200_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            owner: 'TAXPAYER',
            box1aOrdinaryDividendsCents: cents(1_500_000),
            box1bQualifiedDividendsCents: cents(1_200_000),
          },
        ],
        isoExercises: [
          {
            iso_ref: isoRef('iso_1'),
            payer_ref: payerRef('brk_1'),
            owner: 'TAXPAYER',
            dateOptionGranted: '2023-01-10',
            dateOptionExercised: '2026-02-01',
            exercisePricePerShareCents: cents(1_000),
            exerciseDateFmvPerShareCents: cents(3_000),
            sharesTransferredMicros: 500_000_000, // $10,000 spread, same-year DQ sale
            isDisposedInTaxYearInd: true,
            dateSold: '2026-07-01',
            proceedsCents: cents(2_000_000),
            ordinaryIncomeIncludedInW2Box1Ind: false,
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
          mortgageInterestLine8aCents: cents(1_800_000),
          investmentInterestCents: cents(1_000_000),
        },
      },
      form8801: {
        priorYearAmtPaidCents: cents(1_500_000),
        priorYearExclusionItemsAmtCents: cents(300_000),
      },
      investmentInterest4952: {
        priorYearDisallowedInvestmentInterestCents: cents(200_000),
        electQualifiedDividendsAndLtcgCents: cents(400_000),
      },
      noncashCharity8283: [
        {
          gift_8283_ref: gift8283Ref('g_1'),
          donee_ref: payerRef('ch_1'),
          propertyCategory: 'PUBLICLY_TRADED_SECURITIES',
          doneeType: 'PUBLIC_CHARITY_50PCT',
          holdingPeriod: 'LONG_TERM',
          dateContributed: '2026-06-15',
          donorCostOrAdjustedBasisCents: cents(200_000),
          fairMarketValueCents: cents(800_000),
        },
      ],
      trumpAccounts4547: [
        {
          trump_account_ref: trumpAccountRef('ta_1'),
          owner: 'TAXPAYER',
          beneficiaryUnder18AtYearEndInd: true,
          hasValidWorkSsnInd: true,
          bornInPilotWindow2025To2028Ind: true,
          isUsCitizenInd: true,
          electsInitialAccountEstablishmentInd: true,
          electsSection6434PilotContributionInd: true,
          annualPrivateContributionCents: cents(200_000),
        },
      ],
    });

    const computed = calculateReturn(wave7Input);
    expect(computed.forms.form3921?.isAttached).toBe(true);
    expect(computed.forms.form8801?.isAttached).toBe(true);
    expect(computed.forms.form8801?.allowableCreditLine25Dollars).toBeGreaterThan(0);
    expect(computed.forms.form4952?.isAttached).toBe(true);
    expect(computed.forms.form8283?.isAttached).toBe(true);
    expect(computed.forms.form4547?.isAttached).toBe(true);
    expect(computed.forms.schedule3.line6bMinimumTaxCreditDollars).toBe(
      computed.forms.form8801!.allowableCreditLine25Dollars
    );

    const pdfInput = toForm1040Tier0PdfInput(computed);
    expect(pdfInput.line20Schedule3Line8Credits).toBe(
      computed.forms.form8801!.allowableCreditLine25Dollars
    );

    const rendered = await renderForm1040Pdf(pdfInput, { mode: 'clean_flattened' });
    const page1Tokens = await extractPageTextTokens(rendered.primaryPdfBytes, 0);
    const page2Tokens = await extractPageTextTokens(rendered.primaryPdfBytes, 1);

    expect(page1Tokens).toContain(formatWholeDollars(pdfInput.line8AdditionalIncome));
    expect(page1Tokens).toContain(formatWholeDollars(pdfInput.line11aAdjustedGrossIncome));
    expect(page2Tokens).toContain(formatWholeDollars(pdfInput.line16Tax));
    expect(page2Tokens).toContain(formatWholeDollars(pdfInput.line20Schedule3Line8Credits));
    expect(page2Tokens).toContain(formatWholeDollars(pdfInput.line24TotalTax));
  });
});
