import { describe, expect, it } from 'vitest';
import { runTaxpayerCoverageBenchmark } from '../src/suites/taxpayer-coverage-benchmark.js';

describe('IRS-calibrated synthetic taxpayer coverage benchmark (TY 2026)', () => {
  it('measures empirical taxpayer-level joint coverage across 5,000 households with zero crashes', () => {
    const report = runTaxpayerCoverageBenchmark({
      sampleSize: 5_000,
      seed: 20261229,
      taxYear: 2026,
      runIntakeEveryNth: 5,
    });

    const freq = (key: string) =>
      report.marginalFormFrequencies.find((m) => m.formKey === key)?.observedPct ?? 0;

    console.info(
      [
        `[taxpayer-coverage-benchmark] n=${report.sampleSize} TY=${report.taxYear} durationMs=${report.durationMs}`,
        `  lintUnblocked: ${report.lintUnblockedCount}/${report.sampleSize} (${report.lintUnblockedPct.toFixed(2)}%) [hardBlocked=${report.hardBlockedCount}, blockingErrorOnly=${report.blockingErrorOnlyCount}, silentTailExcluded=${report.silentTailExcludedCount}]`,
        `  trueCalcCovered: ${report.trueCalcCoveredCount}/${report.sampleSize} (${report.trueCalcCoveredPct.toFixed(2)}% ± ${report.trueCalcCoveredCi95HalfWidthPct.toFixed(2)}% 95% CI)`,
        '  cohorts:',
        ...report.cohortBreakdown.map(
          (c) =>
            `    - ${c.cohort}: n=${c.count} (${c.sharePct.toFixed(1)}%), lint=${c.lintUnblockedPct.toFixed(1)}%, true=${c.trueCalcCoveredPct.toFixed(1)}%`
        ),
        '  complexityBuckets:',
        ...report.complexityBucketBreakdown.map(
          (b) =>
            `    - ${b.bucket}: n=${b.count} (${b.sharePct.toFixed(1)}%), lint=${b.lintUnblockedPct.toFixed(1)}%, true=${b.trueCalcCoveredPct.toFixed(1)}%`
        ),
        '  marginalFrequencies:',
        ...report.marginalFormFrequencies.map(
          (m) => `    - ${m.formKey}: ${m.observedPct.toFixed(2)}% (IRS ref ${m.irsReferenceRangePct})`
        ),
        '  hardBlockCodes: ' + JSON.stringify(report.hardBlockCodeCounts),
        '  silentTailReasons: ' + JSON.stringify(report.silentTailReasonCounts),
        '  waveAblation:',
        ...report.waveAblation.map(
          (w) =>
            `    - ${w.wave} (${w.label}): used=${w.pctUsingWave.toFixed(1)}%, ablationDrop=-${w.marginalUniqueLossPct.toFixed(2)} pts, cumCovered=${w.cumulativeCoveredPctThroughWave.toFixed(2)}%`
        ),
      ].join('\n')
    );

    expect(report.calcCrashCount).toBe(0);
    expect(report.intakeCrashCount).toBe(0);
    expect(report.durationMs).toBeLessThan(25_000);

    const nr = report.cohortBreakdown.find((c) => c.cohort === 'NONRESIDENT_TERRITORY')!;
    expect(nr.trueCalcCoveredPct).toBe(0);
    expect(nr.lintUnblockedPct).toBe(0);

    // IRS Pub. 4801 / 1304 / 6187 / Treasury sb0517 marginal frequency calibration bounds
    expect(freq('SSA_1099')).toBeGreaterThanOrEqual(18);
    expect(freq('SSA_1099')).toBeLessThanOrEqual(23);
    expect(freq('SCH_1A_OT')).toBeGreaterThanOrEqual(10);
    expect(freq('SCH_1A_OT')).toBeLessThanOrEqual(18);
    expect(freq('SCH_EIC')).toBeGreaterThanOrEqual(13);
    expect(freq('SCH_EIC')).toBeLessThanOrEqual(19.5);
    expect(freq('SCH_A')).toBeGreaterThanOrEqual(10);
    expect(freq('SCH_A')).toBeLessThanOrEqual(16);
    expect(freq('F8962')).toBeGreaterThanOrEqual(5);
    expect(freq('F8962')).toBeLessThanOrEqual(8.5);
    expect(freq('SCH_K1')).toBeGreaterThanOrEqual(4.5);
    expect(freq('SCH_K1')).toBeLessThanOrEqual(7.5);
    expect(freq('F8863')).toBeGreaterThanOrEqual(4);
    expect(freq('F8863')).toBeLessThanOrEqual(7);
    expect(freq('F2441')).toBeGreaterThanOrEqual(3);
    expect(freq('F2441')).toBeLessThanOrEqual(4.8);
    expect(freq('F8880')).toBeGreaterThanOrEqual(5);
    expect(freq('F8880')).toBeLessThanOrEqual(8);

    // Empirical true coverage should sit cleanly within the calibrated calc-scope range
    expect(report.trueCalcCoveredPct).toBeGreaterThanOrEqual(84);
    expect(report.trueCalcCoveredPct).toBeLessThanOrEqual(94);
    expect(report.silentTailExcludedCount).toBe(0);
    expect(report.lintUnblockedCount).toBe(report.trueCalcCoveredCount);
    expect(report.lintUnblockedPct).toBe(report.trueCalcCoveredPct);
  }, 30_000);
});
