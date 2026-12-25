import {
  FILING_STATUSES,
  FORM_IDS,
  HOUSING_LOCALITY_CODES,
  type AuthorityRef,
  type TaxYear,
} from '../types/index.js';
import { CAPABILITY_MANIFEST_2025, RULESET_2025 } from './2025/index.js';
import { CAPABILITY_MANIFEST_2026, RULESET_2026 } from './2026/index.js';
import type { TaxYearRuleset } from './types.js';

/** Registry of all supported Federal tax-year rulesets. */
export const RULESETS: Readonly<Record<TaxYear, TaxYearRuleset>> = {
  2025: RULESET_2025,
  2026: RULESET_2026,
};

/**
 * Returns the typed `TaxYearRuleset` for `year`, throwing `RangeError` for unsupported tax years.
 */
export function getRuleset(year: TaxYear): TaxYearRuleset {
  const ruleset = (RULESETS as Partial<Record<number, TaxYearRuleset>>)[year];
  if (ruleset === undefined) {
    throw new RangeError(`Unsupported tax year ruleset: ${String(year)}`);
  }
  return ruleset;
}

/** Collects every `AuthorityRef` embedded in a `TaxYearRuleset` for manifest integrity verification. */
export function collectAuthorityRefs(ruleset: TaxYearRuleset): AuthorityRef[] {
  const refs: AuthorityRef[] = [];

  for (const status of FILING_STATUSES) {
    for (const bracket of ruleset.ordinaryBrackets[status]) {
      refs.push(bracket.authority);
    }
    refs.push(ruleset.qdcgtw[status].authority);
    refs.push(ruleset.standardDeduction.baseByStatus[status].authority);
    refs.push(ruleset.standardDeduction.additionalAgedOrBlindByStatus[status].authority);
    refs.push(ruleset.nonItemizerCharitableCap.byFilingStatus[status].authority);
    refs.push(ruleset.scheduleA.saltBaseCapByStatus[status].authority);
    refs.push(ruleset.scheduleA.saltFloorByStatus[status].authority);
    refs.push(ruleset.scheduleA.saltMagiThresholdByStatus[status].authority);
    refs.push(ruleset.scheduleA.sec68Bracket37ThresholdByStatus[status].authority);
    refs.push(ruleset.seniorDeduction.magiThresholdByStatus[status].authority);
    refs.push(ruleset.qbi.thresholdByStatus[status].authority);
    refs.push(ruleset.qbi.phaseInRangeByStatus[status].authority);
    refs.push(ruleset.childTaxCredit.phaseoutThresholdByStatus[status].authority);
    refs.push(ruleset.capitalGains.netLossDeductionCapByStatus[status].authority);
    refs.push(ruleset.passiveRental.specialAllowanceByStatus[status].authority);
    refs.push(ruleset.passiveRental.magiPhaseoutStartByStatus[status].authority);
    refs.push(ruleset.additionalMedicareTax.thresholdByStatus[status].authority);
    refs.push(ruleset.niit.thresholdByStatus[status].authority);
    refs.push(ruleset.amt.exemptionByStatus[status].authority);
    refs.push(ruleset.amt.phaseoutThresholdByStatus[status].authority);
    refs.push(ruleset.amt.rate28ThresholdByStatus[status].authority);
    refs.push(ruleset.foreignTaxCredit.sec904jDirectCreditCapByStatus[status].authority);
    refs.push(ruleset.fatcaForm8938.domesticYearEndThresholdByStatus[status].authority);
    refs.push(ruleset.fatcaForm8938.domesticAnyDayThresholdByStatus[status].authority);
    refs.push(ruleset.fatcaForm8938.abroadYearEndThresholdByStatus[status].authority);
    refs.push(ruleset.fatcaForm8938.abroadAnyDayThresholdByStatus[status].authority);
  }

  for (const locality of HOUSING_LOCALITY_CODES) {
    refs.push(ruleset.foreignEarnedIncome.housingLimitByLocalityDollars[locality].authority);
  }

  refs.push(
    ruleset.standardDeduction.dependentMinimumDollars.authority,
    ruleset.standardDeduction.dependentEarnedIncomeAddonDollars.authority,
    ruleset.standardDeduction.mfsSpouseItemizesZeroRule.authority,
    ruleset.nonItemizerCharitableCap.enabled.authority,
    ruleset.payroll.oasdiWageBaseDollars.authority,
    ruleset.payroll.oasdiEmployeeRateBps.authority,
    ruleset.payroll.oasdiMaxEmployeeWithholdingCents.authority,
    ruleset.payroll.medicareEmployeeRateBps.authority,
    ruleset.scopeGates.taxTableCeilingDollars.authority,
    ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.authority,
    ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.authority,
    ruleset.scopeGates.eitc.investmentIncomeLimitDollars.authority,
    ruleset.scopeGates.eitc.maxAgiSingleOrHohOrQssDollars.authority,
    ruleset.scopeGates.eitc.maxAgiMfjDollars.authority,
    ruleset.scheduleA.medicalFloorBps.authority,
    ruleset.scheduleA.saltPhaseoutRateBps.authority,
    ruleset.scheduleA.charitableAgiFloorBps.authority,
    ruleset.scheduleA.charitableCashAgiCeilingBps.authority,
    ruleset.scheduleA.charitableNonCashAgiCeilingBps.authority,
    ruleset.scheduleA.sec68Enabled.authority,
    ruleset.scheduleA.sec68ReductionNumerator.authority,
    ruleset.scheduleA.sec68ReductionDenominator.authority,
    ruleset.seniorDeduction.enabled.authority,
    ruleset.seniorDeduction.amountPerQualifyingIndividualDollars.authority,
    ruleset.seniorDeduction.phaseoutRateBps.authority,
    ruleset.selfEmployment.netEarningsFactorBps.authority,
    ruleset.selfEmployment.oasdiSeRateBps.authority,
    ruleset.selfEmployment.medicareSeRateBps.authority,
    ruleset.selfEmployment.halfSeDeductionBps.authority,
    ruleset.selfEmployment.seFilingThresholdDollars.authority,
    ruleset.selfEmployment.simplifiedHomeOfficeRatePerSqFtDollars.authority,
    ruleset.selfEmployment.simplifiedHomeOfficeMaxSqFt.authority,
    ruleset.selfEmployment.sepMaxContributionDollars.authority,
    ruleset.selfEmployment.sepEffectiveRateBps.authority,
    ruleset.qbi.deductionRateBps.authority,
    ruleset.qbi.activeMinimumDeductionDollars.authority,
    ruleset.qbi.activeMinimumQbiThresholdDollars.authority,
    ruleset.childTaxCredit.ctcPerChildDollars.authority,
    ruleset.childTaxCredit.actcMaxPerChildDollars.authority,
    ruleset.childTaxCredit.actcEarnedIncomeThresholdDollars.authority,
    ruleset.childTaxCredit.actcEarnedIncomeRateBps.authority,
    ruleset.childTaxCredit.odcPerDependentDollars.authority,
    ruleset.childTaxCredit.phaseoutPerThousandDollars.authority,
    ruleset.hsa.selfLimitDollars.authority,
    ruleset.hsa.familyLimitDollars.authority,
    ruleset.hsa.catchUpAge55Dollars.authority,
    ruleset.hsa.dpcSelfMonthlyCapDollars.authority,
    ruleset.hsa.dpcFamilyMonthlyCapDollars.authority,
    ruleset.hsa.acaBronzeCatastrophicEligible.authority,
    ruleset.capitalGains.unrecapturedSec1250RateBps.authority,
    ruleset.capitalGains.collectibles28PctRateBps.authority,
    ruleset.capitalGains.form8949DirectRowLimit.authority,
    ruleset.passiveRental.phaseoutRateBps.authority,
    ruleset.passiveRental.scheduleEDirectPropertyLimit.authority,
    ruleset.passiveRental.excludeHalfSeTaxFromPalMagi.authority,
    ruleset.additionalMedicareTax.rateBps.authority,
    ruleset.additionalMedicareTax.employerWithholdingThresholdDollars.authority,
    ruleset.niit.rateBps.authority,
    ruleset.amt.rate26Bps.authority,
    ruleset.amt.rate28Bps.authority,
    ruleset.amt.phaseoutRateBps.authority,
    ruleset.foreignEarnedIncome.maxExclusionDollars.authority,
    ruleset.foreignEarnedIncome.housingBaseRateBps.authority,
    ruleset.foreignEarnedIncome.housingStandardCapRateBps.authority,
    ruleset.foreignEarnedIncome.housingBaseAnnualDollars.authority,
    ruleset.foreignEarnedIncome.housingStandardCapAnnualDollars.authority,
    ruleset.foreignEarnedIncome.daysInTaxYear.authority,
    ruleset.foreignEarnedIncome.pptRequiredForeignDays.authority,
    ruleset.foreignTaxCredit.carrybackYears.authority,
    ruleset.foreignTaxCredit.carryforwardYears.authority,
    ruleset.foreignTaxCredit.qdcgtwAdjustmentExemptForeignGainCapDollars.authority,
    ruleset.foreignTaxCredit.topOrdinaryRateBps.authority,
    ruleset.form8606.line10RatioDecimalPlaces.authority,
    ruleset.form8606.iraAnnualContributionLimitUnder50Dollars.authority,
    ruleset.form8606.iraCatchUpAge50Dollars.authority,
    ruleset.espp.qualifyingGrantHoldingYears.authority,
    ruleset.espp.qualifyingTransferHoldingYears.authority,
    ruleset.espp.maxStatutoryDiscountBps.authority,
    ruleset.espp.form8949CodeBAuthority,
    ruleset.espp.schedule1Line8kAuthority
  );

  for (const formId of FORM_IDS) {
    refs.push(ruleset.capabilityManifest.forms[formId].authority);
  }

  return refs;
}

export * from './types.js';
export {
  RULESET_2025,
  CAPABILITY_MANIFEST_2025,
  ORDINARY_BRACKETS_2025,
  QDCGTW_2025,
  STANDARD_DEDUCTION_2025,
  NON_ITEMIZER_CHARITABLE_CAP_2025,
  PAYROLL_2025,
  SCOPE_GATES_2025,
} from './2025/index.js';
export {
  RULESET_2026,
  CAPABILITY_MANIFEST_2026,
  ORDINARY_BRACKETS_2026,
  QDCGTW_2026,
  STANDARD_DEDUCTION_2026,
  NON_ITEMIZER_CHARITABLE_CAP_2026,
  PAYROLL_2026,
  SCOPE_GATES_2026,
} from './2026/index.js';
