import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  cents,
  lotRef,
  payerRef,
  type AuthorityManifest,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import {
  CAPITAL_ASSETS_LINT_CODES,
  evaluateCapitalAssetsLint,
} from '../src/rules/capital-assets.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function makeReturn(overrides: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear: 2026,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      ...overrides.header,
    },
    income: {
      w2: [],
      interest1099: [],
      dividends1099: [],
      ...overrides.income,
    },
    ...overrides,
  });
}

describe('@taxir/lint capital-assets rules', () => {
  it('flags ERR_F8949_BOX_TERM_MISMATCH when Box A-C is LONG_TERM or Box D-F is SHORT_TERM', () => {
    const mismatch = makeReturn({
      income: {
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('bad_st'),
              boxCategory: 'A',
              term: 'LONG_TERM',
              dateSold: '2026-05-01',
              proceedsCents: cents(100_000),
              costBasisCents: cents(80_000),
            },
            {
              lot_ref: lotRef('bad_lt'),
              boxCategory: 'E',
              term: 'SHORT_TERM',
              dateSold: '2026-06-01',
              proceedsCents: cents(200_000),
              costBasisCents: cents(150_000),
            },
          ],
        },
      },
    });

    const findings = evaluateCapitalAssetsLint(mismatch);
    expect(findings.map((f) => f.code)).toEqual([
      'ERR_F8949_BOX_TERM_MISMATCH',
      'ERR_F8949_BOX_TERM_MISMATCH',
    ]);
    expect(findings.every((f) => f.severity === 'ERROR')).toBe(true);
    expect(findings[0]?.pointers).toEqual([
      '/income/capitalAssets/lots/0/boxCategory',
      '/income/capitalAssets/lots/0/term',
    ]);
  });

  it('validates wash-sale code W requires non-negative adjustmentAmtCents', () => {
    const validZero = makeReturn({
      income: {
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('wash_ok'),
              boxCategory: 'A',
              term: 'SHORT_TERM',
              dateSold: '2026-05-01',
              proceedsCents: cents(100_000),
              costBasisCents: cents(120_000),
              adjustmentCodes: ['W'],
              adjustmentAmtCents: cents(20_000),
            },
          ],
        },
      },
    });
    expect(evaluateCapitalAssetsLint(validZero)).toEqual([]);

    const negativeWash = makeReturn({
      income: {
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('wash_neg'),
              boxCategory: 'A',
              term: 'SHORT_TERM',
              dateSold: '2026-05-01',
              proceedsCents: cents(100_000),
              costBasisCents: cents(120_000),
              adjustmentCodes: ['W'],
              adjustmentAmtCents: cents(-5_000),
            },
          ],
        },
      },
    });

    const findings = evaluateCapitalAssetsLint(negativeWash);
    expect(findings.map((f) => f.code)).toEqual(['ERR_F8949_WASH_SALE_NEGATIVE_ADJUSTMENT']);
    expect(findings[0]?.severity).toBe('ERROR');
  });

  it('rejects 25% § 1250 and 28% collectibles buckets on SHORT_TERM lots and advises worksheet on LONG_TERM lots', () => {
    const shortTermBucket = makeReturn({
      income: {
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('st_bucket'),
              boxCategory: 'A',
              term: 'SHORT_TERM',
              assetClass: 'real_estate',
              dateSold: '2026-05-01',
              proceedsCents: cents(500_000),
              costBasisCents: cents(300_000),
              unrecapturedSec1250GainCents: cents(100_000),
              collectibles28PctGainCents: cents(50_000),
            },
          ],
        },
      },
    });
    const stFindings = evaluateCapitalAssetsLint(shortTermBucket);
    expect(stFindings.map((f) => f.code)).toEqual(['ERR_F8949_SPECIAL_RATE_BUCKET_SHORT_TERM']);
    expect(stFindings[0]?.severity).toBe('ERROR');

    const longTermBucket = makeReturn({
      income: {
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lt_bucket'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'collectible',
              dateSold: '2026-05-01',
              proceedsCents: cents(500_000),
              costBasisCents: cents(300_000),
              collectibles28PctGainCents: cents(200_000),
            },
          ],
        },
        dividends1099: [
          {
            payer_ref: payerRef('p_1'),
            box1aOrdinaryDividendsCents: cents(100_000),
            box2bUnrecapturedSec1250GainCents: cents(50_000),
          },
        ],
      },
    });
    const ltFindings = evaluateCapitalAssetsLint(longTermBucket);
    expect(ltFindings.map((f) => f.code)).toEqual(['INFO_SCH_D_TAX_WORKSHEET_REQUIRED']);
    expect(ltFindings[0]?.severity).toBe('INFO');
  });

  it('emits INFO_F8949_EXCEPTION_2_STATEMENT_REQUIRED only when non-Exception-1 lots > 25 and uses valid manifest sources', () => {
    const makeNonEx1Lots = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        lot_ref: lotRef(`lot_${i + 1}`),
        boxCategory: 'B' as const,
        term: 'SHORT_TERM' as const,
        dateSold: '2026-06-01',
        proceedsCents: cents(100_000),
        costBasisCents: cents(90_000),
      }));

    const at25 = evaluateCapitalAssetsLint(
      makeReturn({ income: { capitalAssets: { lots: makeNonEx1Lots(25) } } })
    );
    expect(at25).toEqual([]);

    const at26Input = makeReturn({
      income: { capitalAssets: { lots: makeNonEx1Lots(26) } },
    });
    const at26 = evaluateCapitalAssetsLint(at26Input);
    expect(at26.map((f) => f.code)).toEqual(['INFO_F8949_EXCEPTION_2_STATEMENT_REQUIRED']);
    expect(at26[0]?.severity).toBe('INFO');
    expect(at26[0]?.pointers).toHaveLength(26);

    const manifest2026 = JSON.parse(
      readFileSync(resolve(REPO_ROOT, 'sources/2026/manifest.json'), 'utf8')
    ) as AuthorityManifest;
    expect(manifest2026.sources[at26[0]!.authorityRef.sourceId]).toBeDefined();
    expect(CAPITAL_ASSETS_LINT_CODES).toContain(at26[0]!.code);
  });
});
