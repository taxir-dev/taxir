import type {
  Cents,
  ComputedForm4562Tier5,
  ComputedScheduleEPropertyTier2,
  ComputedScheduleETier2,
  Form4562Depreciation,
  OwnerRole,
  RentalPropertyType,
  RentalRef,
  ScheduleERentalProperty,
  TaxIRReturnInput,
  TaxYear,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  centsFromBigInt,
  compareUtf16CodeUnits,
  dollarsToCents,
  evaluateRentalInsuranceCoverage,
  getRuleset,
  minCents,
  roundCentsToDollars,
  subCents,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import {
  createDollarLineTrace,
  createRoundedLineTrace,
  withAuthorityLine,
} from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { computeForm4562Tier5 } from './f4562.js';

/** Official IRS Schedule E Part I direct property column limit (Columns A, B, C) before overflow statement. */
export const SCHEDULE_E_DIRECT_PROPERTY_LIMIT = 3 as const;

const DE_MINIMIS_RENTAL_DAYS_EXCLUSIVE = 15;
const MIN_PERSONAL_USE_DAYS_THRESHOLD = 14;

/** Minimal input slice required by `computeScheduleETier2` (strict supertype of `TaxIRReturnInput`). */
export type ScheduleEInputSlice = Pick<TaxIRReturnInput, 'taxYear'> & {
  readonly income: Pick<TaxIRReturnInput['income'], 'scheduleERentals'>;
};

/** Input parameters for standalone Schedule E Part I + Form 4562 evaluation. */
export interface StandaloneScheduleERentalParams {
  readonly taxYear: TaxYear;
  readonly scheduleERentals: readonly ScheduleERentalProperty[];
  readonly depreciation4562?: Form4562Depreciation;
  readonly ruleset?: TaxYearRuleset;
  readonly record?: AuditTraceRecorder;
}

/** Result returned by `evaluateScheduleERentalStandalone`. */
export interface StandaloneScheduleERentalResult {
  readonly taxYear: TaxYear;
  readonly form4562: ComputedForm4562Tier5;
  readonly scheduleE: ScheduleETier2Result;
  readonly unresolvedLines: readonly string[];
}

/** Detailed per-property Schedule E Part I result preserving exact cents and IRC § 280A metadata. */
export interface ScheduleEPropertyDetailTier2 extends ComputedScheduleEPropertyTier2 {
  readonly rental_ref: RentalRef;
  readonly owner: OwnerRole;
  readonly propertyType: RentalPropertyType;
  readonly fairRentalDays: number;
  readonly personalUseDays: number;
  readonly activeParticipationInd: boolean;
  readonly realEstateProfessionalInd: boolean;
  readonly newCurrentYearDepreciableAssetInd: boolean;
  readonly rawRentsReceivedCents: Cents;
  readonly reportableRentsReceivedCents: Cents;
  readonly deductibleInsuranceCents: Cents;
  readonly nonCurrentYearInsuranceCents: Cents;
  readonly deductibleInsuranceDollars: WholeDollars;
  readonly nonCurrentYearInsuranceDollars: WholeDollars;
  readonly insuranceCoveragePeriodUnresolved: boolean;
  readonly rawExpensesIncludingDepreciationCents: Cents;
  readonly deductibleExpensesIncludingDepreciationCents: Cents;
  readonly netIncomeOrLossBeforePalCents: Cents;
  readonly priorYearUnallowedLossCents: Cents;
  readonly sec280APersonalUseThresholdDays: number;
  readonly isPersonalUseResidence: boolean;
  readonly isDeMinimis15DayExcluded: boolean;
  readonly sec280ALossLimited: boolean;
  readonly sec280ADisallowedExpenseCarryforwardCents: Cents;
  readonly sec280ADisallowedExpenseCarryforwardDollars: WholeDollars;
}

/** Complete Schedule E Part I compilation output including property counts, flags, and Schedule 1 Line 5 candidate. */
export interface ScheduleETier2Result extends ComputedScheduleETier2 {
  readonly summary: ComputedScheduleETier2;
  readonly propertyDetails: readonly ScheduleEPropertyDetailTier2[];
  readonly propertyCount: number;
  readonly directSlotPropertyCount: number;
  readonly overflowPropertyCount: number;
  readonly qualifiesAsRealEstatePro: boolean;
  readonly activelyParticipatesInRental: boolean;
  readonly schedule1Line5CandidateDollars: WholeDollars;
  readonly totalSec280ADisallowedExpenseCarryforwardDollars: WholeDollars;
  readonly totalPriorYearUnallowedPropertyLossDollars: WholeDollars;
}

/** Returns `true` when `propertyType` represents a dwelling unit eligible for IRC § 280A residence rules. */
export function isScheduleEDwellingPropertyType(propertyType: RentalPropertyType): boolean {
  return propertyType !== 'COMMERCIAL' && propertyType !== 'LAND' && propertyType !== 'ROYALTIES';
}

/**
 * Computes the IRC § 280A(d)(1) personal-use residence day threshold:
 * `max(14, trunc(fairRentalDays * 10%))` using exact `BigInt` integer division.
 */
export function computeSec280APersonalUseThresholdDays(fairRentalDays: number): number {
  const tenPercentTruncated = Number(BigInt(fairRentalDays) / 10n);
  return Math.max(MIN_PERSONAL_USE_DAYS_THRESHOLD, tenPercentTruncated);
}

/**
 * Sums all 15 Schedule E Part I expense lines (Lines 5–19, including Line 18 depreciation) in exact `Cents`.
 * When `taxYear` is supplied, Line 9 insurance is prorated via `evaluateRentalInsuranceCoverage`.
 */
export function computeScheduleEPropertyExpensesCents(
  prop: ScheduleERentalProperty,
  taxYear?: TaxYear
): Cents {
  const insuranceCents =
    taxYear !== undefined
      ? evaluateRentalInsuranceCoverage({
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
        }).deductibleInsuranceCents
      : prop.insuranceCents;

  return centsFromBigInt(
    BigInt(prop.advertisingCents) +
      BigInt(prop.autoAndTravelCents) +
      BigInt(prop.cleaningAndMaintenanceCents) +
      BigInt(prop.commissionsCents) +
      BigInt(insuranceCents) +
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

/**
 * Computes Tier 2 Schedule E Part I per-property and aggregate rental/royalty income or loss
 * before Form 8582 PAL limitations, enforcing IRC § 280A(d)(1) / (c)(5) / (g) vacation-home rules
 * and IRS Pub. 527 insurance coverage-period allocation in exact integer cents, and tracking
 * overflow statement threshold (`> 3` properties) and unresolved evidence taint.
 */
export function computeScheduleETier2(
  input: ScheduleEInputSlice,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  record?: AuditTraceRecorder,
  form4562?: ComputedForm4562Tier5
): ScheduleETier2Result {
  const sortedProperties = [...input.income.scheduleERentals].sort((a, b) =>
    compareUtf16CodeUnits(a.rental_ref, b.rental_ref)
  );

  const directPropertyLimit = ruleset.passiveRental.scheduleEDirectPropertyLimit.value;
  const schEAuth = ruleset.capabilityManifest.forms.SCH_E.authority;
  const directLimitAuth = ruleset.passiveRental.scheduleEDirectPropertyLimit.authority;

  const summaryProperties: ComputedScheduleEPropertyTier2[] = [];
  const propertyDetails: ScheduleEPropertyDetailTier2[] = [];
  const netDollarsList: WholeDollars[] = [];
  const sec280ACarryforwardList: WholeDollars[] = [];
  const priorYearUnallowedList: WholeDollars[] = [];
  const unresolvedLines: string[] = [];

  let activeReportablePropertyCount = 0;

  for (const prop of sortedProperties) {
    const rawRentsReceivedCents = prop.rentsReceivedCents;
    const insuranceEval = evaluateRentalInsuranceCoverage({
      insuranceCents: prop.insuranceCents,
      taxYear: input.taxYear,
      ...(prop.insuranceCoverageStartDate !== undefined
        ? { coverageStartDate: prop.insuranceCoverageStartDate }
        : {}),
      ...(prop.insuranceCoverageEndDate !== undefined
        ? { coverageEndDate: prop.insuranceCoverageEndDate }
        : {}),
      ...(prop.insuranceCoveragePeriodUnverifiedInd !== undefined
        ? { coveragePeriodUnverifiedInd: prop.insuranceCoveragePeriodUnverifiedInd }
        : {}),
    });
    const deductibleInsuranceCents = insuranceEval.deductibleInsuranceCents;
    const nonCurrentYearInsuranceCents = insuranceEval.nonCurrentYearInsuranceCents;
    const deductibleInsuranceDollars = roundCentsToDollars(deductibleInsuranceCents);
    const nonCurrentYearInsuranceDollars = roundCentsToDollars(nonCurrentYearInsuranceCents);

    const f4562DepDollars = form4562?.byRentalRef[prop.rental_ref] ?? ZERO_DOLLARS;
    const baseExpensesCents = computeScheduleEPropertyExpensesCents(prop, input.taxYear);
    const rawExpensesIncludingDepreciationCents =
      f4562DepDollars > 0
        ? addCents(baseExpensesCents, dollarsToCents(f4562DepDollars))
        : baseExpensesCents;

    const sec280APersonalUseThresholdDays = computeSec280APersonalUseThresholdDays(
      prop.fairRentalDays
    );
    const isDwelling = isScheduleEDwellingPropertyType(prop.propertyType);
    const isPersonalUseResidence =
      isDwelling && prop.personalUseDays > sec280APersonalUseThresholdDays;

    // IRC § 280A(g): residence rented < 15 days -> exclude rental income & disallow deductions (no carryforward).
    const isDeMinimis15DayExcluded =
      isPersonalUseResidence && prop.fairRentalDays < DE_MINIMIS_RENTAL_DAYS_EXCLUSIVE;

    let reportableRentsReceivedCents: Cents;
    let deductibleExpensesIncludingDepreciationCents: Cents;
    let sec280ALossLimited = false;
    let sec280ADisallowedExpenseCarryforwardCents: Cents = ZERO_CENTS;

    if (isDeMinimis15DayExcluded) {
      reportableRentsReceivedCents = ZERO_CENTS;
      deductibleExpensesIncludingDepreciationCents = ZERO_CENTS;
    } else if (isPersonalUseResidence) {
      // IRC § 280A(c)(5): deductions limited to gross rental receipts; excess carries forward.
      reportableRentsReceivedCents = rawRentsReceivedCents;
      deductibleExpensesIncludingDepreciationCents = minCents(
        rawExpensesIncludingDepreciationCents,
        reportableRentsReceivedCents
      );
      if (rawExpensesIncludingDepreciationCents > reportableRentsReceivedCents) {
        sec280ALossLimited = true;
        sec280ADisallowedExpenseCarryforwardCents = subCents(
          rawExpensesIncludingDepreciationCents,
          deductibleExpensesIncludingDepreciationCents
        );
      }
    } else {
      reportableRentsReceivedCents = rawRentsReceivedCents;
      deductibleExpensesIncludingDepreciationCents = rawExpensesIncludingDepreciationCents;
    }

    const netIncomeOrLossBeforePalCents = subCents(
      reportableRentsReceivedCents,
      deductibleExpensesIncludingDepreciationCents
    );

    const rentsReceivedDollars = roundCentsToDollars(reportableRentsReceivedCents);
    const totalExpensesIncludingDepreciationDollars = roundCentsToDollars(
      deductibleExpensesIncludingDepreciationCents
    );
    const netIncomeOrLossBeforePalDollars = subDollars(
      rentsReceivedDollars,
      totalExpensesIncludingDepreciationDollars
    );
    const priorYearUnallowedLossDollars = roundCentsToDollars(prop.priorYearUnallowedLossCents);
    const sec280ADisallowedExpenseCarryforwardDollars = roundCentsToDollars(
      sec280ADisallowedExpenseCarryforwardCents
    );

    if (!isDeMinimis15DayExcluded || priorYearUnallowedLossDollars > 0) {
      activeReportablePropertyCount += 1;
    }

    if (insuranceEval.isUnresolved && !isDeMinimis15DayExcluded) {
      unresolvedLines.push(
        `schE.${prop.rental_ref}.line9Insurance`,
        `schE.${prop.rental_ref}.line20Expenses`,
        `schE.${prop.rental_ref}.line21NetBeforePal`
      );
    }

    const summaryProp: ComputedScheduleEPropertyTier2 = Object.freeze({
      rental_ref: prop.rental_ref,
      owner: prop.owner,
      propertyType: prop.propertyType,
      rentsReceivedDollars,
      totalExpensesIncludingDepreciationDollars,
      netIncomeOrLossBeforePalDollars,
      priorYearUnallowedLossDollars,
      ...(nonCurrentYearInsuranceDollars > 0 ? { nonCurrentYearInsuranceDollars } : {}),
      ...(insuranceEval.isUnresolved ? { insuranceCoveragePeriodUnresolved: true } : {}),
    });

    const detailProp: ScheduleEPropertyDetailTier2 = Object.freeze({
      ...summaryProp,
      fairRentalDays: prop.fairRentalDays,
      personalUseDays: prop.personalUseDays,
      activeParticipationInd: prop.activeParticipationInd,
      realEstateProfessionalInd: prop.realEstateProfessionalInd,
      newCurrentYearDepreciableAssetInd: prop.newCurrentYearDepreciableAssetInd,
      rawRentsReceivedCents,
      reportableRentsReceivedCents,
      deductibleInsuranceCents,
      nonCurrentYearInsuranceCents,
      deductibleInsuranceDollars,
      nonCurrentYearInsuranceDollars,
      insuranceCoveragePeriodUnresolved: insuranceEval.isUnresolved,
      rawExpensesIncludingDepreciationCents,
      deductibleExpensesIncludingDepreciationCents,
      netIncomeOrLossBeforePalCents,
      priorYearUnallowedLossCents: prop.priorYearUnallowedLossCents,
      sec280APersonalUseThresholdDays,
      isPersonalUseResidence,
      isDeMinimis15DayExcluded,
      sec280ALossLimited,
      sec280ADisallowedExpenseCarryforwardCents,
      sec280ADisallowedExpenseCarryforwardDollars,
    });

    summaryProperties.push(summaryProp);
    propertyDetails.push(detailProp);
    netDollarsList.push(netIncomeOrLossBeforePalDollars);
    sec280ACarryforwardList.push(sec280ADisallowedExpenseCarryforwardDollars);
    priorYearUnallowedList.push(priorYearUnallowedLossDollars);

    if (record !== undefined) {
      record(
        createRoundedLineTrace({
          lineId: `schE.${prop.rental_ref}.rents`,
          rawValueCents: reportableRentsReceivedCents,
          outputDollars: rentsReceivedDollars,
          inputs: [
            `income.scheduleERentals[${prop.rental_ref}].rentsReceivedCents`,
            `income.scheduleERentals[${prop.rental_ref}].fairRentalDays`,
            `income.scheduleERentals[${prop.rental_ref}].personalUseDays`,
          ],
          formulaId: isDeMinimis15DayExcluded
            ? 'irc_280a_g_15day_deminimis_excluded'
            : 'sch_e_part1_line3_rents',
          authorityRef: withAuthorityLine(schEAuth, 'Schedule E Part I Line 3'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: `schE.${prop.rental_ref}.expenses`,
          rawValueCents: deductibleExpensesIncludingDepreciationCents,
          outputDollars: totalExpensesIncludingDepreciationDollars,
          inputs: [`income.scheduleERentals[${prop.rental_ref}].expenses`],
          formulaId: isDeMinimis15DayExcluded
            ? 'irc_280a_g_15day_deminimis_excluded'
            : sec280ALossLimited
              ? 'irc_280a_c5_personal_use_expense_cap'
              : 'sch_e_part1_line20_expenses',
          authorityRef: withAuthorityLine(schEAuth, 'Schedule E Part I Line 20'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: `schE.${prop.rental_ref}.netBeforePal`,
          outputDollars: netIncomeOrLossBeforePalDollars,
          inputs: [`schE.${prop.rental_ref}.rents`, `schE.${prop.rental_ref}.expenses`],
          formulaId: 'sch_e_part1_line21_net_before_pal',
          authorityRef: withAuthorityLine(schEAuth, 'Schedule E Part I Line 21'),
        })
      );
    }
  }

  if (unresolvedLines.length > 0) {
    unresolvedLines.push('schE.line24', 'schE.line26');
  }

  const propertyCount = propertyDetails.length;
  const isAttached = activeReportablePropertyCount > 0;
  const requiresOverflowStatementPdf = propertyCount > directPropertyLimit;
  const directSlotPropertyCount = Math.min(propertyCount, directPropertyLimit);
  const overflowPropertyCount = Math.max(0, propertyCount - directPropertyLimit);
  const totalRentalNetBeforePalDollars = addDollars(...netDollarsList);
  const totalSec280ADisallowedExpenseCarryforwardDollars = addDollars(...sec280ACarryforwardList);
  const totalPriorYearUnallowedPropertyLossDollars = addDollars(...priorYearUnallowedList);

  const qualifiesAsRealEstatePro = propertyDetails.some(
    (p) => p.propertyType !== 'ROYALTIES' && p.realEstateProfessionalInd
  );
  const activelyParticipatesInRental = propertyDetails.some(
    (p) => p.propertyType !== 'ROYALTIES' && p.activeParticipationInd
  );

  if (record !== undefined && propertyCount > 0) {
    record(
      createDollarLineTrace({
        lineId: 'schE.totalRentalNetBeforePal',
        outputDollars: totalRentalNetBeforePalDollars,
        inputs: propertyDetails.map((p) => `schE.${p.rental_ref}.netBeforePal`),
        formulaId: 'sch_e_part1_line26_candidate',
        authorityRef: withAuthorityLine(directLimitAuth, 'Schedule E Part I Line 26'),
      })
    );
  }

  const frozenUnresolvedLines =
    unresolvedLines.length > 0 ? Object.freeze(unresolvedLines) : undefined;

  const summary: ComputedScheduleETier2 = Object.freeze({
    isAttached,
    requiresOverflowStatementPdf,
    properties: Object.freeze(summaryProperties),
    totalRentalNetBeforePalDollars,
    ...(frozenUnresolvedLines !== undefined ? { unresolvedLines: frozenUnresolvedLines } : {}),
  });

  return Object.freeze({
    isAttached: summary.isAttached,
    requiresOverflowStatementPdf: summary.requiresOverflowStatementPdf,
    properties: summary.properties,
    totalRentalNetBeforePalDollars: summary.totalRentalNetBeforePalDollars,
    ...(frozenUnresolvedLines !== undefined ? { unresolvedLines: frozenUnresolvedLines } : {}),
    summary,
    propertyDetails: Object.freeze(propertyDetails),
    propertyCount,
    directSlotPropertyCount,
    overflowPropertyCount,
    qualifiesAsRealEstatePro,
    activelyParticipatesInRental,
    schedule1Line5CandidateDollars: totalRentalNetBeforePalDollars,
    totalSec280ADisallowedExpenseCarryforwardDollars,
    totalPriorYearUnallowedPropertyLossDollars,
  });
}

/**
 * Evaluates standalone Schedule E Part I rentals paired with Form 4562 depreciation
 * without requiring a full Form 1040 household header.
 */
export function evaluateScheduleERentalStandalone(
  params: StandaloneScheduleERentalParams
): StandaloneScheduleERentalResult {
  const { taxYear, scheduleERentals, depreciation4562, record } = params;
  const ruleset = params.ruleset ?? getRuleset(taxYear);
  const carrier = {
    taxYear,
    income: {
      w2: [],
      scheduleERentals: [...scheduleERentals],
    },
    ...(depreciation4562 !== undefined ? { depreciation4562 } : {}),
  };
  const form4562 = computeForm4562Tier5({
    input: carrier,
    ruleset,
    ...(record !== undefined ? { record } : {}),
  });
  const scheduleE = computeScheduleETier2(carrier, ruleset, record, form4562);
  return Object.freeze({
    taxYear,
    form4562,
    scheduleE,
    unresolvedLines: scheduleE.unresolvedLines ?? Object.freeze([]),
  });
}

export { wholeDollarsFromBigInt };
