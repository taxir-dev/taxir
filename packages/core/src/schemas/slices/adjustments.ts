import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  NonNegativeCentsSchema,
  OwnerRoleSchema,
  RateBpsSchema,
} from '../primitives.js';

/** Form 8889 HDHP coverage type enum. */
export const HSA_COVERAGE_TYPES = ['SELF', 'FAMILY'] as const;

/** Strict zero-PII Form 8889 HSA contribution & distribution record. */
export const HsaForm8889Schema = z
  .object({
    owner: OwnerRoleSchema.default('TAXPAYER'),
    coverageType: z.enum(HSA_COVERAGE_TYPES),
    monthsEligible: z.int().min(0).max(12).default(12),
    directContributionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    employerContributionsOverrideCents: NonNegativeCentsSchema.optional(),
    distributionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    qualifiedMedicalExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    lastMonthRuleTestingPeriodAppliedInd: z.boolean().default(false),
    acaBronzeOrCatastrophicHdhpInd: z.boolean().default(false),
    dpcArrangementMonthlyFeeCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

/** Above-the-line adjustments slice (Form 8889 HSA, Form 7206 SEHI, Pub. 560 SEP/Solo 401k). */
export const AdjustmentsSliceSchema = z
  .object({
    hsa: z.array(HsaForm8889Schema).default([]),
    seHealthInsurancePremiumsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    sepSimpleQualifiedPlanContributionCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    sepContributionRateBps: RateBpsSchema.optional(),
  })
  .strict();

export type HsaCoverageType = (typeof HSA_COVERAGE_TYPES)[number];
export type HsaForm8889 = z.infer<typeof HsaForm8889Schema>;
export type AdjustmentsSlice = z.infer<typeof AdjustmentsSliceSchema>;
