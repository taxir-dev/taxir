import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { OverflowTableSpec } from '../render/assembler.js';
import {
  DEFAULT_IDENTITY_SLOT_PLACEHOLDER,
  type PdfRenderMode,
  type RenderPdfOptions,
  type SlotDefinition,
  resolveSlotOverlay,
} from '../render/slot-overlay.js';
import { applyDraftWatermark } from '../render/watermark.js';
import {
  finalizeXfaSafeForm,
  loadXfaSafePdf,
  setCheckboxValue,
  setRightAlignedDollarField,
  setTextFieldValue,
} from '../render/xfa-safe.js';
import {
  F1040_2025_CHECKBOXES,
  F1040_2025_FILING_STATUS_CHECKBOXES,
  F1040_2025_FILING_STATUS_ON_VALUES,
  F1040_2025_LINES,
  F1040_2025_SLOTS,
} from '../templates/f1040-2025-field-map.js';

export type Form1040FilingStatus = keyof typeof F1040_2025_FILING_STATUS_CHECKBOXES;

/**
 * Decoupled Tier 0 Form 1040 whole-dollar PDF input contract.
 * Intentionally independent of unfinished `@taxir/core` schemas so Wave 1A/1B merge cleanly.
 */
export interface Form1040Tier0PdfInput {
  readonly filingStatus: Form1040FilingStatus;
  readonly usMainHomeMoreThanHalfYear?: boolean;
  readonly digitalAssets?: 'yes' | 'no';
  readonly scheduleDNotRequired?: boolean;

  readonly taxpayerCanBeClaimedAsDependent?: boolean;
  readonly spouseCanBeClaimedAsDependent?: boolean;
  readonly spouseItemizesSeparately?: boolean;
  readonly dualStatusAlien?: boolean;
  readonly taxpayerAge65OrOlder?: boolean;
  readonly taxpayerIsBlind?: boolean;
  readonly spouseAge65OrOlder?: boolean;
  readonly spouseIsBlind?: boolean;

  // Page 1 income & AGI lines (whole dollars)
  readonly line1aWages?: number;
  readonly line1bHouseholdWages?: number;
  readonly line1cTipIncome?: number;
  readonly line1dMedicaidWaiver?: number;
  readonly line1eDependentCareBenefits?: number;
  readonly line1fAdoptionBenefits?: number;
  readonly line1gWagesForm8919?: number;
  readonly line1hOtherEarnedIncome?: number;
  readonly line1iNontaxableCombatPay?: number;
  readonly line1zTotalWages?: number;
  readonly line2aTaxExemptInterest?: number;
  readonly line2bTaxableInterest?: number;
  readonly line3aQualifiedDividends?: number;
  readonly line3bOrdinaryDividends?: number;
  readonly line4aIraDistributions?: number;
  readonly line4bTaxableIraDistributions?: number;
  readonly line5aPensionsAnnuities?: number;
  readonly line5bTaxablePensionsAnnuities?: number;
  readonly line6aSocialSecurityBenefits?: number;
  readonly line6bTaxableSocialSecurity?: number;
  readonly line7aCapitalGainOrLoss?: number;
  readonly line8AdditionalIncome?: number;
  readonly line9TotalIncome?: number;
  readonly line10AdjustmentsToIncome?: number;
  readonly line11aAdjustedGrossIncome?: number;

  // Page 2 tax, credits, payments, refund & amount owed (whole dollars)
  readonly line11bAdjustedGrossIncome?: number;
  readonly line12eDeductions?: number;
  readonly line13aQbiDeduction?: number;
  readonly line13bAdditionalDeductions?: number;
  readonly line14TotalDeductions?: number;
  readonly line15TaxableIncome?: number;
  readonly line16Tax?: number;
  readonly line17Schedule2Line3Tax?: number;
  readonly line18TaxPlusSchedule2?: number;
  readonly line19ChildTaxCredit?: number;
  readonly line20Schedule3Line8Credits?: number;
  readonly line21TotalCredits?: number;
  readonly line22TaxAfterCredits?: number;
  readonly line23OtherTaxes?: number;
  readonly line24TotalTax?: number;
  readonly line25aWithheldW2?: number;
  readonly line25bWithheld1099?: number;
  readonly line25cWithheldOther?: number;
  readonly line25dTotalWithheld?: number;
  readonly line26EstimatedTaxPayments?: number;
  readonly line27aEarnedIncomeCredit?: number;
  readonly line28AdditionalChildTaxCredit?: number;
  readonly line29AmericanOpportunityCredit?: number;
  readonly line30RefundableAdoptionCredit?: number;
  readonly line31Schedule3Line15Payments?: number;
  readonly line32TotalOtherPayments?: number;
  readonly line33TotalPayments?: number;
  readonly line34Overpaid?: number;
  readonly line35aRefunded?: number;
  readonly line36AppliedToNextYearEstimatedTax?: number;
  readonly line37AmountYouOwe?: number;
  readonly line38EstimatedTaxPenalty?: number;

  readonly overflowStatements?: readonly OverflowTableSpec[];
}

export interface PinnedTemplateManifestEntry {
  readonly formId: string;
  readonly title: string;
  readonly taxYear: number;
  readonly file: string;
  readonly fieldsFile: string;
  readonly canonicalUrl: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly pageCount: number;
  readonly fieldCount: number;
  readonly pinnedAt: string;
}

export interface PinnedTemplateManifest {
  readonly taxYear: number;
  readonly note: string;
  readonly templates: Readonly<Record<string, PinnedTemplateManifestEntry>>;
}

export interface RenderForm1040Result {
  readonly primaryPdfBytes: Uint8Array;
  readonly overflowStatements: readonly OverflowTableSpec[];
  readonly pageCount: number;
  readonly hadXfa: boolean;
  readonly mode: PdfRenderMode;
  readonly filledFieldCount: number;
  readonly appliedSlots: Readonly<Record<string, string>>;
}

const PINNED_2025_DIR_URL = new URL('../../assets/irs/2025/', import.meta.url);

export async function loadPinnedForm1040Template2025(): Promise<Uint8Array> {
  const pdfPath = fileURLToPath(new URL('f1040.pdf', PINNED_2025_DIR_URL));
  return new Uint8Array(await readFile(pdfPath));
}

export async function loadPinnedForm1040Manifest2025(): Promise<PinnedTemplateManifest> {
  const manifestPath = fileURLToPath(new URL('manifest.json', PINNED_2025_DIR_URL));
  const raw = await readFile(manifestPath, 'utf8');
  return JSON.parse(raw) as PinnedTemplateManifest;
}

export function verifyTemplateSha256(bytes: Uint8Array, expectedSha256: string): string {
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== expectedSha256) {
    throw new Error(
      `Template SHA-256 mismatch: expected ${expectedSha256}, received ${actual}`,
    );
  }
  return actual;
}

function buildSlotDefinitions(filingStatus: Form1040FilingStatus): SlotDefinition[] {
  const isJoint = filingStatus === 'MFJ';
  const isMfs = filingStatus === 'MFS';

  return [
    {
      boxId: 'f1040.header.slot_primary_name',
      fieldName: F1040_2025_SLOTS['f1040.header.slot_primary_name'],
      defaultPlaceholderWhenOmitted: true,
    },
    {
      boxId: 'f1040.header.slot_primary_surname',
      fieldName: F1040_2025_SLOTS['f1040.header.slot_primary_surname'],
      defaultPlaceholderWhenOmitted: true,
    },
    {
      boxId: 'f1040.header.slot_primary_id',
      fieldName: F1040_2025_SLOTS['f1040.header.slot_primary_id'],
      defaultPlaceholderWhenOmitted: true,
    },
    {
      boxId: 'f1040.header.slot_spouse_name',
      fieldName: F1040_2025_SLOTS['f1040.header.slot_spouse_name'],
      defaultPlaceholderWhenOmitted: isJoint,
    },
    {
      boxId: 'f1040.header.slot_spouse_surname',
      fieldName: F1040_2025_SLOTS['f1040.header.slot_spouse_surname'],
      defaultPlaceholderWhenOmitted: isJoint,
    },
    {
      boxId: 'f1040.header.slot_spouse_id',
      fieldName: F1040_2025_SLOTS['f1040.header.slot_spouse_id'],
      defaultPlaceholderWhenOmitted: isJoint || isMfs,
    },
    {
      boxId: 'f1040.header.slot_residence_line1',
      fieldName: F1040_2025_SLOTS['f1040.header.slot_residence_line1'],
      defaultPlaceholderWhenOmitted: true,
    },
    {
      boxId: 'f1040.header.slot_residence_unit',
      fieldName: F1040_2025_SLOTS['f1040.header.slot_residence_unit'],
      defaultPlaceholderWhenOmitted: false,
    },
    {
      boxId: 'f1040.header.slot_residence_city',
      fieldName: F1040_2025_SLOTS['f1040.header.slot_residence_city'],
      defaultPlaceholderWhenOmitted: true,
    },
    {
      boxId: 'f1040.header.slot_residence_state',
      fieldName: F1040_2025_SLOTS['f1040.header.slot_residence_state'],
      defaultPlaceholderWhenOmitted: false,
    },
    {
      boxId: 'f1040.header.slot_residence_postal',
      fieldName: F1040_2025_SLOTS['f1040.header.slot_residence_postal'],
      defaultPlaceholderWhenOmitted: false,
    },
    {
      boxId: 'f1040.header.slot_foreign_country',
      fieldName: F1040_2025_SLOTS['f1040.header.slot_foreign_country'],
      defaultPlaceholderWhenOmitted: false,
    },
    {
      boxId: 'f1040.header.slot_foreign_region',
      fieldName: F1040_2025_SLOTS['f1040.header.slot_foreign_region'],
      defaultPlaceholderWhenOmitted: false,
    },
    {
      boxId: 'f1040.header.slot_foreign_postal',
      fieldName: F1040_2025_SLOTS['f1040.header.slot_foreign_postal'],
      defaultPlaceholderWhenOmitted: false,
    },
    {
      boxId: 'f1040.header.slot_mfs_spouse_name',
      fieldName: F1040_2025_SLOTS['f1040.header.slot_mfs_spouse_name'],
      defaultPlaceholderWhenOmitted: isMfs,
    },
    {
      boxId: 'f1040.header.slot_qualifying_child_name',
      fieldName: F1040_2025_SLOTS['f1040.header.slot_qualifying_child_name'],
      defaultPlaceholderWhenOmitted: false,
    },
    {
      boxId: 'f1040.refund.slot_deposit_transit',
      fieldName: F1040_2025_SLOTS['f1040.refund.slot_deposit_transit'],
      defaultPlaceholderWhenOmitted: false,
    },
    {
      boxId: 'f1040.refund.slot_deposit_acct',
      fieldName: F1040_2025_SLOTS['f1040.refund.slot_deposit_acct'],
      defaultPlaceholderWhenOmitted: false,
    },
  ];
}

/**
 * Renders an XFA-stripped, flattened (and optionally watermarked) Form 1040 PDF
 * from whole-dollar Tier 0 inputs and optional zero-identity slot overlays.
 */
export async function renderForm1040Pdf(
  input: Form1040Tier0PdfInput,
  options: RenderPdfOptions,
): Promise<RenderForm1040Result> {
  const templateBytes = options.templateBytes ?? (await loadPinnedForm1040Template2025());
  const { pdfDoc, form, font, hadXfa } = await loadXfaSafePdf(templateBytes);

  let filledFieldCount = 0;

  // 1. Filing status checkboxes (mutually exclusive, with runtime onValue verification)
  const statuses: readonly Form1040FilingStatus[] = ['SINGLE', 'MFJ', 'MFS', 'HOH', 'QSS'];
  for (const status of statuses) {
    setCheckboxValue(
      form,
      F1040_2025_FILING_STATUS_CHECKBOXES[status],
      status === input.filingStatus,
      { onValue: F1040_2025_FILING_STATUS_ON_VALUES[status] },
    );
    filledFieldCount += 1;
  }

  // 2. Boolean & conditional checkboxes
  const checkboxAssignments: ReadonlyArray<readonly [string, boolean]> = [
    [
      F1040_2025_CHECKBOXES.usMainHomeMoreThanHalfYear,
      Boolean(input.usMainHomeMoreThanHalfYear),
    ],
    [F1040_2025_CHECKBOXES.digitalAssetsYes, input.digitalAssets === 'yes'],
    [F1040_2025_CHECKBOXES.digitalAssetsNo, input.digitalAssets === 'no'],
    [F1040_2025_CHECKBOXES.scheduleDNotRequired, Boolean(input.scheduleDNotRequired)],
    [
      F1040_2025_CHECKBOXES.taxpayerCanBeClaimedAsDependent,
      Boolean(input.taxpayerCanBeClaimedAsDependent),
    ],
    [
      F1040_2025_CHECKBOXES.spouseCanBeClaimedAsDependent,
      Boolean(input.spouseCanBeClaimedAsDependent),
    ],
    [F1040_2025_CHECKBOXES.spouseItemizesSeparately, Boolean(input.spouseItemizesSeparately)],
    [F1040_2025_CHECKBOXES.dualStatusAlien, Boolean(input.dualStatusAlien)],
    [F1040_2025_CHECKBOXES.taxpayerAge65OrOlder, Boolean(input.taxpayerAge65OrOlder)],
    [F1040_2025_CHECKBOXES.taxpayerIsBlind, Boolean(input.taxpayerIsBlind)],
    [F1040_2025_CHECKBOXES.spouseAge65OrOlder, Boolean(input.spouseAge65OrOlder)],
    [F1040_2025_CHECKBOXES.spouseIsBlind, Boolean(input.spouseIsBlind)],
  ];

  for (const [fieldName, checked] of checkboxAssignments) {
    setCheckboxValue(form, fieldName, checked);
    filledFieldCount += 1;
  }

  // 3. Opaque zero-identity header & deposit slots
  const resolvedSlots = resolveSlotOverlay(
    buildSlotDefinitions(input.filingStatus),
    options.slotOverlay,
    options.defaultSlotPlaceholder ?? DEFAULT_IDENTITY_SLOT_PLACEHOLDER,
  );
  const appliedSlots: Record<string, string> = {};
  for (const slot of resolvedSlots) {
    setTextFieldValue(form, slot.fieldName, slot.value, {
      fontSize: 8,
      allowUncombOnOverflow: true,
    });
    appliedSlots[slot.boxId] = slot.value;
    filledFieldCount += 1;
  }

  // 4. Derive default Form 1040 line carry-forwards when not explicitly supplied
  const line11b = input.line11bAdjustedGrossIncome ?? input.line11aAdjustedGrossIncome;
  const line14 =
    input.line14TotalDeductions ??
    (input.line12eDeductions !== undefined
      ? input.line12eDeductions +
        (input.line13aQbiDeduction ?? 0) +
        (input.line13bAdditionalDeductions ?? 0)
      : undefined);
  const line18 =
    input.line18TaxPlusSchedule2 ??
    (input.line16Tax !== undefined
      ? input.line16Tax + (input.line17Schedule2Line3Tax ?? 0)
      : undefined);
  const line21 =
    input.line21TotalCredits ??
    (input.line19ChildTaxCredit !== undefined || input.line20Schedule3Line8Credits !== undefined
      ? (input.line19ChildTaxCredit ?? 0) + (input.line20Schedule3Line8Credits ?? 0)
      : undefined);
  const line22 =
    input.line22TaxAfterCredits ??
    (line18 !== undefined ? Math.max(0, line18 - (line21 ?? 0)) : undefined);

  const numericLines: ReadonlyArray<readonly [string, number | undefined]> = [
    [F1040_2025_LINES.line1a, input.line1aWages],
    [F1040_2025_LINES.line1b, input.line1bHouseholdWages],
    [F1040_2025_LINES.line1c, input.line1cTipIncome],
    [F1040_2025_LINES.line1d, input.line1dMedicaidWaiver],
    [F1040_2025_LINES.line1e, input.line1eDependentCareBenefits],
    [F1040_2025_LINES.line1f, input.line1fAdoptionBenefits],
    [F1040_2025_LINES.line1g, input.line1gWagesForm8919],
    [F1040_2025_LINES.line1h, input.line1hOtherEarnedIncome],
    [F1040_2025_LINES.line1i, input.line1iNontaxableCombatPay],
    [F1040_2025_LINES.line1z, input.line1zTotalWages],
    [F1040_2025_LINES.line2a, input.line2aTaxExemptInterest],
    [F1040_2025_LINES.line2b, input.line2bTaxableInterest],
    [F1040_2025_LINES.line3a, input.line3aQualifiedDividends],
    [F1040_2025_LINES.line3b, input.line3bOrdinaryDividends],
    [F1040_2025_LINES.line4a, input.line4aIraDistributions],
    [F1040_2025_LINES.line4b, input.line4bTaxableIraDistributions],
    [F1040_2025_LINES.line5a, input.line5aPensionsAnnuities],
    [F1040_2025_LINES.line5b, input.line5bTaxablePensionsAnnuities],
    [F1040_2025_LINES.line6a, input.line6aSocialSecurityBenefits],
    [F1040_2025_LINES.line6b, input.line6bTaxableSocialSecurity],
    [F1040_2025_LINES.line7a, input.line7aCapitalGainOrLoss],
    [F1040_2025_LINES.line8, input.line8AdditionalIncome],
    [F1040_2025_LINES.line9, input.line9TotalIncome],
    [F1040_2025_LINES.line10, input.line10AdjustmentsToIncome],
    [F1040_2025_LINES.line11a, input.line11aAdjustedGrossIncome],
    [F1040_2025_LINES.line11b, line11b],
    [F1040_2025_LINES.line12e, input.line12eDeductions],
    [F1040_2025_LINES.line13a, input.line13aQbiDeduction],
    [F1040_2025_LINES.line13b, input.line13bAdditionalDeductions],
    [F1040_2025_LINES.line14, line14],
    [F1040_2025_LINES.line15, input.line15TaxableIncome],
    [F1040_2025_LINES.line16, input.line16Tax],
    [F1040_2025_LINES.line17, input.line17Schedule2Line3Tax],
    [F1040_2025_LINES.line18, line18],
    [F1040_2025_LINES.line19, input.line19ChildTaxCredit],
    [F1040_2025_LINES.line20, input.line20Schedule3Line8Credits],
    [F1040_2025_LINES.line21, line21],
    [F1040_2025_LINES.line22, line22],
    [F1040_2025_LINES.line23, input.line23OtherTaxes],
    [F1040_2025_LINES.line24, input.line24TotalTax],
    [F1040_2025_LINES.line25a, input.line25aWithheldW2],
    [F1040_2025_LINES.line25b, input.line25bWithheld1099],
    [F1040_2025_LINES.line25c, input.line25cWithheldOther],
    [F1040_2025_LINES.line25d, input.line25dTotalWithheld],
    [F1040_2025_LINES.line26, input.line26EstimatedTaxPayments],
    [F1040_2025_LINES.line27a, input.line27aEarnedIncomeCredit],
    [F1040_2025_LINES.line28, input.line28AdditionalChildTaxCredit],
    [F1040_2025_LINES.line29, input.line29AmericanOpportunityCredit],
    [F1040_2025_LINES.line30, input.line30RefundableAdoptionCredit],
    [F1040_2025_LINES.line31, input.line31Schedule3Line15Payments],
    [F1040_2025_LINES.line32, input.line32TotalOtherPayments],
    [F1040_2025_LINES.line33, input.line33TotalPayments],
    [F1040_2025_LINES.line34, input.line34Overpaid],
    [F1040_2025_LINES.line35a, input.line35aRefunded],
    [F1040_2025_LINES.line36, input.line36AppliedToNextYearEstimatedTax],
    [F1040_2025_LINES.line37, input.line37AmountYouOwe],
    [F1040_2025_LINES.line38, input.line38EstimatedTaxPenalty],
  ];

  for (const [fieldName, amountDollars] of numericLines) {
    if (amountDollars === undefined) continue;
    setRightAlignedDollarField(form, fieldName, amountDollars, { fontSize: 9 });
    filledFieldCount += 1;
  }

  // 5. Overflow check, updateFieldAppearances(font), and flatten()
  finalizeXfaSafeForm(form, font);

  // 6. Optional draft watermark applied AFTER flatten()
  if (options.mode === 'draft_watermarked') {
    await applyDraftWatermark(pdfDoc, { text: options.watermarkText });
  }

  const primaryPdfBytes = await pdfDoc.save();
  return {
    primaryPdfBytes,
    overflowStatements: input.overflowStatements ?? [],
    pageCount: pdfDoc.getPageCount(),
    hadXfa,
    mode: options.mode,
    filledFieldCount,
    appliedSlots,
  };
}
