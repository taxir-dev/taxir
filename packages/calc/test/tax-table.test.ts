import { FILING_STATUSES, getRuleset, wholeDollars } from '@taxir/core';
import { describe, expect, it } from 'vitest';
import { computeRegularTax, getTaxTableInterval } from '../src/index.js';

describe('IRC § 3 Tax Table (< $100,000) vs. Tax Computation Worksheet (>= $100,000)', () => {
  const r2026 = getRuleset(2026);
  const r2025 = getRuleset(2025);

  it('implements exact IRS Tax Table half-open interval granularity from $0 to $99,999', () => {
    const ceiling = r2026.scopeGates.taxTableCeilingDollars.value;

    expect(getTaxTableInterval(wholeDollars(0), ceiling)).toEqual({
      lowerBoundDollars: 0,
      upperBoundDollars: 5,
      midpointDollars: { num: 0n, den: 1n },
    });
    expect(getTaxTableInterval(wholeDollars(4), ceiling)).toEqual({
      lowerBoundDollars: 0,
      upperBoundDollars: 5,
      midpointDollars: { num: 0n, den: 1n },
    });
    expect(getTaxTableInterval(wholeDollars(5), ceiling)).toEqual({
      lowerBoundDollars: 5,
      upperBoundDollars: 15,
      midpointDollars: { num: 10n, den: 1n },
    });
    expect(getTaxTableInterval(wholeDollars(14), ceiling)).toEqual({
      lowerBoundDollars: 5,
      upperBoundDollars: 15,
      midpointDollars: { num: 10n, den: 1n },
    });
    expect(getTaxTableInterval(wholeDollars(15), ceiling)).toEqual({
      lowerBoundDollars: 15,
      upperBoundDollars: 25,
      midpointDollars: { num: 20n, den: 1n },
    });
    expect(getTaxTableInterval(wholeDollars(24), ceiling)).toEqual({
      lowerBoundDollars: 15,
      upperBoundDollars: 25,
      midpointDollars: { num: 20n, den: 1n },
    });
    expect(getTaxTableInterval(wholeDollars(25), ceiling)).toEqual({
      lowerBoundDollars: 25,
      upperBoundDollars: 50,
      midpointDollars: { num: 75n, den: 2n },
    });
    expect(getTaxTableInterval(wholeDollars(2_999), ceiling)).toEqual({
      lowerBoundDollars: 2_975,
      upperBoundDollars: 3_000,
      midpointDollars: { num: 5_975n, den: 2n },
    });
    expect(getTaxTableInterval(wholeDollars(3_000), ceiling)).toEqual({
      lowerBoundDollars: 3_000,
      upperBoundDollars: 3_050,
      midpointDollars: { num: 3_025n, den: 1n },
    });
    expect(getTaxTableInterval(wholeDollars(99_999), ceiling)).toEqual({
      lowerBoundDollars: 99_950,
      upperBoundDollars: 100_000,
      midpointDollars: { num: 99_975n, den: 1n },
    });
    expect(getTaxTableInterval(wholeDollars(100_000), ceiling)).toBeNull();
  });

  it('evaluates low-dollar Tax Table cells with exact BigInt rational HALF_UP rounding', () => {
    expect(computeRegularTax(wholeDollars(0), 'SINGLE', r2026).taxDollars).toBe(0);
    expect(computeRegularTax(wholeDollars(4), 'SINGLE', r2026).taxDollars).toBe(0);
    expect(computeRegularTax(wholeDollars(5), 'SINGLE', r2026).taxDollars).toBe(1);
    expect(computeRegularTax(wholeDollars(14), 'SINGLE', r2026).taxDollars).toBe(1);
    expect(computeRegularTax(wholeDollars(15), 'SINGLE', r2026).taxDollars).toBe(2);
    expect(computeRegularTax(wholeDollars(25), 'SINGLE', r2026).taxDollars).toBe(4); // 37.5 * 10% = 3.75 -> 4
    expect(computeRegularTax(wholeDollars(50), 'SINGLE', r2026).taxDollars).toBe(6); // 62.5 * 10% = 6.25 -> 6
    expect(computeRegularTax(wholeDollars(2_999), 'SINGLE', r2026).taxDollars).toBe(299); // 298.75 -> 299
    expect(computeRegularTax(wholeDollars(3_000), 'SINGLE', r2026).taxDollars).toBe(303); // 302.50 -> 303
  });

  it('matches exact $99,975 / $99,999 Tax Table vs $100,000 / $100,050 Worksheet cliff across all 5 statuses (TY 2026)', () => {
    const expected2026 = {
      SINGLE: { t99975: 16_707, t99999: 16_707, t100000: 16_712, t100050: 16_723 },
      MFJ: { t99975: 11_501, t99999: 11_501, t100000: 11_504, t100050: 11_510 },
      QSS: { t99975: 11_501, t99999: 11_501, t100000: 11_504, t100050: 11_510 },
      MFS: { t99975: 16_707, t99999: 16_707, t100000: 16_712, t100050: 16_723 },
      HOH: { t99975: 14_896, t99999: 14_896, t100000: 14_901, t100050: 14_912 },
    } as const;

    for (const status of FILING_STATUSES) {
      const r99975 = computeRegularTax(wholeDollars(99_975), status, r2026);
      const r99999 = computeRegularTax(wholeDollars(99_999), status, r2026);
      const r100000 = computeRegularTax(wholeDollars(100_000), status, r2026);
      const r100050 = computeRegularTax(wholeDollars(100_050), status, r2026);

      expect(r99975.method).toBe('TAX_TABLE');
      expect(r99999.method).toBe('TAX_TABLE');
      expect(r100000.method).toBe('TAX_COMPUTATION_WORKSHEET');
      expect(r100050.method).toBe('TAX_COMPUTATION_WORKSHEET');

      expect(r99975.taxDollars).toBe(expected2026[status].t99975);
      expect(r99999.taxDollars).toBe(expected2026[status].t99999);
      expect(r100000.taxDollars).toBe(expected2026[status].t100000);
      expect(r100050.taxDollars).toBe(expected2026[status].t100050);
    }
  });

  it('computes TY 2025 $99,999 vs $100,000 cliff and top-bracket Worksheet taxes for both TY 2025 & TY 2026', () => {
    const r25Low = computeRegularTax(wholeDollars(99_999), 'SINGLE', r2025);
    const r25High = computeRegularTax(wholeDollars(100_000), 'SINGLE', r2025);
    expect(r25Low.method).toBe('TAX_TABLE');
    expect(r25Low.taxDollars).toBe(16_909);
    expect(r25High.method).toBe('TAX_COMPUTATION_WORKSHEET');
    expect(r25High.taxDollars).toBe(16_914);

    // TY 2026 SINGLE at $700,000 (hits 37% over $640,600)
    // 12400*0.10 + 38000*0.12 + 55300*0.22 + 96075*0.24 + 54450*0.32 + 384375*0.35 + 59400*0.37
    // = 1240 + 4560 + 12166 + 23058 + 17424 + 134531.25 + 21978 = 214,957.25 -> 214,957
    const r26Top = computeRegularTax(wholeDollars(700_000), 'SINGLE', r2026);
    expect(r26Top.method).toBe('TAX_COMPUTATION_WORKSHEET');
    expect(r26Top.taxDollars).toBe(214_957);
  });
});
