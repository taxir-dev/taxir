import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  IsoCountryCodeSchema,
  NonNegativeCentsSchema,
  OwnerRoleSchema,
  PayerRefSchema,
} from '../primitives.js';

/** Strict zero-PII Form 1099-INT record anchored via `payer_ref`. */
export const Interest1099Schema = z
  .object({
    payer_ref: PayerRefSchema,
    owner: OwnerRoleSchema.default('TAXPAYER'),
    box1InterestIncomeCents: NonNegativeCentsSchema,
    box2EarlyWithdrawalPenaltyCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box3UsSavingsBondsTreasuryCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box4FedTaxWithheldCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box6ForeignTaxPaidCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    foreignCountryCd: IsoCountryCodeSchema.optional(),
    box8TaxExemptInterestCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box9SpecifiedPrivateActivityBondInterestCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

export type Interest1099 = z.infer<typeof Interest1099Schema>;
