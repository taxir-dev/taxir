import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { calculateReturn } from '@taxir/calc';
import { assertNoForbiddenIdentityKeys, FILING_STATUSES, TaxIRReturnInputSchema } from '@taxir/core';
import { lintReturn } from '@taxir/lint';
import {
  arbitraryWaves1To7BoundaryProbe,
  arbitraryWaves1To7UnifiedReturnInput,
  assertForm4547ZeroTaxImpact,
  assertWaves1To7IsoAmtMonotonicity,
  assertWaves1To7OrderInvarianceAndDeterminism,
  assertWaves1To7UnifiedInvariants,
  WAVES1TO7_PROBE_KINDS,
} from '../src/invariants/waves1to7-unified-fast-check.js';

describe('Unified Waves 1-7 cross-tier fast-check invariants (TY 2025 & TY 2026)', () => {
  it('verifies 250+ random multi-wave returns across both years and all 5 filing statuses', async () => {
    await fc.assert(
      fc.property(arbitraryWaves1To7UnifiedReturnInput({ includeBoundaryProbes: true }), (payload) => {
        const parsed = TaxIRReturnInputSchema.parse(payload);
        assertNoForbiddenIdentityKeys(parsed);
        const computed = calculateReturn(parsed);
        const lint = lintReturn(parsed, computed);
        assertWaves1To7UnifiedInvariants(parsed, computed, lint);
      }),
      { numRuns: 260, seed: 20260701 }
    );
  }, 15_000);

  it('deterministically sweeps all 100 (probeKind x taxYear x filingStatus) combinations', async () => {
    let executed = 0;
    for (const probeKind of WAVES1TO7_PROBE_KINDS) {
      for (const taxYear of [2025, 2026] as const) {
        for (const filingStatus of FILING_STATUSES) {
          await fc.assert(
            fc.property(
              arbitraryWaves1To7BoundaryProbe({
                probeKinds: [probeKind],
                taxYears: [taxYear],
                filingStatuses: [filingStatus],
              }),
              (payload) => {
                const computed = calculateReturn(payload);
                const lint = lintReturn(payload, computed);
                assertWaves1To7UnifiedInvariants(payload, computed, lint);
                assertForm4547ZeroTaxImpact(payload, calculateReturn);
                assertWaves1To7IsoAmtMonotonicity(payload, calculateReturn);
                executed += 1;
              }
            ),
            { numRuns: 1, seed: 20260702 }
          );
        }
      }
    }
    expect(executed).toBe(100);
  }, 15_000);

  it('enforces order invariance, determinism, and Form 4547 zero-tax-impact across random multi-wave stacks', async () => {
    await fc.assert(
      fc.property(arbitraryWaves1To7UnifiedReturnInput({ includeBoundaryProbes: true }), (payload) => {
        assertWaves1To7OrderInvarianceAndDeterminism(payload, calculateReturn);
        assertForm4547ZeroTaxImpact(payload, calculateReturn);
        assertWaves1To7IsoAmtMonotonicity(payload, calculateReturn);
      }),
      { numRuns: 80, seed: 20260703 }
    );
  }, 15_000);

  it('generates lint-clean multi-wave returns passing lintReturn with zero blocking findings', async () => {
    await fc.assert(
      fc.property(arbitraryWaves1To7UnifiedReturnInput({ lintClean: true }), (payload) => {
        const computed = calculateReturn(payload);
        const lint = lintReturn(payload, computed);
        const blocking = lint.findings.filter(
          (f) => f.severity === 'HARD_BLOCK' || f.severity === 'ERROR'
        );
        expect(blocking).toEqual([]);
        assertWaves1To7UnifiedInvariants(payload, computed, lint);
      }),
      { numRuns: 60, seed: 20260704 }
    );
  }, 15_000);
});
