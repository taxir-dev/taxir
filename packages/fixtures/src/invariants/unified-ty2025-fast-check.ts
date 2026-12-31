import * as fc from 'fast-check';
import {
  addCents,
  addDollars,
  assertNoForbiddenIdentityKeys,
  assetRef,
  bizRef,
  canonicalizeTaxIR,
  CAPITAL_ASSET_CLASSES,
  cents,
  centsFromBigInt,
  DEPENDENT_AGE_TIERS,
  DEPENDENT_RELATIONSHIP_CODES,
  depRef,
  employerRef,
  esppRef,
  f1099rRef,
  FILING_STATUSES,
  FORM8938_ASSET_CLASSES,
  FORM1116_INCOME_CATEGORIES,
  getRuleset,
  HOUSING_LOCALITY_CODES,
  HSA_COVERAGE_TYPES,
  isAgeBandAtLeast50,
  line8bLenderRef,
  lotRef,
  maxCents,
  maxDollars,
  minCents,
  minDollars,
  multiplyDollarsByRateBpsToDollars,
  multiplyDollarsByRationalToDollars,
  payerRef,
  rateBps,
  RENTAL_PROPERTY_TYPES,
  rentalRef,
  roundCentsToDollars,
  roundRationalHalfUp,
  SCHEMA_VERSION,
  subCents,
  subDollars,
  TaxIRReturnInputSchema,
  w2Ref,
  wholeDollars,
  wholeDollarsFromBigInt,
  ZERO_CENTS,
  ZERO_DOLLARS,
  type AgeBand,
  type CalcOptions,
  type Cents,
  type ComputedFederalReturn,
  type FilingStatus,
  type Form8949BoxCategory,
  type FormId,
  type LintReport,
  type OwnerRole,
  type ProvenanceMap,
  type RentalPropertyType,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type WholeDollars,
} from '@taxir/core';
import { computeForm2555NiitMagiAddBackDollars } from '@taxir/calc';

/** Injectable live `calculateReturn` signature from `@taxir/calc`. */
export type UnifiedTy2025CalculateReturnFn = (
  input: TaxIRReturnInput,
  options?: CalcOptions
) => ComputedFederalReturn;

/** Configuration options for `arbitraryUnifiedTy2025ReturnInput`. */
export interface UnifiedTy2025ArbitraryOptions {
  /** Filing statuses to sample (defaults to all 5 statutory TY 2025 statuses). */
  readonly filingStatuses?: readonly FilingStatus[];
  /** Mix targeted Phase 1 & cross-tier boundary probes into generated returns (default `true`). */
  readonly includeBoundaryProbes?: boolean;
  /** Constrain generated returns so `lintReturn` produces zero `HARD_BLOCK`/`ERROR` findings. */
  readonly lintClean?: boolean;
  /** Attach valid sidecar RFC 6901 `provenance` entries on generated payloads. */
  readonly includeProvenance?: boolean;
}

/** Named targeted cross-tier TY 2025 boundary probes exercising all Phase 1 (M1+M2) & ESPP/Tier 2–3 cliffs. */
export const UNIFIED_TY2025_PROBE_KINDS = [
  'F1116_AMT_LINE20_REGULAR_CAP',
  'F6251_F2555_AMT_FEITW_STACKING',
  'F6251_TY2025_SENIOR_AMTI_ADDBACK',
  'F1099R_F8606_RECONCILIATION_AND_SPOUSE_ISOLATION',
  'SCH_A_LINE9_SEC163D_AND_F4952_GATE',
  'F8582_MAGI_F8606_ESPP_HALFSE_F2555',
  'F8960_LINE13_F2555_HOUSING_AND_IRA_EXCLUSION',
  'ESPP_QUALIFYING_DISQUALIFYING_LINE8K_MEDICARE',
  'CAP_GAINS_28_25_ESPP_LOSS_OFFSET',
  'CROSS_TIER_TECH_HOUSEHOLD_FULL_STACK',
] as const;

export type UnifiedTy2025ProbeKind = (typeof UNIFIED_TY2025_PROBE_KINDS)[number];

/** Options for `arbitraryUnifiedTy2025BoundaryProbe`. */
export interface UnifiedTy2025BoundaryProbeOptions {
  readonly filingStatuses?: readonly FilingStatus[];
  readonly probeKinds?: readonly UnifiedTy2025ProbeKind[];
}

const ADULT_AGE_BANDS: readonly AgeBand[] = ['24_to_54', '55_to_64', '65_or_older'] as const;
const ALL_AGE_BANDS: readonly AgeBand[] = [
  'under_19',
  '19_to_23',
  '24_to_54',
  '55_to_64',
  '65_or_older',
] as const;
const CLEAN_FOREIGN_COUNTRIES = ['GB', 'CA', 'DE', 'FR', 'JP', 'CH', 'SG'] as const;
const ST_BOXES: readonly Form8949BoxCategory[] = ['A', 'B', 'C'] as const;
const LT_BOXES: readonly Form8949BoxCategory[] = ['D', 'E', 'F'] as const;
const CLEAN_1099R_CODES = ['7', 'G', 'Q', 'T'] as const;
const TY2025_DE_MINIMIS_RENTAL_DAYS = 15;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const SHARES_MICROS_DEN = 1_000_000n;
const SHARES_MICROS_HALF = 500_000n;
const SEC901J_SANCTIONED_COUNTRIES: ReadonlySet<string> = new Set(['IR', 'KP', 'SY', 'SD']);
const TY2025_F8959_THRESHOLDS: Readonly<Record<FilingStatus, number>> = {
  SINGLE: 200_000,
  HOH: 200_000,
  QSS: 200_000,
  MFJ: 250_000,
  MFS: 125_000,
};
const TY2025_F8960_THRESHOLDS: Readonly<Record<FilingStatus, number>> = {
  SINGLE: 200_000,
  HOH: 200_000,
  QSS: 250_000,
  MFJ: 250_000,
  MFS: 125_000,
};
const TY2025_QDCGTW_ZERO_CEILING: Readonly<Record<FilingStatus, number>> = {
  SINGLE: 48_350,
  MFS: 48_350,
  HOH: 64_750,
  MFJ: 96_700,
  QSS: 96_700,
};

function failUnified(message: string): never {
  throw new Error(`Unified TY 2025 invariant violation: ${message}`);
}

function requireForm<T>(value: T | undefined, name: string): T {
  if (value === undefined) {
    failUnified(`Expected live calculateReturn to populate forms.${name}`);
  }
  return value;
}

function sumCentsList(values: readonly Cents[]): Cents {
  let total = 0n;
  for (const val of values) {
    total += BigInt(val);
  }
  return centsFromBigInt(total);
}

/** Independent calendar-year addition clamping Feb 29 -> Feb 28 in non-leap years (Rev. Rul. 66-7). */
function addCalendarYearsIsoIndependent(isoDate: string, years: number): string {
  const match = ISO_DATE_PATTERN.exec(isoDate);
  if (match === null) {
    failUnified(`Invalid ISO date encountered in oracle helper: ${isoDate}`);
  }
  const targetYear = Number.parseInt(match[1]!, 10) + years;
  const month = Number.parseInt(match[2]!, 10);
  let day = Number.parseInt(match[3]!, 10);
  const isLeap = (targetYear % 4 === 0 && targetYear % 100 !== 0) || targetYear % 400 === 0;
  if (month === 2 && day === 29 && !isLeap) {
    day = 28;
  }
  return `${String(targetYear).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Independent exact BigInt symmetric HALF_UP multiplication of per-share cents by micro-shares. */
function multiplyPerShareCentsByMicroSharesIndependent(
  perShareCents: Cents,
  sharesMicros: number
): Cents {
  const prod = BigInt(perShareCents) * BigInt(sharesMicros);
  const absProd = prod < 0n ? -prod : prod;
  const absRounded = (absProd + SHARES_MICROS_HALF) / SHARES_MICROS_DEN;
  return centsFromBigInt(prod < 0n ? -absRounded : absRounded);
}

/** Independent per-line rounded IRC § 163(d) / Form 4952 basic NII: Line 2b + max(0, Line 3b - Line 3a). */
function computeBasicNiiDollarsIndependent(income: {
  readonly interest1099: ReadonlyArray<{
    readonly box1InterestIncomeCents: Cents;
    readonly box3UsSavingsBondsTreasuryCents: Cents;
  }>;
  readonly dividends1099: ReadonlyArray<{
    readonly box1aOrdinaryDividendsCents: Cents;
    readonly box1bQualifiedDividendsCents: Cents;
  }>;
}): number {
  const taxableIntDollars = roundCentsToDollars(
    sumCentsList(
      income.interest1099.map((i) =>
        addCents(i.box1InterestIncomeCents, i.box3UsSavingsBondsTreasuryCents)
      )
    )
  );
  const ordDivDollars = roundCentsToDollars(
    sumCentsList(income.dividends1099.map((d) => d.box1aOrdinaryDividendsCents))
  );
  const qualDivDollars = roundCentsToDollars(
    sumCentsList(income.dividends1099.map((d) => d.box1bQualifiedDividendsCents))
  );
  return taxableIntDollars + Math.max(0, ordDivDollars - qualDivDollars);
}

/** Independent Form 1099-R IRA Form 8606 Parts I–II exemption check (rollover, Code Q, Code T). */
function isForm1099RIraExemptIndependent(slip: {
  readonly isRolloverInd: boolean;
  readonly box7DistributionCodeTxt: string;
}): boolean {
  if (slip.isRolloverInd) {
    return true;
  }
  const code = slip.box7DistributionCodeTxt.trim().toUpperCase();
  return code === 'Q' || code === 'T';
}

/** Independent Schedule E IRC § 280A dwelling property classification. */
function isScheduleEDwellingPropertyTypeIndependent(propertyType: RentalPropertyType): boolean {
  return propertyType !== 'COMMERCIAL' && propertyType !== 'LAND' && propertyType !== 'ROYALTIES';
}

/** Independent IRC § 280A(d)(1) personal-use threshold: max(14, floor(fairRentalDays / 10)). */
function computeSec280APersonalUseThresholdDaysIndependent(fairRentalDays: number): number {
  return Math.max(14, Number(BigInt(fairRentalDays) / 10n));
}

function deriveSafeW2Withholdings(
  box3SsWagesCents: number,
  box5MedicareWagesCents: number,
  ssFractionPct: number,
  medicareExtraPct: number,
  withholdAddlMedicare: boolean
): { readonly box4SsCents: Cents; readonly box6MedicareCents: Cents } {
  // OASDI capped at 6.2% of Box 3 (and statutory TY 2025 employee cap $10,918.20)
  const rawMaxSs = Number((BigInt(box3SsWagesCents) * 620n) / 10_000n);
  const box4SsCents = cents(Math.min(1_091_820, Math.floor((rawMaxSs * ssFractionPct) / 100)));

  // Regular Medicare 1.45% + optional employer 0.9% over $200,000
  const baseMed = Number((BigInt(box5MedicareWagesCents) * 145n) / 10_000n);
  const addlOver200k =
    withholdAddlMedicare && box5MedicareWagesCents > 20_000_000
      ? Number((BigInt(box5MedicareWagesCents - 20_000_000) * 90n) / 10_000n)
      : 0;
  const maxSafeBox6 = baseMed + addlOver200k;
  const box6MedicareCents = cents(Math.floor((maxSafeBox6 * medicareExtraPct) / 100));
  return { box4SsCents, box6MedicareCents };
}

function makeIsoDate(year: number, month: number, day: number): string {
  const maxDay =
    month === 2
      ? (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
        ? 29
        : 28
      : [4, 6, 9, 11].includes(month)
        ? 30
        : 31;
  const clampedDay = Math.min(Math.max(1, day), maxDay);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

function buildUnifiedW2SliceArb(filingStatus: FilingStatus, lintClean: boolean) {
  const allowSpouse = filingStatus === 'MFJ';
  return fc
    .array(
      fc.record({
        owner: allowSpouse
          ? fc.constantFrom<OwnerRole>('TAXPAYER', 'SPOUSE')
          : fc.constant<OwnerRole>('TAXPAYER'),
        employerIdx: fc.integer({ min: 1, max: 3 }),
        box1WagesCents: fc.oneof(
          fc.constantFrom(
            0,
            2_500_000,
            8_500_000,
            15_000_000,
            20_000_000,
            25_000_000,
            35_000_000
          ),
          fc.integer({ min: 0, max: 45_000_000 })
        ),
        fedWithholdPct: fc.integer({ min: 0, max: 32 }),
        ssFractionPct: fc.integer({ min: 80, max: 100 }),
        medicarePct: fc.integer({ min: 95, max: 100 }),
        withholdAddlMedicare: fc.boolean(),
        includeBox12W: fc.boolean(),
        box12WCents: fc.constantFrom(50_000, 100_000, 150_000),
        includeBox12D: fc.boolean(),
        box12DCents: fc.constantFrom(500_000, 1_500_000, 2_350_000),
      }),
      { minLength: 0, maxLength: 3 }
    )
    .map((items) =>
      items.map((item, idx) => {
        const box3Ss = Math.min(item.box1WagesCents, 17_610_000);
        const box5Med = item.box1WagesCents;
        const { box4SsCents, box6MedicareCents } = deriveSafeW2Withholdings(
          box3Ss,
          box5Med,
          item.ssFractionPct,
          item.medicarePct,
          item.withholdAddlMedicare
        );
        const box12: Array<{ code: string; amountCents: Cents }> = [];
        if (item.includeBox12D && item.box1WagesCents > 0) {
          box12.push({ code: 'D', amountCents: cents(item.box12DCents) });
        }
        // In lintClean mode, only attach W-2 Box 12 W to idx 0 so HSA pairing stays clean & under limit
        if (item.includeBox12W && item.box1WagesCents > 0 && (!lintClean || idx === 0)) {
          box12.push({ code: 'W', amountCents: cents(item.box12WCents) });
        }
        return {
          w2_ref: w2Ref(`w2_u_${idx + 1}`),
          employer_ref: employerRef(`emp_u_${item.employerIdx}`),
          owner: item.owner,
          box1WagesCents: cents(item.box1WagesCents),
          box2FedTaxWithheldCents: cents(
            Math.floor((item.box1WagesCents * item.fedWithholdPct) / 100)
          ),
          box3SsWagesCents: cents(box3Ss),
          box4SsTaxWithheldCents: box4SsCents,
          box5MedicareWagesCents: cents(box5Med),
          box6MedicareTaxWithheldCents: box6MedicareCents,
          box12,
        };
      })
    );
}

function buildUnifiedInterestSliceArb(filingStatus: FilingStatus) {
  const allowSpouse = filingStatus === 'MFJ';
  return fc
    .array(
      fc.record({
        owner: allowSpouse
          ? fc.constantFrom<OwnerRole>('TAXPAYER', 'SPOUSE')
          : fc.constant<OwnerRole>('TAXPAYER'),
        box1: fc.oneof(
          fc.constantFrom(0, 150_000, 500_000, 1_500_000, 4_000_000),
          fc.integer({ min: 0, max: 6_000_000 })
        ),
        box2Penalty: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 150_000 })),
        box3Treasury: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 1_500_000 })),
        box4Withheld: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 300_000 })),
        box6ForeignTax: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 40_000 })),
        foreignCountry: fc.constantFrom(...CLEAN_FOREIGN_COUNTRIES),
        box8TaxExempt: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 2_000_000 })),
        box9PabPct: fc.integer({ min: 0, max: 100 }),
      }),
      { minLength: 0, maxLength: 2 }
    )
    .map((items) =>
      items.map((item, idx) => ({
        payer_ref: payerRef(`pay_int_u_${idx + 1}`),
        owner: item.owner,
        box1InterestIncomeCents: cents(item.box1),
        box2EarlyWithdrawalPenaltyCents: cents(item.box2Penalty),
        box3UsSavingsBondsTreasuryCents: cents(item.box3Treasury),
        box4FedTaxWithheldCents: cents(item.box4Withheld),
        box6ForeignTaxPaidCents: cents(item.box6ForeignTax),
        ...(item.box6ForeignTax > 0 ? { foreignCountryCd: item.foreignCountry } : {}),
        box8TaxExemptInterestCents: cents(item.box8TaxExempt),
        box9SpecifiedPrivateActivityBondInterestCents: cents(
          Math.floor((item.box8TaxExempt * item.box9PabPct) / 100)
        ),
      }))
    );
}

function buildUnifiedDividendsSliceArb(filingStatus: FilingStatus) {
  const allowSpouse = filingStatus === 'MFJ';
  return fc
    .array(
      fc.record({
        owner: allowSpouse
          ? fc.constantFrom<OwnerRole>('TAXPAYER', 'SPOUSE')
          : fc.constant<OwnerRole>('TAXPAYER'),
        box1a: fc.oneof(
          fc.constantFrom(0, 200_000, 1_000_000, 3_500_000, 8_000_000),
          fc.integer({ min: 0, max: 12_000_000 })
        ),
        qualPct: fc.integer({ min: 0, max: 100 }),
        box2aCapGain: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 2_500_000 })),
        sec1250Pct: fc.integer({ min: 0, max: 40 }),
        coll28Pct: fc.integer({ min: 0, max: 40 }),
        box4Withheld: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 300_000 })),
        box5Sec199a: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 500_000 })),
        box7ForeignTax: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 50_000 })),
        foreignCountry: fc.constantFrom(...CLEAN_FOREIGN_COUNTRIES),
        box12Exempt: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 500_000 })),
      }),
      { minLength: 0, maxLength: 2 }
    )
    .map((items) =>
      items.map((item, idx) => {
        const box1b = Math.floor((item.box1a * item.qualPct) / 100);
        const box2b = Math.floor((item.box2aCapGain * item.sec1250Pct) / 100);
        const box2d = Math.min(
          item.box2aCapGain - box2b,
          Math.floor((item.box2aCapGain * item.coll28Pct) / 100)
        );
        return {
          payer_ref: payerRef(`pay_div_u_${idx + 1}`),
          owner: item.owner,
          box1aOrdinaryDividendsCents: cents(item.box1a),
          box1bQualifiedDividendsCents: cents(box1b),
          box2aTotalCapitalGainDistributionsCents: cents(item.box2aCapGain),
          box2bUnrecapturedSec1250GainCents: cents(box2b),
          box2dCollectibles28PctGainCents: cents(box2d),
          box4FedTaxWithheldCents: cents(item.box4Withheld),
          box5Sec199ADividendsCents: cents(item.box5Sec199a),
          box7ForeignTaxPaidCents: cents(item.box7ForeignTax),
          ...(item.box7ForeignTax > 0 ? { foreignCountryCd: item.foreignCountry } : {}),
          box12ExemptInterestDividendsCents: cents(item.box12Exempt),
        };
      })
    );
}

function buildUnifiedEsppSliceArb(filingStatus: FilingStatus) {
  const allowSpouse = filingStatus === 'MFJ';
  const dateScenarioArb = fc.constantFrom(
    // Strictly qualifying (> 2yr grant AND > 1yr transfer)
    {
      grant: '2022-03-01',
      ex: '2023-09-01',
      transfer: '2023-09-03',
      sold: '2025-04-15',
    },
    // Exact 2-yr grant anniversary (disqualifying, long-term)
    {
      grant: '2023-06-15',
      ex: '2024-01-15',
      transfer: undefined,
      sold: '2025-06-15',
    },
    // Exact 1-yr exercise/transfer anniversary (disqualifying, short-term)
    {
      grant: '2022-11-01',
      ex: '2024-05-20',
      transfer: '2024-05-20',
      sold: '2025-05-20',
    },
    // Delayed title transfer (<1 yr after transfer, >1 yr after exercise -> disqualifying, LT)
    {
      grant: '2022-06-01',
      ex: '2024-01-10',
      transfer: '2024-01-15',
      sold: '2025-01-12',
    },
    // Same-day quick sale (disqualifying, short-term)
    {
      grant: '2024-07-01',
      ex: '2025-02-01',
      transfer: '2025-02-01',
      sold: '2025-02-01',
    },
    // Qualifying long-hold lookback
    {
      grant: '2021-01-15',
      ex: '2022-07-15',
      transfer: undefined,
      sold: '2025-11-10',
    }
  );

  return fc
    .array(
      fc.record({
        owner: allowSpouse
          ? fc.constantFrom<OwnerRole>('TAXPAYER', 'SPOUSE')
          : fc.constant<OwnerRole>('TAXPAYER'),
        dates: dateScenarioArb,
        grantFmv: fc.integer({ min: 2_000, max: 30_000 }),
        exerciseFmv: fc.integer({ min: 2_000, max: 40_000 }),
        discountPct: fc.integer({ min: 5, max: 15 }),
        useBox8: fc.boolean(),
        sharesSoldMicros: fc.oneof(
          fc.constantFrom(500_000, 1_250_000, 10_500_000, 50_000_000, 125_000_000),
          fc.integer({ min: 500_000, max: 200_000_000 })
        ),
        saleMultiplierPct: fc.integer({ min: 60, max: 180 }),
        received1099B: fc.boolean(),
        basisReportedToIrs: fc.boolean(),
        includeReportedBasis: fc.boolean(),
        washSaleCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 50_000 })),
        includedInW2: fc.boolean(),
      }),
      { minLength: 0, maxLength: 3 }
    )
    .map((items) =>
      items.map((item, idx) => {
        const lowerFmv = Math.min(item.grantFmv, item.exerciseFmv);
        const exPrice = Math.max(
          100,
          Math.floor((lowerFmv * (100 - item.discountPct)) / 100)
        );
        const box8Price = Math.max(
          100,
          Math.floor((item.grantFmv * (100 - item.discountPct)) / 100)
        );
        const purchaseCost = multiplyPerShareCentsByMicroSharesIndependent(
          cents(exPrice),
          item.sharesSoldMicros
        );
        const proceeds = cents(
          Math.max(0, Math.floor((purchaseCost * item.saleMultiplierPct) / 100))
        );
        return {
          espp_ref: esppRef(`espp_u_${idx + 1}`),
          employer_ref: employerRef('emp_u_1'),
          payer_ref: payerRef(`pay_espp_u_${idx + 1}`),
          owner: item.owner,
          securitySymbolOrDesc: `TECH${idx + 1}`,
          dateOptionGranted: item.dates.grant,
          dateOptionExercised: item.dates.ex,
          ...(item.dates.transfer !== undefined
            ? { dateLegalTitleTransferred: item.dates.transfer }
            : {}),
          dateSold: item.dates.sold,
          grantDateFmvPerShareCents: cents(item.grantFmv),
          exerciseDateFmvPerShareCents: cents(item.exerciseFmv),
          exercisePricePerShareCents: cents(exPrice),
          ...(item.useBox8
            ? { box8GrantDateExercisePricePerShareCents: cents(box8Price) }
            : {}),
          sharesSoldMicros: item.sharesSoldMicros,
          proceedsCents: proceeds,
          receivedForm1099BInd: item.received1099B,
          basisReportedToIrsInd: item.received1099B ? item.basisReportedToIrs : false,
          ...(item.received1099B && item.includeReportedBasis
            ? { reported1099BCostBasisCents: purchaseCost }
            : {}),
          washSaleDisallowedCents: cents(item.washSaleCents),
          ordinaryIncomeIncludedInW2Box1Ind: item.includedInW2,
        };
      })
    );
}

function buildUnifiedCapitalAssetsArb(filingStatus: FilingStatus) {
  const allowSpouse = filingStatus === 'MFJ';
  return fc.option(
    fc
      .record({
        lots: fc.array(
          fc.record({
            owner: allowSpouse
              ? fc.constantFrom<OwnerRole>('TAXPAYER', 'SPOUSE')
              : fc.constant<OwnerRole>('TAXPAYER'),
            isLongTerm: fc.boolean(),
            stBox: fc.constantFrom(...ST_BOXES),
            ltBox: fc.constantFrom(...LT_BOXES),
            assetClass: fc.constantFrom(...CAPITAL_ASSET_CLASSES),
            soldMonth: fc.integer({ min: 1, max: 12 }),
            soldDay: fc.integer({ min: 1, max: 28 }),
            proceedsCents: fc.integer({ min: 0, max: 12_000_000 }),
            costBasisCents: fc.integer({ min: 100, max: 12_000_000 }),
            hasWashSale: fc.boolean(),
            washAdjCents: fc.integer({ min: 0, max: 200_000 }),
            specialRateKind: fc.constantFrom<'NONE' | 'COLLECTIBLE_28' | 'SEC1250_25'>(
              'NONE',
              'NONE',
              'COLLECTIBLE_28',
              'SEC1250_25'
            ),
          }),
          { minLength: 0, maxLength: 3 }
        ),
        priorStCarry: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 1_500_000 })),
        priorLtCarry: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 1_500_000 })),
      })
      .map((slice) => ({
        lots: slice.lots.map((lot, idx) => {
          const term = lot.isLongTerm ? ('LONG_TERM' as const) : ('SHORT_TERM' as const);
          const boxCategory = lot.isLongTerm ? lot.ltBox : lot.stBox;
          const adjCents = lot.hasWashSale && lot.washAdjCents > 0 ? lot.washAdjCents : 0;
          const netGain = Math.max(0, lot.proceedsCents - lot.costBasisCents + adjCents);
          const collectibles28PctGainCents =
            lot.isLongTerm && lot.specialRateKind === 'COLLECTIBLE_28' ? netGain : 0;
          const unrecapturedSec1250GainCents =
            lot.isLongTerm && lot.specialRateKind === 'SEC1250_25' ? netGain : 0;
          return {
            lot_ref: lotRef(`lot_u_${idx + 1}`),
            payer_ref: payerRef(`pay_cap_u_${idx + 1}`),
            owner: lot.owner,
            boxCategory,
            term,
            assetClass: lot.assetClass,
            dateAcquired: lot.isLongTerm ? '2022-02-01' : '2025-01-05',
            dateSold: makeIsoDate(2025, lot.soldMonth, lot.soldDay),
            proceedsCents: cents(lot.proceedsCents),
            costBasisCents: cents(lot.costBasisCents),
            adjustmentCodes: adjCents > 0 ? ['W'] : [],
            adjustmentAmtCents: cents(adjCents),
            collectibles28PctGainCents: cents(collectibles28PctGainCents),
            unrecapturedSec1250GainCents: cents(unrecapturedSec1250GainCents),
          };
        }),
        priorShortTermLossCarryoverCents: cents(slice.priorStCarry),
        priorLongTermLossCarryoverCents: cents(slice.priorLtCarry),
      })),
    { nil: undefined, freq: 2 }
  );
}

function buildUnifiedScheduleCArb(filingStatus: FilingStatus) {
  const allowSpouse = filingStatus === 'MFJ';
  return fc
    .array(
      fc.record({
        owner: allowSpouse
          ? fc.constantFrom<OwnerRole>('TAXPAYER', 'SPOUSE')
          : fc.constant<OwnerRole>('TAXPAYER'),
        isSstbInd: fc.boolean(),
        grossReceiptsCents: fc.oneof(
          fc.constantFrom(43_300, 1_500_000, 5_000_000, 12_000_000),
          fc.integer({ min: 0, max: 18_000_000 })
        ),
        officeExpensesCents: fc.integer({ min: 0, max: 3_000_000 }),
        suppliesExpensesCents: fc.integer({ min: 0, max: 1_500_000 }),
        simplifiedHomeOfficeSqFt: fc.integer({ min: 0, max: 300 }),
        w2WagesPaidForQbiCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 4_000_000 })),
        ubiaQualifiedPropertyCents: fc.oneof(
          fc.constant(0),
          fc.integer({ min: 0, max: 5_000_000 })
        ),
      }),
      { minLength: 0, maxLength: 2 }
    )
    .map((items) =>
      items.map((item, idx) => ({
        biz_ref: bizRef(`biz_u_${idx + 1}`),
        owner: item.owner,
        principalBusinessActivityCd: '541511',
        isSstbInd: item.isSstbInd,
        grossReceiptsCents: cents(item.grossReceiptsCents),
        officeExpensesCents: cents(item.officeExpensesCents),
        suppliesExpensesCents: cents(item.suppliesExpensesCents),
        simplifiedHomeOfficeSqFt: item.simplifiedHomeOfficeSqFt,
        w2WagesPaidForQbiCents: cents(item.w2WagesPaidForQbiCents),
        ubiaQualifiedPropertyCents: cents(item.ubiaQualifiedPropertyCents),
      }))
    );
}

function buildUnifiedScheduleEArb(filingStatus: FilingStatus) {
  const allowSpouse = filingStatus === 'MFJ';
  return fc
    .array(
      fc.record({
        owner: allowSpouse
          ? fc.constantFrom<OwnerRole>('TAXPAYER', 'SPOUSE')
          : fc.constant<OwnerRole>('TAXPAYER'),
        propertyType: fc.constantFrom(...RENTAL_PROPERTY_TYPES),
        fairRentalDays: fc.oneof(
          fc.constantFrom(0, 10, 14, 15, 100, 250, 365),
          fc.integer({ min: 0, max: 365 })
        ),
        personalUseDays: fc.oneof(
          fc.constantFrom(0, 14, 15, 20, 40),
          fc.integer({ min: 0, max: 90 })
        ),
        activeParticipationInd: fc.boolean(),
        realEstateProfessionalInd: fc.boolean(),
        rentsReceivedCents: fc.integer({ min: 0, max: 6_000_000 }),
        mortgageInterestCents: fc.integer({ min: 0, max: 4_000_000 }),
        repairsCents: fc.integer({ min: 0, max: 2_500_000 }),
        taxesCents: fc.integer({ min: 0, max: 1_000_000 }),
        priorYearUnallowedLossCents: fc.oneof(
          fc.constant(0),
          fc.integer({ min: 0, max: 2_000_000 })
        ),
      }),
      { minLength: 0, maxLength: 4 }
    )
    .map((items) =>
      items.map((item, idx) => ({
        rental_ref: rentalRef(`rent_u_${idx + 1}`),
        owner: item.owner,
        propertyType: item.propertyType,
        fairRentalDays: item.fairRentalDays,
        personalUseDays: item.personalUseDays,
        activeParticipationInd: item.activeParticipationInd,
        realEstateProfessionalInd: item.realEstateProfessionalInd,
        rentsReceivedCents: cents(item.rentsReceivedCents),
        mortgageInterestPaidBanksCents: cents(item.mortgageInterestCents),
        repairsCents: cents(item.repairsCents),
        taxesCents: cents(item.taxesCents),
        newCurrentYearDepreciableAssetInd: false,
        priorYearUnallowedLossCents: cents(item.priorYearUnallowedLossCents),
      }))
    );
}

function buildUnifiedRetirement1099RArb(filingStatus: FilingStatus) {
  const allowSpouse = filingStatus === 'MFJ';
  return fc
    .array(
      fc.record({
        owner: allowSpouse
          ? fc.constantFrom<OwnerRole>('TAXPAYER', 'SPOUSE')
          : fc.constant<OwnerRole>('TAXPAYER'),
        iraSepSimpleInd: fc.boolean(),
        box7Code: fc.constantFrom(...CLEAN_1099R_CODES),
        isRolloverInd: fc.boolean(),
        box1Gross: fc.integer({ min: 0, max: 5_000_000 }),
        taxablePct: fc.integer({ min: 0, max: 100 }),
        taxableNotDetermined: fc.constantFrom(false, false, true),
        box4Withheld: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 400_000 })),
      }),
      { minLength: 0, maxLength: 3 }
    )
    .map((items) =>
      items.map((item, idx) => {
        const isRollover = item.isRolloverInd || item.box7Code === 'G';
        const box2a = isRollover
          ? 0
          : item.iraSepSimpleInd && item.box7Code === 'Q'
            ? 0
            : Math.floor((item.box1Gross * item.taxablePct) / 100);
        return {
          f1099r_ref: f1099rRef(`r1099_u_${idx + 1}`),
          payer_ref: payerRef(`pay_ret_u_${idx + 1}`),
          owner: item.owner,
          box1GrossDistributionCents: cents(item.box1Gross),
          box2aTaxableAmountCents: cents(box2a),
          taxableAmountNotDeterminedInd: item.taxableNotDetermined,
          box4FedTaxWithheldCents: cents(item.box4Withheld),
          box7DistributionCodeTxt: isRollover ? 'G' : item.box7Code,
          iraSepSimpleInd: item.iraSepSimpleInd,
          isRolloverInd: isRollover,
        };
      })
    );
}

function buildUnifiedDependentsArb() {
  return fc
    .array(
      fc.record({
        relationshipCd: fc.constantFrom(...DEPENDENT_RELATIONSHIP_CODES),
        ageTierTaxYearEnd: fc.constantFrom(...DEPENDENT_AGE_TIERS),
        monthsLivedInHome: fc.constantFrom(6, 7, 12),
        usCitizenOrResidentInd: fc.constant(true),
        hasValidWorkId: fc.boolean(),
        providedOwnHalfSupportInd: fc.boolean(),
      }),
      { minLength: 0, maxLength: 3 }
    )
    .map((items) =>
      items.map((item, idx) => ({
        dep_ref: depRef(`dep_u_${idx + 1}`),
        relationshipCd: item.relationshipCd,
        ageTierTaxYearEnd: item.ageTierTaxYearEnd,
        monthsLivedInHome: item.monthsLivedInHome,
        usCitizenOrResidentInd: item.usCitizenOrResidentInd,
        hasValidWorkSsnInd: item.hasValidWorkId,
        providedOwnHalfSupportInd: item.providedOwnHalfSupportInd,
      }))
    );
}

function buildUnifiedForm2555Arb(filingStatus: FilingStatus, lintClean: boolean) {
  const allowSpouse = filingStatus === 'MFJ';
  const entryArb = (owner: OwnerRole) =>
    fc
      .record({
        employerTypeCd: lintClean
          ? fc.constantFrom<'FOREIGN_ENTITY' | 'US_COMPANY' | 'SELF_EMPLOYED'>(
              'FOREIGN_ENTITY',
              'US_COMPANY',
              'SELF_EMPLOYED'
            )
          : fc.constantFrom<'FOREIGN_ENTITY' | 'US_COMPANY' | 'US_GOVT' | 'SELF_EMPLOYED'>(
              'FOREIGN_ENTITY',
              'US_COMPANY',
              'US_GOVT',
              'SELF_EMPLOYED'
            ),
        qualificationTest: fc.constantFrom<'BONA_FIDE_RESIDENCE' | 'PHYSICAL_PRESENCE'>(
          'BONA_FIDE_RESIDENCE',
          'PHYSICAL_PRESENCE'
        ),
        qualifyingDaysInTaxYear: lintClean
          ? fc.constantFrom(330, 345, 365)
          : fc.constantFrom(200, 329, 330, 365),
        taxHomeCountryCd: fc.constantFrom(...CLEAN_FOREIGN_COUNTRIES),
        housingLocalityCd: fc.constantFrom(...HOUSING_LOCALITY_CODES),
        foreignEmployerWagesCents: fc.integer({ min: 0, max: 24_000_000 }),
        foreignSelfEmploymentIncomeCents: fc.oneof(
          fc.constant(0),
          fc.integer({ min: 0, max: 12_000_000 })
        ),
        employerProvidedHousingCents: fc.oneof(
          fc.constant(0),
          fc.integer({ min: 0, max: 6_000_000 })
        ),
        qualifiedHousingExpensesCents: fc.oneof(
          fc.constant(0),
          fc.integer({ min: 0, max: 7_500_000 })
        ),
        allocableDeductionsCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 1_500_000 })),
        claimsHousing: fc.boolean(),
        revoked: lintClean ? fc.constant(false) : fc.boolean(),
      })
      .map((f) => ({
        owner,
        employer_ref: employerRef(owner === 'TAXPAYER' ? 'emp_u_1' : 'emp_u_2'),
        employerTypeCd: f.employerTypeCd,
        taxHomeCountryCd: f.taxHomeCountryCd,
        taxHomeEstablishedDt: '2022-01-01',
        qualificationTest: f.qualificationTest,
        qualifyingDaysInTaxYear: f.qualifyingDaysInTaxYear,
        foreignEmployerWagesCents:
          f.employerTypeCd === 'SELF_EMPLOYED' ? ZERO_CENTS : cents(f.foreignEmployerWagesCents),
        foreignSelfEmploymentIncomeCents:
          f.employerTypeCd === 'SELF_EMPLOYED'
            ? cents(Math.max(f.foreignSelfEmploymentIncomeCents, 2_000_000))
            : cents(f.foreignSelfEmploymentIncomeCents),
        employerProvidedHousingCents: cents(f.employerProvidedHousingCents),
        qualifiedHousingExpensesCents: cents(f.qualifiedHousingExpensesCents),
        housingLocalityCd: f.housingLocalityCd,
        allocableDeductionsCents: cents(f.allocableDeductionsCents),
        claimsHousingExclusionOrDeductionInd: f.claimsHousing,
        revokedPriorFeieWithin5YearsInd: f.revoked,
      }));

  return fc.option(
    allowSpouse
      ? fc.oneof(
          entryArb('TAXPAYER').map((tp) => [tp]),
          fc.tuple(entryArb('TAXPAYER'), entryArb('SPOUSE')).map(([tp, sp]) => [tp, sp])
        )
      : entryArb('TAXPAYER').map((tp) => [tp]),
    { nil: undefined, freq: 2 }
  );
}

function buildUnifiedForm1116Arb() {
  const basketItemArb = fc
    .record({
      foreignCountryCd: fc.constantFrom(...CLEAN_FOREIGN_COUNTRIES),
      grossForeignIncomeCents: fc.integer({ min: 100_000, max: 10_000_000 }),
      qualDivPct: fc.integer({ min: 0, max: 60 }),
      definitelyRelatedDeductionsCents: fc.oneof(
        fc.constant(0),
        fc.integer({ min: 0, max: 500_000 })
      ),
      foreignTaxesPaidOrAccruedCents: fc.integer({ min: 0, max: 2_500_000 }),
      isFeiSubjectTo2555: fc.boolean(),
    })
    .map((it) => ({
      foreignCountryCd: it.foreignCountryCd,
      grossForeignIncomeCents: cents(it.grossForeignIncomeCents),
      grossForeignQualifiedDividendsAndLtcgCents: cents(
        Math.floor((it.grossForeignIncomeCents * it.qualDivPct) / 100)
      ),
      definitelyRelatedDeductionsCents: cents(it.definitelyRelatedDeductionsCents),
      foreignTaxesPaidOrAccruedCents: cents(it.foreignTaxesPaidOrAccruedCents),
      isForeignEarnedIncomeSubjectTo2555Ind: it.isFeiSubjectTo2555,
      isSanctionedSec901jCountryInd: false,
    }));

  const carryoverArb = fc.array(
    fc.record({
      originTaxYear: fc.integer({ min: 2015, max: 2024 }),
      remainingCarryforwardCents: fc.integer({ min: 10_000, max: 500_000 }),
    }),
    { minLength: 0, maxLength: 2 }
  );

  return fc.option(
    fc
      .record({
        electDirectCreditSec904jInd: fc.boolean(),
        selectedCategories: fc.uniqueArray(fc.constantFrom(...FORM1116_INCOME_CATEGORIES), {
          minLength: 0,
          maxLength: 3,
        }),
        basketSpecs: fc.array(
          fc.record({
            items: fc.array(basketItemArb, { minLength: 1, maxLength: 2 }),
            priorCarryforwards: carryoverArb,
          }),
          { minLength: 3, maxLength: 3 }
        ),
      })
      .map((slice) => ({
        electDirectCreditSec904jInd: slice.electDirectCreditSec904jInd,
        electDeductionInsteadOfCreditInd: false,
        baskets: slice.selectedCategories.map((cat, idx) => ({
          incomeCategoryCd: cat,
          paidOrAccruedInd: 'PAID' as const,
          items: slice.basketSpecs[idx]!.items,
          priorCarryforwards: slice.basketSpecs[idx]!.priorCarryforwards.map((cf) => ({
            originTaxYear: cf.originTaxYear,
            remainingCarryforwardCents: cents(cf.remainingCarryforwardCents),
          })),
        })),
      })),
    { nil: undefined, freq: 2 }
  );
}

function buildUnifiedForm8938Arb(filingStatus: FilingStatus) {
  const allowSpouse = filingStatus === 'MFJ';
  return fc.option(
    fc
      .record({
        qualifiesAbroadThresholdInd: fc.option(fc.boolean(), { nil: undefined }),
        assets: fc.array(
          fc.record({
            owner: allowSpouse
              ? fc.constantFrom<OwnerRole>('TAXPAYER', 'SPOUSE')
              : fc.constant<OwnerRole>('TAXPAYER'),
            assetClass: fc.constantFrom(...FORM8938_ASSET_CLASSES),
            country: fc.constantFrom(...CLEAN_FOREIGN_COUNTRIES),
            yearEndValueCents: fc.oneof(
              fc.constantFrom(0, 1_000_000, 5_000_000, 10_000_000, 20_000_000),
              fc.integer({ min: 0, max: 35_000_000 })
            ),
            maxExtraCents: fc.integer({ min: 0, max: 15_000_000 }),
            taxItemInterestCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 300_000 })),
            taxItemDividendsCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 300_000 })),
            taxItemGainsOrLossesCents: fc.oneof(
              fc.constant(0),
              fc.integer({ min: -200_000, max: 300_000 })
            ),
          }),
          { minLength: 0, maxLength: 3 }
        ),
      })
      .map((slice) => ({
        ...(slice.qualifiesAbroadThresholdInd !== undefined
          ? { qualifiesAbroadThresholdInd: slice.qualifiesAbroadThresholdInd }
          : {}),
        assets: slice.assets.map((a, idx) => ({
          asset_ref: assetRef(`ast_u_${idx + 1}`),
          owner: a.owner,
          assetClass: a.assetClass,
          institutionCountryCd: a.country,
          yearEndValueCents: cents(a.yearEndValueCents),
          maxValueCents: cents(a.yearEndValueCents + a.maxExtraCents),
          taxItemInterestCents: cents(a.taxItemInterestCents),
          taxItemDividendsCents: cents(a.taxItemDividendsCents),
          taxItemGainsOrLossesCents: cents(a.taxItemGainsOrLossesCents),
        })),
      })),
    { nil: undefined, freq: 2 }
  );
}

function buildUnifiedForm8606Arb(
  filingStatus: FilingStatus,
  taxpayerAgeBand: AgeBand,
  spouseAgeBand: AgeBand | undefined,
  lintClean: boolean
) {
  const allowSpouse = filingStatus === 'MFJ';
  const entryArb = (owner: OwnerRole, band: AgeBand | undefined) => {
    const isAge50Plus = isAgeBandAtLeast50(band) === true;
    const maxNonded = lintClean ? (isAge50Plus ? 800_000 : 700_000) : 900_000;
    return fc
      .record({
        nondeductible: fc.oneof(
          fc.constantFrom(0, 700_000, isAge50Plus ? 800_000 : 700_000),
          fc.integer({ min: 0, max: maxNonded })
        ),
        priorBasis: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 2_500_000 })),
        janToFilingPct: fc.constantFrom(0, 0, 50, 100),
        yearEndIraValue: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 10_000_000 })),
        nonConvDist: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 2_000_000 })),
        rothConv: fc.oneof(
          fc.constantFrom(0, 700_000, 1_500_000),
          fc.integer({ min: 0, max: 4_000_000 })
        ),
      })
      .map((f) => ({
        owner,
        age50OrOlderInd: isAge50Plus,
        nondeductibleContributionsCents: cents(f.nondeductible),
        priorYearTotalBasisCents: cents(f.priorBasis),
        contributionsMadeBetweenJan1AndFilingDeadlineCents: cents(
          Math.floor((f.nondeductible * f.janToFilingPct) / 100)
        ),
        yearEndTradSepSimpleIraValueCents: cents(f.yearEndIraValue),
        totalNonConversionDistributionsCents: cents(f.nonConvDist),
        totalRothConversionsCents: cents(f.rothConv),
      }));
  };

  return fc.option(
    allowSpouse
      ? fc.oneof(
          entryArb('TAXPAYER', taxpayerAgeBand).map((tp) => [tp]),
          fc
            .tuple(
              entryArb('TAXPAYER', taxpayerAgeBand),
              entryArb('SPOUSE', spouseAgeBand)
            )
            .map(([tp, sp]) => [tp, sp])
        )
      : entryArb('TAXPAYER', taxpayerAgeBand).map((tp) => [tp]),
    { nil: undefined, freq: 2 }
  );
}

function buildProbeReturn(
  kind: UnifiedTy2025ProbeKind,
  filingStatus: FilingStatus,
  jitterDollars: number
): TaxIRReturnInput {
  const isMfj = filingStatus === 'MFJ';
  const j = jitterDollars * 100; // cents

  let raw: TaxIRReturnInputRaw;
  switch (kind) {
    case 'F1116_AMT_LINE20_REGULAR_CAP':
      raw = {
        schemaVersion: SCHEMA_VERSION,
        taxYear: 2025,
        header: {
          filingStatus,
          taxpayerAgeBand: '24_to_54',
          ...(isMfj ? { spouseAgeBand: '24_to_54' as const } : {}),
        },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_p1'),
              employer_ref: employerRef('emp_p1'),
              box1WagesCents: cents(12_000_000 + j),
              box2FedTaxWithheldCents: cents(1_800_000),
              box3SsWagesCents: cents(Math.min(12_000_000 + j, 17_610_000)),
              box4SsTaxWithheldCents: cents(744_000),
              box5MedicareWagesCents: cents(12_000_000 + j),
              box6MedicareTaxWithheldCents: cents(174_000),
            },
          ],
          interest1099: [],
          dividends1099: [
            {
              payer_ref: payerRef('pay_p1'),
              box1aOrdinaryDividendsCents: cents(4_000_000),
              box1bQualifiedDividendsCents: cents(2_000_000),
              box7ForeignTaxPaidCents: cents(1_200_000),
              foreignCountryCd: 'DE',
            },
          ],
          retirement1099R: [],
          scheduleC: [],
          scheduleERentals: [],
          esppDispositions: [],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(4_000_000),
            mortgageInterestLine8aCents: cents(1_200_000),
          },
        },
        amt: {
          otherAmtAdjustmentsCents: cents(22_000_000 + j),
        },
        form1116: {
          electDirectCreditSec904jInd: false,
          baskets: [
            {
              incomeCategoryCd: 'GENERAL',
              items: [
                {
                  foreignCountryCd: 'DE',
                  grossForeignIncomeCents: cents(10_000_000),
                  foreignTaxesPaidOrAccruedCents: cents(3_500_000),
                },
              ],
            },
            {
              incomeCategoryCd: 'PASSIVE',
              items: [
                {
                  foreignCountryCd: 'DE',
                  grossForeignIncomeCents: cents(4_000_000),
                  grossForeignQualifiedDividendsAndLtcgCents: cents(2_000_000),
                  foreignTaxesPaidOrAccruedCents: cents(1_200_000),
                },
              ],
            },
          ],
        },
      };
      break;

    case 'F6251_F2555_AMT_FEITW_STACKING':
      raw = {
        schemaVersion: SCHEMA_VERSION,
        taxYear: 2025,
        header: {
          filingStatus,
          taxpayerAgeBand: '24_to_54',
          ...(isMfj ? { spouseAgeBand: '24_to_54' as const } : {}),
          residesAbroadInd: true,
        },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_p2'),
              employer_ref: employerRef('emp_p2'),
              box1WagesCents: cents(22_000_000 + j),
              box5MedicareWagesCents: cents(22_000_000 + j),
            },
          ],
          interest1099: [],
          dividends1099: [
            {
              payer_ref: payerRef('pay_p2'),
              box1aOrdinaryDividendsCents: cents(18_000_000),
              box1bQualifiedDividendsCents: cents(18_000_000),
            },
          ],
          retirement1099R: [],
          scheduleC: [],
          scheduleERentals: [],
          esppDispositions: [],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(4_000_000),
            mortgageInterestLine8aCents: cents(2_000_000),
          },
        },
        amt: {
          otherAmtAdjustmentsCents: cents(14_000_000 + j),
        },
        form2555: [
          {
            owner: 'TAXPAYER',
            employer_ref: employerRef('emp_p2'),
            employerTypeCd: 'FOREIGN_ENTITY',
            taxHomeCountryCd: 'GB',
            taxHomeEstablishedDt: '2022-01-01',
            qualificationTest: 'BONA_FIDE_RESIDENCE',
            qualifyingDaysInTaxYear: 365,
            foreignEmployerWagesCents: cents(18_000_000),
            employerProvidedHousingCents: cents(4_000_000),
            qualifiedHousingExpensesCents: cents(4_000_000),
            housingLocalityCd: 'GB_LONDON',
            claimsHousingExclusionOrDeductionInd: true,
          },
        ],
      };
      break;

    case 'F6251_TY2025_SENIOR_AMTI_ADDBACK':
      raw = {
        schemaVersion: SCHEMA_VERSION,
        taxYear: 2025,
        header: {
          filingStatus,
          taxpayerAgeBand: '65_or_older',
          ...(isMfj ? { spouseAgeBand: '65_or_older' as const } : {}),
        },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_p3'),
              employer_ref: employerRef('emp_p3'),
              box1WagesCents: cents(10_500_000 + j),
              box5MedicareWagesCents: cents(10_500_000 + j),
            },
          ],
          interest1099: [
            {
              payer_ref: payerRef('pay_p3'),
              box1InterestIncomeCents: cents(1_500_000),
              box3UsSavingsBondsTreasuryCents: cents(250_000),
              box8TaxExemptInterestCents: cents(800_000),
              box9SpecifiedPrivateActivityBondInterestCents: cents(600_000),
            },
          ],
          dividends1099: [],
          retirement1099R: [],
          scheduleC: [],
          scheduleERentals: [],
          esppDispositions: [],
        },
        deductions: {
          method: 'STANDARD',
          seniorDeduction: {
            hasValidSsnForSeniorDeduction: true,
            spouseHasValidSsnForSeniorDeduction: true,
          },
        },
        amt: {
          otherAmtAdjustmentsCents: cents(9_000_000 + j),
        },
      };
      break;

    case 'F1099R_F8606_RECONCILIATION_AND_SPOUSE_ISOLATION': {
      // Alternate MFJ between single-spouse Form 8606 isolation and dual-spouse Form 8606 + 1099-R overlap
      const dualSpouseForm8606 = isMfj && jitterDollars % 2 === 1;
      raw = {
        schemaVersion: SCHEMA_VERSION,
        taxYear: 2025,
        header: {
          filingStatus,
          taxpayerAgeBand: '55_to_64',
          ...(isMfj ? { spouseAgeBand: '55_to_64' as const } : {}),
        },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_p4'),
              employer_ref: employerRef('emp_p4'),
              box1WagesCents: cents(16_000_000 + j),
              box5MedicareWagesCents: cents(16_000_000 + j),
            },
          ],
          interest1099: [],
          dividends1099: [],
          retirement1099R: [
            {
              f1099r_ref: f1099rRef('r_p4_tp_trad'),
              payer_ref: payerRef('pay_p4_1'),
              owner: 'TAXPAYER',
              box1GrossDistributionCents: cents(800_000),
              box2aTaxableAmountCents: cents(800_000),
              taxableAmountNotDeterminedInd: true, // Covered by taxpayer Form 8606 -> suppresses ERR_1099R_TAXABLE_NOT_DETERMINED
              box7DistributionCodeTxt: '7',
              iraSepSimpleInd: true,
              isRolloverInd: false,
            },
            {
              f1099r_ref: f1099rRef('r_p4_tp_rotht'),
              payer_ref: payerRef('pay_p4_2'),
              owner: 'TAXPAYER',
              box1GrossDistributionCents: cents(400_000),
              box2aTaxableAmountCents: cents(120_000),
              box7DistributionCodeTxt: 'T',
              iraSepSimpleInd: true,
              isRolloverInd: false,
            },
            ...(isMfj
              ? [
                  {
                    f1099r_ref: f1099rRef('r_p4_sp_trad'),
                    payer_ref: payerRef('pay_p4_3'),
                    owner: 'SPOUSE' as const,
                    box1GrossDistributionCents: cents(1_000_000),
                    box2aTaxableAmountCents: cents(1_000_000),
                    taxableAmountNotDeterminedInd: dualSpouseForm8606,
                    box7DistributionCodeTxt: '7',
                    iraSepSimpleInd: true,
                    isRolloverInd: false,
                  },
                ]
              : []),
          ],
          scheduleC: [],
          scheduleERentals: [],
          esppDispositions: [],
        },
        form8606: [
          {
            owner: 'TAXPAYER',
            age50OrOlderInd: true,
            nondeductibleContributionsCents: cents(800_000),
            priorYearTotalBasisCents: cents(200_000),
            yearEndTradSepSimpleIraValueCents: cents(1_000_000 + j),
            totalRothConversionsCents: cents(800_000),
          },
          ...(dualSpouseForm8606
            ? [
                {
                  owner: 'SPOUSE' as const,
                  age50OrOlderInd: true,
                  nondeductibleContributionsCents: cents(700_000),
                  priorYearTotalBasisCents: cents(300_000),
                  yearEndTradSepSimpleIraValueCents: cents(500_000),
                  totalRothConversionsCents: cents(1_000_000),
                },
              ]
            : []),
        ],
      };
      break;
    }

    case 'SCH_A_LINE9_SEC163D_AND_F4952_GATE':
      raw = {
        schemaVersion: SCHEMA_VERSION,
        taxYear: 2025,
        header: {
          filingStatus,
          taxpayerAgeBand: '24_to_54',
          ...(isMfj ? { spouseAgeBand: '24_to_54' as const } : {}),
        },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_p5'),
              employer_ref: employerRef('emp_p5'),
              box1WagesCents: cents(24_000_000 + j),
              box5MedicareWagesCents: cents(24_000_000 + j),
            },
          ],
          interest1099: [
            {
              payer_ref: payerRef('pay_p5_int'),
              box1InterestIncomeCents: cents(1_200_000),
              box3UsSavingsBondsTreasuryCents: cents(300_000),
            },
          ],
          dividends1099: [
            {
              payer_ref: payerRef('pay_p5_div'),
              box1aOrdinaryDividendsCents: cents(2_000_000),
              box1bQualifiedDividendsCents: cents(1_500_000),
            },
          ],
          retirement1099R: [],
          scheduleC: [],
          scheduleERentals: [],
          esppDispositions: [],
        },
        deductions: {
          method: jitterDollars % 2 === 0 ? 'ITEMIZED' : 'STANDARD',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(2_500_000),
            mortgageInterestLine8aCents: cents(1_800_000),
            // Sometimes below basicNii ($20k), sometimes above ($25k) to exercise both F4952 gate sides
            investmentInterestCents: cents(jitterDollars % 3 === 0 ? 2_500_000 : 1_200_000),
          },
        },
      };
      break;

    case 'F8582_MAGI_F8606_ESPP_HALFSE_F2555':
      raw = {
        schemaVersion: SCHEMA_VERSION,
        taxYear: 2025,
        header: {
          filingStatus,
          taxpayerAgeBand: '24_to_54',
          ...(isMfj ? { spouseAgeBand: '24_to_54' as const } : {}),
          residesAbroadInd: true,
        },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_p6'),
              employer_ref: employerRef('emp_p6'),
              box1WagesCents: cents(15_000_000 + j),
              box5MedicareWagesCents: cents(15_000_000 + j),
            },
          ],
          interest1099: [],
          dividends1099: [],
          retirement1099R: [],
          scheduleC: [
            {
              biz_ref: bizRef('biz_p6'),
              principalBusinessActivityCd: '541511',
              grossReceiptsCents: cents(4_000_000),
            },
          ],
          scheduleERentals: [
            {
              rental_ref: rentalRef('rent_p6_act'),
              propertyType: 'SINGLE_FAMILY',
              fairRentalDays: 365,
              personalUseDays: 0,
              activeParticipationInd: true,
              rentsReceivedCents: cents(1_200_000),
              mortgageInterestPaidBanksCents: cents(4_200_000),
            },
            {
              rental_ref: rentalRef('rent_p6_repro'),
              propertyType: 'MULTI_FAMILY',
              fairRentalDays: 365,
              personalUseDays: 0,
              realEstateProfessionalInd: true,
              rentsReceivedCents: cents(2_000_000),
              repairsCents: cents(1_000_000),
              priorYearUnallowedLossCents: cents(300_000),
            },
          ],
          esppDispositions: [
            {
              espp_ref: esppRef('espp_p6'),
              employer_ref: employerRef('emp_p6'),
              dateOptionGranted: '2022-05-01',
              dateOptionExercised: '2023-11-01',
              dateSold: '2025-06-01',
              grantDateFmvPerShareCents: cents(10_000),
              exerciseDateFmvPerShareCents: cents(14_000),
              exercisePricePerShareCents: cents(8_500),
              sharesSoldMicros: 50_000_000,
              proceedsCents: cents(750_000),
              ordinaryIncomeIncludedInW2Box1Ind: false,
            },
          ],
        },
        passiveActivity: {
          mfsLivedApartAllYearInd: jitterDollars % 2 === 0,
          priorYearUnallowedPassiveLossCents: cents(500_000),
        },
        form2555: [
          {
            owner: 'TAXPAYER',
            employer_ref: employerRef('emp_p6'),
            employerTypeCd: 'FOREIGN_ENTITY',
            taxHomeCountryCd: 'CA',
            taxHomeEstablishedDt: '2022-01-01',
            qualificationTest: 'BONA_FIDE_RESIDENCE',
            qualifyingDaysInTaxYear: 365,
            foreignEmployerWagesCents: cents(8_000_000),
            claimsHousingExclusionOrDeductionInd: false,
          },
        ],
        form8606: [
          {
            owner: 'TAXPAYER',
            nondeductibleContributionsCents: ZERO_CENTS,
            yearEndTradSepSimpleIraValueCents: ZERO_CENTS,
            totalRothConversionsCents: cents(1_500_000),
          },
        ],
      };
      break;

    case 'F8960_LINE13_F2555_HOUSING_AND_IRA_EXCLUSION':
      raw = {
        schemaVersion: SCHEMA_VERSION,
        taxYear: 2025,
        header: {
          filingStatus,
          taxpayerAgeBand: '55_to_64',
          ...(isMfj ? { spouseAgeBand: '55_to_64' as const } : {}),
          residesAbroadInd: true,
        },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_p7'),
              employer_ref: employerRef('emp_p7'),
              box1WagesCents: cents(23_000_000 + j),
              box5MedicareWagesCents: cents(23_000_000 + j),
            },
          ],
          interest1099: [
            {
              payer_ref: payerRef('pay_p7_int'),
              box1InterestIncomeCents: cents(4_000_000),
            },
          ],
          dividends1099: [],
          retirement1099R: [
            {
              f1099r_ref: f1099rRef('r_p7_ira'),
              payer_ref: payerRef('pay_p7_ret'),
              owner: 'TAXPAYER',
              box1GrossDistributionCents: cents(2_000_000),
              box2aTaxableAmountCents: cents(2_000_000),
              box7DistributionCodeTxt: '7',
              iraSepSimpleInd: true,
              isRolloverInd: false,
            },
          ],
          scheduleC: [],
          scheduleERentals: [],
          esppDispositions: [],
        },
        form2555: [
          {
            owner: 'TAXPAYER',
            employer_ref: employerRef('emp_p7'),
            employerTypeCd: 'FOREIGN_ENTITY',
            taxHomeCountryCd: 'GB',
            taxHomeEstablishedDt: '2021-01-01',
            qualificationTest: 'BONA_FIDE_RESIDENCE',
            qualifyingDaysInTaxYear: 365,
            foreignEmployerWagesCents: cents(18_000_000),
            employerProvidedHousingCents: cents(5_000_000),
            qualifiedHousingExpensesCents: cents(5_000_000),
            housingLocalityCd: 'GB_LONDON',
            allocableDeductionsCents: cents(500_000),
            claimsHousingExclusionOrDeductionInd: true,
          },
        ],
      };
      break;

    case 'ESPP_QUALIFYING_DISQUALIFYING_LINE8K_MEDICARE':
      raw = {
        schemaVersion: SCHEMA_VERSION,
        taxYear: 2025,
        header: {
          filingStatus,
          taxpayerAgeBand: '24_to_54',
          ...(isMfj ? { spouseAgeBand: '24_to_54' as const } : {}),
        },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_p8'),
              employer_ref: employerRef('emp_p8'),
              box1WagesCents: cents(19_500_000 + j),
              box3SsWagesCents: cents(17_610_000),
              box4SsTaxWithheldCents: cents(1_091_820),
              box5MedicareWagesCents: cents(19_500_000 + j),
              box6MedicareTaxWithheldCents: cents(282_750),
            },
          ],
          interest1099: [],
          dividends1099: [],
          retirement1099R: [],
          scheduleC: [],
          scheduleERentals: [],
          esppDispositions: [
            {
              espp_ref: esppRef('espp_p8_qual'),
              employer_ref: employerRef('emp_p8'),
              dateOptionGranted: '2022-07-01',
              dateOptionExercised: '2024-01-15',
              dateSold: '2025-03-10',
              grantDateFmvPerShareCents: cents(10_000),
              exerciseDateFmvPerShareCents: cents(14_000),
              exercisePricePerShareCents: cents(9_001),
              box8GrantDateExercisePricePerShareCents: cents(8_501),
              sharesSoldMicros: 100_500_000,
              proceedsCents: cents(1_600_000),
              reported1099BCostBasisCents: cents(904_601),
              ordinaryIncomeIncludedInW2Box1Ind: false,
            },
            {
              espp_ref: esppRef('espp_p8_disq'),
              employer_ref: employerRef('emp_p8'),
              dateOptionGranted: '2024-07-01',
              dateOptionExercised: '2025-01-15',
              dateSold: '2025-04-15',
              grantDateFmvPerShareCents: cents(10_000),
              exerciseDateFmvPerShareCents: cents(15_000),
              exercisePricePerShareCents: cents(8_500),
              sharesSoldMicros: 50_000_000,
              proceedsCents: cents(700_000),
              reported1099BCostBasisCents: cents(425_000),
              washSaleDisallowedCents: cents(25_000),
              ordinaryIncomeIncludedInW2Box1Ind: true,
            },
          ],
        },
      };
      break;

    case 'CAP_GAINS_28_25_ESPP_LOSS_OFFSET':
      raw = {
        schemaVersion: SCHEMA_VERSION,
        taxYear: 2025,
        header: {
          filingStatus,
          taxpayerAgeBand: '24_to_54',
          ...(isMfj ? { spouseAgeBand: '24_to_54' as const } : {}),
        },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_p9'),
              employer_ref: employerRef('emp_p9'),
              box1WagesCents: cents(14_000_000 + j),
              box5MedicareWagesCents: cents(14_000_000 + j),
            },
          ],
          interest1099: [],
          dividends1099: [
            {
              payer_ref: payerRef('pay_p9'),
              box1aOrdinaryDividendsCents: cents(1_000_000),
              box1bQualifiedDividendsCents: cents(800_000),
              box2aTotalCapitalGainDistributionsCents: cents(500_000),
              box2bUnrecapturedSec1250GainCents: cents(200_000),
              box2dCollectibles28PctGainCents: cents(200_000),
            },
          ],
          retirement1099R: [],
          scheduleC: [],
          scheduleERentals: [],
          capitalAssets: {
            lots: [
              {
                lot_ref: lotRef('lot_p9_stloss'),
                boxCategory: 'A',
                term: 'SHORT_TERM',
                dateAcquired: '2025-01-10',
                dateSold: '2025-06-10',
                proceedsCents: cents(1_000_000),
                costBasisCents: cents(2_200_000),
              },
              {
                lot_ref: lotRef('lot_p9_coll'),
                boxCategory: 'D',
                term: 'LONG_TERM',
                assetClass: 'collectible',
                dateAcquired: '2021-03-01',
                dateSold: '2025-08-01',
                proceedsCents: cents(4_000_000),
                costBasisCents: cents(2_000_000),
                collectibles28PctGainCents: cents(2_000_000),
              },
              {
                lot_ref: lotRef('lot_p9_1250'),
                boxCategory: 'D',
                term: 'LONG_TERM',
                assetClass: 'real_estate',
                dateAcquired: '2020-05-01',
                dateSold: '2025-09-01',
                proceedsCents: cents(5_000_000),
                costBasisCents: cents(3_500_000),
                unrecapturedSec1250GainCents: cents(1_000_000),
              },
            ],
            priorShortTermLossCarryoverCents: cents(300_000),
            priorLongTermLossCarryoverCents: ZERO_CENTS,
          },
          esppDispositions: [
            {
              espp_ref: esppRef('espp_p9_loss'),
              employer_ref: employerRef('emp_p9'),
              dateOptionGranted: '2022-01-10',
              dateOptionExercised: '2023-06-10',
              dateSold: '2025-04-01',
              grantDateFmvPerShareCents: cents(10_000),
              exerciseDateFmvPerShareCents: cents(12_000),
              exercisePricePerShareCents: cents(8_500),
              sharesSoldMicros: 50_000_000,
              proceedsCents: cents(350_000), // Sold at a loss -> qualifying ordinary income = $0
              ordinaryIncomeIncludedInW2Box1Ind: false,
            },
          ],
        },
      };
      break;

    case 'CROSS_TIER_TECH_HOUSEHOLD_FULL_STACK':
      raw = {
        schemaVersion: SCHEMA_VERSION,
        taxYear: 2025,
        header: {
          filingStatus,
          taxpayerAgeBand: '65_or_older',
          ...(isMfj ? { spouseAgeBand: '55_to_64' as const } : {}),
          qualifyingChildrenCount: 1,
          residesAbroadInd: false,
        },
        dependents: [
          {
            dep_ref: depRef('dep_p10'),
            relationshipCd: 'CHILD',
            ageTierTaxYearEnd: 'under_17',
            monthsLivedInHome: 12,
            hasValidWorkSsnInd: true,
          },
        ],
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_p10'),
              employer_ref: employerRef('emp_p10'),
              box1WagesCents: cents(26_000_000 + j),
              box2FedTaxWithheldCents: cents(5_200_000),
              box3SsWagesCents: cents(17_610_000),
              box4SsTaxWithheldCents: cents(1_091_820),
              box5MedicareWagesCents: cents(26_000_000 + j),
              box6MedicareTaxWithheldCents: cents(431_000),
              box12: [{ code: 'W', amountCents: cents(100_000) }],
            },
          ],
          interest1099: [
            {
              payer_ref: payerRef('pay_p10_int'),
              box1InterestIncomeCents: cents(1_800_000),
              box2EarlyWithdrawalPenaltyCents: cents(20_000),
              box3UsSavingsBondsTreasuryCents: cents(400_000),
            },
          ],
          dividends1099: [
            {
              payer_ref: payerRef('pay_p10_div'),
              box1aOrdinaryDividendsCents: cents(2_500_000),
              box1bQualifiedDividendsCents: cents(1_500_000),
              box7ForeignTaxPaidCents: cents(25_000),
              foreignCountryCd: 'CA',
            },
          ],
          retirement1099R: [
            {
              f1099r_ref: f1099rRef('r_p10'),
              payer_ref: payerRef('pay_p10_ret'),
              owner: 'TAXPAYER',
              box1GrossDistributionCents: cents(800_000),
              box2aTaxableAmountCents: cents(800_000),
              box7DistributionCodeTxt: '7',
              iraSepSimpleInd: true,
            },
          ],
          scheduleC: [
            {
              biz_ref: bizRef('biz_p10'),
              principalBusinessActivityCd: '541511',
              grossReceiptsCents: cents(3_500_000),
              officeExpensesCents: cents(500_000),
            },
          ],
          scheduleERentals: [
            {
              rental_ref: rentalRef('rent_p10'),
              propertyType: 'SINGLE_FAMILY',
              fairRentalDays: 365,
              personalUseDays: 0,
              activeParticipationInd: true,
              rentsReceivedCents: cents(2_400_000),
              mortgageInterestPaidBanksCents: cents(3_200_000),
              taxesCents: cents(600_000),
            },
          ],
          capitalAssets: {
            lots: [
              {
                lot_ref: lotRef('lot_p10'),
                boxCategory: 'D',
                term: 'LONG_TERM',
                dateAcquired: '2021-01-10',
                dateSold: '2025-07-10',
                proceedsCents: cents(4_500_000),
                costBasisCents: cents(2_500_000),
              },
            ],
          },
          esppDispositions: [
            {
              espp_ref: esppRef('espp_p10'),
              employer_ref: employerRef('emp_p10'),
              dateOptionGranted: '2022-02-01',
              dateOptionExercised: '2023-08-01',
              dateSold: '2025-05-01',
              grantDateFmvPerShareCents: cents(10_000),
              exerciseDateFmvPerShareCents: cents(13_000),
              exercisePricePerShareCents: cents(8_500),
              sharesSoldMicros: 20_000_000,
              proceedsCents: cents(300_000),
              reported1099BCostBasisCents: cents(170_000),
              ordinaryIncomeIncludedInW2Box1Ind: false,
            },
          ],
        },
        adjustments: {
          hsa: [
            {
              owner: 'TAXPAYER',
              coverageType: 'SELF',
              monthsEligible: 12,
              directContributionsCents: cents(200_000),
              distributionsCents: cents(50_000),
              qualifiedMedicalExpensesCents: cents(50_000),
            },
          ],
          sepSimpleQualifiedPlanContributionCents: cents(200_000),
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(3_500_000),
            mortgageInterestLine8aCents: cents(1_800_000),
            investmentInterestCents: cents(1_000_000),
            charitableCashCurrentYearCents: cents(600_000),
          },
          seniorDeduction: {
            hasValidSsnForSeniorDeduction: true,
          },
        },
        payments: {
          estimatedTaxPaymentsCents: cents(500_000),
        },
        amt: {
          otherAmtAdjustmentsCents: cents(7_000_000 + j),
        },
        extension4868: {
          requestingExtensionInd: true,
          amountPaidWithExtensionCents: cents(300_000),
        },
        form1116: {
          electDirectCreditSec904jInd: true,
          baskets: [],
        },
        form8938: {
          assets: [
            {
              asset_ref: assetRef('ast_p10'),
              assetClass: 'DEPOSIT_ACCOUNT',
              institutionCountryCd: 'CA',
              maxValueCents: cents(8_500_000),
              yearEndValueCents: cents(6_000_000),
            },
          ],
        },
        form8606: [
          {
            owner: 'TAXPAYER',
            age50OrOlderInd: true,
            nondeductibleContributionsCents: cents(800_000),
            yearEndTradSepSimpleIraValueCents: cents(1_600_000),
            totalRothConversionsCents: cents(800_000),
          },
        ],
      };
      break;
  }

  return TaxIRReturnInputSchema.parse(raw);
}

/**
 * Generates targeted TY 2025 boundary probe returns covering all 10 Phase 1 (M1+M2) &
 * ESPP/Tier 2–3 cross-form interaction boundaries across all 5 filing statuses.
 */
export function arbitraryUnifiedTy2025BoundaryProbe(
  options: UnifiedTy2025BoundaryProbeOptions = {}
): fc.Arbitrary<TaxIRReturnInput> {
  const statuses = options.filingStatuses ?? FILING_STATUSES;
  const kinds = options.probeKinds ?? UNIFIED_TY2025_PROBE_KINDS;

  return fc
    .record({
      kind: fc.constantFrom(...kinds),
      filingStatus: fc.constantFrom(...statuses),
      jitterDollars: fc.integer({ min: 0, max: 5_000 }),
    })
    .map(({ kind, filingStatus, jitterDollars }) =>
      buildProbeReturn(kind, filingStatus, jitterDollars)
    );
}

function buildUnifiedRandomReturnArb(
  statuses: readonly FilingStatus[],
  lintClean: boolean,
  includeProvenance: boolean
): fc.Arbitrary<TaxIRReturnInput> {
  return fc
    .record({
      filingStatus: fc.constantFrom(...statuses),
      taxpayerAgeBand: lintClean
        ? fc.constantFrom(...ADULT_AGE_BANDS)
        : fc.constantFrom(...ALL_AGE_BANDS),
      spouseAgeBand: lintClean
        ? fc.constantFrom(...ADULT_AGE_BANDS)
        : fc.constantFrom(...ALL_AGE_BANDS),
      isBlind: fc.boolean(),
      spouseIsBlind: fc.boolean(),
      spouseItemizes: fc.boolean(),
      residesAbroadInd: fc.boolean(),
    })
    .chain((hdr) => {
      const isMfj = hdr.filingStatus === 'MFJ';
      const effectiveSpouseBand = isMfj ? hdr.spouseAgeBand : undefined;

      return fc
        .record({
          w2: buildUnifiedW2SliceArb(hdr.filingStatus, lintClean),
          interest1099: buildUnifiedInterestSliceArb(hdr.filingStatus),
          dividends1099: buildUnifiedDividendsSliceArb(hdr.filingStatus),
          esppDispositions: buildUnifiedEsppSliceArb(hdr.filingStatus),
          capitalAssets: buildUnifiedCapitalAssetsArb(hdr.filingStatus),
          scheduleC: buildUnifiedScheduleCArb(hdr.filingStatus),
          scheduleERentals: buildUnifiedScheduleEArb(hdr.filingStatus),
          retirement1099R: buildUnifiedRetirement1099RArb(hdr.filingStatus),
          dependents: buildUnifiedDependentsArb(),
          form2555: buildUnifiedForm2555Arb(hdr.filingStatus, lintClean),
          form1116: buildUnifiedForm1116Arb(),
          form8938: buildUnifiedForm8938Arb(hdr.filingStatus),
          form8606: buildUnifiedForm8606Arb(
            hdr.filingStatus,
            hdr.taxpayerAgeBand,
            effectiveSpouseBand,
            lintClean
          ),
          includeHsa: fc.boolean(),
          hsaCoverage: fc.constantFrom(...HSA_COVERAGE_TYPES),
          hsaMonths: lintClean ? fc.constant(12) : fc.integer({ min: 0, max: 12 }),
          hsaDirectCents: fc.integer({ min: 0, max: 350_000 }),
          hsaDistCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 200_000 })),
          hsaQualMedPct: fc.integer({ min: 0, max: 100 }),
          sepContribCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 1_500_000 })),
          sehiCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 600_000 })),
          deductionMethod: fc.constantFrom<'STANDARD' | 'ITEMIZED'>('STANDARD', 'ITEMIZED'),
          medicalCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 2_500_000 })),
          saltIncomeCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 5_000_000 })),
          saltRealEstateCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 2_000_000 })),
          mortgage8aCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 3_000_000 })),
          mortgage8bCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 500_000 })),
          invIntCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 2_500_000 })),
          charityCashCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 2_000_000 })),
          charityNonCashCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 800_000 })),
          seniorValidId: fc.boolean(),
          mfsLivedApart: fc.boolean(),
          returnPriorPalCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 1_500_000 })),
          amtOtherAdjCents: fc.oneof(
            fc.constant(0),
            fc.integer({ min: -500_000, max: 18_000_000 })
          ),
          amtPriorRefundCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 400_000 })),
          niitInvExpCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 300_000 })),
          niitLegacy2555Cents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 5_000_000 })),
          request4868: fc.boolean(),
          ext4868PaidCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 1_000_000 })),
          estTaxPaidCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 1_500_000 })),
          otherFedWithheldCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 200_000 })),
        })
        .map((s) => {
          const interest1099 = [...s.interest1099];
          const w2 = [...s.w2];

          // In lintClean mode: ensure EITC gate does not trigger (guaranteed when interest+div > $12,000 or Form 2555 or MFS)
          if (lintClean && hdr.filingStatus !== 'MFS' && s.form2555 === undefined) {
            const existingInvCents =
              interest1099.reduce(
                (acc, x) => acc + x.box1InterestIncomeCents + x.box3UsSavingsBondsTreasuryCents,
                0
              ) +
              s.dividends1099.reduce(
                (acc, x) =>
                  acc +
                  x.box1aOrdinaryDividendsCents +
                  x.box2aTotalCapitalGainDistributionsCents,
                0
              );
            if (existingInvCents <= 1_250_000) {
              interest1099.push({
                payer_ref: payerRef(`pay_int_u_${interest1099.length + 1}`),
                owner: 'TAXPAYER',
                box1InterestIncomeCents: cents(1_300_000),
                box2EarlyWithdrawalPenaltyCents: ZERO_CENTS,
                box3UsSavingsBondsTreasuryCents: ZERO_CENTS,
                box4FedTaxWithheldCents: ZERO_CENTS,
                box6ForeignTaxPaidCents: ZERO_CENTS,
                box8TaxExemptInterestCents: ZERO_CENTS,
                box9SpecifiedPrivateActivityBondInterestCents: ZERO_CENTS,
              });
            }
          }

          // Compute exact per-line rounded basicNii (matching Form 1040 Lines 2b, 3b, 3a) for F4952 lintClean guard
          const basicNiiDollars = computeBasicNiiDollarsIndependent({
            interest1099,
            dividends1099: s.dividends1099,
          });
          const hasPab = interest1099.some(
            (i) => i.box9SpecifiedPrivateActivityBondInterestCents > 0
          );
          const safeNiitInvExpCents =
            lintClean && s.invIntCents > 0 ? ZERO_CENTS : cents(s.niitInvExpCents);
          const safeInvIntCents = lintClean
            ? hasPab || basicNiiDollars <= 1
              ? ZERO_CENTS
              : cents(Math.min(s.invIntCents, (basicNiiDollars - 1) * 100))
            : cents(s.invIntCents);

          // Reconcile 1099-R Box 2b taxableAmountNotDeterminedInd in lintClean mode:
          // preserve `true` on Form 8606-covered IRA slips (and rollovers), suppress uncovered errors.
          const f8606DistAndConvByOwner: Record<OwnerRole, number> = { TAXPAYER: 0, SPOUSE: 0 };
          for (const filing of s.form8606 ?? []) {
            f8606DistAndConvByOwner[filing.owner] +=
              roundCentsToDollars(filing.totalNonConversionDistributionsCents) +
              roundCentsToDollars(filing.totalRothConversionsCents);
          }
          let retirement1099R = s.retirement1099R;
          if (lintClean) {
            const nonExemptCountByOwner: Record<OwnerRole, number> = { TAXPAYER: 0, SPOUSE: 0 };
            for (const slip of retirement1099R) {
              if (slip.iraSepSimpleInd && !isForm1099RIraExemptIndependent(slip)) {
                nonExemptCountByOwner[slip.owner] += 1;
              }
            }
            const preAdjusted = retirement1099R.map((slip) => {
              if (
                slip.iraSepSimpleInd &&
                !isForm1099RIraExemptIndependent(slip) &&
                slip.taxableAmountNotDeterminedInd &&
                nonExemptCountByOwner[slip.owner] === 1 &&
                f8606DistAndConvByOwner[slip.owner] > 0
              ) {
                const maxGrossCents = f8606DistAndConvByOwner[slip.owner] * 100;
                const cappedGross = Math.min(slip.box1GrossDistributionCents, maxGrossCents);
                const cappedTaxable = Math.min(slip.box2aTaxableAmountCents, cappedGross);
                return {
                  ...slip,
                  box1GrossDistributionCents: cents(cappedGross),
                  box2aTaxableAmountCents: cents(cappedTaxable),
                };
              }
              return slip;
            });
            const nonExemptGrossByOwner: Record<OwnerRole, number> = {
              TAXPAYER: roundCentsToDollars(
                sumCentsList(
                  preAdjusted
                    .filter(
                      (slip) =>
                        slip.owner === 'TAXPAYER' &&
                        slip.iraSepSimpleInd &&
                        !isForm1099RIraExemptIndependent(slip)
                    )
                    .map((slip) => slip.box1GrossDistributionCents)
                )
              ),
              SPOUSE: roundCentsToDollars(
                sumCentsList(
                  preAdjusted
                    .filter(
                      (slip) =>
                        slip.owner === 'SPOUSE' &&
                        slip.iraSepSimpleInd &&
                        !isForm1099RIraExemptIndependent(slip)
                    )
                    .map((slip) => slip.box1GrossDistributionCents)
                )
              ),
            };
            retirement1099R = preAdjusted.map((slip) => {
              if (!slip.taxableAmountNotDeterminedInd || slip.isRolloverInd) {
                return slip;
              }
              const covered =
                slip.iraSepSimpleInd &&
                !isForm1099RIraExemptIndependent(slip) &&
                f8606DistAndConvByOwner[slip.owner] > 0 &&
                f8606DistAndConvByOwner[slip.owner] >= nonExemptGrossByOwner[slip.owner];
              return covered ? slip : { ...slip, taxableAmountNotDeterminedInd: false };
            });
          }

          // Pair HSA records with any W-2 Box 12 W so lintClean never triggers HSA errors
          const w2Box12WByOwner: Record<OwnerRole, number> = { TAXPAYER: 0, SPOUSE: 0 };
          for (const slip of w2) {
            for (const entry of slip.box12) {
              if (entry.code === 'W') {
                w2Box12WByOwner[slip.owner] += entry.amountCents;
              }
            }
          }

          const hsaRecords: Array<{
            owner: OwnerRole;
            coverageType: 'SELF' | 'FAMILY';
            monthsEligible: number;
            directContributionsCents: Cents;
            distributionsCents: Cents;
            qualifiedMedicalExpensesCents: Cents;
          }> = [];

          const buildSafeHsa = (owner: OwnerRole) => {
            const ownerBox12W = w2Box12WByOwner[owner];
            const band = owner === 'SPOUSE' ? effectiveSpouseBand : hdr.taxpayerAgeBand;
            const catchUp = band === '55_to_64' || band === '65_or_older' ? 100_000 : 0;
            const baseLimit = s.hsaCoverage === 'FAMILY' ? 855_000 : 430_000;
            const totalLimit = baseLimit + catchUp;
            let direct = lintClean
              ? Math.min(s.hsaDirectCents, Math.max(0, totalLimit - ownerBox12W))
              : s.hsaDirectCents;
            if (lintClean && ownerBox12W > 0 && direct === ownerBox12W) {
              direct = direct > 10_000 ? direct - 10_000 : 0;
            }
            return {
              owner,
              coverageType: s.hsaCoverage,
              monthsEligible: lintClean ? 12 : s.hsaMonths,
              directContributionsCents: cents(direct),
              distributionsCents: cents(s.hsaDistCents),
              qualifiedMedicalExpensesCents: cents(
                Math.floor((s.hsaDistCents * s.hsaQualMedPct) / 100)
              ),
            };
          };

          if (s.includeHsa || w2Box12WByOwner.TAXPAYER > 0) {
            hsaRecords.push(buildSafeHsa('TAXPAYER'));
          }
          if (isMfj && w2Box12WByOwner.SPOUSE > 0) {
            // Keep combined MFJ family cap safe in lintClean
            const spouseRec = buildSafeHsa('SPOUSE');
            if (lintClean && hsaRecords.length > 0 && s.hsaCoverage === 'FAMILY') {
              spouseRec.directContributionsCents = ZERO_CENTS;
            }
            hsaRecords.push(spouseRec);
          }

          const qualifyingChildrenCount = s.dependents.filter(
            (d) =>
              d.ageTierTaxYearEnd === 'under_17' &&
              d.monthsLivedInHome >= 7 &&
              d.hasValidWorkSsnInd &&
              !d.providedOwnHalfSupportInd
          ).length;

          const provenance: ProvenanceMap | undefined = includeProvenance
            ? {
                '/header/filingStatus': {
                  source_doc_id: 'intake_unified_ty2025',
                  box_ref: 'F1040.FilingStatus',
                  confidence: 1,
                  verification_status: 'user_confirmed',
                },
              }
            : undefined;

          const raw: TaxIRReturnInputRaw = {
            schemaVersion: SCHEMA_VERSION,
            taxYear: 2025,
            header: {
              filingStatus: hdr.filingStatus,
              taxpayerAgeBand: hdr.taxpayerAgeBand,
              ...(effectiveSpouseBand !== undefined ? { spouseAgeBand: effectiveSpouseBand } : {}),
              isBlind: hdr.isBlind,
              spouseIsBlind: isMfj ? hdr.spouseIsBlind : false,
              spouseItemizes: hdr.filingStatus === 'MFS' ? hdr.spouseItemizes : false,
              qualifyingChildrenCount,
              residesAbroadInd: hdr.residesAbroadInd || (s.form2555?.length ?? 0) > 0,
            },
            dependents: s.dependents,
            income: {
              w2,
              interest1099,
              dividends1099: s.dividends1099,
              retirement1099R,
              scheduleC: s.scheduleC,
              scheduleERentals: s.scheduleERentals,
              ...(s.capitalAssets !== undefined ? { capitalAssets: s.capitalAssets } : {}),
              esppDispositions: s.esppDispositions,
            },
            passiveActivity: {
              mfsLivedApartAllYearInd: s.mfsLivedApart,
              priorYearUnallowedPassiveLossCents: cents(s.returnPriorPalCents),
            },
            adjustments: {
              hsa: hsaRecords,
              sepSimpleQualifiedPlanContributionCents: cents(s.sepContribCents),
              seHealthInsurancePremiumsCents: cents(s.sehiCents),
            },
            deductions: {
              method: hdr.filingStatus === 'MFS' && hdr.spouseItemizes ? 'ITEMIZED' : s.deductionMethod,
              itemized: {
                medicalAndDentalExpensesCents: cents(s.medicalCents),
                stateAndLocalIncomeOrSalesTaxCents: cents(s.saltIncomeCents),
                stateAndLocalRealEstateTaxCents: cents(s.saltRealEstateCents),
                mortgageInterestLine8aCents: cents(s.mortgage8aCents),
                mortgageInterestLine8bCents: cents(s.mortgage8bCents),
                ...(s.mortgage8bCents > 0
                  ? { line8b_lender_ref: line8bLenderRef('lender_u_1') }
                  : {}),
                investmentInterestCents: safeInvIntCents,
                charitableCashCurrentYearCents: cents(s.charityCashCents),
                charitableNonCashCurrentYearCents: cents(s.charityNonCashCents),
              },
              seniorDeduction: {
                hasValidSsnForSeniorDeduction: s.seniorValidId,
                spouseHasValidSsnForSeniorDeduction: s.seniorValidId,
              },
            },
            payments: {
              estimatedTaxPaymentsCents: cents(s.estTaxPaidCents),
              otherFederalWithholdingCents: cents(s.otherFedWithheldCents),
            },
            amt: {
              otherAmtAdjustmentsCents: cents(s.amtOtherAdjCents),
              priorYearTaxRefundIncludedInIncomeCents: cents(s.amtPriorRefundCents),
            },
            niit: {
              investmentExpensesAllocableToNiiCents: safeNiitInvExpCents,
              form2555ExcludedForeignIncomeCents: cents(s.niitLegacy2555Cents),
            },
            ...(s.request4868
              ? {
                  extension4868: {
                    requestingExtensionInd: true,
                    outOfCountryOnDueDateInd: hdr.residesAbroadInd,
                    amountPaidWithExtensionCents: cents(s.ext4868PaidCents),
                  },
                }
              : {}),
            ...(s.form2555 !== undefined ? { form2555: s.form2555 } : {}),
            ...(s.form1116 !== undefined ? { form1116: s.form1116 } : {}),
            ...(s.form8938 !== undefined ? { form8938: s.form8938 } : {}),
            ...(s.form8606 !== undefined ? { form8606: s.form8606 } : {}),
            scheduleB: {
              hasForeignAccounts: (s.form8938?.assets.length ?? 0) > 0,
              hasForeignTrust: false,
            },
            ...(provenance !== undefined ? { provenance } : {}),
          };

          return TaxIRReturnInputSchema.parse(raw);
        });
    });
}

/**
 * Generates moderate-income family returns across all 5 filing statuses that reliably trigger
 * refundable Schedule 8812 ACTC (`Line 28 > 0`), Form 8606 + 1099-R Box 2b suppression
 * (including dual-spouse MFJ overlap), small ESPP / Schedule E / Form 8938 slices, and remain
 * 100% `lintClean` (using tax-exempt municipal bond interest `> $11,950` in `lintClean` mode
 * so EITC does not hard-block without raising AGI/regular tax).
 */
function buildUnifiedModerateFamilyArb(
  statuses: readonly FilingStatus[],
  lintClean: boolean,
  includeProvenance: boolean
): fc.Arbitrary<TaxIRReturnInput> {
  return fc
    .record({
      filingStatus: fc.constantFrom(...statuses),
      taxpayerAgeBand: fc.constantFrom(...ADULT_AGE_BANDS),
      spouseAgeBand: fc.constantFrom(...ADULT_AGE_BANDS),
      spouseItemizes: fc.boolean(),
      w2WagesCents: fc.integer({ min: 1_500_000, max: 3_400_000 }),
      fedWithholdPct: fc.integer({ min: 0, max: 12 }),
      childCount: fc.integer({ min: 2, max: 3 }),
      includeOtherDep: fc.boolean(),
      includeBackdoorIra: fc.boolean(),
      includeSmallEspp: fc.boolean(),
      includeRentalLoss: fc.boolean(),
      includeForm8938: fc.boolean(),
      includeExt4868: fc.boolean(),
      seniorValidId: fc.boolean(),
    })
    .map((s) => {
      const isMfj = s.filingStatus === 'MFJ';
      const effectiveSpouseBand = isMfj ? s.spouseAgeBand : undefined;
      const { box4SsCents, box6MedicareCents } = deriveSafeW2Withholdings(
        s.w2WagesCents,
        s.w2WagesCents,
        100,
        100,
        false
      );

      const dependents: NonNullable<TaxIRReturnInputRaw['dependents']> = [];
      for (let i = 0; i < s.childCount; i += 1) {
        dependents.push({
          dep_ref: depRef(`dep_fam_${i + 1}`),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
          providedOwnHalfSupportInd: false,
        });
      }
      if (s.includeOtherDep) {
        dependents.push({
          dep_ref: depRef('dep_fam_odc'),
          relationshipCd: 'PARENT',
          ageTierTaxYearEnd: 'other',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
          providedOwnHalfSupportInd: false,
        });
      }

      // In lintClean mode, non-PAB tax-exempt interest > $11,950 avoids ERR_EIC_ELIGIBLE_UNSUPPORTED
      // without adding a dollar of AGI or regular tax, keeping ACTC Line 28 > 0 across all statuses.
      const interest1099: NonNullable<TaxIRReturnInputRaw['income']>['interest1099'] =
        lintClean && s.filingStatus !== 'MFS'
          ? [
              {
                payer_ref: payerRef('pay_fam_muni'),
                owner: 'TAXPAYER',
                box1InterestIncomeCents: ZERO_CENTS,
                box2EarlyWithdrawalPenaltyCents: ZERO_CENTS,
                box3UsSavingsBondsTreasuryCents: ZERO_CENTS,
                box4FedTaxWithheldCents: ZERO_CENTS,
                box6ForeignTaxPaidCents: ZERO_CENTS,
                box8TaxExemptInterestCents: cents(1_300_000),
                box9SpecifiedPrivateActivityBondInterestCents: ZERO_CENTS,
              },
            ]
          : [];

      const retirement1099R: NonNullable<TaxIRReturnInputRaw['income']>['retirement1099R'] = s.includeBackdoorIra
        ? [
            {
              f1099r_ref: f1099rRef('r_fam_tp_8606'),
              payer_ref: payerRef('pay_fam_ira_tp'),
              owner: 'TAXPAYER',
              box1GrossDistributionCents: cents(500_000),
              box2aTaxableAmountCents: cents(500_000),
              taxableAmountNotDeterminedInd: true,
              box4FedTaxWithheldCents: ZERO_CENTS,
              box7DistributionCodeTxt: '7',
              iraSepSimpleInd: true,
              isRolloverInd: false,
            },
            ...(isMfj
              ? [
                  {
                    f1099r_ref: f1099rRef('r_fam_sp_8606'),
                    payer_ref: payerRef('pay_fam_ira_sp'),
                    owner: 'SPOUSE' as const,
                    box1GrossDistributionCents: cents(500_000),
                    box2aTaxableAmountCents: cents(500_000),
                    taxableAmountNotDeterminedInd: true,
                    box4FedTaxWithheldCents: ZERO_CENTS,
                    box7DistributionCodeTxt: '7',
                    iraSepSimpleInd: true,
                    isRolloverInd: false,
                  },
                ]
              : []),
          ]
        : [];

      const form8606: TaxIRReturnInputRaw['form8606'] = s.includeBackdoorIra
        ? [
            {
              owner: 'TAXPAYER',
              age50OrOlderInd: isAgeBandAtLeast50(s.taxpayerAgeBand) === true,
              nondeductibleContributionsCents: cents(500_000),
              priorYearTotalBasisCents: ZERO_CENTS,
              yearEndTradSepSimpleIraValueCents: ZERO_CENTS,
              totalNonConversionDistributionsCents: ZERO_CENTS,
              totalRothConversionsCents: cents(500_000),
            },
            ...(isMfj
              ? [
                  {
                    owner: 'SPOUSE' as const,
                    age50OrOlderInd: isAgeBandAtLeast50(effectiveSpouseBand) === true,
                    nondeductibleContributionsCents: cents(500_000),
                    priorYearTotalBasisCents: ZERO_CENTS,
                    yearEndTradSepSimpleIraValueCents: ZERO_CENTS,
                    totalNonConversionDistributionsCents: ZERO_CENTS,
                    totalRothConversionsCents: cents(500_000),
                  },
                ]
              : []),
          ]
        : undefined;

      const esppDispositions: NonNullable<NonNullable<TaxIRReturnInputRaw['income']>['esppDispositions']> =
        s.includeSmallEspp
          ? [
              {
                espp_ref: esppRef('espp_fam_1'),
                employer_ref: employerRef('emp_fam_1'),
                payer_ref: payerRef('pay_fam_espp'),
                owner: 'TAXPAYER',
                securitySymbolOrDesc: 'FAMTECH',
                dateOptionGranted: '2022-03-01',
                dateOptionExercised: '2023-09-01',
                dateSold: '2025-04-15',
                grantDateFmvPerShareCents: cents(5_000),
                exerciseDateFmvPerShareCents: cents(5_500),
                exercisePricePerShareCents: cents(4_250),
                sharesSoldMicros: 5_000_000,
                proceedsCents: cents(26_000),
                receivedForm1099BInd: true,
                basisReportedToIrsInd: true,
                reported1099BCostBasisCents: cents(21_250),
                washSaleDisallowedCents: ZERO_CENTS,
                ordinaryIncomeIncludedInW2Box1Ind: false,
              },
            ]
          : [];

      const scheduleERentals: NonNullable<NonNullable<TaxIRReturnInputRaw['income']>['scheduleERentals']> =
        s.includeRentalLoss
          ? [
              {
                rental_ref: rentalRef('rent_fam_1'),
                owner: 'TAXPAYER',
                propertyType: 'SINGLE_FAMILY',
                fairRentalDays: 365,
                personalUseDays: 0,
                activeParticipationInd: true,
                realEstateProfessionalInd: false,
                rentsReceivedCents: cents(600_000),
                mortgageInterestPaidBanksCents: cents(700_000),
                repairsCents: cents(150_000),
                taxesCents: cents(100_000),
                newCurrentYearDepreciableAssetInd: false,
                priorYearUnallowedLossCents: ZERO_CENTS,
              },
            ]
          : [];

      const provenance: ProvenanceMap | undefined = includeProvenance
        ? {
            '/header/filingStatus': {
              source_doc_id: 'intake_unified_ty2025_family',
              box_ref: 'F1040.FilingStatus',
              confidence: 1,
              verification_status: 'user_confirmed',
            },
          }
        : undefined;

      const raw: TaxIRReturnInputRaw = {
        schemaVersion: SCHEMA_VERSION,
        taxYear: 2025,
        header: {
          filingStatus: s.filingStatus,
          taxpayerAgeBand: s.taxpayerAgeBand,
          ...(effectiveSpouseBand !== undefined ? { spouseAgeBand: effectiveSpouseBand } : {}),
          spouseItemizes: s.filingStatus === 'MFS' ? s.spouseItemizes : false,
          qualifyingChildrenCount: s.childCount,
          residesAbroadInd: false,
        },
        dependents,
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_fam_1'),
              employer_ref: employerRef('emp_fam_1'),
              owner: 'TAXPAYER',
              box1WagesCents: cents(s.w2WagesCents),
              box2FedTaxWithheldCents: cents(Math.floor((s.w2WagesCents * s.fedWithholdPct) / 100)),
              box3SsWagesCents: cents(s.w2WagesCents),
              box4SsTaxWithheldCents: box4SsCents,
              box5MedicareWagesCents: cents(s.w2WagesCents),
              box6MedicareTaxWithheldCents: box6MedicareCents,
              box12: [],
            },
          ],
          interest1099,
          dividends1099: [],
          retirement1099R,
          scheduleC: [],
          scheduleERentals,
          esppDispositions,
        },
        deductions: {
          method: s.filingStatus === 'MFS' && s.spouseItemizes ? 'ITEMIZED' : 'STANDARD',
          seniorDeduction: {
            hasValidSsnForSeniorDeduction: s.seniorValidId,
            spouseHasValidSsnForSeniorDeduction: s.seniorValidId,
          },
        },
        ...(s.includeExt4868
          ? {
              extension4868: {
                requestingExtensionInd: true,
                amountPaidWithExtensionCents: ZERO_CENTS,
              },
            }
          : {}),
        ...(s.includeForm8938
          ? {
              form8938: {
                assets: [
                  {
                    asset_ref: assetRef('ast_fam_1'),
                    owner: 'TAXPAYER',
                    assetClass: 'DEPOSIT_ACCOUNT',
                    institutionCountryCd: 'CA',
                    yearEndValueCents: cents(2_000_000),
                    maxValueCents: cents(3_000_000),
                  },
                ],
              },
            }
          : {}),
        ...(form8606 !== undefined ? { form8606 } : {}),
        scheduleB: {
          hasForeignAccounts: s.includeForm8938,
          hasForeignTrust: false,
        },
        ...(provenance !== undefined ? { provenance } : {}),
      };

      return TaxIRReturnInputSchema.parse(raw);
    });
}

/**
 * Unified cross-tier TY 2025 `fast-check` generator exercising all 5 filing statuses
 * simultaneously across Tier 0, Tier 1, ESPP (Form 3922), Tier 2, and Tier 3 slices.
 */
export function arbitraryUnifiedTy2025ReturnInput(
  options: UnifiedTy2025ArbitraryOptions = {}
): fc.Arbitrary<TaxIRReturnInput> {
  const statuses = options.filingStatuses ?? FILING_STATUSES;
  const includeProbes = options.includeBoundaryProbes ?? true;
  const lintClean = options.lintClean ?? false;
  const includeProvenance = options.includeProvenance ?? false;

  const mainRandomArb = buildUnifiedRandomReturnArb(statuses, lintClean, includeProvenance);
  const moderateFamilyArb = buildUnifiedModerateFamilyArb(statuses, lintClean, includeProvenance);
  const randomArb = fc.oneof(
    { weight: 6, arbitrary: mainRandomArb },
    { weight: 1, arbitrary: moderateFamilyArb }
  );

  if (!includeProbes || lintClean) {
    return randomArb;
  }

  const probeArb = arbitraryUnifiedTy2025BoundaryProbe({ filingStatuses: statuses });
  return fc.oneof({ weight: 3, arbitrary: randomArb }, { weight: 1, arbitrary: probeArb });
}

function assertAllNumbersSafeIntegers(value: unknown, path: string): void {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || Number.isNaN(value) || !Number.isSafeInteger(value)) {
      failUnified(`Non-safe-integer number at ${path}: ${String(value)}`);
    }
    return;
  }
  if (value === null || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertAllNumbersSafeIntegers(value[i], `${path}[${i}]`);
    }
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    assertAllNumbersSafeIntegers(v, `${path}.${k}`);
  }
}

function computeAmtBracketTaxRounded(amountDollars: number, filingStatus: FilingStatus): number {
  if (amountDollars <= 0) {
    return 0;
  }
  const split = filingStatus === 'MFS' ? 119_550 : 239_100;
  const at26 = Math.min(amountDollars, split);
  const at28 = Math.max(0, amountDollars - split);
  const num = BigInt(at26) * 2_600n + BigInt(at28) * 2_800n;
  return Number(roundRationalHalfUp(num, 10_000n));
}

function get1099RSlipTaxableCentsIndependent(slip: TaxIRReturnInput['income']['retirement1099R'][number]): Cents {
  if (slip.isRolloverInd) {
    return ZERO_CENTS;
  }
  if (slip.iraSepSimpleInd && slip.box7DistributionCodeTxt.trim().toUpperCase() === 'Q') {
    return ZERO_CENTS;
  }
  return slip.box2aTaxableAmountCents;
}

/**
 * Verifies Group A (structural integrity, DAG `lineId` uniqueness, zero NaN/Infinity,
 * `attachedForms` parity, fixed-point convergence) and Group B (complete Form 1040 +
 * Schedules 1/2/3/B/D/E + Form 4868 accounting conservation) against live `calculateReturn`.
 */
export function assertUnifiedTy2025AccountingConservation(
  input: TaxIRReturnInput,
  computed: ComputedFederalReturn
): void {
  if (computed.taxYear !== 2025) {
    failUnified(`Expected taxYear 2025, received ${computed.taxYear}`);
  }
  if (computed.filingStatus !== input.header.filingStatus) {
    failUnified(
      `Filing status mismatch: computed ${computed.filingStatus} !== input ${input.header.filingStatus}`
    );
  }

  // Group A: recursive safe-integer check (zero NaN/Infinity/non-integer floats)
  assertAllNumbersSafeIntegers(computed.forms, 'computed.forms');
  assertAllNumbersSafeIntegers(computed.auditTrace, 'computed.auditTrace');
  assertAllNumbersSafeIntegers(computed.stateHandoff, 'computed.stateHandoff');
  assertAllNumbersSafeIntegers(computed.excessSsDiagnostics, 'computed.excessSsDiagnostics');

  // Unique DAG auditTrace lineIds
  if (computed.auditTrace.length === 0) {
    failUnified('auditTrace must be non-empty');
  }
  const seenLineIds = new Set<string>();
  for (const entry of computed.auditTrace) {
    if (seenLineIds.has(entry.lineId)) {
      failUnified(`Duplicate auditTrace lineId detected: ${entry.lineId}`);
    }
    seenLineIds.add(entry.lineId);
  }

  const f1040 = computed.forms.f1040;
  const scheduleB = computed.forms.scheduleB;
  const schedule3 = computed.forms.schedule3;
  const schedule1 = requireForm(computed.forms.schedule1, 'schedule1');
  const schedule2 = requireForm(computed.forms.schedule2, 'schedule2');
  const scheduleA = requireForm(computed.forms.scheduleA, 'scheduleA');
  const schedule1APartV = requireForm(computed.forms.schedule1APartV, 'schedule1APartV');
  const pass3 = requireForm(computed.forms.pass3, 'pass3');
  const scheduleC = requireForm(computed.forms.scheduleC, 'scheduleC');
  const scheduleSE = requireForm(computed.forms.scheduleSE, 'scheduleSE');
  const form8995 = requireForm(computed.forms.form8995, 'form8995');
  const schedule8812 = requireForm(computed.forms.schedule8812, 'schedule8812');
  const form8889 = requireForm(computed.forms.form8889, 'form8889');
  const form1099R = requireForm(computed.forms.form1099R, 'form1099R');
  const form8949 = requireForm(computed.forms.form8949, 'form8949');
  const scheduleD = requireForm(computed.forms.scheduleD, 'scheduleD');
  const scheduleE = requireForm(computed.forms.scheduleE, 'scheduleE');
  const form8582 = requireForm(computed.forms.form8582, 'form8582');
  const form8959 = requireForm(computed.forms.form8959, 'form8959');
  const form8960 = requireForm(computed.forms.form8960, 'form8960');
  const form6251 = requireForm(computed.forms.form6251, 'form6251');
  const form4868 = requireForm(computed.forms.form4868, 'form4868');
  const form2555 = requireForm(computed.forms.form2555, 'form2555');
  const form1116 = requireForm(computed.forms.form1116, 'form1116');
  const form8938 = requireForm(computed.forms.form8938, 'form8938');
  const form8606 = requireForm(computed.forms.form8606, 'form8606');
  const espp = computed.forms.espp;

  // Fixed-point convergence
  if (!pass3.convergence.converged) {
    failUnified('pass3 fixed-point did not converge');
  }
  if (!scheduleSE.convergence.converged) {
    failUnified('scheduleSE fixed-point did not converge');
  }

  // Exact attachedForms parity (no duplicates, exact match to sub-form isAttached flags)
  const expectedAttached: FormId[] = ['F1040'];
  if (scheduleB.isAttached) expectedAttached.push('SCH_B');
  if (schedule3.isAttached) expectedAttached.push('SCH_3');
  if (schedule1.isAttached) expectedAttached.push('SCH_1');
  if (schedule1APartV.isAttached) expectedAttached.push('SCH_1A');
  if (schedule2.isAttached) expectedAttached.push('SCH_2');
  if (scheduleA.isAttached) expectedAttached.push('SCH_A');
  if (scheduleC.isAttached) expectedAttached.push('SCH_C');
  if (scheduleD.isAttached) expectedAttached.push('SCH_D');
  if (scheduleE.isAttached) expectedAttached.push('SCH_E');
  if (computed.forms.form4952?.isAttached) expectedAttached.push('F4952');
  if (scheduleSE.isAttached) expectedAttached.push('SCH_SE');
  if (schedule8812.isAttached) expectedAttached.push('SCH_8812');
  if (computed.forms.form8880?.isAttached) expectedAttached.push('F8880');
  if (computed.forms.scheduleEic?.isAttached) expectedAttached.push('SCH_EIC');
  if (form8949.isAttached) expectedAttached.push('F8949');
  if (form8995.isAttached) {
    expectedAttached.push(form8995.formUsed === 'F8995A' ? 'F8995A' : 'F8995');
  }
  if (form8889.isAttached) expectedAttached.push('F8889');
  if (form8582.isAttached) expectedAttached.push('F8582');
  if (form8959.isAttached) expectedAttached.push('F8959');
  if (form8960.isAttached) expectedAttached.push('F8960');
  if (form6251.isAttached) expectedAttached.push('F6251');
  if (form4868.isAttached) expectedAttached.push('F4868');
  if (form2555.isAttached) expectedAttached.push('F2555');
  if (form1116.isAttached) expectedAttached.push('F1116');
  if (form8938.isAttached) expectedAttached.push('F8938');
  if (form8606.isAttached) expectedAttached.push('F8606');

  const uniqueAttached = new Set(computed.attachedForms);
  if (uniqueAttached.size !== computed.attachedForms.length) {
    failUnified(`Duplicate FormId in attachedForms: ${computed.attachedForms.join(', ')}`);
  }
  if (
    computed.attachedForms.length !== expectedAttached.length ||
    !expectedAttached.every((id, i) => computed.attachedForms[i] === id)
  ) {
    failUnified(
      `attachedForms mismatch: actual=[${computed.attachedForms.join(',')}] expected=[${expectedAttached.join(',')}]`
    );
  }

  // State handoff parity
  if (computed.stateHandoff.federalAgiDollars !== f1040.line11AdjustedGrossIncome) {
    failUnified('stateHandoff.federalAgiDollars !== f1040.line11AdjustedGrossIncome');
  }
  if (computed.stateHandoff.federalTaxableIncomeDollars !== f1040.line15TaxableIncome) {
    failUnified('stateHandoff.federalTaxableIncomeDollars !== f1040.line15TaxableIncome');
  }

  // Group B: Lines 1a-3b (including box3UsSavingsBondsTreasuryCents on Line 2b!)
  const expected1a = roundCentsToDollars(sumCentsList(input.income.w2.map((w) => w.box1WagesCents)));
  const expected1z =
    f1040.line1aWages +
    (f1040.line1bHouseholdWages ?? 0) +
    (f1040.line1cTipIncome ?? 0) +
    (f1040.line1eDependentCareBenefits ?? 0) +
    (f1040.line1hOtherEarnedIncome ?? 0);
  if (f1040.line1aWages !== expected1a || f1040.line1zTotalWages !== expected1z) {
    failUnified(`Line 1a/1z wages mismatch: ${f1040.line1aWages}/${f1040.line1zTotalWages} vs ${expected1a}/${expected1z}`);
  }

  const expected2a = roundCentsToDollars(
    sumCentsList([
      ...input.income.interest1099.map((i) => i.box8TaxExemptInterestCents),
      ...input.income.dividends1099.map((d) => d.box12ExemptInterestDividendsCents),
    ])
  );
  if (f1040.line2aTaxExemptInterest !== expected2a) {
    failUnified(`Line 2a mismatch: ${f1040.line2aTaxExemptInterest} vs ${expected2a}`);
  }

  const expected2b = roundCentsToDollars(
    sumCentsList(
      input.income.interest1099.map((i) =>
        addCents(i.box1InterestIncomeCents, i.box3UsSavingsBondsTreasuryCents)
      )
    )
  );
  if (f1040.line2bTaxableInterest !== expected2b) {
    failUnified(`Line 2b mismatch (incl. Box 3 Treasury): ${f1040.line2bTaxableInterest} vs ${expected2b}`);
  }

  const expected3a = roundCentsToDollars(
    sumCentsList(input.income.dividends1099.map((d) => d.box1bQualifiedDividendsCents))
  );
  const expected3b = roundCentsToDollars(
    sumCentsList(input.income.dividends1099.map((d) => d.box1aOrdinaryDividendsCents))
  );
  if (f1040.line3aQualifiedDividends !== expected3a || f1040.line3bOrdinaryDividends !== expected3b) {
    failUnified('Line 3a/3b dividends mismatch');
  }
  if (f1040.line3aQualifiedDividends > f1040.line3bOrdinaryDividends) {
    failUnified('Line 3a qualified dividends exceed Line 3b ordinary dividends');
  }

  // Lines 4a-5b
  const line4a = f1040.line4aIraDistributions ?? 0;
  const line4b = f1040.line4bTaxableIraDistributions ?? 0;
  const line5a = f1040.line5aPensionsAnnuities ?? 0;
  const line5b = f1040.line5bTaxablePensionsAnnuities ?? 0;
  if (line4b > line4a) {
    failUnified(`Line 4b (${line4b}) exceeds Line 4a (${line4a})`);
  }
  if (line5b > line5a) {
    failUnified(`Line 5b (${line5b}) exceeds Line 5a (${line5a})`);
  }
  if (
    line5a !== form1099R.line5aPensionsAnnuitiesDollars ||
    line5b !== form1099R.line5bTaxablePensionsAnnuitiesDollars
  ) {
    failUnified('Line 5a/5b mismatch with form1099R');
  }

  // Line 7a Capital Gain / Loss
  if (scheduleD.isAttached) {
    const lossCap = input.header.filingStatus === 'MFS' ? -1_500 : -3_000;
    if (f1040.line7aCapitalGainDistributions !== scheduleD.form1040Line7aCapitalGainOrLossDollars) {
      failUnified('Line 7a mismatch with Schedule D');
    }
    if (f1040.line7aCapitalGainDistributions < lossCap) {
      failUnified(`Line 7a (${f1040.line7aCapitalGainDistributions}) below statutory loss cap (${lossCap})`);
    }
  } else {
    const expected7a = roundCentsToDollars(
      sumCentsList(input.income.dividends1099.map((d) => d.box2aTotalCapitalGainDistributionsCents))
    );
    if (f1040.line7aCapitalGainDistributions !== expected7a) {
      failUnified(`Line 7a non-SchD mismatch: ${f1040.line7aCapitalGainDistributions} vs ${expected7a}`);
    }
  }

  // Schedule 1 Part I & Line 8
  if (schedule1.line3BusinessIncomeOrLossDollars !== scheduleC.totalNetProfitOrLossDollars) {
    failUnified('Schedule 1 Line 3 !== Schedule C net profit/loss');
  }
  if (
    (schedule1.line5RentalRealEstateRoyaltiesDollars ?? 0) !==
    form8582.netScheduleEToSchedule1Line5Dollars
  ) {
    failUnified('Schedule 1 Line 5 !== Form 8582 net Schedule E');
  }
  if (
    (schedule1.line8dForeignEarnedIncomeExclusionDollars ?? 0) !==
      form2555.schedule1Line8dExclusionDollars ||
    (schedule1.line8dForeignEarnedIncomeExclusionDollars ?? 0) > 0
  ) {
    failUnified('Schedule 1 Line 8d mismatch or positive');
  }
  if (schedule1.line8fTaxableHsaDistributionsDollars !== form8889.taxableDistributionsDollars) {
    failUnified('Schedule 1 Line 8f !== Form 8889 taxable distributions');
  }
  const expectedLine8k = espp?.schedule1Line8kStockOptionsDollars ?? 0;
  if ((schedule1.line8kStockOptionsDollars ?? 0) !== expectedLine8k) {
    failUnified(`Schedule 1 Line 8k mismatch: ${schedule1.line8kStockOptionsDollars ?? 0} vs ${expectedLine8k}`);
  }
  if (expectedLine8k === 0 && schedule1.line8kStockOptionsDollars !== undefined) {
    failUnified('Schedule 1 Line 8k must be omitted when 0');
  }
  const expectedSch1Line10 =
    (schedule1.line1TaxableRefundsDollars ?? 0) +
    schedule1.line3BusinessIncomeOrLossDollars +
    (schedule1.line4OtherGainsOrLossesDollars ?? 0) +
    (schedule1.line5RentalRealEstateRoyaltiesDollars ?? 0) +
    (schedule1.line7UnemploymentCompensationDollars ?? 0) +
    (schedule1.line8bGamblingIncomeDollars ?? 0) +
    (schedule1.line8dForeignEarnedIncomeExclusionDollars ?? 0) +
    schedule1.line8fTaxableHsaDistributionsDollars +
    (schedule1.line8kStockOptionsDollars ?? 0) +
    (schedule1.line8pExcessBusinessLossDollars ?? 0) +
    (schedule1.line8zOtherIncomeDollars ?? 0);
  if (
    schedule1.line10TotalAdditionalIncomeDollars !== expectedSch1Line10 ||
    (f1040.line8AdditionalIncome ?? 0) !== expectedSch1Line10
  ) {
    failUnified('Schedule 1 Line 10 / Form 1040 Line 8 conservation mismatch');
  }

  // Line 9 Total Income
  const expectedLine9 =
    f1040.line1zTotalWages +
    f1040.line2bTaxableInterest +
    f1040.line3bOrdinaryDividends +
    line4b +
    line5b +
    (f1040.line6bTaxableSocialSecurity ?? 0) +
    f1040.line7aCapitalGainDistributions +
    (f1040.line8AdditionalIncome ?? 0);
  if (f1040.line9TotalIncome !== expectedLine9) {
    failUnified(`Line 9 mismatch: ${f1040.line9TotalIncome} vs ${expectedLine9}`);
  }

  // Schedule 1 Part II & Lines 10-11
  const expectedPenalty = roundCentsToDollars(
    sumCentsList(input.income.interest1099.map((i) => i.box2EarlyWithdrawalPenaltyCents))
  );
  if (
    schedule1.line13HsaDeductionDollars !== form8889.deductibleHsaContributionDollars ||
    schedule1.line15DeductiblePartOfSeTaxDollars !== scheduleSE.halfSeDeductionDollars ||
    schedule1.line16SepSimpleQualifiedPlansDollars !== scheduleSE.sepContributionDeductionDollars ||
    schedule1.line17SelfEmployedHealthInsuranceDollars !==
      scheduleSE.seHealthInsuranceDeductionDollars ||
    schedule1.line18EarlyWithdrawalPenaltyDollars !== expectedPenalty ||
    (schedule1.line24jForeignHousingDeductionDollars ?? 0) !==
      form2555.schedule1Line24jHousingDeductionDollars
  ) {
    failUnified('Schedule 1 Part II line component mismatch');
  }
  const expectedSch1Line26 =
    (schedule1.line11EducatorExpensesDollars ?? 0) +
    schedule1.line13HsaDeductionDollars +
    schedule1.line15DeductiblePartOfSeTaxDollars +
    schedule1.line16SepSimpleQualifiedPlansDollars +
    schedule1.line17SelfEmployedHealthInsuranceDollars +
    schedule1.line18EarlyWithdrawalPenaltyDollars +
    (schedule1.line20IraDeductionDollars ?? 0) +
    (schedule1.line21StudentLoanInterestDollars ?? 0) +
    (schedule1.line24jForeignHousingDeductionDollars ?? 0);
  if (
    schedule1.line26TotalAdjustmentsDollars !== expectedSch1Line26 ||
    f1040.line10AdjustmentsToIncome !== expectedSch1Line26
  ) {
    failUnified('Schedule 1 Line 26 / Form 1040 Line 10 mismatch');
  }
  if (
    f1040.line11AdjustedGrossIncome !==
    f1040.line9TotalIncome - f1040.line10AdjustmentsToIncome
  ) {
    failUnified('Line 11 AGI !== Line 9 - Line 10');
  }

  // Deductions & Lines 12e-15 (TY 2025 OBBBA rules)
  if (f1040.line12fNonItemizerCharitableDeduction !== 0) {
    failUnified('TY 2025 Line 12f non-itemizer charity must be 0');
  }
  if (scheduleA.sec68ReductionDollars !== 0 || scheduleA.charitableFloorDollars !== 0) {
    failUnified('TY 2025 Schedule A sec68 and charitable floor must be 0');
  }
  const line13a = f1040.line13aSchedule1APartV ?? 0;
  const line13b = f1040.line13bQbiDeduction ?? 0;
  if (line13a !== schedule1APartV.allowableSeniorDeductionDollars) {
    failUnified('Line 13a !== Schedule 1-A Part V allowable senior deduction');
  }
  if (input.header.filingStatus === 'MFS' && line13a !== 0) {
    failUnified('MFS Senior Deduction must be 0');
  }
  if (line13b !== form8995.qbiDeductionDollars) {
    failUnified('Line 13b !== Form 8995 QBI deduction');
  }
  const expectedLine14 =
    f1040.line12eStandardDeduction + f1040.line12fNonItemizerCharitableDeduction + line13a + line13b;
  if (f1040.line14TotalDeductions !== expectedLine14) {
    failUnified(`Line 14 mismatch: ${f1040.line14TotalDeductions} vs ${expectedLine14}`);
  }
  const expectedLine15 = Math.max(0, f1040.line11AdjustedGrossIncome - f1040.line14TotalDeductions);
  if (f1040.line15TaxableIncome !== expectedLine15) {
    failUnified(`Line 15 TI mismatch: ${f1040.line15TaxableIncome} vs ${expectedLine15}`);
  }
  if (
    f1040.line12eDeductionMethod !== pass3.selectedMethod ||
    scheduleA.isAttached !== (pass3.selectedMethod === 'ITEMIZED')
  ) {
    failUnified('Deduction method parity mismatch');
  }
  if (input.header.filingStatus === 'MFS' && input.header.spouseItemizes) {
    if (pass3.standardDeductionDollars !== 0 || f1040.line12eDeductionMethod !== 'ITEMIZED') {
      failUnified('MFS spouseItemizes must zero standard deduction and select ITEMIZED');
    }
  }

  // Tax Computation Method & Lines 16-24
  if (f1040.line16Tax < 0) {
    failUnified(`Line 16 tax negative: ${f1040.line16Tax}`);
  }
  if (
    (f1040.taxComputationMethod !== 'FEITW' || f1040.line15TaxableIncome >= 50) &&
    f1040.line16Tax > f1040.line15TaxableIncome
  ) {
    failUnified(`Line 16 tax (${f1040.line16Tax}) exceeds Line 15 TI (${f1040.line15TaxableIncome})`);
  }

  const qdcgtwCapGain = scheduleD.isAttached
    ? Math.min(
        Math.max(0, scheduleD.netLongTermGainOrLossDollars),
        Math.max(0, scheduleD.combinedNetGainOrLossDollars)
      )
    : Math.max(0, f1040.line7aCapitalGainDistributions);
  const expectedMethod =
    form2555.isAttached &&
    form2555.totalNetExcludedForMagiAndFeitwDollars > 0 &&
    f1040.line15TaxableIncome > 0
      ? 'FEITW'
      : f1040.line15TaxableIncome > 0 && scheduleD.requiresScheduleDTaxWorksheet
        ? 'SCHEDULE_D_TAX_WORKSHEET'
        : f1040.line15TaxableIncome > 0 &&
            (f1040.line3aQualifiedDividends > 0 || qdcgtwCapGain > 0)
          ? 'QDCGTW'
          : f1040.line15TaxableIncome < 100_000
            ? 'TAX_TABLE'
            : 'TAX_COMPUTATION_WORKSHEET';
  if (f1040.taxComputationMethod !== expectedMethod) {
    failUnified(`taxComputationMethod mismatch: ${f1040.taxComputationMethod} vs ${expectedMethod}`);
  }

  const line17 = f1040.line17Schedule2PartITax ?? 0;
  const line19 = f1040.line19ChildTaxCredit ?? 0;
  const line20 = f1040.line20Schedule3NonrefundableCredits ?? 0;
  const line21 = f1040.line21TotalCredits ?? 0;
  const line23 = f1040.line23OtherTaxes ?? 0;

  if (
    schedule2.line1AmtTaxDollars !== form6251.amtTaxLine11Dollars ||
    schedule2.line3PartITotalDollars !==
      schedule2.line1AmtTaxDollars + (schedule2.line1aExcessAptcRepaymentDollars ?? 0) ||
    line17 !== schedule2.line3PartITotalDollars
  ) {
    failUnified('Schedule 2 Part I / Line 17 AMT + APTC mismatch');
  }
  if (f1040.line18TaxPlusSchedule2 !== f1040.line16Tax + line17) {
    failUnified('Line 18 !== Line 16 + Line 17');
  }
  if (line19 !== schedule8812.nonrefundableCreditLine19Dollars) {
    failUnified('Line 19 !== Schedule 8812 Line 19');
  }
  if (
    (schedule3.line1ForeignTaxCreditDollars ?? 0) !==
      form1116.schedule3Line1ForeignTaxCreditDollars ||
    (schedule3.line8TotalNonrefundableCreditsDollars ?? 0) !==
      (schedule3.line1ForeignTaxCreditDollars ?? 0) +
        (schedule3.line2ChildDependentCareCreditDollars ?? 0) +
        (schedule3.line3EducationCreditsDollars ?? 0) +
        (schedule3.line4SaversCreditDollars ?? 0) +
        (schedule3.line6bMinimumTaxCreditDollars ?? 0) ||
    line20 !== (schedule3.line8TotalNonrefundableCreditsDollars ?? 0)
  ) {
    failUnified('Schedule 3 Part I / Line 20 nonrefundable credits mismatch');
  }
  if (line21 !== line19 + line20) {
    failUnified('Line 21 !== Line 19 + Line 20');
  }
  if (f1040.line22TaxAfterCredits !== Math.max(0, f1040.line18TaxPlusSchedule2 - line21)) {
    failUnified('Line 22 !== max(0, Line 18 - Line 21)');
  }
  if (
    schedule2.line4SelfEmploymentTaxDollars !== scheduleSE.totalSelfEmploymentTaxDollars ||
    (schedule2.line11AdditionalMedicareTaxDollars ?? 0) !==
      form8959.totalAdditionalMedicareTaxLine18Dollars ||
    (schedule2.line12NetInvestmentIncomeTaxDollars ?? 0) !==
      form8960.netInvestmentIncomeTaxLine17Dollars ||
    (schedule2.line17cHsaAdditionalTaxDollars ?? 0) !== form8889.additionalTaxLine17bDollars
  ) {
    failUnified('Schedule 2 Part II line component mismatch');
  }
  const expectedSch2Line21 =
    schedule2.line4SelfEmploymentTaxDollars +
    (schedule2.line8AdditionalTaxPlansDollars ?? 0) +
    (schedule2.line11AdditionalMedicareTaxDollars ?? 0) +
    (schedule2.line12NetInvestmentIncomeTaxDollars ?? 0) +
    (schedule2.line17cHsaAdditionalTaxDollars ?? 0);
  if (schedule2.line21TotalOtherTaxesDollars !== expectedSch2Line21 || line23 !== expectedSch2Line21) {
    failUnified('Schedule 2 Line 21 / Line 23 mismatch');
  }
  if (f1040.line24TotalTax !== f1040.line22TaxAfterCredits + line23) {
    failUnified('Line 24 !== Line 22 + Line 23');
  }

  // Payments, Refund, Amount Owed & Form 4868 (Lines 25a-37)
  const expected25a = roundCentsToDollars(
    sumCentsList(input.income.w2.map((w) => w.box2FedTaxWithheldCents))
  );
  const expected25b = roundCentsToDollars(
    sumCentsList([
      ...input.income.interest1099.map((i) => i.box4FedTaxWithheldCents),
      ...input.income.dividends1099.map((d) => d.box4FedTaxWithheldCents),
      ...input.income.retirement1099R.map((r) => r.box4FedTaxWithheldCents),
      ...input.income.ssa1099.map((s) => s.box6FedTaxWithheldCents),
      ...input.income.form1099G.map((g) => g.box4FedTaxWithheldCents),
      ...input.income.gamblingW2G.map((g) => g.box4FedTaxWithheldCents),
    ])
  );
  const expected25c =
    roundCentsToDollars(input.payments.otherFederalWithholdingCents) +
    form8959.excessBox6MedicareWithholdingCreditLine24Dollars;
  if (
    f1040.line25aWithheldW2 !== expected25a ||
    f1040.line25bWithheld1099 !== expected25b ||
    f1040.line25cWithheldOther !== expected25c ||
    f1040.line25dTotalWithheld !== expected25a + expected25b + expected25c
  ) {
    failUnified('Lines 25a-25d withholding conservation mismatch');
  }
  const expected26 = roundCentsToDollars(
    addCents(
      input.payments.estimatedTaxPaymentsCents,
      input.payments.appliedPriorYearOverpaymentCents
    )
  );
  if (f1040.line26EstimatedTaxPayments !== expected26) {
    failUnified('Line 26 estimated tax payments mismatch');
  }
  const expectedSch3Line10 = roundCentsToDollars(
    input.payments.extensionPaymentCents > 0
      ? input.payments.extensionPaymentCents
      : (input.extension4868?.amountPaidWithExtensionCents ?? ZERO_CENTS)
  );
  if (schedule3.line10ExtensionPaymentDollars !== expectedSch3Line10) {
    failUnified('Schedule 3 Line 10 extension payment mismatch');
  }
  if (
    schedule3.line15TotalOtherPaymentsDollars !==
    (schedule3.line9NetPremiumTaxCreditDollars ?? 0) +
      schedule3.line10ExtensionPaymentDollars +
      schedule3.line11ExcessSocialSecurityWithheldDollars
  ) {
    failUnified('Schedule 3 Line 15 !== Line 9 + Line 10 + Line 11');
  }
  const line27 = f1040.line27EarnedIncomeCredit ?? 0;
  const line28 = f1040.line28AdditionalChildTaxCredit ?? 0;
  const line29 = f1040.line29AmericanOpportunityCredit ?? 0;
  if (line28 !== schedule8812.additionalChildTaxCreditLine28Dollars) {
    failUnified('Line 28 ACTC mismatch');
  }
  if (
    f1040.line31Schedule3Line15Payments !== schedule3.line15TotalOtherPaymentsDollars ||
    f1040.line32TotalOtherPayments !== line27 + line28 + line29 + f1040.line31Schedule3Line15Payments ||
    f1040.line33TotalPayments !==
      f1040.line25dTotalWithheld + f1040.line26EstimatedTaxPayments + f1040.line32TotalOtherPayments
  ) {
    failUnified('Lines 31-33 total payments conservation mismatch');
  }
  const expected34 = Math.max(0, f1040.line33TotalPayments - f1040.line24TotalTax);
  const expected37 = Math.max(0, f1040.line24TotalTax - f1040.line33TotalPayments);
  if (
    f1040.line34Overpaid !== expected34 ||
    f1040.line35aRefunded !== expected34 ||
    f1040.line37AmountYouOwe !== expected37 ||
    (f1040.line34Overpaid > 0 && f1040.line37AmountYouOwe > 0)
  ) {
    failUnified('Lines 34/35a/37 refund/owed conservation mismatch');
  }

  if (form4868.isAttached) {
    const expected4868Tax =
      input.extension4868?.estimatedTotalTaxLiabilityCents !== undefined
        ? roundCentsToDollars(input.extension4868.estimatedTotalTaxLiabilityCents)
        : f1040.line24TotalTax;
    const expected4868Pay =
      f1040.line25dTotalWithheld +
      f1040.line26EstimatedTaxPayments +
      line27 +
      line28 +
      schedule3.line11ExcessSocialSecurityWithheldDollars;
    if (
      form4868.estimatedTotalTaxDollars !== expected4868Tax ||
      form4868.totalPaymentsDollars !== expected4868Pay ||
      form4868.balanceDueDollars !== Math.max(0, expected4868Tax - expected4868Pay)
    ) {
      failUnified('Form 4868 balance due conservation mismatch');
    }
  }
}

/**
 * Verifies Group C (ESPP / IRC § 423 / Form 3922 cross-form invariants):
 * holding-period cutoffs, qualifying/disqualifying ordinary income exact formulas & bounds,
 * exact cents basis step-up (zero double-taxation), W-2 vs Schedule 1 Line 8k routing, and
 * Form 8959 Medicare exemption.
 */
export function assertUnifiedTy2025EsppInvariants(
  input: TaxIRReturnInput,
  computed: ComputedFederalReturn
): void {
  const espp = computed.forms.espp;
  const schedule1 = requireForm(computed.forms.schedule1, 'schedule1');
  const form8959 = requireForm(computed.forms.form8959, 'form8959');

  // Form 8959 W-2 Medicare wages MUST strictly exclude ESPP Schedule 1 Line 8k
  const expectedW2MedWages = roundCentsToDollars(
    sumCentsList(input.income.w2.map((w) => w.box5MedicareWagesCents))
  );
  if (form8959.w2MedicareWagesDollars !== expectedW2MedWages) {
    failUnified(
      `Form 8959 W-2 Medicare wages (${form8959.w2MedicareWagesDollars}) !== W-2 Box 5 sum (${expectedW2MedWages})`
    );
  }

  if (input.income.esppDispositions.length === 0) {
    if (espp !== undefined) {
      failUnified('computed.forms.espp must be undefined when esppDispositions is empty');
    }
    return;
  }

  if (espp === undefined || !espp.isAttached) {
    failUnified('computed.forms.espp must be attached when esppDispositions is non-empty');
  }
  if (espp.dispositions.length !== input.income.esppDispositions.length) {
    failUnified('ESPP computed disposition count mismatch');
  }

  const byRef = new Map(espp.dispositions.map((lot) => [lot.espp_ref, lot]));
  let totalLine8kCents = 0n;

  for (const disp of input.income.esppDispositions) {
    const lot = byRef.get(disp.espp_ref);
    if (lot === undefined) {
      failUnified(`Missing computed ESPP lot for ${disp.espp_ref}`);
    }

    const transferDate = disp.dateLegalTitleTransferred ?? disp.dateOptionExercised;
    const isQualifying =
      disp.dateSold > addCalendarYearsIsoIndependent(disp.dateOptionGranted, 2) &&
      disp.dateSold > addCalendarYearsIsoIndependent(transferDate, 1);
    const expectedType = isQualifying ? 'QUALIFYING' : 'DISQUALIFYING';
    if (lot.dispositionType !== expectedType) {
      failUnified(`ESPP ${disp.espp_ref}: type ${lot.dispositionType} !== ${expectedType}`);
    }

    const expectedTerm =
      isQualifying || disp.dateSold > addCalendarYearsIsoIndependent(disp.dateOptionExercised, 1)
        ? 'LONG_TERM'
        : 'SHORT_TERM';
    if (lot.term !== expectedTerm) {
      failUnified(`ESPP ${disp.espp_ref}: term ${lot.term} !== ${expectedTerm}`);
    }

    const expectedPurchaseCost = multiplyPerShareCentsByMicroSharesIndependent(
      disp.exercisePricePerShareCents,
      disp.sharesSoldMicros
    );
    if (lot.purchaseCostCents !== expectedPurchaseCost) {
      failUnified(`ESPP ${disp.espp_ref}: purchaseCostCents mismatch`);
    }

    let expectedOrdIncome: Cents;
    if (isQualifying) {
      const grantOptionPrice =
        disp.box8GrantDateExercisePricePerShareCents ?? disp.exercisePricePerShareCents;
      const grantDiscountPerShare = maxCents(
        ZERO_CENTS,
        subCents(disp.grantDateFmvPerShareCents, grantOptionPrice)
      );
      const grantDiscountTotal = multiplyPerShareCentsByMicroSharesIndependent(
        grantDiscountPerShare,
        disp.sharesSoldMicros
      );
      const actualGain = maxCents(ZERO_CENTS, subCents(disp.proceedsCents, expectedPurchaseCost));
      expectedOrdIncome = minCents(actualGain, grantDiscountTotal);
    } else {
      const exSpreadPerShare = maxCents(
        ZERO_CENTS,
        subCents(disp.exerciseDateFmvPerShareCents, disp.exercisePricePerShareCents)
      );
      expectedOrdIncome = multiplyPerShareCentsByMicroSharesIndependent(
        exSpreadPerShare,
        disp.sharesSoldMicros
      );
    }

    if (lot.ordinaryIncomeCents < 0 || lot.ordinaryIncomeCents !== expectedOrdIncome) {
      failUnified(
        `ESPP ${disp.espp_ref}: ordinaryIncomeCents ${lot.ordinaryIncomeCents} !== ${expectedOrdIncome}`
      );
    }

    // Exact basis step-up & zero double-taxation conservation in cents
    const expectedAdjustedBasis = expectedPurchaseCost + lot.ordinaryIncomeCents;
    if (lot.adjustedBasisCents !== expectedAdjustedBasis) {
      failUnified(`ESPP ${disp.espp_ref}: adjustedBasisCents !== purchaseCost + ordinaryIncome`);
    }
    const expectedCapGain =
      disp.proceedsCents - lot.adjustedBasisCents + disp.washSaleDisallowedCents;
    if (lot.capitalGainOrLossCents !== expectedCapGain) {
      failUnified(`ESPP ${disp.espp_ref}: capitalGainOrLossCents mismatch`);
    }
    const totalRecognized = lot.ordinaryIncomeCents + lot.capitalGainOrLossCents;
    const totalEconomic =
      disp.proceedsCents - expectedPurchaseCost + disp.washSaleDisallowedCents;
    if (totalRecognized !== totalEconomic) {
      failUnified(
        `ESPP ${disp.espp_ref}: double-taxation conservation failed (${totalRecognized} !== ${totalEconomic})`
      );
    }

    // W-2 vs Schedule 1 Line 8k split
    if (lot.w2ReportedOrdinaryIncomeCents + lot.schedule1Line8kAdditionCents !== lot.ordinaryIncomeCents) {
      failUnified(`ESPP ${disp.espp_ref}: W-2 + Line 8k split !== ordinaryIncomeCents`);
    }
    if (disp.ordinaryIncomeIncludedInW2Box1Ind && lot.schedule1Line8kAdditionCents !== 0) {
      failUnified(`ESPP ${disp.espp_ref}: W-2 included lot leaked into Line 8k`);
    }
    if (!disp.ordinaryIncomeIncludedInW2Box1Ind && lot.w2ReportedOrdinaryIncomeCents !== 0) {
      failUnified(`ESPP ${disp.espp_ref}: non-W-2 lot misrouted to W-2 reported`);
    }
    totalLine8kCents += BigInt(lot.schedule1Line8kAdditionCents);
  }

  const expectedTotalLine8kDollars = roundCentsToDollars(centsFromBigInt(totalLine8kCents));
  if (
    espp.schedule1Line8kStockOptionsDollars !== expectedTotalLine8kDollars ||
    (schedule1.line8kStockOptionsDollars ?? 0) !== expectedTotalLine8kDollars
  ) {
    failUnified('Aggregate ESPP Line 8k mismatch with Schedule 1');
  }
}

/**
 * Verifies Group D (all 6 Phase 1 M1+M2 cross-form invariants + Tier 2/3 statutory bounds):
 * 1. Form 1116 regular FTC `<= f1040.line16Tax` (excl. AMT) & never offsets Sch 2 Part II
 * 2. Form 6251 Line 8 AMTFTC, Line 9 TMT, Line 10 regular tax minus FTC, Line 11 AMT
 * 3. Form 6251 + Form 2555 AMT FEITW stacking & Part III ceiling + TY 2025 Senior AMTI add-back
 * 4. Form 1099-R + Form 8606 per-owner reconciliation & MFJ spouse isolation & basis conservation
 * 5. Schedule A Line 9 IRC § 163(d) NII cap & Form 8960 Line 9a (`$0` on Standard Deduction) & exact NII
 * 6. Form 8582 TY 2025 MAGI (F8606 + Line 8k + excl. half-SE + F2555) & Form 8960 Line 13 MAGI (Line 42 - allocable Line 44)
 */
export function assertUnifiedTy2025Phase1Invariants(
  input: TaxIRReturnInput,
  computed: ComputedFederalReturn
): void {
  const f1040 = computed.forms.f1040;
  const schedule3 = computed.forms.schedule3;
  const schedule1 = requireForm(computed.forms.schedule1, 'schedule1');
  const schedule2 = requireForm(computed.forms.schedule2, 'schedule2');
  const scheduleA = requireForm(computed.forms.scheduleA, 'scheduleA');
  const scheduleE = requireForm(computed.forms.scheduleE, 'scheduleE');
  const scheduleSE = requireForm(computed.forms.scheduleSE, 'scheduleSE');
  const schedule8812 = requireForm(computed.forms.schedule8812, 'schedule8812');
  const form8582 = requireForm(computed.forms.form8582, 'form8582');
  const form8959 = requireForm(computed.forms.form8959, 'form8959');
  const form8960 = requireForm(computed.forms.form8960, 'form8960');
  const form6251 = requireForm(computed.forms.form6251, 'form6251');
  const form2555 = requireForm(computed.forms.form2555, 'form2555');
  const form1116 = requireForm(computed.forms.form1116, 'form1116');
  const form8938 = requireForm(computed.forms.form8938, 'form8938');
  const form8606 = requireForm(computed.forms.form8606, 'form8606');

  // 1. P1.1: Form 1116 regular FTC <= f1040.line16Tax (excluding AMT) & never offsets Sch 2 Part II
  if (
    form1116.schedule3Line1ForeignTaxCreditDollars < 0 ||
    form1116.schedule3Line1ForeignTaxCreditDollars > f1040.line16Tax
  ) {
    failUnified(
      `Form 1116 FTC (${form1116.schedule3Line1ForeignTaxCreditDollars}) exceeds Line 16 regular tax (${f1040.line16Tax})`
    );
  }
  if (form1116.totalExcessCreditCarryforwardOutDollars < 0) {
    failUnified('Form 1116 carryforward negative');
  }
  if (f1040.line24TotalTax < schedule2.line21TotalOtherTaxesDollars) {
    failUnified('Nonrefundable credits offset Schedule 2 Part II other taxes');
  }

  // 2. P1.1/P1.3: Form 6251 Line 8 AMTFTC, Line 9 TMT, Line 10, Line 11 AMT
  const amtFtcLine8 = form6251.amtForeignTaxCreditLine8Dollars ?? 0;
  if (amtFtcLine8 < 0 || form6251.tentativeMinimumTaxDollars < 0) {
    failUnified('Form 6251 AMTFTC or TMT negative');
  }
  if (form6251.allowableExemptionDollars !== form6251.exemptionBeforePhaseoutDollars - form6251.exemptionPhaseoutReductionDollars) {
    failUnified('Form 6251 allowable exemption !== beforePhaseout - reduction');
  }
  if (
    form6251.amtTaxableExcessDollars !==
    Math.max(0, form6251.amtiDollars - form6251.allowableExemptionDollars)
  ) {
    failUnified('Form 6251 Line 6 taxable excess mismatch');
  }
  const expectedLine10 = Math.max(
    0,
    f1040.line16Tax - (schedule3.line1ForeignTaxCreditDollars ?? 0)
  );
  if (form6251.regularTaxForAmtComparisonDollars !== expectedLine10) {
    failUnified(
      `Form 6251 Line 10 (${form6251.regularTaxForAmtComparisonDollars}) !== max(0, Line 16 - FTC) (${expectedLine10})`
    );
  }
  if (
    form6251.amtTaxLine11Dollars !==
    Math.max(0, form6251.tentativeMinimumTaxDollars - form6251.regularTaxForAmtComparisonDollars)
  ) {
    failUnified('Form 6251 Line 11 AMT !== max(0, TMT - Line 10)');
  }

  const line7Trace = computed.auditTrace.find((t) => t.lineId === 'f6251.line7');
  const line7Dollars =
    line7Trace !== undefined
      ? line7Trace.outputDollars
      : form6251.tentativeMinimumTaxDollars + amtFtcLine8;

  if (form6251.isAttached) {
    if (line7Trace === undefined) {
      failUnified('Attached Form 6251 missing f6251.line7 auditTrace entry');
    }
    if (amtFtcLine8 > line7Trace.outputDollars) {
      failUnified(`Form 6251 Line 8 AMTFTC (${amtFtcLine8}) > Line 7 (${line7Trace.outputDollars})`);
    }
    if (form6251.tentativeMinimumTaxDollars !== Math.max(0, line7Trace.outputDollars - amtFtcLine8)) {
      failUnified('Form 6251 Line 9 TMT !== max(0, Line 7 - Line 8)');
    }
  }

  // Exact § 904(j) AMTFTC + non-§ 904(j) AMTFTC mathematical upper & guaranteed lower bounds
  if (form1116.usedSec904jDirectCreditBypass) {
    const expectedSec904jAmtFtc = Math.min(
      line7Dollars,
      form1116.schedule3Line1ForeignTaxCreditDollars
    );
    if (amtFtcLine8 !== expectedSec904jAmtFtc) {
      failUnified(
        `Form 6251 § 904(j) AMTFTC (${amtFtcLine8}) !== min(Line 7, FTC) (${expectedSec904jAmtFtc})`
      );
    }
  } else if (form1116.isAttached && !form1116.deductionInsteadOfCreditApplied) {
    const totalAvailableForeignTaxes = form1116.baskets.reduce(
      (acc, b) => acc + b.creditableCurrentTaxesDollars + b.priorCarryoverAvailableDollars,
      0
    );
    if (amtFtcLine8 > Math.min(line7Dollars, totalAvailableForeignTaxes)) {
      failUnified(
        `Form 6251 Line 8 AMTFTC (${amtFtcLine8}) exceeds min(Line 7, available foreign taxes) (${Math.min(line7Dollars, totalAvailableForeignTaxes)})`
      );
    }
    const explicitBaskets = input.form1116?.baskets ?? [];
    const uniqueExplicitCategories = new Set(explicitBaskets.map((b) => b.incomeCategoryCd));
    if (
      line7Dollars > 0 &&
      form6251.amtiDollars > 0 &&
      explicitBaskets.length > 0 &&
      uniqueExplicitCategories.size === explicitBaskets.length
    ) {
      // AMT Form 1116 Line 3a apportionable deductions (TY 2025: 0 on standard; Line 12e - SALT on itemized)
      const amtApportionable3a =
        f1040.line12eDeductionMethod === 'STANDARD'
          ? 0
          : Math.max(0, f1040.line12eStandardDeduction - scheduleA.deductibleSaltDollars);
      let sumGuaranteedBasketCredits = 0;
      for (const basket of explicitBaskets) {
        const regBasket = form1116.baskets.find(
          (b) => b.incomeCategoryCd === basket.incomeCategoryCd
        );
        if (regBasket === undefined) {
          continue;
        }
        const availableTaxes =
          regBasket.creditableCurrentTaxesDollars + regBasket.priorCarryoverAvailableDollars;
        if (availableTaxes <= 0) {
          continue;
        }
        const nonSanctioned = basket.items.filter(
          (item) =>
            !item.isSanctionedSec901jCountryInd &&
            !SEC901J_SANCTIONED_COUNTRIES.has(item.foreignCountryCd.trim().toUpperCase())
        );
        const rawGrossDollars = roundCentsToDollars(
          sumCentsList(nonSanctioned.map((item) => item.grossForeignIncomeCents))
        );
        const rawQdLtcgDollars = Math.min(
          rawGrossDollars,
          roundCentsToDollars(
            sumCentsList(
              nonSanctioned.map((item) =>
                minCents(
                  item.grossForeignQualifiedDividendsAndLtcgCents,
                  item.grossForeignIncomeCents
                )
              )
            )
          )
        );
        const rawOrdinaryDollars = Math.max(0, rawGrossDollars - rawQdLtcgDollars);
        const definitelyRelatedDollars = roundCentsToDollars(
          sumCentsList(nonSanctioned.map((item) => item.definitelyRelatedDeductionsCents))
        );
        // Under Part III rate-differential adjustment only foreign QD/LTCG can scale down; ordinary never scales down.
        const minAmtGrossDollars = form6251.usedPartIIIPreferentialRates
          ? rawOrdinaryDollars
          : rawGrossDollars;
        const minAmtForeignTi = Math.max(
          0,
          minAmtGrossDollars - definitelyRelatedDollars - amtApportionable3a
        );
        if (minAmtForeignTi > 0) {
          const guaranteedMinLimit = Number(
            roundRationalHalfUp(
              BigInt(line7Dollars) * BigInt(Math.min(minAmtForeignTi, form6251.amtiDollars)),
              BigInt(form6251.amtiDollars)
            )
          );
          sumGuaranteedBasketCredits += Math.min(availableTaxes, guaranteedMinLimit);
        }
      }
      const guaranteedMinAmtFtc = Math.min(line7Dollars, sumGuaranteedBasketCredits);
      if (amtFtcLine8 < guaranteedMinAmtFtc) {
        failUnified(
          `Form 6251 Line 8 AMTFTC (${amtFtcLine8}) below guaranteed AMT Form 1116 lower bound (${guaranteedMinAmtFtc})`
        );
      }
    }
  }

  // 3. P1.3: Form 6251 + Form 2555 AMT FEITW (all 4 branches asserted directly on line7Dollars) & TY 2025 Senior Add-Back
  const netExcludedFeitw = form2555.totalNetExcludedForMagiAndFeitwDollars;
  const expectAmtFeitw = form6251.amtTaxableExcessDollars > 0 && netExcludedFeitw > 0;
  const unstackedAmt = computeAmtBracketTaxRounded(
    form6251.amtTaxableExcessDollars,
    input.header.filingStatus
  );
  const zeroRateCeiling = TY2025_QDCGTW_ZERO_CEILING[input.header.filingStatus];

  if (expectAmtFeitw) {
    if (form6251.usedForeignEarnedIncomeTaxWorksheet !== true) {
      failUnified('Form 6251 must set usedForeignEarnedIncomeTaxWorksheet=true when Line 6 > 0 && netExcluded > 0');
    }
    const flatFeitwDiff = Math.max(
      0,
      computeAmtBracketTaxRounded(
        form6251.amtTaxableExcessDollars + netExcludedFeitw,
        input.header.filingStatus
      ) - computeAmtBracketTaxRounded(netExcludedFeitw, input.header.filingStatus)
    );
    if (!form6251.usedPartIIIPreferentialRates) {
      if (line7Dollars !== flatFeitwDiff) {
        failUnified(`Form 6251 non-PartIII AMT FEITW Line 7 (${line7Dollars}) !== ${flatFeitwDiff}`);
      }
      // Direct stacking monotonicity on computed line7Dollars (-1 for HALF_UP subtraction of rounded values)
      if (line7Dollars < unstackedAmt - 1) {
        failUnified(
          `Form 6251 non-PartIII AMT FEITW Line 7 (${line7Dollars}) fell below unstacked AMT (${unstackedAmt} - 1)`
        );
      }
    } else {
      if (line7Dollars < 0 || line7Dollars > flatFeitwDiff) {
        failUnified(
          `Form 6251 Part III AMT FEITW Line 7 (${line7Dollars}) outside [0, ${flatFeitwDiff}]`
        );
      }
      // Every dollar of amtTaxableExcess above remaining 0%-rate room (max(0, zeroRateCeiling - netExcluded))
      // is taxed at >= 15% (15%/20%/25%/26%/28%), giving a tight non-vacuous positive lower bound.
      const minPositiveRateDollars = Math.min(
        form6251.amtTaxableExcessDollars,
        Math.max(0, form6251.amtTaxableExcessDollars + netExcludedFeitw - zeroRateCeiling)
      );
      const minPart3Line7 = Math.max(0, Math.floor((minPositiveRateDollars * 15) / 100) - 1);
      if (line7Dollars < minPart3Line7) {
        failUnified(
          `Form 6251 Part III AMT FEITW Line 7 (${line7Dollars}) below positive-rate lower bound (${minPart3Line7})`
        );
      }
    }
  } else {
    if (form6251.usedForeignEarnedIncomeTaxWorksheet !== undefined) {
      failUnified('Form 6251 usedForeignEarnedIncomeTaxWorksheet must be undefined when inactive');
    }
    if (!form6251.usedPartIIIPreferentialRates) {
      if (line7Dollars !== unstackedAmt) {
        failUnified(
          `Form 6251 non-FEITW non-PartIII Line 7 (${line7Dollars}) !== unstacked AMT (${unstackedAmt})`
        );
      }
    } else {
      if (line7Dollars < 0 || line7Dollars > unstackedAmt) {
        failUnified(
          `Form 6251 non-FEITW Part III Line 7 (${line7Dollars}) outside [0, ${unstackedAmt}]`
        );
      }
      const minPositiveRateDollars = Math.max(
        0,
        form6251.amtTaxableExcessDollars - zeroRateCeiling
      );
      const minPart3Line7 = Math.max(0, Math.floor((minPositiveRateDollars * 15) / 100) - 1);
      if (line7Dollars < minPart3Line7) {
        failUnified(
          `Form 6251 non-FEITW Part III Line 7 (${line7Dollars}) below positive-rate lower bound (${minPart3Line7})`
        );
      }
    }
  }

  const seniorDed =
    computed.forms.schedule1APartV?.allowableSeniorDeductionDollars ??
    (f1040.line13aSchedule1APartV ?? 0);
  if (seniorDed > 0) {
    if (form6251.seniorDeductionAddBackDollars !== seniorDed) {
      failUnified(
        `Form 6251 seniorDeductionAddBackDollars (${form6251.seniorDeductionAddBackDollars}) !== Part V Senior Deduction (${seniorDed})`
      );
    }
  } else if (form6251.seniorDeductionAddBackDollars !== undefined) {
    failUnified(
      'Form 6251 seniorDeductionAddBackDollars must be undefined when Part V Senior Deduction is 0'
    );
  }
  const expectedUnflooredTi =
    f1040.line11AdjustedGrossIncome - (f1040.line14TotalDeductions - seniorDed);
  if (form6251.regularTaxableIncomeUnflooredDollars !== expectedUnflooredTi) {
    failUnified(
      `Form 6251 Line 1b unfloored TI (${form6251.regularTaxableIncomeUnflooredDollars}) !== ${expectedUnflooredTi}`
    );
  }
  const expectedAmtiBeforeMfs =
    form6251.regularTaxableIncomeUnflooredDollars +
    form6251.saltAddBackDollars +
    form6251.privateActivityBondInterestDollars +
    form6251.otherAmtAdjustmentsDollars +
    (form6251.depreciationAdjustmentLine2lDollars ?? 0) +
    (form6251.isoAmtPreferenceLine2iDollars ?? 0) +
    (form6251.isoDispositionAdjustmentLine2kDollars ?? 0) +
    (form6251.investmentInterestAmtAdjustmentLine2cDollars ?? 0);
  if (form6251.amtiBeforeMfsAddBackDollars !== expectedAmtiBeforeMfs) {
    failUnified('Form 6251 amtiBeforeMfsAddBackDollars mismatch');
  }
  if (form6251.amtiDollars !== form6251.amtiBeforeMfsAddBackDollars + form6251.mfsAddBackDollars) {
    failUnified('Form 6251 amtiDollars !== amtiBeforeMfs + mfsAddBack');
  }

  // 4. P1.4: Form 1099-R + Form 8606 Per-Owner Reconciliation, Line 10 Ratio & Basis Conservation
  const sortedRaw8606 = [...(input.form8606 ?? [])].sort(
    (a, b) => (a.owner === 'TAXPAYER' ? 0 : 1) - (b.owner === 'TAXPAYER' ? 0 : 1)
  );
  form8606.filings.forEach((filing, idx) => {
    if (
      filing.nontaxablePortionOfDistributionsAndConversionsDollars +
        filing.endingBasisCarryforwardDollars !==
      filing.totalBasisAvailableDollars
    ) {
      failUnified(`Form 8606 (${filing.owner}) basis conservation failed`);
    }
    if (
      filing.nontaxablePortionOfDistributionsAndConversionsDollars +
        filing.taxableIraDistributionsAdditionDollars !==
      filing.totalDistributionsAndConversionsDollars
    ) {
      failUnified(`Form 8606 (${filing.owner}) distribution conservation failed`);
    }
    if (
      filing.line10NontaxableRatioScaled100k < 0 ||
      filing.line10NontaxableRatioScaled100k > 100_000
    ) {
      failUnified(`Form 8606 (${filing.owner}) Line 10 ratio out of [0, 100000]`);
    }
    const rawFiling = sortedRaw8606[idx];
    if (rawFiling !== undefined && rawFiling.owner === filing.owner) {
      const line4 = Math.min(
        roundCentsToDollars(rawFiling.contributionsMadeBetweenJan1AndFilingDeadlineCents),
        filing.nondeductibleContributionsDollars
      );
      const line5 = filing.totalBasisAvailableDollars - line4;
      const line9 =
        filing.yearEndTradSepSimpleValueDollars + filing.totalDistributionsAndConversionsDollars;
      let expectedRatio = 0;
      if (filing.totalDistributionsAndConversionsDollars > 0) {
        const rawRatio = roundRationalHalfUp(BigInt(line5) * 100_000n, BigInt(line9));
        expectedRatio = Number(rawRatio > 100_000n ? 100_000n : rawRatio < 0n ? 0n : rawRatio);
      }
      if (filing.line10NontaxableRatioScaled100k !== expectedRatio) {
        failUnified(
          `Form 8606 (${filing.owner}) Line 10 ratio (${filing.line10NontaxableRatioScaled100k}) !== expected (${expectedRatio})`
        );
      }
    }
  });

  const hasForm8606Activity =
    form8606.isAttached &&
    form8606.filings.some((f) => f.totalDistributionsAndConversionsDollars > 0);
  let expectedLine4a: number;
  let expectedLine4b: number;
  if (!hasForm8606Activity) {
    expectedLine4a = roundCentsToDollars(
      sumCentsList(
        input.income.retirement1099R
          .filter((s) => s.iraSepSimpleInd)
          .map((s) => s.box1GrossDistributionCents)
      )
    );
    expectedLine4b = roundCentsToDollars(
      sumCentsList(
        input.income.retirement1099R
          .filter((s) => s.iraSepSimpleInd)
          .map((s) => get1099RSlipTaxableCentsIndependent(s))
      )
    );
  } else {
    let rec4a = 0;
    let rec4b = 0;
    const nonRecGross: Cents[] = [];
    const nonRecTax: Cents[] = [];
    for (const owner of ['TAXPAYER', 'SPOUSE'] as const) {
      const exemptGross: Cents[] = [];
      const exemptTax: Cents[] = [];
      const tradGross: Cents[] = [];
      const tradTax: Cents[] = [];
      for (const slip of input.income.retirement1099R) {
        if (!slip.iraSepSimpleInd || slip.owner !== owner) {
          continue;
        }
        if (isForm1099RIraExemptIndependent(slip)) {
          exemptGross.push(slip.box1GrossDistributionCents);
          exemptTax.push(get1099RSlipTaxableCentsIndependent(slip));
        } else {
          tradGross.push(slip.box1GrossDistributionCents);
          tradTax.push(get1099RSlipTaxableCentsIndependent(slip));
        }
      }
      const ownerF = form8606.filings.find((f) => f.owner === owner);
      const f8606DistConv = ownerF?.totalDistributionsAndConversionsDollars ?? 0;
      const f8606Taxable = ownerF?.taxableIraDistributionsAdditionDollars ?? 0;
      if (f8606DistConv > 0) {
        nonRecGross.push(...exemptGross);
        nonRecTax.push(...exemptTax);
        const tg = roundCentsToDollars(sumCentsList(tradGross));
        const tt = roundCentsToDollars(sumCentsList(tradTax));
        const uncoveredGross = Math.max(0, tg - f8606DistConv);
        const uncoveredTaxable = Math.min(tt, uncoveredGross);
        rec4a += Math.max(tg, f8606DistConv);
        rec4b += f8606Taxable + uncoveredTaxable;
      } else {
        nonRecGross.push(...exemptGross, ...tradGross);
        nonRecTax.push(...exemptTax, ...tradTax);
      }
    }
    expectedLine4a = rec4a + roundCentsToDollars(sumCentsList(nonRecGross));
    expectedLine4b = rec4b + roundCentsToDollars(sumCentsList(nonRecTax));
  }

  if (
    (f1040.line4aIraDistributions ?? 0) !== expectedLine4a ||
    (f1040.line4bTaxableIraDistributions ?? 0) !== expectedLine4b
  ) {
    failUnified(
      `Line 4a/4b reconciliation mismatch: actual=(${f1040.line4aIraDistributions ?? 0}, ${f1040.line4bTaxableIraDistributions ?? 0}) expected=(${expectedLine4a}, ${expectedLine4b})`
    );
  }

  // 5. P1.5: Schedule A Line 9 IRC § 163(d) NII Cap & Form 8960 Line 9a & Exact Line 12 NII
  const rawInvIntCents = input.deductions.itemized?.investmentInterestCents ?? ZERO_CENTS;
  const basicNii = computeBasicNiiDollarsIndependent(input.income);
  const form4952 = computed.forms.form4952;
  const scheduleD = computed.forms.scheduleD;
  if (rawInvIntCents === 0 && !(form4952?.isAttached === true)) {
    if (scheduleA.deductibleInvestmentInterestDollars !== undefined) {
      failUnified('scheduleA.deductibleInvestmentInterestDollars must be undefined when input is 0');
    }
  } else if (form4952?.isAttached === true) {
    const schDLine4d = scheduleD?.isAttached
      ? Math.max(0, scheduleD.combinedNetGainOrLossDollars)
      : Math.max(0, f1040.line7aCapitalGainDistributions);
    const schDLine4e = scheduleD?.isAttached
      ? Math.min(
          Math.max(0, scheduleD.netLongTermGainOrLossDollars),
          Math.max(0, scheduleD.combinedNetGainOrLossDollars)
        )
      : Math.max(0, f1040.line7aCapitalGainDistributions);
    const line4fStcg = Math.max(0, schDLine4d - schDLine4e);
    const otherInvInc = roundCentsToDollars(
      input.investmentInterest4952?.otherInvestmentIncomeCents ?? ZERO_CENTS
    );
    const line5Exp = roundCentsToDollars(
      input.investmentInterest4952 !== undefined
        ? input.investmentInterest4952.investmentExpensesLine5Cents
        : (input.niit?.investmentExpensesAllocableToNiiCents ?? ZERO_CENTS)
    );
    const expectedLine6Nii = Math.max(
      0,
      basicNii +
        otherInvInc +
        line4fStcg +
        form4952.line4gElectedQualifiedDividendsAndLtcgDollars -
        line5Exp
    );
    const expectedDedInvInt = Math.min(
      form4952.line3TotalInvestmentInterestDollars,
      expectedLine6Nii
    );
    if (
      form4952.line6NetInvestmentIncomeDollars !== expectedLine6Nii ||
      form4952.line8DeductibleInvestmentInterestDollars !== expectedDedInvInt ||
      scheduleA.deductibleInvestmentInterestDollars !== expectedDedInvInt
    ) {
      failUnified(
        `Schedule A Line 9 / Form 4952 § 163(d) cap mismatch: schA=${scheduleA.deductibleInvestmentInterestDollars} f4952.line8=${form4952.line8DeductibleInvestmentInterestDollars} expected=${expectedDedInvInt}`
      );
    }
  } else {
    const expectedDedInvInt = Math.min(roundCentsToDollars(rawInvIntCents), basicNii);
    if (
      scheduleA.deductibleInvestmentInterestDollars !== expectedDedInvInt ||
      scheduleA.deductibleInvestmentInterestDollars > basicNii
    ) {
      failUnified(
        `Schedule A Line 9 § 163(d) cap mismatch: ${scheduleA.deductibleInvestmentInterestDollars} vs ${expectedDedInvInt}`
      );
    }
  }
  const expectedSchAInterest =
    roundCentsToDollars(
      addCents(
        input.deductions.itemized?.mortgageInterestLine8aCents ?? ZERO_CENTS,
        input.deductions.itemized?.mortgageInterestLine8bCents ?? ZERO_CENTS,
        input.deductions.itemized?.mortgagePointsCents ?? ZERO_CENTS
      )
    ) + (scheduleA.deductibleInvestmentInterestDollars ?? 0);
  if (scheduleA.deductibleInterestDollars !== expectedSchAInterest) {
    failUnified('Schedule A deductibleInterestDollars mismatch');
  }

  // Independent Schedule E / Form 8582 property classification for Form 8582 & Form 8960
  const schEPropByRef = new Map(scheduleE.properties.map((p) => [p.rental_ref, p]));
  let line1aInc = 0;
  let line1bLoss = 0;
  let line1cPrior = 0;
  let line3aInc = 0;
  let line3bLoss = 0;
  let line3cPrior = 0;
  let hasActivePassive = false;
  let nonPassivePortfolioOrSelfRentalNet = 0;
  let reProNonPassiveNet = 0;
  let sumPropPrior = 0;

  for (const prop of input.income.scheduleERentals) {
    const computedProp = schEPropByRef.get(prop.rental_ref);
    if (computedProp === undefined) {
      failUnified(`Missing Schedule E computed property for ${prop.rental_ref}`);
    }
    const isDwelling = isScheduleEDwellingPropertyTypeIndependent(prop.propertyType);
    const sec280AThreshold = computeSec280APersonalUseThresholdDaysIndependent(prop.fairRentalDays);
    const isPersonalUse = isDwelling && prop.personalUseDays > sec280AThreshold;
    const isDeMinimis15Day = isPersonalUse && prop.fairRentalDays < TY2025_DE_MINIMIS_RENTAL_DAYS;

    if (isDeMinimis15Day && computedProp.rentsReceivedDollars !== 0) {
      failUnified(`Property ${prop.rental_ref} Masters <15-day rule must exclude rents`);
    }
    if (isPersonalUse && !isDeMinimis15Day && computedProp.netIncomeOrLossBeforePalDollars < 0) {
      failUnified(`Property ${prop.rental_ref} § 280A(c)(5) residence loss cannot be negative`);
    }

    const net = computedProp.netIncomeOrLossBeforePalDollars;
    const propPrior = roundCentsToDollars(prop.priorYearUnallowedLossCents);
    sumPropPrior += propPrior;

    if (isDeMinimis15Day) {
      if (propPrior > 0) {
        if (prop.activeParticipationInd) line1cPrior += propPrior;
        else line3cPrior += propPrior;
      }
      continue;
    }
    if (prop.propertyType === 'ROYALTIES') {
      nonPassivePortfolioOrSelfRentalNet += net;
      if (propPrior > 0) line3cPrior += propPrior;
      continue;
    }
    if (prop.realEstateProfessionalInd) {
      let effectiveNet: number = net;
      if (effectiveNet > 0 && propPrior > 0) {
        const absorbed = Math.min(effectiveNet, propPrior);
        effectiveNet -= absorbed;
        const leftover = propPrior - absorbed;
        if (leftover > 0) line3cPrior += leftover;
      } else if (propPrior > 0) {
        line3cPrior += propPrior;
      }
      reProNonPassiveNet += effectiveNet;
      continue;
    }
    if (prop.propertyType === 'SELF_RENTAL' && net > 0) {
      const absorbed = Math.min(net, propPrior);
      nonPassivePortfolioOrSelfRentalNet += net - absorbed;
      const leftover = propPrior - absorbed;
      if (leftover > 0) line3cPrior += leftover;
      continue;
    }
    if (prop.activeParticipationInd) {
      hasActivePassive = true;
      if (net >= 0) line1aInc += net;
      else line1bLoss += -net;
      line1cPrior += propPrior;
    } else {
      if (net >= 0) line3aInc += net;
      else line3bLoss += -net;
      line3cPrior += propPrior;
    }
  }

  const returnLevelPrior = roundCentsToDollars(
    input.passiveActivity?.priorYearUnallowedPassiveLossCents ?? ZERO_CENTS
  );
  const extraReturnPrior = Math.max(0, returnLevelPrior - sumPropPrior);
  if (extraReturnPrior > 0) {
    if (hasActivePassive) line1cPrior += extraReturnPrior;
    else line3cPrior += extraReturnPrior;
  }

  const totalPassiveIncome = line1aInc + line3aInc;
  const totalPassiveLossPool = line1bLoss + line3bLoss + line1cPrior + line3cPrior;
  const line1d = line1aInc - (line1bLoss + line1cPrior);
  const line3d = line3aInc - (line3bLoss + line3cPrior);
  const line4 = line1d + line3d;

  // Form 8582 PAL pool conservation & MFS lived-together $0 cap
  if (
    form8582.allowablePassiveLossDollars + form8582.suspendedPassiveLossCarryforwardOutDollars !==
    totalPassiveLossPool
  ) {
    failUnified('Form 8582 PAL pool conservation failed');
  }
  if (
    input.header.filingStatus === 'MFS' &&
    !(input.passiveActivity?.mfsLivedApartAllYearInd ?? false) &&
    form8582.specialAllowanceAllowedDollars !== 0
  ) {
    failUnified('MFS lived-together Form 8582 special allowance must be 0');
  }
  const expectedNetSchE =
    totalPassiveIncome -
    form8582.allowablePassiveLossDollars +
    nonPassivePortfolioOrSelfRentalNet +
    reProNonPassiveNet;
  if (form8582.netScheduleEToSchedule1Line5Dollars !== expectedNetSchE) {
    failUnified('Form 8582 netScheduleEToSchedule1Line5Dollars mismatch');
  }

  // 6. P1.2 + M1 §5.1: Form 8582 TY 2025 MAGI & Form 8960 Line 12 NII + Line 13 MAGI
  const preSchEAgi =
    f1040.line11AdjustedGrossIncome - (schedule1.line5RentalRealEstateRoyaltiesDollars ?? 0);
  // TY 2025 PassiveRentalRules.excludeHalfSeTaxFromPalMagi = true -> adds back half-SE deduction
  const preSchEMagiForPal = preSchEAgi + schedule1.line15DeductiblePartOfSeTaxDollars;
  const expected8582Magi =
    preSchEMagiForPal +
    nonPassivePortfolioOrSelfRentalNet +
    Math.max(0, reProNonPassiveNet) +
    Math.max(0, line4);
  if (form8582.modifiedAgiForPalDollars !== expected8582Magi) {
    failUnified(
      `Form 8582 TY 2025 MAGI mismatch: actual=${form8582.modifiedAgiForPalDollars} expected=${expected8582Magi}`
    );
  }

  // Form 8960 Line 9a ($0 on Standard Deduction) & exact Line 12 NII
  const expectedLine9a =
    f1040.line12eDeductionMethod === 'ITEMIZED'
      ? (scheduleA.deductibleInvestmentInterestDollars ?? 0)
      : 0;
  const netPassiveForNiit = form8582.netScheduleEToSchedule1Line5Dollars - reProNonPassiveNet;
  const expectedNii = Math.max(
    0,
    f1040.line2bTaxableInterest +
      f1040.line3bOrdinaryDividends +
      f1040.line7aCapitalGainDistributions +
      netPassiveForNiit -
      expectedLine9a -
      roundCentsToDollars(input.niit?.investmentExpensesAllocableToNiiCents ?? ZERO_CENTS)
  );
  if (form8960.netInvestmentIncomeDollars !== expectedNii) {
    failUnified(
      `Form 8960 Line 12 NII mismatch: actual=${form8960.netInvestmentIncomeDollars} expected=${expectedNii}`
    );
  }

  // Independent BigInt IRC § 1411(d)(1)-(2) Form 2555 NIIT MAGI add-back (Line 42 - allocable Line 44)
  let independent2555AddBackBig = 0n;
  if (form2555.isAttached) {
    for (const f of form2555.filings) {
      if (!f.qualifies || f.foreignEarnedIncomeExclusionDollars <= 0) {
        continue;
      }
      const line42 = wholeDollars(Math.max(0, f.foreignEarnedIncomeExclusionDollars));
      const line36 = wholeDollars(Math.max(0, f.housingExclusionDollars));
      const line44 = wholeDollars(Math.max(0, f.disallowedAllocableDeductionsDollars));
      const gross43 = addDollars(line42, line36);
      const alloc44 =
        line44 > 0 && gross43 > 0
          ? line36 === 0
            ? line44
            : minDollars(
                line44,
                multiplyDollarsByRationalToDollars(line44, BigInt(line42), BigInt(gross43))
              )
          : ZERO_DOLLARS;
      independent2555AddBackBig += BigInt(Math.max(0, line42 - alloc44));
    }
  }
  const independent2555AddBack = Number(independent2555AddBackBig);
  if (computeForm2555NiitMagiAddBackDollars(form2555) !== independent2555AddBack) {
    failUnified('computeForm2555NiitMagiAddBackDollars diverged from independent BigInt formula');
  }
  const hasStructured2555 = (input.form2555?.length ?? 0) > 0;
  const expectedNiit2555AddBack = hasStructured2555
    ? independent2555AddBack
    : roundCentsToDollars(input.niit?.form2555ExcludedForeignIncomeCents ?? ZERO_CENTS);
  if (
    form8960.magiWithForm2555AddBackDollars !==
    f1040.line11AdjustedGrossIncome + expectedNiit2555AddBack
  ) {
    failUnified('Form 8960 Line 13 MAGI with Form 2555 add-back mismatch');
  }
  const expectedExcessMagi = Math.max(
    0,
    form8960.magiWithForm2555AddBackDollars - form8960.filingThresholdDollars
  );
  const expectedNiiBase = Math.min(form8960.netInvestmentIncomeDollars, expectedExcessMagi);
  const expectedNiitTax = multiplyDollarsByRateBpsToDollars(
    wholeDollars(expectedNiiBase),
    rateBps(380)
  );
  if (
    form8960.excessMagiOverThresholdDollars !== expectedExcessMagi ||
    form8960.taxableNiiBaseDollars !== expectedNiiBase ||
    form8960.netInvestmentIncomeTaxLine17Dollars !== expectedNiitTax
  ) {
    failUnified('Form 8960 Line 14–17 NIIT formula mismatch');
  }

  // Exact Form 8959 (0.9% Additional Medicare Tax + Part V credit) & Form 8960 thresholds across ALL 5 filing statuses
  const expected8959Threshold = TY2025_F8959_THRESHOLDS[input.header.filingStatus];
  const expected8960Threshold = TY2025_F8960_THRESHOLDS[input.header.filingStatus];
  if (form8959.filingThresholdDollars !== expected8959Threshold) {
    failUnified(
      `Form 8959 filing threshold (${form8959.filingThresholdDollars}) !== expected (${expected8959Threshold}) for ${input.header.filingStatus}`
    );
  }
  if (form8960.filingThresholdDollars !== expected8960Threshold) {
    failUnified(
      `Form 8960 filing threshold (${form8960.filingThresholdDollars}) !== expected (${expected8960Threshold}) for ${input.header.filingStatus}`
    );
  }
  const expected8959WagesTax = multiplyDollarsByRateBpsToDollars(
    wholeDollars(Math.max(0, form8959.w2MedicareWagesDollars - expected8959Threshold)),
    rateBps(90)
  );
  const expected8959NetSe = Math.max(0, scheduleSE.netSelfEmploymentEarningsDollars);
  const expected8959RemainingSeThresh = Math.max(
    0,
    expected8959Threshold - form8959.w2MedicareWagesDollars
  );
  const expected8959SeTax = multiplyDollarsByRateBpsToDollars(
    wholeDollars(Math.max(0, expected8959NetSe - expected8959RemainingSeThresh)),
    rateBps(90)
  );
  const expected8959Line18 = expected8959WagesTax + expected8959SeTax;
  if (
    form8959.additionalMedicareTaxOnWagesDollars !== expected8959WagesTax ||
    form8959.netSeEarningsDollars !== expected8959NetSe ||
    form8959.remainingThresholdForSeDollars !== expected8959RemainingSeThresh ||
    form8959.additionalMedicareTaxOnSeDollars !== expected8959SeTax ||
    form8959.totalAdditionalMedicareTaxLine18Dollars !== expected8959Line18
  ) {
    failUnified(
      `Form 8959 0.9% Additional Medicare Tax formula mismatch: actualLine18=${form8959.totalAdditionalMedicareTaxLine18Dollars} expectedLine18=${expected8959Line18}`
    );
  }
  const box5RawCents = sumCentsList(input.income.w2.map((w) => w.box5MedicareWagesCents));
  const box6RawCents = sumCentsList(input.income.w2.map((w) => w.box6MedicareTaxWithheldCents));
  const expectedRegularMedCents = centsFromBigInt((BigInt(box5RawCents) * 145n + 5_000n) / 10_000n);
  const expected8959Line24 = roundCentsToDollars(
    maxCents(ZERO_CENTS, subCents(box6RawCents, expectedRegularMedCents))
  );
  if (form8959.excessBox6MedicareWithholdingCreditLine24Dollars !== expected8959Line24) {
    failUnified(
      `Form 8959 Line 24 excess Box 6 credit (${form8959.excessBox6MedicareWithholdingCreditLine24Dollars}) !== expected (${expected8959Line24})`
    );
  }

  // Form 2555 FEIE cap & ACTC bar
  const ruleset2025 = getRuleset(2025);
  const qualifying2555Count = form2555.filings.filter((f) => f.qualifies).length;
  const maxFeie = ruleset2025.foreignEarnedIncome.maxExclusionDollars.value * qualifying2555Count;
  const sumFeie = form2555.filings.reduce(
    (acc, f) => acc + f.foreignEarnedIncomeExclusionDollars,
    0
  );
  if (sumFeie > maxFeie) {
    failUnified(`Form 2555 aggregate FEIE (${sumFeie}) exceeds TY 2025 cap (${maxFeie})`);
  }
  if (form2555.barsRefundableActc) {
    if (
      (f1040.line28AdditionalChildTaxCredit ?? 0) !== 0 ||
      schedule8812.additionalChildTaxCreditLine28Dollars !== 0
    ) {
      failUnified('Form 2555 FEIE failed to bar refundable ACTC');
    }
  }

  // Form 8938 asset counts & FBAR implication
  const inputAssetCount = input.form8938?.assets.length ?? 0;
  if (form8938.partIDepositAndCustodialCount + form8938.partIIOtherAssetsCount !== inputAssetCount) {
    failUnified('Form 8938 Part I + Part II asset count mismatch');
  }
  if (form8938.isAttached && !form8938.requiresFbarWarning) {
    failUnified('Attached Form 8938 must always require FBAR warning');
  }
}

/**
 * Verifies Group E (live `lintReturn(input, computed)` invariants):
 * report integrity, F4952 hard-block parity, ESPP Line 8k advisory parity, and
 * Form 8606/1099-R reconciliation INFO/WARN parity.
 */
export function assertUnifiedTy2025LintInvariants(
  input: TaxIRReturnInput,
  computed: ComputedFederalReturn,
  lintReport: LintReport
): void {
  if (lintReport.taxYear !== 2025) {
    failUnified(`LintReport taxYear mismatch: ${lintReport.taxYear}`);
  }
  if (lintReport.hardBlocked !== (lintReport.blockedCodes.length > 0)) {
    failUnified('LintReport hardBlocked flag inconsistent with blockedCodes');
  }
  const hasBlocking = lintReport.findings.some(
    (f) => f.severity === 'HARD_BLOCK' || f.severity === 'ERROR'
  );
  if (lintReport.passed !== !hasBlocking) {
    failUnified('LintReport passed flag inconsistent with HARD_BLOCK/ERROR findings');
  }

  // F4952 Wave 7 support & carryforward advisory parity (never hard-blocked)
  const hasF4952Block = lintReport.findings.some(
    (f) =>
      f.code === 'ERR_UNSUPPORTED_COMPLEX_FORM' &&
      (f.blockedFormIds?.includes('F4952') ?? false)
  );
  if (hasF4952Block) {
    failUnified('F4952 must not emit ERR_UNSUPPORTED_COMPLEX_FORM hard-block in Wave 7');
  }
  const expectF4952CfInfo =
    computed.forms.form4952?.isAttached === true &&
    computed.forms.form4952.line7DisallowedCarryforwardOutDollars > 0;
  const hasF4952CfInfo = lintReport.findings.some(
    (f) => f.code === 'INFO_FORM_4952_CARRYFORWARD_GENERATED'
  );
  if (hasF4952CfInfo !== expectF4952CfInfo) {
    failUnified(
      `F4952 carryforward advisory parity mismatch: actual=${hasF4952CfInfo} expected=${expectF4952CfInfo}`
    );
  }

  // ESPP Line 8k advisory parity
  const expectEsppLine8kInfo = (computed.forms.espp?.schedule1Line8kStockOptionsDollars ?? 0) > 0;
  const hasEsppLine8kInfo = lintReport.findings.some(
    (f) => f.code === 'INFO_ESPP_SCHEDULE_1_LINE_8K_APPLIED'
  );
  if (hasEsppLine8kInfo !== expectEsppLine8kInfo) {
    failUnified(
      `ESPP Line 8k advisory parity mismatch: actual=${hasEsppLine8kInfo} expected=${expectEsppLine8kInfo}`
    );
  }

  // Form 8606 / 1099-R reconciliation INFO & WARN parity + Box 2b suppression parity
  let expect8606Reconciled = false;
  let expect8606Mismatch = false;
  const form8606 = requireForm(computed.forms.form8606, 'form8606');
  for (const f of form8606.filings) {
    const ownerTradSlips = input.income.retirement1099R.filter(
      (s) => s.owner === f.owner && s.iraSepSimpleInd && !isForm1099RIraExemptIndependent(s)
    );
    const tradGross = roundCentsToDollars(
      sumCentsList(ownerTradSlips.map((s) => s.box1GrossDistributionCents))
    );
    const tradTaxable = roundCentsToDollars(
      sumCentsList(ownerTradSlips.map((s) => s.box2aTaxableAmountCents))
    );
    const f8606DistAndConv = f.totalDistributionsAndConversionsDollars;
    const uncoveredGross = Math.max(0, tradGross - f8606DistAndConv);
    const uncoveredTaxable = Math.min(tradTaxable, uncoveredGross);
    if (f8606DistAndConv > 0 && tradTaxable > uncoveredTaxable) {
      expect8606Reconciled = true;
    }
    if (
      f8606DistAndConv > tradGross ||
      (tradGross > f8606DistAndConv && (f.totalBasisAvailableDollars > 0 || f8606DistAndConv > 0))
    ) {
      expect8606Mismatch = true;
    }
  }
  const has8606Reconciled = lintReport.findings.some(
    (f) => f.code === 'INFO_FORM_8606_1099R_RECONCILED'
  );
  const has8606Mismatch = lintReport.findings.some(
    (f) => f.code === 'WARN_FORM_8606_1099R_MISMATCH'
  );
  if (has8606Reconciled !== expect8606Reconciled) {
    failUnified(
      `INFO_FORM_8606_1099R_RECONCILED parity mismatch: actual=${has8606Reconciled} expected=${expect8606Reconciled}`
    );
  }
  if (has8606Mismatch !== expect8606Mismatch) {
    failUnified(
      `WARN_FORM_8606_1099R_MISMATCH parity mismatch: actual=${has8606Mismatch} expected=${expect8606Mismatch}`
    );
  }

  // M1 F2 ERR_1099R_TAXABLE_NOT_DETERMINED Form 8606 suppression parity
  const f8606DistByOwner: Record<OwnerRole, number> = { TAXPAYER: 0, SPOUSE: 0 };
  for (const rawFiling of input.form8606 ?? []) {
    f8606DistByOwner[rawFiling.owner] +=
      roundCentsToDollars(rawFiling.totalNonConversionDistributionsCents) +
      roundCentsToDollars(rawFiling.totalRothConversionsCents);
  }
  const tradIraGrossByOwner: Record<OwnerRole, number> = {
    TAXPAYER: roundCentsToDollars(
      sumCentsList(
        input.income.retirement1099R
          .filter(
            (s) =>
              s.owner === 'TAXPAYER' &&
              s.iraSepSimpleInd &&
              !isForm1099RIraExemptIndependent(s)
          )
          .map((s) => s.box1GrossDistributionCents)
      )
    ),
    SPOUSE: roundCentsToDollars(
      sumCentsList(
        input.income.retirement1099R
          .filter(
            (s) =>
              s.owner === 'SPOUSE' &&
              s.iraSepSimpleInd &&
              !isForm1099RIraExemptIndependent(s)
          )
          .map((s) => s.box1GrossDistributionCents)
      )
    ),
  };
  let expectedTaxNotDetCount = 0;
  for (const slip of input.income.retirement1099R) {
    const ownerCovered =
      slip.iraSepSimpleInd &&
      !isForm1099RIraExemptIndependent(slip) &&
      f8606DistByOwner[slip.owner] > 0 &&
      f8606DistByOwner[slip.owner] >= tradIraGrossByOwner[slip.owner];
    if (!slip.isRolloverInd && slip.taxableAmountNotDeterminedInd && !ownerCovered) {
      expectedTaxNotDetCount += 1;
    }
  }
  const actualTaxNotDetCount = lintReport.findings.filter(
    (f) => f.code === 'ERR_1099R_TAXABLE_NOT_DETERMINED'
  ).length;
  if (actualTaxNotDetCount !== expectedTaxNotDetCount) {
    failUnified(
      `ERR_1099R_TAXABLE_NOT_DETERMINED count mismatch: actual=${actualTaxNotDetCount} expected=${expectedTaxNotDetCount}`
    );
  }
}

/**
 * Master unified TY 2025 invariant verifier running accounting conservation, ESPP invariants,
 * all 6 Phase 1 (M1+M2) cross-form invariants, and optional live `lintReturn` parity checks.
 */
export function assertUnifiedTy2025Invariants(
  input: TaxIRReturnInput,
  computed: ComputedFederalReturn,
  lintReport?: LintReport
): void {
  assertNoForbiddenIdentityKeys(input);
  assertUnifiedTy2025AccountingConservation(input, computed);
  assertUnifiedTy2025EsppInvariants(input, computed);
  assertUnifiedTy2025Phase1Invariants(input, computed);
  if (lintReport !== undefined) {
    assertUnifiedTy2025LintInvariants(input, computed, lintReport);
  }
}

/**
 * Verifies cross-tier monotonicity when increasing W-2 Box 1 wages by `+deltaDollars`:
 * AGI increases by `>= deltaDollars`, TI and Line 16 tax are non-decreasing, Form 8582 MAGI &
 * suspended PAL are non-decreasing while allowable PAL is non-increasing, and Form 8960 MAGI
 * (plus NIIT when deduction method is unchanged) is non-decreasing.
 */
export function assertUnifiedTy2025WagesMonotonicity(
  input: TaxIRReturnInput,
  calculateReturn: UnifiedTy2025CalculateReturnFn,
  deltaDollars = 5_000
): void {
  const base = calculateReturn(input);
  const deltaCents = cents(deltaDollars * 100);
  const bumpedW2 =
    input.income.w2.length > 0
      ? input.income.w2.map((slip, idx) =>
          idx === 0
            ? { ...slip, box1WagesCents: addCents(slip.box1WagesCents, deltaCents) }
            : slip
        )
      : [
          {
            w2_ref: w2Ref('w2_mono_bump'),
            employer_ref: employerRef('emp_mono_bump'),
            owner: 'TAXPAYER' as const,
            box1WagesCents: deltaCents,
            box2FedTaxWithheldCents: ZERO_CENTS,
            box3SsWagesCents: ZERO_CENTS,
            box4SsTaxWithheldCents: ZERO_CENTS,
            box5MedicareWagesCents: ZERO_CENTS,
            box6MedicareTaxWithheldCents: ZERO_CENTS,
            box7SsTipsCents: ZERO_CENTS,
            box8AllocatedTipsCents: ZERO_CENTS,
            box10DependentCareBenefitsCents: ZERO_CENTS,
            box11NonqualifiedPlansCents: ZERO_CENTS,
            statutoryEmployeeInd: false,
            retirementPlanInd: false,
            thirdPartySickPayInd: false,
            box12: [],
            box14: [],
            stateTaxes: [],
          },
        ];

  const bumpedInput: TaxIRReturnInput = {
    ...input,
    income: {
      ...input.income,
      w2: bumpedW2,
    },
    provenance: undefined,
  };
  const bumped = calculateReturn(bumpedInput);

  if (
    bumped.forms.f1040.line11AdjustedGrossIncome <
    base.forms.f1040.line11AdjustedGrossIncome + deltaDollars
  ) {
    failUnified('Wages monotonicity: AGI increased by less than +deltaDollars');
  }
  if (bumped.forms.f1040.line15TaxableIncome < base.forms.f1040.line15TaxableIncome) {
    failUnified('Wages monotonicity: Line 15 TI decreased');
  }
  if (bumped.forms.f1040.line16Tax < base.forms.f1040.line16Tax) {
    failUnified('Wages monotonicity: Line 16 tax decreased');
  }
  const base8582 = requireForm(base.forms.form8582, 'form8582');
  const bumped8582 = requireForm(bumped.forms.form8582, 'form8582');
  const base8960 = requireForm(base.forms.form8960, 'form8960');
  const bumped8960 = requireForm(bumped.forms.form8960, 'form8960');

  if (bumped8582.modifiedAgiForPalDollars < base8582.modifiedAgiForPalDollars) {
    failUnified('Wages monotonicity: Form 8582 MAGI decreased');
  }
  if (bumped8582.allowablePassiveLossDollars > base8582.allowablePassiveLossDollars) {
    failUnified('Wages monotonicity: Form 8582 allowable passive loss increased');
  }
  if (
    bumped8582.suspendedPassiveLossCarryforwardOutDollars <
    base8582.suspendedPassiveLossCarryforwardOutDollars
  ) {
    failUnified('Wages monotonicity: Form 8582 suspended PAL decreased');
  }
  if (bumped8960.magiWithForm2555AddBackDollars < base8960.magiWithForm2555AddBackDollars) {
    failUnified('Wages monotonicity: Form 8960 MAGI decreased');
  }
  if (
    base.forms.f1040.line12eDeductionMethod === bumped.forms.f1040.line12eDeductionMethod &&
    bumped8960.netInvestmentIncomeTaxLine17Dollars < base8960.netInvestmentIncomeTaxLine17Dollars
  ) {
    failUnified('Wages monotonicity: Form 8960 NIIT decreased under same deduction method');
  }
}

/**
 * Verifies Form 6251 AMT monotonicity (including AMT FEITW & Senior Deduction returns) when
 * increasing `amt.otherAmtAdjustmentsCents` by `+bumpDollars`.
 */
export function assertUnifiedTy2025AmtMonotonicity(
  input: TaxIRReturnInput,
  calculateReturn: UnifiedTy2025CalculateReturnFn,
  bumpDollars = 10_000
): void {
  const base = calculateReturn(input);
  const bumpCents = cents(bumpDollars * 100);
  const bumpedInput: TaxIRReturnInput = {
    ...input,
    amt: {
      otherAmtAdjustmentsCents: addCents(
        input.amt?.otherAmtAdjustmentsCents ?? ZERO_CENTS,
        bumpCents
      ),
      priorYearTaxRefundIncludedInIncomeCents:
        input.amt?.priorYearTaxRefundIncludedInIncomeCents ?? ZERO_CENTS,
    },
    provenance: undefined,
  };
  const bumped = calculateReturn(bumpedInput);

  const base6251 = requireForm(base.forms.form6251, 'form6251');
  const bumped6251 = requireForm(bumped.forms.form6251, 'form6251');
  const base1116 = requireForm(base.forms.form1116, 'form1116');

  if (bumped6251.amtiDollars < base6251.amtiDollars + bumpDollars) {
    failUnified('AMT monotonicity: AMTI increased by less than +bumpDollars');
  }
  if (bumped6251.allowableExemptionDollars > base6251.allowableExemptionDollars) {
    failUnified('AMT monotonicity: allowable exemption increased');
  }
  if (bumped6251.amtTaxableExcessDollars < base6251.amtTaxableExcessDollars) {
    failUnified('AMT monotonicity: AMT taxable excess decreased');
  }

  const hasFtc = base1116.isAttached || base1116.usedSec904jDirectCreditBypass;
  if (!hasFtc) {
    if (bumped6251.tentativeMinimumTaxDollars < base6251.tentativeMinimumTaxDollars) {
      failUnified('AMT monotonicity: TMT decreased (no FTC)');
    }
    if (bumped6251.amtTaxLine11Dollars < base6251.amtTaxLine11Dollars) {
      failUnified('AMT monotonicity: Line 11 AMT decreased (no FTC)');
    }
    if (bumped.forms.f1040.line24TotalTax < base.forms.f1040.line24TotalTax) {
      failUnified('AMT monotonicity: Total Tax Line 24 decreased (no FTC)');
    }
  }
}

/**
 * Verifies Form 8938 FATCA threshold & FBAR warning monotonicity when raising foreign asset
 * values or tightening the residence regime from abroad to domestic.
 */
export function assertUnifiedTy2025Form8938Monotonicity(
  input: TaxIRReturnInput,
  calculateReturn: UnifiedTy2025CalculateReturnFn,
  bumpCents = 2_500_000
): void {
  const assets = input.form8938?.assets ?? [];
  if (assets.length === 0) {
    return;
  }

  const base = calculateReturn(input);
  const raisedInput: TaxIRReturnInput = {
    ...input,
    form8938: {
      ...input.form8938,
      assets: assets.map((a, idx) =>
        idx === 0
          ? {
              ...a,
              yearEndValueCents: addCents(a.yearEndValueCents, cents(bumpCents)),
              maxValueCents: addCents(a.maxValueCents, cents(bumpCents)),
            }
          : a
      ),
    },
    provenance: undefined,
  };
  const raised = calculateReturn(raisedInput);

  const base8938 = requireForm(base.forms.form8938, 'form8938');
  const raised8938 = requireForm(raised.forms.form8938, 'form8938');

  if (base8938.isAttached && !raised8938.isAttached) {
    failUnified('Form 8938 monotonicity: higher asset value cleared isAttached');
  }
  if (base8938.requiresFbarWarning && !raised8938.requiresFbarWarning) {
    failUnified('Form 8938 monotonicity: higher asset value cleared requiresFbarWarning');
  }

  if (base8938.abroadThresholdApplied) {
    const domesticInput: TaxIRReturnInput = {
      ...input,
      form8938: {
        ...input.form8938,
        qualifiesAbroadThresholdInd: false,
        assets,
      },
      provenance: undefined,
    };
    const domestic = calculateReturn(domesticInput);
    const domestic8938 = requireForm(domestic.forms.form8938, 'form8938');
    if (base8938.isAttached && !domestic8938.isAttached) {
      failUnified('Form 8938 monotonicity: tightening abroad -> domestic cleared isAttached');
    }
  }
}

/**
 * Verifies strict determinism, two-tier array-shuffle order invariance (Group A `*_ref`-keyed
 * arrays preserve `input_hash` + `output_hash` + `draft_hash`; Group A+B preserve `forms`,
 * `attachedForms`, `stateHandoff`, and `output_hash`), and sidecar `provenance` hash decoupling.
 */
export function assertUnifiedTy2025OrderInvarianceAndDeterminism(
  input: TaxIRReturnInput,
  calculateReturn: UnifiedTy2025CalculateReturnFn
): void {
  const cleanInput: TaxIRReturnInput = { ...input, provenance: undefined };
  const run1 = calculateReturn(cleanInput);
  const run2 = calculateReturn(cleanInput);

  // 1. Strict determinism
  if (
    canonicalizeTaxIR(run1.forms) !== canonicalizeTaxIR(run2.forms) ||
    run1.hashes.input_hash !== run2.hashes.input_hash ||
    run1.hashes.output_hash !== run2.hashes.output_hash ||
    run1.hashes.draft_hash !== run2.hashes.draft_hash
  ) {
    failUnified('Determinism failure across two identical calculateReturn runs');
  }

  // 2. Group A: reverse all *_ref-keyed arrays (must preserve input_hash, output_hash, draft_hash!)
  const groupAReversed: TaxIRReturnInput = {
    ...cleanInput,
    dependents: [...cleanInput.dependents].reverse(),
    income: {
      ...cleanInput.income,
      w2: [...cleanInput.income.w2].reverse(),
      interest1099: [...cleanInput.income.interest1099].reverse(),
      dividends1099: [...cleanInput.income.dividends1099].reverse(),
      retirement1099R: [...cleanInput.income.retirement1099R].reverse(),
      scheduleC: [...cleanInput.income.scheduleC].reverse(),
      scheduleERentals: [...cleanInput.income.scheduleERentals].reverse(),
      ...(cleanInput.income.capitalAssets !== undefined
        ? {
            capitalAssets: {
              ...cleanInput.income.capitalAssets,
              lots: [...cleanInput.income.capitalAssets.lots].reverse(),
            },
          }
        : {}),
      esppDispositions: [...cleanInput.income.esppDispositions].reverse(),
    },
    ...(cleanInput.form8938 !== undefined
      ? {
          form8938: {
            ...cleanInput.form8938,
            assets: [...cleanInput.form8938.assets].reverse(),
          },
        }
      : {}),
  };
  const groupARun = calculateReturn(groupAReversed);
  if (
    canonicalizeTaxIR(groupARun.forms) !== canonicalizeTaxIR(run1.forms) ||
    canonicalizeTaxIR(groupARun.attachedForms) !== canonicalizeTaxIR(run1.attachedForms) ||
    canonicalizeTaxIR(groupARun.stateHandoff) !== canonicalizeTaxIR(run1.stateHandoff) ||
    groupARun.hashes.input_hash !== run1.hashes.input_hash ||
    groupARun.hashes.output_hash !== run1.hashes.output_hash ||
    groupARun.hashes.draft_hash !== run1.hashes.draft_hash
  ) {
    failUnified('Group A (*_ref array reversal) broke order invariance or canonical hashes');
  }

  // 3. Group A + Group B: also reverse non-*_ref unordered arrays (must preserve forms + output_hash!)
  const groupABReversed: TaxIRReturnInput = {
    ...groupAReversed,
    ...(groupAReversed.adjustments !== undefined
      ? {
          adjustments: {
            ...groupAReversed.adjustments,
            hsa: [...groupAReversed.adjustments.hsa].reverse(),
          },
        }
      : {}),
    ...(groupAReversed.form2555 !== undefined
      ? { form2555: [...groupAReversed.form2555].reverse() }
      : {}),
    ...(groupAReversed.form1116 !== undefined
      ? {
          form1116: {
            ...groupAReversed.form1116,
            baskets: [...groupAReversed.form1116.baskets].reverse().map((b) => ({
              ...b,
              items: [...b.items].reverse(),
              priorCarryforwards: [...b.priorCarryforwards].reverse(),
            })),
          },
        }
      : {}),
    ...(groupAReversed.form8606 !== undefined
      ? { form8606: [...groupAReversed.form8606].reverse() }
      : {}),
  };
  const groupABRun = calculateReturn(groupABReversed);
  if (
    canonicalizeTaxIR(groupABRun.forms) !== canonicalizeTaxIR(run1.forms) ||
    canonicalizeTaxIR(groupABRun.attachedForms) !== canonicalizeTaxIR(run1.attachedForms) ||
    canonicalizeTaxIR(groupABRun.stateHandoff) !== canonicalizeTaxIR(run1.stateHandoff) ||
    groupABRun.hashes.output_hash !== run1.hashes.output_hash
  ) {
    failUnified('Group A+B full array reversal broke form or output_hash invariance');
  }

  // 4. Sidecar provenance decoupling: mutating provenance preserves input_hash & draft_hash
  const withProv: TaxIRReturnInput = TaxIRReturnInputSchema.parse({
    ...cleanInput,
    provenance: {
      '/header/filingStatus': {
        source_doc_id: 'prov_decouple_doc',
        box_ref: 'F1040.Header',
        confidence: 0.99,
        verification_status: 'reviewer_verified',
      },
    },
  });
  const provRun = calculateReturn(withProv);
  if (
    provRun.hashes.input_hash !== run1.hashes.input_hash ||
    provRun.hashes.draft_hash !== run1.hashes.draft_hash
  ) {
    failUnified('Sidecar provenance mutation changed input_hash or draft_hash');
  }
}
