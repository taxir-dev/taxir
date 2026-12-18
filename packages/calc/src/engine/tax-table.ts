import type {
  AuthorityRef,
  Cents,
  FilingStatus,
  Rational,
  TaxBracketStep,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  assertSafeInteger,
  centsFromBigInt,
  rational,
  roundRationalHalfUp,
  wholeDollarsFromBigInt,
} from '@taxir/core';

/** Half-open IRS Tax Table bracket `[lowerBoundDollars, upperBoundDollars)` and midpoint. */
export interface TaxTableInterval {
  readonly lowerBoundDollars: WholeDollars;
  readonly upperBoundDollars: WholeDollars;
  readonly midpointDollars: Rational;
}

/** Result of IRC § 3 regular ordinary income tax computation. */
export interface RegularTaxResult {
  readonly method: 'TAX_TABLE' | 'TAX_COMPUTATION_WORKSHEET';
  readonly taxableIncomeDollars: WholeDollars;
  readonly interval?: TaxTableInterval;
  readonly exactTaxDollars: Rational;
  readonly rawValueCents: Cents;
  readonly taxDollars: WholeDollars;
  readonly authorityRef: AuthorityRef;
}

/**
 * Resolves the official IRS Form 1040 Tax Table half-open interval
 * `[lowerBoundDollars, upperBoundDollars)` and exact rational midpoint for
 * `0 <= taxableIncomeDollars < ceilingDollars`, or `null` when outside the table range:
 * - `$0–$4` -> midpoint `$0`
 * - `$5–$14` -> midpoint `$10`
 * - `$15–$24` -> midpoint `$20`
 * - `$25` steps in `[25, 3000)` -> midpoint `(2 * start + 25) / 2`
 * - `$50` steps in `[3000, ceilingDollars)` -> midpoint `start + 25`
 */
export function getTaxTableInterval(
  taxableIncomeDollars: WholeDollars,
  ceilingDollars: WholeDollars
): TaxTableInterval | null {
  const validTi = assertSafeInteger(taxableIncomeDollars, 'taxableIncomeDollars');
  const validCeiling = assertSafeInteger(ceilingDollars, 'ceilingDollars');
  const ti = BigInt(validTi);
  const ceiling = BigInt(validCeiling);

  if (ti < 0n || ti >= ceiling) {
    return null;
  }

  if (ti < 5n) {
    return Object.freeze({
      lowerBoundDollars: wholeDollarsFromBigInt(0n),
      upperBoundDollars: wholeDollarsFromBigInt(5n),
      midpointDollars: rational(0n, 1n),
    });
  }

  if (ti < 15n) {
    return Object.freeze({
      lowerBoundDollars: wholeDollarsFromBigInt(5n),
      upperBoundDollars: wholeDollarsFromBigInt(15n),
      midpointDollars: rational(10n, 1n),
    });
  }

  if (ti < 25n) {
    return Object.freeze({
      lowerBoundDollars: wholeDollarsFromBigInt(15n),
      upperBoundDollars: wholeDollarsFromBigInt(25n),
      midpointDollars: rational(20n, 1n),
    });
  }

  if (ti < 3_000n) {
    const start = (ti / 25n) * 25n;
    const upper = start + 25n < ceiling ? start + 25n : ceiling;
    return Object.freeze({
      lowerBoundDollars: wholeDollarsFromBigInt(start),
      upperBoundDollars: wholeDollarsFromBigInt(upper),
      midpointDollars: rational(2n * start + 25n, 2n),
    });
  }

  const start = (ti / 50n) * 50n;
  const upper = start + 50n < ceiling ? start + 50n : ceiling;
  return Object.freeze({
    lowerBoundDollars: wholeDollarsFromBigInt(start),
    upperBoundDollars: wholeDollarsFromBigInt(upper),
    midpointDollars: rational(start + 25n, 1n),
  });
}

/**
 * Evaluates progressive ordinary income tax over a `TaxBracketStep[]` schedule
 * for an exact `Rational` dollar amount, returning an exact `Rational` dollar tax.
 */
export function computeContinuousBracketTaxRational(
  amountDollars: Rational,
  brackets: readonly TaxBracketStep[]
): Rational {
  if (amountDollars.den <= 0n) {
    throw new RangeError('Rational denominator must be strictly positive');
  }
  if (amountDollars.num <= 0n) {
    return rational(0n, 1n);
  }

  let taxNum = 0n;
  const den = amountDollars.den;

  for (const step of brackets) {
    const minScaled = BigInt(step.minDollars) * den;
    if (amountDollars.num <= minScaled) {
      break;
    }

    let upperScaled = amountDollars.num;
    if (step.maxDollars !== null) {
      const maxScaled = BigInt(step.maxDollars) * den;
      if (maxScaled < upperScaled) {
        upperScaled = maxScaled;
      }
    }

    if (upperScaled > minScaled) {
      taxNum += (upperScaled - minScaled) * BigInt(step.rateBps);
    }
  }

  return rational(taxNum, den * 10_000n);
}

/**
 * Computes IRC § 3 regular ordinary income tax strictly splitting at
 * `ruleset.scopeGates.taxTableCeilingDollars.value` (`$100,000`):
 * - `< $100,000`: IRS Tax Table interval midpoint evaluated in exact `BigInt` rationals
 *   and rounded `HALF_UP` to whole dollars.
 * - `>= $100,000`: Tax Computation Worksheet evaluated in exact `BigInt` rationals and
 *   rounded `HALF_UP` once at the output line.
 */
export function computeRegularTax(
  taxableIncomeDollars: WholeDollars,
  filingStatus: FilingStatus,
  ruleset: TaxYearRuleset
): RegularTaxResult {
  const validTi = assertSafeInteger(taxableIncomeDollars, 'taxableIncomeDollars');
  const ceiling = ruleset.scopeGates.taxTableCeilingDollars.value;
  const brackets = ruleset.ordinaryBrackets[filingStatus];
  const taxTableAuthority = ruleset.scopeGates.taxTableCeilingDollars.authority;
  const worksheetAuthority = brackets[0]!.authority;

  if (validTi <= 0) {
    const interval = getTaxTableInterval(ZERO_DOLLARS, ceiling) ?? undefined;
    return Object.freeze({
      method: 'TAX_TABLE',
      taxableIncomeDollars: ZERO_DOLLARS,
      ...(interval !== undefined ? { interval } : {}),
      exactTaxDollars: rational(0n, 1n),
      rawValueCents: ZERO_CENTS,
      taxDollars: ZERO_DOLLARS,
      authorityRef: taxTableAuthority,
    });
  }

  if (validTi < ceiling) {
    const tiDollars = wholeDollarsFromBigInt(BigInt(validTi));
    const interval = getTaxTableInterval(tiDollars, ceiling);
    if (interval === null) {
      throw new Error(`Expected Tax Table interval for taxable income ${String(validTi)}`);
    }
    const exactTaxDollars =
      validTi < 5
        ? rational(0n, 1n)
        : computeContinuousBracketTaxRational(interval.midpointDollars, brackets);
    const taxDollars = wholeDollarsFromBigInt(
      roundRationalHalfUp(exactTaxDollars.num, exactTaxDollars.den)
    );
    const rawValueCents = centsFromBigInt(
      roundRationalHalfUp(exactTaxDollars.num * 100n, exactTaxDollars.den)
    );

    return Object.freeze({
      method: 'TAX_TABLE',
      taxableIncomeDollars: tiDollars,
      interval,
      exactTaxDollars,
      rawValueCents,
      taxDollars,
      authorityRef: taxTableAuthority,
    });
  }

  const tiDollars = wholeDollarsFromBigInt(BigInt(validTi));
  const exactTaxDollars = computeContinuousBracketTaxRational(
    rational(BigInt(validTi), 1n),
    brackets
  );
  const taxDollars = wholeDollarsFromBigInt(
    roundRationalHalfUp(exactTaxDollars.num, exactTaxDollars.den)
  );
  const rawValueCents = centsFromBigInt(
    roundRationalHalfUp(exactTaxDollars.num * 100n, exactTaxDollars.den)
  );

  return Object.freeze({
    method: 'TAX_COMPUTATION_WORKSHEET',
    taxableIncomeDollars: tiDollars,
    exactTaxDollars,
    rawValueCents,
    taxDollars,
    authorityRef: worksheetAuthority,
  });
}
