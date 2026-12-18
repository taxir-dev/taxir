import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import { IsoCountryCodeSchema, NonNegativeCentsSchema } from '../primitives.js';

/** Strict Schedule B Part III foreign accounts and foreign trusts indicator slice. */
export const ScheduleBPartIIISchema = z
  .object({
    hasForeignAccounts: z.boolean().default(false),
    fbarFilingRequiredInd: z.boolean().default(false),
    foreignAccountCountryCds: z.array(IsoCountryCodeSchema).default([]),
    hasForeignTrust: z.boolean().default(false),
    maxAggregateForeignAccountValueCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

export type ScheduleBPartIII = z.infer<typeof ScheduleBPartIIISchema>;
