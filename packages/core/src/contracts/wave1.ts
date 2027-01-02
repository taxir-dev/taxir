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
import type {
  Computed1099RSummaryTier1,
  ComputedEsppSummaryTier1,
  ComputedForm8889Tier1,
  ComputedForm8949Tier1,
  ComputedForm8995Tier1,
  ComputedPass3DeductionsTier1,
  ComputedSchedule1APartVTier1,
  ComputedSchedule1Tier1,
  ComputedSchedule2Tier1,
  ComputedSchedule8812Tier1,
  ComputedScheduleATier1,
  ComputedScheduleCTier1,
  ComputedScheduleDTier1,
  ComputedScheduleSETier1,
} from './wave2.js';
import type {
  ComputedForm4868Tier2,
  ComputedForm6251Tier2,
  ComputedForm8582Tier2,
  ComputedForm8959Tier2,
  ComputedForm8960Tier2,
  ComputedScheduleETier2,
} from './wave3.js';
import type {
  ComputedForm1116Tier3,
  ComputedForm2441Tier4,
  ComputedForm2555Tier3,
  ComputedForm5329Tier4,
  ComputedForm8606Tier3,
  ComputedForm8863Tier4,
  ComputedForm8880Tier4,
  ComputedForm8938Tier3,
  ComputedForm8962Tier4,
  ComputedSchedule1ATier4,
  ComputedScheduleEicTier4,
  ComputedSocialSecuritySummary,
  ComputedStudentLoanInterestTier4,
  ComputedTraditionalIraTier4,
} from './wave4.js';
import type {
  ComputedForm4562Tier5,
  ComputedForm4797Tier5,
  ComputedForm8829Tier5,
} from './wave5.js';
import type { ComputedForm461Tier6, ComputedScheduleK1Tier6 } from './wave6.js';
import type {
  ComputedForm3921Tier7,
  ComputedForm4547Tier7,
  ComputedForm4952Tier7,
  ComputedForm8283Tier7,
  ComputedForm8801Tier7,
} from './wave7.js';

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
  'SCHEDULE_D_TAX_WORKSHEET',
  'FEITW',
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
  readonly line1bHouseholdWages?: WholeDollars;
  readonly line1cTipIncome?: WholeDollars;
  readonly line1eDependentCareBenefits?: WholeDollars;
  readonly line1hOtherEarnedIncome?: WholeDollars;
  readonly line1zTotalWages: WholeDollars;
  readonly line2aTaxExemptInterest: WholeDollars;
  readonly line2bTaxableInterest: WholeDollars;
  readonly line3aQualifiedDividends: WholeDollars;
  readonly line3bOrdinaryDividends: WholeDollars;
  readonly line4aIraDistributions?: WholeDollars;
  readonly line4bTaxableIraDistributions?: WholeDollars;
  readonly line5aPensionsAnnuities?: WholeDollars;
  readonly line5bTaxablePensionsAnnuities?: WholeDollars;
  readonly line6aSocialSecurityBenefits?: WholeDollars;
  readonly line6bTaxableSocialSecurity?: WholeDollars;
  readonly line7aCapitalGainDistributions: WholeDollars;
  readonly line8AdditionalIncome?: WholeDollars;
  readonly line9TotalIncome: WholeDollars;
  readonly line10AdjustmentsToIncome: WholeDollars;
  readonly line11AdjustedGrossIncome: WholeDollars;
  readonly line12eStandardDeduction: WholeDollars;
  readonly line12eDeductionMethod?: 'STANDARD' | 'ITEMIZED';
  readonly line12fNonItemizerCharitableDeduction: WholeDollars;
  /** @deprecated Use `line13aSchedule1ATotal` (or `forms.schedule1APartV.allowableSeniorDeductionDollars` for Part V Senior Deduction only). */
  readonly line13aSchedule1APartV?: WholeDollars;
  /** Full Schedule 1-A total carried to Form 1040 Line 13a (Parts II–V combined). */
  readonly line13aSchedule1ATotal?: WholeDollars;
  readonly line13bQbiDeduction?: WholeDollars;
  readonly line14TotalDeductions: WholeDollars;
  readonly line15TaxableIncome: WholeDollars;
  readonly line16Tax: WholeDollars;
  readonly line17Schedule2PartITax?: WholeDollars;
  readonly line18TaxPlusSchedule2?: WholeDollars;
  readonly line19ChildTaxCredit?: WholeDollars;
  readonly line20Schedule3NonrefundableCredits?: WholeDollars;
  readonly line21TotalCredits?: WholeDollars;
  readonly line22TaxAfterCredits?: WholeDollars;
  readonly line23OtherTaxes?: WholeDollars;
  readonly line24TotalTax: WholeDollars;
  readonly line25aWithheldW2: WholeDollars;
  readonly line25bWithheld1099: WholeDollars;
  readonly line25cWithheldOther: WholeDollars;
  readonly line25dTotalWithheld: WholeDollars;
  readonly line26EstimatedTaxPayments: WholeDollars;
  readonly line27EarnedIncomeCredit?: WholeDollars;
  readonly line28AdditionalChildTaxCredit?: WholeDollars;
  readonly line29AmericanOpportunityCredit?: WholeDollars;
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

/** Computed Tier 0 Schedule 3 summary (FTC, 2441, 8863, Saver's Credit, Net PTC, extension & Excess SS). */
export interface ComputedSchedule3Tier0 {
  readonly isAttached: boolean;
  readonly line1ForeignTaxCreditDollars?: WholeDollars;
  readonly line2ChildDependentCareCreditDollars?: WholeDollars;
  readonly line3EducationCreditsDollars?: WholeDollars;
  readonly line4SaversCreditDollars?: WholeDollars;
  readonly line6bMinimumTaxCreditDollars?: WholeDollars;
  readonly line8TotalNonrefundableCreditsDollars?: WholeDollars;
  readonly line9NetPremiumTaxCreditDollars?: WholeDollars;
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
    readonly schedule1?: ComputedSchedule1Tier1;
    readonly schedule2?: ComputedSchedule2Tier1;
    readonly scheduleA?: ComputedScheduleATier1;
    readonly schedule1APartV?: ComputedSchedule1APartVTier1;
    readonly schedule1A?: ComputedSchedule1ATier4;
    readonly pass3?: ComputedPass3DeductionsTier1;
    readonly scheduleC?: ComputedScheduleCTier1;
    readonly scheduleSE?: ComputedScheduleSETier1;
    readonly form8995?: ComputedForm8995Tier1;
    readonly schedule8812?: ComputedSchedule8812Tier1;
    readonly form8889?: ComputedForm8889Tier1;
    readonly form1099R?: Computed1099RSummaryTier1;
    readonly socialSecurity?: ComputedSocialSecuritySummary;
    readonly form8949?: ComputedForm8949Tier1;
    readonly espp?: ComputedEsppSummaryTier1;
    readonly scheduleD?: ComputedScheduleDTier1;
    readonly scheduleE?: ComputedScheduleETier2;
    readonly form8582?: ComputedForm8582Tier2;
    readonly form8959?: ComputedForm8959Tier2;
    readonly form8960?: ComputedForm8960Tier2;
    readonly form6251?: ComputedForm6251Tier2;
    readonly form4868?: ComputedForm4868Tier2;
    readonly form2555?: ComputedForm2555Tier3;
    readonly form1116?: ComputedForm1116Tier3;
    readonly form8938?: ComputedForm8938Tier3;
    readonly form8606?: ComputedForm8606Tier3;
    readonly traditionalIra?: ComputedTraditionalIraTier4;
    readonly studentLoanInterest?: ComputedStudentLoanInterestTier4;
    readonly form8880?: ComputedForm8880Tier4;
    readonly scheduleEic?: ComputedScheduleEicTier4;
    readonly form2441?: ComputedForm2441Tier4;
    readonly form8863?: ComputedForm8863Tier4;
    readonly form8962?: ComputedForm8962Tier4;
    readonly form5329?: ComputedForm5329Tier4;
    readonly form4562?: ComputedForm4562Tier5;
    readonly form8829?: ComputedForm8829Tier5;
    readonly form4797?: ComputedForm4797Tier5;
    readonly scheduleK1?: ComputedScheduleK1Tier6;
    readonly form461?: ComputedForm461Tier6;
    readonly form3921?: ComputedForm3921Tier7;
    readonly form8801?: ComputedForm8801Tier7;
    readonly form4952?: ComputedForm4952Tier7;
    readonly form8283?: ComputedForm8283Tier7;
    readonly form4547?: ComputedForm4547Tier7;
  };
  readonly attachedForms: readonly FormId[];
  readonly excessSsDiagnostics: Readonly<Partial<Record<OwnerRole, ExcessSsDiagnostic>>>;
  readonly stateHandoff: StateHandoffSummary;
  readonly auditTrace: readonly AuditTraceEntry[];
  readonly hashes: DraftHashes;
  readonly unresolvedLines?: readonly string[];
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
  'ERR_SCH_A_LINE8B_LENDER_REF_REQUIRED',
  'ERR_F8949_BOX_TERM_MISMATCH',
  'ERR_F8949_WASH_SALE_NEGATIVE_ADJUSTMENT',
  'ERR_F8949_SPECIAL_RATE_BUCKET_SHORT_TERM',
  'INFO_F8949_EXCEPTION_2_STATEMENT_REQUIRED',
  'INFO_SCH_D_TAX_WORKSHEET_REQUIRED',
  'WARN_F8949_ZERO_BASIS_EQUITY_LOT',
  'ERR_ESPP_INVALID_DATE_ORDER',
  'WARN_ESPP_DISCOUNT_EXCEEDS_15_PCT',
  'WARN_ESPP_W2_ORDINARY_INCOME_MISMATCH',
  'WARN_ESPP_MISSING_1099B_REPORTED_BASIS',
  'INFO_ESPP_SCHEDULE_1_LINE_8K_APPLIED',
  'INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD',
  'WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT',
  'WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED',
  'WARN_SCH_E_INSURANCE_COVERAGE_PERIOD_UNVERIFIED',
  'ERR_SCH_E_INVALID_INSURANCE_COVERAGE_DATES',
  'INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED',
  'INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED',
  'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED',
  'ERR_FORM_2555_US_GOVT_DISQUALIFIED',
  'ERR_FORM_2555_PPT_DAYS_BELOW_330',
  'ERR_FORM_2555_REVOKED_WITHIN_5_YEARS',
  'INFO_FORM_2555_FEITW_STACKING_APPLIED',
  'INFO_FORM_2555_ACTC_BARRED',
  'INFO_TOTALIZATION_SE_EXEMPTION_APPLIED',
  'ERR_FORM_1116_SEC901J_SANCTIONED_COUNTRY',
  'ERR_FORM_1116_DEDUCTION_AND_CREDIT_CONFLICT',
  'INFO_FORM_1116_SEC904J_DIRECT_BYPASS',
  'INFO_FORM_1116_FORM2555_SCALEDOWN_APPLIED',
  'INFO_FORM_1116_CARRYOVER_GENERATED',
  'INFO_FORM_8938_THRESHOLD_MET',
  'WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION',
  'ERR_FORM_8606_EXCESS_IRA_CONTRIBUTION',
  'INFO_FORM_8606_1099R_RECONCILED',
  'WARN_FORM_8606_1099R_MISMATCH',
  'INFO_SCH1A_MFS_DISQUALIFIED_TIPS_OR_OVERTIME',
  'WARN_SCH1A_TIPS_SSTB_DISQUALIFIED',
  'WARN_SCH1A_VEHICLE_LOAN_DISQUALIFIED',
  'INFO_SCH_A_GAMBLING_LOSS_CAPPED',
  'ERR_TRADITIONAL_IRA_EXCESS_CONTRIBUTION',
  'INFO_TRADITIONAL_IRA_PHASEOUT_APPLIED',
  'INFO_STUDENT_LOAN_INTEREST_MFS_DISQUALIFIED',
  'INFO_FORM_8880_DISQUALIFIED_STUDENT_OR_DEPENDENT',
  'WARN_FORM_2441_DCAP_WITHOUT_EXPENSES',
  'WARN_FORM_2441_PROVIDER_ID_MISSING',
  'INFO_FORM_8863_STUDENT_DISQUALIFIED',
  'WARN_FORM_8863_DUPLICATE_STUDENT_CREDIT',
  'WARN_FORM_8962_MISSING_SLCSP',
  'INFO_FORM_8962_TY2026_CLIFF_FULL_REPAYMENT',
  'INFO_FORM_5329_ADDITIONAL_TAX_APPLIED',
  'INFO_FORM_5329_RMD_WAIVER_STATEMENT_REQUIRED',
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
  'ERR_QBI_AGGREGATION_SSTB_PROHIBITED',
  'ERR_QBI_AGGREGATION_REQUIREMENTS_UNMET',
  'ERR_K1_QUALIFIED_EXCEEDS_ORDINARY_DIVIDENDS',
  'WARN_K1_BASIS_NOT_PROVIDED_WITH_LOSS',
  'WARN_K1_PARTNERSHIP_SE_EARNINGS_MISSING',
  'INFO_FORM_7203_BASIS_LIMIT_APPLIED',
  'INFO_SEC_465_AT_RISK_LIMIT_APPLIED',
  'INFO_K1_PTP_SEPARATE_PAL_BASKET_APPLIED',
  'INFO_FORM_461_EXCESS_BUSINESS_LOSS_APPLIED',
  'INFO_QBI_SCHEDULE_B_AGGREGATION_APPLIED',
  'ERR_FORM_3921_INVALID_DATE_ORDER',
  'WARN_FORM_3921_W2_ORDINARY_INCOME_MISMATCH',
  'INFO_FORM_3921_ISO_AMT_PREFERENCE_APPLIED',
  'INFO_FORM_8801_MINIMUM_TAX_CREDIT_APPLIED',
  'INFO_FORM_8801_CARRYFORWARD_GENERATED',
  'INFO_FORM_4952_LINE4G_PREFERENTIAL_ELECTION_APPLIED',
  'INFO_FORM_4952_CARRYFORWARD_GENERATED',
  'ERR_FORM_8283_SCHEDULE_REQUIRED',
  'ERR_FORM_8283_QUALIFIED_APPRAISAL_REQUIRED',
  'WARN_FORM_8283_FORM_1098C_OR_CONDITION_MISSING',
  'ERR_FORM_4547_NOT_EFFECTIVE_BEFORE_2026',
  'ERR_FORM_4547_PILOT_INELIGIBLE',
  'WARN_FORM_4547_CONTRIBUTION_LIMIT_EXCEEDED',
  'WARN_AMBIGUOUS_AGE_BAND_CONFIRMATION_REQUIRED',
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
