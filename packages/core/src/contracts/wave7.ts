import type {
  Cents,
  CharityGift8283Ref,
  IsoRef,
  OwnerRole,
  TrumpAccountRef,
  WholeDollars,
} from '../types/index.js';
import type { Form8283PropertyCategory } from '../schemas/slices/wave7-polish.js';
import type { Form8949BoxCategory } from '../schemas/slices/capital-assets.js';

/** Classification of a Form 3921 ISO exercise/disposition lot. */
export type Iso3921DispositionType = 'HELD_AT_YEAR_END' | 'QUALIFYING' | 'DISQUALIFYING';

/** Computed per-lot Form 3921 ISO outcome. */
export interface ComputedForm3921LotTier7 {
  readonly iso_ref: IsoRef;
  readonly owner: OwnerRole;
  readonly dispositionType: Iso3921DispositionType;
  readonly purchaseCostCents: Cents;
  readonly exerciseSpreadCents: Cents;
  readonly amtPreferenceLine2iDollars: WholeDollars;
  readonly amtDispositionAdjustmentLine2kDollars: WholeDollars;
  readonly ordinaryIncomeDollars: WholeDollars;
  readonly schedule1Line8kAdditionDollars: WholeDollars;
  readonly w2ReportedOrdinaryIncomeDollars: WholeDollars;
  readonly adjustedBasisCents: Cents;
  readonly capitalGainOrLossDollars: WholeDollars;
  readonly form8949BoxCategory?: Form8949BoxCategory;
  readonly form8949AdjustmentCodes: readonly string[];
}

/** Combined Form 3921 Incentive Stock Option computation output (Wave 7). */
export interface ComputedForm3921Tier7 {
  readonly isAttached: boolean;
  readonly lots: readonly ComputedForm3921LotTier7[];
  readonly totalAmtPreferenceLine2iDollars: WholeDollars;
  readonly totalAmtDispositionAdjustmentLine2kDollars: WholeDollars;
  readonly totalOrdinaryIncomeDollars: WholeDollars;
  readonly schedule1Line8kAdditionDollars: WholeDollars;
  readonly totalCapitalGainOrLossDollars: WholeDollars;
}

/** Computed Form 8801 Credit for Prior Year Minimum Tax output (`IRC § 53`, Wave 7). */
export interface ComputedForm8801Tier7 {
  readonly isAttached: boolean;
  readonly line10ExclusionItemsAmtDollars: WholeDollars;
  readonly line11PriorYearAmtPaidDollars: WholeDollars;
  readonly line12NetDeferralAmtDollars: WholeDollars;
  readonly line19PriorYearCarryforwardInDollars: WholeDollars;
  readonly line21TotalAvailableMtcDollars: WholeDollars;
  readonly line22RegularTaxReducedByOtherCreditsDollars: WholeDollars;
  readonly line23CurrentYearTmtDollars: WholeDollars;
  readonly line24TaxLimitationDollars: WholeDollars;
  readonly allowableCreditLine25Dollars: WholeDollars;
  readonly carryforwardOutLine26Dollars: WholeDollars;
}

/** Computed Form 4952 Investment Interest Expense Deduction output (`IRC § 163(d)`, Wave 7). */
export interface ComputedForm4952Tier7 {
  readonly isAttached: boolean;
  readonly line1CurrentYearInvestmentInterestDollars: WholeDollars;
  readonly line2PriorYearDisallowedCarryforwardInDollars: WholeDollars;
  readonly line3TotalInvestmentInterestDollars: WholeDollars;
  readonly line4aGrossInvestmentIncomeDollars: WholeDollars;
  readonly line4bQualifiedDividendsDollars: WholeDollars;
  readonly line4cNetNonQualifiedInvestmentIncomeDollars: WholeDollars;
  readonly line4dNetGainFromPropertyHeldDollars: WholeDollars;
  readonly line4eNetLongTermCapitalGainDollars: WholeDollars;
  readonly line4fNetShortTermCapitalGainDollars: WholeDollars;
  readonly line4gElectedQualifiedDividendsAndLtcgDollars: WholeDollars;
  readonly line4hTotalInvestmentIncomeDollars: WholeDollars;
  readonly line5InvestmentExpensesDollars: WholeDollars;
  readonly line6NetInvestmentIncomeDollars: WholeDollars;
  readonly line7DisallowedCarryforwardOutDollars: WholeDollars;
  readonly line8DeductibleInvestmentInterestDollars: WholeDollars;
  readonly amtLine6NetInvestmentIncomeDollars: WholeDollars;
  readonly amtLine8DeductibleInvestmentInterestDollars: WholeDollars;
  readonly amtAdjustmentLine2cDollars: WholeDollars;
}

/** Form 8283 section assignment (`SECTION_A` <= `$5,000` / public stock vs `SECTION_B` appraisal). */
export type Form8283Section = 'SECTION_A' | 'SECTION_B';

/** AGI ceiling bucket (`50%`, `30%`, or `20%`) for a noncash gift under `IRC § 170(b)`. */
export type Form8283AgiLimitBucket = '50_PCT' | '30_PCT' | '20_PCT';

/** Computed per-gift Form 8283 noncash charitable contribution outcome. */
export interface ComputedForm8283GiftTier7 {
  readonly gift_8283_ref: CharityGift8283Ref;
  readonly propertyCategory: Form8283PropertyCategory;
  readonly section: Form8283Section;
  readonly netFmvDollars: WholeDollars;
  readonly proratedBasisDollars: WholeDollars;
  readonly deductibleAmountDollars: WholeDollars;
  readonly agiLimitBucket: Form8283AgiLimitBucket;
  readonly requiresQualifiedAppraisal: boolean;
}

/** Combined Form 8283 Noncash Charitable Contributions (> `$500`) output (Wave 7). */
export interface ComputedForm8283Tier7 {
  readonly isAttached: boolean;
  readonly gifts: readonly ComputedForm8283GiftTier7[];
  readonly sectionACount: number;
  readonly sectionBCount: number;
  readonly totalDeductibleDollars: WholeDollars;
  readonly bucket50PctDollars: WholeDollars;
  readonly bucket30PctDollars: WholeDollars;
  readonly bucket20PctDollars: WholeDollars;
}

/** Computed per-account Form 4547 Trump Account Election outcome (`P.L. 119-21 § 70204`). */
export interface ComputedForm4547AccountTier7 {
  readonly trump_account_ref: TrumpAccountRef;
  readonly owner: OwnerRole;
  readonly electsInitialAccountEstablishmentInd: boolean;
  readonly pilotContributionEligibleInd: boolean;
  readonly pilotContributionDollars: WholeDollars;
  readonly nonExemptContributionsDollars: WholeDollars;
  readonly allowableAnnualContributionDollars: WholeDollars;
  readonly excessContributionDollars: WholeDollars;
  readonly employerSec128ExcludedDollars: WholeDollars;
  readonly employerExcessOverCapDollars: WholeDollars;
  readonly qualifiedGeneralContributionExemptDollars: WholeDollars;
}

/** Combined Form 4547 Trump Account Election output (informational; never alters Form 1040 tax). */
export interface ComputedForm4547Tier7 {
  readonly isAttached: boolean;
  readonly enabledForTaxYear: boolean;
  readonly accounts: readonly ComputedForm4547AccountTier7[];
  readonly eligiblePilotCount: number;
  readonly ineligiblePilotCount: number;
  readonly totalPilotContributionsDollars: WholeDollars;
  readonly totalExcessContributionsDollars: WholeDollars;
  readonly totalEmployerExcessOverCapDollars: WholeDollars;
}
