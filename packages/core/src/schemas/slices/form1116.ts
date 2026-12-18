import { z } from 'zod';
import { FORM1116_INCOME_CATEGORIES, ZERO_CENTS } from '../../types/index.js';
import {
  IsoCountryCodeSchema,
  IsoDateSchema,
  NonNegativeCentsSchema,
} from '../primitives.js';

/** Foreign tax accounting basis mode (`PAID` vs `ACCRUED`). */
export const FOREIGN_TAX_BASIS_MODES = ['PAID', 'ACCRUED'] as const;

/** Prior-year Form 1116 Schedule B foreign tax carryover entry (10-year FIFO). */
export const Form1116CarryoverEntrySchema = z
  .object({
    originTaxYear: z.int().min(2015).max(2025),
    remainingCarryforwardCents: NonNegativeCentsSchema,
  })
  .strict();

/** Country-level foreign income & tax paid item within a Form 1116 basket. */
export const Form1116CountryItemSchema = z
  .object({
    foreignCountryCd: IsoCountryCodeSchema,
    grossForeignIncomeCents: NonNegativeCentsSchema,
    grossForeignQualifiedDividendsAndLtcgCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    definitelyRelatedDeductionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    foreignTaxesPaidOrAccruedCents: NonNegativeCentsSchema,
    foreignTaxPaidDt: IsoDateSchema.optional(),
    isForeignEarnedIncomeSubjectTo2555Ind: z.boolean().default(false),
    isSanctionedSec901jCountryInd: z.boolean().default(false),
  })
  .strict();

/** Single Form 1116 basket input (`GENERAL`, `PASSIVE`, or `FOREIGN_BRANCH`). */
export const Form1116BasketInputSchema = z
  .object({
    incomeCategoryCd: z.enum(FORM1116_INCOME_CATEGORIES),
    paidOrAccruedInd: z.enum(FOREIGN_TAX_BASIS_MODES).default('PAID'),
    items: z.array(Form1116CountryItemSchema).min(1),
    priorCarryforwards: z.array(Form1116CarryoverEntrySchema).default([]),
    carrybackToPriorYearCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

/** Strict zero-PII Form 1116 Foreign Tax Credit return slice. */
export const Form1116SliceSchema = z
  .object({
    electDirectCreditSec904jInd: z.boolean().default(true),
    electDeductionInsteadOfCreditInd: z.boolean().default(false),
    baskets: z.array(Form1116BasketInputSchema).default([]),
  })
  .strict();

export type ForeignTaxBasisMode = (typeof FOREIGN_TAX_BASIS_MODES)[number];
export type Form1116CarryoverEntry = z.infer<typeof Form1116CarryoverEntrySchema>;
export type Form1116CountryItem = z.infer<typeof Form1116CountryItemSchema>;
export type Form1116BasketInput = z.infer<typeof Form1116BasketInputSchema>;
export type Form1116Slice = z.infer<typeof Form1116SliceSchema>;
