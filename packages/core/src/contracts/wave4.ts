import type { Form1116IncomeCategory, HousingLocalityCode, OwnerRole, WholeDollars } from '../types/index.js';

/** Individual (TAXPAYER or SPOUSE) Form 2555 FEIE & Housing calculation output (Tier 3). */
export interface ComputedForm2555IndividualTier3 {
  readonly owner: OwnerRole;
  readonly qualifies: boolean;
  readonly disqualificationReason?:
    | 'US_GOVT_EMPLOYER'
    | 'INSUFFICIENT_QUALIFYING_DAYS'
    | 'REVOKED_WITHIN_5_YEARS'
    | 'NONE';
  readonly housingLocalityCd: HousingLocalityCode;
  readonly qualifyingDaysInTaxYear: number;
  readonly proratedMaxExclusionDollars: WholeDollars;
  readonly foreignEarnedIncomeExclusionDollars: WholeDollars;
  readonly proratedHousingBaseDollars: WholeDollars;
  readonly proratedHousingLimitDollars: WholeDollars;
  readonly housingExclusionDollars: WholeDollars;
  readonly housingDeductionDollars: WholeDollars;
  readonly disallowedAllocableDeductionsDollars: WholeDollars;
  readonly netExcludedForeignIncomeDollars: WholeDollars;
}

/** Combined Form 2555 Foreign Earned Income & Housing output (Tier 3). */
export interface ComputedForm2555Tier3 {
  readonly isAttached: boolean;
  readonly filings: readonly ComputedForm2555IndividualTier3[];
  /** Negative exclusion reported on Schedule 1 Line 8d (`<= 0`). */
  readonly schedule1Line8dExclusionDollars: WholeDollars;
  /** Self-employed foreign housing deduction on Schedule 1 Line 24j (`>= 0`). */
  readonly schedule1Line24jHousingDeductionDollars: WholeDollars;
  /** Net excluded FEIE + housing added back for MAGI & § 911(f) FEITW stacking (`>= 0`). */
  readonly totalNetExcludedForMagiAndFeitwDollars: WholeDollars;
  /** IRC § 24(d)(3): Form 2555 bars refundable Additional Child Tax Credit (ACTC). */
  readonly barsRefundableActc: boolean;
}

/** Single-basket Form 1116 Foreign Tax Credit calculation output (Tier 3). */
export interface ComputedForm1116BasketTier3 {
  readonly incomeCategoryCd: Form1116IncomeCategory;
  readonly grossForeignIncomeDollars: WholeDollars;
  readonly allocableDeductionsDollars: WholeDollars;
  readonly foreignTaxableIncomeDollars: WholeDollars;
  readonly rawForeignTaxesPaidDollars: WholeDollars;
  readonly form2555DisallowedTaxesDollars: WholeDollars;
  readonly sec901jSanctionedDisallowedTaxesDollars: WholeDollars;
  readonly creditableCurrentTaxesDollars: WholeDollars;
  readonly priorCarryoverAvailableDollars: WholeDollars;
  readonly priorCarryoverAppliedDollars: WholeDollars;
  readonly expiredCarryoverDollars: WholeDollars;
  readonly worldwideDenominatorLine18Dollars: WholeDollars;
  readonly ftcLimitationDollars: WholeDollars;
  readonly allowableBasketCreditDollars: WholeDollars;
  readonly carryforwardOutDollars: WholeDollars;
}

/** Multi-basket Form 1116 Foreign Tax Credit output (Tier 3). */
export interface ComputedForm1116Tier3 {
  readonly isAttached: boolean;
  readonly usedSec904jDirectCreditBypass: boolean;
  readonly deductionInsteadOfCreditApplied: boolean;
  readonly schedule3Line1ForeignTaxCreditDollars: WholeDollars;
  readonly totalCreditableForeignTaxDollars: WholeDollars;
  readonly totalExcessCreditCarryforwardOutDollars: WholeDollars;
  readonly seniorDeductionLine18AddBackDollars: WholeDollars;
  readonly baskets: readonly ComputedForm1116BasketTier3[];
}

/** Form 8938 Specified Foreign Financial Assets (FATCA) evaluation output (Tier 3). */
export interface ComputedForm8938Tier3 {
  readonly isAttached: boolean;
  readonly abroadThresholdApplied: boolean;
  readonly totalMaxValueDollars: WholeDollars;
  readonly totalYearEndValueDollars: WholeDollars;
  readonly thresholdYearEndDollars: WholeDollars;
  readonly thresholdAnyDayDollars: WholeDollars;
  readonly requiresFbarWarning: boolean;
  readonly partIDepositAndCustodialCount: number;
  readonly partIIOtherAssetsCount: number;
  readonly partIIITotalTaxItemsDollars: WholeDollars;
}

/** Individual (TAXPAYER or SPOUSE) Form 8606 Parts I–II Backdoor Roth output (Tier 3). */
export interface ComputedForm8606IndividualTier3 {
  readonly owner: OwnerRole;
  readonly nondeductibleContributionsDollars: WholeDollars;
  readonly priorYearTotalBasisDollars: WholeDollars;
  readonly totalBasisAvailableDollars: WholeDollars;
  readonly yearEndTradSepSimpleValueDollars: WholeDollars;
  readonly totalDistributionsAndConversionsDollars: WholeDollars;
  /** Exact 5-decimal Line 10 nontaxable ratio scaled as integer `[0, 100_000]` (no floats). */
  readonly line10NontaxableRatioScaled100k: number;
  readonly nontaxablePortionOfDistributionsAndConversionsDollars: WholeDollars;
  readonly taxableIraDistributionsAdditionDollars: WholeDollars;
  readonly taxableRothConversionDollars: WholeDollars;
  readonly endingBasisCarryforwardDollars: WholeDollars;
  readonly annualIraContributionLimitDollars: WholeDollars;
  readonly excessNondeductibleContributionDollars: WholeDollars;
}

/** Combined Form 8606 Nondeductible IRAs & Backdoor Roth output (Tier 3). */
export interface ComputedForm8606Tier3 {
  readonly isAttached: boolean;
  readonly filings: readonly ComputedForm8606IndividualTier3[];
  readonly totalTaxableIraAdditionDollars: WholeDollars;
  readonly totalEndingBasisCarryforwardDollars: WholeDollars;
}

/** Computed Form 1040 Lines 6a/6b Social Security Benefits Worksheet summary (IRC § 86). */
export interface ComputedSocialSecuritySummary {
  readonly hasBenefits: boolean;
  readonly line6aNetBenefitsDollars: WholeDollars;
  readonly line6bTaxableBenefitsDollars: WholeDollars;
  readonly provisionalIncomeDollars: WholeDollars;
  readonly baseAmountDollars: WholeDollars;
  readonly additionalBaseAmountDollars: WholeDollars;
  readonly mfsLivedWithSpouseApplied: boolean;
  readonly withholdingBox6Dollars: WholeDollars;
}

/** Computed Schedule 1-A Part II Qualified Tips deduction (IRC § 224). */
export interface ComputedSchedule1APartIITips {
  readonly line5EmployeeTipsDollars: WholeDollars;
  readonly line7BusinessTipsDollars: WholeDollars;
  readonly line8TotalQualifiedTipsDollars: WholeDollars;
  readonly line9CappedQualifiedTipsDollars: WholeDollars;
  readonly line14PhaseoutReductionDollars: WholeDollars;
  readonly line15QualifiedTipsDeductionDollars: WholeDollars;
  readonly mfsDisqualified: boolean;
  readonly sstbDisqualifiedCount: number;
}

/** Computed Schedule 1-A Part III Qualified Overtime deduction (IRC § 225). */
export interface ComputedSchedule1APartIIIOvertime {
  readonly line17EmployeeOvertimeDollars: WholeDollars;
  readonly line19NonEmployeeOvertimeDollars: WholeDollars;
  readonly line20TotalQualifiedOvertimeDollars: WholeDollars;
  readonly line21CappedQualifiedOvertimeDollars: WholeDollars;
  readonly line26PhaseoutReductionDollars: WholeDollars;
  readonly line27QualifiedOvertimeDeductionDollars: WholeDollars;
  readonly mfsDisqualified: boolean;
}

/** Computed Schedule 1-A Part IV Qualified Passenger Vehicle Loan Interest (IRC § 163(h)(4)). */
export interface ComputedSchedule1APartIVCarLoanInterest {
  readonly line29QualifiedInterestDollars: WholeDollars;
  readonly line30CappedInterestDollars: WholeDollars;
  readonly line35PhaseoutReductionDollars: WholeDollars;
  readonly line36QualifiedVehicleLoanInterestDeductionDollars: WholeDollars;
  readonly disqualifiedVehicleCount: number;
}

/** Unified Schedule 1-A (Form 1040) Parts I–VI Additional Deductions output. */
export interface ComputedSchedule1ATier4 {
  readonly isAttached: boolean;
  readonly hasPartsIIThroughIVActivity: boolean;
  readonly line3MagiDollars: WholeDollars;
  readonly partII: ComputedSchedule1APartIITips;
  readonly partIII: ComputedSchedule1APartIIIOvertime;
  readonly partIV: ComputedSchedule1APartIVCarLoanInterest;
  readonly partVLine43SeniorDeductionDollars: WholeDollars;
  readonly line44TotalAdditionalDeductionsDollars: WholeDollars;
}

/** Per-owner Deductible Traditional IRA computation (IRC § 219 / Schedule 1 Line 20). */
export interface ComputedTraditionalIraOwnerTier4 {
  readonly owner: OwnerRole;
  readonly contributionDollars: WholeDollars;
  readonly annualLimitDollars: WholeDollars;
  readonly taxableCompensationDollars: WholeDollars;
  readonly coveredByWorkplacePlan: boolean;
  readonly phaseoutApplied: boolean;
  readonly maxDeductibleAfterPhaseoutDollars: WholeDollars;
  readonly deductibleContributionDollars: WholeDollars;
  readonly excessContributionDollars: WholeDollars;
}

/** Aggregate Deductible Traditional IRA output (Schedule 1 Line 20). */
export interface ComputedTraditionalIraTier4 {
  readonly isActive: boolean;
  readonly magiDollars: WholeDollars;
  readonly combinedTaxableCompensationDollars: WholeDollars;
  readonly owners: readonly ComputedTraditionalIraOwnerTier4[];
  readonly totalDeductibleIraDollars: WholeDollars;
}

/** Student Loan Interest deduction output (IRC § 221 / Schedule 1 Line 21). */
export interface ComputedStudentLoanInterestTier4 {
  readonly isActive: boolean;
  readonly rawInterestPaidDollars: WholeDollars;
  readonly cappedInterestDollars: WholeDollars;
  readonly magiDollars: WholeDollars;
  readonly phaseoutReductionDollars: WholeDollars;
  readonly deductibleInterestDollars: WholeDollars;
  readonly disqualifiedReason?: 'MFS' | 'DEPENDENT' | 'NONE';
}

/** Per-owner Form 8880 Saver's Credit calculation (IRC § 25B). */
export interface ComputedForm8880OwnerTier4 {
  readonly owner: OwnerRole;
  readonly eligible: boolean;
  readonly disqualificationReason?: 'UNDER_18' | 'DEPENDENT' | 'FULL_TIME_STUDENT' | 'NONE';
  readonly electiveDeferralsDollars: WholeDollars;
  readonly iraAndAbleContributionsDollars: WholeDollars;
  readonly testingPeriodDistributionsDollars: WholeDollars;
  readonly netEligibleContributionsDollars: WholeDollars;
}

/** Combined Form 8880 Saver's Credit output (Schedule 3 Line 4). */
export interface ComputedForm8880Tier4 {
  readonly isAttached: boolean;
  readonly magiDollars: WholeDollars;
  readonly creditRateBps: number;
  readonly owners: readonly ComputedForm8880OwnerTier4[];
  readonly totalEligibleContributionsDollars: WholeDollars;
  readonly tentativeCreditDollars: WholeDollars;
  readonly taxLimitBeforeSaversDollars: WholeDollars;
  readonly allowableCreditLine12Dollars: WholeDollars;
}

/** Schedule EIC / Form 1040 Line 27 Earned Income Credit output (IRC § 32). */
export interface ComputedScheduleEicTier4 {
  readonly isAttached: boolean;
  readonly eligible: boolean;
  readonly disqualificationReason?:
    | 'OPTED_OUT'
    | 'FORM_2555'
    | 'GATED_FORM_8862_OR_COMBAT_PAY'
    | 'NONRESIDENT'
    | 'NO_VALID_SSN'
    | 'DEPENDENT'
    | 'MFS_INELIGIBLE'
    | 'INVESTMENT_INCOME_OVER_LIMIT'
    | 'CHILDLESS_AGE_OR_HOME'
    | 'NO_EARNED_INCOME'
    | 'OVER_AGI_OR_EARNED_LIMIT'
    | 'NONE';
  readonly qualifyingChildrenCount: number;
  readonly qualifyingChildrenBucket: 0 | 1 | 2 | 3;
  readonly earnedIncomeDollars: WholeDollars;
  readonly agiDollars: WholeDollars;
  readonly investmentIncomeDollars: WholeDollars;
  readonly mfsSeparatedSpouseApplied: boolean;
  readonly creditBasedOnEarnedIncomeDollars: WholeDollars;
  readonly creditBasedOnAgiDollars: WholeDollars;
  readonly creditDollars: WholeDollars;
}

/** Computed Form 2441 Part III DCAP exclusion & taxable benefits summary (IRC § 129). */
export interface ComputedForm2441PartIIIDcap {
  readonly isActive: boolean;
  readonly totalBox10DcapDollars: WholeDollars;
  readonly carryoverPriorYearDollars: WholeDollars;
  readonly forfeitedBenefitsDollars: WholeDollars;
  readonly netDcapAvailableDollars: WholeDollars;
  readonly maxExclusionLimitDollars: WholeDollars;
  readonly excludedDcapBenefitsLine25Dollars: WholeDollars;
  readonly taxableDcapBenefitsLine26Dollars: WholeDollars;
}

/** Computed Form 2441 Child & Dependent Care Expenses credit & DCAP output (Schedule 3 Line 2 / Form 1040 Line 1e). */
export interface ComputedForm2441Tier4 {
  readonly isAttached: boolean;
  readonly qualifyingPersonsCount: number;
  readonly partIII: ComputedForm2441PartIIIDcap;
  readonly expenseLimitDollars: WholeDollars;
  readonly limitAfterDcapLine30Dollars: WholeDollars;
  readonly qualifiedExpensesDollars: WholeDollars;
  readonly taxpayerEarnedIncomeDollars: WholeDollars;
  readonly spouseEarnedIncomeDollars: WholeDollars;
  readonly allowableBaseLine6Dollars: WholeDollars;
  readonly creditRateBps: number;
  readonly tentativeCreditLine9Dollars: WholeDollars;
  readonly taxLimitBefore2441Dollars: WholeDollars;
  readonly allowableCreditLine11Dollars: WholeDollars;
  readonly mfsDisqualified: boolean;
}

/** Computed per-student Form 8863 education credit outcome. */
export interface ComputedForm8863StudentTier4 {
  readonly studentRole: 'TAXPAYER' | 'SPOUSE' | 'DEPENDENT';
  readonly dep_ref?: string;
  readonly creditType: 'AOTC' | 'LLC';
  readonly eligible: boolean;
  readonly disqualificationReason?:
    | 'MFS'
    | 'CLAIMANT_DEPENDENT'
    | 'CLAIMANT_NO_VALID_WORK_SSN'
    | 'STUDENT_NO_VALID_WORK_SSN'
    | 'DUPLICATE_STUDENT'
    | 'MISSING_1098T_OR_SCHOOL'
    | 'AOTC_4_YEARS_COMPLETED'
    | 'AOTC_NOT_HALF_TIME'
    | 'AOTC_NOT_DEGREE'
    | 'AOTC_FELONY_DRUG_CONVICTION'
    | 'NO_QUALIFIED_EXPENSES'
    | 'NONE';
  readonly adjustedQualifiedExpensesDollars: WholeDollars;
  readonly tentativeCreditDollars: WholeDollars;
  readonly creditAfterPhaseoutDollars: WholeDollars;
  readonly refundableAotcDollars: WholeDollars;
  readonly nonrefundableCreditDollars: WholeDollars;
}

/** Computed Form 8863 Education Credits output (Schedule 3 Line 3 & Form 1040 Line 29). */
export interface ComputedForm8863Tier4 {
  readonly isAttached: boolean;
  readonly magiDollars: WholeDollars;
  readonly students: readonly ComputedForm8863StudentTier4[];
  readonly aotcClaimedCount: number;
  readonly llcQualifiedExpensesDollars: WholeDollars;
  readonly llcTentativeCreditDollars: WholeDollars;
  readonly llcCreditAfterPhaseoutDollars: WholeDollars;
  readonly refundableAotcLine8Dollars: WholeDollars;
  readonly tentativeNonrefundableLine19Dollars: WholeDollars;
  readonly taxLimitBefore8863Dollars: WholeDollars;
  readonly nonrefundableCreditLine19Dollars: WholeDollars;
}

/** Convergence metadata mirror for Form 8962 Rev. Proc. 2014-41 SEHI <-> PTC loop. */
export interface Form8962ConvergenceMetadata {
  readonly iterations: number;
  readonly converged: boolean;
  readonly maxIterations: number;
}

/** Computed Form 8962 ACA Premium Tax Credit reconciliation output (Schedule 2 Line 1a / Schedule 3 Line 9). */
export interface ComputedForm8962Tier4 {
  readonly isAttached: boolean;
  readonly eligible: boolean;
  readonly disqualificationReason?:
    | 'DEPENDENT'
    | 'MFS_INELIGIBLE'
    | 'UNDER_100_FPL'
    | 'OVER_400_FPL_CLIFF'
    | 'NO_ACTIVE_1095A'
    | 'NONE';
  readonly taxFamilySize: number;
  readonly povertyGuidelineRegion: 'CONTIGUOUS_48_DC' | 'ALASKA' | 'HAWAII';
  readonly householdIncomeLine3Dollars: WholeDollars;
  readonly fplLine4Dollars: WholeDollars;
  readonly fplPercentageLine5: number;
  readonly applicableFigureTenThousandths: number;
  readonly annualContributionLine8aDollars: WholeDollars;
  readonly usedAnnualMethodLine11: boolean;
  readonly totalEnrollmentPremiumsDollars: WholeDollars;
  readonly totalSlcspPremiumsDollars: WholeDollars;
  readonly totalPtcLine24Dollars: WholeDollars;
  readonly totalAptcLine25Dollars: WholeDollars;
  readonly netPremiumTaxCreditLine26Dollars: WholeDollars;
  readonly excessAptcLine27Dollars: WholeDollars;
  readonly repaymentCapLine28Dollars: WholeDollars | null;
  readonly excessAptcRepaymentLine29Dollars: WholeDollars;
  readonly sehiPtcConvergence?: Form8962ConvergenceMetadata;
}

/** Computed Form 5329 Additional Taxes output (Parts I, III, IV, VII, IX -> Schedule 2 Line 8). */
export interface ComputedForm5329Tier4 {
  readonly isAttached: boolean;
  readonly partIEarlyDistributionTaxableDollars: WholeDollars;
  readonly partIExceptionReducedDollars: WholeDollars;
  readonly partITaxLine4Dollars: WholeDollars;
  readonly partIIIExcessTraditionalIraTaxLine17Dollars: WholeDollars;
  readonly partIVExcessRothIraTaxLine25Dollars: WholeDollars;
  readonly partVIIExcessHsaTaxLine49Dollars: WholeDollars;
  readonly partIXMissedRmdShortfallDollars: WholeDollars;
  readonly partIXMissedRmdTaxLine55Dollars: WholeDollars;
  readonly reasonableCauseWaiverRequested: boolean;
  readonly totalAdditionalTaxLine8Dollars: WholeDollars;
}
