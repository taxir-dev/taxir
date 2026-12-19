import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  centsFromBigInt,
  getRuleset,
  maxDollars,
  minDollars,
  multiplyDollarsByRationalToDollars,
  roundCentsToDollars,
  subDollars,
  type ComputedFederalReturn,
  type ComputedForm2555Tier3,
  type ComputedSchedule8812Tier1,
  type DependentRelationshipCd,
  type Form2555Filing,
  type LintFinding,
  type TaxIRReturnInput,
  type TaxYearRuleset,
  type WholeDollars,
} from '@taxir/core';
import { form1040Authority } from '../authorities.js';

/** Frozen Wave 4 Form 2555 FEIE & Totalization lint codes emitted by `evaluateTier3Feie2555Lint`. */
export const TIER3_FEIE_2555_LINT_CODES = [
  'ERR_FORM_2555_US_GOVT_DISQUALIFIED',
  'ERR_FORM_2555_PPT_DAYS_BELOW_330',
  'ERR_FORM_2555_REVOKED_WITHIN_5_YEARS',
  'INFO_FORM_2555_FEITW_STACKING_APPLIED',
  'INFO_FORM_2555_ACTC_BARRED',
  'INFO_TOTALIZATION_SE_EXEMPTION_APPLIED',
] as const;

export type Tier3Feie2555LintCode = (typeof TIER3_FEIE_2555_LINT_CODES)[number];

/** Structured diagnostic emitted by Tier 3 Form 2555 FEIE & Totalization lint rules. */
export interface Tier3Feie2555LintFinding extends Omit<LintFinding, 'code'> {
  readonly code: Tier3Feie2555LintCode;
}

/** Optional lightweight precomputed context accepted by `evaluateTier3Feie2555Lint`. */
export interface Tier3Feie2555LintContext {
  readonly form2555?: ComputedForm2555Tier3;
  readonly schedule8812?: ComputedSchedule8812Tier1;
  readonly taxableIncomeLine15Dollars?: WholeDollars;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

const QUALIFYING_CHILD_RELATIONSHIPS: ReadonlySet<DependentRelationshipCd> = new Set([
  'CHILD',
  'STEPCHILD',
  'FOSTER_CHILD',
  'SIBLING',
  'GRANDCHILD',
]);

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function parseIsoDateToEpochDayBigInt(isoDate: string): bigint | null {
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

function inclusiveDaysBetweenIsoDates(startIso: string, endIso: string): number {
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

function computeTravelLogForeignDays(filing: Form2555Filing, defaultPeriodDays: number): number {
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

function isPptDaysBelow330(
  filing: Form2555Filing,
  taxYear: number,
  daysInTaxYear: number,
  pptRequiredForeignDays: number
): { readonly failed: boolean; readonly observedDays: number } {
  if (filing.qualificationTest !== 'PHYSICAL_PRESENCE') {
    return { failed: false, observedDays: filing.qualifyingDaysInTaxYear };
  }

  if (filing.travelLog.length > 0) {
    const foreignDays = computeTravelLogForeignDays(filing, daysInTaxYear);
    return {
      failed: foreignDays < pptRequiredForeignDays || filing.qualifyingDaysInTaxYear <= 0,
      observedDays: foreignDays,
    };
  }

  if (filing.qualifyingDaysInTaxYear <= 0) {
    return { failed: true, observedDays: 0 };
  }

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
      return {
        failed: spanDays < pptRequiredForeignDays,
        observedDays: spanDays,
      };
    }
    return { failed: false, observedDays: filing.qualifyingDaysInTaxYear };
  }

  return {
    failed: filing.qualifyingDaysInTaxYear < pptRequiredForeignDays,
    observedDays: filing.qualifyingDaysInTaxYear,
  };
}

function isComputedFederalReturn(
  value: ComputedFederalReturn | Tier3Feie2555LintContext | undefined
): value is ComputedFederalReturn {
  return value !== undefined && 'forms' in value && 'hashes' in value;
}

function normalizeContext(
  value: ComputedFederalReturn | Tier3Feie2555LintContext | undefined
): Tier3Feie2555LintContext | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (isComputedFederalReturn(value)) {
    return {
      form2555: value.forms.form2555,
      schedule8812: value.forms.schedule8812,
      taxableIncomeLine15Dollars: value.forms.f1040.line15TaxableIncome,
    };
  }
  return value;
}

interface StandaloneForm2555Estimate {
  readonly hasActiveExclusionOrDeduction: boolean;
  readonly netExcludedDollars: WholeDollars;
  readonly estimatedTaxableIncomeDollars: WholeDollars;
}

function estimateStandaloneForm2555(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): StandaloneForm2555Estimate {
  const filings = input.form2555 ?? [];
  if (filings.length === 0) {
    return {
      hasActiveExclusionOrDeduction: false,
      netExcludedDollars: ZERO_DOLLARS,
      estimatedTaxableIncomeDollars: ZERO_DOLLARS,
    };
  }

  const feieRules = ruleset.foreignEarnedIncome;
  const maxAnnualExclusion = feieRules.maxExclusionDollars.value;
  const annualHousingBase = feieRules.housingBaseAnnualDollars.value;
  const daysInTaxYear = feieRules.daysInTaxYear.value;
  const pptRequired = feieRules.pptRequiredForeignDays.value;
  const daysInTaxYearBig = BigInt(daysInTaxYear);

  let netExcludedDollars = ZERO_DOLLARS;
  let hasActive = false;
  let f2555WagesAndHousingTotal = ZERO_DOLLARS;
  let f2555SeTotal = ZERO_DOLLARS;

  for (const filing of filings) {
    if (filing.employerTypeCd === 'US_GOVT') {
      continue;
    }
    if (filing.revokedPriorFeieWithin5YearsInd) {
      continue;
    }
    if (filing.qualifyingDaysInTaxYear <= 0) {
      continue;
    }
    if (isPptDaysBelow330(filing, input.taxYear, daysInTaxYear, pptRequired).failed) {
      continue;
    }

    const prorationDaysBig = BigInt(Math.min(filing.qualifyingDaysInTaxYear, daysInTaxYear));
    const employerProvided = roundCentsToDollars(
      addCents(filing.foreignEmployerWagesCents, filing.employerProvidedHousingCents)
    );
    const seDollars = roundCentsToDollars(filing.foreignSelfEmploymentIncomeCents);
    const totalFei = addDollars(employerProvided, seDollars);

    f2555WagesAndHousingTotal = addDollars(f2555WagesAndHousingTotal, employerProvided);
    f2555SeTotal = addDollars(f2555SeTotal, seDollars);

    const proratedMax = multiplyDollarsByRationalToDollars(
      maxAnnualExclusion,
      prorationDaysBig,
      daysInTaxYearBig
    );
    const proratedBase = multiplyDollarsByRationalToDollars(
      annualHousingBase,
      prorationDaysBig,
      daysInTaxYearBig
    );
    const annualLimit =
      filing.customAnnualHousingLimitDollars ??
      feieRules.housingLimitByLocalityDollars[filing.housingLocalityCd].value;
    const proratedLimit = multiplyDollarsByRationalToDollars(
      annualLimit,
      prorationDaysBig,
      daysInTaxYearBig
    );

    let housingAmount = ZERO_DOLLARS;
    let housingExclusion = ZERO_DOLLARS;
    if (filing.claimsHousingExclusionOrDeductionInd) {
      const effectiveExpCents =
        filing.qualifiedHousingExpensesCents > 0
          ? filing.qualifiedHousingExpensesCents
          : filing.employerProvidedHousingCents;
      const cappedExp = minDollars(roundCentsToDollars(effectiveExpCents), proratedLimit);
      housingAmount = maxDollars(ZERO_DOLLARS, subDollars(cappedExp, proratedBase));
      if (totalFei > 0 && employerProvided > 0 && housingAmount > 0) {
        housingExclusion =
          employerProvided >= totalFei
            ? minDollars(housingAmount, employerProvided)
            : minDollars(
                employerProvided,
                multiplyDollarsByRationalToDollars(
                  housingAmount,
                  BigInt(employerProvided),
                  BigInt(totalFei)
                )
              );
      }
    }

    const feieExclusion = minDollars(
      proratedMax,
      maxDollars(ZERO_DOLLARS, subDollars(totalFei, housingExclusion))
    );
    const grossExclusion = addDollars(housingExclusion, feieExclusion);
    const allocable = roundCentsToDollars(filing.allocableDeductionsCents);
    const disallowed =
      totalFei > 0 && grossExclusion > 0 && allocable > 0
        ? minDollars(
            allocable,
            multiplyDollarsByRationalToDollars(
              allocable,
              BigInt(grossExclusion),
              BigInt(totalFei)
            )
          )
        : ZERO_DOLLARS;
    const line45Net = maxDollars(ZERO_DOLLARS, subDollars(grossExclusion, disallowed));

    let housingDeduction = ZERO_DOLLARS;
    if (filing.claimsHousingExclusionOrDeductionInd) {
      housingDeduction = minDollars(
        maxDollars(ZERO_DOLLARS, subDollars(housingAmount, housingExclusion)),
        maxDollars(ZERO_DOLLARS, subDollars(totalFei, grossExclusion))
      );
    }

    if (feieExclusion > 0 || housingExclusion > 0 || housingDeduction > 0) {
      hasActive = true;
    }
    netExcludedDollars = addDollars(netExcludedDollars, addDollars(line45Net, housingDeduction));
  }

  const w2Dollars = roundCentsToDollars(
    addCents(...input.income.w2.map((slip) => slip.box1WagesCents))
  );
  const interestDollars = roundCentsToDollars(
    addCents(
      ...input.income.interest1099.map((slip) =>
        addCents(slip.box1InterestIncomeCents, slip.box3UsSavingsBondsTreasuryCents)
      )
    )
  );
  const dividendsDollars = roundCentsToDollars(
    addCents(...input.income.dividends1099.map((slip) => slip.box1aOrdinaryDividendsCents))
  );
  const capGainDistDollars = roundCentsToDollars(
    addCents(
      ...input.income.dividends1099.map((slip) => slip.box2aTotalCapitalGainDistributionsCents)
    )
  );
  let schDNetDollars = capGainDistDollars;
  if (input.income.capitalAssets !== undefined && input.income.capitalAssets.lots.length > 0) {
    let lotGainBig = 0n;
    for (const lot of input.income.capitalAssets.lots) {
      lotGainBig +=
        BigInt(lot.proceedsCents) -
        BigInt(lot.costBasisCents) +
        BigInt(lot.adjustmentAmtCents);
    }
    const netLotDollars = roundCentsToDollars(centsFromBigInt(lotGainBig));
    const combinedCap = addDollars(netLotDollars, capGainDistDollars);
    schDNetDollars = maxDollars(ZERO_DOLLARS, combinedCap);
  }

  const retirementDollars = roundCentsToDollars(
    addCents(
      ...input.income.retirement1099R.map((slip) =>
        slip.isRolloverInd ? ZERO_CENTS : slip.box2aTaxableAmountCents
      )
    )
  );

  let schCNetDollars = ZERO_DOLLARS;
  for (const biz of input.income.scheduleC) {
    const gross =
      BigInt(biz.grossReceiptsCents) -
      BigInt(biz.returnsAndAllowancesCents) -
      BigInt(biz.costOfGoodsSoldCents) +
      BigInt(biz.otherIncomeCents);
    const expenses =
      BigInt(biz.advertisingExpensesCents) +
      BigInt(biz.carAndTruckExpensesCents) +
      BigInt(biz.contractLaborExpensesCents) +
      BigInt(biz.insuranceExpensesCents) +
      BigInt(biz.interestExpensesCents) +
      BigInt(biz.legalAndProfessionalExpensesCents) +
      BigInt(biz.officeExpensesCents) +
      BigInt(biz.rentOrLeaseExpensesCents) +
      BigInt(biz.repairsAndMaintenanceCents) +
      BigInt(biz.suppliesExpensesCents) +
      BigInt(biz.taxesAndLicensesExpensesCents) +
      BigInt(biz.travelAndMealsDeductibleCents) +
      BigInt(biz.utilitiesExpensesCents) +
      BigInt(biz.wagesPaidExpenseCents) +
      BigInt(biz.otherExpensesCents);
    schCNetDollars = addDollars(
      schCNetDollars,
      roundCentsToDollars(centsFromBigInt(gross - expenses))
    );
  }

  const grossEarnedWages = maxDollars(w2Dollars, f2555WagesAndHousingTotal);
  const grossEarnedSe = maxDollars(schCNetDollars, f2555SeTotal);
  const grossIncome = addDollars(
    grossEarnedWages,
    grossEarnedSe,
    interestDollars,
    dividendsDollars,
    schDNetDollars,
    retirementDollars
  );
  const stdDed = ruleset.standardDeduction.baseByStatus[input.header.filingStatus].value;
  const estimatedAgi = subDollars(grossIncome, netExcludedDollars);
  const estimatedTaxableIncomeDollars = maxDollars(ZERO_DOLLARS, subDollars(estimatedAgi, stdDed));

  return {
    hasActiveExclusionOrDeduction: hasActive,
    netExcludedDollars,
    estimatedTaxableIncomeDollars,
  };
}

function hasEligibleQualifyingChildUnder17(
  input: TaxIRReturnInput,
  context?: Tier3Feie2555LintContext
): boolean {
  if (context?.schedule8812 !== undefined) {
    return context.schedule8812.qualifyingChildrenUnder17Count > 0;
  }

  if (input.header.qualifyingChildrenCount > 0) {
    return true;
  }

  const parentEligible =
    input.header.filingStatus === 'MFJ'
      ? input.header.taxpayerHasValidWorkSsnInd || input.header.spouseHasValidWorkSsnInd
      : input.header.taxpayerHasValidWorkSsnInd;
  if (!parentEligible) {
    return false;
  }

  return input.dependents.some(
    (dep) =>
      dep.usCitizenOrResidentInd &&
      QUALIFYING_CHILD_RELATIONSHIPS.has(dep.relationshipCd) &&
      dep.ageTierTaxYearEnd === 'under_17' &&
      dep.monthsLivedInHome > 6 &&
      !dep.providedOwnHalfSupportInd &&
      dep.hasValidWorkSsnInd
  );
}

/**
 * Emits `ERR_FORM_2555_US_GOVT_DISQUALIFIED` for each Form 2555 filing whose
 * employer is the U.S. government (`employerTypeCd === 'US_GOVT'`, IRC § 911(b)(1)(B)(ii)).
 */
export function checkForm2555UsGovtDisqualified(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): Tier3Feie2555LintFinding[] {
  const findings: Tier3Feie2555LintFinding[] = [];
  const filings = input.form2555 ?? [];

  filings.forEach((filing, idx) => {
    if (filing.employerTypeCd !== 'US_GOVT') {
      return;
    }

    findings.push({
      code: 'ERR_FORM_2555_US_GOVT_DISQUALIFIED',
      severity: 'ERROR',
      message: `Form 2555 (${filing.owner}) is disqualified because wages paid by the U.S. government or its agencies (employerTypeCd: "US_GOVT") are excluded from foreign earned income under IRC § 911(b)(1)(B)(ii).`,
      pointers: [`/form2555/${idx}/employerTypeCd`],
      blockedFormIds: ['F2555'],
      authorityRef: ruleset.foreignEarnedIncome.maxExclusionDollars.authority,
    });
  });

  return findings;
}

/**
 * Emits `ERR_FORM_2555_PPT_DAYS_BELOW_330` for each Physical Presence Test filing
 * failing to satisfy at least 330 full foreign days in a 12-month period (IRC § 911(d)(1)(B)).
 */
export function checkForm2555PptDaysBelow330(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): Tier3Feie2555LintFinding[] {
  const findings: Tier3Feie2555LintFinding[] = [];
  const filings = input.form2555 ?? [];
  const daysInTaxYear = ruleset.foreignEarnedIncome.daysInTaxYear.value;
  const pptRequired = ruleset.foreignEarnedIncome.pptRequiredForeignDays.value;

  filings.forEach((filing, idx) => {
    if (filing.qualificationTest !== 'PHYSICAL_PRESENCE') {
      return;
    }
    const check = isPptDaysBelow330(filing, input.taxYear, daysInTaxYear, pptRequired);
    if (!check.failed) {
      return;
    }

    const pointers = [`/form2555/${idx}/qualifyingDaysInTaxYear`];
    if (filing.travelLog.length > 0) {
      pointers.push(`/form2555/${idx}/travelLog`);
    } else if (filing.pptPeriodStartDt !== undefined && filing.pptPeriodEndDt !== undefined) {
      pointers.push(`/form2555/${idx}/pptPeriodStartDt`, `/form2555/${idx}/pptPeriodEndDt`);
    }

    findings.push({
      code: 'ERR_FORM_2555_PPT_DAYS_BELOW_330',
      severity: 'ERROR',
      message: `Form 2555 (${filing.owner}) fails the Physical Presence Test under IRC § 911(d)(1)(B): ${check.observedDays} qualifying foreign day(s) is below the required ${pptRequired} full foreign days.`,
      pointers,
      blockedFormIds: ['F2555'],
      authorityRef: ruleset.foreignEarnedIncome.pptRequiredForeignDays.authority,
    });
  });

  return findings;
}

/**
 * Emits `ERR_FORM_2555_REVOKED_WITHIN_5_YEARS` when a taxpayer revoked a prior
 * Form 2555 FEIE/housing election within the preceding 5 tax years (IRC § 911(e)(2)).
 */
export function checkForm2555RevokedWithin5Years(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): Tier3Feie2555LintFinding[] {
  const findings: Tier3Feie2555LintFinding[] = [];
  const filings = input.form2555 ?? [];

  filings.forEach((filing, idx) => {
    if (!filing.revokedPriorFeieWithin5YearsInd) {
      return;
    }

    findings.push({
      code: 'ERR_FORM_2555_REVOKED_WITHIN_5_YEARS',
      severity: 'ERROR',
      message: `Form 2555 (${filing.owner}) is barred because a prior foreign earned income exclusion election was revoked within the past 5 tax years without IRS consent (IRC § 911(e)(2)).`,
      pointers: [`/form2555/${idx}/revokedPriorFeieWithin5YearsInd`],
      blockedFormIds: ['F2555'],
      authorityRef: ruleset.foreignEarnedIncome.maxExclusionDollars.authority,
    });
  });

  return findings;
}

/**
 * Emits `INFO_FORM_2555_FEITW_STACKING_APPLIED` when an active Form 2555 exclusion
 * triggers IRC § 911(f) Foreign Earned Income Tax Worksheet stacking over positive taxable income.
 */
export function checkForm2555FeitwStackingApplied(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  context?: Tier3Feie2555LintContext
): Tier3Feie2555LintFinding | null {
  const standalone =
    context?.form2555 === undefined || context?.taxableIncomeLine15Dollars === undefined
      ? estimateStandaloneForm2555(input, ruleset)
      : undefined;

  const netExcludedDollars =
    context?.form2555 !== undefined
      ? context.form2555.totalNetExcludedForMagiAndFeitwDollars
      : standalone!.netExcludedDollars;
  const isAttached =
    context?.form2555 !== undefined
      ? context.form2555.isAttached
      : standalone!.hasActiveExclusionOrDeduction;
  const taxableIncomeDollars =
    context?.taxableIncomeLine15Dollars !== undefined
      ? context.taxableIncomeLine15Dollars
      : standalone!.estimatedTaxableIncomeDollars;

  if (!isAttached || netExcludedDollars <= 0 || taxableIncomeDollars <= 0) {
    return null;
  }

  return {
    code: 'INFO_FORM_2555_FEITW_STACKING_APPLIED',
    severity: 'INFO',
    message: `Form 2555 exclusion/housing add-back of $${netExcludedDollars.toLocaleString('en-US')} triggers IRC § 911(f) Foreign Earned Income Tax Worksheet stacking above taxable income ($${taxableIncomeDollars.toLocaleString('en-US')}).`,
    pointers: ['/form2555'],
    authorityRef: ruleset.foreignEarnedIncome.maxExclusionDollars.authority,
  };
}

/**
 * Emits `INFO_FORM_2555_ACTC_BARRED` when Form 2555 is attached with qualifying
 * children under age 17, barring the refundable Additional Child Tax Credit (IRC § 24(d)(3)).
 */
export function checkForm2555ActcBarred(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  context?: Tier3Feie2555LintContext
): Tier3Feie2555LintFinding | null {
  const barsActc =
    context?.form2555 !== undefined
      ? context.form2555.barsRefundableActc
      : estimateStandaloneForm2555(input, ruleset).hasActiveExclusionOrDeduction;

  if (!barsActc || !hasEligibleQualifyingChildUnder17(input, context)) {
    return null;
  }

  const pointers = ['/form2555'];
  if (input.dependents.length > 0) {
    pointers.push('/dependents');
  } else if (input.header.qualifyingChildrenCount > 0) {
    pointers.push('/header/qualifyingChildrenCount');
  }

  return {
    code: 'INFO_FORM_2555_ACTC_BARRED',
    severity: 'INFO',
    message:
      'Filing Form 2555 bars the refundable Additional Child Tax Credit (Schedule 8812 / Form 1040 Line 28) under IRC § 24(d)(3); only the nonrefundable Child Tax Credit remains available.',
    pointers,
    authorityRef: ruleset.childTaxCredit.actcMaxPerChildDollars.authority,
  };
}

/**
 * Emits `INFO_TOTALIZATION_SE_EXEMPTION_APPLIED` when self-employment tax is exempted
 * under a bilateral Social Security Totalization Agreement (`exemptTotalizationInd === true`).
 */
export function checkTotalizationSeExemptionApplied(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): Tier3Feie2555LintFinding | null {
  if (input.selfEmployment?.exemptTotalizationInd !== true) {
    return null;
  }

  const countryCd = input.selfEmployment.totalizationCountryCd;
  const pointers = ['/selfEmployment/exemptTotalizationInd'];
  if (countryCd !== undefined) {
    pointers.push('/selfEmployment/totalizationCountryCd');
  }

  const countryDetail =
    countryCd !== undefined ? ` with ${countryCd}` : '';

  return {
    code: 'INFO_TOTALIZATION_SE_EXEMPTION_APPLIED',
    severity: 'INFO',
    message: `Self-employment tax (Schedule SE) is exempted under a U.S. Social Security Totalization Agreement${countryDetail} (IRC § 1401(c)); retain a valid Certificate of Coverage.`,
    pointers,
    authorityRef: form1040Authority(
      input.taxYear,
      'IRC § 1401(c); Schedule SE Instructions (Totalization Agreement Exemption)',
      'Schedule SE Line 4a'
    ),
  };
}

/**
 * Evaluates all Wave 4 Tier 3 Form 2555 FEIE, Foreign Housing, FEITW stacking,
 * ACTC bar, and Totalization self-employment exemption lint rules.
 */
export function evaluateTier3Feie2555Lint(
  input: TaxIRReturnInput,
  computed?: ComputedFederalReturn | Tier3Feie2555LintContext,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear)
): Tier3Feie2555LintFinding[] {
  const context = normalizeContext(computed);
  const findings: Tier3Feie2555LintFinding[] = [];

  findings.push(...checkForm2555UsGovtDisqualified(input, ruleset));
  findings.push(...checkForm2555PptDaysBelow330(input, ruleset));
  findings.push(...checkForm2555RevokedWithin5Years(input, ruleset));

  const feitw = checkForm2555FeitwStackingApplied(input, ruleset, context);
  if (feitw !== null) {
    findings.push(feitw);
  }

  const actcBar = checkForm2555ActcBarred(input, ruleset, context);
  if (actcBar !== null) {
    findings.push(actcBar);
  }

  const totalization = checkTotalizationSeExemptionApplied(input, ruleset);
  if (totalization !== null) {
    findings.push(totalization);
  }

  return findings;
}
