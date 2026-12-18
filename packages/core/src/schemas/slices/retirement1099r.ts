import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  F1099RRefSchema,
  NonNegativeCentsSchema,
  OwnerRoleSchema,
  PayerRefSchema,
  UsStateCodeSchema,
} from '../primitives.js';

/** Non-identifying Form 1099-R state/local withholding summary. */
export const Retirement1099RStateLocalEntrySchema = z
  .object({
    stateCode: UsStateCodeSchema,
    stateDistributionCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    stateTaxWithheldCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    localDistributionCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    localTaxWithheldCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

/** Strict zero-PII Form 1099-R record anchored via `f1099r_ref` and `payer_ref`. */
export const Retirement1099RSchema = z
  .object({
    f1099r_ref: F1099RRefSchema,
    payer_ref: PayerRefSchema,
    owner: OwnerRoleSchema.default('TAXPAYER'),
    box1GrossDistributionCents: NonNegativeCentsSchema,
    box2aTaxableAmountCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    taxableAmountNotDeterminedInd: z.boolean().default(false),
    totalDistributionInd: z.boolean().default(false),
    box3CapitalGainCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box4FedTaxWithheldCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box5EmployeeContributionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box7DistributionCodeTxt: z.string().regex(/^[A-Z0-9]{1,2}$/).default('7'),
    iraSepSimpleInd: z.boolean().default(false),
    isRolloverInd: z.boolean().default(false),
    stateTaxes: z.array(Retirement1099RStateLocalEntrySchema).default([]),
  })
  .strict();

export type Retirement1099RStateLocalEntry = z.infer<typeof Retirement1099RStateLocalEntrySchema>;
export type Retirement1099R = z.infer<typeof Retirement1099RSchema>;
