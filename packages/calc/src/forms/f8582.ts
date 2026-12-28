import type {
  Cents,
  ComputedForm8582Tier2,
  ComputedScheduleETier2,
  RoundingMode,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addDollars,
  centsFromBigInt,
  dollarsToCents,
  getRuleset,
  maxDollars,
  minCents,
  minDollars,
  multiplyCentsByRateBps,
  roundCentsToDollars,
  subCents,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import {
  createDollarLineTrace,
  createRoundedLineTrace,
  withAuthorityLine,
} from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE } from '../engine/rounding.js';
import { computePass1Baseline, type ComputedPass1Baseline } from './pass1-baseline.js';
import {
  computeScheduleETier2,
  type ScheduleEPropertyDetailTier2,
  type ScheduleETier2Result,
} from './sch-e.js';
import type { ScheduleK1Layers1And2Result } from './sch-k1.js';

/** Configuration overrides for standalone or Pass-1 Form 8582 computation. */
export interface Form8582Tier2Options {
  /**
   * Form 8582 Part II Modified Adjusted Gross Income (MAGI) in whole dollars, figured
   * WITHOUT subtracting passive activity losses or IRC § 469(c)(7) real estate pro losses.
   */
  readonly modifiedAgiForPalDollars?: WholeDollars;
  /** Exact integer-cent MAGI override when sub-dollar Form 8582 phaseout precision is supplied. */
  readonly modifiedAgiForPalCents?: Cents;
  /** Optional precomputed Pass 1 baseline to avoid redundant recomputation inside `f1040.ts` / `f8960.ts`. */
  readonly pass1Baseline?: ComputedPass1Baseline;
  /** Optional precomputed Schedule K-1 Layers 1–2 state for Layer 3 PAL pooling. */
  readonly k1Layers1And2?: ScheduleK1Layers1And2Result;
  readonly roundingMode?: RoundingMode;
}

/** Complete Form 8582 PAL limitation output including phased allowance & classification detail. */
export interface Form8582Tier2Result extends ComputedForm8582Tier2 {
  readonly summary: ComputedForm8582Tier2;
  readonly modifiedAgiForPalCents: Cents;
  readonly statutorySpecialAllowanceCapDollars: WholeDollars;
  readonly phaseoutReductionCents: Cents;
  readonly phaseoutReductionDollars: WholeDollars;
  readonly specialAllowanceMaxCents: Cents;
  readonly qualifiesAsRealEstatePro: boolean;
  readonly activelyParticipatesInRental: boolean;
  readonly mfsLivedApartAllYearInd: boolean;
  readonly totalPriorYearUnallowedPassiveLossDollars: WholeDollars;
  readonly nonPassiveScheduleENetDollars: WholeDollars;
  readonly passiveScheduleENetBeforePalDollars: WholeDollars;
  readonly reProNonPassiveNetDollars: WholeDollars;
  readonly netPassiveRentalAndRoyaltiesForNiitDollars: WholeDollars;
  readonly passiveK1AllowedLossByRef: Readonly<Record<string, WholeDollars>>;
}

function isScheduleETier2Result(
  value: ScheduleETier2Result | ComputedScheduleETier2 | undefined
): value is ScheduleETier2Result {
  return value !== undefined && 'propertyDetails' in value;
}

/**
 * Computes Form 8582 Passive Activity Loss Limitations (Tier 2) for Schedule E rental real estate:
 * - Enforces `$25,000` active-participation allowance phased out 50% between `$100,000` and `$150,000` MAGI
 *   (`$12,500` / `$50,000–$75,000` for MFS lived apart all year; `$0` for MFS lived together) in exact integer cents.
 * - Computes Form 8582 Line 7 MAGI without subtracting passive rental losses or IRC § 469(c)(7) RE Pro losses.
 * - Absorbs prior-year unallowed passive loss carryforwards against passive / former-passive income and
 *   special allowance, tracking suspended carryforward out and final Schedule 1 Line 5 flow.
 */
export function computeForm8582Tier2(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  scheduleE?: ScheduleETier2Result | ComputedScheduleETier2,
  options?: Form8582Tier2Options,
  record?: AuditTraceRecorder
): Form8582Tier2Result {
  const roundingMode = options?.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const resolvedSchE: ScheduleETier2Result = isScheduleETier2Result(scheduleE)
    ? scheduleE
    : computeScheduleETier2(input, ruleset);

  const passiveRules = ruleset.passiveRental;
  const f8582Auth = ruleset.capabilityManifest.forms.F8582.authority;
  const filingStatus = input.header.filingStatus;
  const mfsLivedApartAllYearInd = Boolean(
    input.header.mfsLivedApartAllYearInd ?? input.passiveActivity?.mfsLivedApartAllYearInd
  );

  // Partition Schedule E properties into passive active-rental (Lines 1a-1c), passive other (Lines 3a-3c),
  // and non-passive (ROYALTIES, RE Pro under IRC § 469(c)(7), positive SELF_RENTAL under Reg. § 1.469-2(f)(6)).
  let line1aIncome = ZERO_DOLLARS;
  let line1bLossMag = ZERO_DOLLARS;
  let line1cPriorLossMag = ZERO_DOLLARS;

  let line3aIncome = ZERO_DOLLARS;
  let line3bLossMag = ZERO_DOLLARS;
  let line3cPriorLossMag = ZERO_DOLLARS;

  let hasActivePassiveRental = false;
  let nonPassivePortfolioOrSelfRentalNet = ZERO_DOLLARS;
  let reProNonPassiveNet = ZERO_DOLLARS;
  let formerPassivePriorLossAbsorbed = ZERO_DOLLARS;
  let sumPropertyPriorLoss = ZERO_DOLLARS;

  const propDetails: readonly ScheduleEPropertyDetailTier2[] = resolvedSchE.propertyDetails;

  for (const prop of propDetails) {
    const net = prop.netIncomeOrLossBeforePalDollars;
    const propPrior = prop.priorYearUnallowedLossDollars;
    sumPropertyPriorLoss = addDollars(sumPropertyPriorLoss, propPrior);

    if (prop.isDeMinimis15DayExcluded) {
      // Excluded under IRC § 280A(g); preserve any unapplied prior-year passive carryforward.
      if (propPrior > 0) {
        if (prop.activeParticipationInd) {
          line1cPriorLossMag = addDollars(line1cPriorLossMag, propPrior);
        } else {
          line3cPriorLossMag = addDollars(line3cPriorLossMag, propPrior);
        }
      }
      continue;
    }

    if (prop.propertyType === 'ROYALTIES') {
      nonPassivePortfolioOrSelfRentalNet = addDollars(nonPassivePortfolioOrSelfRentalNet, net);
      if (propPrior > 0) {
        line3cPriorLossMag = addDollars(line3cPriorLossMag, propPrior);
      }
      continue;
    }

    if (prop.realEstateProfessionalInd) {
      // IRC § 469(c)(7) non-passive rental; IRC § 469(f)(1)(A) absorbs former-passive prior loss against positive net.
      let effectiveNet = net;
      if (effectiveNet > 0 && propPrior > 0) {
        const absorbed = minDollars(effectiveNet, propPrior);
        formerPassivePriorLossAbsorbed = addDollars(formerPassivePriorLossAbsorbed, absorbed);
        effectiveNet = subDollars(effectiveNet, absorbed);
        const leftoverPrior = subDollars(propPrior, absorbed);
        if (leftoverPrior > 0) {
          line3cPriorLossMag = addDollars(line3cPriorLossMag, leftoverPrior);
        }
      } else if (propPrior > 0) {
        line3cPriorLossMag = addDollars(line3cPriorLossMag, propPrior);
      }
      reProNonPassiveNet = addDollars(reProNonPassiveNet, effectiveNet);
      continue;
    }

    if (prop.propertyType === 'SELF_RENTAL' && net > 0) {
      // Treas. Reg. § 1.469-2(f)(6): positive net income from self-rental is non-passive after own prior-year PAL.
      const absorbed = minDollars(net, propPrior);
      formerPassivePriorLossAbsorbed = addDollars(formerPassivePriorLossAbsorbed, absorbed);
      const effectiveNet = subDollars(net, absorbed);
      const leftoverPrior = subDollars(propPrior, absorbed);
      nonPassivePortfolioOrSelfRentalNet = addDollars(
        nonPassivePortfolioOrSelfRentalNet,
        effectiveNet
      );
      if (leftoverPrior > 0) {
        line3cPriorLossMag = addDollars(line3cPriorLossMag, leftoverPrior);
      }
      continue;
    }

    // Standard passive rental real estate activity.
    if (prop.activeParticipationInd) {
      hasActivePassiveRental = true;
      if (net >= 0) {
        line1aIncome = addDollars(line1aIncome, net);
      } else {
        line1bLossMag = addDollars(line1bLossMag, wholeDollarsFromBigInt(-BigInt(net)));
      }
      line1cPriorLossMag = addDollars(line1cPriorLossMag, propPrior);
    } else {
      if (net >= 0) {
        line3aIncome = addDollars(line3aIncome, net);
      } else {
        line3bLossMag = addDollars(line3bLossMag, wholeDollarsFromBigInt(-BigInt(net)));
      }
      line3cPriorLossMag = addDollars(line3cPriorLossMag, propPrior);
    }
  }

  // Pool non-PTP ongoing passive Schedule K-1 items in a separate loop (keeps Schedule E T2-08 anchor intact).
  const k1L12 = options?.k1Layers1And2;
  const k1PassiveItems = k1L12?.passiveK1ItemsForForm8582 ?? [];
  for (const item of k1PassiveItems) {
    const net = item.afterLayer2NetDollars;
    const prior = item.priorPassiveSuspendedLossDollars;
    sumPropertyPriorLoss = addDollars(sumPropertyPriorLoss, prior);
    if (item.isActiveRental) {
      hasActivePassiveRental = true;
      if (net >= 0) {
        line1aIncome = addDollars(line1aIncome, net);
      } else {
        line1bLossMag = addDollars(line1bLossMag, wholeDollarsFromBigInt(-BigInt(net)));
      }
      line1cPriorLossMag = addDollars(line1cPriorLossMag, prior);
    } else {
      if (net >= 0) {
        line3aIncome = addDollars(line3aIncome, net);
      } else {
        line3bLossMag = addDollars(line3bLossMag, wholeDollarsFromBigInt(-BigInt(net)));
      }
      line3cPriorLossMag = addDollars(line3cPriorLossMag, prior);
    }
  }
  if (k1L12 !== undefined && k1L12.hasEntities) {
    formerPassivePriorLossAbsorbed = addDollars(
      formerPassivePriorLossAbsorbed,
      k1L12.formerPassivePriorAbsorbedTotalDollars
    );
    sumPropertyPriorLoss = addDollars(
      sumPropertyPriorLoss,
      k1L12.formerPassivePriorAbsorbedTotalDollars,
      k1L12.leftoverPriorPassiveFor8582Dollars
    );
    if (k1L12.leftoverPriorPassiveFor8582Dollars > 0) {
      line3cPriorLossMag = addDollars(line3cPriorLossMag, k1L12.leftoverPriorPassiveFor8582Dollars);
    }
  }

  // Coordinate return-level priorYearUnallowedPassiveLossCents without double-counting per-property values.
  const returnLevelPriorDollars = roundCentsToDollars(
    input.passiveActivity?.priorYearUnallowedPassiveLossCents ?? ZERO_CENTS
  );
  const totalPriorYearUnallowedPassiveLossDollars =
    returnLevelPriorDollars > sumPropertyPriorLoss
      ? returnLevelPriorDollars
      : sumPropertyPriorLoss;
  const extraReturnLevelPriorDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(returnLevelPriorDollars, sumPropertyPriorLoss)
  );

  if (extraReturnLevelPriorDollars > 0) {
    // Only property-attributed prior passive losses absorb same-activity RE Pro income under IRC § 469(f)(1)(A);
    // unattributed return-level prior passive carryforwards remain in the Form 8582 passive loss pool.
    if (hasActivePassiveRental) {
      line1cPriorLossMag = addDollars(line1cPriorLossMag, extraReturnLevelPriorDollars);
    } else {
      line3cPriorLossMag = addDollars(line3cPriorLossMag, extraReturnLevelPriorDollars);
    }
  }

  const totalPassiveIncomeDollars = addDollars(line1aIncome, line3aIncome);
  const totalPassiveCurrentLossDollars = addDollars(line1bLossMag, line3bLossMag);
  const totalPassivePriorPoolDollars = addDollars(line1cPriorLossMag, line3cPriorLossMag);
  const totalPassiveLossPoolDollars = addDollars(
    totalPassiveCurrentLossDollars,
    totalPassivePriorPoolDollars
  );

  const line1dDollars = subDollars(line1aIncome, addDollars(line1bLossMag, line1cPriorLossMag));
  const line3dDollars = subDollars(line3aIncome, addDollars(line3bLossMag, line3cPriorLossMag));
  const line4Dollars = addDollars(line1dDollars, line3dDollars);

  const passiveScheduleENetBeforePalDollars = subDollars(
    totalPassiveIncomeDollars,
    totalPassiveCurrentLossDollars
  );
  const nonPassiveScheduleENetDollars = addDollars(
    nonPassivePortfolioOrSelfRentalNet,
    reProNonPassiveNet
  );

  const k1PtpAllowedNet = k1L12?.ptpAllowedNetTotalDollars ?? ZERO_DOLLARS;
  const k1NonPassiveNet = k1L12?.nonPassiveK1NetTotalDollars ?? ZERO_DOLLARS;
  const k1Royalties = k1L12?.k1RoyaltiesTotalDollars ?? ZERO_DOLLARS;

  // Form 8582 Line 7 MAGI: exclude any net passive loss and any § 469(c)(7) RE Pro loss (IRC § 469(i)(3)(F)(iv)).
  let modifiedAgiForPalCents: Cents;
  let modifiedAgiForPalDollars: WholeDollars;

  if (options?.modifiedAgiForPalCents !== undefined) {
    modifiedAgiForPalCents = options.modifiedAgiForPalCents;
    modifiedAgiForPalDollars = roundCentsToDollars(modifiedAgiForPalCents);
  } else if (options?.modifiedAgiForPalDollars !== undefined) {
    modifiedAgiForPalDollars = options.modifiedAgiForPalDollars;
    modifiedAgiForPalCents = dollarsToCents(modifiedAgiForPalDollars);
  } else {
    const baseline =
      options?.pass1Baseline ??
      computePass1Baseline({ input, ruleset, roundingMode });
    const nonPassiveIncomeAddBack = addDollars(
      nonPassivePortfolioOrSelfRentalNet,
      maxDollars(ZERO_DOLLARS, reProNonPassiveNet),
      k1PtpAllowedNet,
      k1NonPassiveNet,
      k1Royalties
    );
    const netPassiveIncomeAddBack = maxDollars(ZERO_DOLLARS, line4Dollars);
    modifiedAgiForPalDollars = addDollars(
      baseline.preScheduleEMagiForPalDollars,
      nonPassiveIncomeAddBack,
      netPassiveIncomeAddBack
    );
    modifiedAgiForPalCents = dollarsToCents(modifiedAgiForPalDollars);
  }

  // IRC § 469(i) Special Allowance & MFS coordination
  const isMfsLivedTogether = filingStatus === 'MFS' && !mfsLivedApartAllYearInd;
  const statutorySpecialAllowanceCapDollars = isMfsLivedTogether
    ? ZERO_DOLLARS
    : passiveRules.specialAllowanceByStatus[filingStatus].value;
  const phaseoutStartDollars = passiveRules.magiPhaseoutStartByStatus[filingStatus].value;
  const phaseoutRateBps = passiveRules.phaseoutRateBps.value;

  const statutoryCapCents = dollarsToCents(statutorySpecialAllowanceCapDollars);
  const phaseoutStartCents = dollarsToCents(phaseoutStartDollars);
  const excessMagiCents =
    modifiedAgiForPalCents > phaseoutStartCents
      ? subCents(modifiedAgiForPalCents, phaseoutStartCents)
      : ZERO_CENTS;
  const rawPhaseoutReductionCents = multiplyCentsByRateBps(excessMagiCents, phaseoutRateBps);
  const phaseoutReductionCents = minCents(statutoryCapCents, rawPhaseoutReductionCents);
  const phaseoutReductionDollars = roundCentsToDollars(phaseoutReductionCents);
  const phasedCapCents = subCents(statutoryCapCents, phaseoutReductionCents);
  const phasedCapDollars = roundCentsToDollars(phasedCapCents);

  const specialAllowanceEligible = hasActivePassiveRental && line1dDollars < 0 && line4Dollars < 0;

  const specialAllowanceMaxCents = specialAllowanceEligible ? phasedCapCents : ZERO_CENTS;
  const specialAllowanceMaxDollars = specialAllowanceEligible ? phasedCapDollars : ZERO_DOLLARS;

  let specialAllowanceAllowedDollars = ZERO_DOLLARS;
  if (specialAllowanceEligible && specialAllowanceMaxDollars > 0) {
    const line1dLossMag = wholeDollarsFromBigInt(-BigInt(line1dDollars));
    const line4LossMag = wholeDollarsFromBigInt(-BigInt(line4Dollars));
    const line5LossMag = minDollars(line1dLossMag, line4LossMag);
    specialAllowanceAllowedDollars = minDollars(line5LossMag, specialAllowanceMaxDollars);
  }

  const passiveLossAbsorbedByPassiveIncomeDollars = minDollars(
    totalPassiveIncomeDollars,
    totalPassiveLossPoolDollars
  );
  const allowablePassiveLossDollars = addDollars(
    passiveLossAbsorbedByPassiveIncomeDollars,
    specialAllowanceAllowedDollars
  );
  const suspendedPassiveLossCarryforwardOutDollars = subDollars(
    totalPassiveLossPoolDollars,
    allowablePassiveLossDollars
  );

  // Allocate allowed passive losses proportionally across Line 1 and Line 3 loss pools to derive per-K1 PAL allowances
  const passiveK1AllowedLossByRef: Record<string, WholeDollars> = {};
  if (k1PassiveItems.length > 0) {
    const totalLine1Loss = addDollars(line1bLossMag, line1cPriorLossMag);
    const totalLine3Loss = addDollars(line3bLossMag, line3cPriorLossMag);
    const line1OwnIncomeUsed = minDollars(line1aIncome, totalLine1Loss);
    const line3OwnIncomeUsed = minDollars(line3aIncome, totalLine3Loss);
    const excessLine1Income = subDollars(line1aIncome, line1OwnIncomeUsed);
    const excessLine3Income = subDollars(line3aIncome, line3OwnIncomeUsed);
    const line1LossAfterOwn = subDollars(totalLine1Loss, line1OwnIncomeUsed);
    const line3LossAfterOwn = subDollars(totalLine3Loss, line3OwnIncomeUsed);
    const line1FromCrossIncome = minDollars(line1LossAfterOwn, excessLine3Income);
    const line3FromCrossIncome = minDollars(line3LossAfterOwn, excessLine1Income);
    const line1FromSpecial = minDollars(
      subDollars(line1LossAfterOwn, line1FromCrossIncome),
      specialAllowanceAllowedDollars
    );
    const line1TotalAllowed = addDollars(line1OwnIncomeUsed, line1FromCrossIncome, line1FromSpecial);
    const line3TotalAllowed = addDollars(line3OwnIncomeUsed, line3FromCrossIncome);

    for (const item of k1PassiveItems) {
      const lossMag =
        item.afterLayer2NetDollars < 0
          ? wholeDollarsFromBigInt(-BigInt(item.afterLayer2NetDollars))
          : ZERO_DOLLARS;
      const lossPool = addDollars(lossMag, item.priorPassiveSuspendedLossDollars);
      if (lossPool <= 0) {
        passiveK1AllowedLossByRef[item.k1_ref] = ZERO_DOLLARS;
        continue;
      }
      const bucketLoss = item.isActiveRental ? totalLine1Loss : totalLine3Loss;
      const bucketAllowed = item.isActiveRental ? line1TotalAllowed : line3TotalAllowed;
      if (bucketAllowed >= bucketLoss) {
        passiveK1AllowedLossByRef[item.k1_ref] = lossPool;
      } else {
        const share = minDollars(
          lossPool,
          wholeDollarsFromBigInt(
            (BigInt(bucketAllowed) * BigInt(lossPool) + BigInt(bucketLoss) / 2n) / BigInt(bucketLoss)
          )
        );
        passiveK1AllowedLossByRef[item.k1_ref] = share;
      }
    }
  }

  const priorYearUnallowedPassiveLossAppliedDollars = addDollars(
    formerPassivePriorLossAbsorbed,
    minDollars(totalPassivePriorPoolDollars, allowablePassiveLossDollars)
  );

  const netPassiveScheduleEDollars = subDollars(
    totalPassiveIncomeDollars,
    allowablePassiveLossDollars
  );
  const netScheduleEToSchedule1Line5Dollars = addDollars(
    netPassiveScheduleEDollars,
    nonPassiveScheduleENetDollars,
    k1PtpAllowedNet,
    k1NonPassiveNet,
    k1Royalties
  );

  let netPassiveRentalAndRoyaltiesForNiitDollars: WholeDollars;
  if (k1L12 !== undefined && k1L12.hasEntities) {
    let pooledPassiveK1NetAllowed = ZERO_DOLLARS;
    for (const item of k1PassiveItems) {
      const allowedLoss = passiveK1AllowedLossByRef[item.k1_ref] ?? ZERO_DOLLARS;
      pooledPassiveK1NetAllowed = addDollars(
        pooledPassiveK1NetAllowed,
        subDollars(maxDollars(ZERO_DOLLARS, item.afterLayer2NetDollars), allowedLoss)
      );
    }
    let k1NiitPassiveNetDollars = k1Royalties;
    for (const e of k1L12.entities) {
      if (e.entityType === 'ESTATE_TRUST_1041') {
        if (e.isPassiveActivityInd) {
          const allowed = e.isPooledInForm8582
            ? subDollars(
                maxDollars(ZERO_DOLLARS, e.afterLayer2NetDollars),
                passiveK1AllowedLossByRef[e.k1_ref] ?? ZERO_DOLLARS
              )
            : e.nonPassiveAllowedNetDollars;
          k1NiitPassiveNetDollars = addDollars(k1NiitPassiveNetDollars, allowed);
        } else {
          k1NiitPassiveNetDollars = addDollars(
            k1NiitPassiveNetDollars,
            e.estate1041PortfolioNetDollars
          );
        }
      } else if (e.isPubliclyTradedPartnershipInd) {
        k1NiitPassiveNetDollars = addDollars(k1NiitPassiveNetDollars, e.ptpAllowedNetDollars);
      } else if (e.isPassiveActivityInd) {
        const allowed = e.isPooledInForm8582
          ? subDollars(
              maxDollars(ZERO_DOLLARS, e.afterLayer2NetDollars),
              passiveK1AllowedLossByRef[e.k1_ref] ?? ZERO_DOLLARS
            )
          : subDollars(e.nonPassiveAllowedNetDollars, e.guaranteedPaymentsTotalDollars);
        k1NiitPassiveNetDollars = addDollars(k1NiitPassiveNetDollars, allowed);
      }
    }
    netPassiveRentalAndRoyaltiesForNiitDollars = addDollars(
      subDollars(
        addDollars(netPassiveScheduleEDollars, nonPassivePortfolioOrSelfRentalNet),
        pooledPassiveK1NetAllowed
      ),
      k1NiitPassiveNetDollars
    );
  } else {
    netPassiveRentalAndRoyaltiesForNiitDollars = subDollars(
      netScheduleEToSchedule1Line5Dollars,
      reProNonPassiveNet
    );
  }

  const isAttached =
    totalPassiveLossPoolDollars > 0 || formerPassivePriorLossAbsorbed > 0;

  if (record !== undefined && (resolvedSchE.isAttached || isAttached)) {
    record(
      createRoundedLineTrace({
        lineId: 'f8582.line7.magi',
        rawValueCents: modifiedAgiForPalCents,
        outputDollars: modifiedAgiForPalDollars,
        inputs: ['f1040.preScheduleEAgi', 'schE.nonPassiveIncome'],
        formulaId: 'irc_469_i_3_f_magi_without_passive_or_repro_loss',
        authorityRef: withAuthorityLine(
          passiveRules.magiPhaseoutStartByStatus[filingStatus].authority,
          'Form 8582 Line 7'
        ),
      })
    );
    record(
      createRoundedLineTrace({
        lineId: 'f8582.line9.specialAllowanceMax',
        rawValueCents: specialAllowanceMaxCents,
        outputDollars: specialAllowanceMaxDollars,
        inputs: ['header.filingStatus', 'passiveActivity.mfsLivedApartAllYearInd', 'f8582.line7.magi'],
        formulaId: 'irc_469_i_50pct_phaseout_in_cents',
        authorityRef: withAuthorityLine(
          passiveRules.specialAllowanceByStatus[filingStatus].authority,
          'Form 8582 Line 9'
        ),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f8582.line10.specialAllowanceAllowed',
        outputDollars: specialAllowanceAllowedDollars,
        inputs: ['f8582.line9.specialAllowanceMax', 'schE.totalRentalNetBeforePal'],
        formulaId: 'form_8582_part2_special_allowance',
        authorityRef: withAuthorityLine(f8582Auth, 'Form 8582 Line 10'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f8582.allowablePassiveLoss',
        outputDollars: allowablePassiveLossDollars,
        inputs: ['f8582.line10.specialAllowanceAllowed', 'passiveActivity.priorYearUnallowedPassiveLossCents'],
        formulaId: 'form_8582_line11_allowable_losses',
        authorityRef: withAuthorityLine(f8582Auth, 'Form 8582 Line 11'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f8582.suspendedCarryforwardOut',
        outputDollars: suspendedPassiveLossCarryforwardOutDollars,
        inputs: ['schE.totalRentalNetBeforePal', 'f8582.allowablePassiveLoss'],
        formulaId: 'irc_469_b_suspended_pal_carryforward',
        authorityRef: withAuthorityLine(f8582Auth, 'Form 8582 Unallowed Loss Carryforward'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'sch1.line5.candidate',
        outputDollars: netScheduleEToSchedule1Line5Dollars,
        inputs: ['schE.totalRentalNetBeforePal', 'f8582.allowablePassiveLoss'],
        formulaId: 'sch_e_to_schedule_1_line5',
        authorityRef: withAuthorityLine(
          ruleset.capabilityManifest.forms.SCH_1.authority,
          'Schedule 1 Line 5'
        ),
      })
    );
  }

  const summary: ComputedForm8582Tier2 = Object.freeze({
    isAttached,
    totalRentalNetBeforePalDollars: resolvedSchE.totalRentalNetBeforePalDollars,
    priorYearUnallowedPassiveLossAppliedDollars,
    modifiedAgiForPalDollars,
    specialAllowanceMaxDollars,
    specialAllowanceAllowedDollars,
    allowablePassiveLossDollars,
    suspendedPassiveLossCarryforwardOutDollars,
    netScheduleEToSchedule1Line5Dollars,
  });

  return Object.freeze({
    ...summary,
    summary,
    modifiedAgiForPalCents,
    statutorySpecialAllowanceCapDollars,
    phaseoutReductionCents,
    phaseoutReductionDollars,
    specialAllowanceMaxCents,
    qualifiesAsRealEstatePro: resolvedSchE.qualifiesAsRealEstatePro,
    activelyParticipatesInRental: resolvedSchE.activelyParticipatesInRental,
    mfsLivedApartAllYearInd,
    totalPriorYearUnallowedPassiveLossDollars,
    nonPassiveScheduleENetDollars,
    passiveScheduleENetBeforePalDollars,
    reProNonPassiveNetDollars: reProNonPassiveNet,
    netPassiveRentalAndRoyaltiesForNiitDollars,
    passiveK1AllowedLossByRef: Object.freeze(passiveK1AllowedLossByRef),
  });
}

export { centsFromBigInt };
