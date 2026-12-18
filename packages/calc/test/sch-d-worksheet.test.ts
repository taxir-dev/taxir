import { describe, expect, it } from 'vitest';
import {
  FILING_STATUSES,
  ZERO_DOLLARS,
  getRuleset,
  wholeDollars,
  type FilingStatus,
} from '@taxir/core';
import { computeQdcgtw } from '../src/forms/qdcgtw.js';
import {
  computeScheduleDTaxWorksheet,
  getScheduleDWorksheetLine19Threshold,
} from '../src/forms/sch-d-worksheet.js';

describe('IRS Schedule D Tax Worksheet (Exact BigInt Rationals)', () => {
  it('matches computeQdcgtw identically across all filing statuses and Tax Table / Worksheet boundaries when Line 18 & 19 are zero', () => {
    const scenarios: Array<{
      ti: number;
      qd: number;
      ltcg: number;
    }> = [
      { ti: 35_000, qd: 5_000, ltcg: 5_000 },
      { ti: 75_000, qd: 10_000, ltcg: 15_000 },
      { ti: 150_000, qd: 20_000, ltcg: 30_000 },
      { ti: 650_000, qd: 60_000, ltcg: 140_000 },
    ];

    for (const taxYear of [2025, 2026] as const) {
      const ruleset = getRuleset(taxYear);
      for (const filingStatus of FILING_STATUSES) {
        for (const s of scenarios) {
          const qdcgtw = computeQdcgtw({
            taxableIncomeDollars: wholeDollars(s.ti),
            qualifiedDividendsDollars: wholeDollars(s.qd),
            capitalGainDistributionsDollars: wholeDollars(s.ltcg),
            filingStatus,
            ruleset,
          });
          const schDWs = computeScheduleDTaxWorksheet({
            taxableIncomeDollars: wholeDollars(s.ti),
            qualifiedDividendsDollars: wholeDollars(s.qd),
            scheduleDLine15Dollars: wholeDollars(s.ltcg),
            scheduleDLine16Dollars: wholeDollars(s.ltcg),
            scheduleDLine18Dollars: ZERO_DOLLARS,
            scheduleDLine19Dollars: ZERO_DOLLARS,
            filingStatus,
            ruleset,
          });

          expect(schDWs.line47FinalTaxDollars).toBe(qdcgtw.line25FinalTaxDollars);
        }
      }
    }
  });

  it('derives Line 19 top-of-24%-bracket thresholds accurately for TY 2025 and TY 2026', () => {
    const rules2026 = getRuleset(2026);
    expect(getScheduleDWorksheetLine19Threshold('SINGLE', rules2026)).toBe(201_775);
    expect(getScheduleDWorksheetLine19Threshold('MFS', rules2026)).toBe(201_775);
    expect(getScheduleDWorksheetLine19Threshold('HOH', rules2026)).toBe(201_750);
    expect(getScheduleDWorksheetLine19Threshold('MFJ', rules2026)).toBe(403_550);
    expect(getScheduleDWorksheetLine19Threshold('QSS', rules2026)).toBe(403_550);

    const rules2025 = getRuleset(2025);
    expect(getScheduleDWorksheetLine19Threshold('SINGLE', rules2025)).toBe(197_300);
    expect(getScheduleDWorksheetLine19Threshold('MFJ', rules2025)).toBe(394_600);
  });

  it('taxes 25% unrecaptured § 1250 gain at ordinary rates below the 24% ceiling and caps at 25% above it', () => {
    const rules2026 = getRuleset(2026);

    // Below 24% ceiling ($150k TI, $40k § 1250): ordinary marginal rate <= 24% < 25%, so Line 39 = 0
    const below24 = computeScheduleDTaxWorksheet({
      taxableIncomeDollars: wholeDollars(150_000),
      qualifiedDividendsDollars: ZERO_DOLLARS,
      scheduleDLine15Dollars: wholeDollars(40_000),
      scheduleDLine16Dollars: wholeDollars(40_000),
      scheduleDLine18Dollars: ZERO_DOLLARS,
      scheduleDLine19Dollars: wholeDollars(40_000),
      filingStatus: 'SINGLE',
      ruleset: rules2026,
    });
    expect(below24.line21OrdinaryIncomeTaxBase).toBe(150_000);
    expect(below24.line39TaxedAt25PctSec1250).toBe(0);
    expect(below24.line47FinalTaxDollars).toBe(below24.line46RegularTaxAllIncomeResult.taxDollars);

    // Above 24% ceiling ($250k ordinary + $40k § 1250 + $20k regular LTCG = $310k TI): $69,456
    const above24 = computeScheduleDTaxWorksheet({
      taxableIncomeDollars: wholeDollars(310_000),
      qualifiedDividendsDollars: ZERO_DOLLARS,
      scheduleDLine15Dollars: wholeDollars(60_000),
      scheduleDLine16Dollars: wholeDollars(60_000),
      scheduleDLine18Dollars: ZERO_DOLLARS,
      scheduleDLine19Dollars: wholeDollars(40_000),
      filingStatus: 'SINGLE',
      ruleset: rules2026,
    });
    expect(above24.line21OrdinaryIncomeTaxBase).toBe(250_000);
    expect(above24.line30TaxedAt15Pct).toBe(20_000);
    expect(above24.line39TaxedAt25PctSec1250).toBe(40_000);
    expect(above24.line44OrdinaryTaxResult.method).toBe('TAX_COMPUTATION_WORKSHEET');
    expect(above24.line44OrdinaryTaxResult.taxDollars).toBe(56_456);
    expect(above24.line47FinalTaxDollars).toBe(69_456);
  });

  it('uses Tax Table on Line 44 when ordinary base < $100,000 and handles combined 0%/15%/20%/25%/28% tiers', () => {
    const rules2026 = getRuleset(2026);

    // Ordinary portion < $100k ($70k ordinary) + $25k 15% LTCG + $15k § 1250 -> TI $110k
    // Because ordinary base is pulled up to min(110k, 201,775) = $110k (Line 21), test < $100k total TI:
    const sub100k = computeScheduleDTaxWorksheet({
      taxableIncomeDollars: wholeDollars(90_000),
      qualifiedDividendsDollars: wholeDollars(10_000),
      scheduleDLine15Dollars: wholeDollars(30_000),
      scheduleDLine16Dollars: wholeDollars(30_000),
      scheduleDLine18Dollars: wholeDollars(5_000),
      scheduleDLine19Dollars: wholeDollars(10_000),
      filingStatus: 'SINGLE',
      ruleset: rules2026,
    });
    expect(sub100k.line21OrdinaryIncomeTaxBase).toBe(65_000);
    expect(sub100k.line44OrdinaryTaxResult.method).toBe('TAX_TABLE');
    expect(sub100k.line46RegularTaxAllIncomeResult.method).toBe('TAX_TABLE');
    expect(sub100k.line30TaxedAt15Pct).toBe(25_000);
    // Below $201,775, 25% and 28% gains are taxed at ordinary rates (<= 22%), not 25%/28%
    expect(sub100k.line39TaxedAt25PctSec1250).toBe(0);
    expect(sub100k.line42TaxedAt28PctCollectibles).toBe(0);

    // Combined 15% + 20% + 25% + 28% high-income MFJ scenario:
    // Ordinary TI $520k, QD $40k, regular LTCG $80k, § 1250 $25k, Collectibles $30k -> TI $695k
    const allTiers = computeScheduleDTaxWorksheet({
      taxableIncomeDollars: wholeDollars(695_000),
      qualifiedDividendsDollars: wholeDollars(40_000),
      scheduleDLine15Dollars: wholeDollars(135_000),
      scheduleDLine16Dollars: wholeDollars(135_000),
      scheduleDLine18Dollars: wholeDollars(30_000),
      scheduleDLine19Dollars: wholeDollars(25_000),
      filingStatus: 'MFJ',
      ruleset: rules2026,
    });
    expect(allTiers.line21OrdinaryIncomeTaxBase).toBe(520_000);
    expect(allTiers.line30TaxedAt15Pct).toBe(93_700);
    expect(allTiers.line33TaxedAt20Pct).toBe(26_300);
    expect(allTiers.line39TaxedAt25PctSec1250).toBe(25_000);
    expect(allTiers.line42TaxedAt28PctCollectibles).toBe(30_000);
    // 119,539 (ord) + 14,055 (15%) + 5,260 (20%) + 6,250 (25%) + 8,400 (28%) = 153,504
    expect(allTiers.line45WorksheetTaxDollars).toBe(153_504);
    expect(allTiers.line47FinalTaxDollars).toBe(153_504);
  });

  it('handles Form 4952 Line 4e / Line 4g investment interest election reductions accurately across filing statuses', () => {
    const rules2026 = getRuleset(2026);
    const statuses: FilingStatus[] = ['SINGLE', 'MFJ', 'MFS', 'HOH', 'QSS'];
    for (const status of statuses) {
      const res = computeScheduleDTaxWorksheet({
        taxableIncomeDollars: wholeDollars(420_000),
        qualifiedDividendsDollars: wholeDollars(30_000),
        scheduleDLine15Dollars: wholeDollars(70_000),
        scheduleDLine16Dollars: wholeDollars(70_000),
        scheduleDLine18Dollars: wholeDollars(20_000),
        scheduleDLine19Dollars: wholeDollars(10_000),
        form4952Line4gDollars: wholeDollars(15_000),
        form4952Line4eDollars: wholeDollars(10_000),
        filingStatus: status,
        ruleset: rules2026,
      });
      // Line 5 = 15,000 - 10,000 = 5,000 -> Line 6 (QD) = 25,000
      // Line 8 = min(15,000, 10,000) = 10,000 -> Line 9 (CapGain) = 60,000
      expect(res.line5Net4952Excess).toBe(5_000);
      expect(res.line6EligibleQualifiedDividends).toBe(25_000);
      expect(res.line8Min4952Lines3And4).toBe(10_000);
      expect(res.line9EligibleNetCapitalGain).toBe(60_000);
      expect(res.line47FinalTaxDollars).toBeLessThanOrEqual(
        res.line46RegularTaxAllIncomeResult.taxDollars
      );
    }
  });
});
