import type {
  Cents,
  ComputedScheduleK1EntityTier6,
  ComputedScheduleK1FanOutTier6,
  ComputedScheduleK1Tier6,
  K1EntityType,
  K1ForeignTaxBasket,
  K1Ref,
  OwnerRole,
  RoundingMode,
  ScheduleK1,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  centsFromBigInt,
  compareUtf16CodeUnits,
  getRuleset,
  maxDollars,
  minDollars,
  roundCentsToDollars,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE } from '../engine/rounding.js';

/** Raw K-1 IRC § 1231 item routed to Form 4797 Part I. */
export interface K1Sec1231Item {
  readonly k1_ref: K1Ref;
  readonly isPassiveActivityInd: boolean;
  readonly netSec1231GainCents: Cents;
}

/** Raw K-1 IRC § 179 deduction item routed to Form 4562 Part I. */
export interface K1Sec179Item {
  readonly k1_ref: K1Ref;
  readonly section179DeductionCents: Cents;
}

/** Raw K-1 foreign tax item routed to Form 1116. */
export interface K1ForeignTaxItem {
  readonly k1_ref: K1Ref;
  readonly foreignTaxBasket: K1ForeignTaxBasket;
  readonly foreignCountryCd: string;
  readonly foreignGrossIncomeCents: Cents;
  readonly foreignTaxesPaidCents: Cents;
}

/** Extracted Schedule K-1 fan-out values in exact integer cents & whole dollars. */
export interface ExtractedScheduleK1FanOut {
  readonly interestIncomeCents: Cents;
  readonly taxExemptInterestCents: Cents;
  readonly ordinaryDividendsCents: Cents;
  readonly qualifiedDividendsCents: Cents;
  readonly royaltiesCents: Cents;
  readonly netShortTermCapitalGainCents: Cents;
  readonly netLongTermCapitalGainCents: Cents;
  readonly collectibles28PctGainCents: Cents;
  readonly unrecapturedSec1250GainCents: Cents;
  readonly sec1231Items: readonly K1Sec1231Item[];
  readonly sec179Items: readonly K1Sec179Item[];
  readonly cashCharitableContributionsCents: Cents;
  readonly nonCashCharitableContributionsCents: Cents;
  readonly investmentInterestExpenseCents: Cents;
  readonly seEarningsByOwnerCents: Readonly<Record<OwnerRole, Cents>>;
  readonly seEarningsByOwner: Readonly<Record<OwnerRole, WholeDollars>>;
  readonly amtAdjustmentCents: Cents;
  readonly privateActivityBondInterestCents: Cents;
  readonly foreignTaxItems: readonly K1ForeignTaxItem[];
  readonly foreignTaxesByBasket: Readonly<Partial<Record<K1ForeignTaxBasket, Cents>>>;
  readonly nonPassiveActiveK1IncomeBeforeSec179Dollars: WholeDollars;
  readonly summary: ComputedScheduleK1FanOutTier6;
}

/** Ongoing non-PTP passive K-1 entry fed into Form 8582. */
export interface PassiveK1Form8582Item {
  readonly k1_ref: K1Ref;
  readonly isActiveRental: boolean;
  readonly afterLayer2NetDollars: WholeDollars;
  readonly priorPassiveSuspendedLossDollars: WholeDollars;
}

/** Intermediate per-entity result after Layers 1 (basis / Form 7203) and 2 (§ 465 at-risk). */
export interface K1EntityLayer12State {
  readonly raw: ScheduleK1;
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
  readonly afterLayer2NetDollars: WholeDollars;
  readonly priorPassiveSuspendedLossDollars: WholeDollars;
  readonly isPooledInForm8582: boolean;
  readonly isActiveRentalFor8582: boolean;
  readonly ptpAllowedNetDollars: WholeDollars;
  readonly ptpSuspendedCarryforwardOutDollars: WholeDollars;
  readonly nonPassiveAllowedNetDollars: WholeDollars;
  readonly formerPassivePriorAbsorbedDollars: WholeDollars;
  readonly leftoverPriorPassiveFor8582Dollars: WholeDollars;
  readonly estate1041PortfolioNetDollars: WholeDollars;
  readonly royaltiesDollars: WholeDollars;
}

/** Intermediate Schedule K-1 state between Pass 1 Layers 1–2 and Form 8582 Layer 3. */
export interface ScheduleK1Layers1And2Result {
  readonly hasEntities: boolean;
  readonly entities: readonly K1EntityLayer12State[];
  readonly passiveK1ItemsForForm8582: readonly PassiveK1Form8582Item[];
  readonly ptpAllowedNetTotalDollars: WholeDollars;
  readonly nonPassiveK1NetTotalDollars: WholeDollars;
  readonly formerPassivePriorAbsorbedTotalDollars: WholeDollars;
  readonly leftoverPriorPassiveFor8582Dollars: WholeDollars;
  readonly k1RoyaltiesTotalDollars: WholeDollars;
  readonly estate1041PortfolioNetTotalDollars: WholeDollars;
  readonly fanOut: ExtractedScheduleK1FanOut;
}

/** Minimal Form 8582 allocation interface consumed by `finalizeScheduleK1WithPal`. */
export interface Form8582K1PalAllocation {
  readonly passiveK1AllowedLossByRef: Readonly<Record<string, WholeDollars>>;
}

function sortK1s(k1s: readonly ScheduleK1[] | undefined): ScheduleK1[] {
  return [...(k1s ?? [])].sort((a, b) => compareUtf16CodeUnits(a.k1_ref, b.k1_ref));
}

function toDollarsSigned(c: Cents): WholeDollars {
  return roundCentsToDollars(c);
}

/**
 * Extracts all Schedule K-1 fan-out amounts in deterministic `k1_ref` order for
 * Schedule B/1040 Lines 2a–3b, Schedule D, Form 4797, Form 4562, Schedule A,
 * Schedule SE, Form 6251, and Form 1116.
 */
export function extractScheduleK1FanOut(
  input: TaxIRReturnInput,
  _ruleset?: TaxYearRuleset,
  _roundingMode: RoundingMode = DEFAULT_ROUNDING_MODE
): ExtractedScheduleK1FanOut {
  const sorted = sortK1s(input.income.scheduleK1);

  let interestBig = 0n;
  let taxExemptBig = 0n;
  let ordDivBig = 0n;
  let qualDivBig = 0n;
  let royaltiesBig = 0n;
  let stGainBig = 0n;
  let ltGainBig = 0n;
  let col28Big = 0n;
  let sec1250Big = 0n;
  let sec1231TotalBig = 0n;
  let sec179TotalBig = 0n;
  let cashCharBig = 0n;
  let nonCashCharBig = 0n;
  let invIntBig = 0n;
  let tpSeBig = 0n;
  let spSeBig = 0n;
  let amtAdjBig = 0n;
  let pabBig = 0n;
  let foreignTaxTotalBig = 0n;
  let activeIncomeBefore179Big = 0n;

  const sec1231Items: K1Sec1231Item[] = [];
  const sec179Items: K1Sec179Item[] = [];
  const foreignTaxItems: K1ForeignTaxItem[] = [];
  const foreignByBasketBig = new Map<K1ForeignTaxBasket, bigint>();

  for (const k1 of sorted) {
    interestBig += BigInt(k1.interestIncomeCents);
    taxExemptBig += BigInt(k1.taxExemptInterestCents);
    ordDivBig += BigInt(k1.ordinaryDividendsCents);
    qualDivBig += BigInt(k1.qualifiedDividendsCents);
    royaltiesBig += BigInt(k1.royaltiesCents);
    stGainBig += BigInt(k1.netShortTermCapitalGainCents);
    ltGainBig += BigInt(k1.netLongTermCapitalGainCents);
    col28Big += BigInt(k1.collectibles28PctGainCents);
    sec1250Big += BigInt(k1.unrecapturedSec1250GainCents);
    cashCharBig += BigInt(k1.cashCharitableContributionsCents);
    nonCashCharBig += BigInt(k1.nonCashCharitableContributionsCents);
    invIntBig += BigInt(k1.investmentInterestExpenseCents);
    amtAdjBig += BigInt(k1.amtAdjustmentCents);
    pabBig += BigInt(k1.privateActivityBondInterestCents);

    if (k1.netSec1231GainCents !== 0) {
      sec1231TotalBig += BigInt(k1.netSec1231GainCents);
      sec1231Items.push({
        k1_ref: k1.k1_ref,
        isPassiveActivityInd: k1.isPassiveActivityInd,
        netSec1231GainCents: k1.netSec1231GainCents,
      });
    }

    if (k1.section179DeductionCents > 0) {
      sec179TotalBig += BigInt(k1.section179DeductionCents);
      sec179Items.push({
        k1_ref: k1.k1_ref,
        section179DeductionCents: k1.section179DeductionCents,
      });
    }

    // SE Box 14A less UPE for active 1065 general partners / active LLC members when Box 14A > 0
    let seCentsBig = BigInt(k1.selfEmploymentEarningsBox14ACents);
    if (
      k1.entityType === 'PARTNERSHIP_1065' &&
      k1.isGeneralPartnerOrActiveLlcMemberInd &&
      k1.selfEmploymentEarningsBox14ACents > 0 &&
      k1.unreimbursedPartnershipExpensesCents > 0
    ) {
      const upeBig = BigInt(k1.unreimbursedPartnershipExpensesCents);
      seCentsBig = seCentsBig > upeBig ? seCentsBig - upeBig : 0n;
    }
    if (k1.owner === 'SPOUSE') {
      spSeBig += seCentsBig;
    } else {
      tpSeBig += seCentsBig;
    }

    if (k1.foreignTaxesPaidCents > 0) {
      foreignTaxTotalBig += BigInt(k1.foreignTaxesPaidCents);
      const prev = foreignByBasketBig.get(k1.foreignTaxBasket) ?? 0n;
      foreignByBasketBig.set(k1.foreignTaxBasket, prev + BigInt(k1.foreignTaxesPaidCents));
      foreignTaxItems.push({
        k1_ref: k1.k1_ref,
        foreignTaxBasket: k1.foreignTaxBasket,
        foreignCountryCd: (k1.foreignCountryCd ?? 'OC').toUpperCase(),
        foreignGrossIncomeCents: k1.foreignGrossIncomeCents,
        foreignTaxesPaidCents: k1.foreignTaxesPaidCents,
      });
    }

    if (k1.entityType !== 'ESTATE_TRUST_1041') {
      const gpBig =
        BigInt(k1.guaranteedPaymentsServicesCents) + BigInt(k1.guaranteedPaymentsCapitalCents);
      activeIncomeBefore179Big += gpBig;
      if (!k1.isPassiveActivityInd && k1.ordinaryBusinessIncomeCents > 0) {
        activeIncomeBefore179Big += BigInt(k1.ordinaryBusinessIncomeCents);
      }
    }
  }

  const foreignTaxesByBasket: Partial<Record<K1ForeignTaxBasket, Cents>> = {};
  for (const [basket, val] of foreignByBasketBig.entries()) {
    foreignTaxesByBasket[basket] = centsFromBigInt(val);
  }

  const interestIncomeCents = centsFromBigInt(interestBig);
  const taxExemptInterestCents = centsFromBigInt(taxExemptBig);
  const ordinaryDividendsCents = centsFromBigInt(ordDivBig);
  const qualifiedDividendsCents = centsFromBigInt(qualDivBig);
  const royaltiesCents = centsFromBigInt(royaltiesBig);
  const netShortTermCapitalGainCents = centsFromBigInt(stGainBig);
  const netLongTermCapitalGainCents = centsFromBigInt(ltGainBig);
  const collectibles28PctGainCents = centsFromBigInt(col28Big);
  const unrecapturedSec1250GainCents = centsFromBigInt(sec1250Big);
  const cashCharitableContributionsCents = centsFromBigInt(cashCharBig);
  const nonCashCharitableContributionsCents = centsFromBigInt(nonCashCharBig);
  const investmentInterestExpenseCents = centsFromBigInt(invIntBig);
  const amtAdjustmentCents = centsFromBigInt(amtAdjBig);
  const privateActivityBondInterestCents = centsFromBigInt(pabBig);

  const seEarningsByOwnerCents: Readonly<Record<OwnerRole, Cents>> = Object.freeze({
    TAXPAYER: centsFromBigInt(tpSeBig),
    SPOUSE: centsFromBigInt(spSeBig),
  });
  const seEarningsByOwner: Readonly<Record<OwnerRole, WholeDollars>> = Object.freeze({
    TAXPAYER: toDollarsSigned(seEarningsByOwnerCents.TAXPAYER),
    SPOUSE: toDollarsSigned(seEarningsByOwnerCents.SPOUSE),
  });

  const summary: ComputedScheduleK1FanOutTier6 = Object.freeze({
    interestIncomeDollars: roundCentsToDollars(interestIncomeCents),
    taxExemptInterestDollars: roundCentsToDollars(taxExemptInterestCents),
    ordinaryDividendsDollars: roundCentsToDollars(ordinaryDividendsCents),
    qualifiedDividendsDollars: roundCentsToDollars(qualifiedDividendsCents),
    royaltiesDollars: roundCentsToDollars(royaltiesCents),
    netShortTermCapitalGainDollars: toDollarsSigned(netShortTermCapitalGainCents),
    netLongTermCapitalGainDollars: toDollarsSigned(netLongTermCapitalGainCents),
    collectibles28PctGainDollars: roundCentsToDollars(collectibles28PctGainCents),
    unrecapturedSec1250GainDollars: roundCentsToDollars(unrecapturedSec1250GainCents),
    netSec1231GainDollars: toDollarsSigned(centsFromBigInt(sec1231TotalBig)),
    sec179ElectedTotalDollars: roundCentsToDollars(centsFromBigInt(sec179TotalBig)),
    cashCharitableDollars: roundCentsToDollars(cashCharitableContributionsCents),
    nonCashCharitableDollars: roundCentsToDollars(nonCashCharitableContributionsCents),
    investmentInterestExpenseDollars: roundCentsToDollars(investmentInterestExpenseCents),
    seEarningsByOwner,
    amtAdjustmentDollars: toDollarsSigned(amtAdjustmentCents),
    privateActivityBondInterestDollars: roundCentsToDollars(privateActivityBondInterestCents),
    foreignTaxesPaidDollars: roundCentsToDollars(centsFromBigInt(foreignTaxTotalBig)),
    foreignTaxesByBasket: Object.freeze(foreignTaxesByBasket),
  });

  return Object.freeze({
    interestIncomeCents,
    taxExemptInterestCents,
    ordinaryDividendsCents,
    qualifiedDividendsCents,
    royaltiesCents,
    netShortTermCapitalGainCents,
    netLongTermCapitalGainCents,
    collectibles28PctGainCents,
    unrecapturedSec1250GainCents,
    sec1231Items: Object.freeze(sec1231Items),
    sec179Items: Object.freeze(sec179Items),
    cashCharitableContributionsCents,
    nonCashCharitableContributionsCents,
    investmentInterestExpenseCents,
    seEarningsByOwnerCents,
    seEarningsByOwner,
    amtAdjustmentCents,
    privateActivityBondInterestCents,
    foreignTaxItems: Object.freeze(foreignTaxItems),
    foreignTaxesByBasket: Object.freeze(foreignTaxesByBasket),
    nonPassiveActiveK1IncomeBeforeSec179Dollars: roundCentsToDollars(
      centsFromBigInt(activeIncomeBefore179Big)
    ),
    summary,
  });
}

/**
 * Runs Layer 1 (tax basis / Form 7203 stock-then-debt ordering) and Layer 2 (`IRC § 465`
 * at-risk) across all Schedule K-1 entities, staging ongoing passive K-1s for Form 8582
 * and isolating PTPs under `IRC § 469(k)`.
 */
export function computeScheduleK1Layers1And2(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  k1Sec179AllowedByRef: Readonly<Record<string, WholeDollars>> = {},
  precomputedFanOut?: ExtractedScheduleK1FanOut
): ScheduleK1Layers1And2Result {
  const fanOut = precomputedFanOut ?? extractScheduleK1FanOut(input, ruleset);
  const sorted = sortK1s(input.income.scheduleK1);

  if (sorted.length === 0) {
    return Object.freeze({
      hasEntities: false,
      entities: Object.freeze([]),
      passiveK1ItemsForForm8582: Object.freeze([]),
      ptpAllowedNetTotalDollars: ZERO_DOLLARS,
      nonPassiveK1NetTotalDollars: ZERO_DOLLARS,
      formerPassivePriorAbsorbedTotalDollars: ZERO_DOLLARS,
      leftoverPriorPassiveFor8582Dollars: ZERO_DOLLARS,
      k1RoyaltiesTotalDollars: ZERO_DOLLARS,
      estate1041PortfolioNetTotalDollars: ZERO_DOLLARS,
      fanOut,
    });
  }

  const entities: K1EntityLayer12State[] = [];
  const passiveK1ItemsForForm8582: PassiveK1Form8582Item[] = [];
  let ptpAllowedNetTotalDollars = ZERO_DOLLARS;
  let nonPassiveK1NetTotalDollars = ZERO_DOLLARS;
  let formerPassivePriorAbsorbedTotalDollars = ZERO_DOLLARS;
  let leftoverPriorPassiveFor8582Dollars = ZERO_DOLLARS;
  let k1RoyaltiesTotalDollars = ZERO_DOLLARS;
  let estate1041PortfolioNetTotalDollars = ZERO_DOLLARS;

  for (const k1 of sorted) {
    const guaranteedPaymentsTotalDollars =
      k1.entityType === 'ESTATE_TRUST_1041'
        ? ZERO_DOLLARS
        : roundCentsToDollars(
            addCents(k1.guaranteedPaymentsServicesCents, k1.guaranteedPaymentsCapitalCents)
          );
    const sec179AllowedDollars =
      k1.entityType === 'ESTATE_TRUST_1041'
        ? ZERO_DOLLARS
        : (k1Sec179AllowedByRef[k1.k1_ref] ?? ZERO_DOLLARS);
    const royaltiesDollars = roundCentsToDollars(k1.royaltiesCents);
    k1RoyaltiesTotalDollars = addDollars(k1RoyaltiesTotalDollars, royaltiesDollars);

    const currentNetBeforeBasisDollars =
      k1.entityType === 'ESTATE_TRUST_1041'
        ? toDollarsSigned(
            centsFromBigInt(
              BigInt(k1.netRentalRealEstateIncomeCents) +
                BigInt(k1.otherNetRentalIncomeCents) +
                BigInt(k1.otherPortfolioOrOrdinaryIncomeCents)
            )
          )
        : subDollars(
            toDollarsSigned(
              centsFromBigInt(
                BigInt(k1.ordinaryBusinessIncomeCents) +
                  BigInt(k1.netRentalRealEstateIncomeCents) +
                  BigInt(k1.otherNetRentalIncomeCents) -
                  BigInt(k1.unreimbursedPartnershipExpensesCents)
              )
            ),
            sec179AllowedDollars
          );

    const estate1041PortfolioNetDollars =
      k1.entityType === 'ESTATE_TRUST_1041'
        ? toDollarsSigned(k1.otherPortfolioOrOrdinaryIncomeCents)
        : ZERO_DOLLARS;
    estate1041PortfolioNetTotalDollars = addDollars(
      estate1041PortfolioNetTotalDollars,
      estate1041PortfolioNetDollars
    );

    const priorBasisDollars = roundCentsToDollars(k1.priorYearBasisSuspendedLossCents);
    const priorAtRiskDollars = roundCentsToDollars(k1.priorYearAtRiskSuspendedLossCents);
    const priorPassiveDollars = roundCentsToDollars(k1.priorYearPassiveSuspendedLossCents);

    let basisAllowedLossDollars = ZERO_DOLLARS;
    let basisSuspendedCarryforwardOutDollars = ZERO_DOLLARS;
    let form7203Attached = false;
    let form7203EndingStockBasisDollars: WholeDollars | undefined;
    let form7203EndingDebtBasisDollars: WholeDollars | undefined;
    let afterLayer1NetDollars = currentNetBeforeBasisDollars;

    let atRiskAllowedLossDollars = ZERO_DOLLARS;
    let atRiskSuspendedCarryforwardOutDollars = ZERO_DOLLARS;
    let afterLayer2NetDollars = afterLayer1NetDollars;

    if (k1.entityType === 'PARTNERSHIP_1065' || k1.entityType === 'SCORP_1120S') {
      // Layer 1: Basis (Form 7203 stock-first then debt basis for 1120-S; outside basis for 1065)
      const currentLossMag =
        currentNetBeforeBasisDollars < 0
          ? wholeDollarsFromBigInt(-BigInt(currentNetBeforeBasisDollars))
          : ZERO_DOLLARS;
      const availableBasisLossPool = addDollars(currentLossMag, priorBasisDollars);
      const currentPositiveNet = maxDollars(ZERO_DOLLARS, currentNetBeforeBasisDollars);

      if (k1.stockOrOutsideBasisBeforeLossCents !== undefined) {
        const startStockBasis = roundCentsToDollars(k1.stockOrOutsideBasisBeforeLossCents);
        const effectiveStockBasis = addDollars(startStockBasis, currentPositiveNet);
        const debtBasis =
          k1.entityType === 'SCORP_1120S'
            ? roundCentsToDollars(k1.shareholderDebtBasisBeforeLossCents)
            : ZERO_DOLLARS;
        const totalBasis = addDollars(effectiveStockBasis, debtBasis);

        basisAllowedLossDollars = minDollars(availableBasisLossPool, totalBasis);
        basisSuspendedCarryforwardOutDollars = subDollars(
          availableBasisLossPool,
          basisAllowedLossDollars
        );

        if (k1.entityType === 'SCORP_1120S') {
          form7203Attached = true;
          const stockUsed = minDollars(basisAllowedLossDollars, effectiveStockBasis);
          const debtUsed = subDollars(basisAllowedLossDollars, stockUsed);
          form7203EndingStockBasisDollars = subDollars(effectiveStockBasis, stockUsed);
          form7203EndingDebtBasisDollars = subDollars(debtBasis, debtUsed);
        }
      } else {
        basisAllowedLossDollars = availableBasisLossPool;
        basisSuspendedCarryforwardOutDollars = ZERO_DOLLARS;
      }
      afterLayer1NetDollars = subDollars(currentPositiveNet, basisAllowedLossDollars);

      // Layer 2: At-Risk (§ 465)
      const l1LossMag =
        afterLayer1NetDollars < 0
          ? wholeDollarsFromBigInt(-BigInt(afterLayer1NetDollars))
          : ZERO_DOLLARS;
      const availableAtRiskPool = addDollars(l1LossMag, priorAtRiskDollars);
      const l1PositiveNet = maxDollars(ZERO_DOLLARS, afterLayer1NetDollars);

      if (k1.atRiskAmountBeforeLossCents !== undefined) {
        const startAtRisk = roundCentsToDollars(k1.atRiskAmountBeforeLossCents);
        const effectiveAtRisk = addDollars(startAtRisk, l1PositiveNet);
        atRiskAllowedLossDollars = minDollars(availableAtRiskPool, effectiveAtRisk);
        atRiskSuspendedCarryforwardOutDollars = subDollars(
          availableAtRiskPool,
          atRiskAllowedLossDollars
        );
      } else {
        atRiskAllowedLossDollars = availableAtRiskPool;
        atRiskSuspendedCarryforwardOutDollars = ZERO_DOLLARS;
      }
      afterLayer2NetDollars = subDollars(l1PositiveNet, atRiskAllowedLossDollars);
    }

    // Layer 3 staging: PTP isolation (§ 469(k)), final K-1 release (§ 469(g)), or Form 8582 pooling
    let isPooledInForm8582 = false;
    let isActiveRentalFor8582 = false;
    let ptpAllowedNetDollars = ZERO_DOLLARS;
    let ptpSuspendedCarryforwardOutDollars = ZERO_DOLLARS;
    let nonPassiveAllowedNetDollars = guaranteedPaymentsTotalDollars;
    let formerPassivePriorAbsorbedDollars = ZERO_DOLLARS;
    let entityLeftoverPriorFor8582Dollars = ZERO_DOLLARS;

    if (k1.isPubliclyTradedPartnershipInd) {
      if (k1.isFinalK1Ind) {
        ptpAllowedNetDollars = subDollars(afterLayer2NetDollars, priorPassiveDollars);
        ptpSuspendedCarryforwardOutDollars = ZERO_DOLLARS;
      } else if (afterLayer2NetDollars > 0) {
        const absorbed = minDollars(afterLayer2NetDollars, priorPassiveDollars);
        ptpAllowedNetDollars = subDollars(afterLayer2NetDollars, absorbed);
        ptpSuspendedCarryforwardOutDollars = subDollars(priorPassiveDollars, absorbed);
      } else {
        const ptpLossMag =
          afterLayer2NetDollars < 0
            ? wholeDollarsFromBigInt(-BigInt(afterLayer2NetDollars))
            : ZERO_DOLLARS;
        ptpAllowedNetDollars = ZERO_DOLLARS;
        ptpSuspendedCarryforwardOutDollars = addDollars(ptpLossMag, priorPassiveDollars);
      }
      ptpAllowedNetTotalDollars = addDollars(ptpAllowedNetTotalDollars, ptpAllowedNetDollars);
    } else if (!k1.isPassiveActivityInd) {
      let effectiveNet = afterLayer2NetDollars;
      if (effectiveNet > 0 && priorPassiveDollars > 0) {
        formerPassivePriorAbsorbedDollars = minDollars(effectiveNet, priorPassiveDollars);
        effectiveNet = subDollars(effectiveNet, formerPassivePriorAbsorbedDollars);
        entityLeftoverPriorFor8582Dollars = subDollars(
          priorPassiveDollars,
          formerPassivePriorAbsorbedDollars
        );
      } else if (priorPassiveDollars > 0) {
        entityLeftoverPriorFor8582Dollars = priorPassiveDollars;
      }
      nonPassiveAllowedNetDollars = addDollars(nonPassiveAllowedNetDollars, effectiveNet);
      formerPassivePriorAbsorbedTotalDollars = addDollars(
        formerPassivePriorAbsorbedTotalDollars,
        formerPassivePriorAbsorbedDollars
      );
      leftoverPriorPassiveFor8582Dollars = addDollars(
        leftoverPriorPassiveFor8582Dollars,
        entityLeftoverPriorFor8582Dollars
      );
    } else if (k1.isFinalK1Ind) {
      // Complete disposition of passive interest releases all suspended passive losses (IRC § 469(g))
      const releasedNet = subDollars(afterLayer2NetDollars, priorPassiveDollars);
      nonPassiveAllowedNetDollars = addDollars(nonPassiveAllowedNetDollars, releasedNet);
    } else {
      isPooledInForm8582 = true;
      isActiveRentalFor8582 =
        k1.isActiveParticipationRentalInd &&
        k1.entityType !== 'ESTATE_TRUST_1041' &&
        k1.netRentalRealEstateIncomeCents !== 0;
      passiveK1ItemsForForm8582.push({
        k1_ref: k1.k1_ref,
        isActiveRental: isActiveRentalFor8582,
        afterLayer2NetDollars,
        priorPassiveSuspendedLossDollars: priorPassiveDollars,
      });
    }

    nonPassiveK1NetTotalDollars = addDollars(
      nonPassiveK1NetTotalDollars,
      nonPassiveAllowedNetDollars
    );

    entities.push({
      raw: k1,
      k1_ref: k1.k1_ref,
      owner: k1.owner,
      entityType: k1.entityType,
      isPassiveActivityInd: k1.isPassiveActivityInd,
      isPubliclyTradedPartnershipInd: k1.isPubliclyTradedPartnershipInd,
      isFinalK1Ind: k1.isFinalK1Ind,
      isSstbInd: k1.isSstbInd,
      guaranteedPaymentsTotalDollars,
      sec179AllowedDollars,
      currentNetBeforeBasisDollars,
      basisAllowedLossDollars,
      basisSuspendedCarryforwardOutDollars,
      form7203Attached,
      ...(form7203EndingStockBasisDollars !== undefined ? { form7203EndingStockBasisDollars } : {}),
      ...(form7203EndingDebtBasisDollars !== undefined ? { form7203EndingDebtBasisDollars } : {}),
      atRiskAllowedLossDollars,
      atRiskSuspendedCarryforwardOutDollars,
      afterLayer2NetDollars,
      priorPassiveSuspendedLossDollars: priorPassiveDollars,
      isPooledInForm8582,
      isActiveRentalFor8582,
      ptpAllowedNetDollars,
      ptpSuspendedCarryforwardOutDollars,
      nonPassiveAllowedNetDollars,
      formerPassivePriorAbsorbedDollars,
      leftoverPriorPassiveFor8582Dollars: entityLeftoverPriorFor8582Dollars,
      estate1041PortfolioNetDollars,
      royaltiesDollars,
    });
  }

  return Object.freeze({
    hasEntities: true,
    entities: Object.freeze(entities),
    passiveK1ItemsForForm8582: Object.freeze(passiveK1ItemsForForm8582),
    ptpAllowedNetTotalDollars,
    nonPassiveK1NetTotalDollars,
    formerPassivePriorAbsorbedTotalDollars,
    leftoverPriorPassiveFor8582Dollars,
    k1RoyaltiesTotalDollars,
    estate1041PortfolioNetTotalDollars,
    fanOut,
  });
}

/**
 * Finalizes per-entity Schedule K-1 results using Form 8582 Layer 3 PAL allocations,
 * producing Schedule E Part II / III subtotals, NIIT passive totals, and QBI inputs.
 */
export function finalizeScheduleK1WithPal(
  layers1And2: ScheduleK1Layers1And2Result,
  form8582Allocation: Form8582K1PalAllocation,
  ruleset: TaxYearRuleset,
  record?: AuditTraceRecorder
): ComputedScheduleK1Tier6 {
  if (!layers1And2.hasEntities) {
    return Object.freeze({
      isAttached: false,
      entities: Object.freeze([]),
      partIIPartnershipsSCorpsNetDollars: ZERO_DOLLARS,
      partIIIEstatesTrustsNetDollars: ZERO_DOLLARS,
      totalScheduleEK1NetDollars: ZERO_DOLLARS,
      totalRoyaltiesDollars: ZERO_DOLLARS,
      totalNiitPassiveNetDollars: ZERO_DOLLARS,
      totalForm7203Attached: 0,
      totalBasisSuspendedLossCarryforwardOutDollars: ZERO_DOLLARS,
      totalAtRiskSuspendedLossCarryforwardOutDollars: ZERO_DOLLARS,
      totalPalSuspendedLossCarryforwardOutDollars: ZERO_DOLLARS,
      totalPtpSuspendedLossCarryforwardOutDollars: ZERO_DOLLARS,
      fanOut: layers1And2.fanOut.summary,
    });
  }

  const finalEntities: ComputedScheduleK1EntityTier6[] = [];
  let partIIPartnershipsSCorpsNetDollars = ZERO_DOLLARS;
  let partIIIEstatesTrustsNetDollars = ZERO_DOLLARS;
  let totalNiitPassiveNetDollars = ZERO_DOLLARS;
  let totalForm7203Attached = 0;
  let totalBasisSuspendedLossCarryforwardOutDollars = ZERO_DOLLARS;
  let totalAtRiskSuspendedLossCarryforwardOutDollars = ZERO_DOLLARS;
  let totalPalSuspendedLossCarryforwardOutDollars = ZERO_DOLLARS;
  let totalPtpSuspendedLossCarryforwardOutDollars = ZERO_DOLLARS;

  for (const e of layers1And2.entities) {
    let palAllowedNetToScheduleEDollars = ZERO_DOLLARS;
    let palSuspendedCarryforwardOutDollars = ZERO_DOLLARS;

    if (e.isPubliclyTradedPartnershipInd) {
      palAllowedNetToScheduleEDollars = e.ptpAllowedNetDollars;
    } else if (e.isPooledInForm8582) {
      const lossMag =
        e.afterLayer2NetDollars < 0
          ? wholeDollarsFromBigInt(-BigInt(e.afterLayer2NetDollars))
          : ZERO_DOLLARS;
      const lossPool = addDollars(lossMag, e.priorPassiveSuspendedLossDollars);
      const allowedLoss = minDollars(
        lossPool,
        form8582Allocation.passiveK1AllowedLossByRef[e.k1_ref] ?? ZERO_DOLLARS
      );
      palSuspendedCarryforwardOutDollars = subDollars(lossPool, allowedLoss);
      palAllowedNetToScheduleEDollars = subDollars(
        maxDollars(ZERO_DOLLARS, e.afterLayer2NetDollars),
        allowedLoss
      );
    } else {
      // Non-passive or final passive disposition already netted into nonPassiveAllowedNetDollars
      palAllowedNetToScheduleEDollars = subDollars(
        e.nonPassiveAllowedNetDollars,
        e.guaranteedPaymentsTotalDollars
      );
    }

    const scheduleEPartIIOrIIINetDollars = e.isPooledInForm8582
      ? addDollars(e.guaranteedPaymentsTotalDollars, palAllowedNetToScheduleEDollars)
      : e.isPubliclyTradedPartnershipInd
        ? addDollars(e.guaranteedPaymentsTotalDollars, e.ptpAllowedNetDollars)
        : e.nonPassiveAllowedNetDollars;

    // NIIT (Form 8960): include passive K-1 net, PTP net, royalties, and 1041 portfolio;
    // strictly exclude active non-PTP business income & guaranteed payments.
    let niitPassiveNetDollars = e.royaltiesDollars;
    if (e.entityType === 'ESTATE_TRUST_1041') {
      niitPassiveNetDollars = addDollars(
        niitPassiveNetDollars,
        e.isPassiveActivityInd ? palAllowedNetToScheduleEDollars : e.estate1041PortfolioNetDollars
      );
    } else if (e.isPubliclyTradedPartnershipInd) {
      niitPassiveNetDollars = addDollars(niitPassiveNetDollars, e.ptpAllowedNetDollars);
    } else if (e.isPassiveActivityInd) {
      niitPassiveNetDollars = addDollars(niitPassiveNetDollars, palAllowedNetToScheduleEDollars);
    }

    // QBI eligibility after Layers 1–3 (guaranteed payments are never QBI)
    const allowedNonGpBusinessDollars = subDollars(
      scheduleEPartIIOrIIINetDollars,
      e.guaranteedPaymentsTotalDollars
    );
    let qbiEligibleIncomeDollars = ZERO_DOLLARS;
    let qbiPtpAllowedDollars = ZERO_DOLLARS;
    const rawQbiCents = e.raw.qbiQualifiedIncomeCents;

    if (e.isPubliclyTradedPartnershipInd) {
      const explicitPtp = roundCentsToDollars(e.raw.qbiPtpIncomeCents);
      if (e.raw.qbiPtpIncomeCents !== 0) {
        qbiPtpAllowedDollars =
          explicitPtp < 0
            ? maxDollars(explicitPtp, minDollars(ZERO_DOLLARS, allowedNonGpBusinessDollars))
            : explicitPtp;
      } else {
        qbiPtpAllowedDollars = allowedNonGpBusinessDollars;
      }
    } else if (e.entityType !== 'ESTATE_TRUST_1041') {
      if (rawQbiCents !== undefined) {
        const explicitQbi = toDollarsSigned(rawQbiCents);
        qbiEligibleIncomeDollars =
          explicitQbi < 0
            ? maxDollars(explicitQbi, minDollars(ZERO_DOLLARS, allowedNonGpBusinessDollars))
            : explicitQbi;
      } else {
        qbiEligibleIncomeDollars = allowedNonGpBusinessDollars;
      }
    }

    if (e.entityType === 'ESTATE_TRUST_1041') {
      partIIIEstatesTrustsNetDollars = addDollars(
        partIIIEstatesTrustsNetDollars,
        scheduleEPartIIOrIIINetDollars
      );
    } else {
      partIIPartnershipsSCorpsNetDollars = addDollars(
        partIIPartnershipsSCorpsNetDollars,
        scheduleEPartIIOrIIINetDollars
      );
    }
    totalNiitPassiveNetDollars = addDollars(totalNiitPassiveNetDollars, niitPassiveNetDollars);
    if (e.form7203Attached) {
      totalForm7203Attached += 1;
    }
    totalBasisSuspendedLossCarryforwardOutDollars = addDollars(
      totalBasisSuspendedLossCarryforwardOutDollars,
      e.basisSuspendedCarryforwardOutDollars
    );
    totalAtRiskSuspendedLossCarryforwardOutDollars = addDollars(
      totalAtRiskSuspendedLossCarryforwardOutDollars,
      e.atRiskSuspendedCarryforwardOutDollars
    );
    totalPalSuspendedLossCarryforwardOutDollars = addDollars(
      totalPalSuspendedLossCarryforwardOutDollars,
      palSuspendedCarryforwardOutDollars
    );
    totalPtpSuspendedLossCarryforwardOutDollars = addDollars(
      totalPtpSuspendedLossCarryforwardOutDollars,
      e.ptpSuspendedCarryforwardOutDollars
    );

    finalEntities.push(
      Object.freeze({
        k1_ref: e.k1_ref,
        owner: e.owner,
        entityType: e.entityType,
        isPassiveActivityInd: e.isPassiveActivityInd,
        isPubliclyTradedPartnershipInd: e.isPubliclyTradedPartnershipInd,
        isFinalK1Ind: e.isFinalK1Ind,
        isSstbInd: e.isSstbInd,
        guaranteedPaymentsTotalDollars: e.guaranteedPaymentsTotalDollars,
        sec179AllowedDollars: e.sec179AllowedDollars,
        currentNetBeforeBasisDollars: e.currentNetBeforeBasisDollars,
        basisAllowedLossDollars: e.basisAllowedLossDollars,
        basisSuspendedCarryforwardOutDollars: e.basisSuspendedCarryforwardOutDollars,
        form7203Attached: e.form7203Attached,
        ...(e.form7203EndingStockBasisDollars !== undefined
          ? { form7203EndingStockBasisDollars: e.form7203EndingStockBasisDollars }
          : {}),
        ...(e.form7203EndingDebtBasisDollars !== undefined
          ? { form7203EndingDebtBasisDollars: e.form7203EndingDebtBasisDollars }
          : {}),
        atRiskAllowedLossDollars: e.atRiskAllowedLossDollars,
        atRiskSuspendedCarryforwardOutDollars: e.atRiskSuspendedCarryforwardOutDollars,
        palAllowedNetToScheduleEDollars,
        palSuspendedCarryforwardOutDollars,
        ptpSuspendedCarryforwardOutDollars: e.ptpSuspendedCarryforwardOutDollars,
        scheduleEPartIIOrIIINetDollars,
        niitPassiveNetDollars,
        qbiEligibleIncomeDollars,
        qbiW2WagesDollars: roundCentsToDollars(e.raw.qbiW2WagesCents),
        qbiUbiaQualifiedPropertyDollars: roundCentsToDollars(e.raw.qbiUbiaQualifiedPropertyCents),
        qbiSec199AReitDividendsDollars: roundCentsToDollars(e.raw.qbiSec199AReitDividendsCents),
        qbiPtpAllowedDollars,
      })
    );
  }

  const totalScheduleEK1NetDollars = addDollars(
    partIIPartnershipsSCorpsNetDollars,
    partIIIEstatesTrustsNetDollars
  );

  if (record !== undefined) {
    const k1Auth = ruleset.capabilityManifest.forms.SCH_K1.authority;
    record(
      createDollarLineTrace({
        lineId: 'schK1.totalScheduleE',
        outputDollars: totalScheduleEK1NetDollars,
        inputs: ['income.scheduleK1[*]'],
        formulaId: 'sch_k1_4_layer_stack_to_sch_e',
        authorityRef: withAuthorityLine(k1Auth, 'Schedule E Parts II–III'),
      })
    );
  }

  return Object.freeze({
    isAttached: true,
    entities: Object.freeze(finalEntities),
    partIIPartnershipsSCorpsNetDollars,
    partIIIEstatesTrustsNetDollars,
    totalScheduleEK1NetDollars,
    totalRoyaltiesDollars: layers1And2.k1RoyaltiesTotalDollars,
    totalNiitPassiveNetDollars,
    totalForm7203Attached,
    totalBasisSuspendedLossCarryforwardOutDollars,
    totalAtRiskSuspendedLossCarryforwardOutDollars,
    totalPalSuspendedLossCarryforwardOutDollars,
    totalPtpSuspendedLossCarryforwardOutDollars,
    fanOut: layers1And2.fanOut.summary,
  });
}
