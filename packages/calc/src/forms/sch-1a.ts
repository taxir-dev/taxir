import type {
  Cents,
  ComputedSchedule1APartIITips,
  ComputedSchedule1APartIIIOvertime,
  ComputedSchedule1APartIVCarLoanInterest,
  ComputedSchedule1APartVTier1,
  ComputedSchedule1ATier4,
  ComputedScheduleCTier1,
  OwnerRole,
  RoundingMode,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addDollars,
  centsFromBigInt,
  maxDollars,
  minDollars,
  roundCentsToDollars,
  subDollars,
  wholeDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';
import { computeSchedule1APartVTier1 } from './sch-1a-part5.js';
import { computeScheduleCTier1 } from './sch-c.js';

/** Input parameters for `computeSchedule1ATier4`. */
export interface Schedule1ATier4Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset: TaxYearRuleset;
  readonly magiDollars: WholeDollars;
  readonly scheduleC?: ComputedScheduleCTier1;
  readonly roundingMode?: RoundingMode;
  readonly record?: AuditTraceRecorder;
}

/** Complete output from `computeSchedule1ATier4`, preserving `partV` for AMT / Form 1116. */
export interface Schedule1ATier4Result {
  readonly partV: ComputedSchedule1APartVTier1;
  readonly summary: ComputedSchedule1ATier4;
}

function ownerHasValidFlag(
  owner: OwnerRole,
  taxpayerValid: boolean,
  spouseValid: boolean
): boolean {
  return owner === 'SPOUSE' ? spouseValid : taxpayerValid;
}

function computeFloorPhaseoutDollars(
  excessMagiDollars: WholeDollars,
  incrementDollars: WholeDollars,
  reductionPerIncrementDollars: WholeDollars
): WholeDollars {
  if (excessMagiDollars <= 0 || incrementDollars <= 0 || reductionPerIncrementDollars <= 0) {
    return ZERO_DOLLARS;
  }
  const steps = BigInt(excessMagiDollars) / BigInt(incrementDollars);
  return wholeDollarsFromBigInt(steps * BigInt(reductionPerIncrementDollars));
}

function computeCeilPhaseoutDollars(
  excessMagiDollars: WholeDollars,
  incrementDollars: WholeDollars,
  reductionPerIncrementDollars: WholeDollars
): WholeDollars {
  if (excessMagiDollars <= 0 || incrementDollars <= 0 || reductionPerIncrementDollars <= 0) {
    return ZERO_DOLLARS;
  }
  const inc = BigInt(incrementDollars);
  const steps = (BigInt(excessMagiDollars) + inc - 1n) / inc;
  return wholeDollarsFromBigInt(steps * BigInt(reductionPerIncrementDollars));
}

/**
 * Computes unified OBBBA Schedule 1-A (Form 1040) Parts I–VI Additional Deductions:
 * - Part II Qualified Tips (IRC § 224): `$25,000` cap, `$150k/$300k` FLOOR `$100/$1,000`, MFS `$0`
 * - Part III Qualified Overtime (IRC § 225): `$12,500/$25,000` cap, `$150k/$300k` FLOOR `$100/$1,000`, MFS `$0`
 * - Part IV Passenger Vehicle Loan Interest (IRC § 163(h)(4)): `$10,000` cap, `$100k/$200k` CEIL `$200/$1,000`, MFS allowed
 * - Part V Enhanced Senior Deduction (IRC § 151(d)(5)): delegates untouched to `sch-1a-part5.ts`
 * - Part VI Line 44 Total (`Part II + Part III + Part IV + Part V`) -> Form 1040 Line 13a
 */
export function computeSchedule1ATier4(params: Schedule1ATier4Params): Schedule1ATier4Result {
  const { input, ruleset, roundingMode = DEFAULT_ROUNDING_MODE, record } = params;
  const line3MagiDollars = wholeDollars(params.magiDollars);
  const filingStatus = input.header.filingStatus;
  const rules = ruleset.schedule1A;
  const sch1AInput = input.deductions.schedule1A;

  // Delegate Part V untouched so `sch-1a-part5.ts` preserves all existing mutation checks.
  const partV = computeSchedule1APartVTier1(input, ruleset, line3MagiDollars, record);

  const w2TipSlips = input.income.w2
    .map((slip) => ({
      owner: slip.owner,
      cents: slip.box12
        .filter((entry) => entry.code === 'TP' && entry.amountCents > 0)
        .reduce<bigint>((acc, entry) => acc + BigInt(entry.amountCents), 0n),
    }))
    .filter((item) => item.cents > 0n);

  const w2OvertimeSlips = input.income.w2
    .map((slip) => ({
      owner: slip.owner,
      cents: slip.box12
        .filter((entry) => entry.code === 'TT' && entry.amountCents > 0)
        .reduce<bigint>((acc, entry) => acc + BigInt(entry.amountCents), 0n),
    }))
    .filter((item) => item.cents > 0n);

  const businessTipsInput = sch1AInput?.tips?.businessTips ?? [];
  const nonEmployeeOvertimeInput = sch1AInput?.overtime?.nonEmployeeOvertime ?? [];
  const vehicleLoansInput = sch1AInput?.vehicleLoanInterest ?? [];

  const hasPartsIIThroughIVActivity =
    w2TipSlips.length > 0 ||
    w2OvertimeSlips.length > 0 ||
    businessTipsInput.length > 0 ||
    nonEmployeeOvertimeInput.length > 0 ||
    vehicleLoansInput.length > 0;

  // --- Part II: Qualified Tips (IRC § 224) ---
  const tipsRules = rules.tips;
  const tipsMaxCap = tipsRules.maxDeductionByStatus[filingStatus].value;
  const tipsMagiThreshold = tipsRules.magiThresholdByStatus[filingStatus].value;
  const taxpayerValidTipFlag = sch1AInput?.tips?.taxpayerHasValidSsnForTipsInd ?? true;
  const spouseValidTipFlag = sch1AInput?.tips?.spouseHasValidSsnForTipsInd ?? true;
  const w2EmployerIsSstb = sch1AInput?.tips?.w2EmployerIsSstbDisqualifiedInd ?? false;

  const hasAnyRawTips = w2TipSlips.length > 0 || businessTipsInput.length > 0;
  const tipsMfsDisqualified = filingStatus === 'MFS' && hasAnyRawTips;

  let sstbDisqualifiedCount = 0;
  let line5EmployeeTipsDollars = ZERO_DOLLARS;
  let line7BusinessTipsDollars = ZERO_DOLLARS;
  let line8TotalQualifiedTipsDollars = ZERO_DOLLARS;
  let line9CappedQualifiedTipsDollars = ZERO_DOLLARS;
  let line14PhaseoutReductionDollars = ZERO_DOLLARS;
  let line15QualifiedTipsDeductionDollars = ZERO_DOLLARS;

  if (w2EmployerIsSstb && w2TipSlips.length > 0) {
    sstbDisqualifiedCount += w2TipSlips.length;
  }

  const resolvedScheduleC =
    businessTipsInput.length > 0
      ? (params.scheduleC ?? computeScheduleCTier1(input, ruleset))
      : undefined;

  if (resolvedScheduleC !== undefined) {
    for (const entry of businessTipsInput) {
      const biz = resolvedScheduleC.businesses.find((b) => b.biz_ref === entry.biz_ref);
      if (biz !== undefined && biz.isSstbInd) {
        sstbDisqualifiedCount += 1;
      }
    }
  }

  if (
    tipsRules.enabled.value &&
    tipsMaxCap !== null &&
    tipsMagiThreshold !== null &&
    hasAnyRawTips
  ) {
    const eligibleW2TipCents: Cents[] = [];
    if (!w2EmployerIsSstb) {
      for (const slip of w2TipSlips) {
        if (ownerHasValidFlag(slip.owner, taxpayerValidTipFlag, spouseValidTipFlag)) {
          eligibleW2TipCents.push(centsFromBigInt(slip.cents));
        }
      }
    }
    line5EmployeeTipsDollars = aggregateCentsForLine(eligibleW2TipCents, roundingMode).outputDollars;

    let businessTipsTotal = ZERO_DOLLARS;
    if (resolvedScheduleC !== undefined) {
      for (const entry of businessTipsInput) {
        const biz = resolvedScheduleC.businesses.find((b) => b.biz_ref === entry.biz_ref);
        if (biz === undefined || biz.isSstbInd) {
          continue;
        }
        if (!ownerHasValidFlag(biz.owner, taxpayerValidTipFlag, spouseValidTipFlag)) {
          continue;
        }
        const otherAllocableDollars = roundCentsToDollars(entry.otherAllocableDeductionsCents);
        const colVNetProfit = maxDollars(
          ZERO_DOLLARS,
          subDollars(biz.netProfitOrLossDollars, otherAllocableDollars)
        );
        const colXiiReported = roundCentsToDollars(entry.qualifiedTipsReportedCents);
        const colXiii = minDollars(colVNetProfit, colXiiReported);
        businessTipsTotal = addDollars(businessTipsTotal, colXiii);
      }
    }
    line7BusinessTipsDollars = businessTipsTotal;

    line8TotalQualifiedTipsDollars = addDollars(line5EmployeeTipsDollars, line7BusinessTipsDollars);
    line9CappedQualifiedTipsDollars = minDollars(line8TotalQualifiedTipsDollars, tipsMaxCap);

    const excessTipsMagi = maxDollars(ZERO_DOLLARS, subDollars(line3MagiDollars, tipsMagiThreshold));
    line14PhaseoutReductionDollars = computeFloorPhaseoutDollars(
      excessTipsMagi,
      tipsRules.phaseoutIncrementDollars.value,
      tipsRules.phaseoutReductionPerIncrementDollars.value
    );
    line15QualifiedTipsDeductionDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(line9CappedQualifiedTipsDollars, line14PhaseoutReductionDollars)
    );
  }

  const partII: ComputedSchedule1APartIITips = Object.freeze({
    line5EmployeeTipsDollars,
    line7BusinessTipsDollars,
    line8TotalQualifiedTipsDollars,
    line9CappedQualifiedTipsDollars,
    line14PhaseoutReductionDollars,
    line15QualifiedTipsDeductionDollars,
    mfsDisqualified: tipsMfsDisqualified,
    sstbDisqualifiedCount,
  });

  // --- Part III: Qualified Overtime (IRC § 225) ---
  const otRules = rules.overtime;
  const otMaxCap = otRules.maxDeductionByStatus[filingStatus].value;
  const otMagiThreshold = otRules.magiThresholdByStatus[filingStatus].value;
  const taxpayerValidOtFlag = sch1AInput?.overtime?.taxpayerHasValidSsnForOvertimeInd ?? true;
  const spouseValidOtFlag = sch1AInput?.overtime?.spouseHasValidSsnForOvertimeInd ?? true;

  const hasAnyRawOvertime = w2OvertimeSlips.length > 0 || nonEmployeeOvertimeInput.length > 0;
  const otMfsDisqualified = filingStatus === 'MFS' && hasAnyRawOvertime;

  let line17EmployeeOvertimeDollars = ZERO_DOLLARS;
  let line19NonEmployeeOvertimeDollars = ZERO_DOLLARS;
  let line20TotalQualifiedOvertimeDollars = ZERO_DOLLARS;
  let line21CappedQualifiedOvertimeDollars = ZERO_DOLLARS;
  let line26PhaseoutReductionDollars = ZERO_DOLLARS;
  let line27QualifiedOvertimeDeductionDollars = ZERO_DOLLARS;

  if (otRules.enabled.value && otMaxCap !== null && otMagiThreshold !== null && hasAnyRawOvertime) {
    const eligibleW2OtCents: Cents[] = [];
    for (const slip of w2OvertimeSlips) {
      if (ownerHasValidFlag(slip.owner, taxpayerValidOtFlag, spouseValidOtFlag)) {
        eligibleW2OtCents.push(centsFromBigInt(slip.cents));
      }
    }
    line17EmployeeOvertimeDollars = aggregateCentsForLine(eligibleW2OtCents, roundingMode).outputDollars;

    const eligibleNonEmpOtCents: Cents[] = [];
    for (const entry of nonEmployeeOvertimeInput) {
      if (ownerHasValidFlag(entry.owner, taxpayerValidOtFlag, spouseValidOtFlag)) {
        eligibleNonEmpOtCents.push(entry.qualifiedOvertimeCents);
      }
    }
    line19NonEmployeeOvertimeDollars = aggregateCentsForLine(
      eligibleNonEmpOtCents,
      roundingMode
    ).outputDollars;

    line20TotalQualifiedOvertimeDollars = addDollars(
      line17EmployeeOvertimeDollars,
      line19NonEmployeeOvertimeDollars
    );
    line21CappedQualifiedOvertimeDollars = minDollars(line20TotalQualifiedOvertimeDollars, otMaxCap);

    const excessOtMagi = maxDollars(ZERO_DOLLARS, subDollars(line3MagiDollars, otMagiThreshold));
    line26PhaseoutReductionDollars = computeFloorPhaseoutDollars(
      excessOtMagi,
      otRules.phaseoutIncrementDollars.value,
      otRules.phaseoutReductionPerIncrementDollars.value
    );
    line27QualifiedOvertimeDeductionDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(line21CappedQualifiedOvertimeDollars, line26PhaseoutReductionDollars)
    );
  }

  const partIII: ComputedSchedule1APartIIIOvertime = Object.freeze({
    line17EmployeeOvertimeDollars,
    line19NonEmployeeOvertimeDollars,
    line20TotalQualifiedOvertimeDollars,
    line21CappedQualifiedOvertimeDollars,
    line26PhaseoutReductionDollars,
    line27QualifiedOvertimeDeductionDollars,
    mfsDisqualified: otMfsDisqualified,
  });

  // --- Part IV: Qualified Passenger Vehicle Loan Interest (IRC § 163(h)(4)) ---
  // Unlike Parts II, III, and V, Part IV IS allowed for MFS ($10,000 cap, $100,000 threshold).
  const carRules = rules.vehicleLoanInterest;
  const carMaxCap = carRules.maxDeductionByStatus[filingStatus].value;
  const carMagiThreshold = carRules.magiThresholdByStatus[filingStatus].value;

  let disqualifiedVehicleCount = 0;
  const eligibleCarInterestCents: Cents[] = [];

  for (const loan of vehicleLoansInput) {
    const qualifies =
      loan.originalUseStartsWithTaxpayerInd &&
      loan.finalAssemblyInUsInd &&
      loan.loanOriginatedAfter2024Ind;
    if (!qualifies) {
      disqualifiedVehicleCount += 1;
      continue;
    }
    const netPersonalCents =
      BigInt(loan.box1InterestPaidCents) > BigInt(loan.businessDeductedInterestCents)
        ? BigInt(loan.box1InterestPaidCents) - BigInt(loan.businessDeductedInterestCents)
        : 0n;
    eligibleCarInterestCents.push(centsFromBigInt(netPersonalCents));
  }

  let line29QualifiedInterestDollars = ZERO_DOLLARS;
  let line30CappedInterestDollars = ZERO_DOLLARS;
  let line35PhaseoutReductionDollars = ZERO_DOLLARS;
  let line36QualifiedVehicleLoanInterestDeductionDollars = ZERO_DOLLARS;

  if (
    carRules.enabled.value &&
    carMaxCap !== null &&
    carMagiThreshold !== null &&
    eligibleCarInterestCents.length > 0
  ) {
    line29QualifiedInterestDollars = aggregateCentsForLine(
      eligibleCarInterestCents,
      roundingMode
    ).outputDollars;
    line30CappedInterestDollars = minDollars(line29QualifiedInterestDollars, carMaxCap);

    const excessCarMagi = maxDollars(ZERO_DOLLARS, subDollars(line3MagiDollars, carMagiThreshold));
    line35PhaseoutReductionDollars = computeCeilPhaseoutDollars(
      excessCarMagi,
      carRules.phaseoutIncrementDollars.value,
      carRules.phaseoutReductionPerIncrementDollars.value
    );
    line36QualifiedVehicleLoanInterestDeductionDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(line30CappedInterestDollars, line35PhaseoutReductionDollars)
    );
  }

  const partIV: ComputedSchedule1APartIVCarLoanInterest = Object.freeze({
    line29QualifiedInterestDollars,
    line30CappedInterestDollars,
    line35PhaseoutReductionDollars,
    line36QualifiedVehicleLoanInterestDeductionDollars,
    disqualifiedVehicleCount,
  });

  // --- Part VI: Total Additional Deductions (Line 44) ---
  const partVLine43SeniorDeductionDollars = partV.allowableSeniorDeductionDollars;
  const line44TotalAdditionalDeductionsDollars = addDollars(
    line15QualifiedTipsDeductionDollars,
    line27QualifiedOvertimeDeductionDollars,
    line36QualifiedVehicleLoanInterestDeductionDollars,
    partVLine43SeniorDeductionDollars
  );

  if (record !== undefined && hasPartsIIThroughIVActivity) {
    record(
      createDollarLineTrace({
        lineId: 'sch1a.partII.tips',
        outputDollars: line15QualifiedTipsDeductionDollars,
        inputs: ['income.w2[*].box12[TP]', 'deductions.schedule1A.tips', 'magiUsedDollars'],
        formulaId: 'sch1a_partII_tips_floor_phaseout',
        authorityRef: withAuthorityLine(
          tipsRules.enabled.authority,
          'Schedule 1-A Part II Line 15'
        ),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'sch1a.partIII.overtime',
        outputDollars: line27QualifiedOvertimeDeductionDollars,
        inputs: ['income.w2[*].box12[TT]', 'deductions.schedule1A.overtime', 'magiUsedDollars'],
        formulaId: 'sch1a_partIII_overtime_floor_phaseout',
        authorityRef: withAuthorityLine(
          otRules.enabled.authority,
          'Schedule 1-A Part III Line 27'
        ),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'sch1a.partIV.vehicleLoanInterest',
        outputDollars: line36QualifiedVehicleLoanInterestDeductionDollars,
        inputs: ['deductions.schedule1A.vehicleLoanInterest', 'magiUsedDollars'],
        formulaId: 'sch1a_partIV_qpvli_ceil_phaseout',
        authorityRef: withAuthorityLine(
          carRules.enabled.authority,
          'Schedule 1-A Part IV Line 36'
        ),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'sch1a.partVI.total',
        outputDollars: line44TotalAdditionalDeductionsDollars,
        inputs: [
          'sch1a.partII.tips',
          'sch1a.partIII.overtime',
          'sch1a.partIV.vehicleLoanInterest',
          'sch1a.partV.allowable',
        ],
        formulaId: 'sch1a_partVI_line44_sum',
        authorityRef: withAuthorityLine(
          carRules.enabled.authority,
          'Schedule 1-A Part VI Line 44'
        ),
      })
    );
  }

  const summary: ComputedSchedule1ATier4 = Object.freeze({
    isAttached: line44TotalAdditionalDeductionsDollars > 0,
    hasPartsIIThroughIVActivity,
    line3MagiDollars,
    partII,
    partIII,
    partIV,
    partVLine43SeniorDeductionDollars,
    line44TotalAdditionalDeductionsDollars,
  });

  return Object.freeze({ partV, summary });
}
