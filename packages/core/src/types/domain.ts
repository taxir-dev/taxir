/** Supported U.S. Federal Form 1040 tax years in `@taxir/core`. */
export const SUPPORTED_TAX_YEARS = [2025, 2026] as const;

/** Default active Tax Year for `@taxir/core` and downstream packages. */
export const TAX_YEAR = 2026 as const;

/** Wire and JSON Schema contract version for TY 2026 Tier 0. */
export const SCHEMA_VERSION = '2026.0' as const;

/** Supported tax year union (`2025` verification bootstrap | `2026` primary target). */
export type TaxYear = (typeof SUPPORTED_TAX_YEARS)[number];

/** Canonical IRS Form 1040 filing statuses. */
export const FILING_STATUSES = ['SINGLE', 'MFJ', 'MFS', 'HOH', 'QSS'] as const;

/** IRS Form 1040 filing status code. */
export type FilingStatus = (typeof FILING_STATUSES)[number];

/** Non-PII taxpayer/spouse age bands replacing exact dates of birth. */
export const AGE_BANDS = [
  'under_19',
  '19_to_23',
  '24',
  '25_to_49',
  '50_to_54',
  '24_to_54',
  '55_to_64',
  '65_or_older',
] as const;

/** Non-PII age band enum for taxpayer and spouse. */
export type AgeBand = (typeof AGE_BANDS)[number];

/**
 * Returns whether `band` unambiguously satisfies the childless EIC age 25–64 window (IRC § 32(c)(1)(A)(ii)).
 * Returns `undefined` when `band` is omitted or the legacy ambiguous `'24_to_54'` value.
 */
export function isAgeBandAtLeast25Under65(band: AgeBand | undefined): boolean | undefined {
  if (band === '25_to_49' || band === '50_to_54' || band === '55_to_64') {
    return true;
  }
  if (band === 'under_19' || band === '19_to_23' || band === '24' || band === '65_or_older') {
    return false;
  }
  return undefined;
}

/**
 * Returns whether `band` unambiguously satisfies the age 50+ IRA catch-up threshold (IRC § 219(b)(5)(B)).
 * Returns `undefined` when `band` is omitted or the legacy ambiguous `'24_to_54'` value.
 */
export function isAgeBandAtLeast50(band: AgeBand | undefined): boolean | undefined {
  if (band === '50_to_54' || band === '55_to_64' || band === '65_or_older') {
    return true;
  }
  if (band === 'under_19' || band === '19_to_23' || band === '24' || band === '25_to_49') {
    return false;
  }
  return undefined;
}

/** Returns whether `band` satisfies the age 55+ HSA catch-up threshold (IRC § 223(b)(3)). */
export function isAgeBandAtLeast55(band: AgeBand | undefined): boolean {
  return band === '55_to_64' || band === '65_or_older';
}

/** Returns whether `band` satisfies the age 65+ threshold (IRC § 63(f), § 223(f)(4)(C)). */
export function isAgeBandAtLeast65(band: AgeBand | undefined): boolean {
  return band === '65_or_older';
}

/** Non-PII dependent age tiers at tax year end replacing exact DOB. */
export const DEPENDENT_AGE_TIERS = ['under_17', '17_to_18', 'student_19_to_23', 'other'] as const;

/** Non-PII age tier enum for dependents. */
export type DependentAgeTier = (typeof DEPENDENT_AGE_TIERS)[number];

/** Non-PII U.S. tax residency status used for Form 1040 vs. 1040-NR scope gating. */
export const RESIDENCY_STATUSES = ['US_CITIZEN_OR_RESIDENT', 'DUAL_STATUS', 'NRA'] as const;

/** Tax residency status code. */
export type ResidencyStatus = (typeof RESIDENCY_STATUSES)[number];

/** Owner role on joint returns (`TAXPAYER` vs `SPOUSE`). */
export const OWNER_ROLES = ['TAXPAYER', 'SPOUSE'] as const;

/** Document or income owner role. */
export type OwnerRole = (typeof OWNER_ROLES)[number];

/** Canonical Federal form, schedule, and filing-scope identifiers. */
export const FORM_IDS = [
  'F1040',
  'SCH_B',
  'SCH_1',
  'SCH_1A',
  'SCH_2',
  'SCH_3',
  'SCH_A',
  'SCH_C',
  'SCH_D',
  'SCH_SE',
  'SCH_8812',
  'F8949',
  'F3922',
  'F8995',
  'F8995A',
  'F8889',
  'SCH_E',
  'F8582',
  'F8959',
  'F8960',
  'F6251',
  'F4868',
  'F1116',
  'F2555',
  'F8938',
  'F8606',
  'F1040NR',
  'F8621',
  'F5471',
  'F8865',
  'F3520',
  'F8615',
  'F8814',
  'SCH_EIC',
  'F8962',
  'F3921',
  'F8801',
  'F4562',
  'F4952',
  'F8829',
  'F5329',
  'F8833',
  'F8863',
  'F2441',
  'SCH_F',
  'SCH_H',
  'SCH_K1',
  'F8880',
  'F4797',
  'F8283',
  'F3800',
  'F7203',
  'F461',
  'F4547',
  'F6781',
  'F6252',
  'F8839',
  'F2210',
  'FINCEN_114',
] as const;

/** Federal form or schedule identifier. */
export type FormId = (typeof FORM_IDS)[number];

/** Closed-world implementation status for each Federal form in a ruleset tier. */
export const CAPABILITY_STATUSES = ['SUPPORTED', 'HARD_BLOCK', 'WARNING_ONLY'] as const;

/** Form capability status in `CapabilityManifest`. */
export type CapabilityStatus = (typeof CAPABILITY_STATUSES)[number];

/** Macro IRS Notice Form 2555 foreign housing locality identifiers (non-identifying). */
export const HOUSING_LOCALITY_CODES = [
  'DEFAULT',
  'GB_LONDON',
  'CH_ZURICH',
  'CH_GENEVA',
  'FR_PARIS',
  'HK_HONG_KONG',
  'SG_SINGAPORE',
  'JP_TOKYO',
] as const;

/** IRS Form 2555 foreign housing locality code. */
export type HousingLocalityCode = (typeof HOUSING_LOCALITY_CODES)[number];

/** Separate Form 1116 Foreign Tax Credit basket income categories. */
export const FORM1116_INCOME_CATEGORIES = [
  'GENERAL',
  'PASSIVE',
  'FOREIGN_BRANCH',
] as const;

/** Form 1116 income category code. */
export type Form1116IncomeCategory = (typeof FORM1116_INCOME_CATEGORIES)[number];
