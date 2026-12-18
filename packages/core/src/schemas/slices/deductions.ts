import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import { NonNegativeCentsSchema } from '../primitives.js';

/** Deduction election modes for Tier 0 (`ITEMIZED` triggers Tier 1 scope gate). */
export const DEDUCTION_METHODS = ['STANDARD', 'ITEMIZED'] as const;

/** Strict Tier 0 deductions schema including Draft Form 1040 Line 12f charitable gifts. */
export const DeductionsSchema = z
  .object({
    method: z.enum(DEDUCTION_METHODS).default('STANDARD'),
    nonItemizerCashCharitableContributionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    qualifyingPublicCharityCashOnlyAttested: z.boolean().default(false),
  })
  .strict();

export type Deductions = z.infer<typeof DeductionsSchema>;
