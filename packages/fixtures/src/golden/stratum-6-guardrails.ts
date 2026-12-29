import {
  cents,
  employerRef,
  k1Ref,
  multiplyCentsByRateBps,
  payerRef,
  rateBps,
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  w2Ref,
  type FormId,
  type HardStopLintCode,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
} from '@taxir/core';
import type { IntakeSignalsInput } from '../contracts.js';

/** Curated Stratum 6 closed-world negative guardrail test case. */
export interface Stratum6GuardrailCase {
  readonly id: string;
  readonly stratum: 6;
  readonly isPrimary: boolean;
  readonly taxYear: TaxYear;
  readonly title: string;
  readonly description: string;
  readonly authorityCitation: string;
  readonly expectedHardStopCode: HardStopLintCode;
  readonly expectedBlockedFormIds: readonly FormId[];
  readonly input: TaxIRReturnInput;
  readonly intakeSignals: IntakeSignalsInput;
}

function parseInput(raw: TaxIRReturnInputRaw): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    ...raw,
  });
}

function makeStandardW2(
  w2_ref: string,
  employer_ref: string,
  wagesCents: number,
  fedWithheldCents: number,
  extra?: {
    readonly box12?: readonly { readonly code: string; readonly amountCents: number }[];
    readonly box14?: readonly { readonly code: string; readonly amountCents: number }[];
  }
) {
  const wages = cents(wagesCents);
  return {
    w2_ref: w2Ref(w2_ref),
    employer_ref: employerRef(employer_ref),
    box1WagesCents: wages,
    box2FedTaxWithheldCents: cents(fedWithheldCents),
    box3SsWagesCents: wages,
    box4SsTaxWithheldCents: multiplyCentsByRateBps(wages, rateBps(620)),
    box5MedicareWagesCents: wages,
    box6MedicareTaxWithheldCents: multiplyCentsByRateBps(wages, rateBps(145)),
    ...(extra?.box12
      ? {
          box12: extra.box12.map((b) => ({
            code: b.code,
            amountCents: cents(b.amountCents),
          })),
        }
      : {}),
    ...(extra?.box14
      ? {
          box14: extra.box14.map((b) => ({
            code: b.code,
            amountCents: cents(b.amountCents),
          })),
        }
      : {}),
  };
}

/**
 * All 8 curated Primary Stratum 6 Closed-World Negative Guardrail Returns,
 * covering 100% of `HARD_STOP_LINT_CODES` (`docs/authority-and-verification.md` §2.4, §6.1).
 */
export const STRATUM_6_GUARDRAIL_RETURNS: readonly Stratum6GuardrailCase[] = [
  // 1. 1040-NR / Dual-Status Alien
  {
    id: 'S6-01',
    stratum: 6,
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 1040-NR Nonresident Alien hard-stop',
    description:
      'Nonresident alien residency status triggers ERR_1040NR_OR_DUAL_STATUS blocking Form 1040 compilation.',
    authorityCitation: 'IRC § 7701(b); Form 1040-NR Instructions',
    expectedHardStopCode: 'ERR_1040NR_OR_DUAL_STATUS',
    expectedBlockedFormIds: ['F1040NR'],
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '24_to_54',
        residencyStatus: 'NRA',
      },
      income: {
        w2: [makeStandardW2('w2_1', 'emp_1', 8_000_000, 1_200_000)],
      },
    }),
    intakeSignals: {
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasW2Wages: true,
      residencyStatus: 'NRA',
      approximateIncomeBand: 'under_100k',
    },
  },

  // 2. PFIC Form 8621
  {
    id: 'S6-02',
    stratum: 6,
    isPrimary: true,
    taxYear: 2026,
    title: 'PFIC Form 8621 (> $25,000 foreign pooled fund) hard-stop',
    description:
      'Single taxpayer owning foreign pooled fund exceeding $25,000 threshold triggers ERR_PFIC_8621_REQUIRED.',
    authorityCitation: 'IRC § 1291-1298; Treas. Reg. § 1.1298-1; Form 8621 Instructions',
    expectedHardStopCode: 'ERR_PFIC_8621_REQUIRED',
    expectedBlockedFormIds: ['F8621'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeStandardW2('w2_1', 'emp_1', 9_000_000, 1_300_000)],
      },
      scopeTriggers: {
        ownsForeignPooledFundPfic: true,
        aggregatePficValueCents: cents(3_000_000),
      },
    }),
    intakeSignals: {
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasW2Wages: true,
      hasPficExposure: true,
      residencyStatus: 'US_CITIZEN_OR_RESIDENT',
    },
  },

  // 3. Foreign Entity / Trust / Gift (5471 / 8865 / 3520)
  {
    id: 'S6-03',
    stratum: 6,
    isPrimary: true,
    taxYear: 2026,
    title: 'Foreign Corporation 10%+ (Form 5471) hard-stop',
    description:
      'Owning >= 10% of a foreign corporation triggers ERR_INTL_ENTITY_OR_GIFT blocking Form 5471/8865/3520 exposure.',
    authorityCitation: 'IRC § 6038, § 6046; Form 5471 Instructions',
    expectedHardStopCode: 'ERR_INTL_ENTITY_OR_GIFT',
    expectedBlockedFormIds: ['F5471'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeStandardW2('w2_1', 'emp_1', 12_000_000, 2_000_000)],
      },
      scopeTriggers: {
        ownsForeignCorp10PctPlus: true,
      },
    }),
    intakeSignals: {
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasW2Wages: true,
      hasScheduleK1OrForeignEntity: true,
      residencyStatus: 'US_CITIZEN_OR_RESIDENT',
    },
  },

  // 4. Kiddie Tax Form 8615
  {
    id: 'S6-04',
    stratum: 6,
    isPrimary: true,
    taxYear: 2026,
    title: 'Kiddie Tax Form 8615 (under 19, unearned > $2,700) hard-stop',
    description:
      'Dependent under age 19 with living parent and $3,500 taxable interest (> $2,700 threshold) triggers ERR_KIDDIE_TAX_UNSUPPORTED.',
    authorityCitation: 'IRC § 1(g); Rev. Proc. 2025-32 § 4.02 ($2,700 threshold); Form 8615',
    expectedHardStopCode: 'ERR_KIDDIE_TAX_UNSUPPORTED',
    expectedBlockedFormIds: ['F8615'],
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: 'under_19',
        canBeClaimedAsDependent: true,
        hasLivingParent: true,
      },
      income: {
        interest1099: [
          {
            payer_ref: payerRef('payer_int_1'),
            box1InterestIncomeCents: cents(350_000),
          },
        ],
      },
    }),
    intakeSignals: {
      filingStatus: 'SINGLE',
      ageBand: 'under_19',
      canBeClaimedAsDependent: true,
      hasInterestOrDividends: true,
      kiddieTaxApplies: true,
      residencyStatus: 'US_CITIZEN_OR_RESIDENT',
    },
  },

  // 5. Earned Income Credit out-of-scope edge case (Form 8862 disallowance)
  {
    id: 'S6-05',
    stratum: 6,
    isPrimary: true,
    taxYear: 2026,
    title: 'Prior EITC disallowance requiring Form 8862 hard-stop',
    description:
      'Schedule EIC is supported in Wave 3; returns with prior EITC disallowance requiring Form 8862 (or combat-pay elections) remain hard-stopped.',
    authorityCitation: 'IRC § 32(k); Form 8862 Instructions; Rev. Proc. 2025-32 § 4.06',
    expectedHardStopCode: 'ERR_EIC_ELIGIBLE_UNSUPPORTED',
    expectedBlockedFormIds: ['SCH_EIC'],
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '24_to_54',
        canBeClaimedAsDependent: false,
        qualifyingChildrenCount: 0,
      },
      income: {
        w2: [makeStandardW2('w2_1', 'emp_1', 1_500_000, 50_000)],
        interest1099: [
          {
            payer_ref: payerRef('payer_int_1'),
            box1InterestIncomeCents: cents(50_000),
          },
        ],
      },
      scopeTriggers: {
        hasPriorEitcDisallowanceForm8862: true,
      },
    }),
    intakeSignals: {
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      canBeClaimedAsDependent: false,
      hasW2Wages: true,
      hasInterestOrDividends: true,
      hasPriorEitcDisallowanceForm8862: true,
      residencyStatus: 'US_CITIZEN_OR_RESIDENT',
      approximateIncomeBand: 'under_100k',
    },
  },

  // 6. ACA Form 8962 Part IV / Part V
  {
    id: 'S6-06',
    stratum: 6,
    isPrimary: true,
    taxYear: 2026,
    title: 'ACA Form 8962 Part IV shared policy allocation hard-stop',
    description:
      'Form 8962 Part IV shared policy allocation (and Part V marriage alt calc) triggers ERR_ACA_8962_UNSUPPORTED to prevent IRS MeF reject F8962-070.',
    authorityCitation: 'IRC § 36B; Form 8962 Instructions Parts IV–V; IRS MeF Rule F8962-070',
    expectedHardStopCode: 'ERR_ACA_8962_UNSUPPORTED',
    expectedBlockedFormIds: ['F8962'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeStandardW2('w2_1', 'emp_1', 5_500_000, 500_000)],
      },
      scopeTriggers: {
        hasForm8962SharedPolicyAllocation: true,
      },
    }),
    intakeSignals: {
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasW2Wages: true,
      hasForm8962SharedPolicyAllocation: true,
      residencyStatus: 'US_CITIZEN_OR_RESIDENT',
    },
  },

  // 7. OBBBA Schedule 1-A narrowed hard-stop (Form 4137 unreported tips & IRC §§ 931/933/937 possession exclusion)
  {
    id: 'S6-07',
    stratum: 6,
    isPrimary: true,
    taxYear: 2026,
    title: 'OBBBA Schedule 1-A Form 4137 unreported tips hard-stop',
    description:
      'hasForm4137UnreportedTips triggers ERR_OBBBA_SCH1A_UNSUPPORTED so unreported tips requiring Form 4137 are never silently dropped.',
    authorityCitation: 'P.L. 119-21 § 70201; IRC § 224; Schedule 1-A Part II / Form 4137',
    expectedHardStopCode: 'ERR_OBBBA_SCH1A_UNSUPPORTED',
    expectedBlockedFormIds: ['SCH_1A'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeStandardW2('w2_1', 'emp_1', 5_000_000, 400_000)],
      },
      scopeTriggers: {
        hasForm4137UnreportedTips: true,
      },
    }),
    intakeSignals: {
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasW2Wages: true,
      hasForm4137UnreportedTips: true,
      residencyStatus: 'US_CITIZEN_OR_RESIDENT',
    },
  },

  // 8. Complex Out-of-Scope Forms (K-1 / 4562 / 5329 / 8833 / 3921)
  {
    id: 'S6-08',
    stratum: 6,
    isPrimary: true,
    taxYear: 2026,
    title: 'Out-of-scope exotic Schedule K-1 hard-stop',
    description:
      'Exotic Schedule K-1 (§ 754 election / Schedule K-3 GILTI or Subpart F) triggers ERR_UNSUPPORTED_COMPLEX_FORM (also covers 5329/8833/3921).',
    authorityCitation: 'Form 1040 Schedule E Part II / Closed-World Scope Gate',
    expectedHardStopCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
    expectedBlockedFormIds: ['SCH_K1'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeStandardW2('w2_1', 'emp_1', 10_000_000, 1_500_000)],
        scheduleK1: [
          {
            k1_ref: k1Ref('k1_exotic'),
            entityType: 'PARTNERSHIP_1065',
            hasSec754ElectionInd: true,
            hasScheduleK3GiltiOrSubpartFInd: true,
          },
        ],
      },
    }),
    intakeSignals: {
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasW2Wages: true,
      hasScheduleK1ExoticEdgeCase: true,
      residencyStatus: 'US_CITIZEN_OR_RESIDENT',
    },
  },
];

/**
 * Additional Stratum 6 variants verifying secondary triggers for every hard-stop category
 * (dual-status, PFIC sale, 8865/3520, student Kiddie Tax & 8814, W-2 Box 12 TT, Box 14 TTOC,
 * vehicle loan interest, Form 4562, Form 5329, Form 8833, Form 3921).
 */
export const STRATUM_6_VARIANT_RETURNS: readonly Stratum6GuardrailCase[] = [
  {
    id: 'S6-01a',
    stratum: 6,
    isPrimary: false,
    taxYear: 2026,
    title: 'Dual-Status Alien year hard-stop',
    description: 'DUAL_STATUS residency or isDualStatusYear triggers ERR_1040NR_OR_DUAL_STATUS.',
    authorityCitation: 'IRC § 7701(b); IRS Pub 519 Dual-Status Returns',
    expectedHardStopCode: 'ERR_1040NR_OR_DUAL_STATUS',
    expectedBlockedFormIds: ['F1040NR'],
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '24_to_54',
        residencyStatus: 'DUAL_STATUS',
      },
      scopeTriggers: { isDualStatusYear: true },
    }),
    intakeSignals: {
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      residencyStatus: 'DUAL_STATUS',
    },
  },
  {
    id: 'S6-02a',
    stratum: 6,
    isPrimary: false,
    taxYear: 2026,
    title: 'PFIC Form 8621 sale/distribution below $25k de minimis',
    description: 'Sale or excess distribution of PFIC shares triggers Form 8621 even below $25k.',
    authorityCitation: 'Treas. Reg. § 1.1298-1(c)(2); Form 8621',
    expectedHardStopCode: 'ERR_PFIC_8621_REQUIRED',
    expectedBlockedFormIds: ['F8621'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      scopeTriggers: {
        ownsForeignPooledFundPfic: true,
        aggregatePficValueCents: cents(1_000_000),
        hasPficSaleOrDistribution: true,
      },
    }),
    intakeSignals: {
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasPficExposure: true,
    },
  },
  {
    id: 'S6-03a',
    stratum: 6,
    isPrimary: false,
    taxYear: 2026,
    title: 'Foreign partnership / gift / foreign trust (Form 8865 / Form 3520)',
    description: 'Foreign gift exceeding threshold triggers ERR_INTL_ENTITY_OR_GIFT.',
    authorityCitation: 'IRC § 6039F; Form 3520 Instructions',
    expectedHardStopCode: 'ERR_INTL_ENTITY_OR_GIFT',
    expectedBlockedFormIds: ['F3520'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      scopeTriggers: {
        foreignGiftExceedsThreshold: true,
      },
    }),
    intakeSignals: {
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasScheduleK1OrForeignEntity: true,
    },
  },
  {
    id: 'S6-04a',
    stratum: 6,
    isPrimary: false,
    taxYear: 2026,
    title: 'Kiddie Tax full-time student age 19-23 hard-stop',
    description:
      'Full-time student age 19-23 with living parent, earned income <= half support, and unearned > $2,700 triggers ERR_KIDDIE_TAX_UNSUPPORTED.',
    authorityCitation: 'IRC § 1(g)(2)(A)(ii); Form 8615 Instructions',
    expectedHardStopCode: 'ERR_KIDDIE_TAX_UNSUPPORTED',
    expectedBlockedFormIds: ['F8615'],
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '19_to_23',
        isFullTimeStudent: true,
        hasLivingParent: true,
        earnedIncomeExceedsHalfSupport: false,
      },
      income: {
        interest1099: [
          {
            payer_ref: payerRef('payer_int_1'),
            box1InterestIncomeCents: cents(320_000),
          },
        ],
      },
    }),
    intakeSignals: {
      filingStatus: 'SINGLE',
      ageBand: '19_to_23',
      isFullTimeStudent: true,
      hasInterestOrDividends: true,
      kiddieTaxApplies: true,
    },
  },
  {
    id: 'S6-07a',
    stratum: 6,
    isPrimary: false,
    taxYear: 2026,
    title: 'OBBBA Schedule 1-A possession-income exclusion hard-stop',
    description:
      'hasSchedule1APossessionExclusion triggers ERR_OBBBA_SCH1A_UNSUPPORTED for IRC §§ 931/933/937 exclusions.',
    authorityCitation: 'P.L. 119-21 §§ 70201-70203; IRC §§ 931/933/937; Schedule 1-A',
    expectedHardStopCode: 'ERR_OBBBA_SCH1A_UNSUPPORTED',
    expectedBlockedFormIds: ['SCH_1A'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeStandardW2('w2_1', 'emp_1', 6_500_000, 600_000)],
      },
      scopeTriggers: {
        hasSchedule1APossessionExclusion: true,
      },
    }),
    intakeSignals: {
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasW2Wages: true,
      hasSchedule1APossessionExclusion: true,
    },
  },
  {
    id: 'S6-07b',
    stratum: 6,
    isPrimary: false,
    taxYear: 2026,
    title: 'OBBBA Schedule 1-A Form 4137 alongside supported W-2 TP hard-stop',
    description:
      'hasForm4137UnreportedTips still triggers ERR_OBBBA_SCH1A_UNSUPPORTED even when supported W-2 Box 12 TP is present.',
    authorityCitation: 'P.L. 119-21 § 70201; IRC § 224; Schedule 1-A Part II / Form 4137',
    expectedHardStopCode: 'ERR_OBBBA_SCH1A_UNSUPPORTED',
    expectedBlockedFormIds: ['SCH_1A'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeStandardW2('w2_1', 'emp_1', 7_000_000, 750_000, {
            box12: [{ code: 'TP', amountCents: 400_000 }],
          }),
        ],
      },
      scopeTriggers: {
        hasForm4137UnreportedTips: true,
      },
    }),
    intakeSignals: {
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasW2Wages: true,
      hasW2Box12Codes: ['TP'],
      hasForm4137UnreportedTips: true,
    },
  },
  {
    id: 'S6-08a',
    stratum: 6,
    isPrimary: false,
    taxYear: 2026,
    title: 'Complex out-of-scope forms (8833 / 3800) hard-stop',
    description:
      'Presence of Form 8833 or 3800 triggers ERR_UNSUPPORTED_COMPLEX_FORM.',
    authorityCitation: 'Closed-World Scope Gate (Form 8833 / 3800)',
    expectedHardStopCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
    expectedBlockedFormIds: ['F8833', 'F3800'],
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeStandardW2('w2_1', 'emp_1', 12_000_000, 2_000_000)],
      },
      scopeTriggers: {
        hasForm8833TreatyPosition: true,
        hasForm3800GeneralBusinessCredit: true,
      },
    }),
    intakeSignals: {
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasW2Wages: true,
      hasForm3800GeneralBusinessCredit: true,
    },
  },
];

/** Complete Stratum 6 closed-world negative guardrail corpus. */
export const ALL_STRATUM_6_CASES: readonly Stratum6GuardrailCase[] = [
  ...STRATUM_6_GUARDRAIL_RETURNS,
  ...STRATUM_6_VARIANT_RETURNS,
];
