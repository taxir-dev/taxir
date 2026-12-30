import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  HARD_STOP_LINT_CODES,
  type AuthorityManifest,
  type HardStopLintCode,
  type TaxYear,
} from '@taxir/core';
import { assessIntake, type IntakeSignals } from '../src/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

describe('assessIntake Tier 0 discovery and scope gates', () => {
  it('supports a clean Tier 0 W-2 + interest/dividend return without hard stops', () => {
    const assessment = assessIntake({
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      residencyStatus: 'US_CITIZEN_OR_RESIDENT',
      hasW2Wages: true,
      hasInterestOrDividends: true,
      hasNonItemizerCashCharitableContributions: true,
      approximateIncomeBand: '100k_to_250k',
    });

    expect(assessment.taxYear).toBe(2026);
    expect(assessment.supported).toBe(true);
    expect(assessment.blockedForms).toEqual([]);
    expect(assessment.requiredForms.map((f) => f.formId)).toEqual(['F1040']);
    expect(assessment.optionalForms.map((f) => f.formId)).toEqual([
      'SCH_B',
      'SCH_3',
      'F8959',
      'SCH_2',
    ]);
    expect(assessment.requiredDocuments.map((d) => d.docType)).toEqual([
      'W2',
      '1099_INT',
      '1099_DIV',
      'CHARITABLE_RECEIPT',
    ]);
    expect(assessment.authorityRefs.length).toBeGreaterThan(0);
  });

  it('requires Schedule B when aggregate interest/dividends > $1,500 and Schedule 3 for extension payments or multiple employers', () => {
    const assessment = assessIntake({
      filingStatus: 'MFJ',
      ageBand: '24_to_54',
      spouseAgeBand: '24_to_54',
      hasW2Wages: true,
      hasMultipleW2Employers: true,
      hasExtensionPayment: true,
      aggregateInterestOrDividendsOver1500Usd: true,
    });

    expect(assessment.supported).toBe(true);
    expect(assessment.requiredForms.map((f) => f.formId)).toEqual([
      'F1040',
      'SCH_B',
      'SCH_3',
      'F4868',
    ]);
  });

  it('emits non-blocking WARN_FBAR_REQUIRED when foreign accounts exist or exceed $10,000', () => {
    const overThreshold = assessIntake({
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      maxForeignAccountAggregateUsd: 10_001,
    });
    expect(overThreshold.supported).toBe(true);
    expect(overThreshold.warnings.some((w) => w.code === 'WARN_FBAR_REQUIRED')).toBe(true);
    expect(overThreshold.requiredForms.some((f) => f.formId === 'SCH_B')).toBe(true);
    expect(overThreshold.requiredDocuments.some((d) => d.docType === 'FOREIGN_ACCOUNT_STATEMENT')).toBe(
      true
    );

    const byFlag = assessIntake({
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasForeignFinancialAccounts: true,
    });
    expect(byFlag.supported).toBe(true);
    expect(byFlag.warnings.some((w) => w.code === 'WARN_FBAR_REQUIRED')).toBe(true);

    const underThreshold = assessIntake({
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasForeignFinancialAccounts: false,
      maxForeignAccountAggregateUsd: 10_000,
    });
    expect(underThreshold.warnings.some((w) => w.code === 'WARN_FBAR_REQUIRED')).toBe(false);
  });

  it('emits INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED when MFS spouse itemizes', () => {
    const assessment = assessIntake({
      filingStatus: 'MFS',
      ageBand: '24_to_54',
      spouseAgeBand: '24_to_54',
      spouseItemizes: true,
    });
    expect(assessment.supported).toBe(true);
    expect(
      assessment.warnings.some((w) => w.code === 'INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED')
    ).toBe(true);
  });

  it('deterministically reaches ALL 8 HARD_STOP_LINT_CODES from IntakeSignals', () => {
    const cases: Array<{ code: HardStopLintCode; signals: IntakeSignals }> = [
      {
        code: 'ERR_1040NR_OR_DUAL_STATUS',
        signals: { residencyStatus: 'NRA' },
      },
      {
        code: 'ERR_PFIC_8621_REQUIRED',
        signals: {
          filingStatus: 'SINGLE',
          hasForeignPooledFundPfic: true,
          aggregatePficValueUsd: 30_000,
        },
      },
      {
        code: 'ERR_INTL_ENTITY_OR_GIFT',
        signals: { hasScheduleK1OrForeignEntity: true },
      },
      {
        code: 'ERR_KIDDIE_TAX_UNSUPPORTED',
        signals: {
          filingStatus: 'SINGLE',
          ageBand: 'under_19',
          hasLivingParent: true,
          unearnedIncomeUsd: 3_000,
        },
      },
      {
        code: 'ERR_EIC_ELIGIBLE_UNSUPPORTED',
        signals: {
          filingStatus: 'SINGLE',
          ageBand: '24_to_54',
          hasPriorEitcDisallowanceForm8862: true,
        },
      },
      {
        code: 'ERR_ACA_8962_UNSUPPORTED',
        signals: { hasForm8962SharedPolicyAllocation: true },
      },
      {
        code: 'ERR_OBBBA_SCH1A_UNSUPPORTED',
        signals: { hasForm4137UnreportedTips: true },
      },
      {
        code: 'ERR_UNSUPPORTED_COMPLEX_FORM',
        signals: { hasScheduleK1ExoticEdgeCase: true },
      },
    ];

    const reached = new Set<HardStopLintCode>();
    for (const testCase of cases) {
      const result = assessIntake(testCase.signals);
      expect(result.supported).toBe(false);
      const codes = result.blockedForms.map((b) => b.lintCode);
      expect(codes).toContain(testCase.code);
      for (const code of codes) {
        reached.add(code);
      }
    }

    expect(Array.from(reached).sort()).toEqual([...HARD_STOP_LINT_CODES].sort());
  });

  it('handles supported Schedule 1-A Parts II-IV (TP/TT/TTOC/1098-VLI), possession exclusion gate, dual-status, Kiddie 19-to-23 student, and complex forms', () => {
    expect(assessIntake({ residencyStatus: 'DUAL_STATUS' }).blockedForms[0]?.lintCode).toBe(
      'ERR_1040NR_OR_DUAL_STATUS'
    );
    expect(
      assessIntake({ hasSchedule1APossessionExclusion: true }).blockedForms.map((b) => b.lintCode)
    ).toContain('ERR_OBBBA_SCH1A_UNSUPPORTED');

    for (const signals of [
      { hasW2Wages: true, hasW2Box12Codes: ['TP'] },
      { hasW2Wages: true, hasW2Box12Codes: ['tt'] },
      { hasW2Wages: true, hasW2Box14Codes: ['TTOC'] },
    ]) {
      const res = assessIntake(signals);
      expect(res.supported).toBe(true);
      expect(res.requiredForms.some((f) => f.formId === 'SCH_1A')).toBe(true);
    }

    const vliRes = assessIntake({ hasVehicleLoanInterest1098Vli: true });
    expect(vliRes.supported).toBe(true);
    expect(vliRes.requiredForms.some((f) => f.formId === 'SCH_1A')).toBe(true);
    expect(vliRes.requiredDocuments.some((d) => d.docType === '1098_VLI' && d.required)).toBe(true);
    expect(
      assessIntake({
        ageBand: '19_to_23',
        isFullTimeStudent: true,
        earnedIncomeExceedsHalfSupport: false,
        hasUnearnedIncomeOverKiddieThreshold: true,
      }).blockedForms.map((b) => b.lintCode)
    ).toContain('ERR_KIDDIE_TAX_UNSUPPORTED');

    const mixed = assessIntake({
      hasW2Box12Codes: ['W'],
      hasCapitalAssetSales: true,
      hasRentalRealEstate: true,
      hasRetirementDistributions: true,
      hasQualifyingChildrenOrDependents: true,
      hasForeignEarnedIncomeOrPresence: true,
      hasForeignTaxesPaid: true,
      wantsToItemizeDeductions: true,
    });
    const blockedFormIds = new Set(mixed.blockedForms.map((b) => b.formId));
    expect(blockedFormIds).toEqual(new Set());

    const requiredFormIds = new Set(mixed.requiredForms.map((f) => f.formId));
    expect(requiredFormIds).toEqual(
      new Set(['F1040', 'SCH_1', 'SCH_3', 'SCH_D', 'SCH_E', 'F8889', 'SCH_8812', 'SCH_A', 'F2555', 'F1116'])
    );
    expect(mixed.optionalForms.some((f) => f.formId === 'F8949')).toBe(true);

    expect(assessIntake({ ageBand: '65_or_older', claimsSeniorDeductionSchedule1A: true }).supported).toBe(
      true
    );
  });

  it('respects negative boundary exclusions for PFIC MFJ, Kiddie Tax, and EITC', () => {
    // MFJ PFIC <= $50,000 without sale/election does not trigger ERR_PFIC_8621_REQUIRED
    const pficMfjSafe = assessIntake({
      filingStatus: 'MFJ',
      ageBand: '24_to_54',
      spouseAgeBand: '24_to_54',
      hasForeignPooledFundPfic: true,
      aggregatePficValueUsd: 40_000,
    });
    expect(pficMfjSafe.blockedForms.some((b) => b.lintCode === 'ERR_PFIC_8621_REQUIRED')).toBe(
      false
    );

    // Non-student 19-to-23 or MFJ filer does not trigger Kiddie Tax
    const nonStudent19 = assessIntake({
      filingStatus: 'SINGLE',
      ageBand: '19_to_23',
      isFullTimeStudent: false,
      unearnedIncomeUsd: 5_000,
    });
    expect(nonStudent19.blockedForms.some((b) => b.lintCode === 'ERR_KIDDIE_TAX_UNSUPPORTED')).toBe(
      false
    );

    // MFS or high investment income does not trigger EITC
    const mfs = assessIntake({
      filingStatus: 'MFS',
      ageBand: '24_to_54',
      spouseAgeBand: '24_to_54',
      earnedIncomeUsd: 10_000,
    });
    expect(mfs.blockedForms.some((b) => b.lintCode === 'ERR_EIC_ELIGIBLE_UNSUPPORTED')).toBe(false);

    const highInv = assessIntake({
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      earnedIncomeUsd: 10_000,
      investmentIncomeUsd: 12_500,
    });
    expect(highInv.blockedForms.some((b) => b.lintCode === 'ERR_EIC_ELIGIBLE_UNSUPPORTED')).toBe(
      false
    );
  });

  it('supports TY 2025 and TY 2026 with valid AuthorityRefs and rejects unsupported years', () => {
    for (const year of [2025, 2026] as const) {
      const manifest = loadManifest(year);
      const assessment = assessIntake(
        {
          filingStatus: 'SINGLE',
          ageBand: '24_to_54',
          hasW2Wages: true,
          hasInterestOrDividends: true,
          hasForeignFinancialAccounts: true,
        },
        year
      );
      expect(assessment.taxYear).toBe(year);
      for (const ref of assessment.authorityRefs) {
        expect(ref.effectiveTaxYear).toBe(year);
        expect(manifest.sources[ref.sourceId]).toBeDefined();
      }
    }

    expect(() => assessIntake({}, 2024 as 2025)).toThrow(RangeError);
  });

  it('requires SSA_1099 for Social Security benefits and blocks Wave 0 and lump-sum signals with ERR_UNSUPPORTED_COMPLEX_FORM', () => {
    const ssOk = assessIntake({ hasSocialSecurityBenefits: true, ageBand: '65_or_older' });
    expect(ssOk.supported).toBe(true);
    expect(ssOk.requiredDocuments.some((d) => d.docType === 'SSA_1099' && d.required)).toBe(true);

    const lumpSum = assessIntake({
      hasSocialSecurityBenefits: true,
      electsSocialSecurityLumpSumPriorYear: true,
    });
    expect(lumpSum.supported).toBe(false);
    expect(
      lumpSum.blockedForms.some(
        (b) => b.formId === 'F1040' && b.lintCode === 'ERR_UNSUPPORTED_COMPLEX_FORM'
      )
    ).toBe(true);

    const promotedSch1Cases = [
      [{ hasStudentLoanInterest1098E: true }, '1098_E'],
      [{ hasUnemployment1099G: true }, '1099_G'],
      [{ hasEducatorExpenses: true }, null],
      [{ hasDeductibleTraditionalIra: true }, null],
      [{ hasStateTaxRefund1099G: true }, '1099_G'],
      [{ hasGamblingW2G: true }, 'W2_G'],
      [{ hasOtherIncomeSch1Line8z: true }, null],
    ] as const;

    for (const [signals, expectedDoc] of promotedSch1Cases) {
      const res = assessIntake(signals);
      expect(res.supported, `Expected ${JSON.stringify(signals)} supported`).toBe(true);
      expect(res.requiredForms.some((f) => f.formId === 'SCH_1')).toBe(true);
      if (expectedDoc !== null) {
        expect(res.requiredDocuments.some((d) => d.docType === expectedDoc && d.required)).toBe(true);
      }
    }

    const savers = assessIntake({ claimsSaversCredit8880: true });
    expect(savers.supported).toBe(true);
    expect(savers.requiredForms.some((f) => f.formId === 'F8880')).toBe(true);
    expect(savers.requiredForms.some((f) => f.formId === 'SCH_3')).toBe(true);

    const eicEligible = assessIntake({
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      earnedIncomeUsd: 15_000,
      investmentIncomeUsd: 500,
    });
    expect(eicEligible.supported).toBe(true);
    expect(eicEligible.requiredForms.some((f) => f.formId === 'SCH_EIC')).toBe(true);

    const wave5F4797 = assessIntake({ hasForm4797BusinessPropertySale: true });
    expect(wave5F4797.supported).toBe(true);
    expect(wave5F4797.requiredForms.some((f) => f.formId === 'F4797')).toBe(true);
    expect(wave5F4797.requiredForms.some((f) => f.formId === 'SCH_1')).toBe(true);

    const wave5F4562 = assessIntake({ hasForm4562Depreciation: true });
    expect(wave5F4562.supported).toBe(true);
    expect(wave5F4562.requiredForms.some((f) => f.formId === 'F4562')).toBe(true);

    const wave5F8829 = assessIntake({ hasForm8829HomeOffice: true });
    expect(wave5F8829.supported).toBe(true);
    expect(wave5F8829.requiredForms.some((f) => f.formId === 'F8829')).toBe(true);

    const wave7F8283 = assessIntake({ hasNoncashCharityOver500Form8283: true });
    expect(wave7F8283.supported).toBe(true);
    expect(wave7F8283.requiredForms.some((f) => f.formId === 'F8283')).toBe(true);
    expect(wave7F8283.requiredForms.some((f) => f.formId === 'SCH_A')).toBe(true);

    const wave7F4952 = assessIntake({ hasForm4952InvestmentInterest: true });
    expect(wave7F4952.supported).toBe(true);
    expect(wave7F4952.requiredForms.some((f) => f.formId === 'F4952')).toBe(true);

    const wave7F4547 = assessIntake({ hasForm4547TrumpAccount: true });
    expect(wave7F4547.supported).toBe(true);
    expect(wave7F4547.requiredForms.some((f) => f.formId === 'F4547')).toBe(true);

    const wave0Cases = [
      [{ hasForm3800GeneralBusinessCredit: true }, 'F3800'],
      [{ hasForm6781Sec1256Contracts: true }, 'F6781'],
      [{ hasForm6252InstallmentSale: true }, 'F6252'],
      [{ hasPriorYearNolCarryover: true }, 'SCH_1'],
      [{ hasForm8839AdoptionCredit: true }, 'F8839'],
      [{ hasForm2210UnderpaymentPenalty: true }, 'F2210'],
      [{ hasOtherUnsupportedTaxFormOrCredit: true }, 'F1040'],
      [{ hasScheduleK1UnsupportedOtherCodes: true }, 'SCH_K1'],
    ] as const;

    for (const [signals, expectedFormId] of wave0Cases) {
      const res = assessIntake(signals);
      expect(res.supported).toBe(false);
      expect(
        res.blockedForms.some(
          (b) => b.formId === expectedFormId && b.lintCode === 'ERR_UNSUPPORTED_COMPLEX_FORM'
        ),
        `Expected ${JSON.stringify(signals)} to block ${expectedFormId}`
      ).toBe(true);
    }
  });

  it('discovers Wave 4 forms (F2441, F8863 + 1098_T, F8962 + 1095_A, F5329) and blocks only ACA Part IV/V', () => {
    const f2441 = assessIntake({ hasW2Box10Dcap: true });
    expect(f2441.supported).toBe(true);
    expect(f2441.requiredForms.some((f) => f.formId === 'F2441')).toBe(true);

    const f8863 = assessIntake({ hasForm1098TEducation: true });
    expect(f8863.supported).toBe(true);
    expect(f8863.requiredForms.some((f) => f.formId === 'F8863')).toBe(true);
    expect(f8863.requiredDocuments.some((d) => d.docType === '1098_T' && d.required)).toBe(true);

    const f8962 = assessIntake({ hasMarketplaceCoverage1095A: true });
    expect(f8962.supported).toBe(true);
    expect(f8962.requiredForms.some((f) => f.formId === 'F8962')).toBe(true);
    expect(f8962.requiredDocuments.some((d) => d.docType === '1095_A' && d.required)).toBe(true);

    const f5329 = assessIntake({ hasMissedRmd: true });
    expect(f5329.supported).toBe(true);
    expect(f5329.requiredForms.some((f) => f.formId === 'F5329')).toBe(true);

    const marriageAlt = assessIntake({ electsForm8962MarriageAltCalc: true });
    expect(marriageAlt.supported).toBe(false);
    expect(marriageAlt.blockedForms.some((b) => b.lintCode === 'ERR_ACA_8962_UNSUPPORTED')).toBe(true);
  });
});
