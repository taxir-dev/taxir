import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import { NonNegativeCentsSchema, OwnerRoleSchema } from '../primitives.js';

/** Strict zero-PII Form 8606 Parts I–II Nondeductible IRAs & Backdoor Roth slice (per spouse). */
export const Form8606FilingSchema = z
  .object({
    owner: OwnerRoleSchema.default('TAXPAYER'),
    age50OrOlderInd: z.boolean().optional(),
    nondeductibleContributionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    priorYearTotalBasisCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    contributionsMadeBetweenJan1AndFilingDeadlineCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    yearEndTradSepSimpleIraValueCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    totalNonConversionDistributionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    totalRothConversionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    qualifiedCharitableDistributionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

export type Form8606Filing = z.infer<typeof Form8606FilingSchema>;
