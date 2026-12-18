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
  addCents,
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
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';
import { compute1099RTier1 } from './f1099-r.js';
import { computeForm8889Tier1 } from './f8889.js';
import { computeForm8949Tier1 } from './f8949.js';
import { computeScheduleCTier1 } from './sch-c.js';
import { computeScheduleDTier1 } from './sch-d.js';
import {
  computeScheduleETier2,
  type ScheduleEPropertyDetailTier2,
  type ScheduleETier2Result,
} from './sch-e.js';
import { computeScheduleSETier1 } from './sch-se.js';

/** Configuration overrides for standalone or Pass-1 Form 8582 computation. */
export interface Form8582Tier2Options {
  /**
   * Form 8582 Line 7 Modified Adjusted Gross Income (MAGI) in whole dollars, figured
   * WITHOUT subtracting passive activity losses or IRC § 469(c)(7) real estate pro losses.
   */
  readonly modifiedAgiForPalDollars?: WholeDollars;
  /** Exact integer-cent MAGI override when sub-dollar Form 8582 phaseout precision is supplied. */
  readonly modifiedAgiForPalCents?: Cents;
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
}

function isScheduleETier2Result(
  value: ScheduleETier2Result | ComputedScheduleETier2 | undefined
): value is ScheduleETier2Result {
  return value !== undefined && 'propertyDetails' in value;
}

/**
 * Computes baseline pre-Schedule-E Adjusted Gross Income in whole dollars from `input` + `ruleset`
 * following the exact Pass 1 line-rounding conventions of `f1040.ts`, without subtracting passive
 * rental or IRC § 469(c)(7) losses (IRC § 469(i)(3)(F)(iv)).
 */
function computePreScheduleEAgiDollars(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  roundingMode: RoundingMode
): WholeDollars {
  const wages = aggregateCentsForLine(
    input.income.w2.map((slip) => slip.box1WagesCents),
    roundingMode
  );
  const taxableInterest = aggregateCentsForLine(
    input.income.interest1099.map((slip) =>
      addCents(slip.box1InterestIncomeCents, slip.box3UsSavingsBondsTreasuryCents)
    ),
    roundingMode
  );
  const ordinaryDividends = aggregateCentsForLine(
    input.income.dividends1099.map((slip) => slip.box1aOrdinaryDividendsCents),
    roundingMode
  );
  const earlyWithdrawalPenalty = aggregateCentsForLine(
    input.income.interest1099.map((slip) => slip.box2EarlyWithdrawalPenaltyCents),
    roundingMode
  );
  const divCapGainDist = aggregateCentsForLine(
    input.income.dividends1099.map((slip) => slip.box2aTotalCapitalGainDistributionsCents),
    roundingMode
  );

  const r1099 = compute1099RTier1(input, roundingMode);
  const f8949 = computeForm8949Tier1(input, ruleset);
  const schD = computeScheduleDTier1(input, ruleset, f8949.summary);
  const line7a = schD.isAttached
    ? schD.form1040Line7aCapitalGainOrLossDollars
    : divCapGainDist.outputDollars;

  const schC = computeScheduleCTier1(input, ruleset);
  const schSE = computeScheduleSETier1(input, ruleset, schC);
  const f8889 = computeForm8889Tier1(input, ruleset);

  const totalIncomeBeforeSchE = addDollars(
    wages.outputDollars,
    taxableInterest.outputDollars,
    ordinaryDividends.outputDollars,
    r1099.line4bTaxableIraDistributionsDollars,
    r1099.line5bTaxablePensionsAnnuitiesDollars,
    line7a,
    schC.totalNetProfitOrLossDollars,
    f8889.taxableDistributionsDollars
  );

  const totalAdjustments = addDollars(
    f8889.deductibleHsaContributionDollars,
    schSE.halfSeDeductionDollars,
    schSE.sepContributionDeductionDollars,
    schSE.seHealthInsuranceDeductionDollars,
    earlyWithdrawalPenalty.outputDollars
  );

  return subDollars(totalIncomeBeforeSchE, totalAdjustments);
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
  const mfsLivedApartAllYearInd = Boolean(input.passiveActivity?.mfsLivedApartAllYearInd);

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
    let remainingExtra = extraReturnLevelPriorDollars;
    // Former-passive RE Pro income (if any) can absorb return-level prior-year passive carryforward first under § 469(f)(1)(A).
    if (reProNonPassiveNet > 0 && !hasActivePassiveRental && line1aIncome === 0 && line3aIncome === 0) {
      const absorbed = minDollars(reProNonPassiveNet, remainingExtra);
      formerPassivePriorLossAbsorbed = addDollars(formerPassivePriorLossAbsorbed, absorbed);
      reProNonPassiveNet = subDollars(reProNonPassiveNet, absorbed);
      remainingExtra = subDollars(remainingExtra, absorbed);
    }
    if (remainingExtra > 0) {
      if (hasActivePassiveRental) {
        line1cPriorLossMag = addDollars(line1cPriorLossMag, remainingExtra);
      } else {
        line3cPriorLossMag = addDollars(line3cPriorLossMag, remainingExtra);
      }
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
    const preSchEAgi = computePreScheduleEAgiDollars(input, ruleset, roundingMode);
    const nonPassiveIncomeAddBack = addDollars(
      nonPassivePortfolioOrSelfRentalNet,
      maxDollars(ZERO_DOLLARS, reProNonPassiveNet)
    );
    const netPassiveIncomeAddBack = maxDollars(ZERO_DOLLARS, line4Dollars);
    modifiedAgiForPalDollars = addDollars(
      preSchEAgi,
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
    nonPassiveScheduleENetDollars
  );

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
  });
}

export { centsFromBigInt };
