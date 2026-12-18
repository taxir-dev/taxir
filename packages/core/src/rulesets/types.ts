import type {
  AuthoritativeValue,
  AuthorityRef,
  CapabilityStatus,
  Cents,
  FilingStatus,
  FormId,
  RateBps,
  TaxYear,
  WholeDollars,
} from '../types/index.js';

/** Single ordinary income tax bracket step `[minDollars, maxDollars)`. */
export interface TaxBracketStep {
  readonly rateBps: RateBps;
  readonly minDollars: WholeDollars;
  readonly maxDollars: WholeDollars | null;
  readonly authority: AuthorityRef;
}

/** Preferential 0% / 15% / 20% QDCGTW / Schedule D thresholds for a filing status. */
export interface QdcgtwThresholds {
  readonly zeroRateCeilingDollars: WholeDollars;
  readonly fifteenRateCeilingDollars: WholeDollars;
  readonly authority: AuthorityRef;
}

/** Standard deduction ruleset parameters for a tax year. */
export interface StandardDeductionRules {
  readonly baseByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
  readonly additionalAgedOrBlindByStatus: Readonly<
    Record<FilingStatus, AuthoritativeValue<WholeDollars>>
  >;
  readonly dependentMinimumDollars: AuthoritativeValue<WholeDollars>;
  readonly dependentEarnedIncomeAddonDollars: AuthoritativeValue<WholeDollars>;
  readonly mfsSpouseItemizesZeroRule: AuthoritativeValue<boolean>;
}

/** Non-itemizer cash charitable deduction cap (Draft Form 1040 Line 12f in TY 2026; $0 in TY 2025). */
export interface NonItemizerCharitableCap {
  readonly enabled: AuthoritativeValue<boolean>;
  readonly byFilingStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
}

/** Federal OASDI & Medicare payroll withholding parameters. */
export interface PayrollRules {
  readonly oasdiWageBaseDollars: AuthoritativeValue<WholeDollars>;
  readonly oasdiEmployeeRateBps: AuthoritativeValue<RateBps>;
  readonly oasdiMaxEmployeeWithholdingCents: AuthoritativeValue<Cents>;
  readonly medicareEmployeeRateBps: AuthoritativeValue<RateBps>;
}

/** Qualifying-children bucket key (`3` represents `3+` qualifying children). */
export type EitcQualifyingChildrenBucket = 0 | 1 | 2 | 3;

/** Deterministic EITC scope-gate ceilings used by `@taxir/lint` and `@taxir/intake`. */
export interface EitcScopeGateRules {
  readonly investmentIncomeLimitDollars: AuthoritativeValue<WholeDollars>;
  readonly maxAgiSingleOrHohOrQssDollars: AuthoritativeValue<
    Readonly<Record<EitcQualifyingChildrenBucket, WholeDollars>>
  >;
  readonly maxAgiMfjDollars: AuthoritativeValue<
    Readonly<Record<EitcQualifyingChildrenBucket, WholeDollars>>
  >;
}

/** Scope-gate and worksheet thresholds embedded in the ruleset. */
export interface ScopeGateThresholds {
  readonly taxTableCeilingDollars: AuthoritativeValue<WholeDollars>;
  readonly scheduleBInterestOrDividendsThresholdDollars: AuthoritativeValue<WholeDollars>;
  readonly kiddieTaxUnearnedIncomeThresholdDollars: AuthoritativeValue<WholeDollars>;
  readonly eitc: EitcScopeGateRules;
}

/** Per-form capability status entry in `CapabilityManifest`. */
export interface FormCapabilityEntry {
  readonly formId: FormId;
  readonly status: CapabilityStatus;
  readonly tier: 0 | 1 | 2 | 3 | 4;
  readonly lintCode?: string;
  readonly note: string;
  readonly authority: AuthorityRef;
}

/** Closed-world Federal form capability registry for a tax year. */
export interface CapabilityManifest {
  readonly taxYear: TaxYear;
  readonly schemaVersion: string;
  readonly forms: Readonly<Record<FormId, FormCapabilityEntry>>;
}

/** Complete year-parameterized Federal ruleset contract consumed by downstream packages. */
export interface TaxYearRuleset {
  readonly taxYear: TaxYear;
  readonly schemaVersion: string;
  readonly ordinaryBrackets: Readonly<Record<FilingStatus, readonly TaxBracketStep[]>>;
  readonly qdcgtw: Readonly<Record<FilingStatus, QdcgtwThresholds>>;
  readonly standardDeduction: StandardDeductionRules;
  readonly nonItemizerCharitableCap: NonItemizerCharitableCap;
  readonly payroll: PayrollRules;
  readonly scopeGates: ScopeGateThresholds;
  readonly capabilityManifest: CapabilityManifest;
}
