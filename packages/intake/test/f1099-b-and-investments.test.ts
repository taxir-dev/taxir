import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildTaxIRInputJsonSchema,
  cents,
  lotRef,
  payerRef,
  resolveJsonPointer,
  TaxIRReturnInputSchema,
  type AuthorityManifest,
  type TaxYear,
} from '@taxir/core';
import { F1099_B_BOX_CATALOG, get1099BBoxCatalog } from '../src/boxes/f1099-b.js';
import {
  assessTier1InvestmentsIntake,
  buildTier1InvestmentFormTriggers,
  getInvestmentMissingInputs,
} from '../src/triggers/tier1-investments.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

function collectLeafPointersFromSchema(
  schemaNode: Record<string, unknown>,
  prefix: string,
  out: string[]
): void {
  if (schemaNode.type === 'object' && schemaNode.properties !== undefined) {
    const props = schemaNode.properties as Record<string, Record<string, unknown>>;
    for (const [key, child] of Object.entries(props)) {
      collectLeafPointersFromSchema(child, `${prefix}/${key}`, out);
    }
    return;
  }

  if (schemaNode.type === 'array' && schemaNode.items !== undefined) {
    const indexToken = prefix.split('/').filter(Boolean).length <= 3 ? '{i}' : '{j}';
    collectLeafPointersFromSchema(
      schemaNode.items as Record<string, unknown>,
      `${prefix}/${indexToken}`,
      out
    );
    return;
  }

  out.push(prefix);
}

describe('Form 1099-B / Form 8949 box catalog and Tier 1 investments intake triggers', () => {
  it('maps 100% of CapitalAssetsSliceSchema leaves and resolves every pointerPattern via resolveJsonPointer', () => {
    const jsonSchema = buildTaxIRInputJsonSchema() as Record<string, unknown>;
    const rootProps = jsonSchema.properties as Record<string, Record<string, unknown>>;
    const incomeProps = rootProps.income!.properties as Record<string, Record<string, unknown>>;

    const expectedPointers: string[] = [];
    collectLeafPointersFromSchema(
      incomeProps.capitalAssets!,
      '/income/capitalAssets',
      expectedPointers
    );

    expect(F1099_B_BOX_CATALOG.map((b) => b.pointerPattern).sort()).toEqual(
      expectedPointers.sort()
    );

    const sample = TaxIRReturnInputSchema.parse({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        capitalAssets: {
          priorShortTermLossCarryoverCents: cents(50_000),
          priorLongTermLossCarryoverCents: cents(100_000),
          lots: [
            {
              lot_ref: lotRef('lot_1'),
              payer_ref: payerRef('brok_1'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'real_estate',
              securitySymbolOrDesc: 'REIT-LOT',
              dateAcquired: '2021-01-01',
              dateSold: '2026-07-01',
              proceedsCents: cents(1_000_000),
              costBasisCents: cents(600_000),
              adjustmentCodes: ['B'],
              adjustmentAmtCents: cents(-10_000),
              unrecapturedSec1250GainCents: cents(200_000),
              collectibles28PctGainCents: cents(0),
            },
          ],
        },
      },
    });

    for (const entry of F1099_B_BOX_CATALOG) {
      const concrete = entry.pointerPattern.replace('{i}', '0').replace('{j}', '0');
      const resolved = resolveJsonPointer(sample, concrete);
      expect(resolved.ok, `Expected ${concrete} to resolve`).toBe(true);
      if (resolved.ok) {
        expect(resolved.isLeaf).toBe(true);
      }
    }

    for (const year of [2025, 2026] as const) {
      const manifest = loadManifest(year);
      const catalog = get1099BBoxCatalog(year);
      for (const entry of catalog) {
        expect(entry.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[entry.authorityRef.sourceId]).toBeDefined();
      }
      for (const trigger of buildTier1InvestmentFormTriggers(year)) {
        expect(trigger.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[trigger.authorityRef.sourceId]).toBeDefined();
      }
    }
  });

  it('discovers Exception 1 optional Form 8949 vs Exception 2 PDF statement & Schedule D Tax Worksheet', () => {
    const cleanEx1 = assessTier1InvestmentsIntake({
      hasCapitalAssetSales: true,
      hasNonCoveredOrAdjustedTrades: false,
    });
    expect(cleanEx1.requiredForms.map((f) => f.formId)).toEqual(['SCH_D']);
    expect(cleanEx1.optionalForms.map((f) => f.formId)).toEqual(['F8949']);
    expect(cleanEx1.requiresException2StatementPdf).toBe(false);
    expect(cleanEx1.requiredDocuments.map((d) => d.docType)).toEqual(['1099_B']);

    const exception2And1250 = assessTier1InvestmentsIntake({
      hasCapitalAssetSales: true,
      hasNonCoveredOrAdjustedTrades: true,
      nonException1LotCount: 30,
      hasUnrecapturedSec1250OrCollectibles28PctGain: true,
    });
    expect(exception2And1250.requiredForms.map((f) => f.formId)).toEqual(['SCH_D', 'F8949']);
    expect(exception2And1250.requiresException2StatementPdf).toBe(true);
    expect(exception2And1250.requiresScheduleDTaxWorksheet).toBe(true);
    expect(exception2And1250.warnings.map((w) => w.code)).toEqual([
      'INFO_F8949_EXCEPTION_2_STATEMENT_REQUIRED',
      'INFO_SCH_D_TAX_WORKSHEET_REQUIRED',
    ]);
  });

  it('performs branch-pruned missing-input resolution for VARIOUS, SHORT_TERM special buckets, and Exception 1', () => {
    const inactive = getInvestmentMissingInputs({ taxYear: 2026, income: {} });
    expect(inactive.isCompleteForCalculation).toBe(true);
    expect(inactive.prunedBranches[0]?.branchId).toBe('income_capital_assets');

    const variousAndShortTerm = getInvestmentMissingInputs({
      taxYear: 2026,
      income: {
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_st'),
              boxCategory: 'A',
              term: 'SHORT_TERM',
              isVariousAcquiredDtInd: true,
              dateSold: '2026-06-01',
              proceedsCents: cents(100_000),
              costBasisCents: cents(90_000),
            },
          ],
        },
      },
    });
    expect(variousAndShortTerm.isCompleteForCalculation).toBe(true);
    expect(variousAndShortTerm.resolvedForms).toEqual(['SCH_D']);
    const prunedIds = variousAndShortTerm.prunedBranches.map((b) => b.branchId);
    expect(prunedIds).toContain('capital_lot_0_date_acquired');
    expect(prunedIds).toContain('capital_lot_0_special_rates');
    expect(prunedIds).toContain('form_8949_exception_1_bypass');

    const incompleteLot = getInvestmentMissingInputs({
      taxYear: 2026,
      income: {
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_missing'),
              boxCategory: 'B',
              term: 'SHORT_TERM',
              isVariousAcquiredDtInd: false,
              dateSold: '2026-06-01',
              proceedsCents: cents(100_000),
              costBasisCents: cents(90_000),
              adjustmentCodes: ['W'],
            },
          ],
        },
      },
    });
    expect(incompleteLot.isCompleteForCalculation).toBe(false);
    expect(incompleteLot.resolvedForms).toEqual(['SCH_D', 'F8949']);
    expect(incompleteLot.missingInputs.map((m) => m.pointer)).toEqual([
      '/income/capitalAssets/lots/0/dateAcquired',
      '/income/capitalAssets/lots/0/adjustmentAmtCents',
    ]);
  });
});
