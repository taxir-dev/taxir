import type {
  Cents,
  ComputedForm2441PartIIIDcap,
  ComputedForm2441Tier4,
  OwnerRole,
  RateBps,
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
  getRuleset,
  maxDollars,
  minCents,
  minDollars,
  multiplyDollarsByRateBpsToDollars,
  rateBps,
  roundCentsToDollars,
  subCents,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';

/** Pre-Line-1e earned income by owner used for Form 2441 Parts II & III. */
export interface Form2441EarnedIncomeByOwner {
  readonly TAXPAYER: WholeDollars;
  readonly SPOUSE: WholeDollars;
}

/** Input parameters for `computeForm2441PartIIIDcap`. */
export interface Form2441PartIIIDcapParams {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly earnedIncomeByOwner: Form2441EarnedIncomeByOwner;
  readonly record?: AuditTraceRecorder;
}

/** Input parameters for `computeForm2441PartIICredit`. */
export interface Form2441PartIICreditParams {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly partIII: ComputedForm2441PartIIIDcap;
  readonly agiDollars: WholeDollars;
  readonly taxLimitBefore2441Dollars: WholeDollars;
  readonly earnedIncomeByOwner: Form2441EarnedIncomeByOwner;
  readonly record?: AuditTraceRecorder;
}

function ceilDivPositive(numerator: WholeDollars, denominator: WholeDollars): bigint {
  if (numerator <= 0 || denominator <= 0) {
    return 0n;
  }
  const n = BigInt(numerator);
  const d = BigInt(denominator);
  return (n + d - 1n) / d;
}

function applyDeemedStudentOrDisabledIncome(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  baseEarned: Form2441EarnedIncomeByOwner,
  qualifyingPersonsCount: number
): Form2441EarnedIncomeByOwner {
  const cc = input.credits?.childCare2441;
  if (cc === undefined || qualifyingPersonsCount <= 0) {
    return baseEarned;
  }

  const rules = ruleset.childCare2441;
  const monthlyDeemed =
    qualifyingPersonsCount >= 2
      ? rules.deemedMonthlyIncomeTwoPlusDollars.value
      : rules.deemedMonthlyIncomeOnePersonDollars.value;

  const isMfj = input.header.filingStatus === 'MFJ';
  const tpMonths = Math.min(12, Math.max(0, cc.taxpayerStudentOrDisabledMonths));
  const spMonths = isMfj ? Math.min(12, Math.max(0, cc.spouseStudentOrDisabledMonths)) : 0;

  let tpAppliedMonths = 0;
  let spAppliedMonths = 0;

  if (!isMfj) {
    tpAppliedMonths = tpMonths;
  } else if (tpMonths > 0 && spMonths > 0) {
    // Form 2441 instructions: only one spouse may claim deemed income for any given month.
    // Assign shared months to the lower-earning spouse first to maximize allowable base.
    if (baseEarned.TAXPAYER <= baseEarned.SPOUSE) {
      tpAppliedMonths = tpMonths;
      spAppliedMonths = Math.min(spMonths, 12 - tpAppliedMonths);
    } else {
      spAppliedMonths = spMonths;
      tpAppliedMonths = Math.min(tpMonths, 12 - spAppliedMonths);
    }
  } else {
    tpAppliedMonths = tpMonths;
    spAppliedMonths = spMonths;
  }

  return Object.freeze({
    TAXPAYER: addDollars(baseEarned.TAXPAYER, wholeDollarsFromBigInt(BigInt(tpAppliedMonths) * BigInt(monthlyDeemed))),
    SPOUSE: addDollars(baseEarned.SPOUSE, wholeDollarsFromBigInt(BigInt(spAppliedMonths) * BigInt(monthlyDeemed))),
  });
}

/**
 * Computes Form 2441 credit rate in basis points from AGI and filing status:
 * - TY 2025: 35% (AGI <= $15k) dropping 1% per $2k (or fraction thereof) to 20% floor.
 * - TY 2026 (OBBBA § 70404): 50% -> 35% plateau ($43,001–$75k / $150k MFJ) -> 20% floor.
 */
export function computeForm2441CreditRateBps(
  agiDollars: WholeDollars,
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): RateBps {
  const rules = ruleset.childCare2441;
  const topRate = rules.topRateBps.value;
  const midRate = rules.midRateBps.value;
  const floorRate = rules.floorRateBps.value;
  const drop = BigInt(rules.rateDropPerStepBps.value);
  const start1 = rules.phaseout1StartDollars.value;
  const step1 = rules.phaseout1StepDollars.value;

  const phaseout2Starts = rules.phaseout2StartByStatus.value;
  const phaseout2Steps = rules.phaseout2StepByStatus.value;

  if (agiDollars <= start1) {
    return topRate;
  }

  if (phaseout2Starts === null || phaseout2Steps === null) {
    // Pre-OBBBA single phaseout slope (TY 2025: 35% -> 20%).
    const steps = ceilDivPositive(subDollars(agiDollars, start1), step1);
    const reduced = BigInt(topRate) - steps * drop;
    return reduced < BigInt(floorRate) ? floorRate : rateBps(Number(reduced));
  }

  // Two-tier phaseout slope (TY 2026+: 50% -> 35% plateau -> 20% floor).
  const steps1 = ceilDivPositive(subDollars(agiDollars, start1), step1);
  const tier1Rate = BigInt(topRate) - steps1 * drop;
  if (tier1Rate > BigInt(midRate)) {
    return rateBps(Number(tier1Rate));
  }

  const start2 = phaseout2Starts[input.header.filingStatus];
  const step2 = phaseout2Steps[input.header.filingStatus];
  if (agiDollars <= start2) {
    return midRate;
  }

  const steps2 = ceilDivPositive(subDollars(agiDollars, start2), step2);
  const tier2Rate = BigInt(midRate) - steps2 * drop;
  return tier2Rate < BigInt(floorRate) ? floorRate : rateBps(Number(tier2Rate));
}

/**
 * Helper computing pre-Line-1e earned income by owner for Form 2441 (excludes taxable DCAP Line 1e
 * and excludes Form 2555 excluded foreign earned income).
 */
export function computeForm2441EarnedIncomeByOwner(params: {
  readonly input: TaxIRReturnInput;
  readonly roundingMode: RoundingMode;
  readonly line1bHouseholdWagesDollars: WholeDollars;
  readonly line1cTipIncomeDollars: WholeDollars;
  readonly line1hOtherEarnedIncomeDollars: WholeDollars;
  readonly schedule1Line8kStockOptionsDollars: WholeDollars;
  readonly scheduleCNetProfitByOwner: Readonly<Record<OwnerRole, WholeDollars>>;
  readonly halfSeDeductionDollars: WholeDollars;
  readonly form2555ExcludedByOwner: Readonly<Record<OwnerRole, WholeDollars>>;
}): Form2441EarnedIncomeByOwner {
  const { input, roundingMode } = params;
  const isMfj = input.header.filingStatus === 'MFJ';

  const positiveTotalSchC =
    (params.scheduleCNetProfitByOwner.TAXPAYER > 0 ? BigInt(params.scheduleCNetProfitByOwner.TAXPAYER) : 0n) +
    (params.scheduleCNetProfitByOwner.SPOUSE > 0 ? BigInt(params.scheduleCNetProfitByOwner.SPOUSE) : 0n);

  const computeForOwner = (owner: OwnerRole): WholeDollars => {
    let w2Cents: Cents = ZERO_CENTS;
    for (const slip of input.income.w2) {
      if (slip.owner === owner) {
        const nonqual = minCents(slip.box1WagesCents, slip.box11NonqualifiedPlansCents);
        w2Cents = addCents(w2Cents, subCents(slip.box1WagesCents, nonqual));
      }
    }
    const w2Dollars = aggregateCentsForLine([w2Cents], roundingMode).outputDollars;
    const otherWages =
      owner === 'TAXPAYER'
        ? addDollars(
            params.line1bHouseholdWagesDollars,
            params.line1cTipIncomeDollars,
            params.line1hOtherEarnedIncomeDollars,
            params.schedule1Line8kStockOptionsDollars
          )
        : ZERO_DOLLARS;

    const ownerSchC = params.scheduleCNetProfitByOwner[owner];
    let netSeEarned = ZERO_DOLLARS;
    if (ownerSchC > 0 && positiveTotalSchC > 0n) {
      const shareHalfSe = wholeDollarsFromBigInt(
        (BigInt(params.halfSeDeductionDollars) * BigInt(ownerSchC)) / positiveTotalSchC
      );
      netSeEarned = maxDollars(ZERO_DOLLARS, subDollars(ownerSchC, shareHalfSe));
    } else if (ownerSchC < 0) {
      netSeEarned = ownerSchC;
    }

    const gross = addDollars(w2Dollars, otherWages, netSeEarned);
    return maxDollars(ZERO_DOLLARS, subDollars(gross, params.form2555ExcludedByOwner[owner]));
  };

  return Object.freeze({
    TAXPAYER: computeForOwner('TAXPAYER'),
    SPOUSE: isMfj ? computeForOwner('SPOUSE') : ZERO_DOLLARS,
  });
}

/**
 * Computes Form 2441 Part III Dependent Care Benefits (DCAP) exclusion and taxable excess
 * flowing to Form 1040 Line 1e (IRC § 129). Runs in Pass 1 before Line 1z aggregation.
 */
export function computeForm2441PartIIIDcap(
  params: Form2441PartIIIDcapParams
): ComputedForm2441PartIIIDcap {
  const { input, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const rules = ruleset.childCare2441;
  const cc = input.credits?.childCare2441;

  const totalBox10DcapDollars = aggregateCentsForLine(
    input.income.w2.map((w) => w.box10DependentCareBenefitsCents),
    roundingMode
  ).outputDollars;
  const carryoverPriorYearDollars = roundCentsToDollars(cc?.carryoverPriorYearDcapCents ?? ZERO_CENTS);
  const forfeitedBenefitsDollars = roundCentsToDollars(cc?.forfeitedDcapBenefitsCents ?? ZERO_CENTS);

  const isActive =
    totalBox10DcapDollars > 0 || carryoverPriorYearDollars > 0 || forfeitedBenefitsDollars > 0;
  if (!isActive) {
    return Object.freeze({
      isActive: false,
      totalBox10DcapDollars: ZERO_DOLLARS,
      carryoverPriorYearDollars: ZERO_DOLLARS,
      forfeitedBenefitsDollars: ZERO_DOLLARS,
      netDcapAvailableDollars: ZERO_DOLLARS,
      maxExclusionLimitDollars: ZERO_DOLLARS,
      excludedDcapBenefitsLine25Dollars: ZERO_DOLLARS,
      taxableDcapBenefitsLine26Dollars: ZERO_DOLLARS,
    });
  }

  const netDcapAvailableDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(addDollars(totalBox10DcapDollars, carryoverPriorYearDollars), forfeitedBenefitsDollars)
  );

  const isMfsNonQualifying =
    input.header.filingStatus === 'MFS' && !Boolean(cc?.mfsLivedApartQualifiesInd);
  const maxExclusionLimitDollars = isMfsNonQualifying
    ? rules.dcapMfsExclusionDollars.value
    : rules.dcapMaxExclusionDollars.value;

  const qualifyingPersonsCount = cc?.qualifyingPersons.length ?? 0;
  const totalExpensesIncurredDollars = aggregateCentsForLine(
    (cc?.qualifyingPersons ?? []).map((p) => p.expensesPaidCents),
    roundingMode
  ).outputDollars;
  const deemedEarned = applyDeemedStudentOrDisabledIncome(
    input,
    ruleset,
    params.earnedIncomeByOwner,
    qualifyingPersonsCount
  );
  const earnedLimitDollars =
    input.header.filingStatus === 'MFJ'
      ? minDollars(deemedEarned.TAXPAYER, deemedEarned.SPOUSE)
      : deemedEarned.TAXPAYER;

  // IRS Form 2441 Part III Lines 16–25: DCAP exclusion cannot exceed actual qualified expenses incurred.
  const excludedDcapBenefitsLine25Dollars = minDollars(
    minDollars(netDcapAvailableDollars, totalExpensesIncurredDollars),
    minDollars(maxExclusionLimitDollars, earnedLimitDollars)
  );
  const taxableDcapBenefitsLine26Dollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(netDcapAvailableDollars, excludedDcapBenefitsLine25Dollars)
  );

  if (record !== undefined && taxableDcapBenefitsLine26Dollars > 0) {
    record(
      createDollarLineTrace({
        lineId: 'f2441.partIII.line26',
        outputDollars: taxableDcapBenefitsLine26Dollars,
        inputs: [
          'income.w2[*].box10DependentCareBenefitsCents',
          'credits.childCare2441.carryoverPriorYearDcapCents',
          'credits.childCare2441.forfeitedDcapBenefitsCents',
        ],
        formulaId: 'irc_129_dcap_taxable_excess',
        authorityRef: withAuthorityLine(
          rules.dcapMaxExclusionDollars.authority,
          'Form 2441 Line 26 / Form 1040 Line 1e'
        ),
      })
    );
  }

  return Object.freeze({
    isActive: true,
    totalBox10DcapDollars,
    carryoverPriorYearDollars,
    forfeitedBenefitsDollars,
    netDcapAvailableDollars,
    maxExclusionLimitDollars,
    excludedDcapBenefitsLine25Dollars,
    taxableDcapBenefitsLine26Dollars,
  });
}

/**
 * Computes Form 2441 Part II Child & Dependent Care Credit (IRC § 21 -> Schedule 3 Line 2).
 * Runs in Pass 5 after Form 1116 and before Form 8863 nonrefundable / Form 8880 / Schedule 8812.
 */
export function computeForm2441PartIICredit(
  params: Form2441PartIICreditParams
): ComputedForm2441Tier4 {
  const { input, partIII, agiDollars, taxLimitBefore2441Dollars, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const rules = ruleset.childCare2441;
  const cc = input.credits?.childCare2441;

  const qualifyingPersonsCount = cc?.qualifyingPersons.length ?? 0;
  const isAttached =
    partIII.isActive ||
    (cc !== undefined && (qualifyingPersonsCount > 0 || cc.providers.length > 0));

  if (!isAttached) {
    return Object.freeze({
      isAttached: false,
      qualifyingPersonsCount: 0,
      partIII,
      expenseLimitDollars: ZERO_DOLLARS,
      limitAfterDcapLine30Dollars: ZERO_DOLLARS,
      qualifiedExpensesDollars: ZERO_DOLLARS,
      taxpayerEarnedIncomeDollars: ZERO_DOLLARS,
      spouseEarnedIncomeDollars: ZERO_DOLLARS,
      allowableBaseLine6Dollars: ZERO_DOLLARS,
      creditRateBps: 0,
      tentativeCreditLine9Dollars: ZERO_DOLLARS,
      taxLimitBefore2441Dollars,
      allowableCreditLine11Dollars: ZERO_DOLLARS,
      mfsDisqualified: false,
    });
  }

  const mfsDisqualified =
    input.header.filingStatus === 'MFS' && !Boolean(cc?.mfsLivedApartQualifiesInd);

  const expenseLimitDollars =
    qualifyingPersonsCount >= 2
      ? rules.maxExpensesTwoPlusPersonsDollars.value
      : qualifyingPersonsCount === 1
        ? rules.maxExpensesOnePersonDollars.value
        : ZERO_DOLLARS;

  const limitAfterDcapLine30Dollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(expenseLimitDollars, partIII.excludedDcapBenefitsLine25Dollars)
  );

  const sumQualifyingExpensesDollars = aggregateCentsForLine(
    (cc?.qualifyingPersons ?? []).map((p) => p.expensesPaidCents),
    roundingMode
  ).outputDollars;
  // IRS Form 2441 Part III Line 30 anti-double-dip: only out-of-pocket expenses above excluded DCAP qualify for Part II.
  const outOfPocketExpensesDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(sumQualifyingExpensesDollars, partIII.excludedDcapBenefitsLine25Dollars)
  );
  const qualifiedExpensesDollars = minDollars(
    outOfPocketExpensesDollars,
    limitAfterDcapLine30Dollars
  );

  const deemedEarned = applyDeemedStudentOrDisabledIncome(
    input,
    ruleset,
    params.earnedIncomeByOwner,
    qualifyingPersonsCount
  );
  const creditRateBps = computeForm2441CreditRateBps(agiDollars, input, ruleset);

  let allowableBaseLine6Dollars = ZERO_DOLLARS;
  let tentativeCreditLine9Dollars = ZERO_DOLLARS;
  let allowableCreditLine11Dollars = ZERO_DOLLARS;

  if (!mfsDisqualified && qualifyingPersonsCount > 0 && qualifiedExpensesDollars > 0) {
    const earnedCap =
      input.header.filingStatus === 'MFJ'
        ? minDollars(deemedEarned.TAXPAYER, deemedEarned.SPOUSE)
        : deemedEarned.TAXPAYER;
    allowableBaseLine6Dollars = minDollars(qualifiedExpensesDollars, earnedCap);
    tentativeCreditLine9Dollars = multiplyDollarsByRateBpsToDollars(
      allowableBaseLine6Dollars,
      creditRateBps
    );
    allowableCreditLine11Dollars = minDollars(
      tentativeCreditLine9Dollars,
      maxDollars(ZERO_DOLLARS, taxLimitBefore2441Dollars)
    );
  }

  if (record !== undefined) {
    record(
      createDollarLineTrace({
        lineId: 'f2441.line11',
        outputDollars: allowableCreditLine11Dollars,
        inputs: [
          'credits.childCare2441.qualifyingPersons[*].expensesPaidCents',
          'f2441.partIII.line25',
          'f1040.line11',
        ],
        formulaId: 'irc_21_child_dependent_care_credit',
        authorityRef: withAuthorityLine(
          rules.maxExpensesOnePersonDollars.authority,
          'Form 2441 Line 11 / Schedule 3 Line 2'
        ),
      })
    );
  }

  return Object.freeze({
    isAttached: true,
    qualifyingPersonsCount,
    partIII,
    expenseLimitDollars,
    limitAfterDcapLine30Dollars,
    qualifiedExpensesDollars,
    taxpayerEarnedIncomeDollars: deemedEarned.TAXPAYER,
    spouseEarnedIncomeDollars: deemedEarned.SPOUSE,
    allowableBaseLine6Dollars,
    creditRateBps,
    tentativeCreditLine9Dollars,
    taxLimitBefore2441Dollars,
    allowableCreditLine11Dollars,
    mfsDisqualified,
  });
}
