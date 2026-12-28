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
