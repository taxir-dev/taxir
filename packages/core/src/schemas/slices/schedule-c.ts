import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  BizRefSchema,
  IsoCountryCodeSchema,
  NonNegativeCentsSchema,
  OwnerRoleSchema,
} from '../primitives.js';

/** Schedule C accounting method enum. */
export const ACCOUNTING_METHODS = ['CASH', 'ACCRUAL', 'OTHER'] as const;

/** Strict zero-PII Schedule C trade or business slice anchored via `biz_ref`. */
export const ScheduleCSchema = z
  .object({
    biz_ref: BizRefSchema,
    owner: OwnerRoleSchema.default('TAXPAYER'),
    principalBusinessActivityCd: z.string().regex(/^\d{6}$/),
    accountingMethod: z.enum(ACCOUNTING_METHODS).default('CASH'),
    isSstbInd: z.boolean().default(false),
    materialParticipationInd: z.boolean().default(true),
    required1099FiledInd: z.boolean().default(true),
    statutoryEmployeeInd: z.boolean().default(false),
    grossReceiptsCents: NonNegativeCentsSchema,
    returnsAndAllowancesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    costOfGoodsSoldCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    otherIncomeCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    advertisingExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    carAndTruckExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    contractLaborExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    insuranceExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    interestExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    legalAndProfessionalExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    officeExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    rentOrLeaseExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    repairsAndMaintenanceCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    suppliesExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    taxesAndLicensesExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    travelAndMealsDeductibleCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    utilitiesExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    wagesPaidExpenseCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    otherExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    simplifiedHomeOfficeSqFt: z.int().min(0).max(300).default(0),
    w2WagesPaidForQbiCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    ubiaQualifiedPropertyCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

/** Schedule SE & QBI global election/carryover flags. */
export const ScheduleSEOptionsSchema = z
  .object({
    exemptForm4361Ind: z.boolean().default(false),
    exemptForm4029Ind: z.boolean().default(false),
    exemptTotalizationInd: z.boolean().default(false),
    totalizationCountryCd: IsoCountryCodeSchema.optional(),
    optionalMethodInd: z.boolean().default(false),
    priorYearQbiLossCarryforwardCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    priorYearReitPtpQbiLossCarryforwardCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    electsAggregationScheduleBInd: z.boolean().default(false),
    hasAgCoopScheduleDInd: z.boolean().default(false),
  })
  .strict();

export type AccountingMethod = (typeof ACCOUNTING_METHODS)[number];
export type ScheduleC = z.infer<typeof ScheduleCSchema>;
export type ScheduleSEOptions = z.infer<typeof ScheduleSEOptionsSchema>;
