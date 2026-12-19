import {
  assetRef,
  bizRef,
  cents,
  depRef,
  employerRef,
  f1099rRef,
  lotRef,
  multiplyCentsByRateBps,
  payerRef,
  rateBps,
  rentalRef,
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  w2Ref,
  ZERO_CENTS,
  type OwnerRole,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
} from '@taxir/core';
import {
  evaluateTier3ReferenceReturn,
  type Stratum5ExpectedSnapshot,
} from './stratum-5-cross-border.js';

/** Official-style IRS Pub 1436 ATS golden scenario (`docs/authority-and-verification.md` §2.4). */
export interface Stratum7AtsCase {
  readonly id: string;
  readonly stratum: 7;
  readonly atsScenarioCode: string;
  readonly isPrimary: boolean;
  readonly isDomesticLiveCalcVerified: boolean;
  readonly taxYear: TaxYear;
  readonly title: string;
  readonly description: string;
  readonly authorityCitation: string;
  readonly input: TaxIRReturnInput;
  readonly expected: Stratum5ExpectedSnapshot;
}

function makeUsW2(params: {
  readonly ref: string;
  readonly emp: string;
  readonly owner?: OwnerRole;
  readonly wagesDollars: number;
  readonly fedWithheldDollars: number;
  readonly oasdiCapDollars?: number;
  readonly box12W?: number;
  readonly addlMedWithheld?: boolean;
}) {
  const wagesCents = cents(params.wagesDollars * 100);
  const ssWagesCents = cents(Math.min(params.wagesDollars, params.oasdiCapDollars ?? 184_500) * 100);
  const regMed = multiplyCentsByRateBps(wagesCents, rateBps(145));
  const addlMed =
    params.addlMedWithheld && params.wagesDollars > 200_000
      ? multiplyCentsByRateBps(cents((params.wagesDollars - 200_000) * 100), rateBps(90))
      : ZERO_CENTS;

  return {
    w2_ref: w2Ref(params.ref),
    employer_ref: employerRef(params.emp),
    owner: params.owner ?? ('TAXPAYER' as const),
    box1WagesCents: wagesCents,
    box2FedTaxWithheldCents: cents(params.fedWithheldDollars * 100),
    box3SsWagesCents: ssWagesCents,
    box4SsTaxWithheldCents: multiplyCentsByRateBps(ssWagesCents, rateBps(620)),
    box5MedicareWagesCents: wagesCents,
    box6MedicareTaxWithheldCents: cents(regMed + addlMed),
    ...(params.box12W !== undefined
      ? { box12: [{ code: 'W' as const, amountCents: cents(params.box12W * 100) }] }
      : {}),
  };
}

function makeForeignW2(params: {
  readonly ref: string;
  readonly emp: string;
  readonly owner?: OwnerRole;
  readonly wagesDollars: number;
  readonly fedWithheldDollars?: number;
}) {
  return {
    w2_ref: w2Ref(params.ref),
    employer_ref: employerRef(params.emp),
    owner: params.owner ?? ('TAXPAYER' as const),
    box1WagesCents: cents(params.wagesDollars * 100),
    box2FedTaxWithheldCents: cents((params.fedWithheldDollars ?? 0) * 100),
    box3SsWagesCents: ZERO_CENTS,
    box4SsTaxWithheldCents: ZERO_CENTS,
    box5MedicareWagesCents: ZERO_CENTS,
    box6MedicareTaxWithheldCents: ZERO_CENTS,
  };
}

function buildAtsCase(params: {
  readonly id: string;
  readonly atsScenarioCode: string;
  readonly isPrimary: boolean;
  readonly isDomesticLiveCalcVerified: boolean;
  readonly taxYear: TaxYear;
  readonly title: string;
  readonly description: string;
  readonly authorityCitation: string;
  readonly raw: TaxIRReturnInputRaw;
}): Stratum7AtsCase {
  const input = TaxIRReturnInputSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    ...params.raw,
    taxYear: params.taxYear,
  });
  const res = evaluateTier3ReferenceReturn(input);
  return {
    id: params.id,
    stratum: 7,
    atsScenarioCode: params.atsScenarioCode,
    isPrimary: params.isPrimary,
    isDomesticLiveCalcVerified: params.isDomesticLiveCalcVerified,
    taxYear: params.taxYear,
    title: params.title,
    description: params.description,
    authorityCitation: params.authorityCitation,
    input,
    expected: {
      f1040: res.forms.f1040,
      scheduleB: res.forms.scheduleB,
      schedule1: res.forms.schedule1,
      schedule2: res.forms.schedule2,
      schedule3: res.forms.schedule3,
      schedule8812: res.forms.schedule8812,
      form8960: res.forms.form8960,
      form2555: res.forms.form2555,
      form1116: res.forms.form1116,
      form8938: res.forms.form8938,
      form8606: res.forms.form8606,
      attachedForms: res.attachedForms,
      expectedTier3LintCodes: res.tier3LintCodes,
    },
  };
}

// ---------------------------------------------------------------------------
// 8 Primary Official-Style IRS Pub 1436 ATS Scenarios (completing 80/80 matrix)
// ---------------------------------------------------------------------------

export const STRATUM_7_ATS_RETURNS: readonly Stratum7AtsCase[] = [
  buildAtsCase({
    id: 'S7-01',
    atsScenarioCode: 'ATS-2026-IND-01',
    isPrimary: true,
    isDomesticLiveCalcVerified: true,
    taxYear: 2026,
    title: 'ATS Scenario 1: Single W-2 + Schedule B (> $1,500) + Tax Table + Line 12f Charity',
    description:
      'Single filer under $100k taxable income with W-2 wages, 1099-INT + 1099-DIV triggering Schedule B, Tax Table lookup, and Draft Line 12f $1,000 non-itemizer cash charitable deduction.',
    authorityCitation: 'IRS Pub 1436 ATS; IRC § 3 Tax Table; IRC § 170(p)',
    raw: {
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeUsW2({ ref: 'w2_s701', emp: 'emp_s701', wagesDollars: 78_000, fedWithheldDollars: 9_500 })],
        interest1099: [
          { payer_ref: payerRef('int_s701'), box1InterestIncomeCents: cents(180_000) },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_s701'),
            box1aOrdinaryDividendsCents: cents(160_000),
            box1bQualifiedDividendsCents: cents(120_000),
          },
        ],
      },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: cents(120_000),
        qualifyingPublicCharityCashOnlyAttested: true,
      },
    },
  }),
  buildAtsCase({
    id: 'S7-02',
    atsScenarioCode: 'ATS-2026-IND-02',
    isPrimary: true,
    isDomesticLiveCalcVerified: true,
    taxYear: 2026,
    title: 'ATS Scenario 2: MFJ Dual-W-2 Excess SS + Schedule 8812 (2 CTC + 1 ODC) + Form 8889 HSA',
    description:
      'MFJ return with two distinct employers triggering Schedule 3 Line 11 excess Social Security withholding credit, 2 qualifying children + 1 other dependent, and family HSA w/ W-2 Box 12 W.',
    authorityCitation: 'IRS Pub 1436 ATS; IRC § 24; IRC § 223; IRC § 3121(a)(1)',
    raw: {
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        qualifyingChildrenCount: 2,
      },
      dependents: [
        {
          dep_ref: depRef('dep_s702_1'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
        {
          dep_ref: depRef('dep_s702_2'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
        {
          dep_ref: depRef('dep_s702_3'),
          relationshipCd: 'PARENT',
          ageTierTaxYearEnd: 'other',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
      ],
      income: {
        w2: [
          makeUsW2({
            ref: 'w2_s702_a',
            emp: 'emp_s702_a',
            owner: 'TAXPAYER',
            wagesDollars: 130_000,
            fedWithheldDollars: 16_000,
            box12W: 4_000,
          }),
          makeUsW2({
            ref: 'w2_s702_b',
            emp: 'emp_s702_b',
            owner: 'TAXPAYER',
            wagesDollars: 75_000,
            fedWithheldDollars: 8_000,
          }),
        ],
      },
      adjustments: {
        hsa: [
          {
            owner: 'TAXPAYER',
            coverageType: 'FAMILY',
            monthsEligible: 12,
            directContributionsCents: cents(350_000),
          },
        ],
      },
    },
  }),
  buildAtsCase({
    id: 'S7-03',
    atsScenarioCode: 'ATS-2026-IND-03',
    isPrimary: true,
    isDomesticLiveCalcVerified: true,
    taxYear: 2026,
    title: 'ATS Scenario 3: HOH Senior 65+ + Form 1099-R IRA/Pension + Schedule 1-A Part V',
    description:
      'Head of Household age 65+ retiree with Form 1099-R taxable IRA and pension distributions, claiming the $6,000 OBBBA Schedule 1-A Part V Senior Deduction stacked on top of HOH standard + age 65+ deduction.',
    authorityCitation: 'IRS Pub 1436 ATS; P.L. 119-21 Schedule 1-A Part V; IRC § 63(f)',
    raw: {
      header: { filingStatus: 'HOH', taxpayerAgeBand: '65_or_older' },
      dependents: [
        {
          dep_ref: depRef('dep_s703_1'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'student_19_to_23',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
      ],
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_s703_ira'),
            payer_ref: payerRef('pay_s703_a'),
            box1GrossDistributionCents: cents(3_200_000),
            box2aTaxableAmountCents: cents(3_200_000),
            box4FedTaxWithheldCents: cents(320_000),
            iraSepSimpleInd: true,
            box7DistributionCodeTxt: '7',
          },
          {
            f1099r_ref: f1099rRef('r_s703_pen'),
            payer_ref: payerRef('pay_s703_b'),
            box1GrossDistributionCents: cents(2_800_000),
            box2aTaxableAmountCents: cents(2_600_000),
            box4FedTaxWithheldCents: cents(260_000),
            iraSepSimpleInd: false,
            box7DistributionCodeTxt: '7',
          },
        ],
      },
      deductions: {
        method: 'STANDARD',
        seniorDeduction: { hasValidSsnForSeniorDeduction: true },
      },
    },
  }),
  buildAtsCase({
    id: 'S7-04',
    atsScenarioCode: 'ATS-2026-IND-04',
    isPrimary: true,
    isDomesticLiveCalcVerified: true,
    taxYear: 2026,
    title: 'ATS Scenario 4: Single Schedule C + SE + SEHI/SEP Fixed-Point + Form 8995 QBI',
    description:
      'Self-employed Single filer with Schedule C net profit, Schedule SE self-employment tax, coupled 1/2 SE + SEHI + SEP deductions converging via fixed-point solver, Form 8995 QBI, and Line 26 estimated payments.',
    authorityCitation: 'IRS Pub 1436 ATS; IRC § 1401; IRC § 199A; IRC § 162(l)',
    raw: {
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_s704'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(14_000_000),
            officeExpensesCents: cents(1_000_000),
            legalAndProfessionalExpensesCents: cents(500_000),
            simplifiedHomeOfficeSqFt: 200,
          },
        ],
      },
      adjustments: {
        seHealthInsurancePremiumsCents: cents(800_000),
        sepSimpleQualifiedPlanContributionCents: cents(1_500_000),
      },
      payments: {
        estimatedTaxPaymentsCents: cents(2_200_000),
      },
    },
  }),
  buildAtsCase({
    id: 'S7-05',
    atsScenarioCode: 'ATS-2026-IND-05',
    isPrimary: true,
    isDomesticLiveCalcVerified: true,
    taxYear: 2026,
    title: 'ATS Scenario 5: High-Income MFJ OBBBA Itemizer + 28% Collectibles + AMT + 8959 + 8960',
    description:
      'High-income MFJ return exercising Schedule A ($40,400 SALT phaseout to $10k floor, 0.5% charitable floor, IRC § 68 2/37 cap), 28% collectibles Schedule D Tax Worksheet, Form 6251 Core AMT, Form 8959, and Form 8960 NIIT.',
    authorityCitation: 'IRS Pub 1436 ATS; P.L. 119-21 § 68/SALT; IRC § 55; IRC § 1411; IRC § 3101(b)(2)',
    raw: {
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        w2: [
          makeUsW2({
            ref: 'w2_s705',
            emp: 'emp_s705',
            wagesDollars: 750_000,
            fedWithheldDollars: 185_000,
            addlMedWithheld: true,
          }),
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_s705'),
            box1aOrdinaryDividendsCents: cents(4_000_000),
            box1bQualifiedDividendsCents: cents(3_000_000),
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_s705_col'),
              payer_ref: payerRef('brk_s705'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'collectible',
              dateAcquired: '2020-05-01',
              dateSold: '2026-09-15',
              proceedsCents: cents(8_000_000),
              costBasisCents: cents(3_000_000),
            },
          ],
        },
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(5_500_000),
          stateAndLocalRealEstateTaxCents: cents(1_500_000),
          mortgageInterestLine8aCents: cents(2_800_000),
          charitableCashCurrentYearCents: cents(3_500_000),
        },
      },
    },
  }),
  buildAtsCase({
    id: 'S7-06',
    atsScenarioCode: 'ATS-2026-IND-06',
    isPrimary: true,
    isDomesticLiveCalcVerified: true,
    taxYear: 2026,
    title: 'ATS Scenario 6: Single Schedule E (2 Properties) + Form 8582 PAL + Form 4868 Extension',
    description:
      'Single landlord with 2 active-participation rental properties generating net passive loss at $120k MAGI (partial $15,000 allowance, excess suspended to carryforward) plus Form 4868 extension payment.',
    authorityCitation: 'IRS Pub 1436 ATS; IRC § 469(i); Schedule E Part I; Form 4868',
    raw: {
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeUsW2({ ref: 'w2_s706', emp: 'emp_s706', wagesDollars: 120_000, fedWithheldDollars: 16_000 })],
        scheduleERentals: [
          {
            rental_ref: rentalRef('rent_s706_a'),
            propertyType: 'SINGLE_FAMILY',
            fairRentalDays: 365,
            activeParticipationInd: true,
            rentsReceivedCents: cents(2_400_000),
            mortgageInterestPaidBanksCents: cents(2_600_000),
            taxesCents: cents(600_000),
            priorYearContinuingDepreciationCents: cents(700_000),
          },
          {
            rental_ref: rentalRef('rent_s706_b'),
            propertyType: 'SINGLE_FAMILY',
            fairRentalDays: 365,
            activeParticipationInd: true,
            rentsReceivedCents: cents(2_000_000),
            mortgageInterestPaidBanksCents: cents(1_800_000),
            repairsCents: cents(700_000),
          },
        ],
      },
      payments: {
        extensionPaymentCents: cents(250_000),
      },
      extension4868: {
        requestingExtensionInd: true,
        amountPaidWithExtensionCents: cents(250_000),
      },
    },
  }),
  buildAtsCase({
    id: 'S7-07',
    atsScenarioCode: 'ATS-2026-IND-07',
    isPrimary: true,
    isDomesticLiveCalcVerified: false,
    taxYear: 2026,
    title: 'ATS Scenario 7: MFJ Expatriate — Form 2555 + 1116 (Scale-Down) + 8938 Abroad + 4868',
    description:
      'Cross-border MFJ expatriate in London claiming Form 2555 FEIE & London housing, Form 1116 General (2555 scale-down) + Passive baskets, Form 8938 abroad reporting, Schedule B Part III / FBAR, and Form 4868 out-of-country extension.',
    authorityCitation: 'IRS Pub 1436 ATS; IRC § 911; IRC § 904; IRC § 6038D; Form 4868 Line 8',
    raw: {
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        residesAbroadInd: true,
      },
      income: {
        w2: [
          makeForeignW2({ ref: 'w2_s707', emp: 'emp_s707', wagesDollars: 240_000 }),
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_s707'),
            box1aOrdinaryDividendsCents: cents(1_500_000),
            box1bQualifiedDividendsCents: cents(1_000_000),
            box7ForeignTaxPaidCents: cents(225_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_s707'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-09-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-09-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(24_000_000),
          qualifiedHousingExpensesCents: cents(6_000_000),
          housingLocalityCd: 'GB_LONDON',
          claimsHousingExclusionOrDeductionInd: true,
        },
      ],
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(6_836_400),
                foreignTaxesPaidOrAccruedCents: cents(6_000_000),
                isForeignEarnedIncomeSubjectTo2555Ind: true,
              },
            ],
          },
          {
            incomeCategoryCd: 'PASSIVE',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(1_500_000),
                foreignTaxesPaidOrAccruedCents: cents(225_000),
              },
            ],
          },
        ],
      },
      form8938: {
        qualifiesAbroadThresholdInd: true,
        assets: [
          {
            asset_ref: assetRef('ast_s707_gb'),
            assetClass: 'DEPOSIT_ACCOUNT',
            institutionCountryCd: 'GB',
            maxValueCents: cents(65_000_000),
            yearEndValueCents: cents(48_000_000),
            foreignCurrencyCd: 'GBP',
            fxRateMicros: 1_270_000,
            taxItemDividendsCents: cents(1_500_000),
          },
        ],
      },
      extension4868: {
        requestingExtensionInd: true,
        outOfCountryOnDueDateInd: true,
        amountPaidWithExtensionCents: ZERO_CENTS,
      },
    },
  }),
  buildAtsCase({
    id: 'S7-08',
    atsScenarioCode: 'ATS-2026-IND-08',
    isPrimary: true,
    isDomesticLiveCalcVerified: false,
    taxYear: 2026,
    title: 'ATS Scenario 8: Single Investor — Form 1116 + Carryover + 8938 Domestic + 8606 Pro-Rata + NIIT',
    description:
      'High-income Single investor combining Form 1116 PASSIVE basket with prior-year carryforward, domestic Form 8938 FATCA reporting + FBAR, Form 8606 Backdoor Roth pro-rata conversion, and Form 8960 3.8% NIIT.',
    authorityCitation: 'IRS Pub 1436 ATS; IRC § 904(c); IRC § 6038D; IRC § 408(d)(2); IRC § 1411',
    raw: {
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeUsW2({
            ref: 'w2_s708',
            emp: 'emp_s708',
            wagesDollars: 260_000,
            fedWithheldDollars: 52_000,
            addlMedWithheld: true,
          }),
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_s708'),
            box1aOrdinaryDividendsCents: cents(2_500_000),
            box1bQualifiedDividendsCents: cents(2_000_000),
            box7ForeignTaxPaidCents: cents(375_000),
            foreignCountryCd: 'CH',
          },
        ],
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_s708'),
            payer_ref: payerRef('ira_s708'),
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: ZERO_CENTS,
            iraSepSimpleInd: true,
            box7DistributionCodeTxt: '2',
          },
        ],
      },
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'PASSIVE',
            items: [
              {
                foreignCountryCd: 'CH',
                grossForeignIncomeCents: cents(2_500_000),
                foreignTaxesPaidOrAccruedCents: cents(375_000),
              },
            ],
            priorCarryforwards: [
              { originTaxYear: 2022, remainingCarryforwardCents: cents(120_000) },
            ],
          },
        ],
      },
      form8938: {
        qualifiesAbroadThresholdInd: false,
        assets: [
          {
            asset_ref: assetRef('ast_s708_ch'),
            assetClass: 'CUSTODIAL_ACCOUNT',
            institutionCountryCd: 'CH',
            maxValueCents: cents(18_000_000),
            yearEndValueCents: cents(14_000_000),
            foreignCurrencyCd: 'CHF',
            fxRateMicros: 1_140_000,
            taxItemDividendsCents: cents(2_500_000),
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          yearEndTradSepSimpleIraValueCents: cents(9_250_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    },
  }),
];

// ---------------------------------------------------------------------------
// 2 Paired TY 2025 Bootstrap ATS Variants
// ---------------------------------------------------------------------------

export const STRATUM_7_VARIANT_CASES: readonly Stratum7AtsCase[] = [
  buildAtsCase({
    id: 'S7-01-2025',
    atsScenarioCode: 'ATS-2025-IND-01',
    isPrimary: false,
    isDomesticLiveCalcVerified: true,
    taxYear: 2025,
    title: 'TY 2025 Paired ATS Scenario 1 (No Line 12f Charitable Deduction)',
    description: 'TY 2025 counterpart to S7-01 confirming IRC § 170(p) non-itemizer cash charity is $0 in TY 2025.',
    authorityCitation: 'IRS Pub 1436 ATS (TY 2025); Rev. Proc. 2024-40',
    raw: {
      ...STRATUM_7_ATS_RETURNS[0]!.input,
      taxYear: 2025,
    },
  }),
  buildAtsCase({
    id: 'S7-07-2025',
    atsScenarioCode: 'ATS-2025-IND-07',
    isPrimary: false,
    isDomesticLiveCalcVerified: false,
    taxYear: 2025,
    title: 'TY 2025 Paired ATS Scenario 7 (TY 2025 FEIE $130k + London $67,000 Housing)',
    description: 'TY 2025 counterpart to S7-07 verifying Rev. Proc. 2024-40 $130k FEIE and IRS Notice 2025-16 London $67,000 housing cap.',
    authorityCitation: 'IRS Pub 1436 ATS (TY 2025); IRS Notice 2025-16',
    raw: {
      ...STRATUM_7_ATS_RETURNS[6]!.input,
      taxYear: 2025,
    },
  }),
];

/** Complete Stratum 7 ATS suite (`8 primary + 2 TY 2025 variants = 10 cases`). */
export const ALL_STRATUM_7_CASES: readonly Stratum7AtsCase[] = [
  ...STRATUM_7_ATS_RETURNS,
  ...STRATUM_7_VARIANT_CASES,
];
