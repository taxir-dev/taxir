import { describe, expect, it } from 'vitest';
import {
  assertNoForbiddenIdentityKeys,
  bizRef,
  cents,
  depRef,
  employerRef,
  f1099rRef,
  getRuleset,
  lotRef,
  payerRef,
  TaxIRReturnInputSchema,
  w2Ref,
  wholeDollars,
  type TaxIRReturnInput,
} from '@taxir/core';
import { calculateReturn } from '@taxir/calc';
import { lintReturn } from '@taxir/lint';
import {
  assertOracleReconciled,
  buildPolicyEngineSituation,
  buildTaxsimRow,
  computeQdcgtwIntermediateRoundingDelta,
  computeScheduleSeIntermediateRoundingDelta,
  computeUnroundedSeQbiTiRoundingDelta,
  createPolicyEngineTaxsimDriver,
  createPolicyEngineUsDriver,
  DEFAULT_ORACLE_RUNNER_SCRIPT,
  isOracleRequired,
  OracleUnavailableError,
  reconcileOracleDelta,
  resolveOraclePythonBin,
  runDifferentialOracleBatchComparison,
  STRATUM_1_TY2025_PAIRED_RETURNS,
  TY2025_IRS_PUB_EXAMPLES,
  type DifferentialBatchCaseInput,
  type OracleReconciliationLineId,
  type RegisteredUpstreamProvisionGap,
} from '../src/index.js';

function makeW2(params: {
  id: string;
  emp: string;
  owner?: 'TAXPAYER' | 'SPOUSE';
  wagesDollars: number;
  fedWithheldDollars?: number;
}) {
  const wagesCents = Math.round(params.wagesDollars * 100);
  const ssWagesCents = Math.min(wagesCents, 17_610_000);
  const ssTaxCents = Math.round(ssWagesCents * 0.062);
  const medTaxCents =
    Math.round(wagesCents * 0.0145) +
    Math.max(0, Math.round((wagesCents - 20_000_000) * 0.009));
  const fedWithheldCents = Math.round((params.fedWithheldDollars ?? Math.round(params.wagesDollars * 0.15)) * 100);
  return {
    w2_ref: w2Ref(params.id),
    employer_ref: employerRef(params.emp),
    owner: params.owner ?? ('TAXPAYER' as const),
    box1WagesCents: cents(wagesCents),
    box2FedTaxWithheldCents: cents(fedWithheldCents),
    box3SsWagesCents: cents(ssWagesCents),
    box4SsTaxWithheldCents: cents(ssTaxCents),
    box5MedicareWagesCents: cents(wagesCents),
    box6MedicareTaxWithheldCents: cents(medTaxCents),
  };
}

function makeDep(
  id: string,
  ageTierTaxYearEnd: 'under_17' | '17_to_18' | 'student_19_to_23' | 'other' = 'under_17'
) {
  return {
    dep_ref: depRef(id),
    relationshipCd: 'CHILD' as const,
    ageTierTaxYearEnd,
    monthsLivedInHome: 12,
    usCitizenOrResidentInd: true,
    hasValidWorkSsnInd: true,
  };
}

interface Ty2025OracleCorpusCase {
  readonly id: string;
  readonly description: string;
  readonly taxsimEligible: boolean;
  readonly taxsimExclusionReason?: string;
  readonly input: TaxIRReturnInput;
}

function buildTy2025OracleCorpus(): readonly Ty2025OracleCorpusCase[] {
  const parse = (raw: unknown): TaxIRReturnInput => TaxIRReturnInputSchema.parse(raw);

  return [
    {
      id: 'TY25-01',
      description: 'Single 10%/12% Tax Table (< $100k), EITC-clean',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: { w2: [makeW2({ id: 'w2_01', emp: 'emp_01', wagesDollars: 35_750 })] },
      }),
    },
    {
      id: 'TY25-02',
      description: 'Single exact Tax Table ceiling ($99,999, 22%)',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: { w2: [makeW2({ id: 'w2_02', emp: 'emp_02', wagesDollars: 115_749 })] },
      }),
    },
    {
      id: 'TY25-03',
      description: 'Single exact Worksheet cliff ($100,000, strict $0 delta)',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: { w2: [makeW2({ id: 'w2_03', emp: 'emp_03', wagesDollars: 115_750 })] },
      }),
    },
    {
      id: 'TY25-04',
      description: 'Single 24%/32%/35% brackets + W-2 Form 8959',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: { w2: [makeW2({ id: 'w2_04', emp: 'emp_04', wagesDollars: 290_750 })] },
      }),
    },
    {
      id: 'TY25-05',
      description: 'MFJ all 7 brackets incl. 37% (> $751,600) + Form 8959',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        income: {
          w2: [
            makeW2({ id: 'w2_05_tp', emp: 'emp_05a', owner: 'TAXPAYER', wagesDollars: 500_000 }),
            makeW2({ id: 'w2_05_sp', emp: 'emp_05b', owner: 'SPOUSE', wagesDollars: 331_500 }),
          ],
        },
      }),
    },
    {
      id: 'TY25-06',
      description: 'MFS standard deduction + 24% + MFS $125k Form 8959',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54', spouseItemizes: false },
        income: { w2: [makeW2({ id: 'w2_06', emp: 'emp_06', wagesDollars: 135_750 })] },
      }),
    },
    {
      id: 'TY25-07',
      description: 'HOH $23,625 std ded, 22% bracket, $2,200 OBBBA CTC',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'HOH', taxpayerAgeBand: '24_to_54' },
        dependents: [makeDep('dep_07_1', 'under_17')],
        income: { w2: [makeW2({ id: 'w2_07', emp: 'emp_07', wagesDollars: 93_625 })] },
      }),
    },
    {
      id: 'TY25-08',
      description: 'QSS $31.5k std ded + $200k Form 8959/CTC vs $250k NIIT',
      taxsimEligible: false,
      taxsimExclusionReason: 'TAXSIM-35 has no distinct QSS mstat code ($200k 8959/CTC vs $250k MFJ)',
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'QSS', taxpayerAgeBand: '24_to_54' },
        dependents: [makeDep('dep_08_1', 'under_17')],
        income: {
          w2: [makeW2({ id: 'w2_08', emp: 'emp_08', wagesDollars: 215_000 })],
          interest1099: [
            {
              payer_ref: payerRef('payer_08'),
              owner: 'TAXPAYER',
              box1InterestIncomeCents: cents(2_650_000),
            },
          ],
        },
      }),
    },
    {
      id: 'TY25-09',
      description: 'QDCGTW 0%->15% straddle + Qual/NonQual div + LTCG',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [makeW2({ id: 'w2_09', emp: 'emp_09', wagesDollars: 50_750 })],
          dividends1099: [
            {
              payer_ref: payerRef('payer_09'),
              owner: 'TAXPAYER',
              box1aOrdinaryDividendsCents: cents(1_200_000),
              box1bQualifiedDividendsCents: cents(1_000_000),
            },
          ],
          capitalAssets: {
            lots: [
              {
                lot_ref: lotRef('lot_09_lt'),
                owner: 'TAXPAYER',
                boxCategory: 'D',
                term: 'LONG_TERM',
                dateAcquired: '2022-02-01',
                dateSold: '2025-06-15',
                proceedsCents: cents(2_500_000),
                costBasisCents: cents(1_000_000),
              },
            ],
          },
        },
      }),
    },
    {
      id: 'TY25-10',
      description: 'MFJ QDCGTW 15%->20% (> $600,050) + STCG ordinary + NIIT + Form 8959',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        income: {
          w2: [
            makeW2({ id: 'w2_10_tp', emp: 'emp_10a', owner: 'TAXPAYER', wagesDollars: 450_000 }),
            makeW2({ id: 'w2_10_sp', emp: 'emp_10b', owner: 'SPOUSE', wagesDollars: 100_000 }),
          ],
          dividends1099: [
            {
              payer_ref: payerRef('payer_10'),
              owner: 'TAXPAYER',
              box1aOrdinaryDividendsCents: cents(2_500_000),
              box1bQualifiedDividendsCents: cents(2_500_000),
            },
          ],
          capitalAssets: {
            lots: [
              {
                lot_ref: lotRef('lot_10_st'),
                owner: 'TAXPAYER',
                boxCategory: 'A',
                term: 'SHORT_TERM',
                dateAcquired: '2025-01-10',
                dateSold: '2025-09-10',
                proceedsCents: cents(5_000_000),
                costBasisCents: cents(2_000_000),
              },
              {
                lot_ref: lotRef('lot_10_lt'),
                owner: 'TAXPAYER',
                boxCategory: 'D',
                term: 'LONG_TERM',
                dateAcquired: '2021-03-01',
                dateSold: '2025-08-20',
                proceedsCents: cents(20_000_000),
                costBasisCents: cents(8_000_000),
              },
            ],
          },
        },
      }),
    },
    {
      id: 'TY25-11',
      description: 'Single Schedule D $3,000 capital loss deduction cap',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [makeW2({ id: 'w2_11', emp: 'emp_11', wagesDollars: 125_000 })],
          capitalAssets: {
            lots: [
              {
                lot_ref: lotRef('lot_11_st'),
                owner: 'TAXPAYER',
                boxCategory: 'A',
                term: 'SHORT_TERM',
                dateAcquired: '2025-02-01',
                dateSold: '2025-10-01',
                proceedsCents: cents(1_000_000),
                costBasisCents: cents(2_000_000),
              },
            ],
          },
        },
      }),
    },
    {
      id: 'TY25-12',
      description: 'MFS Schedule D $1,500 capital loss deduction cap',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54', spouseItemizes: false },
        income: {
          w2: [makeW2({ id: 'w2_12', emp: 'emp_12', wagesDollars: 120_000 })],
          capitalAssets: {
            lots: [
              {
                lot_ref: lotRef('lot_12_lt'),
                owner: 'TAXPAYER',
                boxCategory: 'D',
                term: 'LONG_TERM',
                dateAcquired: '2022-04-01',
                dateSold: '2025-11-01',
                proceedsCents: cents(1_200_000),
                costBasisCents: cents(2_000_000),
              },
            ],
          },
        },
      }),
    },
    {
      id: 'TY25-13',
      description: 'Pure Schedule C/SE ($100k net) + half-SE + QBI TI-limited',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          scheduleC: [
            {
              biz_ref: bizRef('biz_13'),
              owner: 'TAXPAYER',
              principalBusinessActivityCd: '541511',
              grossReceiptsCents: cents(12_000_000),
              officeExpensesCents: cents(2_000_000),
            },
          ],
        },
      }),
    },
    {
      id: 'TY25-14',
      description: 'OASDI $176,100 cap coordination (W-2 $150k + Sch C $60k) + Form 8959 + QBI',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [makeW2({ id: 'w2_14', emp: 'emp_14', wagesDollars: 150_000 })],
          scheduleC: [
            {
              biz_ref: bizRef('biz_14'),
              owner: 'TAXPAYER',
              principalBusinessActivityCd: '541511',
              grossReceiptsCents: cents(6_000_000),
            },
          ],
        },
      }),
    },
    {
      id: 'TY25-15',
      description: 'W-2 > $176.1k ($0 SE OASDI, 2.9% Med SE only) + Form 8959 + QBI $0 (w2Wages=0)',
      taxsimEligible: false,
      taxsimExclusionReason:
        'TAXSIM-35 has no QBI W-2 wages/UBIA input column so IRC § 199A(b)(2) wage cap cannot be encoded for non-SSTB psemp',
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [makeW2({ id: 'w2_15', emp: 'emp_15', wagesDollars: 180_000 })],
          scheduleC: [
            {
              biz_ref: bizRef('biz_15'),
              owner: 'TAXPAYER',
              principalBusinessActivityCd: '541511',
              grossReceiptsCents: cents(12_000_000),
              w2WagesPaidForQbiCents: cents(0),
              ubiaQualifiedPropertyCents: cents(0),
            },
          ],
        },
      }),
    },
    {
      id: 'TY25-16',
      description: 'MFJ per-owner Schedule SE (TP W-2 $160k + SP Sch C $100k) + QBI + Form 8959',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        income: {
          w2: [makeW2({ id: 'w2_16_tp', emp: 'emp_16', owner: 'TAXPAYER', wagesDollars: 160_000 })],
          scheduleC: [
            {
              biz_ref: bizRef('biz_16_sp'),
              owner: 'SPOUSE',
              principalBusinessActivityCd: '541511',
              grossReceiptsCents: cents(10_000_000),
            },
          ],
        },
      }),
    },
    {
      id: 'TY25-17',
      description: 'Single OBBBA $40,000 SALT cap ($32k allowed) + Mortgage + Charity',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: { w2: [makeW2({ id: 'w2_17', emp: 'emp_17', wagesDollars: 220_000 })] },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(1_800_000),
            stateAndLocalRealEstateTaxCents: cents(1_400_000),
            mortgageInterestLine8aCents: cents(1_600_000),
            charitableCashCurrentYearCents: cents(600_000),
          },
        },
      }),
    },
    {
      id: 'TY25-18',
      description: 'MFJ OBBBA SALT $500k 30% phaseout ($40k - $12k = $28k)',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        income: {
          w2: [
            makeW2({ id: 'w2_18_tp', emp: 'emp_18a', owner: 'TAXPAYER', wagesDollars: 340_000 }),
            makeW2({ id: 'w2_18_sp', emp: 'emp_18b', owner: 'SPOUSE', wagesDollars: 200_000 }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(2_500_000),
            stateAndLocalRealEstateTaxCents: cents(2_000_000),
            mortgageInterestLine8aCents: cents(2_200_000),
            charitableCashCurrentYearCents: cents(1_000_000),
          },
        },
      }),
    },
    {
      id: 'TY25-19',
      description: 'MFJ OBBBA SALT $10,000 floor (> $600k) + Medical 7.5% AGI floor',
      taxsimEligible: false,
      taxsimExclusionReason: 'TAXSIM-35 has no gross medical expense column with 7.5% AGI floor',
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        income: {
          w2: [
            makeW2({ id: 'w2_19_tp', emp: 'emp_19a', owner: 'TAXPAYER', wagesDollars: 400_000 }),
            makeW2({ id: 'w2_19_sp', emp: 'emp_19b', owner: 'SPOUSE', wagesDollars: 250_000 }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            medicalAndDentalExpensesCents: cents(5_500_000),
            stateAndLocalIncomeOrSalesTaxCents: cents(2_500_000),
            stateAndLocalRealEstateTaxCents: cents(2_000_000),
            mortgageInterestLine8aCents: cents(2_400_000),
            charitableCashCurrentYearCents: cents(1_200_000),
          },
        },
      }),
    },
    {
      id: 'TY25-20',
      description: 'MFS spouseItemizes forced itemized ($0 std ded, IRC § 63(c)(6)(A))',
      taxsimEligible: false,
      taxsimExclusionReason: 'TAXSIM-35 has no spouse_itemizes boolean column for MFS',
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54', spouseItemizes: true },
        income: { w2: [makeW2({ id: 'w2_20', emp: 'emp_20', wagesDollars: 120_000 })] },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalRealEstateTaxCents: cents(800_000),
            mortgageInterestLine8aCents: cents(400_000),
          },
        },
      }),
    },
    {
      id: 'TY25-21',
      description: 'MFJ OBBBA $2,200 CTC x 2 + $500 ODC ($4,900 total)',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        dependents: [
          makeDep('dep_21_1', 'under_17'),
          makeDep('dep_21_2', 'under_17'),
          makeDep('dep_21_3', '17_to_18'),
        ],
        income: {
          w2: [
            makeW2({ id: 'w2_21_tp', emp: 'emp_21a', owner: 'TAXPAYER', wagesDollars: 100_000 }),
            makeW2({ id: 'w2_21_sp', emp: 'emp_21b', owner: 'SPOUSE', wagesDollars: 50_000 }),
          ],
        },
      }),
    },
    {
      id: 'TY25-22',
      description: 'MFJ nonrefundable CTC + refundable ACTC ($2,454), EITC-clean, CTC midpoint absorption',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        dependents: [
          makeDep('dep_22_1', 'under_17'),
          makeDep('dep_22_2', 'under_17'),
          makeDep('dep_22_3', 'under_17'),
        ],
        income: {
          w2: [makeW2({ id: 'w2_22_tp', emp: 'emp_22', owner: 'TAXPAYER', wagesDollars: 70_000 })],
        },
      }),
    },
    {
      id: 'TY25-23',
      description: 'MFJ CTC $400k phaseout with $1,000 ceiling (36 x $50 = $1,800) + Form 8959',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        dependents: [makeDep('dep_23_1', 'under_17'), makeDep('dep_23_2', 'under_17')],
        income: {
          w2: [
            makeW2({ id: 'w2_23_tp', emp: 'emp_23a', owner: 'TAXPAYER', wagesDollars: 285_200 }),
            makeW2({ id: 'w2_23_sp', emp: 'emp_23b', owner: 'SPOUSE', wagesDollars: 150_000 }),
          ],
        },
      }),
    },
    {
      id: 'TY25-24',
      description: 'Single Form 8960 NIIT MAGI-bound (3.8% x $15k = $570), Form 8959 $0',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [makeW2({ id: 'w2_24', emp: 'emp_24', wagesDollars: 175_000 })],
          interest1099: [
            {
              payer_ref: payerRef('payer_24_int'),
              owner: 'TAXPAYER',
              box1InterestIncomeCents: cents(2_500_000),
            },
          ],
          dividends1099: [
            {
              payer_ref: payerRef('payer_24_div'),
              owner: 'TAXPAYER',
              box1aOrdinaryDividendsCents: cents(1_500_000),
              box1bQualifiedDividendsCents: cents(1_500_000),
            },
          ],
        },
      }),
    },
    {
      id: 'TY25-25',
      description: 'MFJ Form 6251 AMT (25% phaseout > $1,252,700 + SALT + Part III LTCG) + NIIT + 8959',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        income: {
          w2: [
            makeW2({ id: 'w2_25_tp', emp: 'emp_25a', owner: 'TAXPAYER', wagesDollars: 400_000 }),
            makeW2({ id: 'w2_25_sp', emp: 'emp_25b', owner: 'SPOUSE', wagesDollars: 100_000 }),
          ],
          capitalAssets: {
            lots: [
              {
                lot_ref: lotRef('lot_25_lt'),
                owner: 'TAXPAYER',
                boxCategory: 'D',
                term: 'LONG_TERM',
                dateAcquired: '2020-01-15',
                dateSold: '2025-07-01',
                proceedsCents: cents(150_000_000),
                costBasisCents: cents(50_000_000),
              },
            ],
          },
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(3_000_000),
            stateAndLocalRealEstateTaxCents: cents(3_000_000),
            mortgageInterestLine8aCents: cents(3_000_000),
            charitableCashCurrentYearCents: cents(1_000_000),
          },
        },
      }),
    },
    {
      id: 'TY25-26',
      description: 'Single Form 6251 AMT ($88.1k exemption 25% phaseout > $626,350 + Part III LTCG) + NIIT',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [makeW2({ id: 'w2_26', emp: 'emp_26', wagesDollars: 100_000 })],
          capitalAssets: {
            lots: [
              {
                lot_ref: lotRef('lot_26_lt'),
                owner: 'TAXPAYER',
                boxCategory: 'D',
                term: 'LONG_TERM',
                dateAcquired: '2021-01-15',
                dateSold: '2025-09-01',
                proceedsCents: cents(100_000_000),
                costBasisCents: cents(15_000_000),
              },
            ],
          },
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
            stateAndLocalRealEstateTaxCents: cents(2_000_000),
            mortgageInterestLine8aCents: cents(1_500_000),
          },
        },
      }),
    },
    {
      id: 'TY25-27',
      description: 'Single Form 6251 26%->28% (> $239,100) + $40k SALT + Box 9 PAB AMT preference',
      taxsimEligible: false,
      taxsimExclusionReason: 'TAXSIM-35 has no 1099-INT Box 9 Private Activity Bond AMT preference column',
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [makeW2({ id: 'w2_27', emp: 'emp_27', wagesDollars: 300_000 })],
          interest1099: [
            {
              payer_ref: payerRef('payer_27_pab'),
              owner: 'TAXPAYER',
              box1InterestIncomeCents: cents(0),
              box8TaxExemptInterestCents: cents(6_000_000),
              box9SpecifiedPrivateActivityBondInterestCents: cents(6_000_000),
            },
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
            stateAndLocalRealEstateTaxCents: cents(2_000_000),
            mortgageInterestLine8aCents: cents(1_500_000),
          },
        },
      }),
    },
    {
      id: 'TY25-28',
      description: 'Single age 55+ Form 8889 Self HSA ($4,300 + $1,000 catch-up = $5,300)',
      taxsimEligible: false,
      taxsimExclusionReason: 'TAXSIM-35 has no dedicated Form 8889 HSA deduction column',
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '55_to_64' },
        income: { w2: [makeW2({ id: 'w2_28', emp: 'emp_28', wagesDollars: 125_300 })] },
        adjustments: {
          hsa: [
            {
              owner: 'TAXPAYER',
              coverageType: 'SELF',
              monthsEligible: 12,
              directContributionsCents: cents(530_000),
            },
          ],
        },
      }),
    },
    {
      id: 'TY25-29',
      description: 'MFJ age 55+ Form 8889 Family HSA ($8,550 + $1,000 catch-up = $9,550)',
      taxsimEligible: false,
      taxsimExclusionReason: 'TAXSIM-35 has no dedicated Form 8889 HSA deduction column',
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '55_to_64', spouseAgeBand: '24_to_54' },
        income: { w2: [makeW2({ id: 'w2_29', emp: 'emp_29', owner: 'TAXPAYER', wagesDollars: 150_000 })] },
        adjustments: {
          hsa: [
            {
              owner: 'TAXPAYER',
              coverageType: 'FAMILY',
              monthsEligible: 12,
              directContributionsCents: cents(955_000),
            },
          ],
        },
      }),
    },
    {
      id: 'TY25-30',
      description: 'Single 65+ Form 1099-R IRA+Pension + $2k age std ded + full OBBBA $6,000 Senior Ded',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
        income: {
          interest1099: [
            {
              payer_ref: payerRef('payer_30_int'),
              owner: 'TAXPAYER',
              box1InterestIncomeCents: cents(500_000),
            },
          ],
          retirement1099R: [
            {
              f1099r_ref: f1099rRef('f1099r_30_ira'),
              payer_ref: payerRef('payer_30_ira'),
              owner: 'TAXPAYER',
              box1GrossDistributionCents: cents(3_500_000),
              box2aTaxableAmountCents: cents(3_500_000),
              box7DistributionCodeTxt: '7',
              iraSepSimpleInd: true,
            },
            {
              f1099r_ref: f1099rRef('f1099r_30_pen'),
              payer_ref: payerRef('payer_30_pen'),
              owner: 'TAXPAYER',
              box1GrossDistributionCents: cents(2_500_000),
              box2aTaxableAmountCents: cents(2_500_000),
              box7DistributionCodeTxt: '7',
              iraSepSimpleInd: false,
            },
          ],
        },
      }),
    },
    {
      id: 'TY25-31',
      description: 'Single 65+ OBBBA Senior Ded 6% phaseout ($6k - 6% x $50k = $3,000) at TI >= $100k',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
        income: {
          w2: [makeW2({ id: 'w2_31', emp: 'emp_31', wagesDollars: 80_000 })],
          retirement1099R: [
            {
              f1099r_ref: f1099rRef('f1099r_31_pen'),
              payer_ref: payerRef('payer_31_pen'),
              owner: 'TAXPAYER',
              box1GrossDistributionCents: cents(4_500_000),
              box2aTaxableAmountCents: cents(4_500_000),
              box7DistributionCodeTxt: '7',
              iraSepSimpleInd: false,
            },
          ],
        },
      }),
    },
    {
      id: 'TY25-32',
      description: 'MFJ both 65+ OBBBA $12k Senior Ded 12% phaseout ($8,400) stacking on Schedule A Itemized',
      taxsimEligible: true,
      input: parse({
        taxYear: 2025,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '65_or_older', spouseAgeBand: '65_or_older' },
        income: {
          w2: [makeW2({ id: 'w2_32', emp: 'emp_32', owner: 'TAXPAYER', wagesDollars: 100_000 })],
          retirement1099R: [
            {
              f1099r_ref: f1099rRef('f1099r_32_pen'),
              payer_ref: payerRef('payer_32_pen'),
              owner: 'TAXPAYER',
              box1GrossDistributionCents: cents(8_000_000),
              box2aTaxableAmountCents: cents(8_000_000),
              box7DistributionCodeTxt: '7',
              iraSepSimpleInd: false,
            },
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(1_200_000),
            stateAndLocalRealEstateTaxCents: cents(1_200_000),
            mortgageInterestLine8aCents: cents(1_800_000),
            charitableCashCurrentYearCents: cents(400_000),
          },
        },
      }),
    },
  ];
}

const TY2025_ORACLE_CORPUS = buildTy2025OracleCorpus();

/**
 * Computes strictly grounded, closed-form exact intermediate-rounding or version-pinned
 * upstream provision gaps for a case/engine pair.
 * ZERO catch-all tolerances: every non-zero entry MUST derive from exact closed-form
 * IRS vs upstream statutory algebra verified against the pinned package source.
 */
function buildVerifiedGapsForCase(params: {
  readonly engineId: 'policyengine-us' | 'policyengine-taxsim';
  readonly input: TaxIRReturnInput;
  readonly computed: ReturnType<typeof calculateReturn>;
}): Partial<Record<OracleReconciliationLineId, RegisteredUpstreamProvisionGap>> {
  const { engineId, input, computed } = params;
  const ruleset = getRuleset(input.taxYear);
  const f1040 = computed.forms.f1040;
  const gaps: Partial<Record<OracleReconciliationLineId, RegisteredUpstreamProvisionGap>> = {};

  // 1. Exact closed-form QDCGTW per-line rounding delta (e.g., TY25-09: two .50 halves -> +$1)
  const schD = computed.forms.scheduleD;
  const qdcgtwCapGain = schD?.isAttached
    ? Math.min(
        Math.max(0, schD.netLongTermGainOrLossDollars),
        Math.max(0, schD.combinedNetGainOrLossDollars)
      )
    : Math.max(0, f1040.line7aCapitalGainDistributions);
  const prefIncome = wholeDollars(f1040.line3aQualifiedDividends + qdcgtwCapGain);
  const qdcgtwRoundingDelta = computeQdcgtwIntermediateRoundingDelta({
    taxableIncomeDollars: f1040.line15TaxableIncome,
    preferentialIncomeDollars: prefIncome,
    filingStatus: input.header.filingStatus,
    ruleset,
  });
  if (qdcgtwRoundingDelta !== 0) {
    const gap: RegisteredUpstreamProvisionGap = {
      id: `${engineId.toUpperCase()}-QDCGTW-LINE-ROUNDING`,
      category: 'EXACT_INTERMEDIATE_ROUNDING',
      engineId,
      pinnedVersion: engineId === 'policyengine-us' ? '2.273.0' : '3.8.2/cd2026120313',
      statutoryAuthority: 'Form 1040 (2025) Instructions, QDCGTW Lines 18, 21, 22 per-line HALF_UP',
      description:
        'IRS QDCGTW rounds Lines 18, 21, and 22 individually (HALF_UP) whereas continuous microsimulation sums unrounded floats before rounding once',
      upstreamIssueRef: 'taxir/explainable-deltas#qdcgtw-line-rounding',
      expectedDeltaDollars: qdcgtwRoundingDelta,
    };
    gaps.regularTax = gap;
    gaps.totalTax = gap;
  }

  // 2. Exact closed-form Schedule SE Lines 10+11 per-line HALF_UP vs unrounded float sum (e.g., TY25-13, TY25-16)
  if (computed.forms.scheduleC?.isAttached && computed.forms.scheduleSE?.isAttached) {
    const owners = (['TAXPAYER', 'SPOUSE'] as const)
      .map((owner) => {
        const netProfit = computed.forms.scheduleC!.businesses
          .filter((b) => b.owner === owner)
          .reduce((acc, b) => acc + b.netProfitOrLossDollars, 0);
        const w2SsWages = input.income.w2
          .filter((w) => w.owner === owner)
          .reduce((acc, w) => acc + Math.round((w.box3SsWagesCents + w.box7SsTipsCents) / 100), 0);
        return {
          netProfitDollars: wholeDollars(netProfit),
          w2SsWagesDollars: wholeDollars(w2SsWages),
        };
      })
      .filter((o) => o.netProfitDollars > 0);

    const seRoundingDelta = computeScheduleSeIntermediateRoundingDelta({ owners, ruleset });
    if (seRoundingDelta !== 0) {
      gaps.totalTax = {
        id: `${engineId.toUpperCase()}-SCHSE-L10-L11-ROUNDING`,
        category: 'EXACT_INTERMEDIATE_ROUNDING',
        engineId,
        pinnedVersion: engineId === 'policyengine-us' ? '2.273.0' : '3.8.2/cd2026120313',
        statutoryAuthority: 'Schedule SE (2025) Lines 10 & 11 per-line HALF_UP rounding',
        description:
          'IRS Schedule SE rounds OASDI (Line 10) and Medicare (Line 11) individually before summing to Line 12, whereas continuous microsimulation sums unrounded floats first',
        upstreamIssueRef: 'taxir/explainable-deltas#sch-se-line-rounding',
        expectedDeltaDollars: seRoundingDelta,
      };
    }

    // Exact closed-form unrounded AGI -> QBI -> TI crossing when Schedule SE half-SE & QBI are fractional
    const qbiThreshold = ruleset.qbi.thresholdByStatus[input.header.filingStatus].value;
    const preQbiTi = Math.max(
      0,
      f1040.line11AdjustedGrossIncome -
        (f1040.line14TotalDeductions - (f1040.line13bQbiDeduction ?? 0))
    );
    const otherAdj =
      (f1040.line10AdjustmentsToIncome ?? 0) -
      (computed.forms.scheduleSE.halfSeDeductionDollars ?? 0);
    const tiRoundingDelta = computeUnroundedSeQbiTiRoundingDelta({
      grossIncomeDollars: f1040.line9TotalIncome,
      otherAdjustmentsDollars: wholeDollars(otherAdj),
      nonQbiDeductionsDollars: wholeDollars(
        f1040.line14TotalDeductions - (f1040.line13bQbiDeduction ?? 0)
      ),
      owners,
      qbiEnabledBelowPhaseIn:
        (f1040.line13bQbiDeduction ?? 0) > 0 && preQbiTi <= qbiThreshold,
      irsTaxableIncomeDollars: f1040.line15TaxableIncome,
      ruleset,
    });
    if (tiRoundingDelta !== 0) {
      gaps.taxableIncome = {
        id: `${engineId.toUpperCase()}-SCHSE-QBI-UNROUNDED-TI`,
        category: 'EXACT_INTERMEDIATE_ROUNDING',
        engineId,
        pinnedVersion: engineId === 'policyengine-us' ? '2.273.0' : '3.8.2/cd2026120313',
        statutoryAuthority: 'Form 1040 (2025) Lines 11, 13a, 15 per-line whole-dollar rounding',
        description:
          'Exact BigInt rational unrounded AGI -> QBI -> TI chain crosses a $0.50 integer boundary relative to IRS per-line whole-dollar subtraction',
        upstreamIssueRef: 'taxir/explainable-deltas#sch-se-qbi-ti-rounding',
        expectedDeltaDollars: tiRoundingDelta,
      };
    }
  }

  // 3. Verified upstream provision gaps (empirically source-confirmed against pinned versions!)
  if (
    engineId === 'policyengine-us' &&
    (computed.forms.form6251?.privateActivityBondInterestDollars ?? 0) > 0
  ) {
    // Verified in policyengine_us==2.273.0 `amt_income_before_separate_addition.py`:
    // PolicyEngine-US has no IRC § 57(a)(5) Form 1099-INT Box 9 Private Activity Bond AMT preference input.
    // Re-evaluate counterfactual with Box 9 PAB = $0 via live TaxIR Form 6251 engine:
    const counterfactualInput: TaxIRReturnInput = {
      ...input,
      income: {
        ...input.income,
        interest1099: input.income.interest1099.map((item) => ({
          ...item,
          box9SpecifiedPrivateActivityBondInterestCents: cents(0),
        })),
      },
    };
    const withoutPab = calculateReturn(counterfactualInput);
    const pabAmtDelta = wholeDollars(
      (computed.forms.form6251?.amtTaxLine11Dollars ?? 0) -
        (withoutPab.forms.form6251?.amtTaxLine11Dollars ?? 0)
    );
    if (pabAmtDelta !== 0) {
      gaps.totalTax = {
        id: 'PE-US-2.273.0-IRC57A5-PAB',
        category: 'REGISTERED_UPSTREAM_GAP',
        engineId: 'policyengine-us',
        pinnedVersion: '2.273.0',
        statutoryAuthority: 'IRC § 57(a)(5); Form 6251 (2025) Line 2g',
        description:
          'policyengine-us==2.273.0 does not model Form 1099-INT Box 9 private activity bond AMT preference inside amt_income_before_separate_addition',
        upstreamIssueRef: 'policyengine-us==2.273.0:amt_income_before_separate_addition.py',
        expectedDeltaDollars: pabAmtDelta,
      };
    }
  }

  if (engineId === 'policyengine-taxsim') {
    // Verified empirically on NBER TAXSIM-35 cd2026120313:
    // (a) MFS (`mstat=6`) applies Single $200,000 threshold to `addmed` instead of statutory MFS $125,000 (IRC § 3101(b)(2)).
    if (input.header.filingStatus === 'MFS' && computed.forms.form8959?.isAttached) {
      const wagesPlusSe =
        computed.forms.form8959.w2MedicareWagesDollars +
        computed.forms.form8959.netSeEarningsDollars;
      const statutoryMfsAddMed = computed.forms.form8959.totalAdditionalMedicareTaxLine18Dollars;
      const taxsimSingleThreshAddMed = Math.round(Math.max(0, wagesPlusSe - 200_000) * 0.009);
      const addMedDelta = wholeDollars(statutoryMfsAddMed - taxsimSingleThreshAddMed);
      if (addMedDelta !== 0) {
        gaps.totalTax = {
          id: 'TAXSIM35-CD2026120313-MFS-ADDMED-THRESH',
          category: 'REGISTERED_UPSTREAM_GAP',
          engineId: 'policyengine-taxsim',
          pinnedVersion: '3.8.2/cd2026120313',
          statutoryAuthority: 'IRC § 3101(b)(2); Form 8959 (2025) Line 5 ($125,000 MFS threshold)',
          description:
            'NBER TAXSIM-35 cd2026120313 applies the $200,000 Single threshold instead of the statutory $125,000 MFS threshold to Form 8959 addmed when mstat=6',
          upstreamIssueRef: 'nber-taxsim35:cd2026120313#mstat6-addmed-threshold',
          expectedDeltaDollars: addMedDelta,
        };
      }
    }

    // (b) NBER TAXSIM-35 cd2026120313 smooths the IRC § 24(b)(1) CTC phaseout ($50 per $1,000
    //     "or fraction thereof") into a continuous 5% slope rather than ceiling-rounding each $1,000 step.
    if (computed.forms.schedule8812?.isAttached && computed.forms.schedule8812.phaseoutReductionDollars > 0) {
      const ctcThreshold = ruleset.childTaxCredit.phaseoutThresholdByStatus[input.header.filingStatus].value;
      const excessMagi = Math.max(0, f1040.line11AdjustedGrossIncome - ctcThreshold);
      if (excessMagi > 0 && excessMagi % 1_000 !== 0) {
        const statutoryReduction = Math.ceil(excessMagi / 1_000) * 50;
        const taxsimContinuousReduction = Math.round(excessMagi * 0.05);
        const phaseoutStepDelta = wholeDollars(statutoryReduction - taxsimContinuousReduction);
        if (phaseoutStepDelta !== 0) {
          gaps.totalTax = {
            id: 'TAXSIM35-CD2026120313-CTC-CEILING-STEP',
            category: 'REGISTERED_UPSTREAM_GAP',
            engineId: 'policyengine-taxsim',
            pinnedVersion: '3.8.2/cd2026120313',
            statutoryAuthority: 'IRC § 24(b)(1); Schedule 8812 (2025) Line 11 ($50 per $1,000 or fraction thereof)',
            description:
              'NBER TAXSIM-35 cd2026120313 applies continuous 5% CTC phaseout rather than statutory IRC § 24(b)(1) $1,000 ceiling increments',
            upstreamIssueRef: 'nber-taxsim35:cd2026120313#ctc-continuous-phaseout',
            expectedDeltaDollars: phaseoutStepDelta,
          };
        }
      }
    }
  }

  return gaps;
}

describe('TY 2025 Python Oracle Adapter (offline unit & schema verification)', () => {
  it('resolves Python executable precedence strictly without auto-discovering external venvs', () => {
    expect(resolveOraclePythonBin({}, {})).toBe('python3');
    expect(resolveOraclePythonBin({}, { TAXIR_ORACLE_PYTHON: '/custom/venv/bin/python' })).toBe(
      '/custom/venv/bin/python'
    );
    expect(
      resolveOraclePythonBin(
        { pythonBin: '/explicit/python3.12' },
        { TAXIR_ORACLE_PYTHON: '/custom/venv/bin/python' }
      )
    ).toBe('/explicit/python3.12');
    expect(resolveOraclePythonBin({ pythonBin: '   ' }, { TAXIR_ORACLE_PYTHON: '' })).toBe(
      'python3'
    );

    expect(isOracleRequired({})).toBe(false);
    expect(isOracleRequired({ TAXIR_REQUIRE_ORACLES: '0' })).toBe(false);
    expect(isOracleRequired({ TAXIR_REQUIRE_ORACLES: '1' })).toBe(true);
    expect(isOracleRequired({ TAXIR_REQUIRE_ORACLES: 'true' })).toBe(true);
    expect(isOracleRequired({ TAXIR_REQUIRE_ORACLES: 'YES' })).toBe(true);
    expect(DEFAULT_ORACLE_RUNNER_SCRIPT.endsWith('scripts/oracle-runner.py')).toBe(true);
  });

  it('builds hygiene-pinned PolicyEngine-US situations and TAXSIM-35 rows across Tier 0-2', () => {
    // MFS spouseItemizes -> SEPARATE + separate_filer_itemizes + tax_unit_itemizes
    const ty20 = TY2025_ORACLE_CORPUS.find((c) => c.id === 'TY25-20')!;
    const sit20 = buildPolicyEngineSituation(ty20.input) as Record<string, Record<string, Record<string, unknown>>>;
    expect(sit20.tax_units!.tax_unit!.filing_status).toEqual({ '2025': 'SEPARATE' });
    expect(sit20.tax_units!.tax_unit!.separate_filer_itemizes).toEqual({ '2025': true });
    expect(sit20.tax_units!.tax_unit!.tax_unit_itemizes).toEqual({ '2025': true });
    expect(sit20.tax_units!.tax_unit!.state_and_local_sales_or_income_tax).toEqual({ '2025': 0 });
    expect(sit20.tax_units!.tax_unit!.takes_up_aca_if_eligible).toEqual({ '2025': false });
    expect(sit20.tax_units!.tax_unit!.eitc_eligible).toEqual({ '2025': false });

    // MFJ with 3 dependents -> JOINT + mu_couple + 3 singleton dependent marital_units
    const ty21 = TY2025_ORACLE_CORPUS.find((c) => c.id === 'TY25-21')!;
    const sit21 = buildPolicyEngineSituation(ty21.input) as Record<string, Record<string, unknown>>;
    expect(Object.keys(sit21.marital_units!)).toEqual(['mu_couple', 'mu_dep_0', 'mu_dep_1', 'mu_dep_2']);
    const row21 = buildTaxsimRow(ty21.input, 21);
    expect(row21).toMatchObject({
      taxsimid: 21,
      year: 2025,
      state: 0,
      idtl: 2,
      mstat: 2,
      depx: 3,
      age1: 10,
      age2: 10,
      age3: 17,
      pwages: 100_000,
      swages: 50_000,
    });

    // Qualified vs non-qualified dividends in TAXSIM-35
    const ty09 = TY2025_ORACLE_CORPUS.find((c) => c.id === 'TY25-09')!;
    const row09 = buildTaxsimRow(ty09.input, 9);
    expect(row09.dividends).toBe(10_000);
    expect(row09.intrec).toBe(2_000);
    expect(row09.ltcg).toBe(15_000);

    // MFS mstat=6, HOH mstat=1 + depx=1
    const ty06 = TY2025_ORACLE_CORPUS.find((c) => c.id === 'TY25-06')!;
    expect(buildTaxsimRow(ty06.input).mstat).toBe(6);
    const ty07 = TY2025_ORACLE_CORPUS.find((c) => c.id === 'TY25-07')!;
    expect(buildTaxsimRow(ty07.input)).toMatchObject({ mstat: 1, depx: 1, age1: 10 });

    // QSS -> SURVIVING_SPOUSE + is_surviving_spouse
    const ty08 = TY2025_ORACLE_CORPUS.find((c) => c.id === 'TY25-08')!;
    const sit08 = buildPolicyEngineSituation(ty08.input) as Record<string, Record<string, Record<string, unknown>>>;
    expect(sit08.tax_units!.tax_unit!.filing_status).toEqual({ '2025': 'SURVIVING_SPOUSE' });
    expect(sit08.people!.taxpayer!.is_surviving_spouse).toEqual({ '2025': true });

    // HSA -> health_savings_account_ald
    const ty28 = TY2025_ORACLE_CORPUS.find((c) => c.id === 'TY25-28')!;
    const sit28 = buildPolicyEngineSituation(ty28.input) as Record<string, Record<string, Record<string, unknown>>>;
    expect(sit28.tax_units!.tax_unit!.health_savings_account_ald).toEqual({ '2025': 5_300 });
  });

  it('throws OracleUnavailableError cleanly when invoking a missing Python interpreter', async () => {
    const peMissing = createPolicyEngineUsDriver({ pythonBin: '/nonexistent/taxir-python-missing' });
    const tsMissing = createPolicyEngineTaxsimDriver({ pythonBin: '/nonexistent/taxir-python-missing' });

    const peAvail = await peMissing.checkAvailability();
    const tsAvail = await tsMissing.checkAvailability();
    expect(peAvail.available).toBe(false);
    expect(tsAvail.available).toBe(false);
    expect(peAvail.reason).toContain('not found');
    expect(tsAvail.reason).toContain('not found');

    await expect(peMissing.evaluateReturn(TY2025_ORACLE_CORPUS[0]!.input)).rejects.toThrow(
      OracleUnavailableError
    );
    await expect(tsMissing.evaluateReturn(TY2025_ORACLE_CORPUS[0]!.input)).rejects.toThrow(
      OracleUnavailableError
    );
  });

  it('validates all 32 TY 2025 differential corpus cases (zero-PII, schema-valid, zero hard blocks)', () => {
    expect(TY2025_ORACLE_CORPUS).toHaveLength(32);
    const dualCount = TY2025_ORACLE_CORPUS.filter((c) => c.taxsimEligible).length;
    expect(dualCount).toBe(25);

    for (const item of TY2025_ORACLE_CORPUS) {
      expect(() => assertNoForbiddenIdentityKeys(item.input)).not.toThrow();
      const computed = calculateReturn(item.input);
      const lint = lintReturn(item.input, computed);
      expect(lint.hardBlocked, `${item.id} unexpectedly hard-blocked`).toBe(false);
      expect(lint.passed, `${item.id} failed lint: ${JSON.stringify(lint.diagnostics)}`).toBe(true);
    }
  });
});

describe('TY 2025 Live External Python Oracles (PolicyEngine-US & NBER TAXSIM-35)', () => {
  it(
    'reconciles all 32 TY 2025 corpus cases + Stratum 1 TY 2025 returns against PolicyEngine-US with $0 unexplained deltas',
    async () => {
      const driver = createPolicyEngineUsDriver({ timeoutMs: 180_000 });
      const avail = await driver.checkAvailability();

      if (!avail.available) {
        if (isOracleRequired()) {
          throw new Error(
            `TAXIR_REQUIRE_ORACLES=1 set, but policyengine-us is unavailable ` +
              `(pythonBin="${resolveOraclePythonBin()}", reason="${avail.reason ?? 'unknown'}"). ` +
              `Provision via: uv venv /home/antigravity/.venv-taxir-oracles --python 3.12 && ` +
              `uv pip install --python /home/antigravity/.venv-taxir-oracles/bin/python --only-binary :all: -r requirements-oracles.txt`
          );
        }
        return; // Clean offline skip when TAXIR_REQUIRE_ORACLES is unset
      }

      const allCases: DifferentialBatchCaseInput[] = [
        ...TY2025_ORACLE_CORPUS.map((c) => {
          const computed = calculateReturn(c.input);
          return {
            id: c.id,
            input: c.input,
            computed,
            registeredGaps: buildVerifiedGapsForCase({
              engineId: 'policyengine-us',
              input: c.input,
              computed,
            }),
          };
        }),
        ...STRATUM_1_TY2025_PAIRED_RETURNS.map((c) => {
          const computed = calculateReturn(c.input);
          return {
            id: c.id,
            input: c.input,
            computed,
            registeredGaps: buildVerifiedGapsForCase({
              engineId: 'policyengine-us',
              input: c.input,
              computed,
            }),
          };
        }),
      ];

      const batch = await runDifferentialOracleBatchComparison({
        cases: allCases,
        driver,
      });

      expect(batch.skipped).toBe(false);
      expect(allCases.length).toBeGreaterThanOrEqual(38);
      expect(batch.results).toHaveLength(allCases.length);

      const failures: string[] = [];
      for (let i = 0; i < batch.results.length; i += 1) {
        const res = batch.results[i]!;
        const c = allCases[i]!;
        expect(res.skipped, `${res.id} should not skip on TY 2025`).toBe(false);
        expect(res.oracleOutput).toBeDefined();
        const out = res.oracleOutput!;
        // Verify zero EITC leakage across the entire corpus
        expect(Number(out.rawMetadata?.eitcRaw ?? 0), `${res.id} leaked EITC`).toBe(0);

        for (const rec of res.reconciliations) {
          if (!rec.reconciled) {
            failures.push(
              `[PE-US ${res.id}] ${rec.reason} | rawMeta=${JSON.stringify(out.rawMetadata)}`
            );
          }
        }

        // Granular component parity assertions (QBI, NIIT, Form 8959, Form 6251 AMT, CTC/ACTC)
        const f = c.computed.forms;
        expect(out.qbiDeductionDollars, `[PE-US ${res.id}] QBI`).toBe(
          f.form8995?.qbiDeductionDollars ?? 0
        );
        expect(out.niitDollars, `[PE-US ${res.id}] NIIT`).toBe(
          f.form8960?.netInvestmentIncomeTaxLine17Dollars ?? 0
        );
        expect(out.additionalMedicareTaxDollars, `[PE-US ${res.id}] Form 8959`).toBe(
          f.form8959?.totalAdditionalMedicareTaxLine18Dollars ?? 0
        );
        if ((f.form6251?.privateActivityBondInterestDollars ?? 0) === 0) {
          const regRec = res.reconciliations[3]!;
          const ftc = f.f1040.line20Schedule3NonrefundableCredits ?? 0;
          const amtMidpointDelta =
            f.form6251 !== undefined && regRec.category === 'IRC_SEC_3_TAX_TABLE_MIDPOINT'
              ? Math.max(0, f.form6251.tentativeMinimumTaxDollars - Math.max(0, f.f1040.line16Tax - ftc)) -
                Math.max(
                  0,
                  f.form6251.tentativeMinimumTaxDollars -
                    Math.max(0, f.f1040.line16Tax - regRec.explainableDeltaDollars - ftc)
                )
              : 0;
          expect(out.amtDollars, `[PE-US ${res.id}] Form 6251 AMT`).toBe(
            (f.form6251?.amtTaxLine11Dollars ?? 0) - amtMidpointDelta
          );
        }
      }

      expect(failures, failures.join('\n')).toEqual([]);
      expect(batch.allReconciled).toBe(true);

      // Negative sensitivity check: perturbing a live oracle output by +$1 MUST fail assertOracleReconciled!
      const ty03Res = batch.results.find((r) => r.id === 'TY25-03')!;
      const ty03Computed = allCases.find((c) => c.id === 'TY25-03')!.computed;
      const perturbed = reconcileOracleDelta({
        lineId: 'regularTax',
        actualDollars: ty03Computed.forms.f1040.line16Tax,
        oracleDollars: wholeDollars(ty03Res.oracleOutput!.regularTaxDollars + 1),
        taxableIncomeDollars: ty03Computed.forms.f1040.line15TaxableIncome,
        filingStatus: 'SINGLE',
        ruleset: getRuleset(2025),
      });
      expect(perturbed.reconciled).toBe(false);
      expect(perturbed.unexplainedDeltaDollars).toBe(-1);
      expect(() => assertOracleReconciled(perturbed, 'PE-US sensitivity +$1')).toThrow(
        /unexplained delta/
      );
    },
    180_000
  );

  it(
    'reconciles all 25 mutually expressible TY 2025 corpus cases + non-blind Stratum 1 TY 2025 returns against NBER TAXSIM-35 with $0 unexplained deltas',
    async () => {
      const driver = createPolicyEngineTaxsimDriver({ timeoutMs: 90_000 });
      const avail = await driver.checkAvailability();

      if (!avail.available) {
        if (isOracleRequired()) {
          throw new Error(
            `TAXIR_REQUIRE_ORACLES=1 set, but policyengine-taxsim (NBER TAXSIM-35) is unavailable ` +
              `(pythonBin="${resolveOraclePythonBin()}", reason="${avail.reason ?? 'unknown'}").`
          );
        }
        return; // Clean offline skip when TAXIR_REQUIRE_ORACLES is unset
      }

      expect(avail.taxsimBinaryBuild).toBeTruthy();

      const eligibleCorpus = TY2025_ORACLE_CORPUS.filter((c) => c.taxsimEligible);
      // Exclude S1-2025-03 from TAXSIM-35 (TAXSIM-35 has no `isBlind` input column for the $1,600 blind add-on)
      const eligibleStratum1 = STRATUM_1_TY2025_PAIRED_RETURNS.filter(
        (c) => !c.input.header.isBlind && !c.input.header.spouseIsBlind
      );

      const allCases: DifferentialBatchCaseInput[] = [
        ...eligibleCorpus.map((c) => {
          const computed = calculateReturn(c.input);
          return {
            id: c.id,
            input: c.input,
            computed,
            registeredGaps: buildVerifiedGapsForCase({
              engineId: 'policyengine-taxsim',
              input: c.input,
              computed,
            }),
          };
        }),
        ...eligibleStratum1.map((c) => {
          const computed = calculateReturn(c.input);
          return {
            id: c.id,
            input: c.input,
            computed,
            registeredGaps: buildVerifiedGapsForCase({
              engineId: 'policyengine-taxsim',
              input: c.input,
              computed,
            }),
          };
        }),
      ];

      const batch = await runDifferentialOracleBatchComparison({
        cases: allCases,
        driver,
      });

      expect(batch.skipped).toBe(false);
      expect(allCases.length).toBeGreaterThanOrEqual(30);
      expect(batch.results).toHaveLength(allCases.length);

      const failures: string[] = [];
      for (let i = 0; i < batch.results.length; i += 1) {
        const res = batch.results[i]!;
        const c = allCases[i]!;
        expect(res.skipped, `${res.id} should not skip on TY 2025`).toBe(false);
        expect(res.oracleOutput).toBeDefined();
        const out = res.oracleOutput!;
        expect(Number(out.rawMetadata?.v25Raw ?? 0), `${res.id} leaked TAXSIM EITC`).toBe(0);

        for (const rec of res.reconciliations) {
          if (!rec.reconciled) {
            failures.push(
              `[TAXSIM-35 ${res.id}] ${rec.reason} | rawMeta=${JSON.stringify(out.rawMetadata)}`
            );
          }
        }

        // Granular component parity assertions (QBI, NIIT, Form 6251 AMT, Form 8959)
        const f = c.computed.forms;
        expect(out.qbiDeductionDollars, `[TAXSIM-35 ${res.id}] QBI`).toBe(
          f.form8995?.qbiDeductionDollars ?? 0
        );
        expect(out.niitDollars, `[TAXSIM-35 ${res.id}] NIIT`).toBe(
          f.form8960?.netInvestmentIncomeTaxLine17Dollars ?? 0
        );
        const regRec = res.reconciliations[3]!;
        const ftc = f.f1040.line20Schedule3NonrefundableCredits ?? 0;
        const amtMidpointDelta =
          f.form6251 !== undefined && regRec.category === 'IRC_SEC_3_TAX_TABLE_MIDPOINT'
            ? Math.max(0, f.form6251.tentativeMinimumTaxDollars - Math.max(0, f.f1040.line16Tax - ftc)) -
              Math.max(
                0,
                f.form6251.tentativeMinimumTaxDollars -
                  Math.max(0, f.f1040.line16Tax - regRec.explainableDeltaDollars - ftc)
              )
            : 0;
        expect(out.amtDollars, `[TAXSIM-35 ${res.id}] Form 6251 AMT`).toBe(
          (f.form6251?.amtTaxLine11Dollars ?? 0) - amtMidpointDelta
        );
        if (c.input.header.filingStatus !== 'MFS') {
          expect(out.additionalMedicareTaxDollars, `[TAXSIM-35 ${res.id}] Form 8959`).toBe(
            f.form8959?.totalAdditionalMedicareTaxLine18Dollars ?? 0
          );
        }
      }

      expect(failures, failures.join('\n')).toEqual([]);
      expect(batch.allReconciled).toBe(true);

      // Negative sensitivity check on live TAXSIM-35 output (+$1 perturbation MUST fail!)
      const ty03Res = batch.results.find((r) => r.id === 'TY25-03')!;
      const ty03Computed = allCases.find((c) => c.id === 'TY25-03')!.computed;
      const perturbed = reconcileOracleDelta({
        lineId: 'totalTax',
        actualDollars: ty03Computed.forms.f1040.line24TotalTax,
        oracleDollars: wholeDollars(ty03Res.oracleOutput!.totalTaxDollars + 1),
        taxableIncomeDollars: ty03Computed.forms.f1040.line15TaxableIncome,
        filingStatus: 'SINGLE',
        ruleset: getRuleset(2025),
      });
      expect(perturbed.reconciled).toBe(false);
      expect(perturbed.unexplainedDeltaDollars).toBe(-1);
      expect(() => assertOracleReconciled(perturbed, 'TAXSIM-35 sensitivity +$1')).toThrow(
        /unexplained delta/
      );
    },
    90_000
  );

  it(
    'reconciles mutually expressible Track A TY 2025 IRS Pub & Direct File examples against PolicyEngine-US (9) and NBER TAXSIM-35 (6) with $0 unexplained deltas',
    async () => {
      const peDriver = createPolicyEngineUsDriver({ timeoutMs: 120_000 });
      const tsDriver = createPolicyEngineTaxsimDriver({ timeoutMs: 60_000 });
      const [peAvail, tsAvail] = await Promise.all([
        peDriver.checkAvailability(),
        tsDriver.checkAvailability(),
      ]);

      if (!peAvail.available || !tsAvail.available) {
        if (isOracleRequired()) {
          throw new Error(
            `TAXIR_REQUIRE_ORACLES=1 set, but Track A Python oracles are unavailable ` +
              `(pe=${peAvail.available}:${peAvail.reason ?? 'ok'}, ts=${tsAvail.available}:${tsAvail.reason ?? 'ok'}).`
          );
        }
        return; // Clean offline skip when TAXIR_REQUIRE_ORACLES is unset
      }

      // TY25-I6251-01 is excluded because neither PE-US nor TAXSIM-35 exposes a generic ISO
      // `otherAmtAdjustmentsCents` input column. All other 9 cases match PE-US with $0 unexplained deltas.
      const peTrackAIds = [
        'TY25-DF-TAXTABLE-01A',
        'TY25-DF-TAXTABLE-01B',
        'TY25-DF-TAXTABLE-01C',
        'TY25-DF-STDDED-01A',
        'TY25-DF-STDDED-01B',
        'TY25-DF-CTC-01',
        'TY25-I8959-01',
        'TY25-PUB-969-02',
        'TY25-PUB-527-01',
      ] as const;

      // TAXSIM-35 schema exclusions match the main corpus:
      // - TY25-DF-STDDED-01B: MFS spouseItemizes
      // - TY25-PUB-969-02: Form 8889 HSA
      // - TY25-I8959-01: SSTB / W-2 wage-capped QBI (no `w2_wages_from_qualified_business` or SSTB column)
      const tsTrackAIds = [
        'TY25-DF-TAXTABLE-01A',
        'TY25-DF-TAXTABLE-01B',
        'TY25-DF-TAXTABLE-01C',
        'TY25-DF-STDDED-01A',
        'TY25-DF-CTC-01',
        'TY25-PUB-527-01',
      ] as const;

      const lookupCase = (id: string) => {
        const found = TY2025_IRS_PUB_EXAMPLES.find((c) => c.id === id);
        if (!found) {
          throw new Error(`Missing Track A case "${id}" in TY2025_IRS_PUB_EXAMPLES`);
        }
        return found;
      };

      const peCases: DifferentialBatchCaseInput[] = peTrackAIds.map((id) => {
        const c = lookupCase(id);
        const computed = calculateReturn(c.input);
        return {
          id,
          input: c.input,
          computed,
          registeredGaps: buildVerifiedGapsForCase({
            engineId: 'policyengine-us',
            input: c.input,
            computed,
          }),
        };
      });

      const tsCases: DifferentialBatchCaseInput[] = tsTrackAIds.map((id) => {
        const c = lookupCase(id);
        const computed = calculateReturn(c.input);
        return {
          id,
          input: c.input,
          computed,
          registeredGaps: buildVerifiedGapsForCase({
            engineId: 'policyengine-taxsim',
            input: c.input,
            computed,
          }),
        };
      });

      const peBatch = await runDifferentialOracleBatchComparison({ cases: peCases, driver: peDriver });
      expect(peBatch.skipped).toBe(false);
      expect(peBatch.results).toHaveLength(peTrackAIds.length);
      const peFailures = peBatch.results.flatMap((res) =>
        res.reconciliations.filter((rec) => !rec.reconciled).map((rec) => `[PE-US ${res.id}] ${rec.reason}`)
      );
      expect(peFailures, peFailures.join('\n')).toEqual([]);
      expect(peBatch.allReconciled).toBe(true);

      const tsBatch = await runDifferentialOracleBatchComparison({ cases: tsCases, driver: tsDriver });
      expect(tsBatch.skipped).toBe(false);
      expect(tsBatch.results).toHaveLength(tsTrackAIds.length);
      const tsFailures = tsBatch.results.flatMap((res) =>
        res.reconciliations.filter((rec) => !rec.reconciled).map((rec) => `[TAXSIM-35 ${res.id}] ${rec.reason}`)
      );
      expect(tsFailures, tsFailures.join('\n')).toEqual([]);
      expect(tsBatch.allReconciled).toBe(true);
    },
    180_000
  );
});
