import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  getRuleset,
  maxDollars,
  minDollars,
  multiplyDollarsByRateBpsToDollars,
  multiplyDollarsByRationalToDollars,
  roundCentsToDollars,
  roundRationalHalfUp,
  subDollars,
  wholeDollarsFromBigInt,
  type ComputedPass3DeductionsTier1,
  type LintFinding,
  type LintCode,
  type TaxIRReturnInput,
  type TaxYearRuleset,
  type WholeDollars,
} from '@taxir/core';
import { form1040Authority } from '../authorities.js';

/** Lint codes emitted by `evaluateObbbaItemizedLint`. */
export type ObbbaItemizedLintCode = LintCode | 'ERR_SCH_A_LINE8B_LENDER_REF_REQUIRED';

/** Structured lint finding emitted by `evaluateObbbaItemizedLint`. */
export interface ObbbaItemizedLintFinding extends Omit<LintFinding, 'code'> {
  readonly code: ObbbaItemizedLintCode;
}

interface FallbackScheduleAEstimate {
  readonly agiDollars: WholeDollars;
  readonly totalSaltPaidDollars: WholeDollars;
  readonly effectiveSaltCapDollars: WholeDollars;
  readonly charitableFloorDollars: WholeDollars;
  readonly charitableFloorAddBackTriggered: boolean;
  readonly otherwiseAllowableItemizedDollars: WholeDollars;
  readonly sec68ReductionDollars: WholeDollars;
}

function estimateAgiDollars(input: TaxIRReturnInput, ruleset: TaxYearRuleset): WholeDollars {
  const wagesDollars = roundCentsToDollars(
    addCents(...input.income.w2.map((slip) => slip.box1WagesCents))
  );
  const interestDollars = roundCentsToDollars(
    addCents(
      ...input.income.interest1099.map((slip) =>
        addCents(slip.box1InterestIncomeCents, slip.box3UsSavingsBondsTreasuryCents)
      )
    )
  );
  const dividendDollars = roundCentsToDollars(
    addCents(
      ...input.income.dividends1099.map((slip) =>
        addCents(slip.box1aOrdinaryDividendsCents, slip.box2aTotalCapitalGainDistributionsCents)
      )
    )
  );
  const retirementDollars = roundCentsToDollars(
    addCents(
      ...input.income.retirement1099R.map((slip) =>
        slip.isRolloverInd ? ZERO_CENTS : slip.box2aTaxableAmountCents
      )
    )
  );

  let scheduleCNetBig = 0n;
  const homeOfficeRateCents = BigInt(
    ruleset.selfEmployment.simplifiedHomeOfficeRatePerSqFtDollars.value * 100
  );
  const homeOfficeMaxSqFt = ruleset.selfEmployment.simplifiedHomeOfficeMaxSqFt.value;

  for (const biz of input.income.scheduleC) {
    const grossCents =
      BigInt(biz.grossReceiptsCents) -
      BigInt(biz.returnsAndAllowancesCents) -
      BigInt(biz.costOfGoodsSoldCents) +
      BigInt(biz.otherIncomeCents);
    const expensesCents =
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
    const sqFt = Math.min(biz.simplifiedHomeOfficeSqFt, homeOfficeMaxSqFt);
    const homeOfficeCents = BigInt(sqFt) * homeOfficeRateCents;
    scheduleCNetBig += grossCents - expensesCents - homeOfficeCents;
  }

  const scheduleCDollars = wholeDollarsFromBigInt(roundRationalHalfUp(scheduleCNetBig, 100n));
  return maxDollars(
    ZERO_DOLLARS,
    addDollars(wagesDollars, interestDollars, dividendDollars, retirementDollars, scheduleCDollars)
  );
}

function estimateSeniorDeductionDollars(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  magiDollars: WholeDollars
): WholeDollars {
  const seniorRules = ruleset.seniorDeduction;
  const threshold = seniorRules.magiThresholdByStatus[input.header.filingStatus].value;
  if (!seniorRules.enabled.value || threshold === null) {
    return ZERO_DOLLARS;
  }

  const taxpayerValid = input.deductions.seniorDeduction?.hasValidSsnForSeniorDeduction ?? true;
  const spouseValid = input.deductions.seniorDeduction?.spouseHasValidSsnForSeniorDeduction ?? true;
  const count =
    (input.header.taxpayerAgeBand === '65_or_older' && taxpayerValid ? 1 : 0) +
    (input.header.filingStatus === 'MFJ' &&
    input.header.spouseAgeBand === '65_or_older' &&
    spouseValid
      ? 1
      : 0);

  if (count === 0) {
    return ZERO_DOLLARS;
  }

  const gross = wholeDollarsFromBigInt(
    BigInt(count) * BigInt(seniorRules.amountPerQualifyingIndividualDollars.value)
  );
  const excess = maxDollars(ZERO_DOLLARS, subDollars(magiDollars, threshold));
  if (excess === 0) {
    return gross;
  }

  const rawPhaseout = wholeDollarsFromBigInt(
    roundRationalHalfUp(
      BigInt(excess) * BigInt(seniorRules.phaseoutRateBps.value) * BigInt(count),
      10_000n
    )
  );
  return maxDollars(ZERO_DOLLARS, subDollars(gross, minDollars(gross, rawPhaseout)));
}

function estimateScheduleAFromInput(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): FallbackScheduleAEstimate {
  const { filingStatus } = input.header;
  const itemized = input.deductions.itemized;
  const schARules = ruleset.scheduleA;
  const agiDollars = estimateAgiDollars(input, ruleset);

  const medicalDollars = roundCentsToDollars(itemized?.medicalAndDentalExpensesCents ?? ZERO_CENTS);
  const medicalFloor = multiplyDollarsByRateBpsToDollars(agiDollars, schARules.medicalFloorBps.value);
  const deductibleMedical = maxDollars(ZERO_DOLLARS, subDollars(medicalDollars, medicalFloor));

  const totalSaltPaidDollars = roundCentsToDollars(
    addCents(
      itemized?.stateAndLocalIncomeOrSalesTaxCents ?? ZERO_CENTS,
      itemized?.stateAndLocalRealEstateTaxCents ?? ZERO_CENTS,
      itemized?.stateAndLocalPersonalPropertyTaxCents ?? ZERO_CENTS
    )
  );
  const baseCap = schARules.saltBaseCapByStatus[filingStatus].value;
  const saltFloor = schARules.saltFloorByStatus[filingStatus].value;
  const magiThresh = schARules.saltMagiThresholdByStatus[filingStatus].value;
  const magiExcess = maxDollars(ZERO_DOLLARS, subDollars(agiDollars, magiThresh));
  const rawCapNum =
    BigInt(baseCap) * 10_000n - BigInt(magiExcess) * BigInt(schARules.saltPhaseoutRateBps.value);
  const floorScaled = BigInt(saltFloor) * 10_000n;
  const clampedCapNum = rawCapNum > floorScaled ? rawCapNum : floorScaled;
  const effectiveSaltCapDollars = wholeDollarsFromBigInt(roundRationalHalfUp(clampedCapNum, 10_000n));
  const deductibleSalt = minDollars(totalSaltPaidDollars, effectiveSaltCapDollars);

  const deductibleInterest = roundCentsToDollars(
    addCents(
      itemized?.mortgageInterestLine8aCents ?? ZERO_CENTS,
      itemized?.mortgageInterestLine8bCents ?? ZERO_CENTS,
      itemized?.mortgagePointsCents ?? ZERO_CENTS,
      itemized?.investmentInterestCents ?? ZERO_CENTS
    )
  );

  const cyCash = roundCentsToDollars(itemized?.charitableCashCurrentYearCents ?? ZERO_CENTS);
  const cyNonCash = roundCentsToDollars(itemized?.charitableNonCashCurrentYearCents ?? ZERO_CENTS);
  const cyTotal = addDollars(cyCash, cyNonCash);
  const pre2026CashCo = roundCentsToDollars(
    itemized?.charitableCashPre2026CarryoverCents ?? ZERO_CENTS
  );
  const pre2026NonCashCo = roundCentsToDollars(
    itemized?.charitableNonCashPre2026CarryoverCents ?? ZERO_CENTS
  );

  const charitableFloorDollars =
    cyTotal > 0
      ? multiplyDollarsByRateBpsToDollars(agiDollars, schARules.charitableAgiFloorBps.value)
      : ZERO_DOLLARS;

  const floorDisallowedNonCash = minDollars(cyNonCash, charitableFloorDollars);
  const remainingFloor = subDollars(charitableFloorDollars, floorDisallowedNonCash);
  const floorDisallowedCash = minDollars(cyCash, remainingFloor);
  const cyNonCashAfterFloor = subDollars(cyNonCash, floorDisallowedNonCash);
  const cyCashAfterFloor = subDollars(cyCash, floorDisallowedCash);

  const cashCeiling = multiplyDollarsByRateBpsToDollars(
    agiDollars,
    schARules.charitableCashAgiCeilingBps.value
  );
  const nonCashCeiling = multiplyDollarsByRateBpsToDollars(
    agiDollars,
    schARules.charitableNonCashAgiCeilingBps.value
  );

  const cyCashAllowed = minDollars(cyCashAfterFloor, cashCeiling);
  const cyCashExcess = subDollars(cyCashAfterFloor, cyCashAllowed);
  const remainingOverallAfterCyCash = maxDollars(ZERO_DOLLARS, subDollars(cashCeiling, cyCashAllowed));
  const cyNonCashAllowed = minDollars(
    cyNonCashAfterFloor,
    minDollars(nonCashCeiling, remainingOverallAfterCyCash)
  );
  const cyNonCashExcess = subDollars(cyNonCashAfterFloor, cyNonCashAllowed);

  const cyAllowed = addDollars(cyCashAllowed, cyNonCashAllowed);
  const remainingOverallAfterCy = maxDollars(ZERO_DOLLARS, subDollars(cashCeiling, cyAllowed));
  const pre2026CashUsed = minDollars(pre2026CashCo, remainingOverallAfterCy);
  const remainingNonCashRoom = maxDollars(ZERO_DOLLARS, subDollars(nonCashCeiling, cyNonCashAllowed));
  const remainingOverallAfterPre2026Cash = maxDollars(
    ZERO_DOLLARS,
    subDollars(remainingOverallAfterCy, pre2026CashUsed)
  );
  const pre2026NonCashUsed = minDollars(
    pre2026NonCashCo,
    minDollars(remainingNonCashRoom, remainingOverallAfterPre2026Cash)
  );
  const deductibleCharitable = addDollars(cyAllowed, pre2026CashUsed, pre2026NonCashUsed);

  const charitableFloorAddBackTriggered =
    charitableFloorDollars > 0 && (cyCashExcess > 0 || cyNonCashExcess > 0);

  const otherItemized = roundCentsToDollars(itemized?.otherItemizedDeductionsCents ?? ZERO_CENTS);
  const otherwiseAllowableItemizedDollars = addDollars(
    deductibleMedical,
    deductibleSalt,
    deductibleInterest,
    deductibleCharitable,
    otherItemized
  );

  let sec68ReductionDollars = ZERO_DOLLARS;
  if (
    schARules.sec68Enabled.value &&
    schARules.sec68ReductionNumerator.value > 0 &&
    otherwiseAllowableItemizedDollars > 0
  ) {
    const seniorEst = estimateSeniorDeductionDollars(input, ruleset, agiDollars);
    const taxableBeforeItemized = maxDollars(ZERO_DOLLARS, subDollars(agiDollars, seniorEst));
    const bracket37 = schARules.sec68Bracket37ThresholdByStatus[filingStatus].value;
    const excessOver37 = maxDollars(ZERO_DOLLARS, subDollars(taxableBeforeItemized, bracket37));
    const cappedBase = minDollars(otherwiseAllowableItemizedDollars, excessOver37);
    if (cappedBase > 0) {
      sec68ReductionDollars = multiplyDollarsByRationalToDollars(
        cappedBase,
        BigInt(schARules.sec68ReductionNumerator.value),
        BigInt(schARules.sec68ReductionDenominator.value)
      );
    }
  }

  return {
    agiDollars,
    totalSaltPaidDollars,
    effectiveSaltCapDollars,
    charitableFloorDollars,
    charitableFloorAddBackTriggered,
    otherwiseAllowableItemizedDollars,
    sec68ReductionDollars,
  };
}

/**
 * Emits `INFO_SALT_CAP_PHASEOUT_APPLIED` when the OBBBA SALT cap (`$40,400` / `$20,200` in 2026;
 * `$40,000` / `$20,000` in 2025) is reduced by the `30%` MAGI phaseout and constrains SALT paid.
 */
export function checkSaltCapPhaseoutApplied(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  pass3?: ComputedPass3DeductionsTier1,
  fallback?: FallbackScheduleAEstimate
): ObbbaItemizedLintFinding | null {
  const { filingStatus } = input.header;
  const baseCap = ruleset.scheduleA.saltBaseCapByStatus[filingStatus].value;

  const effectiveCap =
    pass3 !== undefined
      ? pass3.scheduleA.effectiveSaltCapDollars
      : (fallback ?? estimateScheduleAFromInput(input, ruleset)).effectiveSaltCapDollars;
  const totalSaltPaid =
    pass3 !== undefined
      ? pass3.scheduleA.totalSaltPaidDollars
      : (fallback ?? estimateScheduleAFromInput(input, ruleset)).totalSaltPaidDollars;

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
  pass3?: ComputedPass3DeductionsTier1,
  fallback?: FallbackScheduleAEstimate
): ObbbaItemizedLintFinding | null {
  if (!ruleset.scheduleA.sec68Enabled.value) {
    return null;
  }

  const reductionDollars =
    pass3 !== undefined
      ? pass3.scheduleA.sec68ReductionDollars
      : (fallback ?? estimateScheduleAFromInput(input, ruleset)).sec68ReductionDollars;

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
  pass3?: ComputedPass3DeductionsTier1,
  fallback?: FallbackScheduleAEstimate
): ObbbaItemizedLintFinding | null {
  if (ruleset.scheduleA.charitableAgiFloorBps.value <= 0) {
    return null;
  }

  let triggered = false;
  let floorDollars = ZERO_DOLLARS;

  if (pass3 !== undefined) {
    const itemized = input.deductions.itemized;
    const cyTotalDollars = addDollars(
      roundCentsToDollars(itemized?.charitableCashCurrentYearCents ?? ZERO_CENTS),
      roundCentsToDollars(itemized?.charitableNonCashCurrentYearCents ?? ZERO_CENTS)
    );
    floorDollars = pass3.scheduleA.charitableFloorDollars;
    const cyAfterFloor = maxDollars(ZERO_DOLLARS, subDollars(cyTotalDollars, floorDollars));
    triggered =
      floorDollars > 0 && cyAfterFloor > pass3.scheduleA.charitableCurrentYearAllowedDollars;
  } else {
    const est = fallback ?? estimateScheduleAFromInput(input, ruleset);
    floorDollars = est.charitableFloorDollars;
    triggered = est.charitableFloorAddBackTriggered;
  }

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
 * Evaluates all Wave 2B OBBBA itemized deduction, SALT phaseout, `IRC § 68`, charitable floor
 * carryover add-back, MFS `spouseItemizes`, and Line 8b lender ref lint rules.
 */
export function evaluateObbbaItemizedLint(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  pass3?: ComputedPass3DeductionsTier1
): ObbbaItemizedLintFinding[] {
  const fallback = pass3 === undefined ? estimateScheduleAFromInput(input, ruleset) : undefined;

  const candidates: Array<ObbbaItemizedLintFinding | null> = [
    checkSaltCapPhaseoutApplied(input, ruleset, pass3, fallback),
    checkSec68ItemizedCapApplied(input, ruleset, pass3, fallback),
    checkCharitableFloorCarryoverAddBack(input, ruleset, pass3, fallback),
    checkMfsSpouseItemizesValidation(input, ruleset, pass3),
    checkScheduleALine8bLenderRef(input, ruleset),
  ];

  return candidates.filter((finding): finding is ObbbaItemizedLintFinding => finding !== null);
}
