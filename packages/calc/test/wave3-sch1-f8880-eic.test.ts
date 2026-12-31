import {
  SCHEMA_VERSION,
  cents,
  depRef,
  employerRef,
  f1098eRef,
  f1099gRef,
  getRuleset,
  payerRef,
  ssa1099Ref,
  w2Ref,
  w2gRef,
  wholeDollars,
  type TaxIRReturnInputRaw,
  type TaxYear,
} from '@taxir/core';
import { describe, expect, it } from 'vitest';
import { calculateReturn, lookupEicTableDollars } from '../src/index.js';

function baseInput(raw: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInputRaw {
  return {
    schemaVersion: SCHEMA_VERSION,
    taxYear: raw.taxYear ?? 2026,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '25_to_49',
      ...raw.header,
    },
    income: {
      w2: [],
      ...raw.income,
    },
    ...raw,
  };
}

describe('Wave 3 — Common Schedule 1 Lines, Form 8880, and Schedule EIC', () => {
  describe('Form 1040 Lines 1b/1c/1h and Schedule 1 Part I (1099-G, W-2G, 8z)', () => {
    it('flows Lines 1b/1c/1h into 1z, AGI, and EIC earned income', () => {
      const res = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(500_000),
              },
            ],
            otherIncome: {
              householdEmployeeWagesLine1bCents: cents(120_000),
              unreportedTipIncomeLine1cCents: cents(80_000),
              otherEarnedIncomeLine1hCents: cents(150_000),
            },
          },
        })
      );

      expect(res.forms.f1040.line1aWages).toBe(5_000);
      expect(res.forms.f1040.line1bHouseholdWages).toBe(1_200);
      expect(res.forms.f1040.line1cTipIncome).toBe(800);
      expect(res.forms.f1040.line1hOtherEarnedIncome).toBe(1_500);
      expect(res.forms.f1040.line1zTotalWages).toBe(8_500);
      expect(res.forms.f1040.line11AdjustedGrossIncome).toBe(8_500);
      expect(res.forms.scheduleEic?.earnedIncomeDollars).toBe(8_500);
      expect(res.forms.scheduleEic?.creditDollars).toBeGreaterThan(0);
    });

    it('handles Form 1099-G unemployment repayments, state refund tax-benefit rule, and Box 4 withholding', () => {
      const res = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(5_000_000),
              },
            ],
            form1099G: [
              {
                f1099g_ref: f1099gRef('g_1'),
                payer_ref: payerRef('pay_state_a'),
                owner: 'TAXPAYER',
                box1UnemploymentCompensationCents: cents(400_000), // $4,000
                repaidUnemploymentCents: cents(150_000), // $1,500 repaid -> $2,500 net
                box2StateOrLocalTaxRefundCents: cents(120_000), // $1,200
                priorYearItemizedDeductionsInd: false, // standard ded prior year -> $0 taxable
                box4FedTaxWithheldCents: cents(25_000), // $250
              },
              {
                f1099g_ref: f1099gRef('g_2'),
                payer_ref: payerRef('pay_state_b'),
                owner: 'TAXPAYER',
                box1UnemploymentCompensationCents: cents(100_000), // $1,000
                repaidUnemploymentCents: cents(150_000), // clamped at $0 net
                box2StateOrLocalTaxRefundCents: cents(90_000), // $900
                priorYearItemizedDeductionsInd: true,
                taxableStateRefundOverrideCents: cents(150_000), // clamped to Box 2 $900
                box4FedTaxWithheldCents: cents(10_000), // $100
              },
            ],
          },
        })
      );

      expect(res.forms.schedule1.isAttached).toBe(true);
      expect(res.forms.schedule1.line1TaxableRefundsDollars).toBe(900);
      expect(res.forms.schedule1.line7UnemploymentCompensationDollars).toBe(2_500);
      expect(res.forms.schedule1.line10TotalAdditionalIncomeDollars).toBe(3_400);
      expect(res.forms.f1040.line25bWithheld1099).toBe(350);
      expect(res.forms.f1040.line11AdjustedGrossIncome).toBe(53_400);
    });

    it('applies TY 2025 100% vs TY 2026 OBBBA 90% gambling loss cap on Schedule A Line 16 and routes W-2G Box 4', () => {
      const buildGamblingInput = (taxYear: TaxYear): TaxIRReturnInputRaw =>
        baseInput({
          taxYear,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(10_000_000),
              },
            ],
            gamblingW2G: [
              {
                w2g_ref: w2gRef('w2g_1'),
                payer_ref: payerRef('pay_casino'),
                owner: 'TAXPAYER',
                box1GrossWinningsCents: cents(1_000_000), // $10,000
                box4FedTaxWithheldCents: cents(240_000), // $2,400
              },
            ],
            otherIncome: {
              nonW2GGamblingWinningsCents: cents(200_000), // $2,000 -> Line 8b = $12,000
              otherIncomeLine8zCents: cents(50_000), // $500
              otherIncomeLine8zCategoryCd: 'PRIZES_AWARDS',
            },
          },
          deductions: {
            method: 'ITEMIZED',
            itemized: {
              stateAndLocalIncomeOrSalesTaxCents: cents(1_000_000),
              mortgageInterestLine8aCents: cents(1_200_000),
              gamblingLossesCents: cents(1_000_000), // $10,000 losses vs $12,000 winnings
            },
          },
        });

      const res2025 = calculateReturn(buildGamblingInput(2025));
      expect(res2025.forms.schedule1.line8bGamblingIncomeDollars).toBe(12_000);
      expect(res2025.forms.schedule1.line8zOtherIncomeDollars).toBe(500);
      expect(res2025.forms.f1040.line25bWithheld1099).toBe(2_400);
      expect(res2025.forms.scheduleA?.deductibleGamblingLossesDollars).toBe(10_000);

      const res2026 = calculateReturn(buildGamblingInput(2026));
      expect(res2026.forms.schedule1.line8bGamblingIncomeDollars).toBe(12_000);
      expect(res2026.forms.schedule1.line8zOtherIncomeDollars).toBe(500);
      expect(res2026.forms.f1040.line25bWithheld1099).toBe(2_400);
      // P.L. 119-21 § 70114(a): 90% of $10,000 = $9,000 (capped at $12,000 winnings)
      expect(res2026.forms.scheduleA?.deductibleGamblingLossesDollars).toBe(9_000);
      expect(res2026.forms.scheduleA?.otherItemizedDollars).toBe(9_000);
    });
  });

  describe('Schedule 1 Part II — Educator Expenses, Traditional IRA (Pub. 590-A App. B), Student Loan Interest', () => {
    it.each([
      [2025, 300, 600],
      [2026, 350, 700],
    ] as const)('caps Educator Expenses at $%d Single / $%d MFJ in TY %d', (taxYear, singleCap, mfjCap) => {
      const single = calculateReturn(
        baseInput({
          taxYear,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(5_000_000),
              },
            ],
          },
          adjustments: {
            educatorExpenses: {
              taxpayerEducatorExpensesCents: cents(50_000),
              taxpayerIsEligibleEducatorInd: true,
              spouseEducatorExpensesCents: cents(0),
              spouseIsEligibleEducatorInd: false,
            },
          },
        })
      );
      expect(single.forms.schedule1.line11EducatorExpensesDollars).toBe(singleCap);

      const mfj = calculateReturn(
        baseInput({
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
                box1WagesCents: cents(8_000_000),
              },
            ],
          },
          adjustments: {
            educatorExpenses: {
              taxpayerEducatorExpensesCents: cents(50_000),
              taxpayerIsEligibleEducatorInd: true,
              spouseEducatorExpensesCents: cents(50_000),
              spouseIsEligibleEducatorInd: true,
            },
          },
        })
      );
      expect(mfj.forms.schedule1.line11EducatorExpensesDollars).toBe(mfjCap);

      const ineligible = calculateReturn(
        baseInput({
          taxYear,
          adjustments: {
            educatorExpenses: {
              taxpayerEducatorExpensesCents: cents(50_000),
              taxpayerIsEligibleEducatorInd: false,
              spouseEducatorExpensesCents: cents(0),
              spouseIsEligibleEducatorInd: false,
            },
          },
        })
      );
      expect(ineligible.forms.schedule1.line11EducatorExpensesDollars).toBeUndefined();
    });

    it('computes Traditional IRA phaseouts, $10 round-up, $200 floor, spousal IRA, MFS lived-apart, and Form 8606 coordination', () => {
      // TY 2025 vs TY 2026 under-50 limit ($7,000 vs $7,500) and age-50+ limit ($8,000 vs $8,600)
      const ty25 = calculateReturn(
        baseInput({
          taxYear: 2025,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '55_to_64' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(5_000_000),
              },
            ],
          },
          adjustments: {
            traditionalIra: [
              { owner: 'TAXPAYER', contributionCents: cents(850_000), coveredByWorkplacePlanInd: true },
            ],
          },
        })
      );
      expect(ty25.forms.traditionalIra?.owners[0]?.annualLimitDollars).toBe(8_000);
      expect(ty25.forms.traditionalIra?.owners[0]?.deductibleContributionDollars).toBe(8_000);
      expect(ty25.forms.traditionalIra?.owners[0]?.excessContributionDollars).toBe(500);

      // TY 2026 Single covered phaseout: $81k–$91k; at MAGI $90,900 -> remaining $100 / $10k * $7,500 = $75 -> $10 ceil = $80 -> $200 floor!
      const floorCase = calculateReturn(
        baseInput({
          taxYear: 2026,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(9_090_000), // $90,900
                retirementPlanInd: true,
              },
            ],
          },
          adjustments: {
            traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(750_000) }],
          },
        })
      );
      expect(floorCase.forms.traditionalIra?.owners[0]?.phaseoutApplied).toBe(true);
      expect(floorCase.forms.traditionalIra?.owners[0]?.maxDeductibleAfterPhaseoutDollars).toBe(200);
      expect(floorCase.forms.traditionalIra?.totalDeductibleIraDollars).toBe(200);

      // Partial phaseout $10 round-up: MAGI $85,350 -> remaining $5,650 / $10,000 * $7,500 = $4,237.50 -> ceil to $10 = $4,240
      const ceilCase = calculateReturn(
        baseInput({
          taxYear: 2026,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(8_535_000),
                retirementPlanInd: true,
              },
            ],
          },
          adjustments: {
            traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(750_000) }],
          },
        })
      );
      expect(ceilCase.forms.traditionalIra?.owners[0]?.maxDeductibleAfterPhaseoutDollars).toBe(4_240);

      // MFJ Kay Bailey Hutchison Spousal IRA: taxpayer earns $15k, spouse earns $0, taxpayer covered, spouse non-covered
      const spousal = calculateReturn(
        baseInput({
          taxYear: 2026,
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
                box1WagesCents: cents(1_500_000), // $15,000 covers both $7,500 IRAs
                retirementPlanInd: true,
              },
            ],
          },
          adjustments: {
            traditionalIra: [
              { owner: 'SPOUSE', contributionCents: cents(750_000) },
              { owner: 'TAXPAYER', contributionCents: cents(750_000) },
            ],
          },
        })
      );
      expect(spousal.forms.traditionalIra?.totalDeductibleIraDollars).toBe(15_000);

      // MFJ non-covered spouse phaseout ($242k–$252k in TY 2026)
      const mfjSpousePhaseout = calculateReturn(
        baseInput({
          taxYear: 2026,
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
                box1WagesCents: cents(24_700_000), // $247,000 -> 50% of $7,500 = $3,750 -> $3,750
                retirementPlanInd: true,
              },
            ],
          },
          adjustments: {
            traditionalIra: [
              { owner: 'TAXPAYER', contributionCents: cents(750_000) }, // fully phased out (>$149k)
              { owner: 'SPOUSE', contributionCents: cents(750_000), coveredByWorkplacePlanInd: false },
            ],
          },
        })
      );
      expect(mfjSpousePhaseout.forms.traditionalIra?.owners[0]?.deductibleContributionDollars).toBe(0);
      expect(mfjSpousePhaseout.forms.traditionalIra?.owners[1]?.deductibleContributionDollars).toBe(3_750);

      // MFS lived together ($0–$10k) vs lived apart ($81k–$91k in TY 2026)
      const mfsTogether = calculateReturn(
        baseInput({
          taxYear: 2026,
          header: {
            filingStatus: 'MFS',
            taxpayerAgeBand: '24_to_54',
            mfsLivedApartAllYearInd: false,
          },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(5_000_000),
                retirementPlanInd: true,
              },
            ],
          },
          adjustments: {
            traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(750_000) }],
          },
        })
      );
      expect(mfsTogether.forms.traditionalIra?.totalDeductibleIraDollars).toBe(0);

      const mfsApart = calculateReturn(
        baseInput({
          taxYear: 2026,
          header: {
            filingStatus: 'MFS',
            taxpayerAgeBand: '24_to_54',
            mfsLivedApartAllYearInd: true,
          },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(5_000_000),
                retirementPlanInd: true,
              },
            ],
          },
          adjustments: {
            traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(750_000) }],
          },
        })
      );
      expect(mfsApart.forms.traditionalIra?.totalDeductibleIraDollars).toBe(7_500);

      // Form 8606 coordination: $4,000 nondeductible + $5,000 traditional = $9,000 vs $7,500 limit -> $3,500 ded, $1,500 excess
      const with8606 = calculateReturn(
        baseInput({
          taxYear: 2026,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(5_000_000),
              },
            ],
          },
          adjustments: {
            traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(500_000) }],
          },
          form8606: [
            {
              owner: 'TAXPAYER',
              nondeductibleContributionsCents: cents(400_000),
            },
          ],
        })
      );
      expect(with8606.forms.traditionalIra?.owners[0]?.deductibleContributionDollars).toBe(3_500);
      expect(with8606.forms.traditionalIra?.owners[0]?.excessContributionDollars).toBe(1_500);
    });

    it('executes exact IRS Pub. 590-A Appendix B 2-step SSA ↔ IRA sequence', () => {
      // Single, age 65+, wages $74k (covered), SSA $20k.
      // Step 1: provisional income = $74k + $10k = $84k -> Line 6b provisional = $17,000 (85% of $20k).
      //         IRA MAGI = $74k + $17k = $91k -> at TY 2026 end ($91k), deductible IRA = $0!
      const noDed = calculateReturn(
        baseInput({
          taxYear: 2026,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(7_400_000),
                retirementPlanInd: true,
              },
            ],
            ssa1099: [
              {
                ssa1099_ref: ssa1099Ref('ssa_1'),
                owner: 'TAXPAYER',
                box5NetBenefitsCents: cents(2_000_000),
              },
            ],
          },
          adjustments: {
            traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(860_000) }],
          },
        })
      );
      expect(noDed.forms.traditionalIra?.magiDollars).toBe(91_000);
      expect(noDed.forms.traditionalIra?.totalDeductibleIraDollars).toBe(0);
      expect(noDed.forms.f1040.line6bTaxableSocialSecurity).toBe(17_000);

      // Now lower wages to $30k (covered=false), SSA $20k.
      // Step 1: provisional income = $30k + $10k = $40k -> provisional Line 6b = $10,600 (min(17k, 0.85*(40k-34k)+min(4.5k, 0.5*(34k-25k))) = 5100+4500 = 9600).
      // Step 2: non-covered IRA deduction = $8,600.
      // Step 3: recompute final Line 6b subtracting $8,600 IRA -> provisional = $30k - $8,600 + $10k = $31,400 -> 50% of ($31,400 - $25,000) = $3,200!
      const twoStep = calculateReturn(
        baseInput({
          taxYear: 2026,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(3_000_000),
                retirementPlanInd: false,
              },
            ],
            ssa1099: [
              {
                ssa1099_ref: ssa1099Ref('ssa_1'),
                owner: 'TAXPAYER',
                box5NetBenefitsCents: cents(2_000_000),
              },
            ],
          },
          adjustments: {
            traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(860_000) }],
          },
        })
      );
      expect(twoStep.forms.traditionalIra?.totalDeductibleIraDollars).toBe(8_600);
      expect(twoStep.forms.f1040.line6bTaxableSocialSecurity).toBe(3_200);
      expect(twoStep.forms.f1040.line11AdjustedGrossIncome).toBe(30_000 + 3_200 - 8_600);
    });

    it('computes Student Loan Interest TY 2025 vs TY 2026 MFJ phaseout, post-IRA ordering, and MFS/dependent disqualification', () => {
      const mfjSli = (taxYear: TaxYear, wagesDollars: number, iraCents = 0) =>
        calculateReturn(
          baseInput({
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
                  box1WagesCents: cents(wagesDollars * 100),
                },
              ],
            },
            adjustments: {
              traditionalIra:
                iraCents > 0
                  ? [{ owner: 'TAXPAYER', contributionCents: cents(iraCents), coveredByWorkplacePlanInd: false }]
                  : [],
              studentLoanInterest1098E: [
                {
                  f1098e_ref: f1098eRef('e_1'),
                  lender_ref: payerRef('pay_loan'),
                  box1InterestPaidCents: cents(320_000), // capped to $2,500
                },
              ],
            },
          })
        );

      // At $185,000 MFJ:
      // TY 2025 ($170k-$200k): excess $15k / $30k = 50% reduced -> $1,250 deductible
      // TY 2026 ($175k-$205k): excess $10k / $30k = 1/3 reduced ($833) -> $1,667 deductible
      expect(mfjSli(2025, 185_000).forms.studentLoanInterest?.deductibleInterestDollars).toBe(1_250);
      expect(mfjSli(2026, 185_000).forms.studentLoanInterest?.deductibleInterestDollars).toBe(1_667);

      // Post-IRA ordering: $182,500 - $7,500 IRA = $175,000 MAGI (exactly at TY 2026 start) -> full $2,500!
      expect(mfjSli(2026, 182_500, 750_000).forms.studentLoanInterest?.deductibleInterestDollars).toBe(2_500);

      // MFS disqualified
      const mfs = calculateReturn(
        baseInput({
          taxYear: 2026,
          header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(5_000_000) }],
          },
          adjustments: {
            studentLoanInterest1098E: [
              { f1098e_ref: f1098eRef('e_1'), lender_ref: payerRef('pay_loan'), box1InterestPaidCents: cents(200_000) },
            ],
          },
        })
      );
      expect(mfs.forms.studentLoanInterest?.disqualifiedReason).toBe('MFS');
      expect(mfs.forms.studentLoanInterest?.deductibleInterestDollars).toBe(0);

      // Dependent disqualified
      const dep = calculateReturn(
        baseInput({
          taxYear: 2026,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '19_to_23', canBeClaimedAsDependent: true },
          income: {
            w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(3_000_000) }],
          },
          adjustments: {
            studentLoanInterest1098E: [
              { f1098e_ref: f1098eRef('e_1'), lender_ref: payerRef('pay_loan'), box1InterestPaidCents: cents(200_000) },
            ],
          },
        })
      );
      expect(dep.forms.studentLoanInterest?.disqualifiedReason).toBe('DEPENDENT');
      expect(dep.forms.studentLoanInterest?.deductibleInterestDollars).toBe(0);
    });
  });

  describe('Form 8880 Saver’s Credit (IRC § 25B -> Schedule 3 Line 4)', () => {
    it('enforces TY 2025 vs TY 2026 50%/20%/10%/0% cliffs, $2,000 cap, testing-period reductions, and disqualifications', () => {
      const runSingle = (taxYear: TaxYear, wagesDollars: number, opts: Partial<TaxIRReturnInputRaw> = {}) =>
        calculateReturn(
          baseInput({
            taxYear,
            header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', ...opts.header },
            income: {
              w2: [
                {
                  w2_ref: w2Ref('w2_1'),
                  employer_ref: employerRef('emp_1'),
                  box1WagesCents: cents(wagesDollars * 100),
                  box12: [{ code: 'D', amountCents: cents(250_000) }], // $2,500 deferral capped to $2,000
                },
              ],
              ...opts.income,
            },
            credits: {
              saversCredit8880: {
                taxpayerRothIraAndAbleContributionsCents: cents(0),
                taxpayerTestingPeriodDistributionsCents: cents(0),
              },
              ...opts.credits,
            },
          })
        );

      // TY 2025 Single cliffs: 50% <= $23,750, 20% <= $25,500, 10% <= $39,500
      expect(runSingle(2025, 23_750).forms.form8880?.creditRateBps).toBe(5_000);
      expect(runSingle(2025, 23_751).forms.form8880?.creditRateBps).toBe(2_000);
      expect(runSingle(2025, 25_501).forms.form8880?.creditRateBps).toBe(1_000);
      expect(runSingle(2025, 39_501).forms.form8880?.creditRateBps).toBe(0);

      // TY 2026 Single cliffs: 50% <= $24,250, 20% <= $26,250, 10% <= $40,250
      const ty26At50 = runSingle(2026, 24_250);
      expect(ty26At50.forms.form8880?.creditRateBps).toBe(5_000);
      expect(ty26At50.forms.form8880?.totalEligibleContributionsDollars).toBe(2_000);
      expect(ty26At50.forms.form8880?.tentativeCreditDollars).toBe(1_000);
      expect(ty26At50.forms.schedule3.line4SaversCreditDollars).toBe(
        ty26At50.forms.form8880?.allowableCreditLine12Dollars
      );
      expect(runSingle(2026, 24_251).forms.form8880?.creditRateBps).toBe(2_000);
      expect(runSingle(2026, 26_251).forms.form8880?.creditRateBps).toBe(1_000);
      expect(runSingle(2026, 40_251).forms.form8880?.creditRateBps).toBe(0);

      // Testing-period distributions reduce gross contributions before the $2,000 cap
      const withDist = runSingle(2026, 30_000, {
        credits: {
          saversCredit8880: {
            taxpayerRothIraAndAbleContributionsCents: cents(0),
            taxpayerTestingPeriodDistributionsCents: cents(100_000), // $2,500 - $1,000 = $1,500
          },
        },
      });
      expect(withDist.forms.form8880?.totalEligibleContributionsDollars).toBe(1_500);
      expect(withDist.forms.form8880?.allowableCreditLine12Dollars).toBe(150);

      // Student / dependent / under-18 disqualifications
      expect(
        runSingle(2026, 30_000, { header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', isFullTimeStudent: true } })
          .forms.form8880?.owners[0]?.disqualificationReason
      ).toBe('FULL_TIME_STUDENT');
      expect(
        runSingle(2026, 30_000, { header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', canBeClaimedAsDependent: true } })
          .forms.form8880?.owners[0]?.disqualificationReason
      ).toBe('DEPENDENT');
      expect(
        runSingle(2026, 30_000, { header: { filingStatus: 'SINGLE', taxpayerAgeBand: 'under_19' } })
          .forms.form8880?.owners[0]?.disqualificationReason
      ).toBe('UNDER_18');
    });

    it('orders nonrefundable credits strictly as Form 1116 FTC -> Form 8880 -> Schedule 8812 CTC/ODC', () => {
      const res = calculateReturn(
        baseInput({
          taxYear: 2026,
          header: { filingStatus: 'HOH', taxpayerAgeBand: '24_to_54', qualifyingChildrenCount: 1 },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(3_000_000), // $30,000 HOH -> tax after $24,150 std ded = ~$585
                box12: [{ code: 'D', amountCents: cents(200_000) }], // 50% rate on $2,000 = $1,000 tentative
              },
            ],
            dividends1099: [
              {
                payer_ref: payerRef('pay_div'),
                owner: 'TAXPAYER',
                box1aOrdinaryDividendsCents: cents(10_000),
                box7ForeignTaxPaidCents: cents(30_000), // $300 direct bypass FTC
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
          ],
        })
      );

      const line18 = res.forms.f1040.line18TaxPlusSchedule2;
      const ftc = res.forms.schedule3.line1ForeignTaxCreditDollars;
      const savers = res.forms.schedule3.line4SaversCreditDollars ?? 0;
      const ctc = res.forms.f1040.line19ChildTaxCredit;

      expect(ftc).toBeLessThanOrEqual(line18);
      expect(res.forms.form8880?.taxLimitBeforeSaversDollars).toBe(line18 - ftc);
      expect(savers).toBe(Math.min(1_000, line18 - ftc));
      expect(ctc).toBe(Math.max(0, line18 - ftc - savers));
      expect(res.forms.f1040.line22TaxAfterCredits).toBe(0);
    });
  });

  describe('Schedule EIC (IRC § 32 -> Form 1040 Line 27)', () => {
    it('matches published IRS Pub. 596 (2026) $50 EIC Table rows to the exact dollar', () => {
      const eic2026 = getRuleset(2026).eitcSchedule;
      expect(lookupEicTableDollars(wholeDollars(19_000), eic2026.byQualifyingChildren[0].value, false)).toBe(39);
      expect(lookupEicTableDollars(wholeDollars(19_050), eic2026.byQualifyingChildren[0].value, false)).toBe(36);
      expect(lookupEicTableDollars(wholeDollars(19_450), eic2026.byQualifyingChildren[0].value, false)).toBe(5);
      // Final truncated row [19,500, 19,540)
      expect(lookupEicTableDollars(wholeDollars(19_500), eic2026.byQualifyingChildren[0].value, false)).toBe(2);
      // 1-child row $2,455 -> [2450, 2500) midpoint 2475 * 34% = $841.50 -> $842
      expect(lookupEicTableDollars(wholeDollars(2_455), eic2026.byQualifyingChildren[1].value, false)).toBe(842);
    });

    it('supports 0/1/2/3+ qualifying children across Single & MFJ, TY 2025 & TY 2026', () => {
      for (const taxYear of [2025, 2026] as const) {
        const expectedMax =
          taxYear === 2025
            ? [649, 4_328, 7_152, 8_046]
            : [664, 4_427, 7_316, 8_231];

        for (const kidCount of [0, 1, 2, 3] as const) {
          const dependents = Array.from({ length: kidCount }, (_, i) => ({
            dep_ref: depRef(`dep_${i + 1}`),
            relationshipCd: 'CHILD' as const,
            ageTierTaxYearEnd: 'under_17' as const,
            monthsLivedInHome: 12,
            hasValidWorkSsnInd: true,
          }));

          const singleMax = calculateReturn(
            baseInput({
              taxYear,
              header: {
                filingStatus: kidCount > 0 ? 'HOH' : 'SINGLE',
                taxpayerAgeBand: '25_to_49',
                qualifyingChildrenCount: kidCount,
              },
              income: {
                w2: [
                  {
                    w2_ref: w2Ref('w2_1'),
                    employer_ref: employerRef('emp_1'),
                    box1WagesCents: cents(kidCount === 0 ? 1_000_000 : 2_000_000),
                  },
                ],
              },
              dependents,
            })
          );
          expect(singleMax.forms.scheduleEic?.creditDollars).toBe(expectedMax[kidCount]);

          const mfjMax = calculateReturn(
            baseInput({
              taxYear,
              header: {
                filingStatus: 'MFJ',
                taxpayerAgeBand: '25_to_49',
                spouseAgeBand: '25_to_49',
                qualifyingChildrenCount: kidCount,
              },
              income: {
                w2: [
                  {
                    w2_ref: w2Ref('w2_1'),
                    employer_ref: employerRef('emp_1'),
                    box1WagesCents: cents(kidCount === 0 ? 1_500_000 : 2_500_000),
                  },
                ],
              },
              dependents,
            })
          );
          expect(mfjMax.forms.scheduleEic?.creditDollars).toBe(expectedMax[kidCount]);
        }
      }
    });

    it('enforces childless age 24 vs 25–64, MFS vs IRC § 32(d), investment-income cliff, Form 2555, SSN, and opt-out', () => {
      const childlessBase = (extra: Partial<TaxIRReturnInputRaw> = {}) =>
        calculateReturn(
          baseInput({
            taxYear: 2026,
            income: {
              w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(1_000_000) }],
              ...extra.income,
            },
            header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', ...extra.header },
            ...extra,
          })
        );

      // Legacy ambiguous '24_to_54' without override fails closed -> ineligible
      expect(childlessBase().forms.f1040.line27EarnedIncomeCredit).toBeUndefined();
      // Unambiguous '24' -> ineligible
      expect(
        childlessBase({ header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24' } }).forms.f1040
          .line27EarnedIncomeCredit
      ).toBeUndefined();
      // Unambiguous '25_to_49' and '50_to_54' -> eligible without override ($664)
      expect(
        childlessBase({ header: { filingStatus: 'SINGLE', taxpayerAgeBand: '25_to_49' } }).forms.f1040
          .line27EarnedIncomeCredit
      ).toBe(664);
      expect(
        childlessBase({ header: { filingStatus: 'SINGLE', taxpayerAgeBand: '50_to_54' } }).forms.f1040
          .line27EarnedIncomeCredit
      ).toBe(664);
      // Childless age 24 override -> ineligible
      expect(
        childlessBase({ credits: { eitc: { taxpayerAtLeast25Ind: false } } }).forms.f1040.line27EarnedIncomeCredit
      ).toBeUndefined();
      // Childless age 25-64 override -> eligible ($664)
      expect(
        childlessBase({ credits: { eitc: { taxpayerAtLeast25Ind: true } } }).forms.f1040.line27EarnedIncomeCredit
      ).toBe(664);
      // Unambiguous '50_to_54' automatically grants IRA catch-up limit without age50OrOlderInd
      const ira50 = calculateReturn(
        baseInput({
          taxYear: 2025,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '50_to_54' },
          income: {
            w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(5_000_000) }],
          },
          adjustments: {
            traditionalIra: [{ owner: 'TAXPAYER', contributionCents: cents(800_000) }],
          },
        })
      );
      expect(ira50.forms.traditionalIra?.owners[0]?.annualLimitDollars).toBe(8_000);
      expect(ira50.forms.traditionalIra?.owners[0]?.excessContributionDollars).toBe(0);
      const f8606_50 = calculateReturn(
        baseInput({
          taxYear: 2025,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '50_to_54' },
          income: {
            w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(5_000_000) }],
          },
          form8606: [{ owner: 'TAXPAYER', nondeductibleContributionsCents: cents(800_000) }],
        })
      );
      expect(f8606_50.forms.form8606?.filings[0]?.annualIraContributionLimitDollars).toBe(8_000);
      expect(f8606_50.forms.form8606?.filings[0]?.excessNondeductibleContributionDollars).toBe(0);

      // Investment income cliff: TY 2025 ($11,950 ok / $11,951 blocked), TY 2026 ($12,200 ok / $12,201 blocked)
      for (const [taxYear, limit] of [
        [2025, 11_950],
        [2026, 12_200],
      ] as const) {
        const atLimit = calculateReturn(
          baseInput({
            taxYear,
            income: {
              w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(1_000_000) }],
              interest1099: [
                {
                  payer_ref: payerRef('pay_muni'),
                  box1InterestIncomeCents: cents(0),
                  box8TaxExemptInterestCents: cents(limit * 100),
                },
              ],
            },
          })
        );
        expect(atLimit.forms.f1040.line27EarnedIncomeCredit).toBeGreaterThan(0);

        const overLimit = calculateReturn(
          baseInput({
            taxYear,
            income: {
              w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(1_000_000) }],
              interest1099: [
                {
                  payer_ref: payerRef('pay_muni'),
                  box1InterestIncomeCents: cents(0),
                  box8TaxExemptInterestCents: cents((limit + 1) * 100),
                },
              ],
            },
          })
        );
        expect(overLimit.forms.f1040.line27EarnedIncomeCredit).toBeUndefined();
      }

      // MFS without § 32(d) -> ineligible; MFS separated spouse with qualifying child -> eligible!
      const dep = {
        dep_ref: depRef('dep_1'),
        relationshipCd: 'CHILD' as const,
        ageTierTaxYearEnd: 'under_17' as const,
        monthsLivedInHome: 12,
        hasValidWorkSsnInd: true,
      };
      expect(
        childlessBase({
          header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54', qualifyingChildrenCount: 1 },
          dependents: [dep],
        }).forms.f1040.line27EarnedIncomeCredit
      ).toBeUndefined();
      expect(
        childlessBase({
          header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54', qualifyingChildrenCount: 1 },
          dependents: [dep],
          credits: { eitc: { mfsSeparatedSpouseQualifiesInd: true } },
        }).forms.f1040.line27EarnedIncomeCredit
      ).toBe(3_409); // $10,000 -> [10000, 10050) mid $10,025 * 34% = $3,408.50 -> $3,409

      // Missing work SSN -> ineligible
      expect(
        childlessBase({ header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', taxpayerHasValidWorkSsnInd: false } })
          .forms.f1040.line27EarnedIncomeCredit
      ).toBeUndefined();

      // Opt-out -> ineligible
      expect(
        childlessBase({ credits: { eitc: { electsNotToClaimInd: true } } }).forms.f1040.line27EarnedIncomeCredit
      ).toBeUndefined();

      // Form 2555 -> ineligible
      expect(
        childlessBase({ scopeTriggers: { claimsForm2555Feie: true } }).forms.f1040.line27EarnedIncomeCredit
      ).toBeUndefined();
    });

    it('is strictly invariant under permutations of form1099G, gamblingW2G, studentLoanInterest1098E, and traditionalIra', () => {
      const a = calculateReturn(
        baseInput({
          taxYear: 2026,
          header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
          income: {
            w2: [
              { w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), owner: 'TAXPAYER', box1WagesCents: cents(6_000_000) },
              { w2_ref: w2Ref('w2_2'), employer_ref: employerRef('emp_2'), owner: 'SPOUSE', box1WagesCents: cents(4_000_000) },
            ],
            form1099G: [
              { f1099g_ref: f1099gRef('g_1'), payer_ref: payerRef('pay_a'), box1UnemploymentCompensationCents: cents(100_000), box4FedTaxWithheldCents: cents(10_000) },
              { f1099g_ref: f1099gRef('g_2'), payer_ref: payerRef('pay_b'), box2StateOrLocalTaxRefundCents: cents(50_000), priorYearItemizedDeductionsInd: true },
            ],
            gamblingW2G: [
              { w2g_ref: w2gRef('w2g_1'), payer_ref: payerRef('pay_c'), box1GrossWinningsCents: cents(200_000), box4FedTaxWithheldCents: cents(48_000) },
              { w2g_ref: w2gRef('w2g_2'), payer_ref: payerRef('pay_d'), box1GrossWinningsCents: cents(300_000), box4FedTaxWithheldCents: cents(72_000) },
            ],
          },
          adjustments: {
            traditionalIra: [
              { owner: 'TAXPAYER', contributionCents: cents(400_000) },
              { owner: 'SPOUSE', contributionCents: cents(300_000) },
            ],
            studentLoanInterest1098E: [
              { f1098e_ref: f1098eRef('e_1'), lender_ref: payerRef('pay_l1'), box1InterestPaidCents: cents(120_000) },
              { f1098e_ref: f1098eRef('e_2'), lender_ref: payerRef('pay_l2'), box1InterestPaidCents: cents(180_000) },
            ],
          },
        })
      );

      const b = calculateReturn(
        baseInput({
          taxYear: 2026,
          header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
          income: {
            w2: [
              { w2_ref: w2Ref('w2_2'), employer_ref: employerRef('emp_2'), owner: 'SPOUSE', box1WagesCents: cents(4_000_000) },
              { w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), owner: 'TAXPAYER', box1WagesCents: cents(6_000_000) },
            ],
            form1099G: [
              { f1099g_ref: f1099gRef('g_2'), payer_ref: payerRef('pay_b'), box2StateOrLocalTaxRefundCents: cents(50_000), priorYearItemizedDeductionsInd: true },
              { f1099g_ref: f1099gRef('g_1'), payer_ref: payerRef('pay_a'), box1UnemploymentCompensationCents: cents(100_000), box4FedTaxWithheldCents: cents(10_000) },
            ],
            gamblingW2G: [
              { w2g_ref: w2gRef('w2g_2'), payer_ref: payerRef('pay_d'), box1GrossWinningsCents: cents(300_000), box4FedTaxWithheldCents: cents(72_000) },
              { w2g_ref: w2gRef('w2g_1'), payer_ref: payerRef('pay_c'), box1GrossWinningsCents: cents(200_000), box4FedTaxWithheldCents: cents(48_000) },
            ],
          },
          adjustments: {
            traditionalIra: [
              { owner: 'SPOUSE', contributionCents: cents(300_000) },
              { owner: 'TAXPAYER', contributionCents: cents(400_000) },
            ],
            studentLoanInterest1098E: [
              { f1098e_ref: f1098eRef('e_2'), lender_ref: payerRef('pay_l2'), box1InterestPaidCents: cents(180_000) },
              { f1098e_ref: f1098eRef('e_1'), lender_ref: payerRef('pay_l1'), box1InterestPaidCents: cents(120_000) },
            ],
          },
        })
      );

      expect(a.forms.f1040).toEqual(b.forms.f1040);
      expect(a.forms.schedule1).toEqual(b.forms.schedule1);
      expect(a.forms.traditionalIra).toEqual(b.forms.traditionalIra);
      expect(a.forms.studentLoanInterest).toEqual(b.forms.studentLoanInterest);
    });
  });
});
