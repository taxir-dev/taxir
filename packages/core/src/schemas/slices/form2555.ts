import { z } from 'zod';
import { HOUSING_LOCALITY_CODES, ZERO_CENTS } from '../../types/index.js';
import {
  EmployerRefSchema,
  IsoCountryCodeSchema,
  IsoDateSchema,
  NonNegativeCentsSchema,
  NonNegativeWholeDollarsSchema,
  OwnerRoleSchema,
} from '../primitives.js';

/** Statutory Form 2555 employer relationship classification (IRC § 911(b)(1)(B)(ii)). */
export const EMPLOYER_TYPE_CODES = [
  'US_COMPANY',
  'FOREIGN_ENTITY',
  'US_GOVT',
  'SELF_EMPLOYED',
] as const;

/** Form 2555 foreign residence/presence qualification test. */
export const FORM2555_QUALIFICATION_TESTS = [
  'BONA_FIDE_RESIDENCE',
  'PHYSICAL_PRESENCE',
] as const;

/** Zero-PII Form 2555 Physical Presence Test travel log segment (dates and ISO-2 codes only). */
export const Form2555TravelLogEntrySchema = z
  .object({
    countryCd: IsoCountryCodeSchema,
    arrivalDt: IsoDateSchema,
    departureDt: IsoDateSchema,
    daysInUs: z.int().min(0).max(366).default(0),
    usBusinessDays: z.int().min(0).max(366).default(0),
    usBusinessIncomeCents: NonNegativeCentsSchema.default(ZERO_CENTS),
  })
  .strict();

/** Strict zero-PII Form 2555 Foreign Earned Income & Housing filing slice (per spouse). */
export const Form2555FilingSchema = z
  .object({
    owner: OwnerRoleSchema.default('TAXPAYER'),
    employer_ref: EmployerRefSchema.optional(),
    employerTypeCd: z.enum(EMPLOYER_TYPE_CODES),
    taxHomeCountryCd: IsoCountryCodeSchema,
    taxHomeEstablishedDt: IsoDateSchema,
    citizenshipCountryCds: z.array(IsoCountryCodeSchema).default(['US']),
    qualificationTest: z.enum(FORM2555_QUALIFICATION_TESTS),
    bonaFideResidenceStartDt: IsoDateSchema.optional(),
    bonaFideResidenceEndDt: IsoDateSchema.optional(),
    pptPeriodStartDt: IsoDateSchema.optional(),
    pptPeriodEndDt: IsoDateSchema.optional(),
    qualifyingDaysInTaxYear: z.int().min(0).max(366),
    travelLog: z.array(Form2555TravelLogEntrySchema).default([]),
    foreignEmployerWagesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    foreignSelfEmploymentIncomeCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    employerProvidedHousingCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    qualifiedHousingExpensesCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    housingLocalityCd: z.enum(HOUSING_LOCALITY_CODES).default('DEFAULT'),
    customAnnualHousingLimitDollars: NonNegativeWholeDollarsSchema.optional(),
    allocableDeductionsCents: NonNegativeCentsSchema.default(ZERO_CENTS),
    revokedPriorFeieWithin5YearsInd: z.boolean().default(false),
    claimsHousingExclusionOrDeductionInd: z.boolean().default(true),
  })
  .strict();

export type EmployerTypeCode = (typeof EMPLOYER_TYPE_CODES)[number];
export type Form2555QualificationTest = (typeof FORM2555_QUALIFICATION_TESTS)[number];
export type Form2555TravelLogEntry = z.infer<typeof Form2555TravelLogEntrySchema>;
export type Form2555Filing = z.infer<typeof Form2555FilingSchema>;
