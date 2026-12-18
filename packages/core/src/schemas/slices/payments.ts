import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import { NonNegativeCentsSchema } from '../primitives.js';

/** Strict Tier 0 non-slip Federal tax payments schema. */
export const PaymentsSchema = z
  .object({
    estimatedTaxPaymentsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    appliedPriorYearOverpaymentCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    extensionPaymentCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    otherFederalWithholdingCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

export type Payments = z.infer<typeof PaymentsSchema>;
