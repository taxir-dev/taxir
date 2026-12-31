import {
  bizRef,
  cents,
  depRef,
  employerRef,
  f1099rRef,
  multiplyCentsByRateBps,
  payerRef,
  rateBps,
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  w2Ref,
  wholeDollars,
  type Computed1099RSummaryTier1,
  type ComputedForm8889Tier1,
  type ComputedForm8995Tier1,
  type ComputedSchedule8812Tier1,
  type ComputedScheduleCTier1,
  type ComputedScheduleSETier1,
  type LintCode,
  type OwnerRole,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
  type WholeDollars,
} from '@taxir/core';

/** Expected `$0`-tolerance snapshot for a Stratum 3 Wave 2A golden return. */
export interface Stratum3ExpectedSnapshot {
  readonly scheduleC?: ComputedScheduleCTier1;
  readonly scheduleSE?: ComputedScheduleSETier1;
  readonly form8995Input?: {
    readonly taxableIncomeBeforeQbiDollars: WholeDollars;
    readonly netCapitalGainDollars: WholeDollars;
  };
  readonly form8995?: ComputedForm8995Tier1;
  readonly schedule8812Input?: {
    readonly agiDollars: WholeDollars;
    readonly earnedIncomeDollars: WholeDollars;
    readonly regularTaxAfterFtcDollars: WholeDollars;
    readonly claimsForm2555?: boolean;
  };
  readonly schedule8812?: ComputedSchedule8812Tier1;
  readonly form8889?: ComputedForm8889Tier1;
  readonly form1099R?: Computed1099RSummaryTier1;
  readonly expectedLint: {
    readonly expectedPassed: boolean;
    readonly expectedErrorCodes: readonly LintCode[];
    readonly expectedWarningCodes: readonly LintCode[];
  };
}

/** Curated Stratum 3 golden return for Wave 2A Tier 1 SE, QBI, Credits, HSA & 1099-R. */
export interface Stratum3GoldenCase {
  readonly id: string;
  readonly stratum: 3;
  readonly isPrimary: boolean;
  readonly taxYear: TaxYear;
  readonly title: string;
  readonly description: string;
  readonly authorityCitation: string;
  readonly input: TaxIRReturnInput;
  readonly expected: Stratum3ExpectedSnapshot;
}

function parseInput(raw: TaxIRReturnInputRaw): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    ...raw,
  });
}

function makeConsistentW2(params: {
  readonly w2_ref: string;
  readonly employer_ref: string;
  readonly owner?: OwnerRole;
  readonly wagesCents: number;
  readonly ssWagesCents?: number;
  readonly fedWithheldCents?: number;
  readonly box12?: readonly { readonly code: string; readonly amountCents: number }[];
}) {
  const wages = cents(params.wagesCents);
  const ssWages = cents(params.ssWagesCents ?? params.wagesCents);
  const ssTax = multiplyCentsByRateBps(ssWages, rateBps(620));
  const medTax = multiplyCentsByRateBps(wages, rateBps(145));
  return {
    w2_ref: w2Ref(params.w2_ref),
    employer_ref: employerRef(params.employer_ref),
    owner: params.owner ?? ('TAXPAYER' as const),
    box1WagesCents: wages,
    box2FedTaxWithheldCents: cents(params.fedWithheldCents ?? 0),
    box3SsWagesCents: ssWages,
    box4SsTaxWithheldCents: ssTax,
    box5MedicareWagesCents: wages,
    box6MedicareTaxWithheldCents: medTax,
    box12: (params.box12 ?? []).map((e) => ({
      code: e.code,
      amountCents: cents(e.amountCents),
    })),
  };
}

/**
 * All 12 curated Primary Stratum 3 Golden Synthetic Returns for TY 2026
 * (`docs/authority-and-verification.md` §2.4).
 */
export const STRATUM_3_GOLDEN_RETURNS: readonly Stratum3GoldenCase[] = [
  // S3-01: Combined W-2 ($160k) + Schedule C ($50k) hitting $184,500 OASDI cap
  {
    id: 'S3-01',
    stratum: 3,
    isPrimary: true,
    taxYear: 2026,
    title: 'Combined W-2 + Schedule C hitting $184,500 OASDI cap & simplified home office',
    description:
      'Verifies W-2 Box 3 ($160,000) coordination leaving $24,500 OASDI cap room for Schedule SE, 300 sqft simplified home office ($1,500), 1/2 SE deduction ($2,189), and Form 8995 QBI ($9,562).',
    authorityCitation: 'IRC § 1401, § 1402(a)(12), § 199A; SSA 2026 Wage Base; Rev. Proc. 2013-13',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 16_000_000,
            fedWithheldCents: 2_800_000,
          }),
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(5_800_000),
            suppliesExpensesCents: cents(650_000),
            simplifiedHomeOfficeSqFt: 300,
          },
        ],
      },
    }),
    expected: {
      scheduleC: {
        isAttached: true,
        businesses: [
          {
            biz_ref: bizRef('biz_1'),
            owner: 'TAXPAYER',
            grossReceiptsDollars: wholeDollars(58_000),
            grossIncomeDollars: wholeDollars(58_000),
            totalExpensesExcludingHomeOfficeDollars: wholeDollars(6_500),
            simplifiedHomeOfficeDeductionDollars: wholeDollars(1_500),
            netProfitOrLossDollars: wholeDollars(50_000),
            isSstbInd: false,
            materialParticipationInd: true,
            w2WagesPaidForQbiDollars: wholeDollars(0),
            ubiaQualifiedPropertyDollars: wholeDollars(0),
          },
        ],
        totalNetProfitOrLossDollars: wholeDollars(50_000),
      },
      scheduleSE: {
        isAttached: true,
        netSelfEmploymentEarningsDollars: wholeDollars(46_175),
        taxableSocialSecuritySelfEmploymentDollars: wholeDollars(24_500),
        socialSecurityTaxDollars: wholeDollars(3_038),
        medicareTaxDollars: wholeDollars(1_339),
        totalSelfEmploymentTaxDollars: wholeDollars(4_377),
        halfSeDeductionDollars: wholeDollars(2_189),
        seHealthInsuranceDeductionDollars: wholeDollars(0),
        sepContributionDeductionDollars: wholeDollars(0),
        convergence: { iterations: 1, converged: true, maxIterations: 10 },
      },
      form8995Input: {
        taxableIncomeBeforeQbiDollars: wholeDollars(191_711),
        netCapitalGainDollars: wholeDollars(0),
      },
      form8995: {
        isAttached: true,
        formUsed: 'F8995',
        totalQualifiedBusinessIncomeDollars: wholeDollars(47_811),
        priorYearQbiLossCarryforwardAppliedDollars: wholeDollars(0),
        nextYearQbiLossCarryforwardDollars: wholeDollars(0),
        tentativeQbiDeductionDollars: wholeDollars(9_562),
        taxableIncomeLimitationDollars: wholeDollars(38_342),
        activeMinimumApplied: false,
        qbiDeductionDollars: wholeDollars(9_562),
      },
      expectedLint: {
        expectedPassed: true,
        expectedErrorCodes: [],
        expectedWarningCodes: [],
      },
    },
  },

  // S3-02: 1/2 SE + Form 7206 SEHI + Pub. 560 SEP Fixed-Point Convergence
  {
    id: 'S3-02',
    stratum: 3,
    isPrimary: true,
    taxYear: 2026,
    title: '1/2 SE + Form 7206 SEHI + Pub. 560 SEP fixed-point convergence',
    description:
      'Verifies bounded fixed-point coordination of $100,000 Schedule C profit with $7,065 half-SE, $18,587 Pub. 560 SEP (25% nominal / 20% effective), $8,000 SEHI, and 20% taxable-income-capped QBI ($10,050).',
    authorityCitation: 'IRC § 162(l), § 164(f), § 404(a)(8), § 199A; IRS Pub. 560 & Form 7206',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_consult'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541611',
            grossReceiptsCents: cents(12_000_000),
            officeExpensesCents: cents(2_000_000),
          },
        ],
      },
      adjustments: {
        seHealthInsurancePremiumsCents: cents(800_000),
        sepContributionRateBps: rateBps(2_500),
      },
    }),
    expected: {
      scheduleC: {
        isAttached: true,
        businesses: [
          {
            biz_ref: bizRef('biz_consult'),
            owner: 'TAXPAYER',
            grossReceiptsDollars: wholeDollars(120_000),
            grossIncomeDollars: wholeDollars(120_000),
            totalExpensesExcludingHomeOfficeDollars: wholeDollars(20_000),
            simplifiedHomeOfficeDeductionDollars: wholeDollars(0),
            netProfitOrLossDollars: wholeDollars(100_000),
            isSstbInd: false,
            materialParticipationInd: true,
            w2WagesPaidForQbiDollars: wholeDollars(0),
            ubiaQualifiedPropertyDollars: wholeDollars(0),
          },
        ],
        totalNetProfitOrLossDollars: wholeDollars(100_000),
      },
      scheduleSE: {
        isAttached: true,
        netSelfEmploymentEarningsDollars: wholeDollars(92_350),
        taxableSocialSecuritySelfEmploymentDollars: wholeDollars(92_350),
        socialSecurityTaxDollars: wholeDollars(11_451),
        medicareTaxDollars: wholeDollars(2_678),
        totalSelfEmploymentTaxDollars: wholeDollars(14_129),
        halfSeDeductionDollars: wholeDollars(7_065),
        seHealthInsuranceDeductionDollars: wholeDollars(8_000),
        sepContributionDeductionDollars: wholeDollars(18_587),
        convergence: { iterations: 2, converged: true, maxIterations: 10 },
      },
      form8995Input: {
        taxableIncomeBeforeQbiDollars: wholeDollars(50_248),
        netCapitalGainDollars: wholeDollars(0),
      },
      form8995: {
        isAttached: true,
        formUsed: 'F8995',
        totalQualifiedBusinessIncomeDollars: wholeDollars(66_348),
        priorYearQbiLossCarryforwardAppliedDollars: wholeDollars(0),
        nextYearQbiLossCarryforwardDollars: wholeDollars(0),
        tentativeQbiDeductionDollars: wholeDollars(13_270),
        taxableIncomeLimitationDollars: wholeDollars(10_050),
        activeMinimumApplied: false,
        qbiDeductionDollars: wholeDollars(10_050),
      },
      expectedLint: {
        expectedPassed: true,
        expectedErrorCodes: [],
        expectedWarningCodes: [],
      },
    },
  },

  // S3-03: Form 8995 Exact Boundary at $201,750 Single SSTB
  {
    id: 'S3-03',
    stratum: 3,
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 8995 exact $201,750 Single threshold for SSTB (no Form 8995-A)',
    description:
      'Verifies Single SSTB at exact taxable income $201,750 uses simplified Form 8995 with zero SSTB phase-out.',
    authorityCitation: 'Rev. Proc. 2025-32 § 4.26; IRC § 199A(e)(2); Form 8995',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_law'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541110',
            isSstbInd: true,
            grossReceiptsCents: cents(23_000_000),
            officeExpensesCents: cents(1_000_000),
          },
        ],
      },
    }),
    expected: {
      scheduleSE: {
        isAttached: true,
        netSelfEmploymentEarningsDollars: wholeDollars(203_170),
        taxableSocialSecuritySelfEmploymentDollars: wholeDollars(184_500),
        socialSecurityTaxDollars: wholeDollars(22_878),
        medicareTaxDollars: wholeDollars(5_892),
        totalSelfEmploymentTaxDollars: wholeDollars(28_770),
        halfSeDeductionDollars: wholeDollars(14_385),
        seHealthInsuranceDeductionDollars: wholeDollars(0),
        sepContributionDeductionDollars: wholeDollars(0),
        convergence: { iterations: 1, converged: true, maxIterations: 10 },
      },
      form8995Input: {
        taxableIncomeBeforeQbiDollars: wholeDollars(201_750),
        netCapitalGainDollars: wholeDollars(0),
      },
      form8995: {
        isAttached: true,
        formUsed: 'F8995',
        totalQualifiedBusinessIncomeDollars: wholeDollars(205_615),
        priorYearQbiLossCarryforwardAppliedDollars: wholeDollars(0),
        nextYearQbiLossCarryforwardDollars: wholeDollars(0),
        tentativeQbiDeductionDollars: wholeDollars(41_123),
        taxableIncomeLimitationDollars: wholeDollars(40_350),
        activeMinimumApplied: false,
        qbiDeductionDollars: wholeDollars(40_350),
      },
      expectedLint: {
        expectedPassed: true,
        expectedErrorCodes: [],
        expectedWarningCodes: [],
      },
    },
  },

  // S3-04: Form 8995-A MFS $201,775 + OBBBA $75,000 Mid-Phase-In (SSTB + W-2 Wage Limit)
  {
    id: 'S3-04',
    stratum: 3,
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 8995-A MFS $201,775 threshold + OBBBA $75k SSTB & W-2 mid-phase-in',
    description:
      'Verifies MFS SSTB at $239,275 taxable income (exact 50% into the $75,000 OBBBA phase-in above $201,775) applying 50% SSTB scaling and 50% W-2 wage-limit phase-in.',
    authorityCitation: 'P.L. 119-21 § 70105; Rev. Proc. 2025-32 § 4.26; IRC § 199A(b)(3)(B), § 199A(d)(3)',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_cpa'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541211',
            isSstbInd: true,
            grossReceiptsCents: cents(25_000_000),
            wagesPaidExpenseCents: cents(6_000_000),
            w2WagesPaidForQbiCents: cents(6_000_000),
          },
        ],
      },
    }),
    expected: {
      scheduleSE: {
        isAttached: true,
        netSelfEmploymentEarningsDollars: wholeDollars(175_465),
        taxableSocialSecuritySelfEmploymentDollars: wholeDollars(175_465),
        socialSecurityTaxDollars: wholeDollars(21_758),
        medicareTaxDollars: wholeDollars(5_088),
        totalSelfEmploymentTaxDollars: wholeDollars(26_846),
        halfSeDeductionDollars: wholeDollars(13_423),
        seHealthInsuranceDeductionDollars: wholeDollars(0),
        sepContributionDeductionDollars: wholeDollars(0),
        convergence: { iterations: 1, converged: true, maxIterations: 10 },
      },
      form8995Input: {
        taxableIncomeBeforeQbiDollars: wholeDollars(239_275),
        netCapitalGainDollars: wholeDollars(0),
      },
      form8995: {
        isAttached: true,
        formUsed: 'F8995A',
        totalQualifiedBusinessIncomeDollars: wholeDollars(88_289),
        priorYearQbiLossCarryforwardAppliedDollars: wholeDollars(0),
        nextYearQbiLossCarryforwardDollars: wholeDollars(0),
        tentativeQbiDeductionDollars: wholeDollars(16_329),
        taxableIncomeLimitationDollars: wholeDollars(47_855),
        activeMinimumApplied: false,
        qbiDeductionDollars: wholeDollars(16_329),
      },
      expectedLint: {
        expectedPassed: true,
        expectedErrorCodes: [],
        expectedWarningCodes: [],
      },
    },
  },

  // S3-05: Form 8995-A MFJ $403,500 + $150k Fully Phased In (UBIA 2.5% + Prior QBI Loss Carryforward)
  {
    id: 'S3-05',
    stratum: 3,
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 8995-A MFJ fully phased in above $553,500 with UBIA 2.5% & prior QBI loss',
    description:
      'Verifies MFJ non-SSTB at $600,000 taxable income applying $20,000 prior-year QBI loss carryforward and 25% W-2 + 2.5% UBIA alternative wage limitation ($35,000 > $33,177).',
    authorityCitation: 'P.L. 119-21 § 70105; IRC § 199A(b)(2)(B)(ii), § 199A(c)(2)',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_prop'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '531110',
            isSstbInd: false,
            grossReceiptsCents: cents(30_000_000),
            wagesPaidExpenseCents: cents(4_000_000),
            otherExpensesCents: cents(6_000_000),
            w2WagesPaidForQbiCents: cents(4_000_000),
            ubiaQualifiedPropertyCents: cents(100_000_000),
          },
        ],
      },
      selfEmployment: {
        priorYearQbiLossCarryforwardCents: cents(2_000_000),
      },
    }),
    expected: {
      form8995Input: {
        taxableIncomeBeforeQbiDollars: wholeDollars(600_000),
        netCapitalGainDollars: wholeDollars(0),
      },
      form8995: {
        isAttached: true,
        formUsed: 'F8995A',
        totalQualifiedBusinessIncomeDollars: wholeDollars(185_883),
        priorYearQbiLossCarryforwardAppliedDollars: wholeDollars(20_000),
        nextYearQbiLossCarryforwardDollars: wholeDollars(0),
        tentativeQbiDeductionDollars: wholeDollars(33_177),
        taxableIncomeLimitationDollars: wholeDollars(120_000),
        activeMinimumApplied: false,
        qbiDeductionDollars: wholeDollars(33_177),
      },
      expectedLint: {
        expectedPassed: true,
        expectedErrorCodes: [],
        expectedWarningCodes: [],
      },
    },
  },

  // S3-06: OBBBA IRC § 199A(i) $400 Active QBI Minimum (>= $1,000 Active QBI)
  {
    id: 'S3-06',
    stratum: 3,
    isPrimary: true,
    taxYear: 2026,
    title: 'OBBBA IRC § 199A(i) $400 active QBI minimum deduction when active QBI >= $1,000',
    description:
      'Verifies TY 2026 OBBBA $400 minimum QBI deduction applies when material-participation QBI is $1,394 (>= $1,000) and 20% tentative QBI ($279) is below $400.',
    authorityCitation: 'P.L. 119-21 § 70105; IRC § 199A(i)',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_side'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541990',
            materialParticipationInd: true,
            grossReceiptsCents: cents(150_000),
          },
        ],
      },
    }),
    expected: {
      scheduleSE: {
        isAttached: true,
        netSelfEmploymentEarningsDollars: wholeDollars(1_385),
        taxableSocialSecuritySelfEmploymentDollars: wholeDollars(1_385),
        socialSecurityTaxDollars: wholeDollars(172),
        medicareTaxDollars: wholeDollars(40),
        totalSelfEmploymentTaxDollars: wholeDollars(212),
        halfSeDeductionDollars: wholeDollars(106),
        seHealthInsuranceDeductionDollars: wholeDollars(0),
        sepContributionDeductionDollars: wholeDollars(0),
        convergence: { iterations: 1, converged: true, maxIterations: 10 },
      },
      form8995Input: {
        taxableIncomeBeforeQbiDollars: wholeDollars(10_000),
        netCapitalGainDollars: wholeDollars(0),
      },
      form8995: {
        isAttached: true,
        formUsed: 'F8995',
        totalQualifiedBusinessIncomeDollars: wholeDollars(1_394),
        priorYearQbiLossCarryforwardAppliedDollars: wholeDollars(0),
        nextYearQbiLossCarryforwardDollars: wholeDollars(0),
        tentativeQbiDeductionDollars: wholeDollars(279),
        taxableIncomeLimitationDollars: wholeDollars(2_000),
        activeMinimumApplied: true,
        qbiDeductionDollars: wholeDollars(400),
      },
      expectedLint: {
        expectedPassed: true,
        expectedErrorCodes: [],
        expectedWarningCodes: [],
      },
    },
  },

  // S3-07: Schedule 8812 $2,200 CTC + $500 ODC + HOH $200,001 Phaseout Cliff + Form 8867 Warning
  {
    id: 'S3-07',
    stratum: 3,
    isPrimary: true,
    taxYear: 2026,
    title: 'Schedule 8812 $2,200 CTC + $500 ODC at HOH $200,001 ($50 phaseout cliff) + Form 8867',
    description:
      'Verifies $1 over $200,000 triggers full $50 phaseout reduction across combined $2,200 CTC and $500 ODC, and emits WARN_FORM_8867_DUE_DILIGENCE_REQUIRED.',
    authorityCitation: 'P.L. 119-21 § 70104; IRC § 24(a), § 24(b), § 24(h); IRC § 6695(g)',
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'HOH',
        taxpayerAgeBand: '24_to_54',
        qualifyingChildrenCount: 1,
        taxpayerHasValidWorkSsnInd: true,
      },
      dependents: [
        {
          dep_ref: depRef('dep_child'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
        {
          dep_ref: depRef('dep_parent'),
          relationshipCd: 'PARENT',
          ageTierTaxYearEnd: 'other',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: false,
        },
      ],
    }),
    expected: {
      schedule8812Input: {
        agiDollars: wholeDollars(200_001),
        earnedIncomeDollars: wholeDollars(200_001),
        regularTaxAfterFtcDollars: wholeDollars(30_000),
      },
      schedule8812: {
        isAttached: true,
        qualifyingChildrenUnder17Count: 1,
        otherDependentsCount: 1,
        initialCreditDollars: wholeDollars(2_700),
        phaseoutReductionDollars: wholeDollars(50),
        creditAfterPhaseoutDollars: wholeDollars(2_650),
        nonrefundableCreditLine19Dollars: wholeDollars(2_650),
        additionalChildTaxCreditLine28Dollars: wholeDollars(0),
      },
      expectedLint: {
        expectedPassed: true,
        expectedErrorCodes: [],
        expectedWarningCodes: ['WARN_FORM_8867_DUE_DILIGENCE_REQUIRED'],
      },
    },
  },

  // S3-08: Schedule 8812 $1,700 ACTC (15% over $2,500 Earned Income) + Credit Limit Worksheet A Split
  {
    id: 'S3-08',
    stratum: 3,
    isPrimary: true,
    taxYear: 2026,
    title: 'Schedule 8812 refundable ACTC ($1,700 cap, 15% over $2,500) & Credit Limit Worksheet A',
    description:
      'Verifies nonrefundable CTC ($640 = regular tax after FTC) and refundable ACTC ($3,000 = 15% of $20,000 earned income over $2,500, below $3,400 max for 2 children).',
    authorityCitation: 'P.L. 119-21 § 70104; IRC § 24(d); Schedule 8812 Credit Limit Worksheet A',
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '24_to_54',
        qualifyingChildrenCount: 2,
        taxpayerHasValidWorkSsnInd: true,
      },
      dependents: [
        {
          dep_ref: depRef('dep_1'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
        {
          dep_ref: depRef('dep_2'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
      ],
    }),
    expected: {
      schedule8812Input: {
        agiDollars: wholeDollars(22_500),
        earnedIncomeDollars: wholeDollars(22_500),
        regularTaxAfterFtcDollars: wholeDollars(640),
      },
      schedule8812: {
        isAttached: true,
        qualifyingChildrenUnder17Count: 2,
        otherDependentsCount: 0,
        initialCreditDollars: wholeDollars(4_400),
        phaseoutReductionDollars: wholeDollars(0),
        creditAfterPhaseoutDollars: wholeDollars(4_400),
        nonrefundableCreditLine19Dollars: wholeDollars(640),
        additionalChildTaxCreditLine28Dollars: wholeDollars(3_000),
      },
      expectedLint: {
        expectedPassed: true,
        expectedErrorCodes: [],
        expectedWarningCodes: ['WARN_FORM_8867_DUE_DILIGENCE_REQUIRED'],
      },
    },
  },

  // S3-09: Schedule 8812 OBBBA Work-SSN Rules (MFJ one-spouse SSN, child w/o work-SSN -> ODC) + $400k Phaseout
  {
    id: 'S3-09',
    stratum: 3,
    isPrimary: true,
    taxYear: 2026,
    title: 'Schedule 8812 OBBBA work-SSN rules (MFJ 1 spouse SSN, child ODC fallback) & $400k phaseout',
    description:
      'Verifies MFJ qualifies for $2,200 CTC when at least one spouse has a work-eligible SSN, a child lacking work SSN falls back to $500 ODC, and $404,500 AGI reduces credit by $250.',
    authorityCitation: 'P.L. 119-21 § 70104; IRC § 24(h)(4), § 24(h)(7)',
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        qualifyingChildrenCount: 2,
        taxpayerHasValidWorkSsnInd: true,
        spouseHasValidWorkSsnInd: false,
      },
      dependents: [
        {
          dep_ref: depRef('dep_ssn'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
        {
          dep_ref: depRef('dep_nossn'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: false,
        },
      ],
    }),
    expected: {
      schedule8812Input: {
        agiDollars: wholeDollars(404_500),
        earnedIncomeDollars: wholeDollars(404_500),
        regularTaxAfterFtcDollars: wholeDollars(60_000),
      },
      schedule8812: {
        isAttached: true,
        qualifyingChildrenUnder17Count: 1,
        otherDependentsCount: 1,
        initialCreditDollars: wholeDollars(2_700),
        phaseoutReductionDollars: wholeDollars(250),
        creditAfterPhaseoutDollars: wholeDollars(2_450),
        nonrefundableCreditLine19Dollars: wholeDollars(2_450),
        additionalChildTaxCreditLine28Dollars: wholeDollars(0),
      },
      expectedLint: {
        expectedPassed: true,
        expectedErrorCodes: [],
        expectedWarningCodes: ['WARN_FORM_8867_DUE_DILIGENCE_REQUIRED'],
      },
    },
  },

  // S3-10: Form 8889 Family ($8,750) + Age 55+ Catch-Up ($1,000) + W-2 Box 12 W + OBBBA Bronze/DPC
  {
    id: 'S3-10',
    stratum: 3,
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 8889 Family ($8,750) + $1k age 55+ catch-up + Box 12 W + OBBBA ACA Bronze & DPC',
    description:
      'Verifies TY 2026 Form 8889 $8,750 family limit + $1,000 catch-up ($9,750 total), $3,000 W-2 Box 12 W employer contribution, $6,750 deductible direct contribution, and OBBBA Bronze ACA + $250/mo DPC eligibility.',
    authorityCitation: 'Rev. Proc. 2025-19 § 2.01(1); P.L. 119-21 §§ 71307–71308; IRC § 223',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '55_to_64', spouseAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            owner: 'TAXPAYER',
            wagesCents: 12_000_000,
            fedWithheldCents: 1_500_000,
            box12: [{ code: 'W', amountCents: 300_000 }],
          }),
        ],
      },
      adjustments: {
        hsa: [
          {
            owner: 'TAXPAYER',
            coverageType: 'FAMILY',
            monthsEligible: 12,
            directContributionsCents: cents(675_000),
            acaBronzeOrCatastrophicHdhpInd: true,
            dpcArrangementMonthlyFeeCents: cents(25_000),
          },
        ],
      },
    }),
    expected: {
      form8889: {
        isAttached: true,
        totalAnnualLimitDollars: wholeDollars(9_750),
        employerBox12WContributionsDollars: wholeDollars(3_000),
        directContributionsDollars: wholeDollars(6_750),
        deductibleHsaContributionDollars: wholeDollars(6_750),
        excessContributionDollars: wholeDollars(0),
        taxableDistributionsDollars: wholeDollars(0),
        additionalTaxLine17bDollars: wholeDollars(0),
      },
      expectedLint: {
        expectedPassed: true,
        expectedErrorCodes: [],
        expectedWarningCodes: [],
      },
    },
  },

  // S3-11: Form 8889 Proration (6/12) + Box 12 W Double-Count Guard + Excess + Non-Qualified Distribution
  {
    id: 'S3-11',
    stratum: 3,
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 8889 6/12 proration + Box 12 W double-count guard + excess + taxable distribution',
    description:
      'Verifies 6/12 self-only proration ($2,200 limit), excess contribution ($800), non-qualified distribution ($800), and lint detection of ERR_HSA_BOX12W_DOUBLE_COUNT and ERR_HSA_EXCESS_CONTRIBUTION.',
    authorityCitation: 'Rev. Proc. 2025-19 § 2.01(1); IRC § 223(b), § 223(f)(2), § 4973; Form 8889',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 8_000_000,
            fedWithheldCents: 1_000_000,
            box12: [{ code: 'W', amountCents: 150_000 }],
          }),
        ],
      },
      adjustments: {
        hsa: [
          {
            owner: 'TAXPAYER',
            coverageType: 'SELF',
            monthsEligible: 6,
            directContributionsCents: cents(150_000),
            distributionsCents: cents(200_000),
            qualifiedMedicalExpensesCents: cents(120_000),
          },
        ],
      },
    }),
    expected: {
      form8889: {
        isAttached: true,
        totalAnnualLimitDollars: wholeDollars(2_200),
        employerBox12WContributionsDollars: wholeDollars(1_500),
        directContributionsDollars: wholeDollars(1_500),
        deductibleHsaContributionDollars: wholeDollars(700),
        excessContributionDollars: wholeDollars(800),
        taxableDistributionsDollars: wholeDollars(800),
        additionalTaxLine17bDollars: wholeDollars(160),
      },
      expectedLint: {
        expectedPassed: false,
        expectedErrorCodes: ['ERR_HSA_BOX12W_DOUBLE_COUNT', 'ERR_HSA_EXCESS_CONTRIBUTION'],
        expectedWarningCodes: [],
      },
    },
  },

  // S3-12: Form 1099-R IRA vs. Pension + Qualified Rollover + Box 4 Withholding + State Handoff
  {
    id: 'S3-12',
    stratum: 3,
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 1099-R IRA (4a/4b) vs. Pension (5a/5b), rollover exclusion & Box 4 hydration',
    description:
      'Verifies routing of IRA distributions vs. pensions/annuities, qualified rollover exclusion from taxable Lines 4b/5b, Box 4 Federal withholding aggregation ($3,400), state handoff, and payer hydration warning.',
    authorityCitation: 'IRC § 402(c), § 408(d); Form 1040 Lines 4a–5b; MeF Rule 1099R-502-02',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_ira'),
            payer_ref: payerRef('cust_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(1_200_000),
            box2aTaxableAmountCents: cents(1_000_000),
            box4FedTaxWithheldCents: cents(120_000),
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: true,
            isRolloverInd: false,
            stateTaxes: [
              {
                stateCode: 'CA',
                stateDistributionCents: cents(1_200_000),
                stateTaxWithheldCents: cents(60_000),
              },
            ],
          },
          {
            f1099r_ref: f1099rRef('r_rollover'),
            payer_ref: payerRef('cust_2'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(5_000_000),
            box2aTaxableAmountCents: cents(5_000_000),
            box7DistributionCodeTxt: 'G',
            iraSepSimpleInd: true,
            isRolloverInd: true,
          },
          {
            f1099r_ref: f1099rRef('r_pension'),
            payer_ref: payerRef('pension_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(2_400_000),
            box2aTaxableAmountCents: cents(2_200_000),
            box4FedTaxWithheldCents: cents(220_000),
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: false,
            isRolloverInd: false,
            stateTaxes: [
              {
                stateCode: 'CA',
                stateDistributionCents: cents(2_400_000),
                stateTaxWithheldCents: cents(100_000),
              },
            ],
          },
        ],
      },
    }),
    expected: {
      form1099R: {
        line4aIraDistributionsDollars: wholeDollars(62_000),
        line4bTaxableIraDistributionsDollars: wholeDollars(10_000),
        line5aPensionsAnnuitiesDollars: wholeDollars(24_000),
        line5bTaxablePensionsAnnuitiesDollars: wholeDollars(22_000),
        federalWithheld1099RDollars: wholeDollars(3_400),
      },
      expectedLint: {
        expectedPassed: true,
        expectedErrorCodes: [],
        expectedWarningCodes: ['WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED'],
      },
    },
  },
];

/** Paired TY 2025 verification cases proving year-parameterized `getRuleset(2025)` parity. */
export const STRATUM_3_TY2025_PAIRED_RETURNS: readonly Stratum3GoldenCase[] = [
  // S3-2025-01: TY 2025 Combined W-2 ($160k) + Schedule C ($50k) hitting $176,100 OASDI cap
  {
    id: 'S3-2025-01',
    stratum: 3,
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 Combined W-2 + Schedule C hitting $176,100 OASDI cap',
    description:
      'Verifies TY 2025 $176,100 OASDI wage base leaving $16,100 cap room after $160,000 W-2 Box 3 wages.',
    authorityCitation: 'SSA 2025 OASDI Wage Base ($176,100); IRC § 1401',
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 16_000_000,
          }),
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(5_800_000),
            suppliesExpensesCents: cents(650_000),
            simplifiedHomeOfficeSqFt: 300,
          },
        ],
      },
    }),
    expected: {
      scheduleSE: {
        isAttached: true,
        netSelfEmploymentEarningsDollars: wholeDollars(46_175),
        taxableSocialSecuritySelfEmploymentDollars: wholeDollars(16_100),
        socialSecurityTaxDollars: wholeDollars(1_996),
        medicareTaxDollars: wholeDollars(1_339),
        totalSelfEmploymentTaxDollars: wholeDollars(3_335),
        halfSeDeductionDollars: wholeDollars(1_668),
        seHealthInsuranceDeductionDollars: wholeDollars(0),
        sepContributionDeductionDollars: wholeDollars(0),
        convergence: { iterations: 1, converged: true, maxIterations: 10 },
      },
      expectedLint: {
        expectedPassed: true,
        expectedErrorCodes: [],
        expectedWarningCodes: [],
      },
    },
  },

  // S3-2025-02: TY 2025 Form 8995-A Single $197,300 + $50,000 Mid-Phase-In
  {
    id: 'S3-2025-02',
    stratum: 3,
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 Form 8995-A Single $197,300 threshold + $50k SSTB mid-phase-in',
    description:
      'Verifies TY 2025 $197,300 threshold and $50,000 phase-in range at $222,300 taxable income (exact 50% SSTB scaling).',
    authorityCitation: 'Rev. Proc. 2024-40 § 2.27; IRC § 199A(e)(2)',
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_law'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541110',
            isSstbInd: true,
            grossReceiptsCents: cents(20_000_000),
            wagesPaidExpenseCents: cents(5_000_000),
            w2WagesPaidForQbiCents: cents(5_000_000),
          },
        ],
      },
    }),
    expected: {
      form8995Input: {
        taxableIncomeBeforeQbiDollars: wholeDollars(222_300),
        netCapitalGainDollars: wholeDollars(0),
      },
      form8995: {
        isAttached: true,
        formUsed: 'F8995A',
        totalQualifiedBusinessIncomeDollars: wholeDollars(69_702),
        priorYearQbiLossCarryforwardAppliedDollars: wholeDollars(0),
        nextYearQbiLossCarryforwardDollars: wholeDollars(0),
        tentativeQbiDeductionDollars: wholeDollars(13_220),
        taxableIncomeLimitationDollars: wholeDollars(44_460),
        activeMinimumApplied: false,
        qbiDeductionDollars: wholeDollars(13_220),
      },
      expectedLint: {
        expectedPassed: true,
        expectedErrorCodes: [],
        expectedWarningCodes: [],
      },
    },
  },

  // S3-2025-03: TY 2025 Small Active QBI Has No $400 Minimum
  {
    id: 'S3-2025-03',
    stratum: 3,
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 Form 8995 small active QBI ($1,394) without $400 OBBBA minimum',
    description:
      'Verifies TY 2025 does not apply the TY 2026+ IRC § 199A(i) $400 active QBI minimum, yielding exact 20% ($279).',
    authorityCitation: 'IRC § 199A; P.L. 119-21 § 70105 (effective TY 2026+)',
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_side'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541990',
            materialParticipationInd: true,
            grossReceiptsCents: cents(150_000),
          },
        ],
      },
    }),
    expected: {
      form8995Input: {
        taxableIncomeBeforeQbiDollars: wholeDollars(10_000),
        netCapitalGainDollars: wholeDollars(0),
      },
      form8995: {
        isAttached: true,
        formUsed: 'F8995',
        totalQualifiedBusinessIncomeDollars: wholeDollars(1_394),
        priorYearQbiLossCarryforwardAppliedDollars: wholeDollars(0),
        nextYearQbiLossCarryforwardDollars: wholeDollars(0),
        tentativeQbiDeductionDollars: wholeDollars(279),
        taxableIncomeLimitationDollars: wholeDollars(2_000),
        activeMinimumApplied: false,
        qbiDeductionDollars: wholeDollars(279),
      },
      expectedLint: {
        expectedPassed: true,
        expectedErrorCodes: [],
        expectedWarningCodes: [],
      },
    },
  },

  // S3-2025-04: TY 2025 HSA $4,300 Self Limit & ACA Bronze Ineligibility
  {
    id: 'S3-2025-04',
    stratum: 3,
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 Form 8889 $4,300 self limit & pre-OBBBA Bronze ACA HDHP ineligibility',
    description:
      'Verifies TY 2025 $4,300 self limit and that ACA Bronze/Catastrophic plans are ineligible prior to TY 2026 OBBBA expansion.',
    authorityCitation: 'Rev. Proc. 2024-25 § 2.01(1); P.L. 119-21 § 71307 (effective Jan 1, 2026)',
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      adjustments: {
        hsa: [
          {
            owner: 'TAXPAYER',
            coverageType: 'SELF',
            monthsEligible: 12,
            directContributionsCents: cents(430_000),
            acaBronzeOrCatastrophicHdhpInd: true,
          },
        ],
      },
    }),
    expected: {
      form8889: {
        isAttached: true,
        totalAnnualLimitDollars: wholeDollars(0),
        employerBox12WContributionsDollars: wholeDollars(0),
        directContributionsDollars: wholeDollars(4_300),
        deductibleHsaContributionDollars: wholeDollars(0),
        excessContributionDollars: wholeDollars(4_300),
        taxableDistributionsDollars: wholeDollars(0),
        additionalTaxLine17bDollars: wholeDollars(0),
      },
      expectedLint: {
        expectedPassed: false,
        expectedErrorCodes: ['ERR_HSA_EXCESS_CONTRIBUTION'],
        expectedWarningCodes: [],
      },
    },
  },

  // S3-2025-05: TY 2025 Schedule SE Exact $400 Filing Threshold ($433 profit -> $400 net SE -> $62 SE tax)
  {
    id: 'S3-2025-05',
    stratum: 3,
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 Schedule SE exact $400 filing threshold ($433 Schedule C profit -> $400 net SE -> $62 SE tax)',
    description:
      'Schedule C net profit of $433 multiplied by 92.35% yields $399.8755 -> $400 HALF_UP, hitting the exact IRC § 1402(b)(2) $400 Schedule SE filing threshold ($50 OASDI + $12 Medicare = $62 SE tax, $31 half-SE deduction).',
    authorityCitation: 'IRC § 1401, § 1402(a)(12), § 1402(b)(2); Schedule SE (2025) Line 4a & Line 4c',
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 5_000_000,
            fedWithheldCents: 500_000,
          }),
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(43_300),
          },
        ],
      },
    }),
    expected: {
      scheduleC: {
        isAttached: true,
        businesses: [
          {
            biz_ref: bizRef('biz_1'),
            owner: 'TAXPAYER',
            grossReceiptsDollars: wholeDollars(433),
            grossIncomeDollars: wholeDollars(433),
            totalExpensesExcludingHomeOfficeDollars: wholeDollars(0),
            simplifiedHomeOfficeDeductionDollars: wholeDollars(0),
            netProfitOrLossDollars: wholeDollars(433),
            isSstbInd: false,
            materialParticipationInd: true,
            w2WagesPaidForQbiDollars: wholeDollars(0),
            ubiaQualifiedPropertyDollars: wholeDollars(0),
          },
        ],
        totalNetProfitOrLossDollars: wholeDollars(433),
      },
      scheduleSE: {
        isAttached: true,
        netSelfEmploymentEarningsDollars: wholeDollars(400),
        taxableSocialSecuritySelfEmploymentDollars: wholeDollars(400),
        socialSecurityTaxDollars: wholeDollars(50),
        medicareTaxDollars: wholeDollars(12),
        totalSelfEmploymentTaxDollars: wholeDollars(62),
        halfSeDeductionDollars: wholeDollars(31),
        seHealthInsuranceDeductionDollars: wholeDollars(0),
        sepContributionDeductionDollars: wholeDollars(0),
        convergence: { iterations: 1, converged: true, maxIterations: 10 },
      },
      expectedLint: {
        expectedPassed: true,
        expectedErrorCodes: [],
        expectedWarningCodes: [],
      },
    },
  },
];

/** Combined Stratum 3 primary TY 2026 + paired TY 2025 golden cases. */
export const ALL_STRATUM_3_CASES: readonly Stratum3GoldenCase[] = [
  ...STRATUM_3_GOLDEN_RETURNS,
  ...STRATUM_3_TY2025_PAIRED_RETURNS,
];
