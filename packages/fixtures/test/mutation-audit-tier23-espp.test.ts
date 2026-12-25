import { describe, expect, it } from 'vitest';
import { getRuleset } from '@taxir/core';
import {
  importMutatedDistModuleStrict,
  mutateRuleset2025,
  runTier23EsppMutationAudit,
  type Tier23EsppMutationCategory,
} from '../src/suites/mutation-audit-tier23-espp.js';

describe('Tier 2, Tier 3, Cross-Form & ESPP TY 2025 mutation audit', () => {
  it('achieves >= 90% mutation kill score across all 8 categories within fast runtime budget', async () => {
    const report = await runTier23EsppMutationAudit({
      minKillScore: 0.9,
      throwOnBelowThreshold: true,
    });

    console.info(
      `[mutation-audit-tier23-espp] killed=${report.killedMutants}/${report.totalMutants} (${report.killScorePct.toFixed(1)}%), survived=[${report.survivedIds.join(', ')}], durationMs=${report.durationMs}`
    );

    expect(report.totalMutants).toBe(86);
    expect(report.killedMutants + report.survivedMutants).toBe(report.totalMutants);
    expect(report.killScore).toBeGreaterThanOrEqual(0.9);
    expect(report.durationMs).toBeLessThan(5000);

    const expectedCategories: readonly Tier23EsppMutationCategory[] = [
      'OPERATOR_ESPP_CALC',
      'OPERATOR_ESPP_LINT',
      'RULESET_ESPP',
      'OPERATOR_TIER2_CALC',
      'RULESET_TIER2',
      'OPERATOR_TIER3_CALC',
      'OPERATOR_TIER3_LINT',
      'RULESET_TIER3',
    ];
    for (const category of expectedCategories) {
      const categoryResults = report.results.filter((r) => r.category === category);
      expect(categoryResults.length).toBeGreaterThan(0);
      expect(categoryResults.some((r) => r.killed)).toBe(true);
    }

    for (const result of report.results) {
      if (result.killed) {
        expect(result.killReason).toBeTruthy();
      }
    }
  });

  it('strictly rejects empty, identical, missing, and multi-occurrence compiled module mutations', async () => {
    await expect(
      importMutatedDistModuleStrict('@taxir/calc', './forms/espp.js', '', 'const x = 1;')
    ).rejects.toThrow(/Invalid no-op mutation/);

    await expect(
      importMutatedDistModuleStrict('@taxir/calc', './forms/espp.js', 'const ', 'const ')
    ).rejects.toThrow(/Invalid no-op mutation/);

    await expect(
      importMutatedDistModuleStrict(
        '@taxir/calc',
        './forms/espp.js',
        'THIS_SNIPPET_DEFINITELY_DOES_NOT_EXIST_IN_ESPP_JS',
        'replacement'
      )
    ).rejects.toThrow(/must match exactly once, found 0/);

    await expect(
      importMutatedDistModuleStrict('@taxir/calc', './forms/espp.js', 'const ', 'let ')
    ).rejects.toThrow(/must match exactly once, found (?:[2-9]|[1-9]\d+)/);
  });

  it('strictly rejects no-op ruleset mutations in mutateRuleset2025', () => {
    const base2025 = getRuleset(2025);
    expect(() =>
      mutateRuleset2025(base2025, 'TEST-NOOP-RULESET', () => {
        // Intentional no-op
      })
    ).toThrow(/No-op ruleset mutation/);
  });
});
