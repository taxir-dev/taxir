import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  F1099GRefSchema,
  NonNegativeCentsSchema,
  OwnerRoleSchema,
  PayerRefSchema,
  W2GRefSchema,
} from '../primitives.js';

/** Canonical Schedule 1 Line 8z other-income category codes. */
export const OTHER_INCOME_LINE8Z_CATEGORIES = [
  'PRIZES_AWARDS',
  'JURY_DUTY',
  'HOBBY',
  'CANCELED_DEBT_MISC',
  'OTHER',
] as const;

/** Strict zero-PII Form 1099-G (Unemployment Compensation & State/Local Income Tax Refunds). */
export const Form1099GSchema = z
  .object({
    f1099g_ref: F1099GRefSchema,
    payer_ref: PayerRefSchema,
    owner: OwnerRoleSchema.default('TAXPAYER'),
    box1UnemploymentCompensationCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    repaidUnemploymentCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box2StateOrLocalTaxRefundCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    priorYearItemizedDeductionsInd: z.boolean().default(false),
    taxableStateRefundOverrideCents: NonNegativeCentsSchema.optional(),
    box4FedTaxWithheldCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

/** Strict zero-PII Form W-2G (Certain Gambling Winnings). */
export const GamblingW2GSchema = z
  .object({
    w2g_ref: W2GRefSchema,
    payer_ref: PayerRefSchema,
    owner: OwnerRoleSchema.default('TAXPAYER'),
    box1GrossWinningsCents: NonNegativeCentsSchema,
    box4FedTaxWithheldCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

/** Strict zero-PII non-slip Form 1040 Lines 1b/1c/1h and Schedule 1 Lines 8b/8z income items. */
export const OtherIncomeSliceSchema = z
  .object({
    householdEmployeeWagesLine1bCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    unreportedTipIncomeLine1cCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    otherEarnedIncomeLine1hCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    nonW2GGamblingWinningsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    otherIncomeLine8zCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    otherIncomeLine8zCategoryCd: z.enum(OTHER_INCOME_LINE8Z_CATEGORIES).optional(),
  })
  .strict();

export type OtherIncomeLine8zCategoryCd = (typeof OTHER_INCOME_LINE8Z_CATEGORIES)[number];
export type Form1099G = z.infer<typeof Form1099GSchema>;
export type GamblingW2G = z.infer<typeof GamblingW2GSchema>;
export type OtherIncomeSlice = z.infer<typeof OtherIncomeSliceSchema>;
