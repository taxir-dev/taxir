import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  CentsSchema,
  IsoDateSchema,
  LotRefSchema,
  NonNegativeCentsSchema,
  OwnerRoleSchema,
  PayerRefSchema,
} from '../primitives.js';

/** Form 8949 checkbox categories (`A`–`C` short-term, `D`–`F` long-term). */
export const FORM_8949_BOX_CATEGORIES = ['A', 'B', 'C', 'D', 'E', 'F'] as const;

/** Capital asset holding-period classification. */
export const CAPITAL_GAIN_TERMS = ['SHORT_TERM', 'LONG_TERM'] as const;

/** Non-PII asset class tag for Form 8949 / Schedule D lots. */
export const CAPITAL_ASSET_CLASSES = [
  'equity',
  'crypto',
  'collectible',
  'qsbs',
  'real_estate',
  'other',
] as const;

/** Strict zero-PII Form 1099-B / Form 8949 lot record anchored via `lot_ref`. */
export const CapitalAssetLotSchema = z
  .object({
    lot_ref: LotRefSchema,
    payer_ref: PayerRefSchema.optional(),
    owner: OwnerRoleSchema.default('TAXPAYER'),
    boxCategory: z.enum(FORM_8949_BOX_CATEGORIES),
    term: z.enum(CAPITAL_GAIN_TERMS),
    assetClass: z.enum(CAPITAL_ASSET_CLASSES).default('equity'),
    securitySymbolOrDesc: z.string().min(1).max(64).optional(),
    dateAcquired: IsoDateSchema.optional(),
    dateSold: IsoDateSchema,
    isVariousAcquiredDtInd: z.boolean().default(false),
    proceedsCents: NonNegativeCentsSchema,
    costBasisCents: NonNegativeCentsSchema,
    adjustmentCodes: z.array(z.string().regex(/^[A-Z]$/)).default([]),
    adjustmentAmtCents: CentsSchema.default(ZERO_CENTS),
    unrecapturedSec1250GainCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    collectibles28PctGainCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

/** Schedule D / Form 8949 capital asset collection and carryover slice. */
export const CapitalAssetsSliceSchema = z
  .object({
    lots: z.array(CapitalAssetLotSchema).default([]),
    priorShortTermLossCarryoverCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    priorLongTermLossCarryoverCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

export type Form8949BoxCategory = (typeof FORM_8949_BOX_CATEGORIES)[number];
export type CapitalGainTerm = (typeof CAPITAL_GAIN_TERMS)[number];
export type CapitalAssetClass = (typeof CAPITAL_ASSET_CLASSES)[number];
export type CapitalAssetLot = z.infer<typeof CapitalAssetLotSchema>;
export type CapitalAssetsSlice = z.infer<typeof CapitalAssetsSliceSchema>;
