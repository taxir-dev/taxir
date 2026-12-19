import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { calculateReturn, toForm1040Tier0PdfInput } from '@taxir/calc';
import {
  assetRef,
  bizRef,
  cents,
  depRef,
  employerRef,
  f1099rRef,
  getRuleset,
  payerRef,
  TaxIRReturnInputSchema,
  w2Ref,
  ZERO_CENTS,
} from '@taxir/core';
import { assessIntake, getMissingInputs, getRuleFacts } from '@taxir/intake';
import { lintReturn } from '@taxir/lint';
import { renderForm1040Pdf } from '@taxir/pdf';
import {
  ALL_STRATUM_5_CASES,
  ALL_STRATUM_7_CASES,
  ALL_WAVE4_GOLDEN_CASES,
  arbitraryTier3BoundaryProbeInput,
  arbitraryTier3ReturnInput,
  assertAccountingConservation,
  assertForm8938ThresholdMonotonicity,
  assertStatutoryBounds,
  assertTier3OrderInvariance,
  assertTier3StatutoryInvariants,
  runTier01MutationAudit,
  STRATUM_1_GOLDEN_RETURNS,
  STRATUM_2_GOLDEN_RETURNS,
  STRATUM_3_GOLDEN_RETURNS,
  STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS,
  STRATUM_4B_GOLDEN_RETURNS,
  STRATUM_5_GOLDEN_RETURNS,
  STRATUM_6_GUARDRAIL_RETURNS,
  STRATUM_7_ATS_RETURNS,
  verifySchemaFieldClassification,
  WAVE4_PRIMARY_GOLDEN_RETURNS,
} from '../src/index.js';

describe('Wave 4 end-to-end cross-package convergence verification (80/80 primary golden milestone)', () => {
  it('locks the 80/80 primary golden milestone across all 7 strata (139 total cases)', () => {
    expect(STRATUM_1_GOLDEN_RETURNS).toHaveLength(12);
    expect(STRATUM_2_GOLDEN_RETURNS).toHaveLength(12);
    expect(STRATUM_3_GOLDEN_RETURNS).toHaveLength(12);
    expect(STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS).toHaveLength(6);
    expect(STRATUM_4B_GOLDEN_RETURNS).toHaveLength(8);
    expect(STRATUM_5_GOLDEN_RETURNS).toHaveLength(14);
    expect(STRATUM_6_GUARDRAIL_RETURNS).toHaveLength(8);
    expect(STRATUM_7_ATS_RETURNS).toHaveLength(8);
    expect(WAVE4_PRIMARY_GOLDEN_RETURNS).toHaveLength(80);
    expect(ALL_WAVE4_GOLDEN_CASES).toHaveLength(139);

    const primaryIds = new Set(WAVE4_PRIMARY_GOLDEN_RETURNS.map((c) => c.id));
    expect(primaryIds.size).toBe(80);

    const allIds = new Set(ALL_WAVE4_GOLDEN_CASES.map((c) => c.id));
    expect(allIds.size).toBe(139);

    for (const year of [2025, 2026] as const) {
      const manifest = getRuleset(year).capabilityManifest;
      for (const formId of ['F2555', 'F1116', 'F8938', 'F8606'] as const) {
        expect(manifest.forms[formId].status).toBe('SUPPORTED');
      }
    }

    const parity = verifySchemaFieldClassification();
    expect(parity.passed).toBe(true);
    expect(parity.totalSchemaLeaves).toBe(343);
  });

  it('converges all 20 Stratum 5 and 10 Stratum 7 cases end-to-end across @taxir/calc, @taxir/lint, and @taxir/intake', () => {
    for (const item of [...ALL_STRATUM_5_CASES, ...ALL_STRATUM_7_CASES]) {
      const computed = calculateReturn(item.input);
      assertAccountingConservation(item.input, computed);
      assertStatutoryBounds(item.input, computed);
      assertTier3StatutoryInvariants(item.input, computed);

      expect(computed.forms.f1040, `${item.id} f1040`).toEqual(item.expected.f1040);
      expect(computed.forms.scheduleB, `${item.id} scheduleB`).toEqual(item.expected.scheduleB);
      expect(computed.forms.schedule1, `${item.id} schedule1`).toEqual(item.expected.schedule1);
      expect(computed.forms.schedule2, `${item.id} schedule2`).toEqual(item.expected.schedule2);
      expect(computed.forms.schedule3, `${item.id} schedule3`).toEqual(item.expected.schedule3);
      expect(computed.forms.schedule8812, `${item.id} schedule8812`).toEqual(item.expected.schedule8812);
      expect(computed.forms.form8960, `${item.id} form8960`).toEqual(item.expected.form8960);
      expect(computed.forms.form2555, `${item.id} form2555`).toEqual(item.expected.form2555);
      expect(computed.forms.form1116, `${item.id} form1116`).toEqual(item.expected.form1116);
      expect(computed.forms.form8938, `${item.id} form8938`).toEqual(item.expected.form8938);
      expect(computed.forms.form8606, `${item.id} form8606`).toEqual(item.expected.form8606);
      expect(computed.attachedForms, `${item.id} attachedForms`).toEqual(item.expected.attachedForms);

      const lint = lintReturn(item.input, computed);
      expect(lint.hardBlocked, `${item.id} hardBlocked`).toBe(false);
      // S5-14-2025 intentionally exceeds TY 2025 IRA contribution limits ($7,000 / $8,000)
      expect(lint.passed, `${item.id} lint.passed`).toBe(item.id !== 'S5-14-2025');
      const liveLintCodes = lint.findings.map((f) => f.code);
      for (const expectedCode of item.expected.expectedTier3LintCodes) {
        expect(liveLintCodes, `${item.id} missing ${expectedCode}`).toContain(expectedCode);
      }

      const missing = getMissingInputs(item.input as unknown as Record<string, unknown>);
      expect(missing.isCompleteForCalculation, `${item.id} intake complete`).toBe(true);
      expect(missing.activeBlockedCodes, `${item.id} blockedCodes`).toEqual([]);
    }
  });

  it('verifies live @taxir/calc against Tier 3 fast-check property invariants, monotonicity & order invariance', () => {
    const liveEvaluate = (input: Parameters<typeof calculateReturn>[0]) => calculateReturn(input);

    fc.assert(
      fc.property(arbitraryTier3ReturnInput({ includeBoundaryProbes: true }), (payload) => {
        const result = liveEvaluate(payload);
        assertAccountingConservation(payload, result);
        assertStatutoryBounds(payload, result);
        assertTier3StatutoryInvariants(payload, result);
      }),
      { numRuns: 150, seed: 20260401 }
    );

    fc.assert(
      fc.property(arbitraryTier3BoundaryProbeInput(), (payload) => {
        const result = liveEvaluate(payload);
        assertAccountingConservation(payload, result);
        assertStatutoryBounds(payload, result);
        assertTier3StatutoryInvariants(payload, result);
      }),
      { numRuns: 80, seed: 20260402 }
    );

    fc.assert(
      fc.property(
        arbitraryTier3ReturnInput({ includeBoundaryProbes: true }),
        fc.integer({ min: 1, max: 5_000_000 }),
        (payload, bumpCents) => {
          assertForm8938ThresholdMonotonicity(payload, liveEvaluate, bumpCents);
        }
      ),
      { numRuns: 80, seed: 20260403 }
    );

    fc.assert(
      fc.property(arbitraryTier3ReturnInput({ includeBoundaryProbes: false }), (payload) => {
        assertTier3OrderInvariance(payload, liveEvaluate);
      }),
      { numRuns: 60, seed: 20260404 }
    );
  });

  it('compiles a combined cross-border Tier 3 stress return through calc, lint, intake & Form 1040 PDF', async () => {
    const stressInput = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        residesAbroadInd: true,
        qualifyingChildrenCount: 1,
      },
      dependents: [
        {
          dep_ref: depRef('dep_w4_1'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
      ],
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_w4_tp'),
            employer_ref: employerRef('emp_w4_tp'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(21_000_000),
            box2FedTaxWithheldCents: ZERO_CENTS,
            box3SsWagesCents: ZERO_CENTS,
            box4SsTaxWithheldCents: ZERO_CENTS,
            box5MedicareWagesCents: ZERO_CENTS,
            box6MedicareTaxWithheldCents: ZERO_CENTS,
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('int_w4_1'),
            box1InterestIncomeCents: cents(3_500_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_w4_1'),
            box1aOrdinaryDividendsCents: cents(2_000_000),
            box1bQualifiedDividendsCents: cents(1_500_000),
            box7ForeignTaxPaidCents: cents(300_000),
            foreignCountryCd: 'GB',
          },
        ],
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_w4_1'),
            payer_ref: payerRef('ira_w4_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: ZERO_CENTS,
            iraSepSimpleInd: true,
            box7DistributionCodeTxt: '2',
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_w4_sp'),
            owner: 'SPOUSE',
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(6_000_000),
            otherExpensesCents: cents(1_000_000),
          },
        ],
      },
      selfEmployment: {
        exemptTotalizationInd: true,
        totalizationCountryCd: 'GB',
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_w4_tp'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2021-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2021-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(21_000_000),
          qualifiedHousingExpensesCents: cents(5_500_000),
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
                grossForeignIncomeCents: cents(7_710_000),
                foreignTaxesPaidOrAccruedCents: cents(4_500_000),
                isForeignEarnedIncomeSubjectTo2555Ind: true,
              },
            ],
          },
          {
            incomeCategoryCd: 'PASSIVE',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(2_000_000),
                grossForeignQualifiedDividendsAndLtcgCents: cents(1_500_000),
                foreignTaxesPaidOrAccruedCents: cents(300_000),
              },
            ],
          },
        ],
      },
      form8938: {
        qualifiesAbroadThresholdInd: true,
        assets: [
          {
            asset_ref: assetRef('ast_w4_1'),
            assetClass: 'DEPOSIT_ACCOUNT',
            institutionCountryCd: 'GB',
            maxValueCents: cents(42_000_000),
            yearEndValueCents: cents(30_000_000),
            foreignCurrencyCd: 'GBP',
            fxRateMicros: 1_270_000,
            taxItemInterestCents: cents(3_500_000),
          },
          {
            asset_ref: assetRef('ast_w4_2'),
            assetClass: 'CUSTODIAL_ACCOUNT',
            institutionCountryCd: 'CH',
            maxValueCents: cents(25_000_000),
            yearEndValueCents: cents(18_000_000),
            foreignCurrencyCd: 'CHF',
            fxRateMicros: 1_140_000,
            taxItemDividendsCents: cents(2_000_000),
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
    });

    const computed = calculateReturn(stressInput);
    assertAccountingConservation(stressInput, computed);
    assertStatutoryBounds(stressInput, computed);
    assertTier3StatutoryInvariants(stressInput, computed);

    expect(computed.forms.f1040.taxComputationMethod).toBe('FEITW');
    expect(computed.forms.schedule2?.line4SelfEmploymentTaxDollars).toBe(0);
    expect(computed.forms.schedule8812?.additionalChildTaxCreditLine28Dollars).toBe(0);
    expect(computed.forms.form8960?.netInvestmentIncomeTaxLine17Dollars).toBeGreaterThan(0);
    expect(computed.forms.form8938?.isAttached).toBe(true);
    expect(computed.forms.form8606?.filings[0]?.taxableRothConversionDollars).toBeGreaterThan(0);
    expect(computed.attachedForms).toEqual(
      expect.arrayContaining([
        'F1040',
        'SCH_B',
        'SCH_3',
        'SCH_1',
        'SCH_2',
        'SCH_C',
        'SCH_8812',
        'F8960',
        'F2555',
        'F1116',
        'F8938',
        'F8606',
      ])
    );

    const lint = lintReturn(stressInput, computed);
    expect(lint.hardBlocked).toBe(false);
    expect(lint.passed).toBe(true);
    const lintCodes = new Set(lint.findings.map((f) => f.code));
    expect(lintCodes.has('INFO_FORM_2555_FEITW_STACKING_APPLIED')).toBe(true);
    expect(lintCodes.has('INFO_FORM_2555_ACTC_BARRED')).toBe(true);
    expect(lintCodes.has('INFO_TOTALIZATION_SE_EXEMPTION_APPLIED')).toBe(true);
    expect(lintCodes.has('INFO_FORM_1116_FORM2555_SCALEDOWN_APPLIED')).toBe(true);
    expect(lintCodes.has('INFO_FORM_8938_THRESHOLD_MET')).toBe(true);
    expect(lintCodes.has('WARN_FBAR_REQUIRED')).toBe(true);
    expect(lintCodes.has('WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION')).toBe(true);

    const missing = getMissingInputs(stressInput as unknown as Record<string, unknown>);
    expect(missing.isCompleteForCalculation).toBe(true);
    expect(missing.activeBlockedCodes).toEqual([]);

    const intake = assessIntake({
      filingStatus: 'MFJ',
      ageBand: '24_to_54',
      spouseAgeBand: '24_to_54',
      hasW2Wages: true,
      hasSelfEmploymentIncome: true,
      hasForeignSelfEmploymentIncome: true,
      hasTotalizationSeExemption: true,
      claimsForm2555Feie: true,
      hasForeignHousingExpenses: true,
      claimsForm1116Ftc: true,
      hasForeignGeneralOrBranchIncome: true,
      hasForeignFinancialAccounts: true,
      hasForm8938SpecifiedForeignAssets: true,
      qualifiesAbroadThresholdInd: true,
      maxForeignAssetValueUsd: 670_000,
    });
    expect(intake.supported).toBe(true);
    expect(getRuleFacts({ topic: 'feie' }, 2026).length).toBeGreaterThanOrEqual(1);
    expect(getRuleFacts({ topic: 'ftc' }, 2026).length).toBeGreaterThanOrEqual(1);
    expect(getRuleFacts({ topic: 'fatca_8938' }, 2026).length).toBeGreaterThanOrEqual(1);
    expect(getRuleFacts({ topic: 'form_8606' }, 2026).length).toBeGreaterThanOrEqual(1);

    const rendered1040 = await renderForm1040Pdf(
      toForm1040Tier0PdfInput(computed, stressInput.header),
      { mode: 'draft_watermarked' }
    );
    expect(rendered1040.pageCount).toBe(2);
  });

  it('maintains >= 90% Tier 0–1 critical-boundary mutation kill score after Wave 4 convergence', async () => {
    const report = await runTier01MutationAudit();
    expect(report.totalMutants).toBeGreaterThan(0);
    expect(report.killScore).toBeGreaterThanOrEqual(0.9);
  });
});
