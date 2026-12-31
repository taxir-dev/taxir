import type {
  AuthoritativeValue,
  AuthorityRef,
  CapabilityStatus,
  Cents,
  FilingStatus,
  FormId,
  HousingLocalityCode,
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

/** Schedule A OBBBA itemized deduction parameters (SALT cap/phaseout, 0.5% charity floor, IRC § 68). */
export interface ScheduleARules {
  readonly medicalFloorBps: AuthoritativeValue<RateBps>;
  readonly saltBaseCapByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
  readonly saltFloorByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
  readonly saltMagiThresholdByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
  readonly saltPhaseoutRateBps: AuthoritativeValue<RateBps>;
  readonly charitableAgiFloorBps: AuthoritativeValue<RateBps>;
  readonly charitableCashAgiCeilingBps: AuthoritativeValue<RateBps>;
  readonly charitableNonCashAgiCeilingBps: AuthoritativeValue<RateBps>;
  readonly sec68Enabled: AuthoritativeValue<boolean>;
  readonly sec68ReductionNumerator: AuthoritativeValue<number>;
  readonly sec68ReductionDenominator: AuthoritativeValue<number>;
  readonly sec68Bracket37ThresholdByStatus: Readonly<
    Record<FilingStatus, AuthoritativeValue<WholeDollars>>
  >;
  readonly gamblingLossCapRateBps: AuthoritativeValue<RateBps>;
}

/** Schedule 1-A Part V additional $6,000 Senior Deduction parameters (TY 2025–2028). */
export interface SeniorDeductionRules {
  readonly enabled: AuthoritativeValue<boolean>;
  readonly amountPerQualifyingIndividualDollars: AuthoritativeValue<WholeDollars>;
  readonly phaseoutRateBps: AuthoritativeValue<RateBps>;
  readonly magiThresholdByStatus: Readonly<
    Record<FilingStatus, AuthoritativeValue<WholeDollars | null>>
  >;
}

/** Schedule C & Schedule SE self-employment parameters. */
export interface SelfEmploymentRules {
  readonly netEarningsFactorBps: AuthoritativeValue<RateBps>;
  readonly oasdiSeRateBps: AuthoritativeValue<RateBps>;
  readonly medicareSeRateBps: AuthoritativeValue<RateBps>;
  readonly halfSeDeductionBps: AuthoritativeValue<RateBps>;
  readonly seFilingThresholdDollars: AuthoritativeValue<WholeDollars>;
  readonly simplifiedHomeOfficeRatePerSqFtDollars: AuthoritativeValue<WholeDollars>;
  readonly simplifiedHomeOfficeMaxSqFt: AuthoritativeValue<number>;
  readonly sepMaxContributionDollars: AuthoritativeValue<WholeDollars>;
  readonly sepEffectiveRateBps: AuthoritativeValue<RateBps>;
}

/** IRC § 199A QBI (Form 8995 / 8995-A) thresholds, phase-in ranges, and OBBBA active minimum. */
export interface QbiRules {
  readonly deductionRateBps: AuthoritativeValue<RateBps>;
  readonly thresholdByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
  readonly phaseInRangeByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
  readonly activeMinimumDeductionDollars: AuthoritativeValue<WholeDollars>;
  readonly activeMinimumQbiThresholdDollars: AuthoritativeValue<WholeDollars>;
}

/** Schedule 8812 Child Tax Credit, ACTC, and Credit for Other Dependents parameters. */
export interface ChildTaxCreditRules {
  readonly ctcPerChildDollars: AuthoritativeValue<WholeDollars>;
  readonly actcMaxPerChildDollars: AuthoritativeValue<WholeDollars>;
  readonly actcEarnedIncomeThresholdDollars: AuthoritativeValue<WholeDollars>;
  readonly actcEarnedIncomeRateBps: AuthoritativeValue<RateBps>;
  readonly odcPerDependentDollars: AuthoritativeValue<WholeDollars>;
  readonly phaseoutThresholdByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
  readonly phaseoutPerThousandDollars: AuthoritativeValue<WholeDollars>;
}

/** Form 8889 Health Savings Account (HSA) annual limits and OBBBA expansions. */
export interface HsaRules {
  readonly selfLimitDollars: AuthoritativeValue<WholeDollars>;
  readonly familyLimitDollars: AuthoritativeValue<WholeDollars>;
  readonly catchUpAge55Dollars: AuthoritativeValue<WholeDollars>;
  readonly dpcSelfMonthlyCapDollars: AuthoritativeValue<WholeDollars>;
  readonly dpcFamilyMonthlyCapDollars: AuthoritativeValue<WholeDollars>;
  readonly acaBronzeCatastrophicEligible: AuthoritativeValue<boolean>;
  readonly nonQualifiedDistributionPenaltyRateBps: AuthoritativeValue<RateBps>;
}

/** Schedule D & Form 8949 capital gains/losses parameters. */
export interface CapitalGainsRules {
  readonly netLossDeductionCapByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
  readonly unrecapturedSec1250RateBps: AuthoritativeValue<RateBps>;
  readonly collectibles28PctRateBps: AuthoritativeValue<RateBps>;
  readonly form8949DirectRowLimit: AuthoritativeValue<number>;
}

/** Schedule E Part I & Form 8582 Passive Activity Loss parameters. */
export interface PassiveRentalRules {
  readonly specialAllowanceByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
  readonly magiPhaseoutStartByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
  readonly phaseoutRateBps: AuthoritativeValue<RateBps>;
  readonly scheduleEDirectPropertyLimit: AuthoritativeValue<number>;
  readonly excludeHalfSeTaxFromPalMagi: AuthoritativeValue<boolean>;
}

/** Form 8959 Additional Medicare Tax (0.9%) parameters. */
export interface AdditionalMedicareTaxRules {
  readonly rateBps: AuthoritativeValue<RateBps>;
  readonly employerWithholdingThresholdDollars: AuthoritativeValue<WholeDollars>;
  readonly thresholdByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
}

/** Form 8960 Net Investment Income Tax (3.8%) parameters. */
export interface NiitRules {
  readonly rateBps: AuthoritativeValue<RateBps>;
  readonly thresholdByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
}

/** Form 6251 Core Alternative Minimum Tax (AMT) parameters. */
export interface AmtRules {
  readonly rate26Bps: AuthoritativeValue<RateBps>;
  readonly rate28Bps: AuthoritativeValue<RateBps>;
  readonly exemptionByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
  readonly phaseoutThresholdByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
  readonly phaseoutRateBps: AuthoritativeValue<RateBps>;
  readonly rate28ThresholdByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
}

/** Form 2555 Foreign Earned Income Exclusion & Foreign Housing parameters (Tier 3). */
export interface ForeignEarnedIncomeRules {
  readonly maxExclusionDollars: AuthoritativeValue<WholeDollars>;
  readonly housingBaseRateBps: AuthoritativeValue<RateBps>;
  readonly housingStandardCapRateBps: AuthoritativeValue<RateBps>;
  readonly housingBaseAnnualDollars: AuthoritativeValue<WholeDollars>;
  readonly housingStandardCapAnnualDollars: AuthoritativeValue<WholeDollars>;
  readonly daysInTaxYear: AuthoritativeValue<number>;
  readonly pptRequiredForeignDays: AuthoritativeValue<number>;
  readonly housingLimitByLocalityDollars: Readonly<
    Record<HousingLocalityCode, AuthoritativeValue<WholeDollars>>
  >;
}

/** Form 1116 Foreign Tax Credit parameters (Tier 3). */
export interface ForeignTaxCreditRules {
  readonly sec904jDirectCreditCapByStatus: Readonly<
    Record<FilingStatus, AuthoritativeValue<WholeDollars>>
  >;
  readonly carrybackYears: AuthoritativeValue<number>;
  readonly carryforwardYears: AuthoritativeValue<number>;
  readonly qdcgtwAdjustmentExemptForeignGainCapDollars: AuthoritativeValue<WholeDollars>;
  readonly topOrdinaryRateBps: AuthoritativeValue<RateBps>;
}

/** Form 8938 Statement of Specified Foreign Financial Assets (FATCA) thresholds (Tier 3). */
export interface FatcaForm8938Rules {
  readonly domesticYearEndThresholdByStatus: Readonly<
    Record<FilingStatus, AuthoritativeValue<WholeDollars>>
  >;
  readonly domesticAnyDayThresholdByStatus: Readonly<
    Record<FilingStatus, AuthoritativeValue<WholeDollars>>
  >;
  readonly abroadYearEndThresholdByStatus: Readonly<
    Record<FilingStatus, AuthoritativeValue<WholeDollars>>
  >;
  readonly abroadAnyDayThresholdByStatus: Readonly<
    Record<FilingStatus, AuthoritativeValue<WholeDollars>>
  >;
}

/** Form 8606 Nondeductible IRAs & Backdoor Roth Pro-Rata parameters (Tier 3). */
export interface Form8606Rules {
  readonly line10RatioDecimalPlaces: AuthoritativeValue<number>;
  readonly iraAnnualContributionLimitUnder50Dollars: AuthoritativeValue<WholeDollars>;
  readonly iraCatchUpAge50Dollars: AuthoritativeValue<WholeDollars>;
}

/** IRC § 423 / Form 3922 Employee Stock Purchase Plan (ESPP) parameters (Tier 1). */
export interface EsppRules {
  readonly qualifyingGrantHoldingYears: AuthoritativeValue<number>;
  readonly qualifyingTransferHoldingYears: AuthoritativeValue<number>;
  readonly maxStatutoryDiscountBps: AuthoritativeValue<RateBps>;
  readonly form8949CodeBAuthority: AuthorityRef;
  readonly schedule1Line8kAuthority: AuthorityRef;
}

/** IRC § 86 / Form 1040 Lines 6a–6b Social Security Benefits Worksheet parameters. */
export interface SocialSecurityRules {
  readonly baseAmountSingleOrHohOrQssOrMfsApartDollars: AuthoritativeValue<WholeDollars>;
  readonly baseAmountMfjDollars: AuthoritativeValue<WholeDollars>;
  readonly baseAmountMfsLivedTogetherDollars: AuthoritativeValue<WholeDollars>;
  readonly tier2GapSingleOrHohOrQssOrMfsApartDollars: AuthoritativeValue<WholeDollars>;
  readonly tier2GapMfjDollars: AuthoritativeValue<WholeDollars>;
  readonly tier1RateBps: AuthoritativeValue<RateBps>;
  readonly tier2RateBps: AuthoritativeValue<RateBps>;
}

/** Single-part Schedule 1-A (Parts II–IV) phaseout and statutory cap parameters. */
export interface Schedule1APartPhaseoutRules {
  readonly enabled: AuthoritativeValue<boolean>;
  readonly maxDeductionByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars | null>>>;
  readonly magiThresholdByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars | null>>>;
  readonly phaseoutIncrementDollars: AuthoritativeValue<WholeDollars>;
  readonly phaseoutReductionPerIncrementDollars: AuthoritativeValue<WholeDollars>;
}

/** OBBBA Schedule 1-A Parts II–IV parameters (Tips § 224, Overtime § 225, Vehicle Loan § 163(h)(4)). */
export interface Schedule1AParts2To4Rules {
  readonly tips: Schedule1APartPhaseoutRules;
  readonly overtime: Schedule1APartPhaseoutRules;
  readonly vehicleLoanInterest: Schedule1APartPhaseoutRules;
}

/** Common Schedule 1 Part II rules (Educator Expenses, Deductible Traditional IRA, Student Loan Interest). */
export interface Schedule1CommonRules {
  readonly educatorExpenseMaxPerPersonDollars: AuthoritativeValue<WholeDollars>;
  readonly traditionalIra: {
    readonly singleOrHohOrMfsApartStartDollars: AuthoritativeValue<WholeDollars>;
    readonly singleOrHohOrMfsApartEndDollars: AuthoritativeValue<WholeDollars>;
    readonly mfjOrQssCoveredStartDollars: AuthoritativeValue<WholeDollars>;
    readonly mfjOrQssCoveredEndDollars: AuthoritativeValue<WholeDollars>;
    readonly mfjNonCoveredWithCoveredSpouseStartDollars: AuthoritativeValue<WholeDollars>;
    readonly mfjNonCoveredWithCoveredSpouseEndDollars: AuthoritativeValue<WholeDollars>;
    readonly mfsLivedTogetherStartDollars: AuthoritativeValue<WholeDollars>;
    readonly mfsLivedTogetherEndDollars: AuthoritativeValue<WholeDollars>;
    readonly partialPhaseoutRoundingStepDollars: AuthoritativeValue<WholeDollars>;
    readonly partialPhaseoutMinimumDollars: AuthoritativeValue<WholeDollars>;
  };
  readonly studentLoanInterest: {
    readonly maxDeductionDollars: AuthoritativeValue<WholeDollars>;
    readonly phaseoutStartByStatus: Readonly<
      Record<FilingStatus, AuthoritativeValue<WholeDollars | null>>
    >;
    readonly phaseoutWidthByStatus: Readonly<
      Record<FilingStatus, AuthoritativeValue<WholeDollars | null>>
    >;
  };
}

/** Form 8880 Saver's Credit (IRC § 25B) thresholds and rates. */
export interface SaversCredit8880Rules {
  readonly maxEligibleContributionPerPersonDollars: AuthoritativeValue<WholeDollars>;
  readonly rate50Bps: AuthoritativeValue<RateBps>;
  readonly rate20Bps: AuthoritativeValue<RateBps>;
  readonly rate10Bps: AuthoritativeValue<RateBps>;
  readonly agiThresholdsByStatus: Readonly<
    Record<
      FilingStatus,
      AuthoritativeValue<{
        readonly rate50MaxDollars: WholeDollars;
        readonly rate20MaxDollars: WholeDollars;
        readonly rate10MaxDollars: WholeDollars;
      }>
    >
  >;
}

/** Per-bucket Schedule EIC statutory formula and Rev. Proc. inflation-adjusted parameters. */
export interface EitcBucketScheduleParams {
  readonly phaseInRateBps: RateBps;
  readonly phaseOutRateBps: RateBps;
  readonly earnedIncomeAmountDollars: WholeDollars;
  readonly maxCreditDollars: WholeDollars;
  readonly phaseoutStartSingleOrHohOrQssDollars: WholeDollars;
  readonly phaseoutStartMfjDollars: WholeDollars;
  readonly completedPhaseoutSingleOrHohOrQssDollars: WholeDollars;
  readonly completedPhaseoutMfjDollars: WholeDollars;
}

/** Complete Schedule EIC (IRC § 32) calculation parameters. */
export interface EitcScheduleRules {
  readonly tableBracketStepDollars: AuthoritativeValue<WholeDollars>;
  readonly investmentIncomeLimitDollars: AuthoritativeValue<WholeDollars>;
  readonly byQualifyingChildren: Readonly<
    Record<EitcQualifyingChildrenBucket, AuthoritativeValue<EitcBucketScheduleParams>>
  >;
}

/** Form 2441 Child & Dependent Care Credit and Part III DCAP parameters (IRC § 21 / § 129). */
export interface ChildCare2441Rules {
  readonly maxExpensesOnePersonDollars: AuthoritativeValue<WholeDollars>;
  readonly maxExpensesTwoPlusPersonsDollars: AuthoritativeValue<WholeDollars>;
  readonly deemedMonthlyIncomeOnePersonDollars: AuthoritativeValue<WholeDollars>;
  readonly deemedMonthlyIncomeTwoPlusDollars: AuthoritativeValue<WholeDollars>;
  readonly dcapMaxExclusionDollars: AuthoritativeValue<WholeDollars>;
  readonly dcapMfsExclusionDollars: AuthoritativeValue<WholeDollars>;
  readonly topRateBps: AuthoritativeValue<RateBps>;
  readonly midRateBps: AuthoritativeValue<RateBps>;
  readonly floorRateBps: AuthoritativeValue<RateBps>;
  readonly phaseout1StartDollars: AuthoritativeValue<WholeDollars>;
  readonly phaseout1StepDollars: AuthoritativeValue<WholeDollars>;
  readonly rateDropPerStepBps: AuthoritativeValue<RateBps>;
  readonly phaseout2StartByStatus: AuthoritativeValue<Readonly<Record<FilingStatus, WholeDollars>> | null>;
  readonly phaseout2StepByStatus: AuthoritativeValue<Readonly<Record<FilingStatus, WholeDollars>> | null>;
}

/** Form 8863 AOTC & LLC education credit parameters (IRC § 25A). */
export interface Education8863Rules {
  readonly aotcTier1CapDollars: AuthoritativeValue<WholeDollars>;
  readonly aotcTier1RateBps: AuthoritativeValue<RateBps>;
  readonly aotcTier2CapDollars: AuthoritativeValue<WholeDollars>;
  readonly aotcTier2RateBps: AuthoritativeValue<RateBps>;
  readonly aotcMaxPerStudentDollars: AuthoritativeValue<WholeDollars>;
  readonly aotcRefundableRateBps: AuthoritativeValue<RateBps>;
  readonly aotcMaxRefundablePerStudentDollars: AuthoritativeValue<WholeDollars>;
  readonly llcMaxQualifiedExpensesReturnDollars: AuthoritativeValue<WholeDollars>;
  readonly llcRateBps: AuthoritativeValue<RateBps>;
  readonly llcMaxCreditReturnDollars: AuthoritativeValue<WholeDollars>;
  readonly phaseoutStartByStatus: Readonly<
    Record<FilingStatus, AuthoritativeValue<WholeDollars | null>>
  >;
  readonly phaseoutEndByStatus: Readonly<
    Record<FilingStatus, AuthoritativeValue<WholeDollars | null>>
  >;
  readonly requireValidWorkSsnForEducationCredits: AuthoritativeValue<boolean>;
}

/** Single linear band in Form 8962 Table 2 applicable figure schedule (rates scaled by 10,000). */
export interface AcaApplicableFigureBand {
  readonly minFplPctInclusive: number;
  readonly maxFplPctInclusive: number | null;
  readonly initialRateTenThousandths: number;
  readonly finalRateTenThousandths: number;
}

/** Prior-year HHS Federal Poverty Guideline parameters for one Form 8962 region table. */
export interface AcaFplTableEntry {
  readonly onePersonDollars: WholeDollars;
  readonly additionalPersonDollars: WholeDollars;
}

/** Form 8962 ACA Premium Tax Credit parameters (IRC § 36B). */
export interface AcaPtc8962Rules {
  readonly fplByRegion: Readonly<
    Record<'CONTIGUOUS_48_DC' | 'ALASKA' | 'HAWAII', AuthoritativeValue<AcaFplTableEntry>>
  >;
  readonly enforce400FplCliff: AuthoritativeValue<boolean>;
  readonly applicableFigureBands: AuthoritativeValue<readonly AcaApplicableFigureBand[]>;
  readonly repaymentCaps: AuthoritativeValue<{
    readonly enabled: boolean;
    readonly under200SingleDollars: WholeDollars;
    readonly under200OtherDollars: WholeDollars;
    readonly band200To299SingleDollars: WholeDollars;
    readonly band200To299OtherDollars: WholeDollars;
    readonly band300To399SingleDollars: WholeDollars;
    readonly band300To399OtherDollars: WholeDollars;
  }>;
}

/** Form 5329 Additional Taxes rate parameters (IRC §§ 72(t), 4973, 4974). */
export interface Form5329Rules {
  readonly earlyDistributionStandardRateBps: AuthoritativeValue<RateBps>;
  readonly earlyDistributionSimple2YrRateBps: AuthoritativeValue<RateBps>;
  readonly excessContributionRateBps: AuthoritativeValue<RateBps>;
  readonly missedRmdStandardRateBps: AuthoritativeValue<RateBps>;
  readonly missedRmdTimelyCorrectedRateBps: AuthoritativeValue<RateBps>;
}

/** IRC § 280F luxury passenger auto annual depreciation limits. */
export interface Sec280FAutoLimitsDollars {
  readonly year1WithBonus: WholeDollars;
  readonly year1WithoutBonus: WholeDollars;
  readonly year2: WholeDollars;
  readonly year3: WholeDollars;
  readonly year4Plus: WholeDollars;
}

/** Form 4562 depreciation, § 179, bonus, § 280F, and Form 8829 recovery rules. */
export interface Depreciation4562Rules {
  readonly section179MaxDollars: AuthoritativeValue<WholeDollars>;
  readonly section179PhaseoutThresholdDollars: AuthoritativeValue<WholeDollars>;
  readonly section179HeavySuvCapDollars: AuthoritativeValue<WholeDollars>;
  readonly obbbaBonusRateBps: AuthoritativeValue<RateBps>;
  readonly legacyPreJan202025BonusRateBps: AuthoritativeValue<RateBps>;
  readonly midQuarterThresholdBps: AuthoritativeValue<RateBps>;
  readonly listedPropertyMinBusinessUseBps: AuthoritativeValue<RateBps>;
  readonly sec280FAutoLimitsDollars: AuthoritativeValue<Sec280FAutoLimitsDollars>;
  readonly homeOfficeDepreciationRecoveryYears: AuthoritativeValue<number>;
}

/** Pass-through loss & Form 461 IRC § 461(l) excess business loss rules (Wave 6). */
export interface PassThroughLossRules {
  readonly excessBusinessLossLimitByStatus: Readonly<
    Record<FilingStatus, AuthoritativeValue<WholeDollars>>
  >;
  readonly excessBusinessLossPermanentInd: AuthoritativeValue<boolean>;
  readonly scheduleK1PartIISeTaxAppliesToGeneralPartner: AuthoritativeValue<boolean>;
}

/** Prior-year AMT parameters used by Form 8801 Part I exclusion-item computation. */
export interface Form8801PriorYearAmtRules {
  readonly priorTaxYear: AuthoritativeValue<2024 | 2025>;
  readonly exemptionByStatus: Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>>;
  readonly phaseoutThresholdByStatus: Readonly<
    Record<FilingStatus, AuthoritativeValue<WholeDollars>>
  >;
  readonly phaseoutRateBps: AuthoritativeValue<RateBps>;
  readonly rate26Bps: AuthoritativeValue<RateBps>;
  readonly rate28Bps: AuthoritativeValue<RateBps>;
  readonly rate28ThresholdByStatus: Readonly<
    Record<FilingStatus, AuthoritativeValue<WholeDollars>>
  >;
}

/** Form 4547 Trump Account rules (`P.L. 119-21 § 70204; IRC §§ 530A, 128, 6434`). */
export interface TrumpAccount4547Rules {
  readonly enabled: AuthoritativeValue<boolean>;
  readonly annualContributionLimitDollars: AuthoritativeValue<WholeDollars>;
  readonly employerSec128ExclusionLimitDollars: AuthoritativeValue<WholeDollars>;
  readonly pilotContributionDollars: AuthoritativeValue<WholeDollars>;
}

/** Wave 7 ruleset parameters (Form 8283, Form 8801 prior-year AMT, Form 4547 Trump Accounts). */
export interface Wave7PolishRules {
  readonly form8283SectionAThresholdDollars: AuthoritativeValue<WholeDollars>;
  readonly form8283SectionBAppraisalThresholdDollars: AuthoritativeValue<WholeDollars>;
  readonly noncashCharity50PctAgiCeilingBps: AuthoritativeValue<RateBps>;
  readonly noncashCharity30PctAgiCeilingBps: AuthoritativeValue<RateBps>;
  readonly noncashCharity20PctAgiCeilingBps: AuthoritativeValue<RateBps>;
  readonly form8801PriorYearAmt: Form8801PriorYearAmtRules;
  readonly trumpAccount4547: TrumpAccount4547Rules;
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
  readonly scheduleA: ScheduleARules;
  readonly seniorDeduction: SeniorDeductionRules;
  readonly schedule1A: Schedule1AParts2To4Rules;
  readonly schedule1Common: Schedule1CommonRules;
  readonly saversCredit8880: SaversCredit8880Rules;
  readonly eitcSchedule: EitcScheduleRules;
  readonly childCare2441: ChildCare2441Rules;
  readonly education8863: Education8863Rules;
  readonly acaPtc8962: AcaPtc8962Rules;
  readonly additionalTaxes5329: Form5329Rules;
  readonly depreciation4562: Depreciation4562Rules;
  readonly passThroughLoss: PassThroughLossRules;
  readonly wave7Polish: Wave7PolishRules;
  readonly selfEmployment: SelfEmploymentRules;
  readonly qbi: QbiRules;
  readonly childTaxCredit: ChildTaxCreditRules;
  readonly hsa: HsaRules;
  readonly capitalGains: CapitalGainsRules;
  readonly espp: EsppRules;
  readonly passiveRental: PassiveRentalRules;
  readonly additionalMedicareTax: AdditionalMedicareTaxRules;
  readonly niit: NiitRules;
  readonly amt: AmtRules;
  readonly foreignEarnedIncome: ForeignEarnedIncomeRules;
  readonly foreignTaxCredit: ForeignTaxCreditRules;
  readonly fatcaForm8938: FatcaForm8938Rules;
  readonly form8606: Form8606Rules;
  readonly socialSecurity: SocialSecurityRules;
  readonly capabilityManifest: CapabilityManifest;
}
