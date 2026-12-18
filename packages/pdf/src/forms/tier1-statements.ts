import {
  TAX_YEAR,
  centsFromBigInt,
  compareUtf16CodeUnits,
  roundCentsToDollars,
  type CapitalAssetLot,
  type Cents,
  type TaxIRReturnInput,
} from '@taxir/core';
import { PDFDocument } from 'pdf-lib';
import {
  type OverflowTableSpec,
  PdfAssembler,
  type RenderedFormPart,
  renderOverflowStatements,
} from '../render/assembler.js';
import type { PdfRenderMode } from '../render/slot-overlay.js';
import { formatWholeDollars } from '../render/xfa-safe.js';
import { buildForm8949ExceptionStatementSpecs } from '../statements/f8949-exception-statement.js';

/** Official IRS Schedule B direct line cap before a continuation statement is required. */
export const SCHEDULE_B_DIRECT_ROW_LIMIT = 14 as const;

/** Official IRS Schedule C Part V direct "Other Expenses" line cap before overflow statement. */
export const SCHEDULE_C_PART_V_DIRECT_ROW_LIMIT = 5 as const;

/** Payer entry for Schedule B Part I / Part II continuation tables (zero PII, anchored by `payer_ref`). */
export interface ScheduleBPayerStatementRow {
  readonly payer_ref: string;
  readonly owner?: string;
  readonly amountCents: Cents;
  readonly secondaryAmountCents?: Cents;
}

/** Single itemized "Other Expense" row for Schedule C Part V continuation tables. */
export interface ScheduleCOtherExpenseLineItem {
  readonly description: string;
  readonly amountCents: Cents;
}

/** Schedule C business Part V overflow input anchored via opaque `biz_ref`. */
export interface ScheduleCPartVStatementInput {
  readonly biz_ref: string;
  readonly principalBusinessActivityCd?: string;
  readonly otherExpenses: readonly ScheduleCOtherExpenseLineItem[];
}

/** Single row for a Schedule A supporting continuation table. */
export interface ScheduleASupportingRow {
  readonly lineRef: string;
  readonly category: string;
  readonly detailRef?: string;
  readonly amountCents: Cents;
}

/** Supporting table section for Schedule A (e.g., Line 5 Taxes, Line 8b Seller-Financed Mortgage, Line 16 Other). */
export interface ScheduleASupportingSectionInput {
  readonly subtitle: string;
  readonly rows: readonly ScheduleASupportingRow[];
  readonly footnotes?: readonly string[];
}

/** Unified Tier 1 supporting continuation statements input. */
export interface Tier1SupportingStatementsInput {
  readonly taxYear?: number;
  readonly returnInput?: TaxIRReturnInput;
  readonly scheduleBInterestPayers?: readonly ScheduleBPayerStatementRow[];
  readonly scheduleBDividendPayers?: readonly ScheduleBPayerStatementRow[];
  readonly scheduleCPartVBusinesses?: readonly ScheduleCPartVStatementInput[];
  readonly scheduleASections?: readonly ScheduleASupportingSectionInput[];
  readonly form8949ExceptionLots?: readonly CapitalAssetLot[];
  readonly primaryParts?: readonly RenderedFormPart[];
  readonly includeUnderLimitStatements?: boolean;
}

export interface Tier1SupportingStatementsOptions {
  readonly mode?: PdfRenderMode;
  readonly watermarkText?: string;
}

export interface RenderedTier1SupportingStatements {
  readonly pdfBytes: Uint8Array;
  readonly pageCount: number;
  readonly statementPageCount: number;
  readonly specs: readonly OverflowTableSpec[];
  readonly includedFormIds: readonly string[];
  readonly mode: PdfRenderMode;
}

/**
 * Builds Schedule B Part I (Interest) and Part II (Dividends) continuation `OverflowTableSpec`s
 * when payer rows exceed `SCHEDULE_B_DIRECT_ROW_LIMIT` (14) or `includeUnderLimit` is true.
 */
export function buildScheduleBOverflowSpecs(params: {
  readonly taxYear?: number;
  readonly interestPayers?: readonly ScheduleBPayerStatementRow[];
  readonly dividendPayers?: readonly ScheduleBPayerStatementRow[];
  readonly includeUnderLimit?: boolean;
}): OverflowTableSpec[] {
  const taxYear = params.taxYear ?? TAX_YEAR;
  const specs: OverflowTableSpec[] = [];

  const interestRows = [...(params.interestPayers ?? [])].sort((a, b) =>
    compareUtf16CodeUnits(a.payer_ref, b.payer_ref)
  );
  if (
    interestRows.length > SCHEDULE_B_DIRECT_ROW_LIMIT ||
    (params.includeUnderLimit && interestRows.length > 0)
  ) {
    let primarySum = 0n;
    let secondarySum = 0n;
    const rows = interestRows.map((row) => {
      primarySum += BigInt(row.amountCents);
      secondarySum += BigInt(row.secondaryAmountCents ?? 0);
      return [
        row.payer_ref,
        row.owner ?? 'TAXPAYER',
        formatWholeDollars(roundCentsToDollars(row.amountCents)),
        formatWholeDollars(roundCentsToDollars(row.secondaryAmountCents ?? (0 as Cents))),
      ];
    });

    specs.push({
      formTitle: 'Schedule B',
      taxYear,
      subtitle: `Part I — Interest Income Continuation (${interestRows.length} Payers)`,
      columns: [
        { header: 'Payer Ref', widthRatio: 0.42, align: 'left' },
        { header: 'Owner', widthRatio: 0.16, align: 'center' },
        { header: 'Taxable Interest', widthRatio: 0.21, align: 'right' },
        { header: 'U.S. Bonds / Treas.', widthRatio: 0.21, align: 'right' },
      ],
      rows,
      totalsRow: [
        `Totals (${interestRows.length} payers)`,
        '',
        formatWholeDollars(roundCentsToDollars(centsFromBigInt(primarySum))),
        formatWholeDollars(roundCentsToDollars(centsFromBigInt(secondarySum))),
      ],
      footnotes: [
        'Schedule B Part I continuation: payer count exceeds the 14-line form capacity. Payers identified via opaque zero-PII payer_ref.',
      ],
    });
  }

  const dividendRows = [...(params.dividendPayers ?? [])].sort((a, b) =>
    compareUtf16CodeUnits(a.payer_ref, b.payer_ref)
  );
  if (
    dividendRows.length > SCHEDULE_B_DIRECT_ROW_LIMIT ||
    (params.includeUnderLimit && dividendRows.length > 0)
  ) {
    let ordinarySum = 0n;
    let qualifiedSum = 0n;
    const rows = dividendRows.map((row) => {
      ordinarySum += BigInt(row.amountCents);
      qualifiedSum += BigInt(row.secondaryAmountCents ?? 0);
      return [
        row.payer_ref,
        row.owner ?? 'TAXPAYER',
        formatWholeDollars(roundCentsToDollars(row.amountCents)),
        formatWholeDollars(roundCentsToDollars(row.secondaryAmountCents ?? (0 as Cents))),
      ];
    });

    specs.push({
      formTitle: 'Schedule B',
      taxYear,
      subtitle: `Part II — Ordinary Dividends Continuation (${dividendRows.length} Payers)`,
      columns: [
        { header: 'Payer Ref', widthRatio: 0.42, align: 'left' },
        { header: 'Owner', widthRatio: 0.16, align: 'center' },
        { header: 'Ordinary Dividends', widthRatio: 0.21, align: 'right' },
        { header: 'Qualified Dividends', widthRatio: 0.21, align: 'right' },
      ],
      rows,
      totalsRow: [
        `Totals (${dividendRows.length} payers)`,
        '',
        formatWholeDollars(roundCentsToDollars(centsFromBigInt(ordinarySum))),
        formatWholeDollars(roundCentsToDollars(centsFromBigInt(qualifiedSum))),
      ],
      footnotes: [
        'Schedule B Part II continuation: payer count exceeds the 14-line form capacity. Payers identified via opaque zero-PII payer_ref.',
      ],
    });
  }

  return specs;
}

/**
 * Builds Schedule C Part V ("Other Expenses") continuation `OverflowTableSpec`s when
 * itemized expenses exceed `SCHEDULE_C_PART_V_DIRECT_ROW_LIMIT` (5) or `includeUnderLimit` is true.
 */
export function buildScheduleCPartVOverflowSpecs(params: {
  readonly taxYear?: number;
  readonly businesses?: readonly ScheduleCPartVStatementInput[];
  readonly includeUnderLimit?: boolean;
}): OverflowTableSpec[] {
  const taxYear = params.taxYear ?? TAX_YEAR;
  const specs: OverflowTableSpec[] = [];
  const sortedBusinesses = [...(params.businesses ?? [])].sort((a, b) =>
    compareUtf16CodeUnits(a.biz_ref, b.biz_ref)
  );

  for (const biz of sortedBusinesses) {
    if (
      biz.otherExpenses.length > SCHEDULE_C_PART_V_DIRECT_ROW_LIMIT ||
      (params.includeUnderLimit && biz.otherExpenses.length > 0)
    ) {
      let totalCents = 0n;
      const rows = biz.otherExpenses.map((item) => {
        totalCents += BigInt(item.amountCents);
        return [
          item.description,
          formatWholeDollars(roundCentsToDollars(item.amountCents)),
        ];
      });

      const codeSuffix = biz.principalBusinessActivityCd
        ? ` • NAICS ${biz.principalBusinessActivityCd}`
        : '';

      specs.push({
        formTitle: 'Schedule C',
        taxYear,
        subtitle: `Part V — Other Expenses (${biz.biz_ref}${codeSuffix})`,
        columns: [
          { header: 'Expense Description', widthRatio: 0.72, align: 'left' },
          { header: 'Amount', widthRatio: 0.28, align: 'right' },
        ],
        rows,
        totalsRow: [
          `Total Other Expenses (${biz.otherExpenses.length} items -> Line 27a / 48)`,
          formatWholeDollars(roundCentsToDollars(centsFromBigInt(totalCents))),
        ],
        footnotes: [
          'Schedule C Part V continuation: itemized other expenses exceed the 5-line Part V form grid.',
        ],
      });
    }
  }

  return specs;
}

/**
 * Builds Schedule A supporting continuation `OverflowTableSpec`s (e.g., Line 5 SALT breakdown,
 * Line 8b seller-financed mortgage `line8b_lender_ref`, charitable carryovers, Line 16 other itemized).
 */
export function buildScheduleAOverflowSpecs(params: {
  readonly taxYear?: number;
  readonly sections?: readonly ScheduleASupportingSectionInput[];
}): OverflowTableSpec[] {
  const taxYear = params.taxYear ?? TAX_YEAR;
  const specs: OverflowTableSpec[] = [];

  for (const section of params.sections ?? []) {
    if (section.rows.length === 0) continue;
    let totalCents = 0n;
    const rows = section.rows.map((row) => {
      totalCents += BigInt(row.amountCents);
      return [
        row.lineRef,
        row.category,
        row.detailRef ?? '—',
        formatWholeDollars(roundCentsToDollars(row.amountCents)),
      ];
    });

    specs.push({
      formTitle: 'Schedule A',
      taxYear,
      subtitle: section.subtitle,
      columns: [
        { header: 'Line', widthRatio: 0.16, align: 'center' },
        { header: 'Deduction Category', widthRatio: 0.44, align: 'left' },
        { header: 'Opaque Ref', widthRatio: 0.2, align: 'center' },
        { header: 'Amount', widthRatio: 0.2, align: 'right' },
      ],
      rows,
      totalsRow: [
        '',
        'Section Total',
        '',
        formatWholeDollars(roundCentsToDollars(centsFromBigInt(totalCents))),
      ],
      ...(section.footnotes !== undefined ? { footnotes: section.footnotes } : {}),
    });
  }

  return specs;
}

function deriveScheduleBFromReturnInput(input: TaxIRReturnInput): {
  interestPayers: ScheduleBPayerStatementRow[];
  dividendPayers: ScheduleBPayerStatementRow[];
} {
  const interestPayers: ScheduleBPayerStatementRow[] = input.income.interest1099.map((slip) => ({
    payer_ref: slip.payer_ref,
    owner: slip.owner,
    amountCents: slip.box1InterestIncomeCents,
    secondaryAmountCents: slip.box3UsSavingsBondsTreasuryCents,
  }));

  const dividendPayers: ScheduleBPayerStatementRow[] = input.income.dividends1099.map((slip) => ({
    payer_ref: slip.payer_ref,
    owner: slip.owner,
    amountCents: slip.box1aOrdinaryDividendsCents,
    secondaryAmountCents: slip.box1bQualifiedDividendsCents,
  }));

  return { interestPayers, dividendPayers };
}

function deriveScheduleAFromReturnInput(input: TaxIRReturnInput): ScheduleASupportingSectionInput[] {
  const itemized = input.deductions.itemized;
  if (input.deductions.method !== 'ITEMIZED' || itemized === undefined) {
    return [];
  }

  const rows: ScheduleASupportingRow[] = [];
  if (itemized.stateAndLocalIncomeOrSalesTaxCents > 0) {
    rows.push({
      lineRef: 'Line 5a',
      category: 'State & local income or sales taxes',
      amountCents: itemized.stateAndLocalIncomeOrSalesTaxCents,
    });
  }
  if (itemized.stateAndLocalRealEstateTaxCents > 0) {
    rows.push({
      lineRef: 'Line 5b',
      category: 'State & local real estate taxes',
      amountCents: itemized.stateAndLocalRealEstateTaxCents,
    });
  }
  if (itemized.stateAndLocalPersonalPropertyTaxCents > 0) {
    rows.push({
      lineRef: 'Line 5c',
      category: 'State & local personal property taxes',
      amountCents: itemized.stateAndLocalPersonalPropertyTaxCents,
    });
  }
  if (itemized.mortgageInterestLine8aCents > 0) {
    rows.push({
      lineRef: 'Line 8a',
      category: 'Home mortgage interest reported on Form 1098',
      amountCents: itemized.mortgageInterestLine8aCents,
    });
  }
  if (itemized.mortgageInterestLine8bCents > 0 || itemized.line8b_lender_ref !== undefined) {
    rows.push({
      lineRef: 'Line 8b',
      category: 'Seller-financed home mortgage interest (not on Form 1098)',
      ...(itemized.line8b_lender_ref !== undefined ? { detailRef: itemized.line8b_lender_ref } : {}),
      amountCents: itemized.mortgageInterestLine8bCents,
    });
  }
  if (itemized.charitableCashPre2026CarryoverCents > 0) {
    rows.push({
      lineRef: 'Line 13',
      category: 'Pre-2026 cash charitable carryover (exempt from 0.5% floor)',
      amountCents: itemized.charitableCashPre2026CarryoverCents,
    });
  }
  if (itemized.charitableNonCashPre2026CarryoverCents > 0) {
    rows.push({
      lineRef: 'Line 13',
      category: 'Pre-2026 non-cash charitable carryover (exempt from 0.5% floor)',
      amountCents: itemized.charitableNonCashPre2026CarryoverCents,
    });
  }
  if (itemized.otherItemizedDeductionsCents > 0) {
    rows.push({
      lineRef: 'Line 16',
      category: 'Other itemized deductions',
      amountCents: itemized.otherItemizedDeductionsCents,
    });
  }

  if (rows.length === 0) {
    return [];
  }

  return [
    {
      subtitle: 'Itemized Deductions Supporting Schedule (OBBBA TY 2026)',
      rows,
      footnotes: [
        'Schedule A supporting detail: includes seller-financed Line 8b lender_ref and pre-2026 charitable carryover provenance.',
      ],
    },
  ];
}

/**
 * Generates vector continuation statement PDFs for Tier 1 schedules (Schedule A, Schedule B
 * > 14 payers, Schedule C Part V > 5 expenses, and Form 8949 Exception 2) using `PdfAssembler`.
 */
export async function renderTier1SupportingStatementsPdf(
  input: Tier1SupportingStatementsInput,
  options: Tier1SupportingStatementsOptions = {}
): Promise<RenderedTier1SupportingStatements> {
  const mode: PdfRenderMode = options.mode ?? 'draft_watermarked';
  const taxYear = input.taxYear ?? input.returnInput?.taxYear ?? TAX_YEAR;

  const derivedSchB = input.returnInput
    ? deriveScheduleBFromReturnInput(input.returnInput)
    : { interestPayers: [], dividendPayers: [] };
  const derivedSchA = input.returnInput
    ? deriveScheduleAFromReturnInput(input.returnInput)
    : [];

  const schASpecs = buildScheduleAOverflowSpecs({
    taxYear,
    sections: input.scheduleASections ?? derivedSchA,
  });

  const schBSpecs = buildScheduleBOverflowSpecs({
    taxYear,
    interestPayers: input.scheduleBInterestPayers ?? derivedSchB.interestPayers,
    dividendPayers: input.scheduleBDividendPayers ?? derivedSchB.dividendPayers,
    includeUnderLimit: input.includeUnderLimitStatements,
  });

  const schCSpecs = buildScheduleCPartVOverflowSpecs({
    taxYear,
    businesses: input.scheduleCPartVBusinesses,
    includeUnderLimit: input.includeUnderLimitStatements,
  });

  const f8949Lots =
    input.form8949ExceptionLots ?? input.returnInput?.income.capitalAssets?.lots ?? [];
  const f8949Specs =
    f8949Lots.length > 0
      ? buildForm8949ExceptionStatementSpecs(f8949Lots, { taxYear }).specs
      : [];

  // IRS attachment order: Schedule A, Schedule B, Schedule C, Form 8949 Exception 2
  const specs: OverflowTableSpec[] = [
    ...schASpecs,
    ...schBSpecs,
    ...schCSpecs,
    ...f8949Specs,
  ];

  const primaryParts = input.primaryParts ?? [];

  if (primaryParts.length > 0) {
    const assembler = new PdfAssembler();
    primaryParts.forEach((part, idx) => {
      const isLast = idx === primaryParts.length - 1;
      const mergedOverflow = isLast
        ? [...(part.overflowStatements ?? []), ...specs]
        : part.overflowStatements;
      assembler.addPart({
        ...part,
        ...(mergedOverflow !== undefined ? { overflowStatements: mergedOverflow } : {}),
      });
    });

    const assembled = await assembler.assemble({
      mode,
      watermarkText: options.watermarkText,
    });

    return {
      pdfBytes: assembled.pdfBytes,
      pageCount: assembled.pageCount,
      statementPageCount: assembled.statementPageCount,
      specs,
      includedFormIds: assembled.includedFormIds,
      mode,
    };
  }

  const pdfBytes = await renderOverflowStatements(specs, {
    mode,
    watermarkText: options.watermarkText,
  });
  const doc = await PDFDocument.load(pdfBytes);
  const pageCount = doc.getPageCount();

  return {
    pdfBytes,
    pageCount,
    statementPageCount: pageCount,
    specs,
    includedFormIds: [],
    mode,
  };
}
