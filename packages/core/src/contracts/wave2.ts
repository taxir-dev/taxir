import type { BizRef, Cents, EsppRef, OwnerRole, WholeDollars } from '../types/index.js';
import type {
  CapitalGainTerm,
  Form8949BoxCategory,
} from '../schemas/slices/capital-assets.js';
import type { ComputedSchedule1ATier4 } from './wave4.js';

/** Convergence metadata emitted by `@taxir/calc` bounded fixed-point solvers (max 10 iterations). */
export interface FixedPointConvergenceResult {
  readonly iterations: number;
  readonly converged: boolean;
  readonly maxIterations: number;
}

/** Per-business and aggregate Schedule C calculation output (Tier 1). */
export interface ComputedScheduleCBusinessTier1 {
  readonly biz_ref: BizRef;
  readonly owner: OwnerRole;
  readonly grossReceiptsDollars: WholeDollars;
  readonly grossIncomeDollars: WholeDollars;
  readonly totalExpensesExcludingHomeOfficeDollars: WholeDollars;
  readonly simplifiedHomeOfficeDeductionDollars: WholeDollars;
  readonly form4562DepreciationDollars?: WholeDollars;
  readonly form8829HomeOfficeDeductionDollars?: WholeDollars;
  readonly netProfitOrLossDollars: WholeDollars;
  readonly isSstbInd: boolean;
  readonly materialParticipationInd: boolean;
  readonly w2WagesPaidForQbiDollars: WholeDollars;
  readonly ubiaQualifiedPropertyDollars: WholeDollars;
}

export interface ComputedScheduleCTier1 {
  readonly isAttached: boolean;
  readonly businesses: readonly ComputedScheduleCBusinessTier1[];
  readonly totalNetProfitOrLossDollars: WholeDollars;
}

/** Schedule SE calculation output (Tier 1). */
export interface ComputedScheduleSETier1 {
  readonly isAttached: boolean;
  readonly netSelfEmploymentEarningsDollars: WholeDollars;
  readonly taxableSocialSecuritySelfEmploymentDollars: WholeDollars;
  readonly socialSecurityTaxDollars: WholeDollars;
  readonly medicareTaxDollars: WholeDollars;
  readonly totalSelfEmploymentTaxDollars: WholeDollars;
  readonly halfSeDeductionDollars: WholeDollars;
  readonly seHealthInsuranceDeductionDollars: WholeDollars;
  readonly sepContributionDeductionDollars: WholeDollars;
  readonly convergence: FixedPointConvergenceResult;
}

/** Form 8995 / 8995-A QBI calculation output (Tier 1 single-trade scope). */
export interface ComputedForm8995Tier1 {
  readonly isAttached: boolean;
  readonly formUsed: 'F8995' | 'F8995A' | 'NONE';
  readonly totalQualifiedBusinessIncomeDollars: WholeDollars;
  readonly priorYearQbiLossCarryforwardAppliedDollars: WholeDollars;
  readonly nextYearQbiLossCarryforwardDollars: WholeDollars;
  readonly tentativeQbiDeductionDollars: WholeDollars;
  readonly taxableIncomeLimitationDollars: WholeDollars;
  readonly activeMinimumApplied: boolean;
  readonly usedScheduleBAggregation?: boolean;
  readonly reitAndPtpQbiNetDollars?: WholeDollars;
  readonly reitAndPtpCarryforwardOutDollars?: WholeDollars;
  readonly qbiDeductionDollars: WholeDollars;
}

/** Schedule 8812 Child Tax Credit / ACTC / Credit for Other Dependents output (Tier 1). */
export interface ComputedSchedule8812Tier1 {
  readonly isAttached: boolean;
  readonly qualifyingChildrenUnder17Count: number;
  readonly otherDependentsCount: number;
  readonly initialCreditDollars: WholeDollars;
  readonly phaseoutReductionDollars: WholeDollars;
  readonly creditAfterPhaseoutDollars: WholeDollars;
  readonly nonrefundableCreditLine19Dollars: WholeDollars;
  readonly additionalChildTaxCreditLine28Dollars: WholeDollars;
}

/** Form 8889 Health Savings Account (HSA) calculation output (Tier 1). */
export interface ComputedForm8889Tier1 {
  readonly isAttached: boolean;
  readonly totalAnnualLimitDollars: WholeDollars;
  readonly employerBox12WContributionsDollars: WholeDollars;
  readonly directContributionsDollars: WholeDollars;
  readonly deductibleHsaContributionDollars: WholeDollars;
  readonly excessContributionDollars: WholeDollars;
  readonly taxableDistributionsDollars: WholeDollars;
  /** Form 8889 Line 17b 20% additional tax on non-qualified HSA distributions (IRC § 223(f)(4)). */
  readonly additionalTaxLine17bDollars: WholeDollars;
}

/** Aggregated Form 1099-R retirement distribution output (Tier 1). */
export interface Computed1099RSummaryTier1 {
  readonly line4aIraDistributionsDollars: WholeDollars;
  readonly line4bTaxableIraDistributionsDollars: WholeDollars;
  readonly line5aPensionsAnnuitiesDollars: WholeDollars;
  readonly line5bTaxablePensionsAnnuitiesDollars: WholeDollars;
  readonly federalWithheld1099RDollars: WholeDollars;
}

/** Schedule A OBBBA itemized deduction calculation output (Tier 1). */
export interface ComputedScheduleATier1 {
  readonly isAttached: boolean;
  readonly deductibleMedicalDollars: WholeDollars;
  readonly totalSaltPaidDollars: WholeDollars;
  readonly effectiveSaltCapDollars: WholeDollars;
  readonly deductibleSaltDollars: WholeDollars;
  readonly deductibleInterestDollars: WholeDollars;
  readonly deductibleInvestmentInterestDollars?: WholeDollars;
  readonly charitableFloorDollars: WholeDollars;
  readonly charitableCurrentYearAllowedDollars: WholeDollars;
  readonly charitableCarryoverPre2026UsedDollars: WholeDollars;
  readonly deductibleCharitableDollars: WholeDollars;
  readonly charitableCarryforwardDollars: WholeDollars;
  readonly deductibleGamblingLossesDollars?: WholeDollars;
  readonly otherItemizedDollars: WholeDollars;
  readonly otherwiseAllowableItemizedDollars: WholeDollars;
  readonly sec68ReductionDollars: WholeDollars;
  readonly finalItemizedDeductionsDollars: WholeDollars;
}

/** Schedule 1-A Part V $6,000 Senior Deduction calculation output (Tier 1). */
export interface ComputedSchedule1APartVTier1 {
  readonly isAttached: boolean;
  readonly qualifyingIndividualsCount: number;
  readonly grossSeniorDeductionDollars: WholeDollars;
  readonly magiUsedDollars: WholeDollars;
  readonly phaseoutReductionDollars: WholeDollars;
  readonly allowableSeniorDeductionDollars: WholeDollars;
}

/** Pass 3 bounded fixed-point deduction orchestration output (Tier 1). */
export interface ComputedPass3DeductionsTier1 {
  readonly selectedMethod: 'STANDARD' | 'ITEMIZED';
  readonly standardDeductionDollars: WholeDollars;
  readonly line12eDeductionDollars: WholeDollars;
  readonly line12fNonItemizerCharitableDollars: WholeDollars;
  /** @deprecated Use `line13aSchedule1ATotalDollars` (or `schedule1APartV.allowableSeniorDeductionDollars` for Part V Senior Deduction only). */
  readonly line13aSchedule1APartVDollars: WholeDollars;
  /** Full Schedule 1-A total carried to Form 1040 Line 13a (Parts II–V combined). */
  readonly line13aSchedule1ATotalDollars: WholeDollars;
  readonly line13bQbiDeductionDollars: WholeDollars;
  readonly line14TotalDeductionsDollars: WholeDollars;
  readonly scheduleA: ComputedScheduleATier1;
  readonly schedule1APartV: ComputedSchedule1APartVTier1;
  readonly schedule1A?: ComputedSchedule1ATier4;
  readonly convergence: FixedPointConvergenceResult;
}

/** Form 8949 routing mode per box (`A`–`F`). */
export type Form8949RoutingMode =
  | 'EXCEPTION_1_DIRECT_SCH_D'
  | 'DIRECT_FORM_8949_ROWS'
  | 'EXCEPTION_2_SUMMARY_WITH_STATEMENT';

/** Aggregated Form 8949 summary for a single box (`A`–`F`). */
export interface ComputedForm8949BoxSummary {
  readonly boxCategory: Form8949BoxCategory;
  readonly routingMode: Form8949RoutingMode;
  readonly lotCount: number;
  readonly proceedsDollars: WholeDollars;
  readonly costBasisDollars: WholeDollars;
  readonly adjustmentDollars: WholeDollars;
  readonly gainOrLossDollars: WholeDollars;
}

/** Form 8949 compilation output across Boxes A–F (Tier 1). */
export interface ComputedForm8949Tier1 {
  readonly isAttached: boolean;
  readonly requiresException2StatementPdf: boolean;
  readonly boxes: readonly ComputedForm8949BoxSummary[];
}

/** Schedule D capital gains & losses computation output (Tier 1). */
export interface ComputedScheduleDTier1 {
  readonly isAttached: boolean;
  readonly netShortTermGainOrLossDollars: WholeDollars;
  readonly netLongTermGainOrLossDollars: WholeDollars;
  readonly combinedNetGainOrLossDollars: WholeDollars;
  readonly form1040Line7aCapitalGainOrLossDollars: WholeDollars;
  readonly unrecapturedSec1250GainDollars: WholeDollars;
  readonly collectibles28PctGainDollars: WholeDollars;
  readonly shortTermCarryoverOutDollars: WholeDollars;
  readonly longTermCarryoverOutDollars: WholeDollars;
  readonly requiresScheduleDTaxWorksheet: boolean;
}

/** Classification of an IRC § 423 ESPP stock disposition. */
export type EsppDispositionType = 'QUALIFYING' | 'DISQUALIFYING';

/** Computed per-lot IRC § 423 ESPP disposition breakdown preserving exact cents. */
export interface ComputedEsppDispositionLot {
  readonly espp_ref: EsppRef;
  readonly dispositionType: EsppDispositionType;
  readonly term: CapitalGainTerm;
  readonly form8949BoxCategory: Form8949BoxCategory;
  readonly purchaseCostCents: Cents;
  readonly ordinaryIncomeCents: Cents;
  readonly w2ReportedOrdinaryIncomeCents: Cents;
  readonly schedule1Line8kAdditionCents: Cents;
  readonly adjustedBasisCents: Cents;
  readonly form8949ReportedBasisCents: Cents;
  readonly form8949AdjustmentCodes: readonly string[];
  readonly form8949AdjustmentAmtCents: Cents;
  readonly capitalGainOrLossCents: Cents;
  readonly ordinaryIncomeDollars: WholeDollars;
  readonly capitalGainOrLossDollars: WholeDollars;
}

/** Aggregated Form 3922 / IRC § 423 ESPP disposition output (Tier 1). */
export interface ComputedEsppSummaryTier1 {
  readonly isAttached: boolean;
  readonly dispositions: readonly ComputedEsppDispositionLot[];
  readonly totalOrdinaryIncomeDollars: WholeDollars;
  readonly w2ReportedOrdinaryIncomeDollars: WholeDollars;
  readonly schedule1Line8kStockOptionsDollars: WholeDollars;
  readonly totalCapitalGainOrLossDollars: WholeDollars;
}

/** Schedule 1 (Form 1040) additional income & adjustments summary (Tier 1 + Tier 2). */
export interface ComputedSchedule1Tier1 {
  readonly isAttached: boolean;
  readonly line1TaxableRefundsDollars?: WholeDollars;
  readonly line3BusinessIncomeOrLossDollars: WholeDollars;
  readonly line4OtherGainsOrLossesDollars?: WholeDollars;
  readonly line5RentalRealEstateRoyaltiesDollars?: WholeDollars;
  readonly line7UnemploymentCompensationDollars?: WholeDollars;
  readonly line8bGamblingIncomeDollars?: WholeDollars;
  readonly line8dForeignEarnedIncomeExclusionDollars?: WholeDollars;
  readonly line8fTaxableHsaDistributionsDollars: WholeDollars;
  readonly line8kStockOptionsDollars?: WholeDollars;
  readonly line8pExcessBusinessLossDollars?: WholeDollars;
  readonly line8zOtherIncomeDollars?: WholeDollars;
  readonly line10TotalAdditionalIncomeDollars: WholeDollars;
  readonly line11EducatorExpensesDollars?: WholeDollars;
  readonly line13HsaDeductionDollars: WholeDollars;
  readonly line15DeductiblePartOfSeTaxDollars: WholeDollars;
  readonly line16SepSimpleQualifiedPlansDollars: WholeDollars;
  readonly line17SelfEmployedHealthInsuranceDollars: WholeDollars;
  readonly line18EarlyWithdrawalPenaltyDollars: WholeDollars;
  readonly line20IraDeductionDollars?: WholeDollars;
  readonly line21StudentLoanInterestDollars?: WholeDollars;
  readonly line24jForeignHousingDeductionDollars?: WholeDollars;
  readonly line26TotalAdjustmentsDollars: WholeDollars;
}

/** Schedule 2 (Form 1040) additional taxes summary (Tier 1 + Tier 2 + Wave 4). */
export interface ComputedSchedule2Tier1 {
  readonly isAttached: boolean;
  readonly line1aExcessAptcRepaymentDollars?: WholeDollars;
  readonly line1AmtTaxDollars?: WholeDollars;
  readonly line3PartITotalDollars?: WholeDollars;
  readonly line4SelfEmploymentTaxDollars: WholeDollars;
  readonly line8AdditionalTaxPlansDollars?: WholeDollars;
  readonly line11AdditionalMedicareTaxDollars?: WholeDollars;
  readonly line12NetInvestmentIncomeTaxDollars?: WholeDollars;
  /** Schedule 2 Line 17c — Form 8889 Line 17b 20% additional tax on non-qualified HSA distributions. */
  readonly line17cHsaAdditionalTaxDollars?: WholeDollars;
  readonly line21TotalOtherTaxesDollars: WholeDollars;
}
