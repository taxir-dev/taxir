import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import { NonNegativeCentsSchema } from '../primitives.js';

/**
 * Closed-world out-of-scope Tier 1–4 triggers evaluated deterministically by `@taxir/lint`
 * so unsupported forms, deductions, and regimes never silently omit taxes or credits.
 */
export const ScopeTriggersSchema = z
  .object({
    hasScheduleC: z.boolean().default(false),
    hasCapitalAssetSales: z.boolean().default(false),
    hasRetirementDistributions1099R: z.boolean().default(false),
    hasHsaActivity8889: z.boolean().default(false),
    hasItemizedDeductionsScheduleA: z.boolean().default(false),
    claimsSeniorDeductionSchedule1A: z.boolean().default(false),
    claimsChildOrDependentCredits8812: z.boolean().default(false),
    hasQbiDeduction8995: z.boolean().default(false),
    hasRentalOrRoyaltyScheduleE: z.boolean().default(false),
    hasAdditionalMedicareTax8959: z.boolean().default(false),
    hasNiit8960: z.boolean().default(false),
    hasAmtPreferenceItems6251: z.boolean().default(false),
    claimsForm2555Feie: z.boolean().default(false),
    claimsForm1116Ftc: z.boolean().default(false),
    hasForm8938SpecifiedForeignAssets: z.boolean().default(false),
    hasForm8606NondeductibleIra: z.boolean().default(false),
    isDualStatusYear: z.boolean().default(false),
    hasForm8840Or8843Or8854: z.boolean().default(false),
    ownsForeignPooledFundPfic: z.boolean().default(false),
    aggregatePficValueCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    hasPficSaleOrDistribution: z.boolean().default(false),
    hasActivePficQefOrMtmElection: z.boolean().default(false),
    ownsForeignCorp10PctPlus: z.boolean().default(false),
    ownsForeignPartnership10PctOr100k: z.boolean().default(false),
    foreignGiftExceedsThreshold: z.boolean().default(false),
    electsForm8814: z.boolean().default(false),
    hasForm1095A: z.boolean().default(false),
    receivedMarketplaceAptc: z.boolean().default(false),
    claimsPremiumTaxCredit: z.boolean().default(false),
    claimsSelfEmployedTipsDeduction: z.boolean().default(false),
    claimsOvertimeDeduction: z.boolean().default(false),
    claimsVehicleLoanInterestDeduction: z.boolean().default(false),
    hasScheduleK1: z.boolean().default(false),
    hasForm3921IsoExercise: z.boolean().default(false),
    hasForm8801PriorYearAmtCredit: z.boolean().default(false),
    hasForm4562Depreciation: z.boolean().default(false),
    hasForm8829HomeOffice: z.boolean().default(false),
    hasForm5329AdditionalTax: z.boolean().default(false),
    hasForm8833TreatyPosition: z.boolean().default(false),
    hasForm8863EducationCredits: z.boolean().default(false),
    hasForm2441ChildCareCredit: z.boolean().default(false),
    hasScheduleFOrH: z.boolean().default(false),
  })
  .strict();

export type ScopeTriggers = z.infer<typeof ScopeTriggersSchema>;
