import { z } from 'zod';
import {
  AgeBandSchema,
  FilingStatusSchema,
  ResidencyStatusSchema,
} from '../primitives.js';

/** Strict Tier 0 Form 1040 header schema (100% free of taxpayer/spouse PII). */
export const HeaderSchema = z
  .object({
    filingStatus: FilingStatusSchema,
    taxpayerAgeBand: AgeBandSchema,
    spouseAgeBand: AgeBandSchema.optional(),
    isFullTimeStudent: z.boolean().default(false),
    spouseIsFullTimeStudent: z.boolean().default(false),
    isBlind: z.boolean().default(false),
    spouseIsBlind: z.boolean().default(false),
    canBeClaimedAsDependent: z.boolean().default(false),
    spouseCanBeClaimedAsDependent: z.boolean().default(false),
    spouseItemizes: z.boolean().default(false),
    hasLivingParent: z.boolean().optional(),
    earnedIncomeExceedsHalfSupport: z.boolean().optional(),
    qualifyingChildrenCount: z.int().min(0).max(20).default(0),
    taxpayerHasValidWorkSsnInd: z.boolean().default(true),
    spouseHasValidWorkSsnInd: z.boolean().default(true),
    residencyStatus: ResidencyStatusSchema.default('US_CITIZEN_OR_RESIDENT'),
    residesAbroadInd: z.boolean().default(false),
    mfsLivedApartAllYearInd: z.boolean().optional(),
  })
  .strict();

export type Header = z.infer<typeof HeaderSchema>;
