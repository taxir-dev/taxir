import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  getRuleset,
  type AuthorityManifest,
  type TaxYear,
} from '@taxir/core';
import {
  assessIntake,
  getBoxByPointerPattern,
  getBoxesForDocument,
  getMissingInputs,
  getRuleFacts,
} from '../src/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

describe('@taxir/intake Form 3922 / ESPP integration', () => {
  it('registers all 21 FORM_3922 boxes with valid AuthorityRefs and 1099-B zero-basis guardrail', () => {
    for (const year of [2025, 2026] as const) {
      const manifest = loadManifest(year);
      const boxes = getBoxesForDocument('FORM_3922', year);
      expect(boxes).toHaveLength(21);
      for (const box of boxes) {
        expect(box.docType).toBe('FORM_3922');
        expect(box.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[box.authorityRef.sourceId]).toBeDefined();
      }

      const basisBox = getBoxByPointerPattern('/income/capitalAssets/lots/{i}/costBasisCents', year);
      expect(
        basisBox?.guardrails.some(
          (g) => g.lintCode === 'WARN_F8949_ZERO_BASIS_EQUITY_LOT' && g.severity === 'WARNING'
        )
      ).toBe(true);
    }
  });

  it('requires F8949, SCH_D, SCH_1, FORM_3922, and 1099_B via assessIntake signals', () => {
    const assessment = assessIntake(
      {
        filingStatus: 'SINGLE',
        ageBand: '24_to_54',
        hasEsppDispositions3922: true,
        hasEsppOrdinaryIncomeNotInW2: true,
      },
      2026
    );
    const reqForms = assessment.requiredForms.map((f) => f.formId);
    expect(reqForms).toContain('F8949');
    expect(reqForms).toContain('SCH_D');
    expect(reqForms).toContain('SCH_1');

    const reqDocs = assessment.requiredDocuments.map((d) => d.docType);
    expect(reqDocs).toContain('FORM_3922');
    expect(reqDocs).toContain('1099_B');

    expect(
      assessment.warnings.some((w) => w.code === 'INFO_ESPP_SCHEDULE_1_LINE_8K_APPLIED')
    ).toBe(true);
  });

  it('prunes inactive ESPP branch, prompts missing leaves, and allows optional W-2 indicator omission', () => {
    const baseHeader = { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' };

    const pruned = getMissingInputs({ taxYear: 2026, header: baseHeader });
    expect(pruned.prunedBranches.some((b) => b.branchId === 'income_espp_dispositions')).toBe(true);

    const emptySignaled = getMissingInputs(
      { taxYear: 2026, header: baseHeader, income: {} },
      { hasEsppDispositions3922: true }
    );
    expect(emptySignaled.isCompleteForCalculation).toBe(false);
    expect(emptySignaled.missingInputs.some((m) => m.pointer === '/income/esppDispositions')).toBe(true);

    const incomplete = getMissingInputs({
      taxYear: 2026,
      header: baseHeader,
      income: {
        esppDispositions: [{ espp_ref: 'espp_1' }],
      },
    });
    expect(incomplete.isCompleteForCalculation).toBe(false);
    expect(
      incomplete.missingInputs.some((m) => m.pointer === '/income/esppDispositions/0/dateOptionGranted')
    ).toBe(true);
    expect(
      incomplete.missingInputs.some((m) => m.pointer === '/income/esppDispositions/0/sharesSoldMicros')
    ).toBe(true);

    // Complete required fields while omitting optional ordinaryIncomeIncludedInW2Box1Ind
    const completeWithOptionalPrompt = getMissingInputs({
      taxYear: 2026,
      header: baseHeader,
      income: {
        esppDispositions: [
          {
            espp_ref: 'espp_1',
            dateOptionGranted: '2023-01-01',
            dateOptionExercised: '2024-06-30',
            dateSold: '2025-07-01',
            grantDateFmvPerShareCents: 10_000,
            exerciseDateFmvPerShareCents: 12_000,
            exercisePricePerShareCents: 8_500,
            sharesSoldMicros: 10_000_000,
            proceedsCents: 150_000,
          },
        ],
      },
    });
    expect(completeWithOptionalPrompt.isCompleteForCalculation).toBe(true);
    expect(completeWithOptionalPrompt.resolvedForms).toContain('F8949');
    expect(completeWithOptionalPrompt.resolvedForms).toContain('SCH_D');
  });

  it('returns espp_sec423_<year> rule fact card matching ruleset.espp', () => {
    for (const year of [2025, 2026] as const) {
      const ruleset = getRuleset(year);
      const cards = getRuleFacts({ topic: 'espp' }, year);
      expect(cards).toHaveLength(1);
      expect(cards[0]?.factId).toBe(`espp_sec423_${year}`);
      expect(cards[0]?.parameters.qualifyingGrantHoldingYears).toBe(
        ruleset.espp.qualifyingGrantHoldingYears.value
      );
      expect(cards[0]?.parameters.qualifyingTransferHoldingYears).toBe(
        ruleset.espp.qualifyingTransferHoldingYears.value
      );
      expect(cards[0]?.parameters.maxStatutoryDiscountBps).toBe(
        ruleset.espp.maxStatutoryDiscountBps.value
      );
    }
  });
});
