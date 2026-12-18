import type {
  BizRef,
  ComputedForm8995Tier1,
  ComputedScheduleCTier1,
  ComputedScheduleSETier1,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  maxDollars,
  minDollars,
  multiplyDollarsByRateBpsToDollars,
  multiplyDollarsByRationalToDollars,
  rateBps,
  rational,
  roundCentsToDollars,
  roundRationalHalfUp,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';

interface AdjustedQbiBusiness {
  readonly biz_ref: BizRef;
  readonly materialParticipationInd: boolean;
  readonly adjQbiDollars: WholeDollars;
  readonly adjW2WagesDollars: WholeDollars;
  readonly adjUbiaDollars: WholeDollars;
}

function allocateProportionalDollars(
  totalToAllocate: WholeDollars,
  weights: readonly WholeDollars[]
): WholeDollars[] {
  const allocations = weights.map(() => ZERO_DOLLARS);
  if (totalToAllocate <= 0 || weights.length === 0) {
    return allocations;
  }

  let weightSum = 0n;
  for (const w of weights) {
    if (w > 0) {
      weightSum += BigInt(w);
    }
  }
  if (weightSum <= 0n) {
    return allocations;
  }

  let allocatedSum = 0n;
  let firstPositiveIdx = -1;
  for (let i = 0; i < weights.length; i += 1) {
    const w = weights[i]!;
    if (w > 0) {
      if (firstPositiveIdx === -1) {
        firstPositiveIdx = i;
      }
      const shareBig = roundRationalHalfUp(BigInt(totalToAllocate) * BigInt(w), weightSum);
      allocations[i] = wholeDollarsFromBigInt(shareBig);
      allocatedSum += shareBig;
    }
  }

  const remainder = BigInt(totalToAllocate) - allocatedSum;
  if (remainder !== 0n && firstPositiveIdx !== -1) {
    allocations[firstPositiveIdx] = wholeDollarsFromBigInt(
      BigInt(allocations[firstPositiveIdx]!) + remainder
    );
  }

  return allocations;
}

/**
 * Computes Tier 1 IRC § 199A Qualified Business Income deduction (Form 8995 vs. Form 8995-A)
 * for single-trade Schedule C scope plus § 199A REIT dividends:
 * - TY 2026 thresholds (`$201,750 / $201,775 / $403,500`) + OBBBA `$75k/$150k` phase-in +
 *   `$400` active QBI minimum when active QBI >= `$1,000`
 * - TY 2025 thresholds (`$197,300 / $394,600`) + `$50k/$100k` phase-in (no active minimum)
 * - SSTB phase-out, W-2/UBIA wage limitation, prior-year QBI loss carryforward, and
 *   `20%` of `(taxableIncomeBeforeQbi - netCapitalGain)` overall cap.
 */
export function computeForm8995Tier1(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  scheduleC: ComputedScheduleCTier1,
  seResult: ComputedScheduleSETier1,
  taxableIncomeBeforeQbiDollars: WholeDollars,
  netCapitalGainDollars: WholeDollars,
  record?: AuditTraceRecorder
): ComputedForm8995Tier1 {
  const qbiRules = ruleset.qbi;
  const filingStatus = input.header.filingStatus;
  const deductionRateBps = qbiRules.deductionRateBps.value;

  const priorLossDollars = roundCentsToDollars(
    input.selfEmployment?.priorYearQbiLossCarryforwardCents ?? ZERO_CENTS
  );

  let reitDivCents = ZERO_CENTS;
  for (const div of input.income.dividends1099) {
    reitDivCents = addCents(reitDivCents, div.box5Sec199ADividendsCents);
  }
  const reitSec199ADividendsDollars = roundCentsToDollars(reitDivCents);

  const statutoryRefs = new Set<BizRef>(
    input.income.scheduleC.filter((b) => b.statutoryEmployeeInd).map((b) => b.biz_ref)
  );
  const qbiBusinesses = scheduleC.businesses.filter((b) => !statutoryRefs.has(b.biz_ref));

  if (qbiBusinesses.length === 0 && reitSec199ADividendsDollars === 0) {
    return Object.freeze({
      isAttached: false,
      formUsed: 'NONE',
      totalQualifiedBusinessIncomeDollars: ZERO_DOLLARS,
      priorYearQbiLossCarryforwardAppliedDollars: ZERO_DOLLARS,
      nextYearQbiLossCarryforwardDollars: priorLossDollars,
      tentativeQbiDeductionDollars: ZERO_DOLLARS,
      taxableIncomeLimitationDollars: ZERO_DOLLARS,
      activeMinimumApplied: false,
      qbiDeductionDollars: ZERO_DOLLARS,
    });
  }

  // Reduce Schedule C QBI by attributable SE adjustments (1/2 SE + SEHI + SEP/Solo 401k).
  const seAdjustmentsDollars = addDollars(
    seResult.halfSeDeductionDollars,
    seResult.seHealthInsuranceDeductionDollars,
    seResult.sepContributionDeductionDollars
  );
  const positiveWeights = qbiBusinesses.map((b) => maxDollars(ZERO_DOLLARS, b.netProfitOrLossDollars));
  const seAllocations = allocateProportionalDollars(seAdjustmentsDollars, positiveWeights);

  const baseBusinessQbis = qbiBusinesses.map((biz, idx) =>
    Object.freeze({
      biz,
      qbiDollars: subDollars(biz.netProfitOrLossDollars, seAllocations[idx]!),
    })
  );

  const thresholdDollars = qbiRules.thresholdByStatus[filingStatus].value;
  const phaseInRangeDollars = qbiRules.phaseInRangeByStatus[filingStatus].value;
  const useForm8995A = taxableIncomeBeforeQbiDollars > thresholdDollars;
  const formUsed: 'F8995' | 'F8995A' = useForm8995A ? 'F8995A' : 'F8995';
  const formAuthority = useForm8995A
    ? ruleset.capabilityManifest.forms.F8995A.authority
    : ruleset.capabilityManifest.forms.F8995.authority;

  let totalQualifiedBusinessIncomeDollars = ZERO_DOLLARS;
  let priorYearQbiLossCarryforwardAppliedDollars = ZERO_DOLLARS;
  let nextYearQbiLossCarryforwardDollars = ZERO_DOLLARS;
  let tentativeBusinessDeductionDollars = ZERO_DOLLARS;
  let activeQualifiedQbiDollars = ZERO_DOLLARS;

  if (!useForm8995A) {
    totalQualifiedBusinessIncomeDollars = addDollars(...baseBusinessQbis.map((b) => b.qbiDollars));
    const netAfterPriorLoss = subDollars(totalQualifiedBusinessIncomeDollars, priorLossDollars);

    if (totalQualifiedBusinessIncomeDollars > 0) {
      priorYearQbiLossCarryforwardAppliedDollars = minDollars(
        priorLossDollars,
        totalQualifiedBusinessIncomeDollars
      );
    }

    if (netAfterPriorLoss < 0) {
      nextYearQbiLossCarryforwardDollars = wholeDollarsFromBigInt(-BigInt(netAfterPriorLoss));
      tentativeBusinessDeductionDollars = ZERO_DOLLARS;
      activeQualifiedQbiDollars = ZERO_DOLLARS;
    } else {
      tentativeBusinessDeductionDollars = multiplyDollarsByRateBpsToDollars(
        netAfterPriorLoss,
        deductionRateBps
      );

      // Determine active QBI after current losses & prior carryforward netting.
      let positiveTotal = ZERO_DOLLARS;
      let positiveActive = ZERO_DOLLARS;
      for (const item of baseBusinessQbis) {
        if (item.qbiDollars > 0) {
          positiveTotal = addDollars(positiveTotal, item.qbiDollars);
          if (item.biz.materialParticipationInd) {
            positiveActive = addDollars(positiveActive, item.qbiDollars);
          }
        }
      }

      if (positiveTotal > 0 && positiveActive > 0 && netAfterPriorLoss > 0) {
        activeQualifiedQbiDollars = multiplyDollarsByRationalToDollars(
          netAfterPriorLoss,
          BigInt(positiveActive),
          BigInt(positiveTotal)
        );
      }
    }
  } else {
    const excessAboveThreshold = subDollars(taxableIncomeBeforeQbiDollars, thresholdDollars);
    const isFullyPhasedIn = excessAboveThreshold >= phaseInRangeDollars;
    const phaseInFactor = isFullyPhasedIn
      ? rational(1n, 1n)
      : rational(BigInt(excessAboveThreshold), BigInt(phaseInRangeDollars));
    const sstbApplicablePct = isFullyPhasedIn
      ? rational(0n, 1n)
      : rational(BigInt(subDollars(phaseInRangeDollars, excessAboveThreshold)), BigInt(phaseInRangeDollars));

    const adjustedBusinesses: AdjustedQbiBusiness[] = baseBusinessQbis.map(({ biz, qbiDollars }) => {
      if (!biz.isSstbInd) {
        return {
          biz_ref: biz.biz_ref,
          materialParticipationInd: biz.materialParticipationInd,
          adjQbiDollars: qbiDollars,
          adjW2WagesDollars: biz.w2WagesPaidForQbiDollars,
          adjUbiaDollars: biz.ubiaQualifiedPropertyDollars,
        };
      }
      return {
        biz_ref: biz.biz_ref,
        materialParticipationInd: biz.materialParticipationInd,
        adjQbiDollars: multiplyDollarsByRationalToDollars(
          qbiDollars,
          sstbApplicablePct.num,
          sstbApplicablePct.den
        ),
        adjW2WagesDollars: multiplyDollarsByRationalToDollars(
          biz.w2WagesPaidForQbiDollars,
          sstbApplicablePct.num,
          sstbApplicablePct.den
        ),
        adjUbiaDollars: multiplyDollarsByRationalToDollars(
          biz.ubiaQualifiedPropertyDollars,
          sstbApplicablePct.num,
          sstbApplicablePct.den
        ),
      };
    });

    totalQualifiedBusinessIncomeDollars = addDollars(
      ...adjustedBusinesses.map((b) => b.adjQbiDollars)
    );

    let currentLossPool = ZERO_DOLLARS;
    let totalPositiveAdjQbi = ZERO_DOLLARS;
    for (const b of adjustedBusinesses) {
      if (b.adjQbiDollars < 0) {
        currentLossPool = addDollars(
          currentLossPool,
          wholeDollarsFromBigInt(-BigInt(b.adjQbiDollars))
        );
      } else if (b.adjQbiDollars > 0) {
        totalPositiveAdjQbi = addDollars(totalPositiveAdjQbi, b.adjQbiDollars);
      }
    }

    const totalLossPool = addDollars(currentLossPool, priorLossDollars);
    const positiveRemainingAfterCurrentLoss = maxDollars(
      ZERO_DOLLARS,
      subDollars(totalPositiveAdjQbi, currentLossPool)
    );
    priorYearQbiLossCarryforwardAppliedDollars = minDollars(
      priorLossDollars,
      positiveRemainingAfterCurrentLoss
    );

    if (totalLossPool >= totalPositiveAdjQbi) {
      nextYearQbiLossCarryforwardDollars = subDollars(totalLossPool, totalPositiveAdjQbi);
      tentativeBusinessDeductionDollars = ZERO_DOLLARS;
      activeQualifiedQbiDollars = ZERO_DOLLARS;
    } else {
      nextYearQbiLossCarryforwardDollars = ZERO_DOLLARS;
      const positiveAdjWeights = adjustedBusinesses.map((b) =>
        maxDollars(ZERO_DOLLARS, b.adjQbiDollars)
      );
      const lossAllocations = allocateProportionalDollars(totalLossPool, positiveAdjWeights);

      const components: WholeDollars[] = [];
      for (let i = 0; i < adjustedBusinesses.length; i += 1) {
        const b = adjustedBusinesses[i]!;
        if (b.adjQbiDollars <= 0) {
          continue;
        }
        const nettedQbi = maxDollars(ZERO_DOLLARS, subDollars(b.adjQbiDollars, lossAllocations[i]!));
        if (nettedQbi <= 0) {
          continue;
        }

        if (b.materialParticipationInd) {
          activeQualifiedQbiDollars = addDollars(activeQualifiedQbiDollars, nettedQbi);
        }

        const twentyPctQbi = multiplyDollarsByRateBpsToDollars(nettedQbi, deductionRateBps);
        const w2FiftyPct = multiplyDollarsByRateBpsToDollars(b.adjW2WagesDollars, rateBps(5_000));
        const w2TwentyFivePlusUbia = addDollars(
          multiplyDollarsByRateBpsToDollars(b.adjW2WagesDollars, rateBps(2_500)),
          multiplyDollarsByRateBpsToDollars(b.adjUbiaDollars, rateBps(250))
        );
        const wageAndUbiaLimit = maxDollars(w2FiftyPct, w2TwentyFivePlusUbia);

        let bizComponent: WholeDollars;
        if (isFullyPhasedIn) {
          bizComponent = minDollars(twentyPctQbi, wageAndUbiaLimit);
        } else if (wageAndUbiaLimit < twentyPctQbi) {
          const excessOverLimit = subDollars(twentyPctQbi, wageAndUbiaLimit);
          const phaseInReduction = multiplyDollarsByRationalToDollars(
            excessOverLimit,
            phaseInFactor.num,
            phaseInFactor.den
          );
          bizComponent = subDollars(twentyPctQbi, phaseInReduction);
        } else {
          bizComponent = twentyPctQbi;
        }

        components.push(bizComponent);
      }
      tentativeBusinessDeductionDollars = addDollars(...components);
    }
  }

  const reitTentativeDollars =
    reitSec199ADividendsDollars > 0
      ? multiplyDollarsByRateBpsToDollars(reitSec199ADividendsDollars, deductionRateBps)
      : ZERO_DOLLARS;

  const tentativeQbiDeductionDollars = addDollars(
    tentativeBusinessDeductionDollars,
    reitTentativeDollars
  );

  const nonCapGainTaxableDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(taxableIncomeBeforeQbiDollars, maxDollars(ZERO_DOLLARS, netCapitalGainDollars))
  );
  const taxableIncomeLimitationDollars = multiplyDollarsByRateBpsToDollars(
    nonCapGainTaxableDollars,
    deductionRateBps
  );

  const standardQbiDeductionDollars = minDollars(
    tentativeQbiDeductionDollars,
    taxableIncomeLimitationDollars
  );

  const activeMinDeduction = qbiRules.activeMinimumDeductionDollars.value;
  const activeMinQbiThreshold = qbiRules.activeMinimumQbiThresholdDollars.value;
  const qualifiesForActiveMin =
    activeMinDeduction > 0 &&
    activeQualifiedQbiDollars >= activeMinQbiThreshold &&
    taxableIncomeBeforeQbiDollars > 0;
  const cappedActiveMin = qualifiesForActiveMin
    ? minDollars(activeMinDeduction, maxDollars(ZERO_DOLLARS, taxableIncomeBeforeQbiDollars))
    : ZERO_DOLLARS;

  const activeMinimumApplied = qualifiesForActiveMin && cappedActiveMin > standardQbiDeductionDollars;
  const qbiDeductionDollars = activeMinimumApplied ? cappedActiveMin : standardQbiDeductionDollars;

  if (record !== undefined) {
    const linePrefix = useForm8995A ? 'f8995a' : 'f8995';
    record(
      createDollarLineTrace({
        lineId: `${linePrefix}.totalQbi`,
        outputDollars: totalQualifiedBusinessIncomeDollars,
        inputs: ['schC.totalNetProfit', 'schSE.halfSeDeduction', 'f7206.sehiDeduction', 'pub560.sepDeduction'],
        formulaId: useForm8995A ? 'f8995a_total_qbi' : 'f8995_total_qbi',
        authorityRef: withAuthorityLine(formAuthority, `${useForm8995A ? 'Form 8995-A' : 'Form 8995'} Total QBI`),
      })
    );
    record(
      createDollarLineTrace({
        lineId: `${linePrefix}.tentativeDeduction`,
        outputDollars: tentativeQbiDeductionDollars,
        inputs: [`${linePrefix}.totalQbi`],
        formulaId: useForm8995A ? 'f8995a_tentative_qbi_deduction' : 'f8995_tentative_qbi_deduction',
        authorityRef: withAuthorityLine(qbiRules.deductionRateBps.authority, 'Tentative QBI Deduction'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: `${linePrefix}.taxableIncomeLimitation`,
        outputDollars: taxableIncomeLimitationDollars,
        inputs: ['f1040.taxableIncomeBeforeQbi', 'schD.netCapitalGain'],
        formulaId: 'irc_199a_20pct_taxable_income_cap',
        authorityRef: withAuthorityLine(qbiRules.deductionRateBps.authority, 'QBI Taxable Income Limitation'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: `${linePrefix}.qbiDeduction`,
        outputDollars: qbiDeductionDollars,
        inputs: [`${linePrefix}.tentativeDeduction`, `${linePrefix}.taxableIncomeLimitation`],
        formulaId: activeMinimumApplied ? 'irc_199a_i_active_minimum_400' : 'irc_199a_final_deduction',
        authorityRef: withAuthorityLine(
          activeMinimumApplied ? qbiRules.activeMinimumDeductionDollars.authority : qbiRules.deductionRateBps.authority,
          ruleset.taxYear === 2026 ? 'Form 1040 (2026 Draft) Line 13b' : 'Form 1040 Line 13'
        ),
      })
    );
  }

  return Object.freeze({
    isAttached: true,
    formUsed,
    totalQualifiedBusinessIncomeDollars,
    priorYearQbiLossCarryforwardAppliedDollars,
    nextYearQbiLossCarryforwardDollars,
    tentativeQbiDeductionDollars,
    taxableIncomeLimitationDollars,
    activeMinimumApplied,
    qbiDeductionDollars,
  });
}
