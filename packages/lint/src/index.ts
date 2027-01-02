// @taxir/lint — Offline IRS business rules & reject code catalog
import {
  getRuleset,
  HARD_STOP_LINT_CODES,
  TAX_YEAR,
  type ComputedFederalReturn,
  type HardStopLintCode,
  type LintCode,
  type LintFinding,
  type LintReport,
  type LintSeverity,
  type RejectRemediation,
  type TaxIRReturnInput,
} from '@taxir/core';
import {
  evaluateFbarAndAnomalies,
  FBAR_THRESHOLD_CENTS,
  W2_ADDITIONAL_MEDICARE_RATE_BPS,
  W2_ADDITIONAL_MEDICARE_THRESHOLD_CENTS,
  W2_WITHHOLDING_TOLERANCE_CENTS,
  check1099WithholdingPayerHydration,
  checkDivQualifiedExceedsOrdinary,
  checkFbarRequired,
  checkLine12fAttestation,
  checkMfsSpouseItemizes,
  checkSingleEmployerExcessSs,
  checkW2BoxConsistency,
} from './rules/fbar-and-anomalies.js';
import {
  CAPITAL_ASSETS_LINT_CODES,
  checkBoxTermConsistency,
  checkForm8949Exception2StatementAdvisory,
  checkScheduleDTaxWorksheetAdvisory,
  checkSpecialRateBucketsLongTermOnly,
  checkWashSaleAdjustmentSign,
  checkZeroBasisEquityLot,
  evaluateCapitalAssetsLint,
  type CapitalAssetsLintCode,
  type CapitalAssetsLintFinding,
} from './rules/capital-assets.js';
import {
  ESPP_LINT_CODES,
  checkEsppDateOrder,
  checkEsppDiscountLimit,
  checkEsppMissing1099BReportedBasis,
  checkEsppSchedule1Line8kAdvisory,
  checkEsppW2Reconciliation,
  evaluateEsppLint,
  type EsppLintCode,
  type EsppLintFinding,
} from './rules/espp.js';
import {
  TIER2_RENTALS_PAL_LINT_CODES,
  checkPalLossSuspendedCarryforward,
  checkScheduleEInsuranceCoveragePeriod,
  checkScheduleEPersonalUseVacationHomeLimit,
  checkScheduleERealEstateProUnverified,
  evaluateTier2RentalsPalLint,
  type Tier2RentalsPalLintCode,
  type Tier2RentalsPalLintContext,
  type Tier2RentalsPalLintFinding,
} from './rules/tier2-rentals-pal.js';
import {
  TIER2_SURTAXES_AMT_LINT_CODES,
  checkForm6251SaltDrivenAmtApplied,
  checkForm8959Qss200kThresholdApplied,
  checkForm8960Qss250kThresholdApplied,
  evaluateTier2SurtaxesAmtLint,
  type Tier2SurtaxesAmtLintCode,
  type Tier2SurtaxesAmtLintContext,
} from './rules/tier2-surtaxes-amt.js';
import {
  TIER3_FEIE_2555_LINT_CODES,
  checkForm2555ActcBarred,
  checkForm2555FeitwStackingApplied,
  checkForm2555PptDaysBelow330,
  checkForm2555RevokedWithin5Years,
  checkForm2555UsGovtDisqualified,
  checkTotalizationSeExemptionApplied,
  evaluateTier3Feie2555Lint,
  type Tier3Feie2555LintCode,
  type Tier3Feie2555LintContext,
  type Tier3Feie2555LintFinding,
} from './rules/tier3-feie-2555.js';
import {
  TIER3_FTC_1116_LINT_CODES,
  checkForm1116CarryoverGenerated,
  checkForm1116DeductionAndCreditConflict,
  checkForm1116Form2555ScaleDownApplied,
  checkForm1116Sec901jSanctionedCountry,
  checkForm1116Sec904jDirectBypass,
  evaluateTier3Ftc1116Lint,
  type Tier3Ftc1116LintCode,
  type Tier3Ftc1116LintComputedArg,
  type Tier3Ftc1116LintContext,
} from './rules/tier3-ftc-1116.js';
import {
  TIER3_FORM_8938_8606_LINT_CODES,
  checkForm86061099RReconciliation,
  checkForm8606ExcessIraContribution,
  checkForm8606ProRataTaxableConversion,
  checkForm8938FbarRequired,
  checkForm8938ThresholdMet,
  evaluateTier3Form8938And8606Lint,
  type Tier3Form8938And8606LintCode,
  type Tier3Form8938And8606LintContext,
} from './rules/tier3-8938-8606.js';
import {
  checkCharitableFloorCarryoverAddBack,
  checkMfsSpouseItemizesValidation,
  checkSaltCapPhaseoutApplied,
  checkSchedule1AMfsDisqualifiedTipsOrOvertime,
  checkSchedule1ATipsSstbDisqualified,
  checkSchedule1AVehicleLoanDisqualified,
  checkScheduleALine8bLenderRef,
  checkSec68ItemizedCapApplied,
  evaluateObbbaItemizedLint,
  type ObbbaItemizedLintCode,
  type ObbbaItemizedLintFinding,
} from './rules/obbba-itemized.js';
import {
  check1099RPenaltyForm5329,
  check1099RTaxableNotDetermined,
  check1099RWithholdingPayerHydration,
  checkForm8867DueDiligence,
  checkHsaBox12WDoubleCount,
  checkHsaExcessContribution,
  checkQbiAgCoopUnsupported,
  checkQbiAggregationUnsupported,
  checkScheduleC1099Compliance,
  evaluateTier1SeQbiCreditsLint,
  type Tier1SeQbiCreditsLintContext,
} from './rules/tier1-se-qbi-credits.js';
import {
  evaluateScopeGates,
  deriveTier0IncomeDollars,
  PFIC_THRESHOLD_MFJ_CENTS,
  PFIC_THRESHOLD_OTHER_CENTS,
  SCOPE_GATE_CATALOG,
  checkAca8962Gate,
  checkEitcGate,
  checkIntlEntityOrGiftGate,
  checkKiddieTaxGate,
  checkObbbaSch1AGate,
  checkPficGate,
  checkResidencyAndDualStatus,
  checkUnsupportedComplexFormsGate,
  type ScopeGateCatalogEntry,
  type Tier0IncomeDollarsSummary,
} from './rules/scope-gate.js';
import {
  WAVE3_LINT_CODES,
  checkAmbiguousAgeBandConfirmation,
  checkEitcForm8867DueDiligence,
  checkForm8880Disqualified,
  checkScheduleAGamblingLossCapped,
  checkStudentLoanInterestMfsDisqualified,
  checkTraditionalIraExcessContribution,
  checkTraditionalIraPhaseoutApplied,
  checkWave3WithholdingPayerHydration,
  evaluateWave3Lint,
  type Wave3LintCode,
} from './rules/wave3-sch1-f8880-eic.js';
import {
  WAVE4_LINT_CODES,
  evaluateWave4Lint,
  type Wave4LintCode,
} from './rules/wave4-credits-penalties.js';
import {
  WAVE5_LINT_CODES,
  evaluateWave5BusinessAssetsLint,
  type Wave5LintCode,
} from './rules/wave5-business-assets.js';
import {
  WAVE6_LINT_CODES,
  evaluateWave6PassThroughLint,
  type Wave6LintCode,
} from './rules/wave6-pass-through.js';
import {
  WAVE7_LINT_CODES,
  evaluateWave7PolishLint,
  type Wave7LintCode,
} from './rules/wave7-polish.js';
import {
  explainIrsReject,
  IRS_REJECT_CATALOG,
  IRS_REJECT_CODES,
  type IrsRejectCode,
} from './rejects/catalog.js';

export const LINT_TAX_YEAR = TAX_YEAR;

function appendFindingWithMerge(findings: LintFinding[], incoming: LintFinding): void {
  if (
    incoming.code === 'INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED' ||
    incoming.code === 'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED' ||
    incoming.code === 'WARN_FBAR_REQUIRED' ||
    incoming.code === 'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED'
  ) {
    const existingIdx = findings.findIndex((item) => item.code === incoming.code);
    if (existingIdx !== -1) {
      const existing = findings[existingIdx]!;
      findings[existingIdx] = {
        ...existing,
        pointers: [...new Set([...existing.pointers, ...incoming.pointers])],
      };
      return;
    }
  }
  findings.push(incoming);
}

/**
 * Runs the deterministic `@taxir/lint` closed-world scope gate, FBAR advisory,
 * box consistency, and Tier 1 statutory validation suite against `input` (and optional `computed`).
 */
export function lintReturn(
  input: TaxIRReturnInput,
  computed?: ComputedFederalReturn
): LintReport {
  const ruleset = getRuleset(input.taxYear);

  const scopeFindings = evaluateScopeGates(input, computed);
  const anomalyFindings = evaluateFbarAndAnomalies(input, computed);
  const tier1SeQbiCreditsFindings = evaluateTier1SeQbiCreditsLint(input, ruleset, {
    form8889: computed?.forms.form8889,
    schedule8812: computed?.forms.schedule8812,
  });
  const obbbaItemizedFindings = evaluateObbbaItemizedLint(input, ruleset, computed?.forms.pass3);
  const capitalAssetsFindings = evaluateCapitalAssetsLint(input, ruleset);
  const esppFindings = evaluateEsppLint(input, ruleset, computed?.forms.espp);
  const tier2RentalsPalFindings = evaluateTier2RentalsPalLint(input, ruleset, {
    scheduleE: computed?.forms.scheduleE,
    form8582: computed?.forms.form8582,
  });
  const tier2SurtaxesAmtFindings = evaluateTier2SurtaxesAmtLint(input, ruleset, {
    form8959: computed?.forms.form8959,
    form8960: computed?.forms.form8960,
    form6251: computed?.forms.form6251,
    form1116: computed?.forms.form1116,
    form2555: computed?.forms.form2555,
    pass3: computed?.forms.pass3,
    regularTaxLine16Dollars: computed?.forms.f1040.line16Tax,
    agiDollars: computed?.forms.f1040.line11AdjustedGrossIncome,
  });
  const tier3Feie2555Findings = evaluateTier3Feie2555Lint(input, {
    form2555: computed?.forms.form2555,
    schedule8812: computed?.forms.schedule8812,
    taxableIncomeLine15Dollars: computed?.forms.f1040.line15TaxableIncome,
  });
  const tier3Ftc1116Findings = evaluateTier3Ftc1116Lint(input, {
    form1116: computed?.forms.form1116,
    form2555: computed?.forms.form2555,
    ruleset,
  });
  const tier3Form8938And8606Findings = evaluateTier3Form8938And8606Lint(input, ruleset, {
    form8938: computed?.forms.form8938,
    form8606: computed?.forms.form8606,
    form2555Attached: computed?.forms.form2555?.isAttached,
  });
  const wave3Findings = evaluateWave3Lint(input, ruleset, computed);
  const wave4Findings = evaluateWave4Lint(input, ruleset, computed);
  const wave5Findings = evaluateWave5BusinessAssetsLint(input, ruleset, computed);
  const wave6Findings = evaluateWave6PassThroughLint(input, ruleset, computed);
  const wave7Findings = evaluateWave7PolishLint(input, ruleset, computed);

  const findings: LintFinding[] = [...scopeFindings, ...anomalyFindings];
  for (const finding of [
    ...tier1SeQbiCreditsFindings,
    ...obbbaItemizedFindings,
    ...capitalAssetsFindings,
    ...esppFindings,
    ...tier2RentalsPalFindings,
    ...tier2SurtaxesAmtFindings,
    ...tier3Feie2555Findings,
    ...tier3Ftc1116Findings,
    ...tier3Form8938And8606Findings,
    ...wave3Findings,
    ...wave4Findings,
    ...wave5Findings,
    ...wave6Findings,
    ...wave7Findings,
  ]) {
    appendFindingWithMerge(findings, finding);
  }

  const blockedCodeSet = new Set<HardStopLintCode>();
  let hasBlockingError = false;

  for (const finding of findings) {
    if (finding.severity === 'HARD_BLOCK') {
      blockedCodeSet.add(finding.code as HardStopLintCode);
      hasBlockingError = true;
    } else if (finding.severity === 'ERROR') {
      hasBlockingError = true;
    }
  }

  const blockedCodes: HardStopLintCode[] = HARD_STOP_LINT_CODES.filter((code) =>
    blockedCodeSet.has(code)
  );

  return {
    taxYear: input.taxYear,
    passed: !hasBlockingError,
    hardBlocked: blockedCodes.length > 0,
    findings,
    blockedCodes,
  };
}

export {
  SCOPE_GATE_CATALOG,
  PFIC_THRESHOLD_MFJ_CENTS,
  PFIC_THRESHOLD_OTHER_CENTS,
  deriveTier0IncomeDollars,
  evaluateScopeGates,
  checkResidencyAndDualStatus,
  checkPficGate,
  checkIntlEntityOrGiftGate,
  checkKiddieTaxGate,
  checkEitcGate,
  checkAca8962Gate,
  checkObbbaSch1AGate,
  checkUnsupportedComplexFormsGate,
  FBAR_THRESHOLD_CENTS,
  W2_WITHHOLDING_TOLERANCE_CENTS,
  W2_ADDITIONAL_MEDICARE_THRESHOLD_CENTS,
  W2_ADDITIONAL_MEDICARE_RATE_BPS,
  evaluateFbarAndAnomalies,
  checkFbarRequired,
  checkSingleEmployerExcessSs,
  check1099WithholdingPayerHydration,
  checkW2BoxConsistency,
  checkDivQualifiedExceedsOrdinary,
  checkLine12fAttestation,
  checkMfsSpouseItemizes,
  evaluateTier1SeQbiCreditsLint,
  checkHsaBox12WDoubleCount,
  checkHsaExcessContribution,
  checkQbiAggregationUnsupported,
  checkQbiAgCoopUnsupported,
  check1099RPenaltyForm5329,
  check1099RTaxableNotDetermined,
  checkForm8867DueDiligence,
  checkScheduleC1099Compliance,
  check1099RWithholdingPayerHydration,
  evaluateObbbaItemizedLint,
  checkSaltCapPhaseoutApplied,
  checkSchedule1AMfsDisqualifiedTipsOrOvertime,
  checkSchedule1ATipsSstbDisqualified,
  checkSchedule1AVehicleLoanDisqualified,
  checkSec68ItemizedCapApplied,
  checkCharitableFloorCarryoverAddBack,
  checkMfsSpouseItemizesValidation,
  checkScheduleALine8bLenderRef,
  CAPITAL_ASSETS_LINT_CODES,
  evaluateCapitalAssetsLint,
  checkBoxTermConsistency,
  checkWashSaleAdjustmentSign,
  checkZeroBasisEquityLot,
  checkSpecialRateBucketsLongTermOnly,
  checkForm8949Exception2StatementAdvisory,
  checkScheduleDTaxWorksheetAdvisory,
  ESPP_LINT_CODES,
  evaluateEsppLint,
  checkEsppDateOrder,
  checkEsppDiscountLimit,
  checkEsppW2Reconciliation,
  checkEsppMissing1099BReportedBasis,
  checkEsppSchedule1Line8kAdvisory,
  TIER2_RENTALS_PAL_LINT_CODES,
  evaluateTier2RentalsPalLint,
  checkPalLossSuspendedCarryforward,
  checkScheduleEInsuranceCoveragePeriod,
  checkScheduleEPersonalUseVacationHomeLimit,
  checkScheduleERealEstateProUnverified,
  TIER2_SURTAXES_AMT_LINT_CODES,
  evaluateTier2SurtaxesAmtLint,
  checkForm8959Qss200kThresholdApplied,
  checkForm8960Qss250kThresholdApplied,
  checkForm6251SaltDrivenAmtApplied,
  TIER3_FEIE_2555_LINT_CODES,
  evaluateTier3Feie2555Lint,
  checkForm2555UsGovtDisqualified,
  checkForm2555PptDaysBelow330,
  checkForm2555RevokedWithin5Years,
  checkForm2555FeitwStackingApplied,
  checkForm2555ActcBarred,
  checkTotalizationSeExemptionApplied,
  TIER3_FTC_1116_LINT_CODES,
  evaluateTier3Ftc1116Lint,
  checkForm1116Sec901jSanctionedCountry,
  checkForm1116DeductionAndCreditConflict,
  checkForm1116Sec904jDirectBypass,
  checkForm1116Form2555ScaleDownApplied,
  checkForm1116CarryoverGenerated,
  TIER3_FORM_8938_8606_LINT_CODES,
  evaluateTier3Form8938And8606Lint,
  checkForm8938ThresholdMet,
  checkForm8938FbarRequired,
  checkForm8606ProRataTaxableConversion,
  checkForm8606ExcessIraContribution,
  checkForm86061099RReconciliation,
  WAVE3_LINT_CODES,
  evaluateWave3Lint,
  checkTraditionalIraExcessContribution,
  checkTraditionalIraPhaseoutApplied,
  checkStudentLoanInterestMfsDisqualified,
  checkScheduleAGamblingLossCapped,
  checkForm8880Disqualified,
  checkWave3WithholdingPayerHydration,
  checkEitcForm8867DueDiligence,
  WAVE4_LINT_CODES,
  evaluateWave4Lint,
  WAVE5_LINT_CODES,
  evaluateWave5BusinessAssetsLint,
  WAVE6_LINT_CODES,
  evaluateWave6PassThroughLint,
  WAVE7_LINT_CODES,
  evaluateWave7PolishLint,
  IRS_REJECT_CODES,
  IRS_REJECT_CATALOG,
  explainIrsReject,
};

export type {
  LintReport,
  LintFinding,
  LintCode,
  LintSeverity,
  HardStopLintCode,
  RejectRemediation,
  ScopeGateCatalogEntry,
  Tier0IncomeDollarsSummary,
  Tier1SeQbiCreditsLintContext,
  ObbbaItemizedLintCode,
  ObbbaItemizedLintFinding,
  CapitalAssetsLintCode,
  CapitalAssetsLintFinding,
  EsppLintCode,
  EsppLintFinding,
  Tier2RentalsPalLintCode,
  Tier2RentalsPalLintFinding,
  Tier2RentalsPalLintContext,
  Tier2SurtaxesAmtLintCode,
  Tier2SurtaxesAmtLintContext,
  Tier3Feie2555LintCode,
  Tier3Feie2555LintContext,
  Tier3Feie2555LintFinding,
  Tier3Ftc1116LintCode,
  Tier3Ftc1116LintComputedArg,
  Tier3Ftc1116LintContext,
  Tier3Form8938And8606LintCode,
  Tier3Form8938And8606LintContext,
  Wave3LintCode,
  Wave4LintCode,
  Wave5LintCode,
  Wave6LintCode,
  Wave7LintCode,
  IrsRejectCode,
};
