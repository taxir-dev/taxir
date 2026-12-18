import { z } from 'zod';
import { findForbiddenIdentityKeys } from '../boundary/index.js';
import { SCHEMA_VERSION, TAX_YEAR } from '../types/index.js';
import { SchemaVersionSchema, TaxYearSchema } from './primitives.js';
import { ProvenanceMapSchema, validateProvenanceAgainstPayload } from './provenance.js';
import {
  DeductionsSchema,
  Dividends1099Schema,
  HeaderSchema,
  Interest1099Schema,
  PaymentsSchema,
  ScheduleBPartIIISchema,
  ScopeTriggersSchema,
  W2Schema,
} from './slices/index.js';

/** Strict Tier 0 income container (`w2`, `interest1099`, `dividends1099`). */
export const TaxIRIncomeSchema = z
  .object({
    w2: z.array(W2Schema).default([]),
    interest1099: z.array(Interest1099Schema).default([]),
    dividends1099: z.array(Dividends1099Schema).default([]),
  })
  .strict();

export type TaxIRIncome = z.infer<typeof TaxIRIncomeSchema>;

/**
 * Canonical zero-PII Tier 0 `TaxIRReturnInput` Zod v4 schema.
 * Enforces `.strict()`, unique `w2_ref`s, sidecar RFC 6901 `provenance` leaf validation,
 * and recursive zero-identity key rejection.
 */
export const TaxIRReturnInputSchema = z
  .object({
    schemaVersion: SchemaVersionSchema.default(SCHEMA_VERSION),
    taxYear: TaxYearSchema.default(TAX_YEAR),
    header: HeaderSchema,
    income: TaxIRIncomeSchema.default({ w2: [], interest1099: [], dividends1099: [] }),
    deductions: DeductionsSchema.default({
      method: 'STANDARD',
      nonItemizerCashCharitableContributionsCents: 0 as never,
      qualifyingPublicCharityCashOnlyAttested: false,
    }),
    payments: PaymentsSchema.default({
      estimatedTaxPaymentsCents: 0 as never,
      appliedPriorYearOverpaymentCents: 0 as never,
      extensionPaymentCents: 0 as never,
      otherFederalWithholdingCents: 0 as never,
    }),
    scheduleB: ScheduleBPartIIISchema.optional(),
    scopeTriggers: ScopeTriggersSchema.optional(),
    provenance: ProvenanceMapSchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seenW2Refs = new Set<string>();
    data.income.w2.forEach((slip, index) => {
      if (seenW2Refs.has(slip.w2_ref)) {
        ctx.addIssue({
          code: 'custom',
          path: ['income', 'w2', index, 'w2_ref'],
          message: `Duplicate w2_ref "${slip.w2_ref}"`,
        });
      } else {
        seenW2Refs.add(slip.w2_ref);
      }
    });

    if (data.provenance !== undefined) {
      validateProvenanceAgainstPayload(data, data.provenance, ctx, ['provenance']);
    }

    const identityViolations = findForbiddenIdentityKeys(data);
    for (const violation of identityViolations) {
      ctx.addIssue({
        code: 'custom',
        path: [violation.path],
        message: `Forbidden identity key "${violation.key}" (matches rule "${violation.matchedRule}")`,
      });
    }
  });

/** Parsed and defaulted `TaxIRReturnInput` output type. */
export type TaxIRReturnInput = z.infer<typeof TaxIRReturnInputSchema>;

/** Raw input type accepted by `TaxIRReturnInputSchema` prior to applying defaults. */
export type TaxIRReturnInputRaw = z.input<typeof TaxIRReturnInputSchema>;
