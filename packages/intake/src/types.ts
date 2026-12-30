import type {
  AgeBand,
  AuthorityRef,
  CapabilityManifest,
  FilingStatus,
  FormId,
  HardStopLintCode,
  LintCode,
  LintSeverity,
  ResidencyStatus,
  TaxYear,
} from '@taxir/core';

/** Coarse pre-extraction income band used in `IntakeSignals`. */
export type ApproximateIncomeBand =
  | 'under_100k'
  | '100k_to_250k'
  | '250k_to_500k'
  | 'over_500k';

/** Canonical zero-PII source document categories used during intake discovery. */
export type SourceDocumentType =
  | 'W2'
  | '1099_INT'
  | '1099_DIV'
  | '1099_B'
  | 'FORM_3921'
  | 'FORM_3922'
  | '1099_NEC'
  | '1099_MISC'
  | '1099_R'
  | 'SSA_1099'
  | '1099_G'
  | 'W2_G'
  | '1098'
  | '1098_E'
  | '1098_T'
  | '1098_VLI'
  | '1098_SA'
  | '5498_SA'
  | '1095_A'
  | 'SCHEDULE_K1'
  | 'FOREIGN_ACCOUNT_STATEMENT'
  | 'CHARITABLE_RECEIPT'
  | 'PAYMENT_RECORD';

/** Coarse zero-PII taxpayer signals evaluated by `assessIntake` before document extraction. */
export interface IntakeSignals {
  readonly filingStatus?: FilingStatus;
  readonly ageBand?: AgeBand;
  readonly spouseAgeBand?: AgeBand;
  readonly isFullTimeStudent?: boolean;
  readonly spouseIsFullTimeStudent?: boolean;
  readonly isBlind?: boolean;
  readonly spouseIsBlind?: boolean;
  readonly canBeClaimedAsDependent?: boolean;
  readonly spouseCanBeClaimedAsDependent?: boolean;
  readonly spouseItemizes?: boolean;
  readonly hasW2Wages?: boolean;
  readonly hasMultipleW2Employers?: boolean;
  readonly hasW2Box12Codes?: readonly string[];
  readonly hasW2Box14Codes?: readonly string[];
  readonly hasInterestOrDividends?: boolean;
  readonly aggregateInterestOrDividendsOver1500Usd?: boolean;
  readonly hasNonItemizerCashCharitableContributions?: boolean;
  readonly wantsToItemizeDeductions?: boolean;
  readonly hasExtensionPayment?: boolean;
  readonly hasCapitalAssetSales?: boolean;
  readonly hasSelfEmploymentIncome?: boolean;
  readonly hasRentalRealEstate?: boolean;
  readonly hasRetirementDistributions?: boolean;
  readonly hasHsaActivity?: boolean;
  readonly hasQualifyingChildrenOrDependents?: boolean;
  readonly qualifyingChildrenCount?: number;
  readonly hasForeignEarnedIncomeOrPresence?: boolean;
  readonly hasForeignTaxesPaid?: boolean;
  readonly hasForeignFinancialAccounts?: boolean;
  readonly maxForeignAccountAggregateUsd?: number;
  readonly hasForeignTrustOrLargeGift?: boolean;
  readonly ownsForeignCorporationOrPartnership?: boolean;
  readonly hasForeignPooledFundPfic?: boolean;
  readonly aggregatePficValueUsd?: number;
  readonly hasPficSaleOrDistribution?: boolean;
  readonly hasActivePficElection?: boolean;
  readonly hasMarketplaceCoverage1095A?: boolean;
  readonly hasForm1095A?: boolean;
  readonly hasForm8962SharedPolicyAllocation?: boolean;
  readonly electsForm8962MarriageAltCalc?: boolean;
  readonly hasForm2441ChildCare?: boolean;
  readonly hasW2Box10Dcap?: boolean;
  readonly hasForm1098TEducation?: boolean;
  readonly claimsEducationCredits8863?: boolean;
  readonly hasForm5329AdditionalTax?: boolean;
  readonly hasMissedRmd?: boolean;
  readonly hasForm4562Depreciation?: boolean;
  readonly hasForm8829HomeOffice?: boolean;
  readonly hasScheduleK1OrForeignEntity?: boolean;
  readonly hasScheduleK1?: boolean;
  readonly claimsSelfEmployedTipsOrOvertimeOrAutoInterest?: boolean;
  readonly hasForm4137UnreportedTips?: boolean;
  readonly hasSchedule1APossessionExclusion?: boolean;
  readonly hasVehicleLoanInterest1098Vli?: boolean;
  readonly claimsSeniorDeductionSchedule1A?: boolean;
  readonly hasUnearnedIncomeOverKiddieThreshold?: boolean;
  readonly unearnedIncomeUsd?: number;
  readonly hasLivingParent?: boolean;
  readonly earnedIncomeExceedsHalfSupport?: boolean;
  readonly electsForm8814?: boolean;
  readonly earnedIncomeUsd?: number;
  readonly approximateAgiUsd?: number;
  readonly investmentIncomeUsd?: number;
  readonly potentiallyEitcEligible?: boolean;
  readonly residencyStatus?: ResidencyStatus;
  readonly hasForm8840Or8843Or8854?: boolean;
  readonly hasForm8938SpecifiedForeignAssets?: boolean;
  readonly approximateIncomeBand?: ApproximateIncomeBand;
  // Wave 2A: Schedule C, SE, QBI, Schedule 8812, Form 8889, 1099-R
  readonly hasSec199AReitDividends?: boolean;
  readonly approximateTaxableIncomeBeforeQbiUsd?: number;
  readonly electsQbiAggregationScheduleB?: boolean;
  readonly hasAgCoopQbiScheduleD?: boolean;
  readonly hasSelfEmployedHealthInsurance?: boolean;
  readonly hasSepOrSolo401kContribution?: boolean;
  readonly has1099RWithholding?: boolean;
  readonly hasNonRollover1099RPenaltyCode?: boolean;
  readonly has1099RTaxableNotDetermined?: boolean;
  readonly hasUnfiledSchC1099?: boolean;
  // Wave 2B: Schedule A (OBBBA) & Schedule 1-A Part V Senior Deduction
  readonly hasMortgageInterest1098?: boolean;
  readonly hasSellerFinancedMortgageLine8b?: boolean;
  readonly hasPropertyOrStateLocalTaxes?: boolean;
  readonly hasCharitableContributions?: boolean;
  readonly hasPre2026CharitableCarryover?: boolean;
  readonly hasMedicalExpenses?: boolean;
  readonly hasValidSsnForSeniorDeduction?: boolean;
  readonly spouseHasValidSsnForSeniorDeduction?: boolean;
  // Wave 2C: Capital Assets (Form 8949 / Schedule D) & ESPP (Form 3922)
  readonly hasPriorYearCapitalLossCarryover?: boolean;
  readonly hasNonCoveredOrAdjustedTrades?: boolean;
  readonly nonException1LotCount?: number;
  readonly has1099DivCapGainDistributions?: boolean;
  readonly hasUnrecapturedSec1250OrCollectibles28PctGain?: boolean;
  readonly hasEsppDispositions3922?: boolean;
  readonly hasEsppOrdinaryIncomeNotInW2?: boolean;
  // Wave 3 Tier 2: Schedule E Rentals / Form 8582 PAL, Forms 8959 / 8960 / 6251 / 4868
  readonly rentalPropertyCount?: number;
  readonly hasPassiveRentalLosses?: boolean;
  readonly hasPriorYearPassiveLossCarryforward?: boolean;
  readonly hasActiveParticipationInRental?: boolean;
  readonly claimsRealEstateProfessional?: boolean;
  readonly hasVacationHomePersonalUse?: boolean;
  readonly mfsLivedApartAllYear?: boolean;
  readonly hasNewDepreciableRentalAsset?: boolean;
  readonly approximateMagiUsd?: number;
  readonly hasAdditionalMedicareTax8959?: boolean;
  readonly approximateMedicareWagesUsd?: number;
  readonly approximateNetSeEarningsUsd?: number;
  readonly hasNiit8960?: boolean;
  readonly approximateNetInvestmentIncomeUsd?: number;
  readonly hasAmtPreferenceItems6251?: boolean;
  readonly hasPrivateActivityBondInterest?: boolean;
  readonly hasHighSaltItemizedDeductions?: boolean;
  readonly hasIsoExercise3921?: boolean;
  readonly requestingExtension4868?: boolean;
  readonly outOfCountryOnDueDateInd?: boolean;
  // Wave 4 Tier 3: Form 2555 FEIE/Housing, Form 1116 FTC, Form 8938 FATCA & Form 8606 Backdoor Roth
  readonly claimsForm2555Feie?: boolean;
  readonly hasForeignHousingExpenses?: boolean;
  readonly hasUsGovtForeignEmployer?: boolean;
  readonly revokedPriorFeieWithin5Years?: boolean;
  readonly hasTotalizationSeExemption?: boolean;
  readonly hasForeignSelfEmploymentIncome?: boolean;
  readonly claimsForm1116Ftc?: boolean;
  readonly approximateForeignTaxesPaidUsd?: number;
  readonly allForeignIncomePassivePayeeStatements?: boolean;
  readonly hasPriorFtcCarryforwards?: boolean;
  readonly hasForeignGeneralOrBranchIncome?: boolean;
  readonly hasSanctionedSec901jCountryTax?: boolean;
  readonly electsForeignTaxDeductionInsteadOfCredit?: boolean;
  readonly electsDirectCreditSec904j?: boolean;
  readonly hasForeignQdOrLtcgOver20k?: boolean;
  readonly qualifiesAbroadThresholdInd?: boolean;
  readonly maxForeignAssetValueUsd?: number;
  readonly yearEndForeignAssetValueUsd?: number;
  readonly hasForm8606NondeductibleIra?: boolean;
  readonly hasBackdoorRothConversion?: boolean;
  readonly hasExistingPreTaxTradIraBalance?: boolean;
  readonly approximateIraContributionUsd?: number;
  readonly age50OrOlderInd?: boolean;
  // Wave 0 closed-world silent-gap triggers & Wave 1 Social Security (SSA-1099 / Lines 6a–6b)
  readonly hasSocialSecurityBenefits?: boolean;
  readonly electsSocialSecurityLumpSumPriorYear?: boolean;
  readonly hasStudentLoanInterest1098E?: boolean;
  readonly hasUnemployment1099G?: boolean;
  readonly hasEducatorExpenses?: boolean;
  readonly hasDeductibleTraditionalIra?: boolean;
  readonly hasStateTaxRefund1099G?: boolean;
  readonly hasGamblingW2G?: boolean;
  readonly hasOtherIncomeSch1Line8z?: boolean;
  readonly claimsSaversCredit8880?: boolean;
  readonly hasPriorEitcDisallowanceForm8862?: boolean;
  readonly electsCombatPayForEitc?: boolean;
  readonly hasForm4797BusinessPropertySale?: boolean;
  readonly hasNoncashCharityOver500Form8283?: boolean;
  readonly hasForm8801PriorYearAmtCredit?: boolean;
  readonly hasForm4952InvestmentInterest?: boolean;
  readonly hasForm4547TrumpAccount?: boolean;
  readonly hasForm3800GeneralBusinessCredit?: boolean;
  readonly hasScheduleK1ExoticEdgeCase?: boolean;
  readonly hasForm6781Sec1256Contracts?: boolean;
  readonly hasForm6252InstallmentSale?: boolean;
  readonly hasPriorYearNolCarryover?: boolean;
  readonly hasForm8839AdoptionCredit?: boolean;
  readonly hasForm2210UnderpaymentPenalty?: boolean;
  readonly hasOtherUnsupportedTaxFormOrCredit?: boolean;
  readonly hasScheduleK1UnsupportedOtherCodes?: boolean;
}

/** Federal form/schedule discovered as required or conditionally optional. */
export interface FormRequirement {
  readonly formId: FormId;
  readonly required: boolean;
  readonly reason: string;
  readonly authorityRef: AuthorityRef;
}

/** Out-of-scope form notice mapped 1:1 to a canonical `HARD_STOP_LINT_CODES` entry. */
export interface BlockedFormNotice {
  readonly formId: FormId;
  readonly lintCode: HardStopLintCode;
  readonly reason: string;
  readonly authorityRef: AuthorityRef;
}

/** Non-blocking intake warning or informational notice (e.g., `WARN_FBAR_REQUIRED`). */
export interface IntakeWarning {
  readonly code: LintCode;
  readonly severity: 'WARNING' | 'INFO';
  readonly formId?: FormId;
  readonly message: string;
  readonly authorityRef: AuthorityRef;
}

/** Source document required or flagged during Tier 0 intake triage. */
export interface SourceDocumentRequirement {
  readonly docType: SourceDocumentType;
  readonly required: boolean;
  readonly targetForms: readonly FormId[];
  readonly reason: string;
  readonly authorityRef: AuthorityRef;
}

/** Result returned by `assessIntake(signals, taxYear)`. */
export interface IntakeAssessment {
  readonly taxYear: TaxYear;
  readonly supported: boolean;
  readonly requiredForms: readonly FormRequirement[];
  readonly optionalForms: readonly FormRequirement[];
  readonly blockedForms: readonly BlockedFormNotice[];
  readonly warnings: readonly IntakeWarning[];
  readonly requiredDocuments: readonly SourceDocumentRequirement[];
  readonly authorityRefs: readonly AuthorityRef[];
}

/** Declarative form-trigger record exported in the build-time static manifest. */
export interface DeclarativeFormTrigger {
  readonly triggerId: string;
  readonly formId: FormId;
  readonly disposition: 'REQUIRED' | 'OPTIONAL' | 'HARD_BLOCK' | 'WARNING';
  readonly lintCode?: LintCode;
  readonly signalPredicates: readonly string[];
  readonly reason: string;
  readonly authorityRef: AuthorityRef;
}

/** Document types covered by the authoritative box catalog. */
export type BoxCatalogDocType =
  | 'W2'
  | '1099_INT'
  | '1099_DIV'
  | '1099_R'
  | 'SSA_1099'
  | '1099_G'
  | 'W2_G'
  | '1098'
  | '1098_E'
  | '1098_T'
  | '1098_VLI'
  | '1095_A'
  | '1099_B'
  | 'FORM_3921'
  | 'FORM_3922'
  | 'SCHEDULE_K1'
  | 'CHARITABLE_RECEIPT'
  | 'PAYMENT_RECORD';

/** Semantic unit type for a box catalog entry. */
export type BoxUnitSemantic =
  | 'Cents'
  | 'WholeDollars'
  | 'RateBps'
  | 'boolean'
  | 'OwnerRole'
  | 'IsoCountryCode'
  | 'UsStateCode'
  | 'OpaqueRef'
  | 'BoxCode'
  | 'IsoDate'
  | 'Form8949Box'
  | 'CapitalGainTerm'
  | 'CapitalAssetClass'
  | 'RentalPropertyType'
  | 'Days'
  | 'MicroShares'
  | 'Text';

/** Guardrail trigger attached to an information-return box in the box catalog. */
export interface BoxGuardrailTrigger {
  readonly lintCode: LintCode;
  readonly severity: LintSeverity;
  readonly condition: string;
  readonly blockedFormIds?: readonly FormId[];
  readonly triggerCodes?: readonly string[];
}

/** Canonical mapping from an IRS box to its RFC 6901 pointer pattern and Tier-1 provenance. */
export interface BoxCatalogEntry {
  readonly id: string;
  readonly docType: BoxCatalogDocType;
  readonly boxRef: string;
  readonly label: string;
  readonly pointerPattern: string;
  readonly unit: BoxUnitSemantic;
  readonly required: boolean;
  readonly targetForms: readonly FormId[];
  readonly targetFormLines: readonly string[];
  readonly guardrails: readonly BoxGuardrailTrigger[];
  readonly authorityRef: AuthorityRef;
}

/** Single missing input leaf emitted by `getMissingInputs`. */
export interface MissingInputItem {
  readonly pointer: string;
  readonly formId: FormId;
  readonly sourceDocType?: SourceDocumentType;
  readonly boxRef?: string;
  readonly required: boolean;
  readonly reason: string;
  readonly dependsOnPointers?: readonly string[];
  readonly authorityRef: AuthorityRef;
}

/** Inactive Fact-Graph branch pruned deterministically by `getMissingInputs`. */
export interface PrunedBranchNote {
  readonly branchId: string;
  readonly prunedPointers: readonly string[];
  readonly reason: string;
  readonly authorityRef: AuthorityRef;
}

/** Branch-pruned completeness report returned by `getMissingInputs`. */
export interface MissingInputPlan {
  readonly taxYear: TaxYear;
  readonly isCompleteForCalculation: boolean;
  readonly activeBlockedCodes: readonly HardStopLintCode[];
  readonly missingInputs: readonly MissingInputItem[];
  readonly resolvedForms: readonly FormId[];
  readonly prunedBranches: readonly PrunedBranchNote[];
}

/** Supported rule-fact query topics. */
export const RULE_FACT_TOPICS = [
  'standard_deduction',
  'brackets',
  'charitable',
  'fbar',
  'payroll',
  'scope_gates',
  'salt_cap',
  'sec68',
  'senior_deduction',
  'qbi',
  'ctc',
  'hsa',
  'amt',
  'niit',
  'medicare_surtax',
  'rental_real_estate',
  'passive_activity',
  'real_estate_professional',
  'vacation_home_personal_use',
  'feie',
  'ftc',
  'fatca_8938',
  'form_8606',
  'espp',
] as const;

/** Topic union for `getRuleFacts`. */
export type RuleFactTopic = (typeof RULE_FACT_TOPICS)[number];

/** Query filter accepted by `getRuleFacts`. */
export interface RuleFactQuery {
  readonly topic?: RuleFactTopic;
  readonly formId?: FormId;
  readonly filingStatus?: FilingStatus;
}

/** Compact authoritative threshold/rule card returned by `getRuleFacts`. */
export interface RuleFactCard {
  readonly factId: string;
  readonly taxYear: TaxYear;
  readonly topic: RuleFactTopic;
  readonly formId?: FormId;
  readonly filingStatus?: FilingStatus;
  readonly title: string;
  readonly parameters: Readonly<Record<string, number | string | boolean>>;
  readonly summary: string;
  readonly authorityRef: AuthorityRef;
}

/** Build-time RFC 8785 static manifest exported to `manifests/taxir-intake-2026.0.json`. */
export interface StaticIntakeManifest {
  readonly schemaVersion: string;
  readonly taxYear: TaxYear;
  readonly capabilityManifest: CapabilityManifest;
  readonly formTriggers: readonly DeclarativeFormTrigger[];
  readonly boxCatalog: readonly BoxCatalogEntry[];
  readonly ruleFacts: readonly RuleFactCard[];
}
