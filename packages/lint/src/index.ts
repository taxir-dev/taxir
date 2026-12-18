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

/**
 * Runs the deterministic `@taxir/lint` closed-world scope gate, FBAR advisory,
 * box consistency, and statutory validation suite against `input` (and optional `computed`).
 */
export function lintReturn(
  input: TaxIRReturnInput,
  computed?: ComputedFederalReturn
): LintReport {
  getRuleset(input.taxYear);

  const scopeFindings = evaluateScopeGates(input, computed);
  const anomalyFindings = evaluateFbarAndAnomalies(input, computed);
  const findings: LintFinding[] = [...scopeFindings, ...anomalyFindings];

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
  IrsRejectCode,
};
