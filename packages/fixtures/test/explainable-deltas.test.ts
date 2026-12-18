import { describe, expect, it } from 'vitest';
import { FILING_STATUSES, getRuleset, wholeDollars } from '@taxir/core';
import {
  ALL_STRATUM_1_CASES,
  assertOracleReconciled,
  computeContinuousBracketTaxDollars,
  computeIrsTaxTableTaxDollars,
  createPolicyEngineTaxsimDriver,
  createPolicyEngineUsDriver,
  createReferenceContinuousOracleDriver,
  detectAvailableOpenOracles,
  getTaxTableInterval,
  qdcgtwMidpointDelta,
  reconcileOracleDelta,
  runDifferentialOracleComparison,
  taxTableMidpointDelta,
} from '../src/index.js';

describe('Explainable Delta Registry (IRC § 3 Tax Table vs Continuous Algebra)', () => {
  it('computes exact half-open Tax Table intervals across $0-$4, $5-$14, $15-$24, $25 steps, $50 steps, and >= $100k', () => {
    expect(getTaxTableInterval(wholeDollars(-1))).toBeNull();
    expect(getTaxTableInterval(wholeDollars(0))).toMatchObject({
      startDollars: 0,
      endDollars: 5,
      stepDollars: 5,
    });
    expect(getTaxTableInterval(wholeDollars(4))).toMatchObject({ startDollars: 0, endDollars: 5 });
    expect(getTaxTableInterval(wholeDollars(5))).toMatchObject({
      startDollars: 5,
      endDollars: 15,
      midpointNum: 10n,
      midpointDen: 1n,
    });
    expect(getTaxTableInterval(wholeDollars(14))).toMatchObject({ startDollars: 5, endDollars: 15 });
    expect(getTaxTableInterval(wholeDollars(15))).toMatchObject({
      startDollars: 15,
      endDollars: 25,
      midpointNum: 20n,
      midpointDen: 1n,
    });
    expect(getTaxTableInterval(wholeDollars(25))).toMatchObject({
      startDollars: 25,
      endDollars: 50,
      stepDollars: 25,
      midpointNum: 75n,
      midpointDen: 2n,
    });
    expect(getTaxTableInterval(wholeDollars(2_999))).toMatchObject({
      startDollars: 2_975,
      endDollars: 3_000,
      stepDollars: 25,
    });
    expect(getTaxTableInterval(wholeDollars(3_000))).toMatchObject({
      startDollars: 3_000,
      endDollars: 3_050,
      stepDollars: 50,
      midpointNum: 3_025n,
      midpointDen: 1n,
    });
    expect(getTaxTableInterval(wholeDollars(99_999))).toMatchObject({
      startDollars: 99_950,
      endDollars: 100_000,
      stepDollars: 50,
      midpointNum: 99_975n,
      midpointDen: 1n,
    });
    expect(getTaxTableInterval(wholeDollars(100_000))).toBeNull();
  });

  it('produces exact $0 midpoint delta at >= $100k and exact bounded delta < $100k across all 5 statuses in TY 2025 & TY 2026', () => {
    const probesBelow = [0, 4, 5, 14, 15, 24, 25, 37, 2_999, 3_000, 12_400, 50_400, 99_950, 99_975, 99_999];
    const probesAtOrAbove = [100_000, 100_050, 250_000, 500_000, 1_000_000];

    for (const year of [2025, 2026] as const) {
      const ruleset = getRuleset(year);
      for (const status of FILING_STATUSES) {
        for (const ti of probesBelow) {
          const tiWd = wholeDollars(ti);
          const delta = taxTableMidpointDelta(tiWd, status, ruleset);
          const irsTax = computeIrsTaxTableTaxDollars(tiWd, status, ruleset);
          const contTax = computeContinuousBracketTaxDollars(tiWd, status, ruleset);
          expect(delta).toBe(irsTax - contTax);
          expect(Math.abs(delta)).toBeLessThanOrEqual(12);
        }

        // At interval midpoint $99,975, Tax Table equals continuous exactly
        expect(taxTableMidpointDelta(wholeDollars(99_975), status, ruleset)).toBe(0);
        // At $99,999 in 22% / 24% bracket, midpoint $99,975 is $24 below $99,999 -> -$5 or -$3
        const d99999 = taxTableMidpointDelta(wholeDollars(99_999), status, ruleset);
        expect(d99999).toBeLessThan(0);
        expect(d99999).toBeGreaterThanOrEqual(-12);

        for (const ti of probesAtOrAbove) {
          const tiWd = wholeDollars(ti);
          expect(taxTableMidpointDelta(tiWd, status, ruleset)).toBe(0);
          expect(computeIrsTaxTableTaxDollars(tiWd, status, ruleset)).toBe(
            computeContinuousBracketTaxDollars(tiWd, status, ruleset)
          );
        }
      }
    }
  });

  it('reconciles valid midpoint deltas and rejects ANY unexplained $1 discrepancy', () => {
    const r26 = getRuleset(2026);
    const ti99999 = wholeDollars(99_999);
    const irsTax99999 = computeIrsTaxTableTaxDollars(ti99999, 'SINGLE', r26);
    const contTax99999 = computeContinuousBracketTaxDollars(ti99999, 'SINGLE', r26);
    expect(irsTax99999).toBe(16_707);
    expect(contTax99999).toBe(16_712);

    const okBelow = reconcileOracleDelta({
      lineId: 'regularTax',
      actualDollars: irsTax99999,
      oracleDollars: contTax99999,
      taxableIncomeDollars: ti99999,
      filingStatus: 'SINGLE',
      ruleset: r26,
    });
    expect(okBelow.reconciled).toBe(true);
    expect(okBelow.category).toBe('IRC_SEC_3_TAX_TABLE_MIDPOINT');
    expect(okBelow.explainableDeltaDollars).toBe(-5);
    expect(okBelow.unexplainedDeltaDollars).toBe(0);

    // Off by $1 -> MUST fail reconciliation
    const badBelow = reconcileOracleDelta({
      lineId: 'regularTax',
      actualDollars: wholeDollars(irsTax99999 + 1),
      oracleDollars: contTax99999,
      taxableIncomeDollars: ti99999,
      filingStatus: 'SINGLE',
      ruleset: r26,
    });
    expect(badBelow.reconciled).toBe(false);
    expect(badBelow.unexplainedDeltaDollars).toBe(1);
    expect(() => assertOracleReconciled(badBelow, 'unit-test')).toThrow(/unexplained delta/);

    // >= $100k MUST be strict $0
    const badAbove = reconcileOracleDelta({
      lineId: 'regularTax',
      actualDollars: wholeDollars(16_713),
      oracleDollars: wholeDollars(16_712),
      taxableIncomeDollars: wholeDollars(100_000),
      filingStatus: 'SINGLE',
      ruleset: r26,
    });
    expect(badAbove.reconciled).toBe(false);
    expect(badAbove.unexplainedDeltaDollars).toBe(1);

    // QDCGTW midpoint delta reconciliation (S1-08: ordinary portion = $26,900)
    const qdDelta = qdcgtwMidpointDelta(
      wholeDollars(30_900),
      wholeDollars(4_000),
      'SINGLE',
      r26
    );
    expect(qdDelta).toBe(
      taxTableMidpointDelta(wholeDollars(26_900), 'SINGLE', r26)
    );

    // Registered upstream gap support
    const okRegisteredGap = reconcileOracleDelta({
      lineId: 'standardDeduction',
      actualDollars: wholeDollars(17_100),
      oracleDollars: wholeDollars(16_100),
      taxableIncomeDollars: wholeDollars(42_900),
      filingStatus: 'SINGLE',
      ruleset: r26,
      registeredGap: {
        id: 'OBBBA-12F-001',
        description: 'Upstream oracle lacks IRC § 170(p) Line 12f',
        upstreamIssueRef: 'taxir/issues#12f',
        expectedDeltaDollars: wholeDollars(1_000),
      },
    });
    expect(okRegisteredGap.reconciled).toBe(true);
    expect(okRegisteredGap.category).toBe('REGISTERED_UPSTREAM_GAP');
  });

  it('auto-detects local Python oracles cleanly offline and reconciles reference oracle across all Stratum 1 cases', async () => {
    const availabilities = await detectAvailableOpenOracles([
      createReferenceContinuousOracleDriver(),
      createPolicyEngineUsDriver({ pythonBin: '/nonexistent/python-missing' }),
      createPolicyEngineTaxsimDriver({ pythonBin: '/nonexistent/python-missing' }),
    ]);

    expect(availabilities[0]?.available).toBe(true);
    expect(availabilities[1]?.available).toBe(false);
    expect(availabilities[2]?.available).toBe(false);

    // Also probe default python3 cleanly without throwing
    const peDefault = await createPolicyEngineUsDriver().checkAvailability();
    const taxsimDefault = await createPolicyEngineTaxsimDriver().checkAvailability();
    expect(typeof peDefault.available).toBe('boolean');
    expect(typeof taxsimDefault.available).toBe('boolean');

    // Reconcile every Stratum 1 golden expected snapshot against reference continuous oracle
    const refDriver = createReferenceContinuousOracleDriver();
    for (const item of ALL_STRATUM_1_CASES) {
      const dummyComputed = {
        schemaVersion: '2026.0',
        calcVersion: 'test',
        taxYear: item.taxYear,
        filingStatus: item.input.header.filingStatus,
        roundingMode: 'irs_whole_dollar' as const,
        forms: {
          f1040: item.expected.f1040,
          scheduleB: item.expected.scheduleB,
          schedule3: item.expected.schedule3,
        },
        attachedForms: item.expected.attachedForms,
        excessSsDiagnostics: item.expected.excessSsDiagnostics ?? {},
        stateHandoff: {
          federalAgiDollars: item.expected.f1040.line11AdjustedGrossIncome,
          federalTaxableIncomeDollars: item.expected.f1040.line15TaxableIncome,
          byState: {},
        },
        auditTrace: [],
        hashes: { input_hash: '0'.repeat(64), output_hash: '0'.repeat(64), draft_hash: '0'.repeat(64) },
      };

      const diff = await runDifferentialOracleComparison({
        input: item.input,
        computed: dummyComputed,
        driver: refDriver,
      });
      expect(diff.skipped).toBe(false);
      expect(diff.allReconciled, `${item.id} failed oracle reconciliation`).toBe(true);
    }
  });
});
