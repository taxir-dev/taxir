import {
  roundRationalHalfUp,
  wholeDollars,
  wholeDollarsFromBigInt,
  type EitcBucketScheduleParams,
  type EitcQualifyingChildrenBucket,
  type FilingStatus,
  type TaxBracketStep,
  type TaxYearRuleset,
  type WholeDollars,
} from '@taxir/core';

/**
 * Half-open IRC § 3 IRS Tax Table lookup interval `[startDollars, endDollars)`
 * with exact rational midpoint `midpointNum / midpointDen`.
 */
export interface TaxTableInterval {
  readonly startDollars: WholeDollars;
  readonly endDollars: WholeDollars;
  readonly stepDollars: number;
  readonly midpointNum: bigint;
  readonly midpointDen: bigint;
}

/** Classification of a differential oracle delta in the Explainable Delta Registry. */
export type ExplainableDeltaCategory =
  | 'EXACT_MATCH'
  | 'IRC_SEC_3_TAX_TABLE_MIDPOINT'
  | 'EXACT_INTERMEDIATE_ROUNDING'
  | 'REGISTERED_UPSTREAM_GAP';

/** Registered upstream oracle provision gap or exact closed-form intermediate rounding delta. */
export interface RegisteredUpstreamProvisionGap {
  readonly id: string;
  readonly description: string;
  readonly upstreamIssueRef: string;
  readonly expectedDeltaDollars: WholeDollars;
  readonly engineId?: string;
  readonly pinnedVersion?: string;
  readonly statutoryAuthority?: string;
  readonly category?: 'EXACT_INTERMEDIATE_ROUNDING' | 'REGISTERED_UPSTREAM_GAP';
}

/** Return line identifiers covered by automated differential oracle reconciliation. */
export type OracleReconciliationLineId =
  | 'agi'
  | 'standardDeduction'
  | 'taxableIncome'
  | 'regularTax'
  | 'totalTax';

/** Inputs for `reconcileOracleDelta`. */
export interface OracleReconciliationInput {
  readonly lineId: OracleReconciliationLineId;
  readonly actualDollars: WholeDollars;
  readonly oracleDollars: WholeDollars;
  readonly taxableIncomeDollars: WholeDollars;
  readonly filingStatus: FilingStatus;
  readonly ruleset: TaxYearRuleset;
  readonly preferentialIncomeDollars?: WholeDollars;
  /**
   * Optional exact closed-form midpoint delta override (e.g., when AMT or tax-capacity-limited
   * nonrefundable credits partially or fully absorb `regularTax` midpoint delta on `totalTax`).
   */
  readonly midpointDeltaOverride?: WholeDollars;
  readonly registeredGap?: RegisteredUpstreamProvisionGap;
}

/** Structured reconciliation verdict enforcing $0 unexplained tolerance. */
export interface OracleReconciliationResult {
  readonly reconciled: boolean;
  readonly rawDeltaDollars: WholeDollars;
  readonly explainableDeltaDollars: WholeDollars;
  readonly unexplainedDeltaDollars: WholeDollars;
  readonly category: ExplainableDeltaCategory;
  readonly reason: string;
}

/**
 * Returns the IRC § 3 IRS Tax Table half-open interval `[start, end)` and exact
 * rational midpoint for `taxableIncomeDollars` strictly below `taxTableCeilingDollars`,
 * or `null` when `taxableIncomeDollars < 0` or `>= taxTableCeilingDollars`.
 */
export function getTaxTableInterval(
  taxableIncomeDollars: WholeDollars,
  taxTableCeilingDollars: WholeDollars = wholeDollars(100_000)
): TaxTableInterval | null {
  if (taxableIncomeDollars < 0 || taxableIncomeDollars >= taxTableCeilingDollars) {
    return null;
  }

  if (taxableIncomeDollars < 5) {
    return {
      startDollars: wholeDollars(0),
      endDollars: wholeDollars(5),
      stepDollars: 5,
      midpointNum: 5n,
      midpointDen: 2n,
    };
  }

  if (taxableIncomeDollars < 15) {
    return {
      startDollars: wholeDollars(5),
      endDollars: wholeDollars(15),
      stepDollars: 10,
      midpointNum: 10n,
      midpointDen: 1n,
    };
  }

  if (taxableIncomeDollars < 25) {
    return {
      startDollars: wholeDollars(15),
      endDollars: wholeDollars(25),
      stepDollars: 10,
      midpointNum: 20n,
      midpointDen: 1n,
    };
  }

  if (taxableIncomeDollars < 3_000) {
    const start = Math.floor(taxableIncomeDollars / 25) * 25;
    return {
      startDollars: wholeDollars(start),
      endDollars: wholeDollars(start + 25),
      stepDollars: 25,
      midpointNum: BigInt(start) * 2n + 25n,
      midpointDen: 2n,
    };
  }

  const start = Math.floor(taxableIncomeDollars / 50) * 50;
  return {
    startDollars: wholeDollars(start),
    endDollars: wholeDollars(start + 50),
    stepDollars: 50,
    midpointNum: BigInt(start + 25),
    midpointDen: 1n,
  };
}

/**
 * Computes exact unrounded piecewise-linear bracket tax as a rational `num / den`
 * where `den = amountDen * 10_000n`.
 */
export function computeContinuousBracketTaxRationalExact(
  amountNum: bigint,
  amountDen: bigint,
  brackets: readonly TaxBracketStep[]
): { readonly num: bigint; readonly den: bigint } {
  if (amountDen <= 0n) {
    throw new RangeError('amountDen must be positive');
  }
  if (amountNum <= 0n) {
    return { num: 0n, den: amountDen * 10_000n };
  }

  let prevMin = 0n;
  let taxNum = 0n;

  for (const step of brackets) {
    const minScaled = prevMin * amountDen;
    if (amountNum <= minScaled) {
      break;
    }
    const maxScaled = step.maxDollars === null ? null : BigInt(step.maxDollars) * amountDen;
    const upper = maxScaled === null || amountNum < maxScaled ? amountNum : maxScaled;
    taxNum += (upper - minScaled) * BigInt(step.rateBps);
    if (step.maxDollars !== null) {
      prevMin = BigInt(step.maxDollars);
    }
  }

  return { num: taxNum, den: amountDen * 10_000n };
}

/**
 * Evaluates continuous piecewise-linear bracket tax at an exact rational dollar amount
 * `amountNum / amountDen` and applies IRS `HALF_UP` whole-dollar rounding once.
 */
export function computeContinuousBracketTaxAtRational(
  amountNum: bigint,
  amountDen: bigint,
  brackets: readonly TaxBracketStep[]
): WholeDollars {
  const { num, den } = computeContinuousBracketTaxRationalExact(amountNum, amountDen, brackets);
  return wholeDollarsFromBigInt(roundRationalHalfUp(num, den));
}

/**
 * Evaluates continuous bracket algebra for `taxableIncomeDollars` (the method used by
 * open microsimulation engines across all incomes and by IRS Worksheet for >= $100,000).
 */
export function computeContinuousBracketTaxDollars(
  taxableIncomeDollars: WholeDollars,
  filingStatus: FilingStatus,
  ruleset: TaxYearRuleset
): WholeDollars {
  if (taxableIncomeDollars <= 0) {
    return wholeDollars(0);
  }
  return computeContinuousBracketTaxAtRational(
    BigInt(taxableIncomeDollars),
    1n,
    ruleset.ordinaryBrackets[filingStatus]
  );
}

/**
 * Evaluates statutory regular income tax: IRS Tax Table midpoint lookup below
 * `ruleset.scopeGates.taxTableCeilingDollars` ($100,000) and continuous Tax Computation
 * Worksheet algebra at or above $100,000.
 */
export function computeIrsTaxTableTaxDollars(
  taxableIncomeDollars: WholeDollars,
  filingStatus: FilingStatus,
  ruleset: TaxYearRuleset
): WholeDollars {
  if (taxableIncomeDollars <= 0) {
    return wholeDollars(0);
  }

  const ceiling = ruleset.scopeGates.taxTableCeilingDollars.value;
  const interval = getTaxTableInterval(taxableIncomeDollars, ceiling);
  if (interval === null) {
    return computeContinuousBracketTaxDollars(taxableIncomeDollars, filingStatus, ruleset);
  }

  if (interval.startDollars === 0 && interval.endDollars === 5) {
    return wholeDollars(0);
  }

  return computeContinuousBracketTaxAtRational(
    interval.midpointNum,
    interval.midpointDen,
    ruleset.ordinaryBrackets[filingStatus]
  );
}

/**
 * Evaluates the IRS Qualified Dividends and Capital Gain Tax Worksheet (QDCGTW)
 * using either the IRS Tax Table (`useTaxTableBelowCeiling = true`) or continuous
 * bracket algebra (`useTaxTableBelowCeiling = false`) for ordinary-portion lookups.
 */
export function computeQdcgtwTaxDollars(params: {
  readonly taxableIncomeDollars: WholeDollars;
  readonly preferentialIncomeDollars: WholeDollars;
  readonly filingStatus: FilingStatus;
  readonly ruleset: TaxYearRuleset;
  readonly useTaxTableBelowCeiling: boolean;
}): WholeDollars {
  const ti = Math.max(0, params.taxableIncomeDollars);
  const pref = Math.max(0, params.preferentialIncomeDollars);
  if (ti === 0) {
    return wholeDollars(0);
  }

  const lookupOrdinary = (amount: number): WholeDollars => {
    const wd = wholeDollars(amount);
    return params.useTaxTableBelowCeiling
      ? computeIrsTaxTableTaxDollars(wd, params.filingStatus, params.ruleset)
      : computeContinuousBracketTaxDollars(wd, params.filingStatus, params.ruleset);
  };

  if (pref === 0) {
    return lookupOrdinary(ti);
  }

  const { zeroRateCeilingDollars, fifteenRateCeilingDollars } =
    params.ruleset.qdcgtw[params.filingStatus];

  const line5 = Math.max(0, ti - pref);
  const line7 = Math.min(ti, zeroRateCeilingDollars);
  const line8 = Math.min(line5, line7);
  const line9 = line7 - line8;
  const line10 = Math.min(ti, pref);
  const line12 = line10 - line9;
  const line14 = Math.min(ti, fifteenRateCeilingDollars);
  const line15 = line5 + line9;
  const line16 = Math.max(0, line14 - line15);
  const line17 = Math.min(line12, line16);
  const line18 = Number(roundRationalHalfUp(BigInt(line17) * 15n, 100n));
  const line19 = line9 + line17;
  const line20 = line10 - line19;
  const line21 = Number(roundRationalHalfUp(BigInt(line20) * 20n, 100n));
  const line22 = lookupOrdinary(line5);
  const line23 = line18 + line21 + line22;
  const line24 = lookupOrdinary(ti);

  return wholeDollars(Math.min(line23, line24));
}

/**
 * Exact closed-form intermediate-rounding delta between IRS QDCGTW per-line whole-dollar
 * rounding (`round(L18) + round(L21) + round(L22)`) and unrounded continuous summation
 * (`round(exactL18 + exactL21 + exactL22)`), as performed by continuous microsimulations
 * (`policyengine-us`, NBER TAXSIM-35).
 *
 * Strictly `$0` except when two or more QDCGTW components have exact fractional parts
 * whose separate `HALF_UP` roundings differ from rounding their unrounded sum (e.g.,
 * two `.50` halves summing to an integer while each rounds up individually -> `+$1`).
 */
export function computeQdcgtwIntermediateRoundingDelta(params: {
  readonly taxableIncomeDollars: WholeDollars;
  readonly preferentialIncomeDollars: WholeDollars;
  readonly filingStatus: FilingStatus;
  readonly ruleset: TaxYearRuleset;
}): WholeDollars {
  const ti = Math.max(0, params.taxableIncomeDollars);
  const pref = Math.max(0, params.preferentialIncomeDollars);
  if (ti === 0 || pref === 0) {
    return wholeDollars(0);
  }

  const { zeroRateCeilingDollars, fifteenRateCeilingDollars } =
    params.ruleset.qdcgtw[params.filingStatus];

  const line5 = Math.max(0, ti - pref);
  const line7 = Math.min(ti, zeroRateCeilingDollars);
  const line8 = Math.min(line5, line7);
  const line9 = line7 - line8;
  const line10 = Math.min(ti, pref);
  const line12 = line10 - line9;
  const line14 = Math.min(ti, fifteenRateCeilingDollars);
  const line15 = line5 + line9;
  const line16 = Math.max(0, line14 - line15);
  const line17 = Math.min(line12, line16);
  const line19 = line9 + line17;
  const line20 = line10 - line19;

  // IRS per-line rounded continuous QDCGTW (Lines 18, 21, 22 rounded individually)
  const irsContinuousRounded = computeQdcgtwTaxDollars({
    taxableIncomeDollars: params.taxableIncomeDollars,
    preferentialIncomeDollars: params.preferentialIncomeDollars,
    filingStatus: params.filingStatus,
    ruleset: params.ruleset,
    useTaxTableBelowCeiling: false,
  });

  // Exact unrounded continuous sum (denominator = 10_000n)
  const ord5 = computeContinuousBracketTaxRationalExact(
    BigInt(line5),
    1n,
    params.ruleset.ordinaryBrackets[params.filingStatus]
  );
  const exactLine23Num = BigInt(line17) * 1_500n + BigInt(line20) * 2_000n + ord5.num;
  const ordTi = computeContinuousBracketTaxRationalExact(
    BigInt(ti),
    1n,
    params.ruleset.ordinaryBrackets[params.filingStatus]
  );
  const exactMinNum = exactLine23Num < ordTi.num ? exactLine23Num : ordTi.num;
  const unroundedContinuous = wholeDollarsFromBigInt(roundRationalHalfUp(exactMinNum, 10_000n));

  return wholeDollars(irsContinuousRounded - unroundedContinuous);
}

/**
 * Exact closed-form Schedule SE intermediate-rounding delta between IRS per-line whole-dollar
 * rounding (`round(Line 10 OASDI) + round(Line 11 Medicare)`) and unrounded continuous summation
 * (`round(exactLine10 + exactLine11)`), using pure BigInt rational arithmetic.
 */
export function computeScheduleSeIntermediateRoundingDelta(params: {
  readonly owners: readonly {
    readonly netProfitDollars: WholeDollars;
    readonly w2SsWagesDollars: WholeDollars;
  }[];
  readonly ruleset: TaxYearRuleset;
}): WholeDollars {
  const seRules = params.ruleset.selfEmployment;
  const oasdiCap = BigInt(params.ruleset.payroll.oasdiWageBaseDollars.value);
  const factorBps = BigInt(seRules.netEarningsFactorBps.value); // 9235
  const oasdiRateBps = BigInt(seRules.oasdiSeRateBps.value); // 1240
  const medRateBps = BigInt(seRules.medicareSeRateBps.value); // 290
  const minThreshold = seRules.seFilingThresholdDollars.value; // 400

  let irsSeTotal = 0;
  let unroundedSeNum = 0n; // denominator = 100_000_000n (10_000 * 10_000)

  for (const owner of params.owners) {
    if (owner.netProfitDollars <= 0) continue;
    const netProfit = BigInt(owner.netProfitDollars);
    const irsNetEarnings = Number(roundRationalHalfUp(netProfit * factorBps, 10_000n));
    if (irsNetEarnings < minThreshold) continue;

    const oasdiRoom = oasdiCap > BigInt(owner.w2SsWagesDollars) ? oasdiCap - BigInt(owner.w2SsWagesDollars) : 0n;

    // IRS Schedule SE Lines 10 & 11 rounded individually
    const irsOasdiBase = BigInt(irsNetEarnings) < oasdiRoom ? BigInt(irsNetEarnings) : oasdiRoom;
    const irsLine10 = Number(roundRationalHalfUp(irsOasdiBase * oasdiRateBps, 10_000n));
    const irsLine11 = Number(roundRationalHalfUp(BigInt(irsNetEarnings) * medRateBps, 10_000n));
    irsSeTotal += irsLine10 + irsLine11;

    // Continuous unrounded Schedule SE (exact rational denominator = 100_000_000n)
    const exactNetEarningsNum = netProfit * factorBps; // den = 10_000n
    const oasdiRoomScaled = oasdiRoom * 10_000n;
    const exactOasdiBaseNum =
      exactNetEarningsNum < oasdiRoomScaled ? exactNetEarningsNum : oasdiRoomScaled;
    unroundedSeNum += exactOasdiBaseNum * oasdiRateBps + exactNetEarningsNum * medRateBps;
  }

  const unroundedSeTotal = wholeDollarsFromBigInt(
    roundRationalHalfUp(unroundedSeNum, 100_000_000n)
  );
  return wholeDollars(irsSeTotal - unroundedSeTotal);
}

/**
 * Exact closed-form BigInt rational derivation of the taxable-income rounding delta
 * (`irsTaxableIncome - roundHalfUp(exactUnroundedTi)`) caused when IRS Form 1040 rounds
 * Schedule SE half-SE deduction, AGI (Line 11), and Form 8995 QBI (Line 13a) to whole
 * dollars prior to subtracting to Line 15, whereas continuous microsimulations carry
 * unrounded fractional values through the AGI -> QBI -> TI chain.
 *
 * Returns `$0` whenever the unrounded rational TI rounds to the exact same whole dollar
 * as IRS per-line whole-dollar arithmetic.
 */
export function computeUnroundedSeQbiTiRoundingDelta(params: {
  readonly grossIncomeDollars: WholeDollars;
  readonly otherAdjustmentsDollars: WholeDollars;
  readonly nonQbiDeductionsDollars: WholeDollars;
  readonly owners: readonly {
    readonly netProfitDollars: WholeDollars;
    readonly w2SsWagesDollars: WholeDollars;
  }[];
  readonly qbiEnabledBelowPhaseIn: boolean;
  readonly irsTaxableIncomeDollars: WholeDollars;
  readonly ruleset: TaxYearRuleset;
}): WholeDollars {
  const seRules = params.ruleset.selfEmployment;
  const oasdiCap = BigInt(params.ruleset.payroll.oasdiWageBaseDollars.value);
  const factorBps = BigInt(seRules.netEarningsFactorBps.value); // 9235
  const oasdiRateBps = BigInt(seRules.oasdiSeRateBps.value); // 1240
  const medRateBps = BigInt(seRules.medicareSeRateBps.value); // 290
  const minThreshold = seRules.seFilingThresholdDollars.value; // 400

  let unroundedSeNum = 0n; // denominator = 100_000_000n
  let totalSeProfit = 0n;

  for (const owner of params.owners) {
    if (owner.netProfitDollars <= 0) continue;
    const netProfit = BigInt(owner.netProfitDollars);
    totalSeProfit += netProfit;
    const irsNetEarnings = Number(roundRationalHalfUp(netProfit * factorBps, 10_000n));
    if (irsNetEarnings < minThreshold) continue;

    const oasdiRoom =
      oasdiCap > BigInt(owner.w2SsWagesDollars) ? oasdiCap - BigInt(owner.w2SsWagesDollars) : 0n;
    const exactNetEarningsNum = netProfit * factorBps; // den = 10_000n
    const oasdiRoomScaled = oasdiRoom * 10_000n;
    const exactOasdiBaseNum =
      exactNetEarningsNum < oasdiRoomScaled ? exactNetEarningsNum : oasdiRoomScaled;
    unroundedSeNum += exactOasdiBaseNum * oasdiRateBps + exactNetEarningsNum * medRateBps;
  }

  if (unroundedSeNum === 0n) {
    return wholeDollars(0);
  }

  // Common denominator D = 200_000_000n so half-SE = unroundedSeNum / D is exact.
  const D = 200_000_000n;
  const exactHalfSeNum = unroundedSeNum;
  const exactAgiNum =
    BigInt(params.grossIncomeDollars) * D -
    exactHalfSeNum -
    BigInt(params.otherAdjustmentsDollars) * D;
  const exactPreQbiTiNum = exactAgiNum - BigInt(params.nonQbiDeductionsDollars) * D;

  let unroundedTiDollars: WholeDollars;
  if (params.qbiEnabledBelowPhaseIn && exactPreQbiTiNum > 0n) {
    const exactBizQbiNum = totalSeProfit * D - exactHalfSeNum;
    const exactQbiBaseNum =
      exactBizQbiNum < exactPreQbiTiNum
        ? exactBizQbiNum > 0n
          ? exactBizQbiNum
          : 0n
        : exactPreQbiTiNum;
    // 20% = 1/5 -> multiply by 5n (denominator D5 = 1_000_000_000n) for exact integer division
    const D5 = D * 5n;
    const exactTiNum = exactPreQbiTiNum * 5n - exactQbiBaseNum;
    unroundedTiDollars =
      exactTiNum > 0n ? wholeDollarsFromBigInt(roundRationalHalfUp(exactTiNum, D5)) : wholeDollars(0);
  } else {
    unroundedTiDollars =
      exactPreQbiTiNum > 0n
        ? wholeDollarsFromBigInt(roundRationalHalfUp(exactPreQbiTiNum, D))
        : wholeDollars(0);
  }

  return wholeDollars(params.irsTaxableIncomeDollars - unroundedTiDollars);
}

/**
 * Closed-form legal difference (`irsTaxTableTax - continuousBracketTax`) between
 * IRC § 3 IRS Tax Table midpoint lookup (`< $100k`) and continuous bracket algebra.
 * Guaranteed strictly `0` when `taxableIncomeDollars <= 0` or `>= $100,000`.
 */
export function taxTableMidpointDelta(
  taxableIncomeDollars: WholeDollars,
  filingStatus: FilingStatus,
  ruleset: TaxYearRuleset
): WholeDollars {
  if (
    taxableIncomeDollars <= 0 ||
    taxableIncomeDollars >= ruleset.scopeGates.taxTableCeilingDollars.value
  ) {
    return wholeDollars(0);
  }

  const irsTax = computeIrsTaxTableTaxDollars(taxableIncomeDollars, filingStatus, ruleset);
  const continuousTax = computeContinuousBracketTaxDollars(
    taxableIncomeDollars,
    filingStatus,
    ruleset
  );
  return wholeDollars(irsTax - continuousTax);
}

/**
 * Closed-form QDCGTW difference (`irsQdcgtwTax - continuousQdcgtwTax`) accounting
 * for Tax Table midpoint lookups on QDCGTW Lines 22 and 24 when `< $100,000`.
 */
export function qdcgtwMidpointDelta(
  taxableIncomeDollars: WholeDollars,
  preferentialIncomeDollars: WholeDollars,
  filingStatus: FilingStatus,
  ruleset: TaxYearRuleset
): WholeDollars {
  if (preferentialIncomeDollars <= 0) {
    return taxTableMidpointDelta(taxableIncomeDollars, filingStatus, ruleset);
  }

  const irsTax = computeQdcgtwTaxDollars({
    taxableIncomeDollars,
    preferentialIncomeDollars,
    filingStatus,
    ruleset,
    useTaxTableBelowCeiling: true,
  });
  const continuousTax = computeQdcgtwTaxDollars({
    taxableIncomeDollars,
    preferentialIncomeDollars,
    filingStatus,
    ruleset,
    useTaxTableBelowCeiling: false,
  });
  return wholeDollars(irsTax - continuousTax);
}

/**
 * Evaluates continuous `IRC § 32` Earned Income Credit algebra (without the `$50`
 * IRS Pub. 596 EIC Table bracket midpoint step), matching microsimulation oracles
 * such as `policyengine-us` and NBER `TAXSIM-35`.
 */
export function computeContinuousEicDollars(
  amountDollars: WholeDollars,
  bucketParams: EitcBucketScheduleParams,
  useMfjThresholds: boolean
): WholeDollars {
  const completedPhaseout = useMfjThresholds
    ? bucketParams.completedPhaseoutMfjDollars
    : bucketParams.completedPhaseoutSingleOrHohOrQssDollars;
  if (amountDollars <= 0 || amountDollars >= completedPhaseout) {
    return wholeDollars(0);
  }
  const phaseoutStart = useMfjThresholds
    ? bucketParams.phaseoutStartMfjDollars
    : bucketParams.phaseoutStartSingleOrHohOrQssDollars;
  const maxCredit = bucketParams.maxCreditDollars;
  const amtBig = BigInt(amountDollars);
  const eiAmtBig = BigInt(bucketParams.earnedIncomeAmountDollars);
  const phaseInRate = BigInt(bucketParams.phaseInRateBps);
  const phaseOutRate = BigInt(bucketParams.phaseOutRateBps);

  if (amtBig < eiAmtBig) {
    const raw = wholeDollarsFromBigInt(roundRationalHalfUp(amtBig * phaseInRate, 10_000n));
    return wholeDollars(Math.min(raw, maxCredit));
  }
  if (amountDollars <= phaseoutStart) {
    return maxCredit;
  }
  const diffNum =
    BigInt(maxCredit) * 10_000n - (amtBig - BigInt(phaseoutStart)) * phaseOutRate;
  if (diffNum <= 0n) {
    return wholeDollars(0);
  }
  const raw = wholeDollarsFromBigInt(roundRationalHalfUp(diffNum, 10_000n));
  return wholeDollars(Math.min(Math.max(0, raw), maxCredit));
}

/**
 * Closed-form legal difference (`irsEicDollars - continuousEicDollars`) between the
 * statutory IRS Pub. 596 `$50` EIC Table midpoint lookup (`IRC § 32(f)`) and continuous
 * phase-in/phase-out algebra used by microsimulation oracles.
 */
export function eicTableMidpointDelta(params: {
  readonly earnedIncomeDollars: WholeDollars;
  readonly agiDollars: WholeDollars;
  readonly irsEicDollars: WholeDollars;
  readonly qualifyingChildrenBucket: EitcQualifyingChildrenBucket;
  readonly useMfjThresholds: boolean;
  readonly ruleset: TaxYearRuleset;
}): WholeDollars {
  const bucketParams =
    params.ruleset.eitcSchedule.byQualifyingChildren[params.qualifyingChildrenBucket].value;
  const eiCredit = computeContinuousEicDollars(
    params.earnedIncomeDollars,
    bucketParams,
    params.useMfjThresholds
  );
  const agiCredit = computeContinuousEicDollars(
    params.agiDollars,
    bucketParams,
    params.useMfjThresholds
  );
  const continuousEic = Math.min(eiCredit, agiCredit);
  return wholeDollars(params.irsEicDollars - continuousEic);
}

/**
 * Reconciles `@taxir/calc` whole-dollar output against an open microsimulation oracle.
 * Enforces strict `$0` exact equality above `$100k` and allows non-zero differences
 * below `$100k` ONLY when matched exactly by `taxTableMidpointDelta` / `qdcgtwMidpointDelta`
 * (or a registered upstream provision gap / exact closed-form intermediate rounding delta).
 */
export function reconcileOracleDelta(input: OracleReconciliationInput): OracleReconciliationResult {
  const rawDeltaDollars = wholeDollars(input.actualDollars - input.oracleDollars);
  const prefDollars = input.preferentialIncomeDollars ?? wholeDollars(0);

  const midpointDelta =
    input.midpointDeltaOverride !== undefined
      ? input.midpointDeltaOverride
      : input.lineId === 'regularTax' || input.lineId === 'totalTax'
        ? prefDollars > 0
          ? qdcgtwMidpointDelta(
              input.taxableIncomeDollars,
              prefDollars,
              input.filingStatus,
              input.ruleset
            )
          : taxTableMidpointDelta(input.taxableIncomeDollars, input.filingStatus, input.ruleset)
        : wholeDollars(0);

  const registeredDelta = input.registeredGap?.expectedDeltaDollars ?? wholeDollars(0);
  const explainableDeltaDollars = wholeDollars(midpointDelta + registeredDelta);
  const unexplainedDeltaDollars = wholeDollars(rawDeltaDollars - explainableDeltaDollars);
  const reconciled = unexplainedDeltaDollars === 0;

  let category: ExplainableDeltaCategory;
  if (rawDeltaDollars === 0 && explainableDeltaDollars === 0) {
    category = 'EXACT_MATCH';
  } else if (input.registeredGap !== undefined && registeredDelta !== 0) {
    category = input.registeredGap.category ?? 'REGISTERED_UPSTREAM_GAP';
  } else {
    category = 'IRC_SEC_3_TAX_TABLE_MIDPOINT';
  }

  let reason: string;
  if (!reconciled) {
    reason =
      `${input.lineId}: unexplained delta of $${unexplainedDeltaDollars} ` +
      `(actual=$${input.actualDollars}, oracle=$${input.oracleDollars}, ` +
      `rawDelta=$${rawDeltaDollars}, expectedExplainableDelta=$${explainableDeltaDollars})`;
  } else if (category === 'EXACT_MATCH') {
    reason = `${input.lineId}: exact $0 match ($${input.actualDollars})`;
  } else if (
    (category === 'REGISTERED_UPSTREAM_GAP' || category === 'EXACT_INTERMEDIATE_ROUNDING') &&
    input.registeredGap !== undefined
  ) {
    reason =
      `${input.lineId}: reconciled via ${category === 'EXACT_INTERMEDIATE_ROUNDING' ? 'exact intermediate rounding' : 'registered gap'} ${input.registeredGap.id} ` +
      `(${input.registeredGap.upstreamIssueRef}), midpointDelta=$${midpointDelta}, ` +
      `registeredDelta=$${registeredDelta}`;
  } else {
    reason =
      `${input.lineId}: reconciled via IRC § 3 Tax Table midpoint delta ` +
      `($${midpointDelta}) at taxableIncome=$${input.taxableIncomeDollars}`;
  }

  return {
    reconciled,
    rawDeltaDollars,
    explainableDeltaDollars,
    unexplainedDeltaDollars,
    category,
    reason,
  };
}

/** Asserts an `OracleReconciliationResult` has `$0` unexplained discrepancy. */
export function assertOracleReconciled(
  result: OracleReconciliationResult,
  context?: string
): void {
  if (!result.reconciled) {
    const prefix = context ? `[${context}] ` : '';
    throw new Error(`${prefix}${result.reason}`);
  }
}
