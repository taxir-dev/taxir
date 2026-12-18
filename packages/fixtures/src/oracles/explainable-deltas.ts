import {
  roundRationalHalfUp,
  wholeDollars,
  wholeDollarsFromBigInt,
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
  | 'REGISTERED_UPSTREAM_GAP';

/** Registered upstream oracle provision gap tracked to a pinned upstream issue. */
export interface RegisteredUpstreamProvisionGap {
  readonly id: string;
  readonly description: string;
  readonly upstreamIssueRef: string;
  readonly expectedDeltaDollars: WholeDollars;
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
 * Evaluates continuous piecewise-linear bracket tax at an exact rational dollar amount
 * `amountNum / amountDen` and applies IRS `HALF_UP` whole-dollar rounding once.
 */
export function computeContinuousBracketTaxAtRational(
  amountNum: bigint,
  amountDen: bigint,
  brackets: readonly TaxBracketStep[]
): WholeDollars {
  if (amountDen <= 0n) {
    throw new RangeError('amountDen must be positive');
  }
  if (amountNum <= 0n) {
    return wholeDollars(0);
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

  return wholeDollarsFromBigInt(roundRationalHalfUp(taxNum, amountDen * 10_000n));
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
 * Reconciles `@taxir/calc` whole-dollar output against an open microsimulation oracle.
 * Enforces strict `$0` exact equality above `$100k` and allows non-zero differences
 * below `$100k` ONLY when matched exactly by `taxTableMidpointDelta` / `qdcgtwMidpointDelta`
 * (or a registered upstream provision gap).
 */
export function reconcileOracleDelta(input: OracleReconciliationInput): OracleReconciliationResult {
  const rawDeltaDollars = wholeDollars(input.actualDollars - input.oracleDollars);
  const prefDollars = input.preferentialIncomeDollars ?? wholeDollars(0);

  const midpointDelta =
    input.lineId === 'regularTax' || input.lineId === 'totalTax'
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
    category = 'REGISTERED_UPSTREAM_GAP';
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
  } else if (category === 'REGISTERED_UPSTREAM_GAP' && input.registeredGap !== undefined) {
    reason =
      `${input.lineId}: reconciled via registered gap ${input.registeredGap.id} ` +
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
