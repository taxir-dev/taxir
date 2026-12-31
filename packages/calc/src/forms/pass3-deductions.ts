import type {
  ComputedForm4952Tier7,
  ComputedForm8283Tier7,
  ComputedForm8829Tier5,
  ComputedPass3DeductionsTier1,
  ComputedScheduleATier1,
  ComputedScheduleCTier1,
  FixedPointConvergenceResult,
  RoundingMode,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addDollars,
  dollarsToCents,
  maxDollars,
  minCents,
  minDollars,
  roundCentsToDollars,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import {
  createDollarLineTrace,
  createRoundedLineTrace,
  withAuthorityLine,
} from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, sumCentsArray } from '../engine/rounding.js';
import { computeSchedule1ATier4 } from './sch-1a.js';
import { computeScheduleATier1, getScheduleASec68Authority } from './sch-a.js';

/** Default bounded iteration cap for Pass 3 fixed-point convergence. */
export const PASS3_DEFAULT_MAX_ITERATIONS = 10;

/** Optional QBI calculation callback evaluated inside the Pass 3 fixed-point loop. */
export type QbiDeductionCallback = (taxableIncomeBeforeQbiDollars: WholeDollars) => WholeDollars;

/** Input parameters for `computePass3DeductionsTier1`. */
export interface Pass3DeductionsTier1Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset: TaxYearRuleset;
  readonly agiDollars: WholeDollars;
  readonly magiDollars: WholeDollars;
  readonly scheduleC?: ComputedScheduleCTier1;
  readonly form8829?: ComputedForm8829Tier5;
  readonly form4952?: ComputedForm4952Tier7;
  readonly form8283?: ComputedForm8283Tier7;
  readonly form2555ExcludedDollars?: WholeDollars;
  readonly gamblingWinningsLine8bDollars?: WholeDollars;
  readonly earnedIncomeDollars?: WholeDollars;
  readonly roundingMode?: RoundingMode;
  readonly maxIterations?: number;
  readonly computeQbiDeduction?: QbiDeductionCallback;
  readonly record?: AuditTraceRecorder;
}

/**
 * Computes Tier 1 Standard Deduction (`Form 1040 Line 12e`) using ruleset constants,
 * handling dependent limitation (`IRC § 63(c)(5)`), age 65+/blind additions (`IRC § 63(f)`),
 * and the MFS `spouseItemizes === true` `$0` rule (`IRC § 63(c)(6)(A)`).
 */
export function computeStandardDeductionTier1(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  earnedIncomeDollars?: WholeDollars
): WholeDollars {
  const { header } = input;
  const { filingStatus } = header;
  const stdRules = ruleset.standardDeduction;

  if (
    filingStatus === 'MFS' &&
    header.spouseItemizes &&
    stdRules.mfsSpouseItemizesZeroRule.value
  ) {
    return ZERO_DOLLARS;
  }

  const baseDollars = stdRules.baseByStatus[filingStatus].value;
  const addPerConditionDollars = stdRules.additionalAgedOrBlindByStatus[filingStatus].value;

  const isDependentLimited =
    filingStatus === 'MFJ'
      ? header.canBeClaimedAsDependent || header.spouseCanBeClaimedAsDependent
      : header.canBeClaimedAsDependent;

  const resolvedEarnedDollars =
    earnedIncomeDollars ??
    roundCentsToDollars(sumCentsArray(input.income.w2.map((slip) => slip.box1WagesCents)));

  const baseAmount = isDependentLimited
    ? minDollars(
        baseDollars,
        maxDollars(
          stdRules.dependentMinimumDollars.value,
          addDollars(resolvedEarnedDollars, stdRules.dependentEarnedIncomeAddonDollars.value)
        )
      )
    : baseDollars;

  const taxpayerConditions =
    (header.taxpayerAgeBand === '65_or_older' ? 1 : 0) + (header.isBlind ? 1 : 0);
  const spouseConditions =
    filingStatus === 'MFJ'
      ? (header.spouseAgeBand === '65_or_older' ? 1 : 0) + (header.spouseIsBlind ? 1 : 0)
      : 0;
  const additionalCount = taxpayerConditions + spouseConditions;
  const additionalDollars = wholeDollarsFromBigInt(
    BigInt(additionalCount) * BigInt(addPerConditionDollars)
  );

  return addDollars(baseAmount, additionalDollars);
}

/**
 * Pass 3 bounded fixed-point deduction orchestrator (max 10 iterations by default).
 *
 * Couples:
 * - Schedule 1-A Part V (`$6,000` / `$12,000` Senior Deduction)
 * - Schedule A (`$40,400` / `$20,200` SALT cap, `0.5%` charity floor, `7.5%` medical, `IRC § 68` `2/37` cap)
 * - Optimal `STANDARD` vs `ITEMIZED` selector + Draft Form 1040 Line 12f charitable (`$1k/$2k`)
 * - Optional `computeQbiDeduction` callback (`Form 8995 / 8995-A`)
 *
 * Automatically selects optimal `STANDARD` vs `ITEMIZED` unless `deductions.method === 'ITEMIZED'`
 * or MFS `spouseItemizes === true` forces itemized / `$0` standard deduction.
 */
export function computePass3DeductionsTier1(
  params: Pass3DeductionsTier1Params
): ComputedPass3DeductionsTier1 {
  const {
    input,
    ruleset,
    agiDollars,
    magiDollars,
    scheduleC,
    form8829,
    form4952,
    form8283,
    form2555ExcludedDollars = ZERO_DOLLARS,
    gamblingWinningsLine8bDollars = ZERO_DOLLARS,
    earnedIncomeDollars,
    roundingMode = DEFAULT_ROUNDING_MODE,
    maxIterations = PASS3_DEFAULT_MAX_ITERATIONS,
    computeQbiDeduction,
    record,
  } = params;

  const homeOfficeOffsets =
    form8829 !== undefined &&
    (form8829.totalScheduleAMortgageInterestOffsetDollars > 0 ||
      form8829.totalScheduleARealEstateTaxOffsetDollars > 0)
      ? {
          mortgageInterestOffsetDollars: form8829.totalScheduleAMortgageInterestOffsetDollars,
          realEstateTaxOffsetDollars: form8829.totalScheduleARealEstateTaxOffsetDollars,
        }
      : undefined;

  if (!Number.isSafeInteger(maxIterations) || maxIterations < 1) {
    throw new RangeError(`maxIterations must be a positive safe integer, received ${String(maxIterations)}`);
  }

  const { header, deductions } = input;
  const { filingStatus } = header;
  const f1040Auth = ruleset.capabilityManifest.forms.F1040.authority;

  const schedule1AResult = computeSchedule1ATier4({
    input,
    ruleset,
    magiDollars,
    scheduleC,
    roundingMode,
  });
  const schedule1APartV = schedule1AResult.partV;
  const schedule1A = schedule1AResult.summary;
  const line13aSchedule1APartVDollars = schedule1A.line44TotalAdditionalDeductionsDollars;
  const standardDeductionDollars = computeStandardDeductionTier1(
    input,
    ruleset,
    earnedIncomeDollars
  );

  // Non-itemizer cash charitable deduction (Draft Form 1040 Line 12f)
  const charCapRules = ruleset.nonItemizerCharitableCap;
  const charCapEntry = charCapRules.byFilingStatus[filingStatus];
  const nonItemizerCharitableCents =
    charCapRules.enabled.value && deductions.qualifyingPublicCharityCashOnlyAttested
      ? minCents(
          deductions.nonItemizerCashCharitableContributionsCents,
          dollarsToCents(charCapEntry.value)
        )
      : ZERO_CENTS;
  const nonItemizerCharitableIfStandard = roundCentsToDollars(nonItemizerCharitableCents);

  const mfsForcedItemized =
    filingStatus === 'MFS' &&
    header.spouseItemizes &&
    ruleset.standardDeduction.mfsSpouseItemizesZeroRule.value;
  const forcedItemized = deductions.method === 'ITEMIZED' || mfsForcedItemized;

  let currentQbi = ZERO_DOLLARS;
  let iterations = 0;
  let converged = false;

  let finalScheduleA!: ComputedScheduleATier1;
  let finalSelectedMethod: 'STANDARD' | 'ITEMIZED' = 'STANDARD';
  let finalLine12e = ZERO_DOLLARS;
  let finalLine12f = ZERO_DOLLARS;
  let finalLine13b = ZERO_DOLLARS;
  let finalTaxableIncomeBeforeItemized = ZERO_DOLLARS;

  for (let iter = 1; iter <= maxIterations; iter++) {
    iterations = iter;

    const taxableIncomeBeforeItemized = maxDollars(
      ZERO_DOLLARS,
      subDollars(agiDollars, addDollars(line13aSchedule1APartVDollars, currentQbi))
    );
    const scheduleA = computeScheduleATier1(
      input,
      ruleset,
      agiDollars,
      magiDollars,
      taxableIncomeBeforeItemized,
      form2555ExcludedDollars,
      undefined,
      roundingMode,
      gamblingWinningsLine8bDollars,
      homeOfficeOffsets,
      form4952,
      form8283
    );

    const standardTotal = addDollars(standardDeductionDollars, nonItemizerCharitableIfStandard);
    const selectedMethod: 'STANDARD' | 'ITEMIZED' =
      forcedItemized || scheduleA.finalItemizedDeductionsDollars > standardTotal
        ? 'ITEMIZED'
        : 'STANDARD';

    const line12e =
      selectedMethod === 'ITEMIZED'
        ? scheduleA.finalItemizedDeductionsDollars
        : standardDeductionDollars;
    const line12f = selectedMethod === 'ITEMIZED' ? ZERO_DOLLARS : nonItemizerCharitableIfStandard;

    const taxableIncomeBeforeQbi = maxDollars(
      ZERO_DOLLARS,
      subDollars(agiDollars, addDollars(line12e, line12f, line13aSchedule1APartVDollars))
    );
    const nextQbi =
      computeQbiDeduction !== undefined
        ? maxDollars(ZERO_DOLLARS, computeQbiDeduction(taxableIncomeBeforeQbi))
        : ZERO_DOLLARS;

    finalScheduleA = scheduleA;
    finalSelectedMethod = selectedMethod;
    finalLine12e = line12e;
    finalLine12f = line12f;
    finalLine13b = nextQbi;
    finalTaxableIncomeBeforeItemized = taxableIncomeBeforeItemized;

    if (nextQbi === currentQbi) {
      converged = true;
      break;
    }

    currentQbi = nextQbi;
  }

  const normalizedScheduleA: ComputedScheduleATier1 = Object.freeze({
    ...finalScheduleA,
    isAttached: finalSelectedMethod === 'ITEMIZED',
  });

  const line14TotalDeductionsDollars = addDollars(
    finalLine12e,
    finalLine12f,
    line13aSchedule1APartVDollars,
    finalLine13b
  );

  const convergence: FixedPointConvergenceResult = Object.freeze({
    iterations,
    converged,
    maxIterations,
  });

  if (record !== undefined) {
    computeSchedule1ATier4({
      input,
      ruleset,
      magiDollars,
      scheduleC,
      roundingMode,
      record,
    });
    computeScheduleATier1(
      input,
      ruleset,
      agiDollars,
      magiDollars,
      finalTaxableIncomeBeforeItemized,
      form2555ExcludedDollars,
      record,
      roundingMode,
      gamblingWinningsLine8bDollars,
      homeOfficeOffsets,
      form4952,
      form8283
    );

    const line12eAuthority =
      finalSelectedMethod === 'ITEMIZED'
        ? getScheduleASec68Authority(ruleset)
        : mfsForcedItemized
          ? ruleset.standardDeduction.mfsSpouseItemizesZeroRule.authority
          : ruleset.standardDeduction.baseByStatus[filingStatus].authority;

    record(
      createDollarLineTrace({
        lineId: 'f1040.line12e',
        outputDollars: finalLine12e,
        inputs: [
          'header.filingStatus',
          'deductions.method',
          ...(finalSelectedMethod === 'ITEMIZED' ? ['schA.line17Total'] : []),
        ],
        formulaId:
          finalSelectedMethod === 'ITEMIZED'
            ? 'pass3_select_itemized'
            : 'pass3_select_standard_deduction',
        authorityRef: withAuthorityLine(line12eAuthority, 'Form 1040 Line 12e'),
      })
    );
    record(
      createRoundedLineTrace({
        lineId: 'f1040.line12f',
        rawValueCents: finalSelectedMethod === 'ITEMIZED' ? ZERO_CENTS : nonItemizerCharitableCents,
        outputDollars: finalLine12f,
        inputs: [
          'deductions.nonItemizerCashCharitableContributionsCents',
          'deductions.qualifyingPublicCharityCashOnlyAttested',
        ],
        formulaId:
          finalSelectedMethod === 'ITEMIZED'
            ? 'irc_170p_ineligible_when_itemizing'
            : 'irc_170p_non_itemizer_cash_cap',
        authorityRef: charCapEntry.authority,
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f1040.line13a',
        outputDollars: line13aSchedule1APartVDollars,
        inputs: schedule1A.hasPartsIIThroughIVActivity
          ? ['sch1a.partVI.total']
          : ['sch1a.partV.allowable'],
        formulaId: schedule1A.hasPartsIIThroughIVActivity
          ? 'sch1a_partVI_to_line13a'
          : 'sch1a_partV_to_line13a',
        authorityRef: withAuthorityLine(
          schedule1A.hasPartsIIThroughIVActivity
            ? ruleset.schedule1A.vehicleLoanInterest.enabled.authority
            : ruleset.seniorDeduction.enabled.authority,
          'Form 1040 (2026) Line 13a'
        ),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f1040.line13b',
        outputDollars: finalLine13b,
        inputs: ['f1040.line12e', 'f1040.line12f', 'f1040.line13a'],
        formulaId:
          computeQbiDeduction !== undefined ? 'pass3_qbi_fixed_point' : 'pass3_qbi_omitted',
        authorityRef: withAuthorityLine(
          ruleset.qbi.deductionRateBps.authority,
          'Form 1040 (2026 Draft) Line 13b'
        ),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f1040.line14',
        outputDollars: line14TotalDeductionsDollars,
        inputs: ['f1040.line12e', 'f1040.line12f', 'f1040.line13a', 'f1040.line13b'],
        formulaId: 'sum_total_deductions_tier1',
        authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 14'),
      })
    );
  }

  return Object.freeze({
    selectedMethod: finalSelectedMethod,
    standardDeductionDollars,
    line12eDeductionDollars: finalLine12e,
    line12fNonItemizerCharitableDollars: finalLine12f,
    line13aSchedule1APartVDollars,
    line13aSchedule1ATotalDollars: line13aSchedule1APartVDollars,
    line13bQbiDeductionDollars: finalLine13b,
    line14TotalDeductionsDollars,
    scheduleA: normalizedScheduleA,
    schedule1APartV,
    ...(schedule1A.hasPartsIIThroughIVActivity ? { schedule1A } : {}),
    convergence,
  });
}
