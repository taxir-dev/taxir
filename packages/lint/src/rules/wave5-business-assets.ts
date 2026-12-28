import {
  ZERO_DOLLARS,
  type ComputedFederalReturn,
  type LintCode,
  type LintFinding,
  type TaxIRReturnInput,
  type TaxYearRuleset,
} from '@taxir/core';

/** All 10 Wave 5 lint codes emitted by `evaluateWave5BusinessAssetsLint`. */
export const WAVE5_LINT_CODES = [
  'ERR_FORM_8829_CONFLICTS_WITH_SIMPLIFIED',
  'ERR_FORM_8829_INVALID_SQFT',
  'WARN_FORM_4562_LISTED_PROPERTY_50_PCT_OR_LESS',
  'INFO_FORM_4562_MID_QUARTER_CONVENTION_APPLIED',
  'INFO_FORM_4562_SEC179_CARRYFORWARD_GENERATED',
  'INFO_FORM_4562_AMT_ADJUSTMENT_APPLIED',
  'INFO_FORM_8829_SCHEDULE_A_SPLIT_APPLIED',
  'INFO_FORM_8829_CARRYOVER_GENERATED',
  'INFO_FORM_4797_SEC1245_RECAPTURE_APPLIED',
  'INFO_FORM_4797_SEC1231_LOOKBACK_RECAPTURED',
] as const satisfies readonly LintCode[];

export type Wave5LintCode = (typeof WAVE5_LINT_CODES)[number];

/** Evaluates Wave 5 Form 4562, Form 8829, and Form 4797 validation & advisory findings. */
export function evaluateWave5BusinessAssetsLint(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  computed?: ComputedFederalReturn
): LintFinding[] {
  const findings: LintFinding[] = [];
  const f4562Auth = ruleset.capabilityManifest.forms.F4562.authority;
  const f8829Auth = ruleset.capabilityManifest.forms.F8829.authority;
  const f4797Auth = ruleset.capabilityManifest.forms.F4797.authority;

  // --- Form 4562 checks ---
  const minListedBps = ruleset.depreciation4562.listedPropertyMinBusinessUseBps.value;
  if (input.depreciation4562 !== undefined) {
    const disqPointers: string[] = [];
    input.depreciation4562.assets.forEach((asset, idx) => {
      if (asset.listedPropertyType !== 'NONE' && asset.businessUseBps <= minListedBps) {
        disqPointers.push(`/depreciation4562/assets/${idx}/businessUseBps`);
      }
    });
    if (disqPointers.length > 0) {
      findings.push({
        code: 'WARN_FORM_4562_LISTED_PROPERTY_50_PCT_OR_LESS',
        severity: 'WARNING',
        message:
          'Listed property business use is 50% or less (IRC § 280F(b)); § 179 and bonus depreciation are disallowed and ADS straight-line depreciation is required.',
        pointers: disqPointers,
        authorityRef: f4562Auth,
      });
    }
  }

  const f4562Out = computed?.forms.form4562;
  if (f4562Out !== undefined && f4562Out.isAttached) {
    if (f4562Out.usedMidQuarterConvention) {
      findings.push({
        code: 'INFO_FORM_4562_MID_QUARTER_CONVENTION_APPLIED',
        severity: 'INFO',
        message:
          'Mid-quarter MACRS convention applied because Q4 personal property basis exceeded 40% (or was forced).',
        pointers: ['/depreciation4562/assets'],
        authorityRef: f4562Auth,
      });
    }
    if (f4562Out.section179CarryforwardOutDollars > ZERO_DOLLARS) {
      findings.push({
        code: 'INFO_FORM_4562_SEC179_CARRYFORWARD_GENERATED',
        severity: 'INFO',
        message: `Section 179 business-income limit generated a $${f4562Out.section179CarryforwardOutDollars.toLocaleString('en-US')} carryforward to next year.`,
        pointers: ['/depreciation4562/assets'],
        authorityRef: f4562Auth,
      });
    }
    if (f4562Out.amtDepreciationAdjustmentLine2lDollars !== ZERO_DOLLARS) {
      findings.push({
        code: 'INFO_FORM_4562_AMT_ADJUSTMENT_APPLIED',
        severity: 'INFO',
        message: `Form 6251 Line 2l AMT depreciation adjustment of $${f4562Out.amtDepreciationAdjustmentLine2lDollars.toLocaleString('en-US')} applied for non-bonus GDS 200% DB personal property.`,
        pointers: ['/depreciation4562/assets'],
        authorityRef: f4562Auth,
      });
    }
  }

  // --- Form 8829 checks ---
  const bizByRef = new Map(input.income.scheduleC.map((b) => [b.biz_ref, b]));
  if (input.homeOffice8829 !== undefined) {
    input.homeOffice8829.forEach((ho, idx) => {
      const biz = bizByRef.get(ho.biz_ref);
      if (biz !== undefined && biz.simplifiedHomeOfficeSqFt > 0) {
        findings.push({
          code: 'ERR_FORM_8829_CONFLICTS_WITH_SIMPLIFIED',
          severity: 'ERROR',
          message: `Business "${ho.biz_ref}" claims both simplified home office (Schedule C Line 30) and actual Form 8829 expenses; choose one method.`,
          pointers: [`/homeOffice8829/${idx}/biz_ref`],
          authorityRef: f8829Auth,
        });
      }
      if (ho.officeSqFt > ho.totalHomeSqFt) {
        findings.push({
          code: 'ERR_FORM_8829_INVALID_SQFT',
          severity: 'ERROR',
          message: `Form 8829 entry "${ho.home_office_ref}" has officeSqFt (${ho.officeSqFt}) exceeding totalHomeSqFt (${ho.totalHomeSqFt}).`,
          pointers: [`/homeOffice8829/${idx}/officeSqFt`, `/homeOffice8829/${idx}/totalHomeSqFt`],
          authorityRef: f8829Auth,
        });
      }
    });
  }

  const f8829Out = computed?.forms.form8829;
  if (f8829Out !== undefined && f8829Out.isAttached) {
    if (
      f8829Out.totalScheduleAMortgageInterestOffsetDollars > ZERO_DOLLARS ||
      f8829Out.totalScheduleARealEstateTaxOffsetDollars > ZERO_DOLLARS
    ) {
      findings.push({
        code: 'INFO_FORM_8829_SCHEDULE_A_SPLIT_APPLIED',
        severity: 'INFO',
        message:
          'Home office mortgage interest and/or real estate taxes allocated to Form 8829 were deducted from Schedule A to prevent double counting.',
        pointers: ['/homeOffice8829', '/deductions/itemized'],
        authorityRef: f8829Auth,
      });
    }
    const hasCarryover = f8829Out.businesses.some(
      (b) =>
        b.carryoverOperatingOutLine43Dollars > ZERO_DOLLARS ||
        b.carryoverDepreciationOutLine44Dollars > ZERO_DOLLARS
    );
    if (hasCarryover) {
      findings.push({
        code: 'INFO_FORM_8829_CARRYOVER_GENERATED',
        severity: 'INFO',
        message:
          'Form 8829 tentative profit limit generated operating (Line 43) and/or depreciation (Line 44) carryovers to next year.',
        pointers: ['/homeOffice8829'],
        authorityRef: f8829Auth,
      });
    }
  }

  // --- Form 4797 checks ---
  const f4797Out = computed?.forms.form4797;
  if (f4797Out !== undefined && f4797Out.isAttached) {
    if (f4797Out.partIIIRecaptureOrdinaryLine13Dollars > ZERO_DOLLARS) {
      findings.push({
        code: 'INFO_FORM_4797_SEC1245_RECAPTURE_APPLIED',
        severity: 'INFO',
        message: `Form 4797 Part III recaptured $${f4797Out.partIIIRecaptureOrdinaryLine13Dollars.toLocaleString('en-US')} as ordinary income (Schedule 1 Line 4).`,
        pointers: ['/businessPropertySales4797/dispositions'],
        authorityRef: f4797Auth,
      });
    }
    if (f4797Out.partIPrior5YearLossRecaptureLine8Dollars > ZERO_DOLLARS) {
      findings.push({
        code: 'INFO_FORM_4797_SEC1231_LOOKBACK_RECAPTURED',
        severity: 'INFO',
        message: `Form 4797 Line 8 recaptured $${f4797Out.partIPrior5YearLossRecaptureLine8Dollars.toLocaleString('en-US')} of § 1231 gain as ordinary income under the 5-year lookback rule.`,
        pointers: ['/businessPropertySales4797/prior5YearNonrecapturedSec1231LossesCents'],
        authorityRef: f4797Auth,
      });
    }
  }

  return findings;
}
