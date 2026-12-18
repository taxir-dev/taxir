import type { $brand } from 'zod';

/** Nominal brand helper aligned with Zod v4 `$brand` output types. */
export type Brand<T, B extends string> = T & $brand<B>;

/** Exact monetary amount in integer U.S. cents (1/100 USD). */
export type Cents = Brand<number, 'Cents'>;

/** Exact monetary amount in integer U.S. whole dollars. */
export type WholeDollars = Brand<number, 'WholeDollars'>;

/** Exact rate in integer basis points (1 bps = 0.01% = 1/10,000). */
export type RateBps = Brand<number, 'RateBps'>;

/** Exact foreign-currency amount in integer minor units (e.g., pence, centimes). */
export type ForeignAmount = Brand<number, 'ForeignAmount'>;

/** Exact reduced rational number represented with BigInt numerator and positive denominator. */
export interface Rational {
  readonly num: bigint;
  readonly den: bigint;
}

const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Validates that `value` is a finite IEEE-754 safe integer and normalizes `-0` to `0`.
 */
export function assertSafeInteger(value: number, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be a safe integer, received ${String(value)}`);
  }
  return value === 0 ? 0 : value;
}

/** Constructs a branded `Cents` integer after safe-integer validation. */
export function cents(value: number): Cents {
  return assertSafeInteger(value, 'Cents') as Cents;
}

/** Constructs a branded `WholeDollars` integer after safe-integer validation. */
export function wholeDollars(value: number): WholeDollars {
  return assertSafeInteger(value, 'WholeDollars') as WholeDollars;
}

/** Constructs a branded `RateBps` integer after safe-integer validation. */
export function rateBps(value: number): RateBps {
  return assertSafeInteger(value, 'RateBps') as RateBps;
}

/** Constructs a branded `ForeignAmount` integer after safe-integer validation. */
export function foreignAmount(value: number): ForeignAmount {
  return assertSafeInteger(value, 'ForeignAmount') as ForeignAmount;
}

/** Runtime type guard checking whether a value is a safe-integer `Cents`. */
export function isCents(value: unknown): value is Cents {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/** Runtime type guard checking whether a value is a safe-integer `WholeDollars`. */
export function isWholeDollars(value: unknown): value is WholeDollars {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/** Runtime type guard checking whether a value is a safe-integer `RateBps`. */
export function isRateBps(value: unknown): value is RateBps {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/** Runtime type guard checking whether a value is a safe-integer `ForeignAmount`. */
export function isForeignAmount(value: unknown): value is ForeignAmount {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/** Canonical zero `Cents`. */
export const ZERO_CENTS: Cents = cents(0);

/** Canonical zero `WholeDollars`. */
export const ZERO_DOLLARS: WholeDollars = wholeDollars(0);

/** Converts a `bigint` to branded `Cents`, throwing `RangeError` if outside safe-integer bounds. */
export function centsFromBigInt(value: bigint): Cents {
  if (value < MIN_SAFE_BIGINT || value > MAX_SAFE_BIGINT) {
    throw new RangeError(`Cents value ${value.toString()} exceeds safe integer bounds`);
  }
  const num = Number(value);
  return (num === 0 ? 0 : num) as Cents;
}

/** Converts a `bigint` to branded `WholeDollars`, throwing `RangeError` if outside safe-integer bounds. */
export function wholeDollarsFromBigInt(value: bigint): WholeDollars {
  if (value < MIN_SAFE_BIGINT || value > MAX_SAFE_BIGINT) {
    throw new RangeError(`WholeDollars value ${value.toString()} exceeds safe integer bounds`);
  }
  const num = Number(value);
  return (num === 0 ? 0 : num) as WholeDollars;
}

/** Converts `WholeDollars` into exact `Cents` (`dollars * 100`). */
export function dollarsToCents(dollars: WholeDollars): Cents {
  assertSafeInteger(dollars, 'WholeDollars');
  return centsFromBigInt(BigInt(dollars) * 100n);
}

/** Sums zero or more `Cents` values using exact `BigInt` accumulation. */
export function addCents(...values: readonly Cents[]): Cents {
  let total = 0n;
  for (const value of values) {
    assertSafeInteger(value, 'Cents');
    total += BigInt(value);
  }
  return centsFromBigInt(total);
}

/** Computes `a - b` in exact `Cents`. */
export function subCents(a: Cents, b: Cents): Cents {
  assertSafeInteger(a, 'Cents');
  assertSafeInteger(b, 'Cents');
  return centsFromBigInt(BigInt(a) - BigInt(b));
}

/** Negates a `Cents` amount safely (normalizing `-0` to `0`). */
export function negateCents(a: Cents): Cents {
  assertSafeInteger(a, 'Cents');
  return centsFromBigInt(-BigInt(a));
}

/** Returns the absolute value of a `Cents` amount. */
export function absCents(a: Cents): Cents {
  assertSafeInteger(a, 'Cents');
  const v = BigInt(a);
  return centsFromBigInt(v < 0n ? -v : v);
}

/** Returns the smaller of two `Cents` amounts. */
export function minCents(a: Cents, b: Cents): Cents {
  assertSafeInteger(a, 'Cents');
  assertSafeInteger(b, 'Cents');
  return a <= b ? cents(a) : cents(b);
}

/** Returns the larger of two `Cents` amounts. */
export function maxCents(a: Cents, b: Cents): Cents {
  assertSafeInteger(a, 'Cents');
  assertSafeInteger(b, 'Cents');
  return a >= b ? cents(a) : cents(b);
}

/** Clamps a `Cents` amount into `[min, max]`. */
export function clampCents(val: Cents, min: Cents, max: Cents): Cents {
  assertSafeInteger(val, 'Cents');
  assertSafeInteger(min, 'Cents');
  assertSafeInteger(max, 'Cents');
  if (min > max) {
    throw new RangeError(`clampCents min (${min}) must be <= max (${max})`);
  }
  return minCents(max, maxCents(min, val));
}

/** Sums zero or more `WholeDollars` values using exact `BigInt` accumulation. */
export function addDollars(...values: readonly WholeDollars[]): WholeDollars {
  let total = 0n;
  for (const value of values) {
    assertSafeInteger(value, 'WholeDollars');
    total += BigInt(value);
  }
  return wholeDollarsFromBigInt(total);
}

/** Computes `a - b` in exact `WholeDollars`. */
export function subDollars(a: WholeDollars, b: WholeDollars): WholeDollars {
  assertSafeInteger(a, 'WholeDollars');
  assertSafeInteger(b, 'WholeDollars');
  return wholeDollarsFromBigInt(BigInt(a) - BigInt(b));
}

/** Returns the smaller of two `WholeDollars` amounts. */
export function minDollars(a: WholeDollars, b: WholeDollars): WholeDollars {
  assertSafeInteger(a, 'WholeDollars');
  assertSafeInteger(b, 'WholeDollars');
  return a <= b ? wholeDollars(a) : wholeDollars(b);
}

/** Returns the larger of two `WholeDollars` amounts. */
export function maxDollars(a: WholeDollars, b: WholeDollars): WholeDollars {
  assertSafeInteger(a, 'WholeDollars');
  assertSafeInteger(b, 'WholeDollars');
  return a >= b ? wholeDollars(a) : wholeDollars(b);
}

/** Clamps a `WholeDollars` amount into `[min, max]`. */
export function clampDollars(val: WholeDollars, min: WholeDollars, max: WholeDollars): WholeDollars {
  assertSafeInteger(val, 'WholeDollars');
  assertSafeInteger(min, 'WholeDollars');
  assertSafeInteger(max, 'WholeDollars');
  if (min > max) {
    throw new RangeError(`clampDollars min (${min}) must be <= max (${max})`);
  }
  return minDollars(max, maxDollars(min, val));
}

/** Computes the non-negative greatest common divisor of two `bigint` values. */
export function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

/** Constructs a reduced `Rational` with strictly positive denominator. */
export function rational(num: bigint, den = 1n): Rational {
  if (den === 0n) {
    throw new RangeError('Rational denominator cannot be zero');
  }
  let n = num;
  let d = den;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  if (n === 0n) {
    return { num: 0n, den: 1n };
  }
  const divisor = gcdBigInt(n, d);
  return { num: n / divisor, den: d / divisor };
}

/** Adds two exact `Rational` values. */
export function addRational(a: Rational, b: Rational): Rational {
  return rational(a.num * b.den + b.num * a.den, a.den * b.den);
}

/** Subtracts two exact `Rational` values (`a - b`). */
export function subRational(a: Rational, b: Rational): Rational {
  return rational(a.num * b.den - b.num * a.den, a.den * b.den);
}

/** Multiplies two exact `Rational` values. */
export function mulRational(a: Rational, b: Rational): Rational {
  return rational(a.num * b.num, a.den * b.den);
}

/** Divides two exact `Rational` values (`a / b`). */
export function divRational(a: Rational, b: Rational): Rational {
  if (b.num === 0n) {
    throw new RangeError('Division by zero rational');
  }
  return rational(a.num * b.den, a.den * b.num);
}

/**
 * Rounds an exact rational `num / den` to the nearest integer using IRS `HALF_UP`
 * (ties at `|r| / |den| === 1/2` round away from zero).
 */
export function roundRationalHalfUp(num: bigint, den: bigint): bigint {
  if (den === 0n) {
    throw new RangeError('Denominator cannot be zero in roundRationalHalfUp');
  }
  let n = num;
  let d = den;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  if (n === 0n) {
    return 0n;
  }
  const sign = n < 0n ? -1n : 1n;
  const absNum = n < 0n ? -n : n;
  const quotient = absNum / d;
  const remainder = absNum % d;
  return sign * (remainder * 2n >= d ? quotient + 1n : quotient);
}

/**
 * Applies IRS `HALF_UP` whole-dollar rounding to an exact `Cents` amount
 * (`$0.50` -> `$1`, `-$0.50` -> `-$1`, `$0.49` -> `$0`).
 */
export function roundCentsToDollars(amount: Cents): WholeDollars {
  assertSafeInteger(amount, 'Cents');
  return wholeDollarsFromBigInt(roundRationalHalfUp(BigInt(amount), 100n));
}

/** Multiplies `Cents` by an exact rational `num / den` and rounds `HALF_UP` to `Cents`. */
export function multiplyCentsByRational(amount: Cents, num: bigint, den: bigint): Cents {
  assertSafeInteger(amount, 'Cents');
  return centsFromBigInt(roundRationalHalfUp(BigInt(amount) * num, den));
}

/** Multiplies `Cents` by integer basis points (`bps / 10,000`) and rounds `HALF_UP` to `Cents`. */
export function multiplyCentsByRateBps(amount: Cents, bps: RateBps): Cents {
  assertSafeInteger(bps, 'RateBps');
  return multiplyCentsByRational(amount, BigInt(bps), 10_000n);
}

/** Multiplies `WholeDollars` by an exact rational `num / den` and rounds `HALF_UP` to `WholeDollars`. */
export function multiplyDollarsByRationalToDollars(
  amount: WholeDollars,
  num: bigint,
  den: bigint
): WholeDollars {
  assertSafeInteger(amount, 'WholeDollars');
  return wholeDollarsFromBigInt(roundRationalHalfUp(BigInt(amount) * num, den));
}

/** Multiplies `WholeDollars` by integer basis points (`bps / 10,000`) and returns rounded `Cents`. */
export function multiplyDollarsByRateBpsToCents(amount: WholeDollars, bps: RateBps): Cents {
  assertSafeInteger(amount, 'WholeDollars');
  assertSafeInteger(bps, 'RateBps');
  return centsFromBigInt(roundRationalHalfUp(BigInt(amount) * BigInt(bps), 100n));
}

/** Multiplies `WholeDollars` by integer basis points (`bps / 10,000`) and returns rounded `WholeDollars`. */
export function multiplyDollarsByRateBpsToDollars(amount: WholeDollars, bps: RateBps): WholeDollars {
  assertSafeInteger(amount, 'WholeDollars');
  assertSafeInteger(bps, 'RateBps');
  return wholeDollarsFromBigInt(roundRationalHalfUp(BigInt(amount) * BigInt(bps), 10_000n));
}
