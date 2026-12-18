import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  IsoCountryCodeSchema,
  NonNegativeCentsSchema,
  OwnerRoleSchema,
  PayerRefSchema,
} from '../primitives.js';

/** Strict zero-PII Form 1099-DIV record anchored via `payer_ref`. */
export const Dividends1099Schema = z
  .object({
    payer_ref: PayerRefSchema,
    owner: OwnerRoleSchema.default('TAXPAYER'),
    box1aOrdinaryDividendsCents: NonNegativeCentsSchema,
    box1bQualifiedDividendsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box2aTotalCapitalGainDistributionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box2bUnrecapturedSec1250GainCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box2dCollectibles28PctGainCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box4FedTaxWithheldCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box5Sec199ADividendsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box7ForeignTaxPaidCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    foreignCountryCd: IsoCountryCodeSchema.optional(),
    box12ExemptInterestDividendsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

export type Dividends1099 = z.infer<typeof Dividends1099Schema>;
