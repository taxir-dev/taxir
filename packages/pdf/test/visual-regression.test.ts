import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  cents,
  depRef,
  employerRef,
  esppRef,
  lotRef,
  payerRef,
  rentalRef,
  w2Ref,
  type TaxIRReturnInput,
} from '@taxir/core';
import { calculateReturn, toForm1040Tier0PdfInput } from '@taxir/calc';
import {
  type Form1040FilingStatus,
  renderForm1040Pdf,
  renderScheduleEStatementPdf,
  renderTier1SupportingStatementsPdf,
} from '../src/index.js';
import {
  comparePngBuffers,
  computeDarkPixelRatioInPdfRect,
  getPdftoppmVersion,
  isPdftoppmAvailable,
  rasterizePdfToPngs,
} from './visual/pdftoppm-helper.js';

const REQUIRE_VISUAL =
  process.env.TAXIR_REQUIRE_PDF_VISUAL === '1' ||
  process.env.TAXIR_REQUIRE_PDF_VISUAL?.toLowerCase() === 'true';
const UPDATE_GOLDENS = process.env.UPDATE_PDF_GOLDENS === '1';
const HAS_PDFTOPPM = isPdftoppmAvailable();
const GOLDEN_DIFF_THRESHOLD = 0.0005; // < 0.05% per docs/wire-and-pdf-spec.md
const GOLDEN_MAX_HIGH_CONTRAST_PIXELS = 20; // catches single checkbox flip (56 px) & +$1 digit edit (104 px)
const RENDER_DPI = 150;

const GOLDENS_2025_DIR = fileURLToPath(new URL('./visual/goldens/2025/', import.meta.url));

const FILING_STATUS_RECTS_PT: Readonly<
  Record<Form1040FilingStatus, readonly [number, number, number, number]>
> = {
  SINGLE: [97.599, 578, 8, 8],
  MFJ: [97.599, 566.001, 8, 8],
  MFS: [97.599, 554.002, 8, 8],
  HOH: [349.599, 578, 8, 8],
  QSS: [349.599, 566.001, 8, 8],
};

function makeW2(params: {
  id: string;
  emp: string;
  owner?: 'TAXPAYER' | 'SPOUSE';
  wagesDollars: number;
  fedWithheldDollars: number;
}) {
  const wagesCents = params.wagesDollars * 100;
  const ssWagesCents = Math.min(wagesCents, 17_610_000);
  const ssTaxCents = Math.round(ssWagesCents * 0.062);
  const medTaxCents = Math.round(wagesCents * 0.0145);
  return {
    w2_ref: w2Ref(params.id),
    employer_ref: employerRef(params.emp),
    owner: params.owner ?? ('TAXPAYER' as const),
    box1WagesCents: cents(wagesCents),
    box2FedTaxWithheldCents: cents(params.fedWithheldDollars * 100),
    box3SsWagesCents: cents(ssWagesCents),
    box4SsTaxWithheldCents: cents(ssTaxCents),
    box5MedicareWagesCents: cents(wagesCents),
    box6MedicareTaxWithheldCents: cents(medTaxCents),
  };
}

function buildSingle2025Input(): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear: 2025,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
    },
    income: {
      w2: [
        makeW2({
          id: 'w2_single_1',
          emp: 'emp_acme',
          wagesDollars: 95_000,
          fedWithheldDollars: 14_000,
        }),
      ],
      interest1099: [
        {
          payer_ref: payerRef('payer_bank_1'),
          owner: 'TAXPAYER',
          box1InterestIncomeCents: cents(120_000),
        },
      ],
      dividends1099: [
        {
          payer_ref: payerRef('payer_broker_1'),
          owner: 'TAXPAYER',
          box1aOrdinaryDividendsCents: cents(250_000),
          box1bQualifiedDividendsCents: cents(180_000),
        },
      ],
    },
  });
}

function buildMfjItemizedDependents2025Input(): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear: 2025,
    header: {
      filingStatus: 'MFJ',
      taxpayerAgeBand: '65_or_older',
      spouseAgeBand: '24_to_54',
    },
    dependents: [
      {
        dep_ref: depRef('dep_child_1'),
        relationshipCd: 'CHILD',
        ageTierTaxYearEnd: 'under_17',
        monthsLivedInHome: 12,
        usCitizenOrResidentInd: true,
        hasValidWorkSsnInd: true,
      },
      {
        dep_ref: depRef('dep_child_2'),
        relationshipCd: 'CHILD',
        ageTierTaxYearEnd: 'under_17',
        monthsLivedInHome: 12,
        usCitizenOrResidentInd: true,
        hasValidWorkSsnInd: true,
      },
    ],
    income: {
      w2: [
        makeW2({
          id: 'w2_mfj_tp',
          emp: 'emp_tp',
          owner: 'TAXPAYER',
          wagesDollars: 110_000,
          fedWithheldDollars: 12_000,
        }),
        makeW2({
          id: 'w2_mfj_sp',
          emp: 'emp_sp',
          owner: 'SPOUSE',
          wagesDollars: 55_000,
          fedWithheldDollars: 5_000,
        }),
      ],
      interest1099: [
        {
          payer_ref: payerRef('payer_bank_mfj'),
          owner: 'TAXPAYER',
          box1InterestIncomeCents: cents(200_000),
        },
      ],
    },
    deductions: {
      method: 'ITEMIZED',
      itemized: {
        stateAndLocalIncomeOrSalesTaxCents: cents(1_800_000),
        stateAndLocalRealEstateTaxCents: cents(1_400_000),
        mortgageInterestLine8aCents: cents(1_450_000),
        charitableCashCurrentYearCents: cents(350_000),
      },
    },
  });
}

function buildHoh2025Input(): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear: 2025,
    header: {
      filingStatus: 'HOH',
      taxpayerAgeBand: '24_to_54',
    },
    dependents: [
      {
        dep_ref: depRef('dep_hoh_1'),
        relationshipCd: 'CHILD',
        ageTierTaxYearEnd: 'under_17',
        monthsLivedInHome: 12,
        usCitizenOrResidentInd: true,
        hasValidWorkSsnInd: true,
      },
    ],
    income: {
      w2: [
        makeW2({
          id: 'w2_hoh_1',
          emp: 'emp_hoh',
          wagesDollars: 88_000,
          fedWithheldDollars: 7_500,
        }),
      ],
      capitalAssets: {
        lots: [
          {
            lot_ref: lotRef('lot_st_loss_1'),
            owner: 'TAXPAYER',
            boxCategory: 'A',
            term: 'SHORT_TERM',
            dateAcquired: '2025-03-10',
            dateSold: '2025-11-15',
            proceedsCents: cents(1_000_000),
            costBasisCents: cents(1_500_000),
          },
        ],
      },
    },
  });
}

function buildEspp2025Input(): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear: 2025,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
    },
    income: {
      w2: [
        makeW2({
          id: 'w2_espp_1',
          emp: 'emp_acme',
          wagesDollars: 150_000,
          fedWithheldDollars: 26_000,
        }),
      ],
      esppDispositions: [
        {
          espp_ref: esppRef('espp_2025_q1'),
          employer_ref: employerRef('emp_acme'),
          payer_ref: payerRef('payer_broker_espp'),
          owner: 'TAXPAYER',
          securitySymbolOrDesc: 'ACME',
          dateOptionGranted: '2023-01-01',
          dateOptionExercised: '2024-06-30',
          dateSold: '2025-07-15',
          grantDateFmvPerShareCents: cents(10_000),
          exerciseDateFmvPerShareCents: cents(12_000),
          exercisePricePerShareCents: cents(8_500),
          sharesSoldMicros: 100_000_000,
          proceedsCents: cents(1_500_000),
          basisReportedToIrsInd: false,
          ordinaryIncomeIncludedInW2Box1Ind: false,
        },
        {
          espp_ref: esppRef('espp_2025_d2'),
          employer_ref: employerRef('emp_acme'),
          payer_ref: payerRef('payer_broker_espp'),
          owner: 'TAXPAYER',
          securitySymbolOrDesc: 'ACME',
          dateOptionGranted: '2024-07-01',
          dateOptionExercised: '2025-01-02',
          dateSold: '2025-10-20',
          grantDateFmvPerShareCents: cents(12_000),
          exerciseDateFmvPerShareCents: cents(14_000),
          exercisePricePerShareCents: cents(10_200),
          sharesSoldMicros: 50_000_000,
          proceedsCents: cents(750_000),
          basisReportedToIrsInd: true,
          ordinaryIncomeIncludedInW2Box1Ind: true,
        },
      ],
    },
  });
}

function buildScheduleEOverflow2025Input(): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear: 2025,
    header: {
      filingStatus: 'MFJ',
      taxpayerAgeBand: '24_to_54',
      spouseAgeBand: '24_to_54',
    },
    income: {
      w2: [
        makeW2({
          id: 'w2_sche_1',
          emp: 'emp_sche',
          owner: 'TAXPAYER',
          wagesDollars: 180_000,
          fedWithheldDollars: 28_000,
        }),
      ],
      scheduleERentals: [
        {
          rental_ref: rentalRef('prop_01_sfh'),
          owner: 'TAXPAYER',
          propertyType: 'SINGLE_FAMILY',
          fairRentalDays: 365,
          personalUseDays: 0,
          rentsReceivedCents: cents(2_400_000),
          taxesCents: cents(320_000),
          repairsCents: cents(180_000),
          priorYearContinuingDepreciationCents: cents(450_000),
        },
        {
          rental_ref: rentalRef('prop_02_condo'),
          owner: 'SPOUSE',
          propertyType: 'SINGLE_FAMILY',
          fairRentalDays: 365,
          personalUseDays: 0,
          rentsReceivedCents: cents(2_100_000),
          taxesCents: cents(280_000),
          repairsCents: cents(140_000),
          priorYearContinuingDepreciationCents: cents(380_000),
        },
        {
          rental_ref: rentalRef('prop_03_townhome'),
          owner: 'TAXPAYER',
          propertyType: 'SINGLE_FAMILY',
          fairRentalDays: 365,
          personalUseDays: 0,
          rentsReceivedCents: cents(2_700_000),
          taxesCents: cents(350_000),
          repairsCents: cents(210_000),
          priorYearContinuingDepreciationCents: cents(500_000),
        },
        {
          rental_ref: rentalRef('prop_04_duplex'),
          owner: 'TAXPAYER',
          propertyType: 'MULTI_FAMILY',
          fairRentalDays: 365,
          personalUseDays: 0,
          rentsReceivedCents: cents(4_200_000),
          taxesCents: cents(520_000),
          repairsCents: cents(340_000),
          priorYearContinuingDepreciationCents: cents(760_000),
        },
        {
          rental_ref: rentalRef('prop_05_cabin'),
          owner: 'SPOUSE',
          propertyType: 'VACATION_SHORT_TERM',
          fairRentalDays: 120,
          personalUseDays: 20,
          rentsReceivedCents: cents(1_800_000),
          taxesCents: cents(420_000),
          mortgageInterestPaidBanksCents: cents(950_000),
          repairsCents: cents(380_000),
          utilitiesCents: cents(260_000),
          priorYearContinuingDepreciationCents: cents(400_000),
        },
      ],
    },
  });
}

function buildForm1040PdfInputFromReturn(returnInput: TaxIRReturnInput) {
  const computed = calculateReturn(returnInput);
  return {
    ...toForm1040Tier0PdfInput(computed, returnInput.header),
    usMainHomeMoreThanHalfYear: true,
    digitalAssets: 'no' as const,
  };
}

interface VisualGoldenScenario {
  readonly id: string;
  readonly expectedPageCount: number;
  readonly expectedActiveFilingStatus?: Form1040FilingStatus;
  readonly render: () => Promise<Uint8Array>;
}

const TY2025_GOLDEN_SCENARIOS: readonly VisualGoldenScenario[] = [
  {
    id: 'f1040-2025-single-draft',
    expectedPageCount: 2,
    expectedActiveFilingStatus: 'SINGLE',
    render: async () =>
      (
        await renderForm1040Pdf(buildForm1040PdfInputFromReturn(buildSingle2025Input()), {
          mode: 'draft_watermarked',
        })
      ).primaryPdfBytes,
  },
  {
    id: 'f1040-2025-single-clean',
    expectedPageCount: 2,
    expectedActiveFilingStatus: 'SINGLE',
    render: async () =>
      (
        await renderForm1040Pdf(buildForm1040PdfInputFromReturn(buildSingle2025Input()), {
          mode: 'clean_flattened',
        })
      ).primaryPdfBytes,
  },
  {
    id: 'f1040-2025-mfj-itemized-dependents-clean',
    expectedPageCount: 2,
    expectedActiveFilingStatus: 'MFJ',
    render: async () =>
      (
        await renderForm1040Pdf(
          buildForm1040PdfInputFromReturn(buildMfjItemizedDependents2025Input()),
          { mode: 'clean_flattened' },
        )
      ).primaryPdfBytes,
  },
  {
    id: 'f1040-2025-hoh-clean',
    expectedPageCount: 2,
    expectedActiveFilingStatus: 'HOH',
    render: async () =>
      (
        await renderForm1040Pdf(buildForm1040PdfInputFromReturn(buildHoh2025Input()), {
          mode: 'clean_flattened',
        })
      ).primaryPdfBytes,
  },
  {
    id: 'espp-2025-reconciliation-statement',
    expectedPageCount: 3,
    render: async () =>
      (
        await renderTier1SupportingStatementsPdf(
          { taxYear: 2025, returnInput: buildEspp2025Input() },
          { mode: 'clean_flattened' },
        )
      ).pdfBytes,
  },
  {
    id: 'sch-e-2025-overflow-statement',
    expectedPageCount: 1,
    render: async () =>
      (
        await renderScheduleEStatementPdf(
          { taxYear: 2025, returnInput: buildScheduleEOverflow2025Input() },
          { mode: 'clean_flattened' },
        )
      ).pdfBytes,
  },
];

function goldenPathFor(scenarioId: string, pageNum: number): string {
  return join(GOLDENS_2025_DIR, `${scenarioId}.page-${pageNum}.png`);
}

function assertFilingStatusCheckboxInk(
  page1Png: Uint8Array,
  expectedActive: Form1040FilingStatus,
  label: string,
): void {
  const statuses: readonly Form1040FilingStatus[] = ['SINGLE', 'MFJ', 'MFS', 'HOH', 'QSS'];
  for (const status of statuses) {
    const ratio = computeDarkPixelRatioInPdfRect(page1Png, FILING_STATUS_RECTS_PT[status], {
      dpi: RENDER_DPI,
    });
    if (status === expectedActive) {
      expect(
        ratio,
        `${label}: expected active ${status} checkbox interior ink > 0.10 (got ${ratio.toFixed(4)})`,
      ).toBeGreaterThan(0.1);
    } else {
      expect(
        ratio,
        `${label}: expected inactive ${status} checkbox interior ink < 0.01 (got ${ratio.toFixed(4)})`,
      ).toBeLessThan(0.01);
    }
  }
}

describe('TY 2025 pdftoppm visual regression suite', () => {
  it('probes pdftoppm availability cleanly and enforces TAXIR_REQUIRE_PDF_VISUAL=1 strictly', () => {
    expect(typeof HAS_PDFTOPPM).toBe('boolean');
    if (HAS_PDFTOPPM) {
      expect(getPdftoppmVersion()).toBeTruthy();
    }
    if (REQUIRE_VISUAL) {
      expect(
        HAS_PDFTOPPM,
        'TAXIR_REQUIRE_PDF_VISUAL=1 requires poppler-utils (pdftoppm) on PATH',
      ).toBe(true);
    }
  });

  describe.runIf(HAS_PDFTOPPM)('committed TY 2025 golden PNG parity (150 DPI)', () => {
    for (const scenario of TY2025_GOLDEN_SCENARIOS) {
      it(`matches committed TY 2025 golden PNGs for ${scenario.id} (${scenario.expectedPageCount} page(s))`, async () => {
        const pdfBytes = await scenario.render();
        const actualPngs = await rasterizePdfToPngs(pdfBytes, { dpi: RENDER_DPI });
        expect(actualPngs).toHaveLength(scenario.expectedPageCount);

        if (scenario.expectedActiveFilingStatus !== undefined) {
          assertFilingStatusCheckboxInk(
            actualPngs[0]!,
            scenario.expectedActiveFilingStatus,
            `live:${scenario.id}`,
          );
        }

        for (let pageIdx = 0; pageIdx < actualPngs.length; pageIdx += 1) {
          const pageNum = pageIdx + 1;
          const gPath = goldenPathFor(scenario.id, pageNum);

          if (UPDATE_GOLDENS) {
            await mkdir(dirname(gPath), { recursive: true });
            await writeFile(gPath, actualPngs[pageIdx]!);
            continue;
          }

          expect(
            existsSync(gPath),
            `Missing committed golden PNG "${gPath}". Regenerate via: UPDATE_PDF_GOLDENS=1 pnpm --filter @taxir/pdf exec vitest run test/visual-regression.test.ts`,
          ).toBe(true);

          const goldenPng = new Uint8Array(await readFile(gPath));
          const report = comparePngBuffers(actualPngs[pageIdx]!, goldenPng);

          expect(
            report.dimensionMismatch,
            `${scenario.id} page ${pageNum}: dimension mismatch actual=${report.actualWidth}x${report.actualHeight} vs golden=${report.expectedWidth}x${report.expectedHeight}`,
          ).toBe(false);
          expect(
            report.diffRatio,
            `${scenario.id} page ${pageNum}: pixel diff ratio ${report.diffRatio.toFixed(6)} (${report.diffPixels}/${report.totalPixels} px, maxDelta=${report.maxChannelDelta}) exceeded threshold ${GOLDEN_DIFF_THRESHOLD}`,
          ).toBeLessThan(GOLDEN_DIFF_THRESHOLD);
          expect(
            report.highContrastDiffPixels,
            `${scenario.id} page ${pageNum}: high-contrast diff pixels (${report.highContrastDiffPixels}) exceeded ${GOLDEN_MAX_HIGH_CONTRAST_PIXELS} (maxDelta=${report.maxChannelDelta})`,
          ).toBeLessThanOrEqual(GOLDEN_MAX_HIGH_CONTRAST_PIXELS);

          if (pageIdx === 0 && scenario.expectedActiveFilingStatus !== undefined) {
            assertFilingStatusCheckboxInk(
              goldenPng,
              scenario.expectedActiveFilingStatus,
              `golden:${scenario.id}`,
            );
          }
        }
      });
    }
  });

  describe.runIf(HAS_PDFTOPPM)('all-5 filing-status pixel-level checkbox verification', () => {
    it('renders visible dark checkmark ink strictly inside the selected filing-status box for all 5 statuses', async () => {
      const baseInput = buildForm1040PdfInputFromReturn(buildSingle2025Input());
      const statuses: readonly Form1040FilingStatus[] = ['SINGLE', 'MFJ', 'MFS', 'HOH', 'QSS'];

      for (const status of statuses) {
        const rendered = await renderForm1040Pdf(
          { ...baseInput, filingStatus: status },
          { mode: 'clean_flattened' },
        );
        const [page1Png] = await rasterizePdfToPngs(rendered.primaryPdfBytes, {
          dpi: RENDER_DPI,
          firstPage: 1,
          lastPage: 1,
        });
        expect(page1Png).toBeDefined();
        assertFilingStatusCheckboxInk(page1Png!, status, `filing-status-sweep:${status}`);
      }
    });
  });

  describe.runIf(HAS_PDFTOPPM)('determinism & mutation sensitivity', () => {
    it('renders pixel-identical repeated outputs and detects watermark, filing-status, and dollar mutations', async () => {
      const singlePdfInput = buildForm1040PdfInputFromReturn(buildSingle2025Input());

      const [draftA, draftB, cleanSingle, cleanHoh, cleanMutatedWages, cleanOneDollar] =
        await Promise.all([
          renderForm1040Pdf(singlePdfInput, { mode: 'draft_watermarked' }),
          renderForm1040Pdf(singlePdfInput, { mode: 'draft_watermarked' }),
          renderForm1040Pdf(singlePdfInput, { mode: 'clean_flattened' }),
          renderForm1040Pdf({ ...singlePdfInput, filingStatus: 'HOH' }, { mode: 'clean_flattened' }),
          renderForm1040Pdf(
            {
              ...singlePdfInput,
              line1aWages: (singlePdfInput.line1aWages ?? 0) + 1_000,
              line1zTotalWages: (singlePdfInput.line1zTotalWages ?? 0) + 1_000,
              line16Tax: (singlePdfInput.line16Tax ?? 0) + 220,
            },
            { mode: 'clean_flattened' },
          ),
          renderForm1040Pdf(
            {
              ...singlePdfInput,
              line1aWages: (singlePdfInput.line1aWages ?? 0) + 1,
            },
            { mode: 'clean_flattened' },
          ),
        ]);

      const [pngsDraftA, pngsDraftB, pngsClean, pngsHohP1, pngsMutated, pngsOneDollarP1] =
        await Promise.all([
          rasterizePdfToPngs(draftA.primaryPdfBytes, { dpi: RENDER_DPI }),
          rasterizePdfToPngs(draftB.primaryPdfBytes, { dpi: RENDER_DPI }),
          rasterizePdfToPngs(cleanSingle.primaryPdfBytes, { dpi: RENDER_DPI }),
          rasterizePdfToPngs(cleanHoh.primaryPdfBytes, {
            dpi: RENDER_DPI,
            firstPage: 1,
            lastPage: 1,
          }),
          rasterizePdfToPngs(cleanMutatedWages.primaryPdfBytes, { dpi: RENDER_DPI }),
          rasterizePdfToPngs(cleanOneDollar.primaryPdfBytes, {
            dpi: RENDER_DPI,
            firstPage: 1,
            lastPage: 1,
          }),
        ]);

      expect(pngsDraftA).toHaveLength(2);
      expect(pngsDraftB).toHaveLength(2);
      expect(pngsClean).toHaveLength(2);
      expect(pngsHohP1).toHaveLength(1);
      expect(pngsMutated).toHaveLength(2);
      expect(pngsOneDollarP1).toHaveLength(1);

      for (let i = 0; i < 2; i += 1) {
        // 1. Strict pixel determinism across repeated runs
        const same = comparePngBuffers(pngsDraftA[i]!, pngsDraftB[i]!);
        expect(same.diffPixels).toBe(0);
        expect(same.diffRatio).toBe(0);
        expect(same.highContrastDiffPixels).toBe(0);

        // 2. Draft watermark visibly alters both pages
        const draftVsClean = comparePngBuffers(pngsDraftA[i]!, pngsClean[i]!);
        expect(draftVsClean.diffRatio).toBeGreaterThan(0.001);

        // 3. Dollar mutation visibly alters both pages (Page 1 wages, Page 2 tax)
        const dollarDiff = comparePngBuffers(pngsClean[i]!, pngsMutated[i]!);
        expect(dollarDiff.diffPixels).toBeGreaterThan(0);
        expect(dollarDiff.highContrastDiffPixels).toBeGreaterThan(GOLDEN_MAX_HIGH_CONTRAST_PIXELS);
      }

      // 4. Single filing-status checkbox flip (SINGLE vs HOH) MUST exceed golden high-contrast gate
      const statusDiff = comparePngBuffers(pngsClean[0]!, pngsHohP1[0]!);
      expect(statusDiff.highContrastDiffPixels).toBeGreaterThan(GOLDEN_MAX_HIGH_CONTRAST_PIXELS);

      // 5. Minimal +$1 Line 1a digit edit MUST exceed golden high-contrast gate
      const oneDollarDiff = comparePngBuffers(pngsClean[0]!, pngsOneDollarP1[0]!);
      expect(oneDollarDiff.highContrastDiffPixels).toBeGreaterThan(
        GOLDEN_MAX_HIGH_CONTRAST_PIXELS,
      );
    });
  });
});
