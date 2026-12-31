import {
  cents,
  employerRef,
  multiplyCentsByRateBps,
  payerRef,
  rateBps,
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  w2Ref,
  wholeDollars,
  type Cents,
  type ComputedForm1040Tier0,
  type ComputedSchedule3Tier0,
  type ComputedScheduleBTier0,
  type ExcessSsDiagnostic,
  type FormId,
  type LintCode,
  type OwnerRole,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
  type WholeDollars,
} from '@taxir/core';

/** Expected `$0`-tolerance snapshot for a Stratum 1 golden return. */
export interface Stratum1ExpectedSnapshot {
  readonly f1040: ComputedForm1040Tier0;
  readonly scheduleB: ComputedScheduleBTier0;
  readonly schedule3: ComputedSchedule3Tier0;
  readonly attachedForms: readonly FormId[];
  readonly excessSsDiagnostics?: Readonly<Partial<Record<OwnerRole, ExcessSsDiagnostic>>>;
  readonly expectedLint: {
    readonly expectedHardBlocked: boolean;
    readonly expectedPassed: boolean;
    readonly expectedWarningCodes: readonly LintCode[];
    readonly expectedInfoCodes: readonly LintCode[];
    readonly expectedErrorCodes: readonly LintCode[];
    /**
     * When true, high-income QDCGTW fixtures (`> $545k`) may trigger Tier 2 NIIT
     * scope gates in strict Tier 0 lint while remaining valid Tier 0 QDCGTW math fixtures.
     */
    readonly allowTier2NiitScopeGateInTier0?: boolean;
  };
  readonly perDocumentRoundingLine1aDollars?: WholeDollars;
}

/** Curated Stratum 1 Tier 0 golden return with exact expected snapshots. */
export interface Stratum1GoldenCase {
  readonly id: string;
  readonly stratum: 1;
  readonly isPrimary: boolean;
  readonly taxYear: TaxYear;
  readonly title: string;
  readonly description: string;
  readonly authorityCitation: string;
  readonly input: TaxIRReturnInput;
  readonly expected: Stratum1ExpectedSnapshot;
}

function makeConsistentW2(params: {
  readonly w2_ref: string;
  readonly employer_ref: string;
  readonly owner?: OwnerRole;
  readonly wagesCents: number;
  readonly fedWithheldCents: number;
}) {
  const wages = cents(params.wagesCents);
  const ssTax = multiplyCentsByRateBps(wages, rateBps(620));
  const medTax = multiplyCentsByRateBps(wages, rateBps(145));
  return {
    w2_ref: w2Ref(params.w2_ref),
    employer_ref: employerRef(params.employer_ref),
    owner: params.owner ?? ('TAXPAYER' as const),
    box1WagesCents: wages,
    box2FedTaxWithheldCents: cents(params.fedWithheldCents),
    box3SsWagesCents: wages,
    box4SsTaxWithheldCents: ssTax,
    box5MedicareWagesCents: wages,
    box6MedicareTaxWithheldCents: medTax,
  };
}

function makeSchB(params: {
  readonly isAttached: boolean;
  readonly partI?: number;
  readonly partII?: number;
  readonly hasForeignAccounts?: boolean;
  readonly fbarRequired?: boolean;
  readonly hasForeignTrust?: boolean;
}): ComputedScheduleBTier0 {
  return {
    isAttached: params.isAttached,
    partITotalInterestDollars: wholeDollars(params.partI ?? 0),
    partIITotalDividendsDollars: wholeDollars(params.partII ?? 0),
    partIIIHasForeignAccounts: params.hasForeignAccounts ?? false,
    partIIIFbarRequired: params.fbarRequired ?? false,
    partIIIHasForeignTrust: params.hasForeignTrust ?? false,
  };
}

function makeSch3(params: {
  readonly isAttached: boolean;
  readonly line10?: number;
  readonly line11?: number;
}): ComputedSchedule3Tier0 {
  const line10 = params.line10 ?? 0;
  const line11 = params.line11 ?? 0;
  return {
    isAttached: params.isAttached,
    line10ExtensionPaymentDollars: wholeDollars(line10),
    line11ExcessSocialSecurityWithheldDollars: wholeDollars(line11),
    line15TotalOtherPaymentsDollars: wholeDollars(line10 + line11),
  };
}

function makeF1040(
  fields: Omit<
    { [K in keyof ComputedForm1040Tier0]: ComputedForm1040Tier0[K] extends WholeDollars ? number : ComputedForm1040Tier0[K] },
    | 'line1zTotalWages'
    | 'line2aTaxExemptInterest'
    | 'line2bTaxableInterest'
    | 'line3aQualifiedDividends'
    | 'line3bOrdinaryDividends'
    | 'line7aCapitalGainDistributions'
    | 'line10AdjustmentsToIncome'
    | 'line12fNonItemizerCharitableDeduction'
    | 'line13aSchedule1APartV'
    | 'line17Schedule2PartITax'
    | 'line18TaxPlusSchedule2'
    | 'line22TaxAfterCredits'
    | 'line23OtherTaxes'
    | 'line25bWithheld1099'
    | 'line25cWithheldOther'
    | 'line26EstimatedTaxPayments'
    | 'line31Schedule3Line15Payments'
    | 'line32TotalOtherPayments'
  > & {
    line1zTotalWages?: number;
    line2aTaxExemptInterest?: number;
    line2bTaxableInterest?: number;
    line3aQualifiedDividends?: number;
    line3bOrdinaryDividends?: number;
    line7aCapitalGainDistributions?: number;
    line10AdjustmentsToIncome?: number;
    line12fNonItemizerCharitableDeduction?: number;
    line13aSchedule1APartV?: number;
    line17Schedule2PartITax?: number;
    line18TaxPlusSchedule2?: number;
    line22TaxAfterCredits?: number;
    line23OtherTaxes?: number;
    line25bWithheld1099?: number;
    line25cWithheldOther?: number;
    line26EstimatedTaxPayments?: number;
    line31Schedule3Line15Payments?: number;
    line32TotalOtherPayments?: number;
  }
): ComputedForm1040Tier0 {
  const l31 = fields.line31Schedule3Line15Payments ?? 0;
  return {
    line1aWages: wholeDollars(fields.line1aWages),
    line1zTotalWages: wholeDollars(fields.line1zTotalWages ?? fields.line1aWages),
    line2aTaxExemptInterest: wholeDollars(fields.line2aTaxExemptInterest ?? 0),
    line2bTaxableInterest: wholeDollars(fields.line2bTaxableInterest ?? 0),
    line3aQualifiedDividends: wholeDollars(fields.line3aQualifiedDividends ?? 0),
    line3bOrdinaryDividends: wholeDollars(fields.line3bOrdinaryDividends ?? 0),
    line7aCapitalGainDistributions: wholeDollars(fields.line7aCapitalGainDistributions ?? 0),
    line9TotalIncome: wholeDollars(fields.line9TotalIncome),
    line10AdjustmentsToIncome: wholeDollars(fields.line10AdjustmentsToIncome ?? 0),
    line11AdjustedGrossIncome: wholeDollars(fields.line11AdjustedGrossIncome),
    line12eStandardDeduction: wholeDollars(fields.line12eStandardDeduction),
    line12fNonItemizerCharitableDeduction: wholeDollars(
      fields.line12fNonItemizerCharitableDeduction ?? 0
    ),
    line13aSchedule1APartV: wholeDollars(fields.line13aSchedule1APartV ?? 0),
    line13aSchedule1ATotal: wholeDollars(fields.line13aSchedule1APartV ?? 0),
    line14TotalDeductions: wholeDollars(fields.line14TotalDeductions),
    line15TaxableIncome: wholeDollars(fields.line15TaxableIncome),
    line16Tax: wholeDollars(fields.line16Tax),
    ...(fields.line17Schedule2PartITax !== undefined
      ? { line17Schedule2PartITax: wholeDollars(fields.line17Schedule2PartITax) }
      : {}),
    ...(fields.line18TaxPlusSchedule2 !== undefined
      ? { line18TaxPlusSchedule2: wholeDollars(fields.line18TaxPlusSchedule2) }
      : {}),
    ...(fields.line22TaxAfterCredits !== undefined
      ? { line22TaxAfterCredits: wholeDollars(fields.line22TaxAfterCredits) }
      : {}),
    ...(fields.line23OtherTaxes !== undefined
      ? { line23OtherTaxes: wholeDollars(fields.line23OtherTaxes) }
      : {}),
    line24TotalTax: wholeDollars(fields.line24TotalTax),
    line25aWithheldW2: wholeDollars(fields.line25aWithheldW2),
    line25bWithheld1099: wholeDollars(fields.line25bWithheld1099 ?? 0),
    line25cWithheldOther: wholeDollars(fields.line25cWithheldOther ?? 0),
    line25dTotalWithheld: wholeDollars(fields.line25dTotalWithheld),
    line26EstimatedTaxPayments: wholeDollars(fields.line26EstimatedTaxPayments ?? 0),
    line31Schedule3Line15Payments: wholeDollars(l31),
    line32TotalOtherPayments: wholeDollars(fields.line32TotalOtherPayments ?? l31),
    line33TotalPayments: wholeDollars(fields.line33TotalPayments),
    line34Overpaid: wholeDollars(fields.line34Overpaid),
    line35aRefunded: wholeDollars(fields.line35aRefunded),
    line37AmountYouOwe: wholeDollars(fields.line37AmountYouOwe),
    taxComputationMethod: fields.taxComputationMethod,
  };
}

function parseInput(raw: TaxIRReturnInputRaw): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    ...raw,
  });
}

function defaultCleanLint(): Stratum1ExpectedSnapshot['expectedLint'] {
  return {
    expectedHardBlocked: false,
    expectedPassed: true,
    expectedWarningCodes: [],
    expectedInfoCodes: [],
    expectedErrorCodes: [],
  };
}

function makeExcessSsDiag(params: {
  readonly owner: OwnerRole;
  readonly distinctEmployerCount: number;
  readonly totalSsWagesCents: number;
  readonly totalSsTaxWithheldCents: number;
  readonly maxStatutoryWithholdingCents: number;
  readonly excessWithheldCents: number;
  readonly refundableExcessDollars: number;
  readonly singleEmployerOverwithheldCents: number;
}): ExcessSsDiagnostic {
  return {
    owner: params.owner,
    distinctEmployerCount: params.distinctEmployerCount,
    totalSsWagesCents: cents(params.totalSsWagesCents),
    totalSsTaxWithheldCents: cents(params.totalSsTaxWithheldCents),
    maxStatutoryWithholdingCents: cents(params.maxStatutoryWithholdingCents),
    excessWithheldCents: cents(params.excessWithheldCents),
    refundableExcessDollars: wholeDollars(params.refundableExcessDollars),
    singleEmployerOverwithheldCents: cents(params.singleEmployerOverwithheldCents),
  };
}

/**
 * All 12 curated Primary Stratum 1 Golden Synthetic Returns for TY 2026
 * (`docs/authority-and-verification.md` §2.4).
 */
export const STRATUM_1_GOLDEN_RETURNS: readonly Stratum1GoldenCase[] = [
  // 1. $0.49 / $0.50 / $0.51 HALF_UP rounding edges
  {
    id: 'S1-01',
    stratum: 1,
    isPrimary: true,
    taxYear: 2026,
    title: 'IRS HALF_UP $0.49 / $0.50 / $0.51 rounding edges',
    description:
      'Verifies IRS whole-dollar HALF_UP rounding across W-2 wages ($40,000.50 -> $40,001), W-2 withholding ($4,000.49 -> $4,000), 1099-INT ($500.51 -> $501), 1099-DIV ($200.49 -> $200), and estimated payments ($100.50 -> $101).',
    authorityCitation: 'Form 1040 Instructions (Rounding); Rev. Proc. 2025-32',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 4_000_050,
            fedWithheldCents: 400_049,
          }),
        ],
        interest1099: [
          {
            payer_ref: payerRef('payer_int_1'),
            box1InterestIncomeCents: cents(50_051),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('payer_div_1'),
            box1aOrdinaryDividendsCents: cents(20_049),
            box1bQualifiedDividendsCents: cents(0),
          },
        ],
      },
      payments: {
        estimatedTaxPaymentsCents: cents(10_050),
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 40_001,
        line2bTaxableInterest: 501,
        line3bOrdinaryDividends: 200,
        line9TotalIncome: 40_702,
        line11AdjustedGrossIncome: 40_702,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 24_602,
        line16Tax: 2_707,
        line24TotalTax: 2_707,
        line25aWithheldW2: 4_000,
        line25dTotalWithheld: 4_000,
        line26EstimatedTaxPayments: 101,
        line33TotalPayments: 4_101,
        line34Overpaid: 1_394,
        line35aRefunded: 1_394,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false, partI: 501, partII: 200 }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },

  // 2. Two W-2s at $40,000.40 each -> aggregate-first $80,001
  {
    id: 'S1-02',
    stratum: 1,
    isPrimary: true,
    taxYear: 2026,
    title: 'Aggregate-first multi-W-2 rounding ($40,000.40 + $40,000.40 -> $80,001)',
    description:
      'Sums two W-2s of $40,000.40 in exact cents before HALF_UP rounding to $80,001 (contrast $80,000 under per-document rounding), with RFC 6901 provenance sidecar.',
    authorityCitation: 'Form 1040 Line 1a Instructions; MeF F1040-112; docs/authority-and-verification.md §2.2',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 4_000_040,
            fedWithheldCents: 450_040,
          }),
          makeConsistentW2({
            w2_ref: 'w2_2',
            employer_ref: 'emp_2',
            wagesCents: 4_000_040,
            fedWithheldCents: 450_040,
          }),
        ],
        interest1099: [],
        dividends1099: [],
      },
      provenance: {
        '/income/w2/0/box1WagesCents': {
          source_doc_id: 'doc_w2_1',
          box_ref: 'W-2 Box 1',
          confidence: 0.99,
          verification_status: 'extracted',
        },
        '/income/w2/1/box1WagesCents': {
          source_doc_id: 'doc_w2_2',
          box_ref: 'W-2 Box 1',
          confidence: 0.99,
          verification_status: 'user_confirmed',
        },
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 80_001,
        line9TotalIncome: 80_001,
        line11AdjustedGrossIncome: 80_001,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 63_901,
        line16Tax: 8_776,
        line24TotalTax: 8_776,
        line25aWithheldW2: 9_001,
        line25dTotalWithheld: 9_001,
        line33TotalPayments: 9_001,
        line34Overpaid: 225,
        line35aRefunded: 225,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
      perDocumentRoundingLine1aDollars: wholeDollars(80_000),
    },
  },

  // 3. $99,999 IRS Tax Table top interval [99950, 100000) midpoint $99,975
  {
    id: 'S1-03',
    stratum: 1,
    isPrimary: true,
    taxYear: 2026,
    title: 'IRS Tax Table ceiling $99,999 ([99950, 100000) midpoint $99,975)',
    description:
      'Tests final IRS Tax Table interval [99,950, 100,000) evaluated at midpoint $99,975 ($16,707 vs $16,712 continuous = -$5 delta).',
    authorityCitation: 'IRC § 3(a); Rev. Proc. 2025-32 § 4.01 Table 3',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 11_609_900,
            fedWithheldCents: 1_600_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 116_099,
        line9TotalIncome: 116_099,
        line11AdjustedGrossIncome: 116_099,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 99_999,
        line16Tax: 16_707,
        line24TotalTax: 16_707,
        line25aWithheldW2: 16_000,
        line25dTotalWithheld: 16_000,
        line33TotalPayments: 16_000,
        line34Overpaid: 0,
        line35aRefunded: 0,
        line37AmountYouOwe: 707,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },

  // 4. $100,000 Tax Computation Worksheet cliff
  {
    id: 'S1-04',
    stratum: 1,
    isPrimary: true,
    taxYear: 2026,
    title: 'Tax Computation Worksheet cliff at exact $100,000 taxable income',
    description:
      'Tests strict switch at $100,000 taxable income from Tax Table to continuous Tax Computation Worksheet ($16,712, exact $0 oracle delta).',
    authorityCitation: 'IRC § 3(a); Form 1040 Line 16 Tax Computation Worksheet; Rev. Proc. 2025-32',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 11_610_000,
            fedWithheldCents: 1_600_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 116_100,
        line9TotalIncome: 116_100,
        line11AdjustedGrossIncome: 116_100,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 100_000,
        line16Tax: 16_712,
        line24TotalTax: 16_712,
        line25aWithheldW2: 16_000,
        line25dTotalWithheld: 16_000,
        line33TotalPayments: 16_000,
        line34Overpaid: 0,
        line35aRefunded: 0,
        line37AmountYouOwe: 712,
        taxComputationMethod: 'TAX_COMPUTATION_WORKSHEET',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },

  // 5. MFJ age 65+ and blind additional standard deductions
  {
    id: 'S1-05',
    stratum: 1,
    isPrimary: true,
    taxYear: 2026,
    title: 'MFJ age 65+ and blind additional standard deduction (3 conditions)',
    description:
      'Both spouses 65+ plus primary blind: $32,200 + 3 * $1,650 = $37,150 standard deduction without DOB PII.',
    authorityCitation: 'IRC § 63(f); Rev. Proc. 2025-32 § 4.14(1),(3)',
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '65_or_older',
        isBlind: true,
        spouseAgeBand: '65_or_older',
        spouseIsBlind: false,
      },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            owner: 'TAXPAYER',
            wagesCents: 6_000_000,
            fedWithheldCents: 500_000,
          }),
          makeConsistentW2({
            w2_ref: 'w2_2',
            employer_ref: 'emp_2',
            owner: 'SPOUSE',
            wagesCents: 4_000_000,
            fedWithheldCents: 300_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 100_000,
        line9TotalIncome: 100_000,
        line11AdjustedGrossIncome: 100_000,
        line12eStandardDeduction: 37_150,
        line13aSchedule1APartV: 12_000,
        line14TotalDeductions: 49_150,
        line15TaxableIncome: 50_850,
        line16Tax: 5_609,
        line24TotalTax: 5_609,
        line25aWithheldW2: 8_000,
        line25dTotalWithheld: 8_000,
        line33TotalPayments: 8_000,
        line34Overpaid: 2_391,
        line35aRefunded: 2_391,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040', 'SCH_1A'],
      expectedLint: defaultCleanLint(),
    },
  },

  // 6. Dependent standard deduction max($1,350, earnedIncome + $450)
  {
    id: 'S1-06',
    stratum: 1,
    isPrimary: true,
    taxYear: 2026,
    title: 'Dependent standard deduction max($1,350, earnedIncome + $450)',
    description:
      'Claimed dependent with $4,000 W-2 wages and $1,000 interest gets $4,450 standard deduction and $550 taxable income (no Kiddie Tax since age 19-23 non-student and unearned <= $2,700).',
    authorityCitation: 'IRC § 63(c)(5); Rev. Proc. 2025-32 § 4.14(2)',
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '19_to_23',
        isFullTimeStudent: false,
        canBeClaimedAsDependent: true,
      },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 400_000,
            fedWithheldCents: 0,
          }),
        ],
        interest1099: [
          {
            payer_ref: payerRef('payer_int_1'),
            box1InterestIncomeCents: cents(100_000),
          },
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 4_000,
        line2bTaxableInterest: 1_000,
        line9TotalIncome: 5_000,
        line11AdjustedGrossIncome: 5_000,
        line12eStandardDeduction: 4_450,
        line14TotalDeductions: 4_450,
        line15TaxableIncome: 550,
        line16Tax: 56,
        line24TotalTax: 56,
        line25aWithheldW2: 0,
        line25dTotalWithheld: 0,
        line33TotalPayments: 0,
        line34Overpaid: 0,
        line35aRefunded: 0,
        line37AmountYouOwe: 56,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false, partI: 1_000 }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },

  // 7. MFS where spouseItemizes: true -> $0 standard deduction
  {
    id: 'S1-07',
    stratum: 1,
    isPrimary: true,
    taxYear: 2026,
    title: 'MFS spouse itemizes -> $0 standard deduction',
    description:
      'Enforces IRC § 63(c)(6)(A) forcing standard deduction to $0 when filingStatus is MFS and spouseItemizes is true.',
    authorityCitation: 'IRC § 63(c)(6)(A); Form 1040 Line 12e Instructions',
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'MFS',
        taxpayerAgeBand: '24_to_54',
        spouseItemizes: true,
      },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 6_500_000,
            fedWithheldCents: 950_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 65_000,
        line9TotalIncome: 65_000,
        line11AdjustedGrossIncome: 65_000,
        line12eStandardDeduction: 0,
        line14TotalDeductions: 0,
        line15TaxableIncome: 65_000,
        line16Tax: 9_018,
        line24TotalTax: 9_018,
        line25aWithheldW2: 9_500,
        line25dTotalWithheld: 9_500,
        line33TotalPayments: 9_500,
        line34Overpaid: 482,
        line35aRefunded: 482,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040', 'SCH_A'],
      expectedLint: {
        expectedHardBlocked: false,
        expectedPassed: true,
        expectedWarningCodes: [],
        expectedInfoCodes: ['INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED'],
        expectedErrorCodes: [],
      },
    },
  },

  // 8. 1099-DIV QDCGTW 0% bracket + Schedule B > $1,500 attachment
  {
    id: 'S1-08',
    stratum: 1,
    isPrimary: true,
    taxYear: 2026,
    title: '1099-DIV QDCGTW 0% preferential bracket & Schedule B > $1,500 attachment',
    description:
      'Single filer with $40,000 wages, $2,000 taxable interest (+ $500 tax-exempt interest on Line 2a), $4,000 ordinary dividends ($3,000 qualified), and $1,000 cap gain distributions; taxable income $30,900 falls wholly inside the 0% preferential ceiling ($49,450), triggering Schedule B.',
    authorityCitation: 'IRC § 1(h); Rev. Proc. 2025-32 § 4.03; Schedule B Instructions',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 4_000_000,
            fedWithheldCents: 320_000,
          }),
        ],
        interest1099: [
          {
            payer_ref: payerRef('payer_bank_1'),
            box1InterestIncomeCents: cents(200_000),
            box8TaxExemptInterestCents: cents(50_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('payer_broker_1'),
            box1aOrdinaryDividendsCents: cents(400_000),
            box1bQualifiedDividendsCents: cents(300_000),
            box2aTotalCapitalGainDistributionsCents: cents(100_000),
          },
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 40_000,
        line2aTaxExemptInterest: 500,
        line2bTaxableInterest: 2_000,
        line3aQualifiedDividends: 3_000,
        line3bOrdinaryDividends: 4_000,
        line7aCapitalGainDistributions: 1_000,
        line9TotalIncome: 47_000,
        line11AdjustedGrossIncome: 47_000,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 30_900,
        line16Tax: 2_983,
        line24TotalTax: 2_983,
        line25aWithheldW2: 3_200,
        line25dTotalWithheld: 3_200,
        line33TotalPayments: 3_200,
        line34Overpaid: 217,
        line35aRefunded: 217,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'QDCGTW',
      }),
      scheduleB: makeSchB({ isAttached: true, partI: 2_000, partII: 4_000 }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040', 'SCH_B'],
      expectedLint: defaultCleanLint(),
    },
  },

  // 9. 1099-DIV QDCGTW spanning 0% -> 15% -> 20% brackets (MFJ)
  {
    id: 'S1-09',
    stratum: 1,
    isPrimary: true,
    taxYear: 2026,
    title: 'MFJ 1099-DIV QDCGTW spanning 0% -> 15% -> 20% brackets',
    description:
      'MFJ return with $50,000 ordinary taxable income plus $600,000 preferential income ($550,000 qualified dividends + $50,000 cap gain distributions): $48,900 @ 0%, $514,800 @ 15% ($77,220), $36,300 @ 20% ($7,260), ordinary tax $5,507 -> $89,987.',
    authorityCitation: 'IRC § 1(h)(1), § 1(j)(5); Rev. Proc. 2025-32 § 4.03',
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
      },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 8_220_000,
            fedWithheldCents: 1_000_000,
          }),
        ],
        dividends1099: [
          {
            payer_ref: payerRef('payer_broker_1'),
            box1aOrdinaryDividendsCents: cents(55_000_000),
            box1bQualifiedDividendsCents: cents(55_000_000),
            box2aTotalCapitalGainDistributionsCents: cents(5_000_000),
          },
        ],
      },
      payments: {
        estimatedTaxPaymentsCents: cents(7_500_000),
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 82_200,
        line3aQualifiedDividends: 550_000,
        line3bOrdinaryDividends: 550_000,
        line7aCapitalGainDistributions: 50_000,
        line9TotalIncome: 682_200,
        line11AdjustedGrossIncome: 682_200,
        line12eStandardDeduction: 32_200,
        line14TotalDeductions: 32_200,
        line15TaxableIncome: 650_000,
        line16Tax: 89_987,
        line17Schedule2PartITax: 0,
        line18TaxPlusSchedule2: 89_987,
        line22TaxAfterCredits: 89_987,
        line23OtherTaxes: 16_424,
        line24TotalTax: 106_411,
        line25aWithheldW2: 10_000,
        line25dTotalWithheld: 10_000,
        line26EstimatedTaxPayments: 75_000,
        line33TotalPayments: 85_000,
        line34Overpaid: 0,
        line35aRefunded: 0,
        line37AmountYouOwe: 21_411,
        taxComputationMethod: 'QDCGTW',
      }),
      scheduleB: makeSchB({ isAttached: true, partI: 0, partII: 550_000 }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040', 'SCH_B', 'SCH_2', 'F8960'],
      expectedLint: defaultCleanLint(),
    },
  },

  // 10. Draft Form 1040 Line 12f non-itemizer cash charitable ($1k Single cap)
  {
    id: 'S1-10',
    stratum: 1,
    isPrimary: true,
    taxYear: 2026,
    title: 'OBBBA Line 12f non-itemizer cash charitable deduction ($1,000 Single cap)',
    description:
      'Single standard-deduction filer with $1,500 attested qualifying public-charity cash gift capped at $1,000 on Line 12f without reducing AGI.',
    authorityCitation: 'P.L. 119-21 § 70424; IRC § 170(p); Form 1040 (2026 Draft) Line 12f',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 6_000_000,
            fedWithheldCents: 550_000,
          }),
        ],
      },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: cents(150_000),
        qualifyingPublicCharityCashOnlyAttested: true,
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 60_000,
        line9TotalIncome: 60_000,
        line11AdjustedGrossIncome: 60_000,
        line12eStandardDeduction: 16_100,
        line12fNonItemizerCharitableDeduction: 1_000,
        line14TotalDeductions: 17_100,
        line15TaxableIncome: 42_900,
        line16Tax: 4_903,
        line24TotalTax: 4_903,
        line25aWithheldW2: 5_500,
        line25dTotalWithheld: 5_500,
        line33TotalPayments: 5_500,
        line34Overpaid: 597,
        line35aRefunded: 597,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },

  // 11. Excess SS withholding across 2+ distinct employer_refs (>$184,500 -> Schedule 3 Line 11)
  {
    id: 'S1-11',
    stratum: 1,
    isPrimary: true,
    taxYear: 2026,
    title: 'Excess Social Security withholding across 2 distinct employer_refs -> Schedule 3 Line 11',
    description:
      'Two W-2s from distinct employers emp_1 ($110,000, Box 4 $6,820) and emp_2 ($85,000, Box 4 $5,270) total $12,090 SS tax vs $11,439 TY 2026 cap -> $651 refundable credit on Schedule 3 Line 11.',
    authorityCitation: 'IRC § 3121(a)(1), § 6413(c); SSA 2026 OASDI Base ($184,500); Schedule 3 Line 11',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 11_000_000,
            fedWithheldCents: 1_800_000,
          }),
          makeConsistentW2({
            w2_ref: 'w2_2',
            employer_ref: 'emp_2',
            wagesCents: 8_500_000,
            fedWithheldCents: 1_400_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 195_000,
        line9TotalIncome: 195_000,
        line11AdjustedGrossIncome: 195_000,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 178_900,
        line16Tax: 35_534,
        line24TotalTax: 35_534,
        line25aWithheldW2: 32_000,
        line25dTotalWithheld: 32_000,
        line31Schedule3Line15Payments: 651,
        line32TotalOtherPayments: 651,
        line33TotalPayments: 32_651,
        line34Overpaid: 0,
        line35aRefunded: 0,
        line37AmountYouOwe: 2_883,
        taxComputationMethod: 'TAX_COMPUTATION_WORKSHEET',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: true, line11: 651 }),
      attachedForms: ['F1040', 'SCH_3'],
      excessSsDiagnostics: {
        TAXPAYER: makeExcessSsDiag({
          owner: 'TAXPAYER',
          distinctEmployerCount: 2,
          totalSsWagesCents: 19_500_000,
          totalSsTaxWithheldCents: 1_209_000,
          maxStatutoryWithholdingCents: 1_143_900,
          excessWithheldCents: 65_100,
          refundableExcessDollars: 651,
          singleEmployerOverwithheldCents: 0,
        }),
      },
      expectedLint: defaultCleanLint(),
    },
  },

  // 12. Excess SS over-withholding from 1 employer_ref ($0 refundable + warning)
  {
    id: 'S1-12',
    stratum: 1,
    isPrimary: true,
    taxYear: 2026,
    title: 'Single-employer Excess Social Security over-withholding -> $0 Schedule 3 + warning',
    description:
      'Two W-2s sharing the same employer_ref emp_1 totaling $195,000 ($12,090 SS tax withheld): $0 refundable on Schedule 3 Line 11 and emits WARN_SINGLE_EMPLOYER_EXCESS_SS.',
    authorityCitation: 'IRC § 6413(c); Form 1040 Schedule 3 Line 11 Instructions',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 11_000_000,
            fedWithheldCents: 1_800_000,
          }),
          makeConsistentW2({
            w2_ref: 'w2_2',
            employer_ref: 'emp_1',
            wagesCents: 8_500_000,
            fedWithheldCents: 1_400_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 195_000,
        line9TotalIncome: 195_000,
        line11AdjustedGrossIncome: 195_000,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 178_900,
        line16Tax: 35_534,
        line24TotalTax: 35_534,
        line25aWithheldW2: 32_000,
        line25dTotalWithheld: 32_000,
        line31Schedule3Line15Payments: 0,
        line32TotalOtherPayments: 0,
        line33TotalPayments: 32_000,
        line34Overpaid: 0,
        line35aRefunded: 0,
        line37AmountYouOwe: 3_534,
        taxComputationMethod: 'TAX_COMPUTATION_WORKSHEET',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      excessSsDiagnostics: {
        TAXPAYER: makeExcessSsDiag({
          owner: 'TAXPAYER',
          distinctEmployerCount: 1,
          totalSsWagesCents: 19_500_000,
          totalSsTaxWithheldCents: 1_209_000,
          maxStatutoryWithholdingCents: 1_143_900,
          excessWithheldCents: 65_100,
          refundableExcessDollars: 0,
          singleEmployerOverwithheldCents: 65_100,
        }),
      },
      expectedLint: {
        expectedHardBlocked: false,
        expectedPassed: true,
        expectedWarningCodes: ['WARN_SINGLE_EMPLOYER_EXCESS_SS'],
        expectedInfoCodes: [],
        expectedErrorCodes: [],
      },
    },
  },
];

/**
 * Additional TY 2026 boundary variants exercising every sub-case of Stratum 1
 * ($0.49/$0.50/$0.51 step, $99,975/$100,050 cliffs, Single 65+/blind, MFJ 4 conditions,
 * HOH, QSS, dependent floor/cap, Single QDCGTW 0->15->20, MFJ $2k / unattested Line 12f).
 */
export const STRATUM_1_BOUNDARY_VARIANTS: readonly Stratum1GoldenCase[] = [
  {
    id: 'S1-01a',
    stratum: 1,
    isPrimary: false,
    taxYear: 2026,
    title: 'HALF_UP lower edge ($30,049.49 -> $30,049)',
    description: 'Verifies .49 rounds down to $30,049 -> taxable income $13,949 ([13900, 13950) row).',
    authorityCitation: 'Form 1040 Rounding Instructions',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 3_004_949,
            fedWithheldCents: 200_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 30_049,
        line9TotalIncome: 30_049,
        line11AdjustedGrossIncome: 30_049,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 13_949,
        line16Tax: 1_423,
        line24TotalTax: 1_423,
        line25aWithheldW2: 2_000,
        line25dTotalWithheld: 2_000,
        line33TotalPayments: 2_000,
        line34Overpaid: 577,
        line35aRefunded: 577,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-01b',
    stratum: 1,
    isPrimary: false,
    taxYear: 2026,
    title: 'HALF_UP exact tie ($30,049.50 -> $30,050)',
    description: 'Verifies .50 rounds half-up to $30,050 -> taxable income $13,950 (crosses into [13950, 14000) row).',
    authorityCitation: 'Form 1040 Rounding Instructions',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 3_004_950,
            fedWithheldCents: 200_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 30_050,
        line9TotalIncome: 30_050,
        line11AdjustedGrossIncome: 30_050,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 13_950,
        line16Tax: 1_429,
        line24TotalTax: 1_429,
        line25aWithheldW2: 2_000,
        line25dTotalWithheld: 2_000,
        line33TotalPayments: 2_000,
        line34Overpaid: 571,
        line35aRefunded: 571,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-01c',
    stratum: 1,
    isPrimary: false,
    taxYear: 2026,
    title: 'HALF_UP upper edge ($30,049.51 -> $30,050)',
    description: 'Verifies .51 rounds up to $30,050 -> taxable income $13,950.',
    authorityCitation: 'Form 1040 Rounding Instructions',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 3_004_951,
            fedWithheldCents: 200_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 30_050,
        line9TotalIncome: 30_050,
        line11AdjustedGrossIncome: 30_050,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 13_950,
        line16Tax: 1_429,
        line24TotalTax: 1_429,
        line25aWithheldW2: 2_000,
        line25dTotalWithheld: 2_000,
        line33TotalPayments: 2_000,
        line34Overpaid: 571,
        line35aRefunded: 571,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-03a',
    stratum: 1,
    isPrimary: false,
    taxYear: 2026,
    title: 'IRS Tax Table exact midpoint $99,975 (zero refund / zero owed)',
    description:
      'Taxable income $99,975 is the exact midpoint of [99,950, 100,000), yielding $0 Tax Table midpoint delta ($16,707) and exact $0 balance due/refund.',
    authorityCitation: 'IRC § 3(a); Rev. Proc. 2025-32 § 4.01 Table 3',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 11_607_500,
            fedWithheldCents: 1_670_700,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 116_075,
        line9TotalIncome: 116_075,
        line11AdjustedGrossIncome: 116_075,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 99_975,
        line16Tax: 16_707,
        line24TotalTax: 16_707,
        line25aWithheldW2: 16_707,
        line25dTotalWithheld: 16_707,
        line33TotalPayments: 16_707,
        line34Overpaid: 0,
        line35aRefunded: 0,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-04a',
    stratum: 1,
    isPrimary: false,
    taxYear: 2026,
    title: 'Tax Computation Worksheet $100,050 probe',
    description: 'Verifies continuous Tax Computation Worksheet arithmetic at $100,050 ($16,723).',
    authorityCitation: 'Form 1040 Line 16 Tax Computation Worksheet; Rev. Proc. 2025-32',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 11_615_000,
            fedWithheldCents: 1_700_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 116_150,
        line9TotalIncome: 116_150,
        line11AdjustedGrossIncome: 116_150,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 100_050,
        line16Tax: 16_723,
        line24TotalTax: 16_723,
        line25aWithheldW2: 17_000,
        line25dTotalWithheld: 17_000,
        line33TotalPayments: 17_000,
        line34Overpaid: 277,
        line35aRefunded: 277,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_COMPUTATION_WORKSHEET',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-05a',
    stratum: 1,
    isPrimary: false,
    taxYear: 2026,
    title: 'Single age 65+ and blind additional standard deduction ($16,100 + 2*$2,050)',
    description: 'Single filer age 65+ and blind receives $20,200 standard deduction.',
    authorityCitation: 'IRC § 63(f); Rev. Proc. 2025-32 § 4.14(3)',
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '65_or_older',
        isBlind: true,
      },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 5_000_000,
            fedWithheldCents: 400_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 50_000,
        line9TotalIncome: 50_000,
        line11AdjustedGrossIncome: 50_000,
        line12eStandardDeduction: 20_200,
        line13aSchedule1APartV: 6_000,
        line14TotalDeductions: 26_200,
        line15TaxableIncome: 23_800,
        line16Tax: 2_611,
        line24TotalTax: 2_611,
        line25aWithheldW2: 4_000,
        line25dTotalWithheld: 4_000,
        line33TotalPayments: 4_000,
        line34Overpaid: 1_389,
        line35aRefunded: 1_389,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040', 'SCH_1A'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-05b',
    stratum: 1,
    isPrimary: false,
    taxYear: 2026,
    title: 'MFJ both 65+ and both blind (4 conditions = $38,800)',
    description: 'Verifies maximum 4-condition MFJ standard deduction ($32,200 + 4 * $1,650 = $38,800).',
    authorityCitation: 'IRC § 63(f); Rev. Proc. 2025-32 § 4.14(3)',
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '65_or_older',
        isBlind: true,
        spouseAgeBand: '65_or_older',
        spouseIsBlind: true,
      },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 10_000_000,
            fedWithheldCents: 800_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 100_000,
        line9TotalIncome: 100_000,
        line11AdjustedGrossIncome: 100_000,
        line12eStandardDeduction: 38_800,
        line13aSchedule1APartV: 12_000,
        line14TotalDeductions: 50_800,
        line15TaxableIncome: 49_200,
        line16Tax: 5_411,
        line24TotalTax: 5_411,
        line25aWithheldW2: 8_000,
        line25dTotalWithheld: 8_000,
        line33TotalPayments: 8_000,
        line34Overpaid: 2_589,
        line35aRefunded: 2_589,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040', 'SCH_1A'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-06a',
    stratum: 1,
    isPrimary: false,
    taxYear: 2026,
    title: 'Dependent standard deduction $1,350 minimum floor',
    description:
      'Claimed dependent with $0 earned income and $2,000 interest gets $1,350 floor deduction and triggers Schedule B (> $1,500).',
    authorityCitation: 'IRC § 63(c)(5)(A); Rev. Proc. 2025-32 § 4.14(2)',
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '19_to_23',
        isFullTimeStudent: false,
        canBeClaimedAsDependent: true,
      },
      income: {
        interest1099: [
          {
            payer_ref: payerRef('payer_int_1'),
            box1InterestIncomeCents: cents(200_000),
          },
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 0,
        line2bTaxableInterest: 2_000,
        line9TotalIncome: 2_000,
        line11AdjustedGrossIncome: 2_000,
        line12eStandardDeduction: 1_350,
        line14TotalDeductions: 1_350,
        line15TaxableIncome: 650,
        line16Tax: 66,
        line24TotalTax: 66,
        line25aWithheldW2: 0,
        line25dTotalWithheld: 0,
        line33TotalPayments: 0,
        line34Overpaid: 0,
        line35aRefunded: 0,
        line37AmountYouOwe: 66,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: true, partI: 2_000 }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040', 'SCH_B'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-06b',
    stratum: 1,
    isPrimary: false,
    taxYear: 2026,
    title: 'Dependent standard deduction capped at Single base ($16,100)',
    description:
      'Claimed dependent with $20,000 W-2 wages has (earned + $450 = $20,450) capped at $16,100 Single standard deduction.',
    authorityCitation: 'IRC § 63(c)(5); Rev. Proc. 2025-32 § 4.14(2)',
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '19_to_23',
        isFullTimeStudent: false,
        canBeClaimedAsDependent: true,
      },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 2_000_000,
            fedWithheldCents: 50_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 20_000,
        line9TotalIncome: 20_000,
        line11AdjustedGrossIncome: 20_000,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 3_900,
        line16Tax: 393,
        line24TotalTax: 393,
        line25aWithheldW2: 500,
        line25dTotalWithheld: 500,
        line33TotalPayments: 500,
        line34Overpaid: 107,
        line35aRefunded: 107,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-06c',
    stratum: 1,
    isPrimary: false,
    taxYear: 2026,
    title: 'HOH baseline ($24,150 standard deduction) + Schedule 3 Line 10 extension payment',
    description:
      'Head of Household with $75,000 wages, $24,150 standard deduction, and $500 Schedule 3 Line 10 extension payment.',
    authorityCitation: 'Rev. Proc. 2025-32 § 4.01 Table 2, § 4.14(1); Schedule 3 Line 10',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'HOH', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 7_500_000,
            fedWithheldCents: 550_000,
          }),
        ],
      },
      payments: {
        extensionPaymentCents: cents(50_000),
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 75_000,
        line9TotalIncome: 75_000,
        line11AdjustedGrossIncome: 75_000,
        line12eStandardDeduction: 24_150,
        line14TotalDeductions: 24_150,
        line15TaxableIncome: 50_850,
        line16Tax: 5_751,
        line24TotalTax: 5_751,
        line25aWithheldW2: 5_500,
        line25dTotalWithheld: 5_500,
        line31Schedule3Line15Payments: 500,
        line32TotalOtherPayments: 500,
        line33TotalPayments: 6_000,
        line34Overpaid: 249,
        line35aRefunded: 249,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: true, line10: 500 }),
      attachedForms: ['F1040', 'SCH_3'],
      expectedLint: {
        ...defaultCleanLint(),
        expectedWarningCodes: ['WARN_FORM_8867_DUE_DILIGENCE_REQUIRED'],
      },
    },
  },
  {
    id: 'S1-06d',
    stratum: 1,
    isPrimary: false,
    taxYear: 2026,
    title: 'QSS baseline ($32,200 standard deduction) + prior overpayment & other withholding',
    description:
      'Qualifying Surviving Spouse with $95,000 wages, $32,200 standard deduction, $200 applied prior-year overpayment, and $100 other Federal withholding.',
    authorityCitation: 'Rev. Proc. 2025-32 § 4.01 Table 1, § 4.14(1)',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'QSS', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 9_500_000,
            fedWithheldCents: 700_000,
          }),
        ],
      },
      payments: {
        appliedPriorYearOverpaymentCents: cents(20_000),
        otherFederalWithholdingCents: cents(10_000),
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 95_000,
        line9TotalIncome: 95_000,
        line11AdjustedGrossIncome: 95_000,
        line12eStandardDeduction: 32_200,
        line14TotalDeductions: 32_200,
        line15TaxableIncome: 62_800,
        line16Tax: 7_043,
        line24TotalTax: 7_043,
        line25aWithheldW2: 7_000,
        line25cWithheldOther: 100,
        line25dTotalWithheld: 7_100,
        line26EstimatedTaxPayments: 200,
        line33TotalPayments: 7_300,
        line34Overpaid: 257,
        line35aRefunded: 257,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-09a',
    stratum: 1,
    isPrimary: false,
    taxYear: 2026,
    title: 'Single 1099-DIV QDCGTW spanning 0% -> 15% -> 20% brackets (HALF_UP on 15%)',
    description:
      'Single filer with $30,000 ordinary taxable income + $570,000 preferential income: $19,450 @ 0%, $496,050 @ 15% ($74,407.50 -> $74,408 HALF_UP), $54,500 @ 20% ($10,900), ordinary $3,355 -> $88,663.',
    authorityCitation: 'IRC § 1(h)(1); Rev. Proc. 2025-32 § 4.03',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 4_610_000,
            fedWithheldCents: 500_000,
          }),
        ],
        dividends1099: [
          {
            payer_ref: payerRef('payer_broker_1'),
            box1aOrdinaryDividendsCents: cents(50_000_000),
            box1bQualifiedDividendsCents: cents(50_000_000),
            box2aTotalCapitalGainDistributionsCents: cents(7_000_000),
          },
        ],
      },
      payments: {
        estimatedTaxPaymentsCents: cents(8_000_000),
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 46_100,
        line3aQualifiedDividends: 500_000,
        line3bOrdinaryDividends: 500_000,
        line7aCapitalGainDistributions: 70_000,
        line9TotalIncome: 616_100,
        line11AdjustedGrossIncome: 616_100,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 600_000,
        line16Tax: 88_663,
        line17Schedule2PartITax: 298,
        line18TaxPlusSchedule2: 88_961,
        line22TaxAfterCredits: 88_961,
        line23OtherTaxes: 15_812,
        line24TotalTax: 104_773,
        line25aWithheldW2: 5_000,
        line25dTotalWithheld: 5_000,
        line26EstimatedTaxPayments: 80_000,
        line33TotalPayments: 85_000,
        line34Overpaid: 0,
        line35aRefunded: 0,
        line37AmountYouOwe: 19_773,
        taxComputationMethod: 'QDCGTW',
      }),
      scheduleB: makeSchB({ isAttached: true, partI: 0, partII: 500_000 }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040', 'SCH_B', 'SCH_2', 'F8960', 'F6251'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-10a',
    stratum: 1,
    isPrimary: false,
    taxYear: 2026,
    title: 'OBBBA Line 12f MFJ $2,000 cap',
    description:
      'MFJ standard-deduction filers with $2,500 attested qualifying public-charity cash gift capped at $2,000 on Line 12f.',
    authorityCitation: 'P.L. 119-21 § 70424; IRC § 170(p); Form 1040 (2026 Draft) Line 12f',
    input: parseInput({
      taxYear: 2026,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
      },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 11_000_000,
            fedWithheldCents: 900_000,
          }),
        ],
      },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: cents(250_000),
        qualifyingPublicCharityCashOnlyAttested: true,
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 110_000,
        line9TotalIncome: 110_000,
        line11AdjustedGrossIncome: 110_000,
        line12eStandardDeduction: 32_200,
        line12fNonItemizerCharitableDeduction: 2_000,
        line14TotalDeductions: 34_200,
        line15TaxableIncome: 75_800,
        line16Tax: 8_603,
        line24TotalTax: 8_603,
        line25aWithheldW2: 9_000,
        line25dTotalWithheld: 9_000,
        line33TotalPayments: 9_000,
        line34Overpaid: 397,
        line35aRefunded: 397,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-10b',
    stratum: 1,
    isPrimary: false,
    taxYear: 2026,
    title: 'OBBBA Line 12f unattested -> $0 deduction + ERR_LINE12F_ATTESTATION_REQUIRED',
    description:
      'Non-zero cash charitable gift without qualifyingPublicCharityCashOnlyAttested yields $0 Line 12f and triggers ERR_LINE12F_ATTESTATION_REQUIRED.',
    authorityCitation: 'IRC § 170(p); Form 1040 (2026 Draft) Line 12f',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 6_000_000,
            fedWithheldCents: 550_000,
          }),
        ],
      },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: cents(80_000),
        qualifyingPublicCharityCashOnlyAttested: false,
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 60_000,
        line9TotalIncome: 60_000,
        line11AdjustedGrossIncome: 60_000,
        line12eStandardDeduction: 16_100,
        line12fNonItemizerCharitableDeduction: 0,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 43_900,
        line16Tax: 5_023,
        line24TotalTax: 5_023,
        line25aWithheldW2: 5_500,
        line25dTotalWithheld: 5_500,
        line33TotalPayments: 5_500,
        line34Overpaid: 477,
        line35aRefunded: 477,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: {
        expectedHardBlocked: false,
        expectedPassed: false,
        expectedWarningCodes: [],
        expectedInfoCodes: [],
        expectedErrorCodes: ['ERR_LINE12F_ATTESTATION_REQUIRED'],
      },
    },
  },
];

/**
 * Paired TY 2025 verification subset (`getRuleset(2025)`) for immediate cross-checking
 * against PolicyEngine US and NBER TAXSIM (`docs/engineering-plan.md` §3).
 */
export const STRATUM_1_TY2025_PAIRED_RETURNS: readonly Stratum1GoldenCase[] = [
  {
    id: 'S1-2025-01',
    stratum: 1,
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 Tax Table $99,999 ([99950, 100000) midpoint $99,975)',
    description:
      'Paired TY 2025 return at $99,999 taxable income ($15,750 OBBBA-modified std ded, Rev. Proc. 2024-40 brackets -> $16,909 Tax Table vs $16,914 continuous).',
    authorityCitation: 'Rev. Proc. 2024-40 § 2.01; Rev. Proc. 2025-32 § 3; P.L. 119-21 § 70102',
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 11_574_900,
            fedWithheldCents: 1_600_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 115_749,
        line9TotalIncome: 115_749,
        line11AdjustedGrossIncome: 115_749,
        line12eStandardDeduction: 15_750,
        line14TotalDeductions: 15_750,
        line15TaxableIncome: 99_999,
        line16Tax: 16_909,
        line24TotalTax: 16_909,
        line25aWithheldW2: 16_000,
        line25dTotalWithheld: 16_000,
        line33TotalPayments: 16_000,
        line34Overpaid: 0,
        line35aRefunded: 0,
        line37AmountYouOwe: 909,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-2025-02',
    stratum: 1,
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 Tax Computation Worksheet $100,000 ($0 oracle delta)',
    description:
      'Paired TY 2025 return at $100,000 taxable income ($16,914 continuous Tax Computation Worksheet).',
    authorityCitation: 'Rev. Proc. 2024-40 § 2.01; Form 1040 (2025) Instructions',
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 11_575_000,
            fedWithheldCents: 1_700_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 115_750,
        line9TotalIncome: 115_750,
        line11AdjustedGrossIncome: 115_750,
        line12eStandardDeduction: 15_750,
        line14TotalDeductions: 15_750,
        line15TaxableIncome: 100_000,
        line16Tax: 16_914,
        line24TotalTax: 16_914,
        line25aWithheldW2: 17_000,
        line25dTotalWithheld: 17_000,
        line33TotalPayments: 17_000,
        line34Overpaid: 86,
        line35aRefunded: 86,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_COMPUTATION_WORKSHEET',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-2025-03',
    stratum: 1,
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 MFJ age 65+ and blind ($31,500 + 3 * $1,600 = $36,300)',
    description: 'Paired TY 2025 MFJ additional standard deduction return matching S1-05.',
    authorityCitation: 'Rev. Proc. 2024-40 § 2.15(3); Rev. Proc. 2025-32 § 3',
    input: parseInput({
      taxYear: 2025,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '65_or_older',
        isBlind: true,
        spouseAgeBand: '65_or_older',
        spouseIsBlind: false,
      },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            owner: 'TAXPAYER',
            wagesCents: 6_000_000,
            fedWithheldCents: 500_000,
          }),
          makeConsistentW2({
            w2_ref: 'w2_2',
            employer_ref: 'emp_2',
            owner: 'SPOUSE',
            wagesCents: 4_000_000,
            fedWithheldCents: 300_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 100_000,
        line9TotalIncome: 100_000,
        line11AdjustedGrossIncome: 100_000,
        line12eStandardDeduction: 36_300,
        line13aSchedule1APartV: 12_000,
        line14TotalDeductions: 48_300,
        line15TaxableIncome: 51_700,
        line16Tax: 5_730,
        line24TotalTax: 5_730,
        line25aWithheldW2: 8_000,
        line25dTotalWithheld: 8_000,
        line33TotalPayments: 8_000,
        line34Overpaid: 2_270,
        line35aRefunded: 2_270,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040', 'SCH_1A'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-2025-04',
    stratum: 1,
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 QDCGTW 15% bracket with ordinary >= $100,000 ($0 oracle delta)',
    description:
      'Single filer with $105,000 ordinary taxable income (>= $100k Worksheet) and $20,000 qualified dividends taxed at 15% ($3,000 + $18,047 = $21,047).',
    authorityCitation: 'Rev. Proc. 2024-40 § 2.03; IRC § 1(h)(1)',
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 12_075_000,
            fedWithheldCents: 1_900_000,
          }),
        ],
        dividends1099: [
          {
            payer_ref: payerRef('payer_broker_1'),
            box1aOrdinaryDividendsCents: cents(2_000_000),
            box1bQualifiedDividendsCents: cents(2_000_000),
          },
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 120_750,
        line3aQualifiedDividends: 20_000,
        line3bOrdinaryDividends: 20_000,
        line9TotalIncome: 140_750,
        line11AdjustedGrossIncome: 140_750,
        line12eStandardDeduction: 15_750,
        line14TotalDeductions: 15_750,
        line15TaxableIncome: 125_000,
        line16Tax: 21_047,
        line24TotalTax: 21_047,
        line25aWithheldW2: 19_000,
        line25dTotalWithheld: 19_000,
        line33TotalPayments: 19_000,
        line34Overpaid: 0,
        line35aRefunded: 0,
        line37AmountYouOwe: 2_047,
        taxComputationMethod: 'QDCGTW',
      }),
      scheduleB: makeSchB({ isAttached: true, partI: 0, partII: 20_000 }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040', 'SCH_B'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-2025-05',
    stratum: 1,
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 Line 12f charitable inactive ($0 despite attested cash gift)',
    description:
      'Verifies P.L. 119-21 § 70424 (IRC § 170(p)) does not take effect until TY 2026: Line 12f is $0 in TY 2025.',
    authorityCitation: 'P.L. 119-21 § 70424; IRC § 170(p)',
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 6_000_000,
            fedWithheldCents: 550_000,
          }),
        ],
      },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: cents(100_000),
        qualifyingPublicCharityCashOnlyAttested: true,
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 60_000,
        line9TotalIncome: 60_000,
        line11AdjustedGrossIncome: 60_000,
        line12eStandardDeduction: 15_750,
        line12fNonItemizerCharitableDeduction: 0,
        line14TotalDeductions: 15_750,
        line15TaxableIncome: 44_250,
        line16Tax: 5_075,
        line24TotalTax: 5_075,
        line25aWithheldW2: 5_500,
        line25dTotalWithheld: 5_500,
        line33TotalPayments: 5_500,
        line34Overpaid: 425,
        line35aRefunded: 425,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-2025-06',
    stratum: 1,
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 Excess SS across 2 employer_refs (>$176,100 OASDI base -> $1,172)',
    description:
      'Two W-2s totaling $195,000 ($12,090 SS tax withheld) vs TY 2025 OASDI cap $10,918.20 yields $1,171.80 -> $1,172 refundable on Schedule 3 Line 11.',
    authorityCitation: 'SSA 2025 OASDI Base ($176,100); IRC § 6413(c); Schedule 3 Line 11',
    input: parseInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 11_000_000,
            fedWithheldCents: 1_800_000,
          }),
          makeConsistentW2({
            w2_ref: 'w2_2',
            employer_ref: 'emp_2',
            wagesCents: 8_500_000,
            fedWithheldCents: 1_400_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 195_000,
        line9TotalIncome: 195_000,
        line11AdjustedGrossIncome: 195_000,
        line12eStandardDeduction: 15_750,
        line14TotalDeductions: 15_750,
        line15TaxableIncome: 179_250,
        line16Tax: 35_867,
        line24TotalTax: 35_867,
        line25aWithheldW2: 32_000,
        line25dTotalWithheld: 32_000,
        line31Schedule3Line15Payments: 1_172,
        line32TotalOtherPayments: 1_172,
        line33TotalPayments: 33_172,
        line34Overpaid: 0,
        line35aRefunded: 0,
        line37AmountYouOwe: 2_695,
        taxComputationMethod: 'TAX_COMPUTATION_WORKSHEET',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: true, line11: 1_172 }),
      attachedForms: ['F1040', 'SCH_3'],
      excessSsDiagnostics: {
        TAXPAYER: makeExcessSsDiag({
          owner: 'TAXPAYER',
          distinctEmployerCount: 2,
          totalSsWagesCents: 19_500_000,
          totalSsTaxWithheldCents: 1_209_000,
          maxStatutoryWithholdingCents: 1_091_820,
          excessWithheldCents: 117_180,
          refundableExcessDollars: 1_172,
          singleEmployerOverwithheldCents: 0,
        }),
      },
      expectedLint: defaultCleanLint(),
    },
  },
  {
    id: 'S1-2025-07',
    stratum: 1,
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 Tax Table exact $3,000 step cliff ($25 vs $50 bracket step -> $303)',
    description:
      'MFJ with $34,500 wages minus $31,500 TY 2025 standard deduction yields exact $3,000 taxable income, crossing from $25 steps (< $3,000) into $50 steps ([3,000, 3,050) midpoint $3,025 @ 10% = $302.50 -> $303 HALF_UP).',
    authorityCitation:
      'IRC § 3(a); Form 1040 (2025) Tax Table; Rev. Proc. 2024-40 § 2.01 Table 1; Rev. Proc. 2025-32 § 3',
    input: parseInput({
      taxYear: 2025,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
      },
      income: {
        w2: [
          makeConsistentW2({
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            wagesCents: 3_450_000,
            fedWithheldCents: 50_000,
          }),
        ],
      },
    }),
    expected: {
      f1040: makeF1040({
        line1aWages: 34_500,
        line9TotalIncome: 34_500,
        line11AdjustedGrossIncome: 34_500,
        line12eStandardDeduction: 31_500,
        line14TotalDeductions: 31_500,
        line15TaxableIncome: 3_000,
        line16Tax: 303,
        line24TotalTax: 303,
        line25aWithheldW2: 500,
        line25dTotalWithheld: 500,
        line33TotalPayments: 500,
        line34Overpaid: 197,
        line35aRefunded: 197,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeSchB({ isAttached: false }),
      schedule3: makeSch3({ isAttached: false }),
      attachedForms: ['F1040'],
      expectedLint: defaultCleanLint(),
    },
  },
];

/** Complete Stratum 1 corpus (12 primary TY 2026 + 14 TY 2026 variants + 7 paired TY 2025). */
export const ALL_STRATUM_1_CASES: readonly Stratum1GoldenCase[] = [
  ...STRATUM_1_GOLDEN_RETURNS,
  ...STRATUM_1_BOUNDARY_VARIANTS,
  ...STRATUM_1_TY2025_PAIRED_RETURNS,
];
