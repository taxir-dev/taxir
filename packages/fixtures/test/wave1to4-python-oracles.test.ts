import { describe, expect, it } from 'vitest';
import { calculateReturn } from '@taxir/calc';
import {
  bizRef,
  careProviderRef,
  cents,
  depRef,
  employerRef,
  f1095aRef,
  f1098eRef,
  f1098tRef,
  f1099gRef,
  f1099rRef,
  getRuleset,
  payerRef,
  SCHEMA_VERSION,
  schoolRef,
  ssa1099Ref,
  TaxIRReturnInputSchema,
  vehicleRef,
  w2Ref,
  wholeDollars,
  type ComputedFederalReturn,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import {
  eicTableMidpointDelta,
  qdcgtwMidpointDelta,
  taxTableMidpointDelta,
} from '../src/oracles/explainable-deltas.js';
import {
  buildPolicyEngineSituation,
  buildTaxsimRow,
  createPolicyEngineTaxsimDriver,
  createPolicyEngineUsDriver,
  isOracleRequired,
  resolveOraclePythonBin,
  type OracleEvaluationOutput,
} from '../src/oracles/open-oracle-adapter.js';

type TaxYearChoice = 2025 | 2026;

interface WaveOracleCase {
  readonly id: string;
  readonly wave: 'W1_SSA' | 'W2_SCH1A' | 'W3_SCH1_8880_EIC' | 'W4_2441_8863_8962' | 'COMBO';
  readonly description: string;
  readonly input: TaxIRReturnInput;
  readonly taxsimEligible?: boolean;
  readonly peGroup: 'DEFAULT' | 'EITC' | 'ACA';
  readonly checkLines: readonly OracleLineCheckKey[];
}

type OracleLineCheckKey =
  | 'agi'
  | 'ssTaxable'
  | 'sch1A'
  | 'line14Ded'
  | 'taxableIncome'
  | 'regularTax'
  | 'saversCredit'
  | 'cdcc'
  | 'eduNonref'
  | 'aotcRef'
  | 'eitc'
  | 'acaPtc'
  | 'totalTax';

function parseInput(raw: TaxIRReturnInputRaw): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    ...raw,
  });
}

function makeW2(params: {
  id: string;
  emp: string;
  owner?: 'TAXPAYER' | 'SPOUSE';
  wagesDollars: number;
  box10DcapDollars?: number;
  box12?: readonly { code: string; amountDollars: number }[];
  retirementPlanInd?: boolean;
  year?: TaxYearChoice;
}) {
  const wagesCents = Math.round(params.wagesDollars * 100);
  const oasdiCapCents = (params.year ?? 2025) === 2026 ? 18_450_000 : 17_610_000;
  const ssWagesCents = Math.min(wagesCents, oasdiCapCents);
  const ssTaxCents = Math.round(ssWagesCents * 0.062);
  const medTaxCents = Math.round(wagesCents * 0.0145);
  return {
    w2_ref: w2Ref(params.id),
    employer_ref: employerRef(params.emp),
    owner: params.owner ?? ('TAXPAYER' as const),
    box1WagesCents: cents(wagesCents),
    box2FedTaxWithheldCents: cents(Math.round(wagesCents * 0.12)),
    box3SsWagesCents: cents(ssWagesCents),
    box4SsTaxWithheldCents: cents(ssTaxCents),
    box5MedicareWagesCents: cents(wagesCents),
    box6MedicareTaxWithheldCents: cents(medTaxCents),
    ...(params.box10DcapDollars !== undefined
      ? { box10DependentCareBenefitsCents: cents(Math.round(params.box10DcapDollars * 100)) }
      : {}),
    ...(params.retirementPlanInd !== undefined
      ? { retirementPlanInd: params.retirementPlanInd }
      : {}),
    ...(params.box12 !== undefined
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

const WAVE1_TO_4_CASES: readonly WaveOracleCase[] = [
  // --- Wave 1: Social Security (Lines 6a / 6b) ---
  {
    id: 'W1-SSA-SINGLE-0PCT-2025',
    wave: 'W1_SSA',
    description: 'Single 65+, $18k SSA + $5k wages -> 0% taxable SS',
    peGroup: 'DEFAULT',
    taxsimEligible: true,
    checkLines: ['ssTaxable', 'agi', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [makeW2({ id: 'w1_a', emp: 'emp_a', wagesDollars: 5_000 })],
        ssa1099: [{ ssa1099_ref: ssa1099Ref('ssa_1'), box5NetBenefitsCents: cents(1_800_000) }],
      },
    }),
  },
  {
    id: 'W1-SSA-SINGLE-50PCT-2025',
    wave: 'W1_SSA',
    description: 'Single 65+, $20k SSA + $20k wages -> 50% tier ($2,500)',
    peGroup: 'DEFAULT',
    taxsimEligible: true,
    checkLines: ['ssTaxable', 'agi', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [makeW2({ id: 'w1_b', emp: 'emp_b', wagesDollars: 20_000 })],
        ssa1099: [{ ssa1099_ref: ssa1099Ref('ssa_2'), box5NetBenefitsCents: cents(2_000_000) }],
      },
    }),
  },
  {
    id: 'W1-SSA-SINGLE-85PCT-2025',
    wave: 'W1_SSA',
    description: 'Single 65+, $30k SSA + $45k wages -> 85% tier ($25,500)',
    peGroup: 'DEFAULT',
    taxsimEligible: true,
    checkLines: ['ssTaxable', 'agi', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [makeW2({ id: 'w1_c', emp: 'emp_c', wagesDollars: 45_000 })],
        ssa1099: [{ ssa1099_ref: ssa1099Ref('ssa_3'), box5NetBenefitsCents: cents(3_000_000) }],
      },
    }),
  },
  {
    id: 'W1-SSA-SINGLE-MUNI-2025',
    wave: 'W1_SSA',
    description: 'Single 65+, $24k SSA + $18k wages + $12k muni interest add-back',
    peGroup: 'DEFAULT',
    taxsimEligible: false,
    checkLines: ['ssTaxable', 'agi', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [makeW2({ id: 'w1_d', emp: 'emp_d', wagesDollars: 18_000 })],
        interest1099: [
          { payer_ref: payerRef('int_muni'), box1InterestIncomeCents: cents(0), box8TaxExemptInterestCents: cents(1_200_000) },
        ],
        ssa1099: [{ ssa1099_ref: ssa1099Ref('ssa_4'), box5NetBenefitsCents: cents(2_400_000) }],
      },
    }),
  },
  {
    id: 'W1-SSA-MFJ-SENIOR-2026',
    wave: 'W1_SSA',
    description: 'TY 2026 MFJ both 65+, $48k SSA + $40k wages + Sch 1-A Part V Senior Deduction',
    peGroup: 'DEFAULT',
    taxsimEligible: false,
    checkLines: ['ssTaxable', 'agi', 'sch1A', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '65_or_older', spouseAgeBand: '65_or_older' },
      income: {
        w2: [makeW2({ id: 'w1_e', emp: 'emp_e', wagesDollars: 40_000, year: 2026 })],
        ssa1099: [
          { ssa1099_ref: ssa1099Ref('ssa_5a'), owner: 'TAXPAYER', box5NetBenefitsCents: cents(2_800_000) },
          { ssa1099_ref: ssa1099Ref('ssa_5b'), owner: 'SPOUSE', box5NetBenefitsCents: cents(2_000_000) },
        ],
      },
      deductions: {
        seniorDeduction: { hasValidSsnForSeniorDeduction: true, spouseHasValidSsnForSeniorDeduction: true },
      },
    }),
  },
  {
    id: 'W1-SSA-MFS-TOGETHER-2025',
    wave: 'W1_SSA',
    description: 'TY 2025 MFS lived together, $20k SSA + $15k wages -> $0 base 85%',
    peGroup: 'DEFAULT',
    taxsimEligible: false,
    checkLines: ['ssTaxable', 'agi', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'MFS', taxpayerAgeBand: '65_or_older', mfsLivedApartAllYearInd: false },
      income: {
        w2: [makeW2({ id: 'w1_f', emp: 'emp_f', wagesDollars: 15_000 })],
        ssa1099: [{ ssa1099_ref: ssa1099Ref('ssa_6'), box5NetBenefitsCents: cents(2_000_000) }],
      },
    }),
  },

  // --- Wave 2: Schedule 1-A Parts II-IV (Tips, Overtime, Auto Loan Interest) ---
  {
    id: 'W2-SCH1A-TIPS-2025',
    wave: 'W2_SCH1A',
    description: 'TY 2025 Single $60k W-2 + $18k qualified tips (§ 224)',
    peGroup: 'DEFAULT',
    checkLines: ['agi', 'sch1A', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeW2({ id: 'w2_t1', emp: 'emp_t1', wagesDollars: 60_000, box12: [{ code: 'TP', amountDollars: 18_000 }] })],
      },
    }),
  },
  {
    id: 'W2-SCH1A-OT-SINGLE-2026',
    wave: 'W2_SCH1A',
    description: 'TY 2026 Single $155,400 W-2 + $15k OT premium -> $12,500 cap minus $500 phaseout',
    peGroup: 'DEFAULT',
    checkLines: ['agi', 'sch1A', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeW2({ id: 'w2_o1', emp: 'emp_o1', wagesDollars: 155_400, year: 2026, box12: [{ code: 'TT', amountDollars: 15_000 }] })],
      },
    }),
  },
  {
    id: 'W2-SCH1A-OT-MFJ-2026',
    wave: 'W2_SCH1A',
    description: 'TY 2026 MFJ $280k W-2 + $26k OT -> $25k MFJ cap',
    peGroup: 'DEFAULT',
    checkLines: ['agi', 'sch1A', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        w2: [
          makeW2({ id: 'w2_o2a', emp: 'emp_o2a', owner: 'TAXPAYER', wagesDollars: 150_000, year: 2026, box12: [{ code: 'TT', amountDollars: 14_000 }] }),
          makeW2({ id: 'w2_o2b', emp: 'emp_o2b', owner: 'SPOUSE', wagesDollars: 130_000, year: 2026, box12: [{ code: 'TT', amountDollars: 12_000 }] }),
        ],
      },
    }),
  },
  {
    id: 'W2-SCH1A-VLI-PHASEOUT-2026',
    wave: 'W2_SCH1A',
    description: 'TY 2026 Single $102,100 W-2 + $9k vehicle loan interest -> ceil($2.1k/1k)=3*$200=$600 phaseout',
    peGroup: 'DEFAULT',
    checkLines: ['agi', 'sch1A', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: { w2: [makeW2({ id: 'w2_v1', emp: 'emp_v1', wagesDollars: 102_100, year: 2026 })] },
      deductions: {
        schedule1A: {
          vehicleLoanInterest: [
            { vehicle_ref: vehicleRef('veh_1'), lender_ref: payerRef('len_1'), box1InterestPaidCents: cents(900_000) },
          ],
        },
      },
    }),
  },
  {
    id: 'W2-SCH1A-VLI-MFS-2026',
    wave: 'W2_SCH1A',
    description: 'TY 2026 MFS $80k W-2 + $6,500 vehicle loan interest (allowed on MFS)',
    peGroup: 'DEFAULT',
    checkLines: ['agi', 'sch1A', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
      income: { w2: [makeW2({ id: 'w2_v2', emp: 'emp_v2', wagesDollars: 80_000, year: 2026 })] },
      deductions: {
        schedule1A: {
          vehicleLoanInterest: [
            { vehicle_ref: vehicleRef('veh_2'), lender_ref: payerRef('len_2'), box1InterestPaidCents: cents(650_000) },
          ],
        },
      },
    }),
  },

  // --- Wave 3: Common Sch 1 Lines + Form 8880 + Schedule EIC ---
  {
    id: 'W3-UI-1099G-2025',
    wave: 'W3_SCH1_8880_EIC',
    description: 'TY 2025 Single $32k W-2 + $8k 1099-G unemployment',
    peGroup: 'DEFAULT',
    taxsimEligible: true,
    checkLines: ['agi', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeW2({ id: 'w3_u1', emp: 'emp_u1', wagesDollars: 32_000 })],
        form1099G: [
          { f1099g_ref: f1099gRef('g_1'), payer_ref: payerRef('st_1'), box1UnemploymentCompensationCents: cents(800_000) },
        ],
      },
    }),
  },
  {
    id: 'W3-EDUCATOR-2025',
    wave: 'W3_SCH1_8880_EIC',
    description: 'TY 2025 MFJ both educators $500 each -> capped at $300 + $300 = $600',
    peGroup: 'DEFAULT',
    checkLines: ['agi', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: { w2: [makeW2({ id: 'w3_e1', emp: 'emp_e1', wagesDollars: 90_000 })] },
      adjustments: {
        educatorExpenses: {
          taxpayerEducatorExpensesCents: cents(50_000),
          taxpayerIsEligibleEducatorInd: true,
          spouseEducatorExpensesCents: cents(50_000),
          spouseIsEligibleEducatorInd: true,
        },
      },
    }),
  },
  {
    id: 'W3-EDUCATOR-2026',
    wave: 'W3_SCH1_8880_EIC',
    description: 'TY 2026 Single educator $450 -> capped at $350',
    peGroup: 'DEFAULT',
    checkLines: ['agi', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: { w2: [makeW2({ id: 'w3_e2', emp: 'emp_e2', wagesDollars: 65_000, year: 2026 })] },
      adjustments: {
        educatorExpenses: { taxpayerEducatorExpensesCents: cents(45_000), taxpayerIsEligibleEducatorInd: true },
      },
    }),
  },
  {
    id: 'W3-SLI-PHASEOUT-2025',
    wave: 'W3_SCH1_8880_EIC',
    description: 'TY 2025 Single $92,500 W-2 + $3k student loan interest -> mid-phaseout ($1,250)',
    peGroup: 'DEFAULT',
    checkLines: ['agi', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: { w2: [makeW2({ id: 'w3_s1', emp: 'emp_s1', wagesDollars: 92_500 })] },
      adjustments: {
        studentLoanInterest1098E: [
          { f1098e_ref: f1098eRef('e_1'), lender_ref: payerRef('sl_1'), box1InterestPaidCents: cents(300_000) },
        ],
      },
    }),
  },
  {
    id: 'W3-SLI-FULL-2026',
    wave: 'W3_SCH1_8880_EIC',
    description: 'TY 2026 MFJ $160k W-2 + $2,500 student loan interest -> full $2,500',
    peGroup: 'DEFAULT',
    checkLines: ['agi', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: { w2: [makeW2({ id: 'w3_s2', emp: 'emp_s2', wagesDollars: 160_000, year: 2026 })] },
      adjustments: {
        studentLoanInterest1098E: [
          { f1098e_ref: f1098eRef('e_2'), lender_ref: payerRef('sl_2'), box1InterestPaidCents: cents(250_000) },
        ],
      },
    }),
  },
  {
    id: 'W3-IRA-UNCOVERED-2025',
    wave: 'W3_SCH1_8880_EIC',
    description: 'TY 2025 Single $120k W-2, not covered by workplace plan -> full $7,000 Trad IRA',
    peGroup: 'DEFAULT',
    checkLines: ['agi', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: { w2: [makeW2({ id: 'w3_i1', emp: 'emp_i1', wagesDollars: 120_000 })] },
      adjustments: {
        traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(700_000), coveredByWorkplacePlanInd: false }],
      },
    }),
  },
  {
    id: 'W3-IRA-COVERED-PHASEOUT-2025',
    wave: 'W3_SCH1_8880_EIC',
    description: 'TY 2025 Single $84k W-2, covered by workplace plan -> partial Trad IRA deduction',
    peGroup: 'DEFAULT',
    checkLines: ['agi', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: { w2: [makeW2({ id: 'w3_i2', emp: 'emp_i2', wagesDollars: 84_000, retirementPlanInd: true })] },
      adjustments: {
        traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(700_000), coveredByWorkplacePlanInd: true }],
      },
    }),
  },
  {
    id: 'W3-SAVERS-8880-2025',
    wave: 'W3_SCH1_8880_EIC',
    description: 'TY 2025 Single $22k W-2 + $2,000 Roth IRA -> 50% Saver\'s Credit (tax-liability capped)',
    peGroup: 'DEFAULT',
    checkLines: ['agi', 'line14Ded', 'taxableIncome', 'regularTax', 'saversCredit', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: { w2: [makeW2({ id: 'w3_sc1', emp: 'emp_sc1', wagesDollars: 22_000 })] },
      credits: {
        saversCredit8880: { taxpayerAge18OrOlderInd: true, taxpayerRothIraAndAbleContributionsCents: cents(200_000) },
      },
    }),
  },
  {
    id: 'W3-SAVERS-8880-2026',
    wave: 'W3_SCH1_8880_EIC',
    description: 'TY 2026 MFJ $60k W-2 + $2,000 401(k) deferral -> 20% Saver\'s Credit ($400)',
    peGroup: 'DEFAULT',
    checkLines: ['agi', 'line14Ded', 'taxableIncome', 'regularTax', 'saversCredit', 'totalTax'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: { w2: [makeW2({ id: 'w3_sc2', emp: 'emp_sc2', wagesDollars: 60_000, year: 2026 })] },
      credits: {
        saversCredit8880: {
          taxpayerAge18OrOlderInd: true,
          spouseAge18OrOlderInd: true,
          taxpayerElectiveDeferralsOverrideCents: cents(200_000),
        },
      },
    }),
  },
  {
    id: 'W3-EIC-0CHILD-2025',
    wave: 'W3_SCH1_8880_EIC',
    description: 'TY 2025 Single childless age 30, $12k W-2 -> EIC plateau',
    peGroup: 'EITC',
    taxsimEligible: true,
    checkLines: ['agi', 'eitc', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: { w2: [makeW2({ id: 'w3_ei0', emp: 'emp_ei0', wagesDollars: 12_000 })] },
    }),
  },
  {
    id: 'W3-EIC-2CHILD-2025',
    wave: 'W3_SCH1_8880_EIC',
    description: 'TY 2025 HOH 2 children, $28k W-2 -> EIC phaseout',
    peGroup: 'EITC',
    taxsimEligible: true,
    checkLines: ['agi', 'eitc', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'HOH', taxpayerAgeBand: '24_to_54', qualifyingChildrenCount: 2 },
      dependents: [makeChildDep('d_ei1'), makeChildDep('d_ei2')],
      income: { w2: [makeW2({ id: 'w3_ei2', emp: 'emp_ei2', wagesDollars: 28_000 })] },
    }),
  },
  {
    id: 'W3-EIC-3CHILD-2026',
    wave: 'W3_SCH1_8880_EIC',
    description: 'TY 2026 MFJ 3 children, $24k W-2 -> max TY 2026 EIC plateau',
    peGroup: 'EITC',
    taxsimEligible: false,
    checkLines: ['agi', 'eitc', 'totalTax'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54', qualifyingChildrenCount: 3 },
      dependents: [makeChildDep('d_ei3a'), makeChildDep('d_ei3b'), makeChildDep('d_ei3c')],
      income: { w2: [makeW2({ id: 'w3_ei3', emp: 'emp_ei3', wagesDollars: 24_000, year: 2026 })] },
    }),
  },

  // --- Wave 4: Form 2441 (CDCC), Form 8863 (AOTC/LLC), Form 8962 (ACA PTC) ---
  {
    id: 'W4-2441-CDCC-2025',
    wave: 'W4_2441_8863_8962',
    description: 'TY 2025 MFJ 2 children, $70k W-2 + $6k childcare -> 20% = $1,200 CDCC',
    peGroup: 'DEFAULT',
    taxsimEligible: true,
    checkLines: ['agi', 'regularTax', 'cdcc', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54', qualifyingChildrenCount: 2 },
      dependents: [makeChildDep('d_cc1'), makeChildDep('d_cc2')],
      income: {
        w2: [
          makeW2({ id: 'w4_c1a', emp: 'emp_c1a', owner: 'TAXPAYER', wagesDollars: 45_000 }),
          makeW2({ id: 'w4_c1b', emp: 'emp_c1b', owner: 'SPOUSE', wagesDollars: 25_000 }),
        ],
      },
      credits: {
        childCare2441: {
          providers: [{ care_provider_ref: careProviderRef('cp_1'), amountPaidCents: cents(600_000) }],
          qualifyingPersons: [
            { dep_ref: depRef('d_cc1'), expensesPaidCents: cents(300_000) },
            { dep_ref: depRef('d_cc2'), expensesPaidCents: cents(300_000) },
          ],
        },
      },
    }),
  },
  {
    id: 'W4-2441-CDCC-2026-OBBBA',
    wave: 'W4_2441_8863_8962',
    description: 'TY 2026 MFJ 2 children, $70k W-2 + $6k childcare -> OBBBA 35% = $2,100 CDCC (vs 20% TY25)',
    peGroup: 'DEFAULT',
    taxsimEligible: false,
    checkLines: ['agi', 'regularTax', 'cdcc', 'totalTax'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54', qualifyingChildrenCount: 2 },
      dependents: [makeChildDep('d_cc3'), makeChildDep('d_cc4')],
      income: {
        w2: [
          makeW2({ id: 'w4_c2a', emp: 'emp_c2a', owner: 'TAXPAYER', wagesDollars: 45_000, year: 2026 }),
          makeW2({ id: 'w4_c2b', emp: 'emp_c2b', owner: 'SPOUSE', wagesDollars: 25_000, year: 2026 }),
        ],
      },
      credits: {
        childCare2441: {
          providers: [{ care_provider_ref: careProviderRef('cp_2'), amountPaidCents: cents(600_000) }],
          qualifyingPersons: [
            { dep_ref: depRef('d_cc3'), expensesPaidCents: cents(300_000) },
            { dep_ref: depRef('d_cc4'), expensesPaidCents: cents(300_000) },
          ],
        },
      },
    }),
  },
  {
    id: 'W4-8863-AOTC-2025',
    wave: 'W4_2441_8863_8962',
    description: 'TY 2025 Single $50k W-2, $5k tuition -> full $2,500 AOTC ($1,500 nonref + $1,000 ref)',
    peGroup: 'DEFAULT',
    checkLines: ['agi', 'regularTax', 'eduNonref', 'aotcRef', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: { w2: [makeW2({ id: 'w4_a1', emp: 'emp_a1', wagesDollars: 50_000 })] },
      credits: {
        education8863: {
          form1098T: [
            {
              f1098t_ref: f1098tRef('t_1'),
              school_ref: schoolRef('sch_1'),
              studentRole: 'TAXPAYER',
              box1PaymentsReceivedCents: cents(500_000),
            },
          ],
          students: [
            {
              studentRole: 'TAXPAYER',
              f1098t_ref: f1098tRef('t_1'),
              creditType: 'AOTC',
              under24NonrefundableAppliesInd: false,
            },
          ],
        },
      },
    }),
  },
  {
    id: 'W4-8863-LLC-2026',
    wave: 'W4_2441_8863_8962',
    description: 'TY 2026 Single $60k W-2, $8k grad tuition -> $1,600 LLC',
    peGroup: 'DEFAULT',
    checkLines: ['agi', 'regularTax', 'eduNonref', 'totalTax'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: { w2: [makeW2({ id: 'w4_l1', emp: 'emp_l1', wagesDollars: 60_000, year: 2026 })] },
      credits: {
        education8863: {
          form1098T: [
            {
              f1098t_ref: f1098tRef('t_2'),
              school_ref: schoolRef('sch_2'),
              studentRole: 'TAXPAYER',
              box1PaymentsReceivedCents: cents(800_000),
              box9GraduateStudentInd: true,
            },
          ],
          students: [
            {
              studentRole: 'TAXPAYER',
              f1098t_ref: f1098tRef('t_2'),
              creditType: 'LLC',
            },
          ],
        },
      },
    }),
  },
  {
    id: 'W4-8962-PTC-2025-OVER400',
    wave: 'W4_2441_8863_8962',
    description: 'TY 2025 Single $70k W-2 (>400% FPL, ARPA enhanced 8.5% cap still active)',
    peGroup: 'ACA',
    checkLines: ['agi', 'acaPtc'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: { w2: [makeW2({ id: 'w4_p1', emp: 'emp_p1', wagesDollars: 70_000 })] },
      credits: {
        aca8962: {
          form1095A: [
            {
              f1095a_ref: f1095aRef('a_1'),
              annualEnrollmentPremiumCents: cents(960_000),
              annualSlcspPremiumCents: cents(960_000),
              annualAptcPaidCents: cents(300_000),
              all12MonthsIdenticalInd: true,
            },
          ],
        },
      },
    }),
  },
  {
    id: 'W4-8962-PTC-2026-CLIFF',
    wave: 'W4_2441_8863_8962',
    description: 'TY 2026 Single $70k W-2 (>400% FPL, OBBBA cliff restored -> $0 PTC)',
    peGroup: 'ACA',
    checkLines: ['agi', 'acaPtc'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: { w2: [makeW2({ id: 'w4_p2', emp: 'emp_p2', wagesDollars: 70_000, year: 2026 })] },
      credits: {
        aca8962: {
          form1095A: [
            {
              f1095a_ref: f1095aRef('a_2'),
              annualEnrollmentPremiumCents: cents(960_000),
              annualSlcspPremiumCents: cents(960_000),
              annualAptcPaidCents: cents(300_000),
              all12MonthsIdenticalInd: true,
            },
          ],
        },
      },
    }),
  },

  // --- Multi-Wave Combinations ---
  {
    id: 'COMBO-SENIOR-RETIREE-2026',
    wave: 'COMBO',
    description: 'TY 2026 MFJ both 65+, SSA + 1099-R pension + interest + Sch 1-A Part V',
    peGroup: 'DEFAULT',
    checkLines: ['ssTaxable', 'agi', 'sch1A', 'line14Ded', 'taxableIncome', 'regularTax', 'totalTax'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '65_or_older', spouseAgeBand: '65_or_older' },
      income: {
        ssa1099: [
          { ssa1099_ref: ssa1099Ref('ssa_cb1'), owner: 'TAXPAYER', box5NetBenefitsCents: cents(3_200_000) },
          { ssa1099_ref: ssa1099Ref('ssa_cb2'), owner: 'SPOUSE', box5NetBenefitsCents: cents(2_200_000) },
        ],
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_cb1'),
            payer_ref: payerRef('p_pen'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(4_500_000),
            box2aTaxableAmountCents: cents(4_500_000),
            box7DistributionCodeTxt: '7',
          },
        ],
        interest1099: [{ payer_ref: payerRef('p_int'), box1InterestIncomeCents: cents(800_000) }],
      },
      deductions: {
        seniorDeduction: { hasValidSsnForSeniorDeduction: true, spouseHasValidSsnForSeniorDeduction: true },
      },
    }),
  },
  {
    id: 'COMBO-WORKING-FAMILY-2026',
    wave: 'COMBO',
    description: 'TY 2026 MFJ 2 kids: W-2 + OT + UI + SLI + 2441 + 8863 AOTC + CTC',
    peGroup: 'DEFAULT',
    checkLines: ['agi', 'sch1A', 'line14Ded', 'taxableIncome', 'regularTax', 'cdcc', 'eduNonref', 'aotcRef', 'totalTax'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54', qualifyingChildrenCount: 2 },
      dependents: [makeChildDep('d_cb1'), makeChildDep('d_cb2')],
      income: {
        w2: [
          makeW2({ id: 'w_cb1a', emp: 'e_cb1a', owner: 'TAXPAYER', wagesDollars: 52_000, year: 2026, box12: [{ code: 'TT', amountDollars: 6_000 }] }),
          makeW2({ id: 'w_cb1b', emp: 'e_cb1b', owner: 'SPOUSE', wagesDollars: 32_000, year: 2026 }),
        ],
        form1099G: [
          { f1099g_ref: f1099gRef('g_cb1'), payer_ref: payerRef('st_cb1'), owner: 'SPOUSE', box1UnemploymentCompensationCents: cents(400_000) },
        ],
      },
      adjustments: {
        studentLoanInterest1098E: [
          { f1098e_ref: f1098eRef('e_cb1'), lender_ref: payerRef('sl_cb1'), box1InterestPaidCents: cents(150_000) },
        ],
      },
      credits: {
        childCare2441: {
          providers: [{ care_provider_ref: careProviderRef('cp_cb1'), amountPaidCents: cents(500_000) }],
          qualifyingPersons: [
            { dep_ref: depRef('d_cb1'), expensesPaidCents: cents(250_000) },
            { dep_ref: depRef('d_cb2'), expensesPaidCents: cents(250_000) },
          ],
        },
        education8863: {
          form1098T: [
            { f1098t_ref: f1098tRef('t_cb1'), school_ref: schoolRef('sch_cb1'), studentRole: 'TAXPAYER', box1PaymentsReceivedCents: cents(400_000) },
          ],
          students: [
            { studentRole: 'TAXPAYER', f1098t_ref: f1098tRef('t_cb1'), creditType: 'AOTC', under24NonrefundableAppliesInd: false },
          ],
        },
      },
    }),
  },
  {
    id: 'COMBO-SOLO-SE-EIC-2025',
    wave: 'COMBO',
    description: 'TY 2025 Single 1 child: Sch C + SE + QBI + Trad IRA + Saver\'s Credit + EIC',
    peGroup: 'EITC',
    checkLines: ['agi', 'line14Ded', 'taxableIncome', 'regularTax', 'eitc', 'saversCredit', 'totalTax'],
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'HOH', taxpayerAgeBand: '24_to_54', qualifyingChildrenCount: 1 },
      dependents: [makeChildDep('d_cb_se')],
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_cb1'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(2_600_000),
            officeExpensesCents: cents(200_000),
          },
        ],
      },
      adjustments: {
        traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(150_000), coveredByWorkplacePlanInd: false }],
      },
      credits: {
        saversCredit8880: { taxpayerAge18OrOlderInd: true },
      },
    }),
  },
];

function extractTaxIrLine(
  computed: ComputedFederalReturn,
  key: OracleLineCheckKey
): number {
  const f = computed.forms;
  switch (key) {
    case 'agi':
      return f.f1040.line11AdjustedGrossIncome;
    case 'ssTaxable':
      return f.f1040.line6bTaxableSocialSecurity ?? 0;
    case 'sch1A':
      return f.f1040.line13aSchedule1APartV ?? 0;
    case 'line14Ded':
      return f.f1040.line14TotalDeductions;
    case 'taxableIncome':
      return f.f1040.line15TaxableIncome;
    case 'regularTax':
      return f.f1040.line16Tax;
    case 'saversCredit':
      return f.schedule3.line4SaversCreditDollars ?? 0;
    case 'cdcc':
      return f.schedule3.line2ChildDependentCareCreditDollars ?? 0;
    case 'eduNonref':
      return f.schedule3.line3EducationCreditsDollars ?? 0;
    case 'aotcRef':
      return f.f1040.line29AmericanOpportunityCredit ?? 0;
    case 'eitc':
      return f.f1040.line27EarnedIncomeCredit ?? 0;
    case 'acaPtc':
      return f.form8962?.totalPtcLine24Dollars ?? 0;
    case 'totalTax':
      return f.f1040.line24TotalTax;
  }
}

function extractOracleLine(
  out: OracleEvaluationOutput,
  key: OracleLineCheckKey
): number {
  switch (key) {
    case 'agi':
      return out.agiDollars;
    case 'ssTaxable':
      return out.taxableSocialSecurityDollars ?? 0;
    case 'sch1A':
      return out.schedule1ADeductionDollars ?? 0;
    case 'line14Ded':
      return out.standardDeductionDollars;
    case 'taxableIncome':
      return out.taxableIncomeDollars;
    case 'regularTax':
      return out.regularTaxDollars;
    case 'saversCredit':
      return out.saversCreditDollars ?? 0;
    case 'cdcc':
      return out.cdccDollars ?? 0;
    case 'eduNonref':
      return out.educationCreditsNonrefDollars ?? 0;
    case 'aotcRef':
      return out.aotcRefundableDollars ?? 0;
    case 'eitc':
      return out.eitcDollars ?? 0;
    case 'acaPtc':
      return out.acaPtcDollars ?? 0;
    case 'totalTax':
      return out.totalTaxDollars;
  }
}

function computeExpectedOracleDeltas(
  c: WaveOracleCase,
  computed: ComputedFederalReturn,
  out: OracleEvaluationOutput,
  engine: 'policyengine-us' | 'taxsim-35'
): Partial<Record<OracleLineCheckKey, number>> {
  const ruleset = getRuleset(c.input.taxYear);
  const f = computed.forms;
  const f1040 = f.f1040;
  const status = c.input.header.filingStatus;

  const schD = f.scheduleD;
  const qdcgtwCapGain = schD?.isAttached
    ? Math.min(
        Math.max(0, schD.netLongTermGainOrLossDollars),
        Math.max(0, schD.combinedNetGainOrLossDollars)
      )
    : Math.max(0, f1040.line7aCapitalGainDistributions);
  const prefIncome = wholeDollars(f1040.line3aQualifiedDividends + qdcgtwCapGain);

  const regularMidpointDelta =
    prefIncome > 0
      ? qdcgtwMidpointDelta(f1040.line15TaxableIncome, prefIncome, status, ruleset)
      : taxTableMidpointDelta(f1040.line15TaxableIncome, status, ruleset);

  let amtMidpointDelta = 0;
  const ftc = f.schedule3.line1ForeignTaxCreditDollars ?? 0;
  if (regularMidpointDelta !== 0) {
    if (f.form6251 !== undefined) {
      const tmt = f.form6251.tentativeMinimumTaxDollars;
      const taxirAmt = Math.max(0, tmt - Math.max(0, f1040.line16Tax - ftc));
      const contAmt = Math.max(0, tmt - Math.max(0, f1040.line16Tax - regularMidpointDelta - ftc));
      amtMidpointDelta = taxirAmt - contAmt;
    } else if ((f1040.line17Schedule2PartITax ?? 0) > 0) {
      amtMidpointDelta = -regularMidpointDelta;
    }
  }

  const expected: Partial<Record<OracleLineCheckKey, number>> = {};
  if (regularMidpointDelta !== 0) {
    expected.regularTax = regularMidpointDelta;
  }

  // Exact Credit Limit Worksheet B propagation:
  //   Form 1116 (FTC) -> Form 2441 (CDCC) -> Form 8863 (nonref edu) -> Form 8880 (Saver's) -> Sch 8812 (CTC/ODC)
  const line18Taxir =
    f1040.line18TaxPlusSchedule2 ?? f1040.line16Tax + (f1040.line17Schedule2PartITax ?? 0);
  const line18Cont = Math.max(0, line18Taxir - regularMidpointDelta - amtMidpointDelta);

  let remTaxir = Math.max(0, line18Taxir - ftc);
  let remCont = Math.max(0, line18Cont - ftc);

  const cdccTentative = f.form2441?.tentativeCreditLine9Dollars ?? 0;
  const cdccTaxir = Math.min(cdccTentative, remTaxir);
  const cdccCont = Math.min(cdccTentative, remCont);
  remTaxir -= cdccTaxir;
  remCont -= cdccCont;
  const cdccDelta = cdccTaxir - cdccCont;
  if (cdccDelta !== 0) {
    expected.cdcc = cdccDelta;
  }

  const eduNonrefTentative = f.form8863?.tentativeNonrefundableLine19Dollars ?? 0;
  const eduNonrefTaxir = Math.min(eduNonrefTentative, remTaxir);
  const eduNonrefCont = Math.min(eduNonrefTentative, remCont);
  remTaxir -= eduNonrefTaxir;
  remCont -= eduNonrefCont;
  const eduNonrefDelta = eduNonrefTaxir - eduNonrefCont;
  if (eduNonrefDelta !== 0) {
    expected.eduNonref = eduNonrefDelta;
  }

  const saversTentative = f.form8880?.tentativeCreditDollars ?? 0;
  const saversTaxir = Math.min(saversTentative, remTaxir);
  const saversCont = Math.min(saversTentative, remCont);
  remTaxir -= saversTaxir;
  remCont -= saversCont;
  const saversDelta = saversTaxir - saversCont;
  if (saversDelta !== 0) {
    expected.saversCredit = saversDelta;
  }

  const ctcAfterPhaseout = f.schedule8812?.creditAfterPhaseoutDollars ?? 0;
  const ctcTaxir = Math.min(ctcAfterPhaseout, remTaxir);
  const ctcCont = Math.min(ctcAfterPhaseout, remCont);
  const ctcDelta = ctcTaxir - ctcCont;

  const totalTaxMidpointDelta =
    regularMidpointDelta + amtMidpointDelta - cdccDelta - eduNonrefDelta - saversDelta - ctcDelta;
  if (totalTaxMidpointDelta !== 0) {
    expected.totalTax = totalTaxMidpointDelta;
  }

  if (f.scheduleEic?.eligible === true && f.scheduleEic.creditDollars > 0) {
    const eitcMidDelta = eicTableMidpointDelta({
      earnedIncomeDollars: f.scheduleEic.earnedIncomeDollars,
      agiDollars: f.scheduleEic.agiDollars,
      irsEicDollars: f.scheduleEic.creditDollars,
      qualifyingChildrenBucket: f.scheduleEic.qualifyingChildrenBucket,
      useMfjThresholds: status === 'MFJ',
      ruleset,
    });
    if (eitcMidDelta !== 0) {
      expected.eitc = eitcMidDelta;
    }
  }

  // Documented TAXSIM-35 reporting quirk: when v18 == 0, TAXSIM-35 applies the TY 2025 $6,000
  // Senior Deduction inside v18 (driving v18 to $0) without exposing a separate Senior Deduction column.
  const seniorDed =
    f.schedule1A?.partVLine43SeniorDeductionDollars ?? f.f1040.line13aSchedule1APartV ?? 0;
  if (engine === 'taxsim-35' && out.taxableIncomeDollars === 0 && seniorDed > 0) {
    expected.line14Ded = seniorDed;
  }

  return expected;
}

describe('Wave 1-4 Differential Oracle Suite (offline mapping verification)', () => {
  it('maps Wave 1-4 slices additively in buildPolicyEngineSituation and buildTaxsimRow while preserving legacy defaults', () => {
    const legacy = parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: { w2: [makeW2({ id: 'leg_1', emp: 'emp_leg', wagesDollars: 75_000 })] },
    });
    const legSit = buildPolicyEngineSituation(legacy) as Record<string, Record<string, Record<string, unknown>>>;
    expect(legSit.tax_units!.tax_unit!.eitc_eligible).toEqual({ '2025': false });
    expect(legSit.tax_units!.tax_unit!.takes_up_aca_if_eligible).toEqual({ '2025': false });
    expect(legSit.people!.taxpayer!.ssn_card_type).toBeUndefined();
    const legRow = buildTaxsimRow(legacy);
    expect(legRow.gssi).toBeUndefined();
    expect(legRow.pui).toBeUndefined();
    expect(legRow.sui).toBeUndefined();
    expect(legRow.childcare).toBeUndefined();

    const ssaCase = WAVE1_TO_4_CASES.find((c) => c.id === 'W1-SSA-SINGLE-85PCT-2025')!;
    expect(buildTaxsimRow(ssaCase.input).gssi).toBe(30_000);
    const uiCase = WAVE1_TO_4_CASES.find((c) => c.id === 'W3-UI-1099G-2025')!;
    expect(buildTaxsimRow(uiCase.input).pui).toBe(8_000);
    expect(buildTaxsimRow(uiCase.input).sui).toBeUndefined();
    const ccCase = WAVE1_TO_4_CASES.find((c) => c.id === 'W4-2441-CDCC-2025')!;
    expect(buildTaxsimRow(ccCase.input).childcare).toBe(6_000);

    const savers2026Case = WAVE1_TO_4_CASES.find((c) => c.id === 'W3-SAVERS-8880-2026')!;
    const saversSit = buildPolicyEngineSituation(savers2026Case.input) as Record<
      string,
      Record<string, Record<string, Record<string, unknown>>>
    >;
    expect(saversSit.people!.taxpayer!.employment_income).toEqual({ '2026': 62_000 });
    expect(saversSit.people!.taxpayer!.traditional_401k_contributions).toEqual({ '2026': 2_000 });
  });
});

describe('Wave 1-4 Live External Python Oracles (PolicyEngine-US TY25/26 & TAXSIM-35 TY25)', () => {
  it('reconciles Wave 1-4 DEFAULT cases (TY 2025 & TY 2026) against live PolicyEngine-US', async () => {
    const driver = createPolicyEngineUsDriver({ timeoutMs: 240_000 });
    const avail = await driver.checkAvailability();
    if (!avail.available) {
      if (isOracleRequired()) {
        throw new Error(`TAXIR_REQUIRE_ORACLES=1 set, but policyengine-us unavailable (${resolveOraclePythonBin()}: ${avail.reason})`);
      }
      return;
    }

    const cases = WAVE1_TO_4_CASES.filter((c) => c.peGroup === 'DEFAULT');
    const outputs = await driver.evaluateBatch!(cases.map((c) => c.input));
    const unexplained: string[] = [];

    for (let i = 0; i < cases.length; i += 1) {
      const c = cases[i]!;
      const out = outputs[i]!;
      const computed = calculateReturn(c.input);
      const expected = computeExpectedOracleDeltas(c, computed, out, 'policyengine-us');
      for (const line of c.checkLines) {
        const taxirVal = extractTaxIrLine(computed, line);
        const peVal = extractOracleLine(out, line);
        const diff = taxirVal - peVal;
        const expDelta = expected[line] ?? 0;
        if (diff - expDelta !== 0) {
          unexplained.push(
            `[PE-US ${c.id}] ${line}: taxir=${taxirVal} pe=${peVal} diff=${diff > 0 ? '+' : ''}${diff} expectedDelta=${expDelta > 0 ? '+' : ''}${expDelta} unexplained=${diff - expDelta}`
          );
        }
      }
    }
    if (unexplained.length > 0) {
      console.info(`WAVE1_4_PE_DEFAULT_UNEXPLAINED (${unexplained.length}):\n` + unexplained.join('\n'));
    }
    expect(unexplained).toEqual([]);
  }, 240_000);

  it('reconciles Wave 3-4 EITC cases (TY 2025 & TY 2026) against live PolicyEngine-US', async () => {
    const driver = createPolicyEngineUsDriver({
      timeoutMs: 240_000,
      situationOptions: { enableEitc: true },
    });
    const avail = await driver.checkAvailability();
    if (!avail.available) {
      if (isOracleRequired()) {
        throw new Error(`TAXIR_REQUIRE_ORACLES=1 set, but policyengine-us unavailable`);
      }
      return;
    }

    const cases = WAVE1_TO_4_CASES.filter((c) => c.peGroup === 'EITC');
    const outputs = await driver.evaluateBatch!(cases.map((c) => c.input));
    const unexplained: string[] = [];

    for (let i = 0; i < cases.length; i += 1) {
      const c = cases[i]!;
      const out = outputs[i]!;
      const computed = calculateReturn(c.input);
      const expected = computeExpectedOracleDeltas(c, computed, out, 'policyengine-us');
      for (const line of c.checkLines) {
        const taxirVal = extractTaxIrLine(computed, line);
        const peVal = extractOracleLine(out, line);
        const diff = taxirVal - peVal;
        const expDelta = expected[line] ?? 0;
        if (diff - expDelta !== 0) {
          unexplained.push(
            `[PE-US-EITC ${c.id}] ${line}: taxir=${taxirVal} pe=${peVal} diff=${diff > 0 ? '+' : ''}${diff} expectedDelta=${expDelta > 0 ? '+' : ''}${expDelta} unexplained=${diff - expDelta}`
          );
        }
      }
    }
    if (unexplained.length > 0) {
      console.info(`WAVE1_4_PE_EITC_UNEXPLAINED (${unexplained.length}):\n` + unexplained.join('\n'));
    }
    expect(unexplained).toEqual([]);
  }, 240_000);

  it('reconciles Wave 4 ACA Form 8962 PTC cases (TY 2025 enhanced vs TY 2026 cliff) against live PolicyEngine-US', async () => {
    const driver = createPolicyEngineUsDriver({
      timeoutMs: 240_000,
      situationOptions: { enableAcaPtc: true },
    });
    const avail = await driver.checkAvailability();
    if (!avail.available) {
      if (isOracleRequired()) {
        throw new Error(`TAXIR_REQUIRE_ORACLES=1 set, but policyengine-us unavailable`);
      }
      return;
    }

    const cases = WAVE1_TO_4_CASES.filter((c) => c.peGroup === 'ACA');
    const outputs = await driver.evaluateBatch!(cases.map((c) => c.input));
    const unexplained: string[] = [];

    for (let i = 0; i < cases.length; i += 1) {
      const c = cases[i]!;
      const out = outputs[i]!;
      const computed = calculateReturn(c.input);
      const expected = computeExpectedOracleDeltas(c, computed, out, 'policyengine-us');
      for (const line of c.checkLines) {
        const taxirVal = extractTaxIrLine(computed, line);
        const peVal = extractOracleLine(out, line);
        const diff = taxirVal - peVal;
        const expDelta = expected[line] ?? 0;
        if (diff - expDelta !== 0) {
          unexplained.push(
            `[PE-US-ACA ${c.id}] ${line}: taxir=${taxirVal} pe=${peVal} diff=${diff > 0 ? '+' : ''}${diff} expectedDelta=${expDelta > 0 ? '+' : ''}${expDelta} unexplained=${diff - expDelta}`
          );
        }
      }
    }
    if (unexplained.length > 0) {
      console.info(`WAVE1_4_PE_ACA_UNEXPLAINED (${unexplained.length}):\n` + unexplained.join('\n'));
    }
    expect(unexplained).toEqual([]);
  }, 240_000);

  it('reconciles mutually expressible TY 2025 Wave 1/3/4 cases against live NBER TAXSIM-35', async () => {
    const driver = createPolicyEngineTaxsimDriver({ timeoutMs: 60_000 });
    const avail = await driver.checkAvailability();
    if (!avail.available) {
      if (isOracleRequired()) {
        throw new Error(`TAXIR_REQUIRE_ORACLES=1 set, but policyengine-taxsim unavailable`);
      }
      return;
    }

    const cases = WAVE1_TO_4_CASES.filter((c) => c.taxsimEligible === true);
    const outputs = await driver.evaluateBatch!(cases.map((c) => c.input));
    const unexplained: string[] = [];

    for (let i = 0; i < cases.length; i += 1) {
      const c = cases[i]!;
      const out = outputs[i]!;
      const computed = calculateReturn(c.input);
      const expected = computeExpectedOracleDeltas(c, computed, out, 'taxsim-35');
      for (const line of c.checkLines) {
        const taxirVal = extractTaxIrLine(computed, line);
        const tsVal = extractOracleLine(out, line);
        const diff = taxirVal - tsVal;
        const expDelta = expected[line] ?? 0;
        if (diff - expDelta !== 0) {
          unexplained.push(
            `[TAXSIM-35 ${c.id}] ${line}: taxir=${taxirVal} taxsim=${tsVal} diff=${diff > 0 ? '+' : ''}${diff} expectedDelta=${expDelta > 0 ? '+' : ''}${expDelta} unexplained=${diff - expDelta}`
          );
        }
      }
    }
    if (unexplained.length > 0) {
      console.info(`WAVE1_4_TAXSIM_UNEXPLAINED (${unexplained.length}):\n` + unexplained.join('\n'));
    }
    expect(unexplained).toEqual([]);
  }, 60_000);
});
