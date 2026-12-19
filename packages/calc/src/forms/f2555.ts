import type {
  AuthorityRef,
  Cents,
  ComputedForm2555IndividualTier3,
  ComputedForm2555Tier3,
  FilingStatus,
  Form2555Filing,
  RoundingMode,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  OWNER_ROLES,
  ZERO_CENTS,
  ZERO_DOLLARS,
  addDollars,
  dollarsToCents,
  getRuleset,
  maxDollars,
  minDollars,
  multiplyDollarsByRationalToDollars,
  roundCentsToDollars,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import {
  createDollarLineTrace,
  createRoundedLineTrace,
  withAuthorityLine,
} from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';
import { computeRegularTax } from '../engine/tax-table.js';
import { computeQdcgtw } from './qdcgtw.js';
import { computeScheduleDTaxWorksheet } from './sch-d-worksheet.js';

/** Tax computation method used on Line 4 of the Foreign Earned Income Tax Worksheet. */
export type FeitwLine4Method =
  | 'TAX_TABLE'
  | 'TAX_COMPUTATION_WORKSHEET'
  | 'QDCGTW'
  | 'SCHEDULE_D_TAX_WORKSHEET';

/** Input parameters for the IRC § 911(f) Foreign Earned Income Tax Worksheet. */
export interface FeitwTaxTier3Params {
  readonly taxableIncomeDollars: WholeDollars;
  readonly netExcludedForeignIncomeDollars: WholeDollars;
  readonly relatedDisallowedDeductionsDollars?: WholeDollars;
  readonly filingStatus: FilingStatus;
  readonly ruleset: TaxYearRuleset;
  readonly qualifiedDividendsDollars?: WholeDollars;
  readonly capitalGainDistributionsDollars?: WholeDollars;
  readonly scheduleDLine15Dollars?: WholeDollars;
  readonly scheduleDLine16Dollars?: WholeDollars;
  readonly scheduleDLine18Dollars?: WholeDollars;
  readonly scheduleDLine19Dollars?: WholeDollars;
  readonly form4952Line4gDollars?: WholeDollars;
  readonly form4952Line4eDollars?: WholeDollars;
  readonly requiresScheduleDTaxWorksheet?: boolean;
  readonly record?: AuditTraceRecorder;
}

/** Complete output of the IRC § 911(f) Foreign Earned Income Tax Worksheet. */
export interface ComputedFeitwTaxTier3 {
  readonly line1TaxableIncomeDollars: WholeDollars;
  readonly line2aNetExcludedForeignIncomeDollars: WholeDollars;
  readonly line2bRelatedDisallowedDeductionsDollars: WholeDollars;
  readonly line2cNetExcludedAddBackDollars: WholeDollars;
  readonly line3CombinedIncomeDollars: WholeDollars;
  readonly line4CombinedTaxDollars: WholeDollars;
  readonly line4Method: FeitwLine4Method;
  readonly line5TaxOnExcludedDollars: WholeDollars;
  readonly line5Method: 'TAX_TABLE' | 'TAX_COMPUTATION_WORKSHEET';
  readonly line6FinalTaxDollars: WholeDollars;
  readonly finalTaxRawCents: Cents;
  readonly capitalGainExcessApplied: boolean;
  readonly capitalGainExcessDollars: WholeDollars;
  readonly authorityRef: AuthorityRef;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Converts a strict `YYYY-MM-DD` date string to an exact Unix epoch day using
 * Howard Hinnant's civil-from/to-days algorithm in pure `BigInt` arithmetic.
 * Returns `null` for malformed or out-of-range calendar dates.
 */
export function parseIsoDateToEpochDayBigInt(isoDate: string): bigint | null {
  const match = ISO_DATE_RE.exec(isoDate);
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (!Number.isSafeInteger(year) || !Number.isSafeInteger(month) || !Number.isSafeInteger(day)) {
    return null;
  }
  if (month < 1 || month > 12) {
    return null;
  }
  const maxDay = month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month]!;
  if (day < 1 || day > maxDay) {
    return null;
  }

  const y0 = BigInt(year);
  const m0 = BigInt(month);
  const d0 = BigInt(day);
  const y = m0 <= 2n ? y0 - 1n : y0;
  const era = y >= 0n ? y / 400n : (y - 399n) / 400n;
  const yoe = y - era * 400n;
  const mp = m0 + (m0 > 2n ? -3n : 9n);
  const doy = (153n * mp + 2n) / 5n + d0 - 1n;
  const doe = yoe * 365n + yoe / 4n - yoe / 100n + doy;
  return era * 146_097n + doe - 719_468n;
}

/**
 * Returns the inclusive number of calendar days between `startIso` and `endIso`
 * (`0` if either date is invalid or `endIso < startIso`).
 */
export function inclusiveDaysBetweenIsoDates(startIso: string, endIso: string): number {
  const startDay = parseIsoDateToEpochDayBigInt(startIso);
  const endDay = parseIsoDateToEpochDayBigInt(endIso);
  if (startDay === null || endDay === null || endDay < startDay) {
    return 0;
  }
  return Number(endDay - startDay + 1n);
}

type DayInterval = readonly [bigint, bigint];

function mergeIntervals(intervals: readonly DayInterval[]): DayInterval[] {
  if (intervals.length === 0) {
    return [];
  }
  const sorted = [...intervals].sort((a, b) => {
    if (a[0] !== b[0]) {
      return a[0] < b[0] ? -1 : 1;
    }
    if (a[1] !== b[1]) {
      return a[1] < b[1] ? -1 : 1;
    }
    return 0;
  });

  const merged: DayInterval[] = [];
  let curStart = sorted[0]![0];
  let curEnd = sorted[0]![1];

  for (let i = 1; i < sorted.length; i += 1) {
    const [nextStart, nextEnd] = sorted[i]!;
    if (nextStart <= curEnd + 1n) {
      if (nextEnd > curEnd) {
        curEnd = nextEnd;
      }
    } else {
      merged.push([curStart, curEnd]);
      curStart = nextStart;
      curEnd = nextEnd;
    }
  }
  merged.push([curStart, curEnd]);
  return merged;
}

function totalIntervalDays(merged: readonly DayInterval[]): bigint {
  let total = 0n;
  for (const [start, end] of merged) {
    total += end - start + 1n;
  }
  return total;
}

function overlapDays(mergedA: readonly DayInterval[], mergedB: readonly DayInterval[]): bigint {
  let i = 0;
  let j = 0;
  let total = 0n;

  while (i < mergedA.length && j < mergedB.length) {
    const [aStart, aEnd] = mergedA[i]!;
    const [bStart, bEnd] = mergedB[j]!;
    const start = aStart > bStart ? aStart : bStart;
    const end = aEnd < bEnd ? aEnd : bEnd;
    if (end >= start) {
      total += end - start + 1n;
    }
    if (aEnd < bEnd) {
      i += 1;
    } else {
      j += 1;
    }
  }

  return total;
}

/**
 * Counts qualifying full foreign days represented in `filing.travelLog` using exact
 * `BigInt` interval unions so overlapping segments are never double-counted.
 */
export function computeForm2555TravelLogForeignDays(
  filing: Form2555Filing,
  defaultPeriodDays: number
): number {
  const foreignIntervals: DayInterval[] = [];
  const usIntervals: DayInterval[] = [];
  let hasForeignEntry = false;
  let foreignEntryDaysInUs = 0n;
  let usReportedDaysTotal = 0n;
  let extraUsEntryDays = 0n;

  for (const entry of filing.travelLog) {
    const startDay = parseIsoDateToEpochDayBigInt(entry.arrivalDt);
    const endDay = parseIsoDateToEpochDayBigInt(entry.departureDt);
    const hasValidSpan = startDay !== null && endDay !== null && endDay >= startDay;
    const spanDays = hasValidSpan ? endDay - startDay + 1n : 0n;
    const reportedUsDays = BigInt(Math.max(0, entry.daysInUs));

    if (entry.countryCd === 'US') {
      if (hasValidSpan) {
        usIntervals.push([startDay, endDay]);
      }
      usReportedDaysTotal += reportedUsDays;
      if (reportedUsDays > spanDays) {
        extraUsEntryDays += reportedUsDays - spanDays;
      }
    } else {
      hasForeignEntry = true;
      if (hasValidSpan) {
        foreignIntervals.push([startDay, endDay]);
      }
      foreignEntryDaysInUs += reportedUsDays;
    }
  }

  const mergedUs = mergeIntervals(usIntervals);

  if (hasForeignEntry) {
    const mergedForeign = mergeIntervals(foreignIntervals);
    const uniqueForeign = totalIntervalDays(mergedForeign);
    const overlapWithUs = overlapDays(mergedForeign, mergedUs);
    const netForeign = uniqueForeign - overlapWithUs - foreignEntryDaysInUs - extraUsEntryDays;
    return netForeign > 0n ? Number(netForeign) : 0;
  }

  let periodLength = BigInt(Math.max(0, defaultPeriodDays));
  if (filing.pptPeriodStartDt !== undefined && filing.pptPeriodEndDt !== undefined) {
    const span = inclusiveDaysBetweenIsoDates(filing.pptPeriodStartDt, filing.pptPeriodEndDt);
    if (span > 0) {
      const capped = span < 366 ? span : 366;
      periodLength = BigInt(capped);
    }
  }

  const usUnionDays = totalIntervalDays(mergedUs);
  const usDays = usUnionDays >= usReportedDaysTotal ? usUnionDays : usReportedDaysTotal;
  const remaining = periodLength - usDays;
  return remaining > 0n ? Number(remaining) : 0;
}

function getDisqualificationReason(
  filing: Form2555Filing,
  taxYear: number,
  daysInTaxYear: number,
  pptRequiredForeignDays: number
): ComputedForm2555IndividualTier3['disqualificationReason'] {
  if (filing.employerTypeCd === 'US_GOVT') {
    return 'US_GOVT_EMPLOYER';
  }
  if (filing.revokedPriorFeieWithin5YearsInd) {
    return 'REVOKED_WITHIN_5_YEARS';
  }
  if (filing.qualifyingDaysInTaxYear <= 0) {
    return 'INSUFFICIENT_QUALIFYING_DAYS';
  }

  if (filing.qualificationTest === 'PHYSICAL_PRESENCE') {
    if (filing.travelLog.length > 0) {
      const foreignDays = computeForm2555TravelLogForeignDays(filing, daysInTaxYear);
      if (foreignDays < pptRequiredForeignDays) {
        return 'INSUFFICIENT_QUALIFYING_DAYS';
      }
    } else {
      const taxYearPrefix = `${taxYear}-`;
      const straddlesOtherYear =
        (filing.pptPeriodStartDt !== undefined && !filing.pptPeriodStartDt.startsWith(taxYearPrefix)) ||
        (filing.pptPeriodEndDt !== undefined && !filing.pptPeriodEndDt.startsWith(taxYearPrefix));

      if (straddlesOtherYear) {
        if (filing.pptPeriodStartDt !== undefined && filing.pptPeriodEndDt !== undefined) {
          const spanDays = inclusiveDaysBetweenIsoDates(
            filing.pptPeriodStartDt,
            filing.pptPeriodEndDt
          );
          if (spanDays < pptRequiredForeignDays) {
            return 'INSUFFICIENT_QUALIFYING_DAYS';
          }
        }
      } else if (filing.qualifyingDaysInTaxYear < pptRequiredForeignDays) {
        return 'INSUFFICIENT_QUALIFYING_DAYS';
      }
    }
  }

  return 'NONE';
}

/**
 * Pure helper returning `true` when the return claims a Social Security Totalization
 * Agreement self-employment tax exemption (`selfEmployment.exemptTotalizationInd === true`).
 */
export function isTotalizationSeExempt(input: TaxIRReturnInput): boolean {
  return input.selfEmployment?.exemptTotalizationInd === true;
}

/**
 * Computes Tier 3 Form 2555 Foreign Earned Income Exclusion & Foreign Housing
 * Exclusion/Deduction across 1 or 2 spouses (`TAXPAYER` and `SPOUSE` on MFJ)
 * using exact `BigInt` rational arithmetic with zero floating-point operations.
 */
export function computeForm2555Tier3(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  roundingMode: RoundingMode = DEFAULT_ROUNDING_MODE,
  record?: AuditTraceRecorder
): ComputedForm2555Tier3 {
  const rawFilings = input.form2555;
  if (rawFilings === undefined || rawFilings.length === 0) {
    return Object.freeze({
      isAttached: false,
      filings: Object.freeze([]),
      schedule1Line8dExclusionDollars: ZERO_DOLLARS,
      schedule1Line24jHousingDeductionDollars: ZERO_DOLLARS,
      totalNetExcludedForMagiAndFeitwDollars: ZERO_DOLLARS,
      barsRefundableActc: false,
    });
  }

  const feieRules = ruleset.foreignEarnedIncome;
  const maxAnnualExclusionDollars = feieRules.maxExclusionDollars.value;
  const annualHousingBaseDollars = feieRules.housingBaseAnnualDollars.value;
  const daysInTaxYear = feieRules.daysInTaxYear.value;
  const pptRequiredForeignDays = feieRules.pptRequiredForeignDays.value;
  const daysInTaxYearBig = BigInt(daysInTaxYear);

  const sortedFilings = [...rawFilings].sort(
    (a, b) => OWNER_ROLES.indexOf(a.owner) - OWNER_ROLES.indexOf(b.owner)
  );

  const computedFilings: ComputedForm2555IndividualTier3[] = [];
  let totalLine45NetExclusionBig = 0n;
  let totalHousingDeductionBig = 0n;
  let totalNetExcludedForMagiBig = 0n;
  let anyActiveExclusionOrDeduction = false;

  for (const filing of sortedFilings) {
    const disqualificationReason = getDisqualificationReason(
      filing,
      input.taxYear,
      daysInTaxYear,
      pptRequiredForeignDays
    );

    if (disqualificationReason !== 'NONE') {
      computedFilings.push(
        Object.freeze({
          owner: filing.owner,
          qualifies: false,
          disqualificationReason,
          housingLocalityCd: filing.housingLocalityCd,
          qualifyingDaysInTaxYear: filing.qualifyingDaysInTaxYear,
          proratedMaxExclusionDollars: ZERO_DOLLARS,
          foreignEarnedIncomeExclusionDollars: ZERO_DOLLARS,
          proratedHousingBaseDollars: ZERO_DOLLARS,
          proratedHousingLimitDollars: ZERO_DOLLARS,
          housingExclusionDollars: ZERO_DOLLARS,
          housingDeductionDollars: ZERO_DOLLARS,
          disallowedAllocableDeductionsDollars: ZERO_DOLLARS,
          netExcludedForeignIncomeDollars: ZERO_DOLLARS,
        })
      );
      continue;
    }

    const prorationDays = Math.min(filing.qualifyingDaysInTaxYear, daysInTaxYear);
    const prorationDaysBig = BigInt(prorationDays);

    const employerProvidedAgg = aggregateCentsForLine(
      [filing.foreignEmployerWagesCents, filing.employerProvidedHousingCents],
      roundingMode
    );
    const totalFeiAgg = aggregateCentsForLine(
      [
        filing.foreignEmployerWagesCents,
        filing.employerProvidedHousingCents,
        filing.foreignSelfEmploymentIncomeCents,
      ],
      roundingMode
    );
    const totalFeiDollars = totalFeiAgg.outputDollars;
    const employerProvidedDollars = minDollars(totalFeiDollars, employerProvidedAgg.outputDollars);

    const proratedMaxExclusionDollars = multiplyDollarsByRationalToDollars(
      maxAnnualExclusionDollars,
      prorationDaysBig,
      daysInTaxYearBig
    );
    const proratedHousingBaseDollars = multiplyDollarsByRationalToDollars(
      annualHousingBaseDollars,
      prorationDaysBig,
      daysInTaxYearBig
    );
    const localityLimitEntry = feieRules.housingLimitByLocalityDollars[filing.housingLocalityCd];
    const annualHousingLimitDollars =
      filing.customAnnualHousingLimitDollars ?? localityLimitEntry.value;
    const proratedHousingLimitDollars = multiplyDollarsByRationalToDollars(
      annualHousingLimitDollars,
      prorationDaysBig,
      daysInTaxYearBig
    );

    // Part VI: Foreign Housing Amount & Employer-Provided Housing Exclusion (Line 36)
    let totalHousingAmountDollars = ZERO_DOLLARS;
    let housingExclusionDollars = ZERO_DOLLARS;

    if (filing.claimsHousingExclusionOrDeductionInd) {
      const effectiveHousingExpensesCents =
        filing.qualifiedHousingExpensesCents > 0
          ? filing.qualifiedHousingExpensesCents
          : filing.employerProvidedHousingCents;
      const qualifiedHousingExpensesDollars = roundCentsToDollars(effectiveHousingExpensesCents);
      const cappedHousingExpensesDollars = minDollars(
        qualifiedHousingExpensesDollars,
        proratedHousingLimitDollars
      );
      totalHousingAmountDollars = maxDollars(
        ZERO_DOLLARS,
        subDollars(cappedHousingExpensesDollars, proratedHousingBaseDollars)
      );

      if (totalFeiDollars > 0 && employerProvidedDollars > 0 && totalHousingAmountDollars > 0) {
        if (employerProvidedDollars >= totalFeiDollars) {
          housingExclusionDollars = minDollars(totalHousingAmountDollars, employerProvidedDollars);
        } else {
          const proportionalExclusion = multiplyDollarsByRationalToDollars(
            totalHousingAmountDollars,
            BigInt(employerProvidedDollars),
            BigInt(totalFeiDollars)
          );
          housingExclusionDollars = minDollars(employerProvidedDollars, proportionalExclusion);
        }
      }
    }

    // Part VII: Foreign Earned Income Exclusion (Line 42)
    const remainingFeiForExclusion = maxDollars(
      ZERO_DOLLARS,
      subDollars(totalFeiDollars, housingExclusionDollars)
    );
    const foreignEarnedIncomeExclusionDollars = minDollars(
      proratedMaxExclusionDollars,
      remainingFeiForExclusion
    );

    // Part VIII: Total Exclusion & Line 44 Disallowed Allocable Deductions
    const grossExclusionLine43 = addDollars(
      housingExclusionDollars,
      foreignEarnedIncomeExclusionDollars
    );
    const allocableDeductionsDollars = roundCentsToDollars(filing.allocableDeductionsCents);
    let disallowedAllocableDeductionsDollars = ZERO_DOLLARS;
    if (totalFeiDollars > 0 && grossExclusionLine43 > 0 && allocableDeductionsDollars > 0) {
      const proportionalDisallowed = multiplyDollarsByRationalToDollars(
        allocableDeductionsDollars,
        BigInt(grossExclusionLine43),
        BigInt(totalFeiDollars)
      );
      disallowedAllocableDeductionsDollars = minDollars(
        allocableDeductionsDollars,
        proportionalDisallowed
      );
    }
    const line45NetExclusionDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(grossExclusionLine43, disallowedAllocableDeductionsDollars)
    );

    // Part IX: Self-Employed Foreign Housing Deduction (Line 50 -> Schedule 1 Line 24j)
    let housingDeductionDollars = ZERO_DOLLARS;
    if (filing.claimsHousingExclusionOrDeductionInd) {
      const unexcludedHousing = maxDollars(
        ZERO_DOLLARS,
        subDollars(totalHousingAmountDollars, housingExclusionDollars)
      );
      const remainingFeiForHousingDed = maxDollars(
        ZERO_DOLLARS,
        subDollars(totalFeiDollars, grossExclusionLine43)
      );
      housingDeductionDollars = minDollars(unexcludedHousing, remainingFeiForHousingDed);
    }

    const netExcludedForeignIncomeDollars = addDollars(
      line45NetExclusionDollars,
      housingDeductionDollars
    );

    if (
      foreignEarnedIncomeExclusionDollars > 0 ||
      housingExclusionDollars > 0 ||
      housingDeductionDollars > 0
    ) {
      anyActiveExclusionOrDeduction = true;
    }

    totalLine45NetExclusionBig += BigInt(line45NetExclusionDollars);
    totalHousingDeductionBig += BigInt(housingDeductionDollars);
    totalNetExcludedForMagiBig += BigInt(netExcludedForeignIncomeDollars);

    computedFilings.push(
      Object.freeze({
        owner: filing.owner,
        qualifies: true,
        disqualificationReason: 'NONE',
        housingLocalityCd: filing.housingLocalityCd,
        qualifyingDaysInTaxYear: filing.qualifyingDaysInTaxYear,
        proratedMaxExclusionDollars,
        foreignEarnedIncomeExclusionDollars,
        proratedHousingBaseDollars,
        proratedHousingLimitDollars,
        housingExclusionDollars,
        housingDeductionDollars,
        disallowedAllocableDeductionsDollars,
        netExcludedForeignIncomeDollars,
      })
    );
  }

  const schedule1Line8dExclusionDollars = wholeDollarsFromBigInt(-totalLine45NetExclusionBig);
  const schedule1Line24jHousingDeductionDollars = wholeDollarsFromBigInt(totalHousingDeductionBig);
  const totalNetExcludedForMagiAndFeitwDollars = wholeDollarsFromBigInt(
    totalNetExcludedForMagiBig
  );
  const isAttached = anyActiveExclusionOrDeduction;
  const barsRefundableActc = isAttached;

  const result: ComputedForm2555Tier3 = Object.freeze({
    isAttached,
    filings: Object.freeze(computedFilings),
    schedule1Line8dExclusionDollars,
    schedule1Line24jHousingDeductionDollars,
    totalNetExcludedForMagiAndFeitwDollars,
    barsRefundableActc,
  });

  if (record !== undefined && isAttached) {
    const maxExclAuth = feieRules.maxExclusionDollars.authority;
    const housingBaseAuth = feieRules.housingBaseAnnualDollars.authority;

    for (const f of computedFilings) {
      if (!f.qualifies) {
        continue;
      }
      const ownerTag = f.owner.toLowerCase();
      const locAuth = feieRules.housingLimitByLocalityDollars[f.housingLocalityCd].authority;

      record(
        createDollarLineTrace({
          lineId: `f2555.${ownerTag}.proratedHousingLimit`,
          outputDollars: f.proratedHousingLimitDollars,
          inputs: [
            `form2555.${ownerTag}.housingLocalityCd`,
            `form2555.${ownerTag}.qualifyingDaysInTaxYear`,
          ],
          formulaId: 'f2555_prorated_housing_limit',
          authorityRef: withAuthorityLine(locAuth, 'Form 2555 Line 29b / 31'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: `f2555.${ownerTag}.proratedHousingBase`,
          outputDollars: f.proratedHousingBaseDollars,
          inputs: [`form2555.${ownerTag}.qualifyingDaysInTaxYear`],
          formulaId: 'f2555_prorated_housing_base',
          authorityRef: withAuthorityLine(housingBaseAuth, 'Form 2555 Line 32'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: `f2555.${ownerTag}.housingExclusion`,
          outputDollars: f.housingExclusionDollars,
          inputs: [
            `f2555.${ownerTag}.proratedHousingLimit`,
            `f2555.${ownerTag}.proratedHousingBase`,
            `form2555.${ownerTag}.employerProvidedHousingCents`,
          ],
          formulaId: 'f2555_line36_housing_exclusion',
          authorityRef: withAuthorityLine(locAuth, 'Form 2555 Line 36'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: `f2555.${ownerTag}.proratedMaxExclusion`,
          outputDollars: f.proratedMaxExclusionDollars,
          inputs: [`form2555.${ownerTag}.qualifyingDaysInTaxYear`],
          formulaId: 'f2555_line39_prorated_max_exclusion',
          authorityRef: withAuthorityLine(maxExclAuth, 'Form 2555 Line 39'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: `f2555.${ownerTag}.feieExclusion`,
          outputDollars: f.foreignEarnedIncomeExclusionDollars,
          inputs: [
            `f2555.${ownerTag}.proratedMaxExclusion`,
            `f2555.${ownerTag}.housingExclusion`,
          ],
          formulaId: 'f2555_line42_feie_exclusion',
          authorityRef: withAuthorityLine(maxExclAuth, 'Form 2555 Line 42'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: `f2555.${ownerTag}.disallowedDeductions`,
          outputDollars: f.disallowedAllocableDeductionsDollars,
          inputs: [
            `f2555.${ownerTag}.feieExclusion`,
            `f2555.${ownerTag}.housingExclusion`,
            `form2555.${ownerTag}.allocableDeductionsCents`,
          ],
          formulaId: 'f2555_line44_disallowed_allocable_deductions',
          authorityRef: withAuthorityLine(maxExclAuth, 'Form 2555 Line 44'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: `f2555.${ownerTag}.housingDeduction`,
          outputDollars: f.housingDeductionDollars,
          inputs: [
            `f2555.${ownerTag}.proratedHousingLimit`,
            `f2555.${ownerTag}.proratedHousingBase`,
            `f2555.${ownerTag}.housingExclusion`,
          ],
          formulaId: 'f2555_line50_housing_deduction',
          authorityRef: withAuthorityLine(locAuth, 'Form 2555 Line 50 / Schedule 1 Line 24j'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: `f2555.${ownerTag}.netExcluded`,
          outputDollars: f.netExcludedForeignIncomeDollars,
          inputs: [
            `f2555.${ownerTag}.feieExclusion`,
            `f2555.${ownerTag}.housingExclusion`,
            `f2555.${ownerTag}.disallowedDeductions`,
            `f2555.${ownerTag}.housingDeduction`,
          ],
          formulaId: 'f2555_net_excluded_foreign_income',
          authorityRef: withAuthorityLine(maxExclAuth, 'Form 2555 Lines 45 & 50'),
        })
      );
    }

    record(
      createDollarLineTrace({
        lineId: 'f2555.sch1Line8d',
        outputDollars: schedule1Line8dExclusionDollars,
        inputs: computedFilings
          .filter((f) => f.qualifies)
          .map((f) => `f2555.${f.owner.toLowerCase()}.netExcluded`),
        formulaId: 'f2555_schedule1_line8d_negative_exclusion',
        authorityRef: withAuthorityLine(maxExclAuth, 'Schedule 1 Line 8d'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f2555.sch1Line24j',
        outputDollars: schedule1Line24jHousingDeductionDollars,
        inputs: computedFilings
          .filter((f) => f.qualifies)
          .map((f) => `f2555.${f.owner.toLowerCase()}.housingDeduction`),
        formulaId: 'f2555_schedule1_line24j_housing_deduction',
        authorityRef: withAuthorityLine(housingBaseAuth, 'Schedule 1 Line 24j'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f2555.totalNetExcluded',
        outputDollars: totalNetExcludedForMagiAndFeitwDollars,
        inputs: ['f2555.sch1Line8d', 'f2555.sch1Line24j'],
        formulaId: 'f2555_total_net_excluded_for_magi_and_feitw',
        authorityRef: withAuthorityLine(maxExclAuth, 'FEITW Line 2a / MAGI Add-Back'),
      })
    );
  }

  return result;
}

/**
 * Evaluates the IRC § 911(f) Foreign Earned Income Tax Worksheet (FEITW), stacking
 * `netExcludedForeignIncomeDollars` beneath Form 1040 Line 15 `taxableIncomeDollars`:
 * - Regular Tax Table (`< $100,000`) / Tax Computation Worksheet (`>= $100,000`)
 * - Qualified Dividends and Capital Gain Tax Worksheet (`QDCGTW`)
 * - 47-line Schedule D Tax Worksheet (`25%` § 1250 & `28%` collectibles)
 * - IRC § 911(f)(2) capital-gain excess adjustment when preferential income exceeds taxable income.
 */
export function computeFeitwTaxTier3(params: FeitwTaxTier3Params): ComputedFeitwTaxTier3 {
  const { filingStatus, ruleset } = params;
  const feitwAuth = withAuthorityLine(
    ruleset.foreignEarnedIncome.maxExclusionDollars.authority,
    'Foreign Earned Income Tax Worksheet (IRC § 911(f))'
  );

  const line1 = maxDollars(ZERO_DOLLARS, params.taxableIncomeDollars);
  const line2a = maxDollars(ZERO_DOLLARS, params.netExcludedForeignIncomeDollars);
  const line2b = maxDollars(ZERO_DOLLARS, params.relatedDisallowedDeductionsDollars ?? ZERO_DOLLARS);
  const line2c = maxDollars(ZERO_DOLLARS, subDollars(line2a, line2b));
  const line3 = addDollars(line1, line2c);

  // Line 5: Regular tax on Line 2c only (Tax Table < $100k, Tax Computation Worksheet >= $100k)
  const line5Reg = computeRegularTax(line2c, filingStatus, ruleset);
  const line5 = line5Reg.taxDollars;

  let line4 = line5;
  let line4RawCents: Cents = line5Reg.rawValueCents;
  let line4Method: FeitwLine4Method = line5Reg.method;
  let capitalGainExcessDollars = ZERO_DOLLARS;

  if (line1 > 0) {
    const qualDivs = maxDollars(ZERO_DOLLARS, params.qualifiedDividendsDollars ?? ZERO_DOLLARS);
    const schD15 = maxDollars(ZERO_DOLLARS, params.scheduleDLine15Dollars ?? ZERO_DOLLARS);
    const schD16 = maxDollars(ZERO_DOLLARS, params.scheduleDLine16Dollars ?? ZERO_DOLLARS);
    const schD18 = maxDollars(ZERO_DOLLARS, params.scheduleDLine18Dollars ?? ZERO_DOLLARS);
    const schD19 = maxDollars(ZERO_DOLLARS, params.scheduleDLine19Dollars ?? ZERO_DOLLARS);
    const f4952Line4g = maxDollars(ZERO_DOLLARS, params.form4952Line4gDollars ?? ZERO_DOLLARS);
    const f4952Line4e = maxDollars(ZERO_DOLLARS, params.form4952Line4eDollars ?? ZERO_DOLLARS);

    const line7MinSchD15And16 = minDollars(schD15, schD16);
    const useSchDWorksheet =
      Boolean(params.requiresScheduleDTaxWorksheet) || schD18 > 0 || schD19 > 0;
    const rawQdcgtwCapGain =
      params.capitalGainDistributionsDollars !== undefined
        ? maxDollars(ZERO_DOLLARS, params.capitalGainDistributionsDollars)
        : line7MinSchD15And16;

    if (useSchDWorksheet && (qualDivs > 0 || line7MinSchD15And16 > 0)) {
      const line5Net4952Excess = maxDollars(ZERO_DOLLARS, subDollars(f4952Line4g, f4952Line4e));
      const line6EligibleQualDivs = maxDollars(
        ZERO_DOLLARS,
        subDollars(qualDivs, line5Net4952Excess)
      );
      const line8Min4952 = minDollars(f4952Line4g, f4952Line4e);
      const line9EligibleNetCapGain = maxDollars(
        ZERO_DOLLARS,
        subDollars(line7MinSchD15And16, line8Min4952)
      );
      const line10TotalPref = addDollars(line6EligibleQualDivs, line9EligibleNetCapGain);

      // IRC § 911(f)(2) capital gain excess: max(0, Schedule D WS Line 10 - Form 1040 Line 15)
      capitalGainExcessDollars =
        line2c > 0 ? maxDollars(ZERO_DOLLARS, subDollars(line10TotalPref, line1)) : ZERO_DOLLARS;

      let adjustedQualDivs = qualDivs;
      let adjustedLine9 = line9EligibleNetCapGain;

      if (capitalGainExcessDollars > 0) {
        const reducedFromLine9 = minDollars(adjustedLine9, capitalGainExcessDollars);
        adjustedLine9 = subDollars(adjustedLine9, reducedFromLine9);
        const remainingExcess = subDollars(capitalGainExcessDollars, reducedFromLine9);
        if (remainingExcess > 0) {
          adjustedQualDivs = maxDollars(ZERO_DOLLARS, subDollars(adjustedQualDivs, remainingExcess));
        }
      }

      const adjustedLine7 = addDollars(adjustedLine9, line8Min4952);
      const ws = computeScheduleDTaxWorksheet({
        taxableIncomeDollars: line3,
        qualifiedDividendsDollars: adjustedQualDivs,
        scheduleDLine15Dollars: adjustedLine7,
        scheduleDLine16Dollars: adjustedLine7,
        scheduleDLine18Dollars: schD18,
        scheduleDLine19Dollars: schD19,
        form4952Line4gDollars: f4952Line4g,
        form4952Line4eDollars: f4952Line4e,
        filingStatus,
        ruleset,
      });

      line4 = ws.line47FinalTaxDollars;
      line4RawCents = ws.finalTaxRawCents;
      line4Method = 'SCHEDULE_D_TAX_WORKSHEET';
    } else if (!useSchDWorksheet && (qualDivs > 0 || rawQdcgtwCapGain > 0)) {
      const rawPref = addDollars(qualDivs, rawQdcgtwCapGain);

      // IRC § 911(f)(2) capital gain excess: max(0, QDCGTW Line 4 - Form 1040 Line 15)
      capitalGainExcessDollars =
        line2c > 0 ? maxDollars(ZERO_DOLLARS, subDollars(rawPref, line1)) : ZERO_DOLLARS;

      let adjustedCapGain = rawQdcgtwCapGain;
      let adjustedQualDivs = qualDivs;

      if (capitalGainExcessDollars > 0) {
        const reducedFromCapGain = minDollars(adjustedCapGain, capitalGainExcessDollars);
        adjustedCapGain = subDollars(adjustedCapGain, reducedFromCapGain);
        const remainingExcess = subDollars(capitalGainExcessDollars, reducedFromCapGain);
        if (remainingExcess > 0) {
          adjustedQualDivs = maxDollars(ZERO_DOLLARS, subDollars(adjustedQualDivs, remainingExcess));
        }
      }

      const qdcgtw = computeQdcgtw({
        taxableIncomeDollars: line3,
        qualifiedDividendsDollars: adjustedQualDivs,
        capitalGainDistributionsDollars: adjustedCapGain,
        filingStatus,
        ruleset,
      });

      line4 = qdcgtw.line25FinalTaxDollars;
      line4RawCents = qdcgtw.finalTaxRawCents;
      line4Method = 'QDCGTW';
    } else {
      const line4Reg = computeRegularTax(line3, filingStatus, ruleset);
      line4 = line4Reg.taxDollars;
      line4RawCents = line4Reg.rawValueCents;
      line4Method = line4Reg.method;
    }
  }

  const line6FinalTaxDollars = maxDollars(ZERO_DOLLARS, subDollars(line4, line5));
  const finalTaxRawCents = line1 <= 0 ? ZERO_CENTS : dollarsToCents(line6FinalTaxDollars);
  const capitalGainExcessApplied = capitalGainExcessDollars > 0;

  if (params.record !== undefined && line2c > 0) {
    params.record(
      createDollarLineTrace({
        lineId: 'feitw.line1',
        outputDollars: line1,
        inputs: ['f1040.line15'],
        formulaId: 'feitw_taxable_income',
        authorityRef: withAuthorityLine(feitwAuth, 'FEITW Line 1'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'feitw.line2c',
        outputDollars: line2c,
        inputs: ['f2555.totalNetExcluded'],
        formulaId: 'feitw_net_excluded_addback',
        authorityRef: withAuthorityLine(feitwAuth, 'FEITW Line 2c'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'feitw.line3',
        outputDollars: line3,
        inputs: ['feitw.line1', 'feitw.line2c'],
        formulaId: 'feitw_stacked_taxable_income',
        authorityRef: withAuthorityLine(feitwAuth, 'FEITW Line 3'),
      })
    );
    params.record(
      createRoundedLineTrace({
        lineId: 'feitw.line4',
        rawValueCents: line4RawCents,
        outputDollars: line4,
        inputs: ['feitw.line3'],
        formulaId: capitalGainExcessApplied
          ? `feitw_line4_${line4Method.toLowerCase()}_sec911f2_excess`
          : `feitw_line4_${line4Method.toLowerCase()}`,
        authorityRef: withAuthorityLine(feitwAuth, 'FEITW Line 4'),
      })
    );
    params.record(
      createRoundedLineTrace({
        lineId: 'feitw.line5',
        rawValueCents: line5Reg.rawValueCents,
        outputDollars: line5,
        inputs: ['feitw.line2c'],
        formulaId: `feitw_line5_${line5Reg.method.toLowerCase()}`,
        authorityRef: withAuthorityLine(feitwAuth, 'FEITW Line 5'),
      })
    );
    params.record(
      createRoundedLineTrace({
        lineId: 'feitw.line6',
        rawValueCents: finalTaxRawCents,
        outputDollars: line6FinalTaxDollars,
        inputs: ['feitw.line4', 'feitw.line5'],
        formulaId: 'feitw_line6_final_tax',
        authorityRef: withAuthorityLine(feitwAuth, 'FEITW Line 6 / Form 1040 Line 16'),
      })
    );
  }

  return Object.freeze({
    line1TaxableIncomeDollars: line1,
    line2aNetExcludedForeignIncomeDollars: line2a,
    line2bRelatedDisallowedDeductionsDollars: line2b,
    line2cNetExcludedAddBackDollars: line2c,
    line3CombinedIncomeDollars: line3,
    line4CombinedTaxDollars: line4,
    line4Method,
    line5TaxOnExcludedDollars: line5,
    line5Method: line5Reg.method,
    line6FinalTaxDollars,
    finalTaxRawCents,
    capitalGainExcessApplied,
    capitalGainExcessDollars,
    authorityRef: feitwAuth,
  });
}
