import type { DraftHashes } from '../hash/index.js';
import type {
  AuthorityRef,
  Cents,
  FilingStatus,
  FormId,
  OwnerRole,
  TaxYear,
  WholeDollars,
} from '../types/index.js';

/** Rounding policy supported by `@taxir/calc` (`irs_whole_dollar` is the normative default). */
export const ROUNDING_MODES = ['irs_whole_dollar', 'per_document_rounding'] as const;

/** Rounding mode type. */
export type RoundingMode = (typeof ROUNDING_MODES)[number];

/** Configuration options for `calculateReturn`. */
export interface CalcOptions {
  readonly roundingMode?: RoundingMode;
  readonly calcVersion?: string;
}

/** Regular income tax worksheet/table branch selected on Form 1040 Line 16. */
export const TAX_COMPUTATION_METHODS = [
  'TAX_TABLE',
  'TAX_COMPUTATION_WORKSHEET',
  'QDCGTW',
] as const;

/** Form 1040 Line 16 computation method identifier. */
export type TaxComputationMethod = (typeof TAX_COMPUTATION_METHODS)[number];

/** Line-by-line deterministic DAG trace record emitted by `@taxir/calc`. */
export interface AuditTraceEntry {
  readonly lineId: string;
  readonly rawValueCents: Cents;
  readonly outputDollars: WholeDollars;
  readonly inputs: readonly string[];
  readonly formulaId: string;
  readonly authorityRef: AuthorityRef;
}

/** Computed Tier 0 Federal Form 1040 whole-dollar lines. */
export interface ComputedForm1040Tier0 {
  readonly line1aWages: WholeDollars;
  readonly line1zTotalWages: WholeDollars;
  readonly line2aTaxExemptInterest: WholeDollars;
  readonly line2bTaxableInterest: WholeDollars;
  readonly line3aQualifiedDividends: WholeDollars;
  readonly line3bOrdinaryDividends: WholeDollars;
  readonly line7aCapitalGainDistributions: WholeDollars;
  readonly line9TotalIncome: WholeDollars;
  readonly line10AdjustmentsToIncome: WholeDollars;
  readonly line11AdjustedGrossIncome: WholeDollars;
  readonly line12eStandardDeduction: WholeDollars;
  readonly line12fNonItemizerCharitableDeduction: WholeDollars;
  readonly line14TotalDeductions: WholeDollars;
  readonly line15TaxableIncome: WholeDollars;
  readonly line16Tax: WholeDollars;
  readonly line24TotalTax: WholeDollars;
  readonly line25aWithheldW2: WholeDollars;
  readonly line25bWithheld1099: WholeDollars;
  readonly line25cWithheldOther: WholeDollars;
  readonly line25dTotalWithheld: WholeDollars;
  readonly line26EstimatedTaxPayments: WholeDollars;
  readonly line31Schedule3Line15Payments: WholeDollars;
  readonly line32TotalOtherPayments: WholeDollars;
  readonly line33TotalPayments: WholeDollars;
  readonly line34Overpaid: WholeDollars;
  readonly line35aRefunded: WholeDollars;
  readonly line37AmountYouOwe: WholeDollars;
  readonly taxComputationMethod: TaxComputationMethod;
}

/** Computed Tier 0 Schedule B summary. */
export interface ComputedScheduleBTier0 {
  readonly isAttached: boolean;
  readonly partITotalInterestDollars: WholeDollars;
  readonly partIITotalDividendsDollars: WholeDollars;
  readonly partIIIHasForeignAccounts: boolean;
  readonly partIIIFbarRequired: boolean;
  readonly partIIIHasForeignTrust: boolean;
}

/** Computed Tier 0 Schedule 3 summary (extension payments & Excess SS withholding). */
export interface ComputedSchedule3Tier0 {
  readonly isAttached: boolean;
  readonly line10ExtensionPaymentDollars: WholeDollars;
  readonly line11ExcessSocialSecurityWithheldDollars: WholeDollars;
  readonly line15TotalOtherPaymentsDollars: WholeDollars;
}

/** Per-owner Excess Social Security withholding diagnostic grouped by `employer_ref`. */
export interface ExcessSsDiagnostic {
  readonly owner: OwnerRole;
  readonly distinctEmployerCount: number;
  readonly totalSsWagesCents: Cents;
  readonly totalSsTaxWithheldCents: Cents;
  readonly maxStatutoryWithholdingCents: Cents;
  readonly excessWithheldCents: Cents;
  readonly refundableExcessDollars: WholeDollars;
  readonly singleEmployerOverwithheldCents: Cents;
}

/** Per-state W-2 wage and withholding summary for downstream state plugins. */
export interface StateTaxSummary {
  readonly stateWagesCents: Cents;
  readonly stateTaxWithheldCents: Cents;
  readonly localWagesCents: Cents;
  readonly localTaxWithheldCents: Cents;
}

/** Immutable Federal-to-State handoff summary consumed by separate `@taxir/state-*` plugins. */
export interface StateHandoffSummary {
  readonly federalAgiDollars: WholeDollars;
  readonly federalTaxableIncomeDollars: WholeDollars;
  readonly byState: Readonly<Record<string, StateTaxSummary>>;
}

/** Immutable Tier 0 calculation output emitted by `@taxir/calc`. */
export interface ComputedFederalReturn {
  readonly schemaVersion: string;
  readonly calcVersion: string;
  readonly taxYear: TaxYear;
  readonly filingStatus: FilingStatus;
  readonly roundingMode: RoundingMode;
  readonly forms: {
    readonly f1040: ComputedForm1040Tier0;
    readonly scheduleB: ComputedScheduleBTier0;
    readonly schedule3: ComputedSchedule3Tier0;
  };
  readonly attachedForms: readonly FormId[];
  readonly excessSsDiagnostics: Readonly<Partial<Record<OwnerRole, ExcessSsDiagnostic>>>;
  readonly stateHandoff: StateHandoffSummary;
  readonly auditTrace: readonly AuditTraceEntry[];
  readonly hashes: DraftHashes;
}

/** Severity levels emitted by `@taxir/lint`. */
export const LINT_SEVERITIES = ['HARD_BLOCK', 'ERROR', 'WARNING', 'INFO'] as const;

/** Lint finding severity. */
export type LintSeverity = (typeof LINT_SEVERITIES)[number];

/** Canonical closed-world hard-stop codes blocking out-of-scope returns. */
export const HARD_STOP_LINT_CODES = [
  'ERR_1040NR_OR_DUAL_STATUS',
  'ERR_PFIC_8621_REQUIRED',
  'ERR_INTL_ENTITY_OR_GIFT',
  'ERR_KIDDIE_TAX_UNSUPPORTED',
  'ERR_EIC_ELIGIBLE_UNSUPPORTED',
  'ERR_ACA_8962_UNSUPPORTED',
  'ERR_OBBBA_SCH1A_UNSUPPORTED',
  'ERR_UNSUPPORTED_COMPLEX_FORM',
] as const;

/** Closed-world hard-stop lint code union. */
export type HardStopLintCode = (typeof HARD_STOP_LINT_CODES)[number];

/** Non-hard-stop validation, anomaly, warning, and informational lint codes. */
export const OTHER_LINT_CODES = [
  'WARN_FBAR_REQUIRED',
  'WARN_SINGLE_EMPLOYER_EXCESS_SS',
  'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED',
  'ERR_W2_BOX_CONSISTENCY',
  'ERR_DIV_QUALIFIED_EXCEEDS_ORDINARY',
  'ERR_LINE12F_ATTESTATION_REQUIRED',
  'INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED',
  'ERR_HSA_BOX12W_DOUBLE_COUNT',
  'ERR_HSA_EXCESS_CONTRIBUTION',
  'ERR_QBI_AGGREGATION_UNSUPPORTED',
  'ERR_QBI_AG_COOP_UNSUPPORTED',
  'ERR_1099R_PENALTY_FORM5329_REQUIRED',
  'ERR_1099R_TAXABLE_NOT_DETERMINED',
  'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED',
  'WARN_SCH_C_1099_FILING_COMPLIANCE',
  'INFO_SALT_CAP_PHASEOUT_APPLIED',
  'INFO_SEC68_ITEMIZED_CAP_APPLIED',
  'INFO_CHARITABLE_FLOOR_CARRYOVER_ADDBACK',
] as const;

/** Union of all `@taxir/lint` finding codes. */
export type LintCode = HardStopLintCode | (typeof OTHER_LINT_CODES)[number];

/** Single structured diagnostic emitted by `@taxir/lint`. */
export interface LintFinding {
  readonly code: LintCode;
  readonly severity: LintSeverity;
  readonly message: string;
  readonly pointers: readonly string[];
  readonly blockedFormIds?: readonly FormId[];
  readonly authorityRef: AuthorityRef;
}

/** Complete validation report returned by `@taxir/lint` `lintReturn`. */
export interface LintReport {
  readonly taxYear: TaxYear;
  readonly passed: boolean;
  readonly hardBlocked: boolean;
  readonly findings: readonly LintFinding[];
  readonly blockedCodes: readonly HardStopLintCode[];
}

/** Deterministic post-submission IRS MeF reject remediation record. */
export interface RejectRemediation {
  readonly irsErrorCode: string;
  readonly category: string;
  readonly rootCause: string;
  readonly remediationHint: string;
  readonly retryableElectronically: boolean;
  readonly relatedPointers?: readonly string[];
  readonly authorityRef: AuthorityRef;
}
