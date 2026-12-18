import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  AssetRefSchema,
  CentsSchema,
  IsoCountryCodeSchema,
  NonNegativeCentsSchema,
  OwnerRoleSchema,
} from '../primitives.js';

/** Form 8938 Specified Foreign Financial Asset class enum. */
export const FORM8938_ASSET_CLASSES = [
  'DEPOSIT_ACCOUNT',
  'CUSTODIAL_ACCOUNT',
  'FOREIGN_STOCK_OR_SECURITY',
  'FOREIGN_PARTNERSHIP_OR_ENTITY',
  'FOREIGN_CONTRACT_OR_INSURANCE',
  'FOREIGN_TRUST_OR_ESTATE',
  'OTHER_FOREIGN_FINANCIAL_ASSET',
] as const;

/** Strict zero-PII Form 8938 Specified Foreign Financial Asset record anchored via `asset_ref`. */
export const Form8938AssetSchema = z
  .object({
    asset_ref: AssetRefSchema,
    owner: OwnerRoleSchema.default('TAXPAYER'),
    assetClass: z.enum(FORM8938_ASSET_CLASSES),
    institutionCountryCd: IsoCountryCodeSchema,
    openedInYearInd: z.boolean().default(false),
    closedInYearInd: z.boolean().default(false),
    jointWithSpouseInd: z.boolean().default(false),
    maxValueCents: NonNegativeCentsSchema,
    yearEndValueCents: NonNegativeCentsSchema,
    foreignCurrencyCd: z.string().regex(/^[A-Z]{3}$/).default('USD'),
    fxRateMicros: z.int().min(1).default(1_000_000),
    reportedOnOtherIntlFormInd: z.boolean().default(false),
    taxItemInterestCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    taxItemDividendsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    taxItemRoyaltiesOrOtherCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    taxItemGainsOrLossesCents: CentsSchema.default(ZERO_CENTS),
  })
  .strict();

/** Strict zero-PII Form 8938 FATCA reporting slice. */
export const Form8938SliceSchema = z
  .object({
    qualifiesAbroadThresholdInd: z.boolean().optional(),
    assets: z.array(Form8938AssetSchema).default([]),
  })
  .strict();

export type Form8938AssetClass = (typeof FORM8938_ASSET_CLASSES)[number];
export type Form8938Asset = z.infer<typeof Form8938AssetSchema>;
export type Form8938Slice = z.infer<typeof Form8938SliceSchema>;
