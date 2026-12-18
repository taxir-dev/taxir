import { describe, expect, it } from 'vitest';
import {
  assertNoForbiddenIdentityKeys,
  getRuleset,
  TaxIRReturnInputSchema,
  wholeDollars,
} from '@taxir/core';
import { computeForm8949Tier1 } from '../../calc/src/forms/f8949.js';
import { computeScheduleDTier1 } from '../../calc/src/forms/sch-d.js';
import { computeScheduleDTaxWorksheet } from '../../calc/src/forms/sch-d-worksheet.js';
import { getInvestmentMissingInputs } from '../../intake/src/triggers/tier1-investments.js';
import { evaluateCapitalAssetsLint } from '../../lint/src/rules/capital-assets.js';
import { renderForm8949ExceptionStatementPdf } from '../../pdf/src/statements/f8949-exception-statement.js';
import {
  STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS,
  STRATUM_4A_VARIANT_CASES,
} from '../src/golden/stratum-4a-investments.js';

describe('Stratum 4a Investments Golden Suite ($0 Exact Parity)', () => {
  it('contains all 6 curated primary Stratum 4a investments golden cases and paired variants', () => {
    expect(STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS).toHaveLength(6);
    expect(STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS.map((c) => c.id)).toEqual([
      'S4A-01',
      'S4A-02',
      'S4A-03',
      'S4A-04',
      'S4A-05',
      'S4A-06',
    ]);
    expect(STRATUM_4A_VARIANT_CASES.length).toBeGreaterThanOrEqual(2);
  });

  it('verifies Form 8949, Schedule D, Schedule D Tax Worksheet, Lint, and Intake completeness with $0 tolerance across all Stratum 4a cases', async () => {
    const allCases = [...STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS, ...STRATUM_4A_VARIANT_CASES];

    for (const item of allCases) {
      expect(() => assertNoForbiddenIdentityKeys(item.input)).not.toThrow();
      const parsed = TaxIRReturnInputSchema.safeParse(item.input);
      expect(parsed.success, `${item.id} failed TaxIRReturnInputSchema`).toBe(true);

      const ruleset = getRuleset(item.taxYear);
      const f8949 = computeForm8949Tier1(item.input, ruleset);
      expect(f8949.summary, `${item.id} Form 8949 mismatch`).toEqual(item.expected.form8949);
      expect(f8949.requiresException2StatementPdf).toBe(item.expected.expectedRequiresException2Pdf);

      const schD = computeScheduleDTier1(item.input, ruleset, f8949.summary);
      expect(schD.summary, `${item.id} Schedule D mismatch`).toEqual(item.expected.scheduleD);

      if (item.expected.worksheetTaxDollars !== undefined) {
        const qdDollars = wholeDollars(
          Math.round(
            item.input.income.dividends1099.reduce(
              (acc, d) => acc + d.box1bQualifiedDividendsCents,
              0
            ) / 100
          )
        );
        const ws = computeScheduleDTaxWorksheet({
          taxableIncomeDollars: item.expected.taxableIncomeDollars,
          qualifiedDividendsDollars: qdDollars,
          scheduleDLine15Dollars: schD.netLongTermGainOrLossDollars,
          scheduleDLine16Dollars: schD.combinedNetGainOrLossDollars,
          scheduleDLine18Dollars: schD.collectibles28PctGainDollars,
          scheduleDLine19Dollars: schD.unrecapturedSec1250GainDollars,
          filingStatus: item.input.header.filingStatus,
          ruleset,
        });
        expect(ws.line47FinalTaxDollars, `${item.id} worksheet tax mismatch`).toBe(
          item.expected.worksheetTaxDollars
        );
      }

      const lintFindings = evaluateCapitalAssetsLint(item.input, ruleset);
      expect(
        lintFindings.map((f) => f.code),
        `${item.id} lint mismatch`
      ).toEqual(item.expected.expectedCapitalAssetsLintCodes);

      const missing = getInvestmentMissingInputs(item.input as unknown as Record<string, unknown>);
      expect(missing.isCompleteForCalculation, `${item.id} should be intake-complete`).toBe(true);
      expect(missing.missingInputs).toEqual([]);
    }
  });

  it('generates Form8949ExceptionReportingStatement.pdf for S4A-03 (120 lots > 25)', async () => {
    const s4a03 = STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS.find((c) => c.id === 'S4A-03')!;
    const f8949 = computeForm8949Tier1(s4a03.input);
    expect(f8949.exception2StatementLots).toHaveLength(120);

    const rendered = await renderForm8949ExceptionStatementPdf(f8949.exception2StatementLots, {
      taxYear: s4a03.taxYear,
      mode: 'clean_flattened',
    });
    expect(rendered.fileName).toBe('Form8949ExceptionReportingStatement.pdf');
    expect(rendered.lotCount).toBe(120);
    expect(rendered.pageCount).toBeGreaterThanOrEqual(4);
  });
});
