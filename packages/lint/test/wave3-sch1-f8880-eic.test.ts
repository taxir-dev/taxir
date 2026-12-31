import {
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  cents,
  depRef,
  employerRef,
  f1098eRef,
  f1099gRef,
  payerRef,
  w2Ref,
  w2gRef,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { calculateReturn } from '@taxir/calc';
import { describe, expect, it } from 'vitest';
import { lintReturn } from '../src/index.js';

function makeInput(raw: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    taxYear: raw.taxYear ?? 2026,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      ...raw.header,
    },
    income: {
      w2: [],
      ...raw.income,
    },
    ...raw,
  });
}

describe('Wave 3 lint rules — Schedule 1, Form 8880, and Schedule EIC', () => {
  it('emits ERR_TRADITIONAL_IRA_EXCESS_CONTRIBUTION both with and without computed return', () => {
    const input = makeInput({
      taxYear: 2026,
      income: {
        w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(5_000_000) }],
      },
      adjustments: {
        traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(800_000) }],
      },
    });
    const computed = calculateReturn(input);
    const withComputed = lintReturn(input, computed);
    const withoutComputed = lintReturn(input);
    expect(withComputed.findings.some((f) => f.code === 'ERR_TRADITIONAL_IRA_EXCESS_CONTRIBUTION')).toBe(true);
    expect(withComputed.passed).toBe(false);
    expect(withoutComputed.findings.some((f) => f.code === 'ERR_TRADITIONAL_IRA_EXCESS_CONTRIBUTION')).toBe(true);
  });

  it('emits INFO_TRADITIONAL_IRA_PHASEOUT_APPLIED when active-participant MAGI phaseout applies', () => {
    const input = makeInput({
      taxYear: 2026,
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(8_500_000),
            retirementPlanInd: true,
          },
        ],
      },
      adjustments: {
        traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(750_000) }],
      },
    });
    const report = lintReturn(input, calculateReturn(input));
    expect(report.findings.some((f) => f.code === 'INFO_TRADITIONAL_IRA_PHASEOUT_APPLIED')).toBe(true);
    expect(report.passed).toBe(true);
  });

  it('emits INFO_STUDENT_LOAN_INTEREST_MFS_DISQUALIFIED for MFS with positive 1098-E interest', () => {
    const input = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(5_000_000) }],
      },
      adjustments: {
        studentLoanInterest1098E: [
          { f1098e_ref: f1098eRef('e_1'), lender_ref: payerRef('pay_loan'), box1InterestPaidCents: cents(150_000) },
        ],
      },
    });
    const report = lintReturn(input, calculateReturn(input));
    expect(report.findings.some((f) => f.code === 'INFO_STUDENT_LOAN_INTEREST_MFS_DISQUALIFIED')).toBe(true);
    expect(report.passed).toBe(true);
  });

  it('emits INFO_SCH_A_GAMBLING_LOSS_CAPPED for TY 2025 (losses > winnings) and TY 2026 (90% cap) with/without computed', () => {
    const ty25 = makeInput({
      taxYear: 2025,
      income: {
        w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(8_000_000) }],
        gamblingW2G: [
          { w2g_ref: w2gRef('w2g_1'), payer_ref: payerRef('pay_c'), box1GrossWinningsCents: cents(500_000) },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: { gamblingLossesCents: cents(800_000) },
      },
    });
    expect(lintReturn(ty25, calculateReturn(ty25)).findings.some((f) => f.code === 'INFO_SCH_A_GAMBLING_LOSS_CAPPED')).toBe(true);
    expect(lintReturn(ty25).findings.some((f) => f.code === 'INFO_SCH_A_GAMBLING_LOSS_CAPPED')).toBe(true);

    // TY 2025: losses <= winnings is NOT capped
    const ty25Uncapped = makeInput({
      taxYear: 2025,
      income: {
        w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(8_000_000) }],
        gamblingW2G: [
          { w2g_ref: w2gRef('w2g_1'), payer_ref: payerRef('pay_c'), box1GrossWinningsCents: cents(1_000_000) },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: { gamblingLossesCents: cents(800_000) },
      },
    });
    expect(lintReturn(ty25Uncapped, calculateReturn(ty25Uncapped)).findings.some((f) => f.code === 'INFO_SCH_A_GAMBLING_LOSS_CAPPED')).toBe(false);

    // TY 2026: losses <= winnings IS capped at 90% under OBBBA § 70114(a)
    const ty26Capped = makeInput({
      taxYear: 2026,
      income: {
        w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(8_000_000) }],
        gamblingW2G: [
          { w2g_ref: w2gRef('w2g_1'), payer_ref: payerRef('pay_c'), box1GrossWinningsCents: cents(1_000_000) },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: { gamblingLossesCents: cents(800_000) },
      },
    });
    expect(lintReturn(ty26Capped, calculateReturn(ty26Capped)).findings.some((f) => f.code === 'INFO_SCH_A_GAMBLING_LOSS_CAPPED')).toBe(true);
    expect(lintReturn(ty26Capped).findings.some((f) => f.code === 'INFO_SCH_A_GAMBLING_LOSS_CAPPED')).toBe(true);
  });

  it('emits INFO_FORM_8880_DISQUALIFIED_STUDENT_OR_DEPENDENT only when Form 8880 is explicitly requested', () => {
    const explicit = makeInput({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', isFullTimeStudent: true },
      credits: { saversCredit8880: { taxpayerRothIraAndAbleContributionsCents: cents(100_000) } },
    });
    expect(lintReturn(explicit, calculateReturn(explicit)).findings.some((f) => f.code === 'INFO_FORM_8880_DISQUALIFIED_STUDENT_OR_DEPENDENT')).toBe(true);
    expect(lintReturn(explicit).findings.some((f) => f.code === 'INFO_FORM_8880_DISQUALIFIED_STUDENT_OR_DEPENDENT')).toBe(true);

    const implicit = makeInput({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', isFullTimeStudent: true },
    });
    expect(lintReturn(implicit, calculateReturn(implicit)).findings.some((f) => f.code === 'INFO_FORM_8880_DISQUALIFIED_STUDENT_OR_DEPENDENT')).toBe(false);
  });

  it('merges WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED across 1099-INT, 1099-G, and W-2G', () => {
    const input = makeInput({
      income: {
        w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(5_000_000) }],
        interest1099: [
          { payer_ref: payerRef('pay_int'), box1InterestIncomeCents: cents(10_000), box4FedTaxWithheldCents: cents(2_400) },
        ],
        form1099G: [
          { f1099g_ref: f1099gRef('g_1'), payer_ref: payerRef('pay_g'), box1UnemploymentCompensationCents: cents(100_000), box4FedTaxWithheldCents: cents(10_000) },
        ],
        gamblingW2G: [
          { w2g_ref: w2gRef('w2g_1'), payer_ref: payerRef('pay_w'), box1GrossWinningsCents: cents(200_000), box4FedTaxWithheldCents: cents(48_000) },
        ],
      },
    });
    const report = lintReturn(input, calculateReturn(input));
    const matches = report.findings.filter((f) => f.code === 'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED');
    expect(matches).toHaveLength(1);
    expect(matches[0]!.pointers).toContain('/income/interest1099/0/box4FedTaxWithheldCents');
    expect(matches[0]!.pointers).toContain('/income/form1099G/0/payer_ref');
    expect(matches[0]!.pointers).toContain('/income/gamblingW2G/0/payer_ref');
  });

  it('emits a single deduplicated WARN_FORM_8867_DUE_DILIGENCE_REQUIRED when EIC combines with HOH and Schedule 8812', () => {
    const input = makeInput({
      header: { filingStatus: 'HOH', taxpayerAgeBand: '24_to_54', qualifyingChildrenCount: 1 },
      income: {
        w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(2_000_000) }],
      },
      dependents: [
        {
          dep_ref: depRef('dep_1'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          hasValidWorkSsnInd: true,
        },
      ],
    });
    const computed = calculateReturn(input);
    expect(computed.forms.scheduleEic?.creditDollars).toBeGreaterThan(0);
    const report = lintReturn(input, computed);
    const matches = report.findings.filter((f) => f.code === 'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED');
    expect(matches).toHaveLength(1);
    expect(report.passed).toBe(true);
  });

  it('emits WARN_AMBIGUOUS_AGE_BAND_CONFIRMATION_REQUIRED for legacy 24_to_54 on childless EIC and IRA catch-up window', () => {
    const eicAmbig = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(1_000_000) }],
      },
    });
    const eicRes = calculateReturn(eicAmbig);
    expect(eicRes.forms.f1040.line27EarnedIncomeCredit).toBeUndefined();
    const eicLint = lintReturn(eicAmbig, eicRes);
    expect(eicLint.findings.some((f) => f.code === 'WARN_AMBIGUOUS_AGE_BAND_CONFIRMATION_REQUIRED')).toBe(true);
    expect(eicLint.passed).toBe(true);

    const eicExplicit = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '25_to_49' },
      income: {
        w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(1_000_000) }],
      },
    });
    const eicExplicitRes = calculateReturn(eicExplicit);
    expect(eicExplicitRes.forms.f1040.line27EarnedIncomeCredit).toBe(649);
    expect(
      lintReturn(eicExplicit, eicExplicitRes).findings.some(
        (f) => f.code === 'WARN_AMBIGUOUS_AGE_BAND_CONFIRMATION_REQUIRED'
      )
    ).toBe(false);

    const iraAmbig = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(5_000_000) }],
      },
      adjustments: {
        traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(750_000) }],
      },
    });
    const iraAmbigRes = calculateReturn(iraAmbig);
    expect(
      lintReturn(iraAmbig, iraAmbigRes).findings.some(
        (f) => f.code === 'WARN_AMBIGUOUS_AGE_BAND_CONFIRMATION_REQUIRED'
      )
    ).toBe(true);
  });
});
