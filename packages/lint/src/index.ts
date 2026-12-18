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
  evaluateCapitalAssetsLint,
  type CapitalAssetsLintCode,
  type CapitalAssetsLintFinding,
} from './rules/capital-assets.js';
import {
  checkCharitableFloorCarryoverAddBack,
  checkMfsSpouseItemizesValidation,
  checkSaltCapPhaseoutApplied,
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
  explainIrsReject,
  IRS_REJECT_CATALOG,
  IRS_REJECT_CODES,
  type IrsRejectCode,
} from './rejects/catalog.js';

export const LINT_TAX_YEAR = TAX_YEAR;

function appendFindingWithMerge(findings: LintFinding[], incoming: LintFinding): void {
  if (
    incoming.code === 'INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED' ||
    incoming.code === 'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED'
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

  const findings: LintFinding[] = [...scopeFindings, ...anomalyFindings];
  for (const finding of [
    ...tier1SeQbiCreditsFindings,
    ...obbbaItemizedFindings,
    ...capitalAssetsFindings,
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
  checkSec68ItemizedCapApplied,
  checkCharitableFloorCarryoverAddBack,
  checkMfsSpouseItemizesValidation,
  checkScheduleALine8bLenderRef,
  CAPITAL_ASSETS_LINT_CODES,
  evaluateCapitalAssetsLint,
  checkBoxTermConsistency,
  checkWashSaleAdjustmentSign,
  checkSpecialRateBucketsLongTermOnly,
  checkForm8949Exception2StatementAdvisory,
  checkScheduleDTaxWorksheetAdvisory,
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
  IrsRejectCode,
};
