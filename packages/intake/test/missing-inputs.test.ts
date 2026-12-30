import { describe, expect, it } from 'vitest';
import {
  cents,
  employerRef,
  HARD_STOP_LINT_CODES,
  payerRef,
  TaxIRReturnInputSchema,
  w2Ref,
  type HardStopLintCode,
} from '@taxir/core';
import { getMissingInputs } from '../src/index.js';

describe('getMissingInputs branch-pruned Fact Graph', () => {
  it('resolves complete Tier 0 returns to isCompleteForCalculation: true with zero missing inputs', () => {
    const completeSingle = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '24_to_54',
      },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(92_000_00),
            box2FedTaxWithheldCents: cents(11_000_00),
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('bank_1'),
            box1InterestIncomeCents: cents(450_00),
          },
        ],
      },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: cents(500_00),
        qualifyingPublicCharityCashOnlyAttested: true,
      },
    });

    const plan = getMissingInputs(completeSingle as unknown as Record<string, unknown>);
    expect(plan.taxYear).toBe(2026);
    expect(plan.isCompleteForCalculation).toBe(true);
    expect(plan.activeBlockedCodes).toEqual([]);
    expect(plan.missingInputs).toEqual([]);
    expect(plan.resolvedForms).toEqual(['F1040']);
    expect(plan.prunedBranches.some((b) => b.branchId === 'spouse_header')).toBe(true);
    expect(plan.prunedBranches.some((b) => b.branchId === 'schedule_b_part_iii')).toBe(true);
    expect(plan.prunedBranches.some((b) => b.branchId === 'kiddie_tax_facts')).toBe(true);
  });

  it('surfaces exact RFC 6901 pointers when required leaves are omitted', () => {
    const partialMfj: Record<string, unknown> = {
      taxYear: 2026,
      header: {
        filingStatus: 'MFJ',
      },
      income: {
        w2: [{ w2_ref: 'w2_1' }],
        interest1099: [{ payer_ref: 'bank_1', box6ForeignTaxPaidCents: 1_000 }],
        dividends1099: [{ box1aOrdinaryDividendsCents: 50_000 }],
      },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: 30_000,
        qualifyingPublicCharityCashOnlyAttested: false,
      },
    };

    const plan = getMissingInputs(partialMfj);
    expect(plan.isCompleteForCalculation).toBe(false);

    const requiredPointers = plan.missingInputs.filter((m) => m.required).map((m) => m.pointer);
    expect(requiredPointers).toEqual(
      expect.arrayContaining([
        '/header/taxpayerAgeBand',
        '/header/spouseAgeBand',
        '/income/w2/0/employer_ref',
        '/income/w2/0/box1WagesCents',
        '/income/interest1099/0/box1InterestIncomeCents',
        '/income/interest1099/0/foreignCountryCd',
        '/income/dividends1099/0/payer_ref',
        '/deductions/qualifyingPublicCharityCashOnlyAttested',
      ])
    );
    // 1099-INT Box 6 foreign tax paid is now supported in Tier 3 (Form 1116 / § 904(j))
    expect(plan.activeBlockedCodes).not.toContain('ERR_UNSUPPORTED_COMPLEX_FORM');
  });

  it('emits /header/filingStatus when header is missing and /header/spouseAgeBand only for MFJ (pruning it for MFS)', () => {
    const emptyPlan = getMissingInputs({});
    expect(emptyPlan.isCompleteForCalculation).toBe(false);
    expect(emptyPlan.missingInputs.map((m) => m.pointer)).toEqual([
      '/header/filingStatus',
      '/header/taxpayerAgeBand',
    ]);

    const hohComplete = getMissingInputs({
      header: { filingStatus: 'HOH', taxpayerAgeBand: '55_to_64' },
    });
    expect(hohComplete.isCompleteForCalculation).toBe(true);
    expect(
      hohComplete.prunedBranches.find((b) => b.branchId === 'spouse_header')?.prunedPointers
    ).toContain('/header/spouseAgeBand');

    const mfjMissingSpouse = getMissingInputs({
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '55_to_64' },
    });
    expect(mfjMissingSpouse.isCompleteForCalculation).toBe(false);
    expect(mfjMissingSpouse.missingInputs.find((m) => m.pointer === '/header/spouseAgeBand')?.required).toBe(
      true
    );

    const mfsWithoutSpouseAge = getMissingInputs({
      header: { filingStatus: 'MFS', taxpayerAgeBand: '55_to_64' },
    });
    expect(mfsWithoutSpouseAge.isCompleteForCalculation).toBe(true);
    expect(
      mfsWithoutSpouseAge.prunedBranches.find((b) => b.branchId === 'spouse_header')?.prunedPointers
    ).toContain('/header/spouseAgeBand');
    expect(
      mfsWithoutSpouseAge.missingInputs.find((m) => m.pointer === '/header/spouseItemizes')?.required
    ).toBe(false);
  });

  it('prunes Line 12f attestation in TY 2025 or when charitable contribution is 0', () => {
    const ty2025 = getMissingInputs({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: 50_000,
        qualifyingPublicCharityCashOnlyAttested: false,
      },
    });
    expect(ty2025.isCompleteForCalculation).toBe(true);
    expect(
      ty2025.prunedBranches.some((b) => b.branchId === 'deductions_line12f_charitable')
    ).toBe(true);

    const ty2026Zero = getMissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: 0,
        qualifyingPublicCharityCashOnlyAttested: false,
      },
    });
    expect(ty2026Zero.isCompleteForCalculation).toBe(true);
    expect(
      ty2026Zero.prunedBranches.some((b) => b.branchId === 'deductions_line12f_attestation')
    ).toBe(true);
  });

  it('prompts for signaled W-2, interest/dividend, Schedule B Part III, and Kiddie Tax facts', () => {
    const signaled = getMissingInputs(
      {
        header: {
          filingStatus: 'SINGLE',
          taxpayerAgeBand: '19_to_23',
          isFullTimeStudent: true,
        },
        income: {
          interest1099: [
            {
              payer_ref: 'bank_1',
              box1InterestIncomeCents: 350_000,
            },
          ],
        },
      },
      {
        hasW2Wages: true,
        hasForeignFinancialAccounts: true,
        maxForeignAccountAggregateUsd: 25_000,
      }
    );

    const pointers = signaled.missingInputs.map((m) => m.pointer);
    expect(pointers).toEqual(
      expect.arrayContaining([
        '/income/w2/0/w2_ref',
        '/income/w2/0/employer_ref',
        '/income/w2/0/box1WagesCents',
        '/scheduleB/hasForeignAccounts',
        '/scheduleB/foreignAccountCountryCds',
        '/header/hasLivingParent',
        '/header/earnedIncomeExceedsHalfSupport',
      ])
    );
    expect(signaled.resolvedForms).toContain('SCH_B');
  });

  it('detects all 8 HARD_STOP_LINT_CODES directly in activeBlockedCodes from partialReturn', () => {
    const payloads: Array<{ code: HardStopLintCode; doc: Record<string, unknown> }> = [
      {
        code: 'ERR_1040NR_OR_DUAL_STATUS',
        doc: { header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residencyStatus: 'NRA' } },
      },
      {
        code: 'ERR_PFIC_8621_REQUIRED',
        doc: {
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          scopeTriggers: { ownsForeignPooledFundPfic: true, aggregatePficValueCents: 3_000_000 },
        },
      },
      {
        code: 'ERR_INTL_ENTITY_OR_GIFT',
        doc: {
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          scopeTriggers: { foreignGiftExceedsThreshold: true },
        },
      },
      {
        code: 'ERR_KIDDIE_TAX_UNSUPPORTED',
        doc: {
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: 'under_19', hasLivingParent: true },
          income: { interest1099: [{ payer_ref: 'bank_1', box1InterestIncomeCents: 300_000 }] },
        },
      },
      {
        code: 'ERR_EIC_ELIGIBLE_UNSUPPORTED',
        doc: {
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          scopeTriggers: { hasPriorEitcDisallowanceForm8862: true },
        },
      },
      {
        code: 'ERR_ACA_8962_UNSUPPORTED',
        doc: {
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          scopeTriggers: { hasForm8962SharedPolicyAllocation: true },
        },
      },
      {
        code: 'ERR_OBBBA_SCH1A_UNSUPPORTED',
        doc: {
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          scopeTriggers: { hasForm4137UnreportedTips: true },
        },
      },
      {
        code: 'ERR_UNSUPPORTED_COMPLEX_FORM',
        doc: {
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          income: {
            scheduleK1: [
              {
                k1_ref: 'k1_exotic',
                entityType: 'PARTNERSHIP_1065',
                hasSec754ElectionInd: true,
              },
            ],
          },
        },
      },
    ];

    const seen = new Set<HardStopLintCode>();
    for (const item of payloads) {
      const plan = getMissingInputs(item.doc);
      expect(plan.isCompleteForCalculation).toBe(false);
      expect(plan.activeBlockedCodes).toContain(item.code);
      for (const c of plan.activeBlockedCodes) {
        seen.add(c);
      }
    }
    expect(Array.from(seen).sort()).toEqual([...HARD_STOP_LINT_CODES].sort());
  });

  it('reports missing SSA-1099 fields, MFS lived-apart flag, Wave 3 refs, and remaining Wave 0/lump-sum hard blocks', () => {
    const missingSs = getMissingInputs({
      header: { filingStatus: 'MFS', taxpayerAgeBand: '65_or_older' },
      income: { ssa1099: [{}] },
    });
    const missingPointers = missingSs.missingInputs.map((m) => m.pointer);
    expect(missingPointers).toContain('/income/ssa1099/0/ssa1099_ref');
    expect(missingPointers).toContain('/income/ssa1099/0/box5NetBenefitsCents');
    expect(missingPointers).toContain('/header/mfsLivedApartAllYearInd');

    const missingWave3 = getMissingInputs({
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54' },
      income: { form1099G: [{}], gamblingW2G: [{}] },
      adjustments: {
        studentLoanInterest1098E: [{}],
        traditionalIra: [{ owner: 'SPOUSE', contributionCents: 100_000 }],
      },
    });
    const w3Pointers = missingWave3.missingInputs.map((m) => m.pointer);
    expect(w3Pointers).toContain('/income/form1099G/0/payer_ref');
    expect(w3Pointers).toContain('/income/gamblingW2G/0/payer_ref');
    expect(w3Pointers).toContain('/adjustments/studentLoanInterest1098E/0/lender_ref');
    expect(w3Pointers).toContain('/header/spouseAgeBand');

    const lumpSum = getMissingInputs({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        ssa1099: [
          {
            ssa1099_ref: 'ssa_1',
            box5NetBenefitsCents: 2_000_000,
            electsLumpSumPriorYearInd: true,
          },
        ],
      },
    });
    expect(lumpSum.activeBlockedCodes).toContain('ERR_UNSUPPORTED_COMPLEX_FORM');

    for (const key of [
      'hasStudentLoanInterest1098E',
      'hasUnemployment1099G',
      'hasEducatorExpenses',
      'hasDeductibleTraditionalIra',
      'hasStateTaxRefund1099G',
      'hasGamblingW2G',
      'hasOtherIncomeSch1Line8z',
      'claimsSaversCredit8880',
      'hasForm4562Depreciation',
      'hasForm8829HomeOffice',
      'hasForm4797BusinessPropertySale',
      'hasNoncashCharityOver500Form8283',
    ] as const) {
      const plan = getMissingInputs({
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        scopeTriggers: { [key]: true },
      });
      expect(plan.activeBlockedCodes, `Expected promoted ${key} not to block`).not.toContain(
        'ERR_UNSUPPORTED_COMPLEX_FORM'
      );
    }

    for (const key of [
      'hasForm3800GeneralBusinessCredit',
      'hasSocialSecurityLumpSumElection',
      'hasForm6781Sec1256Contracts',
      'hasForm6252InstallmentSale',
      'hasPriorYearNolCarryover',
      'hasForm8839AdoptionCredit',
      'hasForm2210UnderpaymentPenalty',
      'hasOtherUnsupportedTaxFormOrCredit',
    ] as const) {
      const plan = getMissingInputs({
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        scopeTriggers: { [key]: true },
      });
      expect(plan.activeBlockedCodes, `Expected ${key} to block`).toContain(
        'ERR_UNSUPPORTED_COMPLEX_FORM'
      );
    }

    for (const signalKey of [
      'hasForm6781Sec1256Contracts',
      'hasForm6252InstallmentSale',
      'hasPriorYearNolCarryover',
      'hasForm8839AdoptionCredit',
      'hasForm2210UnderpaymentPenalty',
      'hasOtherUnsupportedTaxFormOrCredit',
      'hasScheduleK1UnsupportedOtherCodes',
    ] as const) {
      const plan = getMissingInputs(
        { header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' } },
        { [signalKey]: true }
      );
      expect(plan.activeBlockedCodes, `Expected signal ${signalKey} to block`).toContain(
        'ERR_UNSUPPORTED_COMPLEX_FORM'
      );
    }

    const k1OtherPlan = getMissingInputs({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleK1: [
          {
            k1_ref: 'k1_other',
            entityType: 'PARTNERSHIP_1065',
            hasUnsupportedK1OtherCodesInd: true,
          },
        ],
      },
    });
    expect(k1OtherPlan.activeBlockedCodes).toContain('ERR_UNSUPPORTED_COMPLEX_FORM');
  });

  it('allows W-2 TP/TT/TTOC without hard-block and surfaces missing Form 1098-VLI fields', () => {
    const w2Obbba = getMissingInputs({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            box1WagesCents: 6_000_000,
            box12: [
              { code: 'TP', amountCents: 300_000 },
              { code: 'TT', amountCents: 200_000 },
            ],
            box14: [{ code: 'TTOC', amountCents: 0 }],
          },
        ],
      },
    });
    expect(w2Obbba.activeBlockedCodes).not.toContain('ERR_OBBBA_SCH1A_UNSUPPORTED');
    expect(w2Obbba.resolvedForms).toContain('SCH_1A');

    const missingVli = getMissingInputs({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      deductions: {
        schedule1A: {
          vehicleLoanInterest: [{}],
        },
      },
    });
    const pointers = missingVli.missingInputs.map((m) => m.pointer);
    expect(pointers).toContain('/deductions/schedule1A/vehicleLoanInterest/0/vehicle_ref');
    expect(pointers).toContain('/deductions/schedule1A/vehicleLoanInterest/0/lender_ref');
    expect(pointers).toContain('/deductions/schedule1A/vehicleLoanInterest/0/box1InterestPaidCents');
    expect(missingVli.isCompleteForCalculation).toBe(false);
  });

  it('allows promoted Wave 4 triggers and W-2 Box 10 while surfacing Wave 4 missing inputs', () => {
    for (const key of [
      'hasForm1095A',
      'receivedMarketplaceAptc',
      'claimsPremiumTaxCredit',
      'hasForm2441ChildCareCredit',
      'hasForm8863EducationCredits',
      'hasForm5329AdditionalTax',
    ] as const) {
      const plan = getMissingInputs({
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        scopeTriggers: { [key]: true },
      });
      expect(plan.activeBlockedCodes, `Expected promoted ${key} not to block`).toEqual([]);
    }

    const box10 = getMissingInputs({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            box1WagesCents: 6_000_000,
            box10DependentCareBenefitsCents: 300_000,
          },
        ],
      },
    });
    expect(box10.activeBlockedCodes).toEqual([]);

    const missingWave4 = getMissingInputs(
      { header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' } },
      {
        hasMarketplaceCoverage1095A: true,
        hasForm2441ChildCare: true,
        hasForm1098TEducation: true,
        hasForm5329AdditionalTax: true,
      }
    );
    expect(missingWave4.resolvedForms).toEqual(
      expect.arrayContaining(['F8962', 'F2441', 'F8863', 'F5329'])
    );
    expect(missingWave4.missingInputs.length).toBeGreaterThanOrEqual(4);
  });
});
