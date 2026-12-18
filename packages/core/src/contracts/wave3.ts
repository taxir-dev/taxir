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
}

/** Schedule E Part I rental real estate & royalties compilation (Tier 2). */
export interface ComputedScheduleETier2 {
  readonly isAttached: boolean;
  readonly requiresOverflowStatementPdf: boolean;
  readonly properties: readonly ComputedScheduleEPropertyTier2[];
  readonly totalRentalNetBeforePalDollars: WholeDollars;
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
  readonly tentativeMinimumTaxDollars: WholeDollars;
  readonly regularTaxForAmtComparisonDollars: WholeDollars;
  readonly amtTaxLine11Dollars: WholeDollars;
  readonly usedPartIIIPreferentialRates: boolean;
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
