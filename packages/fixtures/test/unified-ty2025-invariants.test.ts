import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  assertNoForbiddenIdentityKeys,
  FILING_STATUSES,
  TaxIRReturnInputSchema,
  type FilingStatus,
} from '@taxir/core';
import { calculateReturn } from '@taxir/calc';
import { lintReturn } from '@taxir/lint';
import {
  arbitraryUnifiedTy2025BoundaryProbe,
  arbitraryUnifiedTy2025ReturnInput,
  assertUnifiedTy2025AmtMonotonicity,
  assertUnifiedTy2025Form8938Monotonicity,
  assertUnifiedTy2025Invariants,
  assertUnifiedTy2025OrderInvarianceAndDeterminism,
  assertUnifiedTy2025WagesMonotonicity,
  UNIFIED_TY2025_PROBE_KINDS,
} from '../src/invariants/unified-ty2025-fast-check.js';

describe('Unified cross-tier TY 2025 fast-check invariants (live calculateReturn & lintReturn)', () => {
  it('generates 100% schema-valid zero-PII TY 2025 unified returns and boundary probes across all 5 filing statuses', async () => {
    const observedStatuses = new Set<FilingStatus>();
    let esppHits = 0;
    let tier2Hits = 0;
    let tier3Hits = 0;

    await fc.assert(
      fc.property(
        arbitraryUnifiedTy2025ReturnInput({ includeBoundaryProbes: true, includeProvenance: true }),
        (payload) => {
          const parsed = TaxIRReturnInputSchema.parse(payload);
          assertNoForbiddenIdentityKeys(parsed);
          expect(parsed.taxYear).toBe(2025);
          observedStatuses.add(parsed.header.filingStatus);
          if (parsed.income.esppDispositions.length > 0) esppHits += 1;
          if (
            parsed.income.scheduleERentals.length > 0 ||
            (parsed.amt?.otherAmtAdjustmentsCents ?? 0) !== 0
          ) {
            tier2Hits += 1;
          }
          if (
            (parsed.form2555?.length ?? 0) > 0 ||
            parsed.form1116 !== undefined ||
            parsed.form8938 !== undefined ||
            (parsed.form8606?.length ?? 0) > 0
          ) {
            tier3Hits += 1;
          }
        }
      ),
      { numRuns: 150, seed: 20250501 }
    );

    expect(observedStatuses.size).toBe(FILING_STATUSES.length);
    for (const status of FILING_STATUSES) {
      expect(observedStatuses.has(status)).toBe(true);
    }
    expect(esppHits).toBeGreaterThan(0);
    expect(tier2Hits).toBeGreaterThan(0);
    expect(tier3Hits).toBeGreaterThan(0);

    // Deterministic 50-pair sweep (10 named boundary probes × all 5 filing statuses)
    for (const probeKind of UNIFIED_TY2025_PROBE_KINDS) {
      const probeStatuses = new Set<FilingStatus>();
      for (const filingStatus of FILING_STATUSES) {
        await fc.assert(
          fc.property(
            arbitraryUnifiedTy2025BoundaryProbe({
              probeKinds: [probeKind],
              filingStatuses: [filingStatus],
            }),
            (payload) => {
              const parsed = TaxIRReturnInputSchema.parse(payload);
              assertNoForbiddenIdentityKeys(parsed);
              expect(parsed.taxYear).toBe(2025);
              expect(parsed.header.filingStatus).toBe(filingStatus);
              probeStatuses.add(parsed.header.filingStatus);
            }
          ),
          { numRuns: 2, seed: 20250502 }
        );
      }
      expect(probeStatuses.size).toBe(FILING_STATUSES.length);
    }
  });

  it('enforces full cross-tier accounting conservation, DAG uniqueness, ESPP, and all 6 Phase 1 invariants against live calculateReturn & lintReturn', async () => {
    await fc.assert(
      fc.property(arbitraryUnifiedTy2025ReturnInput({ includeBoundaryProbes: true }), (payload) => {
        const computed = calculateReturn(payload);
        const lint = lintReturn(payload, computed);
        assertUnifiedTy2025Invariants(payload, computed, lint);
      }),
      { numRuns: 200, seed: 20250503 }
    );

    // Deterministic 50-case sweep guaranteeing 100% of (probeKind, filingStatus) pairs hit live calc & lint
    for (const probeKind of UNIFIED_TY2025_PROBE_KINDS) {
      for (const filingStatus of FILING_STATUSES) {
        await fc.assert(
          fc.property(
            arbitraryUnifiedTy2025BoundaryProbe({
              probeKinds: [probeKind],
              filingStatuses: [filingStatus],
            }),
            (payload) => {
              const computed = calculateReturn(payload);
              const lint = lintReturn(payload, computed);
              assertUnifiedTy2025Invariants(payload, computed, lint);
            }
          ),
          { numRuns: 1, seed: 20250510 }
        );
      }
    }

    await fc.assert(
      fc.property(arbitraryUnifiedTy2025BoundaryProbe(), (payload) => {
        const computed = calculateReturn(payload);
        const lint = lintReturn(payload, computed);
        assertUnifiedTy2025Invariants(payload, computed, lint);
      }),
      { numRuns: 60, seed: 20250504 }
    );
  });

  it('produces lint-clean multi-tier TY 2025 returns passing lintReturn with zero HARD_BLOCK or ERROR findings', async () => {
    await fc.assert(
      fc.property(arbitraryUnifiedTy2025ReturnInput({ lintClean: true }), (payload) => {
        const computed = calculateReturn(payload);
        const lint = lintReturn(payload, computed);
        const blocking = lint.findings.filter(
          (f) => f.severity === 'HARD_BLOCK' || f.severity === 'ERROR'
        );
        expect(blocking).toEqual([]);
        expect(lint.hardBlocked).toBe(false);
        expect(lint.passed).toBe(true);
        assertUnifiedTy2025Invariants(payload, computed, lint);
      }),
      { numRuns: 60, seed: 20250505 }
    );
  });

  it('enforces cross-tier monotonicity (W-2 wages/PAL/NIIT, AMT/AMT-FEITW, and Form 8938 thresholds)', async () => {
    await fc.assert(
      fc.property(arbitraryUnifiedTy2025ReturnInput({ includeBoundaryProbes: true }), (payload) => {
        assertUnifiedTy2025WagesMonotonicity(payload, calculateReturn, 5_000);
      }),
      { numRuns: 60, seed: 20250506 }
    );

    await fc.assert(
      fc.property(arbitraryUnifiedTy2025ReturnInput({ includeBoundaryProbes: true }), (payload) => {
        assertUnifiedTy2025AmtMonotonicity(payload, calculateReturn, 10_000);
      }),
      { numRuns: 60, seed: 20250507 }
    );

    await fc.assert(
      fc.property(arbitraryUnifiedTy2025ReturnInput({ includeBoundaryProbes: true }), (payload) => {
        assertUnifiedTy2025Form8938Monotonicity(payload, calculateReturn, 2_500_000);
      }),
      { numRuns: 60, seed: 20250508 }
    );
  });

  it('guarantees full cross-tier array-shuffle order invariance, determinism, and provenance hash decoupling', async () => {
    await fc.assert(
      fc.property(arbitraryUnifiedTy2025ReturnInput({ includeBoundaryProbes: true }), (payload) => {
        assertUnifiedTy2025OrderInvarianceAndDeterminism(payload, calculateReturn);
      }),
      { numRuns: 60, seed: 20250509 }
    );
  });
});
