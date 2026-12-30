import { describe, expect, it } from 'vitest';
import { getRuleset } from '@taxir/core';
import {
  mutateRuleset2026,
  runWaves1To7MutationAudit,
  type Waves1To7MutationCategory,
} from '../src/suites/mutation-audit-waves1to7.js';

describe('Waves 1-7 critical-boundary mutation audit', () => {
  it('achieves >= 95% mutation kill score across all 8 categories covering all 19 Wave 1-7 calc & 6 lint modules', async () => {
    const report = await runWaves1To7MutationAudit({
      minKillScore: 0.95,
      throwOnBelowThreshold: true,
    });

    console.info(
      `[mutation-audit-waves1to7] killed=${report.killedMutants}/${report.totalMutants} (${report.killScorePct.toFixed(1)}%), survived=[${report.survivedIds.join(', ')}], durationMs=${report.durationMs}`
    );

    expect(report.totalMutants).toBe(72);
    expect(report.killedMutants + report.survivedMutants).toBe(report.totalMutants);
    expect(report.killScore).toBeGreaterThanOrEqual(0.95);
    expect(report.durationMs).toBeLessThan(8_000);

    const expectedCategories: readonly Waves1To7MutationCategory[] = [
      'WAVE1_SSA_CALC',
      'WAVE2_SCH1A_CALC_LINT',
      'WAVE3_SCH1_8880_EIC_CALC_LINT',
      'WAVE4_CREDITS_PENALTIES_CALC_LINT',
      'WAVE5_BUSINESS_ASSETS_CALC_LINT',
      'WAVE6_PASSTHROUGH_CALC_LINT',
      'WAVE7_POLISH_CALC_LINT',
      'RULESET_WAVES1TO7',
    ];
    for (const category of expectedCategories) {
      const catResults = report.results.filter((r) => r.category === category);
      expect(catResults.length).toBeGreaterThan(0);
      expect(catResults.some((r) => r.killed)).toBe(true);
    }

    for (const r of report.results) {
      if (r.killed) {
        expect(r.killReason).toBeTruthy();
      }
    }
  });

  it('strictly rejects no-op TY 2026 ruleset mutations', () => {
    const base2026 = getRuleset(2026);
    expect(() =>
      mutateRuleset2026(base2026, 'TEST-NOOP-2026', () => {
        // Intentional no-op
      })
    ).toThrow(/No-op ruleset mutation/);
  });
});
