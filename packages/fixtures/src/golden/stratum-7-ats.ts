import {
  assetRef,
  bizRef,
  cents,
  depRef,
  employerRef,
  f1099rRef,
  lotRef,
  multiplyCentsByRateBps,
  payerRef,
  rateBps,
  rentalRef,
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  w2Ref,
  wholeDollars,
  ZERO_CENTS,
  type ComputedForm1040Tier0,
  type ComputedForm1116BasketTier3,
  type ComputedForm1116Tier3,
  type ComputedForm2555IndividualTier3,
  type ComputedForm2555Tier3,
  type ComputedForm8606IndividualTier3,
  type ComputedForm8606Tier3,
  type ComputedForm8938Tier3,
  type ComputedForm8960Tier2,
  type ComputedSchedule1Tier1,
  type ComputedSchedule2Tier1,
  type ComputedSchedule3Tier0,
  type ComputedSchedule8812Tier1,
  type ComputedScheduleBTier0,
  type OwnerRole,
  type TaxComputationMethod,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
} from '@taxir/core';
import type { Stratum5ExpectedSnapshot } from './stratum-5-cross-border.js';

/** Official-style IRS Pub 1436 ATS golden scenario (`docs/authority-and-verification.md` §2.4). */
export interface Stratum7AtsCase {
  readonly id: string;
  readonly stratum: 7;
  readonly atsScenarioCode: string;
  readonly isPrimary: boolean;
  readonly isDomesticLiveCalcVerified: boolean;
  readonly taxYear: TaxYear;
  readonly title: string;
  readonly description: string;
  readonly authorityCitation: string;
  readonly input: TaxIRReturnInput;
  readonly expected: Stratum5ExpectedSnapshot;
}

// ---------------------------------------------------------------------------
// Pure-Literal Zero-Arithmetic Expected Snapshot Constructors
// ---------------------------------------------------------------------------

function makeF1040Expected(fields: {
  readonly line1aWages?: number;
  readonly line1zTotalWages?: number;
  readonly line2aTaxExemptInterest?: number;
  readonly line2bTaxableInterest?: number;
  readonly line3aQualifiedDividends?: number;
  readonly line3bOrdinaryDividends?: number;
  readonly line4aIraDistributions?: number;
  readonly line4bTaxableIraDistributions?: number;
  readonly line5aPensionsAnnuities?: number;
  readonly line5bTaxablePensionsAnnuities?: number;
  readonly line7aCapitalGainDistributions?: number;
  readonly line8AdditionalIncome?: number;
  readonly line9TotalIncome?: number;
  readonly line10AdjustmentsToIncome?: number;
  readonly line11AdjustedGrossIncome?: number;
  readonly line12eStandardDeduction?: number;
  readonly line12eDeductionMethod?: 'STANDARD' | 'ITEMIZED';
  readonly line12fNonItemizerCharitableDeduction?: number;
  readonly line13aSchedule1APartV?: number;
  readonly line13bQbiDeduction?: number;
  readonly line14TotalDeductions?: number;
  readonly line15TaxableIncome?: number;
  readonly line16Tax?: number;
  readonly line17Schedule2PartITax?: number;
  readonly line18TaxPlusSchedule2?: number;
  readonly line19ChildTaxCredit?: number;
  readonly line20Schedule3NonrefundableCredits?: number;
  readonly line21TotalCredits?: number;
  readonly line22TaxAfterCredits?: number;
  readonly line23OtherTaxes?: number;
  readonly line24TotalTax?: number;
  readonly line25aWithheldW2?: number;
  readonly line25bWithheld1099?: number;
  readonly line25cWithheldOther?: number;
  readonly line25dTotalWithheld?: number;
  readonly line26EstimatedTaxPayments?: number;
  readonly line28AdditionalChildTaxCredit?: number;
  readonly line31Schedule3Line15Payments?: number;
  readonly line32TotalOtherPayments?: number;
  readonly line33TotalPayments?: number;
  readonly line34Overpaid?: number;
  readonly line35aRefunded?: number;
  readonly line37AmountYouOwe?: number;
  readonly taxComputationMethod: TaxComputationMethod;
}): ComputedForm1040Tier0 {
  return Object.freeze({
    line1aWages: wholeDollars(fields.line1aWages ?? 0),
    line1zTotalWages: wholeDollars(fields.line1zTotalWages ?? 0),
    line2aTaxExemptInterest: wholeDollars(fields.line2aTaxExemptInterest ?? 0),
    line2bTaxableInterest: wholeDollars(fields.line2bTaxableInterest ?? 0),
    line3aQualifiedDividends: wholeDollars(fields.line3aQualifiedDividends ?? 0),
    line3bOrdinaryDividends: wholeDollars(fields.line3bOrdinaryDividends ?? 0),
    line4aIraDistributions: wholeDollars(fields.line4aIraDistributions ?? 0),
    line4bTaxableIraDistributions: wholeDollars(fields.line4bTaxableIraDistributions ?? 0),
    line5aPensionsAnnuities: wholeDollars(fields.line5aPensionsAnnuities ?? 0),
    line5bTaxablePensionsAnnuities: wholeDollars(fields.line5bTaxablePensionsAnnuities ?? 0),
    line7aCapitalGainDistributions: wholeDollars(fields.line7aCapitalGainDistributions ?? 0),
    line8AdditionalIncome: wholeDollars(fields.line8AdditionalIncome ?? 0),
    line9TotalIncome: wholeDollars(fields.line9TotalIncome ?? 0),
    line10AdjustmentsToIncome: wholeDollars(fields.line10AdjustmentsToIncome ?? 0),
    line11AdjustedGrossIncome: wholeDollars(fields.line11AdjustedGrossIncome ?? 0),
    line12eStandardDeduction: wholeDollars(fields.line12eStandardDeduction ?? 0),
    line12eDeductionMethod: fields.line12eDeductionMethod ?? 'STANDARD',
    line12fNonItemizerCharitableDeduction: wholeDollars(
      fields.line12fNonItemizerCharitableDeduction ?? 0
    ),
    line13aSchedule1APartV: wholeDollars(fields.line13aSchedule1APartV ?? 0),
    line13aSchedule1ATotal: wholeDollars(fields.line13aSchedule1APartV ?? 0),
    line13bQbiDeduction: wholeDollars(fields.line13bQbiDeduction ?? 0),
    line14TotalDeductions: wholeDollars(fields.line14TotalDeductions ?? 0),
    line15TaxableIncome: wholeDollars(fields.line15TaxableIncome ?? 0),
    line16Tax: wholeDollars(fields.line16Tax ?? 0),
    line17Schedule2PartITax: wholeDollars(fields.line17Schedule2PartITax ?? 0),
    line18TaxPlusSchedule2: wholeDollars(fields.line18TaxPlusSchedule2 ?? 0),
    line19ChildTaxCredit: wholeDollars(fields.line19ChildTaxCredit ?? 0),
    line20Schedule3NonrefundableCredits: wholeDollars(
      fields.line20Schedule3NonrefundableCredits ?? 0
    ),
    line21TotalCredits: wholeDollars(fields.line21TotalCredits ?? 0),
    line22TaxAfterCredits: wholeDollars(fields.line22TaxAfterCredits ?? 0),
    line23OtherTaxes: wholeDollars(fields.line23OtherTaxes ?? 0),
    line24TotalTax: wholeDollars(fields.line24TotalTax ?? 0),
    line25aWithheldW2: wholeDollars(fields.line25aWithheldW2 ?? 0),
    line25bWithheld1099: wholeDollars(fields.line25bWithheld1099 ?? 0),
    line25cWithheldOther: wholeDollars(fields.line25cWithheldOther ?? 0),
    line25dTotalWithheld: wholeDollars(fields.line25dTotalWithheld ?? 0),
    line26EstimatedTaxPayments: wholeDollars(fields.line26EstimatedTaxPayments ?? 0),
    line28AdditionalChildTaxCredit: wholeDollars(fields.line28AdditionalChildTaxCredit ?? 0),
    line31Schedule3Line15Payments: wholeDollars(fields.line31Schedule3Line15Payments ?? 0),
    line32TotalOtherPayments: wholeDollars(fields.line32TotalOtherPayments ?? 0),
    line33TotalPayments: wholeDollars(fields.line33TotalPayments ?? 0),
    line34Overpaid: wholeDollars(fields.line34Overpaid ?? 0),
    line35aRefunded: wholeDollars(fields.line35aRefunded ?? 0),
    line37AmountYouOwe: wholeDollars(fields.line37AmountYouOwe ?? 0),
    taxComputationMethod: fields.taxComputationMethod,
  });
}

function makeScheduleBExpected(fields?: {
  readonly isAttached?: boolean;
  readonly partITotalInterestDollars?: number;
  readonly partIITotalDividendsDollars?: number;
  readonly partIIIHasForeignAccounts?: boolean;
  readonly partIIIFbarRequired?: boolean;
  readonly partIIIHasForeignTrust?: boolean;
}): ComputedScheduleBTier0 {
  return Object.freeze({
    isAttached: fields?.isAttached ?? false,
    partITotalInterestDollars: wholeDollars(fields?.partITotalInterestDollars ?? 0),
    partIITotalDividendsDollars: wholeDollars(fields?.partIITotalDividendsDollars ?? 0),
    partIIIHasForeignAccounts: fields?.partIIIHasForeignAccounts ?? false,
    partIIIFbarRequired: fields?.partIIIFbarRequired ?? false,
    partIIIHasForeignTrust: fields?.partIIIHasForeignTrust ?? false,
  });
}

function makeSchedule1Expected(fields?: {
  readonly isAttached?: boolean;
  readonly line3BusinessIncomeOrLossDollars?: number;
  readonly line5RentalRealEstateRoyaltiesDollars?: number;
  readonly line8dForeignEarnedIncomeExclusionDollars?: number;
  readonly line8fTaxableHsaDistributionsDollars?: number;
  readonly line10TotalAdditionalIncomeDollars?: number;
  readonly line13HsaDeductionDollars?: number;
  readonly line15DeductiblePartOfSeTaxDollars?: number;
  readonly line16SepSimpleQualifiedPlansDollars?: number;
  readonly line17SelfEmployedHealthInsuranceDollars?: number;
  readonly line18EarlyWithdrawalPenaltyDollars?: number;
  readonly line24jForeignHousingDeductionDollars?: number;
  readonly line26TotalAdjustmentsDollars?: number;
}): ComputedSchedule1Tier1 {
  return Object.freeze({
    isAttached: fields?.isAttached ?? false,
    line3BusinessIncomeOrLossDollars: wholeDollars(fields?.line3BusinessIncomeOrLossDollars ?? 0),
    line5RentalRealEstateRoyaltiesDollars: wholeDollars(
      fields?.line5RentalRealEstateRoyaltiesDollars ?? 0
    ),
    line8dForeignEarnedIncomeExclusionDollars: wholeDollars(
      fields?.line8dForeignEarnedIncomeExclusionDollars ?? 0
    ),
    line8fTaxableHsaDistributionsDollars: wholeDollars(
      fields?.line8fTaxableHsaDistributionsDollars ?? 0
    ),
    line10TotalAdditionalIncomeDollars: wholeDollars(
      fields?.line10TotalAdditionalIncomeDollars ?? 0
    ),
    line13HsaDeductionDollars: wholeDollars(fields?.line13HsaDeductionDollars ?? 0),
    line15DeductiblePartOfSeTaxDollars: wholeDollars(
      fields?.line15DeductiblePartOfSeTaxDollars ?? 0
    ),
    line16SepSimpleQualifiedPlansDollars: wholeDollars(
      fields?.line16SepSimpleQualifiedPlansDollars ?? 0
    ),
    line17SelfEmployedHealthInsuranceDollars: wholeDollars(
      fields?.line17SelfEmployedHealthInsuranceDollars ?? 0
    ),
    line18EarlyWithdrawalPenaltyDollars: wholeDollars(
      fields?.line18EarlyWithdrawalPenaltyDollars ?? 0
    ),
    line24jForeignHousingDeductionDollars: wholeDollars(
      fields?.line24jForeignHousingDeductionDollars ?? 0
    ),
    line26TotalAdjustmentsDollars: wholeDollars(fields?.line26TotalAdjustmentsDollars ?? 0),
  });
}

function makeSchedule2Expected(fields?: {
  readonly isAttached?: boolean;
  readonly line1AmtTaxDollars?: number;
  readonly line3PartITotalDollars?: number;
  readonly line4SelfEmploymentTaxDollars?: number;
  readonly line11AdditionalMedicareTaxDollars?: number;
  readonly line12NetInvestmentIncomeTaxDollars?: number;
  readonly line21TotalOtherTaxesDollars?: number;
}): ComputedSchedule2Tier1 {
  return Object.freeze({
    isAttached: fields?.isAttached ?? false,
    line1AmtTaxDollars: wholeDollars(fields?.line1AmtTaxDollars ?? 0),
    line3PartITotalDollars: wholeDollars(fields?.line3PartITotalDollars ?? 0),
    line4SelfEmploymentTaxDollars: wholeDollars(fields?.line4SelfEmploymentTaxDollars ?? 0),
    line11AdditionalMedicareTaxDollars: wholeDollars(
      fields?.line11AdditionalMedicareTaxDollars ?? 0
    ),
    line12NetInvestmentIncomeTaxDollars: wholeDollars(
      fields?.line12NetInvestmentIncomeTaxDollars ?? 0
    ),
    line21TotalOtherTaxesDollars: wholeDollars(fields?.line21TotalOtherTaxesDollars ?? 0),
  });
}

function makeSchedule3Expected(fields?: {
  readonly isAttached?: boolean;
  readonly line1ForeignTaxCreditDollars?: number;
  readonly line8TotalNonrefundableCreditsDollars?: number;
  readonly line10ExtensionPaymentDollars?: number;
  readonly line11ExcessSocialSecurityWithheldDollars?: number;
  readonly line15TotalOtherPaymentsDollars?: number;
}): ComputedSchedule3Tier0 {
  return Object.freeze({
    isAttached: fields?.isAttached ?? false,
    line1ForeignTaxCreditDollars: wholeDollars(fields?.line1ForeignTaxCreditDollars ?? 0),
    line8TotalNonrefundableCreditsDollars: wholeDollars(
      fields?.line8TotalNonrefundableCreditsDollars ?? 0
    ),
    line10ExtensionPaymentDollars: wholeDollars(fields?.line10ExtensionPaymentDollars ?? 0),
    line11ExcessSocialSecurityWithheldDollars: wholeDollars(
      fields?.line11ExcessSocialSecurityWithheldDollars ?? 0
    ),
    line15TotalOtherPaymentsDollars: wholeDollars(fields?.line15TotalOtherPaymentsDollars ?? 0),
  });
}

function makeSchedule8812Expected(fields?: {
  readonly isAttached?: boolean;
  readonly qualifyingChildrenUnder17Count?: number;
  readonly otherDependentsCount?: number;
  readonly initialCreditDollars?: number;
  readonly phaseoutReductionDollars?: number;
  readonly creditAfterPhaseoutDollars?: number;
  readonly nonrefundableCreditLine19Dollars?: number;
  readonly additionalChildTaxCreditLine28Dollars?: number;
}): ComputedSchedule8812Tier1 {
  return Object.freeze({
    isAttached: fields?.isAttached ?? false,
    qualifyingChildrenUnder17Count: fields?.qualifyingChildrenUnder17Count ?? 0,
    otherDependentsCount: fields?.otherDependentsCount ?? 0,
    initialCreditDollars: wholeDollars(fields?.initialCreditDollars ?? 0),
    phaseoutReductionDollars: wholeDollars(fields?.phaseoutReductionDollars ?? 0),
    creditAfterPhaseoutDollars: wholeDollars(fields?.creditAfterPhaseoutDollars ?? 0),
    nonrefundableCreditLine19Dollars: wholeDollars(fields?.nonrefundableCreditLine19Dollars ?? 0),
    additionalChildTaxCreditLine28Dollars: wholeDollars(
      fields?.additionalChildTaxCreditLine28Dollars ?? 0
    ),
  });
}

function makeForm8960Expected(fields: {
  readonly isAttached?: boolean;
  readonly filingThresholdDollars: number;
  readonly netInvestmentIncomeDollars?: number;
  readonly magiWithForm2555AddBackDollars: number;
  readonly excessMagiOverThresholdDollars?: number;
  readonly taxableNiiBaseDollars?: number;
  readonly netInvestmentIncomeTaxLine17Dollars?: number;
}): ComputedForm8960Tier2 {
  return Object.freeze({
    isAttached: fields.isAttached ?? false,
    filingThresholdDollars: wholeDollars(fields.filingThresholdDollars),
    netInvestmentIncomeDollars: wholeDollars(fields.netInvestmentIncomeDollars ?? 0),
    magiWithForm2555AddBackDollars: wholeDollars(fields.magiWithForm2555AddBackDollars),
    excessMagiOverThresholdDollars: wholeDollars(fields.excessMagiOverThresholdDollars ?? 0),
    taxableNiiBaseDollars: wholeDollars(fields.taxableNiiBaseDollars ?? 0),
    netInvestmentIncomeTaxLine17Dollars: wholeDollars(
      fields.netInvestmentIncomeTaxLine17Dollars ?? 0
    ),
  });
}

function makeForm2555Filing(fields: {
  readonly owner: OwnerRole;
  readonly qualifies?: boolean;
  readonly disqualificationReason?: ComputedForm2555IndividualTier3['disqualificationReason'];
  readonly housingLocalityCd: ComputedForm2555IndividualTier3['housingLocalityCd'];
  readonly qualifyingDaysInTaxYear: number;
  readonly proratedMaxExclusionDollars?: number;
  readonly foreignEarnedIncomeExclusionDollars?: number;
  readonly proratedHousingBaseDollars?: number;
  readonly proratedHousingLimitDollars?: number;
  readonly housingExclusionDollars?: number;
  readonly housingDeductionDollars?: number;
  readonly disallowedAllocableDeductionsDollars?: number;
  readonly netExcludedForeignIncomeDollars?: number;
}): ComputedForm2555IndividualTier3 {
  return Object.freeze({
    owner: fields.owner,
    qualifies: fields.qualifies ?? true,
    disqualificationReason: fields.disqualificationReason ?? 'NONE',
    housingLocalityCd: fields.housingLocalityCd,
    qualifyingDaysInTaxYear: fields.qualifyingDaysInTaxYear,
    proratedMaxExclusionDollars: wholeDollars(fields.proratedMaxExclusionDollars ?? 0),
    foreignEarnedIncomeExclusionDollars: wholeDollars(
      fields.foreignEarnedIncomeExclusionDollars ?? 0
    ),
    proratedHousingBaseDollars: wholeDollars(fields.proratedHousingBaseDollars ?? 0),
    proratedHousingLimitDollars: wholeDollars(fields.proratedHousingLimitDollars ?? 0),
    housingExclusionDollars: wholeDollars(fields.housingExclusionDollars ?? 0),
    housingDeductionDollars: wholeDollars(fields.housingDeductionDollars ?? 0),
    disallowedAllocableDeductionsDollars: wholeDollars(
      fields.disallowedAllocableDeductionsDollars ?? 0
    ),
    netExcludedForeignIncomeDollars: wholeDollars(fields.netExcludedForeignIncomeDollars ?? 0),
  });
}

function makeForm2555Expected(fields?: {
  readonly isAttached?: boolean;
  readonly filings?: readonly ComputedForm2555IndividualTier3[];
  readonly schedule1Line8dExclusionDollars?: number;
  readonly schedule1Line24jHousingDeductionDollars?: number;
  readonly totalNetExcludedForMagiAndFeitwDollars?: number;
  readonly barsRefundableActc?: boolean;
}): ComputedForm2555Tier3 {
  return Object.freeze({
    isAttached: fields?.isAttached ?? false,
    filings: Object.freeze([...(fields?.filings ?? [])]),
    schedule1Line8dExclusionDollars: wholeDollars(fields?.schedule1Line8dExclusionDollars ?? 0),
    schedule1Line24jHousingDeductionDollars: wholeDollars(
      fields?.schedule1Line24jHousingDeductionDollars ?? 0
    ),
    totalNetExcludedForMagiAndFeitwDollars: wholeDollars(
      fields?.totalNetExcludedForMagiAndFeitwDollars ?? 0
    ),
    barsRefundableActc: fields?.barsRefundableActc ?? false,
  });
}

function makeForm1116Basket(fields: {
  readonly incomeCategoryCd: ComputedForm1116BasketTier3['incomeCategoryCd'];
  readonly grossForeignIncomeDollars?: number;
  readonly allocableDeductionsDollars?: number;
  readonly foreignTaxableIncomeDollars?: number;
  readonly rawForeignTaxesPaidDollars?: number;
  readonly form2555DisallowedTaxesDollars?: number;
  readonly sec901jSanctionedDisallowedTaxesDollars?: number;
  readonly creditableCurrentTaxesDollars?: number;
  readonly priorCarryoverAvailableDollars?: number;
  readonly priorCarryoverAppliedDollars?: number;
  readonly expiredCarryoverDollars?: number;
  readonly worldwideDenominatorLine18Dollars?: number;
  readonly ftcLimitationDollars?: number;
  readonly allowableBasketCreditDollars?: number;
  readonly carryforwardOutDollars?: number;
}): ComputedForm1116BasketTier3 {
  return Object.freeze({
    incomeCategoryCd: fields.incomeCategoryCd,
    grossForeignIncomeDollars: wholeDollars(fields.grossForeignIncomeDollars ?? 0),
    allocableDeductionsDollars: wholeDollars(fields.allocableDeductionsDollars ?? 0),
    foreignTaxableIncomeDollars: wholeDollars(fields.foreignTaxableIncomeDollars ?? 0),
    rawForeignTaxesPaidDollars: wholeDollars(fields.rawForeignTaxesPaidDollars ?? 0),
    form2555DisallowedTaxesDollars: wholeDollars(fields.form2555DisallowedTaxesDollars ?? 0),
    sec901jSanctionedDisallowedTaxesDollars: wholeDollars(
      fields.sec901jSanctionedDisallowedTaxesDollars ?? 0
    ),
    creditableCurrentTaxesDollars: wholeDollars(fields.creditableCurrentTaxesDollars ?? 0),
    priorCarryoverAvailableDollars: wholeDollars(fields.priorCarryoverAvailableDollars ?? 0),
    priorCarryoverAppliedDollars: wholeDollars(fields.priorCarryoverAppliedDollars ?? 0),
    expiredCarryoverDollars: wholeDollars(fields.expiredCarryoverDollars ?? 0),
    worldwideDenominatorLine18Dollars: wholeDollars(fields.worldwideDenominatorLine18Dollars ?? 0),
    ftcLimitationDollars: wholeDollars(fields.ftcLimitationDollars ?? 0),
    allowableBasketCreditDollars: wholeDollars(fields.allowableBasketCreditDollars ?? 0),
    carryforwardOutDollars: wholeDollars(fields.carryforwardOutDollars ?? 0),
  });
}

function makeForm1116Expected(fields?: {
  readonly isAttached?: boolean;
  readonly usedSec904jDirectCreditBypass?: boolean;
  readonly deductionInsteadOfCreditApplied?: boolean;
  readonly schedule3Line1ForeignTaxCreditDollars?: number;
  readonly totalCreditableForeignTaxDollars?: number;
  readonly totalExcessCreditCarryforwardOutDollars?: number;
  readonly seniorDeductionLine18AddBackDollars?: number;
  readonly baskets?: readonly ComputedForm1116BasketTier3[];
}): ComputedForm1116Tier3 {
  return Object.freeze({
    isAttached: fields?.isAttached ?? false,
    usedSec904jDirectCreditBypass: fields?.usedSec904jDirectCreditBypass ?? false,
    deductionInsteadOfCreditApplied: fields?.deductionInsteadOfCreditApplied ?? false,
    schedule3Line1ForeignTaxCreditDollars: wholeDollars(
      fields?.schedule3Line1ForeignTaxCreditDollars ?? 0
    ),
    totalCreditableForeignTaxDollars: wholeDollars(fields?.totalCreditableForeignTaxDollars ?? 0),
    totalExcessCreditCarryforwardOutDollars: wholeDollars(
      fields?.totalExcessCreditCarryforwardOutDollars ?? 0
    ),
    seniorDeductionLine18AddBackDollars: wholeDollars(
      fields?.seniorDeductionLine18AddBackDollars ?? 0
    ),
    baskets: Object.freeze([...(fields?.baskets ?? [])]),
  });
}

function makeForm8938Expected(fields: {
  readonly isAttached?: boolean;
  readonly abroadThresholdApplied?: boolean;
  readonly totalMaxValueDollars?: number;
  readonly totalYearEndValueDollars?: number;
  readonly thresholdYearEndDollars: number;
  readonly thresholdAnyDayDollars: number;
  readonly requiresFbarWarning?: boolean;
  readonly partIDepositAndCustodialCount?: number;
  readonly partIIOtherAssetsCount?: number;
  readonly partIIITotalTaxItemsDollars?: number;
}): ComputedForm8938Tier3 {
  return Object.freeze({
    isAttached: fields.isAttached ?? false,
    abroadThresholdApplied: fields.abroadThresholdApplied ?? false,
    totalMaxValueDollars: wholeDollars(fields.totalMaxValueDollars ?? 0),
    totalYearEndValueDollars: wholeDollars(fields.totalYearEndValueDollars ?? 0),
    thresholdYearEndDollars: wholeDollars(fields.thresholdYearEndDollars),
    thresholdAnyDayDollars: wholeDollars(fields.thresholdAnyDayDollars),
    requiresFbarWarning: fields.requiresFbarWarning ?? false,
    partIDepositAndCustodialCount: fields.partIDepositAndCustodialCount ?? 0,
    partIIOtherAssetsCount: fields.partIIOtherAssetsCount ?? 0,
    partIIITotalTaxItemsDollars: wholeDollars(fields.partIIITotalTaxItemsDollars ?? 0),
  });
}

function makeForm8606Filing(fields: {
  readonly owner: OwnerRole;
  readonly nondeductibleContributionsDollars?: number;
  readonly priorYearTotalBasisDollars?: number;
  readonly totalBasisAvailableDollars?: number;
  readonly yearEndTradSepSimpleValueDollars?: number;
  readonly totalDistributionsAndConversionsDollars?: number;
  readonly line10NontaxableRatioScaled100k?: number;
  readonly nontaxablePortionOfDistributionsAndConversionsDollars?: number;
  readonly taxableIraDistributionsAdditionDollars?: number;
  readonly taxableRothConversionDollars?: number;
  readonly endingBasisCarryforwardDollars?: number;
  readonly annualIraContributionLimitDollars?: number;
  readonly excessNondeductibleContributionDollars?: number;
}): ComputedForm8606IndividualTier3 {
  return Object.freeze({
    owner: fields.owner,
    nondeductibleContributionsDollars: wholeDollars(fields.nondeductibleContributionsDollars ?? 0),
    priorYearTotalBasisDollars: wholeDollars(fields.priorYearTotalBasisDollars ?? 0),
    totalBasisAvailableDollars: wholeDollars(fields.totalBasisAvailableDollars ?? 0),
    yearEndTradSepSimpleValueDollars: wholeDollars(fields.yearEndTradSepSimpleValueDollars ?? 0),
    totalDistributionsAndConversionsDollars: wholeDollars(
      fields.totalDistributionsAndConversionsDollars ?? 0
    ),
    line10NontaxableRatioScaled100k: fields.line10NontaxableRatioScaled100k ?? 0,
    nontaxablePortionOfDistributionsAndConversionsDollars: wholeDollars(
      fields.nontaxablePortionOfDistributionsAndConversionsDollars ?? 0
    ),
    taxableIraDistributionsAdditionDollars: wholeDollars(
      fields.taxableIraDistributionsAdditionDollars ?? 0
    ),
    taxableRothConversionDollars: wholeDollars(fields.taxableRothConversionDollars ?? 0),
    endingBasisCarryforwardDollars: wholeDollars(fields.endingBasisCarryforwardDollars ?? 0),
    annualIraContributionLimitDollars: wholeDollars(fields.annualIraContributionLimitDollars ?? 0),
    excessNondeductibleContributionDollars: wholeDollars(
      fields.excessNondeductibleContributionDollars ?? 0
    ),
  });
}

function makeForm8606Expected(fields?: {
  readonly isAttached?: boolean;
  readonly filings?: readonly ComputedForm8606IndividualTier3[];
  readonly totalTaxableIraAdditionDollars?: number;
  readonly totalEndingBasisCarryforwardDollars?: number;
}): ComputedForm8606Tier3 {
  return Object.freeze({
    isAttached: fields?.isAttached ?? false,
    filings: Object.freeze([...(fields?.filings ?? [])]),
    totalTaxableIraAdditionDollars: wholeDollars(fields?.totalTaxableIraAdditionDollars ?? 0),
    totalEndingBasisCarryforwardDollars: wholeDollars(
      fields?.totalEndingBasisCarryforwardDollars ?? 0
    ),
  });
}

function makeUsW2(params: {
  readonly ref: string;
  readonly emp: string;
  readonly owner?: OwnerRole;
  readonly wagesDollars: number;
  readonly fedWithheldDollars: number;
  readonly oasdiCapDollars?: number;
  readonly box12W?: number;
  readonly addlMedWithheld?: boolean;
}) {
  const wagesCents = cents(params.wagesDollars * 100);
  const ssWagesCents = cents(Math.min(params.wagesDollars, params.oasdiCapDollars ?? 184_500) * 100);
  const regMed = multiplyCentsByRateBps(wagesCents, rateBps(145));
  const addlMed =
    params.addlMedWithheld && params.wagesDollars > 200_000
      ? multiplyCentsByRateBps(cents((params.wagesDollars - 200_000) * 100), rateBps(90))
      : ZERO_CENTS;

  return {
    w2_ref: w2Ref(params.ref),
    employer_ref: employerRef(params.emp),
    owner: params.owner ?? ('TAXPAYER' as const),
    box1WagesCents: wagesCents,
    box2FedTaxWithheldCents: cents(params.fedWithheldDollars * 100),
    box3SsWagesCents: ssWagesCents,
    box4SsTaxWithheldCents: multiplyCentsByRateBps(ssWagesCents, rateBps(620)),
    box5MedicareWagesCents: wagesCents,
    box6MedicareTaxWithheldCents: cents(regMed + addlMed),
    ...(params.box12W !== undefined
      ? { box12: [{ code: 'W' as const, amountCents: cents(params.box12W * 100) }] }
      : {}),
  };
}

function makeForeignW2(params: {
  readonly ref: string;
  readonly emp: string;
  readonly owner?: OwnerRole;
  readonly wagesDollars: number;
  readonly fedWithheldDollars?: number;
}) {
  return {
    w2_ref: w2Ref(params.ref),
    employer_ref: employerRef(params.emp),
    owner: params.owner ?? ('TAXPAYER' as const),
    box1WagesCents: cents(params.wagesDollars * 100),
    box2FedTaxWithheldCents: cents((params.fedWithheldDollars ?? 0) * 100),
    box3SsWagesCents: ZERO_CENTS,
    box4SsTaxWithheldCents: ZERO_CENTS,
    box5MedicareWagesCents: ZERO_CENTS,
    box6MedicareTaxWithheldCents: ZERO_CENTS,
  };
}

function makeAtsCase(params: {
  readonly id: string;
  readonly atsScenarioCode: string;
  readonly isPrimary: boolean;
  readonly isDomesticLiveCalcVerified: boolean;
  readonly taxYear: TaxYear;
  readonly title: string;
  readonly description: string;
  readonly authorityCitation: string;
  readonly raw: TaxIRReturnInputRaw;
  readonly expected: Stratum5ExpectedSnapshot;
}): Stratum7AtsCase {
  const input = TaxIRReturnInputSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    ...params.raw,
    taxYear: params.taxYear,
  });
  return {
    id: params.id,
    stratum: 7,
    atsScenarioCode: params.atsScenarioCode,
    isPrimary: params.isPrimary,
    isDomesticLiveCalcVerified: params.isDomesticLiveCalcVerified,
    taxYear: params.taxYear,
    title: params.title,
    description: params.description,
    authorityCitation: params.authorityCitation,
    input,
    expected: params.expected,
  };
}

// ---------------------------------------------------------------------------
// 8 Primary Official-Style IRS Pub 1436 ATS Scenarios (completing 80/80 matrix)
// Note: Archived `p1436.pdf` is IRS Pub 1436 (Rev. 10-2026) TY 2026 MeF ATS
// guidelines (confirming MeF accepts TY 2025 & TY 2026 Form 1040 returns and
// permitting developer self-testing of form conditions). Individual IRS mock
// test packets contain synthetic PII excluded by TaxIR's zero-PII boundary.
// ---------------------------------------------------------------------------

export const STRATUM_7_ATS_RETURNS: readonly Stratum7AtsCase[] = [
  makeAtsCase({
    id: 'S7-01',
    atsScenarioCode: 'ATS-2026-IND-01',
    isPrimary: true,
    isDomesticLiveCalcVerified: true,
    taxYear: 2026,
    title: 'ATS Scenario 1: Single W-2 + Schedule B (> $1,500) + Tax Table + Line 12f Charity',
    description:
      'Single filer under $100k taxable income with W-2 wages, 1099-INT + 1099-DIV triggering Schedule B, Tax Table lookup, and Draft Line 12f $1,000 non-itemizer cash charitable deduction.',
    authorityCitation: 'IRS Pub 1436 ATS; IRC § 3 Tax Table; IRC § 170(p)',
    raw: {
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeUsW2({ ref: 'w2_s701', emp: 'emp_s701', wagesDollars: 78_000, fedWithheldDollars: 9_500 })],
        interest1099: [
          { payer_ref: payerRef('int_s701'), box1InterestIncomeCents: cents(180_000) },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_s701'),
            box1aOrdinaryDividendsCents: cents(160_000),
            box1bQualifiedDividendsCents: cents(120_000),
          },
        ],
      },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: cents(120_000),
        qualifyingPublicCharityCashOnlyAttested: true,
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 78_000,
        line1zTotalWages: 78_000,
        line2bTaxableInterest: 1_800,
        line3aQualifiedDividends: 1_200,
        line3bOrdinaryDividends: 1_600,
        line9TotalIncome: 81_400,
        line11AdjustedGrossIncome: 81_400,
        line12eStandardDeduction: 16_100,
        line12fNonItemizerCharitableDeduction: 1_000,
        line14TotalDeductions: 17_100,
        line15TaxableIncome: 64_300,
        line16Tax: 8_780,
        line18TaxPlusSchedule2: 8_780,
        line22TaxAfterCredits: 8_780,
        line24TotalTax: 8_780,
        line25aWithheldW2: 9_500,
        line25dTotalWithheld: 9_500,
        line33TotalPayments: 9_500,
        line34Overpaid: 720,
        line35aRefunded: 720,
        taxComputationMethod: 'QDCGTW',
      }),
      scheduleB: makeScheduleBExpected({
        isAttached: true,
        partITotalInterestDollars: 1_800,
        partIITotalDividendsDollars: 1_600,
      }),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        netInvestmentIncomeDollars: 3_400,
        magiWithForm2555AddBackDollars: 81_400,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 50_000,
        thresholdAnyDayDollars: 75_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_B'],
      expectedTier3LintCodes: [],
    },
  }),
  makeAtsCase({
    id: 'S7-02',
    atsScenarioCode: 'ATS-2026-IND-02',
    isPrimary: true,
    isDomesticLiveCalcVerified: true,
    taxYear: 2026,
    title: 'ATS Scenario 2: MFJ Dual-W-2 Excess SS + Schedule 8812 (2 CTC + 1 ODC) + Form 8889 HSA',
    description:
      'MFJ return with two distinct employers triggering Schedule 3 Line 11 excess Social Security withholding credit, 2 qualifying children + 1 other dependent, and family HSA w/ W-2 Box 12 W.',
    authorityCitation: 'IRS Pub 1436 ATS; IRC § 24; IRC § 223; IRC § 3121(a)(1)',
    raw: {
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        qualifyingChildrenCount: 2,
      },
      dependents: [
        {
          dep_ref: depRef('dep_s702_1'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
        {
          dep_ref: depRef('dep_s702_2'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
        {
          dep_ref: depRef('dep_s702_3'),
          relationshipCd: 'PARENT',
          ageTierTaxYearEnd: 'other',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
      ],
      income: {
        w2: [
          makeUsW2({
            ref: 'w2_s702_a',
            emp: 'emp_s702_a',
            owner: 'TAXPAYER',
            wagesDollars: 130_000,
            fedWithheldDollars: 16_000,
            box12W: 4_000,
          }),
          makeUsW2({
            ref: 'w2_s702_b',
            emp: 'emp_s702_b',
            owner: 'TAXPAYER',
            wagesDollars: 75_000,
            fedWithheldDollars: 8_000,
          }),
        ],
      },
      adjustments: {
        hsa: [
          {
            owner: 'TAXPAYER',
            coverageType: 'FAMILY',
            monthsEligible: 12,
            directContributionsCents: cents(350_000),
          },
        ],
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 205_000,
        line1zTotalWages: 205_000,
        line9TotalIncome: 205_000,
        line10AdjustmentsToIncome: 3_500,
        line11AdjustedGrossIncome: 201_500,
        line12eStandardDeduction: 32_200,
        line14TotalDeductions: 32_200,
        line15TaxableIncome: 169_300,
        line16Tax: 26_670,
        line18TaxPlusSchedule2: 26_670,
        line19ChildTaxCredit: 4_900,
        line21TotalCredits: 4_900,
        line22TaxAfterCredits: 21_770,
        line24TotalTax: 21_770,
        line25aWithheldW2: 24_000,
        line25dTotalWithheld: 24_000,
        line31Schedule3Line15Payments: 1_271,
        line32TotalOtherPayments: 1_271,
        line33TotalPayments: 25_271,
        line34Overpaid: 3_501,
        line35aRefunded: 3_501,
        taxComputationMethod: 'TAX_COMPUTATION_WORKSHEET',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line13HsaDeductionDollars: 3_500,
        line26TotalAdjustmentsDollars: 3_500,
      }),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected({
        isAttached: true,
        line11ExcessSocialSecurityWithheldDollars: 1_271,
        line15TotalOtherPaymentsDollars: 1_271,
      }),
      schedule8812: makeSchedule8812Expected({
        isAttached: true,
        qualifyingChildrenUnder17Count: 2,
        otherDependentsCount: 1,
        initialCreditDollars: 4_900,
        creditAfterPhaseoutDollars: 4_900,
        nonrefundableCreditLine19Dollars: 4_900,
      }),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 250_000,
        magiWithForm2555AddBackDollars: 201_500,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 100_000,
        thresholdAnyDayDollars: 150_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_3', 'SCH_1', 'SCH_8812', 'F8889'],
      expectedTier3LintCodes: [],
    },
  }),
  makeAtsCase({
    id: 'S7-03',
    atsScenarioCode: 'ATS-2026-IND-03',
    isPrimary: true,
    isDomesticLiveCalcVerified: true,
    taxYear: 2026,
    title: 'ATS Scenario 3: HOH Senior 65+ + Form 1099-R IRA/Pension + Schedule 1-A Part V',
    description:
      'Head of Household age 65+ retiree with Form 1099-R taxable IRA and pension distributions, claiming the $6,000 OBBBA Schedule 1-A Part V Senior Deduction stacked on top of HOH standard + age 65+ deduction.',
    authorityCitation: 'IRS Pub 1436 ATS; P.L. 119-21 Schedule 1-A Part V; IRC § 63(f)',
    raw: {
      header: { filingStatus: 'HOH', taxpayerAgeBand: '65_or_older' },
      dependents: [
        {
          dep_ref: depRef('dep_s703_1'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'student_19_to_23',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
      ],
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_s703_ira'),
            payer_ref: payerRef('pay_s703_a'),
            box1GrossDistributionCents: cents(3_200_000),
            box2aTaxableAmountCents: cents(3_200_000),
            box4FedTaxWithheldCents: cents(320_000),
            iraSepSimpleInd: true,
            box7DistributionCodeTxt: '7',
          },
          {
            f1099r_ref: f1099rRef('r_s703_pen'),
            payer_ref: payerRef('pay_s703_b'),
            box1GrossDistributionCents: cents(2_800_000),
            box2aTaxableAmountCents: cents(2_600_000),
            box4FedTaxWithheldCents: cents(260_000),
            iraSepSimpleInd: false,
            box7DistributionCodeTxt: '7',
          },
        ],
      },
      deductions: {
        method: 'STANDARD',
        seniorDeduction: { hasValidSsnForSeniorDeduction: true },
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line4aIraDistributions: 32_000,
        line4bTaxableIraDistributions: 32_000,
        line5aPensionsAnnuities: 28_000,
        line5bTaxablePensionsAnnuities: 26_000,
        line9TotalIncome: 58_000,
        line11AdjustedGrossIncome: 58_000,
        line12eStandardDeduction: 26_200,
        line13aSchedule1APartV: 6_000,
        line14TotalDeductions: 32_200,
        line15TaxableIncome: 25_800,
        line16Tax: 2_745,
        line18TaxPlusSchedule2: 2_745,
        line19ChildTaxCredit: 500,
        line21TotalCredits: 500,
        line22TaxAfterCredits: 2_245,
        line24TotalTax: 2_245,
        line25bWithheld1099: 5_800,
        line25dTotalWithheld: 5_800,
        line33TotalPayments: 5_800,
        line34Overpaid: 3_555,
        line35aRefunded: 3_555,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected({
        isAttached: true,
        otherDependentsCount: 1,
        initialCreditDollars: 500,
        creditAfterPhaseoutDollars: 500,
        nonrefundableCreditLine19Dollars: 500,
      }),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        magiWithForm2555AddBackDollars: 58_000,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 50_000,
        thresholdAnyDayDollars: 75_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_1A', 'SCH_8812'],
      expectedTier3LintCodes: [],
    },
  }),
  makeAtsCase({
    id: 'S7-04',
    atsScenarioCode: 'ATS-2026-IND-04',
    isPrimary: true,
    isDomesticLiveCalcVerified: true,
    taxYear: 2026,
    title: 'ATS Scenario 4: Single Schedule C + SE + SEHI/SEP Fixed-Point + Form 8995 QBI',
    description:
      'Self-employed Single filer with Schedule C net profit, Schedule SE self-employment tax, coupled 1/2 SE + SEHI + SEP deductions converging via fixed-point solver, Form 8995 QBI, and Line 26 estimated payments.',
    authorityCitation: 'IRS Pub 1436 ATS; IRC § 1401; IRC § 199A; IRC § 162(l)',
    raw: {
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_s704'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(14_000_000),
            officeExpensesCents: cents(1_000_000),
            legalAndProfessionalExpensesCents: cents(500_000),
            simplifiedHomeOfficeSqFt: 200,
          },
        ],
      },
      adjustments: {
        seHealthInsurancePremiumsCents: cents(800_000),
        sepSimpleQualifiedPlanContributionCents: cents(1_500_000),
      },
      payments: {
        estimatedTaxPaymentsCents: cents(2_200_000),
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line8AdditionalIncome: 124_000,
        line9TotalIncome: 124_000,
        line10AdjustmentsToIncome: 31_761,
        line11AdjustedGrossIncome: 92_239,
        line12eStandardDeduction: 16_100,
        line13bQbiDeduction: 15_228,
        line14TotalDeductions: 31_328,
        line15TaxableIncome: 60_911,
        line16Tax: 8_116,
        line18TaxPlusSchedule2: 8_116,
        line22TaxAfterCredits: 8_116,
        line23OtherTaxes: 17_521,
        line24TotalTax: 25_637,
        line26EstimatedTaxPayments: 22_000,
        line33TotalPayments: 22_000,
        line37AmountYouOwe: 3_637,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line3BusinessIncomeOrLossDollars: 124_000,
        line10TotalAdditionalIncomeDollars: 124_000,
        line15DeductiblePartOfSeTaxDollars: 8_761,
        line16SepSimpleQualifiedPlansDollars: 15_000,
        line17SelfEmployedHealthInsuranceDollars: 8_000,
        line26TotalAdjustmentsDollars: 31_761,
      }),
      schedule2: makeSchedule2Expected({
        isAttached: true,
        line4SelfEmploymentTaxDollars: 17_521,
        line21TotalOtherTaxesDollars: 17_521,
      }),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        magiWithForm2555AddBackDollars: 92_239,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 50_000,
        thresholdAnyDayDollars: 75_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_1', 'SCH_2', 'SCH_C', 'SCH_SE', 'F8995'],
      expectedTier3LintCodes: [],
    },
  }),
  makeAtsCase({
    id: 'S7-05',
    atsScenarioCode: 'ATS-2026-IND-05',
    isPrimary: true,
    isDomesticLiveCalcVerified: true,
    taxYear: 2026,
    title: 'ATS Scenario 5: High-Income MFJ OBBBA Itemizer + 28% Collectibles + Form 6251 ($0 AMT) + 8959 + 8960',
    description:
      'High-income MFJ return exercising Schedule A ($40,400 SALT phaseout to $10k floor, 0.5% charitable floor, IRC § 68 2/37 cap), 28% collectibles Schedule D Tax Worksheet, Form 6251 ($0 AMT), Form 8959, and Form 8960 NIIT.',
    authorityCitation: 'IRS Pub 1436 ATS; P.L. 119-21 § 68/SALT; IRC § 55; IRC § 1411; IRC § 3101(b)(2)',
    raw: {
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        w2: [
          makeUsW2({
            ref: 'w2_s705',
            emp: 'emp_s705',
            wagesDollars: 750_000,
            fedWithheldDollars: 185_000,
            addlMedWithheld: true,
          }),
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_s705'),
            box1aOrdinaryDividendsCents: cents(4_000_000),
            box1bQualifiedDividendsCents: cents(3_000_000),
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_s705_col'),
              payer_ref: payerRef('brk_s705'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'collectible',
              dateAcquired: '2020-05-01',
              dateSold: '2026-09-15',
              proceedsCents: cents(8_000_000),
              costBasisCents: cents(3_000_000),
              collectibles28PctGainCents: cents(5_000_000),
            },
          ],
        },
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(5_500_000),
          stateAndLocalRealEstateTaxCents: cents(1_500_000),
          mortgageInterestLine8aCents: cents(2_800_000),
          charitableCashCurrentYearCents: cents(3_500_000),
        },
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 750_000,
        line1zTotalWages: 750_000,
        line3aQualifiedDividends: 30_000,
        line3bOrdinaryDividends: 40_000,
        line7aCapitalGainDistributions: 50_000,
        line9TotalIncome: 840_000,
        line11AdjustedGrossIncome: 840_000,
        line12eStandardDeduction: 65_081,
        line12eDeductionMethod: 'ITEMIZED',
        line14TotalDeductions: 65_081,
        line15TaxableIncome: 774_919,
        line16Tax: 200_760,
        line18TaxPlusSchedule2: 200_760,
        line22TaxAfterCredits: 200_760,
        line23OtherTaxes: 7_920,
        line24TotalTax: 208_680,
        line25aWithheldW2: 185_000,
        line25cWithheldOther: 4_950,
        line25dTotalWithheld: 189_950,
        line33TotalPayments: 189_950,
        line37AmountYouOwe: 18_730,
        taxComputationMethod: 'SCHEDULE_D_TAX_WORKSHEET',
      }),
      scheduleB: makeScheduleBExpected({
        isAttached: true,
        partIITotalDividendsDollars: 40_000,
      }),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected({
        isAttached: true,
        line11AdditionalMedicareTaxDollars: 4_500,
        line12NetInvestmentIncomeTaxDollars: 3_420,
        line21TotalOtherTaxesDollars: 7_920,
      }),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        isAttached: true,
        filingThresholdDollars: 250_000,
        netInvestmentIncomeDollars: 90_000,
        magiWithForm2555AddBackDollars: 840_000,
        excessMagiOverThresholdDollars: 590_000,
        taxableNiiBaseDollars: 90_000,
        netInvestmentIncomeTaxLine17Dollars: 3_420,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 100_000,
        thresholdAnyDayDollars: 150_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_B', 'SCH_2', 'SCH_A', 'SCH_D', 'F8959', 'F8960'],
      expectedTier3LintCodes: [],
    },
  }),
  makeAtsCase({
    id: 'S7-06',
    atsScenarioCode: 'ATS-2026-IND-06',
    isPrimary: true,
    isDomesticLiveCalcVerified: true,
    taxYear: 2026,
    title: 'ATS Scenario 6: Single Schedule E (2 Properties) + Form 8582 PAL + Form 4868 Extension',
    description:
      'Single landlord with 2 active-participation rental properties generating net passive loss at $120k MAGI (partial $15,000 allowance, excess suspended to carryforward) plus Form 4868 extension payment.',
    authorityCitation: 'IRS Pub 1436 ATS; IRC § 469(i); Schedule E Part I; Form 4868',
    raw: {
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeUsW2({ ref: 'w2_s706', emp: 'emp_s706', wagesDollars: 120_000, fedWithheldDollars: 16_000 })],
        scheduleERentals: [
          {
            rental_ref: rentalRef('rent_s706_a'),
            propertyType: 'SINGLE_FAMILY',
            fairRentalDays: 365,
            activeParticipationInd: true,
            rentsReceivedCents: cents(2_400_000),
            mortgageInterestPaidBanksCents: cents(2_600_000),
            taxesCents: cents(600_000),
            priorYearContinuingDepreciationCents: cents(700_000),
          },
          {
            rental_ref: rentalRef('rent_s706_b'),
            propertyType: 'SINGLE_FAMILY',
            fairRentalDays: 365,
            activeParticipationInd: true,
            rentsReceivedCents: cents(2_000_000),
            mortgageInterestPaidBanksCents: cents(1_800_000),
            repairsCents: cents(700_000),
          },
        ],
      },
      payments: {
        extensionPaymentCents: cents(250_000),
      },
      extension4868: {
        requestingExtensionInd: true,
        amountPaidWithExtensionCents: cents(250_000),
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 120_000,
        line1zTotalWages: 120_000,
        line8AdditionalIncome: -15_000,
        line9TotalIncome: 105_000,
        line11AdjustedGrossIncome: 105_000,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 88_900,
        line16Tax: 14_276,
        line18TaxPlusSchedule2: 14_276,
        line22TaxAfterCredits: 14_276,
        line24TotalTax: 14_276,
        line25aWithheldW2: 16_000,
        line25dTotalWithheld: 16_000,
        line31Schedule3Line15Payments: 2_500,
        line32TotalOtherPayments: 2_500,
        line33TotalPayments: 18_500,
        line34Overpaid: 4_224,
        line35aRefunded: 4_224,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line5RentalRealEstateRoyaltiesDollars: -15_000,
        line10TotalAdditionalIncomeDollars: -15_000,
      }),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected({
        isAttached: true,
        line10ExtensionPaymentDollars: 2_500,
        line15TotalOtherPaymentsDollars: 2_500,
      }),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        magiWithForm2555AddBackDollars: 105_000,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 50_000,
        thresholdAnyDayDollars: 75_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_3', 'SCH_1', 'SCH_E', 'F8582', 'F4868'],
      expectedTier3LintCodes: [],
    },
  }),
  makeAtsCase({
    id: 'S7-07',
    atsScenarioCode: 'ATS-2026-IND-07',
    isPrimary: true,
    isDomesticLiveCalcVerified: false,
    taxYear: 2026,
    title: 'ATS Scenario 7: MFJ Expatriate — Form 2555 + 1116 (Scale-Down) + 8938 Abroad + 4868',
    description:
      'Cross-border MFJ expatriate in London claiming Form 2555 FEIE & London housing, Form 1116 General (2555 scale-down) + Passive baskets, Form 8938 abroad reporting, Schedule B Part III / FBAR, and Form 4868 out-of-country extension.',
    authorityCitation: 'IRS Pub 1436 ATS; IRC § 911; IRC § 904; IRC § 6038D; Form 4868 Line 8',
    raw: {
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        residesAbroadInd: true,
      },
      income: {
        w2: [
          makeForeignW2({ ref: 'w2_s707', emp: 'emp_s707', wagesDollars: 240_000 }),
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_s707'),
            box1aOrdinaryDividendsCents: cents(1_500_000),
            box1bQualifiedDividendsCents: cents(1_000_000),
            box7ForeignTaxPaidCents: cents(225_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_s707'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-09-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-09-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(24_000_000),
          qualifiedHousingExpensesCents: cents(6_000_000),
          housingLocalityCd: 'GB_LONDON',
          claimsHousingExclusionOrDeductionInd: true,
        },
      ],
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(6_836_400),
                foreignTaxesPaidOrAccruedCents: cents(6_000_000),
                isForeignEarnedIncomeSubjectTo2555Ind: true,
              },
            ],
          },
          {
            incomeCategoryCd: 'PASSIVE',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(1_500_000),
                foreignTaxesPaidOrAccruedCents: cents(225_000),
              },
            ],
          },
        ],
      },
      form8938: {
        qualifiesAbroadThresholdInd: true,
        assets: [
          {
            asset_ref: assetRef('ast_s707_gb'),
            assetClass: 'DEPOSIT_ACCOUNT',
            institutionCountryCd: 'GB',
            maxValueCents: cents(65_000_000),
            yearEndValueCents: cents(48_000_000),
            foreignCurrencyCd: 'GBP',
            fxRateMicros: 1_270_000,
            taxItemDividendsCents: cents(1_500_000),
          },
        ],
      },
      extension4868: {
        requestingExtensionInd: true,
        outOfCountryOnDueDateInd: true,
        amountPaidWithExtensionCents: ZERO_CENTS,
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 240_000,
        line1zTotalWages: 240_000,
        line3aQualifiedDividends: 10_000,
        line3bOrdinaryDividends: 15_000,
        line8AdditionalIncome: -171_636,
        line9TotalIncome: 83_364,
        line11AdjustedGrossIncome: 83_364,
        line12eStandardDeduction: 32_200,
        line14TotalDeductions: 32_200,
        line15TaxableIncome: 51_164,
        line16Tax: 10_584,
        line18TaxPlusSchedule2: 10_584,
        line20Schedule3NonrefundableCredits: 10_123,
        line21TotalCredits: 10_123,
        line22TaxAfterCredits: 461,
        line24TotalTax: 461,
        line37AmountYouOwe: 461,
        taxComputationMethod: 'FEITW',
      }),
      scheduleB: makeScheduleBExpected({
        isAttached: true,
        partIITotalDividendsDollars: 15_000,
        partIIIHasForeignAccounts: true,
        partIIIFbarRequired: true,
      }),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line8dForeignEarnedIncomeExclusionDollars: -171_636,
        line10TotalAdditionalIncomeDollars: -171_636,
      }),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected({
        isAttached: true,
        line1ForeignTaxCreditDollars: 10_123,
        line8TotalNonrefundableCreditsDollars: 10_123,
      }),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 250_000,
        netInvestmentIncomeDollars: 15_000,
        magiWithForm2555AddBackDollars: 216_264,
      }),
      form2555: makeForm2555Expected({
        isAttached: true,
        schedule1Line8dExclusionDollars: -171_636,
        totalNetExcludedForMagiAndFeitwDollars: 171_636,
        barsRefundableActc: true,
        filings: [
          makeForm2555Filing({
            owner: 'TAXPAYER',
            housingLocalityCd: 'GB_LONDON',
            qualifyingDaysInTaxYear: 365,
            proratedMaxExclusionDollars: 132_900,
            foreignEarnedIncomeExclusionDollars: 132_900,
            proratedHousingBaseDollars: 21_264,
            proratedHousingLimitDollars: 68_600,
            housingExclusionDollars: 38_736,
            netExcludedForeignIncomeDollars: 171_636,
          }),
        ],
      }),
      form1116: makeForm1116Expected({
        isAttached: true,
        schedule3Line1ForeignTaxCreditDollars: 10_123,
        totalCreditableForeignTaxDollars: 19_341,
        totalExcessCreditCarryforwardOutDollars: 9_218,
        baskets: [
          makeForm1116Basket({
            incomeCategoryCd: 'GENERAL',
            grossForeignIncomeDollars: 68_364,
            allocableDeductionsDollars: 30_306,
            foreignTaxableIncomeDollars: 38_058,
            rawForeignTaxesPaidDollars: 60_000,
            form2555DisallowedTaxesDollars: 42_909,
            creditableCurrentTaxesDollars: 17_091,
            worldwideDenominatorLine18Dollars: 51_164,
            ftcLimitationDollars: 7_873,
            allowableBasketCreditDollars: 7_873,
            carryforwardOutDollars: 9_218,
          }),
          makeForm1116Basket({
            incomeCategoryCd: 'PASSIVE',
            grossForeignIncomeDollars: 15_000,
            allocableDeductionsDollars: 1_894,
            foreignTaxableIncomeDollars: 13_106,
            rawForeignTaxesPaidDollars: 2_250,
            creditableCurrentTaxesDollars: 2_250,
            worldwideDenominatorLine18Dollars: 51_164,
            ftcLimitationDollars: 2_711,
            allowableBasketCreditDollars: 2_250,
          }),
        ],
      }),
      form8938: makeForm8938Expected({
        isAttached: true,
        abroadThresholdApplied: true,
        totalMaxValueDollars: 650_000,
        totalYearEndValueDollars: 480_000,
        thresholdYearEndDollars: 400_000,
        thresholdAnyDayDollars: 600_000,
        requiresFbarWarning: true,
        partIDepositAndCustodialCount: 1,
        partIIITotalTaxItemsDollars: 15_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_B', 'SCH_3', 'SCH_1', 'F4868', 'F2555', 'F1116', 'F8938'],
      expectedTier3LintCodes: [
        'INFO_FORM_2555_FEITW_STACKING_APPLIED',
        'INFO_FORM_1116_FORM2555_SCALEDOWN_APPLIED',
        'INFO_FORM_1116_CARRYOVER_GENERATED',
        'INFO_FORM_8938_THRESHOLD_MET',
        'WARN_FBAR_REQUIRED',
      ],
    },
  }),
  makeAtsCase({
    id: 'S7-08',
    atsScenarioCode: 'ATS-2026-IND-08',
    isPrimary: true,
    isDomesticLiveCalcVerified: false,
    taxYear: 2026,
    title: 'ATS Scenario 8: Single Investor — Form 1116 + Carryover + 8938 Domestic + 8606 Pro-Rata + NIIT',
    description:
      'High-income Single investor combining Form 1116 PASSIVE basket with prior-year carryforward, domestic Form 8938 FATCA reporting + FBAR, Form 8606 Backdoor Roth pro-rata conversion, and Form 8960 3.8% NIIT.',
    authorityCitation: 'IRS Pub 1436 ATS; IRC § 904(c); IRC § 6038D; IRC § 408(d)(2); IRC § 1411',
    raw: {
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeUsW2({
            ref: 'w2_s708',
            emp: 'emp_s708',
            wagesDollars: 260_000,
            fedWithheldDollars: 52_000,
            addlMedWithheld: true,
          }),
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_s708'),
            box1aOrdinaryDividendsCents: cents(2_500_000),
            box1bQualifiedDividendsCents: cents(2_000_000),
            box7ForeignTaxPaidCents: cents(375_000),
            foreignCountryCd: 'CH',
          },
        ],
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_s708'),
            payer_ref: payerRef('ira_s708'),
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: ZERO_CENTS,
            iraSepSimpleInd: true,
            box7DistributionCodeTxt: '2',
          },
        ],
      },
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'PASSIVE',
            items: [
              {
                foreignCountryCd: 'CH',
                grossForeignIncomeCents: cents(2_500_000),
                foreignTaxesPaidOrAccruedCents: cents(375_000),
              },
            ],
            priorCarryforwards: [
              { originTaxYear: 2022, remainingCarryforwardCents: cents(120_000) },
            ],
          },
        ],
      },
      form8938: {
        qualifiesAbroadThresholdInd: false,
        assets: [
          {
            asset_ref: assetRef('ast_s708_ch'),
            assetClass: 'CUSTODIAL_ACCOUNT',
            institutionCountryCd: 'CH',
            maxValueCents: cents(18_000_000),
            yearEndValueCents: cents(14_000_000),
            foreignCurrencyCd: 'CHF',
            fxRateMicros: 1_140_000,
            taxItemDividendsCents: cents(2_500_000),
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          yearEndTradSepSimpleIraValueCents: cents(9_250_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    },
    // Backlog note (M7): S7-08 omits grossForeignQualifiedDividendsAndLtcgCents on its PASSIVE
    // basket; Treas. Reg. § 1.904(b)-1(b)(3) 24%-bracket ceiling check is tracked for M7.
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 260_000,
        line1zTotalWages: 260_000,
        line3aQualifiedDividends: 20_000,
        line3bOrdinaryDividends: 25_000,
        line4aIraDistributions: 7_500,
        line4bTaxableIraDistributions: 6_937,
        line9TotalIncome: 291_937,
        line11AdjustedGrossIncome: 291_937,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 275_837,
        line16Tax: 61_324,
        line18TaxPlusSchedule2: 61_324,
        line20Schedule3NonrefundableCredits: 4_950,
        line21TotalCredits: 4_950,
        line22TaxAfterCredits: 56_374,
        line23OtherTaxes: 1_490,
        line24TotalTax: 57_864,
        line25aWithheldW2: 52_000,
        line25cWithheldOther: 540,
        line25dTotalWithheld: 52_540,
        line33TotalPayments: 52_540,
        line37AmountYouOwe: 5_324,
        taxComputationMethod: 'QDCGTW',
      }),
      scheduleB: makeScheduleBExpected({
        isAttached: true,
        partIITotalDividendsDollars: 25_000,
        partIIIHasForeignAccounts: true,
        partIIIFbarRequired: true,
      }),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected({
        isAttached: true,
        line11AdditionalMedicareTaxDollars: 540,
        line12NetInvestmentIncomeTaxDollars: 950,
        line21TotalOtherTaxesDollars: 1_490,
      }),
      schedule3: makeSchedule3Expected({
        isAttached: true,
        line1ForeignTaxCreditDollars: 4_950,
        line8TotalNonrefundableCreditsDollars: 4_950,
      }),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        isAttached: true,
        filingThresholdDollars: 200_000,
        netInvestmentIncomeDollars: 25_000,
        magiWithForm2555AddBackDollars: 291_937,
        excessMagiOverThresholdDollars: 91_937,
        taxableNiiBaseDollars: 25_000,
        netInvestmentIncomeTaxLine17Dollars: 950,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected({
        isAttached: true,
        schedule3Line1ForeignTaxCreditDollars: 4_950,
        totalCreditableForeignTaxDollars: 3_750,
        baskets: [
          makeForm1116Basket({
            incomeCategoryCd: 'PASSIVE',
            grossForeignIncomeDollars: 25_000,
            allocableDeductionsDollars: 1_379,
            foreignTaxableIncomeDollars: 23_621,
            rawForeignTaxesPaidDollars: 3_750,
            creditableCurrentTaxesDollars: 3_750,
            priorCarryoverAvailableDollars: 1_200,
            priorCarryoverAppliedDollars: 1_200,
            worldwideDenominatorLine18Dollars: 275_837,
            ftcLimitationDollars: 5_251,
            allowableBasketCreditDollars: 4_950,
          }),
        ],
      }),
      form8938: makeForm8938Expected({
        isAttached: true,
        totalMaxValueDollars: 180_000,
        totalYearEndValueDollars: 140_000,
        thresholdYearEndDollars: 50_000,
        thresholdAnyDayDollars: 75_000,
        requiresFbarWarning: true,
        partIDepositAndCustodialCount: 1,
        partIIITotalTaxItemsDollars: 25_000,
      }),
      form8606: makeForm8606Expected({
        isAttached: true,
        totalTaxableIraAdditionDollars: 6_937,
        totalEndingBasisCarryforwardDollars: 6_937,
        filings: [
          makeForm8606Filing({
            owner: 'TAXPAYER',
            nondeductibleContributionsDollars: 7_500,
            totalBasisAvailableDollars: 7_500,
            yearEndTradSepSimpleValueDollars: 92_500,
            totalDistributionsAndConversionsDollars: 7_500,
            line10NontaxableRatioScaled100k: 7_500,
            nontaxablePortionOfDistributionsAndConversionsDollars: 563,
            taxableIraDistributionsAdditionDollars: 6_937,
            taxableRothConversionDollars: 6_937,
            endingBasisCarryforwardDollars: 6_937,
            annualIraContributionLimitDollars: 7_500,
          }),
        ],
      }),
      attachedForms: ['F1040', 'SCH_B', 'SCH_3', 'SCH_2', 'F8959', 'F8960', 'F1116', 'F8938', 'F8606'],
      expectedTier3LintCodes: [
        'INFO_FORM_8938_THRESHOLD_MET',
        'WARN_FBAR_REQUIRED',
        'WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION',
      ],
    },
  }),
];

// ---------------------------------------------------------------------------
// 6 Statutorily Reconciled TY 2025 ATS Variants (MeF PY 2026 / PY 2027)
// Verified verbatim against archived TY 2025 `i1040gi.pdf` Tax Table pages
// (pp. 71, 73, 75), Rev. Proc. 2024-40, Rev. Proc. 2025-32, Rev. Proc. 2024-25,
// Notice 2024-80, Notice 2025-16, and P.L. 119-21 (OBBBA TY 2025 retroactives).
// ---------------------------------------------------------------------------

export const STRATUM_7_VARIANT_CASES: readonly Stratum7AtsCase[] = [
  makeAtsCase({
    id: 'S7-01-2025',
    atsScenarioCode: 'ATS-2025-IND-01',
    isPrimary: false,
    isDomesticLiveCalcVerified: true,
    taxYear: 2025,
    title: 'TY 2025 Paired ATS Scenario 1 (No Line 12f Charitable Deduction)',
    description:
      'TY 2025 counterpart to S7-01 confirming IRC § 170(p) non-itemizer cash charity is $0 in TY 2025; Tax Table Single 64,450–64,500 = $9,099 (i1040gi.pdf p. 75) + 15% × $1,200 QD = $9,279.',
    authorityCitation:
      'IRS Pub 1436 ATS (TY 2025); i1040gi.pdf (2025) p. 75; Rev. Proc. 2024-40; Rev. Proc. 2025-32 § 3',
    raw: {
      ...STRATUM_7_ATS_RETURNS[0]!.input,
      taxYear: 2025,
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 78_000,
        line1zTotalWages: 78_000,
        line2bTaxableInterest: 1_800,
        line3aQualifiedDividends: 1_200,
        line3bOrdinaryDividends: 1_600,
        line9TotalIncome: 81_400,
        line11AdjustedGrossIncome: 81_400,
        line12eStandardDeduction: 15_750,
        line14TotalDeductions: 15_750,
        line15TaxableIncome: 65_650,
        line16Tax: 9_279,
        line18TaxPlusSchedule2: 9_279,
        line22TaxAfterCredits: 9_279,
        line24TotalTax: 9_279,
        line25aWithheldW2: 9_500,
        line25dTotalWithheld: 9_500,
        line33TotalPayments: 9_500,
        line34Overpaid: 221,
        line35aRefunded: 221,
        taxComputationMethod: 'QDCGTW',
      }),
      scheduleB: makeScheduleBExpected({
        isAttached: true,
        partITotalInterestDollars: 1_800,
        partIITotalDividendsDollars: 1_600,
      }),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        netInvestmentIncomeDollars: 3_400,
        magiWithForm2555AddBackDollars: 81_400,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 50_000,
        thresholdAnyDayDollars: 75_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_B'],
      expectedTier3LintCodes: [],
    },
  }),
  makeAtsCase({
    id: 'S7-02-2025',
    atsScenarioCode: 'ATS-2025-IND-02',
    isPrimary: false,
    isDomesticLiveCalcVerified: true,
    taxYear: 2025,
    title: 'TY 2025 ATS Scenario 2: MFJ Dual-W-2 Excess SS ($176,100 Cap) + 8812 + 8889 Family HSA',
    description:
      'TY 2025 counterpart to S7-02 verifying TY 2025 $176,100 OASDI wage base ($1,792 excess SS vs $1,271 in TY 2026), OBBBA TY 2025 $2,200 CTC + $500 ODC, and $8,550 Family HSA limit (Rev. Proc. 2024-25 § 2.01(1)).',
    authorityCitation:
      'IRS Pub 1436 ATS (TY 2025); SSA 2025 Wage Base ($176,100); Rev. Proc. 2024-25 § 2.01(1); P.L. 119-21 § 70104',
    raw: {
      ...STRATUM_7_ATS_RETURNS[1]!.input,
      taxYear: 2025,
      income: {
        ...STRATUM_7_ATS_RETURNS[1]!.input.income,
        w2: [
          makeUsW2({
            ref: 'w2_s702_a',
            emp: 'emp_s702_a',
            owner: 'TAXPAYER',
            wagesDollars: 130_000,
            fedWithheldDollars: 16_000,
            oasdiCapDollars: 176_100,
            box12W: 4_000,
          }),
          makeUsW2({
            ref: 'w2_s702_b',
            emp: 'emp_s702_b',
            owner: 'TAXPAYER',
            wagesDollars: 75_000,
            fedWithheldDollars: 8_000,
            oasdiCapDollars: 176_100,
          }),
        ],
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 205_000,
        line1zTotalWages: 205_000,
        line9TotalIncome: 205_000,
        line10AdjustmentsToIncome: 3_500,
        line11AdjustedGrossIncome: 201_500,
        line12eStandardDeduction: 31_500,
        line14TotalDeductions: 31_500,
        line15TaxableIncome: 170_000,
        line16Tax: 27_228,
        line18TaxPlusSchedule2: 27_228,
        line19ChildTaxCredit: 4_900,
        line21TotalCredits: 4_900,
        line22TaxAfterCredits: 22_328,
        line24TotalTax: 22_328,
        line25aWithheldW2: 24_000,
        line25dTotalWithheld: 24_000,
        line31Schedule3Line15Payments: 1_792,
        line32TotalOtherPayments: 1_792,
        line33TotalPayments: 25_792,
        line34Overpaid: 3_464,
        line35aRefunded: 3_464,
        taxComputationMethod: 'TAX_COMPUTATION_WORKSHEET',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line13HsaDeductionDollars: 3_500,
        line26TotalAdjustmentsDollars: 3_500,
      }),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected({
        isAttached: true,
        line11ExcessSocialSecurityWithheldDollars: 1_792,
        line15TotalOtherPaymentsDollars: 1_792,
      }),
      schedule8812: makeSchedule8812Expected({
        isAttached: true,
        qualifyingChildrenUnder17Count: 2,
        otherDependentsCount: 1,
        initialCreditDollars: 4_900,
        creditAfterPhaseoutDollars: 4_900,
        nonrefundableCreditLine19Dollars: 4_900,
      }),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 250_000,
        magiWithForm2555AddBackDollars: 201_500,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 100_000,
        thresholdAnyDayDollars: 150_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_3', 'SCH_1', 'SCH_8812', 'F8889'],
      expectedTier3LintCodes: [],
    },
  }),
  makeAtsCase({
    id: 'S7-03-2025',
    atsScenarioCode: 'ATS-2025-IND-03',
    isPrimary: false,
    isDomesticLiveCalcVerified: true,
    taxYear: 2025,
    title: 'TY 2025 ATS Scenario 3: HOH Senior 65+ + Form 1099-R + Schedule 1-A Part V',
    description:
      'TY 2025 counterpart to S7-03 verifying TY 2025 HOH age 65+ standard deduction ($23,625 + $2,000 = $25,625), $6,000 Schedule 1-A Part V Senior Deduction (P.L. 119-21 § 70103), and verbatim Tax Table HOH 26,350–26,400 = $2,825 (i1040gi.pdf p. 71).',
    authorityCitation:
      'IRS Pub 1436 ATS (TY 2025); i1040gi.pdf (2025) p. 71; P.L. 119-21 § 70103; Rev. Proc. 2025-32 § 3',
    raw: {
      ...STRATUM_7_ATS_RETURNS[2]!.input,
      taxYear: 2025,
    },
    expected: {
      f1040: makeF1040Expected({
        line4aIraDistributions: 32_000,
        line4bTaxableIraDistributions: 32_000,
        line5aPensionsAnnuities: 28_000,
        line5bTaxablePensionsAnnuities: 26_000,
        line9TotalIncome: 58_000,
        line11AdjustedGrossIncome: 58_000,
        line12eStandardDeduction: 25_625,
        line13aSchedule1APartV: 6_000,
        line14TotalDeductions: 31_625,
        line15TaxableIncome: 26_375,
        line16Tax: 2_825,
        line18TaxPlusSchedule2: 2_825,
        line19ChildTaxCredit: 500,
        line21TotalCredits: 500,
        line22TaxAfterCredits: 2_325,
        line24TotalTax: 2_325,
        line25bWithheld1099: 5_800,
        line25dTotalWithheld: 5_800,
        line33TotalPayments: 5_800,
        line34Overpaid: 3_475,
        line35aRefunded: 3_475,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected({
        isAttached: true,
        otherDependentsCount: 1,
        initialCreditDollars: 500,
        creditAfterPhaseoutDollars: 500,
        nonrefundableCreditLine19Dollars: 500,
      }),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        magiWithForm2555AddBackDollars: 58_000,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 50_000,
        thresholdAnyDayDollars: 75_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_1A', 'SCH_8812'],
      expectedTier3LintCodes: [],
    },
  }),
  makeAtsCase({
    id: 'S7-04-2025',
    atsScenarioCode: 'ATS-2025-IND-04',
    isPrimary: false,
    isDomesticLiveCalcVerified: true,
    taxYear: 2025,
    title: 'TY 2025 ATS Scenario 4: Single Sch C/SE/QBI + Active Rental Form 8582 (TY 2025 PAL MAGI)',
    description:
      'TY 2025 self-employed + landlord return proving TY 2025 Form 8582 excludeHalfSeTaxFromPalMagi=true (PAL MAGI = $124k - $15k SEP - $8k SEHI = $101,000 -> $24,500 rental loss allowed, $500 suspended), Notice 2024-80 SEP, and verbatim Tax Table Single 41,550–41,600 = $4,751 (i1040gi.pdf p. 73).',
    authorityCitation:
      'IRS Pub 1436 ATS (TY 2025); i1040gi.pdf (2025) p. 73; IRC § 469(i)(3)(F) (2025 Form 8582 Worksheet 2); Notice 2024-80',
    raw: {
      ...STRATUM_7_ATS_RETURNS[3]!.input,
      taxYear: 2025,
      income: {
        ...STRATUM_7_ATS_RETURNS[3]!.input.income,
        scheduleERentals: [
          {
            rental_ref: rentalRef('rent_s704_2025'),
            propertyType: 'SINGLE_FAMILY',
            fairRentalDays: 365,
            activeParticipationInd: true,
            rentsReceivedCents: cents(2_400_000),
            mortgageInterestPaidBanksCents: cents(3_200_000),
            taxesCents: cents(700_000),
            priorYearContinuingDepreciationCents: cents(1_000_000),
          },
        ],
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line8AdditionalIncome: 99_500,
        line9TotalIncome: 99_500,
        line10AdjustmentsToIncome: 31_761,
        line11AdjustedGrossIncome: 67_739,
        line12eStandardDeduction: 15_750,
        line13bQbiDeduction: 10_398,
        line14TotalDeductions: 26_148,
        line15TaxableIncome: 41_591,
        line16Tax: 4_751,
        line18TaxPlusSchedule2: 4_751,
        line22TaxAfterCredits: 4_751,
        line23OtherTaxes: 17_521,
        line24TotalTax: 22_272,
        line26EstimatedTaxPayments: 22_000,
        line33TotalPayments: 22_000,
        line37AmountYouOwe: 272,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line3BusinessIncomeOrLossDollars: 124_000,
        line5RentalRealEstateRoyaltiesDollars: -24_500,
        line10TotalAdditionalIncomeDollars: 99_500,
        line15DeductiblePartOfSeTaxDollars: 8_761,
        line16SepSimpleQualifiedPlansDollars: 15_000,
        line17SelfEmployedHealthInsuranceDollars: 8_000,
        line26TotalAdjustmentsDollars: 31_761,
      }),
      schedule2: makeSchedule2Expected({
        isAttached: true,
        line4SelfEmploymentTaxDollars: 17_521,
        line21TotalOtherTaxesDollars: 17_521,
      }),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        magiWithForm2555AddBackDollars: 67_739,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 50_000,
        thresholdAnyDayDollars: 75_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_1', 'SCH_2', 'SCH_C', 'SCH_E', 'SCH_SE', 'F8995', 'F8582'],
      expectedTier3LintCodes: [],
    },
  }),
  makeAtsCase({
    id: 'S7-05-2025',
    atsScenarioCode: 'ATS-2025-IND-05',
    isPrimary: false,
    isDomesticLiveCalcVerified: true,
    taxYear: 2025,
    title: 'TY 2025 ATS Scenario 5: High-Income MFJ OBBBA Itemizer ($0 Charity Floor / $0 § 68) + 28% Collectibles',
    description:
      'TY 2025 counterpart to S7-05 verifying TY 2025 $40k SALT phaseout to $10k floor, $0 charitable floor ($35,000 vs $30,800), $0 IRC § 68 reduction ($73,000 itemized vs $65,081), 28% collectibles Schedule D Tax Worksheet ($199,545), Form 6251 TY 2025 ($0 AMT), Form 8959 ($4,500 / $4,950 WH), and Form 8960 ($3,420 NIIT).',
    authorityCitation:
      'IRS Pub 1436 ATS (TY 2025); P.L. 119-21 § 70120 (TY 2025 SALT); Rev. Proc. 2024-40; IRC § 1(h)(4); IRC § 1411',
    raw: {
      ...STRATUM_7_ATS_RETURNS[4]!.input,
      taxYear: 2025,
      income: {
        ...STRATUM_7_ATS_RETURNS[4]!.input.income,
        w2: [
          makeUsW2({
            ref: 'w2_s705',
            emp: 'emp_s705',
            wagesDollars: 750_000,
            fedWithheldDollars: 185_000,
            oasdiCapDollars: 176_100,
            addlMedWithheld: true,
          }),
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_s705_col'),
              payer_ref: payerRef('brk_s705'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'collectible',
              dateAcquired: '2020-05-01',
              dateSold: '2025-09-15',
              proceedsCents: cents(8_000_000),
              costBasisCents: cents(3_000_000),
              collectibles28PctGainCents: cents(5_000_000),
            },
          ],
        },
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 750_000,
        line1zTotalWages: 750_000,
        line3aQualifiedDividends: 30_000,
        line3bOrdinaryDividends: 40_000,
        line7aCapitalGainDistributions: 50_000,
        line9TotalIncome: 840_000,
        line11AdjustedGrossIncome: 840_000,
        line12eStandardDeduction: 73_000,
        line12eDeductionMethod: 'ITEMIZED',
        line14TotalDeductions: 73_000,
        line15TaxableIncome: 767_000,
        line16Tax: 199_545,
        line18TaxPlusSchedule2: 199_545,
        line22TaxAfterCredits: 199_545,
        line23OtherTaxes: 7_920,
        line24TotalTax: 207_465,
        line25aWithheldW2: 185_000,
        line25cWithheldOther: 4_950,
        line25dTotalWithheld: 189_950,
        line33TotalPayments: 189_950,
        line37AmountYouOwe: 17_515,
        taxComputationMethod: 'SCHEDULE_D_TAX_WORKSHEET',
      }),
      scheduleB: makeScheduleBExpected({
        isAttached: true,
        partIITotalDividendsDollars: 40_000,
      }),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected({
        isAttached: true,
        line11AdditionalMedicareTaxDollars: 4_500,
        line12NetInvestmentIncomeTaxDollars: 3_420,
        line21TotalOtherTaxesDollars: 7_920,
      }),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        isAttached: true,
        filingThresholdDollars: 250_000,
        netInvestmentIncomeDollars: 90_000,
        magiWithForm2555AddBackDollars: 840_000,
        excessMagiOverThresholdDollars: 590_000,
        taxableNiiBaseDollars: 90_000,
        netInvestmentIncomeTaxLine17Dollars: 3_420,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 100_000,
        thresholdAnyDayDollars: 150_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_B', 'SCH_2', 'SCH_A', 'SCH_D', 'F8959', 'F8960'],
      expectedTier3LintCodes: [],
    },
  }),
  makeAtsCase({
    id: 'S7-07-2025',
    atsScenarioCode: 'ATS-2025-IND-07',
    isPrimary: false,
    isDomesticLiveCalcVerified: false,
    taxYear: 2025,
    title: 'TY 2025 Paired ATS Scenario 7 (TY 2025 FEIE $130k + London $67,000 Housing)',
    description:
      'TY 2025 counterpart to S7-07 verifying Rev. Proc. 2024-40 $130k FEIE, IRS Notice 2025-16 London $67,000 housing cap ($39,200 excl -> $70,800 unexcluded GENERAL foreign wages), exact Form 1116 apportionment ($29,647 + $1,853 = $31,500), and Form 8960 Line 13 FEIE-only MAGI ($215,800 < $250k -> $0 NIIT).',
    authorityCitation: 'IRS Pub 1436 ATS (TY 2025); Rev. Proc. 2024-40 § 2.39; IRS Notice 2025-16; IRC § 1411(d)(1)',
    raw: {
      ...STRATUM_7_ATS_RETURNS[6]!.input,
      taxYear: 2025,
      form1116: {
        ...STRATUM_7_ATS_RETURNS[6]!.input.form1116!,
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'GB',
                // TY 2025 unexcluded foreign wages: $240,000 - $130,000 FEIE - $39,200 London housing = $70,800
                grossForeignIncomeCents: cents(7_080_000),
                foreignTaxesPaidOrAccruedCents: cents(6_000_000),
                isForeignEarnedIncomeSubjectTo2555Ind: true,
              },
            ],
          },
          {
            incomeCategoryCd: 'PASSIVE',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(1_500_000),
                foreignTaxesPaidOrAccruedCents: cents(225_000),
              },
            ],
          },
        ],
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 240_000,
        line1zTotalWages: 240_000,
        line3aQualifiedDividends: 10_000,
        line3bOrdinaryDividends: 15_000,
        line8AdditionalIncome: -169_200,
        line9TotalIncome: 85_800,
        line11AdjustedGrossIncome: 85_800,
        line12eStandardDeduction: 31_500,
        line14TotalDeductions: 31_500,
        line15TaxableIncome: 54_300,
        line16Tax: 11_382,
        line18TaxPlusSchedule2: 11_382,
        line20Schedule3NonrefundableCredits: 10_876,
        line21TotalCredits: 10_876,
        line22TaxAfterCredits: 506,
        line24TotalTax: 506,
        line37AmountYouOwe: 506,
        taxComputationMethod: 'FEITW',
      }),
      scheduleB: makeScheduleBExpected({
        isAttached: true,
        partIITotalDividendsDollars: 15_000,
        partIIIHasForeignAccounts: true,
        partIIIFbarRequired: true,
      }),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line8dForeignEarnedIncomeExclusionDollars: -169_200,
        line10TotalAdditionalIncomeDollars: -169_200,
      }),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected({
        isAttached: true,
        line1ForeignTaxCreditDollars: 10_876,
        line8TotalNonrefundableCreditsDollars: 10_876,
      }),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 250_000,
        netInvestmentIncomeDollars: 15_000,
        magiWithForm2555AddBackDollars: 215_800,
      }),
      form2555: makeForm2555Expected({
        isAttached: true,
        schedule1Line8dExclusionDollars: -169_200,
        totalNetExcludedForMagiAndFeitwDollars: 169_200,
        barsRefundableActc: true,
        filings: [
          makeForm2555Filing({
            owner: 'TAXPAYER',
            housingLocalityCd: 'GB_LONDON',
            qualifyingDaysInTaxYear: 365,
            proratedMaxExclusionDollars: 130_000,
            foreignEarnedIncomeExclusionDollars: 130_000,
            proratedHousingBaseDollars: 20_800,
            proratedHousingLimitDollars: 67_000,
            housingExclusionDollars: 39_200,
            netExcludedForeignIncomeDollars: 169_200,
          }),
        ],
      }),
      form1116: makeForm1116Expected({
        isAttached: true,
        schedule3Line1ForeignTaxCreditDollars: 10_876,
        totalCreditableForeignTaxDollars: 19_950,
        totalExcessCreditCarryforwardOutDollars: 9_074,
        baskets: [
          makeForm1116Basket({
            incomeCategoryCd: 'GENERAL',
            grossForeignIncomeDollars: 70_800,
            allocableDeductionsDollars: 29_647,
            foreignTaxableIncomeDollars: 41_153,
            rawForeignTaxesPaidDollars: 60_000,
            form2555DisallowedTaxesDollars: 42_300,
            creditableCurrentTaxesDollars: 17_700,
            worldwideDenominatorLine18Dollars: 54_300,
            ftcLimitationDollars: 8_626,
            allowableBasketCreditDollars: 8_626,
            carryforwardOutDollars: 9_074,
          }),
          makeForm1116Basket({
            incomeCategoryCd: 'PASSIVE',
            grossForeignIncomeDollars: 15_000,
            allocableDeductionsDollars: 1_853,
            foreignTaxableIncomeDollars: 13_147,
            rawForeignTaxesPaidDollars: 2_250,
            creditableCurrentTaxesDollars: 2_250,
            worldwideDenominatorLine18Dollars: 54_300,
            ftcLimitationDollars: 2_756,
            allowableBasketCreditDollars: 2_250,
          }),
        ],
      }),
      form8938: makeForm8938Expected({
        isAttached: true,
        abroadThresholdApplied: true,
        totalMaxValueDollars: 650_000,
        totalYearEndValueDollars: 480_000,
        thresholdYearEndDollars: 400_000,
        thresholdAnyDayDollars: 600_000,
        requiresFbarWarning: true,
        partIDepositAndCustodialCount: 1,
        partIIITotalTaxItemsDollars: 15_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_B', 'SCH_3', 'SCH_1', 'F4868', 'F2555', 'F1116', 'F8938'],
      expectedTier3LintCodes: [
        'INFO_FORM_2555_FEITW_STACKING_APPLIED',
        'INFO_FORM_1116_FORM2555_SCALEDOWN_APPLIED',
        'INFO_FORM_1116_CARRYOVER_GENERATED',
        'INFO_FORM_8938_THRESHOLD_MET',
        'WARN_FBAR_REQUIRED',
      ],
    },
  }),
];

/** Complete Stratum 7 ATS suite (`8 primary TY 2026 + 6 reconciled TY 2025 variants = 14 cases`). */
export const ALL_STRATUM_7_CASES: readonly Stratum7AtsCase[] = [
  ...STRATUM_7_ATS_RETURNS,
  ...STRATUM_7_VARIANT_CASES,
];
