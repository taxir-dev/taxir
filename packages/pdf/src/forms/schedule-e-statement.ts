import {
  TAX_YEAR,
  ZERO_CENTS,
  centsFromBigInt,
  compareUtf16CodeUnits,
  evaluateRentalInsuranceCoverage,
  minCents,
  roundCentsToDollars,
  subDollars,
  type Cents,
  type RentalPropertyType,
  type ScheduleERentalProperty,
  type TaxIRReturnInput,
  type TaxYear,
  type WholeDollars,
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

/** Official IRS Schedule E Part I direct property column limit (Columns A, B, C) before overflow statement. */
export const SCHEDULE_E_DIRECT_PROPERTY_LIMIT = 3 as const;

/** Canonical attachment filename for Schedule E Part I property overflow statements (> 3 properties). */
export const SCHEDULE_E_OVERFLOW_STATEMENT_FILENAME = 'ScheduleEOverflowStatement.pdf' as const;

const DE_MINIMIS_RENTAL_DAYS_EXCLUSIVE = 15;
const MIN_PERSONAL_USE_DAYS = 14;

/** Parameters for building Schedule E Part I overflow `OverflowTableSpec` definitions. */
export interface BuildScheduleEOverflowSpecsParams {
  readonly taxYear?: number;
  readonly returnInput?: TaxIRReturnInput;
  readonly properties?: readonly ScheduleERentalProperty[];
  readonly includeUnderLimit?: boolean;
}

/** Input accepted by `renderScheduleEStatementPdf`. */
export interface ScheduleEOverflowStatementInput extends BuildScheduleEOverflowSpecsParams {
  readonly primaryParts?: readonly RenderedFormPart[];
}

export interface ScheduleEStatementOptions {
  readonly mode?: PdfRenderMode;
  readonly watermarkText?: string;
}

export interface RenderedScheduleEStatement {
  readonly fileName: typeof SCHEDULE_E_OVERFLOW_STATEMENT_FILENAME;
  readonly pdfBytes: Uint8Array;
  readonly pageCount: number;
  readonly statementPageCount: number;
  readonly totalPropertyCount: number;
  readonly directPropertyCount: number;
  readonly overflowPropertyCount: number;
  readonly requiresOverflowStatementPdf: boolean;
  readonly specs: readonly OverflowTableSpec[];
  readonly includedFormIds: readonly string[];
  readonly mode: PdfRenderMode;
}

interface ComputedRowMetrics {
  readonly prop: ScheduleERentalProperty;
  readonly reportableRentsCents: Cents;
  readonly deductibleExpensesCents: Cents;
  readonly depreciationCents: Cents;
  readonly rentsDollars: WholeDollars;
  readonly expensesDollars: WholeDollars;
  readonly depreciationDollars: WholeDollars;
  readonly netDollars: WholeDollars;
  readonly isDeMinimis15DayExcluded: boolean;
  readonly sec280ACapped: boolean;
}

function isDwellingProperty(propertyType: RentalPropertyType): boolean {
  return propertyType !== 'COMMERCIAL' && propertyType !== 'LAND' && propertyType !== 'ROYALTIES';
}

function sumScheduleEExpensesCents(prop: ScheduleERentalProperty, taxYear: TaxYear): Cents {
  const deductibleInsuranceCents = evaluateRentalInsuranceCoverage({
    insuranceCents: prop.insuranceCents,
    taxYear,
    ...(prop.insuranceCoverageStartDate !== undefined
      ? { coverageStartDate: prop.insuranceCoverageStartDate }
      : {}),
    ...(prop.insuranceCoverageEndDate !== undefined
      ? { coverageEndDate: prop.insuranceCoverageEndDate }
      : {}),
    ...(prop.insuranceCoveragePeriodUnverifiedInd !== undefined
      ? { coveragePeriodUnverifiedInd: prop.insuranceCoveragePeriodUnverifiedInd }
      : {}),
  }).deductibleInsuranceCents;

  return centsFromBigInt(
    BigInt(prop.advertisingCents) +
      BigInt(prop.autoAndTravelCents) +
      BigInt(prop.cleaningAndMaintenanceCents) +
      BigInt(prop.commissionsCents) +
      BigInt(deductibleInsuranceCents) +
      BigInt(prop.legalAndProfessionalCents) +
      BigInt(prop.managementFeesCents) +
      BigInt(prop.mortgageInterestPaidBanksCents) +
      BigInt(prop.otherInterestCents) +
      BigInt(prop.repairsCents) +
      BigInt(prop.suppliesCents) +
      BigInt(prop.taxesCents) +
      BigInt(prop.utilitiesCents) +
      BigInt(prop.priorYearContinuingDepreciationCents) +
      BigInt(prop.otherExpensesCents)
  );
}

function computePropertyRowMetrics(
  prop: ScheduleERentalProperty,
  taxYear: TaxYear
): ComputedRowMetrics {
  const rawRents = prop.rentsReceivedCents;
  const rawExpenses = sumScheduleEExpensesCents(prop, taxYear);
  const thresholdDays = Math.max(MIN_PERSONAL_USE_DAYS, Number(BigInt(prop.fairRentalDays) / 10n));
  const isPersonalUseResidence =
    isDwellingProperty(prop.propertyType) && prop.personalUseDays > thresholdDays;
  const isDeMinimis15DayExcluded =
    isPersonalUseResidence && prop.fairRentalDays < DE_MINIMIS_RENTAL_DAYS_EXCLUSIVE;

  let reportableRentsCents: Cents;
  let deductibleExpensesCents: Cents;
  let depreciationCents: Cents;
  let sec280ACapped = false;

  if (isDeMinimis15DayExcluded) {
    reportableRentsCents = ZERO_CENTS;
    deductibleExpensesCents = ZERO_CENTS;
    depreciationCents = ZERO_CENTS;
  } else if (isPersonalUseResidence) {
    reportableRentsCents = rawRents;
    deductibleExpensesCents = minCents(rawExpenses, rawRents);
    sec280ACapped = rawExpenses > rawRents;
    depreciationCents = minCents(prop.priorYearContinuingDepreciationCents, deductibleExpensesCents);
  } else {
    reportableRentsCents = rawRents;
    deductibleExpensesCents = rawExpenses;
    depreciationCents = prop.priorYearContinuingDepreciationCents;
  }

  const rentsDollars = roundCentsToDollars(reportableRentsCents);
  const expensesDollars = roundCentsToDollars(deductibleExpensesCents);
  const depreciationDollars = roundCentsToDollars(depreciationCents);
  const netDollars = subDollars(rentsDollars, expensesDollars);

  return {
    prop,
    reportableRentsCents,
    deductibleExpensesCents,
    depreciationCents,
    rentsDollars,
    expensesDollars,
    depreciationDollars,
    netDollars,
    isDeMinimis15DayExcluded,
    sec280ACapped,
  };
}

function formatPropertyTypeOwnerLabel(prop: ScheduleERentalProperty): string {
  const ownerCode = prop.owner === 'SPOUSE' ? 'SP' : 'TP';
  return `${prop.propertyType} (${ownerCode})`;
}

/**
 * Builds Schedule E Part I overflow `OverflowTableSpec` definitions when property count
 * exceeds `SCHEDULE_E_DIRECT_PROPERTY_LIMIT` (3) — rendering properties #4+ with per-property
 * lines, overflow totals row, and aggregate Schedule E footnotes — or when `includeUnderLimit` is true.
 */
export function buildScheduleEOverflowSpecs(
  params: BuildScheduleEOverflowSpecsParams
): OverflowTableSpec[] {
  const taxYear = params.taxYear ?? params.returnInput?.taxYear ?? TAX_YEAR;
  const effectiveTaxYear: TaxYear = taxYear === 2025 ? 2025 : 2026;
  const rawProperties = params.properties ?? params.returnInput?.income.scheduleERentals ?? [];
  const sorted = [...rawProperties].sort((a, b) =>
    compareUtf16CodeUnits(a.rental_ref, b.rental_ref)
  );

  if (
    sorted.length <= SCHEDULE_E_DIRECT_PROPERTY_LIMIT &&
    !(params.includeUnderLimit && sorted.length > 0)
  ) {
    return [];
  }

  const allMetrics = sorted.map((prop) => computePropertyRowMetrics(prop, effectiveTaxYear));
  const isOverflowMode = sorted.length > SCHEDULE_E_DIRECT_PROPERTY_LIMIT;
  const statementMetrics = isOverflowMode
    ? allMetrics.slice(SCHEDULE_E_DIRECT_PROPERTY_LIMIT)
    : allMetrics;

  let overflowRentsCentsSum = 0n;
  let overflowExpensesCentsSum = 0n;
  let overflowDepreciationCentsSum = 0n;
  let overflowNetDollarsSum = 0n;

  const rows = statementMetrics.map((m) => {
    overflowRentsCentsSum += BigInt(m.reportableRentsCents);
    overflowExpensesCentsSum += BigInt(m.deductibleExpensesCents);
    overflowDepreciationCentsSum += BigInt(m.depreciationCents);
    overflowNetDollarsSum += BigInt(m.netDollars);

    return [
      m.prop.rental_ref,
      formatPropertyTypeOwnerLabel(m.prop),
      `${m.prop.fairRentalDays}/${m.prop.personalUseDays}`,
      formatWholeDollars(m.rentsDollars),
      formatWholeDollars(m.expensesDollars),
      formatWholeDollars(m.depreciationDollars),
      formatWholeDollars(m.netDollars),
    ];
  });

  const overflowRentsDollars = roundCentsToDollars(centsFromBigInt(overflowRentsCentsSum));
  const overflowExpensesDollars = roundCentsToDollars(centsFromBigInt(overflowExpensesCentsSum));
  const overflowDepreciationDollars = roundCentsToDollars(
    centsFromBigInt(overflowDepreciationCentsSum)
  );
  const overflowNetDollars = Number(overflowNetDollarsSum);

  let allRentsCentsSum = 0n;
  let allExpensesCentsSum = 0n;
  let allNetDollarsSum = 0n;
  for (const m of allMetrics) {
    allRentsCentsSum += BigInt(m.reportableRentsCents);
    allExpensesCentsSum += BigInt(m.deductibleExpensesCents);
    allNetDollarsSum += BigInt(m.netDollars);
  }
  const allRentsDollars = roundCentsToDollars(centsFromBigInt(allRentsCentsSum));
  const allExpensesDollars = roundCentsToDollars(centsFromBigInt(allExpensesCentsSum));
  const allNetDollars = Number(allNetDollarsSum);

  const subtitle = isOverflowMode
    ? `Part I — Overflow Properties #${SCHEDULE_E_DIRECT_PROPERTY_LIMIT + 1}–${sorted.length} (${statementMetrics.length} of ${sorted.length} Total Properties)`
    : `Part I — Rental Real Estate & Royalties Schedule (${sorted.length} Properties)`;

  const totalsLabel = isOverflowMode
    ? `Overflow Totals (${statementMetrics.length})`
    : `Totals (${statementMetrics.length})`;

  return [
    {
      formTitle: 'Schedule E',
      taxYear,
      subtitle,
      columns: [
        { header: 'Property Ref', widthRatio: 0.21, align: 'left' },
        { header: 'Type / Owner', widthRatio: 0.23, align: 'left' },
        { header: 'Days R/P', widthRatio: 0.10, align: 'center' },
        { header: 'Rents (L3)', widthRatio: 0.115, align: 'right' },
        { header: 'Expenses', widthRatio: 0.115, align: 'right' },
        { header: 'Deprec.', widthRatio: 0.10, align: 'right' },
        { header: 'Net (L21)', widthRatio: 0.11, align: 'right' },
      ],
      rows,
      totalsRow: [
        totalsLabel,
        '',
        '',
        formatWholeDollars(overflowRentsDollars),
        formatWholeDollars(overflowExpensesDollars),
        formatWholeDollars(overflowDepreciationDollars),
        formatWholeDollars(overflowNetDollars),
      ],
      footnotes: [
        isOverflowMode
          ? `Schedule E Part I overflow statement: ${sorted.length} properties exceed the 3-column (A–C) Schedule E form capacity; properties #4+ detailed above.`
          : `Schedule E Part I supporting schedule covering ${sorted.length} property/properties.`,
        `Combined Schedule E Part I totals across all ${sorted.length} properties — Rents: $${formatWholeDollars(allRentsDollars)}, Expenses: $${formatWholeDollars(allExpensesDollars)}, Net before PAL: $${formatWholeDollars(allNetDollars)}.`,
        'Zero-PII property ledger: properties identified via opaque rental_ref tokens only (IRC § 280A caps reflected where applicable).',
      ],
    },
  ];
}

/**
 * Generates paginated vector Schedule E Part I overflow statement PDF pages whenever
 * `properties.length > 3` (properties #4+ overflow table + totals), optionally assembling
 * onto `primaryParts` via `PdfAssembler`.
 */
export async function renderScheduleEStatementPdf(
  input: ScheduleEOverflowStatementInput,
  options: ScheduleEStatementOptions = {}
): Promise<RenderedScheduleEStatement> {
  const mode: PdfRenderMode = options.mode ?? 'draft_watermarked';
  const taxYear = input.taxYear ?? input.returnInput?.taxYear ?? TAX_YEAR;
  const rawProperties = input.properties ?? input.returnInput?.income.scheduleERentals ?? [];

  const totalPropertyCount = rawProperties.length;
  const directPropertyCount = Math.min(totalPropertyCount, SCHEDULE_E_DIRECT_PROPERTY_LIMIT);
  const overflowPropertyCount = Math.max(
    0,
    totalPropertyCount - SCHEDULE_E_DIRECT_PROPERTY_LIMIT
  );
  const requiresOverflowStatementPdf = totalPropertyCount > SCHEDULE_E_DIRECT_PROPERTY_LIMIT;

  const specs = buildScheduleEOverflowSpecs({
    taxYear,
    properties: rawProperties,
    includeUnderLimit: input.includeUnderLimit,
  });

  const primaryParts = input.primaryParts ?? [];
  if (primaryParts.length > 0) {
    const assembler = new PdfAssembler();
    primaryParts.forEach((part, idx) => {
      const isLast = idx === primaryParts.length - 1;
      const mergedOverflow =
        isLast && specs.length > 0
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
      fileName: SCHEDULE_E_OVERFLOW_STATEMENT_FILENAME,
      pdfBytes: assembled.pdfBytes,
      pageCount: assembled.pageCount,
      statementPageCount: assembled.statementPageCount,
      totalPropertyCount,
      directPropertyCount,
      overflowPropertyCount,
      requiresOverflowStatementPdf,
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
  const statementPageCount = specs.length === 0 ? 0 : pageCount;

  return {
    fileName: SCHEDULE_E_OVERFLOW_STATEMENT_FILENAME,
    pdfBytes,
    pageCount,
    statementPageCount,
    totalPropertyCount,
    directPropertyCount,
    overflowPropertyCount,
    requiresOverflowStatementPdf,
    specs,
    includedFormIds: [],
    mode,
  };
}
