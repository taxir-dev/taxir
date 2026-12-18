import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import { Line8bLenderRefSchema, NonNegativeCentsSchema } from '../primitives.js';

/** Deduction election modes (`STANDARD` vs `ITEMIZED`). */
export const DEDUCTION_METHODS = ['STANDARD', 'ITEMIZED'] as const;

/** Strict zero-PII Schedule A itemized deduction inputs (OBBBA TY 2026 & TY 2025). */
export const ScheduleAItemizedSchema = z
  .object({
    medicalAndDentalExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    stateAndLocalIncomeOrSalesTaxCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    stateAndLocalRealEstateTaxCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    stateAndLocalPersonalPropertyTaxCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    mortgageInterestLine8aCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    mortgageInterestLine8bCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    line8b_lender_ref: Line8bLenderRefSchema.optional(),
    mortgagePointsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    investmentInterestCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    charitableCashCurrentYearCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    charitableNonCashCurrentYearCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    charitableCashPre2026CarryoverCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    charitableNonCashPre2026CarryoverCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    otherItemizedDeductionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

/** Strict zero-PII Schedule 1-A Part V Senior Deduction eligibility flags. */
export const Schedule1APartVSchema = z
  .object({
    hasValidSsnForSeniorDeduction: z.boolean().default(true),
    spouseHasValidSsnForSeniorDeduction: z.boolean().default(true),
  })
  .strict();

/** Strict deductions schema including Draft Form 1040 Line 12f, Schedule A, and Schedule 1-A Part V. */
export const DeductionsSchema = z
  .object({
    method: z.enum(DEDUCTION_METHODS).default('STANDARD'),
    nonItemizerCashCharitableContributionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    qualifyingPublicCharityCashOnlyAttested: z.boolean().default(false),
    itemized: ScheduleAItemizedSchema.optional(),
    seniorDeduction: Schedule1APartVSchema.optional(),
  })
  .strict();

export type ScheduleAItemized = z.infer<typeof ScheduleAItemizedSchema>;
export type Schedule1APartV = z.infer<typeof Schedule1APartVSchema>;
export type Deductions = z.infer<typeof DeductionsSchema>;
