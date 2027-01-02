import type { TaxYear } from './domain.js';
import {
  ZERO_CENTS,
  centsFromBigInt,
  roundRationalHalfUp,
  subCents,
  type Cents,
} from './money.js';

/** Status returned by `evaluateRentalInsuranceCoverage`. */
export type RentalInsuranceCoverageStatus =
  | 'CONFIRMED_CURRENT_YEAR'
  | 'PRORATED_BY_DATES'
  | 'UNVERIFIED_PERIOD'
  | 'INVALID_DATES';

/** Result of evaluating a Schedule E rental insurance payment's coverage period. */
export interface RentalInsuranceCoverageEvaluation {
  readonly status: RentalInsuranceCoverageStatus;
  readonly deductibleInsuranceCents: Cents;
  readonly nonCurrentYearInsuranceCents: Cents;
  readonly isUnresolved: boolean;
  readonly missingStartDate: boolean;
  readonly missingEndDate: boolean;
  readonly totalPolicyDays?: number;
  readonly daysInTaxYear?: number;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

function parseIsoParts(isoDate: string): { year: number; month: number; day: number } | null {
  const match = ISO_DATE_RE.exec(isoDate);
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) {
    return null;
  }
  if (day < 1 || day > daysInMonth(year, month)) {
    return null;
  }
  return { year, month, day };
}

/** Validates that `isoDate` is a strict `YYYY-MM-DD` real Gregorian calendar date. */
export function isValidIsoCalendarDate(isoDate: string): boolean {
  return parseIsoParts(isoDate) !== null;
}

/**
 * Converts a valid Gregorian `YYYY-MM-DD` date to an integer serial day count
 * relative to 1970-01-01 using Howard Hinnant's exact integer civil-date formula.
 */
export function isoDateToSerialDay(isoDate: string): number {
  const parts = parseIsoParts(isoDate);
  if (parts === null) {
    throw new RangeError(`Invalid ISO calendar date: "${isoDate}"`);
  }
  let { year } = parts;
  const { month, day } = parts;
  if (month <= 2) {
    year -= 1;
  }
  const era = Math.floor(year / 400);
  const yoe = year - era * 400; // [0, 399]
  const mp = month > 2 ? month - 3 : month + 9; // [0, 11]
  const doy = Math.floor((153 * mp + 2) / 5) + day - 1; // [0, 365]
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy; // [0, 146096]
  return era * 146097 + doe - 719468;
}

/** Counts inclusive calendar days between two valid `YYYY-MM-DD` dates (`startIso <= endIso`). */
export function countInclusiveCalendarDays(startIso: string, endIso: string): number {
  const startDay = isoDateToSerialDay(startIso);
  const endDay = isoDateToSerialDay(endIso);
  if (startDay > endDay) {
    throw new RangeError(
      `Start date "${startIso}" must be on or before end date "${endIso}"`
    );
  }
  return endDay - startDay + 1;
}

/**
 * Evaluates a Schedule E rental insurance payment's coverage period and allocates
 * the current-year deductible portion in exact integer cents (IRS Pub. 527 p. 5;
 * Treas. Reg. § 1.263(a)-4).
 */
export function evaluateRentalInsuranceCoverage(params: {
  readonly insuranceCents: Cents;
  readonly taxYear: TaxYear;
  readonly coverageStartDate?: string;
  readonly coverageEndDate?: string;
  readonly coveragePeriodUnverifiedInd?: boolean;
}): RentalInsuranceCoverageEvaluation {
  const {
    insuranceCents,
    taxYear,
    coverageStartDate,
    coverageEndDate,
    coveragePeriodUnverifiedInd,
  } = params;

  if (insuranceCents === 0) {
    return Object.freeze({
      status: 'CONFIRMED_CURRENT_YEAR',
      deductibleInsuranceCents: ZERO_CENTS,
      nonCurrentYearInsuranceCents: ZERO_CENTS,
      isUnresolved: false,
      missingStartDate: false,
      missingEndDate: false,
    });
  }

  const hasStart = coverageStartDate !== undefined;
  const hasEnd = coverageEndDate !== undefined;

  if (!hasStart && !hasEnd) {
    if (coveragePeriodUnverifiedInd === true) {
      return Object.freeze({
        status: 'UNVERIFIED_PERIOD',
        deductibleInsuranceCents: insuranceCents,
        nonCurrentYearInsuranceCents: ZERO_CENTS,
        isUnresolved: true,
        missingStartDate: true,
        missingEndDate: true,
      });
    }
    return Object.freeze({
      status: 'CONFIRMED_CURRENT_YEAR',
      deductibleInsuranceCents: insuranceCents,
      nonCurrentYearInsuranceCents: ZERO_CENTS,
      isUnresolved: false,
      missingStartDate: false,
      missingEndDate: false,
    });
  }

  if (hasStart !== hasEnd) {
    return Object.freeze({
      status: 'UNVERIFIED_PERIOD',
      deductibleInsuranceCents: insuranceCents,
      nonCurrentYearInsuranceCents: ZERO_CENTS,
      isUnresolved: true,
      missingStartDate: !hasStart,
      missingEndDate: !hasEnd,
    });
  }

  if (
    !isValidIsoCalendarDate(coverageStartDate!) ||
    !isValidIsoCalendarDate(coverageEndDate!) ||
    coverageStartDate! > coverageEndDate!
  ) {
    return Object.freeze({
      status: 'INVALID_DATES',
      deductibleInsuranceCents: insuranceCents,
      nonCurrentYearInsuranceCents: ZERO_CENTS,
      isUnresolved: true,
      missingStartDate: false,
      missingEndDate: false,
    });
  }

  if (coveragePeriodUnverifiedInd === true) {
    return Object.freeze({
      status: 'UNVERIFIED_PERIOD',
      deductibleInsuranceCents: insuranceCents,
      nonCurrentYearInsuranceCents: ZERO_CENTS,
      isUnresolved: true,
      missingStartDate: false,
      missingEndDate: false,
    });
  }

  const totalPolicyDays = countInclusiveCalendarDays(coverageStartDate!, coverageEndDate!);
  const yearStart = `${taxYear}-01-01`;
  const yearEnd = `${taxYear}-12-31`;
  const overlapStart = coverageStartDate! > yearStart ? coverageStartDate! : yearStart;
  const overlapEnd = coverageEndDate! < yearEnd ? coverageEndDate! : yearEnd;
  const daysInTaxYear =
    overlapStart <= overlapEnd ? countInclusiveCalendarDays(overlapStart, overlapEnd) : 0;

  const deductibleInsuranceCents =
    daysInTaxYear === totalPolicyDays
      ? insuranceCents
      : daysInTaxYear === 0
        ? ZERO_CENTS
        : centsFromBigInt(
            roundRationalHalfUp(
              BigInt(insuranceCents) * BigInt(daysInTaxYear),
              BigInt(totalPolicyDays)
            )
          );
  const nonCurrentYearInsuranceCents = subCents(insuranceCents, deductibleInsuranceCents);

  return Object.freeze({
    status: 'PRORATED_BY_DATES',
    deductibleInsuranceCents,
    nonCurrentYearInsuranceCents,
    isUnresolved: false,
    missingStartDate: false,
    missingEndDate: false,
    totalPolicyDays,
    daysInTaxYear,
  });
}
