import { performance } from 'node:perf_hooks';
import {
  bizRef,
  careProviderRef,
  cents,
  depAssetRef,
  depRef,
  employerRef,
  f1095aRef,
  f1098eRef,
  f1098tRef,
  f1099rRef,
  getRuleset,
  gift8283Ref,
  homeOfficeRef,
  isoRef,
  k1Ref,
  payerRef,
  propDispRef,
  qbiAggRef,
  rateBps,
  SCHEMA_VERSION,
  schoolRef,
  ssa1099Ref,
  TaxIRReturnInputSchema,
  trumpAccountRef,
  vehicleRef,
  w2Ref,
  wholeDollars,
  ZERO_DOLLARS,
  type ComputedFederalReturn,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYearRuleset,
} from '@taxir/core';
import {
  calculateReturn,
  computeEducatorExpensesTier4,
  computeForm2441PartIICredit,
  computeForm2441PartIIIDcap,
  computeForm3921IsoTier7,
  computeForm4547Tier7,
  computeForm4562Tier5,
  computeForm461Tier6,
  computeForm4797Tier5,
  computeForm4952Tier7,
  computeForm5329Tier4,
  computeForm8283Tier7,
  computeForm8801Tier7,
  computeForm8829Tier5,
  computeForm8863Tier4,
  computeForm8880Tier4,
  computeForm8962Tier4,
  computePass1Baseline,
  computeSchedule1ATier4,
  computeScheduleEicTier4,
  computeScheduleK1Layers1And2,
  computeSocialSecurityTier4,
  computeStudentLoanInterestTier4,
  computeTraditionalIraTier4,
} from '@taxir/calc';
import {
  evaluateObbbaItemizedLint,
  evaluateWave3Lint,
  evaluateWave4Lint,
  evaluateWave5BusinessAssetsLint,
  evaluateWave6PassThroughLint,
  evaluateWave7PolishLint,
} from '@taxir/lint';
import {
  importMutatedDistModuleStrict,
  mutateRuleset2025,
} from './mutation-audit-tier23-espp.js';

type DeepMutable<T> = {
  -readonly [K in keyof T]: T[K] extends object ? DeepMutable<T[K]> : T[K];
};

export type Waves1To7MutationCategory =
  | 'WAVE1_SSA_CALC'
  | 'WAVE2_SCH1A_CALC_LINT'
  | 'WAVE3_SCH1_8880_EIC_CALC_LINT'
  | 'WAVE4_CREDITS_PENALTIES_CALC_LINT'
  | 'WAVE5_BUSINESS_ASSETS_CALC_LINT'
  | 'WAVE6_PASSTHROUGH_CALC_LINT'
  | 'WAVE7_POLISH_CALC_LINT'
  | 'RULESET_WAVES1TO7';

export interface Waves1To7MutantExecutionResult {
  readonly id: string;
  readonly category: Waves1To7MutationCategory;
  readonly target: string;
  readonly description: string;
  readonly killed: boolean;
  readonly killReason?: string;
}

export interface Waves1To7MutationAuditReport {
  readonly totalMutants: number;
  readonly killedMutants: number;
  readonly survivedMutants: number;
  readonly killScore: number;
  readonly killScorePct: number;
  readonly durationMs: number;
  readonly survivedIds: readonly string[];
  readonly results: readonly Waves1To7MutantExecutionResult[];
}

export interface Waves1To7MutationAuditOptions {
  readonly minKillScore?: number;
  readonly throwOnBelowThreshold?: boolean;
}

/**
 * Deep-clones the TY 2026 ruleset, applies `mutator`, and throws immediately if the
 * serialized ruleset is unchanged (strict zero-no-op guard).
 */
export function mutateRuleset2026(
  base2026: TaxYearRuleset,
  id: string,
  mutator: (ruleset: TaxYearRuleset) => void
): TaxYearRuleset {
  const cloned = structuredClone(base2026);
  const before = JSON.stringify(cloned);
  mutator(cloned);
  if (JSON.stringify(cloned) === before) {
    throw new Error(`No-op ruleset mutation in ${id}`);
  }
  return cloned;
}

function parse(raw: TaxIRReturnInputRaw): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    ...raw,
  });
}

function makeW2(params: {
  id: string;
  emp?: string;
  owner?: 'TAXPAYER' | 'SPOUSE';
  wagesDollars: number;
  year?: 2025 | 2026;
  box10DcapDollars?: number;
  box12?: readonly { code: string; amountDollars: number }[];
  retirementPlanInd?: boolean;
}) {
  const wagesCents = Math.round(params.wagesDollars * 100);
  const oasdiCapCents = (params.year ?? 2026) === 2026 ? 18_450_000 : 17_610_000;
  const ssWagesCents = Math.min(wagesCents, oasdiCapCents);
  return {
    w2_ref: w2Ref(params.id),
    employer_ref: employerRef(params.emp ?? 'emp_m'),
    owner: params.owner ?? ('TAXPAYER' as const),
    box1WagesCents: cents(wagesCents),
    box2FedTaxWithheldCents: cents(Math.round(wagesCents * 0.14)),
    box3SsWagesCents: cents(ssWagesCents),
    box4SsTaxWithheldCents: cents(Math.round(ssWagesCents * 0.062)),
    box5MedicareWagesCents: cents(wagesCents),
    box6MedicareTaxWithheldCents: cents(Math.round(wagesCents * 0.0145)),
    ...(params.box10DcapDollars !== undefined
      ? { box10DependentCareBenefitsCents: cents(Math.round(params.box10DcapDollars * 100)) }
      : {}),
    ...(params.retirementPlanInd !== undefined ? { retirementPlanInd: params.retirementPlanInd } : {}),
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

function makeDep(id: string) {
  return {
    dep_ref: depRef(id),
    relationshipCd: 'CHILD' as const,
    ageTierTaxYearEnd: 'under_17' as const,
    monthsLivedInHome: 12,
    usCitizenOrResidentInd: true,
    hasValidWorkSsnInd: true,
  };
}

function buildCorpus() {
  const ssa50 = parse({
    taxYear: 2025,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
    income: {
      w2: [makeW2({ id: 'w_s50', wagesDollars: 20_000, year: 2025 })],
      ssa1099: [{ ssa1099_ref: ssa1099Ref('ssa_50'), box5NetBenefitsCents: cents(2_000_000) }],
    },
  });
  const ssa85 = parse({
    taxYear: 2025,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
    income: {
      w2: [makeW2({ id: 'w_s85', wagesDollars: 45_000, year: 2025 })],
      ssa1099: [{ ssa1099_ref: ssa1099Ref('ssa_85'), box5NetBenefitsCents: cents(3_000_000) }],
    },
  });
  const ssaMfs = parse({
    taxYear: 2025,
    header: { filingStatus: 'MFS', taxpayerAgeBand: '65_or_older', mfsLivedApartAllYearInd: false },
    income: {
      w2: [makeW2({ id: 'w_smfs', wagesDollars: 15_000, year: 2025 })],
      ssa1099: [{ ssa1099_ref: ssa1099Ref('ssa_mfs'), box5NetBenefitsCents: cents(2_000_000) }],
    },
  });

  const sch1ATipsSstb = parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: {
      w2: [makeW2({ id: 'w_st', wagesDollars: 155_400, year: 2026, box12: [{ code: 'TT', amountDollars: 15_000 }] })],
      scheduleC: [
        {
          biz_ref: bizRef('bz_sstb'),
          principalBusinessActivityCd: '541110',
          isSstbInd: true,
          grossReceiptsCents: cents(2_000_000),
        },
        {
          biz_ref: bizRef('bz_sstb2'),
          principalBusinessActivityCd: '541110',
          isSstbInd: true,
          grossReceiptsCents: cents(1_000_000),
        },
        {
          biz_ref: bizRef('bz_tips'),
          principalBusinessActivityCd: '722511',
          isSstbInd: false,
          grossReceiptsCents: cents(400_000),
        },
      ],
    },
    deductions: {
      method: 'STANDARD',
      schedule1A: {
        tips: {
          businessTips: [
            { biz_ref: bizRef('bz_sstb'), qualifiedTipsReportedCents: cents(300_000) },
            { biz_ref: bizRef('bz_sstb2'), qualifiedTipsReportedCents: cents(100_000) },
            { biz_ref: bizRef('bz_tips'), qualifiedTipsReportedCents: cents(600_000) },
          ],
        },
        vehicleLoanInterest: [
          { vehicle_ref: vehicleRef('veh_m'), lender_ref: payerRef('len_m'), box1InterestPaidCents: cents(950_000) },
        ],
      },
    },
  });
  const sch1AMfsTips = parse({
    taxYear: 2026,
    header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
    income: { w2: [makeW2({ id: 'w_mt', wagesDollars: 60_000, year: 2026, box12: [{ code: 'TP', amountDollars: 5_000 }] })] },
    deductions: {
      method: 'ITEMIZED',
      itemized: {
        stateAndLocalIncomeOrSalesTaxCents: cents(3_000_000),
        mortgageInterestLine8bCents: cents(500_000),
        charitableCashCurrentYearCents: cents(200_000),
      },
    },
  });
  const saltPhaseoutMfj = parse({
    taxYear: 2026,
    header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
    income: { w2: [makeW2({ id: 'w_salt', wagesDollars: 560_000, year: 2026 })] },
    deductions: {
      method: 'ITEMIZED',
      itemized: { stateAndLocalIncomeOrSalesTaxCents: cents(4_000_000) },
    },
  });
  const charityFloor26 = parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: { w2: [makeW2({ id: 'w_ch', wagesDollars: 60_000, year: 2026 })] },
    deductions: {
      method: 'ITEMIZED',
      itemized: { charitableCashCurrentYearCents: cents(4_000_000) },
    },
  });

  const educator26 = parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: { w2: [makeW2({ id: 'w_ed', wagesDollars: 60_000, year: 2026 })] },
    adjustments: {
      educatorExpenses: { taxpayerEducatorExpensesCents: cents(50_000), taxpayerIsEligibleEducatorInd: true },
    },
  });
  const iraPhaseout = parse({
    taxYear: 2025,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: { w2: [makeW2({ id: 'w_ira', wagesDollars: 84_000, year: 2025, retirementPlanInd: true })] },
    adjustments: {
      traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(800_000), coveredByWorkplacePlanInd: true }],
    },
  });
  const savers50 = parse({
    taxYear: 2025,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: { w2: [makeW2({ id: 'w_sv50', wagesDollars: 22_000, year: 2025 })] },
    credits: { saversCredit8880: { taxpayerAge18OrOlderInd: true, taxpayerRothIraAndAbleContributionsCents: cents(200_000) } },
  });
  const savers20 = parse({
    taxYear: 2025,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: { w2: [makeW2({ id: 'w_sv20', wagesDollars: 24_500, year: 2025 })] },
    credits: { saversCredit8880: { taxpayerAge18OrOlderInd: true, taxpayerRothIraAndAbleContributionsCents: cents(200_000) } },
  });
  const eic0_25 = parse({
    taxYear: 2025,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: { w2: [makeW2({ id: 'w_ei0', wagesDollars: 12_000, year: 2025 })] },
  });
  const eic3_26 = parse({
    taxYear: 2026,
    header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54', qualifyingChildrenCount: 3 },
    dependents: [makeDep('d_e1'), makeDep('d_e2'), makeDep('d_e3')],
    income: { w2: [makeW2({ id: 'w_ei3', wagesDollars: 24_000, year: 2026 })] },
  });
  const eicPhaseIn = parse({
    taxYear: 2025,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: { w2: [makeW2({ id: 'w_eip', wagesDollars: 5_000, year: 2025 })] },
  });
  const gamblingLint = parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: { w2: [makeW2({ id: 'w_gm', wagesDollars: 60_000, year: 2026 })] },
    deductions: { method: 'ITEMIZED', itemized: { gamblingLossesCents: cents(500_000) } },
  });

  const cc2441_26 = parse({
    taxYear: 2026,
    header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54', qualifyingChildrenCount: 2 },
    dependents: [makeDep('d_c1'), makeDep('d_c2')],
    income: {
      w2: [
        makeW2({ id: 'w_c1', owner: 'TAXPAYER', wagesDollars: 14_000, year: 2026 }),
        makeW2({ id: 'w_c2', owner: 'SPOUSE', wagesDollars: 0, year: 2026 }),
      ],
    },
    credits: {
      childCare2441: {
        providers: [],
        qualifyingPersons: [
          { dep_ref: depRef('d_c1'), expensesPaidCents: cents(250_000) },
          { dep_ref: depRef('d_c2'), expensesPaidCents: cents(250_000) },
        ],
        taxpayerStudentOrDisabledMonths: 8,
        spouseStudentOrDisabledMonths: 8,
      },
    },
  });
  const edu8863 = parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: { w2: [makeW2({ id: 'w_eu', wagesDollars: 82_000, year: 2026 })] },
    credits: {
      education8863: {
        form1098T: [{ f1098t_ref: f1098tRef('t_m'), school_ref: schoolRef('sc_m'), studentRole: 'TAXPAYER', box1PaymentsReceivedCents: cents(500_000) }],
        students: [{ studentRole: 'TAXPAYER', f1098t_ref: f1098tRef('t_m'), creditType: 'AOTC', under24NonrefundableAppliesInd: false }],
      },
    },
  });
  const aca26 = parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: { w2: [makeW2({ id: 'w_a26', wagesDollars: 70_000, year: 2026 })] },
    credits: {
      aca8962: {
        form1095A: [{ f1095a_ref: f1095aRef('a_26'), annualEnrollmentPremiumCents: cents(960_000), annualSlcspPremiumCents: cents(960_000), annualAptcPaidCents: cents(300_000), all12MonthsIdenticalInd: true }],
      },
    },
  });
  const aca25 = parse({
    taxYear: 2025,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: { w2: [makeW2({ id: 'w_a25', wagesDollars: 70_000, year: 2025 })] },
    credits: {
      aca8962: {
        form1095A: [{ f1095a_ref: f1095aRef('a_25'), annualEnrollmentPremiumCents: cents(960_000), annualSlcspPremiumCents: cents(960_000), annualAptcPaidCents: cents(300_000), all12MonthsIdenticalInd: true }],
      },
    },
  });
  const f5329Case = parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: { w2: [makeW2({ id: 'w_53', wagesDollars: 50_000, year: 2026 })] },
    form5329: {
      partIEarlyDistributions: [
        { owner: 'TAXPAYER', earlyDistributionCents: cents(1_000_000), exceptionCode: '05', exceptionAmountCents: cents(400_000) },
      ],
    },
  });

  const f4562Case = parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: {
      scheduleC: [{ biz_ref: bizRef('bz_4562'), principalBusinessActivityCd: '541511', grossReceiptsCents: cents(6_000_000) }],
    },
    depreciation4562: {
      assets: [
        {
          dep_asset_ref: depAssetRef('da_1'),
          activityType: 'SCHEDULE_C',
          biz_ref: bizRef('bz_4562'),
          recoveryClass: '27_5_YR',
          placedInServiceYear: 2025,
          placedInServiceMonth: 4,
          costBasisCents: cents(10_000_000),
          priorDepreciationAllowedCents: cents(9_800_000),
        },
        {
          dep_asset_ref: depAssetRef('da_2'),
          activityType: 'SCHEDULE_C',
          biz_ref: bizRef('bz_4562'),
          recoveryClass: '5_YR',
          placedInServiceYear: 2026,
          placedInServiceMonth: 6,
          costBasisCents: cents(3_000_000),
          electSection179Cents: cents(1_500_000),
          businessUseBps: rateBps(4_000),
          listedPropertyType: 'PASSENGER_AUTO',
        },
      ],
    },
  });
  const f8829Case = parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: {
      scheduleC: [{ biz_ref: bizRef('bz_8829'), principalBusinessActivityCd: '541511', grossReceiptsCents: cents(2_000_000) }],
    },
    homeOffice8829: [
      {
        home_office_ref: homeOfficeRef('ho_1'),
        biz_ref: bizRef('bz_8829'),
        officeSqFt: 300,
        totalHomeSqFt: 1_500,
        indirectMortgageInterestCents: cents(1_500_000),
        indirectUtilitiesCents: cents(900_000),
      },
    ],
  });
  const f4797Case = parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    businessPropertySales4797: {
      dispositions: [
        {
          prop_disp_ref: propDispRef('pd_1'),
          activityType: 'SCHEDULE_C',
          propertyClass: 'SEC_1245_PERSONAL',
          heldMoreThanOneYearInd: true,
          grossSalesPriceCents: cents(2_000_000),
          costOrOtherBasisCents: cents(2_500_000),
          depreciationAllowedOrAllowableCents: cents(1_200_000),
        },
      ],
    },
  });

  const k1Case = parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: {
      scheduleC: [{ biz_ref: bizRef('bz_qbi'), principalBusinessActivityCd: '541110', isSstbInd: true, grossReceiptsCents: cents(5_000_000) }],
      scheduleK1: [
        {
          k1_ref: k1Ref('k1_1'),
          entityType: 'SCORP_1120S',
          isPassiveActivityInd: true,
          ordinaryBusinessIncomeCents: cents(-15_000_000),
          stockOrOutsideBasisBeforeLossCents: cents(8_000_000),
          shareholderDebtBasisBeforeLossCents: cents(2_000_000),
          atRiskAmountBeforeLossCents: cents(7_000_000),
          priorYearPassiveSuspendedLossCents: cents(3_000_000),
          ordinaryDividendsCents: cents(100_000),
          qualifiedDividendsCents: cents(200_000),
        },
        {
          k1_ref: k1Ref('k1_2'),
          entityType: 'PARTNERSHIP_1065',
          isPassiveActivityInd: false,
          ordinaryBusinessIncomeCents: cents(200_000),
          priorYearPassiveSuspendedLossCents: cents(500_000),
        },
      ],
    },
    qbiAggregations: [
      {
        qbi_agg_ref: qbiAggRef('qa_1'),
        bizRefs: [bizRef('bz_qbi')],
        k1Refs: [],
        samePersonOrGroup50PctOwnershipInd: true,
        meetsAtLeastTwoOperationalFactorsInd: true,
      },
    ],
    excessBusinessLoss461: {
      otherBusinessIncomeOrLossCents: cents(-32_000_000),
      businessNetCapitalGainCents: cents(2_000_000),
    },
  });

  const isoCase = parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: {
      w2: [makeW2({ id: 'w_iso', wagesDollars: 180_000, year: 2026 })],
      isoExercises: [
        {
          iso_ref: isoRef('iso_1'),
          dateOptionGranted: '2026-04-01',
          dateOptionExercised: '2026-02-01',
          exercisePricePerShareCents: cents(2_000),
          exerciseDateFmvPerShareCents: cents(5_000),
          sharesTransferredMicros: 500_000_000,
          isDisposedInTaxYearInd: true,
          dateSold: '2026-09-01',
          proceedsCents: cents(3_000_000),
          exercisedInPriorYearAmtBasisAlreadyRecognizedInd: true,
          ordinaryIncomeIncludedInW2Box1Ind: true,
          w2Box1ReportedOrdinaryIncomeCents: cents(100_000),
        },
      ],
    },
  });
  const f8801Case = parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: { w2: [makeW2({ id: 'w_8801', wagesDollars: 250_000, year: 2026 })] },
    form8801: {
      priorYearMinimumTaxCreditCarryforwardCents: cents(1_000_000),
      priorYearAmtPaidCents: cents(1_500_000),
      priorYearTaxableIncomeBeforeExemptionCents: cents(22_000_000),
    },
  });
  const f4952Case = parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: {
      w2: [makeW2({ id: 'w_4952', wagesDollars: 120_000, year: 2026 })],
      interest1099: [{ payer_ref: payerRef('pi_4952'), box1InterestIncomeCents: cents(300_000) }],
      dividends1099: [{ payer_ref: payerRef('pd_4952'), box1aOrdinaryDividendsCents: cents(800_000), box1bQualifiedDividendsCents: cents(600_000) }],
    },
    deductions: { method: 'ITEMIZED', itemized: { investmentInterestCents: cents(1_200_000) } },
    investmentInterest4952: {
      priorYearDisallowedInvestmentInterestCents: cents(200_000),
      electQualifiedDividendsAndLtcgCents: cents(400_000),
    },
  });
  const f8283Case = parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    noncashCharity8283: [
      {
        gift_8283_ref: gift8283Ref('g_1'),
        donee_ref: payerRef('dn_1'),
        propertyCategory: 'ART_COLLECTIBLES',
        dateContributed: '2026-07-01',
        donorCostOrAdjustedBasisCents: cents(400_000),
        fairMarketValueCents: cents(1_200_000),
      },
      {
        gift_8283_ref: gift8283Ref('g_2'),
        donee_ref: payerRef('dn_2'),
        propertyCategory: 'PUBLICLY_TRADED_SECURITIES',
        dateContributed: '2026-08-01',
        donorCostOrAdjustedBasisCents: cents(200_000),
        fairMarketValueCents: cents(800_000),
      },
    ],
  });
  const f4547Case = parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', qualifyingChildrenCount: 1 },
    dependents: [makeDep('d_ta')],
    trumpAccounts4547: [
      {
        trump_account_ref: trumpAccountRef('ta_1'),
        dep_ref: depRef('d_ta'),
        bornInPilotWindow2025To2028Ind: true,
        electsSection6434PilotContributionInd: true,
        annualPrivateContributionCents: cents(450_000),
        employerSection128ContributionCents: cents(300_000),
      },
    ],
  });

  return {
    ssa50, ssa85, ssaMfs,
    sch1ATipsSstb, sch1AMfsTips, saltPhaseoutMfj, charityFloor26,
    educator26, iraPhaseout, savers50, savers20, eic0_25, eic3_26, eicPhaseIn, gamblingLint,
    cc2441_26, edu8863, aca26, aca25, f5329Case,
    f4562Case, f8829Case, f4797Case,
    k1Case,
    isoCase, f8801Case, f4952Case, f8283Case, f4547Case,
  };
}

interface MutantSpec {
  readonly id: string;
  readonly category: Waves1To7MutationCategory;
  readonly target: string;
  readonly description: string;
  run(): Promise<string | null>;
}

function codesOf(report: readonly { readonly code: string }[]): string {
  return JSON.stringify(report.map((f) => f.code));
}

export async function runWaves1To7MutationAudit(
  options: Waves1To7MutationAuditOptions = {}
): Promise<Waves1To7MutationAuditReport> {
  const minKillScore = options.minKillScore ?? 0.95;
  const startMs = performance.now();
  const c = buildCorpus();
  const rs2025 = getRuleset(2025);
  const rs2026 = getRuleset(2026);

  const compSsa50 = calculateReturn(c.ssa50);
  const compSsa85 = calculateReturn(c.ssa85);
  const compSch1A = calculateReturn(c.sch1ATipsSstb);
  const compSch1AMfs = calculateReturn(c.sch1AMfsTips);
  const compSalt = calculateReturn(c.saltPhaseoutMfj);
  const compCharity = calculateReturn(c.charityFloor26);
  const compIra = calculateReturn(c.iraPhaseout);
  const compGambling = calculateReturn(c.gamblingLint);
  const compCc = calculateReturn(c.cc2441_26);
  const compF4562 = calculateReturn(c.f4562Case);
  const compK1 = calculateReturn(c.k1Case);
  const compIso = calculateReturn(c.isoCase);
  const comp8801 = calculateReturn(c.f8801Case);

  const ssa50Args = {
    input: c.ssa50,
    ruleset: rs2025,
    line1zTotalWagesDollars: wholeDollars(20_000),
    line2aTaxExemptInterestDollars: ZERO_DOLLARS,
    line2bTaxableInterestDollars: ZERO_DOLLARS,
    line3bOrdinaryDividendsDollars: ZERO_DOLLARS,
    line4bTaxableIraDistributionsDollars: ZERO_DOLLARS,
    line5bTaxablePensionsAnnuitiesDollars: ZERO_DOLLARS,
    line7aCapitalGainDistributionsDollars: ZERO_DOLLARS,
    line8AdditionalIncomeDollars: ZERO_DOLLARS,
    form2555Line45ExclusionDollars: ZERO_DOLLARS,
    eligibleAdjustmentsExcludingHousingDollars: ZERO_DOLLARS,
  };
  const ssa85Args = {
    input: c.ssa85,
    ruleset: rs2025,
    line1zTotalWagesDollars: wholeDollars(45_000),
    line2aTaxExemptInterestDollars: ZERO_DOLLARS,
    line2bTaxableInterestDollars: ZERO_DOLLARS,
    line3bOrdinaryDividendsDollars: ZERO_DOLLARS,
    line4bTaxableIraDistributionsDollars: ZERO_DOLLARS,
    line5bTaxablePensionsAnnuitiesDollars: ZERO_DOLLARS,
    line7aCapitalGainDistributionsDollars: ZERO_DOLLARS,
    line8AdditionalIncomeDollars: ZERO_DOLLARS,
    form2555Line45ExclusionDollars: ZERO_DOLLARS,
    eligibleAdjustmentsExcludingHousingDollars: ZERO_DOLLARS,
  };
  const ssaMfsArgs = {
    input: c.ssaMfs,
    ruleset: rs2025,
    line1zTotalWagesDollars: wholeDollars(15_000),
    line2aTaxExemptInterestDollars: ZERO_DOLLARS,
    line2bTaxableInterestDollars: ZERO_DOLLARS,
    line3bOrdinaryDividendsDollars: ZERO_DOLLARS,
    line4bTaxableIraDistributionsDollars: ZERO_DOLLARS,
    line5bTaxablePensionsAnnuitiesDollars: ZERO_DOLLARS,
    line7aCapitalGainDistributionsDollars: ZERO_DOLLARS,
    line8AdditionalIncomeDollars: ZERO_DOLLARS,
    form2555Line45ExclusionDollars: ZERO_DOLLARS,
    eligibleAdjustmentsExcludingHousingDollars: ZERO_DOLLARS,
  };
  const sch1AArgs = { input: c.sch1ATipsSstb, ruleset: rs2026, magiDollars: wholeDollars(155_400), scheduleC: compSch1A.forms.scheduleC };
  const sch1AMfsArgs = { input: c.sch1AMfsTips, ruleset: rs2026, magiDollars: wholeDollars(60_000), scheduleC: compSch1AMfs.forms.scheduleC };
  const ccEarnedBase = { TAXPAYER: wholeDollars(14_000), SPOUSE: ZERO_DOLLARS };
  const ccPartIII = computeForm2441PartIIIDcap({ input: c.cc2441_26, ruleset: rs2026, earnedIncomeByOwner: ccEarnedBase });
  const ccArgs = { input: c.cc2441_26, ruleset: rs2026, partIII: ccPartIII, agiDollars: wholeDollars(14_000), taxLimitBefore2441Dollars: wholeDollars(5_000), earnedIncomeByOwner: ccEarnedBase };
  const f461Args = { input: c.k1Case, ruleset: rs2026, scheduleC: compK1.forms.scheduleC!, form4797: computeForm4797Tier5({ input: c.k1Case, ruleset: rs2026 }), scheduleEBusinessNetDollars: wholeDollars(-40_000), scheduleD: compK1.forms.scheduleD! };
  const comp5329 = calculateReturn(c.f5329Case);
  const pass1_5329 = computePass1Baseline({ input: c.f5329Case, ruleset: rs2026 });
  const tradIra5329 = computeTraditionalIraTier4({ input: c.f5329Case, ruleset: rs2026, provisionalAgiBeforeIraAndSliDollars: wholeDollars(50_000), pass1: pass1_5329 });
  const f5329Args = { input: c.f5329Case, ruleset: rs2026, form8889: comp5329.forms.form8889!, traditionalIra: tradIra5329, form8606: comp5329.forms.form8606! };

  const baseSsa50 = JSON.stringify(computeSocialSecurityTier4(ssa50Args));
  const baseSsa85 = JSON.stringify(computeSocialSecurityTier4(ssa85Args));
  const baseSsaMfs = JSON.stringify(computeSocialSecurityTier4(ssaMfsArgs));

  const baseSch1A = JSON.stringify(computeSchedule1ATier4(sch1AArgs));
  const baseSch1AMfs = JSON.stringify(computeSchedule1ATier4(sch1AMfsArgs));

  const baseEd26 = computeEducatorExpensesTier4(c.educator26, rs2026);
  const pass1Ira = computePass1Baseline({ input: c.iraPhaseout, ruleset: rs2025 });
  const baseIra = JSON.stringify(computeTraditionalIraTier4({ input: c.iraPhaseout, ruleset: rs2025, provisionalAgiBeforeIraAndSliDollars: wholeDollars(84_000), pass1: pass1Ira }));
  const baseSavers50 = JSON.stringify(computeForm8880Tier4({ input: c.savers50, ruleset: rs2025, agiDollars: wholeDollars(22_000), form2555ExcludedDollars: ZERO_DOLLARS, taxLimitBeforeSaversDollars: wholeDollars(2_000) }));
  const baseSavers20 = JSON.stringify(computeForm8880Tier4({ input: c.savers20, ruleset: rs2025, agiDollars: wholeDollars(24_500), form2555ExcludedDollars: ZERO_DOLLARS, taxLimitBeforeSaversDollars: wholeDollars(2_000) }));
  const baseEic0 = JSON.stringify(computeScheduleEicTier4({ input: c.eic0_25, ruleset: rs2025, earnedIncomeDollars: wholeDollars(12_000), agiDollars: wholeDollars(12_000), investmentIncomeDollars: ZERO_DOLLARS }));
  const baseEicIn = JSON.stringify(computeScheduleEicTier4({ input: c.eicPhaseIn, ruleset: rs2025, earnedIncomeDollars: wholeDollars(5_000), agiDollars: wholeDollars(5_000), investmentIncomeDollars: ZERO_DOLLARS }));
  const baseEic3 = JSON.stringify(computeScheduleEicTier4({ input: c.eic3_26, ruleset: rs2026, earnedIncomeDollars: wholeDollars(24_000), agiDollars: wholeDollars(24_000), investmentIncomeDollars: ZERO_DOLLARS }));

  const eic0PlateauArgs = { input: c.eic0_25, ruleset: rs2025, earnedIncomeDollars: wholeDollars(9_000), agiDollars: wholeDollars(9_000), investmentIncomeDollars: ZERO_DOLLARS };
  const baseEic0Plateau = JSON.stringify(computeScheduleEicTier4(eic0PlateauArgs));
  const eduArgs = { input: c.edu8863, ruleset: rs2026, agiDollars: wholeDollars(82_000), form2555ExcludedDollars: ZERO_DOLLARS, taxLimitBefore8863Dollars: wholeDollars(5_000) };
  const f8829Args = { input: c.f8829Case, ruleset: rs2026, tentativeProfitByBizRef: { bz_8829: wholeDollars(4_000) } };

  const baseCc = JSON.stringify(computeForm2441PartIICredit(ccArgs));
  const baseEdu = JSON.stringify(computeForm8863Tier4(eduArgs));
  const baseAca26 = JSON.stringify(computeForm8962Tier4({ input: c.aca26, ruleset: rs2026, agiDollars: wholeDollars(70_000), line2aTaxExemptInterestDollars: ZERO_DOLLARS, untaxedSocialSecurityDollars: ZERO_DOLLARS, form2555ExcludedDollars: ZERO_DOLLARS }));
  const baseAca25 = JSON.stringify(computeForm8962Tier4({ input: c.aca25, ruleset: rs2025, agiDollars: wholeDollars(70_000), line2aTaxExemptInterestDollars: ZERO_DOLLARS, untaxedSocialSecurityDollars: ZERO_DOLLARS, form2555ExcludedDollars: ZERO_DOLLARS }));
  const base5329 = JSON.stringify(computeForm5329Tier4(f5329Args));

  const base4562 = JSON.stringify(computeForm4562Tier5({ input: c.f4562Case, ruleset: rs2026, businessIncomeBeforeSec179Dollars: wholeDollars(60_000) }));
  const base8829 = JSON.stringify(computeForm8829Tier5(f8829Args));
  const base4797 = JSON.stringify(computeForm4797Tier5({ input: c.f4797Case, ruleset: rs2026 }));

  const baseK1 = JSON.stringify(computeScheduleK1Layers1And2(c.k1Case, rs2026));
  const base461 = JSON.stringify(computeForm461Tier6(f461Args));

  const baseIso = JSON.stringify(computeForm3921IsoTier7(c.isoCase));
  const base8801 = JSON.stringify(computeForm8801Tier7({ input: c.f8801Case, ruleset: rs2026, form6251: comp8801.forms.form6251!, line22RegularTaxReducedByOtherCreditsDollars: wholeDollars(50_000) }));
  const base4952 = JSON.stringify(computeForm4952Tier7({ input: c.f4952Case, ruleset: rs2026 }));
  const base8283 = JSON.stringify(computeForm8283Tier7(c.f8283Case, rs2026));
  const base4547 = JSON.stringify(computeForm4547Tier7(c.f4547Case, rs2026));

  const baseLintSalt = codesOf(evaluateObbbaItemizedLint(c.saltPhaseoutMfj, rs2026, compSalt.forms.pass3));
  const baseLintCharity = codesOf(evaluateObbbaItemizedLint(c.charityFloor26, rs2026, compCharity.forms.pass3));
  const baseLintMfs = codesOf(evaluateObbbaItemizedLint(c.sch1AMfsTips, rs2026, compSch1AMfs.forms.pass3));
  const baseLintW3IraStandalone = codesOf(evaluateWave3Lint(c.iraPhaseout, rs2025));
  const baseLintW3Gmb = codesOf(evaluateWave3Lint(c.gamblingLint, rs2026, compGambling));
  const baseLintW4 = codesOf(evaluateWave4Lint(c.cc2441_26, rs2026, compCc));
  const baseLintW5 = codesOf(evaluateWave5BusinessAssetsLint(c.f4562Case, rs2026, compF4562));
  const baseLintW6 = codesOf(evaluateWave6PassThroughLint(c.k1Case, rs2026, compK1));
  const baseLintW7 = codesOf(evaluateWave7PolishLint(c.isoCase, rs2026, compIso));

  const calcMut = (
    id: string,
    category: Waves1To7MutationCategory,
    file: string,
    description: string,
    searchText: string,
    replaceText: string,
    evalFn: (mod: Record<string, (...args: never[]) => unknown>) => string,
    baseline: string
  ): MutantSpec => ({
    id,
    category,
    target: `@taxir/calc/dist/forms/${file}`,
    description,
    async run() {
      const mod = await importMutatedDistModuleStrict<Record<string, (...args: never[]) => unknown>>(
        '@taxir/calc',
        `./forms/${file}`,
        searchText,
        replaceText
      );
      const actual = evalFn(mod);
      return actual !== baseline ? `Output changed` : null;
    },
  });

  const lintMut = (
    id: string,
    category: Waves1To7MutationCategory,
    file: string,
    description: string,
    searchText: string,
    replaceText: string,
    evalFn: (mod: Record<string, (...args: never[]) => unknown>) => string,
    baseline: string
  ): MutantSpec => ({
    id,
    category,
    target: `@taxir/lint/dist/rules/${file}`,
    description,
    async run() {
      const mod = await importMutatedDistModuleStrict<Record<string, (...args: never[]) => unknown>>(
        '@taxir/lint',
        `./rules/${file}`,
        searchText,
        replaceText
      );
      const actual = evalFn(mod);
      return actual !== baseline ? `Lint codes changed: ${actual} !== ${baseline}` : null;
    },
  });

  const rulesetMut = (
    id: string,
    year: 2025 | 2026,
    description: string,
    mutator: (rs: DeepMutable<TaxYearRuleset>) => void,
    evalFn: (rs: TaxYearRuleset) => string,
    baseline: string
  ): MutantSpec => ({
    id,
    category: 'RULESET_WAVES1TO7',
    target: `@taxir/core ruleset TY ${year}`,
    description,
    async run() {
      const base = year === 2025 ? rs2025 : rs2026;
      const wrapped = (rs: TaxYearRuleset) => mutator(rs as unknown as DeepMutable<TaxYearRuleset>);
      const mutated =
        year === 2025 ? mutateRuleset2025(base, id, wrapped) : mutateRuleset2026(base, id, wrapped);
      const actual = evalFn(mutated);
      return actual !== baseline ? `Ruleset output changed` : null;
    },
  });

  const mutants: MutantSpec[] = [
    // --- Category 1: WAVE1_SSA_CALC (6 mutants) ---
    calcMut('W1-01', 'WAVE1_SSA_CALC', 'social-security.js', 'Flip tier1Rate multiplication to addition', 'const line2HalfBenefits = wholeDollarsFromBigInt(roundRationalHalfUp(BigInt(line6a) * tier1Rate, 10000n));', 'const line2HalfBenefits = wholeDollarsFromBigInt(roundRationalHalfUp(BigInt(line6a) + tier1Rate, 10000n));', (m) => JSON.stringify(m.computeSocialSecurityTier4!(ssa50Args as never)), baseSsa50),
    calcMut('W1-02', 'WAVE1_SSA_CALC', 'social-security.js', 'Invert MFS lived-apart flag check', "const mfsLivedWithSpouseApplied = filingStatus === 'MFS' && !mfsLivedApartAllYear;", "const mfsLivedWithSpouseApplied = filingStatus === 'MFS' && mfsLivedApartAllYear;", (m) => JSON.stringify(m.computeSocialSecurityTier4!(ssaMfsArgs as never)), baseSsaMfs),
    calcMut('W1-03', 'WAVE1_SSA_CALC', 'social-security.js', 'Mutate 85% cap denominator 10000n -> 20000n', 'const line17Cap = wholeDollarsFromBigInt(roundRationalHalfUp(BigInt(line6a) * tier2Rate, 10000n));', 'const line17Cap = wholeDollarsFromBigInt(roundRationalHalfUp(BigInt(line6a) * tier2Rate, 20000n));', (m) => JSON.stringify(m.computeSocialSecurityTier4!(ssa85Args as never)), baseSsa85),
    calcMut('W1-04', 'WAVE1_SSA_CALC', 'social-security.js', 'Replace minDollars with maxDollars on MFS 85% cap', 'line6b = minDollars(line15, line17Cap);', 'line6b = maxDollars(line15, line17Cap);', (m) => JSON.stringify(m.computeSocialSecurityTier4!(ssaMfsArgs as never)), baseSsaMfs),
    calcMut('W1-05', 'WAVE1_SSA_CALC', 'social-security.js', 'Add instead of subtract baseAmountDollars on Line 9', 'const line9 = maxDollars(ZERO_DOLLARS, subDollars(provisionalIncomeDollars, baseAmountDollars));', 'const line9 = maxDollars(ZERO_DOLLARS, addDollars(provisionalIncomeDollars, baseAmountDollars));', (m) => JSON.stringify(m.computeSocialSecurityTier4!(ssa50Args as never)), baseSsa50),
    calcMut('W1-06', 'WAVE1_SSA_CALC', 'social-security.js', 'Add instead of subtract additionalBaseAmountDollars on Line 11', 'const line11 = maxDollars(ZERO_DOLLARS, subDollars(line9, additionalBaseAmountDollars));', 'const line11 = maxDollars(ZERO_DOLLARS, addDollars(line9, additionalBaseAmountDollars));', (m) => JSON.stringify(m.computeSocialSecurityTier4!(ssa85Args as never)), baseSsa85),

    // --- Category 2: WAVE2_SCH1A_CALC_LINT (8 mutants) ---
    calcMut('W2-01', 'WAVE2_SCH1A_CALC_LINT', 'sch-1a.js', 'Drop ceil rounding (-1n -> +0n) in Schedule 1-A phaseout step', 'const steps = (BigInt(excessMagiDollars) + inc - 1n) / inc;', 'const steps = BigInt(excessMagiDollars) / inc;', (m) => JSON.stringify(m.computeSchedule1ATier4!(sch1AArgs as never)), baseSch1A),
    calcMut('W2-02', 'WAVE2_SCH1A_CALC_LINT', 'sch-1a.js', 'Disable MFS tips disqualification flag', "const tipsMfsDisqualified = filingStatus === 'MFS' && hasAnyRawTips;", "const tipsMfsDisqualified = false;", (m) => JSON.stringify(m.computeSchedule1ATier4!(sch1AMfsArgs as never)), baseSch1AMfs),
    calcMut('W2-03', 'WAVE2_SCH1A_CALC_LINT', 'sch-1a.js', 'Invert SSTB business tip disqualification check', 'if (biz !== undefined && biz.isSstbInd) {', 'if (biz !== undefined && !biz.isSstbInd) {', (m) => JSON.stringify(m.computeSchedule1ATier4!(sch1AArgs as never)), baseSch1A),
    calcMut('W2-04', 'WAVE2_SCH1A_CALC_LINT', 'sch-1a.js', 'Replace minDollars with maxDollars on business tip net profit cap', 'const colXiii = minDollars(colVNetProfit, colXiiReported);', 'const colXiii = maxDollars(colVNetProfit, colXiiReported);', (m) => JSON.stringify(m.computeSchedule1ATier4!(sch1AArgs as never)), baseSch1A),
    lintMut('W2-05', 'WAVE2_SCH1A_CALC_LINT', 'obbba-itemized.js', 'Flip SALT cap phaseout comparison operator', 'if (effectiveCap < baseCap && totalSaltPaid > effectiveCap) {', 'if (effectiveCap < baseCap && totalSaltPaid < effectiveCap) {', (m) => codesOf(m.evaluateObbbaItemizedLint!(c.saltPhaseoutMfj as never, rs2026 as never, compSalt.forms.pass3 as never) as readonly { code: string }[]), baseLintSalt),
    lintMut('W2-06', 'WAVE2_SCH1A_CALC_LINT', 'obbba-itemized.js', 'Disable missing Line 8b lender ref check', 'if (line8bCents > 0 && lenderRef === undefined) {', 'if (line8bCents > 0 && lenderRef !== undefined) {', (m) => codesOf(m.evaluateObbbaItemizedLint!(c.sch1AMfsTips as never, rs2026 as never, compSch1AMfs.forms.pass3 as never) as readonly { code: string }[]), baseLintMfs),
    lintMut('W2-07', 'WAVE2_SCH1A_CALC_LINT', 'obbba-itemized.js', 'Invert MFS Schedule 1-A tips lint guard', "if (input.header.filingStatus !== 'MFS') {", "if (input.header.filingStatus === 'MFS') {", (m) => codesOf(m.evaluateObbbaItemizedLint!(c.sch1AMfsTips as never, rs2026 as never, compSch1AMfs.forms.pass3 as never) as readonly { code: string }[]), baseLintMfs),
    lintMut('W2-08', 'WAVE2_SCH1A_CALC_LINT', 'obbba-itemized.js', 'Disable charitable 0.5% floor carryover lint check', 'if (ruleset.scheduleA.charitableAgiFloorBps.value <= 0) {', 'if (ruleset.scheduleA.charitableAgiFloorBps.value >= 0) {', (m) => codesOf(m.evaluateObbbaItemizedLint!(c.charityFloor26 as never, rs2026 as never, compCharity.forms.pass3 as never) as readonly { code: string }[]), baseLintCharity),

    // --- Category 3: WAVE3_SCH1_8880_EIC_CALC_LINT (10 mutants) ---
    calcMut('W3-01', 'WAVE3_SCH1_8880_EIC_CALC_LINT', 'sch1-adjustments.js', 'Replace minDollars with maxDollars on educator expense cap', 'const tpAllowed = minDollars(tpRaw, maxPerPerson);', 'const tpAllowed = maxDollars(tpRaw, maxPerPerson);', (m) => String(m.computeEducatorExpensesTier4!(c.educator26 as never, rs2026 as never)), String(baseEd26)),
    calcMut('W3-02', 'WAVE3_SCH1_8880_EIC_CALC_LINT', 'sch1-adjustments.js', 'Invert IRA phaseout lower bound', 'if (magiDollars <= startDollars) {', 'if (magiDollars >= startDollars) {', (m) => JSON.stringify(m.computeTraditionalIraTier4!({ input: c.iraPhaseout, ruleset: rs2025, provisionalAgiBeforeIraAndSliDollars: wholeDollars(84_000), pass1: pass1Ira } as never)), baseIra),
    calcMut('W3-03', 'WAVE3_SCH1_8880_EIC_CALC_LINT', 'sch1-adjustments.js', 'Invert IRA phaseout upper bound', 'if (magiDollars >= endDollars) {', 'if (magiDollars <= endDollars) {', (m) => JSON.stringify(m.computeTraditionalIraTier4!({ input: c.iraPhaseout, ruleset: rs2025, provisionalAgiBeforeIraAndSliDollars: wholeDollars(84_000), pass1: pass1Ira } as never)), baseIra),
    calcMut('W3-04', 'WAVE3_SCH1_8880_EIC_CALC_LINT', 'f8880.js', "Flip Saver's Credit 50% threshold check", 'const creditRateBps = magiDollars <= thresholds.rate50MaxDollars', 'const creditRateBps = magiDollars > thresholds.rate50MaxDollars', (m) => JSON.stringify(m.computeForm8880Tier4!({ input: c.savers50, ruleset: rs2025, agiDollars: wholeDollars(22_000), form2555ExcludedDollars: ZERO_DOLLARS, taxLimitBeforeSaversDollars: wholeDollars(2_000) } as never)), baseSavers50),
    calcMut('W3-05', 'WAVE3_SCH1_8880_EIC_CALC_LINT', 'f8880.js', "Flip Saver's Credit 20% threshold check", ': magiDollars <= thresholds.rate20MaxDollars', ': magiDollars > thresholds.rate20MaxDollars', (m) => JSON.stringify(m.computeForm8880Tier4!({ input: c.savers20, ruleset: rs2025, agiDollars: wholeDollars(24_500), form2555ExcludedDollars: ZERO_DOLLARS, taxLimitBeforeSaversDollars: wholeDollars(2_000) } as never)), baseSavers20),
    calcMut('W3-06', 'WAVE3_SCH1_8880_EIC_CALC_LINT', 'sch-eic.js', 'Drop EIC midpoint averaging (low + high -> low * 2n)', 'const midTwice = low + high;', 'const midTwice = low * 2n;', (m) => JSON.stringify(m.computeScheduleEicTier4!({ input: c.eic0_25, ruleset: rs2025, earnedIncomeDollars: wholeDollars(12_000), agiDollars: wholeDollars(12_000), investmentIncomeDollars: ZERO_DOLLARS } as never)), baseEic0),
    calcMut('W3-07', 'WAVE3_SCH1_8880_EIC_CALC_LINT', 'sch-eic.js', 'Flip EIC phase-in comparison operator', 'if (midTwice < eiAmtTwice) {', 'if (midTwice > eiAmtTwice) {', (m) => JSON.stringify(m.computeScheduleEicTier4!({ input: c.eicPhaseIn, ruleset: rs2025, earnedIncomeDollars: wholeDollars(5_000), agiDollars: wholeDollars(5_000), investmentIncomeDollars: ZERO_DOLLARS } as never)), baseEicIn),
    calcMut('W3-08', 'WAVE3_SCH1_8880_EIC_CALC_LINT', 'sch-eic.js', 'Flip EIC plateau comparison operator', 'if (midTwice <= poStartTwice) {', 'if (midTwice >= poStartTwice) {', (m) => JSON.stringify(m.computeScheduleEicTier4!({ input: c.eic0_25, ruleset: rs2025, earnedIncomeDollars: wholeDollars(12_000), agiDollars: wholeDollars(12_000), investmentIncomeDollars: ZERO_DOLLARS } as never)), baseEic0),
    lintMut('W3-09', 'WAVE3_SCH1_8880_EIC_CALC_LINT', 'wave3-sch1-f8880-eic.js', 'Invert IRA combined excess lint check', 'if (combinedDollars > limit) {', 'if (combinedDollars < limit) {', (m) => codesOf(m.evaluateWave3Lint!(c.iraPhaseout as never, rs2025 as never) as readonly { code: string }[]), baseLintW3IraStandalone),
    lintMut('W3-10', 'WAVE3_SCH1_8880_EIC_CALC_LINT', 'wave3-sch1-f8880-eic.js', 'Disable gambling loss cap lint check', 'if (rawLossesCents <= 0) {', 'if (rawLossesCents >= 0) {', (m) => codesOf(m.evaluateWave3Lint!(c.gamblingLint as never, rs2026 as never, compGambling as never) as readonly { code: string }[]), baseLintW3Gmb),

    // --- Category 4: WAVE4_CREDITS_PENALTIES_CALC_LINT (8 mutants) ---
    calcMut('W4-01', 'WAVE4_CREDITS_PENALTIES_CALC_LINT', 'f2441.js', 'Change 2+ qualifying person deemed-income threshold from 2 to 3', 'const monthlyDeemed = qualifyingPersonsCount >= 2', 'const monthlyDeemed = qualifyingPersonsCount >= 3', (m) => JSON.stringify(m.computeForm2441PartIICredit!(ccArgs as never)), baseCc),
    calcMut('W4-02', 'WAVE4_CREDITS_PENALTIES_CALC_LINT', 'f2441.js', 'Flip lower-earning spouse tie-breaker in Form 2441 deemed income', 'if (baseEarned.TAXPAYER <= baseEarned.SPOUSE) {', 'if (baseEarned.TAXPAYER >= baseEarned.SPOUSE) {', (m) => JSON.stringify(m.computeForm2441PartIICredit!(ccArgs as never)), baseCc),
    calcMut('W4-03', 'WAVE4_CREDITS_PENALTIES_CALC_LINT', 'f8863.js', 'Flip Form 8863 phaseout remaining fraction', 'const remaining = BigInt(endDollars) - BigInt(magiDollars);', 'const remaining = BigInt(magiDollars) - BigInt(startDollars);', (m) => JSON.stringify(m.computeForm8863Tier4!(eduArgs as never)), baseEdu),
    calcMut('W4-04', 'WAVE4_CREDITS_PENALTIES_CALC_LINT', 'f8863.js', 'Invert Form 8863 phaseout upper bound', 'if (magiDollars >= endDollars) {', 'if (magiDollars <= endDollars) {', (m) => JSON.stringify(m.computeForm8863Tier4!(eduArgs as never)), baseEdu),
    calcMut('W4-05', 'WAVE4_CREDITS_PENALTIES_CALC_LINT', 'f8962.js', 'Shift TY 2026 400% FPL cliff check from 401 to 500', 'const isOver400Cliff = rules.enforce400FplCliff.value && fplPercentageLine5 >= 401;', 'const isOver400Cliff = rules.enforce400FplCliff.value && fplPercentageLine5 >= 500;', (m) => JSON.stringify(m.computeForm8962Tier4!({ input: c.aca26, ruleset: rs2026, agiDollars: wholeDollars(70_000), line2aTaxExemptInterestDollars: ZERO_DOLLARS, untaxedSocialSecurityDollars: ZERO_DOLLARS, form2555ExcludedDollars: ZERO_DOLLARS } as never)), baseAca26),
    calcMut('W4-06', 'WAVE4_CREDITS_PENALTIES_CALC_LINT', 'f8962.js', 'Disable 400% FPL raw check multiplier (4n -> 6n)', 'if (BigInt(householdIncomeLine3Dollars) > BigInt(fplLine4Dollars) * 4n) {', 'if (BigInt(householdIncomeLine3Dollars) > BigInt(fplLine4Dollars) * 6n) {', (m) => JSON.stringify(m.computeForm8962Tier4!({ input: c.aca26, ruleset: rs2026, agiDollars: wholeDollars(70_000), line2aTaxExemptInterestDollars: ZERO_DOLLARS, untaxedSocialSecurityDollars: ZERO_DOLLARS, form2555ExcludedDollars: ZERO_DOLLARS } as never)), baseAca26),
    calcMut('W4-07', 'WAVE4_CREDITS_PENALTIES_CALC_LINT', 'f5329.js', 'Add instead of subtract exception amount on Form 5329 Part I', 'const taxable = maxDollars(ZERO_DOLLARS, subDollars(grossEarly, exception));', 'const taxable = maxDollars(ZERO_DOLLARS, addDollars(grossEarly, exception));', (m) => JSON.stringify(m.computeForm5329Tier4!(f5329Args as never)), base5329),
    lintMut('W4-08', 'WAVE4_CREDITS_PENALTIES_CALC_LINT', 'wave4-credits-penalties.js', 'Disable missing Form 2441 provider ID warning', 'else if (totalExpensesCents > 0 && cc.providers.length === 0) {', 'else if (totalExpensesCents > 0 && cc.providers.length < 0) {', (m) => codesOf(m.evaluateWave4Lint!(c.cc2441_26 as never, rs2026 as never, compCc as never) as readonly { code: string }[]), baseLintW4),

    // --- Category 5: WAVE5_BUSINESS_ASSETS_CALC_LINT (8 mutants) ---
    calcMut('W5-01', 'WAVE5_BUSINESS_ASSETS_CALC_LINT', 'f4562.js', 'Drop 27_5_YR from real-property check', "return recoveryClass === '27_5_YR' || recoveryClass === '39_YR';", "return recoveryClass === '39_YR';", (m) => JSON.stringify(m.computeForm4562Tier5!({ input: c.f4562Case, ruleset: rs2026, businessIncomeBeforeSec179Dollars: wholeDollars(60_000) } as never)), base4562),
    calcMut('W5-02', 'WAVE5_BUSINESS_ASSETS_CALC_LINT', 'f4562.js', 'Replace minDollars with maxDollars on § 179 dollar limit', 'let sec179TentativeLine9 = minDollars(elected179Dollars, remainingLine5DollarLimit);', 'let sec179TentativeLine9 = maxDollars(elected179Dollars, remainingLine5DollarLimit);', (m) => JSON.stringify(m.computeForm4562Tier5!({ input: c.f4562Case, ruleset: rs2026, businessIncomeBeforeSec179Dollars: wholeDollars(60_000) } as never)), base4562),
    calcMut('W5-03', 'WAVE5_BUSINESS_ASSETS_CALC_LINT', 'f4562.js', 'Add instead of subtract prior depreciation from remaining basis', 'const maxRemainingBasisDollars = maxDollars(ZERO_DOLLARS, subDollars(businessBasisDollars, priorDepDollars));', 'const maxRemainingBasisDollars = maxDollars(ZERO_DOLLARS, addDollars(businessBasisDollars, priorDepDollars));', (m) => JSON.stringify(m.computeForm4562Tier5!({ input: c.f4562Case, ruleset: rs2026, businessIncomeBeforeSec179Dollars: wholeDollars(60_000) } as never)), base4562),
    calcMut('W5-04', 'WAVE5_BUSINESS_ASSETS_CALC_LINT', 'f8829.js', 'Replace minDollars with maxDollars on Form 8829 Tier 2 operating cap', 'const tier2AllowableOperatingLine26Dollars = minDollars(line15Dollars, operatingPoolLine25Dollars);', 'const tier2AllowableOperatingLine26Dollars = maxDollars(line15Dollars, operatingPoolLine25Dollars);', (m) => JSON.stringify(m.computeForm8829Tier5!(f8829Args as never)), base8829),
    calcMut('W5-05', 'WAVE5_BUSINESS_ASSETS_CALC_LINT', 'f8829.js', 'Add instead of subtract Tier 1 mortgage/taxes from tentative profit', 'const line15Dollars = maxDollars(ZERO_DOLLARS, subDollars(tentativeProfitLine8Dollars, tier1MortgageAndTaxesLine14Dollars));', 'const line15Dollars = maxDollars(ZERO_DOLLARS, addDollars(tentativeProfitLine8Dollars, tier1MortgageAndTaxesLine14Dollars));', (m) => JSON.stringify(m.computeForm8829Tier5!(f8829Args as never)), base8829),
    calcMut('W5-06', 'WAVE5_BUSINESS_ASSETS_CALC_LINT', 'f4797.js', 'Skip depreciation subtraction on Form 4797 adjusted basis', 'const adjBasisBig = costBig > depAllowedBig ? costBig - depAllowedBig : 0n;', 'const adjBasisBig = costBig;', (m) => JSON.stringify(m.computeForm4797Tier5!({ input: c.f4797Case, ruleset: rs2026 } as never)), base4797),
    calcMut('W5-07', 'WAVE5_BUSINESS_ASSETS_CALC_LINT', 'f4797.js', 'Flip sign of Form 4797 realized gain/loss', 'const realizedBig = netProceedsBig - adjBasisBig;', 'const realizedBig = adjBasisBig - netProceedsBig;', (m) => JSON.stringify(m.computeForm4797Tier5!({ input: c.f4797Case, ruleset: rs2026 } as never)), base4797),
    lintMut('W5-08', 'WAVE5_BUSINESS_ASSETS_CALC_LINT', 'wave5-business-assets.js', 'Invert <= 50% listed property warning condition', "if (asset.listedPropertyType !== 'NONE' && asset.businessUseBps <= minListedBps) {", "if (asset.listedPropertyType !== 'NONE' && asset.businessUseBps > minListedBps) {", (m) => codesOf(m.evaluateWave5BusinessAssetsLint!(c.f4562Case as never, rs2026 as never, compF4562 as never) as readonly { code: string }[]), baseLintW5),

    // --- Category 6: WAVE6_PASSTHROUGH_CALC_LINT (8 mutants) ---
    calcMut('W6-01', 'WAVE6_PASSTHROUGH_CALC_LINT', 'sch-k1.js', 'Add instead of subtract stock basis used in Form 7203', 'form7203EndingStockBasisDollars = subDollars(effectiveStockBasis, stockUsed);', 'form7203EndingStockBasisDollars = addDollars(effectiveStockBasis, stockUsed);', (m) => JSON.stringify(m.computeScheduleK1Layers1And2!(c.k1Case as never, rs2026 as never)), baseK1),
    calcMut('W6-02', 'WAVE6_PASSTHROUGH_CALC_LINT', 'sch-k1.js', 'Add instead of subtract Layer 2 at-risk loss allowed', 'afterLayer2NetDollars = subDollars(l1PositiveNet, atRiskAllowedLossDollars);', 'afterLayer2NetDollars = addDollars(l1PositiveNet, atRiskAllowedLossDollars);', (m) => JSON.stringify(m.computeScheduleK1Layers1And2!(c.k1Case as never, rs2026 as never)), baseK1),
    calcMut('W6-03', 'WAVE6_PASSTHROUGH_CALC_LINT', 'sch-k1.js', 'Add instead of subtract prior absorbed passive loss', 'entityLeftoverPriorFor8582Dollars = subDollars(priorPassiveDollars, formerPassivePriorAbsorbedDollars);', 'entityLeftoverPriorFor8582Dollars = addDollars(priorPassiveDollars, formerPassivePriorAbsorbedDollars);', (m) => JSON.stringify(m.computeScheduleK1Layers1And2!(c.k1Case as never, rs2026 as never)), baseK1),
    calcMut('W6-04', 'WAVE6_PASSTHROUGH_CALC_LINT', 'f461.js', 'Replace minDollars with maxDollars on Form 461 capital gain cap', 'const netCapGainAllowedDollars = minDollars(businessNetCapGainInputDollars, maxDollars(ZERO_DOLLARS, scheduleD.combinedNetGainOrLossDollars));', 'const netCapGainAllowedDollars = maxDollars(businessNetCapGainInputDollars, maxDollars(ZERO_DOLLARS, scheduleD.combinedNetGainOrLossDollars));', (m) => JSON.stringify(m.computeForm461Tier6!(f461Args as never)), base461),
    calcMut('W6-05', 'WAVE6_PASSTHROUGH_CALC_LINT', 'f461.js', 'Add instead of subtract Form 461 filing threshold', '? subDollars(wholeDollarsFromBigInt(-BigInt(aggregateTradeBusinessIncomeOrLossDollars)), filingStatusThresholdDollars)', '? addDollars(wholeDollarsFromBigInt(-BigInt(aggregateTradeBusinessIncomeOrLossDollars)), filingStatusThresholdDollars)', (m) => JSON.stringify(m.computeForm461Tier6!(f461Args as never)), base461),
    lintMut('W6-06', 'WAVE6_PASSTHROUGH_CALC_LINT', 'wave6-pass-through.js', 'Disable SSTB QBI aggregation error', 'if (bizByRef.get(ref)?.isSstbInd === true) {', 'if (bizByRef.get(ref)?.isSstbInd === false) {', (m) => codesOf(m.evaluateWave6PassThroughLint!(c.k1Case as never, rs2026 as never, compK1 as never) as readonly { code: string }[]), baseLintW6),
    lintMut('W6-07', 'WAVE6_PASSTHROUGH_CALC_LINT', 'wave6-pass-through.js', 'Lower QBI aggregation minimum members pointer guard from 2 to 1', 'if (totalMembers < 2) {', 'if (totalMembers < 1) {', (m) => JSON.stringify(m.evaluateWave6PassThroughLint!(c.k1Case as never, rs2026 as never, compK1 as never)), JSON.stringify(evaluateWave6PassThroughLint(c.k1Case, rs2026, compK1))),
    lintMut('W6-08', 'WAVE6_PASSTHROUGH_CALC_LINT', 'wave6-pass-through.js', 'Flip K-1 qualified > ordinary dividend check', 'if (k1.qualifiedDividendsCents > k1.ordinaryDividendsCents) {', 'if (k1.qualifiedDividendsCents < k1.ordinaryDividendsCents) {', (m) => codesOf(m.evaluateWave6PassThroughLint!(c.k1Case as never, rs2026 as never, compK1 as never) as readonly { code: string }[]), baseLintW6),

    // --- Category 7: WAVE7_POLISH_CALC_LINT (11 mutants) ---
    calcMut('W7-01', 'WAVE7_POLISH_CALC_LINT', 'f3921.js', 'Invert same-year ISO exercise & sale check', 'const sameYearExerciseAndSale = exerciseYear === taxYear;', 'const sameYearExerciseAndSale = exerciseYear !== taxYear;', (m) => JSON.stringify(m.computeForm3921IsoTier7!(c.isoCase as never)), baseIso),
    calcMut('W7-02', 'WAVE7_POLISH_CALC_LINT', 'f3921.js', 'Swap Form 8949 box A/D for ISO disposition', "form8949BoxCategory = term === 'SHORT_TERM' ? 'A' : 'D';", "form8949BoxCategory = term === 'SHORT_TERM' ? 'D' : 'A';", (m) => JSON.stringify(m.computeForm3921IsoTier7!(c.isoCase as never)), baseIso),
    calcMut('W7-03', 'WAVE7_POLISH_CALC_LINT', 'f8801.js', 'Add instead of subtract AMT exemption on Form 8801', 'const taxableExcess = maxDollars(ZERO_DOLLARS, subDollars(amti, exemption));', 'const taxableExcess = maxDollars(ZERO_DOLLARS, addDollars(amti, exemption));', (m) => JSON.stringify(m.computeForm8801Tier7!({ input: c.f8801Case, ruleset: rs2026, form6251: comp8801.forms.form6251!, line22RegularTaxReducedByOtherCreditsDollars: wholeDollars(50_000) } as never)), base8801),
    calcMut('W7-04', 'WAVE7_POLISH_CALC_LINT', 'f4952.js', 'Replace minDollars with maxDollars on Form 4952 Line 4g cap', 'const line4gElectedQualifiedDividendsAndLtcgDollars = minDollars(rawElectedDollars, electedCapPool);', 'const line4gElectedQualifiedDividendsAndLtcgDollars = maxDollars(rawElectedDollars, electedCapPool);', (m) => JSON.stringify(m.computeForm4952Tier7!({ input: c.f4952Case, ruleset: rs2026 } as never)), base4952),
    calcMut('W7-05', 'WAVE7_POLISH_CALC_LINT', 'f4952.js', 'Replace minDollars with maxDollars on Form 4952 Line 8 NII cap', 'const line8DeductibleInvestmentInterestDollars = minDollars(line3TotalInvestmentInterestDollars, line6NetInvestmentIncomeDollars);', 'const line8DeductibleInvestmentInterestDollars = maxDollars(line3TotalInvestmentInterestDollars, line6NetInvestmentIncomeDollars);', (m) => JSON.stringify(m.computeForm4952Tier7!({ input: c.f4952Case, ruleset: rs2026 } as never)), base4952),
    calcMut('W7-06', 'WAVE7_POLISH_CALC_LINT', 'f8283.js', 'Invert publicly traded securities exemption on Form 8283', "const isPublicStock = g.propertyCategory === 'PUBLICLY_TRADED_SECURITIES';", "const isPublicStock = g.propertyCategory !== 'PUBLICLY_TRADED_SECURITIES';", (m) => JSON.stringify(m.computeForm8283Tier7!(c.f8283Case as never, rs2026 as never)), base8283),
    calcMut('W7-07', 'WAVE7_POLISH_CALC_LINT', 'f8283.js', 'Flip qualified appraisal threshold check on Form 8283', 'const requiresQualifiedAppraisal = !isPublicStock && netFmvDollars > appraisalThresholdDollars;', 'const requiresQualifiedAppraisal = !isPublicStock && netFmvDollars < appraisalThresholdDollars;', (m) => JSON.stringify(m.computeForm8283Tier7!(c.f8283Case as never, rs2026 as never)), base8283),
    calcMut('W7-08', 'WAVE7_POLISH_CALC_LINT', 'f4547.js', 'Add instead of subtract annual limit for Trump Account excess', 'const excessContributionDollars = maxDollars(ZERO_DOLLARS, subDollars(nonExemptContributionsDollars, annualLimitDollars));', 'const excessContributionDollars = maxDollars(ZERO_DOLLARS, addDollars(nonExemptContributionsDollars, annualLimitDollars));', (m) => JSON.stringify(m.computeForm4547Tier7!(c.f4547Case as never, rs2026 as never)), base4547),
    calcMut('W7-09', 'WAVE7_POLISH_CALC_LINT', 'f4547.js', 'Add instead of subtract § 128 employer cap on Form 4547', 'const employerExcessOverCapDollars = maxDollars(ZERO_DOLLARS, subDollars(employerDollars, employerCapDollars));', 'const employerExcessOverCapDollars = maxDollars(ZERO_DOLLARS, addDollars(employerDollars, employerCapDollars));', (m) => JSON.stringify(m.computeForm4547Tier7!(c.f4547Case as never, rs2026 as never)), base4547),
    lintMut('W7-10', 'WAVE7_POLISH_CALC_LINT', 'wave7-polish.js', 'Raise Form 3921 W-2 mismatch tolerance 100n -> 10000000n', 'if (diff > centsFromBigInt(100n)) {', 'if (diff > centsFromBigInt(10000000n)) {', (m) => codesOf(m.evaluateWave7PolishLint!(c.isoCase as never, rs2026 as never, compIso as never) as readonly { code: string }[]), baseLintW7),
    lintMut('W7-11', 'WAVE7_POLISH_CALC_LINT', 'wave7-polish.js', 'Disable Form 3921 invalid date order error', 'if (invalidExerciseOrder || invalidSaleOrder) {', 'if (invalidExerciseOrder && invalidSaleOrder) {', (m) => codesOf(m.evaluateWave7PolishLint!(c.isoCase as never, rs2026 as never, compIso as never) as readonly { code: string }[]), baseLintW7),

    // --- Category 8: RULESET_WAVES1TO7 (11 mutants across TY 2025 & TY 2026) ---
    rulesetMut('RS-01', 2025, 'Mutate TY25 SS base amount Single ($25k -> $20k)', (rs) => { rs.socialSecurity.baseAmountSingleOrHohOrQssOrMfsApartDollars.value = wholeDollars(20_000); }, (rs) => JSON.stringify(computeSocialSecurityTier4({ ...ssa50Args, ruleset: rs })), baseSsa50),
    rulesetMut('RS-02', 2026, 'Mutate TY26 Sch 1-A overtime cap Single ($12.5k -> $10k)', (rs) => { rs.schedule1A.overtime.maxDeductionByStatus.SINGLE.value = wholeDollars(10_000); }, (rs) => JSON.stringify(computeSchedule1ATier4({ ...sch1AArgs, ruleset: rs })), baseSch1A),
    rulesetMut('RS-03', 2026, 'Mutate TY26 Sch 1-A vehicle loan cap Single ($10k -> $8k)', (rs) => { rs.schedule1A.vehicleLoanInterest.maxDeductionByStatus.SINGLE.value = wholeDollars(8_000); }, (rs) => JSON.stringify(computeSchedule1ATier4({ ...sch1AArgs, ruleset: rs })), baseSch1A),
    rulesetMut('RS-04', 2026, 'Mutate TY26 educator expense cap ($350 -> $300)', (rs) => { rs.schedule1Common.educatorExpenseMaxPerPersonDollars.value = wholeDollars(300); }, (rs) => String(computeEducatorExpensesTier4(c.educator26, rs)), String(baseEd26)),
    rulesetMut('RS-05', 2025, 'Mutate TY25 EITC 0-child maxCredit ($649 -> $600)', (rs) => { rs.eitcSchedule.byQualifyingChildren[0].value.maxCreditDollars = wholeDollars(600); }, (rs) => JSON.stringify(computeScheduleEicTier4({ ...eic0PlateauArgs, ruleset: rs })), baseEic0Plateau),
    rulesetMut('RS-06', 2026, 'Mutate TY26 EITC 3-child maxCredit ($8,231 -> $8,000)', (rs) => { rs.eitcSchedule.byQualifyingChildren[3].value.maxCreditDollars = wholeDollars(8_000); }, (rs) => JSON.stringify(computeScheduleEicTier4({ input: c.eic3_26, ruleset: rs, earnedIncomeDollars: wholeDollars(24_000), agiDollars: wholeDollars(24_000), investmentIncomeDollars: ZERO_DOLLARS })), baseEic3),
    rulesetMut('RS-07', 2026, 'Mutate TY26 Form 2441 topRateBps (5000 -> 3500)', (rs) => { rs.childCare2441.topRateBps.value = rateBps(3_500); }, (rs) => JSON.stringify(computeForm2441PartIICredit({ ...ccArgs, ruleset: rs })), baseCc),
    rulesetMut('RS-08', 2026, 'Disable TY26 ACA 400% FPL cliff', (rs) => { rs.acaPtc8962.enforce400FplCliff.value = false; }, (rs) => JSON.stringify(computeForm8962Tier4({ input: c.aca26, ruleset: rs, agiDollars: wholeDollars(70_000), line2aTaxExemptInterestDollars: ZERO_DOLLARS, untaxedSocialSecurityDollars: ZERO_DOLLARS, form2555ExcludedDollars: ZERO_DOLLARS })), baseAca26),
    rulesetMut('RS-09', 2025, 'Erroneously enable TY25 ACA 400% FPL cliff', (rs) => { rs.acaPtc8962.enforce400FplCliff.value = true; }, (rs) => JSON.stringify(computeForm8962Tier4({ input: c.aca25, ruleset: rs, agiDollars: wholeDollars(70_000), line2aTaxExemptInterestDollars: ZERO_DOLLARS, untaxedSocialSecurityDollars: ZERO_DOLLARS, form2555ExcludedDollars: ZERO_DOLLARS })), baseAca25),
    rulesetMut('RS-10', 2026, 'Mutate TY26 Form 461 Single EBL limit (+10,000)', (rs) => { rs.passThroughLoss.excessBusinessLossLimitByStatus.SINGLE.value = wholeDollars(266_000); }, (rs) => JSON.stringify(computeForm461Tier6({ ...f461Args, ruleset: rs })), base461),
    rulesetMut('RS-11', 2026, 'Mutate TY26 Form 4547 annual contribution limit ($5k -> $4k)', (rs) => { rs.wave7Polish.trumpAccount4547.annualContributionLimitDollars.value = wholeDollars(4_000); }, (rs) => JSON.stringify(computeForm4547Tier7(c.f4547Case, rs)), base4547),

    // --- Silent-Tail Scope-Gate Hard-Block Mutants (2 mutants) ---
    lintMut(
      'ST-01',
      'WAVE6_PASSTHROUGH_CALC_LINT',
      'scope-gate.js',
      'Disable K-1 hasUnsupportedK1OtherCodesInd hard-block check',
      'if (k1.hasUnsupportedK1OtherCodesInd === true) {',
      'if (k1.hasUnsupportedK1OtherCodesInd === false) {',
      (m) => codesOf(m.evaluateScopeGates!(parse({ taxYear: 2026, header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' }, income: { scheduleK1: [{ k1_ref: k1Ref('k1_st'), entityType: 'PARTNERSHIP_1065', hasUnsupportedK1OtherCodesInd: true }] } }) as never) as readonly { code: string }[]),
      JSON.stringify(['ERR_UNSUPPORTED_COMPLEX_FORM'])
    ),
    lintMut(
      'ST-02',
      'WAVE7_POLISH_CALC_LINT',
      'scope-gate.js',
      'Invert COMPLEX_SCOPE_TRIGGER_MAPPINGS boolean check',
      'if (triggers[mapping.key] === true) {',
      'if (triggers[mapping.key] === false) {',
      (m) => {
        const res = m.evaluateScopeGates!(parse({ taxYear: 2026, header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' }, scopeTriggers: { hasForm6781Sec1256Contracts: true } }) as never) as readonly { code: string; pointers: readonly string[]; blockedFormIds: readonly string[] }[];
        return JSON.stringify(res.map((f) => ({ code: f.code, pointers: f.pointers, blockedFormIds: f.blockedFormIds })));
      },
      JSON.stringify([{ code: 'ERR_UNSUPPORTED_COMPLEX_FORM', pointers: ['/scopeTriggers/hasForm6781Sec1256Contracts'], blockedFormIds: ['F6781'] }])
    ),
  ];

  const results: Waves1To7MutantExecutionResult[] = [];
  for (const m of mutants) {
    let killReason: string | null;
    try {
      killReason = await m.run();
    } catch (err) {
      killReason = `Threw error: ${(err as Error).message}`;
    }
    results.push({
      id: m.id,
      category: m.category,
      target: m.target,
      description: m.description,
      killed: killReason !== null,
      ...(killReason !== null ? { killReason } : {}),
    });
  }

  const killedMutants = results.filter((r) => r.killed).length;
  const survivedIds = results.filter((r) => !r.killed).map((r) => r.id);
  const killScore = mutants.length > 0 ? killedMutants / mutants.length : 1;
  const durationMs = Math.round(performance.now() - startMs);

  const report: Waves1To7MutationAuditReport = {
    totalMutants: mutants.length,
    killedMutants,
    survivedMutants: mutants.length - killedMutants,
    killScore,
    killScorePct: Math.round(killScore * 10_000) / 100,
    durationMs,
    survivedIds,
    results,
  };

  if (options.throwOnBelowThreshold && killScore < minKillScore) {
    throw new Error(
      `Waves 1-7 mutation audit kill score ${report.killScorePct.toFixed(2)}% < required ${(minKillScore * 100).toFixed(1)}%; survived=[${survivedIds.join(', ')}]`
    );
  }

  return report;
}
