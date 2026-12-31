import { performance } from 'node:perf_hooks';
import { calculateReturn } from '@taxir/calc';
import {
  assertNoForbiddenIdentityKeys,
  assetRef,
  bizRef,
  careProviderRef,
  cents,
  depAssetRef,
  depRef,
  employerRef,
  esppRef,
  f1095aRef,
  f1098eRef,
  f1098tRef,
  f1099gRef,
  f1099rRef,
  gift8283Ref,
  homeOfficeRef,
  isoRef,
  k1Ref,
  lotRef,
  payerRef,
  propDispRef,
  qbiAggRef,
  rentalRef,
  schoolRef,
  SCHEMA_VERSION,
  ssa1099Ref,
  TaxIRReturnInputSchema,
  trumpAccountRef,
  vehicleRef,
  w2gRef,
  w2Ref,
  type AgeBand,
  type ComputedFederalReturn,
  type FilingStatus,
  type HardStopLintCode,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
} from '@taxir/core';
import { assessIntake, type IntakeSignals } from '@taxir/intake';
import { lintReturn } from '@taxir/lint';

/** IRS-calibrated 2026 taxpayer cohorts from `docs/coverage-expansion-plan.md` § 3.3. */
export const TAXPAYER_COHORTS = [
  'HIGH_INCOME_W2_INVESTOR',
  'MIDDLE_INCOME_W2_FAMILY',
  'LOWER_INCOME_WORKER',
  'SENIOR_RETIREE_65_PLUS',
  'PASS_THROUGH_FARM_COMPLEX_BUS',
  'NONRESIDENT_TERRITORY',
] as const;

export type TaxpayerCohort = (typeof TAXPAYER_COHORTS)[number];

/** Silent-tail regimes outside TaxIR's explicit `HARD_STOP_LINT_CODES` and calculation modules. */
export const UNMODELED_SILENT_TAIL_REASONS = [
  'FORM_6781_SEC1256',
  'FORM_6252_INSTALLMENT',
  'NOL_CARRYOVER',
  'FORM_8839_ADOPTION',
  'FORM_2210_OR_MISC_TAIL',
  'COMPLEX_K1_OTHER_CODES',
] as const;

export type UnmodeledSilentTailReason = (typeof UNMODELED_SILENT_TAIL_REASONS)[number];

export const WAVE_KEYS = ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7'] as const;
export type ExpansionWaveKey = (typeof WAVE_KEYS)[number];

export interface TaxpayerCoverageBenchmarkOptions {
  readonly sampleSize?: number;
  readonly seed?: number;
  readonly taxYear?: TaxYear;
  readonly verifyZeroPiiEveryNth?: number;
  readonly runIntakeEveryNth?: number;
}

export interface CohortCoverageSummary {
  readonly cohort: TaxpayerCohort;
  readonly count: number;
  readonly sharePct: number;
  readonly lintUnblockedCount: number;
  readonly lintUnblockedPct: number;
  readonly trueCalcCoveredCount: number;
  readonly trueCalcCoveredPct: number;
}

export interface ComplexityBucketSummary {
  readonly bucket: '1_FORM' | '2_TO_3_FORMS' | '4_TO_5_FORMS' | '6_PLUS_FORMS';
  readonly count: number;
  readonly sharePct: number;
  readonly lintUnblockedPct: number;
  readonly trueCalcCoveredPct: number;
}

export interface MarginalFormFrequency {
  readonly formKey: string;
  readonly observedCount: number;
  readonly observedPct: number;
  readonly irsReferenceRangePct: string;
}

export interface WaveAblationEntry {
  readonly wave: ExpansionWaveKey;
  readonly label: string;
  readonly householdsUsingWave: number;
  readonly pctUsingWave: number;
  readonly marginalUniqueLossPct: number;
  readonly cumulativeCoveredPctThroughWave: number;
}

export interface TaxpayerCoverageBenchmarkReport {
  readonly sampleSize: number;
  readonly seed: number;
  readonly taxYear: TaxYear;
  readonly durationMs: number;
  readonly calcCrashCount: number;
  readonly intakeCrashCount: number;
  readonly lintUnblockedCount: number;
  readonly lintUnblockedPct: number;
  readonly blockingErrorOnlyCount: number;
  readonly hardBlockedCount: number;
  readonly silentTailExcludedCount: number;
  readonly trueCalcCoveredCount: number;
  readonly trueCalcCoveredPct: number;
  readonly trueCalcCoveredCi95HalfWidthPct: number;
  readonly cohortBreakdown: readonly CohortCoverageSummary[];
  readonly complexityBucketBreakdown: readonly ComplexityBucketSummary[];
  readonly marginalFormFrequencies: readonly MarginalFormFrequency[];
  readonly hardBlockCodeCounts: Readonly<Partial<Record<HardStopLintCode, number>>>;
  readonly silentTailReasonCounts: Readonly<Partial<Record<UnmodeledSilentTailReason, number>>>;
  readonly waveAblation: readonly WaveAblationEntry[];
}

const COHORT_TARGET_SHARES: Readonly<Record<TaxpayerCohort, number>> = {
  HIGH_INCOME_W2_INVESTOR: 0.095,
  MIDDLE_INCOME_W2_FAMILY: 0.28,
  LOWER_INCOME_WORKER: 0.345,
  SENIOR_RETIREE_65_PLUS: 0.21,
  PASS_THROUGH_FARM_COMPLEX_BUS: 0.062,
  NONRESIDENT_TERRITORY: 0.008,
};

const WAVE_LABELS: Readonly<Record<ExpansionWaveKey, string>> = {
  W1: 'Social Security (SSA-1099 Lines 6a/6b)',
  W2: 'Schedule 1-A Parts II-IV (Tips/OT/VLI)',
  W3: 'Common Sch 1 + Form 8880 + Schedule EIC',
  W4: 'Forms 2441, 8863, 8962 (ACA), 5329',
  W5: 'Forms 4562, 8829, 4797 (Business Assets)',
  W6: 'Schedule K-1 + 7203/461 + QBI Agg',
  W7: 'Forms 3921, 8801, 4952, 8283, 4547',
};

interface Prng {
  next(): number;
  chance(prob: number): boolean;
  int(minInclusive: number, maxInclusive: number): number;
  pick<T>(items: readonly T[]): T;
}

function createMulberry32(seed: number): Prng {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    next,
    chance: (prob: number): boolean => next() < prob,
    int: (minInclusive: number, maxInclusive: number): number =>
      minInclusive + Math.floor(next() * (maxInclusive - minInclusive + 1)),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
  };
}

function makeW2(params: {
  id: string;
  emp: string;
  owner?: 'TAXPAYER' | 'SPOUSE';
  wagesDollars: number;
  year: TaxYear;
  box10DcapDollars?: number;
  box12?: readonly { code: string; amountDollars: number }[];
  retirementPlanInd?: boolean;
}) {
  const wagesCents = Math.max(0, Math.round(params.wagesDollars * 100));
  const oasdiCapCents = params.year === 2026 ? 18_450_000 : 17_610_000;
  const ssWagesCents = Math.min(wagesCents, oasdiCapCents);
  const ssTaxCents = Math.round(ssWagesCents * 0.062);
  const medTaxCents = Math.round(wagesCents * 0.0145);
  return {
    w2_ref: w2Ref(params.id),
    employer_ref: employerRef(params.emp),
    owner: params.owner ?? ('TAXPAYER' as const),
    box1WagesCents: cents(wagesCents),
    box2FedTaxWithheldCents: cents(Math.round(wagesCents * 0.14)),
    box3SsWagesCents: cents(ssWagesCents),
    box4SsTaxWithheldCents: cents(ssTaxCents),
    box5MedicareWagesCents: cents(wagesCents),
    box6MedicareTaxWithheldCents: cents(medTaxCents),
    ...(params.box10DcapDollars !== undefined && params.box10DcapDollars > 0
      ? { box10DependentCareBenefitsCents: cents(Math.round(params.box10DcapDollars * 100)) }
      : {}),
    ...(params.retirementPlanInd !== undefined
      ? { retirementPlanInd: params.retirementPlanInd }
      : {}),
    ...(params.box12 !== undefined && params.box12.length > 0
      ? {
          box12: params.box12.map((b) => ({
            code: b.code,
            amountCents: cents(Math.round(b.amountDollars * 100)),
          })),
        }
      : {}),
  };
}

function makeChildDep(id: string, ageTier: 'under_17' | 'student_19_to_23' = 'under_17') {
  return {
    dep_ref: depRef(id),
    relationshipCd: 'CHILD' as const,
    ageTierTaxYearEnd: ageTier,
    monthsLivedInHome: 12,
    usCitizenOrResidentInd: true,
    hasValidWorkSsnInd: true,
    fullTimeStudentInd: ageTier === 'student_19_to_23',
  };
}

function allocateCohortCounts(sampleSize: number): Record<TaxpayerCohort, number> {
  const out = {} as Record<TaxpayerCohort, number>;
  let sum = 0;
  for (const cohort of TAXPAYER_COHORTS) {
    const n = Math.round(sampleSize * COHORT_TARGET_SHARES[cohort]);
    out[cohort] = n;
    sum += n;
  }
  out.LOWER_INCOME_WORKER += sampleSize - sum;
  return out;
}

interface GeneratedHousehold {
  readonly cohort: TaxpayerCohort;
  readonly raw: TaxIRReturnInputRaw;
  readonly silentTailReasons: readonly UnmodeledSilentTailReason[];
  readonly activeFormTags: readonly string[];
  readonly usesWaves: ReadonlySet<ExpansionWaveKey>;
}

function generateHousehold(
  cohort: TaxpayerCohort,
  index: number,
  taxYear: TaxYear,
  rng: Prng
): GeneratedHousehold {
  const tag = `h${index}`;
  const silentTailReasons: UnmodeledSilentTailReason[] = [];
  const formTags = new Set<string>(['F1040']);
  const usesWaves = new Set<ExpansionWaveKey>();

  const w2: ReturnType<typeof makeW2>[] = [];
  const interest1099: NonNullable<TaxIRReturnInputRaw['income']>['interest1099'] = [];
  const dividends1099: NonNullable<TaxIRReturnInputRaw['income']>['dividends1099'] = [];
  const retirement1099R: NonNullable<TaxIRReturnInputRaw['income']>['retirement1099R'] = [];
  const ssa1099: NonNullable<TaxIRReturnInputRaw['income']>['ssa1099'] = [];
  const form1099G: NonNullable<TaxIRReturnInputRaw['income']>['form1099G'] = [];
  const gamblingW2G: NonNullable<TaxIRReturnInputRaw['income']>['gamblingW2G'] = [];
  const scheduleC: NonNullable<TaxIRReturnInputRaw['income']>['scheduleC'] = [];
  const scheduleERentals: NonNullable<TaxIRReturnInputRaw['income']>['scheduleERentals'] = [];
  const scheduleK1: NonNullable<TaxIRReturnInputRaw['income']>['scheduleK1'] = [];
  const esppDispositions: NonNullable<TaxIRReturnInputRaw['income']>['esppDispositions'] = [];
  const isoExercises: NonNullable<TaxIRReturnInputRaw['income']>['isoExercises'] = [];
  const dependents: NonNullable<TaxIRReturnInputRaw['dependents']> = [];
  const lots: NonNullable<NonNullable<TaxIRReturnInputRaw['income']>['capitalAssets']>['lots'] = [];
  const traditionalIra: NonNullable<TaxIRReturnInputRaw['adjustments']>['traditionalIra'] = [];
  const studentLoanInterest1098E: NonNullable<
    TaxIRReturnInputRaw['adjustments']
  >['studentLoanInterest1098E'] = [];
  const vehicleLoanInterest: NonNullable<
    NonNullable<TaxIRReturnInputRaw['deductions']>['schedule1A']
  >['vehicleLoanInterest'] = [];
  const homeOffice8829: NonNullable<TaxIRReturnInputRaw['homeOffice8829']> = [];
  const noncashCharity8283: NonNullable<TaxIRReturnInputRaw['noncashCharity8283']> = [];
  const trumpAccounts4547: NonNullable<TaxIRReturnInputRaw['trumpAccounts4547']> = [];
  const depAssets: NonNullable<NonNullable<TaxIRReturnInputRaw['depreciation4562']>['assets']> = [];
  const propDisps: NonNullable<
    NonNullable<TaxIRReturnInputRaw['businessPropertySales4797']>['dispositions']
  > = [];

  let filingStatus: FilingStatus = 'SINGLE';
  let taxpayerAgeBand: AgeBand = '25_to_49';
  let spouseAgeBand: AgeBand | undefined;
  let residencyStatus: 'US_CITIZEN_OR_RESIDENT' | 'NRA' = 'US_CITIZEN_OR_RESIDENT';
  let deductionMethod: 'STANDARD' | 'ITEMIZED' = 'STANDARD';
  let itemized: NonNullable<TaxIRReturnInputRaw['deductions']>['itemized'];
  let seniorDeduction: NonNullable<TaxIRReturnInputRaw['deductions']>['seniorDeduction'];
  let educatorExpenses: NonNullable<TaxIRReturnInputRaw['adjustments']>['educatorExpenses'];
  let saversCredit8880: NonNullable<TaxIRReturnInputRaw['credits']>['saversCredit8880'];
  let childCare2441: NonNullable<TaxIRReturnInputRaw['credits']>['childCare2441'];
  let education8863: NonNullable<TaxIRReturnInputRaw['credits']>['education8863'];
  let aca8962: NonNullable<TaxIRReturnInputRaw['credits']>['aca8962'];
  let form5329: TaxIRReturnInputRaw['form5329'];
  let form8801: TaxIRReturnInputRaw['form8801'];
  let investmentInterest4952: TaxIRReturnInputRaw['investmentInterest4952'];
  let otherIncome: NonNullable<TaxIRReturnInputRaw['income']>['otherIncome'];
  let qbiAggregations: TaxIRReturnInputRaw['qbiAggregations'];
  let form8606: TaxIRReturnInputRaw['form8606'];
  let form8938: TaxIRReturnInputRaw['form8938'];
  let form1116: TaxIRReturnInputRaw['form1116'];
  let form2555: TaxIRReturnInputRaw['form2555'];
  let seHealthInsurancePremiumsCents = 0;

  const scopeTriggers: Record<string, boolean | number> = {};

  const maybeAddChildren = (maxCount: number, probs: readonly number[]) => {
    const r = rng.next();
    let acc = 0;
    for (let k = 0; k < probs.length && k < maxCount; k += 1) {
      acc += probs[k]!;
      if (r < acc) {
        for (let c = 0; c <= k; c += 1) {
          dependents.push(makeChildDep(`d_${tag}_${c}`));
        }
        return k + 1;
      }
    }
    return 0;
  };

  if (cohort === 'NONRESIDENT_TERRITORY') {
    if (rng.chance(0.75)) {
      residencyStatus = 'NRA';
      formTags.add('F1040NR');
    } else if (rng.chance(0.5)) {
      scopeTriggers.isDualStatusYear = true;
      formTags.add('F1040NR');
    } else {
      scopeTriggers.hasSchedule1APossessionExclusion = true;
      formTags.add('SCH_1A_PR_SS');
    }
    w2.push(makeW2({ id: `w_${tag}`, emp: `e_${tag}`, wagesDollars: rng.int(20_000, 110_000), year: taxYear }));
  } else if (cohort === 'SENIOR_RETIREE_65_PLUS') {
    filingStatus = rng.chance(0.46) ? 'MFJ' : rng.chance(0.95) ? 'SINGLE' : 'HOH';
    taxpayerAgeBand = '65_or_older';
    if (filingStatus === 'MFJ') spouseAgeBand = rng.chance(0.85) ? '65_or_older' : '55_to_64';
    seniorDeduction = { hasValidSsnForSeniorDeduction: true, spouseHasValidSsnForSeniorDeduction: true };

    if (rng.chance(0.86)) {
      const lumpSum = rng.chance(0.007);
      ssa1099.push({
        ssa1099_ref: ssa1099Ref(`ssa_${tag}_tp`),
        owner: 'TAXPAYER',
        box5NetBenefitsCents: cents(rng.int(12_000, 38_000) * 100),
        ...(lumpSum ? { electsLumpSumPriorYearInd: true } : {}),
      });
      if (filingStatus === 'MFJ' && rng.chance(0.78)) {
        ssa1099.push({
          ssa1099_ref: ssa1099Ref(`ssa_${tag}_sp`),
          owner: 'SPOUSE',
          box5NetBenefitsCents: cents(rng.int(9_000, 28_000) * 100),
        });
      }
      formTags.add('SSA_1099');
      usesWaves.add('W1');
    }
    if (rng.chance(0.62)) {
      retirement1099R.push({
        f1099r_ref: f1099rRef(`r_${tag}`),
        payer_ref: payerRef(`pr_${tag}`),
        owner: 'TAXPAYER',
        box1GrossDistributionCents: cents(rng.int(10_000, 68_000) * 100),
        box2aTaxableAmountCents: cents(rng.int(10_000, 68_000) * 100),
        box7DistributionCodeTxt: '7',
      });
      formTags.add('F1099_R');
    }
    if (rng.chance(0.22)) {
      const box12: { code: string; amountDollars: number }[] = [];
      if (rng.chance(0.07)) {
        box12.push({ code: 'TT', amountDollars: rng.int(1_000, 6_000) });
        formTags.add('SCH_1A_OT');
        usesWaves.add('W2');
      }
      w2.push(makeW2({ id: `w_${tag}`, emp: `e_${tag}`, wagesDollars: rng.int(8_000, 48_000), year: taxYear, box12 }));
    }
    if (rng.chance(0.55)) {
      interest1099.push({
        payer_ref: payerRef(`pi_${tag}`),
        box1InterestIncomeCents: cents(rng.int(500, 12_000) * 100),
        ...(rng.chance(0.12) ? { box8TaxExemptInterestCents: cents(rng.int(1_000, 10_000) * 100) } : {}),
      });
      formTags.add('SCH_B');
    }
    if (rng.chance(0.32)) {
      const ord = rng.int(1_000, 18_000);
      dividends1099.push({
        payer_ref: payerRef(`pd_${tag}`),
        box1aOrdinaryDividendsCents: cents(ord * 100),
        box1bQualifiedDividendsCents: cents(Math.round(ord * 0.75) * 100),
      });
      formTags.add('SCH_B');
    }
    if (rng.chance(0.18)) {
      const basis = rng.int(5_000, 40_000);
      lots.push({
        lot_ref: lotRef(`lt_${tag}`),
        owner: 'TAXPAYER',
        boxCategory: 'D',
        term: 'LONG_TERM',
        dateAcquired: '2018-04-01',
        dateSold: `${taxYear}-07-15`,
        proceedsCents: cents((basis + rng.int(-2_000, 22_000)) * 100),
        costBasisCents: cents(basis * 100),
      });
      formTags.add('SCH_D');
    }
    if (rng.chance(0.075)) {
      deductionMethod = 'ITEMIZED';
      itemized = {
        stateAndLocalRealEstateTaxCents: cents(rng.int(8_000, 18_000) * 100),
        mortgageInterestLine8aCents: cents(rng.int(8_000, 22_000) * 100),
        charitableCashCurrentYearCents: cents(rng.int(2_000, 12_000) * 100),
        medicalAndDentalExpensesCents: cents(rng.int(6_000, 20_000) * 100),
      };
      formTags.add('SCH_A');
      if (rng.chance(0.25)) {
        noncashCharity8283.push({
          gift_8283_ref: gift8283Ref(`g8_${tag}`),
          donee_ref: payerRef(`dn_${tag}`),
          propertyCategory: 'CLOTHING_HOUSEHOLD',
          dateContributed: `${taxYear}-11-01`,
          donorCostOrAdjustedBasisCents: cents(150_000),
          fairMarketValueCents: cents(150_000),
        });
        formTags.add('F8283');
        usesWaves.add('W7');
      }
    }
    if (rng.chance(0.05)) {
      scheduleK1.push({
        k1_ref: k1Ref(`k1_${tag}`),
        entityType: 'ESTATE_TRUST_1041',
        ordinaryBusinessIncomeCents: cents(rng.int(1_000, 25_000) * 100),
      });
      formTags.add('SCH_K1');
      usesWaves.add('W6');
    }
    if (rng.chance(0.015)) {
      aca8962 = {
        form1095A: [
          {
            f1095a_ref: f1095aRef(`a_${tag}`),
            annualEnrollmentPremiumCents: cents(950_000),
            annualSlcspPremiumCents: cents(950_000),
            annualAptcPaidCents: cents(450_000),
            all12MonthsIdenticalInd: true,
          },
        ],
      };
      formTags.add('F8962');
      usesWaves.add('W4');
    }
    if (rng.chance(0.005)) scopeTriggers.hasScheduleFOrH = true;
    if (rng.chance(0.008)) {
      silentTailReasons.push('FORM_6252_INSTALLMENT');
      scopeTriggers.hasForm6252InstallmentSale = true;
    }
    if (rng.chance(0.006)) {
      silentTailReasons.push('FORM_6781_SEC1256');
      scopeTriggers.hasForm6781Sec1256Contracts = true;
    }
    if (rng.chance(0.016)) {
      silentTailReasons.push('FORM_2210_OR_MISC_TAIL');
      if (index % 2 === 0) {
        scopeTriggers.hasForm2210UnderpaymentPenalty = true;
      } else {
        scopeTriggers.hasOtherUnsupportedTaxFormOrCredit = true;
      }
    }
    if (rng.chance(0.02)) {
      form5329 = {
        partIXMissedRmd: {
          requiredMinimumDistributionCents: cents(800_000),
          actualDistributionCents: cents(600_000),
          timelyCorrectedWithinWindowInd: true,
        },
      };
      formTags.add('F5329');
      usesWaves.add('W4');
    }
  } else if (cohort === 'HIGH_INCOME_W2_INVESTOR') {
    filingStatus = rng.chance(0.62) ? 'MFJ' : rng.chance(0.9) ? 'SINGLE' : rng.chance(0.6) ? 'HOH' : 'MFS';
    taxpayerAgeBand = rng.chance(0.75) ? '25_to_49' : '55_to_64';
    if (filingStatus === 'MFJ') spouseAgeBand = rng.chance(0.75) ? '25_to_49' : '55_to_64';
    const numKids = filingStatus === 'HOH' ? maybeAddChildren(2, [0.7, 0.3]) || 1 : maybeAddChildren(3, [0.22, 0.24, 0.08]);
    if (filingStatus === 'HOH' && dependents.length === 0) dependents.push(makeChildDep(`d_${tag}_0`));

    const totalWages = rng.int(165_000, 620_000);
    if (filingStatus === 'MFJ' && rng.chance(0.65)) {
      const tpW = Math.round(totalWages * 0.6);
      w2.push(makeW2({ id: `w_${tag}_tp`, emp: `e_${tag}_a`, owner: 'TAXPAYER', wagesDollars: tpW, year: taxYear, retirementPlanInd: true }));
      w2.push(makeW2({ id: `w_${tag}_sp`, emp: `e_${tag}_b`, owner: 'SPOUSE', wagesDollars: totalWages - tpW, year: taxYear, retirementPlanInd: true }));
    } else {
      const box12 = rng.chance(0.03) ? [{ code: 'TT', amountDollars: rng.int(2_000, 8_000) }] : [];
      if (box12.length > 0) {
        formTags.add('SCH_1A_OT');
        usesWaves.add('W2');
      }
      w2.push(makeW2({ id: `w_${tag}_tp`, emp: `e_${tag}_a`, owner: 'TAXPAYER', wagesDollars: totalWages, year: taxYear, box12, retirementPlanInd: true }));
    }

    interest1099.push({
      payer_ref: payerRef(`pi_${tag}`),
      box1InterestIncomeCents: cents(rng.int(1_500, 28_000) * 100),
    });
    const ordDiv = rng.int(2_000, 40_000);
    dividends1099.push({
      payer_ref: payerRef(`pd_${tag}`),
      box1aOrdinaryDividendsCents: cents(ordDiv * 100),
      box1bQualifiedDividendsCents: cents(Math.round(ordDiv * 0.85) * 100),
    });
    formTags.add('SCH_B');

    if (rng.chance(0.62)) {
      const basis = rng.int(15_000, 120_000);
      lots.push({
        lot_ref: lotRef(`lt_${tag}`),
        owner: 'TAXPAYER',
        boxCategory: 'D',
        term: 'LONG_TERM',
        dateAcquired: '2021-03-10',
        dateSold: `${taxYear}-09-20`,
        proceedsCents: cents((basis + rng.int(-3_000, 65_000)) * 100),
        costBasisCents: cents(basis * 100),
      });
      formTags.add('SCH_D');
    }
    if (rng.chance(0.58)) {
      deductionMethod = 'ITEMIZED';
      itemized = {
        stateAndLocalIncomeOrSalesTaxCents: cents(rng.int(14_000, 38_000) * 100),
        stateAndLocalRealEstateTaxCents: cents(rng.int(8_000, 20_000) * 100),
        mortgageInterestLine8aCents: cents(rng.int(18_000, 42_000) * 100),
        charitableCashCurrentYearCents: cents(rng.int(2_000, 18_000) * 100),
      };
      formTags.add('SCH_A');
      if (rng.chance(0.18)) {
        noncashCharity8283.push({
          gift_8283_ref: gift8283Ref(`g8_${tag}`),
          donee_ref: payerRef(`dn_${tag}`),
          propertyCategory: 'PUBLICLY_TRADED_SECURITIES',
          dateContributed: `${taxYear}-10-15`,
          donorCostOrAdjustedBasisCents: cents(200_000),
          fairMarketValueCents: cents(600_000),
        });
        formTags.add('F8283');
        usesWaves.add('W7');
      }
      if (rng.chance(0.08)) {
        investmentInterest4952 = {
          priorYearDisallowedInvestmentInterestCents: cents(150_000),
          otherInvestmentIncomeCents: cents(300_000),
        };
        itemized = { ...itemized, investmentInterestCents: cents(250_000) };
        formTags.add('F4952');
        usesWaves.add('W7');
      }
    }
    if (rng.chance(0.14)) {
      esppDispositions.push({
        espp_ref: esppRef(`esp_${tag}`),
        dateOptionGranted: '2023-02-01',
        dateOptionExercised: '2023-08-01',
        dateSold: `${taxYear}-05-15`,
        grantDateFmvPerShareCents: cents(10_000),
        exerciseDateFmvPerShareCents: cents(12_000),
        exercisePricePerShareCents: cents(8_500),
        sharesSoldMicros: 100_000_000,
        proceedsCents: cents(1_500_000),
      });
      formTags.add('ESPP_3922');
    }
    if (rng.chance(0.08)) {
      isoExercises.push({
        iso_ref: isoRef(`iso_${tag}`),
        dateOptionGranted: '2022-03-01',
        dateOptionExercised: `${taxYear}-02-15`,
        exercisePricePerShareCents: cents(2_000),
        exerciseDateFmvPerShareCents: cents(6_000),
        sharesTransferredMicros: 500_000_000,
      });
      formTags.add('F3921');
      usesWaves.add('W7');
    }
    if (rng.chance(0.04)) {
      form8801 = { priorYearMinimumTaxCreditCarryforwardCents: cents(rng.int(2_000, 12_000) * 100) };
      formTags.add('F8801');
      usesWaves.add('W7');
    }
    if (rng.chance(0.12)) {
      form8606 = [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(700_000),
          totalRothConversionsCents: cents(700_000),
        },
      ];
      formTags.add('F8606');
    }
    if (rng.chance(0.18)) {
      form1116 = {
        baskets: [
          {
            incomeCategoryCd: 'PASSIVE',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(rng.int(1_000, 8_000) * 100),
                foreignTaxesPaidOrAccruedCents: cents(rng.int(100, 1_200) * 100),
              },
            ],
          },
        ],
      };
      formTags.add('F1116');
    }
    if (rng.chance(0.04)) {
      form8938 = {
        assets: [
          {
            asset_ref: assetRef(`fa_${tag}`),
            assetClass: 'DEPOSIT_ACCOUNT',
            institutionCountryCd: 'GB',
            maxValueCents: cents(8_000_000),
            yearEndValueCents: cents(7_000_000),
          },
        ],
      };
      formTags.add('F8938');
    }
    if (rng.chance(0.015)) {
      form2555 = [
        {
          owner: 'TAXPAYER',
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2024-01-01',
          qualificationTest: 'PHYSICAL_PRESENCE',
          qualifyingDaysInTaxYear: 350,
          foreignEmployerWagesCents: cents(11_000_000),
          housingLocalityCd: 'DEFAULT',
        },
      ];
      formTags.add('F2555');
    }
    if (numKids > 0 && rng.chance(0.08)) {
      childCare2441 = {
        providers: [{ care_provider_ref: careProviderRef(`cp_${tag}`), amountPaidCents: cents(400_000) }],
        qualifyingPersons: [{ dep_ref: dependents[0]!.dep_ref, expensesPaidCents: cents(400_000) }],
      };
      formTags.add('F2441');
      usesWaves.add('W4');
    }
    if (numKids > 0 && rng.chance(0.03)) {
      education8863 = {
        form1098T: [
          {
            f1098t_ref: f1098tRef(`t_${tag}`),
            school_ref: schoolRef(`sc_${tag}`),
            studentRole: 'DEPENDENT',
            dep_ref: dependents[0]!.dep_ref,
            box1PaymentsReceivedCents: cents(400_000),
          },
        ],
        students: [
          {
            studentRole: 'DEPENDENT',
            dep_ref: dependents[0]!.dep_ref,
            f1098t_ref: f1098tRef(`t_${tag}`),
            creditType: 'LLC',
          },
        ],
      };
      formTags.add('F8863');
      usesWaves.add('W4');
    }
    if (rng.chance(0.01)) {
      vehicleLoanInterest.push({
        vehicle_ref: vehicleRef(`v_${tag}`),
        lender_ref: payerRef(`vl_${tag}`),
        box1InterestPaidCents: cents(rng.int(2_000, 6_000) * 100),
      });
      formTags.add('SCH_1A_VLI');
      usesWaves.add('W2');
    }
    // Explicit high-income out-of-scope triggers
    if (rng.chance(0.012)) scopeTriggers.ownsForeignPooledFundPfic = true;
    if (rng.chance(0.01)) scopeTriggers.ownsForeignCorp10PctPlus = true;
    if (rng.chance(0.005)) scopeTriggers.hasForm8833TreatyPosition = true;
    if (rng.chance(0.012)) scopeTriggers.hasScheduleFOrH = true;
    if (rng.chance(0.008)) scopeTriggers.hasForm3800GeneralBusinessCredit = true;
    if (rng.chance(0.004)) scopeTriggers.electsForm8814 = true;
    // Silent tail markers
    if (rng.chance(0.02)) {
      silentTailReasons.push('FORM_6781_SEC1256');
      scopeTriggers.hasForm6781Sec1256Contracts = true;
    }
    if (rng.chance(0.01)) {
      silentTailReasons.push('FORM_6252_INSTALLMENT');
      scopeTriggers.hasForm6252InstallmentSale = true;
    }
    if (rng.chance(0.006)) {
      silentTailReasons.push('FORM_8839_ADOPTION');
      scopeTriggers.hasForm8839AdoptionCredit = true;
    }
    if (rng.chance(0.015)) {
      silentTailReasons.push('FORM_2210_OR_MISC_TAIL');
      if (index % 2 === 0) {
        scopeTriggers.hasForm2210UnderpaymentPenalty = true;
      } else {
        scopeTriggers.hasOtherUnsupportedTaxFormOrCredit = true;
      }
    }
  } else if (cohort === 'MIDDLE_INCOME_W2_FAMILY') {
    filingStatus = rng.chance(0.52) ? 'MFJ' : rng.chance(0.75) ? 'SINGLE' : 'HOH';
    taxpayerAgeBand = rng.chance(0.84) ? '25_to_49' : '55_to_64';
    if (filingStatus === 'MFJ') spouseAgeBand = rng.chance(0.84) ? '25_to_49' : '55_to_64';
    const numKids = filingStatus === 'HOH' ? maybeAddChildren(3, [0.55, 0.35, 0.1]) || 1 : maybeAddChildren(3, [0.22, 0.2, 0.08]);
    if (filingStatus === 'HOH' && dependents.length === 0) dependents.push(makeChildDep(`d_${tag}_0`));

    const totalWages = rng.int(52_000, 145_000);
    const hasOt = rng.chance(0.24);
    const hasTips = rng.chance(0.04);
    const hasDcap = numKids > 0 && rng.chance(0.06);
    const tpBox12: { code: string; amountDollars: number }[] = [];
    if (hasOt) {
      tpBox12.push({ code: 'TT', amountDollars: rng.int(1_500, 11_000) });
      formTags.add('SCH_1A_OT');
      usesWaves.add('W2');
    }
    if (hasTips) {
      tpBox12.push({ code: 'TP', amountDollars: rng.int(2_000, 14_000) });
      formTags.add('SCH_1A_TIPS');
      usesWaves.add('W2');
      if (rng.chance(0.03)) scopeTriggers.hasForm4137UnreportedTips = true;
    }

    if (filingStatus === 'MFJ' && rng.chance(0.62)) {
      const tpW = Math.round(totalWages * 0.58);
      w2.push(makeW2({ id: `w_${tag}_tp`, emp: `e_${tag}_a`, owner: 'TAXPAYER', wagesDollars: tpW, year: taxYear, box12: tpBox12, box10DcapDollars: hasDcap ? 4_000 : undefined }));
      w2.push(makeW2({ id: `w_${tag}_sp`, emp: `e_${tag}_b`, owner: 'SPOUSE', wagesDollars: totalWages - tpW, year: taxYear }));
    } else {
      w2.push(makeW2({ id: `w_${tag}_tp`, emp: `e_${tag}_a`, owner: 'TAXPAYER', wagesDollars: totalWages, year: taxYear, box12: tpBox12, box10DcapDollars: hasDcap ? 4_000 : undefined }));
    }

    if (rng.chance(0.045)) {
      vehicleLoanInterest.push({
        vehicle_ref: vehicleRef(`v_${tag}`),
        lender_ref: payerRef(`vl_${tag}`),
        box1InterestPaidCents: cents(rng.int(1_500, 6_500) * 100),
      });
      formTags.add('SCH_1A_VLI');
      usesWaves.add('W2');
    }
    if (rng.chance(0.11)) {
      studentLoanInterest1098E.push({
        f1098e_ref: f1098eRef(`sl_${tag}`),
        lender_ref: payerRef(`slp_${tag}`),
        box1InterestPaidCents: cents(rng.int(400, 2_500) * 100),
      });
      formTags.add('F1098_E');
      usesWaves.add('W3');
    }
    if (rng.chance(0.05)) {
      educatorExpenses = { taxpayerEducatorExpensesCents: cents(35_000), taxpayerIsEligibleEducatorInd: true };
      formTags.add('SCH1_EDUCATOR');
      usesWaves.add('W3');
    }
    if (rng.chance(0.04)) {
      form1099G.push({
        f1099g_ref: f1099gRef(`g_${tag}`),
        payer_ref: payerRef(`gp_${tag}`),
        box1UnemploymentCompensationCents: cents(rng.int(2_000, 9_000) * 100),
      });
      formTags.add('F1099_G');
      usesWaves.add('W3');
    }
    if (rng.chance(0.025)) {
      traditionalIra.push({ owner: 'TAXPAYER', contributionCents: cents(rng.int(1_000, 6_000) * 100), coveredByWorkplacePlanInd: false });
      formTags.add('SCH1_IRA');
      usesWaves.add('W3');
    }
    if (rng.chance(0.075)) {
      saversCredit8880 = { taxpayerAge18OrOlderInd: true, taxpayerRothIraAndAbleContributionsCents: cents(rng.int(500, 2_000) * 100) };
      formTags.add('F8880');
      usesWaves.add('W3');
    }
    if (rng.chance(0.08)) {
      if (dependents.length === 0) dependents.push(makeChildDep(`d_${tag}_cc`));
      childCare2441 = {
        providers: [{ care_provider_ref: careProviderRef(`cp_${tag}`), amountPaidCents: cents(450_000) }],
        qualifyingPersons: [{ dep_ref: dependents[0]!.dep_ref, expensesPaidCents: cents(450_000) }],
      };
      formTags.add('F2441');
      usesWaves.add('W4');
    }
    if (rng.chance(0.1)) {
      education8863 = {
        form1098T: [
          { f1098t_ref: f1098tRef(`t_${tag}`), school_ref: schoolRef(`sc_${tag}`), studentRole: 'TAXPAYER', box1PaymentsReceivedCents: cents(rng.int(2_000, 6_000) * 100) },
        ],
        students: [{ studentRole: 'TAXPAYER', f1098t_ref: f1098tRef(`t_${tag}`), creditType: 'AOTC', under24NonrefundableAppliesInd: false }],
      };
      formTags.add('F8863');
      usesWaves.add('W4');
    }
    if (rng.chance(0.065)) {
      aca8962 = {
        form1095A: [
          {
            f1095a_ref: f1095aRef(`a_${tag}`),
            annualEnrollmentPremiumCents: cents(1_050_000),
            annualSlcspPremiumCents: cents(1_050_000),
            annualAptcPaidCents: cents(420_000),
            all12MonthsIdenticalInd: true,
          },
        ],
        ...(rng.chance(0.05) ? { hasSharedPolicyAllocationPartIVInd: true } : {}),
      };
      formTags.add('F8962');
      usesWaves.add('W4');
    }
    if (rng.chance(0.14)) {
      deductionMethod = 'ITEMIZED';
      itemized = {
        stateAndLocalIncomeOrSalesTaxCents: cents(rng.int(6_000, 14_000) * 100),
        stateAndLocalRealEstateTaxCents: cents(rng.int(5_000, 12_000) * 100),
        mortgageInterestLine8aCents: cents(rng.int(12_000, 26_000) * 100),
        charitableCashCurrentYearCents: cents(rng.int(1_000, 6_000) * 100),
      };
      formTags.add('SCH_A');
    }
    if (rng.chance(0.08)) {
      const bRef = bizRef(`bz_${tag}`);
      scheduleC.push({
        biz_ref: bRef,
        principalBusinessActivityCd: '541511',
        grossReceiptsCents: cents(rng.int(8_000, 35_000) * 100),
        officeExpensesCents: cents(rng.int(500, 3_000) * 100),
      });
      formTags.add('SCH_C');
      if (rng.chance(0.48)) {
        depAssets.push({
          dep_asset_ref: depAssetRef(`da_${tag}`),
          activityType: 'SCHEDULE_C',
          biz_ref: bRef,
          recoveryClass: '5_YR',
          placedInServiceYear: taxYear,
          placedInServiceMonth: 4,
          costBasisCents: cents(250_000),
        });
        formTags.add('F4562');
        usesWaves.add('W5');
      }
      if (rng.chance(0.25)) {
        homeOffice8829.push({
          home_office_ref: homeOfficeRef(`ho_${tag}`),
          biz_ref: bRef,
          officeSqFt: 180,
          totalHomeSqFt: 1_800,
          indirectUtilitiesCents: cents(240_000),
        });
        formTags.add('F8829');
        usesWaves.add('W5');
      }
    }
    if (rng.chance(0.03)) {
      scheduleERentals.push({
        rental_ref: rentalRef(`rn_${tag}`),
        rentsReceivedCents: cents(2_200_000),
        repairsCents: cents(400_000),
        taxesCents: cents(300_000),
      });
      formTags.add('SCH_E');
    }
    if (dependents.length > 0 && rng.chance(0.06)) {
      trumpAccounts4547.push({
        trump_account_ref: trumpAccountRef(`ta_${tag}`),
        dep_ref: dependents[0]!.dep_ref,
        bornInPilotWindow2025To2028Ind: true,
        electsSection6434PilotContributionInd: true,
      });
      formTags.add('F4547');
      usesWaves.add('W7');
    }
    if (rng.chance(0.02)) {
      ssa1099.push({ ssa1099_ref: ssa1099Ref(`ssa_${tag}`), box5NetBenefitsCents: cents(rng.int(6_000, 18_000) * 100) });
      formTags.add('SSA_1099');
      usesWaves.add('W1');
    }
    if (rng.chance(0.025)) {
      gamblingW2G.push({ w2g_ref: w2gRef(`wg_${tag}`), payer_ref: payerRef(`gp2_${tag}`), box1GrossWinningsCents: cents(rng.int(600, 4_000) * 100) });
      formTags.add('W2_G');
      usesWaves.add('W3');
    }
    if (rng.chance(0.003)) scopeTriggers.hasForm3800GeneralBusinessCredit = true;
    if (rng.chance(0.001)) scopeTriggers.hasScheduleFOrH = true;
    if (rng.chance(0.009)) {
      silentTailReasons.push('NOL_CARRYOVER');
      scopeTriggers.hasPriorYearNolCarryover = true;
    }
    if (rng.chance(0.004)) {
      silentTailReasons.push('FORM_8839_ADOPTION');
      scopeTriggers.hasForm8839AdoptionCredit = true;
    }
    if (rng.chance(0.016)) {
      silentTailReasons.push('FORM_2210_OR_MISC_TAIL');
      if (index % 2 === 0) {
        scopeTriggers.hasForm2210UnderpaymentPenalty = true;
      } else {
        scopeTriggers.hasOtherUnsupportedTaxFormOrCredit = true;
      }
    }
  } else if (cohort === 'LOWER_INCOME_WORKER') {
    filingStatus = rng.chance(0.6) ? 'SINGLE' : rng.chance(0.7) ? 'HOH' : 'MFJ';
    if (filingStatus === 'MFJ') spouseAgeBand = '25_to_49';
    const numKids = filingStatus === 'HOH' ? maybeAddChildren(3, [0.48, 0.34, 0.18]) || 1 : filingStatus === 'MFJ' ? maybeAddChildren(3, [0.22, 0.2, 0.12]) : 0;
    if (filingStatus === 'HOH' && dependents.length === 0) dependents.push(makeChildDep(`d_${tag}_0`));
    taxpayerAgeBand =
      dependents.length === 0 && rng.chance(0.1)
        ? '19_to_23'
        : rng.chance(0.9)
          ? '25_to_49'
          : '55_to_64';

    const box12: { code: string; amountDollars: number }[] = [];
    if (rng.chance(0.19)) {
      box12.push({ code: 'TT', amountDollars: rng.int(800, 5_500) });
      formTags.add('SCH_1A_OT');
      usesWaves.add('W2');
    }
    if (rng.chance(0.1)) {
      box12.push({ code: 'TP', amountDollars: rng.int(1_500, 12_000) });
      formTags.add('SCH_1A_TIPS');
      usesWaves.add('W2');
      if (rng.chance(0.04)) scopeTriggers.hasForm4137UnreportedTips = true;
    }
    const wages = rng.int(11_000, 48_000);
    w2.push(makeW2({ id: `w_${tag}`, emp: `e_${tag}`, wagesDollars: wages, year: taxYear, box12 }));

    if (rng.chance(0.01)) {
      vehicleLoanInterest.push({
        vehicle_ref: vehicleRef(`v_${tag}`),
        lender_ref: payerRef(`vl_${tag}`),
        box1InterestPaidCents: cents(rng.int(1_000, 4_000) * 100),
      });
      formTags.add('SCH_1A_VLI');
      usesWaves.add('W2');
    }
    if (rng.chance(0.055)) {
      form1099G.push({
        f1099g_ref: f1099gRef(`g_${tag}`),
        payer_ref: payerRef(`gp_${tag}`),
        box1UnemploymentCompensationCents: cents(rng.int(1_500, 8_000) * 100),
      });
      formTags.add('F1099_G');
      usesWaves.add('W3');
    }
    if (rng.chance(0.06)) {
      studentLoanInterest1098E.push({
        f1098e_ref: f1098eRef(`sl_${tag}`),
        lender_ref: payerRef(`slp_${tag}`),
        box1InterestPaidCents: cents(rng.int(300, 1_800) * 100),
      });
      formTags.add('F1098_E');
      usesWaves.add('W3');
    }
    if (rng.chance(0.125)) {
      saversCredit8880 = {
        taxpayerAge18OrOlderInd: true,
        taxpayerRothIraAndAbleContributionsCents: cents(rng.int(300, 2_000) * 100),
      };
      formTags.add('F8880');
      usesWaves.add('W3');
    }
    if (rng.chance(0.065)) {
      education8863 = {
        form1098T: [
          { f1098t_ref: f1098tRef(`t_${tag}`), school_ref: schoolRef(`sc_${tag}`), studentRole: 'TAXPAYER', box1PaymentsReceivedCents: cents(rng.int(1_500, 4_500) * 100) },
        ],
        students: [{ studentRole: 'TAXPAYER', f1098t_ref: f1098tRef(`t_${tag}`), creditType: 'AOTC', under24NonrefundableAppliesInd: false }],
      };
      formTags.add('F8863');
      usesWaves.add('W4');
    }
    if (numKids > 0 && rng.chance(0.09)) {
      childCare2441 = {
        providers: [{ care_provider_ref: careProviderRef(`cp_${tag}`), amountPaidCents: cents(300_000) }],
        qualifyingPersons: [{ dep_ref: dependents[0]!.dep_ref, expensesPaidCents: cents(300_000) }],
      };
      formTags.add('F2441');
      usesWaves.add('W4');
    }
    if (rng.chance(0.115)) {
      aca8962 = {
        form1095A: [
          {
            f1095a_ref: f1095aRef(`a_${tag}`),
            annualEnrollmentPremiumCents: cents(840_000),
            annualSlcspPremiumCents: cents(840_000),
            annualAptcPaidCents: cents(660_000),
            all12MonthsIdenticalInd: true,
          },
        ],
        ...(rng.chance(0.06) ? { hasSharedPolicyAllocationPartIVInd: true } : {}),
      };
      formTags.add('F8962');
      usesWaves.add('W4');
    }
    if (rng.chance(0.03)) {
      ssa1099.push({ ssa1099_ref: ssa1099Ref(`ssa_${tag}`), box5NetBenefitsCents: cents(rng.int(6_000, 16_000) * 100) });
      formTags.add('SSA_1099');
      usesWaves.add('W1');
    }
    if (rng.chance(0.05)) {
      scheduleC.push({
        biz_ref: bizRef(`bz_${tag}`),
        principalBusinessActivityCd: '485300',
        grossReceiptsCents: cents(rng.int(2_500, 12_000) * 100),
        carAndTruckExpensesCents: cents(rng.int(400, 2_500) * 100),
      });
      formTags.add('SCH_C');
    }
    if (rng.chance(0.02)) {
      otherIncome = { otherIncomeLine8zCents: cents(rng.int(300, 2_000) * 100), otherIncomeLine8zCategoryCd: 'PRIZES_AWARDS' };
      formTags.add('SCH1_OTHER');
      usesWaves.add('W3');
    }
    if (rng.chance(0.008)) scopeTriggers.hasPriorEitcDisallowanceForm8862 = true;
    if (rng.chance(0.003)) scopeTriggers.electsCombatPayForEitc = true;
    if (rng.chance(0.006)) {
      taxpayerAgeBand = 'under_19';
      interest1099.push({ payer_ref: payerRef(`kt_${tag}`), box1InterestIncomeCents: cents(450_000) });
    }
    if (rng.chance(0.01)) {
      silentTailReasons.push('NOL_CARRYOVER');
      scopeTriggers.hasPriorYearNolCarryover = true;
    }
    if (rng.chance(0.014)) {
      silentTailReasons.push('FORM_2210_OR_MISC_TAIL');
      if (index % 2 === 0) {
        scopeTriggers.hasForm2210UnderpaymentPenalty = true;
      } else {
        scopeTriggers.hasOtherUnsupportedTaxFormOrCredit = true;
      }
    }
  } else {
    // PASS_THROUGH_FARM_COMPLEX_BUS (6.2%)
    filingStatus = rng.chance(0.64) ? 'MFJ' : rng.chance(0.88) ? 'SINGLE' : 'HOH';
    taxpayerAgeBand = rng.chance(0.7) ? '25_to_49' : '55_to_64';
    if (filingStatus === 'MFJ') spouseAgeBand = '25_to_49';
    if (filingStatus === 'HOH') dependents.push(makeChildDep(`d_${tag}_0`));

    if (rng.chance(0.5)) {
      w2.push(makeW2({ id: `w_${tag}`, emp: `e_${tag}`, wagesDollars: rng.int(40_000, 180_000), year: taxYear }));
    }
    if (rng.chance(0.78)) {
      const exotic = rng.chance(0.08);
      scheduleK1.push({
        k1_ref: k1Ref(`k1_${tag}`),
        entityType: rng.chance(0.58) ? 'PARTNERSHIP_1065' : 'SCORP_1120S',
        isGeneralPartnerOrActiveLlcMemberInd: true,
        ordinaryBusinessIncomeCents: cents(rng.int(-15_000, 180_000) * 100),
        qbiW2WagesCents: cents(rng.int(10_000, 80_000) * 100),
        stockOrOutsideBasisBeforeLossCents: cents(100_000 * 100),
        ...(exotic ? { hasSec754ElectionInd: true } : {}),
      });
      formTags.add('SCH_K1');
      usesWaves.add('W6');
      if (rng.chance(0.025)) {
        silentTailReasons.push('COMPLEX_K1_OTHER_CODES');
        const lastK1 = scheduleK1[scheduleK1.length - 1];
        if (lastK1 !== undefined) {
          scheduleK1[scheduleK1.length - 1] = {
            ...lastK1,
            hasUnsupportedK1OtherCodesInd: true,
          };
        }
      }
    }
    if (rng.chance(0.45)) {
      const bRef = bizRef(`bz_${tag}`);
      scheduleC.push({
        biz_ref: bRef,
        principalBusinessActivityCd: '541611',
        grossReceiptsCents: cents(rng.int(40_000, 220_000) * 100),
        officeExpensesCents: cents(rng.int(4_000, 20_000) * 100),
      });
      formTags.add('SCH_C');
      if (rng.chance(0.55)) {
        depAssets.push({
          dep_asset_ref: depAssetRef(`da_${tag}`),
          activityType: 'SCHEDULE_C',
          biz_ref: bRef,
          recoveryClass: '5_YR',
          placedInServiceYear: taxYear,
          placedInServiceMonth: 3,
          costBasisCents: cents(rng.int(5_000, 45_000) * 100),
          electSection179Cents: cents(500_000),
        });
        formTags.add('F4562');
        usesWaves.add('W5');
      }
      if (rng.chance(0.28)) {
        homeOffice8829.push({
          home_office_ref: homeOfficeRef(`ho_${tag}`),
          biz_ref: bRef,
          officeSqFt: 250,
          totalHomeSqFt: 2_000,
          indirectUtilitiesCents: cents(360_000),
        });
        formTags.add('F8829');
        usesWaves.add('W5');
      }
      if (rng.chance(0.22)) {
        propDisps.push({
          prop_disp_ref: propDispRef(`pd_${tag}`),
          activityType: 'SCHEDULE_C',
          biz_ref: bRef,
          propertyClass: 'SEC_1245_PERSONAL',
          heldMoreThanOneYearInd: true,
          grossSalesPriceCents: cents(1_200_000),
          costOrOtherBasisCents: cents(1_800_000),
          depreciationAllowedOrAllowableCents: cents(1_000_000),
        });
        formTags.add('F4797');
        usesWaves.add('W5');
      }
      if (scheduleK1.length > 0 && rng.chance(0.2)) {
        qbiAggregations = [
          {
            qbi_agg_ref: qbiAggRef(`qa_${tag}`),
            bizRefs: [bRef],
            k1Refs: [scheduleK1[0]!.k1_ref],
          },
        ];
      }
    }
    if (rng.chance(0.36)) {
      deductionMethod = 'ITEMIZED';
      itemized = {
        stateAndLocalIncomeOrSalesTaxCents: cents(rng.int(10_000, 28_000) * 100),
        stateAndLocalRealEstateTaxCents: cents(rng.int(6_000, 16_000) * 100),
        mortgageInterestLine8aCents: cents(rng.int(15_000, 32_000) * 100),
        charitableCashCurrentYearCents: cents(rng.int(2_000, 12_000) * 100),
      };
      formTags.add('SCH_A');
    }
    if (rng.chance(0.09)) {
      seHealthInsurancePremiumsCents = cents(rng.int(5_000, 14_000) * 100);
      aca8962 = {
        form1095A: [
          {
            f1095a_ref: f1095aRef(`a_${tag}`),
            annualEnrollmentPremiumCents: cents(1_200_000),
            annualSlcspPremiumCents: cents(1_200_000),
            annualAptcPaidCents: cents(400_000),
            all12MonthsIdenticalInd: true,
          },
        ],
        marketplacePremiumsEligibleForSehiInd: true,
      };
      formTags.add('F8962');
      usesWaves.add('W4');
    }
    if (rng.chance(0.02)) {
      ssa1099.push({ ssa1099_ref: ssa1099Ref(`ssa_${tag}`), box5NetBenefitsCents: cents(rng.int(12_000, 28_000) * 100) });
      formTags.add('SSA_1099');
      usesWaves.add('W1');
    }
    if (rng.chance(0.18)) scopeTriggers.hasScheduleFOrH = true;
    if (rng.chance(0.04)) scopeTriggers.hasForm3800GeneralBusinessCredit = true;
    if (rng.chance(0.035)) {
      silentTailReasons.push('FORM_6252_INSTALLMENT');
      scopeTriggers.hasForm6252InstallmentSale = true;
    }
    if (rng.chance(0.02)) {
      silentTailReasons.push('FORM_6781_SEC1256');
      scopeTriggers.hasForm6781Sec1256Contracts = true;
    }
    if (rng.chance(0.04)) {
      silentTailReasons.push('NOL_CARRYOVER');
      scopeTriggers.hasPriorYearNolCarryover = true;
    }
  }

  const raw: TaxIRReturnInputRaw = {
    schemaVersion: SCHEMA_VERSION,
    taxYear,
    header: {
      filingStatus,
      taxpayerAgeBand,
      ...(spouseAgeBand !== undefined ? { spouseAgeBand } : {}),
      residencyStatus,
      qualifyingChildrenCount: dependents.length,
    },
    ...(dependents.length > 0 ? { dependents } : {}),
    income: {
      w2,
      ...(interest1099.length > 0 ? { interest1099 } : {}),
      ...(dividends1099.length > 0 ? { dividends1099 } : {}),
      ...(retirement1099R.length > 0 ? { retirement1099R } : {}),
      ...(ssa1099.length > 0 ? { ssa1099 } : {}),
      ...(form1099G.length > 0 ? { form1099G } : {}),
      ...(gamblingW2G.length > 0 ? { gamblingW2G } : {}),
      ...(otherIncome !== undefined ? { otherIncome } : {}),
      ...(scheduleC.length > 0 ? { scheduleC } : {}),
      ...(scheduleERentals.length > 0 ? { scheduleERentals } : {}),
      ...(scheduleK1.length > 0 ? { scheduleK1 } : {}),
      ...(lots.length > 0 ? { capitalAssets: { lots } } : {}),
      ...(esppDispositions.length > 0 ? { esppDispositions } : {}),
      ...(isoExercises.length > 0 ? { isoExercises } : {}),
    },
    ...(seHealthInsurancePremiumsCents > 0 || traditionalIra.length > 0 || studentLoanInterest1098E.length > 0 || educatorExpenses !== undefined
      ? {
          adjustments: {
            ...(seHealthInsurancePremiumsCents > 0 ? { seHealthInsurancePremiumsCents: cents(seHealthInsurancePremiumsCents) } : {}),
            ...(traditionalIra.length > 0 ? { traditionalIra } : {}),
            ...(studentLoanInterest1098E.length > 0 ? { studentLoanInterest1098E } : {}),
            ...(educatorExpenses !== undefined ? { educatorExpenses } : {}),
          },
        }
      : {}),
    deductions: {
      method: deductionMethod,
      ...(itemized !== undefined ? { itemized } : {}),
      ...(seniorDeduction !== undefined ? { seniorDeduction } : {}),
      ...(vehicleLoanInterest.length > 0 ? { schedule1A: { vehicleLoanInterest } } : {}),
    },
    ...(saversCredit8880 !== undefined || childCare2441 !== undefined || education8863 !== undefined || aca8962 !== undefined
      ? {
          credits: {
            ...(saversCredit8880 !== undefined ? { saversCredit8880 } : {}),
            ...(childCare2441 !== undefined ? { childCare2441 } : {}),
            ...(education8863 !== undefined ? { education8863 } : {}),
            ...(aca8962 !== undefined ? { aca8962 } : {}),
          },
        }
      : {}),
    ...(form2555 !== undefined ? { form2555 } : {}),
    ...(form1116 !== undefined ? { form1116 } : {}),
    ...(form8938 !== undefined ? { form8938 } : {}),
    ...(form8606 !== undefined ? { form8606 } : {}),
    ...(form5329 !== undefined ? { form5329 } : {}),
    ...(depAssets.length > 0 ? { depreciation4562: { assets: depAssets } } : {}),
    ...(homeOffice8829.length > 0 ? { homeOffice8829 } : {}),
    ...(propDisps.length > 0 ? { businessPropertySales4797: { dispositions: propDisps } } : {}),
    ...(qbiAggregations !== undefined ? { qbiAggregations } : {}),
    ...(form8801 !== undefined ? { form8801 } : {}),
    ...(investmentInterest4952 !== undefined ? { investmentInterest4952 } : {}),
    ...(noncashCharity8283.length > 0 ? { noncashCharity8283 } : {}),
    ...(trumpAccounts4547.length > 0 ? { trumpAccounts4547 } : {}),
    ...(Object.keys(scopeTriggers).length > 0 ? { scopeTriggers } : {}),
  };

  return {
    cohort,
    raw,
    silentTailReasons,
    activeFormTags: [...formTags],
    usesWaves,
  };
}

function toIntakeSignals(input: TaxIRReturnInput): IntakeSignals {
  return {
    filingStatus: input.header.filingStatus,
    ageBand: input.header.taxpayerAgeBand,
    spouseAgeBand: input.header.spouseAgeBand,
    residencyStatus: input.header.residencyStatus,
    hasW2Wages: input.income.w2.length > 0,
    hasInterestOrDividends: input.income.interest1099.length > 0 || input.income.dividends1099.length > 0,
    hasCapitalAssetSales: (input.income.capitalAssets?.lots.length ?? 0) > 0,
    hasSelfEmploymentIncome: input.income.scheduleC.length > 0,
    hasRentalRealEstate: input.income.scheduleERentals.length > 0,
    hasRetirementDistributions: input.income.retirement1099R.length > 0,
    hasSocialSecurityBenefits: input.income.ssa1099.length > 0,
    hasUnemployment1099G: input.income.form1099G.some((g) => g.box1UnemploymentCompensationCents > 0),
    hasGamblingW2G: input.income.gamblingW2G.length > 0,
    hasStudentLoanInterest1098E: (input.adjustments?.studentLoanInterest1098E.length ?? 0) > 0,
    hasEducatorExpenses: (input.adjustments?.educatorExpenses?.taxpayerEducatorExpensesCents ?? 0) > 0,
    hasDeductibleTraditionalIra: (input.adjustments?.traditionalIra.length ?? 0) > 0,
    claimsSaversCredit8880: input.credits?.saversCredit8880 !== undefined,
    hasForm2441ChildCare: input.credits?.childCare2441 !== undefined,
    claimsEducationCredits8863: input.credits?.education8863 !== undefined,
    hasForm1095A: input.credits?.aca8962 !== undefined,
    hasForm5329AdditionalTax: input.form5329 !== undefined,
    hasForm4562Depreciation: input.depreciation4562 !== undefined,
    hasForm8829HomeOffice: input.homeOffice8829 !== undefined,
    hasForm4797BusinessPropertySale: input.businessPropertySales4797 !== undefined,
    hasScheduleK1: input.income.scheduleK1.length > 0,
    hasIsoExercise3921: input.income.isoExercises.length > 0,
    hasForm8801PriorYearAmtCredit: input.form8801 !== undefined,
    hasForm4952InvestmentInterest: input.investmentInterest4952 !== undefined,
    hasNoncashCharityOver500Form8283: input.noncashCharity8283 !== undefined,
    hasForm4547TrumpAccount: input.trumpAccounts4547 !== undefined,
    wantsToItemizeDeductions: input.deductions.method === 'ITEMIZED',
    hasVehicleLoanInterest1098Vli: (input.deductions.schedule1A?.vehicleLoanInterest.length ?? 0) > 0,
    hasForeignPooledFundPfic: input.scopeTriggers?.ownsForeignPooledFundPfic === true,
    ownsForeignCorporationOrPartnership: input.scopeTriggers?.ownsForeignCorp10PctPlus === true,
    hasForm3800GeneralBusinessCredit: input.scopeTriggers?.hasForm3800GeneralBusinessCredit === true,
    hasForm6781Sec1256Contracts: input.scopeTriggers?.hasForm6781Sec1256Contracts === true,
    hasForm6252InstallmentSale: input.scopeTriggers?.hasForm6252InstallmentSale === true,
    hasPriorYearNolCarryover: input.scopeTriggers?.hasPriorYearNolCarryover === true,
    hasForm8839AdoptionCredit: input.scopeTriggers?.hasForm8839AdoptionCredit === true,
    hasForm2210UnderpaymentPenalty: input.scopeTriggers?.hasForm2210UnderpaymentPenalty === true,
    hasOtherUnsupportedTaxFormOrCredit: input.scopeTriggers?.hasOtherUnsupportedTaxFormOrCredit === true,
    hasScheduleK1UnsupportedOtherCodes: input.income.scheduleK1.some(
      (k) => k.hasUnsupportedK1OtherCodesInd === true
    ),
    hasForm4137UnreportedTips: input.scopeTriggers?.hasForm4137UnreportedTips === true,
    hasSchedule1APossessionExclusion: input.scopeTriggers?.hasSchedule1APossessionExclusion === true,
    hasPriorEitcDisallowanceForm8862: input.scopeTriggers?.hasPriorEitcDisallowanceForm8862 === true,
    electsCombatPayForEitc: input.scopeTriggers?.electsCombatPayForEitc === true,
    hasForm8962SharedPolicyAllocation: input.credits?.aca8962?.hasSharedPolicyAllocationPartIVInd === true,
    electsForm8814: input.scopeTriggers?.electsForm8814 === true,
    claimsForm2555Feie: input.form2555 !== undefined,
    claimsForm1116Ftc: input.form1116 !== undefined,
    hasForm8938SpecifiedForeignAssets: input.form8938 !== undefined,
    hasForm8606NondeductibleIra: input.form8606 !== undefined,
  };
}

function roundPct(num: number, den: number): number {
  if (den <= 0) return 0;
  return Math.round((num / den) * 10_000) / 100;
}

function hasAnyWaveIn(
  usesWaves: ReadonlySet<ExpansionWaveKey>,
  allowedMaxIdx: number
): boolean {
  for (let i = allowedMaxIdx + 1; i < WAVE_KEYS.length; i += 1) {
    if (usesWaves.has(WAVE_KEYS[i]!)) {
      return false;
    }
  }
  return true;
}

/**
 * Runs an IRS-calibrated synthetic joint-distribution taxpayer coverage benchmark
 * (`Pub. 4801 / Pub. 1304 / Pub. 6187 / Treasury sb0517` cohorts) through
 * `@taxir/core` validation, `@taxir/intake`, `@taxir/calc`, and `@taxir/lint`.
 */
export function runTaxpayerCoverageBenchmark(
  options: TaxpayerCoverageBenchmarkOptions = {}
): TaxpayerCoverageBenchmarkReport {
  const sampleSize = options.sampleSize ?? 10_000;
  const seed = options.seed ?? 20261229;
  const taxYear: TaxYear = options.taxYear ?? 2026;
  const verifyZeroPiiEveryNth = options.verifyZeroPiiEveryNth ?? 25;
  const runIntakeEveryNth = options.runIntakeEveryNth ?? 5;

  const startMs = performance.now();
  const rng = createMulberry32(seed);
  const cohortCounts = allocateCohortCounts(sampleSize);

  const cohortStats = new Map<
    TaxpayerCohort,
    { count: number; lintUnblocked: number; trueCovered: number }
  >();
  for (const c of TAXPAYER_COHORTS) {
    cohortStats.set(c, { count: 0, lintUnblocked: 0, trueCovered: 0 });
  }

  const bucketKeys: readonly ComplexityBucketSummary['bucket'][] = [
    '1_FORM',
    '2_TO_3_FORMS',
    '4_TO_5_FORMS',
    '6_PLUS_FORMS',
  ];
  const bucketStats = new Map<
    ComplexityBucketSummary['bucket'],
    { count: number; lintUnblocked: number; trueCovered: number }
  >();
  for (const b of bucketKeys) {
    bucketStats.set(b, { count: 0, lintUnblocked: 0, trueCovered: 0 });
  }

  const formObsCounts = new Map<string, number>();
  const bumpForm = (key: string) => formObsCounts.set(key, (formObsCounts.get(key) ?? 0) + 1);

  const hardBlockCodeCounts: Partial<Record<HardStopLintCode, number>> = {};
  const silentTailReasonCounts: Partial<Record<UnmodeledSilentTailReason, number>> = {};
  const waveUsingCounts = new Map<ExpansionWaveKey, number>();
  const waveUniqueLossCounts = new Map<ExpansionWaveKey, number>();
  const cumulativeThroughCounts = new Map<ExpansionWaveKey, number>();
  for (const w of WAVE_KEYS) {
    waveUsingCounts.set(w, 0);
    waveUniqueLossCounts.set(w, 0);
    cumulativeThroughCounts.set(w, 0);
  }

  let calcCrashCount = 0;
  let intakeCrashCount = 0;
  let lintUnblockedCount = 0;
  let hardBlockedCount = 0;
  let blockingErrorOnlyCount = 0;
  let silentTailExcludedCount = 0;
  let trueCalcCoveredCount = 0;
  let globalIdx = 0;

  for (const cohort of TAXPAYER_COHORTS) {
    const n = cohortCounts[cohort];
    for (let i = 0; i < n; i += 1) {
      globalIdx += 1;
      const gen = generateHousehold(cohort, globalIdx, taxYear, rng);
      const input = TaxIRReturnInputSchema.parse(gen.raw);
      if (globalIdx % verifyZeroPiiEveryNth === 0) {
        assertNoForbiddenIdentityKeys(input);
      }

      let computed: ComputedFederalReturn | undefined;
      try {
        computed = calculateReturn(input);
        const f1040 = computed.forms.f1040;
        if (!Number.isFinite(f1040.line11AdjustedGrossIncome) || !Number.isFinite(f1040.line24TotalTax)) {
          calcCrashCount += 1;
        }
      } catch {
        calcCrashCount += 1;
      }

      if (globalIdx % runIntakeEveryNth === 0) {
        try {
          const intake = assessIntake(toIntakeSignals(input), taxYear);
          if (gen.silentTailReasons.length > 0 && intake.supported) {
            intakeCrashCount += 1;
          }
        } catch {
          intakeCrashCount += 1;
        }
      }

      const lint = lintReturn(input, computed);
      const isLintUnblocked = lint.passed && !lint.hardBlocked;
      const usesWaves = new Set<ExpansionWaveKey>(gen.usesWaves);
      const activeForms = new Set<string>(gen.activeFormTags);

      if ((computed?.forms.scheduleEic?.creditDollars ?? 0) > 0) {
        activeForms.add('SCH_EIC');
        usesWaves.add('W3');
      }

      for (const f of activeForms) bumpForm(f);

      const hasSilentTail = gen.silentTailReasons.length > 0;
      const isTrueCovered = isLintUnblocked && !hasSilentTail;

      if (isLintUnblocked) {
        lintUnblockedCount += 1;
      } else if (lint.hardBlocked) {
        hardBlockedCount += 1;
        for (const code of lint.blockedCodes) {
          hardBlockCodeCounts[code] = (hardBlockCodeCounts[code] ?? 0) + 1;
        }
      } else {
        blockingErrorOnlyCount += 1;
      }

      if (isLintUnblocked && hasSilentTail) {
        silentTailExcludedCount += 1;
      }
      if (hasSilentTail) {
        for (const r of gen.silentTailReasons) {
          silentTailReasonCounts[r] = (silentTailReasonCounts[r] ?? 0) + 1;
        }
      }

      if (isTrueCovered) {
        trueCalcCoveredCount += 1;
        for (let wIdx = 0; wIdx < WAVE_KEYS.length; wIdx += 1) {
          const wk = WAVE_KEYS[wIdx]!;
          if (hasAnyWaveIn(usesWaves, wIdx)) {
            cumulativeThroughCounts.set(wk, (cumulativeThroughCounts.get(wk) ?? 0) + 1);
          }
        }
      }

      for (const w of usesWaves) {
        waveUsingCounts.set(w, (waveUsingCounts.get(w) ?? 0) + 1);
        if (isTrueCovered) {
          waveUniqueLossCounts.set(w, (waveUniqueLossCounts.get(w) ?? 0) + 1);
        }
      }

      const cs = cohortStats.get(cohort)!;
      cs.count += 1;
      if (isLintUnblocked) cs.lintUnblocked += 1;
      if (isTrueCovered) cs.trueCovered += 1;

      const formCount = activeForms.size;
      const bucket: ComplexityBucketSummary['bucket'] =
        formCount <= 1
          ? '1_FORM'
          : formCount <= 3
            ? '2_TO_3_FORMS'
            : formCount <= 5
              ? '4_TO_5_FORMS'
              : '6_PLUS_FORMS';
      const bs = bucketStats.get(bucket)!;
      bs.count += 1;
      if (isLintUnblocked) bs.lintUnblocked += 1;
      if (isTrueCovered) bs.trueCovered += 1;
    }
  }

  const p = trueCalcCoveredCount / sampleSize;
  const ci95HalfWidthPct = Math.round(1.96 * Math.sqrt((p * (1 - p)) / sampleSize) * 10_000) / 100;

  const cohortBreakdown: CohortCoverageSummary[] = TAXPAYER_COHORTS.map((cohort) => {
    const s = cohortStats.get(cohort)!;
    return {
      cohort,
      count: s.count,
      sharePct: roundPct(s.count, sampleSize),
      lintUnblockedCount: s.lintUnblocked,
      lintUnblockedPct: roundPct(s.lintUnblocked, s.count),
      trueCalcCoveredCount: s.trueCovered,
      trueCalcCoveredPct: roundPct(s.trueCovered, s.count),
    };
  });

  const complexityBucketBreakdown: ComplexityBucketSummary[] = bucketKeys.map((bucket) => {
    const s = bucketStats.get(bucket)!;
    return {
      bucket,
      count: s.count,
      sharePct: roundPct(s.count, sampleSize),
      lintUnblockedPct: roundPct(s.lintUnblocked, s.count),
      trueCalcCoveredPct: roundPct(s.trueCovered, s.count),
    };
  });

  const marginalSpec: readonly [string, string][] = [
    ['SSA_1099', '19.5%-21.0%'],
    ['SCH_1A_OT', '10.5%-17.8%'],
    ['SCH_1A_TIPS', '4.0%-5.0%'],
    ['SCH_1A_VLI', '0.9%-2.1%'],
    ['SCH_EIC', '14.5%-18.0%'],
    ['SCH_A', '11.0%-13.5%'],
    ['F8962', '6.0%-7.5%'],
    ['F8880', '6.0%-6.8%'],
    ['SCH_K1', '5.6%-6.5%'],
    ['F8863', '5.0%-5.5%'],
    ['F2441', '3.8%-4.5%'],
    ['F1098_E', '5.0%-7.5%'],
    ['F1099_G', '2.8%-3.8%'],
    ['F4562', '2.5%-4.5%'],
    ['F1040NR', '0.6%-0.7%'],
  ];

  const marginalFormFrequencies: MarginalFormFrequency[] = marginalSpec.map(([formKey, irsRange]) => {
    const count = formObsCounts.get(formKey) ?? 0;
    return {
      formKey,
      observedCount: count,
      observedPct: roundPct(count, sampleSize),
      irsReferenceRangePct: irsRange,
    };
  });

  const waveAblation: WaveAblationEntry[] = WAVE_KEYS.map((wave) => ({
    wave,
    label: WAVE_LABELS[wave],
    householdsUsingWave: waveUsingCounts.get(wave) ?? 0,
    pctUsingWave: roundPct(waveUsingCounts.get(wave) ?? 0, sampleSize),
    marginalUniqueLossPct: roundPct(waveUniqueLossCounts.get(wave) ?? 0, sampleSize),
    cumulativeCoveredPctThroughWave: roundPct(cumulativeThroughCounts.get(wave) ?? 0, sampleSize),
  }));

  return {
    sampleSize,
    seed,
    taxYear,
    durationMs: Math.round(performance.now() - startMs),
    calcCrashCount,
    intakeCrashCount,
    lintUnblockedCount,
    lintUnblockedPct: roundPct(lintUnblockedCount, sampleSize),
    blockingErrorOnlyCount,
    hardBlockedCount,
    silentTailExcludedCount,
    trueCalcCoveredCount,
    trueCalcCoveredPct: roundPct(trueCalcCoveredCount, sampleSize),
    trueCalcCoveredCi95HalfWidthPct: ci95HalfWidthPct,
    cohortBreakdown,
    complexityBucketBreakdown,
    marginalFormFrequencies,
    hardBlockCodeCounts,
    silentTailReasonCounts,
    waveAblation,
  };
}
