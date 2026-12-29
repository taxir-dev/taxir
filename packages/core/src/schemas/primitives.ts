import { z } from 'zod';
import {
  AGE_BANDS,
  DEPENDENT_AGE_TIERS,
  FILING_STATUSES,
  OPAQUE_REF_PATTERN,
  OWNER_ROLES,
  RESIDENCY_STATUSES,
  SCHEMA_VERSION,
} from '../types/index.js';

/** Integer monetary amount in U.S. cents (`Cents`). */
export const CentsSchema = z.int().brand<'Cents'>();

/** Non-negative integer monetary amount in U.S. cents (`Cents`). */
export const NonNegativeCentsSchema = z.int().min(0).brand<'Cents'>();

/** Integer monetary amount in U.S. whole dollars (`WholeDollars`). */
export const WholeDollarsSchema = z.int().brand<'WholeDollars'>();

/** Non-negative integer monetary amount in U.S. whole dollars (`WholeDollars`). */
export const NonNegativeWholeDollarsSchema = z.int().min(0).brand<'WholeDollars'>();

/** Integer basis-points rate `[0, 10_000]` (`RateBps`). */
export const RateBpsSchema = z.int().min(0).max(10_000).brand<'RateBps'>();

/** Integer minor-unit foreign currency amount (`ForeignAmount`). */
export const ForeignAmountSchema = z.int().brand<'ForeignAmount'>();

/** Supported TaxIR wire schema version. */
export const SchemaVersionSchema = z.literal(SCHEMA_VERSION);

/** Supported U.S. Federal Form 1040 tax year (`2025 | 2026`, avoiding untagged unions). */
export const TaxYearSchema = z.literal([2025, 2026]);

/** Form 1040 filing status schema. */
export const FilingStatusSchema = z.enum(FILING_STATUSES);

/** Non-PII taxpayer/spouse age band schema. */
export const AgeBandSchema = z.enum(AGE_BANDS);

/** Non-PII dependent age tier schema. */
export const DependentAgeTierSchema = z.enum(DEPENDENT_AGE_TIERS);

/** Non-PII U.S. tax residency status schema. */
export const ResidencyStatusSchema = z.enum(RESIDENCY_STATUSES);

/** Return owner role (`TAXPAYER` | `SPOUSE`). */
export const OwnerRoleSchema = z.enum(OWNER_ROLES);

/** Strict `YYYY-MM-DD` event date schema. */
export const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Uppercase ISO 3166-1 alpha-2 country code schema. */
export const IsoCountryCodeSchema = z.string().regex(/^[A-Z]{2}$/);

/** Uppercase U.S. USPS two-letter state/territory code schema. */
export const UsStateCodeSchema = z.string().regex(/^[A-Z]{2}$/);

/** Opaque `w2_ref` identifier schema. */
export const W2RefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'W2Ref'>();

/** Opaque `employer_ref` identifier schema. */
export const EmployerRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'EmployerRef'>();

/** Opaque `payer_ref` identifier schema. */
export const PayerRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'PayerRef'>();

/** Opaque `lot_ref` identifier schema. */
export const LotRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'LotRef'>();

/** Opaque `espp_ref` identifier schema. */
export const EsppRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'EsppRef'>();

/** Opaque `biz_ref` identifier schema. */
export const BizRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'BizRef'>();

/** Opaque `rental_ref` identifier schema. */
export const RentalRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'RentalRef'>();

/** Opaque `dep_ref` identifier schema. */
export const DepRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'DepRef'>();

/** Opaque `asset_ref` identifier schema. */
export const AssetRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'AssetRef'>();

/** Opaque `f1099r_ref` identifier schema. */
export const F1099RRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'F1099RRef'>();

/** Opaque `ssa1099_ref` identifier schema. */
export const Ssa1099RefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'Ssa1099Ref'>();

/** Opaque `vehicle_ref` identifier schema (Form 1098-VLI). */
export const VehicleRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'VehicleRef'>();

/** Opaque `f1099g_ref` identifier schema (Form 1099-G). */
export const F1099GRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'F1099GRef'>();

/** Opaque `w2g_ref` identifier schema (Form W-2G). */
export const W2GRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'W2GRef'>();

/** Opaque `f1098e_ref` identifier schema (Form 1098-E). */
export const F1098ERefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'F1098ERef'>();

/** Opaque `care_provider_ref` identifier schema (Form 2441). */
export const CareProviderRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'CareProviderRef'>();

/** Opaque `f1098t_ref` identifier schema (Form 1098-T). */
export const F1098TRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'F1098TRef'>();

/** Opaque `school_ref` identifier schema (Form 1098-T / Form 8863). */
export const SchoolRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'SchoolRef'>();

/** Opaque `f1095a_ref` identifier schema (Form 1095-A). */
export const F1095ARefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'F1095ARef'>();

/** Opaque `line8b_lender_ref` identifier schema. */
export const Line8bLenderRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'Line8bLenderRef'>();

/** Opaque `dep_asset_ref` identifier schema (Form 4562). */
export const DepAssetRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'DepAssetRef'>();

/** Opaque `home_office_ref` identifier schema (Form 8829). */
export const HomeOfficeRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'HomeOfficeRef'>();

/** Opaque `prop_disp_ref` identifier schema (Form 4797). */
export const PropDispRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'PropDispRef'>();

/** Opaque `k1_ref` identifier schema (Schedule K-1). */
export const K1RefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'K1Ref'>();

/** Opaque `qbi_agg_ref` identifier schema (Form 8995-A Schedule B). */
export const QbiAggRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'QbiAggRef'>();

/** Opaque `iso_ref` identifier schema (Form 3921 ISO exercise). */
export const IsoRefSchema = z.string().regex(OPAQUE_REF_PATTERN).brand<'IsoRef'>();

/** Opaque `gift_8283_ref` identifier schema (Form 8283 noncash charitable gift). */
export const CharityGift8283RefSchema = z
  .string()
  .regex(OPAQUE_REF_PATTERN)
  .brand<'CharityGift8283Ref'>();

/** Opaque `trump_account_ref` identifier schema (Form 4547 Trump Account election). */
export const TrumpAccountRefSchema = z
  .string()
  .regex(OPAQUE_REF_PATTERN)
  .brand<'TrumpAccountRef'>();
