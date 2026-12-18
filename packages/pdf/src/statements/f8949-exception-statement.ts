import {
  FORM_8949_BOX_CATEGORIES,
  TAX_YEAR,
  centsFromBigInt,
  compareUtf16CodeUnits,
  roundCentsToDollars,
  type CapitalAssetLot,
  type Form8949BoxCategory,
} from '@taxir/core';
import { PDFDocument } from 'pdf-lib';
import {
  type OverflowTableSpec,
  renderOverflowStatements,
} from '../render/assembler.js';
import type { PdfRenderMode } from '../render/slot-overlay.js';
import { formatWholeDollars } from '../render/xfa-safe.js';

/** Canonical IRS electronic attachment filename for Form 8949 Exception 2 statements. */
export const FORM_8949_EXCEPTION_STATEMENT_FILENAME =
  'Form8949ExceptionReportingStatement.pdf' as const;

export interface Form8949ExceptionStatementOptions {
  readonly taxYear?: number;
  readonly mode?: PdfRenderMode;
  readonly watermarkText?: string;
  /**
   * When `true`, omits clean covered Box A/D lots that qualify for Form 8949 Exception 1
   * direct Schedule D reporting. Defaults to `false` so all supplied lots are rendered.
   */
  readonly excludeException1CleanLots?: boolean;
}

export interface RenderedForm8949ExceptionStatement {
  readonly fileName: typeof FORM_8949_EXCEPTION_STATEMENT_FILENAME;
  readonly pdfBytes: Uint8Array;
  readonly pageCount: number;
  readonly lotCount: number;
  readonly boxCounts: Readonly<Partial<Record<Form8949BoxCategory, number>>>;
  readonly specs: readonly OverflowTableSpec[];
  readonly mode: PdfRenderMode;
}

const BOX_SUBTITLES: Readonly<Record<Form8949BoxCategory, string>> = {
  A: 'Part I — Short-Term Transactions (Box A — Basis Reported to IRS)',
  B: 'Part I — Short-Term Transactions (Box B — Basis Not Reported to IRS)',
  C: 'Part I — Short-Term Transactions (Box C — Form 1099-B Not Received)',
  D: 'Part II — Long-Term Transactions (Box D — Basis Reported to IRS)',
  E: 'Part II — Long-Term Transactions (Box E — Basis Not Reported to IRS)',
  F: 'Part II — Long-Term Transactions (Box F — Form 1099-B Not Received)',
};

function isException1CleanLot(lot: CapitalAssetLot): boolean {
  return (
    (lot.boxCategory === 'A' || lot.boxCategory === 'D') &&
    lot.adjustmentCodes.length === 0 &&
    lot.adjustmentAmtCents === 0
  );
}

function formatLotDescription(lot: CapitalAssetLot): string {
  const base = lot.securitySymbolOrDesc ?? lot.assetClass.toUpperCase();
  return `${base} [${lot.lot_ref}]`;
}

function formatDateAcquired(lot: CapitalAssetLot): string {
  if (lot.isVariousAcquiredDtInd) {
    return 'VARIOUS';
  }
  return lot.dateAcquired ?? 'VARIOUS';
}

/**
 * Builds Box `A`–`F` grouped `OverflowTableSpec` definitions for Form 8949 Exception 2
 * supporting statement rendering (`Form8949ExceptionReportingStatement.pdf`).
 * Exact cents are summed per box before IRS `HALF_UP` whole-dollar rounding.
 */
export function buildForm8949ExceptionStatementSpecs(
  lots: readonly CapitalAssetLot[],
  options: Pick<Form8949ExceptionStatementOptions, 'taxYear' | 'excludeException1CleanLots'> = {}
): {
  readonly specs: readonly OverflowTableSpec[];
  readonly lotCount: number;
  readonly boxCounts: Readonly<Partial<Record<Form8949BoxCategory, number>>>;
} {
  const taxYear = options.taxYear ?? TAX_YEAR;
  const filteredLots = options.excludeException1CleanLots
    ? lots.filter((lot) => !isException1CleanLot(lot))
    : [...lots];

  const sortedLots = [...filteredLots].sort((a, b) =>
    compareUtf16CodeUnits(a.lot_ref, b.lot_ref)
  );

  const grouped = new Map<Form8949BoxCategory, CapitalAssetLot[]>();
  for (const lot of sortedLots) {
    const existing = grouped.get(lot.boxCategory);
    if (existing === undefined) {
      grouped.set(lot.boxCategory, [lot]);
    } else {
      existing.push(lot);
    }
  }

  const specs: OverflowTableSpec[] = [];
  const boxCounts: Partial<Record<Form8949BoxCategory, number>> = {};

  for (const boxCategory of FORM_8949_BOX_CATEGORIES) {
    const groupLots = grouped.get(boxCategory);
    if (groupLots === undefined || groupLots.length === 0) {
      continue;
    }

    boxCounts[boxCategory] = groupLots.length;

    let proceedsSum = 0n;
    let costBasisSum = 0n;
    let adjustmentSum = 0n;

    const rows: string[][] = groupLots.map((lot) => {
      const gainOrLossCents = centsFromBigInt(
        BigInt(lot.proceedsCents) - BigInt(lot.costBasisCents) + BigInt(lot.adjustmentAmtCents)
      );
      proceedsSum += BigInt(lot.proceedsCents);
      costBasisSum += BigInt(lot.costBasisCents);
      adjustmentSum += BigInt(lot.adjustmentAmtCents);

      const proceedsDollars = roundCentsToDollars(lot.proceedsCents);
      const costBasisDollars = roundCentsToDollars(lot.costBasisCents);
      const adjustmentDollars = roundCentsToDollars(lot.adjustmentAmtCents);
      const gainOrLossDollars = roundCentsToDollars(gainOrLossCents);

      return [
        formatLotDescription(lot),
        formatDateAcquired(lot),
        lot.dateSold,
        formatWholeDollars(proceedsDollars),
        formatWholeDollars(costBasisDollars),
        lot.adjustmentCodes.join(','),
        adjustmentDollars === 0 ? '' : formatWholeDollars(adjustmentDollars),
        formatWholeDollars(gainOrLossDollars),
      ];
    });

    const totalGainOrLossSum = proceedsSum - costBasisSum + adjustmentSum;
    const totalProceedsDollars = roundCentsToDollars(centsFromBigInt(proceedsSum));
    const totalBasisDollars = roundCentsToDollars(centsFromBigInt(costBasisSum));
    const totalAdjDollars = roundCentsToDollars(centsFromBigInt(adjustmentSum));
    const totalGainDollars = roundCentsToDollars(centsFromBigInt(totalGainOrLossSum));

    specs.push({
      formTitle: 'Form 8949',
      taxYear,
      subtitle: BOX_SUBTITLES[boxCategory],
      columns: [
        { header: '(a) Description / Lot Ref', widthRatio: 0.28, align: 'left' },
        { header: '(b) Acquired', widthRatio: 0.12, align: 'center' },
        { header: '(c) Sold', widthRatio: 0.12, align: 'center' },
        { header: '(d) Proceeds', widthRatio: 0.12, align: 'right' },
        { header: '(e) Cost basis', widthRatio: 0.12, align: 'right' },
        { header: '(f) Code', widthRatio: 0.06, align: 'center' },
        { header: '(g) Adj.', widthRatio: 0.07, align: 'right' },
        { header: '(h) Gain/(loss)', widthRatio: 0.11, align: 'right' },
      ],
      rows,
      totalsRow: [
        `Box ${boxCategory} Totals (${groupLots.length} lots)`,
        '',
        '',
        formatWholeDollars(totalProceedsDollars),
        formatWholeDollars(totalBasisDollars),
        'M',
        totalAdjDollars === 0 ? '0' : formatWholeDollars(totalAdjDollars),
        formatWholeDollars(totalGainDollars),
      ],
      footnotes: [
        `IRS Form 8949 Exception 2 Summary Statement: Box ${boxCategory} (${groupLots.length} lot(s)) summarized on Form 8949 with adjustment code M.`,
        'Zero-PII transaction ledger: entries identify non-PII symbols, asset classes, and opaque lot_ref tokens only.',
      ],
    });
  }

  return {
    specs,
    lotCount: sortedLots.length,
    boxCounts,
  };
}

/**
 * Generates the paginated, zero-PII vector PDF ledger for Form 8949 Exception 2
 * (`Form8949ExceptionReportingStatement.pdf`) using `renderOverflowStatements`.
 */
export async function renderForm8949ExceptionStatementPdf(
  lots: readonly CapitalAssetLot[],
  options: Form8949ExceptionStatementOptions = {}
): Promise<RenderedForm8949ExceptionStatement> {
  const mode: PdfRenderMode = options.mode ?? 'draft_watermarked';
  const { specs, lotCount, boxCounts } = buildForm8949ExceptionStatementSpecs(lots, options);

  const pdfBytes = await renderOverflowStatements(specs, {
    mode,
    watermarkText: options.watermarkText,
  });
  const doc = await PDFDocument.load(pdfBytes);

  return {
    fileName: FORM_8949_EXCEPTION_STATEMENT_FILENAME,
    pdfBytes,
    pageCount: doc.getPageCount(),
    lotCount,
    boxCounts,
    specs,
    mode,
  };
}
