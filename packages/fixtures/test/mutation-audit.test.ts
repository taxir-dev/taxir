import { describe, expect, it } from "vitest";
import {
  runTier01MutationAudit,
  type MutationCategory,
} from "../src/suites/mutation-audit.js";

describe("Tier 0-1 critical-boundary mutation audit", () => {
  it("achieves 100% (55/55) mutation kill score within fast runtime budget", async () => {
    const report = await runTier01MutationAudit({
      minKillScore: 1.0,
      throwOnBelowThreshold: true,
    });

    console.info(
      `[mutation-audit] killed=${report.killedMutants}/${report.totalMutants} (${report.killScorePct.toFixed(1)}%), survived=[${report.survivedIds.join(", ")}], durationMs=${report.durationMs}`,
    );

    expect(report.totalMutants).toBe(55);
    expect(report.killedMutants + report.survivedMutants).toBe(report.totalMutants);
    expect(report.killScore).toBe(1);
    expect(report.survivedMutants).toBe(0);
    expect(report.survivedIds).toEqual([]);
    expect(report.durationMs).toBeLessThan(5000);

    const expectedCategories: readonly MutationCategory[] = [
      "OPERATOR_CALC",
      "OPERATOR_LINT",
      "RULESET_TIER0",
      "RULESET_TIER1",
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
});
