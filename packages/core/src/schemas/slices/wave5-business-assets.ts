import { z } from 'zod';
import { ZERO_CENTS, rateBps } from '../../types/index.js';
import {
  BizRefSchema,
  DepAssetRefSchema,
  HomeOfficeRefSchema,
  NonNegativeCentsSchema,
  PropDispRefSchema,
  RateBpsSchema,
  RentalRefSchema,
} from '../primitives.js';

/** MACRS recovery classes supported on Form 4562. */
export const MACRS_RECOVERY_CLASSES = [
  '3_YR',
  '5_YR',
  '7_YR',
  '10_YR',
  '15_YR',
  '20_YR',
  'QIP_15_YR',
  '27_5_YR',
  '39_YR',
] as const;

/** Activity routing targets for Form 4562 depreciable assets. */
export const DEPRECIATION_ACTIVITY_TYPES = [
  'SCHEDULE_C',
  'SCHEDULE_E_RENTAL',
  'FORM_8829_HOME_OFFICE',
] as const;

/** MACRS placed-in-service conventions. */
export const DEPRECIATION_CONVENTIONS = [
  'AUTO',
  'HALF_YEAR',
  'MID_QUARTER',
  'MID_MONTH',
] as const;

/** MACRS depreciation calculation methods. */
export const DEPRECIATION_METHODS = ['GDS_200DB', 'GDS_150DB', 'GDS_SL', 'ADS_SL'] as const;

/** Computation formula basis for real-property mid-month straight-line MACRS depreciation. */
export const DEPRECIATION_COMPUTATION_METHODS = [
  'PUB_946_TABLE',
  'DIRECT_STRAIGHT_LINE_WORKSHEET',
  'DIRECT_EXACT_FORMULA',
] as const;

/** IRC § 280F listed-property classifications. */
export const LISTED_PROPERTY_TYPES = [
  'NONE',
  'PASSENGER_AUTO',
  'HEAVY_SUV_OVER_6000_LBS',
  'OTHER_LISTED',
] as const;

/** Strict zero-PII Form 4562 depreciable asset ledger entry. */
export const Form4562AssetSchema = z
  .object({
    dep_asset_ref: DepAssetRefSchema,
    activityType: z.enum(DEPRECIATION_ACTIVITY_TYPES),
    biz_ref: BizRefSchema.optional(),
    rental_ref: RentalRefSchema.optional(),
    recoveryClass: z.enum(MACRS_RECOVERY_CLASSES),
    method: z.enum(DEPRECIATION_METHODS).optional(),
    computationMethod: z.enum(DEPRECIATION_COMPUTATION_METHODS).default('PUB_946_TABLE'),
    convention: z.enum(DEPRECIATION_CONVENTIONS).default('AUTO'),
    placedInServiceYear: z.int().min(1987).max(2026),
    placedInServiceMonth: z.int().min(1).max(12),
    costBasisCents: NonNegativeCentsSchema,
    businessUseBps: RateBpsSchema.default(rateBps(10_000)),
    listedPropertyType: z.enum(LISTED_PROPERTY_TYPES).default('NONE'),
    electSection179Cents: NonNegativeCentsSchema.default(ZERO_CENTS),
    isSection179EligibleInd: z.boolean().default(true),
    acquiredBeforeJan202025Ind: z.boolean().default(false),
    electOutBonusInd: z.boolean().default(false),
    priorDepreciationAllowedCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    disposedInCurrentYearInd: z.boolean().default(false),
    disposedMonth: z.int().min(1).max(12).optional(),
  })
  .strict();

/** Strict zero-PII Form 4562 Depreciation & Amortization input slice. */
export const Form4562DepreciationSchema = z
  .object({
    assets: z.array(Form4562AssetSchema).default([]),
    priorYearSection179CarryoverCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    electOutBonusClasses: z.array(z.enum(MACRS_RECOVERY_CLASSES)).default([]),
    priorYearMacrsContinuingCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    forceMidQuarterConventionInd: z.boolean().default(false),
  })
  .strict();

/** Strict zero-PII Form 8829 Expenses for Business Use of Your Home input record. */
export const Form8829HomeOfficeSchema = z
  .object({
    home_office_ref: HomeOfficeRefSchema,
    biz_ref: BizRefSchema,
    officeSqFt: z.int().min(1).max(50_000),
    totalHomeSqFt: z.int().min(1).max(100_000),
    isDaycareFacilityInd: z.boolean().default(false),
    daycareHoursUsedInYear: z.int().min(0).max(8_784).optional(),
    directMortgageInterestCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    indirectMortgageInterestCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    directRealEstateTaxesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    indirectRealEstateTaxesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    directCasualtyLossCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    indirectCasualtyLossCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    directOperatingExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    indirectInsuranceCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    indirectRentCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    indirectRepairsAndMaintenanceCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    indirectUtilitiesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    indirectOtherExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    priorYearCarryoverOperatingCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    priorYearCarryoverDepreciationCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    homeAdjustedBasisCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    homeFmvAtFirstBusinessUseCents: NonNegativeCentsSchema.optional(),
    landValueCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    firstBusinessUseYear: z.int().min(1987).max(2026).optional(),
    firstBusinessUseMonth: z.int().min(1).max(12).optional(),
    scheduleAAlreadyNetOfHomeOfficeInd: z.boolean().default(false),
  })
  .strict();

/** Form 4797 property classification categories. */
export const FORM_4797_PROPERTY_CLASSES = [
  'SEC_1245_PERSONAL',
  'SEC_1250_REAL',
  'SEC_1231_NONDEPRECIABLE',
  'ORDINARY_BUSINESS',
] as const;

/** Form 4797 activity origin categories. */
export const FORM_4797_ACTIVITY_TYPES = [
  'SCHEDULE_C',
  'SCHEDULE_E_RENTAL',
  'OTHER_BUSINESS',
] as const;

/** Strict zero-PII Form 4797 business property disposition entry. */
export const Form4797DispositionSchema = z
  .object({
    prop_disp_ref: PropDispRefSchema,
    activityType: z.enum(FORM_4797_ACTIVITY_TYPES),
    biz_ref: BizRefSchema.optional(),
    rental_ref: RentalRefSchema.optional(),
    dep_asset_ref: DepAssetRefSchema.optional(),
    propertyClass: z.enum(FORM_4797_PROPERTY_CLASSES),
    heldMoreThanOneYearInd: z.boolean(),
    isPassiveActivityInd: z.boolean().default(false),
    grossSalesPriceCents: NonNegativeCentsSchema,
    costOrOtherBasisCents: NonNegativeCentsSchema,
    expenseOfSaleCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    depreciationAllowedOrAllowableCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    sec1250AdditionalDepreciationOverSlCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    isCompletePassiveDispositionInd: z.boolean().default(false),
  })
  .strict();

/** Strict zero-PII Form 4797 Sales of Business Property input slice. */
export const Form4797SliceSchema = z
  .object({
    dispositions: z.array(Form4797DispositionSchema).default([]),
    prior5YearNonrecapturedSec1231LossesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

export type MacrsRecoveryClass = (typeof MACRS_RECOVERY_CLASSES)[number];
export type DepreciationActivityType = (typeof DEPRECIATION_ACTIVITY_TYPES)[number];
export type DepreciationConvention = (typeof DEPRECIATION_CONVENTIONS)[number];
export type DepreciationMethod = (typeof DEPRECIATION_METHODS)[number];
export type DepreciationComputationMethod = (typeof DEPRECIATION_COMPUTATION_METHODS)[number];
export type ListedPropertyType = (typeof LISTED_PROPERTY_TYPES)[number];
export type Form4562Asset = z.infer<typeof Form4562AssetSchema>;
export type Form4562Depreciation = z.infer<typeof Form4562DepreciationSchema>;
export type Form8829HomeOffice = z.infer<typeof Form8829HomeOfficeSchema>;
export type Form4797PropertyClass = (typeof FORM_4797_PROPERTY_CLASSES)[number];
export type Form4797ActivityType = (typeof FORM_4797_ACTIVITY_TYPES)[number];
export type Form4797Disposition = z.infer<typeof Form4797DispositionSchema>;
export type Form4797Slice = z.infer<typeof Form4797SliceSchema>;
