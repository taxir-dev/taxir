import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  CentsSchema,
  CharityGift8283RefSchema,
  DepRefSchema,
  EmployerRefSchema,
  FilingStatusSchema,
  IsoDateSchema,
  IsoRefSchema,
  NonNegativeCentsSchema,
  OwnerRoleSchema,
  PayerRefSchema,
  TrumpAccountRefSchema,
} from '../primitives.js';

/** Form 8283 noncash property categories. */
export const FORM_8283_PROPERTY_CATEGORIES = [
  'PUBLICLY_TRADED_SECURITIES',
  'CLOTHING_HOUSEHOLD',
  'REAL_ESTATE',
  'VEHICLE_BOAT_PLANE',
  'ART_COLLECTIBLES',
  'CONSERVATION_EASEMENT',
  'OTHER_PROPERTY',
] as const;

/** Form 8283 donee organization type affecting IRC § 170(b)/(e) limits. */
export const FORM_8283_DONEE_TYPES = [
  'PUBLIC_CHARITY_50PCT',
  'PRIVATE_NONOPERATING_FOUNDATION_30PCT',
] as const;

/** Form 8283 donor holding-period classification. */
export const FORM_8283_HOLDING_PERIODS = ['LONG_TERM', 'SHORT_TERM_OR_ORDINARY'] as const;

/** Form 8283 how-acquired options. */
export const FORM_8283_HOW_ACQUIRED = [
  'PURCHASE',
  'GIFT',
  'INHERITANCE',
  'EXCHANGE',
  'OTHER',
] as const;

/**
 * Strict zero-PII Form 3921 / IRC § 422 Incentive Stock Option exercise & optional disposition
 * record anchored via opaque `iso_ref` (Boxes 1–5 plus paired 1099-B / AMT basis tracking).
 */
export const IsoExercise3921Schema = z
  .object({
    iso_ref: IsoRefSchema,
    employer_ref: EmployerRefSchema.optional(),
    payer_ref: PayerRefSchema.optional(),
    owner: OwnerRoleSchema.default('TAXPAYER'),
    securitySymbolOrDesc: z.string().min(1).max(64).optional(),
    dateOptionGranted: IsoDateSchema,
    dateOptionExercised: IsoDateSchema,
    exercisePricePerShareCents: NonNegativeCentsSchema,
    exerciseDateFmvPerShareCents: NonNegativeCentsSchema,
    sharesTransferredMicros: z.int().min(1),
    isDisposedInTaxYearInd: z.boolean().default(false),
    dateSold: IsoDateSchema.optional(),
    proceedsCents: NonNegativeCentsSchema.optional(),
    receivedForm1099BInd: z.boolean().default(true),
    basisReportedToIrsInd: z.boolean().default(true),
    reported1099BCostBasisCents: NonNegativeCentsSchema.optional(),
    washSaleDisallowedCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    ordinaryIncomeIncludedInW2Box1Ind: z.boolean().default(false),
    w2Box1ReportedOrdinaryIncomeCents: NonNegativeCentsSchema.optional(),
    exercisedInPriorYearAmtBasisAlreadyRecognizedInd: z.boolean().default(false),
  })
  .strict();

/** Strict zero-PII Form 8801 Prior Year Minimum Tax Credit (IRC § 53) inputs. */
export const Form8801PriorYearAmtSchema = z
  .object({
    priorYearMinimumTaxCreditCarryforwardCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    priorYearAmtPaidCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    priorYearExclusionItemsAmtCents: NonNegativeCentsSchema.optional(),
    priorYearTaxableIncomeBeforeExemptionCents: CentsSchema.optional(),
    priorYearExclusionAdjustmentsCents: CentsSchema.default(ZERO_CENTS),
    priorYearRegularTaxAfterFtcCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    priorYearAmtFtcOnExclusionItemsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    priorYearFilingStatus: FilingStatusSchema.optional(),
    priorYearTaxYear: z.literal([2024, 2025]).optional(),
  })
  .strict();

/** Strict zero-PII Form 4952 Investment Interest Expense Deduction (IRC § 163(d)) inputs. */
export const Form4952InvestmentInterestSchema = z
  .object({
    priorYearDisallowedInvestmentInterestCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    electQualifiedDividendsAndLtcgCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    otherInvestmentIncomeCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    investmentExpensesLine5Cents: NonNegativeCentsSchema.default(ZERO_CENTS),
    amtInvestmentInterestCarryforwardInCents: NonNegativeCentsSchema.optional(),
  })
  .strict();

/** Strict zero-PII Form 8283 noncash charitable contribution record (> $500). */
export const Form8283NoncashGiftSchema = z
  .object({
    gift_8283_ref: CharityGift8283RefSchema,
    donee_ref: PayerRefSchema,
    propertyCategory: z.enum(FORM_8283_PROPERTY_CATEGORIES),
    doneeType: z.enum(FORM_8283_DONEE_TYPES).default('PUBLIC_CHARITY_50PCT'),
    holdingPeriod: z.enum(FORM_8283_HOLDING_PERIODS).default('LONG_TERM'),
    dateContributed: IsoDateSchema,
    dateAcquired: IsoDateSchema.optional(),
    howAcquired: z.enum(FORM_8283_HOW_ACQUIRED).default('PURCHASE'),
    donorCostOrAdjustedBasisCents: NonNegativeCentsSchema,
    fairMarketValueCents: NonNegativeCentsSchema,
    bargainSaleAmountReceivedCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    elects50PctBasisStepDownInd: z.boolean().default(false),
    hasQualifiedAppraisalInd: z.boolean().default(false),
    hasDoneeAcknowledgmentInd: z.boolean().default(false),
    hasForm1098CInd: z.boolean().default(false),
    isGoodUsedConditionOrBetterInd: z.boolean().default(true),
  })
  .strict();

/**
 * Strict zero-PII Form 4547 Trump Account Election (P.L. 119-21 § 70204; IRC §§ 530A, 128, 6434).
 * Reuses allowlisted non-PII indicator `hasValidWorkSsnInd` (no SSN value ever stored).
 */
export const Form4547TrumpAccountElectionSchema = z
  .object({
    trump_account_ref: TrumpAccountRefSchema,
    dep_ref: DepRefSchema.optional(),
    owner: OwnerRoleSchema.default('TAXPAYER'),
    beneficiaryUnder18AtYearEndInd: z.boolean().default(true),
    hasValidWorkSsnInd: z.boolean().default(true),
    bornInPilotWindow2025To2028Ind: z.boolean().default(false),
    isUsCitizenInd: z.boolean().default(true),
    electsInitialAccountEstablishmentInd: z.boolean().default(true),
    electsSection6434PilotContributionInd: z.boolean().default(false),
    priorSection6434ElectionMadeInd: z.boolean().default(false),
    annualPrivateContributionCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    employerSection128ContributionCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    qualifiedGeneralContributionCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

export type Form8283PropertyCategory = (typeof FORM_8283_PROPERTY_CATEGORIES)[number];
export type Form8283DoneeType = (typeof FORM_8283_DONEE_TYPES)[number];
export type Form8283HoldingPeriod = (typeof FORM_8283_HOLDING_PERIODS)[number];
export type Form8283HowAcquired = (typeof FORM_8283_HOW_ACQUIRED)[number];
export type IsoExercise3921 = z.infer<typeof IsoExercise3921Schema>;
export type Form8801PriorYearAmt = z.infer<typeof Form8801PriorYearAmtSchema>;
export type Form4952InvestmentInterest = z.infer<typeof Form4952InvestmentInterestSchema>;
export type Form8283NoncashGift = z.infer<typeof Form8283NoncashGiftSchema>;
export type Form4547TrumpAccountElection = z.infer<typeof Form4547TrumpAccountElectionSchema>;
