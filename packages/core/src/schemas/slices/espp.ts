import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  EmployerRefSchema,
  EsppRefSchema,
  IsoDateSchema,
  NonNegativeCentsSchema,
  OwnerRoleSchema,
  PayerRefSchema,
} from '../primitives.js';

/** Fixed-point scaling factor for fractional ESPP share counts (`1_000_000` = `1.000000` share). */
export const ESPP_SHARES_MICROS_SCALE = 1_000_000 as const;

/**
 * Strict zero-PII Form 3922 / IRC § 423 Employee Stock Purchase Plan disposition record
 * anchored via `espp_ref` (matching Form 3922 Boxes 1–8 plus paired Form 1099-B sale data
 * and W-2 Box 1 ordinary-income reconciliation).
 */
export const EsppDispositionSchema = z
  .object({
    espp_ref: EsppRefSchema,
    employer_ref: EmployerRefSchema.optional(),
    payer_ref: PayerRefSchema.optional(),
    owner: OwnerRoleSchema.default('TAXPAYER'),
    securitySymbolOrDesc: z.string().min(1).max(64).optional(),
    dateOptionGranted: IsoDateSchema,
    dateOptionExercised: IsoDateSchema,
    dateLegalTitleTransferred: IsoDateSchema.optional(),
    dateSold: IsoDateSchema,
    grantDateFmvPerShareCents: NonNegativeCentsSchema,
    exerciseDateFmvPerShareCents: NonNegativeCentsSchema,
    exercisePricePerShareCents: NonNegativeCentsSchema,
    box8GrantDateExercisePricePerShareCents: NonNegativeCentsSchema.optional(),
    sharesSoldMicros: z.int().min(1),
    proceedsCents: NonNegativeCentsSchema,
    receivedForm1099BInd: z.boolean().default(true),
    basisReportedToIrsInd: z.boolean().default(true),
    reported1099BCostBasisCents: NonNegativeCentsSchema.optional(),
    washSaleDisallowedCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    ordinaryIncomeIncludedInW2Box1Ind: z.boolean().default(false),
    w2Box1ReportedOrdinaryIncomeCents: NonNegativeCentsSchema.optional(),
  })
  .strict();

export type EsppDisposition = z.infer<typeof EsppDispositionSchema>;
