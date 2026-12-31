import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  F1098ERefSchema,
  NonNegativeCentsSchema,
  OwnerRoleSchema,
  PayerRefSchema,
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
    exceptionTo20PctAdditionalTaxInd: z.boolean().default(false),
  })
  .strict();

/** Strict zero-PII Schedule 1 Line 11 Educator Expenses (IRC § 62(a)(2)(D)). */
export const EducatorExpensesSchema = z
  .object({
    taxpayerEducatorExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    taxpayerIsEligibleEducatorInd: z.boolean().default(true),
    spouseEducatorExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    spouseIsEligibleEducatorInd: z.boolean().default(false),
  })
  .strict();

/** Strict zero-PII Schedule 1 Line 20 Traditional IRA contribution record (IRC § 219). */
export const TraditionalIraContributionSchema = z
  .object({
    owner: OwnerRoleSchema.default('TAXPAYER'),
    contributionCents: NonNegativeCentsSchema,
    coveredByWorkplacePlanInd: z.boolean().optional(),
    age50OrOlderInd: z.boolean().optional(),
  })
  .strict();

/** Strict zero-PII Form 1098-E Student Loan Interest statement (IRC § 221). */
export const StudentLoanInterest1098ESchema = z
  .object({
    f1098e_ref: F1098ERefSchema,
    lender_ref: PayerRefSchema,
    box1InterestPaidCents: NonNegativeCentsSchema,
  })
  .strict();

/** Above-the-line adjustments slice (Educator, HSA, SEHI, SEP, Traditional IRA, Student Loan Interest). */
export const AdjustmentsSliceSchema = z
  .object({
    hsa: z.array(HsaForm8889Schema).default([]),
    seHealthInsurancePremiumsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    sepSimpleQualifiedPlanContributionCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    sepContributionRateBps: RateBpsSchema.optional(),
    educatorExpenses: EducatorExpensesSchema.optional(),
    traditionalIra: z.array(TraditionalIraContributionSchema).max(2).default([]),
    studentLoanInterest1098E: z.array(StudentLoanInterest1098ESchema).default([]),
  })
  .strict();

export type HsaCoverageType = (typeof HSA_COVERAGE_TYPES)[number];
export type HsaForm8889 = z.infer<typeof HsaForm8889Schema>;
export type EducatorExpenses = z.infer<typeof EducatorExpensesSchema>;
export type TraditionalIraContribution = z.infer<typeof TraditionalIraContributionSchema>;
export type StudentLoanInterest1098E = z.infer<typeof StudentLoanInterest1098ESchema>;
export type AdjustmentsSlice = z.infer<typeof AdjustmentsSliceSchema>;
