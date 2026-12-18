import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  assertNoForbiddenIdentityKeys,
  getRuleset,
  TaxIRReturnInputSchema,
} from '@taxir/core';
import { evaluateTier2ReferenceReturn } from '../src/golden/stratum-4b-tier2.js';
import {
  arbitraryTier2BoundaryProbeInput,
  arbitraryTier2ReturnInput,
  assertAmt2026PhaseoutExceeds2025Above1252700,
  assertForm8582MagiMonotonicity,
  assertTier2OrderInvariance,
  assertTier2StatutoryInvariants,
} from '../src/invariants/tier2-fast-check.js';

describe('Tier 2 Fast-Check Property Invariants (Rentals, PAL, Surtaxes, Core AMT & Form 4868)', () => {
  it('generates 100% schema-valid zero-PII Tier 2 inputs and boundary probes', () => {
    fc.assert(
      fc.property(arbitraryTier2ReturnInput(), (payload) => {
        expect(() => assertNoForbiddenIdentityKeys(payload)).not.toThrow();
        const parsed = TaxIRReturnInputSchema.safeParse(payload);
        expect(parsed.success).toBe(true);
      }),
      { numRuns: 150, seed: 20260410 }
    );

    fc.assert(
      fc.property(arbitraryTier2BoundaryProbeInput(), (payload) => {
        expect(() => assertNoForbiddenIdentityKeys(payload)).not.toThrow();
        const parsed = TaxIRReturnInputSchema.safeParse(payload);
        expect(parsed.success).toBe(true);
      }),
      { numRuns: 80, seed: 20260411 }
    );
  });

  it('enforces Form 8582 PAL preservation, MFS $0 cap, Schedule E § 280A cap, QSS $200k/$250k asymmetry, AMT non-negativity & Form 4868 balance conservation', () => {
    for (const yr of [2025, 2026] as const) {
      const ruleset = getRuleset(yr);
      expect(ruleset.additionalMedicareTax.thresholdByStatus.QSS.value).toBe(200_000);
      expect(ruleset.niit.thresholdByStatus.QSS.value).toBe(250_000);
      expect(ruleset.additionalMedicareTax.thresholdByStatus.QSS.value).toBeLessThanOrEqual(
        ruleset.niit.thresholdByStatus.QSS.value
      );
    }

    fc.assert(
      fc.property(arbitraryTier2ReturnInput({ includeBoundaryProbes: true }), (payload) => {
        const result = evaluateTier2ReferenceReturn(payload);
        assertTier2StatutoryInvariants(payload, result);
      }),
      { numRuns: 250, seed: 20260412 }
    );
  });

  it('enforces Form 8582 MAGI monotonicity and MFS lived-together $0 cap across random perturbations', () => {
    fc.assert(
      fc.property(
        arbitraryTier2ReturnInput({ maxRentals: 4, includeBoundaryProbes: false }),
        fc.integer({ min: 1_000, max: 50_000 }),
        (payload, bumpDollars) => {
          assertForm8582MagiMonotonicity(payload, evaluateTier2ReferenceReturn, bumpDollars);
        }
      ),
      { numRuns: 120, seed: 20260413 }
    );
  });

  it('enforces OBBBA 50% AMT phaseout >= TY 2025 25% phaseout for identical AMTI above $1,252,700 across all 5 filing statuses', () => {
    fc.assert(
      fc.property(
        arbitraryTier2ReturnInput({ maxRentals: 0, includeBoundaryProbes: false }),
        fc.integer({ min: 1_252_701, max: 1_650_000 }),
        (payload, targetAmti) => {
          assertAmt2026PhaseoutExceeds2025Above1252700(
            payload,
            evaluateTier2ReferenceReturn,
            targetAmti
          );
        }
      ),
      { numRuns: 100, seed: 20260414 }
    );
  });

  it('guarantees array-shuffle order invariance & determinism across Schedule E rentals, W-2s, and 1099s', () => {
    fc.assert(
      fc.property(arbitraryTier2ReturnInput({ maxRentals: 5 }), (payload) => {
        assertTier2OrderInvariance(payload, evaluateTier2ReferenceReturn);
      }),
      { numRuns: 100, seed: 20260415 }
    );
  });
});
