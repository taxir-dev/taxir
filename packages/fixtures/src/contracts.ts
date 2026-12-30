import type {
  AgeBand,
  AuthorityRef,
  CalcOptions,
  ComputedFederalReturn,
  FilingStatus,
  FormId,
  HardStopLintCode,
  LintReport,
  ResidencyStatus,
  TaxIRReturnInput,
  TaxYear,
} from '@taxir/core';
import type { Form1040Tier0PdfInput, RenderForm1040Result, RenderPdfOptions } from '@taxir/pdf';

/** Pure `@taxir/calc` entrypoint injected into `@taxir/fixtures` verification suites. */
export type CalculateReturnFn = (
  input: TaxIRReturnInput,
  options?: CalcOptions
) => ComputedFederalReturn;

/** Pure `@taxir/lint` entrypoint injected into `@taxir/fixtures` verification suites. */
export type LintReturnFn = (
  input: TaxIRReturnInput,
  computed?: ComputedFederalReturn
) => LintReport;

/** Coarse zero-PII taxpayer signals accepted by `@taxir/intake` `assessIntake`. */
export interface IntakeSignalsInput {
  readonly filingStatus?: FilingStatus;
  readonly ageBand?: AgeBand;
  readonly spouseAgeBand?: AgeBand;
  readonly isFullTimeStudent?: boolean;
  readonly spouseIsFullTimeStudent?: boolean;
  readonly isBlind?: boolean;
  readonly spouseIsBlind?: boolean;
  readonly canBeClaimedAsDependent?: boolean;
  readonly hasW2Wages?: boolean;
  readonly hasW2Box12Codes?: readonly string[];
  readonly hasW2Box14Codes?: readonly string[];
  readonly hasInterestOrDividends?: boolean;
  readonly hasCapitalAssetSales?: boolean;
  readonly hasSelfEmploymentIncome?: boolean;
  readonly hasRentalRealEstate?: boolean;
  readonly hasRetirementDistributions?: boolean;
  readonly hasHsaActivity?: boolean;
  readonly hasQualifyingChildrenOrDependents?: boolean;
  readonly hasForeignEarnedIncomeOrPresence?: boolean;
  readonly hasForeignTaxesPaid?: boolean;
  readonly hasForeignFinancialAccounts?: boolean;
  readonly maxForeignAccountAggregateUsd?: number;
  readonly hasMarketplaceCoverage1095A?: boolean;
  readonly hasForm8962SharedPolicyAllocation?: boolean;
  readonly electsForm8962MarriageAltCalc?: boolean;
  readonly hasScheduleK1OrForeignEntity?: boolean;
  readonly hasScheduleK1ExoticEdgeCase?: boolean;
  readonly hasIsoExercise3921?: boolean;
  readonly hasForm3800GeneralBusinessCredit?: boolean;
  readonly hasForm6781Sec1256Contracts?: boolean;
  readonly hasForm6252InstallmentSale?: boolean;
  readonly hasPriorYearNolCarryover?: boolean;
  readonly hasForm8839AdoptionCredit?: boolean;
  readonly hasForm2210UnderpaymentPenalty?: boolean;
  readonly hasOtherUnsupportedTaxFormOrCredit?: boolean;
  readonly hasScheduleK1UnsupportedOtherCodes?: boolean;
  readonly hasPficExposure?: boolean;
  readonly electsForm8814?: boolean;
  readonly claimsVehicleLoanInterest?: boolean;
  readonly hasForm4137UnreportedTips?: boolean;
  readonly hasSchedule1APossessionExclusion?: boolean;
  readonly eligibleForEic?: boolean;
  readonly hasPriorEitcDisallowanceForm8862?: boolean;
  readonly electsCombatPayForEitc?: boolean;
  readonly kiddieTaxApplies?: boolean;
  readonly residencyStatus?: ResidencyStatus;
  readonly approximateIncomeBand?:
    | 'under_100k'
    | '100k_to_250k'
    | '250k_to_500k'
    | 'over_500k';
}

/** Structural blocked-form notice compatible with `@taxir/intake` `BlockedFormNotice`. */
export interface IntakeBlockedFormNoticeLike {
  readonly formId?: FormId;
  readonly code?: HardStopLintCode | string;
  readonly lintCode?: HardStopLintCode | string;
  readonly reason?: string;
}

/** Structural assessment shape compatible with `@taxir/intake` `IntakeAssessment`. */
export interface IntakeAssessmentLike {
  readonly taxYear: TaxYear;
  readonly supported: boolean;
  readonly blockedForms: readonly IntakeBlockedFormNoticeLike[];
  readonly warnings?: readonly { readonly code?: string }[];
}

/** Structural missing-input item compatible with `@taxir/intake` `MissingInputItem`. */
export interface MissingInputItemLike {
  readonly pointer: string;
  readonly formId: FormId;
  readonly required: boolean;
  readonly reason: string;
  readonly authorityRef?: AuthorityRef;
}

/** Structural missing-input plan compatible with `@taxir/intake` `MissingInputPlan`. */
export interface MissingInputPlanLike {
  readonly taxYear: TaxYear;
  readonly isCompleteForCalculation: boolean;
  readonly activeBlockedCodes: readonly string[];
  readonly missingInputs: readonly MissingInputItemLike[];
}

/** Pure `@taxir/intake` `assessIntake` entrypoint injected into verification suites. */
export type AssessIntakeFn = (
  signals: IntakeSignalsInput,
  taxYear?: TaxYear
) => IntakeAssessmentLike;

/** Pure `@taxir/intake` `getMissingInputs` entrypoint injected into verification suites. */
export type GetMissingInputsFn = (
  partialReturn: Record<string, unknown>,
  signals?: IntakeSignalsInput
) => MissingInputPlanLike;

/** Pure `@taxir/pdf` `renderForm1040Pdf` entrypoint injected into verification suites. */
export type RenderForm1040PdfFn = (
  input: Form1040Tier0PdfInput,
  options: RenderPdfOptions
) => Promise<RenderForm1040Result>;
