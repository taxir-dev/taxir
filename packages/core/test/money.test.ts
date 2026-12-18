import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  absCents,
  addCents,
  addDollars,
  addRational,
  assetRef,
  bizRef,
  cents,
  clampCents,
  depRef,
  divRational,
  dollarsToCents,
  employerRef,
  f1099rRef,
  foreignAmount,
  isCents,
  isForeignAmount,
  isOpaqueRef,
  isRateBps,
  isWholeDollars,
  lotRef,
  maxCents,
  minCents,
  mulRational,
  multiplyCentsByRateBps,
  multiplyCentsByRational,
  multiplyDollarsByRateBpsToCents,
  multiplyDollarsByRateBpsToDollars,
  multiplyDollarsByRationalToDollars,
  negateCents,
  payerRef,
  rateBps,
  rational,
  rentalRef,
  roundCentsToDollars,
  roundRationalHalfUp,
  subCents,
  subDollars,
  subRational,
  w2Ref,
  wholeDollars,
} from '../src/index.js';

describe('Branded numeric types & exact integer/BigInt arithmetic', () => {
  it('constructs valid safe integers and normalizes -0 to +0', () => {
    expect(Object.is(cents(-0), 0)).toBe(true);
    expect(Object.is(wholeDollars(-0), 0)).toBe(true);
    expect(Object.is(rateBps(-0), 0)).toBe(true);
    expect(Object.is(foreignAmount(-0), 0)).toBe(true);

    expect(isCents(12_345)).toBe(true);
    expect(isWholeDollars(100)).toBe(true);
    expect(isRateBps(620)).toBe(true);
    expect(isForeignAmount(-500)).toBe(true);
  });

  it('rejects floats, NaN, Infinity, and unsafe integers', () => {
    for (const bad of [1.5, Number.NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => cents(bad)).toThrow(RangeError);
      expect(() => wholeDollars(bad)).toThrow(RangeError);
      expect(() => rateBps(bad)).toThrow(RangeError);
      expect(() => foreignAmount(bad)).toThrow(RangeError);
      expect(isCents(bad)).toBe(false);
    }
  });

  it('performs exact integer Cents and WholeDollars arithmetic and throws on safe-integer overflow', () => {
    expect(addCents(cents(4_000_040), cents(4_000_040))).toBe(8_000_080);
    expect(subCents(cents(500), cents(750))).toBe(-250);
    expect(negateCents(cents(-250))).toBe(250);
    expect(absCents(cents(-250))).toBe(250);
    expect(minCents(cents(10), cents(20))).toBe(10);
    expect(maxCents(cents(10), cents(20))).toBe(20);
    expect(clampCents(cents(50), cents(0), cents(30))).toBe(30);
    expect(dollarsToCents(wholeDollars(184_500))).toBe(18_450_000);
    expect(addDollars(wholeDollars(100), wholeDollars(250))).toBe(350);
    expect(subDollars(wholeDollars(100), wholeDollars(250))).toBe(-150);

    expect(() =>
      addCents(cents(Number.MAX_SAFE_INTEGER), cents(1))
    ).toThrow(RangeError);
  });
});

describe('IRS HALF_UP rounding & exact rational math', () => {
  it('rounds positive and negative half-dollar boundaries away from zero (no -0)', () => {
    expect(roundCentsToDollars(cents(0))).toBe(0);
    expect(roundCentsToDollars(cents(49))).toBe(0);
    expect(roundCentsToDollars(cents(50))).toBe(1);
    expect(roundCentsToDollars(cents(51))).toBe(1);
    expect(roundCentsToDollars(cents(149))).toBe(1);
    expect(roundCentsToDollars(cents(150))).toBe(2);
    expect(roundCentsToDollars(cents(250))).toBe(3);

    expect(Object.is(roundCentsToDollars(cents(-49)), 0)).toBe(true);
    expect(roundCentsToDollars(cents(-50))).toBe(-1);
    expect(roundCentsToDollars(cents(-51))).toBe(-1);
    expect(roundCentsToDollars(cents(-150))).toBe(-2);
    expect(roundCentsToDollars(cents(-250))).toBe(-3);
  });

  it('implements aggregate-first W-2 rounding per IRS Form 1040 instructions ($40,000.40 + $40,000.40 -> $80,001)', () => {
    const w2A = cents(4_000_040);
    const w2B = cents(4_000_040);
    expect(roundCentsToDollars(addCents(w2A, w2B))).toBe(80_001);
  });

  it('computes exact BigInt rationals and HALF_UP products (e.g., IRC § 68 2/37 and Sch SE 92.35%)', () => {
    const r1 = rational(2n, 37n);
    const r2 = rational(9235n, 10_000n);
    expect(r2).toEqual({ num: 1847n, den: 2000n });
    expect(addRational(rational(1n, 2n), rational(1n, 3n))).toEqual({ num: 5n, den: 6n });
    expect(subRational(rational(1n, 2n), rational(1n, 3n))).toEqual({ num: 1n, den: 6n });
    expect(mulRational(r1, rational(37n, 2n))).toEqual({ num: 1n, den: 1n });
    expect(divRational(rational(3n, 4n), rational(3n, 2n))).toEqual({ num: 1n, den: 2n });

    expect(multiplyCentsByRational(cents(3_700), 2n, 37n)).toBe(200);
    expect(multiplyCentsByRateBps(cents(10_000), rateBps(620))).toBe(620);
    expect(multiplyDollarsByRationalToDollars(wholeDollars(37_000), 2n, 37n)).toBe(2_000);
    expect(multiplyDollarsByRateBpsToCents(wholeDollars(184_500), rateBps(620))).toBe(1_143_900);
    expect(multiplyDollarsByRateBpsToDollars(wholeDollars(1_000), rateBps(50))).toBe(5);
    expect(roundRationalHalfUp(-1n, -2n)).toBe(1n);
    expect(() => roundRationalHalfUp(1n, 0n)).toThrow(RangeError);
  });

  it('property: roundCentsToDollars is odd (-round(x) === round(-x)) and monotone', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }), (c) => {
        const rounded = roundCentsToDollars(cents(c));
        const negRounded = roundCentsToDollars(cents(-c));
        expect(rounded + negRounded).toBe(0);
        expect(roundCentsToDollars(cents(c + 100))).toBe(rounded + 1);
      })
    );
  });
});

describe('Opaque *_ref constructors', () => {
  it('accepts valid ^[a-z][a-z0-9_]{1,23}$ refs across all 9 canonical types including f1099r_ref', () => {
    expect(w2Ref('w2_1')).toBe('w2_1');
    expect(employerRef('emp_1')).toBe('emp_1');
    expect(payerRef('payer_1')).toBe('payer_1');
    expect(lotRef('lot_1')).toBe('lot_1');
    expect(bizRef('biz_1')).toBe('biz_1');
    expect(rentalRef('rental_1')).toBe('rental_1');
    expect(depRef('dep_1')).toBe('dep_1');
    expect(assetRef('asset_1')).toBe('asset_1');
    expect(f1099rRef('f1099r_1')).toBe('f1099r_1');
    expect(isOpaqueRef('a1')).toBe(true);
    expect(isOpaqueRef('a'.repeat(24))).toBe(true);
  });

  it('rejects invalid *_ref formats (uppercase, hyphens, too short, >24 chars, leading digit)', () => {
    for (const bad of ['a', '1abc', 'W2_1', 'emp-1', 'a'.repeat(25), 'emp 1']) {
      expect(isOpaqueRef(bad)).toBe(false);
      expect(() => w2Ref(bad)).toThrow(RangeError);
      expect(() => f1099rRef(bad)).toThrow(RangeError);
    }
  });
});
