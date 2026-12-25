import { describe, expect, it } from 'vitest';
import { calculateReturn, toForm1040Tier0PdfInput } from '@taxir/calc';
import {
  bizRef,
  cents,
  depRef,
  employerRef,
  f1099rRef,
  line8bLenderRef,
  lotRef,
  payerRef,
  TaxIRReturnInputSchema,
  w2Ref,
  type CapitalAssetLot,
} from '@taxir/core';
import { getMissingInputs } from '@taxir/intake';
import { evaluateTier1SeQbiCreditsLint, lintReturn } from '@taxir/lint';
import {
  FORM_8949_EXCEPTION_STATEMENT_FILENAME,
  renderForm1040Pdf,
  renderForm8949ExceptionStatementPdf,
  renderTier1SupportingStatementsPdf,
} from '@taxir/pdf';
import {
  ALL_STRATUM_2_CASES,
  ALL_STRATUM_3_CASES,
  ALL_STRATUM_4A_CASES,
  ALL_WAVE2_GOLDEN_CASES,
  assertAccountingConservation,
  assertStatutoryBounds,
  STRATUM_1_GOLDEN_RETURNS,
  STRATUM_2_GOLDEN_RETURNS,
  STRATUM_3_GOLDEN_RETURNS,
  STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS,
  STRATUM_6_GUARDRAIL_RETURNS,
  WAVE2_PRIMARY_GOLDEN_RETURNS,
} from '../src/index.js';

describe('Wave 2 end-to-end cross-package convergence verification (50/80 primary golden milestone)', () => {
  it('exports 50 primary Wave 2 golden returns across Strata 1, 2, 3, 4a, and 6 (100 total cases with unique IDs)', () => {
    expect(STRATUM_1_GOLDEN_RETURNS).toHaveLength(12);
    expect(STRATUM_2_GOLDEN_RETURNS).toHaveLength(12);
    expect(STRATUM_3_GOLDEN_RETURNS).toHaveLength(12);
    expect(STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS).toHaveLength(6);
    expect(STRATUM_6_GUARDRAIL_RETURNS).toHaveLength(8);
    expect(WAVE2_PRIMARY_GOLDEN_RETURNS).toHaveLength(50);
    expect(ALL_WAVE2_GOLDEN_CASES).toHaveLength(100);

    const primaryIds = new Set(WAVE2_PRIMARY_GOLDEN_RETURNS.map((c) => c.id));
    expect(primaryIds.size).toBe(50);

    const allIds = new Set(ALL_WAVE2_GOLDEN_CASES.map((c) => c.id));
    expect(allIds.size).toBe(100);
  });

  it('runs all 26 Stratum 2 OBBBA cases through live @taxir/calc, @taxir/lint, and @taxir/intake', () => {
    for (const item of ALL_STRATUM_2_CASES) {
      const computed = calculateReturn(item.input);
      assertAccountingConservation(item.input, computed);
      assertStatutoryBounds(item.input, computed);

      const lint = lintReturn(item.input, computed);
      if (computed.forms.f1040.line11AdjustedGrossIncome === item.agiDollars && item.form2555ExcludedDollars === 0) {
        expect(computed.forms.schedule1APartV, `${item.id} schedule1APartV`).toEqual(
          item.expected.schedule1APartV
        );
        expect(computed.forms.scheduleA, `${item.id} scheduleA`).toEqual(item.expected.scheduleA);
        expect(computed.forms.pass3, `${item.id} pass3`).toEqual(item.expected.pass3);

        const actualCodes = new Set(lint.findings.map((f) => f.code));
        for (const expectedCode of item.expected.expectedLintCodes) {
          expect(actualCodes.has(expectedCode), `${item.id} missing lint ${expectedCode}`).toBe(true);
        }
      }

      const missing = getMissingInputs(item.input as unknown as Record<string, unknown>);
      if (item.expected.expectedLintCodes.includes('ERR_SCH_A_LINE8B_LENDER_REF_REQUIRED')) {
        expect(missing.isCompleteForCalculation, `${item.id} should flag missing line8b_lender_ref`).toBe(
          false
        );
        expect(
          missing.missingInputs.some((m) => m.pointer === '/deductions/itemized/line8b_lender_ref')
        ).toBe(true);
      } else if (!lint.hardBlocked && missing.activeBlockedCodes.length === 0) {
        expect(missing.isCompleteForCalculation, `${item.id} should be intake-complete`).toBe(true);
      }
    }
  });

  it('runs all 17 Stratum 3 SE/QBI/CTC/HSA/1099-R cases through live @taxir/calc, @taxir/lint, and @taxir/intake', () => {
    for (const item of ALL_STRATUM_3_CASES) {
      const computed = calculateReturn(item.input);
      assertAccountingConservation(item.input, computed);
      assertStatutoryBounds(item.input, computed);

      if (item.expected.scheduleC !== undefined) {
        expect(computed.forms.scheduleC, `${item.id} scheduleC`).toEqual(item.expected.scheduleC);
      }
      if (item.expected.scheduleSE !== undefined) {
        expect(computed.forms.scheduleSE, `${item.id} scheduleSE`).toEqual(item.expected.scheduleSE);
      }
      if (item.expected.form8889 !== undefined) {
        expect(computed.forms.form8889, `${item.id} form8889`).toEqual(item.expected.form8889);
      }
      if (item.expected.form1099R !== undefined) {
        expect(computed.forms.form1099R, `${item.id} form1099R`).toEqual(item.expected.form1099R);
      }

      const tier1Lint = evaluateTier1SeQbiCreditsLint(item.input, undefined, {
        form8889: computed.forms.form8889,
        schedule8812: computed.forms.schedule8812,
      });
      const tier1ErrorCodes = tier1Lint
        .filter((f) => f.severity === 'ERROR' || f.severity === 'HARD_BLOCK')
        .map((f) => f.code);
      for (const expectedErr of item.expected.expectedLint.expectedErrorCodes) {
        expect(tier1ErrorCodes, `${item.id} expected error ${expectedErr}`).toContain(expectedErr);
      }

      const tier1WarningCodes = tier1Lint
        .filter((f) => f.severity === 'WARNING')
        .map((f) => f.code);
      for (const expectedWarn of item.expected.expectedLint.expectedWarningCodes) {
        expect(tier1WarningCodes, `${item.id} expected warning ${expectedWarn}`).toContain(
          expectedWarn
        );
      }

      const fullLint = lintReturn(item.input, computed);
      const actualErrorCodes = fullLint.findings
        .filter((f) => f.severity === 'ERROR' || f.severity === 'HARD_BLOCK')
        .map((f) => f.code);
      for (const expectedErr of item.expected.expectedLint.expectedErrorCodes) {
        expect(actualErrorCodes, `${item.id} live lint expected ${expectedErr}`).toContain(expectedErr);
      }
      if (!fullLint.blockedCodes.includes('ERR_EIC_ELIGIBLE_UNSUPPORTED')) {
        expect(fullLint.passed, `${item.id} fullLint.passed`).toBe(
          item.expected.expectedLint.expectedPassed
        );
      }

      const missing = getMissingInputs(item.input as unknown as Record<string, unknown>);
      if (!fullLint.hardBlocked) {
        expect(missing.isCompleteForCalculation, `${item.id} should be intake-complete`).toBe(true);
      }
    }
  });

  it('runs all 9 Stratum 4a Capital Assets & Worksheet cases through live @taxir/calc, @taxir/lint, and @taxir/intake', () => {
    for (const item of ALL_STRATUM_4A_CASES) {
      const computed = calculateReturn(item.input);
      assertAccountingConservation(item.input, computed);
      assertStatutoryBounds(item.input, computed);

      expect(computed.forms.form8949, `${item.id} form8949`).toEqual(item.expected.form8949);
      expect(computed.forms.scheduleD, `${item.id} scheduleD`).toEqual(item.expected.scheduleD);
      expect(computed.forms.f1040.line15TaxableIncome, `${item.id} line15TaxableIncome`).toBe(
        item.expected.taxableIncomeDollars
      );
      if (item.expected.worksheetTaxDollars !== undefined) {
        expect(computed.forms.f1040.taxComputationMethod).toBe(
          item.expected.scheduleD.requiresScheduleDTaxWorksheet
            ? 'SCHEDULE_D_TAX_WORKSHEET'
            : 'QDCGTW'
        );
        expect(computed.forms.f1040.line16Tax, `${item.id} worksheet tax`).toBe(
          item.expected.worksheetTaxDollars
        );
      }

      const lint = lintReturn(item.input, computed);
      expect(lint.hardBlocked, `${item.id} should not be hard-blocked`).toBe(false);
      const actualCodes = new Set(lint.findings.map((f) => f.code));
      for (const expectedCode of item.expected.expectedCapitalAssetsLintCodes) {
        expect(actualCodes.has(expectedCode), `${item.id} missing lint ${expectedCode}`).toBe(true);
      }

      const missing = getMissingInputs(item.input as unknown as Record<string, unknown>);
      expect(missing.isCompleteForCalculation, `${item.id} should be intake-complete`).toBe(true);
    }
  });

  it('compiles a combined cross-stratum Wave 2A+2B+2C stress return end-to-end with Form 1040 + Tier 1 + Exception 2 PDF assembly', async () => {
    const lots: CapitalAssetLot[] = Array.from({ length: 26 }, (_, idx) => ({
      lot_ref: lotRef(`lot_${idx + 1}`),
      payer_ref: payerRef('brok_main'),
      owner: 'TAXPAYER',
      boxCategory: 'E',
      term: 'LONG_TERM',
      assetClass: 'equity',
      securitySymbolOrDesc: `EQ-${idx + 1}`,
      dateAcquired: '2023-01-10',
      dateSold: '2026-08-15',
      isVariousAcquiredDtInd: false,
      proceedsCents: cents(300_000),
      costBasisCents: cents(200_000),
      adjustmentCodes: [],
      adjustmentAmtCents: cents(0),
      unrecapturedSec1250GainCents: idx === 0 ? cents(400_000) : cents(0),
      collectibles28PctGainCents: cents(0),
    }));

    const stressInput = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '65_or_older',
        spouseAgeBand: '55_to_64',
        qualifyingChildrenCount: 1,
      },
      dependents: [
        {
          dep_ref: depRef('child_1'),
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
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(6_000_000),
            box2FedTaxWithheldCents: cents(900_000),
            box12: [{ code: 'W', amountCents: cents(200_000) }],
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('brok_main'),
            box1aOrdinaryDividendsCents: cents(500_000),
            box1bQualifiedDividendsCents: cents(400_000),
            box5Sec199ADividendsCents: cents(50_000),
          },
        ],
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_1'),
            payer_ref: payerRef('ira_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(2_000_000),
            box2aTaxableAmountCents: cents(2_000_000),
            box4FedTaxWithheldCents: cents(200_000),
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: true,
            isRolloverInd: false,
            stateTaxes: [{ stateCode: 'CA', stateDistributionCents: cents(2_000_000), stateTaxWithheldCents: cents(100_000) }],
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541511',
            accountingMethod: 'CASH',
            grossReceiptsCents: cents(10_000_000),
            officeExpensesCents: cents(1_000_000),
          },
        ],
        capitalAssets: {
          lots,
        },
      },
      adjustments: {
        hsa: [
          {
            owner: 'TAXPAYER',
            coverageType: 'FAMILY',
            monthsEligible: 12,
            directContributionsCents: cents(150_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(2_500_000),
          mortgageInterestLine8aCents: cents(2_000_000),
          mortgageInterestLine8bCents: cents(300_000),
          line8b_lender_ref: line8bLenderRef('lender_seller_1'),
          charitableCashCurrentYearCents: cents(1_000_000),
        },
      },
    });

    const computed = calculateReturn(stressInput);
    assertAccountingConservation(stressInput, computed);
    assertStatutoryBounds(stressInput, computed);

    expect(computed.attachedForms).toEqual(
      expect.arrayContaining([
        'F1040',
        'SCH_1',
        'SCH_1A',
        'SCH_2',
        'SCH_A',
        'SCH_C',
        'SCH_D',
        'SCH_SE',
        'SCH_8812',
        'F8949',
        'F8995',
        'F8889',
      ])
    );
    expect(computed.forms.f1040.taxComputationMethod).toBe('SCHEDULE_D_TAX_WORKSHEET');
    expect(computed.forms.form8949?.requiresException2StatementPdf).toBe(true);
    expect(computed.stateHandoff.byState.CA?.stateTaxWithheldCents).toBe(100_000);

    const lint = lintReturn(stressInput, computed);
    expect(lint.hardBlocked).toBe(false);
    expect(
      lint.findings.filter((f) => f.severity === 'ERROR' || f.severity === 'HARD_BLOCK')
    ).toEqual([]);
    expect(lint.passed).toBe(true);
    const lintCodes = new Set(lint.findings.map((f) => f.code));
    expect(lintCodes.has('INFO_F8949_EXCEPTION_2_STATEMENT_REQUIRED')).toBe(true);
    expect(lintCodes.has('INFO_SCH_D_TAX_WORKSHEET_REQUIRED')).toBe(true);
    expect(lintCodes.has('WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED')).toBe(true);

    const missing = getMissingInputs(stressInput as unknown as Record<string, unknown>);
    expect(missing.isCompleteForCalculation).toBe(true);

    const pdfInput = toForm1040Tier0PdfInput(computed, stressInput.header);
    const rendered1040 = await renderForm1040Pdf(pdfInput, { mode: 'draft_watermarked' });
    expect(rendered1040.pageCount).toBe(2);

    const assembledStatements = await renderTier1SupportingStatementsPdf(
      {
        taxYear: 2026,
        returnInput: stressInput,
        primaryParts: [
          { formId: 'f1040', attachmentOrder: 1, primaryPdfBytes: rendered1040.primaryPdfBytes },
        ],
      },
      { mode: 'draft_watermarked' }
    );
    expect(assembledStatements.statementPageCount).toBeGreaterThanOrEqual(1);
    expect(assembledStatements.pageCount).toBe(2 + assembledStatements.statementPageCount);

    const exception2Pdf = await renderForm8949ExceptionStatementPdf(lots, {
      taxYear: 2026,
      mode: 'draft_watermarked',
    });
    expect(exception2Pdf.fileName).toBe(FORM_8949_EXCEPTION_STATEMENT_FILENAME);
    expect(exception2Pdf.lotCount).toBe(26);
    expect(exception2Pdf.pageCount).toBeGreaterThanOrEqual(1);
  });
});
