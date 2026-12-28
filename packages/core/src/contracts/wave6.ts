import type { Cents, K1Ref, OwnerRole, WholeDollars } from '../types/index.js';
import type { K1EntityType, K1ForeignTaxBasket } from '../schemas/slices/wave6-pass-through.js';

/** Computed per-entity Schedule K-1 outcome after Layers 1–3 loss limitations. */
export interface ComputedScheduleK1EntityTier6 {
  readonly k1_ref: K1Ref;
  readonly owner: OwnerRole;
  readonly entityType: K1EntityType;
  readonly isPassiveActivityInd: boolean;
  readonly isPubliclyTradedPartnershipInd: boolean;
  readonly isFinalK1Ind: boolean;
  readonly isSstbInd: boolean;
  readonly guaranteedPaymentsTotalDollars: WholeDollars;
  readonly sec179AllowedDollars: WholeDollars;
  readonly currentNetBeforeBasisDollars: WholeDollars;
  readonly basisAllowedLossDollars: WholeDollars;
  readonly basisSuspendedCarryforwardOutDollars: WholeDollars;
  readonly form7203Attached: boolean;
  readonly form7203EndingStockBasisDollars?: WholeDollars;
  readonly form7203EndingDebtBasisDollars?: WholeDollars;
  readonly atRiskAllowedLossDollars: WholeDollars;
  readonly atRiskSuspendedCarryforwardOutDollars: WholeDollars;
  readonly palAllowedNetToScheduleEDollars: WholeDollars;
  readonly palSuspendedCarryforwardOutDollars: WholeDollars;
  readonly ptpSuspendedCarryforwardOutDollars: WholeDollars;
  readonly scheduleEPartIIOrIIINetDollars: WholeDollars;
  readonly niitPassiveNetDollars: WholeDollars;
  readonly qbiEligibleIncomeDollars: WholeDollars;
  readonly qbiW2WagesDollars: WholeDollars;
  readonly qbiUbiaQualifiedPropertyDollars: WholeDollars;
  readonly qbiSec199AReitDividendsDollars: WholeDollars;
  readonly qbiPtpAllowedDollars: WholeDollars;
}

/** Aggregated Schedule K-1 fan-out totals across lines and downstream schedules. */
export interface ComputedScheduleK1FanOutTier6 {
  readonly interestIncomeDollars: WholeDollars;
  readonly taxExemptInterestDollars: WholeDollars;
  readonly ordinaryDividendsDollars: WholeDollars;
  readonly qualifiedDividendsDollars: WholeDollars;
  readonly royaltiesDollars: WholeDollars;
  readonly netShortTermCapitalGainDollars: WholeDollars;
  readonly netLongTermCapitalGainDollars: WholeDollars;
  readonly collectibles28PctGainDollars: WholeDollars;
  readonly unrecapturedSec1250GainDollars: WholeDollars;
  readonly netSec1231GainDollars: WholeDollars;
  readonly sec179ElectedTotalDollars: WholeDollars;
  readonly cashCharitableDollars: WholeDollars;
  readonly nonCashCharitableDollars: WholeDollars;
  readonly investmentInterestExpenseDollars: WholeDollars;
  readonly seEarningsByOwner: Readonly<Record<OwnerRole, WholeDollars>>;
  readonly amtAdjustmentDollars: WholeDollars;
  readonly privateActivityBondInterestDollars: WholeDollars;
  readonly foreignTaxesPaidDollars: WholeDollars;
  readonly foreignTaxesByBasket: Readonly<Partial<Record<K1ForeignTaxBasket, Cents>>>;
}

/** Combined Schedule K-1 (1065 / 1120-S / 1041) computation output (Wave 6). */
export interface ComputedScheduleK1Tier6 {
  readonly isAttached: boolean;
  readonly entities: readonly ComputedScheduleK1EntityTier6[];
  readonly partIIPartnershipsSCorpsNetDollars: WholeDollars;
  readonly partIIIEstatesTrustsNetDollars: WholeDollars;
  readonly totalScheduleEK1NetDollars: WholeDollars;
  readonly totalRoyaltiesDollars: WholeDollars;
  readonly totalNiitPassiveNetDollars: WholeDollars;
  readonly totalForm7203Attached: number;
  readonly totalBasisSuspendedLossCarryforwardOutDollars: WholeDollars;
  readonly totalAtRiskSuspendedLossCarryforwardOutDollars: WholeDollars;
  readonly totalPalSuspendedLossCarryforwardOutDollars: WholeDollars;
  readonly totalPtpSuspendedLossCarryforwardOutDollars: WholeDollars;
  readonly fanOut: ComputedScheduleK1FanOutTier6;
}

/** Computed Form 461 Limitation on Business Losses output (`IRC § 461(l)`, Wave 6). */
export interface ComputedForm461Tier6 {
  readonly isAttached: boolean;
  readonly aggregateTradeBusinessIncomeOrLossDollars: WholeDollars;
  readonly filingStatusThresholdDollars: WholeDollars;
  readonly excessBusinessLossLine16Dollars: WholeDollars;
  readonly nolCarryforwardOutDollars: WholeDollars;
  readonly permanentRuleAppliedInd: boolean;
}
