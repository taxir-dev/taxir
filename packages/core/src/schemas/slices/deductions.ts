import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  BizRefSchema,
  Line8bLenderRefSchema,
  NonNegativeCentsSchema,
  OwnerRoleSchema,
  PayerRefSchema,
  VehicleRefSchema,
} from '../primitives.js';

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
    gamblingLossesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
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

/** Strict zero-PII Schedule 1-A Part II business tip entry linked to a Schedule C `biz_ref`. */
export const Schedule1ABusinessTipEntrySchema = z
  .object({
    biz_ref: BizRefSchema,
    qualifiedTipsReportedCents: NonNegativeCentsSchema,
    otherAllocableDeductionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

/** Strict zero-PII Schedule 1-A Part II Qualified Tips options & business tips (IRC § 224). */
export const Schedule1ATipsSchema = z
  .object({
    taxpayerHasValidSsnForTipsInd: z.boolean().default(true),
    spouseHasValidSsnForTipsInd: z.boolean().default(true),
    w2EmployerIsSstbDisqualifiedInd: z.boolean().default(false),
    businessTips: z.array(Schedule1ABusinessTipEntrySchema).default([]),
  })
  .strict();

/** Strict zero-PII Schedule 1-A Part III non-employee qualified overtime entry (1099-NEC/MISC). */
export const Schedule1ANonEmployeeOvertimeEntrySchema = z
  .object({
    payer_ref: PayerRefSchema,
    owner: OwnerRoleSchema.default('TAXPAYER'),
    qualifiedOvertimeCents: NonNegativeCentsSchema,
  })
  .strict();

/** Strict zero-PII Schedule 1-A Part III Qualified Overtime options & 1099 entries (IRC § 225). */
export const Schedule1AOvertimeSchema = z
  .object({
    taxpayerHasValidSsnForOvertimeInd: z.boolean().default(true),
    spouseHasValidSsnForOvertimeInd: z.boolean().default(true),
    nonEmployeeOvertime: z.array(Schedule1ANonEmployeeOvertimeEntrySchema).default([]),
  })
  .strict();

/** Strict zero-PII Form 1098-VLI passenger vehicle loan interest statement anchored by `vehicle_ref`. */
export const VehicleLoanInterest1098VliSchema = z
  .object({
    vehicle_ref: VehicleRefSchema,
    lender_ref: PayerRefSchema,
    owner: OwnerRoleSchema.default('TAXPAYER'),
    box1InterestPaidCents: NonNegativeCentsSchema,
    businessDeductedInterestCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    originalUseStartsWithTaxpayerInd: z.boolean().default(true),
    finalAssemblyInUsInd: z.boolean().default(true),
    loanOriginatedAfter2024Ind: z.boolean().default(true),
  })
  .strict();

/** Strict zero-PII Schedule 1-A Parts II–IV deduction inputs (IRC §§ 224, 225, 163(h)(4)). */
export const Schedule1ADeductionsSchema = z
  .object({
    tips: Schedule1ATipsSchema.optional(),
    overtime: Schedule1AOvertimeSchema.optional(),
    vehicleLoanInterest: z.array(VehicleLoanInterest1098VliSchema).default([]),
  })
  .strict();

/** Strict deductions schema including Draft Form 1040 Line 12f, Schedule A, and Schedule 1-A. */
export const DeductionsSchema = z
  .object({
    method: z.enum(DEDUCTION_METHODS).default('STANDARD'),
    nonItemizerCashCharitableContributionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    qualifyingPublicCharityCashOnlyAttested: z.boolean().default(false),
    itemized: ScheduleAItemizedSchema.optional(),
    seniorDeduction: Schedule1APartVSchema.optional(),
    schedule1A: Schedule1ADeductionsSchema.optional(),
  })
  .strict();

export type ScheduleAItemized = z.infer<typeof ScheduleAItemizedSchema>;
export type Schedule1APartV = z.infer<typeof Schedule1APartVSchema>;
export type Schedule1ABusinessTipEntry = z.infer<typeof Schedule1ABusinessTipEntrySchema>;
export type Schedule1ATips = z.infer<typeof Schedule1ATipsSchema>;
export type Schedule1ANonEmployeeOvertimeEntry = z.infer<
  typeof Schedule1ANonEmployeeOvertimeEntrySchema
>;
export type Schedule1AOvertime = z.infer<typeof Schedule1AOvertimeSchema>;
export type VehicleLoanInterest1098Vli = z.infer<typeof VehicleLoanInterest1098VliSchema>;
export type Schedule1ADeductions = z.infer<typeof Schedule1ADeductionsSchema>;
export type Deductions = z.infer<typeof DeductionsSchema>;
