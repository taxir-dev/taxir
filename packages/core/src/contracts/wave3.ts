import type { OwnerRole, RentalRef, WholeDollars } from '../types/index.js';
import type { RentalPropertyType } from '../schemas/slices/schedule-e.js';

/** Per-property Schedule E Part I computation output (Tier 2). */
export interface ComputedScheduleEPropertyTier2 {
  readonly rental_ref: RentalRef;
  readonly owner: OwnerRole;
  readonly propertyType: RentalPropertyType;
  readonly rentsReceivedDollars: WholeDollars;
  readonly totalExpensesIncludingDepreciationDollars: WholeDollars;
  readonly netIncomeOrLossBeforePalDollars: WholeDollars;
  readonly priorYearUnallowedLossDollars: WholeDollars;
  readonly nonCurrentYearInsuranceDollars?: WholeDollars;
  readonly insuranceCoveragePeriodUnresolved?: boolean;
}

/** Schedule E Part I rental real estate & royalties compilation (Tier 2). */
export interface ComputedScheduleETier2 {
  readonly isAttached: boolean;
  readonly requiresOverflowStatementPdf: boolean;
  readonly properties: readonly ComputedScheduleEPropertyTier2[];
  readonly totalRentalNetBeforePalDollars: WholeDollars;
  readonly partIIPartnershipsSCorpsNetDollars?: WholeDollars;
  readonly partIIIEstatesTrustsNetDollars?: WholeDollars;
  readonly unresolvedLines?: readonly string[];
}

/** Form 8582 Passive Activity Loss Limitations calculation output (Tier 2). */
export interface ComputedForm8582Tier2 {
  readonly isAttached: boolean;
  readonly totalRentalNetBeforePalDollars: WholeDollars;
  readonly priorYearUnallowedPassiveLossAppliedDollars: WholeDollars;
  readonly modifiedAgiForPalDollars: WholeDollars;
  readonly specialAllowanceMaxDollars: WholeDollars;
  readonly specialAllowanceAllowedDollars: WholeDollars;
  readonly allowablePassiveLossDollars: WholeDollars;
  readonly suspendedPassiveLossCarryforwardOutDollars: WholeDollars;
  readonly netScheduleEToSchedule1Line5Dollars: WholeDollars;
}

/** Form 8959 Additional Medicare Tax (0.9%) calculation output (Tier 2). */
export interface ComputedForm8959Tier2 {
  readonly isAttached: boolean;
  readonly filingThresholdDollars: WholeDollars;
  readonly w2MedicareWagesDollars: WholeDollars;
  readonly additionalMedicareTaxOnWagesDollars: WholeDollars;
  readonly netSeEarningsDollars: WholeDollars;
  readonly remainingThresholdForSeDollars: WholeDollars;
  readonly additionalMedicareTaxOnSeDollars: WholeDollars;
  readonly totalAdditionalMedicareTaxLine18Dollars: WholeDollars;
  readonly excessBox6MedicareWithholdingCreditLine24Dollars: WholeDollars;
}

/** Form 8960 Net Investment Income Tax (3.8%) calculation output (Tier 2). */
export interface ComputedForm8960Tier2 {
  readonly isAttached: boolean;
  readonly filingThresholdDollars: WholeDollars;
  readonly netInvestmentIncomeDollars: WholeDollars;
  readonly magiWithForm2555AddBackDollars: WholeDollars;
  readonly excessMagiOverThresholdDollars: WholeDollars;
  readonly taxableNiiBaseDollars: WholeDollars;
  readonly netInvestmentIncomeTaxLine17Dollars: WholeDollars;
}

/** Form 6251 Core Alternative Minimum Tax (AMT) calculation output (Tier 2). */
export interface ComputedForm6251Tier2 {
  readonly isAttached: boolean;
  /** Form 6251 Line 1b unfloored taxable income (`AGI - (Line 14 - Sch 1-A Senior Deduction)`). */
  readonly regularTaxableIncomeUnflooredDollars: WholeDollars;
  readonly saltAddBackDollars: WholeDollars;
  readonly privateActivityBondInterestDollars: WholeDollars;
  readonly otherAmtAdjustmentsDollars: WholeDollars;
  readonly amtiBeforeMfsAddBackDollars: WholeDollars;
  readonly mfsAddBackDollars: WholeDollars;
  readonly amtiDollars: WholeDollars;
  readonly exemptionBeforePhaseoutDollars: WholeDollars;
  readonly exemptionPhaseoutReductionDollars: WholeDollars;
  readonly allowableExemptionDollars: WholeDollars;
  readonly amtTaxableExcessDollars: WholeDollars;
  /** Form 6251 Line 9 tentative minimum tax (`max(0, Line 7 - Line 8)`). */
  readonly tentativeMinimumTaxDollars: WholeDollars;
  /** Form 6251 Line 10 regular tax for AMT comparison (`max(0, Form 1040 Line 16 - Sch 3 Line 1)`). */
  readonly regularTaxForAmtComparisonDollars: WholeDollars;
  /** Form 6251 Line 11 Alternative Minimum Tax (`max(0, Line 9 - Line 10)`). */
  readonly amtTaxLine11Dollars: WholeDollars;
  readonly usedPartIIIPreferentialRates: boolean;
  /** True when IRS Form 6251 Foreign Earned Income Tax Worksheet—Line 7 (`IRC § 911(f)`) was used. Omitted when false. */
  readonly usedForeignEarnedIncomeTaxWorksheet?: boolean;
  /** Schedule 1-A Part V Enhanced Senior Deduction added back via Form 6251 Lines 1a–1b (`IRC § 56(b)(1)(E); § 151(d)(5)(C)`). Omitted when $0. */
  readonly seniorDeductionAddBackDollars?: WholeDollars;
  /** Form 6251 Line 8 Alternative Minimum Tax Foreign Tax Credit (`IRC § 59(a)`). Omitted when $0. */
  readonly amtForeignTaxCreditLine8Dollars?: WholeDollars;
  /** Form 6251 Line 2l post-1986 depreciation adjustment for non-bonus GDS 200% DB personal property. Omitted when $0. */
  readonly depreciationAdjustmentLine2lDollars?: WholeDollars;
  /** Form 6251 Line 2i ISO exercise AMT preference spread (`IRC § 56(b)(3)`). Omitted when $0. */
  readonly isoAmtPreferenceLine2iDollars?: WholeDollars;
  /** Form 6251 Line 2k ISO disposition AMT basis adjustment (typically negative). Omitted when $0. */
  readonly isoDispositionAdjustmentLine2kDollars?: WholeDollars;
  /** Form 6251 Line 2c investment interest expense AMT adjustment (regular minus AMT Form 4952). Omitted when $0. */
  readonly investmentInterestAmtAdjustmentLine2cDollars?: WholeDollars;
}

/** Form 4868 Application for Automatic Extension calculation output (Tier 2). */
export interface ComputedForm4868Tier2 {
  readonly isAttached: boolean;
  readonly estimatedTotalTaxDollars: WholeDollars;
  readonly totalPaymentsDollars: WholeDollars;
  readonly balanceDueDollars: WholeDollars;
  readonly amountPayingWithExtensionDollars: WholeDollars;
  readonly outOfCountryOnDueDateInd: boolean;
}
