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
  cents,
  depRef,
  employerRef,
  f1099gRef,
  payerRef,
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
});
