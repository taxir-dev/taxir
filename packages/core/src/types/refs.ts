import type { Brand } from './money.js';

/** Regex source string for all opaque `*_ref` identifiers (`^[a-z][a-z0-9_]{1,23}$`). */
export const OPAQUE_REF_REGEX_SOURCE = '^[a-z][a-z0-9_]{1,23}$';

/** Compiled regex validating opaque `*_ref` identifiers. */
export const OPAQUE_REF_PATTERN = /^[a-z][a-z0-9_]{1,23}$/;

/** Opaque identifier uniquely referencing a single Form W-2 slip. */
export type W2Ref = Brand<string, 'W2Ref'>;

/** Opaque identifier grouping W-2 slips or Form 2555 records from the same employer. */
export type EmployerRef = Brand<string, 'EmployerRef'>;

/** Opaque identifier grouping 1099-INT / 1099-DIV / 1099-R / 1099-NEC / 1099-MISC slips by payer. */
export type PayerRef = Brand<string, 'PayerRef'>;

/** Opaque identifier uniquely referencing a Form 8949 / 1099-B capital asset lot. */
export type LotRef = Brand<string, 'LotRef'>;

/** Opaque identifier uniquely referencing a Form 3922 / ESPP stock disposition. */
export type EsppRef = Brand<string, 'EsppRef'>;

/** Opaque identifier uniquely referencing a Schedule C business. */
export type BizRef = Brand<string, 'BizRef'>;

/** Opaque identifier uniquely referencing a Schedule E rental property. */
export type RentalRef = Brand<string, 'RentalRef'>;

/** Opaque identifier uniquely referencing a dependent. */
export type DepRef = Brand<string, 'DepRef'>;

/** Opaque identifier uniquely referencing a Form 8938 foreign asset. */
export type AssetRef = Brand<string, 'AssetRef'>;

/** Opaque identifier uniquely referencing a Form 1099-R distribution slip. */
export type F1099RRef = Brand<string, 'F1099RRef'>;

/** Opaque identifier uniquely referencing a Form SSA-1099 / RRB-1099 benefit statement. */
export type Ssa1099Ref = Brand<string, 'Ssa1099Ref'>;

/** Opaque identifier uniquely referencing a qualified passenger vehicle (Form 1098-VLI). */
export type VehicleRef = Brand<string, 'VehicleRef'>;

/** Opaque identifier uniquely referencing a Form 1099-G government payment statement. */
export type F1099GRef = Brand<string, 'F1099GRef'>;

/** Opaque identifier uniquely referencing a Form W-2G gambling winnings statement. */
export type W2GRef = Brand<string, 'W2GRef'>;

/** Opaque identifier uniquely referencing a Form 1098-E student loan interest statement. */
export type F1098ERef = Brand<string, 'F1098ERef'>;

/** Opaque identifier uniquely referencing a Form 2441 care provider. */
export type CareProviderRef = Brand<string, 'CareProviderRef'>;

/** Opaque identifier uniquely referencing a Form 1098-T tuition statement. */
export type F1098TRef = Brand<string, 'F1098TRef'>;

/** Opaque identifier grouping Form 1098-T / Form 8863 entries by eligible educational institution. */
export type SchoolRef = Brand<string, 'SchoolRef'>;

/** Opaque identifier uniquely referencing a Form 1095-A Marketplace statement. */
export type F1095ARef = Brand<string, 'F1095ARef'>;

/** Opaque identifier referencing an individual Schedule A Line 8b seller-financed mortgage lender. */
export type Line8bLenderRef = Brand<string, 'Line8bLenderRef'>;

/** Opaque identifier uniquely referencing a Form 4562 depreciable asset. */
export type DepAssetRef = Brand<string, 'DepAssetRef'>;

/** Opaque identifier uniquely referencing a Form 8829 home office record. */
export type HomeOfficeRef = Brand<string, 'HomeOfficeRef'>;

/** Opaque identifier uniquely referencing a Form 4797 business property disposition. */
export type PropDispRef = Brand<string, 'PropDispRef'>;

/** Opaque identifier uniquely referencing a Schedule K-1 (1065 / 1120-S / 1041) statement. */
export type K1Ref = Brand<string, 'K1Ref'>;

/** Opaque identifier uniquely referencing a Form 8995-A Schedule B QBI aggregation group. */
export type QbiAggRef = Brand<string, 'QbiAggRef'>;

/** Opaque identifier uniquely referencing a Form 3921 ISO exercise/disposition record. */
export type IsoRef = Brand<string, 'IsoRef'>;

/** Opaque identifier uniquely referencing a Form 8283 noncash charitable gift. */
export type CharityGift8283Ref = Brand<string, 'CharityGift8283Ref'>;

/** Opaque identifier uniquely referencing a Form 4547 Trump Account election. */
export type TrumpAccountRef = Brand<string, 'TrumpAccountRef'>;

/** Union of all canonical opaque `*_ref` identifier types. */
export type OpaqueRef =
  | W2Ref
  | EmployerRef
  | PayerRef
  | LotRef
  | EsppRef
  | BizRef
  | RentalRef
  | DepRef
  | AssetRef
  | F1099RRef
  | Ssa1099Ref
  | VehicleRef
  | F1099GRef
  | W2GRef
  | F1098ERef
  | CareProviderRef
  | F1098TRef
  | SchoolRef
  | F1095ARef
  | Line8bLenderRef
  | DepAssetRef
  | HomeOfficeRef
  | PropDispRef
  | K1Ref
  | QbiAggRef
  | IsoRef
  | CharityGift8283Ref
  | TrumpAccountRef;

/**
 * Deterministic canonicalization key priority for sorting unordered entity/slip arrays.
 * Item-level primary keys precede grouping keys (e.g., `w2_ref` before `employer_ref`).
 */
export const CANONICAL_REF_KEYS = [
  'w2_ref',
  'f1099r_ref',
  'ssa1099_ref',
  'f1099g_ref',
  'w2g_ref',
  'f1098e_ref',
  'f1098t_ref',
  'f1095a_ref',
  'care_provider_ref',
  'school_ref',
  'vehicle_ref',
  'dep_asset_ref',
  'home_office_ref',
  'prop_disp_ref',
  'k1_ref',
  'qbi_agg_ref',
  'iso_ref',
  'gift_8283_ref',
  'trump_account_ref',
  'lot_ref',
  'espp_ref',
  'biz_ref',
  'rental_ref',
  'dep_ref',
  'asset_ref',
  'line8b_lender_ref',
  'payer_ref',
  'employer_ref',
] as const;

/** Runtime check for whether an unknown value matches `OPAQUE_REF_PATTERN`. */
export function isOpaqueRef(value: unknown): value is string {
  return typeof value === 'string' && OPAQUE_REF_PATTERN.test(value);
}

function makeRef<R extends OpaqueRef>(value: string, label: string): R {
  if (!isOpaqueRef(value)) {
    throw new RangeError(
      `${label} must match ${OPAQUE_REF_REGEX_SOURCE}, received ${JSON.stringify(value)}`
    );
  }
  return value as R;
}

/** Validates and brands a `W2Ref`. */
export function w2Ref(value: string): W2Ref {
  return makeRef<W2Ref>(value, 'w2_ref');
}

/** Validates and brands an `EmployerRef`. */
export function employerRef(value: string): EmployerRef {
  return makeRef<EmployerRef>(value, 'employer_ref');
}

/** Validates and brands a `PayerRef`. */
export function payerRef(value: string): PayerRef {
  return makeRef<PayerRef>(value, 'payer_ref');
}

/** Validates and brands a `LotRef`. */
export function lotRef(value: string): LotRef {
  return makeRef<LotRef>(value, 'lot_ref');
}

/** Validates and brands an `EsppRef`. */
export function esppRef(value: string): EsppRef {
  return makeRef<EsppRef>(value, 'espp_ref');
}

/** Validates and brands a `BizRef`. */
export function bizRef(value: string): BizRef {
  return makeRef<BizRef>(value, 'biz_ref');
}

/** Validates and brands a `RentalRef`. */
export function rentalRef(value: string): RentalRef {
  return makeRef<RentalRef>(value, 'rental_ref');
}

/** Validates and brands a `DepRef`. */
export function depRef(value: string): DepRef {
  return makeRef<DepRef>(value, 'dep_ref');
}

/** Validates and brands an `AssetRef`. */
export function assetRef(value: string): AssetRef {
  return makeRef<AssetRef>(value, 'asset_ref');
}

/** Validates and brands an `F1099RRef`. */
export function f1099rRef(value: string): F1099RRef {
  return makeRef<F1099RRef>(value, 'f1099r_ref');
}

/** Validates and brands an `Ssa1099Ref`. */
export function ssa1099Ref(value: string): Ssa1099Ref {
  return makeRef<Ssa1099Ref>(value, 'ssa1099_ref');
}

/** Validates and brands a `VehicleRef`. */
export function vehicleRef(value: string): VehicleRef {
  return makeRef<VehicleRef>(value, 'vehicle_ref');
}

/** Validates and brands an `F1099GRef`. */
export function f1099gRef(value: string): F1099GRef {
  return makeRef<F1099GRef>(value, 'f1099g_ref');
}

/** Validates and brands a `W2GRef`. */
export function w2gRef(value: string): W2GRef {
  return makeRef<W2GRef>(value, 'w2g_ref');
}

/** Validates and brands an `F1098ERef`. */
export function f1098eRef(value: string): F1098ERef {
  return makeRef<F1098ERef>(value, 'f1098e_ref');
}

/** Validates and brands a `CareProviderRef`. */
export function careProviderRef(value: string): CareProviderRef {
  return makeRef<CareProviderRef>(value, 'care_provider_ref');
}

/** Validates and brands an `F1098TRef`. */
export function f1098tRef(value: string): F1098TRef {
  return makeRef<F1098TRef>(value, 'f1098t_ref');
}

/** Validates and brands a `SchoolRef`. */
export function schoolRef(value: string): SchoolRef {
  return makeRef<SchoolRef>(value, 'school_ref');
}

/** Validates and brands an `F1095ARef`. */
export function f1095aRef(value: string): F1095ARef {
  return makeRef<F1095ARef>(value, 'f1095a_ref');
}

/** Validates and brands a `Line8bLenderRef`. */
export function line8bLenderRef(value: string): Line8bLenderRef {
  return makeRef<Line8bLenderRef>(value, 'line8b_lender_ref');
}

/** Validates and brands a `DepAssetRef`. */
export function depAssetRef(value: string): DepAssetRef {
  return makeRef<DepAssetRef>(value, 'dep_asset_ref');
}

/** Validates and brands a `HomeOfficeRef`. */
export function homeOfficeRef(value: string): HomeOfficeRef {
  return makeRef<HomeOfficeRef>(value, 'home_office_ref');
}

/** Validates and brands a `PropDispRef`. */
export function propDispRef(value: string): PropDispRef {
  return makeRef<PropDispRef>(value, 'prop_disp_ref');
}

/** Validates and brands a `K1Ref`. */
export function k1Ref(value: string): K1Ref {
  return makeRef<K1Ref>(value, 'k1_ref');
}

/** Validates and brands a `QbiAggRef`. */
export function qbiAggRef(value: string): QbiAggRef {
  return makeRef<QbiAggRef>(value, 'qbi_agg_ref');
}

/** Validates and brands an `IsoRef`. */
export function isoRef(value: string): IsoRef {
  return makeRef<IsoRef>(value, 'iso_ref');
}

/** Validates and brands a `CharityGift8283Ref`. */
export function gift8283Ref(value: string): CharityGift8283Ref {
  return makeRef<CharityGift8283Ref>(value, 'gift_8283_ref');
}

/** Validates and brands a `TrumpAccountRef`. */
export function trumpAccountRef(value: string): TrumpAccountRef {
  return makeRef<TrumpAccountRef>(value, 'trump_account_ref');
}
