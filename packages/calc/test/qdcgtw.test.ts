import { FILING_STATUSES, getRuleset, wholeDollars } from '@taxir/core';
import { describe, expect, it } from 'vitest';
import { computeQdcgtw } from '../src/index.js';

describe('Qualified Dividends & Capital Gain Tax Worksheet (QDCGTW)', () => {
  const r2026 = getRuleset(2026);
  const r2025 = getRuleset(2025);

  it('stacks 0% -> 15% with < $100,000 Tax Table lookup on ordinary portion and total income (TY 2026 SINGLE)', () => {
    const res = computeQdcgtw({
      taxableIncomeDollars: wholeDollars(80_000),
      qualifiedDividendsDollars: wholeDollars(40_000),
      capitalGainDistributionsDollars: wholeDollars(0),
      filingStatus: 'SINGLE',
      ruleset: r2026,
    });

    expect(res.line5OrdinaryIncome).toBe(40_000);
    expect(res.line9TaxedAt0Pct).toBe(9_450);
    expect(res.line17TaxedAt15Pct).toBe(30_550);
    expect(res.line20TaxedAt20Pct).toBe(0);
    expect(res.line22OrdinaryTaxResult.method).toBe('TAX_TABLE');
    expect(res.line22OrdinaryTaxResult.taxDollars).toBe(4_555);
    expect(res.line23WorksheetTaxDollars).toBe(9_138); // 4555 + 4582.50 -> 9138
    expect(res.line24RegularTaxAllIncomeResult.method).toBe('TAX_TABLE');
    expect(res.line24RegularTaxAllIncomeResult.taxDollars).toBe(12_318);
    expect(res.line25FinalTaxDollars).toBe(9_138);
  });

  it('stacks 0% -> 15% -> 20% using Tax Table on < $100k ordinary portion and Worksheet on >= $100k total (TY 2026 SINGLE)', () => {
    const res = computeQdcgtw({
      taxableIncomeDollars: wholeDollars(600_000),
      qualifiedDividendsDollars: wholeDollars(560_000),
      capitalGainDistributionsDollars: wholeDollars(10_000),
      filingStatus: 'SINGLE',
      ruleset: r2026,
    });

    expect(res.line4TotalPreferential).toBe(570_000);
    expect(res.line5OrdinaryIncome).toBe(30_000);
    expect(res.line9TaxedAt0Pct).toBe(19_450);
    expect(res.line17TaxedAt15Pct).toBe(496_050);
    expect(res.line20TaxedAt20Pct).toBe(54_500);
    expect(res.line22OrdinaryTaxResult.method).toBe('TAX_TABLE');
    expect(res.line22OrdinaryTaxResult.taxDollars).toBe(3_355);
    expect(res.line24RegularTaxAllIncomeResult.method).toBe('TAX_COMPUTATION_WORKSHEET');
    expect(res.line23WorksheetTaxDollars).toBe(88_663); // 3355 + 74407.50 + 10900
    expect(res.line25FinalTaxDollars).toBe(88_663);
  });

  it('uses Tax Computation Worksheet on Line 22 when ordinary portion >= $100,000', () => {
    const res = computeQdcgtw({
      taxableIncomeDollars: wholeDollars(700_000),
      qualifiedDividendsDollars: wholeDollars(100_000),
      capitalGainDistributionsDollars: wholeDollars(0),
      filingStatus: 'SINGLE',
      ruleset: r2026,
    });

    expect(res.line5OrdinaryIncome).toBe(600_000);
    expect(res.line9TaxedAt0Pct).toBe(0);
    expect(res.line17TaxedAt15Pct).toBe(0);
    expect(res.line20TaxedAt20Pct).toBe(100_000);
    expect(res.line22OrdinaryTaxResult.method).toBe('TAX_COMPUTATION_WORKSHEET');
    expect(res.line24RegularTaxAllIncomeResult.method).toBe('TAX_COMPUTATION_WORKSHEET');
    expect(res.line25FinalTaxDollars).toBeLessThan(res.line24RegularTaxAllIncomeResult.taxDollars);
  });

  it('supports all 5 filing statuses across TY 2025 and TY 2026 ruleset ceilings', () => {
    for (const ruleset of [r2025, r2026]) {
      for (const status of FILING_STATUSES) {
        const zeroCeiling = ruleset.qdcgtw[status].zeroRateCeilingDollars;
        const allZeroRate = computeQdcgtw({
          taxableIncomeDollars: zeroCeiling,
          qualifiedDividendsDollars: zeroCeiling,
          capitalGainDistributionsDollars: wholeDollars(0),
          filingStatus: status,
          ruleset,
        });
        expect(allZeroRate.line5OrdinaryIncome).toBe(0);
        expect(allZeroRate.line9TaxedAt0Pct).toBe(zeroCeiling);
        expect(allZeroRate.line17TaxedAt15Pct).toBe(0);
        expect(allZeroRate.line20TaxedAt20Pct).toBe(0);
        expect(allZeroRate.line25FinalTaxDollars).toBe(0);
      }
    }
  });

  it('caps QDCGTW final tax at regular tax on Line 24 when Tax Table rounding favors Line 24', () => {
    // Ordinary income $50,025 (midpoint $50,025 -> $5,755) + $1 QD -> taxable $50,026 (same Tax Table row -> $5,755)
    // Worksheet adds 15% of $1 ($0.15) -> rounds to $5,755; with $3 QD -> $50,028 (same row $5,755) while Worksheet = $5,755.45 -> $5,755;
    // with $4 QD -> $50,029 (same row $5,755) while Worksheet = $5,755 + $0.60 = $5,756 > $5,755!
    const res = computeQdcgtw({
      taxableIncomeDollars: wholeDollars(50_029),
      qualifiedDividendsDollars: wholeDollars(4),
      capitalGainDistributionsDollars: wholeDollars(0),
      filingStatus: 'SINGLE',
      ruleset: r2026,
    });
    expect(res.line23WorksheetTaxDollars).toBe(5_756);
    expect(res.line24RegularTaxAllIncomeResult.taxDollars).toBe(5_755);
    expect(res.line25FinalTaxDollars).toBe(5_755);
  });
});
