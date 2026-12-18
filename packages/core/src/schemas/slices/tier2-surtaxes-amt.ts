import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import { CentsSchema, NonNegativeCentsSchema } from '../primitives.js';

/** Core AMT (Form 6251) non-ISO adjustments & tax refund subtraction. */
export const Form6251CoreAmtOptionsSchema = z
  .object({
    otherAmtAdjustmentsCents: CentsSchema.default(ZERO_CENTS),
    priorYearTaxRefundIncludedInIncomeCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

/** Net Investment Income Tax (Form 8960) investment expense & IRC § 1411(d) add-back options. */
export const Form8960OptionsSchema = z
  .object({
    investmentExpensesAllocableToNiiCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    form2555ExcludedForeignIncomeCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

/** Form 4868 Application for Automatic Extension of Time To File options. */
export const Form4868ExtensionSchema = z
  .object({
    requestingExtensionInd: z.boolean().default(false),
    outOfCountryOnDueDateInd: z.boolean().default(false),
    estimatedTotalTaxLiabilityCents: NonNegativeCentsSchema.optional(),
    amountPaidWithExtensionCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

export type Form6251CoreAmtOptions = z.infer<typeof Form6251CoreAmtOptionsSchema>;
export type Form8960Options = z.infer<typeof Form8960OptionsSchema>;
export type Form4868Extension = z.infer<typeof Form4868ExtensionSchema>;
