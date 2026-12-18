import { z } from 'zod';
import { findForbiddenIdentityKeys } from '../boundary/index.js';
import { SCHEMA_VERSION, TAX_YEAR } from '../types/index.js';
import { SchemaVersionSchema, TaxYearSchema } from './primitives.js';
import { ProvenanceMapSchema, validateProvenanceAgainstPayload } from './provenance.js';
import {
  AdjustmentsSliceSchema,
  CapitalAssetsSliceSchema,
  DeductionsSchema,
  DependentSchema,
  Dividends1099Schema,
  Form4868ExtensionSchema,
  Form6251CoreAmtOptionsSchema,
  Form8960OptionsSchema,
  HeaderSchema,
  Interest1099Schema,
  PassiveActivityOptionsSchema,
  PaymentsSchema,
  Retirement1099RSchema,
  ScheduleBPartIIISchema,
  ScheduleCSchema,
  ScheduleERentalPropertySchema,
  ScheduleSEOptionsSchema,
  ScopeTriggersSchema,
  W2Schema,
} from './slices/index.js';

function enforceUniqueRefs<K extends string>(
  items: ReadonlyArray<Record<K, string>>,
  refKey: K,
  basePath: readonly PropertyKey[],
  ctx: z.RefinementCtx
): void {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    const val = item[refKey];
    if (seen.has(val)) {
      ctx.addIssue({
        code: 'custom',
        path: [...basePath, index, refKey],
        message: `Duplicate ${refKey} "${val}"`,
      });
    } else {
      seen.add(val);
    }
  });
}

/** Strict Tier 0 + Tier 1 income container. */
export const TaxIRIncomeSchema = z
  .object({
    w2: z.array(W2Schema).default([]),
    interest1099: z.array(Interest1099Schema).default([]),
    dividends1099: z.array(Dividends1099Schema).default([]),
    retirement1099R: z.array(Retirement1099RSchema).default([]),
    scheduleC: z.array(ScheduleCSchema).default([]),
    scheduleERentals: z.array(ScheduleERentalPropertySchema).default([]),
    capitalAssets: CapitalAssetsSliceSchema.optional(),
  })
  .strict();

export type TaxIRIncome = z.infer<typeof TaxIRIncomeSchema>;

/**
 * Canonical zero-PII `TaxIRReturnInput` Zod v4 schema (Tier 0 + Tier 1).
 * Enforces `.strict()`, unique `*_ref` identifiers, sidecar RFC 6901 `provenance`
 * leaf validation, and recursive zero-identity key rejection.
 */
export const TaxIRReturnInputSchema = z
  .object({
    schemaVersion: SchemaVersionSchema.default(SCHEMA_VERSION),
    taxYear: TaxYearSchema.default(TAX_YEAR),
    header: HeaderSchema,
    dependents: z.array(DependentSchema).default([]),
    income: TaxIRIncomeSchema.default({
      w2: [],
      interest1099: [],
      dividends1099: [],
      retirement1099R: [],
      scheduleC: [],
      scheduleERentals: [],
    }),
    selfEmployment: ScheduleSEOptionsSchema.optional(),
    passiveActivity: PassiveActivityOptionsSchema.optional(),
    adjustments: AdjustmentsSliceSchema.optional(),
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
    amt: Form6251CoreAmtOptionsSchema.optional(),
    niit: Form8960OptionsSchema.optional(),
    extension4868: Form4868ExtensionSchema.optional(),
    scheduleB: ScheduleBPartIIISchema.optional(),
    scopeTriggers: ScopeTriggersSchema.optional(),
    provenance: ProvenanceMapSchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    enforceUniqueRefs(data.dependents, 'dep_ref', ['dependents'], ctx);
    enforceUniqueRefs(data.income.w2, 'w2_ref', ['income', 'w2'], ctx);
    enforceUniqueRefs(data.income.retirement1099R, 'f1099r_ref', ['income', 'retirement1099R'], ctx);
    enforceUniqueRefs(data.income.scheduleC, 'biz_ref', ['income', 'scheduleC'], ctx);
    enforceUniqueRefs(
      data.income.scheduleERentals,
      'rental_ref',
      ['income', 'scheduleERentals'],
      ctx
    );
    if (data.income.capitalAssets !== undefined) {
      enforceUniqueRefs(
        data.income.capitalAssets.lots,
        'lot_ref',
        ['income', 'capitalAssets', 'lots'],
        ctx
      );
    }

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
