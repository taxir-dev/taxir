import * as fc from 'fast-check';
import {
  assertNoForbiddenIdentityKeys,
  bizRef,
  careProviderRef,
  cents,
  depAssetRef,
  depRef,
  employerRef,
  f1095aRef,
  f1098eRef,
  f1098tRef,
  f1099gRef,
  f1099rRef,
  FILING_STATUSES,
  gift8283Ref,
  homeOfficeRef,
  isoRef,
  k1Ref,
  payerRef,
  propDispRef,
  qbiAggRef,
  rentalRef,
  roundCentsToDollars,
  schoolRef,
  SCHEMA_VERSION,
  ssa1099Ref,
  TaxIRReturnInputSchema,
  trumpAccountRef,
  vehicleRef,
  w2gRef,
  w2Ref,
  type AgeBand,
  type CalcOptions,
  type ComputedFederalReturn,
  type FilingStatus,
  type LintReport,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
} from '@taxir/core';

export type Waves1To7CalculateFn = (
  input: TaxIRReturnInput,
  options?: CalcOptions
) => ComputedFederalReturn;

export interface Waves1To7ArbitraryOptions {
  readonly taxYears?: readonly TaxYear[];
  readonly filingStatuses?: readonly FilingStatus[];
  readonly lintClean?: boolean;
  readonly includeBoundaryProbes?: boolean;
}

export const WAVES1TO7_PROBE_KINDS = [
  'W1_W3_SSA_IRA_SLI_CIRCULARITY',
  'W2_SCH1A_TIPS_OT_VLI_SENIOR_STACK',
  'W3_EIC_SAVERS_SCH1_STACK',
  'W4_2441_8863_8880_8812_CREDIT_LIMIT_B',
  'W4_SEHI_PTC_8962_FIXED_POINT',
  'W4_F5329_PENALTIES_AND_HSA',
  'W5_4562_8829_4797_BUSINESS_STACK',
  'W6_K1_7203_8582_461_QBI_PIPELINE',
  'W7_3921_4952_6251_8801_AMT_LIFECYCLE',
  'W7_8283_4547_CHARITY_AND_TRUMP_ACCT',
] as const;

export type Waves1To7ProbeKind = (typeof WAVES1TO7_PROBE_KINDS)[number];

export interface Waves1To7BoundaryProbeOptions {
  readonly taxYears?: readonly TaxYear[];
  readonly filingStatuses?: readonly FilingStatus[];
  readonly probeKinds?: readonly Waves1To7ProbeKind[];
}

function failInv(message: string): never {
  throw new Error(`Waves 1-7 unified invariant violation: ${message}`);
}

function assertFiniteInt(value: number, label: string): void {
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    failInv(`${label} must be a finite integer, got ${value}`);
  }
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
  return {
    w2_ref: w2Ref(params.id),
    employer_ref: employerRef(params.emp),
    owner: params.owner ?? ('TAXPAYER' as const),
    box1WagesCents: cents(wagesCents),
    box2FedTaxWithheldCents: cents(Math.round(wagesCents * 0.14)),
    box3SsWagesCents: cents(ssWagesCents),
    box4SsTaxWithheldCents: cents(Math.round(ssWagesCents * 0.062)),
    box5MedicareWagesCents: cents(wagesCents),
    box6MedicareTaxWithheldCents: cents(Math.round(wagesCents * 0.0145)),
    ...(params.box10DcapDollars !== undefined && params.box10DcapDollars > 0
      ? { box10DependentCareBenefitsCents: cents(Math.round(params.box10DcapDollars * 100)) }
      : {}),
    ...(params.retirementPlanInd !== undefined ? { retirementPlanInd: params.retirementPlanInd } : {}),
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

function makeDep(id: string, ageTier: 'under_17' | 'student_19_to_23' = 'under_17') {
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

function buildProbePayload(
  kind: Waves1To7ProbeKind,
  taxYear: TaxYear,
  filingStatus: FilingStatus
): TaxIRReturnInput {
  const isMfj = filingStatus === 'MFJ';
  const needChild =
    filingStatus === 'HOH' ||
    filingStatus === 'QSS' ||
    kind === 'W3_EIC_SAVERS_SCH1_STACK' ||
    kind === 'W4_2441_8863_8880_8812_CREDIT_LIMIT_B' ||
    kind === 'W7_8283_4547_CHARITY_AND_TRUMP_ACCT';
  const dependents = needChild ? [makeDep('d_p1', 'under_17')] : [];
  if (kind === 'W4_2441_8863_8880_8812_CREDIT_LIMIT_B') {
    dependents.push(makeDep('d_p2', 'student_19_to_23'));
  }

  const baseHeader: TaxIRReturnInputRaw['header'] = {
    filingStatus,
    taxpayerAgeBand:
      kind === 'W1_W3_SSA_IRA_SLI_CIRCULARITY' || kind === 'W2_SCH1A_TIPS_OT_VLI_SENIOR_STACK'
        ? '65_or_older'
        : '24_to_54',
    ...(isMfj
      ? {
          spouseAgeBand:
            kind === 'W1_W3_SSA_IRA_SLI_CIRCULARITY' || kind === 'W2_SCH1A_TIPS_OT_VLI_SENIOR_STACK'
              ? '65_or_older'
              : '24_to_54',
        }
      : {}),
    qualifyingChildrenCount: dependents.length,
    ...(filingStatus === 'MFS' ? { mfsLivedApartAllYearInd: false } : {}),
  };

  let raw: TaxIRReturnInputRaw = {
    schemaVersion: SCHEMA_VERSION,
    taxYear,
    header: baseHeader,
    dependents,
    income: { w2: [] },
  };

  switch (kind) {
    case 'W1_W3_SSA_IRA_SLI_CIRCULARITY':
      raw = {
        ...raw,
        income: {
          w2: [makeW2({ id: 'w_p1', emp: 'e_p1', wagesDollars: 78_000, year: taxYear, retirementPlanInd: true })],
          ssa1099: [
            { ssa1099_ref: ssa1099Ref('ssa_p1'), owner: 'TAXPAYER', box5NetBenefitsCents: cents(2_600_000) },
          ],
          interest1099: [
            { payer_ref: payerRef('pi_p1'), box1InterestIncomeCents: cents(200_000), box8TaxExemptInterestCents: cents(300_000) },
          ],
        },
        adjustments: {
          traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(600_000), coveredByWorkplacePlanInd: true }],
          studentLoanInterest1098E: [
            { f1098e_ref: f1098eRef('sl_p1'), lender_ref: payerRef('slp_p1'), box1InterestPaidCents: cents(250_000) },
          ],
        },
        deductions: {
          method: 'STANDARD',
          seniorDeduction: { hasValidSsnForSeniorDeduction: true, spouseHasValidSsnForSeniorDeduction: true },
        },
      };
      break;

    case 'W2_SCH1A_TIPS_OT_VLI_SENIOR_STACK':
      raw = {
        ...raw,
        income: {
          w2: [
            makeW2({
              id: 'w_p2',
              emp: 'e_p2',
              wagesDollars: 108_000,
              year: taxYear,
              box12: [
                { code: 'TP', amountDollars: 16_000 },
                { code: 'TT', amountDollars: 11_000 },
              ],
            }),
          ],
        },
        deductions: {
          method: 'STANDARD',
          seniorDeduction: { hasValidSsnForSeniorDeduction: true, spouseHasValidSsnForSeniorDeduction: true },
          schedule1A: {
            vehicleLoanInterest: [
              { vehicle_ref: vehicleRef('v_p2'), lender_ref: payerRef('vl_p2'), box1InterestPaidCents: cents(750_000) },
            ],
          },
        },
      };
      break;

    case 'W3_EIC_SAVERS_SCH1_STACK':
      raw = {
        ...raw,
        income: {
          w2: [makeW2({ id: 'w_p3', emp: 'e_p3', wagesDollars: 24_000, year: taxYear })],
          form1099G: [
            { f1099g_ref: f1099gRef('g_p3'), payer_ref: payerRef('gp_p3'), box1UnemploymentCompensationCents: cents(350_000) },
          ],
          gamblingW2G: [
            { w2g_ref: w2gRef('wg_p3'), payer_ref: payerRef('wp_p3'), box1GrossWinningsCents: cents(120_000) },
          ],
          otherIncome: { otherIncomeLine8zCents: cents(50_000), otherIncomeLine8zCategoryCd: 'PRIZES_AWARDS' },
        },
        adjustments: {
          educatorExpenses: { taxpayerEducatorExpensesCents: cents(40_000), taxpayerIsEligibleEducatorInd: true },
        },
        credits: {
          saversCredit8880: { taxpayerAge18OrOlderInd: true, taxpayerRothIraAndAbleContributionsCents: cents(150_000) },
        },
      };
      break;

    case 'W4_2441_8863_8880_8812_CREDIT_LIMIT_B':
      raw = {
        ...raw,
        income: {
          w2: [
            makeW2({ id: 'w_p4a', emp: 'e_p4a', owner: 'TAXPAYER', wagesDollars: 38_000, year: taxYear, box10DcapDollars: 2_500 }),
            ...(isMfj ? [makeW2({ id: 'w_p4b', emp: 'e_p4b', owner: 'SPOUSE', wagesDollars: 24_000, year: taxYear })] : []),
          ],
        },
        credits: {
          childCare2441: {
            providers: [{ care_provider_ref: careProviderRef('cp_p4'), amountPaidCents: cents(550_000) }],
            qualifyingPersons: [{ dep_ref: depRef('d_p1'), expensesPaidCents: cents(550_000) }],
          },
          education8863: {
            form1098T: [
              {
                f1098t_ref: f1098tRef('t_p4'),
                school_ref: schoolRef('sc_p4'),
                studentRole: 'DEPENDENT',
                dep_ref: depRef('d_p2'),
                box1PaymentsReceivedCents: cents(450_000),
              },
            ],
            students: [
              {
                studentRole: 'DEPENDENT',
                dep_ref: depRef('d_p2'),
                f1098t_ref: f1098tRef('t_p4'),
                creditType: 'AOTC',
                under24NonrefundableAppliesInd: false,
              },
            ],
          },
          saversCredit8880: { taxpayerAge18OrOlderInd: true, taxpayerRothIraAndAbleContributionsCents: cents(180_000) },
        },
      };
      break;

    case 'W4_SEHI_PTC_8962_FIXED_POINT':
      raw = {
        ...raw,
        income: {
          scheduleC: [
            {
              biz_ref: bizRef('bz_p5'),
              principalBusinessActivityCd: '541511',
              grossReceiptsCents: cents(6_800_000),
              officeExpensesCents: cents(800_000),
            },
          ],
        },
        adjustments: {
          seHealthInsurancePremiumsCents: cents(960_000),
        },
        credits: {
          aca8962: {
            form1095A: [
              {
                f1095a_ref: f1095aRef('a_p5'),
                annualEnrollmentPremiumCents: cents(960_000),
                annualSlcspPremiumCents: cents(1_080_000),
                annualAptcPaidCents: cents(540_000),
                all12MonthsIdenticalInd: true,
              },
            ],
            marketplacePremiumsEligibleForSehiInd: true,
          },
        },
      };
      break;

    case 'W4_F5329_PENALTIES_AND_HSA':
      raw = {
        ...raw,
        income: {
          w2: [makeW2({ id: 'w_p6', emp: 'e_p6', wagesDollars: 65_000, year: taxYear })],
          retirement1099R: [
            {
              f1099r_ref: f1099rRef('r_p6'),
              payer_ref: payerRef('pr_p6'),
              box1GrossDistributionCents: cents(1_200_000),
              box2aTaxableAmountCents: cents(1_200_000),
              box7DistributionCodeTxt: '1',
            },
          ],
        },
        adjustments: {
          hsa: [{ owner: 'TAXPAYER', coverageType: 'SELF', monthsEligible: 12, directContributionsCents: cents(550_000) }],
        },
        form5329: {
          computeEarlyDistributionTaxFrom1099RInd: true,
          partVIIExcessHsa: { withdrawnOrAbsorbedCents: cents(0) },
          partIXMissedRmd: {
            requiredMinimumDistributionCents: cents(400_000),
            actualDistributionCents: cents(250_000),
            timelyCorrectedWithinWindowInd: false,
          },
        },
      };
      break;

    case 'W5_4562_8829_4797_BUSINESS_STACK':
      raw = {
        ...raw,
        income: {
          scheduleC: [
            {
              biz_ref: bizRef('bz_p7'),
              principalBusinessActivityCd: '541611',
              grossReceiptsCents: cents(12_000_000),
              officeExpensesCents: cents(1_000_000),
            },
          ],
          scheduleERentals: [
            {
              rental_ref: rentalRef('rn_p7'),
              rentsReceivedCents: cents(3_000_000),
              repairsCents: cents(500_000),
              taxesCents: cents(400_000),
            },
          ],
        },
        depreciation4562: {
          assets: [
            {
              dep_asset_ref: depAssetRef('da_p7_c'),
              activityType: 'SCHEDULE_C',
              biz_ref: bizRef('bz_p7'),
              recoveryClass: '5_YR',
              placedInServiceYear: taxYear,
              placedInServiceMonth: 4,
              costBasisCents: cents(2_000_000),
              electSection179Cents: cents(800_000),
            },
            {
              dep_asset_ref: depAssetRef('da_p7_e'),
              activityType: 'SCHEDULE_E_RENTAL',
              rental_ref: rentalRef('rn_p7'),
              recoveryClass: '27_5_YR',
              placedInServiceYear: taxYear,
              placedInServiceMonth: 6,
              costBasisCents: cents(25_000_000),
            },
          ],
        },
        homeOffice8829: [
          {
            home_office_ref: homeOfficeRef('ho_p7'),
            biz_ref: bizRef('bz_p7'),
            officeSqFt: 300,
            totalHomeSqFt: 2_000,
            indirectMortgageInterestCents: cents(1_200_000),
            indirectRealEstateTaxesCents: cents(600_000),
            indirectUtilitiesCents: cents(480_000),
          },
        ],
        businessPropertySales4797: {
          dispositions: [
            {
              prop_disp_ref: propDispRef('pd_p7'),
              activityType: 'SCHEDULE_C',
              biz_ref: bizRef('bz_p7'),
              propertyClass: 'SEC_1245_PERSONAL',
              heldMoreThanOneYearInd: true,
              grossSalesPriceCents: cents(1_800_000),
              costOrOtherBasisCents: cents(2_400_000),
              depreciationAllowedOrAllowableCents: cents(1_200_000),
            },
          ],
        },
      };
      break;

    case 'W6_K1_7203_8582_461_QBI_PIPELINE':
      raw = {
        ...raw,
        income: {
          w2: [makeW2({ id: 'w_p8', emp: 'e_p8', wagesDollars: 220_000, year: taxYear })],
          scheduleC: [
            {
              biz_ref: bizRef('bz_p8'),
              principalBusinessActivityCd: '541511',
              grossReceiptsCents: cents(9_000_000),
              w2WagesPaidForQbiCents: cents(3_000_000),
              officeExpensesCents: cents(1_500_000),
            },
          ],
          scheduleK1: [
            {
              k1_ref: k1Ref('k1_p8_s'),
              entityType: 'SCORP_1120S',
              isGeneralPartnerOrActiveLlcMemberInd: true,
              ordinaryBusinessIncomeCents: cents(-45_000_000),
              stockOrOutsideBasisBeforeLossCents: cents(20_000_000),
              shareholderDebtBasisBeforeLossCents: cents(5_000_000),
              atRiskAmountBeforeLossCents: cents(22_000_000),
              qbiW2WagesCents: cents(6_000_000),
            },
            {
              k1_ref: k1Ref('k1_p8_p'),
              entityType: 'PARTNERSHIP_1065',
              isPassiveActivityInd: true,
              ordinaryBusinessIncomeCents: cents(-10_000_000),
              netRentalRealEstateIncomeCents: cents(2_000_000),
              interestIncomeCents: cents(300_000),
              ordinaryDividendsCents: cents(400_000),
              qualifiedDividendsCents: cents(300_000),
              qbiW2WagesCents: cents(4_000_000),
            },
          ],
        },
        qbiAggregations: [
          {
            qbi_agg_ref: qbiAggRef('qa_p8'),
            bizRefs: [bizRef('bz_p8')],
            k1Refs: [k1Ref('k1_p8_s')],
          },
        ],
        excessBusinessLoss461: {
          otherBusinessIncomeOrLossCents: cents(0),
        },
      };
      break;

    case 'W7_3921_4952_6251_8801_AMT_LIFECYCLE':
      raw = {
        ...raw,
        income: {
          w2: [makeW2({ id: 'w_p9', emp: 'e_p9', wagesDollars: 240_000, year: taxYear })],
          interest1099: [{ payer_ref: payerRef('pi_p9'), box1InterestIncomeCents: cents(400_000) }],
          dividends1099: [
            { payer_ref: payerRef('pd_p9'), box1aOrdinaryDividendsCents: cents(1_000_000), box1bQualifiedDividendsCents: cents(800_000) },
          ],
          isoExercises: [
            {
              iso_ref: isoRef('iso_p9'),
              dateOptionGranted: '2022-02-01',
              dateOptionExercised: `${taxYear}-01-20`,
              exercisePricePerShareCents: cents(1_500),
              exerciseDateFmvPerShareCents: cents(7_500),
              sharesTransferredMicros: 2_000_000_000,
            },
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(2_200_000),
            mortgageInterestLine8aCents: cents(2_000_000),
            investmentInterestCents: cents(1_200_000),
          },
        },
        investmentInterest4952: {
          priorYearDisallowedInvestmentInterestCents: cents(400_000),
          electQualifiedDividendsAndLtcgCents: cents(300_000),
          otherInvestmentIncomeCents: cents(150_000),
        },
        form8801: {
          priorYearMinimumTaxCreditCarryforwardCents: cents(1_500_000),
        },
      };
      break;

    case 'W7_8283_4547_CHARITY_AND_TRUMP_ACCT':
      raw = {
        ...raw,
        income: {
          w2: [makeW2({ id: 'w_p10', emp: 'e_p10', wagesDollars: 130_000, year: taxYear })],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalRealEstateTaxCents: cents(1_200_000),
            mortgageInterestLine8aCents: cents(2_000_000),
          },
        },
        noncashCharity8283: [
          {
            gift_8283_ref: gift8283Ref('g8_p10a'),
            donee_ref: payerRef('dn_p10a'),
            propertyCategory: 'PUBLICLY_TRADED_SECURITIES',
            dateContributed: `${taxYear}-08-01`,
            donorCostOrAdjustedBasisCents: cents(300_000),
            fairMarketValueCents: cents(900_000),
          },
          {
            gift_8283_ref: gift8283Ref('g8_p10b'),
            donee_ref: payerRef('dn_p10b'),
            propertyCategory: 'CLOTHING_HOUSEHOLD',
            dateContributed: `${taxYear}-10-01`,
            donorCostOrAdjustedBasisCents: cents(200_000),
            fairMarketValueCents: cents(200_000),
            isGoodUsedConditionOrBetterInd: true,
          },
        ],
        trumpAccounts4547: [
          {
            trump_account_ref: trumpAccountRef('ta_p10'),
            dep_ref: depRef('d_p1'),
            bornInPilotWindow2025To2028Ind: true,
            electsSection6434PilotContributionInd: true,
            annualPrivateContributionCents: cents(400_000),
            employerSection128ContributionCents: cents(150_000),
          },
        ],
      };
      break;
  }

  return TaxIRReturnInputSchema.parse(raw);
}

export function arbitraryWaves1To7BoundaryProbe(
  options: Waves1To7BoundaryProbeOptions = {}
): fc.Arbitrary<TaxIRReturnInput> {
  const taxYears = options.taxYears ?? ([2025, 2026] as const);
  const filingStatuses = options.filingStatuses ?? FILING_STATUSES;
  const probeKinds = options.probeKinds ?? WAVES1TO7_PROBE_KINDS;
  return fc
    .record({
      kind: fc.constantFrom(...probeKinds),
      taxYear: fc.constantFrom(...taxYears),
      filingStatus: fc.constantFrom(...filingStatuses),
    })
    .map(({ kind, taxYear, filingStatus }) => buildProbePayload(kind, taxYear, filingStatus));
}

export function arbitraryWaves1To7UnifiedReturnInput(
  options: Waves1To7ArbitraryOptions = {}
): fc.Arbitrary<TaxIRReturnInput> {
  const taxYears = options.taxYears ?? ([2025, 2026] as const);
  const filingStatuses = options.filingStatuses ?? FILING_STATUSES;
  const lintClean = options.lintClean ?? false;
  const includeBoundaryProbes = options.includeBoundaryProbes ?? true;

  const baseArb = fc
    .record({
      taxYear: fc.constantFrom(...taxYears),
      filingStatus: fc.constantFrom(...filingStatuses),
      ageBand: fc.constantFrom<AgeBand>('24_to_54', '55_to_64', '65_or_older'),
      numDeps: fc.integer({ min: 0, max: 3 }),
      wagesDollars: fc.integer({ min: 0, max: 320_000 }),
      spWagesDollars: fc.integer({ min: 0, max: 180_000 }),
      interestDollars: fc.integer({ min: 0, max: 15_000 }),
      muniDollars: fc.integer({ min: 0, max: 8_000 }),
      ordDivDollars: fc.integer({ min: 0, max: 20_000 }),
      qualDivRatio: fc.double({ min: 0, max: 1, noNaN: true, noDefaultInfinity: true }),
      useSsa: fc.boolean(),
      ssaDollars: fc.integer({ min: 5_000, max: 36_000 }),
      useTips: fc.boolean(),
      tipsDollars: fc.integer({ min: 500, max: 28_000 }),
      useOt: fc.boolean(),
      otDollars: fc.integer({ min: 500, max: 26_000 }),
      useVli: fc.boolean(),
      vliDollars: fc.integer({ min: 500, max: 12_000 }),
      useUi: fc.boolean(),
      uiDollars: fc.integer({ min: 500, max: 12_000 }),
      useGambling: fc.boolean(),
      gamblingDollars: fc.integer({ min: 500, max: 10_000 }),
      useEducator: fc.boolean(),
      useSli: fc.boolean(),
      sliDollars: fc.integer({ min: 300, max: 4_000 }),
      useTradIra: fc.boolean(),
      iraDollars: fc.integer({ min: 500, max: 7_500 }),
      useSavers: fc.boolean(),
      useChildCare: fc.boolean(),
      careDollars: fc.integer({ min: 500, max: 8_000 }),
      dcapDollars: fc.integer({ min: 0, max: 6_000 }),
      useEdu8863: fc.boolean(),
      tuitionDollars: fc.integer({ min: 1_000, max: 10_000 }),
      useAca: fc.boolean(),
      acaSlcspDollars: fc.integer({ min: 4_000, max: 14_000 }),
      acaAptcDollars: fc.integer({ min: 0, max: 9_000 }),
      useSchC: fc.boolean(),
      schCReceiptsDollars: fc.integer({ min: 5_000, max: 140_000 }),
      schCExpDollars: fc.integer({ min: 0, max: 40_000 }),
      use4562: fc.boolean(),
      use8829: fc.boolean(),
      use4797: fc.boolean(),
      useK1: fc.boolean(),
      k1NetDollars: fc.integer({ min: -80_000, max: 120_000 }),
      k1BasisDollars: fc.integer({ min: 5_000, max: 120_000 }),
      useIso: fc.boolean(),
      isoSpreadDollars: fc.integer({ min: 0, max: 60_000 }),
      use8801: fc.boolean(),
      use4952: fc.boolean(),
      useItemized: fc.boolean(),
      use8283: fc.boolean(),
      use4547: fc.boolean(),
      useF5329: fc.boolean(),
    })
    .map((r) => {
      const isMfj = r.filingStatus === 'MFJ';
      const depCount = r.filingStatus === 'HOH' || r.filingStatus === 'QSS' ? Math.max(1, r.numDeps) : r.numDeps;
      const dependents = Array.from({ length: depCount }, (_, idx) => makeDep(`df_${idx}`));
      const box12: { code: string; amountDollars: number }[] = [];
      if (r.useTips && (!lintClean || r.filingStatus !== 'MFS')) {
        box12.push({ code: 'TP', amountDollars: r.tipsDollars });
      }
      if (r.useOt && (!lintClean || r.filingStatus !== 'MFS')) {
        box12.push({ code: 'TT', amountDollars: r.otDollars });
      }
      const w2 =
        r.wagesDollars > 0 || box12.length > 0
          ? [
              makeW2({
                id: 'wf_tp',
                emp: 'ef_tp',
                owner: 'TAXPAYER',
                wagesDollars: Math.max(r.wagesDollars, box12.length > 0 ? 15_000 : 0),
                year: r.taxYear,
                box12,
                box10DcapDollars: r.useChildCare && depCount > 0 ? r.dcapDollars : 0,
              }),
            ]
          : [];
      if (isMfj && r.spWagesDollars > 0) {
        w2.push(makeW2({ id: 'wf_sp', emp: 'ef_sp', owner: 'SPOUSE', wagesDollars: r.spWagesDollars, year: r.taxYear }));
      }
      const qualDiv = Math.round(r.ordDivDollars * r.qualDivRatio);
      const bRef = bizRef('bz_f1');
      const useSchCActual = r.useSchC || r.use4562 || r.use8829 || r.use4797;
      const useItemizedActual = r.useItemized && (!lintClean || r.filingStatus !== 'MFS');

      const raw: TaxIRReturnInputRaw = {
        schemaVersion: SCHEMA_VERSION,
        taxYear: r.taxYear,
        header: {
          filingStatus: r.filingStatus,
          taxpayerAgeBand: r.ageBand,
          ...(isMfj ? { spouseAgeBand: r.ageBand } : {}),
          qualifyingChildrenCount: depCount,
          ...(r.filingStatus === 'MFS' ? { mfsLivedApartAllYearInd: false } : {}),
        },
        dependents,
        income: {
          w2,
          ...(r.interestDollars > 0 || r.muniDollars > 0
            ? {
                interest1099: [
                  {
                    payer_ref: payerRef('pi_f'),
                    box1InterestIncomeCents: cents(r.interestDollars * 100),
                    box8TaxExemptInterestCents: cents(r.muniDollars * 100),
                  },
                ],
              }
            : {}),
          ...(r.ordDivDollars > 0
            ? {
                dividends1099: [
                  {
                    payer_ref: payerRef('pd_f'),
                    box1aOrdinaryDividendsCents: cents(r.ordDivDollars * 100),
                    box1bQualifiedDividendsCents: cents(qualDiv * 100),
                  },
                ],
              }
            : {}),
          ...(r.useSsa
            ? { ssa1099: [{ ssa1099_ref: ssa1099Ref('ssa_f'), box5NetBenefitsCents: cents(r.ssaDollars * 100) }] }
            : {}),
          ...(r.useUi
            ? { form1099G: [{ f1099g_ref: f1099gRef('g_f'), payer_ref: payerRef('gp_f'), box1UnemploymentCompensationCents: cents(r.uiDollars * 100) }] }
            : {}),
          ...(r.useGambling
            ? { gamblingW2G: [{ w2g_ref: w2gRef('wg_f'), payer_ref: payerRef('wp_f'), box1GrossWinningsCents: cents(r.gamblingDollars * 100) }] }
            : {}),
          ...(useSchCActual
            ? {
                scheduleC: [
                  {
                    biz_ref: bRef,
                    principalBusinessActivityCd: '541511',
                    grossReceiptsCents: cents(r.schCReceiptsDollars * 100),
                    officeExpensesCents: cents(r.schCExpDollars * 100),
                  },
                ],
              }
            : {}),
          ...(r.useK1
            ? {
                scheduleK1: [
                  {
                    k1_ref: k1Ref('k1_f1'),
                    entityType: 'SCORP_1120S',
                    isGeneralPartnerOrActiveLlcMemberInd: true,
                    ordinaryBusinessIncomeCents: cents(r.k1NetDollars * 100),
                    stockOrOutsideBasisBeforeLossCents: cents(r.k1BasisDollars * 100),
                    atRiskAmountBeforeLossCents: cents(r.k1BasisDollars * 100),
                  },
                ],
              }
            : {}),
          ...(r.useIso
            ? {
                isoExercises: [
                  {
                    iso_ref: isoRef('iso_f1'),
                    dateOptionGranted: '2022-01-10',
                    dateOptionExercised: `${r.taxYear}-03-10`,
                    exercisePricePerShareCents: cents(2_000),
                    exerciseDateFmvPerShareCents: cents(2_000 + Math.round(r.isoSpreadDollars / 10)),
                    sharesTransferredMicros: 1_000_000_000,
                  },
                ],
              }
            : {}),
        },
        adjustments: {
          ...(r.useEducator
            ? { educatorExpenses: { taxpayerEducatorExpensesCents: cents(40_000), taxpayerIsEligibleEducatorInd: true } }
            : {}),
          ...(r.useSli && (!lintClean || r.filingStatus !== 'MFS')
            ? { studentLoanInterest1098E: [{ f1098e_ref: f1098eRef('sl_f'), lender_ref: payerRef('slp_f'), box1InterestPaidCents: cents(r.sliDollars * 100) }] }
            : {}),
          ...(r.useTradIra &&
          (!lintClean || (r.iraDollars <= 7_000 && w2.length > 0 && r.wagesDollars >= r.iraDollars))
            ? { traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(r.iraDollars * 100), coveredByWorkplacePlanInd: false }] }
            : {}),
          ...(r.useAca && useSchCActual
            ? { seHealthInsurancePremiumsCents: cents(600_000) }
            : {}),
        },
        deductions: {
          method: useItemizedActual ? 'ITEMIZED' : 'STANDARD',
          ...(useItemizedActual
            ? {
                itemized: {
                  stateAndLocalRealEstateTaxCents: cents(1_000_000),
                  mortgageInterestLine8aCents: cents(1_800_000),
                  ...(r.use4952 ? { investmentInterestCents: cents(400_000) } : {}),
                },
              }
            : {}),
          ...(r.ageBand === '65_or_older'
            ? { seniorDeduction: { hasValidSsnForSeniorDeduction: true, spouseHasValidSsnForSeniorDeduction: true } }
            : {}),
          ...(r.useVli
            ? {
                schedule1A: {
                  vehicleLoanInterest: [{ vehicle_ref: vehicleRef('v_f'), lender_ref: payerRef('vl_f'), box1InterestPaidCents: cents(r.vliDollars * 100) }],
                },
              }
            : {}),
        },
        credits: {
          ...(r.useSavers && !lintClean
            ? { saversCredit8880: { taxpayerAge18OrOlderInd: true, taxpayerRothIraAndAbleContributionsCents: cents(150_000) } }
            : {}),
          ...(r.useChildCare && depCount > 0 && (!lintClean || r.filingStatus !== 'MFS')
            ? {
                childCare2441: {
                  providers: [{ care_provider_ref: careProviderRef('cp_f'), amountPaidCents: cents(r.careDollars * 100) }],
                  qualifyingPersons: [{ dep_ref: dependents[0]!.dep_ref, expensesPaidCents: cents(r.careDollars * 100) }],
                },
              }
            : {}),
          ...(r.useEdu8863 && (!lintClean || r.filingStatus !== 'MFS')
            ? {
                education8863: {
                  form1098T: [{ f1098t_ref: f1098tRef('t_f'), school_ref: schoolRef('sc_f'), studentRole: 'TAXPAYER', box1PaymentsReceivedCents: cents(r.tuitionDollars * 100) }],
                  students: [{ studentRole: 'TAXPAYER', f1098t_ref: f1098tRef('t_f'), creditType: 'AOTC', under24NonrefundableAppliesInd: false }],
                },
              }
            : {}),
          ...(r.useAca && (!lintClean || r.filingStatus !== 'MFS')
            ? {
                aca8962: {
                  form1095A: [
                    {
                      f1095a_ref: f1095aRef('a_f'),
                      annualEnrollmentPremiumCents: cents(r.acaSlcspDollars * 100),
                      annualSlcspPremiumCents: cents(r.acaSlcspDollars * 100),
                      annualAptcPaidCents: cents(r.acaAptcDollars * 100),
                      all12MonthsIdenticalInd: true,
                    },
                  ],
                  marketplacePremiumsEligibleForSehiInd: useSchCActual,
                },
              }
            : {}),
        },
        ...(r.useF5329 && !lintClean
          ? {
              form5329: {
                partIXMissedRmd: { requiredMinimumDistributionCents: cents(300_000), actualDistributionCents: cents(200_000) },
              },
            }
          : {}),
        ...(r.use4562
          ? {
              depreciation4562: {
                assets: [
                  {
                    dep_asset_ref: depAssetRef('da_f'),
                    activityType: 'SCHEDULE_C',
                    biz_ref: bRef,
                    recoveryClass: '5_YR',
                    placedInServiceYear: r.taxYear,
                    placedInServiceMonth: 5,
                    costBasisCents: cents(800_000),
                  },
                ],
              },
            }
          : {}),
        ...(r.use8829
          ? {
              homeOffice8829: [
                {
                  home_office_ref: homeOfficeRef('ho_f'),
                  biz_ref: bRef,
                  officeSqFt: 200,
                  totalHomeSqFt: 2_000,
                  indirectUtilitiesCents: cents(300_000),
                },
              ],
            }
          : {}),
        ...(r.use4797
          ? {
              businessPropertySales4797: {
                dispositions: [
                  {
                    prop_disp_ref: propDispRef('pd_f'),
                    activityType: 'SCHEDULE_C',
                    biz_ref: bRef,
                    propertyClass: 'SEC_1245_PERSONAL',
                    heldMoreThanOneYearInd: true,
                    grossSalesPriceCents: cents(900_000),
                    costOrOtherBasisCents: cents(1_500_000),
                    depreciationAllowedOrAllowableCents: cents(700_000),
                  },
                ],
              },
            }
          : {}),
        ...(r.use8801 ? { form8801: { priorYearMinimumTaxCreditCarryforwardCents: cents(500_000) } } : {}),
        ...(r.use4952
          ? { investmentInterest4952: { priorYearDisallowedInvestmentInterestCents: cents(100_000) } }
          : {}),
        ...(r.use8283 && useItemizedActual
          ? {
              noncashCharity8283: [
                {
                  gift_8283_ref: gift8283Ref('g8_f'),
                  donee_ref: payerRef('dn_f'),
                  propertyCategory: 'CLOTHING_HOUSEHOLD',
                  dateContributed: `${r.taxYear}-06-01`,
                  donorCostOrAdjustedBasisCents: cents(100_000),
                  fairMarketValueCents: cents(100_000),
                  isGoodUsedConditionOrBetterInd: true,
                },
              ],
            }
          : {}),
        ...(r.use4547 && depCount > 0 && !lintClean
          ? {
              trumpAccounts4547: [
                {
                  trump_account_ref: trumpAccountRef('ta_f'),
                  dep_ref: dependents[0]!.dep_ref,
                  bornInPilotWindow2025To2028Ind: r.taxYear === 2026,
                  electsSection6434PilotContributionInd: r.taxYear === 2026,
                },
              ],
            }
          : {}),
      };
      return TaxIRReturnInputSchema.parse(raw);
    });

  if (!includeBoundaryProbes || lintClean) {
    return baseArb;
  }
  return fc.oneof(
    { weight: 4, arbitrary: baseArb },
    { weight: 1, arbitrary: arbitraryWaves1To7BoundaryProbe({ taxYears, filingStatuses }) }
  );
}

export function assertWaves1To7UnifiedInvariants(
  input: TaxIRReturnInput,
  computed: ComputedFederalReturn,
  lint?: LintReport
): void {
  assertNoForbiddenIdentityKeys(input);
  const f = computed.forms;
  const f1040 = f.f1040;

  // Finite integer dollars across core Form 1040 lines
  assertFiniteInt(f1040.line9TotalIncome, 'line9TotalIncome');
  assertFiniteInt(f1040.line10AdjustmentsToIncome, 'line10AdjustmentsToIncome');
  assertFiniteInt(f1040.line11AdjustedGrossIncome, 'line11AdjustedGrossIncome');
  assertFiniteInt(f1040.line14TotalDeductions, 'line14TotalDeductions');
  assertFiniteInt(f1040.line15TaxableIncome, 'line15TaxableIncome');
  assertFiniteInt(f1040.line16Tax, 'line16Tax');
  assertFiniteInt(f1040.line24TotalTax, 'line24TotalTax');
  assertFiniteInt(f1040.line33TotalPayments, 'line33TotalPayments');
  assertFiniteInt(f1040.line34Overpaid, 'line34Overpaid');
  assertFiniteInt(f1040.line37AmountYouOwe, 'line37AmountYouOwe');

  // Form 1040 accounting conservation
  if (f1040.line11AdjustedGrossIncome !== f1040.line9TotalIncome - f1040.line10AdjustmentsToIncome) {
    failInv(`AGI mismatch: ${f1040.line11AdjustedGrossIncome} !== ${f1040.line9TotalIncome} - ${f1040.line10AdjustmentsToIncome}`);
  }
  if (f1040.line15TaxableIncome < 0) {
    failInv(`line15TaxableIncome negative: ${f1040.line15TaxableIncome}`);
  }
  if (f1040.line15TaxableIncome !== Math.max(0, f1040.line11AdjustedGrossIncome - f1040.line14TotalDeductions)) {
    failInv(`taxableIncome mismatch: ${f1040.line15TaxableIncome}`);
  }
  const line17 = f1040.line17Schedule2PartITax ?? 0;
  const line18 = f1040.line18TaxPlusSchedule2 ?? f1040.line16Tax + line17;
  if (line18 !== f1040.line16Tax + line17) {
    failInv(`line18 mismatch: ${line18} !== ${f1040.line16Tax} + ${line17}`);
  }
  const line19 = f1040.line19ChildTaxCredit ?? 0;
  const line20 = f1040.line20Schedule3NonrefundableCredits ?? 0;
  const line21 = f1040.line21TotalCredits ?? line19 + line20;
  if (line21 !== line19 + line20) {
    failInv(`line21 mismatch: ${line21} !== ${line19} + ${line20}`);
  }
  // Credit Limit Worksheet B conservation: nonrefundable credits never exceed line18
  if (line21 > line18) {
    failInv(`Credit Limit Worksheet B violated: line21 (${line21}) > line18 (${line18})`);
  }
  const line22 = f1040.line22TaxAfterCredits ?? Math.max(0, line18 - line21);
  if (line22 < 0 || line22 !== Math.max(0, line18 - line21)) {
    failInv(`line22 mismatch: ${line22}`);
  }
  const line23 = f1040.line23OtherTaxes ?? 0;
  if (f1040.line24TotalTax !== line22 + line23) {
    failInv(`line24 mismatch: ${f1040.line24TotalTax} !== ${line22} + ${line23}`);
  }
  const expectedLine32 =
    (f1040.line27EarnedIncomeCredit ?? 0) +
    (f1040.line28AdditionalChildTaxCredit ?? 0) +
    (f1040.line29AmericanOpportunityCredit ?? 0) +
    f1040.line31Schedule3Line15Payments;
  if (f1040.line32TotalOtherPayments !== expectedLine32) {
    failInv(`line32 mismatch: ${f1040.line32TotalOtherPayments} !== ${expectedLine32}`);
  }
  if (
    f1040.line33TotalPayments !==
    f1040.line25dTotalWithheld + f1040.line26EstimatedTaxPayments + f1040.line32TotalOtherPayments
  ) {
    failInv(`line33 mismatch`);
  }
  if (f1040.line34Overpaid > 0 && f1040.line37AmountYouOwe > 0) {
    failInv(`line34 (${f1040.line34Overpaid}) and line37 (${f1040.line37AmountYouOwe}) both positive`);
  }

  // Wave 2: Schedule 1-A Part VI conservation + MFS disallowances
  if (f.schedule1A !== undefined) {
    const s1a = f.schedule1A;
    const sum =
      s1a.partII.line15QualifiedTipsDeductionDollars +
      s1a.partIII.line27QualifiedOvertimeDeductionDollars +
      s1a.partIV.line36QualifiedVehicleLoanInterestDeductionDollars +
      s1a.partVLine43SeniorDeductionDollars;
    if (s1a.line44TotalAdditionalDeductionsDollars !== sum) {
      failInv(`Sch 1-A line44 (${s1a.line44TotalAdditionalDeductionsDollars}) !== sum (${sum})`);
    }
    if (input.header.filingStatus === 'MFS') {
      if (s1a.partII.line15QualifiedTipsDeductionDollars !== 0) {
        failInv('MFS Schedule 1-A Part II tips deduction must be $0');
      }
      if (s1a.partIII.line27QualifiedOvertimeDeductionDollars !== 0) {
        failInv('MFS Schedule 1-A Part III overtime deduction must be $0');
      }
    }
  }

  // Wave 4: TY 2026 OBBBA ACA 400% FPL cliff & SEHI<->PTC fixed-point convergence
  if (f.form8962 !== undefined && f.form8962.isAttached) {
    if (input.taxYear === 2026 && f.form8962.fplPercentageLine5 >= 400) {
      if (f.form8962.totalPtcLine24Dollars !== 0) {
        failInv(`TY 2026 ACA 400% cliff violated: totalPtcLine24=${f.form8962.totalPtcLine24Dollars}`);
      }
      if (f.form8962.repaymentCapLine28Dollars !== null) {
        failInv(`TY 2026 ACA repayment cap must be null at >=400% FPL`);
      }
    }
    if (f.form8962.sehiPtcConvergence !== undefined) {
      if (!f.form8962.sehiPtcConvergence.converged) {
        failInv('Form 8962 SEHI <-> PTC fixed-point loop failed to converge');
      }
      const sehiDed = f.schedule1?.line17SelfEmployedHealthInsuranceDollars ?? 0;
      const nonMktSehi = roundCentsToDollars(input.adjustments?.seHealthInsurancePremiumsCents ?? cents(0));
      const pool = nonMktSehi + f.form8962.totalEnrollmentPremiumsDollars;
      if (sehiDed + f.form8962.totalPtcLine24Dollars > pool + 1) {
        failInv(
          `SEHI (${sehiDed}) + PTC (${f.form8962.totalPtcLine24Dollars}) exceeds total premium pool (${pool})`
        );
      }
    }
  }

  // Wave 5: Form 8829 <= tentative profit
  if (f.form8829 !== undefined) {
    for (const ho of f.form8829.businesses) {
      if (ho.allowableHomeOfficeLine36Dollars > ho.tentativeProfitLine8Dollars) {
        failInv(
          `Form 8829 allowable (${ho.allowableHomeOfficeLine36Dollars}) > tentative profit (${ho.tentativeProfitLine8Dollars})`
        );
      }
    }
  }

  // Wave 6: Form 7203 basis >= 0, Form 461 EBL >= 0, Form 8582 suspended loss >= 0
  if (f.scheduleK1 !== undefined) {
    for (const e of f.scheduleK1.entities) {
      if (e.form7203EndingStockBasisDollars !== undefined && e.form7203EndingStockBasisDollars < 0) {
        failInv(`Form 7203 ending stock basis negative: ${e.form7203EndingStockBasisDollars}`);
      }
      if (e.form7203EndingDebtBasisDollars !== undefined && e.form7203EndingDebtBasisDollars < 0) {
        failInv(`Form 7203 ending debt basis negative: ${e.form7203EndingDebtBasisDollars}`);
      }
    }
  }
  if (f.form461 !== undefined && f.form461.excessBusinessLossLine16Dollars < 0) {
    failInv(`Form 461 disallowed EBL negative: ${f.form461.excessBusinessLossLine16Dollars}`);
  }
  if (f.form8582 !== undefined && f.form8582.suspendedPassiveLossCarryforwardOutDollars < 0) {
    failInv(`Form 8582 suspended passive loss negative`);
  }

  // Wave 7: Form 4952 & Form 8801 bounds
  if (f.form4952 !== undefined) {
    if (
      f.form4952.line8DeductibleInvestmentInterestDollars >
      f.form4952.line6NetInvestmentIncomeDollars
    ) {
      failInv(
        `Form 4952 line8 (${f.form4952.line8DeductibleInvestmentInterestDollars}) > line6 NII (${f.form4952.line6NetInvestmentIncomeDollars})`
      );
    }
  }
  if (f.form8801 !== undefined && f.form8801.allowableCreditLine25Dollars < 0) {
    failInv(`Form 8801 allowableCreditLine25 negative: ${f.form8801.allowableCreditLine25Dollars}`);
  }

  if (lint !== undefined && lint.taxYear !== input.taxYear) {
    failInv(`lint taxYear mismatch`);
  }
}

export function assertForm4547ZeroTaxImpact(
  input: TaxIRReturnInput,
  calcFn: Waves1To7CalculateFn
): void {
  if (!input.trumpAccounts4547?.length) return;
  const with4547 = calcFn(input).forms.f1040;
  const { trumpAccounts4547: _omitted, ...rest } = input;
  const withoutInput = TaxIRReturnInputSchema.parse(rest);
  const without4547 = calcFn(withoutInput).forms.f1040;
  const keys = [
    'line11AdjustedGrossIncome',
    'line14TotalDeductions',
    'line15TaxableIncome',
    'line16Tax',
    'line24TotalTax',
    'line33TotalPayments',
    'line34Overpaid',
    'line37AmountYouOwe',
  ] as const;
  for (const k of keys) {
    if (with4547[k] !== without4547[k]) {
      failInv(`Form 4547 mutated ${k}: with=${with4547[k]} without=${without4547[k]}`);
    }
  }
}

export function assertWaves1To7IsoAmtMonotonicity(
  input: TaxIRReturnInput,
  calcFn: Waves1To7CalculateFn,
  extraSpreadPerShareCents = 1_000
): void {
  if (input.income.isoExercises.length === 0) return;
  const base = calcFn(input);
  const bumpedInput = TaxIRReturnInputSchema.parse({
    ...input,
    income: {
      ...input.income,
      isoExercises: input.income.isoExercises.map((iso, i) =>
        i === 0 && !iso.isDisposedInTaxYearInd
          ? { ...iso, exerciseDateFmvPerShareCents: cents(iso.exerciseDateFmvPerShareCents + extraSpreadPerShareCents) }
          : iso
      ),
    },
  });
  const bumped = calcFn(bumpedInput);
  const baseAmti = base.forms.form6251?.amtiDollars ?? 0;
  const bumpedAmti = bumped.forms.form6251?.amtiDollars ?? 0;
  if (bumpedAmti < baseAmti) {
    failInv(`ISO spread monotonicity violated: baseAmti=${baseAmti} bumpedAmti=${bumpedAmti}`);
  }
}

export function assertWaves1To7OrderInvarianceAndDeterminism(
  input: TaxIRReturnInput,
  calcFn: Waves1To7CalculateFn
): void {
  const rev = <T>(arr: readonly T[] | undefined): T[] | undefined =>
    arr !== undefined ? [...arr].reverse() : undefined;
  const a = calcFn(input);
  const b = calcFn(input);
  if (
    a.forms.f1040.line24TotalTax !== b.forms.f1040.line24TotalTax ||
    a.forms.f1040.line33TotalPayments !== b.forms.f1040.line33TotalPayments
  ) {
    failInv('Non-deterministic calculateReturn output across identical calls');
  }
  const shuffled = TaxIRReturnInputSchema.parse({
    ...input,
    income: {
      ...input.income,
      w2: rev(input.income.w2) ?? [],
      ssa1099: rev(input.income.ssa1099) ?? [],
      form1099G: rev(input.income.form1099G) ?? [],
      gamblingW2G: rev(input.income.gamblingW2G) ?? [],
      scheduleK1: rev(input.income.scheduleK1) ?? [],
      isoExercises: rev(input.income.isoExercises) ?? [],
    },
    ...(input.homeOffice8829 !== undefined ? { homeOffice8829: rev(input.homeOffice8829) } : {}),
    ...(input.noncashCharity8283 !== undefined ? { noncashCharity8283: rev(input.noncashCharity8283) } : {}),
    ...(input.trumpAccounts4547 !== undefined ? { trumpAccounts4547: rev(input.trumpAccounts4547) } : {}),
  });
  const s = calcFn(shuffled);
  if (
    a.forms.f1040.line11AdjustedGrossIncome !== s.forms.f1040.line11AdjustedGrossIncome ||
    a.forms.f1040.line14TotalDeductions !== s.forms.f1040.line14TotalDeductions ||
    a.forms.f1040.line15TaxableIncome !== s.forms.f1040.line15TaxableIncome ||
    a.forms.f1040.line24TotalTax !== s.forms.f1040.line24TotalTax ||
    a.forms.f1040.line33TotalPayments !== s.forms.f1040.line33TotalPayments
  ) {
    failInv('Wave 1-7 array reversal altered Form 1040 outputs');
  }
}
