import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  EmployerRefSchema,
  NonNegativeCentsSchema,
  OwnerRoleSchema,
  UsStateCodeSchema,
  W2RefSchema,
} from '../primitives.js';

/** Single W-2 Box 12 code/amount entry. */
export const W2Box12EntrySchema = z
  .object({
    code: z.string().regex(/^[A-Z]{1,2}$/),
    amountCents: NonNegativeCentsSchema,
  })
  .strict();

/** Single W-2 Box 14 code/amount entry (used to detect OBBBA `TTOC` triggers). */
export const W2Box14EntrySchema = z
  .object({
    code: z.string().min(1).max(16),
    amountCents: NonNegativeCentsSchema,
  })
  .strict();

/** Non-identifying W-2 Boxes 15–20 state/local wages & withholding summary. */
export const W2StateLocalEntrySchema = z
  .object({
    stateCode: UsStateCodeSchema,
    stateWagesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    stateTaxWithheldCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    localWagesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    localTaxWithheldCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

/** Strict zero-PII Form W-2 record anchored via `w2_ref` and `employer_ref`. */
export const W2Schema = z
  .object({
    w2_ref: W2RefSchema,
    employer_ref: EmployerRefSchema,
    owner: OwnerRoleSchema.default('TAXPAYER'),
    box1WagesCents: NonNegativeCentsSchema,
    box2FedTaxWithheldCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box3SsWagesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box4SsTaxWithheldCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box5MedicareWagesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box6MedicareTaxWithheldCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box7SsTipsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box8AllocatedTipsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box10DependentCareBenefitsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box11NonqualifiedPlansCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    statutoryEmployeeInd: z.boolean().default(false),
    retirementPlanInd: z.boolean().default(false),
    thirdPartySickPayInd: z.boolean().default(false),
    box12: z.array(W2Box12EntrySchema).default([]),
    box14: z.array(W2Box14EntrySchema).default([]),
    stateTaxes: z.array(W2StateLocalEntrySchema).default([]),
  })
  .strict();

export type W2Box12Entry = z.infer<typeof W2Box12EntrySchema>;
export type W2Box14Entry = z.infer<typeof W2Box14EntrySchema>;
export type W2StateLocalEntry = z.infer<typeof W2StateLocalEntrySchema>;
export type W2 = z.infer<typeof W2Schema>;
