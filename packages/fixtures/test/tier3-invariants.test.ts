import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  assertNoForbiddenIdentityKeys,
  TaxIRReturnInputSchema,
} from '@taxir/core';
import { computeForm8938Tier3 } from '../../calc/src/forms/f8938.js';
import { computeForm8606Tier3 } from '../../calc/src/forms/f8606.js';
import { evaluateTier3ReferenceReturn } from '../src/golden/stratum-5-cross-border.js';
import {
  arbitraryTier3BoundaryProbeInput,
  arbitraryTier3ReturnInput,
  assertForm8938ThresholdMonotonicity,
  assertTier3OrderInvariance,
  assertTier3StatutoryInvariants,
} from '../src/invariants/tier3-fast-check.js';

describe('Tier 3 Fast-Check Property Invariants (Forms 2555, 1116, 8938 & 8606)', () => {
  it('generates 100% schema-valid zero-PII Tier 3 inputs and boundary probes', () => {
    fc.assert(
      fc.property(arbitraryTier3ReturnInput(), (payload) => {
        expect(() => assertNoForbiddenIdentityKeys(payload)).not.toThrow();
        const parsed = TaxIRReturnInputSchema.safeParse(payload);
        expect(parsed.success).toBe(true);
      }),
      { numRuns: 150, seed: 20260510 }
    );

    fc.assert(
      fc.property(arbitraryTier3BoundaryProbeInput(), (payload) => {
        expect(() => assertNoForbiddenIdentityKeys(payload)).not.toThrow();
        const parsed = TaxIRReturnInputSchema.safeParse(payload);
        expect(parsed.success).toBe(true);
      }),
      { numRuns: 80, seed: 20260511 }
    );
  });

  it('enforces FEIE cap, FTC <= regular tax (never NIIT/8959), Form 2555 ACTC bar, Form 8606 basis conservation & live f8938/f8606 parity', () => {
    fc.assert(
      fc.property(arbitraryTier3ReturnInput({ includeBoundaryProbes: true }), (payload) => {
        const result = evaluateTier3ReferenceReturn(payload);
        assertTier3StatutoryInvariants(payload, result);

        const live8938 = computeForm8938Tier3({
          input: payload,
          form2555: result.forms.form2555,
        });
        const live8606 = computeForm8606Tier3({ input: payload });
        expect(live8938).toEqual(result.forms.form8938);
        expect(live8606).toEqual(result.forms.form8606);
      }),
      { numRuns: 250, seed: 20260512 }
    );
  });

  it('enforces Form 8938 threshold monotonicity across value bumps and abroad -> domestic tightening', () => {
    fc.assert(
      fc.property(
        arbitraryTier3ReturnInput({ includeBoundaryProbes: true }),
        fc.integer({ min: 1, max: 5_000_000 }),
        (payload, bumpCents) => {
          assertForm8938ThresholdMonotonicity(payload, evaluateTier3ReferenceReturn, bumpCents);
        }
      ),
      { numRuns: 150, seed: 20260513 }
    );
  });

  it('guarantees array-shuffle order invariance & determinism across all Tier 3 slices', () => {
    fc.assert(
      fc.property(arbitraryTier3ReturnInput({ includeBoundaryProbes: false }), (payload) => {
        assertTier3OrderInvariance(payload, evaluateTier3ReferenceReturn);
      }),
      { numRuns: 150, seed: 20260514 }
    );
  });
});
