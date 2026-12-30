import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  BizRefSchema,
  CentsSchema,
  IsoCountryCodeSchema,
  K1RefSchema,
  NonNegativeCentsSchema,
  OwnerRoleSchema,
  QbiAggRefSchema,
} from '../primitives.js';

/** Schedule K-1 entity form types supported in Wave 6. */
export const K1_ENTITY_TYPES = [
  'PARTNERSHIP_1065',
  'SCORP_1120S',
  'ESTATE_TRUST_1041',
] as const;

/** Form 1116 foreign tax basket classifications carried through Schedule K-1. */
export const K1_FOREIGN_TAX_BASKETS = ['PASSIVE', 'GENERAL', 'FOREIGN_BRANCH'] as const;

/** Strict zero-PII Schedule K-1 (1065 / 1120-S / 1041) input schema. */
export const ScheduleK1Schema = z
  .object({
    // Identity / participation (zero PII — opaque k1_ref only)
    k1_ref: K1RefSchema,
    owner: OwnerRoleSchema.default('TAXPAYER'),
    entityType: z.enum(K1_ENTITY_TYPES),
    isPassiveActivityInd: z.boolean().default(false),
    isActiveParticipationRentalInd: z.boolean().default(false),
    isGeneralPartnerOrActiveLlcMemberInd: z.boolean().default(false),
    isPubliclyTradedPartnershipInd: z.boolean().default(false),
    isFinalK1Ind: z.boolean().default(false),
    isSstbInd: z.boolean().default(false),
    qbi_agg_ref: QbiAggRefSchema.optional(),

    // Business / rental boxes
    ordinaryBusinessIncomeCents: CentsSchema.default(ZERO_CENTS),
    netRentalRealEstateIncomeCents: CentsSchema.default(ZERO_CENTS),
    otherNetRentalIncomeCents: CentsSchema.default(ZERO_CENTS),
    guaranteedPaymentsServicesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    guaranteedPaymentsCapitalCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    unreimbursedPartnershipExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    otherPortfolioOrOrdinaryIncomeCents: CentsSchema.default(ZERO_CENTS),

    // Fan-out boxes
    interestIncomeCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    taxExemptInterestCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    ordinaryDividendsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    qualifiedDividendsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    royaltiesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    netShortTermCapitalGainCents: CentsSchema.default(ZERO_CENTS),
    netLongTermCapitalGainCents: CentsSchema.default(ZERO_CENTS),
    collectibles28PctGainCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    unrecapturedSec1250GainCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    netSec1231GainCents: CentsSchema.default(ZERO_CENTS),
    section179DeductionCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    cashCharitableContributionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    nonCashCharitableContributionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    investmentInterestExpenseCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    selfEmploymentEarningsBox14ACents: CentsSchema.default(ZERO_CENTS),
    amtAdjustmentCents: CentsSchema.default(ZERO_CENTS),
    privateActivityBondInterestCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    foreignTaxesPaidCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    foreignGrossIncomeCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    foreignTaxBasket: z.enum(K1_FOREIGN_TAX_BASKETS).default('PASSIVE'),
    foreignCountryCd: IsoCountryCodeSchema.optional(),

    // Statement A QBI (§ 199A)
    qbiQualifiedIncomeCents: CentsSchema.optional(),
    qbiW2WagesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    qbiUbiaQualifiedPropertyCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    qbiSec199AReitDividendsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    qbiPtpIncomeCents: CentsSchema.default(ZERO_CENTS),

    // 4-layer loss stack inputs (Form 7203 basis / § 465 at-risk / Form 8582 PAL)
    stockOrOutsideBasisBeforeLossCents: NonNegativeCentsSchema.optional(),
    shareholderDebtBasisBeforeLossCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    priorYearBasisSuspendedLossCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    atRiskAmountBeforeLossCents: NonNegativeCentsSchema.optional(),
    priorYearAtRiskSuspendedLossCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    priorYearPassiveSuspendedLossCents: NonNegativeCentsSchema.default(ZERO_CENTS),

    // Narrow exotic K-1 hard-block flags
    hasSec754ElectionInd: z.boolean().default(false),
    hasComplexForm6198AtRiskInd: z.boolean().default(false),
    hasScheduleK3GiltiOrSubpartFInd: z.boolean().default(false),
    hasForm8865ForeignPartnershipInd: z.boolean().default(false),
    hasUnsupportedK1OtherCodesInd: z.boolean().default(false),
  })
  .strict();

/** Strict zero-PII Form 8995-A Schedule B QBI trade/business aggregation group. */
export const QbiAggregationGroupSchema = z
  .object({
    qbi_agg_ref: QbiAggRefSchema,
    bizRefs: z.array(BizRefSchema).default([]),
    k1Refs: z.array(K1RefSchema).default([]),
    samePersonOrGroup50PctOwnershipInd: z.boolean().default(true),
    meetsAtLeastTwoOperationalFactorsInd: z.boolean().default(true),
  })
  .strict();

/** Strict zero-PII Form 461 Excess Business Loss additional inputs (`IRC § 461(l)`). */
export const ExcessBusinessLoss461OptionsSchema = z
  .object({
    otherBusinessIncomeOrLossCents: CentsSchema.default(ZERO_CENTS),
    businessNetCapitalGainCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

export type K1EntityType = (typeof K1_ENTITY_TYPES)[number];
export type K1ForeignTaxBasket = (typeof K1_FOREIGN_TAX_BASKETS)[number];
export type ScheduleK1 = z.infer<typeof ScheduleK1Schema>;
export type QbiAggregationGroup = z.infer<typeof QbiAggregationGroupSchema>;
export type ExcessBusinessLoss461Options = z.infer<typeof ExcessBusinessLoss461OptionsSchema>;
