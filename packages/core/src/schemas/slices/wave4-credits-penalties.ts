import { z } from 'zod';
import { ZERO_CENTS } from '../../types/index.js';
import {
  CareProviderRefSchema,
  DepRefSchema,
  F1095ARefSchema,
  F1098TRefSchema,
  F1099RRefSchema,
  NonNegativeCentsSchema,
  OwnerRoleSchema,
  SchoolRefSchema,
} from '../primitives.js';

/** Strict zero-PII Form 2441 care provider record. */
export const Form2441ProviderSchema = z
  .object({
    care_provider_ref: CareProviderRefSchema,
    amountPaidCents: NonNegativeCentsSchema,
    providerIdFurnishedInd: z.boolean().default(true),
    isHouseholdEmployeeInd: z.boolean().default(false),
  })
  .strict();

/** Strict zero-PII Form 2441 qualifying person expense record. */
export const Form2441QualifyingPersonSchema = z
  .object({
    dep_ref: DepRefSchema.optional(),
    isSpouseOrDisabledDependentInd: z.boolean().default(false),
    expensesPaidCents: NonNegativeCentsSchema,
  })
  .strict();

/** Strict zero-PII Form 2441 Child & Dependent Care Expenses & Part III DCAP input slice. */
export const Form2441ChildCareSchema = z
  .object({
    providers: z.array(Form2441ProviderSchema).default([]),
    qualifyingPersons: z.array(Form2441QualifyingPersonSchema).default([]),
    taxpayerStudentOrDisabledMonths: z.int().min(0).max(12).default(0),
    spouseStudentOrDisabledMonths: z.int().min(0).max(12).default(0),
    carryoverPriorYearDcapCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    forfeitedDcapBenefitsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    mfsLivedApartQualifiesInd: z.boolean().default(false),
  })
  .strict();

/** Student role values for Form 1098-T and Form 8863. */
export const EDUCATION_STUDENT_ROLES = ['TAXPAYER', 'SPOUSE', 'DEPENDENT'] as const;

/** Education credit claim types on Form 8863. */
export const EDUCATION_CREDIT_TYPES = ['AOTC', 'LLC'] as const;

/** Strict zero-PII Form 1098-T Tuition Statement input record. */
export const Form1098TSchema = z
  .object({
    f1098t_ref: F1098TRefSchema,
    school_ref: SchoolRefSchema,
    studentRole: z.enum(EDUCATION_STUDENT_ROLES),
    dep_ref: DepRefSchema.optional(),
    box1PaymentsReceivedCents: NonNegativeCentsSchema,
    box4PriorYearAdjustmentsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box5ScholarshipsOrGrantsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box6PriorYearScholarshipAdjustmentsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    box7IncludesNextYearPeriodInd: z.boolean().default(false),
    box8HalfTimeStudentInd: z.boolean().default(true),
    box9GraduateStudentInd: z.boolean().default(false),
  })
  .strict();

/** Strict zero-PII Form 8863 student credit claim entry. */
export const Form8863StudentSchema = z
  .object({
    studentRole: z.enum(EDUCATION_STUDENT_ROLES),
    dep_ref: DepRefSchema.optional(),
    f1098t_ref: F1098TRefSchema.optional(),
    school_ref: SchoolRefSchema.optional(),
    creditType: z.enum(EDUCATION_CREDIT_TYPES),
    additionalQualifiedExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    additionalTaxFreeAssistanceCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    receivedForm1098TInd: z.boolean().optional(),
    hasValidWorkSsnInd: z.boolean().optional(),
    enrolledHalfTimeInd: z.boolean().optional(),
    pursuingDegreeInd: z.boolean().default(true),
    completedFirst4YearsBeforeTaxYearInd: z.boolean().optional(),
    priorAotcYearsClaimed: z.int().min(0).max(4).default(0),
    hasFelonyDrugConvictionInd: z.boolean().default(false),
    under24NonrefundableAppliesInd: z.boolean().optional(),
  })
  .strict();

/** Strict zero-PII Form 8863 Education Credits input slice. */
export const Form8863EducationCreditsSchema = z
  .object({
    form1098T: z.array(Form1098TSchema).default([]),
    students: z.array(Form8863StudentSchema).default([]),
  })
  .strict();

/** HHS Federal Poverty Guideline tables used on Form 8962 Line 4. */
export const POVERTY_GUIDELINE_REGIONS = ['CONTIGUOUS_48_DC', 'ALASKA', 'HAWAII'] as const;

/** Strict zero-PII Form 1095-A Part III monthly row (months 1–12). */
export const Form1095AMonthlySchema = z
  .object({
    month: z.int().min(1).max(12),
    enrollmentPremiumCents: NonNegativeCentsSchema,
    slcspPremiumCents: NonNegativeCentsSchema,
    aptcPaidCents: NonNegativeCentsSchema,
    ineligibleForPtcMonthInd: z.boolean().default(false),
  })
  .strict();

/** Strict zero-PII Form 1095-A Health Insurance Marketplace Statement record. */
export const Form1095ASchema = z
  .object({
    f1095a_ref: F1095ARefSchema,
    annualEnrollmentPremiumCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    annualSlcspPremiumCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    annualAptcPaidCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    all12MonthsIdenticalInd: z.boolean().default(false),
    monthlyRows: z.array(Form1095AMonthlySchema).max(12).default([]),
    isCorrectedInd: z.boolean().default(false),
    isVoidInd: z.boolean().default(false),
  })
  .strict();

/** Strict zero-PII Form 8962 ACA Premium Tax Credit reconciliation input slice. */
export const Form8962AcaPtcSchema = z
  .object({
    form1095A: z.array(Form1095ASchema).default([]),
    povertyGuidelineRegion: z.enum(POVERTY_GUIDELINE_REGIONS).default('CONTIGUOUS_48_DC'),
    dependentsModifiedAgiCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    mfsDomesticAbuseOrAbandonmentInd: z.boolean().default(false),
    receivedAptcUnder100FplSafeHarborInd: z.boolean().default(false),
    marketplacePremiumsEligibleForSehiInd: z.boolean().default(false),
    hasSharedPolicyAllocationPartIVInd: z.boolean().default(false),
    electsYearOfMarriageAltCalcPartVInd: z.boolean().default(false),
  })
  .strict();

/** Canonical IRS Form 5329 Part I Line 2 exception codes (`01`–`23`, `99`, `NONE`). */
export const FORM_5329_EXCEPTION_CODES = [
  'NONE',
  '01',
  '02',
  '03',
  '04',
  '05',
  '06',
  '07',
  '08',
  '09',
  '10',
  '11',
  '12',
  '13',
  '14',
  '15',
  '16',
  '17',
  '18',
  '19',
  '20',
  '21',
  '22',
  '23',
  '99',
] as const;

/** Strict zero-PII Form 5329 Part I early distribution entry. */
export const Form5329EarlyDistributionItemSchema = z
  .object({
    owner: OwnerRoleSchema.default('TAXPAYER'),
    f1099r_ref: F1099RRefSchema.optional(),
    earlyDistributionCents: NonNegativeCentsSchema,
    exceptionCode: z.enum(FORM_5329_EXCEPTION_CODES).default('NONE'),
    exceptionAmountCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    isSimpleIraWithin2YearsInd: z.boolean().default(false),
  })
  .strict();

/** Strict zero-PII Form 5329 excess contribution part input (Parts III, IV, VII). */
export const Form5329ExcessContributionPartSchema = z
  .object({
    priorYearExcessCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    currentYearExcessOverrideCents: NonNegativeCentsSchema.optional(),
    withdrawnOrAbsorbedCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    yearEndAccountValueCents: NonNegativeCentsSchema.optional(),
  })
  .strict();

/** Strict zero-PII Form 5329 Part IX missed RMD excise tax input. */
export const Form5329MissedRmdPartIXSchema = z
  .object({
    requiredMinimumDistributionCents: NonNegativeCentsSchema,
    actualDistributionCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    timelyCorrectedWithinWindowInd: z.boolean().default(false),
    reasonableCauseWaiverRequestedInd: z.boolean().default(false),
    waiverAmountCents: NonNegativeCentsSchema.optional(),
  })
  .strict();

/** Strict zero-PII Form 5329 Additional Taxes input slice (Parts I, III, IV, VII, IX). */
export const Form5329AdditionalTaxesSchema = z
  .object({
    computeEarlyDistributionTaxFrom1099RInd: z.boolean().default(false),
    partIEarlyDistributions: z.array(Form5329EarlyDistributionItemSchema).default([]),
    partIIIExcessTraditionalIra: Form5329ExcessContributionPartSchema.optional(),
    partIVExcessRothIra: Form5329ExcessContributionPartSchema.optional(),
    partVIIExcessHsa: Form5329ExcessContributionPartSchema.optional(),
    partIXMissedRmd: Form5329MissedRmdPartIXSchema.optional(),
  })
  .strict();

export type Form2441Provider = z.infer<typeof Form2441ProviderSchema>;
export type Form2441QualifyingPerson = z.infer<typeof Form2441QualifyingPersonSchema>;
export type Form2441ChildCare = z.infer<typeof Form2441ChildCareSchema>;
export type EducationStudentRole = (typeof EDUCATION_STUDENT_ROLES)[number];
export type EducationCreditType = (typeof EDUCATION_CREDIT_TYPES)[number];
export type Form1098T = z.infer<typeof Form1098TSchema>;
export type Form8863Student = z.infer<typeof Form8863StudentSchema>;
export type Form8863EducationCredits = z.infer<typeof Form8863EducationCreditsSchema>;
export type PovertyGuidelineRegion = (typeof POVERTY_GUIDELINE_REGIONS)[number];
export type Form1095AMonthly = z.infer<typeof Form1095AMonthlySchema>;
export type Form1095A = z.infer<typeof Form1095ASchema>;
export type Form8962AcaPtc = z.infer<typeof Form8962AcaPtcSchema>;
export type Form5329ExceptionCode = (typeof FORM_5329_EXCEPTION_CODES)[number];
export type Form5329EarlyDistributionItem = z.infer<typeof Form5329EarlyDistributionItemSchema>;
export type Form5329ExcessContributionPart = z.infer<typeof Form5329ExcessContributionPartSchema>;
export type Form5329MissedRmdPartIX = z.infer<typeof Form5329MissedRmdPartIXSchema>;
export type Form5329AdditionalTaxes = z.infer<typeof Form5329AdditionalTaxesSchema>;
