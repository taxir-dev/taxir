import { describe, expect, it } from 'vitest';
import { renderForm1040Pdf } from '../src/index.js';
import {
  computePngPixelDiffRatio,
  isPdftoppmAvailable,
  rasterizePdfToPngs,
} from './visual/pdftoppm-helper.js';

const hasPdftoppm = isPdftoppmAvailable();

describe('pdftoppm visual regression harness', () => {
  it('probes pdftoppm availability cleanly without throwing', () => {
    expect(typeof hasPdftoppm).toBe('boolean');
  });

  describe.runIf(hasPdftoppm)('rasterization & deterministic pixel parity', () => {
    it('renders identical deterministic PNGs across repeated runs and differs between draft vs clean mode', async () => {
      const input = {
        filingStatus: 'SINGLE' as const,
        line1aWages: 85432,
        line1zTotalWages: 85432,
        line9TotalIncome: 85432,
        line11aAdjustedGrossIncome: 85432,
        line12eDeductions: 16100,
        line15TaxableIncome: 69332,
        line16Tax: 10150,
        line24TotalTax: 10150,
        line25aWithheldW2: 11000,
        line25dTotalWithheld: 11000,
        line33TotalPayments: 11000,
        line34Overpaid: 850,
        line35aRefunded: 850,
      };

      const draftA = await renderForm1040Pdf(input, { mode: 'draft_watermarked' });
      const draftB = await renderForm1040Pdf(input, { mode: 'draft_watermarked' });
      const clean = await renderForm1040Pdf(input, { mode: 'clean_flattened' });

      const [pngsA, pngsB, pngsClean] = await Promise.all([
        rasterizePdfToPngs(draftA.primaryPdfBytes, { dpi: 150 }),
        rasterizePdfToPngs(draftB.primaryPdfBytes, { dpi: 150 }),
        rasterizePdfToPngs(clean.primaryPdfBytes, { dpi: 150 }),
      ]);

      expect(pngsA).toHaveLength(2);
      expect(pngsB).toHaveLength(2);
      expect(pngsClean).toHaveLength(2);

      for (let i = 0; i < 2; i += 1) {
        const diffSame = computePngPixelDiffRatio(pngsA[i]!, pngsB[i]!);
        expect(diffSame).toBeLessThan(0.0005);

        const diffMode = computePngPixelDiffRatio(pngsA[i]!, pngsClean[i]!);
        expect(diffMode).toBeGreaterThan(0.001);
      }
    });
  });
});
