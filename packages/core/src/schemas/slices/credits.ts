import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import { NonNegativeCentsSchema } from '../primitives.js';

/** Strict zero-PII Form 8880 Saver's Credit (IRC § 25B) options & contributions. */
export const Form8880SaversCreditSchema = z
  .object({
    taxpayerAge18OrOlderInd: z.boolean().optional(),
    spouseAge18OrOlderInd: z.boolean().optional(),
    taxpayerElectiveDeferralsOverrideCents: NonNegativeCentsSchema.optional(),
    spouseElectiveDeferralsOverrideCents: NonNegativeCentsSchema.optional(),
    taxpayerRothIraAndAbleContributionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    spouseRothIraAndAbleContributionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    taxpayerTestingPeriodDistributionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    spouseTestingPeriodDistributionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

/** Strict zero-PII Schedule EIC (IRC § 32) eligibility & election options. */
export const EitcOptionsSchema = z
  .object({
    electsNotToClaimInd: z.boolean().default(false),
    taxpayerAtLeast25Ind: z.boolean().optional(),
    spouseAtLeast25Ind: z.boolean().optional(),
    mfsSeparatedSpouseQualifiesInd: z.boolean().default(false),
    usMainHomeMoreThanHalfYearInd: z.boolean().default(true),
  })
  .strict();

/** Strict zero-PII Wave 3 credits slice (Form 8880 Saver's Credit & Schedule EIC). */
export const CreditsSliceSchema = z
  .object({
    saversCredit8880: Form8880SaversCreditSchema.optional(),
    eitc: EitcOptionsSchema.optional(),
  })
  .strict();

export type Form8880SaversCredit = z.infer<typeof Form8880SaversCreditSchema>;
export type EitcOptions = z.infer<typeof EitcOptionsSchema>;
export type CreditsSlice = z.infer<typeof CreditsSliceSchema>;
