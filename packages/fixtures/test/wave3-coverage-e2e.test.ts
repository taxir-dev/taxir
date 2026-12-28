import { describe, expect, it } from 'vitest';
import {
  SCHEMA_VERSION,
  cents,
  depRef,
  employerRef,
  f1098eRef,
  f1099gRef,
  payerRef,
  ssa1099Ref,
  w2Ref,
  w2gRef,
  type TaxIRReturnInputRaw,
  type TaxYear,
} from '@taxir/core';
import { calculateReturn } from '@taxir/calc';
import { lintReturn } from '@taxir/lint';
import { assessIntake, getMissingInputs } from '@taxir/intake';
import { assertAccountingConservation, assertStatutoryBounds } from '../src/index.js';

function makeRaw(raw: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInputRaw {
  return {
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
  };
}

describe('Wave 3 cross-package E2E — Schedule 1, Form 8880, and Schedule EIC', () => {
  it('runs W-2 + 1099-G unemployment/refund + Educator + 1098-E cleanly across TY 2025 & TY 2026', () => {
    for (const taxYear of [2025, 2026] as const satisfies readonly TaxYear[]) {
      const raw = makeRaw({
        taxYear,
        header: {
          filingStatus: 'MFJ',
          taxpayerAgeBand: '24_to_54',
          spouseAgeBand: '24_to_54',
        },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              owner: 'TAXPAYER',
              box1WagesCents: cents(10_000_000),
              box2FedTaxWithheldCents: cents(1_000_000),
            },
          ],
          form1099G: [
            {
              f1099g_ref: f1099gRef('g_1'),
              payer_ref: payerRef('pay_state'),
              owner: 'TAXPAYER',
              box1UnemploymentCompensationCents: cents(300_000),
              repaidUnemploymentCents: cents(50_000),
              box2StateOrLocalTaxRefundCents: cents(80_000),
              priorYearItemizedDeductionsInd: true,
              box4FedTaxWithheldCents: cents(25_000),
            },
          ],
        },
        adjustments: {
          educatorExpenses: {
            taxpayerEducatorExpensesCents: cents(40_000),
            taxpayerIsEligibleEducatorInd: true,
            spouseEducatorExpensesCents: cents(40_000),
            spouseIsEligibleEducatorInd: true,
          },
          studentLoanInterest1098E: [
            {
              f1098e_ref: f1098eRef('e_1'),
              lender_ref: payerRef('pay_loan'),
              box1InterestPaidCents: cents(280_000),
            },
          ],
        },
      });

      const parsed = awaitCalcInput(raw);
      const computed = calculateReturn(parsed);
      assertAccountingConservation(parsed, computed);
      expect(computed.forms.schedule1.line1TaxableRefundsDollars).toBe(800);
      expect(computed.forms.schedule1.line7UnemploymentCompensationDollars).toBe(2_500);
      expect(computed.forms.schedule1.line11EducatorExpensesDollars).toBe(taxYear === 2025 ? 600 : 700);
      expect(computed.forms.schedule1.line21StudentLoanInterestDollars).toBe(2_500);
      expect(computed.forms.f1040.line25bWithheld1099).toBe(250);

      const lint = lintReturn(parsed, computed);
      expect(lint.passed).toBe(true);
      expect(lint.hardBlocked).toBe(false);
      expect(lint.findings.some((f) => f.code === 'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED')).toBe(true);

      const intake = assessIntake(
        {
          filingStatus: 'MFJ',
          ageBand: '24_to_54',
          spouseAgeBand: '24_to_54',
          hasW2Wages: true,
          hasUnemployment1099G: true,
          hasStateTaxRefund1099G: true,
          hasEducatorExpenses: true,
          hasStudentLoanInterest1098E: true,
        },
        taxYear
      );
      expect(intake.supported).toBe(true);
      expect(intake.requiredDocuments.some((d) => d.docType === '1099_G')).toBe(true);
      expect(intake.requiredDocuments.some((d) => d.docType === '1098_E')).toBe(true);
      expect(getMissingInputs(raw as unknown as Record<string, unknown>, taxYear).isCompleteForCalculation).toBe(true);
    }
  });

  it('runs SSA-1099 + Traditional IRA (Pub. 590-A 2-step) + Form 8880 Saver Credit end-to-end', () => {
    const raw = makeRaw({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(3_000_000),
            retirementPlanInd: false,
            box12: [{ code: 'D', amountCents: cents(200_000) }],
          },
        ],
        ssa1099: [
          {
            ssa1099_ref: ssa1099Ref('ssa_1'),
            owner: 'TAXPAYER',
            box5NetBenefitsCents: cents(2_000_000),
            box6FedTaxWithheldCents: cents(100_000),
          },
        ],
      },
      adjustments: {
        traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(860_000) }],
      },
    });
    const parsed = awaitCalcInput(raw);
    const computed = calculateReturn(parsed);
    assertAccountingConservation(parsed, computed);
    assertStatutoryBounds(parsed, computed);

    expect(computed.forms.traditionalIra?.totalDeductibleIraDollars).toBe(8_600);
    expect(computed.forms.f1040.line6bTaxableSocialSecurity).toBe(3_200);
    expect(computed.forms.f1040.line25bWithheld1099).toBe(1_000);
    expect(computed.forms.form8880?.allowableCreditLine12Dollars).toBeGreaterThan(0);
    expect(computed.forms.schedule3.line4SaversCreditDollars).toBe(
      computed.forms.form8880?.allowableCreditLine12Dollars
    );
    expect(lintReturn(parsed, computed).passed).toBe(true);
  });

  it('enforces TY 2025 100% vs TY 2026 OBBBA 90% W-2G gambling loss cap and INFO_SCH_A_GAMBLING_LOSS_CAPPED', () => {
    const build = (taxYear: TaxYear) =>
      awaitCalcInput(
        makeRaw({
          taxYear,
          income: {
            w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(9_000_000) }],
            gamblingW2G: [
              {
                w2g_ref: w2gRef('w2g_1'),
                payer_ref: payerRef('pay_casino'),
                box1GrossWinningsCents: cents(1_000_000),
                box4FedTaxWithheldCents: cents(240_000),
              },
            ],
          },
          deductions: {
            method: 'ITEMIZED',
            itemized: {
              stateAndLocalIncomeOrSalesTaxCents: cents(1_000_000),
              mortgageInterestLine8aCents: cents(1_200_000),
              gamblingLossesCents: cents(1_000_000),
            },
          },
        })
      );

    const p25 = build(2025);
    const c25 = calculateReturn(p25);
    assertAccountingConservation(p25, c25);
    expect(c25.forms.scheduleA?.deductibleGamblingLossesDollars).toBe(10_000);
    expect(lintReturn(p25, c25).findings.some((f) => f.code === 'INFO_SCH_A_GAMBLING_LOSS_CAPPED')).toBe(false);

    const p26 = build(2026);
    const c26 = calculateReturn(p26);
    assertAccountingConservation(p26, c26);
    expect(c26.forms.scheduleA?.deductibleGamblingLossesDollars).toBe(9_000);
    expect(lintReturn(p26, c26).findings.some((f) => f.code === 'INFO_SCH_A_GAMBLING_LOSS_CAPPED')).toBe(true);
  });

  it('computes family EIC + Form 8880 + Schedule 8812 CTC/ACTC with deduplicated WARN_FORM_8867_DUE_DILIGENCE_REQUIRED', () => {
    const parsed = awaitCalcInput(
      makeRaw({
        taxYear: 2026,
        header: {
          filingStatus: 'HOH',
          taxpayerAgeBand: '24_to_54',
          qualifyingChildrenCount: 2,
        },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(2_800_000),
              box12: [{ code: 'D', amountCents: cents(150_000) }],
            },
          ],
        },
        dependents: [
          {
            dep_ref: depRef('dep_1'),
            relationshipCd: 'CHILD',
            ageTierTaxYearEnd: 'under_17',
            monthsLivedInHome: 12,
            hasValidWorkSsnInd: true,
          },
          {
            dep_ref: depRef('dep_2'),
            relationshipCd: 'CHILD',
            ageTierTaxYearEnd: 'under_17',
            monthsLivedInHome: 12,
            hasValidWorkSsnInd: true,
          },
        ],
      })
    );

    const computed = calculateReturn(parsed);
    assertAccountingConservation(parsed, computed);
    assertStatutoryBounds(parsed, computed);
    expect(computed.forms.f1040.line27EarnedIncomeCredit).toBeGreaterThan(0);
    expect(computed.forms.scheduleEic?.isAttached).toBe(true);
    expect(computed.forms.schedule8812?.isAttached).toBe(true);
    expect(computed.attachedForms).toContain('SCH_EIC');

    const lint = lintReturn(parsed, computed);
    expect(lint.passed).toBe(true);
    expect(lint.hardBlocked).toBe(false);
    expect(lint.findings.filter((f) => f.code === 'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED')).toHaveLength(1);
  });

  it('hard-stops only narrowed Form 8862 and combat-pay EITC edge cases across calc/lint/intake', () => {
    for (const trigger of [
      { hasPriorEitcDisallowanceForm8862: true },
      { electsCombatPayForEitc: true },
    ]) {
      const parsed = awaitCalcInput(
        makeRaw({
          taxYear: 2026,
          income: {
            w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(1_500_000) }],
          },
          scopeTriggers: trigger,
        })
      );
      const lint = lintReturn(parsed, calculateReturn(parsed));
      expect(lint.hardBlocked).toBe(true);
      expect(lint.blockedCodes).toContain('ERR_EIC_ELIGIBLE_UNSUPPORTED');
      expect(assessIntake(trigger, 2026).supported).toBe(false);
      expect(getMissingInputs(parsed as unknown as Record<string, unknown>, 2026).activeBlockedCodes).toContain(
        'ERR_EIC_ELIGIBLE_UNSUPPORTED'
      );
    }
  });
});

import { TaxIRReturnInputSchema, type TaxIRReturnInput } from '@taxir/core';
function awaitCalcInput(raw: TaxIRReturnInputRaw): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse(raw);
}
