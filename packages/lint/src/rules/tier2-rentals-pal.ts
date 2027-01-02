import {
  evaluateRentalInsuranceCoverage,
  getRuleset,
  rateBps,
  type ComputedForm8582Tier2,
  type ComputedScheduleETier2,
  type LintFinding,
  type RentalPropertyType,
  type TaxIRReturnInput,
  type TaxYearRuleset,
} from '@taxir/core';
import { computeForm8582Tier2 } from '@taxir/calc';
import { form1040Authority } from '../authorities.js';

/** Frozen Wave 3 Schedule E & Form 8582 PAL lint codes emitted by `evaluateTier2RentalsPalLint`. */
export const TIER2_RENTALS_PAL_LINT_CODES = [
  'INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD',
  'WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT',
  'WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED',
  'WARN_SCH_E_INSURANCE_COVERAGE_PERIOD_UNVERIFIED',
  'ERR_SCH_E_INVALID_INSURANCE_COVERAGE_DATES',
] as const;

export type Tier2RentalsPalLintCode = (typeof TIER2_RENTALS_PAL_LINT_CODES)[number];

/** Structured diagnostic emitted by Tier 2 Schedule E / Form 8582 PAL lint rules. */
export interface Tier2RentalsPalLintFinding extends Omit<LintFinding, 'code'> {
  readonly code: Tier2RentalsPalLintCode;
}

/** Optional precomputed Tier 2 outputs passed into `evaluateTier2RentalsPalLint`. */
export interface Tier2RentalsPalLintContext {
  readonly scheduleE?: ComputedScheduleETier2;
  readonly form8582?: ComputedForm8582Tier2;
}

const DE_MINIMIS_RENTAL_DAYS_EXCLUSIVE = 15;
const MIN_PERSONAL_USE_DAYS = 14;

function isDwellingPropertyType(propertyType: RentalPropertyType): boolean {
  return propertyType !== 'COMMERCIAL' && propertyType !== 'LAND' && propertyType !== 'ROYALTIES';
}

function getSec280APersonalUseThresholdDays(fairRentalDays: number): number {
  return Math.max(MIN_PERSONAL_USE_DAYS, Number(BigInt(fairRentalDays) / 10n));
}

/**
 * Emits `INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD` when Form 8582 passive activity loss
 * limitations suspend unallowed rental losses to carry forward to next tax year.
 */
export function checkPalLossSuspendedCarryforward(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  precomputed8582?: ComputedForm8582Tier2
): Tier2RentalsPalLintFinding | null {
  const suspendedDollars =
    precomputed8582 !== undefined
      ? precomputed8582.suspendedPassiveLossCarryforwardOutDollars
      : computeForm8582Tier2(input, ruleset).suspendedPassiveLossCarryforwardOutDollars;

  if (suspendedDollars <= 0) {
    return null;
  }

  const pointers: string[] = [];
  input.income.scheduleERentals.forEach((prop, idx) => {
    if (prop.propertyType === 'ROYALTIES' || prop.realEstateProfessionalInd) {
      return;
    }
    pointers.push(`/income/scheduleERentals/${idx}`);
  });
  if ((input.passiveActivity?.priorYearUnallowedPassiveLossCents ?? 0) > 0) {
    pointers.push('/passiveActivity/priorYearUnallowedPassiveLossCents');
  }

  return {
    code: 'INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD',
    severity: 'INFO',
    message: `Form 8582 passive activity loss limitations suspended $${suspendedDollars.toLocaleString('en-US')} of unallowed rental/passive loss to carry forward to next tax year under IRC § 469(b).`,
    pointers: pointers.length > 0 ? pointers : ['/income/scheduleERentals'],
    authorityRef: ruleset.passiveRental.specialAllowanceByStatus[input.header.filingStatus].authority,
  };
}

/**
 * Emits `WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT` when any dwelling unit in
 * `income.scheduleERentals` exceeds the IRC § 280A(d)(1) personal-use threshold
 * `max(14, trunc(fairRentalDays * 10%))`.
 */
export function checkScheduleEPersonalUseVacationHomeLimit(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): Tier2RentalsPalLintFinding[] {
  const findings: Tier2RentalsPalLintFinding[] = [];

  input.income.scheduleERentals.forEach((prop, idx) => {
    if (!isDwellingPropertyType(prop.propertyType)) {
      return;
    }

    const thresholdDays = getSec280APersonalUseThresholdDays(prop.fairRentalDays);
    if (prop.personalUseDays <= thresholdDays) {
      return;
    }

    const isDeMinimis15Day = prop.fairRentalDays < DE_MINIMIS_RENTAL_DAYS_EXCLUSIVE;
    const detail = isDeMinimis15Day
      ? `fairRentalDays (${prop.fairRentalDays}) < 15 qualifies for the IRC § 280A(g) de minimis exclusion (rental income excluded and rental expenses disallowed).`
      : `IRC § 280A(c)(5) limits rental expense deductions to gross rental receipts (no deductible net rental loss; excess carries forward).`;

    findings.push({
      code: 'WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT',
      severity: 'WARNING',
      message: `Schedule E property (${prop.rental_ref}) reports personalUseDays (${prop.personalUseDays}) exceeding the IRC § 280A(d)(1) threshold of ${thresholdDays} days (max(14, trunc(10% * ${prop.fairRentalDays}))); ${detail}`,
      pointers: [
        `/income/scheduleERentals/${idx}/personalUseDays`,
        `/income/scheduleERentals/${idx}/fairRentalDays`,
      ],
      authorityRef: form1040Authority(
        input.taxYear,
        'IRC § 280A(c)(5), § 280A(d)(1), § 280A(g); Schedule E Part I Line 2',
        'Schedule E Part I Line 2'
      ),
    });
  });

  return findings;
}

/**
 * Emits `WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED` whenever a Schedule E property asserts
 * `realEstateProfessionalInd === true`, alerting preparers to substantiate the IRC § 469(c)(7)
 * 750-hour / >50% personal-services and material-participation requirements.
 */
export function checkScheduleERealEstateProUnverified(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): Tier2RentalsPalLintFinding[] {
  const findings: Tier2RentalsPalLintFinding[] = [];

  input.income.scheduleERentals.forEach((prop, idx) => {
    if (!prop.realEstateProfessionalInd) {
      return;
    }

    findings.push({
      code: 'WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED',
      severity: 'WARNING',
      message: `Schedule E property (${prop.rental_ref}) claims Real Estate Professional status (realEstateProfessionalInd === true), bypassing Form 8582 PAL limits; verify contemporaneously documented >750 hours, >50% personal services in real property trades/businesses, and material participation under IRC § 469(c)(7).`,
      pointers: [`/income/scheduleERentals/${idx}/realEstateProfessionalInd`],
      authorityRef: form1040Authority(
        input.taxYear,
        'IRC § 469(c)(7); Treas. Reg. § 1.469-9; Form 8582 & Schedule E Instructions',
        'Schedule E Part I / Form 8582'
      ),
    });
  });

  return findings;
}

/**
 * Emits `WARN_SCH_E_INSURANCE_COVERAGE_PERIOD_UNVERIFIED` or
 * `ERR_SCH_E_INVALID_INSURANCE_COVERAGE_DATES` when a Schedule E rental insurance payment
 * lacks verified coverage dates or specifies invalid/reversed calendar dates.
 */
export function checkScheduleEInsuranceCoveragePeriod(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): Tier2RentalsPalLintFinding[] {
  const findings: Tier2RentalsPalLintFinding[] = [];
  const auth = form1040Authority(
    input.taxYear,
    'IRS Pub. 527 p. 5; Treas. Reg. § 1.263(a)-4; Schedule E Part I Line 9',
    'Schedule E Part I Line 9'
  );

  input.income.scheduleERentals.forEach((prop, idx) => {
    const evalResult = evaluateRentalInsuranceCoverage({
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

    if (evalResult.status === 'UNVERIFIED_PERIOD') {
      const pointers = [`/income/scheduleERentals/${idx}/insuranceCents`];
      if (evalResult.missingStartDate || prop.insuranceCoveragePeriodUnverifiedInd) {
        pointers.push(`/income/scheduleERentals/${idx}/insuranceCoverageStartDate`);
      }
      if (evalResult.missingEndDate || prop.insuranceCoveragePeriodUnverifiedInd) {
        pointers.push(`/income/scheduleERentals/${idx}/insuranceCoverageEndDate`);
      }
      findings.push({
        code: 'WARN_SCH_E_INSURANCE_COVERAGE_PERIOD_UNVERIFIED',
        severity: 'WARNING',
        message: `Schedule E property (${prop.rental_ref}) reports insuranceCents > 0 without verified coverage start/end dates; policy dates are required to allocate advance premiums across coverage years under IRS Pub. 527 p. 5 and Treas. Reg. § 1.263(a)-4.`,
        pointers,
        authorityRef: auth,
      });
    } else if (evalResult.status === 'INVALID_DATES') {
      findings.push({
        code: 'ERR_SCH_E_INVALID_INSURANCE_COVERAGE_DATES',
        severity: 'ERROR',
        message: `Schedule E property (${prop.rental_ref}) specifies invalid or reversed insurance coverage dates (start="${String(prop.insuranceCoverageStartDate)}", end="${String(prop.insuranceCoverageEndDate)}"); valid calendar YYYY-MM-DD dates with start <= end are required.`,
        pointers: [
          `/income/scheduleERentals/${idx}/insuranceCoverageStartDate`,
          `/income/scheduleERentals/${idx}/insuranceCoverageEndDate`,
        ],
        authorityRef: auth,
      });
    }
  });

  return findings;
}

/**
 * Evaluates all Wave 3 Session 3A Tier 2 Schedule E & Form 8582 Passive Activity Loss lint rules.
 */
export function evaluateTier2RentalsPalLint(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  context?: Tier2RentalsPalLintContext
): Tier2RentalsPalLintFinding[] {
  const findings: Tier2RentalsPalLintFinding[] = [];

  const palSuspended = checkPalLossSuspendedCarryforward(input, ruleset, context?.form8582);
  if (palSuspended !== null) {
    findings.push(palSuspended);
  }

  findings.push(...checkScheduleEPersonalUseVacationHomeLimit(input, ruleset));
  findings.push(...checkScheduleERealEstateProUnverified(input, ruleset));
  findings.push(...checkScheduleEInsuranceCoveragePeriod(input, ruleset));

  return findings;
}

export { rateBps };
