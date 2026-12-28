import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  CentsSchema,
  NonNegativeCentsSchema,
  OwnerRoleSchema,
  Ssa1099RefSchema,
} from '../primitives.js';

/** Source benefit statement form for Form 1040 Lines 6a/6b. */
export const SOCIAL_SECURITY_BENEFIT_SOURCES = ['SSA_1099', 'RRB_1099'] as const;

export const SocialSecurityBenefitSourceSchema = z.enum(SOCIAL_SECURITY_BENEFIT_SOURCES);

/**
 * Strict zero-PII Form SSA-1099 / RRB-1099 benefit statement schema anchored via `ssa1099_ref`.
 * `box5NetBenefitsCents` is signed `Cents` because net benefits can be negative in repayment years.
 */
export const Ssa1099Schema = z
  .object({
    ssa1099_ref: Ssa1099RefSchema,
    owner: OwnerRoleSchema.default('TAXPAYER'),
    benefitSource: SocialSecurityBenefitSourceSchema.default('SSA_1099'),
    box5NetBenefitsCents: CentsSchema,
    box6FedTaxWithheldCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    electsLumpSumPriorYearInd: z.boolean().default(false),
  })
  .strict();

export type SocialSecurityBenefitSource = z.infer<typeof SocialSecurityBenefitSourceSchema>;
export type Ssa1099 = z.infer<typeof Ssa1099Schema>;
