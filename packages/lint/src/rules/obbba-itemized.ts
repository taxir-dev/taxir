import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addDollars,
  getRuleset,
  maxDollars,
  roundCentsToDollars,
  subDollars,
  type ComputedPass3DeductionsTier1,
  type LintCode,
  type LintFinding,
  type TaxIRReturnInput,
  type TaxYearRuleset,
} from '@taxir/core';
import { computeTier2BaselineIncomeSnapshot } from '@taxir/calc';
import { form1040Authority } from '../authorities.js';

/** Lint codes emitted by `evaluateObbbaItemizedLint`. */
export type ObbbaItemizedLintCode = LintCode | 'ERR_SCH_A_LINE8B_LENDER_REF_REQUIRED';

/** Structured lint finding emitted by `evaluateObbbaItemizedLint`. */
export interface ObbbaItemizedLintFinding extends Omit<LintFinding, 'code'> {
  readonly code: ObbbaItemizedLintCode;
}

/**
 * Emits `INFO_SALT_CAP_PHASEOUT_APPLIED` when the OBBBA SALT cap (`$40,400` / `$20,200` in 2026;
 * `$40,000` / `$20,000` in 2025) is reduced by the `30%` MAGI phaseout and constrains SALT paid.
 */
export function checkSaltCapPhaseoutApplied(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  pass3?: ComputedPass3DeductionsTier1
): ObbbaItemizedLintFinding | null {
  const { filingStatus } = input.header;
  const baseCap = ruleset.scheduleA.saltBaseCapByStatus[filingStatus].value;
  const resolvedPass3 = pass3 ?? computeTier2BaselineIncomeSnapshot(input, ruleset).pass3;

  const effectiveCap = resolvedPass3.scheduleA.effectiveSaltCapDollars;
  const totalSaltPaid = resolvedPass3.scheduleA.totalSaltPaidDollars;

  if (effectiveCap < baseCap && totalSaltPaid > effectiveCap) {
    return {
      code: 'INFO_SALT_CAP_PHASEOUT_APPLIED',
      severity: 'INFO',
      message: `Schedule A SALT cap phased down from $${baseCap.toLocaleString('en-US')} to $${effectiveCap.toLocaleString('en-US')} under IRC § 164(b)(6) MAGI phaseout, limiting $${totalSaltPaid.toLocaleString('en-US')} of qualifying SALT paid.`,
      pointers: [
        '/deductions/itemized/stateAndLocalIncomeOrSalesTaxCents',
        '/deductions/itemized/stateAndLocalRealEstateTaxCents',
        '/deductions/itemized/stateAndLocalPersonalPropertyTaxCents',
      ],
      authorityRef: ruleset.scheduleA.saltPhaseoutRateBps.authority,
    };
  }

  return null;
}

/**
 * Emits `INFO_SEC68_ITEMIZED_CAP_APPLIED` when `IRC § 68` top-bracket `35%` cap (`2/37` reduction)
 * reduces otherwise allowable Schedule A itemized deductions (TY 2026+, `IRS_DRAFT` authority).
 */
export function checkSec68ItemizedCapApplied(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  pass3?: ComputedPass3DeductionsTier1
): ObbbaItemizedLintFinding | null {
  if (!ruleset.scheduleA.sec68Enabled.value) {
    return null;
  }

  const resolvedPass3 = pass3 ?? computeTier2BaselineIncomeSnapshot(input, ruleset).pass3;
  const reductionDollars = resolvedPass3.scheduleA.sec68ReductionDollars;

  if (reductionDollars > 0) {
    return {
      code: 'INFO_SEC68_ITEMIZED_CAP_APPLIED',
      severity: 'INFO',
      message: `IRC § 68 top-bracket 35% cap (2/37 reduction) reduced Schedule A itemized deductions by $${reductionDollars.toLocaleString('en-US')} above the 37% bracket threshold.`,
      pointers: ['/deductions/itemized'],
      authorityRef: ruleset.scheduleA.sec68Enabled.authority,
    };
  }

  return null;
}

/**
 * Emits `INFO_CHARITABLE_FLOOR_CARRYOVER_ADDBACK` when current-year charitable gifts exceed
 * upper AGI ceilings (`60%` cash / `30%` non-cash), triggering `IRC § 170(d)(1)(C)` carryover
 * add-back of the `0.5%` AGI floor disallowed slice.
 */
export function checkCharitableFloorCarryoverAddBack(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  pass3?: ComputedPass3DeductionsTier1
): ObbbaItemizedLintFinding | null {
  if (ruleset.scheduleA.charitableAgiFloorBps.value <= 0) {
    return null;
  }

  const resolvedPass3 = pass3 ?? computeTier2BaselineIncomeSnapshot(input, ruleset).pass3;
  const itemized = input.deductions.itemized;
  const cyTotalDollars = addDollars(
    roundCentsToDollars(itemized?.charitableCashCurrentYearCents ?? ZERO_CENTS),
    roundCentsToDollars(itemized?.charitableNonCashCurrentYearCents ?? ZERO_CENTS)
  );
  const floorDollars = resolvedPass3.scheduleA.charitableFloorDollars;
  const cyAfterFloor = maxDollars(ZERO_DOLLARS, subDollars(cyTotalDollars, floorDollars));
  const triggered =
    floorDollars > 0 && cyAfterFloor > resolvedPass3.scheduleA.charitableCurrentYearAllowedDollars;

  if (!triggered) {
    return null;
  }

  return {
    code: 'INFO_CHARITABLE_FLOOR_CARRYOVER_ADDBACK',
    severity: 'INFO',
    message: `Current-year charitable contributions exceed AGI percentage ceilings, triggering IRC § 170(d)(1)(C) carryover add-back of the $${floorDollars.toLocaleString('en-US')} (0.5% AGI) floor slice.`,
    pointers: [
      '/deductions/itemized/charitableCashCurrentYearCents',
      '/deductions/itemized/charitableNonCashCurrentYearCents',
    ],
    authorityRef: ruleset.scheduleA.charitableAgiFloorBps.authority,
  };
}

/**
 * Evaluates MFS `spouseItemizes` validation (`INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED`),
 * confirming `$0` standard deduction under `IRC § 63(c)(6)(A)` and forced Schedule A itemization.
 */
export function checkMfsSpouseItemizesValidation(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  _pass3?: ComputedPass3DeductionsTier1
): ObbbaItemizedLintFinding | null {
  if (
    input.header.filingStatus === 'MFS' &&
    input.header.spouseItemizes &&
    ruleset.standardDeduction.mfsSpouseItemizesZeroRule.value
  ) {
    const pointers = ['/header/filingStatus', '/header/spouseItemizes'];
    if (input.deductions.method === 'STANDARD') {
      pointers.push('/deductions/method');
    }
    const line12fNote =
      input.deductions.nonItemizerCashCharitableContributionsCents > 0
        ? ' Non-itemizer Line 12f charitable deduction is also unavailable.'
        : '';

    return {
      code: 'INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED',
      severity: 'INFO',
      message: `Married Filing Separately (MFS) with spouseItemizes === true forces a $0 standard deduction under IRC § 63(c)(6)(A) and requires Schedule A itemization.${line12fNote}`,
      pointers,
      authorityRef: ruleset.standardDeduction.mfsSpouseItemizesZeroRule.authority,
    };
  }

  return null;
}

/**
 * Validates that Schedule A Line 8b seller-financed mortgage interest (`mortgageInterestLine8bCents > 0`)
 * carries an opaque `line8b_lender_ref` for external lender TIN and address hydration.
 */
export function checkScheduleALine8bLenderRef(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): ObbbaItemizedLintFinding | null {
  const line8bCents = input.deductions.itemized?.mortgageInterestLine8bCents ?? ZERO_CENTS;
  const lenderRef = input.deductions.itemized?.line8b_lender_ref;

  if (line8bCents > 0 && lenderRef === undefined) {
    return {
      code: 'ERR_SCH_A_LINE8B_LENDER_REF_REQUIRED',
      severity: 'ERROR',
      message:
        'Schedule A Line 8b seller-financed mortgage interest > $0 requires an opaque line8b_lender_ref anchor for external seller TIN and address hydration.',
      pointers: [
        '/deductions/itemized/mortgageInterestLine8bCents',
        '/deductions/itemized/line8b_lender_ref',
      ],
      authorityRef: form1040Authority(
        ruleset.taxYear,
        'IRC § 163(h); Schedule A Line 8b Instructions (Seller-Financed Mortgage Lender Reporting)',
        'Schedule A Line 8b'
      ),
    };
  }

  return null;
}

/**
 * Emits `INFO_SCH1A_MFS_DISQUALIFIED_TIPS_OR_OVERTIME` when an MFS return carries Qualified Tips
 * (Part II) or Qualified Overtime (Part III) inputs, which are disallowed for MFS (unlike Part IV).
 */
export function checkSchedule1AMfsDisqualifiedTipsOrOvertime(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): ObbbaItemizedLintFinding | null {
  if (input.header.filingStatus !== 'MFS') {
    return null;
  }
  const pointers: string[] = [];
  input.income.w2.forEach((slip, w2Idx) => {
    slip.box12.forEach((entry, boxIdx) => {
      if ((entry.code === 'TP' || entry.code === 'TT') && entry.amountCents > 0) {
        pointers.push(`/income/w2/${w2Idx}/box12/${boxIdx}/amountCents`);
      }
    });
  });
  const sch1A = input.deductions.schedule1A;
  if ((sch1A?.tips?.businessTips.length ?? 0) > 0) {
    pointers.push('/deductions/schedule1A/tips/businessTips');
  }
  if ((sch1A?.overtime?.nonEmployeeOvertime.length ?? 0) > 0) {
    pointers.push('/deductions/schedule1A/overtime/nonEmployeeOvertime');
  }
  if (pointers.length === 0) {
    return null;
  }
  return {
    code: 'INFO_SCH1A_MFS_DISQUALIFIED_TIPS_OR_OVERTIME',
    severity: 'INFO',
    message:
      'Married Filing Separately (MFS) disqualifies Schedule 1-A Part II Qualified Tips (IRC § 224) and Part III Qualified Overtime (IRC § 225); Part IV Passenger Vehicle Loan Interest remains eligible.',
    pointers,
    authorityRef: ruleset.schedule1A.tips.enabled.authority,
  };
}

/**
 * Emits `WARN_SCH1A_TIPS_SSTB_DISQUALIFIED` when W-2 employer or Schedule C business tips are
 * excluded because the underlying trade or business is a disqualified SSTB.
 */
export function checkSchedule1ATipsSstbDisqualified(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): ObbbaItemizedLintFinding | null {
  const pointers: string[] = [];
  const sch1ATips = input.deductions.schedule1A?.tips;
  if (sch1ATips?.w2EmployerIsSstbDisqualifiedInd === true) {
    input.income.w2.forEach((slip, w2Idx) => {
      if (slip.box12.some((entry) => entry.code === 'TP' && entry.amountCents > 0)) {
        pointers.push(`/income/w2/${w2Idx}/box12`);
      }
    });
    if (pointers.length > 0) {
      pointers.push('/deductions/schedule1A/tips/w2EmployerIsSstbDisqualifiedInd');
    }
  }

  const sstbBizRefs = new Set(
    input.income.scheduleC.filter((biz) => biz.isSstbInd).map((biz) => biz.biz_ref)
  );
  sch1ATips?.businessTips.forEach((entry, idx) => {
    if (sstbBizRefs.has(entry.biz_ref)) {
      pointers.push(`/deductions/schedule1A/tips/businessTips/${idx}/biz_ref`);
    }
  });

  if (pointers.length === 0) {
    return null;
  }
  return {
    code: 'WARN_SCH1A_TIPS_SSTB_DISQUALIFIED',
    severity: 'WARNING',
    message:
      'One or more Qualified Tips entries were excluded from Schedule 1-A Part II because the employer or Schedule C trade/business is a disqualified SSTB under IRC § 224.',
    pointers,
    authorityRef: ruleset.schedule1A.tips.enabled.authority,
  };
}

/**
 * Emits `WARN_SCH1A_VEHICLE_LOAN_DISQUALIFIED` when a Form 1098-VLI entry fails the
 * original-use, U.S. final assembly, or post-2024 loan origination requirements.
 */
export function checkSchedule1AVehicleLoanDisqualified(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): ObbbaItemizedLintFinding | null {
  const pointers: string[] = [];
  (input.deductions.schedule1A?.vehicleLoanInterest ?? []).forEach((loan, idx) => {
    if (!loan.originalUseStartsWithTaxpayerInd) {
      pointers.push(`/deductions/schedule1A/vehicleLoanInterest/${idx}/originalUseStartsWithTaxpayerInd`);
    }
    if (!loan.finalAssemblyInUsInd) {
      pointers.push(`/deductions/schedule1A/vehicleLoanInterest/${idx}/finalAssemblyInUsInd`);
    }
    if (!loan.loanOriginatedAfter2024Ind) {
      pointers.push(`/deductions/schedule1A/vehicleLoanInterest/${idx}/loanOriginatedAfter2024Ind`);
    }
  });
  if (pointers.length === 0) {
    return null;
  }
  return {
    code: 'WARN_SCH1A_VEHICLE_LOAN_DISQUALIFIED',
    severity: 'WARNING',
    message:
      'One or more Form 1098-VLI vehicle loans were excluded from Schedule 1-A Part IV for failing original-use, U.S. final assembly, or post-2024 origination requirements (IRC § 163(h)(4)).',
    pointers,
    authorityRef: ruleset.schedule1A.vehicleLoanInterest.enabled.authority,
  };
}

/**
 * Evaluates all Wave 2B OBBBA itemized deduction, SALT phaseout, `IRC § 68`, charitable floor
 * carryover add-back, MFS `spouseItemizes`, Line 8b lender ref, and Schedule 1-A Parts II–IV rules.
 */
export function evaluateObbbaItemizedLint(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  pass3?: ComputedPass3DeductionsTier1
): ObbbaItemizedLintFinding[] {
  const resolvedPass3 = pass3 ?? computeTier2BaselineIncomeSnapshot(input, ruleset).pass3;

  const candidates: Array<ObbbaItemizedLintFinding | null> = [
    checkSaltCapPhaseoutApplied(input, ruleset, resolvedPass3),
    checkSec68ItemizedCapApplied(input, ruleset, resolvedPass3),
    checkCharitableFloorCarryoverAddBack(input, ruleset, resolvedPass3),
    checkMfsSpouseItemizesValidation(input, ruleset, resolvedPass3),
    checkScheduleALine8bLenderRef(input, ruleset),
    checkSchedule1AMfsDisqualifiedTipsOrOvertime(input, ruleset),
    checkSchedule1ATipsSstbDisqualified(input, ruleset),
    checkSchedule1AVehicleLoanDisqualified(input, ruleset),
  ];

  return candidates.filter((finding): finding is ObbbaItemizedLintFinding => finding !== null);
}
