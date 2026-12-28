import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  addDollars,
  assertNoForbiddenIdentityKeys,
  assetRef,
  bizRef,
  cents,
  employerRef,
  esppRef,
  f1099rRef,
  getRuleset,
  payerRef,
  rateBps,
  rentalRef,
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  w2Ref,
  wholeDollars,
  ZERO_CENTS,
  ZERO_DOLLARS,
  type RateBps,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYearRuleset,
  type WholeDollars,
} from '@taxir/core';
import {
  calculateReturn,
  compute1099RTier1,
  computeAmtForeignTaxCreditDollars,
  computeEsppTier1,
  computeFeitwTaxTier3,
  computeForm1116Tier3,
  computeForm2555NiitMagiAddBackDollars,
  computeForm2555Tier3,
  computeForm4868Tier2,
  computeForm6251Tier2,
  computeForm8582Tier2,
  computeForm8606Tier3,
  computeForm8938Tier3,
  computeForm8959Tier2,
  computeForm8960Tier2,
  computePass1Baseline,
  computeScheduleATier1,
  computeScheduleETier2,
  reconcileIraLine4WithForm8606,
} from '@taxir/calc';
import { checkForm86061099RReconciliation, evaluateEsppLint } from '@taxir/lint';

/** Classification of a targeted Tier 2, Tier 3, Cross-Form, or ESPP critical-boundary mutant. */
export type Tier23EsppMutationCategory =
  | 'OPERATOR_ESPP_CALC'
  | 'OPERATOR_ESPP_LINT'
  | 'RULESET_ESPP'
  | 'OPERATOR_TIER2_CALC'
  | 'RULESET_TIER2'
  | 'OPERATOR_TIER3_CALC'
  | 'OPERATOR_TIER3_LINT'
  | 'RULESET_TIER3';

/** Result of evaluating a single programmatic mutant against the self-contained TY 2025 corpus. */
export interface Tier23EsppMutantExecutionResult {
  readonly id: string;
  readonly category: Tier23EsppMutationCategory;
  readonly target: string;
  readonly description: string;
  readonly killed: boolean;
  readonly killReason?: string;
}

/** Summary report emitted by `runTier23EsppMutationAudit`. */
export interface Tier23EsppMutationAuditReport {
  readonly totalMutants: number;
  readonly killedMutants: number;
  readonly survivedMutants: number;
  /** Fraction in `[0, 1]`. */
  readonly killScore: number;
  /** Percentage in `[0, 100]` rounded to 2 decimal places. */
  readonly killScorePct: number;
  readonly durationMs: number;
  readonly survivedIds: readonly string[];
  readonly results: readonly Tier23EsppMutantExecutionResult[];
}

/** Execution options for `runTier23EsppMutationAudit`. */
export interface Tier23EsppMutationAuditOptions {
  /** Minimum required kill score in `[0, 1]` (default `0.90`). */
  readonly minKillScore?: number;
  /** When true, throws an Error if `killScore < minKillScore`. */
  readonly throwOnBelowThreshold?: boolean;
}

function countOccurrences(haystack: string, needle: string): number {
  if (needle.length === 0) {
    return 0;
  }
  let count = 0;
  let pos = 0;
  while ((pos = haystack.indexOf(needle, pos)) !== -1) {
    count += 1;
    pos += needle.length;
  }
  return count;
}

function rewriteImportsForDataEsm(source: string, moduleUrl: string): string {
  return source.replace(
    /(from\s+['"]|import\s*\(\s*['"])([^'"]+)(['"])/g,
    (_full, prefix: string, specifier: string, suffix: string) => {
      if (specifier.startsWith('.')) {
        return `${prefix}${new URL(specifier, moduleUrl).href}${suffix}`;
      }
      if (specifier.startsWith('@taxir/')) {
        return `${prefix}${import.meta.resolve(specifier)}${suffix}`;
      }
      return `${prefix}${specifier}${suffix}`;
    }
  );
}

/**
 * Loads a compiled `dist/` ESM module in memory via `data:text/javascript;base64,...` after
 * applying a strictly unique single-occurrence string replacement. Throws immediately on empty
 * snippet, identical replacement, missing snippet, multi-occurrence snippet, or no-op output.
 */
export async function importMutatedDistModuleStrict<T>(
  packageEntry: '@taxir/calc' | '@taxir/lint',
  relativeDistPath: string,
  searchText: string,
  replaceText: string
): Promise<T> {
  if (searchText.length === 0 || searchText === replaceText) {
    throw new Error(`Invalid no-op mutation specification for ${relativeDistPath}`);
  }
  const pkgIndexUrl = import.meta.resolve(packageEntry);
  const targetUrl = new URL(relativeDistPath, pkgIndexUrl).href;
  const original = readFileSync(fileURLToPath(targetUrl), 'utf8');
  const occurrences = countOccurrences(original, searchText);
  if (occurrences !== 1) {
    throw new Error(
      `Mutation target snippet in ${relativeDistPath} must match exactly once, found ${occurrences}: ${JSON.stringify(searchText)}`
    );
  }
  const mutated = original.replace(searchText, () => replaceText);
  if (mutated === original) {
    throw new Error(`No-op mutation in ${relativeDistPath}`);
  }
  const rewritten = rewriteImportsForDataEsm(mutated, targetUrl);
  const dataUrl = `data:text/javascript;base64,${Buffer.from(rewritten, 'utf8').toString('base64')}`;
  return (await import(/* @vite-ignore */ dataUrl)) as T;
}

/**
 * Deep-clones the TY 2025 ruleset, applies `mutator`, and throws immediately if the
 * serialized ruleset is unchanged (strict zero-no-op guard).
 */
export function mutateRuleset2025(
  base2025: TaxYearRuleset,
  id: string,
  mutator: (ruleset: TaxYearRuleset) => void
): TaxYearRuleset {
  const cloned = structuredClone(base2025);
  const before = JSON.stringify(cloned);
  mutator(cloned);
  if (JSON.stringify(cloned) === before) {
    throw new Error(`No-op ruleset mutation in ${id}`);
  }
  return cloned;
}

function parseCorpusCase(raw: TaxIRReturnInputRaw): TaxIRReturnInput {
  const parsed = TaxIRReturnInputSchema.parse(raw);
  assertNoForbiddenIdentityKeys(parsed);
  return parsed;
}

function buildTy2025Return(overrides: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInput {
  return parseCorpusCase({
    schemaVersion: SCHEMA_VERSION,
    taxYear: 2025,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      ...overrides.header,
    },
    income: {
      w2: [],
      interest1099: [],
      dividends1099: [],
      retirement1099R: [],
      scheduleC: [],
      scheduleERentals: [],
      esppDispositions: [],
      ...overrides.income,
    },
    deductions: {
      method: 'STANDARD',
      ...overrides.deductions,
    },
    payments: {
      ...overrides.payments,
    },
    ...(overrides.dependents !== undefined ? { dependents: overrides.dependents } : {}),
    ...(overrides.selfEmployment !== undefined ? { selfEmployment: overrides.selfEmployment } : {}),
    ...(overrides.passiveActivity !== undefined
      ? { passiveActivity: overrides.passiveActivity }
      : {}),
    ...(overrides.adjustments !== undefined ? { adjustments: overrides.adjustments } : {}),
    ...(overrides.amt !== undefined ? { amt: overrides.amt } : {}),
    ...(overrides.niit !== undefined ? { niit: overrides.niit } : {}),
    ...(overrides.extension4868 !== undefined ? { extension4868: overrides.extension4868 } : {}),
    ...(overrides.form2555 !== undefined ? { form2555: overrides.form2555 } : {}),
    ...(overrides.form1116 !== undefined ? { form1116: overrides.form1116 } : {}),
    ...(overrides.form8938 !== undefined ? { form8938: overrides.form8938 } : {}),
    ...(overrides.form8606 !== undefined ? { form8606: overrides.form8606 } : {}),
    ...(overrides.scheduleB !== undefined ? { scheduleB: overrides.scheduleB } : {}),
  });
}

// ============================================================================
// Self-Contained Hardcoded TY 2025 Corpus (ESPP [5] + Tier 2 [15] + Tier 3 [21+])
// ============================================================================

const CORPUS_ESPP_01 = buildTy2025Return({
  income: {
    esppDispositions: [
      {
        espp_ref: esppRef('espp_qual_frac'),
        dateOptionGranted: '2022-07-01',
        dateOptionExercised: '2024-01-15',
        dateSold: '2025-03-10',
        grantDateFmvPerShareCents: cents(10_000),
        exerciseDateFmvPerShareCents: cents(14_000),
        exercisePricePerShareCents: cents(9_001),
        box8GrantDateExercisePricePerShareCents: cents(8_501),
        sharesSoldMicros: 10_500_000,
        proceedsCents: cents(168_000),
        receivedForm1099BInd: true,
        basisReportedToIrsInd: true,
        reported1099BCostBasisCents: cents(94_511),
        ordinaryIncomeIncludedInW2Box1Ind: false,
      },
    ],
  },
});

const CORPUS_ESPP_02 = buildTy2025Return({
  income: {
    esppDispositions: [
      {
        espp_ref: esppRef('espp_grant_anniv'),
        dateOptionGranted: '2023-06-15',
        dateOptionExercised: '2024-01-15',
        dateSold: '2025-06-15',
        grantDateFmvPerShareCents: cents(10_000),
        exerciseDateFmvPerShareCents: cents(15_000),
        exercisePricePerShareCents: cents(8_500),
        sharesSoldMicros: 10_000_000,
        proceedsCents: cents(160_000),
        ordinaryIncomeIncludedInW2Box1Ind: false,
      },
      {
        espp_ref: esppRef('espp_ex_anniv'),
        dateOptionGranted: '2023-01-10',
        dateOptionExercised: '2024-06-20',
        dateSold: '2025-06-20',
        grantDateFmvPerShareCents: cents(10_000),
        exerciseDateFmvPerShareCents: cents(13_000),
        exercisePricePerShareCents: cents(8_500),
        sharesSoldMicros: 10_000_000,
        proceedsCents: cents(140_000),
        ordinaryIncomeIncludedInW2Box1Ind: false,
      },
    ],
  },
});

const CORPUS_ESPP_03 = buildTy2025Return({
  income: {
    esppDispositions: [
      {
        espp_ref: esppRef('espp_title_delay'),
        dateOptionGranted: '2022-06-01',
        dateOptionExercised: '2024-01-10',
        dateLegalTitleTransferred: '2024-01-15',
        dateSold: '2025-01-12',
        grantDateFmvPerShareCents: cents(10_000),
        exerciseDateFmvPerShareCents: cents(14_000),
        exercisePricePerShareCents: cents(8_500),
        sharesSoldMicros: 10_000_000,
        proceedsCents: cents(150_000),
        ordinaryIncomeIncludedInW2Box1Ind: false,
      },
    ],
  },
});

const CORPUS_ESPP_04 = buildTy2025Return({
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_espp'),
        employer_ref: employerRef('emp_espp'),
        box1WagesCents: cents(10_000_000),
        box5MedicareWagesCents: cents(10_000_000),
      },
    ],
    esppDispositions: [
      {
        espp_ref: esppRef('espp_gain_cap_w2'),
        employer_ref: employerRef('emp_espp'),
        dateOptionGranted: '2022-01-10',
        dateOptionExercised: '2023-06-10',
        dateSold: '2025-04-01',
        grantDateFmvPerShareCents: cents(10_000),
        exerciseDateFmvPerShareCents: cents(12_000),
        exercisePricePerShareCents: cents(8_500),
        sharesSoldMicros: 100_000_000,
        proceedsCents: cents(900_000),
        reported1099BCostBasisCents: cents(850_000),
        ordinaryIncomeIncludedInW2Box1Ind: true,
        w2Box1ReportedOrdinaryIncomeCents: cents(50_100),
      },
      {
        espp_ref: esppRef('espp_wash_sameday'),
        employer_ref: employerRef('emp_espp'),
        dateOptionGranted: '2024-07-01',
        dateOptionExercised: '2025-02-01',
        dateLegalTitleTransferred: '2025-02-01',
        dateSold: '2025-02-01',
        grantDateFmvPerShareCents: cents(10_000),
        exerciseDateFmvPerShareCents: cents(12_000),
        exercisePricePerShareCents: cents(8_500),
        sharesSoldMicros: 10_000_000,
        proceedsCents: cents(110_000),
        reported1099BCostBasisCents: cents(85_000),
        washSaleDisallowedCents: cents(5_000),
        ordinaryIncomeIncludedInW2Box1Ind: false,
      },
    ],
  },
});

const CORPUS_ESPP_05 = buildTy2025Return({
  income: {
    esppDispositions: [
      {
        espp_ref: esppRef('espp_deep_disc'),
        dateOptionGranted: '2024-01-01',
        dateOptionExercised: '2024-07-01',
        dateSold: '2025-03-01',
        grantDateFmvPerShareCents: cents(10_000),
        exerciseDateFmvPerShareCents: cents(10_000),
        exercisePricePerShareCents: cents(8_000),
        sharesSoldMicros: 10_000_000,
        proceedsCents: cents(110_000),
        ordinaryIncomeIncludedInW2Box1Ind: false,
      },
    ],
  },
});

// Tier 2 Corpus (15 Cases)
const CORPUS_T2C_01 = buildTy2025Return({
  income: {
    scheduleERentals: [
      {
        rental_ref: rentalRef('rent_14day'),
        propertyType: 'SINGLE_FAMILY',
        fairRentalDays: 100,
        personalUseDays: 14,
        rentsReceivedCents: cents(1_000_000),
        repairsCents: cents(1_500_000),
      },
      {
        rental_ref: rentalRef('rent_15day'),
        propertyType: 'VACATION_SHORT_TERM',
        fairRentalDays: 15,
        personalUseDays: 20,
        rentsReceivedCents: cents(600_000),
        repairsCents: cents(200_000),
      },
      {
        rental_ref: rentalRef('rent_normal'),
        propertyType: 'SINGLE_FAMILY',
        fairRentalDays: 300,
        personalUseDays: 0,
        rentsReceivedCents: cents(1_200_000),
        repairsCents: cents(400_000),
      },
    ],
  },
});

const CORPUS_T2C_02 = buildTy2025Return({
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_t2_02'),
        employer_ref: employerRef('emp_t2_02'),
        box1WagesCents: cents(7_000_000),
        box5MedicareWagesCents: cents(7_000_000),
      },
    ],
    scheduleC: [
      {
        biz_ref: bizRef('biz_pal'),
        principalBusinessActivityCd: '541511',
        grossReceiptsCents: cents(4_000_000),
      },
    ],
    scheduleERentals: [
      {
        rental_ref: rentalRef('rent_active'),
        propertyType: 'SINGLE_FAMILY',
        activeParticipationInd: true,
        rentsReceivedCents: cents(1_200_000),
        mortgageInterestPaidBanksCents: cents(4_200_000),
      },
    ],
  },
  form8606: [
    {
      owner: 'TAXPAYER',
      totalRothConversionsCents: cents(1_500_000),
    },
  ],
});

const CORPUS_T2C_03A = buildTy2025Return({
  header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_t2_03a'),
        employer_ref: employerRef('emp_t2_03a'),
        box1WagesCents: cents(4_000_000),
        box5MedicareWagesCents: cents(4_000_000),
      },
    ],
    scheduleERentals: [
      {
        rental_ref: rentalRef('rent_mfs'),
        propertyType: 'SINGLE_FAMILY',
        activeParticipationInd: true,
        rentsReceivedCents: cents(500_000),
        repairsCents: cents(1_500_000),
      },
    ],
  },
  passiveActivity: { mfsLivedApartAllYearInd: false },
});

const CORPUS_T2C_03B = buildTy2025Return({
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_t2_03b'),
        employer_ref: employerRef('emp_t2_03b'),
        box1WagesCents: cents(6_000_000),
        box5MedicareWagesCents: cents(6_000_000),
      },
    ],
    scheduleERentals: [
      {
        rental_ref: rentalRef('rent_nonactive'),
        propertyType: 'SINGLE_FAMILY',
        activeParticipationInd: false,
        rentsReceivedCents: cents(500_000),
        repairsCents: cents(1_500_000),
      },
    ],
  },
});

const CORPUS_T2C_04 = buildTy2025Return({
  header: { filingStatus: 'QSS', taxpayerAgeBand: '24_to_54' },
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_t2_04'),
        employer_ref: employerRef('emp_t2_04'),
        box1WagesCents: cents(18_000_000),
        box5MedicareWagesCents: cents(18_000_000),
        box6MedicareTaxWithheldCents: cents(311_000),
      },
    ],
    scheduleC: [
      {
        biz_ref: bizRef('biz_qss'),
        principalBusinessActivityCd: '541511',
        grossReceiptsCents: cents(6_000_000),
      },
    ],
  },
});

const CORPUS_T2C_05 = buildTy2025Return({
  header: { filingStatus: 'QSS', taxpayerAgeBand: '24_to_54' },
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_t2_05'),
        employer_ref: employerRef('emp_t2_05'),
        box1WagesCents: cents(22_000_000),
        box5MedicareWagesCents: cents(22_000_000),
      },
    ],
    interest1099: [
      {
        payer_ref: payerRef('pay_t2_05'),
        box1InterestIncomeCents: cents(6_000_000),
      },
    ],
  },
  deductions: {
    method: 'STANDARD',
    itemized: {
      investmentInterestCents: cents(1_000_000),
    },
  },
});

const CORPUS_T2C_06 = buildTy2025Return({
  header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_t2_06'),
        employer_ref: employerRef('emp_t2_06'),
        box1WagesCents: cents(22_000_000),
        box5MedicareWagesCents: cents(22_000_000),
      },
    ],
    interest1099: [
      {
        payer_ref: payerRef('pay_t2_06'),
        box1InterestIncomeCents: cents(4_000_000),
      },
    ],
  },
  form2555: [
    {
      owner: 'TAXPAYER',
      employer_ref: employerRef('emp_t2_06'),
      employerTypeCd: 'FOREIGN_ENTITY',
      taxHomeCountryCd: 'GB',
      taxHomeEstablishedDt: '2022-01-01',
      qualificationTest: 'BONA_FIDE_RESIDENCE',
      qualifyingDaysInTaxYear: 365,
      foreignEmployerWagesCents: cents(22_000_000),
      employerProvidedHousingCents: cents(5_000_000),
      qualifiedHousingExpensesCents: cents(5_000_000),
      housingLocalityCd: 'GB_LONDON',
      claimsHousingExclusionOrDeductionInd: true,
    },
  ],
});

const CORPUS_T2C_07A = buildTy2025Return({
  header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_t2_07a'),
        employer_ref: employerRef('emp_t2_07a'),
        box1WagesCents: cents(10_000_000),
        box5MedicareWagesCents: cents(10_000_000),
      },
    ],
  },
  amt: { otherAmtAdjustmentsCents: cents(8_000_000) },
});

const CORPUS_T2C_07B = buildTy2025Return({
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_t2_07b'),
        employer_ref: employerRef('emp_t2_07b'),
        box1WagesCents: cents(35_000_000),
        box5MedicareWagesCents: cents(35_000_000),
      },
    ],
  },
  deductions: {
    method: 'ITEMIZED',
    itemized: {
      stateAndLocalIncomeOrSalesTaxCents: cents(4_000_000),
      mortgageInterestLine8aCents: cents(1_500_000),
    },
  },
  amt: { otherAmtAdjustmentsCents: cents(6_000_000) },
});

const CORPUS_T2C_08 = buildTy2025Return({
  header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_t2_08'),
        employer_ref: employerRef('emp_t2_08'),
        box1WagesCents: cents(90_000_000),
        box5MedicareWagesCents: cents(90_000_000),
      },
    ],
    dividends1099: [
      {
        payer_ref: payerRef('pay_t2_08'),
        box1aOrdinaryDividendsCents: cents(50_000_000),
        box1bQualifiedDividendsCents: cents(50_000_000),
      },
    ],
  },
  deductions: {
    method: 'ITEMIZED',
    itemized: {
      stateAndLocalIncomeOrSalesTaxCents: cents(4_000_000),
      mortgageInterestLine8aCents: cents(2_500_000),
    },
  },
  amt: { otherAmtAdjustmentsCents: cents(15_000_000) },
});

const CORPUS_T2C_09 = buildTy2025Return({
  header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_t2_09'),
        employer_ref: employerRef('emp_t2_09'),
        box1WagesCents: cents(60_000_000),
        box5MedicareWagesCents: cents(60_000_000),
      },
    ],
  },
  amt: { otherAmtAdjustmentsCents: cents(45_000_000) },
});

const CORPUS_T2C_10A = buildTy2025Return({
  header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_t2_10a'),
        employer_ref: employerRef('emp_t2_10a'),
        box1WagesCents: cents(13_000_000),
        box5MedicareWagesCents: cents(13_000_000),
      },
    ],
    dividends1099: [
      {
        payer_ref: payerRef('pay_t2_10a'),
        box1aOrdinaryDividendsCents: cents(24_000_000),
        box1bQualifiedDividendsCents: cents(24_000_000),
      },
    ],
  },
  deductions: {
    method: 'ITEMIZED',
    itemized: {
      stateAndLocalIncomeOrSalesTaxCents: cents(4_000_000),
      mortgageInterestLine8aCents: cents(2_500_000),
    },
  },
  amt: { otherAmtAdjustmentsCents: cents(10_000_000) },
  form2555: [
    {
      owner: 'TAXPAYER',
      employer_ref: employerRef('emp_t2_10a'),
      employerTypeCd: 'FOREIGN_ENTITY',
      taxHomeCountryCd: 'GB',
      taxHomeEstablishedDt: '2022-01-01',
      qualificationTest: 'BONA_FIDE_RESIDENCE',
      qualifyingDaysInTaxYear: 365,
      foreignEmployerWagesCents: cents(13_000_000),
      claimsHousingExclusionOrDeductionInd: false,
    },
  ],
});

const CORPUS_T2C_10B = buildTy2025Return({
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_t2_10b'),
        employer_ref: employerRef('emp_t2_10b'),
        box1WagesCents: cents(25_000_000),
        box5MedicareWagesCents: cents(25_000_000),
      },
    ],
    dividends1099: [
      {
        payer_ref: payerRef('pay_t2_10b'),
        box1aOrdinaryDividendsCents: cents(4_000_000),
        box1bQualifiedDividendsCents: ZERO_CENTS,
        box7ForeignTaxPaidCents: cents(600_000),
        foreignCountryCd: 'GB',
      },
    ],
  },
  amt: { otherAmtAdjustmentsCents: cents(8_000_000) },
  form1116: {
    electDirectCreditSec904jInd: false,
    baskets: [
      {
        incomeCategoryCd: 'PASSIVE',
        items: [
          {
            foreignCountryCd: 'GB',
            grossForeignIncomeCents: cents(4_000_000),
            foreignTaxesPaidOrAccruedCents: cents(600_000),
          },
        ],
      },
    ],
  },
});

const CORPUS_T2C_10C = buildTy2025Return({
  header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_t2_10c'),
        employer_ref: employerRef('emp_t2_10c'),
        box1WagesCents: cents(30_000_000),
        box5MedicareWagesCents: cents(30_000_000),
      },
    ],
  },
  amt: { otherAmtAdjustmentsCents: cents(12_000_000) },
  form2555: [
    {
      owner: 'TAXPAYER',
      employer_ref: employerRef('emp_t2_10c'),
      employerTypeCd: 'FOREIGN_ENTITY',
      taxHomeCountryCd: 'GB',
      taxHomeEstablishedDt: '2022-01-01',
      qualificationTest: 'BONA_FIDE_RESIDENCE',
      qualifyingDaysInTaxYear: 365,
      foreignEmployerWagesCents: cents(30_000_000),
      claimsHousingExclusionOrDeductionInd: false,
    },
  ],
});

const CORPUS_T2C_11 = buildTy2025Return({
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_t2_11'),
        employer_ref: employerRef('emp_t2_11'),
        box1WagesCents: cents(8_000_000),
        box2FedTaxWithheldCents: cents(1_500_000),
        box5MedicareWagesCents: cents(8_000_000),
      },
    ],
  },
  extension4868: {
    requestingExtensionInd: true,
    estimatedTotalTaxLiabilityCents: cents(1_000_000),
    amountPaidWithExtensionCents: ZERO_CENTS,
  },
});

// Tier 3 & Cross-Form Corpus
const C_F2555_PPT330 = buildTy2025Return({
  header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
  form2555: [
    {
      owner: 'TAXPAYER',
      employerTypeCd: 'FOREIGN_ENTITY',
      taxHomeCountryCd: 'GB',
      taxHomeEstablishedDt: '2022-01-01',
      qualificationTest: 'PHYSICAL_PRESENCE',
      qualifyingDaysInTaxYear: 330,
      foreignEmployerWagesCents: cents(15_000_000),
      claimsHousingExclusionOrDeductionInd: false,
    },
  ],
});

const C_F2555_USGOVT = buildTy2025Return({
  header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
  form2555: [
    {
      owner: 'TAXPAYER',
      employerTypeCd: 'US_GOVT',
      taxHomeCountryCd: 'DE',
      taxHomeEstablishedDt: '2022-01-01',
      qualificationTest: 'BONA_FIDE_RESIDENCE',
      qualifyingDaysInTaxYear: 365,
      foreignEmployerWagesCents: cents(12_000_000),
      claimsHousingExclusionOrDeductionInd: false,
    },
  ],
});

const C_F2555_REVOKED = buildTy2025Return({
  header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
  form2555: [
    {
      owner: 'TAXPAYER',
      employerTypeCd: 'FOREIGN_ENTITY',
      taxHomeCountryCd: 'FR',
      taxHomeEstablishedDt: '2022-01-01',
      qualificationTest: 'BONA_FIDE_RESIDENCE',
      qualifyingDaysInTaxYear: 365,
      foreignEmployerWagesCents: cents(11_000_000),
      revokedPriorFeieWithin5YearsInd: true,
      claimsHousingExclusionOrDeductionInd: false,
    },
  ],
});

const C_F2555_LONDON = buildTy2025Return({
  header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
  form2555: [
    {
      owner: 'TAXPAYER',
      employerTypeCd: 'FOREIGN_ENTITY',
      taxHomeCountryCd: 'GB',
      taxHomeEstablishedDt: '2022-01-01',
      qualificationTest: 'BONA_FIDE_RESIDENCE',
      qualifyingDaysInTaxYear: 365,
      foreignEmployerWagesCents: cents(18_000_000),
      employerProvidedHousingCents: cents(7_000_000),
      qualifiedHousingExpensesCents: cents(7_000_000),
      housingLocalityCd: 'GB_LONDON',
      claimsHousingExclusionOrDeductionInd: true,
    },
  ],
});

const C_F2555_ZURICH = buildTy2025Return({
  header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
  form2555: [
    {
      owner: 'TAXPAYER',
      employerTypeCd: 'FOREIGN_ENTITY',
      taxHomeCountryCd: 'CH',
      taxHomeEstablishedDt: '2022-01-01',
      qualificationTest: 'BONA_FIDE_RESIDENCE',
      qualifyingDaysInTaxYear: 365,
      foreignEmployerWagesCents: cents(15_000_000),
      employerProvidedHousingCents: cents(4_500_000),
      qualifiedHousingExpensesCents: cents(4_500_000),
      housingLocalityCd: 'CH_ZURICH',
      claimsHousingExclusionOrDeductionInd: true,
    },
  ],
});

const C_F2555_DISALLOWED = buildTy2025Return({
  header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
  form2555: [
    {
      owner: 'TAXPAYER',
      employerTypeCd: 'SELF_EMPLOYED',
      taxHomeCountryCd: 'JP',
      taxHomeEstablishedDt: '2022-01-01',
      qualificationTest: 'BONA_FIDE_RESIDENCE',
      qualifyingDaysInTaxYear: 365,
      foreignSelfEmploymentIncomeCents: cents(13_000_000),
      allocableDeductionsCents: cents(1_000_000),
      claimsHousingExclusionOrDeductionInd: false,
    },
  ],
});

const C_F1116_904J_SINGLE = buildTy2025Return({
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_1'),
        employer_ref: employerRef('emp_1'),
        box1WagesCents: cents(10_000_000),
      },
    ],
    dividends1099: [
      {
        payer_ref: payerRef('pay_1'),
        box1aOrdinaryDividendsCents: cents(1_000_000),
        box7ForeignTaxPaidCents: cents(30_000),
        foreignCountryCd: 'CA',
      },
    ],
  },
  form1116: { electDirectCreditSec904jInd: true, baskets: [] },
});

const C_F1116_904J_MFJ = buildTy2025Return({
  header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_1'),
        employer_ref: employerRef('emp_1'),
        box1WagesCents: cents(15_000_000),
      },
    ],
    dividends1099: [
      {
        payer_ref: payerRef('pay_1'),
        box1aOrdinaryDividendsCents: cents(2_000_000),
        box7ForeignTaxPaidCents: cents(60_000),
        foreignCountryCd: 'GB',
      },
    ],
  },
  form1116: { electDirectCreditSec904jInd: true, baskets: [] },
});

const C_F1116_SANCTIONED = buildTy2025Return({
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_1'),
        employer_ref: employerRef('emp_1'),
        box1WagesCents: cents(10_000_000),
      },
    ],
  },
  form1116: {
    electDirectCreditSec904jInd: false,
    baskets: [
      {
        incomeCategoryCd: 'GENERAL',
        items: [
          {
            foreignCountryCd: 'IR',
            grossForeignIncomeCents: cents(4_000_000),
            foreignTaxesPaidOrAccruedCents: cents(500_000),
            isSanctionedSec901jCountryInd: false,
          },
        ],
      },
    ],
  },
});

const C_F1116_2555_SCALEDOWN = buildTy2025Return({
  header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_1'),
        employer_ref: employerRef('emp_1'),
        box1WagesCents: cents(20_000_000),
      },
    ],
  },
  form2555: [
    {
      owner: 'TAXPAYER',
      employerTypeCd: 'FOREIGN_ENTITY',
      taxHomeCountryCd: 'GB',
      taxHomeEstablishedDt: '2022-01-01',
      qualificationTest: 'BONA_FIDE_RESIDENCE',
      qualifyingDaysInTaxYear: 365,
      foreignEmployerWagesCents: cents(20_000_000),
      claimsHousingExclusionOrDeductionInd: false,
    },
  ],
  form1116: {
    electDirectCreditSec904jInd: false,
    baskets: [
      {
        incomeCategoryCd: 'GENERAL',
        items: [
          {
            foreignCountryCd: 'GB',
            grossForeignIncomeCents: cents(7_000_000),
            foreignTaxesPaidOrAccruedCents: cents(2_000_000),
            isForeignEarnedIncomeSubjectTo2555Ind: true,
          },
        ],
      },
    ],
  },
});

const C_F1116_FIFO_10YR = buildTy2025Return({
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_1'),
        employer_ref: employerRef('emp_1'),
        box1WagesCents: cents(15_000_000),
      },
    ],
  },
  form1116: {
    electDirectCreditSec904jInd: false,
    baskets: [
      {
        incomeCategoryCd: 'GENERAL',
        items: [
          {
            foreignCountryCd: 'DE',
            grossForeignIncomeCents: cents(5_000_000),
            foreignTaxesPaidOrAccruedCents: cents(100_000),
          },
        ],
        priorCarryforwards: [
          { originTaxYear: 2015, remainingCarryforwardCents: cents(200_000) },
          { originTaxYear: 2017, remainingCarryforwardCents: cents(150_000) },
        ],
      },
    ],
  },
});

const C_F1116_TWO_BASKETS_HEADROOM = buildTy2025Return({
  form1116: {
    electDirectCreditSec904jInd: false,
    baskets: [
      {
        incomeCategoryCd: 'GENERAL',
        items: [
          {
            foreignCountryCd: 'GB',
            grossForeignIncomeCents: cents(5_000_000),
            foreignTaxesPaidOrAccruedCents: cents(800_000),
          },
        ],
      },
      {
        incomeCategoryCd: 'PASSIVE',
        items: [
          {
            foreignCountryCd: 'CA',
            grossForeignIncomeCents: cents(5_000_000),
            foreignTaxesPaidOrAccruedCents: cents(800_000),
          },
        ],
      },
    ],
  },
});

const C_F1116_AMTFTC_SALT = buildTy2025Return({
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_1'),
        employer_ref: employerRef('emp_1'),
        box1WagesCents: cents(20_000_000),
      },
    ],
  },
  deductions: {
    method: 'ITEMIZED',
    itemized: {
      stateAndLocalIncomeOrSalesTaxCents: cents(4_000_000),
      mortgageInterestLine8aCents: cents(1_000_000),
    },
  },
  amt: { otherAmtAdjustmentsCents: cents(15_000_000) },
  form1116: {
    electDirectCreditSec904jInd: false,
    baskets: [
      {
        incomeCategoryCd: 'GENERAL',
        items: [
          {
            foreignCountryCd: 'DE',
            grossForeignIncomeCents: cents(10_000_000),
            foreignTaxesPaidOrAccruedCents: cents(4_000_000),
          },
        ],
      },
    ],
  },
});

const C_F1116_WSLINE2B_QD = buildTy2025Return({
  header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_1'),
        employer_ref: employerRef('emp_1'),
        box1WagesCents: cents(15_000_000),
      },
    ],
    dividends1099: [
      {
        payer_ref: payerRef('pay_1'),
        box1aOrdinaryDividendsCents: cents(5_000_000),
        box1bQualifiedDividendsCents: cents(5_000_000),
        box7ForeignTaxPaidCents: cents(1_000_000),
        foreignCountryCd: 'GB',
      },
    ],
  },
  form2555: [
    {
      owner: 'TAXPAYER',
      employerTypeCd: 'FOREIGN_ENTITY',
      taxHomeCountryCd: 'GB',
      taxHomeEstablishedDt: '2022-01-01',
      qualificationTest: 'BONA_FIDE_RESIDENCE',
      qualifyingDaysInTaxYear: 365,
      foreignEmployerWagesCents: cents(13_000_000),
      claimsHousingExclusionOrDeductionInd: false,
    },
  ],
  form1116: {
    electDirectCreditSec904jInd: false,
    baskets: [
      {
        incomeCategoryCd: 'PASSIVE',
        items: [
          {
            foreignCountryCd: 'GB',
            grossForeignIncomeCents: cents(5_000_000),
            grossForeignQualifiedDividendsAndLtcgCents: cents(5_000_000),
            foreignTaxesPaidOrAccruedCents: cents(1_000_000),
          },
        ],
      },
    ],
  },
});

const C_F1040_PASS5_AMT_FTC = buildTy2025Return({
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_1'),
        employer_ref: employerRef('emp_1'),
        box1WagesCents: cents(10_000_000),
      },
    ],
  },
  amt: { otherAmtAdjustmentsCents: cents(25_000_000) },
  form1116: {
    electDirectCreditSec904jInd: false,
    baskets: [
      {
        incomeCategoryCd: 'GENERAL',
        items: [
          {
            foreignCountryCd: 'DE',
            grossForeignIncomeCents: cents(10_000_000),
            foreignTaxesPaidOrAccruedCents: cents(3_000_000),
          },
        ],
      },
    ],
  },
});

const C_F1040_F8960_NIIT_2555 = buildTy2025Return({
  header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
  income: {
    w2: [
      {
        w2_ref: w2Ref('w2_1'),
        employer_ref: employerRef('emp_1'),
        box1WagesCents: cents(18_000_000),
      },
    ],
    interest1099: [
      {
        payer_ref: payerRef('pay_1'),
        box1InterestIncomeCents: cents(3_000_000),
      },
    ],
  },
  form2555: [
    {
      owner: 'TAXPAYER',
      employerTypeCd: 'FOREIGN_ENTITY',
      taxHomeCountryCd: 'GB',
      taxHomeEstablishedDt: '2022-01-01',
      qualificationTest: 'BONA_FIDE_RESIDENCE',
      qualifyingDaysInTaxYear: 365,
      foreignEmployerWagesCents: cents(14_000_000),
      employerProvidedHousingCents: cents(4_000_000),
      qualifiedHousingExpensesCents: cents(4_000_000),
      housingLocalityCd: 'GB_LONDON',
      claimsHousingExclusionOrDeductionInd: true,
    },
  ],
});

const C_F8938_EXACT_50K = buildTy2025Return({
  form8938: {
    qualifiesAbroadThresholdInd: false,
    assets: [
      {
        asset_ref: assetRef('asset_1'),
        assetClass: 'DEPOSIT_ACCOUNT',
        institutionCountryCd: 'GB',
        yearEndValueCents: cents(5_000_000),
        maxValueCents: cents(7_500_000),
      },
    ],
  },
});

const C_F8938_ABOVE_50K = buildTy2025Return({
  form8938: {
    qualifiesAbroadThresholdInd: false,
    assets: [
      {
        asset_ref: assetRef('asset_1'),
        assetClass: 'DEPOSIT_ACCOUNT',
        institutionCountryCd: 'GB',
        yearEndValueCents: cents(5_500_000),
        maxValueCents: cents(5_500_000),
      },
    ],
  },
});

const C_F8938_EXACT_10K = buildTy2025Return({
  form8938: {
    qualifiesAbroadThresholdInd: false,
    assets: [
      {
        asset_ref: assetRef('asset_1'),
        assetClass: 'DEPOSIT_ACCOUNT',
        institutionCountryCd: 'CA',
        yearEndValueCents: cents(1_000_000),
        maxValueCents: cents(1_000_000),
      },
    ],
  },
});

const C_F8606_RATIO_HALFUP = buildTy2025Return({
  form8606: [
    {
      owner: 'TAXPAYER',
      nondeductibleContributionsCents: cents(700_000),
      yearEndTradSepSimpleIraValueCents: cents(350_000),
      totalRothConversionsCents: cents(700_000),
    },
  ],
});

const C_F8606_BASIS_CAP = buildTy2025Return({
  form8606: [
    {
      owner: 'TAXPAYER',
      nondeductibleContributionsCents: cents(50_100),
      yearEndTradSepSimpleIraValueCents: ZERO_CENTS,
      totalNonConversionDistributionsCents: cents(50_000),
      totalRothConversionsCents: cents(50_000),
    },
  ],
});

const C_F8606_LINE4_POST = buildTy2025Return({
  form8606: [
    {
      owner: 'TAXPAYER',
      nondeductibleContributionsCents: cents(700_000),
      contributionsMadeBetweenJan1AndFilingDeadlineCents: cents(700_000),
      totalRothConversionsCents: cents(1_000_000),
    },
  ],
});

const C_F8606_LIMIT_UNDER50 = buildTy2025Return({
  form8606: [
    {
      owner: 'TAXPAYER',
      age50OrOlderInd: false,
      nondeductibleContributionsCents: cents(720_000),
    },
  ],
});

const C_F8606_LIMIT_AGE50 = buildTy2025Return({
  header: { filingStatus: 'SINGLE', taxpayerAgeBand: '55_to_64' },
  form8606: [
    {
      owner: 'TAXPAYER',
      age50OrOlderInd: true,
      nondeductibleContributionsCents: cents(805_000),
    },
  ],
});

const C_F1099R_BACKDOOR_RECONCILE = buildTy2025Return({
  income: {
    retirement1099R: [
      {
        f1099r_ref: f1099rRef('r_1'),
        payer_ref: payerRef('pay_1'),
        owner: 'TAXPAYER',
        box1GrossDistributionCents: cents(700_000),
        box2aTaxableAmountCents: cents(700_000),
        box7DistributionCodeTxt: '2',
        iraSepSimpleInd: true,
        isRolloverInd: false,
      },
    ],
  },
  form8606: [
    {
      owner: 'TAXPAYER',
      nondeductibleContributionsCents: cents(700_000),
      totalRothConversionsCents: cents(700_000),
    },
  ],
});

const C_F1099R_MFJ_SPOUSE = buildTy2025Return({
  header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
  income: {
    retirement1099R: [
      {
        f1099r_ref: f1099rRef('r_1'),
        payer_ref: payerRef('pay_1'),
        owner: 'TAXPAYER',
        box1GrossDistributionCents: cents(700_000),
        box2aTaxableAmountCents: cents(700_000),
        box7DistributionCodeTxt: '2',
        iraSepSimpleInd: true,
        isRolloverInd: false,
      },
      {
        f1099r_ref: f1099rRef('r_sp'),
        payer_ref: payerRef('pay_2'),
        owner: 'SPOUSE',
        box1GrossDistributionCents: cents(1_000_000),
        box2aTaxableAmountCents: cents(1_000_000),
        box7DistributionCodeTxt: '7',
        iraSepSimpleInd: true,
        isRolloverInd: false,
      },
    ],
  },
  form8606: [
    {
      owner: 'TAXPAYER',
      nondeductibleContributionsCents: cents(700_000),
      totalRothConversionsCents: cents(700_000),
    },
  ],
});

const C_F1099R_CODE_T = buildTy2025Return({
  income: {
    retirement1099R: [
      {
        f1099r_ref: f1099rRef('r_1'),
        payer_ref: payerRef('pay_1'),
        owner: 'TAXPAYER',
        box1GrossDistributionCents: cents(700_000),
        box2aTaxableAmountCents: cents(700_000),
        box7DistributionCodeTxt: '2',
        iraSepSimpleInd: true,
        isRolloverInd: false,
      },
      {
        f1099r_ref: f1099rRef('r_roth_t'),
        payer_ref: payerRef('pay_2'),
        owner: 'TAXPAYER',
        box1GrossDistributionCents: cents(500_000),
        box2aTaxableAmountCents: cents(150_000),
        box7DistributionCodeTxt: 'T',
        iraSepSimpleInd: true,
        isRolloverInd: false,
      },
    ],
  },
  form8606: [
    {
      owner: 'TAXPAYER',
      nondeductibleContributionsCents: cents(700_000),
      totalRothConversionsCents: cents(700_000),
    },
  ],
});

const C_F1099R_UNCOVERED_MISMATCH = buildTy2025Return({
  income: {
    retirement1099R: [
      {
        f1099r_ref: f1099rRef('r_1'),
        payer_ref: payerRef('pay_1'),
        owner: 'TAXPAYER',
        box1GrossDistributionCents: cents(500_000),
        box2aTaxableAmountCents: cents(500_000),
        box7DistributionCodeTxt: '7',
        iraSepSimpleInd: true,
        isRolloverInd: false,
      },
    ],
  },
  form8606: [
    {
      owner: 'TAXPAYER',
      nondeductibleContributionsCents: cents(700_000),
    },
  ],
});

const C_SCHA_163D = buildTy2025Return({
  income: {
    interest1099: [
      {
        payer_ref: payerRef('pay_int'),
        box1InterestIncomeCents: cents(400_000),
      },
    ],
    dividends1099: [
      {
        payer_ref: payerRef('pay_div'),
        box1aOrdinaryDividendsCents: cents(600_000),
        box1bQualifiedDividendsCents: cents(500_000),
      },
    ],
  },
  deductions: {
    method: 'ITEMIZED',
    itemized: {
      investmentInterestCents: cents(1_500_000),
    },
  },
});

// ============================================================================
// Baseline Evaluation Helpers (Returns null on pass, non-empty killReason on mismatch)
// ============================================================================

function checkEspp01(
  fn: typeof computeEsppTier1,
  ruleset: TaxYearRuleset
): string | null {
  const res = fn(CORPUS_ESPP_01, ruleset);
  const lot = res.dispositions[0];
  if (lot === undefined) return 'ESPP-01: missing disposition';
  if (lot.dispositionType !== 'QUALIFYING') return `ESPP-01: dispositionType=${lot.dispositionType} !== QUALIFYING`;
  if (lot.term !== 'LONG_TERM') return `ESPP-01: term=${lot.term} !== LONG_TERM`;
  if (lot.purchaseCostCents !== 94_511) return `ESPP-01: purchaseCostCents=${lot.purchaseCostCents} !== 94511`;
  if (lot.ordinaryIncomeCents !== 15_740) return `ESPP-01: ordinaryIncomeCents=${lot.ordinaryIncomeCents} !== 15740`;
  if (lot.adjustedBasisCents !== 110_251) return `ESPP-01: adjustedBasisCents=${lot.adjustedBasisCents} !== 110251`;
  if (lot.form8949AdjustmentCodes.join(',') !== 'B') return `ESPP-01: codes=${lot.form8949AdjustmentCodes.join(',')} !== B`;
  if (lot.form8949AdjustmentAmtCents !== -15_740) return `ESPP-01: adjAmt=${lot.form8949AdjustmentAmtCents} !== -15740`;
  if (lot.capitalGainOrLossCents !== 57_749) return `ESPP-01: capGain=${lot.capitalGainOrLossCents} !== 57749`;
  if (lot.schedule1Line8kAdditionCents !== 15_740) return `ESPP-01: line8k=${lot.schedule1Line8kAdditionCents} !== 15740`;
  return null;
}

function checkEspp02(
  fn: typeof computeEsppTier1,
  ruleset: TaxYearRuleset
): string | null {
  const res = fn(CORPUS_ESPP_02, ruleset);
  const grantLot = res.dispositions.find((d) => d.espp_ref === 'espp_grant_anniv');
  const exLot = res.dispositions.find((d) => d.espp_ref === 'espp_ex_anniv');
  if (grantLot === undefined || exLot === undefined) return 'ESPP-02: missing lots';
  if (grantLot.dispositionType !== 'DISQUALIFYING' || grantLot.term !== 'LONG_TERM' || grantLot.ordinaryIncomeCents !== 65_000) {
    return `ESPP-02 grant_anniv: (${grantLot.dispositionType}, ${grantLot.term}, ${grantLot.ordinaryIncomeCents})`;
  }
  if (exLot.dispositionType !== 'DISQUALIFYING' || exLot.term !== 'SHORT_TERM' || exLot.ordinaryIncomeCents !== 45_000) {
    return `ESPP-02 ex_anniv: (${exLot.dispositionType}, ${exLot.term}, ${exLot.ordinaryIncomeCents})`;
  }
  return null;
}

function checkEspp03(
  fn: typeof computeEsppTier1,
  ruleset: TaxYearRuleset
): string | null {
  const res = fn(CORPUS_ESPP_03, ruleset);
  const lot = res.dispositions[0];
  if (lot === undefined) return 'ESPP-03: missing lot';
  if (lot.dispositionType !== 'DISQUALIFYING' || lot.ordinaryIncomeCents !== 55_000) {
    return `ESPP-03: (${lot.dispositionType}, ${lot.ordinaryIncomeCents}) !== (DISQUALIFYING, 55000)`;
  }
  return null;
}

function checkEspp04Calc(
  fn: typeof computeEsppTier1,
  ruleset: TaxYearRuleset
): string | null {
  const res = fn(CORPUS_ESPP_04, ruleset);
  const capLot = res.dispositions.find((d) => d.espp_ref === 'espp_gain_cap_w2');
  const washLot = res.dispositions.find((d) => d.espp_ref === 'espp_wash_sameday');
  if (capLot === undefined || washLot === undefined) return 'ESPP-04: missing lots';
  if (capLot.dispositionType !== 'QUALIFYING' || capLot.ordinaryIncomeCents !== 50_000 || capLot.schedule1Line8kAdditionCents !== 0) {
    return `ESPP-04 gain_cap_w2: (${capLot.dispositionType}, ord=${capLot.ordinaryIncomeCents}, 8k=${capLot.schedule1Line8kAdditionCents})`;
  }
  if (
    washLot.dispositionType !== 'DISQUALIFYING' ||
    washLot.ordinaryIncomeCents !== 35_000 ||
    washLot.form8949AdjustmentCodes.join(',') !== 'B,W' ||
    washLot.form8949AdjustmentAmtCents !== -30_000 ||
    washLot.capitalGainOrLossCents !== -5_000
  ) {
    return `ESPP-04 wash_sameday: codes=${washLot.form8949AdjustmentCodes.join(',')} adj=${washLot.form8949AdjustmentAmtCents} cap=${washLot.capitalGainOrLossCents}`;
  }
  return null;
}

function checkEspp04Lint(
  fn: typeof evaluateEsppLint,
  ruleset: TaxYearRuleset
): string | null {
  const codes = fn(CORPUS_ESPP_04, ruleset).map((f) => f.code);
  if (codes.join(',') !== 'INFO_ESPP_SCHEDULE_1_LINE_8K_APPLIED') {
    return `ESPP-04 lint codes=[${codes.join(',')}] !== [INFO_ESPP_SCHEDULE_1_LINE_8K_APPLIED]`;
  }
  return null;
}

function checkEspp05Lint(
  fn: typeof evaluateEsppLint,
  ruleset: TaxYearRuleset
): string | null {
  const codes = fn(CORPUS_ESPP_05, ruleset).map((f) => f.code);
  if (!codes.includes('WARN_ESPP_DISCOUNT_EXCEEDS_15_PCT')) {
    return `ESPP-05 lint missing WARN_ESPP_DISCOUNT_EXCEEDS_15_PCT (got [${codes.join(',')}])`;
  }
  return null;
}

function checkT2C01(
  fn: typeof computeScheduleETier2,
  ruleset: TaxYearRuleset
): string | null {
  const res = fn(CORPUS_T2C_01, ruleset);
  const p14 = res.properties.find((p) => p.rental_ref === 'rent_14day');
  const p15 = res.properties.find((p) => p.rental_ref === 'rent_15day');
  const pNorm = res.properties.find((p) => p.rental_ref === 'rent_normal');
  if (p14 === undefined || p15 === undefined || pNorm === undefined) return 'T2C-01: missing properties';
  if (res.requiresOverflowStatementPdf !== false) return `T2C-01: overflow=${res.requiresOverflowStatementPdf} !== false`;
  if (p14.netIncomeOrLossBeforePalDollars !== -5_000) return `T2C-01 rent_14day net=${p14.netIncomeOrLossBeforePalDollars} !== -5000`;
  if (p15.rentsReceivedDollars !== 6_000 || p15.netIncomeOrLossBeforePalDollars !== 4_000) {
    return `T2C-01 rent_15day rents=${p15.rentsReceivedDollars} net=${p15.netIncomeOrLossBeforePalDollars}`;
  }
  if (pNorm.netIncomeOrLossBeforePalDollars !== 8_000) return `T2C-01 rent_normal net=${pNorm.netIncomeOrLossBeforePalDollars} !== 8000`;
  if (res.totalRentalNetBeforePalDollars !== 7_000) return `T2C-01 total=${res.totalRentalNetBeforePalDollars} !== 7000`;
  return null;
}

function checkT2C02(
  fn8582: typeof computeForm8582Tier2,
  ruleset: TaxYearRuleset,
  pass1Fn: typeof computePass1Baseline = computePass1Baseline
): string | null {
  const pass1Baseline = pass1Fn({ input: CORPUS_T2C_02, ruleset });
  const res = fn8582(CORPUS_T2C_02, ruleset, undefined, { pass1Baseline });
  if (
    res.modifiedAgiForPalDollars !== 125_000 ||
    res.specialAllowanceAllowedDollars !== 12_500 ||
    res.suspendedPassiveLossCarryforwardOutDollars !== 17_500
  ) {
    return `T2C-02: magi=${res.modifiedAgiForPalDollars} allow=${res.specialAllowanceAllowedDollars} susp=${res.suspendedPassiveLossCarryforwardOutDollars}`;
  }
  return null;
}

function checkT2C03A(fn: typeof computeForm8582Tier2, ruleset: TaxYearRuleset): string | null {
  const res = fn(CORPUS_T2C_03A, ruleset);
  if (res.specialAllowanceAllowedDollars !== 0 || res.suspendedPassiveLossCarryforwardOutDollars !== 10_000) {
    return `T2C-03A: allow=${res.specialAllowanceAllowedDollars} susp=${res.suspendedPassiveLossCarryforwardOutDollars}`;
  }
  return null;
}

function checkT2C03B(fn: typeof computeForm8582Tier2, ruleset: TaxYearRuleset): string | null {
  const res = fn(CORPUS_T2C_03B, ruleset);
  if (res.specialAllowanceAllowedDollars !== 0 || res.suspendedPassiveLossCarryforwardOutDollars !== 10_000) {
    return `T2C-03B: allow=${res.specialAllowanceAllowedDollars} susp=${res.suspendedPassiveLossCarryforwardOutDollars}`;
  }
  return null;
}

function checkT2C04(fn: typeof computeForm8959Tier2, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: CORPUS_T2C_04, ruleset });
  if (
    res.filingThresholdDollars !== 200_000 ||
    res.remainingThresholdForSeDollars !== 20_000 ||
    res.additionalMedicareTaxOnSeDollars !== 319 ||
    res.totalAdditionalMedicareTaxLine18Dollars !== 319 ||
    res.excessBox6MedicareWithholdingCreditLine24Dollars !== 500
  ) {
    return `T2C-04: thresh=${res.filingThresholdDollars} rem=${res.remainingThresholdForSeDollars} line18=${res.totalAdditionalMedicareTaxLine18Dollars} line24=${res.excessBox6MedicareWithholdingCreditLine24Dollars}`;
  }
  return null;
}

function checkT2C05(fn: typeof computeForm8960Tier2, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: CORPUS_T2C_05, ruleset });
  if (
    res.filingThresholdDollars !== 250_000 ||
    res.netInvestmentIncomeDollars !== 60_000 ||
    res.magiWithForm2555AddBackDollars !== 280_000 ||
    res.taxableNiiBaseDollars !== 30_000 ||
    res.netInvestmentIncomeTaxLine17Dollars !== 1_140
  ) {
    return `T2C-05: thresh=${res.filingThresholdDollars} nii=${res.netInvestmentIncomeDollars} magi=${res.magiWithForm2555AddBackDollars} tax=${res.netInvestmentIncomeTaxLine17Dollars}`;
  }
  return null;
}

function checkT2C06(fn: typeof computeForm8960Tier2, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: CORPUS_T2C_06, ruleset });
  if (
    res.netInvestmentIncomeDollars !== 40_000 ||
    res.magiWithForm2555AddBackDollars !== 230_800 ||
    res.taxableNiiBaseDollars !== 30_800 ||
    res.netInvestmentIncomeTaxLine17Dollars !== 1_170
  ) {
    return `T2C-06: nii=${res.netInvestmentIncomeDollars} magi=${res.magiWithForm2555AddBackDollars} tax=${res.netInvestmentIncomeTaxLine17Dollars}`;
  }
  return null;
}

function checkT2C07A(fn: typeof computeForm6251Tier2, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: CORPUS_T2C_07A, ruleset });
  if (
    res.regularTaxableIncomeUnflooredDollars !== 82_250 ||
    res.seniorDeductionAddBackDollars !== 4_500 ||
    res.amtiDollars !== 180_000 ||
    res.allowableExemptionDollars !== 88_100 ||
    res.tentativeMinimumTaxDollars !== 23_894 ||
    res.amtTaxLine11Dollars !== 11_869
  ) {
    return `T2C-07A: unfloored=${res.regularTaxableIncomeUnflooredDollars} senior=${res.seniorDeductionAddBackDollars} amti=${res.amtiDollars} amt=${res.amtTaxLine11Dollars}`;
  }
  return null;
}

function checkT2C07B(fn: typeof computeForm6251Tier2, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: CORPUS_T2C_07B, ruleset });
  if (
    res.saltAddBackDollars !== 40_000 ||
    res.amtiDollars !== 395_000 ||
    res.amtTaxableExcessDollars !== 306_900 ||
    res.tentativeMinimumTaxDollars !== 81_150 ||
    res.amtTaxLine11Dollars !== 8_353
  ) {
    return `T2C-07B: salt=${res.saltAddBackDollars} amti=${res.amtiDollars} tmt=${res.tentativeMinimumTaxDollars} amt=${res.amtTaxLine11Dollars}`;
  }
  return null;
}

function checkT2C08(fn: typeof computeForm6251Tier2, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: CORPUS_T2C_08, ruleset });
  if (
    res.amtiDollars !== 1_525_000 ||
    res.exemptionPhaseoutReductionDollars !== 68_075 ||
    res.allowableExemptionDollars !== 68_925 ||
    res.usedPartIIIPreferentialRates !== true ||
    res.tentativeMinimumTaxDollars !== 362_919 ||
    res.amtTaxLine11Dollars !== 18_806
  ) {
    return `T2C-08: amti=${res.amtiDollars} exempt=${res.allowableExemptionDollars} tmt=${res.tentativeMinimumTaxDollars} amt=${res.amtTaxLine11Dollars}`;
  }
  return null;
}

function checkT2C09(fn: typeof computeForm6251Tier2, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: CORPUS_T2C_09, ruleset });
  if (
    res.amtiBeforeMfsAddBackDollars !== 1_050_000 ||
    res.mfsAddBackDollars !== 37_413 ||
    res.amtiDollars !== 1_087_413 ||
    res.tentativeMinimumTaxDollars !== 302_085 ||
    res.regularTaxForAmtComparisonDollars !== 178_204 ||
    res.amtTaxLine11Dollars !== 123_881
  ) {
    return `T2C-09: mfsAdd=${res.mfsAddBackDollars} amti=${res.amtiDollars} amt=${res.amtTaxLine11Dollars}`;
  }
  return null;
}

function checkT2C10A(fn: typeof computeForm6251Tier2, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: CORPUS_T2C_10A, ruleset });
  if (
    res.amtiDollars !== 315_000 ||
    res.amtTaxableExcessDollars !== 226_900 ||
    res.usedForeignEarnedIncomeTaxWorksheet !== true ||
    res.usedPartIIIPreferentialRates !== true ||
    res.tentativeMinimumTaxDollars !== 34_035 ||
    res.regularTaxForAmtComparisonDollars !== 26_250 ||
    res.amtTaxLine11Dollars !== 7_785
  ) {
    return `T2C-10A: tmt=${res.tentativeMinimumTaxDollars} amt=${res.amtTaxLine11Dollars}`;
  }
  return null;
}

function checkT2C10B(fn: typeof computeForm6251Tier2, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: CORPUS_T2C_10B, ruleset });
  if (
    res.amtiDollars !== 370_000 ||
    res.amtForeignTaxCreditLine8Dollars !== 6_000 ||
    res.tentativeMinimumTaxDollars !== 68_150 ||
    res.regularTaxForAmtComparisonDollars !== 59_535 ||
    res.amtTaxLine11Dollars !== 8_615
  ) {
    return `T2C-10B: line8=${res.amtForeignTaxCreditLine8Dollars} tmt=${res.tentativeMinimumTaxDollars} amt=${res.amtTaxLine11Dollars}`;
  }
  return null;
}

function checkT2C10C(fn: typeof computeForm6251Tier2, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: CORPUS_T2C_10C, ruleset });
  if (
    res.amtiDollars !== 290_000 ||
    res.amtTaxableExcessDollars !== 201_900 ||
    res.usedForeignEarnedIncomeTaxWorksheet !== true ||
    res.tentativeMinimumTaxDollars !== 54_350 ||
    res.regularTaxForAmtComparisonDollars !== 44_988 ||
    res.amtTaxLine11Dollars !== 9_362
  ) {
    return `T2C-10C: tmt=${res.tentativeMinimumTaxDollars} amt=${res.amtTaxLine11Dollars}`;
  }
  return null;
}

function checkT2C11(fn: typeof computeForm4868Tier2, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: CORPUS_T2C_11, ruleset });
  if (
    res.isAttached !== true ||
    res.estimatedTotalTaxDollars !== 10_000 ||
    res.totalPaymentsDollars !== 15_000 ||
    res.balanceDueDollars !== 0
  ) {
    return `T2C-11: balDue=${res.balanceDueDollars} !== 0`;
  }
  return null;
}

function checkF2555Ppt330(fn: typeof computeForm2555Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn(C_F2555_PPT330, ruleset);
  const f = res.filings[0];
  if (f === undefined || f.qualifies !== true || f.foreignEarnedIncomeExclusionDollars !== 117_534) {
    return `C_F2555_PPT330: qualifies=${f?.qualifies} feie=${f?.foreignEarnedIncomeExclusionDollars}`;
  }
  return null;
}

function checkF2555UsGovt(fn: typeof computeForm2555Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn(C_F2555_USGOVT, ruleset);
  const f = res.filings[0];
  if (f?.disqualificationReason !== 'US_GOVT_EMPLOYER' || res.schedule1Line8dExclusionDollars !== 0) {
    return `C_F2555_USGOVT: reason=${f?.disqualificationReason} line8d=${res.schedule1Line8dExclusionDollars}`;
  }
  return null;
}

function checkF2555Revoked(fn: typeof computeForm2555Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn(C_F2555_REVOKED, ruleset);
  const f = res.filings[0];
  if (f?.disqualificationReason !== 'REVOKED_WITHIN_5_YEARS' || res.schedule1Line8dExclusionDollars !== 0) {
    return `C_F2555_REVOKED: reason=${f?.disqualificationReason} line8d=${res.schedule1Line8dExclusionDollars}`;
  }
  return null;
}

function checkF2555London(fn: typeof computeForm2555Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn(C_F2555_LONDON, ruleset);
  const f = res.filings[0];
  if (f?.foreignEarnedIncomeExclusionDollars !== 130_000 || f?.housingExclusionDollars !== 46_200) {
    return `C_F2555_LONDON: feie=${f?.foreignEarnedIncomeExclusionDollars} housing=${f?.housingExclusionDollars}`;
  }
  return null;
}

function checkF2555Zurich(fn: typeof computeForm2555Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn(C_F2555_ZURICH, ruleset);
  const f = res.filings[0];
  if (f?.housingExclusionDollars !== 18_419) {
    return `C_F2555_ZURICH: housing=${f?.housingExclusionDollars} !== 18419`;
  }
  return null;
}

function checkF2555Disallowed(fn: typeof computeForm2555Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn(C_F2555_DISALLOWED, ruleset);
  if (res.schedule1Line8dExclusionDollars !== -120_000) {
    return `C_F2555_DISALLOWED: line8d=${res.schedule1Line8dExclusionDollars} !== -120000`;
  }
  return null;
}

function checkF2555FeitwCapGain(fn: typeof computeFeitwTaxTier3, ruleset: TaxYearRuleset): string | null {
  const res = fn({
    taxableIncomeDollars: wholeDollars(20_000),
    netExcludedForeignIncomeDollars: wholeDollars(130_000),
    qualifiedDividendsDollars: wholeDollars(35_000),
    filingStatus: 'SINGLE',
    ruleset,
  });
  if (res.capitalGainExcessDollars !== 15_000 || res.line6FinalTaxDollars !== 3_000) {
    return `FEITW_CAPGAIN: excess=${res.capitalGainExcessDollars} tax=${res.line6FinalTaxDollars}`;
  }
  return null;
}

function checkF2555NiitAddBack(
  fn: typeof computeForm2555NiitMagiAddBackDollars,
  ruleset: TaxYearRuleset
): string | null {
  const f2555 = computeForm2555Tier3(C_F2555_LONDON, ruleset);
  const addBack = fn(f2555);
  if (addBack !== 130_000) {
    return `F2555_NIIT_ADDBACK: ${addBack} !== 130000`;
  }
  return null;
}

function checkF1116Sec904jSingle(fn: typeof computeForm1116Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: C_F1116_904J_SINGLE, ruleset });
  if (res.usedSec904jDirectCreditBypass !== true || res.isAttached !== false) {
    return `C_F1116_904J_SINGLE: bypass=${res.usedSec904jDirectCreditBypass} attached=${res.isAttached}`;
  }
  return null;
}

function checkF1116Sec904jMfj(fn: typeof computeForm1116Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: C_F1116_904J_MFJ, ruleset });
  if (res.usedSec904jDirectCreditBypass !== true || res.isAttached !== false) {
    return `C_F1116_904J_MFJ: bypass=${res.usedSec904jDirectCreditBypass} attached=${res.isAttached}`;
  }
  return null;
}

function checkF1116Sanctioned(fn: typeof computeForm1116Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: C_F1116_SANCTIONED, ruleset });
  const b = res.baskets[0];
  if (b?.sec901jSanctionedDisallowedTaxesDollars !== 5_000 || res.schedule3Line1ForeignTaxCreditDollars !== 0) {
    return `C_F1116_SANCTIONED: disallowed=${b?.sec901jSanctionedDisallowedTaxesDollars} ftc=${res.schedule3Line1ForeignTaxCreditDollars}`;
  }
  return null;
}

function checkF1116ScaleDown(fn: typeof computeForm1116Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: C_F1116_2555_SCALEDOWN, ruleset });
  const b = res.baskets[0];
  if (b?.creditableCurrentTaxesDollars !== 7_000 || res.schedule3Line1ForeignTaxCreditDollars !== 7_000) {
    return `C_F1116_2555_SCALEDOWN: creditable=${b?.creditableCurrentTaxesDollars} ftc=${res.schedule3Line1ForeignTaxCreditDollars}`;
  }
  return null;
}

function checkF1116Fifo10Yr(fn: typeof computeForm1116Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: C_F1116_FIFO_10YR, ruleset });
  const b = res.baskets[0];
  if (
    b === undefined ||
    b.priorCarryoverAvailableDollars !== 3_500 ||
    b.priorCarryoverAppliedDollars !== 3_500 ||
    b.expiredCarryoverDollars !== 0 ||
    b.allocableDeductionsDollars !== 5_250 ||
    b.ftcLimitationDollars !== 8_356
  ) {
    return `C_F1116_FIFO_10YR: avail=${b?.priorCarryoverAvailableDollars} app=${b?.priorCarryoverAppliedDollars} exp=${b?.expiredCarryoverDollars} alloc=${b?.allocableDeductionsDollars} lim=${b?.ftcLimitationDollars}`;
  }
  return null;
}

function checkF1116TwoBasketsHeadroom(fn: typeof computeForm1116Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn({
    input: C_F1116_TWO_BASKETS_HEADROOM,
    ruleset,
    taxableIncomeLine15Dollars: wholeDollars(50_000),
    regularTaxBeforeCreditsDollars: wholeDollars(6_000),
  });
  if (res.schedule3Line1ForeignTaxCreditDollars !== 6_000) {
    return `C_F1116_TWO_BASKETS_HEADROOM: ftc=${res.schedule3Line1ForeignTaxCreditDollars} !== 6000`;
  }
  return null;
}

function checkF1116AmtFtcSalt(
  fn: typeof computeAmtForeignTaxCreditDollars,
  ruleset: TaxYearRuleset
): string | null {
  const full = calculateReturn(C_F1116_AMTFTC_SALT);
  const f6251 = full.forms.form6251;
  const f1116 = full.forms.form1116;
  const pass3 = full.forms.pass3;
  if (f6251 === undefined || f1116 === undefined || pass3 === undefined) {
    return 'C_F1116_AMTFTC_SALT: missing form6251/form1116/pass3';
  }
  const line7 = addDollars(
    f6251.tentativeMinimumTaxDollars,
    f6251.amtForeignTaxCreditLine8Dollars ?? ZERO_DOLLARS
  );
  const amtFtc = fn({
    input: C_F1116_AMTFTC_SALT,
    ruleset,
    form1116: f1116,
    pass3,
    amtiDollars: f6251.amtiDollars,
    line7AmtTaxBeforeFtcDollars: line7,
    worldwideGrossIncomeDollars: full.forms.f1040.line9TotalIncome,
    otherAmtAdjustmentsDollars: f6251.otherAmtAdjustmentsDollars,
  });
  if (amtFtc !== 18_786) {
    return `C_F1116_AMTFTC_SALT: amtFtc=${amtFtc} !== 18786`;
  }
  return null;
}

function checkF1116WsLine2bQd(fn: typeof computeForm1116Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn({
    input: C_F1116_WSLINE2B_QD,
    ruleset,
    taxableIncomeLine15Dollars: wholeDollars(60_000),
    worldwideQualifiedDividendsDollars: wholeDollars(50_000),
    form2555ExcludedForeignEarnedIncomeDollars: wholeDollars(130_000),
    form2555RelatedDisallowedDeductionsDollars: wholeDollars(110_000),
    worldwideGrossIncomeDollars: wholeDollars(200_000),
    apportionableDeductionsLine3aDollars: wholeDollars(15_750),
  });
  const b = res.baskets[0];
  if (
    b === undefined ||
    b.grossForeignIncomeDollars !== 12_831 ||
    b.worldwideDenominatorLine18Dollars !== 22_831 ||
    b.ftcLimitationDollars !== 3_080 ||
    res.schedule3Line1ForeignTaxCreditDollars !== 3_080
  ) {
    return `C_F1116_WSLINE2B_QD: gross=${b?.grossForeignIncomeDollars} denom=${b?.worldwideDenominatorLine18Dollars} ftc=${res.schedule3Line1ForeignTaxCreditDollars}`;
  }
  return null;
}

function checkF1040Pass5AmtFtc(fn: typeof calculateReturn): string | null {
  const res = fn(C_F1040_PASS5_AMT_FTC);
  const f1116 = res.forms.form1116;
  if (
    f1116 === undefined ||
    f1116.schedule3Line1ForeignTaxCreditDollars !== 13_455 ||
    f1116.schedule3Line1ForeignTaxCreditDollars > res.forms.f1040.line16Tax
  ) {
    return `C_F1040_PASS5_AMT_FTC: ftc=${f1116?.schedule3Line1ForeignTaxCreditDollars} line16=${res.forms.f1040.line16Tax}`;
  }
  return null;
}

function checkF1040F8960Niit2555(fn: typeof calculateReturn): string | null {
  const res = fn(C_F1040_F8960_NIIT_2555);
  const f8960 = res.forms.form8960;
  if (
    f8960 === undefined ||
    f8960.magiWithForm2555AddBackDollars !== 190_800 ||
    f8960.netInvestmentIncomeTaxLine17Dollars !== 0
  ) {
    return `C_F1040_F8960_NIIT_2555: magi=${f8960?.magiWithForm2555AddBackDollars} niit=${f8960?.netInvestmentIncomeTaxLine17Dollars}`;
  }
  return null;
}

function checkF8938Exact50k(fn: typeof computeForm8938Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: C_F8938_EXACT_50K, ruleset });
  if (res.isAttached !== false) return `C_F8938_EXACT_50K: isAttached=${res.isAttached} !== false`;
  return null;
}

function checkF8938Above50k(fn: typeof computeForm8938Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: C_F8938_ABOVE_50K, ruleset });
  if (res.isAttached !== true) return `C_F8938_ABOVE_50K: isAttached=${res.isAttached} !== true`;
  return null;
}

function checkF8938Exact10k(fn: typeof computeForm8938Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: C_F8938_EXACT_10K, ruleset });
  if (res.requiresFbarWarning !== false) {
    return `C_F8938_EXACT_10K: requiresFbarWarning=${res.requiresFbarWarning} !== false`;
  }
  return null;
}

function checkF8606RatioHalfUp(fn: typeof computeForm8606Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: C_F8606_RATIO_HALFUP, ruleset });
  if (res.filings[0]?.line10NontaxableRatioScaled100k !== 66_667) {
    return `C_F8606_RATIO_HALFUP: ratio=${res.filings[0]?.line10NontaxableRatioScaled100k} !== 66667`;
  }
  return null;
}

function checkF8606BasisCap(fn: typeof computeForm8606Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: C_F8606_BASIS_CAP, ruleset });
  const f = res.filings[0];
  if (
    f?.nontaxablePortionOfDistributionsAndConversionsDollars !== 501 ||
    f?.endingBasisCarryforwardDollars !== 0
  ) {
    return `C_F8606_BASIS_CAP: nontax=${f?.nontaxablePortionOfDistributionsAndConversionsDollars} endBasis=${f?.endingBasisCarryforwardDollars}`;
  }
  return null;
}

function checkF8606Line4Post(fn: typeof computeForm8606Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: C_F8606_LINE4_POST, ruleset });
  const f = res.filings[0];
  if (f?.taxableRothConversionDollars !== 10_000 || f?.endingBasisCarryforwardDollars !== 7_000) {
    return `C_F8606_LINE4_POST: taxable=${f?.taxableRothConversionDollars} endBasis=${f?.endingBasisCarryforwardDollars}`;
  }
  return null;
}

function checkF8606LimitUnder50(fn: typeof computeForm8606Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: C_F8606_LIMIT_UNDER50, ruleset });
  if (res.filings[0]?.excessNondeductibleContributionDollars !== 200) {
    return `C_F8606_LIMIT_UNDER50: excess=${res.filings[0]?.excessNondeductibleContributionDollars} !== 200`;
  }
  return null;
}

function checkF8606LimitAge50(fn: typeof computeForm8606Tier3, ruleset: TaxYearRuleset): string | null {
  const res = fn({ input: C_F8606_LIMIT_AGE50, ruleset });
  if (res.filings[0]?.excessNondeductibleContributionDollars !== 50) {
    return `C_F8606_LIMIT_AGE50: excess=${res.filings[0]?.excessNondeductibleContributionDollars} !== 50`;
  }
  return null;
}

function checkF1099rBackdoorReconcile(
  fn: typeof reconcileIraLine4WithForm8606,
  ruleset: TaxYearRuleset
): string | null {
  const rSum = compute1099RTier1(C_F1099R_BACKDOOR_RECONCILE);
  const f8606 = computeForm8606Tier3({ input: C_F1099R_BACKDOOR_RECONCILE, ruleset });
  const res = fn(C_F1099R_BACKDOOR_RECONCILE, rSum, f8606);
  if (res.line4bTaxableIraDistributionsDollars !== 0) {
    return `C_F1099R_BACKDOOR_RECONCILE: line4b=${res.line4bTaxableIraDistributionsDollars} !== 0`;
  }
  return null;
}

function checkF1099rMfjSpouse(
  fn: typeof reconcileIraLine4WithForm8606,
  ruleset: TaxYearRuleset
): string | null {
  const rSum = compute1099RTier1(C_F1099R_MFJ_SPOUSE);
  const f8606 = computeForm8606Tier3({ input: C_F1099R_MFJ_SPOUSE, ruleset });
  const res = fn(C_F1099R_MFJ_SPOUSE, rSum, f8606);
  if (res.line4aIraDistributionsDollars !== 17_000 || res.line4bTaxableIraDistributionsDollars !== 10_000) {
    return `C_F1099R_MFJ_SPOUSE: line4a=${res.line4aIraDistributionsDollars} line4b=${res.line4bTaxableIraDistributionsDollars}`;
  }
  return null;
}

function checkF1099rCodeT(
  fn: typeof reconcileIraLine4WithForm8606,
  ruleset: TaxYearRuleset
): string | null {
  const rSum = compute1099RTier1(C_F1099R_CODE_T);
  const f8606 = computeForm8606Tier3({ input: C_F1099R_CODE_T, ruleset });
  const res = fn(C_F1099R_CODE_T, rSum, f8606);
  if (res.line4aIraDistributionsDollars !== 12_000 || res.line4bTaxableIraDistributionsDollars !== 1_500) {
    return `C_F1099R_CODE_T: line4a=${res.line4aIraDistributionsDollars} line4b=${res.line4bTaxableIraDistributionsDollars}`;
  }
  return null;
}

function checkSchA163d(fn: typeof computeScheduleATier1, ruleset: TaxYearRuleset): string | null {
  const res = fn(
    C_SCHA_163D,
    ruleset,
    wholeDollars(100_000),
    wholeDollars(100_000),
    wholeDollars(100_000)
  );
  if (res.deductibleInvestmentInterestDollars !== 5_000) {
    return `C_SCHA_163D: deductibleInvInt=${res.deductibleInvestmentInterestDollars} !== 5000`;
  }
  return null;
}

function checkLint8606Reconciled(
  fn: typeof checkForm86061099RReconciliation,
  ruleset: TaxYearRuleset
): string | null {
  const codes = fn(C_F1099R_BACKDOOR_RECONCILE, ruleset).map((f) => f.code);
  if (!codes.includes('INFO_FORM_8606_1099R_RECONCILED')) {
    return `C_F1099R_BACKDOOR_RECONCILE lint missing INFO_FORM_8606_1099R_RECONCILED (got [${codes.join(',')}])`;
  }
  return null;
}

function checkLint8606Mismatch(
  fn: typeof checkForm86061099RReconciliation,
  ruleset: TaxYearRuleset
): string | null {
  const codes = fn(C_F1099R_UNCOVERED_MISMATCH, ruleset).map((f) => f.code);
  if (!codes.includes('WARN_FORM_8606_1099R_MISMATCH')) {
    return `C_F1099R_UNCOVERED_MISMATCH lint missing WARN_FORM_8606_1099R_MISMATCH (got [${codes.join(',')}])`;
  }
  return null;
}

function verifyBaselineCorpusPasses(base2025: TaxYearRuleset): void {
  const checks: ReadonlyArray<readonly [string, string | null]> = [
    ['ESPP-01', checkEspp01(computeEsppTier1, base2025)],
    ['ESPP-02', checkEspp02(computeEsppTier1, base2025)],
    ['ESPP-03', checkEspp03(computeEsppTier1, base2025)],
    ['ESPP-04-CALC', checkEspp04Calc(computeEsppTier1, base2025)],
    ['ESPP-04-LINT', checkEspp04Lint(evaluateEsppLint, base2025)],
    ['ESPP-05-LINT', checkEspp05Lint(evaluateEsppLint, base2025)],
    ['T2C-01', checkT2C01(computeScheduleETier2, base2025)],
    ['T2C-02', checkT2C02(computeForm8582Tier2, base2025)],
    ['T2C-03A', checkT2C03A(computeForm8582Tier2, base2025)],
    ['T2C-03B', checkT2C03B(computeForm8582Tier2, base2025)],
    ['T2C-04', checkT2C04(computeForm8959Tier2, base2025)],
    ['T2C-05', checkT2C05(computeForm8960Tier2, base2025)],
    ['T2C-06', checkT2C06(computeForm8960Tier2, base2025)],
    ['T2C-07A', checkT2C07A(computeForm6251Tier2, base2025)],
    ['T2C-07B', checkT2C07B(computeForm6251Tier2, base2025)],
    ['T2C-08', checkT2C08(computeForm6251Tier2, base2025)],
    ['T2C-09', checkT2C09(computeForm6251Tier2, base2025)],
    ['T2C-10A', checkT2C10A(computeForm6251Tier2, base2025)],
    ['T2C-10B', checkT2C10B(computeForm6251Tier2, base2025)],
    ['T2C-10C', checkT2C10C(computeForm6251Tier2, base2025)],
    ['T2C-11', checkT2C11(computeForm4868Tier2, base2025)],
    ['C_F2555_PPT330', checkF2555Ppt330(computeForm2555Tier3, base2025)],
    ['C_F2555_USGOVT', checkF2555UsGovt(computeForm2555Tier3, base2025)],
    ['C_F2555_REVOKED', checkF2555Revoked(computeForm2555Tier3, base2025)],
    ['C_F2555_LONDON', checkF2555London(computeForm2555Tier3, base2025)],
    ['C_F2555_ZURICH', checkF2555Zurich(computeForm2555Tier3, base2025)],
    ['C_F2555_DISALLOWED', checkF2555Disallowed(computeForm2555Tier3, base2025)],
    ['FEITW_CAPGAIN', checkF2555FeitwCapGain(computeFeitwTaxTier3, base2025)],
    ['F2555_NIIT_ADDBACK', checkF2555NiitAddBack(computeForm2555NiitMagiAddBackDollars, base2025)],
    ['C_F1116_904J_SINGLE', checkF1116Sec904jSingle(computeForm1116Tier3, base2025)],
    ['C_F1116_904J_MFJ', checkF1116Sec904jMfj(computeForm1116Tier3, base2025)],
    ['C_F1116_SANCTIONED', checkF1116Sanctioned(computeForm1116Tier3, base2025)],
    ['C_F1116_2555_SCALEDOWN', checkF1116ScaleDown(computeForm1116Tier3, base2025)],
    ['C_F1116_FIFO_10YR', checkF1116Fifo10Yr(computeForm1116Tier3, base2025)],
    ['C_F1116_TWO_BASKETS_HEADROOM', checkF1116TwoBasketsHeadroom(computeForm1116Tier3, base2025)],
    ['C_F1116_AMTFTC_SALT', checkF1116AmtFtcSalt(computeAmtForeignTaxCreditDollars, base2025)],
    ['C_F1116_WSLINE2B_QD', checkF1116WsLine2bQd(computeForm1116Tier3, base2025)],
    ['C_F1040_PASS5_AMT_FTC', checkF1040Pass5AmtFtc(calculateReturn)],
    ['C_F1040_F8960_NIIT_2555', checkF1040F8960Niit2555(calculateReturn)],
    ['C_F8938_EXACT_50K', checkF8938Exact50k(computeForm8938Tier3, base2025)],
    ['C_F8938_ABOVE_50K', checkF8938Above50k(computeForm8938Tier3, base2025)],
    ['C_F8938_EXACT_10K', checkF8938Exact10k(computeForm8938Tier3, base2025)],
    ['C_F8606_RATIO_HALFUP', checkF8606RatioHalfUp(computeForm8606Tier3, base2025)],
    ['C_F8606_BASIS_CAP', checkF8606BasisCap(computeForm8606Tier3, base2025)],
    ['C_F8606_LINE4_POST', checkF8606Line4Post(computeForm8606Tier3, base2025)],
    ['C_F8606_LIMIT_UNDER50', checkF8606LimitUnder50(computeForm8606Tier3, base2025)],
    ['C_F8606_LIMIT_AGE50', checkF8606LimitAge50(computeForm8606Tier3, base2025)],
    ['C_F1099R_BACKDOOR_RECONCILE', checkF1099rBackdoorReconcile(reconcileIraLine4WithForm8606, base2025)],
    ['C_F1099R_MFJ_SPOUSE', checkF1099rMfjSpouse(reconcileIraLine4WithForm8606, base2025)],
    ['C_F1099R_CODE_T', checkF1099rCodeT(reconcileIraLine4WithForm8606, base2025)],
    ['C_SCHA_163D', checkSchA163d(computeScheduleATier1, base2025)],
    ['C_LINT_8606_RECONCILED', checkLint8606Reconciled(checkForm86061099RReconciliation, base2025)],
    ['C_LINT_8606_MISMATCH', checkLint8606Mismatch(checkForm86061099RReconciliation, base2025)],
  ];

  const failures = checks.filter(([, err]) => err !== null);
  if (failures.length > 0) {
    throw new Error(
      `Baseline TY 2025 corpus preflight failed (${failures.length}): ${failures.map(([id, err]) => `${id} -> ${err}`).join('; ')}`
    );
  }
}

/**
 * Executes the 86-mutant TY 2025 ESPP, Tier 2, Tier 3, and Cross-Form Reconciliation
 * mutation audit against compiled `dist/` modules and cloned TY 2025 rulesets.
 */
export async function runTier23EsppMutationAudit(
  options: Tier23EsppMutationAuditOptions = {}
): Promise<Tier23EsppMutationAuditReport> {
  const minKillScore = options.minKillScore ?? 0.9;
  const throwOnBelowThreshold = options.throwOnBelowThreshold ?? false;
  const startMs = performance.now();

  const base2025 = getRuleset(2025);
  verifyBaselineCorpusPasses(base2025);

  const results: Tier23EsppMutantExecutionResult[] = [];

  function recordResult(
    id: string,
    category: Tier23EsppMutationCategory,
    target: string,
    description: string,
    evaluate: () => string | null
  ): void {
    try {
      const reason = evaluate();
      results.push({
        id,
        category,
        target,
        description,
        killed: reason !== null,
        ...(reason !== null ? { killReason: reason } : {}),
      });
    } catch (error) {
      if (
        error instanceof TypeError ||
        error instanceof ReferenceError ||
        error instanceof SyntaxError ||
        error instanceof RangeError
      ) {
        throw error;
      }
      results.push({
        id,
        category,
        target,
        description,
        killed: true,
        killReason: `threw ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  // ==========================================================================
  // 1. ESPP Compiled Operator Mutants (11) — packages/calc/dist/forms/espp.js
  // ==========================================================================
  {
    const mod = await importMutatedDistModuleStrict<{ computeEsppTier1: typeof computeEsppTier1 }>(
      '@taxir/calc',
      './forms/espp.js',
      `const term = isQualifying || disp.dateSold > exerciseCutoff ? 'LONG_TERM' : 'SHORT_TERM';`,
      `const term = isQualifying || disp.dateSold >= exerciseCutoff ? 'LONG_TERM' : 'SHORT_TERM';`
    );
    recordResult(
      'E01-OP-ESPP-LT-TERM-ANNIV',
      'OPERATOR_ESPP_CALC',
      'packages/calc/dist/forms/espp.js',
      'Relax 1-year IRC § 1222(3) long-term holding cutoff from > to >=',
      () => checkEspp02(mod.computeEsppTier1, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeEsppTier1: typeof computeEsppTier1 }>(
      '@taxir/calc',
      './forms/espp.js',
      `const absRounded = (absProd + SHARES_MICROS_HALF) / SHARES_MICROS_DEN;`,
      `const absRounded = absProd / SHARES_MICROS_DEN;`
    );
    recordResult(
      'E02-OP-ESPP-MICROS-ROUND',
      'OPERATOR_ESPP_CALC',
      'packages/calc/dist/forms/espp.js',
      'Truncate fractional micro-share purchase cost instead of HALF_UP rounding',
      () => checkEspp01(mod.computeEsppTier1, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeEsppTier1: typeof computeEsppTier1 }>(
      '@taxir/calc',
      './forms/espp.js',
      `const transferDate = disp.dateLegalTitleTransferred ?? disp.dateOptionExercised;`,
      `const transferDate = disp.dateOptionExercised;`
    );
    recordResult(
      'E03-OP-ESPP-TITLE-TRANSFER',
      'OPERATOR_ESPP_CALC',
      'packages/calc/dist/forms/espp.js',
      'Ignore Form 3922 delayed legal title transfer date in 1-year holding period',
      () => checkEspp03(mod.computeEsppTier1, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeEsppTier1: typeof computeEsppTier1 }>(
      '@taxir/calc',
      './forms/espp.js',
      `const isQualifying = disp.dateSold > grantCutoff && disp.dateSold > transferCutoff;`,
      `const isQualifying = disp.dateSold >= grantCutoff && disp.dateSold > transferCutoff;`
    );
    recordResult(
      'E04-OP-ESPP-GRANT-ANNIV',
      'OPERATOR_ESPP_CALC',
      'packages/calc/dist/forms/espp.js',
      'Relax IRC § 423(a)(1) 2-year grant holding cutoff from > to >=',
      () => checkEspp02(mod.computeEsppTier1, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeEsppTier1: typeof computeEsppTier1 }>(
      '@taxir/calc',
      './forms/espp.js',
      `const isQualifying = disp.dateSold > grantCutoff && disp.dateSold > transferCutoff;`,
      `const isQualifying = disp.dateSold > grantCutoff && disp.dateSold >= transferCutoff;`
    );
    recordResult(
      'E05-OP-ESPP-TRANSFER-ANNIV',
      'OPERATOR_ESPP_CALC',
      'packages/calc/dist/forms/espp.js',
      'Relax IRC § 423(a)(1) 1-year transfer holding cutoff from > to >=',
      () => checkEspp02(mod.computeEsppTier1, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeEsppTier1: typeof computeEsppTier1 }>(
      '@taxir/calc',
      './forms/espp.js',
      `const grantOptionPrice = disp.box8GrantDateExercisePricePerShareCents ?? disp.exercisePricePerShareCents;`,
      `const grantOptionPrice = disp.exercisePricePerShareCents;`
    );
    recordResult(
      'E06-OP-ESPP-BOX8-LOOKBACK',
      'OPERATOR_ESPP_CALC',
      'packages/calc/dist/forms/espp.js',
      'Ignore Form 3922 Box 8 grant-date option price for qualifying lookback discount',
      () => checkEspp01(mod.computeEsppTier1, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeEsppTier1: typeof computeEsppTier1 }>(
      '@taxir/calc',
      './forms/espp.js',
      `ordinaryIncomeCents = minCents(actualGainCents, grantDiscountTotalCents);`,
      `ordinaryIncomeCents = grantDiscountTotalCents;`
    );
    recordResult(
      'E07-OP-ESPP-QUAL-GAIN-CAP',
      'OPERATOR_ESPP_CALC',
      'packages/calc/dist/forms/espp.js',
      'Omit IRC § 423(c) actual-gain cap on qualifying ESPP ordinary income',
      () => checkEspp04Calc(mod.computeEsppTier1, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeEsppTier1: typeof computeEsppTier1 }>(
      '@taxir/calc',
      './forms/espp.js',
      `const adjustedBasisCents = addCents(purchaseCostCents, ordinaryIncomeCents);`,
      `const adjustedBasisCents = purchaseCostCents;`
    );
    recordResult(
      'E08-OP-ESPP-BASIS-STEPUP',
      'OPERATOR_ESPP_CALC',
      'packages/calc/dist/forms/espp.js',
      'Omit ordinary-income basis step-up causing ESPP double taxation',
      () => checkEspp01(mod.computeEsppTier1, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeEsppTier1: typeof computeEsppTier1 }>(
      '@taxir/calc',
      './forms/espp.js',
      `const schedule1Line8kAdditionCents = disp.ordinaryIncomeIncludedInW2Box1Ind\n        ? ZERO_CENTS\n        : ordinaryIncomeCents;`,
      `const schedule1Line8kAdditionCents = ordinaryIncomeCents;`
    );
    recordResult(
      'E09-OP-ESPP-LINE8K-ROUTING',
      'OPERATOR_ESPP_CALC',
      'packages/calc/dist/forms/espp.js',
      'Double-route W-2-included ESPP ordinary income onto Schedule 1 Line 8k',
      () => checkEspp04Calc(mod.computeEsppTier1, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeEsppTier1: typeof computeEsppTier1 }>(
      '@taxir/calc',
      './forms/espp.js',
      `const basisDiff = BigInt(form8949ReportedBasisCents) - BigInt(adjustedBasisCents);`,
      `const basisDiff = BigInt(adjustedBasisCents) - BigInt(form8949ReportedBasisCents);`
    );
    recordResult(
      'E10-OP-ESPP-CODEB-SIGN',
      'OPERATOR_ESPP_CALC',
      'packages/calc/dist/forms/espp.js',
      'Invert Form 8949 Code B basis adjustment sign',
      () => checkEspp01(mod.computeEsppTier1, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeEsppTier1: typeof computeEsppTier1 }>(
      '@taxir/calc',
      './forms/espp.js',
      `if (disp.washSaleDisallowedCents > 0) {\n        codeSet.add('W');\n        adjustmentSum += BigInt(disp.washSaleDisallowedCents);\n    }`,
      `if (disp.washSaleDisallowedCents > 0) {\n        codeSet.add('W');\n    }`
    );
    recordResult(
      'E11-OP-ESPP-WASHSALE-CODEW',
      'OPERATOR_ESPP_CALC',
      'packages/calc/dist/forms/espp.js',
      'Drop ESPP wash-sale disallowed loss from Form 8949 Code W adjustment sum',
      () => checkEspp04Calc(mod.computeEsppTier1, base2025)
    );
  }

  // ==========================================================================
  // 2. ESPP Lint Operator Mutants (3) — packages/lint/dist/rules/espp.js
  // ==========================================================================
  {
    const mod = await importMutatedDistModuleStrict<{ evaluateEsppLint: typeof evaluateEsppLint }>(
      '@taxir/lint',
      './rules/espp.js',
      `if (disp.dateSold < transferDate) {`,
      `if (disp.dateSold <= transferDate) {`
    );
    recordResult(
      'E12-OP-ESPP-LINT-DATE-ORDER',
      'OPERATOR_ESPP_LINT',
      'packages/lint/dist/rules/espp.js',
      'Falsely reject legal same-day ESPP exercise and sale (< to <=)',
      () => checkEspp04Lint(mod.evaluateEsppLint, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ evaluateEsppLint: typeof evaluateEsppLint }>(
      '@taxir/lint',
      './rules/espp.js',
      `const exerciseTooLow = BigInt(disp.exercisePricePerShareCents) * BPS_DEN + BPS_DEN <\n            BigInt(lowerFmvCents) * minPriceFactorBps;`,
      `const exerciseTooLow = false;`
    );
    recordResult(
      'E13-OP-ESPP-LINT-15PCT-CAP',
      'OPERATOR_ESPP_LINT',
      'packages/lint/dist/rules/espp.js',
      'Disable IRC § 423(b)(6) 15% statutory discount warning check',
      () => checkEspp05Lint(mod.evaluateEsppLint, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ evaluateEsppLint: typeof evaluateEsppLint }>(
      '@taxir/lint',
      './rules/espp.js',
      `Math.abs(disp.w2Box1ReportedOrdinaryIncomeCents - lot.ordinaryIncomeCents) >\n                W2_ORDINARY_INCOME_TOLERANCE_CENTS`,
      `Math.abs(disp.w2Box1ReportedOrdinaryIncomeCents - lot.ordinaryIncomeCents) >=\n                W2_ORDINARY_INCOME_TOLERANCE_CENTS`
    );
    recordResult(
      'E14-OP-ESPP-LINT-W2-TOL',
      'OPERATOR_ESPP_LINT',
      'packages/lint/dist/rules/espp.js',
      'Tighten ESPP W-2 reconciliation $1.00 tolerance from > to >=',
      () => checkEspp04Lint(mod.evaluateEsppLint, base2025)
    );
  }

  // ==========================================================================
  // 3. ESPP Ruleset Mutants (3) — packages/core/src/rulesets/2025/tier1.ts
  // ==========================================================================
  {
    const r = mutateRuleset2025(base2025, 'E15-RS-ESPP-GRANT-YEARS', (rs) => {
      (rs.espp.qualifyingGrantHoldingYears as { value: number }).value = 1;
    });
    recordResult(
      'E15-RS-ESPP-GRANT-YEARS',
      'RULESET_ESPP',
      'packages/core/src/rulesets/2025/tier1.ts',
      'Mutate ESPP qualifyingGrantHoldingYears from 2 to 1',
      () => checkEspp02(computeEsppTier1, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'E16-RS-ESPP-TRANSFER-YEARS', (rs) => {
      (rs.espp.qualifyingTransferHoldingYears as { value: number }).value = 2;
    });
    recordResult(
      'E16-RS-ESPP-TRANSFER-YEARS',
      'RULESET_ESPP',
      'packages/core/src/rulesets/2025/tier1.ts',
      'Mutate ESPP qualifyingTransferHoldingYears from 1 to 2',
      () => checkEspp01(computeEsppTier1, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'E17-RS-ESPP-MAX-DISCOUNT', (rs) => {
      (rs.espp.maxStatutoryDiscountBps as { value: RateBps }).value = rateBps(1_400);
    });
    recordResult(
      'E17-RS-ESPP-MAX-DISCOUNT',
      'RULESET_ESPP',
      'packages/core/src/rulesets/2025/tier1.ts',
      'Mutate ESPP maxStatutoryDiscountBps from 1500 bps to 1400 bps',
      () => checkEspp04Lint(evaluateEsppLint, r)
    );
  }

  // ==========================================================================
  // 4. Tier 2 Compiled Operator Mutants (21)
  // ==========================================================================
  {
    const mod = await importMutatedDistModuleStrict<{ computeScheduleETier2: typeof computeScheduleETier2 }>(
      '@taxir/calc',
      './forms/sch-e.js',
      `const isPersonalUseResidence = isDwelling && prop.personalUseDays > sec280APersonalUseThresholdDays;`,
      `const isPersonalUseResidence = isDwelling && prop.personalUseDays >= sec280APersonalUseThresholdDays;`
    );
    recordResult(
      'T2-01-OP-SCHE-280A-PERS-CLIFF',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/sch-e.js',
      'Change IRC § 280A(d)(1) personal-use residence cliff from > 14 to >= 14 days',
      () => checkT2C01(mod.computeScheduleETier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeScheduleETier2: typeof computeScheduleETier2 }>(
      '@taxir/calc',
      './forms/sch-e.js',
      `const isDeMinimis15DayExcluded = isPersonalUseResidence && prop.fairRentalDays < DE_MINIMIS_RENTAL_DAYS_EXCLUSIVE;`,
      `const isDeMinimis15DayExcluded = isPersonalUseResidence && prop.fairRentalDays <= DE_MINIMIS_RENTAL_DAYS_EXCLUSIVE;`
    );
    recordResult(
      'T2-02-OP-SCHE-280AG-15DAY',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/sch-e.js',
      'Change IRC § 280A(g) Masters < 15 days rule to <= 15 days',
      () => checkT2C01(mod.computeScheduleETier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeScheduleETier2: typeof computeScheduleETier2 }>(
      '@taxir/calc',
      './forms/sch-e.js',
      `const requiresOverflowStatementPdf = propertyCount > directPropertyLimit;`,
      `const requiresOverflowStatementPdf = propertyCount >= directPropertyLimit;`
    );
    recordResult(
      'T2-03-OP-SCHE-OVERFLOW-3PROP',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/sch-e.js',
      'Trigger Schedule E overflow statement at >= 3 properties instead of > 3',
      () => checkT2C01(mod.computeScheduleETier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computePass1Baseline: typeof computePass1Baseline }>(
      '@taxir/calc',
      './forms/pass1-baseline.js',
      `line4bTaxableIraDistributionsDollars, line5bTaxablePensionsAnnuitiesDollars`,
      `ZERO_DOLLARS, line5bTaxablePensionsAnnuitiesDollars`
    );
    recordResult(
      'T2-04-OP-PASS1-F8606-MAGI',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/pass1-baseline.js',
      'Drop reconciled Form 8606 Line 4b taxable IRA income from Pass 1 / Form 8582 MAGI (M1 F4)',
      () => checkT2C02(computeForm8582Tier2, base2025, mod.computePass1Baseline)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computePass1Baseline: typeof computePass1Baseline }>(
      '@taxir/calc',
      './forms/pass1-baseline.js',
      `const preScheduleEMagiForPalDollars = ruleset.passiveRental.excludeHalfSeTaxFromPalMagi.value\n        ? addDollars(preScheduleEAgiDollars, schedule1Line15HalfSeDeductionDollars)\n        : preScheduleEAgiDollars;`,
      `const preScheduleEMagiForPalDollars = preScheduleEAgiDollars;`
    );
    recordResult(
      'T2-05-OP-PASS1-HALFSE-PAL',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/pass1-baseline.js',
      'Omit TY 2025 Form 8582 half-SE tax MAGI exclusion add-back (M1 F4)',
      () => checkT2C02(computeForm8582Tier2, base2025, mod.computePass1Baseline)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm8582Tier2: typeof computeForm8582Tier2 }>(
      '@taxir/calc',
      './forms/f8582.js',
      `const isMfsLivedTogether = filingStatus === 'MFS' && !mfsLivedApartAllYearInd;`,
      `const isMfsLivedTogether = false;`
    );
    recordResult(
      'T2-06-OP-F8582-MFS-TOGETHER',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/f8582.js',
      'Disable MFS lived-together $0 special allowance cap on Form 8582',
      () => checkT2C03A(mod.computeForm8582Tier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm8582Tier2: typeof computeForm8582Tier2 }>(
      '@taxir/calc',
      './forms/f8582.js',
      `const excessMagiCents = modifiedAgiForPalCents > phaseoutStartCents`,
      `const excessMagiCents = false`
    );
    recordResult(
      'T2-07-OP-F8582-PHASEOUT-GATE',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/f8582.js',
      'Disable IRC § 469(i)(3) 50% Form 8582 MAGI special allowance phaseout',
      () => checkT2C02(mod.computeForm8582Tier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm8582Tier2: typeof computeForm8582Tier2 }>(
      '@taxir/calc',
      './forms/f8582.js',
      `// Standard passive rental real estate activity.\n        if (prop.activeParticipationInd) {`,
      `// Standard passive rental real estate activity.\n        if (true) {`
    );
    recordResult(
      'T2-08-OP-F8582-ACTIVE-GATE',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/f8582.js',
      'Grant $25,000 special allowance to non-active passive rental properties',
      () => checkT2C03B(mod.computeForm8582Tier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm8959Tier2: typeof computeForm8959Tier2 }>(
      '@taxir/calc',
      './forms/f8959.js',
      `const remainingThresholdForSeDollars = maxDollars(ZERO_DOLLARS, subDollars(filingThresholdDollars, w2MedicareWagesDollars));`,
      `const remainingThresholdForSeDollars = filingThresholdDollars;`
    );
    recordResult(
      'T2-09-OP-F8959-SE-REMAINING',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/f8959.js',
      'Omit Form 8959 Part II W-2 threshold consumption before SE Additional Medicare Tax',
      () => checkT2C04(mod.computeForm8959Tier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm8959Tier2: typeof computeForm8959Tier2 }>(
      '@taxir/calc',
      './forms/f8959.js',
      `excessWithholdingRawCents = maxCents(ZERO_CENTS, subCents(box6Aggregate.rawValueCents, expectedRegularMedicareCents));`,
      `excessWithholdingRawCents = ZERO_CENTS;`
    );
    recordResult(
      'T2-10-OP-F8959-BOX6-CREDIT',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/f8959.js',
      'Drop Form 8959 Line 24 excess Box 6 Medicare withholding credit',
      () => checkT2C04(mod.computeForm8959Tier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm8960Tier2: typeof computeForm8960Tier2 }>(
      '@taxir/calc',
      './forms/f8960.js',
      `const itemizedInvestmentInterestDollars = isItemizing && rawInvestmentInterestCents > 0`,
      `const itemizedInvestmentInterestDollars = rawInvestmentInterestCents > 0`
    );
    recordResult(
      'T2-11-OP-F8960-LINE9A-STDDED',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/f8960.js',
      'Allow Form 8960 Line 9a investment interest deduction on Standard Deduction returns (M1 F3)',
      () => checkT2C05(mod.computeForm8960Tier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm8960Tier2: typeof computeForm8960Tier2 }>(
      '@taxir/calc',
      './forms/f8960.js',
      `computeForm2555NiitMagiAddBackDollars(snapshot?.form2555 ?? computeForm2555Tier3(input, ruleset, roundingMode))`,
      `(snapshot?.form2555 ?? computeForm2555Tier3(input, ruleset, roundingMode)).totalNetExcludedForMagiAndFeitwDollars`
    );
    recordResult(
      'T2-12-OP-F8960-F2555-LINE42',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/f8960.js',
      'Incorrectly include Form 2555 housing exclusion in Form 8960 Line 13 NIIT MAGI add-back (M2 §5.1)',
      () => checkT2C06(mod.computeForm8960Tier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm8960Tier2: typeof computeForm8960Tier2 }>(
      '@taxir/calc',
      './forms/f8960.js',
      `const taxableNiiBaseDollars = minDollars(netInvestmentIncomeDollars, excessMagiOverThresholdDollars);`,
      `const taxableNiiBaseDollars = netInvestmentIncomeDollars;`
    );
    recordResult(
      'T2-13-OP-F8960-MIN-NII-MAGI',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/f8960.js',
      'Omit Form 8960 Line 16 min(NII, excess MAGI) cap',
      () => checkT2C05(mod.computeForm8960Tier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm6251Tier2: typeof computeForm6251Tier2 }>(
      '@taxir/calc',
      './forms/f6251.js',
      `const seniorDeductionAddBackDollars = maxDollars(ZERO_DOLLARS, pass3.schedule1APartV.allowableSeniorDeductionDollars);`,
      `const seniorDeductionAddBackDollars = ZERO_DOLLARS;`
    );
    recordResult(
      'T2-14-OP-F6251-SENIOR-ADDBACK',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/f6251.js',
      'Omit TY 2025 Form 6251 Line 1a/1b Enhanced Senior Deduction AMTI add-back (M2 F6)',
      () => checkT2C07A(mod.computeForm6251Tier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm6251Tier2: typeof computeForm6251Tier2 }>(
      '@taxir/calc',
      './forms/f6251.js',
      `const saltAddBackDollars = pass3.selectedMethod === 'ITEMIZED'\n        ? pass3.scheduleA.deductibleSaltDollars\n        : pass3.line12eDeductionDollars;`,
      `const saltAddBackDollars = ZERO_DOLLARS;`
    );
    recordResult(
      'T2-15-OP-F6251-SALT-ADDBACK',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/f6251.js',
      'Omit Form 6251 Line 2a SALT / Standard Deduction AMTI add-back',
      () => checkT2C07B(mod.computeForm6251Tier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm6251Tier2: typeof computeForm6251Tier2 }>(
      '@taxir/calc',
      './forms/f6251.js',
      `mfsAddBackDollars = minDollars(exemptionBeforePhaseoutDollars, rawAddBack);`,
      `mfsAddBackDollars = ZERO_DOLLARS;`
    );
    recordResult(
      'T2-16-OP-F6251-MFS-ADDBACK',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/f6251.js',
      'Disable IRC § 55(d)(2) MFS high-income AMTI exemption clawback add-back',
      () => checkT2C09(mod.computeForm6251Tier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm6251Tier2: typeof computeForm6251Tier2 }>(
      '@taxir/calc',
      './forms/f6251.js',
      `const hasPreferentialIncome = amtTaxableExcessDollars > 0 && rawTotalPrefDollars > 0;`,
      `const hasPreferentialIncome = false;`
    );
    recordResult(
      'T2-17-OP-F6251-PART3-CEILING',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/f6251.js',
      'Disable Form 6251 Part III preferential capital gains/QD ceiling',
      () => checkT2C08(mod.computeForm6251Tier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm6251Tier2: typeof computeForm6251Tier2 }>(
      '@taxir/calc',
      './forms/f6251.js',
      `const useAmtFeitw = amtTaxableExcessDollars > 0 && wsLine2c > 0;`,
      `const useAmtFeitw = false;`
    );
    recordResult(
      'T2-18-OP-F6251-AMT-FEITW-GATE',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/f6251.js',
      'Disable Form 6251 + Form 2555 AMT Foreign Earned Income Tax Worksheet (M2 F6)',
      () => checkT2C10C(mod.computeForm6251Tier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm6251Tier2: typeof computeForm6251Tier2 }>(
      '@taxir/calc',
      './forms/f6251.js',
      `amtCapGainExcessDollars = useAmtFeitw\n            ? maxDollars(ZERO_DOLLARS, subDollars(rawTotalPrefDollars, amtTaxableExcessDollars))\n            : ZERO_DOLLARS;`,
      `amtCapGainExcessDollars = useAmtFeitw\n            ? maxDollars(ZERO_DOLLARS, subDollars(rawTotalPrefDollars, partIIILine12))\n            : ZERO_DOLLARS;`
    );
    recordResult(
      'T2-19-OP-F6251-AMT-FEITW-CAPEX',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/f6251.js',
      'Compare Part III AMT capital gain excess against wsLine3 instead of Form 6251 Line 6 (M2 F6)',
      () => checkT2C10A(mod.computeForm6251Tier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm6251Tier2: typeof computeForm6251Tier2 }>(
      '@taxir/calc',
      './forms/f6251.js',
      `const tentativeMinimumTaxDollars = maxDollars(ZERO_DOLLARS, subDollars(line7BeforeAmtFtcDollars, amtForeignTaxCreditLine8Dollars));`,
      `const tentativeMinimumTaxDollars = line7BeforeAmtFtcDollars;`
    );
    recordResult(
      'T2-20-OP-F6251-LINE8-AMTFTC',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/f6251.js',
      'Drop Form 6251 Line 8 AMT Foreign Tax Credit subtraction from Line 9 TMT (M2 F5)',
      () => checkT2C10B(mod.computeForm6251Tier2, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm4868Tier2: typeof computeForm4868Tier2 }>(
      '@taxir/calc',
      './forms/f4868.js',
      `const balanceDueDollars = maxDollars(ZERO_DOLLARS, subDollars(estimatedTotalTaxDollars, totalPaymentsDollars));`,
      `const balanceDueDollars = subDollars(estimatedTotalTaxDollars, totalPaymentsDollars);`
    );
    recordResult(
      'T2-21-OP-F4868-BALDUE-CLAMP',
      'OPERATOR_TIER2_CALC',
      'packages/calc/dist/forms/f4868.js',
      'Remove Form 4868 Line 6 non-negative clamp allowing negative balance due',
      () => checkT2C11(mod.computeForm4868Tier2, base2025)
    );
  }

  // ==========================================================================
  // 5. Tier 2 Ruleset Mutants (10) — packages/core/src/rulesets/2025/tier2.ts
  // ==========================================================================
  {
    const r = mutateRuleset2025(base2025, 'T2-R01-RS-PAL-ALLOWANCE-25K', (rs) => {
      (rs.passiveRental.specialAllowanceByStatus.SINGLE as { value: WholeDollars }).value =
        wholeDollars(24_999);
    });
    recordResult(
      'T2-R01-RS-PAL-ALLOWANCE-25K',
      'RULESET_TIER2',
      'packages/core/src/rulesets/2025/tier2.ts',
      'Mutate Form 8582 SINGLE special allowance from $25,000 to $24,999',
      () => checkT2C02(computeForm8582Tier2, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T2-R02-RS-PAL-EXCLUDE-HALFSE', (rs) => {
      (rs.passiveRental.excludeHalfSeTaxFromPalMagi as { value: boolean }).value = false;
    });
    recordResult(
      'T2-R02-RS-PAL-EXCLUDE-HALFSE',
      'RULESET_TIER2',
      'packages/core/src/rulesets/2025/tier2.ts',
      'Flip TY 2025 excludeHalfSeTaxFromPalMagi from true to false (M1 F4)',
      () => checkT2C02(computeForm8582Tier2, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T2-R03-RS-F8959-QSS-200K', (rs) => {
      (rs.additionalMedicareTax.thresholdByStatus.QSS as { value: WholeDollars }).value =
        wholeDollars(250_000);
    });
    recordResult(
      'T2-R03-RS-F8959-QSS-200K',
      'RULESET_TIER2',
      'packages/core/src/rulesets/2025/tier2.ts',
      'Mutate Form 8959 QSS threshold from $200,000 to $250,000',
      () => checkT2C04(computeForm8959Tier2, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T2-R04-RS-F8959-RATE-90BPS', (rs) => {
      (rs.additionalMedicareTax.rateBps as { value: RateBps }).value = rateBps(80);
    });
    recordResult(
      'T2-R04-RS-F8959-RATE-90BPS',
      'RULESET_TIER2',
      'packages/core/src/rulesets/2025/tier2.ts',
      'Mutate Form 8959 Additional Medicare Tax rate from 90 bps (0.9%) to 80 bps',
      () => checkT2C04(computeForm8959Tier2, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T2-R05-RS-F8960-QSS-250K', (rs) => {
      (rs.niit.thresholdByStatus.QSS as { value: WholeDollars }).value = wholeDollars(200_000);
    });
    recordResult(
      'T2-R05-RS-F8960-QSS-250K',
      'RULESET_TIER2',
      'packages/core/src/rulesets/2025/tier2.ts',
      'Mutate Form 8960 QSS NIIT threshold from $250,000 to $200,000',
      () => checkT2C05(computeForm8960Tier2, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T2-R06-RS-F8960-RATE-380BPS', (rs) => {
      (rs.niit.rateBps as { value: RateBps }).value = rateBps(370);
    });
    recordResult(
      'T2-R06-RS-F8960-RATE-380BPS',
      'RULESET_TIER2',
      'packages/core/src/rulesets/2025/tier2.ts',
      'Mutate Form 8960 NIIT rate from 380 bps (3.8%) to 370 bps',
      () => checkT2C05(computeForm8960Tier2, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T2-R07-RS-AMT-EXEMPT-SINGLE', (rs) => {
      (rs.amt.exemptionByStatus.SINGLE as { value: WholeDollars }).value = wholeDollars(88_000);
    });
    recordResult(
      'T2-R07-RS-AMT-EXEMPT-SINGLE',
      'RULESET_TIER2',
      'packages/core/src/rulesets/2025/tier2.ts',
      'Mutate TY 2025 SINGLE AMT exemption from $88,100 to $88,000',
      () => checkT2C07A(computeForm6251Tier2, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T2-R08-RS-AMT-PHASEOUT-MFJ', (rs) => {
      (rs.amt.phaseoutThresholdByStatus.MFJ as { value: WholeDollars }).value =
        wholeDollars(1_252_600);
    });
    recordResult(
      'T2-R08-RS-AMT-PHASEOUT-MFJ',
      'RULESET_TIER2',
      'packages/core/src/rulesets/2025/tier2.ts',
      'Mutate TY 2025 MFJ AMT exemption phaseout threshold from $1,252,700 to $1,252,600',
      () => checkT2C08(computeForm6251Tier2, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T2-R09-RS-AMT-PHASEOUT-RATE25', (rs) => {
      (rs.amt.phaseoutRateBps as { value: RateBps }).value = rateBps(2_600);
    });
    recordResult(
      'T2-R09-RS-AMT-PHASEOUT-RATE25',
      'RULESET_TIER2',
      'packages/core/src/rulesets/2025/tier2.ts',
      'Mutate TY 2025 AMT exemption phaseout rate from 2500 bps (25%) to 2600 bps',
      () => checkT2C08(computeForm6251Tier2, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T2-R10-RS-AMT-28PCT-SPLIT', (rs) => {
      (rs.amt.rate28ThresholdByStatus.SINGLE as { value: WholeDollars }).value =
        wholeDollars(239_000);
    });
    recordResult(
      'T2-R10-RS-AMT-28PCT-SPLIT',
      'RULESET_TIER2',
      'packages/core/src/rulesets/2025/tier2.ts',
      'Mutate TY 2025 SINGLE AMT 26%/28% split from $239,100 to $239,000',
      () => checkT2C07B(computeForm6251Tier2, r)
    );
  }

  // ==========================================================================
  // 6. Tier 3 & Cross-Form Compiled Operator Mutants (27)
  // ==========================================================================
  // Form 2555 (8)
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm2555Tier3: typeof computeForm2555Tier3 }>(
      '@taxir/calc',
      './forms/f2555.js',
      `else if (filing.qualifyingDaysInTaxYear < pptRequiredForeignDays)`,
      `else if (filing.qualifyingDaysInTaxYear <= pptRequiredForeignDays)`
    );
    recordResult(
      'T3-01-OP-F2555-PPT-330',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f2555.js',
      'Reject exact 330-day Form 2555 Physical Presence Test boundary (< to <=)',
      () => checkF2555Ppt330(mod.computeForm2555Tier3, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm2555Tier3: typeof computeForm2555Tier3 }>(
      '@taxir/calc',
      './forms/f2555.js',
      `if (filing.employerTypeCd === 'US_GOVT') {\n        return 'US_GOVT_EMPLOYER';\n    }`,
      `if (false) {\n        return 'US_GOVT_EMPLOYER';\n    }`
    );
    recordResult(
      'T3-02-OP-F2555-US-GOVT',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f2555.js',
      'Bypass IRC § 911(b)(1)(B)(ii) US_GOVT employer FEIE disqualification',
      () => checkF2555UsGovt(mod.computeForm2555Tier3, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm2555Tier3: typeof computeForm2555Tier3 }>(
      '@taxir/calc',
      './forms/f2555.js',
      `if (filing.revokedPriorFeieWithin5YearsInd) {\n        return 'REVOKED_WITHIN_5_YEARS';\n    }`,
      `if (false) {\n        return 'REVOKED_WITHIN_5_YEARS';\n    }`
    );
    recordResult(
      'T3-03-OP-F2555-REVOKED-5YR',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f2555.js',
      'Bypass 5-year IRC § 911(e)(2) FEIE revocation bar',
      () => checkF2555Revoked(mod.computeForm2555Tier3, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm2555Tier3: typeof computeForm2555Tier3 }>(
      '@taxir/calc',
      './forms/f2555.js',
      `const foreignEarnedIncomeExclusionDollars = minDollars(proratedMaxExclusionDollars, remainingFeiForExclusion);`,
      `const foreignEarnedIncomeExclusionDollars = remainingFeiForExclusion;`
    );
    recordResult(
      'T3-04-OP-F2555-FEIE-CAP',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f2555.js',
      'Remove Form 2555 Line 42 statutory $130,000 FEIE cap',
      () => checkF2555London(mod.computeForm2555Tier3, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm2555Tier3: typeof computeForm2555Tier3 }>(
      '@taxir/calc',
      './forms/f2555.js',
      `totalHousingAmountDollars = maxDollars(ZERO_DOLLARS, subDollars(cappedHousingExpensesDollars, proratedHousingBaseDollars));`,
      `totalHousingAmountDollars = cappedHousingExpensesDollars;`
    );
    recordResult(
      'T3-05-OP-F2555-HOUSING-BASE',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f2555.js',
      'Omit Form 2555 Line 32 16% base housing subtraction',
      () => checkF2555London(mod.computeForm2555Tier3, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm2555Tier3: typeof computeForm2555Tier3 }>(
      '@taxir/calc',
      './forms/f2555.js',
      `const line45NetExclusionDollars = maxDollars(ZERO_DOLLARS, subDollars(grossExclusionLine43, disallowedAllocableDeductionsDollars));`,
      `const line45NetExclusionDollars = grossExclusionLine43;`
    );
    recordResult(
      'T3-06-OP-F2555-DISALLOWED-DED',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f2555.js',
      'Omit Form 2555 Line 44 IRC § 911(d)(6) disallowed allocable deductions subtraction',
      () => checkF2555Disallowed(mod.computeForm2555Tier3, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeFeitwTaxTier3: typeof computeFeitwTaxTier3 }>(
      '@taxir/calc',
      './forms/f2555.js',
      `const capitalGainExcessDollars = line2c > 0 ? maxDollars(ZERO_DOLLARS, subDollars(rawPref, line1)) : ZERO_DOLLARS;`,
      `const capitalGainExcessDollars = ZERO_DOLLARS;`
    );
    recordResult(
      'T3-07-OP-F2555-FEITW-CAPGAIN-EXCESS',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f2555.js',
      'Drop FEITW capital gain excess reduction when QD/LTCG exceeds Line 15 TI',
      () => checkF2555FeitwCapGain(mod.computeFeitwTaxTier3, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{
      computeForm2555NiitMagiAddBackDollars: typeof computeForm2555NiitMagiAddBackDollars;
    }>(
      '@taxir/calc',
      './forms/f2555.js',
      `totalBig += BigInt(maxDollars(ZERO_DOLLARS, subDollars(line42, allocableLine44)));`,
      `totalBig += BigInt(maxDollars(ZERO_DOLLARS, subDollars(grossLine43, line44)));`
    );
    recordResult(
      'T3-08-OP-F2555-NIIT-ADDBACK',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f2555.js',
      'Include Line 36 housing exclusion inside computeForm2555NiitMagiAddBackDollars (M2 §5.1)',
      () => checkF2555NiitAddBack(mod.computeForm2555NiitMagiAddBackDollars, base2025)
    );
  }

  // Form 1116 (8)
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm1116Tier3: typeof computeForm1116Tier3 }>(
      '@taxir/calc',
      './forms/f1116.js',
      `passiveBasketRawTaxesDollars <= sec904jCapDollars) {`,
      `passiveBasketRawTaxesDollars < sec904jCapDollars) {`
    );
    recordResult(
      'T3-09-OP-F1116-904J-BOUNDARY',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f1116.js',
      'Break exact $300 IRC § 904(j) direct credit bypass boundary (<= to <)',
      () => checkF1116Sec904jSingle(mod.computeForm1116Tier3, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm1116Tier3: typeof computeForm1116Tier3 }>(
      '@taxir/calc',
      './forms/f1116.js',
      `return SEC_901J_COUNTRY_SET.has(countryCd.toUpperCase());`,
      `return false;`
    );
    recordResult(
      'T3-10-OP-F1116-901J-SANCTIONED',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f1116.js',
      'Disable IRC § 901(j) sanctioned-country foreign tax credit disallowance',
      () => checkF1116Sanctioned(mod.computeForm1116Tier3, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm1116Tier3: typeof computeForm1116Tier3 }>(
      '@taxir/calc',
      './forms/f1116.js',
      `const creditableCurrentTaxesDollars = subDollars(after901jDollars, form2555DisallowedTaxesDollars);`,
      `const creditableCurrentTaxesDollars = after901jDollars;`
    );
    recordResult(
      'T3-11-OP-F1116-2555-LINE12-SCALEDOWN',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f1116.js',
      'Omit Form 1116 Line 12 IRC § 911(d)(6) scale-down of foreign taxes on excluded FEI',
      () => checkF1116ScaleDown(mod.computeForm1116Tier3, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm1116Tier3: typeof computeForm1116Tier3 }>(
      '@taxir/calc',
      './forms/f1116.js',
      `if (age > cfYears) {\n                expiredCarryoverDollars = addDollars(expiredCarryoverDollars, entryDollars);\n            }`,
      `if (age >= cfYears) {\n                expiredCarryoverDollars = addDollars(expiredCarryoverDollars, entryDollars);\n            }`
    );
    recordResult(
      'T3-12-OP-F1116-10YR-FIFO-EXPIRE',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f1116.js',
      'Prematurely expire 10-year-old Form 1116 FTC carryforwards (> to >=)',
      () => checkF1116Fifo10Yr(mod.computeForm1116Tier3, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm1116Tier3: typeof computeForm1116Tier3 }>(
      '@taxir/calc',
      './forms/f1116.js',
      `apportionedLine3gDollars = multiplyDollarsByRationalToDollars(apportionableLine3aDollars, BigInt(line3d), BigInt(line3e));`,
      `apportionedLine3gDollars = ZERO_DOLLARS;`
    );
    recordResult(
      'T3-13-OP-F1116-LINE3G-APPORTION',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f1116.js',
      'Zero Form 1116 Line 3g gross-income apportionment of standard/itemized deductions',
      () => checkF1116Fifo10Yr(mod.computeForm1116Tier3, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm1116Tier3: typeof computeForm1116Tier3 }>(
      '@taxir/calc',
      './forms/f1116.js',
      `const effectiveBasketCeilingDollars = minDollars(ftcLimitationDollars, remainingRegularTaxHeadroomDollars);`,
      `const effectiveBasketCeilingDollars = ftcLimitationDollars;`
    );
    recordResult(
      'T3-14-OP-F1116-LINE20-HEADROOM-CAP',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f1116.js',
      'Allow multi-basket Form 1116 credits to double-consume regular tax headroom',
      () => checkF1116TwoBasketsHeadroom(mod.computeForm1116Tier3, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{
      computeAmtForeignTaxCreditDollars: typeof computeAmtForeignTaxCreditDollars;
    }>(
      '@taxir/calc',
      './forms/f1116.js',
      `: maxDollars(ZERO_DOLLARS, addDollars(subDollars(subDollars(pass3.line12eDeductionDollars, pass3.scheduleA.deductibleSaltDollars), pass3.scheduleA.deductibleCharitableDollars), pass3.scheduleA.sec68ReductionDollars));`,
      `: maxDollars(ZERO_DOLLARS, pass3.line12eDeductionDollars);`
    );
    recordResult(
      'T3-15-OP-F1116-AMTFTC-SALT-EXCL',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f1116.js',
      'Fail to exclude disallowed SALT from AMT Form 1116 Line 3a apportionable deductions (M2 F5)',
      () => checkF1116AmtFtcSalt(mod.computeAmtForeignTaxCreditDollars, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm1116Tier3: typeof computeForm1116Tier3 }>(
      '@taxir/calc',
      './forms/f1116.js',
      `const feitwLine2c2555Dollars = maxDollars(ZERO_DOLLARS, subDollars(excluded2555Dollars, feitwRelatedDisallowed2555Dollars));`,
      `const feitwLine2c2555Dollars = excluded2555Dollars;`
    );
    recordResult(
      'T3-16-OP-F1116-WSLINE2B-FEITW',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f1116.js',
      'Omit Form 2555 related disallowed deductions (wsLine2b) from Form 1116 FEITW rate-diff stacking (M2)',
      () => checkF1116WsLine2bQd(mod.computeForm1116Tier3, base2025)
    );
  }

  // Form 1040 Cross-Form Pass 5 Wiring (2)
  {
    const mod = await importMutatedDistModuleStrict<{ calculateReturn: typeof calculateReturn }>(
      '@taxir/calc',
      './forms/f1040.js',
      `            const form1116 = computeForm1116Tier3({
                input,
                ruleset,
                roundingMode,
                agiDollars: state.line11AdjustedGrossIncome,
                taxableIncomeLine15Dollars: state.line15TaxableIncome,
                regularTaxBeforeCreditsDollars: state.line16Tax,
                seniorDeductionLine13aDollars: state.pass3.schedule1APartV.allowableSeniorDeductionDollars,
                pass3: state.pass3,
                scheduleD: state.scheduleD,
                worldwideQualifiedDividendsDollars: state.line3aQualifiedDividends,
                form2555,
                worldwideGrossIncomeDollars,
                record,
            });
            state.form1116 = form1116;
            state.line20Schedule3NonrefundableCredits = form1116.schedule3Line1ForeignTaxCreditDollars;
            const form6251 = computeForm6251Tier2({
                input,
                ruleset,
                roundingMode,
                agiDollars: state.line11AdjustedGrossIncome,
                pass3: state.pass3,
                scheduleD: state.scheduleD,
                line3aQualifiedDividendsDollars: state.line3aQualifiedDividends,
                line7aCapitalGainDistributionsDollars: state.line7aCapitalGainDistributions,
                regularTaxLine16Dollars: state.line16Tax,
                form1116,
                form2555,
                worldwideGrossIncomeDollars,
                form4562AmtDepreciationAdjustmentDollars: state.form4562.amtDepreciationAdjustmentLine2lDollars,
                record,
            });
            state.form6251 = form6251;
            const sch2Line1 = form6251.amtTaxLine11Dollars;
            const sch2Line1a = state.form8962.excessAptcRepaymentLine29Dollars;
            state.line17Schedule2PartITax = addDollars(sch2Line1, sch2Line1a);
            state.line18TaxPlusSchedule2 = addDollars(state.line16Tax, state.line17Schedule2PartITax);`,
      `            const form6251 = computeForm6251Tier2({
                input,
                ruleset,
                roundingMode,
                agiDollars: state.line11AdjustedGrossIncome,
                pass3: state.pass3,
                scheduleD: state.scheduleD,
                line3aQualifiedDividendsDollars: state.line3aQualifiedDividends,
                line7aCapitalGainDistributionsDollars: state.line7aCapitalGainDistributions,
                regularTaxLine16Dollars: state.line16Tax,
                form2555,
                worldwideGrossIncomeDollars,
                form4562AmtDepreciationAdjustmentDollars: state.form4562.amtDepreciationAdjustmentLine2lDollars,
                record,
            });
            state.form6251 = form6251;
            const sch2Line1 = form6251.amtTaxLine11Dollars;
            const sch2Line1a = state.form8962.excessAptcRepaymentLine29Dollars;
            state.line17Schedule2PartITax = addDollars(sch2Line1, sch2Line1a);
            state.line18TaxPlusSchedule2 = addDollars(state.line16Tax, state.line17Schedule2PartITax);
            const form1116 = computeForm1116Tier3({
                input,
                ruleset,
                roundingMode,
                agiDollars: state.line11AdjustedGrossIncome,
                taxableIncomeLine15Dollars: state.line15TaxableIncome,
                regularTaxBeforeCreditsDollars: state.line18TaxPlusSchedule2,
                seniorDeductionLine13aDollars: state.pass3.schedule1APartV.allowableSeniorDeductionDollars,
                pass3: state.pass3,
                scheduleD: state.scheduleD,
                worldwideQualifiedDividendsDollars: state.line3aQualifiedDividends,
                form2555,
                worldwideGrossIncomeDollars,
                record,
            });
            state.form1116 = form1116;
            state.line20Schedule3NonrefundableCredits = form1116.schedule3Line1ForeignTaxCreditDollars;`
    );
    recordResult(
      'T3-17-OP-F1040-PASS5-F1116-CAP',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f1040.js',
      'Reintroduce P1.1 bug: pass Line 18 (incl. AMT) instead of Line 16 regular tax to Form 1116 (M2 F5)',
      () => checkF1040Pass5AmtFtc(mod.calculateReturn)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ calculateReturn: typeof calculateReturn }>(
      '@taxir/calc',
      './forms/f1040.js',
      `form2555ExcludedDollars: computeForm2555NiitMagiAddBackDollars(form2555),`,
      `form2555ExcludedDollars: form2555.totalNetExcludedForMagiAndFeitwDollars,`
    );
    recordResult(
      'T3-18-OP-F1040-F8960-NIIT-F2555',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f1040.js',
      'Pass Form 2555 Line 45+50 (incl. housing) instead of Line 42 add-back into Form 8960 in f1040.js (M2 §5.1)',
      () => checkF1040F8960Niit2555(mod.calculateReturn)
    );
  }

  // Form 8938 (2)
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm8938Tier3: typeof computeForm8938Tier3 }>(
      '@taxir/calc',
      './forms/f8938.js',
      `const isAttached = yearEndAgg.rawValueCents > dollarsToCents(thresholdYearEndDollars) ||\n        maxValueAgg.rawValueCents > dollarsToCents(thresholdAnyDayDollars);`,
      `const isAttached = yearEndAgg.rawValueCents >= dollarsToCents(thresholdYearEndDollars) ||\n        maxValueAgg.rawValueCents >= dollarsToCents(thresholdAnyDayDollars);`
    );
    recordResult(
      'T3-19-OP-F8938-THRESHOLD-GT',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f8938.js',
      'Trigger Form 8938 FATCA attachment at exact $50k/$75k boundary (> to >=)',
      () => checkF8938Exact50k(mod.computeForm8938Tier3, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm8938Tier3: typeof computeForm8938Tier3 }>(
      '@taxir/calc',
      './forms/f8938.js',
      `const requiresFbarWarning = isAttached ||\n        maxValueAgg.rawValueCents > FORM8938_FBAR_THRESHOLD_CENTS ||\n        yearEndAgg.rawValueCents > FORM8938_FBAR_THRESHOLD_CENTS;`,
      `const requiresFbarWarning = isAttached ||\n        maxValueAgg.rawValueCents >= FORM8938_FBAR_THRESHOLD_CENTS ||\n        yearEndAgg.rawValueCents >= FORM8938_FBAR_THRESHOLD_CENTS;`
    );
    recordResult(
      'T3-20-OP-F8938-FBAR-10K-GT',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f8938.js',
      'Trigger FinCEN Form 114 FBAR warning at exact $10,000 boundary (> to >=)',
      () => checkF8938Exact10k(mod.computeForm8938Tier3, base2025)
    );
  }

  // Form 8606 (3)
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm8606Tier3: typeof computeForm8606Tier3 }>(
      '@taxir/calc',
      './forms/f8606.js',
      `const rawRatio = roundRationalHalfUp(BigInt(line5BasisForProRata) * FORM8606_RATIO_SCALE, BigInt(line9Denominator));`,
      `const rawRatio = (BigInt(line5BasisForProRata) * FORM8606_RATIO_SCALE) / BigInt(line9Denominator);`
    );
    recordResult(
      'T3-21-OP-F8606-LINE10-HALFUP',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f8606.js',
      'Truncate Form 8606 Line 10 pro-rata ratio instead of HALF_UP rounding',
      () => checkF8606RatioHalfUp(mod.computeForm8606Tier3, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm8606Tier3: typeof computeForm8606Tier3 }>(
      '@taxir/calc',
      './forms/f8606.js',
      `const nontaxableConversion = minDollars(rawNontaxableConversion, line5BasisForProRata);\n            const remainingLine5 = subDollars(line5BasisForProRata, nontaxableConversion);\n            const nontaxableNonConversion = minDollars(rawNontaxableNonConversion, remainingLine5);`,
      `const nontaxableConversion = rawNontaxableConversion;\n            const remainingLine5 = subDollars(line5BasisForProRata, nontaxableConversion);\n            const nontaxableNonConversion = rawNontaxableNonConversion;`
    );
    recordResult(
      'T3-22-OP-F8606-BASIS-CAP',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f8606.js',
      'Allow Form 8606 Line 13 basis recovery to exceed Line 5 total available basis',
      () => checkF8606BasisCap(mod.computeForm8606Tier3, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeForm8606Tier3: typeof computeForm8606Tier3 }>(
      '@taxir/calc',
      './forms/f8606.js',
      `const line5BasisForProRata = subDollars(totalBasisAvailableDollars, line4PostYearEndContributions);`,
      `const line5BasisForProRata = totalBasisAvailableDollars;`
    );
    recordResult(
      'T3-23-OP-F8606-LINE4-POST-YEAREND',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f8606.js',
      'Fail to exclude Jan 1–Apr 15 post-year-end IRA contributions from Form 8606 Line 5 pro-rata basis',
      () => checkF8606Line4Post(mod.computeForm8606Tier3, base2025)
    );
  }

  // Form 1099-R + Schedule A Cross-Form M1 Reconciliation (4)
  {
    const mod = await importMutatedDistModuleStrict<{
      reconcileIraLine4WithForm8606: typeof reconcileIraLine4WithForm8606;
    }>(
      '@taxir/calc',
      './forms/f1099-r.js',
      `reconciledLine4b = addDollars(reconciledLine4b, addDollars(f8606Taxable, uncoveredTaxable));`,
      `reconciledLine4b = addDollars(reconciledLine4b, addDollars(f8606Taxable, tradTaxable));`
    );
    recordResult(
      'T3-24-OP-F1099R-F8606-NO-DOUBLE-COUNT',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f1099-r.js',
      'Double-count custodian 1099-R Box 2a alongside Form 8606 taxable addition (M1 F2)',
      () => checkF1099rBackdoorReconcile(mod.reconcileIraLine4WithForm8606, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{
      reconcileIraLine4WithForm8606: typeof reconcileIraLine4WithForm8606;
    }>(
      '@taxir/calc',
      './forms/f1099-r.js',
      `if (!slip.iraSepSimpleInd || slip.owner !== owner) {`,
      `if (!slip.iraSepSimpleInd) {`
    );
    recordResult(
      'T3-25-OP-F1099R-MFJ-SPOUSE-ISOLATION',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f1099-r.js',
      'Break per-owner MFJ spouse isolation during Form 1099-R / Form 8606 Line 4 reconciliation (M1 F2)',
      () => checkF1099rMfjSpouse(mod.reconcileIraLine4WithForm8606, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{
      reconcileIraLine4WithForm8606: typeof reconcileIraLine4WithForm8606;
    }>(
      '@taxir/calc',
      './forms/f1099-r.js',
      `return normalizedCode === 'Q' || normalizedCode === 'T';`,
      `return normalizedCode === 'Q';`
    );
    recordResult(
      'T3-26-OP-F1099R-EXEMPT-CODE-T',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/f1099-r.js',
      'Treat Roth Code T distribution as Traditional IRA in Form 8606 reconciliation (M1 F2)',
      () => checkF1099rCodeT(mod.reconcileIraLine4WithForm8606, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{ computeScheduleATier1: typeof computeScheduleATier1 }>(
      '@taxir/calc',
      './forms/sch-a.js',
      `const deductibleInvestmentInterestDollars = rawInvestmentInterestCents > 0\n        ? minDollars(rawInvestmentInterestDollars, basicNiiDollars)\n        : ZERO_DOLLARS;`,
      `const deductibleInvestmentInterestDollars = rawInvestmentInterestCents > 0\n        ? rawInvestmentInterestDollars\n        : ZERO_DOLLARS;`
    );
    recordResult(
      'T3-27-OP-SCHA-163D-NII-CAP',
      'OPERATOR_TIER3_CALC',
      'packages/calc/dist/forms/sch-a.js',
      'Remove Schedule A Line 9 IRC § 163(d) basic NII deduction cap (M1 F3)',
      () => checkSchA163d(mod.computeScheduleATier1, base2025)
    );
  }

  // ==========================================================================
  // 7. Tier 3 Lint Operator Mutants (2) — packages/lint/dist/rules/tier3-8938-8606.js
  // ==========================================================================
  {
    const mod = await importMutatedDistModuleStrict<{
      checkForm86061099RReconciliation: typeof checkForm86061099RReconciliation;
    }>(
      '@taxir/lint',
      './rules/tier3-8938-8606.js',
      `if (f8606DistAndConv > 0 && tradTaxable > uncoveredTaxable) {`,
      `if (false) {`
    );
    recordResult(
      'T3-28-OP-LINT-F8606-RECONCILED',
      'OPERATOR_TIER3_LINT',
      'packages/lint/dist/rules/tier3-8938-8606.js',
      'Suppress INFO_FORM_8606_1099R_RECONCILED advisory when Form 8606 supersedes Box 2a (M1 F2)',
      () => checkLint8606Reconciled(mod.checkForm86061099RReconciliation, base2025)
    );
  }
  {
    const mod = await importMutatedDistModuleStrict<{
      checkForm86061099RReconciliation: typeof checkForm86061099RReconciliation;
    }>(
      '@taxir/lint',
      './rules/tier3-8938-8606.js',
      `if (form8606Exceeds1099R || uncoveredTrad1099RWithBasisOrActivity) {`,
      `if (form8606Exceeds1099R) {`
    );
    recordResult(
      'T3-29-OP-LINT-F8606-MISMATCH',
      'OPERATOR_TIER3_LINT',
      'packages/lint/dist/rules/tier3-8938-8606.js',
      'Suppress WARN_FORM_8606_1099R_MISMATCH on uncovered Traditional IRA 1099-R with basis (M1 F2)',
      () => checkLint8606Mismatch(mod.checkForm86061099RReconciliation, base2025)
    );
  }

  // ==========================================================================
  // 8. Tier 3 Ruleset Mutants (9 atomic single-fault) — packages/core/src/rulesets/2025/tier3.ts
  // ==========================================================================
  {
    const r = mutateRuleset2025(base2025, 'T3-R01-RULESET-FEIE-130K', (rs) => {
      (rs.foreignEarnedIncome.maxExclusionDollars as { value: WholeDollars }).value =
        wholeDollars(126_500);
    });
    recordResult(
      'T3-R01-RULESET-FEIE-130K',
      'RULESET_TIER3',
      'packages/core/src/rulesets/2025/tier3.ts',
      'Mutate TY 2025 FEIE maxExclusionDollars from $130,000 to $126,500',
      () => checkF2555London(computeForm2555Tier3, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T3-R02-RULESET-HOUSING-BASE-20800', (rs) => {
      (rs.foreignEarnedIncome.housingBaseAnnualDollars as { value: WholeDollars }).value =
        wholeDollars(20_240);
    });
    recordResult(
      'T3-R02-RULESET-HOUSING-BASE-20800',
      'RULESET_TIER3',
      'packages/core/src/rulesets/2025/tier3.ts',
      'Mutate TY 2025 Form 2555 housingBaseAnnualDollars from $20,800 to $20,240',
      () => checkF2555London(computeForm2555Tier3, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T3-R03-RULESET-LONDON-67K', (rs) => {
      (
        rs.foreignEarnedIncome.housingLimitByLocalityDollars.GB_LONDON as { value: WholeDollars }
      ).value = wholeDollars(39_000);
    });
    recordResult(
      'T3-R03-RULESET-LONDON-67K',
      'RULESET_TIER3',
      'packages/core/src/rulesets/2025/tier3.ts',
      'Mutate Notice 2025-16 GB_LONDON housing cap from $67,000 to $39,000',
      () => checkF2555London(computeForm2555Tier3, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T3-R04-RULESET-ZURICH-39219', (rs) => {
      (
        rs.foreignEarnedIncome.housingLimitByLocalityDollars.CH_ZURICH as { value: WholeDollars }
      ).value = wholeDollars(39_000);
    });
    recordResult(
      'T3-R04-RULESET-ZURICH-39219',
      'RULESET_TIER3',
      'packages/core/src/rulesets/2025/tier3.ts',
      'Mutate Notice 2025-16 CH_ZURICH housing cap from $39,219 to $39,000',
      () => checkF2555Zurich(computeForm2555Tier3, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T3-R05-RULESET-904J-MFJ-600', (rs) => {
      (rs.foreignTaxCredit.sec904jDirectCreditCapByStatus.MFJ as { value: WholeDollars }).value =
        wholeDollars(500);
    });
    recordResult(
      'T3-R05-RULESET-904J-MFJ-600',
      'RULESET_TIER3',
      'packages/core/src/rulesets/2025/tier3.ts',
      'Mutate Form 1116 MFJ § 904(j) direct credit cap from $600 to $500',
      () => checkF1116Sec904jMfj(computeForm1116Tier3, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T3-R06-RULESET-F1116-CF-10YR', (rs) => {
      (rs.foreignTaxCredit.carryforwardYears as { value: number }).value = 5;
    });
    recordResult(
      'T3-R06-RULESET-F1116-CF-10YR',
      'RULESET_TIER3',
      'packages/core/src/rulesets/2025/tier3.ts',
      'Mutate Form 1116 FTC carryforwardYears from 10 to 5',
      () => checkF1116Fifo10Yr(computeForm1116Tier3, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T3-R07-RULESET-F8938-DOMESTIC-50K', (rs) => {
      (
        rs.fatcaForm8938.domesticYearEndThresholdByStatus.SINGLE as { value: WholeDollars }
      ).value = wholeDollars(60_000);
    });
    recordResult(
      'T3-R07-RULESET-F8938-DOMESTIC-50K',
      'RULESET_TIER3',
      'packages/core/src/rulesets/2025/tier3.ts',
      'Mutate Form 8938 SINGLE domestic year-end threshold from $50,000 to $60,000',
      () => checkF8938Above50k(computeForm8938Tier3, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T3-R08-RULESET-F8606-7K', (rs) => {
      (rs.form8606.iraAnnualContributionLimitUnder50Dollars as { value: WholeDollars }).value =
        wholeDollars(7_500);
    });
    recordResult(
      'T3-R08-RULESET-F8606-7K',
      'RULESET_TIER3',
      'packages/core/src/rulesets/2025/tier3.ts',
      'Mutate TY 2025 Form 8606 IRA under-50 limit from $7,000 to $7,500',
      () => checkF8606LimitUnder50(computeForm8606Tier3, r)
    );
  }
  {
    const r = mutateRuleset2025(base2025, 'T3-R09-RULESET-F8606-CATCHUP-1K', (rs) => {
      (rs.form8606.iraCatchUpAge50Dollars as { value: WholeDollars }).value = wholeDollars(1_100);
    });
    recordResult(
      'T3-R09-RULESET-F8606-CATCHUP-1K',
      'RULESET_TIER3',
      'packages/core/src/rulesets/2025/tier3.ts',
      'Mutate TY 2025 Form 8606 IRA age 50+ catch-up limit from $1,000 to $1,100',
      () => checkF8606LimitAge50(computeForm8606Tier3, r)
    );
  }

  const totalMutants = results.length;
  const killedMutants = results.filter((r) => r.killed).length;
  const survivedMutants = totalMutants - killedMutants;
  const killScore = totalMutants === 0 ? 1 : killedMutants / totalMutants;
  const killScorePct = Math.round(killScore * 10_000) / 100;
  const survivedIds = results.filter((r) => !r.killed).map((r) => r.id);
  const durationMs = Math.round(performance.now() - startMs);

  const report: Tier23EsppMutationAuditReport = Object.freeze({
    totalMutants,
    killedMutants,
    survivedMutants,
    killScore,
    killScorePct,
    durationMs,
    survivedIds: Object.freeze(survivedIds),
    results: Object.freeze(results),
  });

  if (throwOnBelowThreshold && killScore < minKillScore) {
    throw new Error(
      `Tier 2/3/ESPP mutation kill score ${killScorePct.toFixed(1)}% (${killedMutants}/${totalMutants}) is below required ${(minKillScore * 100).toFixed(1)}%; survived=[${survivedIds.join(', ')}]`
    );
  }

  return report;
}
