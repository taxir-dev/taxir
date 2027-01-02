import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  IsoDateSchema,
  NonNegativeCentsSchema,
  OwnerRoleSchema,
  RentalRefSchema,
} from '../primitives.js';

/** Canonical Schedule E Part I property classifications. */
export const RENTAL_PROPERTY_TYPES = [
  'SINGLE_FAMILY',
  'MULTI_FAMILY',
  'VACATION_SHORT_TERM',
  'COMMERCIAL',
  'LAND',
  'ROYALTIES',
  'SELF_RENTAL',
  'OTHER',
] as const;

/** Strict zero-PII Schedule E Part I rental real estate / royalty property schema anchored via `rental_ref`. */
export const ScheduleERentalPropertySchema = z
  .object({
    rental_ref: RentalRefSchema,
    owner: OwnerRoleSchema.default('TAXPAYER'),
    propertyType: z.enum(RENTAL_PROPERTY_TYPES).default('SINGLE_FAMILY'),
    fairRentalDays: z.int().min(0).max(366).default(365),
    personalUseDays: z.int().min(0).max(366).default(0),
    activeParticipationInd: z.boolean().default(true),
    realEstateProfessionalInd: z.boolean().default(false),
    rentsReceivedCents: NonNegativeCentsSchema,
    advertisingCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    autoAndTravelCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    cleaningAndMaintenanceCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    commissionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    insuranceCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    insuranceCoverageStartDate: IsoDateSchema.optional(),
    insuranceCoverageEndDate: IsoDateSchema.optional(),
    insuranceCoveragePeriodUnverifiedInd: z.boolean().default(false),
    legalAndProfessionalCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    managementFeesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    mortgageInterestPaidBanksCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    otherInterestCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    repairsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    suppliesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    taxesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    utilitiesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    priorYearContinuingDepreciationCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    newCurrentYearDepreciableAssetInd: z.boolean().default(false),
    otherExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    priorYearUnallowedLossCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

/** Return-level passive activity options & prior-year carryforward (`Form 8582` / `IRC § 469(i)(5)`). */
export const PassiveActivityOptionsSchema = z
  .object({
    mfsLivedApartAllYearInd: z.boolean().default(false),
    priorYearUnallowedPassiveLossCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

export type RentalPropertyType = (typeof RENTAL_PROPERTY_TYPES)[number];
export type ScheduleERentalProperty = z.infer<typeof ScheduleERentalPropertySchema>;
export type PassiveActivityOptions = z.infer<typeof PassiveActivityOptionsSchema>;
