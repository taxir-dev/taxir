import type {
  Computed1099RSummaryTier1,
  ComputedEsppSummaryTier1,
  ComputedForm2441PartIIIDcap,
  ComputedForm2555Tier3,
  ComputedForm3921Tier7,
  ComputedForm4562Tier5,
  ComputedForm4797Tier5,
  ComputedForm8606Tier3,
  ComputedForm8829Tier5,
  ComputedForm8889Tier1,
  ComputedForm8949Tier1,
  ComputedScheduleCTier1,
  ComputedScheduleDTier1,
  ComputedScheduleSETier1,
  OwnerRole,
  RoundingMode,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  getRuleset,
  maxDollars,
  minCents,
  minDollars,
  subCents,
  subDollars,
} from '@taxir/core';
import type { AuditTraceRecorder } from '../engine/dag.js';
import {
  DEFAULT_ROUNDING_MODE,
  aggregateCentsForLine,
  type LineRoundingResult,
} from '../engine/rounding.js';
import { computeEsppTier1 } from './espp.js';
import { compute1099RTier1, reconcileIraLine4WithForm8606 } from './f1099-r.js';
import {
  type Form2441EarnedIncomeByOwner,
  computeForm2441EarnedIncomeByOwner,
  computeForm2441PartIIIDcap,
} from './f2441.js';
import { computeForm2555Tier3 } from './f2555.js';
import { computeForm3921IsoTier7 } from './f3921.js';
import { computeForm4562Tier5 } from './f4562.js';
import { computeForm4797Tier5 } from './f4797.js';
import { computeForm8606Tier3 } from './f8606.js';
import { computeForm8829Tier5 } from './f8829.js';
import { computeForm8889Tier1 } from './f8889.js';
import { computeForm8949Tier1 } from './f8949.js';
import { computeEducatorExpensesTier4 } from './sch1-adjustments.js';
import { computeScheduleCTier1 } from './sch-c.js';
import { computeScheduleDTier1 } from './sch-d.js';
import { computeScheduleSETier1 } from './sch-se.js';
import {
  type ScheduleK1Layers1And2Result,
  computeScheduleK1Layers1And2,
  extractScheduleK1FanOut,
} from './sch-k1.js';

/** Input parameters for `computePass1Baseline`. */
export interface Pass1BaselineParams {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly record?: AuditTraceRecorder;
}

/**
 * Single-source Pass 1 pre-Schedule-E income, adjustments, and MAGI baseline shared
 * across Form 1040, Form 8582, Form 8960, and `@taxir/lint`.
 */
export interface ComputedPass1Baseline {
  // Raw line aggregations (preserves rawValueCents for f1040.ts DAG audit traces)
  readonly line1aWagesAgg: LineRoundingResult;
  readonly line2aTaxExemptInterestAgg: LineRoundingResult;
  readonly line2bTaxableInterestAgg: LineRoundingResult;
  readonly earlyWithdrawalPenaltyAgg: LineRoundingResult;
  readonly line3aQualifiedDividendsAgg: LineRoundingResult;
  readonly line3bOrdinaryDividendsAgg: LineRoundingResult;
  readonly line7aDivOnlyAgg: LineRoundingResult;

  // Form 1040 pre-Schedule-E dollar lines
  readonly line1aWagesDollars: WholeDollars;
  readonly line1bHouseholdWagesDollars: WholeDollars;
  readonly line1cTipIncomeDollars: WholeDollars;
  readonly line1eDependentCareBenefitsDollars: WholeDollars;
  readonly line1hOtherEarnedIncomeDollars: WholeDollars;
  readonly line1zTotalWagesDollars: WholeDollars;
  readonly line2aTaxExemptInterestDollars: WholeDollars;
  readonly line2bTaxableInterestDollars: WholeDollars;
  readonly line3aQualifiedDividendsDollars: WholeDollars;
  readonly line3bOrdinaryDividendsDollars: WholeDollars;
  readonly line4aIraDistributionsDollars: WholeDollars;
  readonly line4bTaxableIraDistributionsDollars: WholeDollars;
  readonly line5aPensionsAnnuitiesDollars: WholeDollars;
  readonly line5bTaxablePensionsAnnuitiesDollars: WholeDollars;
  readonly line7aDivOnlyDistributionsDollars: WholeDollars;
  readonly line7aCapitalGainOrLossDollars: WholeDollars;

  // Pre-Schedule-E sub-forms
  readonly form1099R: Computed1099RSummaryTier1;
  readonly form8606: ComputedForm8606Tier3;
  readonly espp: ComputedEsppSummaryTier1;
  readonly form3921: ComputedForm3921Tier7;
  readonly form8949: ComputedForm8949Tier1;
  readonly initialScheduleD: ComputedScheduleDTier1;
  readonly scheduleC: ComputedScheduleCTier1;
  readonly scheduleSE: ComputedScheduleSETier1;
  readonly form4562: ComputedForm4562Tier5;
  readonly form8829: ComputedForm8829Tier5;
  readonly form4797: ComputedForm4797Tier5;
  readonly k1Layers1And2: ScheduleK1Layers1And2Result;
  readonly form8889: ComputedForm8889Tier1;
  readonly form2555: ComputedForm2555Tier3;
  readonly form2441PartIII: ComputedForm2441PartIIIDcap;
  readonly form2441EarnedIncomeByOwner: Form2441EarnedIncomeByOwner;

  // Schedule 1 pre-Schedule-E lines
  readonly schedule1Line1TaxableRefundsDollars: WholeDollars;
  readonly schedule1Line3BusinessIncomeDollars: WholeDollars;
  readonly schedule1Line4OtherGainsOrLossesDollars: WholeDollars;
  readonly schedule1Line7UnemploymentDollars: WholeDollars;
  readonly schedule1Line8bGamblingIncomeDollars: WholeDollars;
  readonly schedule1Line8dForeignExclusionDollars: WholeDollars;
  readonly schedule1Line8fTaxableHsaDollars: WholeDollars;
  readonly schedule1Line8kStockOptionsDollars: WholeDollars;
  readonly schedule1Line8zOtherIncomeDollars: WholeDollars;
  readonly schedule1Line11EducatorExpensesDollars: WholeDollars;
  readonly schedule1Line13HsaDeductionDollars: WholeDollars;
  readonly schedule1Line15HalfSeDeductionDollars: WholeDollars;
  readonly schedule1Line16SepDeductionDollars: WholeDollars;
  readonly schedule1Line17SehiDeductionDollars: WholeDollars;
  readonly schedule1Line18EarlyWithdrawalPenaltyDollars: WholeDollars;
  readonly schedule1Line24jForeignHousingDeductionDollars: WholeDollars;
  readonly schedule1Line26TotalAdjustmentsDollars: WholeDollars;

  // Aggregate pre-Schedule-E bases (not floored at $0)
  readonly totalIncomeBeforeScheduleEDollars: WholeDollars;
  readonly preScheduleEAgiDollars: WholeDollars;
  readonly preScheduleEMagiForPalDollars: WholeDollars;
  readonly dependentEarnedIncomeDollars: WholeDollars;
  readonly qbiNetCapitalGainDollars: WholeDollars;
}

/**
 * Computes the single-source Pass 1 pre-Schedule-E income and adjustments baseline using exact
 * integer arithmetic:
 * - Reconciles Form 1099-R with Form 8606 Parts I–II per owner (`Line 4a` / `Line 4b`)
 * - Includes ESPP (`Schedule 1 Line 8k`), Form 8949 / initial Schedule D, Schedule C/SE,
 *   Form 8889 (`Line 8f` / `Line 13`), Form 2555 (`Line 8d` / `Line 24j`), and Schedule K-1 fan-out
 * - Computes Form 8582 pre-Schedule-E MAGI per `IRC § 469(i)(3)(F)` (Form 2555 reduces MAGI
 *   and is NOT added back; Schedule 1 Line 15 half-SE tax is governed by
 *   `ruleset.passiveRental.excludeHalfSeTaxFromPalMagi` — excluded in TY 2025, deducted in TY 2026+).
 */
export function computePass1Baseline(params: Pass1BaselineParams): ComputedPass1Baseline {
  const { input, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;

  const k1FanOut = extractScheduleK1FanOut(input, ruleset, roundingMode);
  const hasK1Entities = (input.income.scheduleK1?.length ?? 0) > 0;
  const hasK1Se =
    k1FanOut.seEarningsByOwner.TAXPAYER !== 0 || k1FanOut.seEarningsByOwner.SPOUSE !== 0;

  const line1aWagesAgg = aggregateCentsForLine(
    input.income.w2.map((slip) => slip.box1WagesCents),
    roundingMode
  );
  const line1aWagesDollars = line1aWagesAgg.outputDollars;
  const line1bHouseholdWagesDollars = aggregateCentsForLine(
    [input.income.otherIncome?.householdEmployeeWagesLine1bCents ?? ZERO_CENTS],
    roundingMode
  ).outputDollars;
  const line1cTipIncomeDollars = aggregateCentsForLine(
    [input.income.otherIncome?.unreportedTipIncomeLine1cCents ?? ZERO_CENTS],
    roundingMode
  ).outputDollars;
  const line1hOtherEarnedIncomeDollars = aggregateCentsForLine(
    [input.income.otherIncome?.otherEarnedIncomeLine1hCents ?? ZERO_CENTS],
    roundingMode
  ).outputDollars;

  // Schedule 1 Part I: Line 1 (1099-G taxable refunds), Line 7 (1099-G unemployment), Line 8b (W-2G + non-W-2G gambling), Line 8z (other)
  const schedule1Line1TaxableRefundsDollars = aggregateCentsForLine(
    input.income.form1099G.map((slip) => {
      if (!slip.priorYearItemizedDeductionsInd) {
        return ZERO_CENTS;
      }
      return slip.taxableStateRefundOverrideCents !== undefined
        ? minCents(slip.taxableStateRefundOverrideCents, slip.box2StateOrLocalTaxRefundCents)
        : slip.box2StateOrLocalTaxRefundCents;
    }),
    roundingMode
  ).outputDollars;

  const schedule1Line7UnemploymentDollars = aggregateCentsForLine(
    input.income.form1099G.map((slip) =>
      subCents(
        slip.box1UnemploymentCompensationCents,
        minCents(slip.repaidUnemploymentCents, slip.box1UnemploymentCompensationCents)
      )
    ),
    roundingMode
  ).outputDollars;

  const schedule1Line8bGamblingIncomeDollars = aggregateCentsForLine(
    [
      ...input.income.gamblingW2G.map((slip) => slip.box1GrossWinningsCents),
      input.income.otherIncome?.nonW2GGamblingWinningsCents ?? ZERO_CENTS,
    ],
    roundingMode
  ).outputDollars;

  const schedule1Line8zOtherIncomeDollars = aggregateCentsForLine(
    [input.income.otherIncome?.otherIncomeLine8zCents ?? ZERO_CENTS],
    roundingMode
  ).outputDollars;

  const schedule1Line11EducatorExpensesDollars = computeEducatorExpensesTier4(
    input,
    ruleset,
    roundingMode,
    record
  );

  const line2aTaxExemptInterestAgg = aggregateCentsForLine(
    [
      ...input.income.interest1099.map((slip) => slip.box8TaxExemptInterestCents),
      ...input.income.dividends1099.map((slip) => slip.box12ExemptInterestDividendsCents),
      ...(k1FanOut.taxExemptInterestCents !== 0 ? [k1FanOut.taxExemptInterestCents] : []),
    ],
    roundingMode
  );
  const line2aTaxExemptInterestDollars = line2aTaxExemptInterestAgg.outputDollars;

  const line2bTaxableInterestAgg = aggregateCentsForLine(
    [
      ...input.income.interest1099.map((slip) =>
        addCents(slip.box1InterestIncomeCents, slip.box3UsSavingsBondsTreasuryCents)
      ),
      ...(k1FanOut.interestIncomeCents !== 0 ? [k1FanOut.interestIncomeCents] : []),
    ],
    roundingMode
  );
  const line2bTaxableInterestDollars = line2bTaxableInterestAgg.outputDollars;

  const earlyWithdrawalPenaltyAgg = aggregateCentsForLine(
    input.income.interest1099.map((slip) => slip.box2EarlyWithdrawalPenaltyCents),
    roundingMode
  );

  const line3aQualifiedDividendsAgg = aggregateCentsForLine(
    [
      ...input.income.dividends1099.map((slip) => slip.box1bQualifiedDividendsCents),
      ...(k1FanOut.qualifiedDividendsCents !== 0 ? [k1FanOut.qualifiedDividendsCents] : []),
    ],
    roundingMode
  );
  const line3aQualifiedDividendsDollars = line3aQualifiedDividendsAgg.outputDollars;

  const line3bOrdinaryDividendsAgg = aggregateCentsForLine(
    [
      ...input.income.dividends1099.map((slip) => slip.box1aOrdinaryDividendsCents),
      ...(k1FanOut.ordinaryDividendsCents !== 0 ? [k1FanOut.ordinaryDividendsCents] : []),
    ],
    roundingMode
  );
  const line3bOrdinaryDividendsDollars = line3bOrdinaryDividendsAgg.outputDollars;

  const form1099R = compute1099RTier1(input, roundingMode, record, { omitLine4Traces: true });
  const form8606 = computeForm8606Tier3({ input, ruleset, record });
  const reconciledIra = reconcileIraLine4WithForm8606(
    input,
    form1099R,
    form8606,
    roundingMode,
    record
  );
  const line4aIraDistributionsDollars = reconciledIra.line4aIraDistributionsDollars;
  const line4bTaxableIraDistributionsDollars = reconciledIra.line4bTaxableIraDistributionsDollars;
  const line5aPensionsAnnuitiesDollars = form1099R.line5aPensionsAnnuitiesDollars;
  const line5bTaxablePensionsAnnuitiesDollars = form1099R.line5bTaxablePensionsAnnuitiesDollars;

  const line7aDivOnlyAgg = aggregateCentsForLine(
    input.income.dividends1099.map((slip) => slip.box2aTotalCapitalGainDistributionsCents),
    roundingMode
  );
  const line7aDivOnlyDistributionsDollars = line7aDivOnlyAgg.outputDollars;

  const esppResult = computeEsppTier1(input, ruleset, roundingMode, record);
  const form3921Result = computeForm3921IsoTier7(input, ruleset, roundingMode, record);
  const form8949Result = computeForm8949Tier1(
    input,
    ruleset,
    esppResult.syntheticForm8949Lots,
    form3921Result.syntheticForm8949Lots
  );
  if (record !== undefined && (form8949Result.isAttached || form8949Result.boxes.length > 0)) {
    for (const entry of form8949Result.auditTrace) {
      record(entry);
    }
  }

  const form4797 = computeForm4797Tier5({
    input,
    ruleset,
    ...(k1FanOut.sec1231Items.length > 0 ? { k1Sec1231Items: k1FanOut.sec1231Items } : {}),
    record,
  });
  const initialScheduleDResult = computeScheduleDTier1(
    input,
    ruleset,
    form8949Result.summary,
    form4797.isAttached || hasK1Entities
      ? {
          ...(form4797.isAttached ? { form4797 } : {}),
          ...(hasK1Entities ? { k1FanOut: k1FanOut.summary } : {}),
        }
      : undefined
  );
  const line7aCapitalGainOrLossDollars = initialScheduleDResult.isAttached
    ? initialScheduleDResult.form1040Line7aCapitalGainOrLossDollars
    : line7aDivOnlyDistributionsDollars;

  const hasWave5BusinessSlices =
    input.depreciation4562 !== undefined ||
    (input.homeOffice8829?.length ?? 0) > 0 ||
    k1FanOut.sec179Items.length > 0;
  const prelimScheduleC = hasWave5BusinessSlices
    ? computeScheduleCTier1(input, ruleset)
    : undefined;
  const businessIncomeBeforeSec179Dollars = maxDollars(
    ZERO_DOLLARS,
    addDollars(
      line1aWagesDollars,
      prelimScheduleC?.totalNetProfitOrLossDollars ?? ZERO_DOLLARS,
      k1FanOut.nonPassiveActiveK1IncomeBeforeSec179Dollars
    )
  );
  const form4562 = computeForm4562Tier5({
    input,
    ruleset,
    businessIncomeBeforeSec179Dollars,
    ...(k1FanOut.sec179Items.length > 0 ? { k1Sec179Items: k1FanOut.sec179Items } : {}),
    record,
  });

  const k1Layers1And2 = computeScheduleK1Layers1And2(
    input,
    ruleset,
    form4562.k1Sec179AllowedByRef ?? {},
    k1FanOut
  );

  const tentativeProfitByBizRef: Record<string, WholeDollars> = {};
  if (prelimScheduleC !== undefined) {
    for (const biz of prelimScheduleC.businesses) {
      tentativeProfitByBizRef[biz.biz_ref] = subDollars(
        biz.grossIncomeDollars,
        addDollars(
          biz.totalExpensesExcludingHomeOfficeDollars,
          form4562.byBizRef[biz.biz_ref] ?? ZERO_DOLLARS
        )
      );
    }
  }
  const form8829 = computeForm8829Tier5({
    input,
    ruleset,
    form4562,
    tentativeProfitByBizRef,
    record,
  });

  const scheduleC =
    form4562.isAttached || form8829.isAttached
      ? computeScheduleCTier1(input, ruleset, record, { form4562, form8829 })
      : computeScheduleCTier1(input, ruleset, record);
  const scheduleSE = computeScheduleSETier1(
    input,
    ruleset,
    scheduleC,
    record,
    undefined,
    hasK1Se ? k1FanOut.seEarningsByOwner : undefined
  );
  const form8889 = computeForm8889Tier1(input, ruleset, record);
  const form2555 = computeForm2555Tier3(input, ruleset, roundingMode, record);

  const scheduleCNetProfitByOwner: Record<OwnerRole, WholeDollars> = {
    TAXPAYER: ZERO_DOLLARS,
    SPOUSE: ZERO_DOLLARS,
  };
  for (const biz of scheduleC.businesses) {
    scheduleCNetProfitByOwner[biz.owner] = addDollars(
      scheduleCNetProfitByOwner[biz.owner],
      biz.netProfitOrLossDollars
    );
  }
  const form2555ExcludedByOwner: Record<OwnerRole, WholeDollars> = {
    TAXPAYER: ZERO_DOLLARS,
    SPOUSE: ZERO_DOLLARS,
  };
  for (const filing of form2555.filings) {
    form2555ExcludedByOwner[filing.owner] = addDollars(
      form2555ExcludedByOwner[filing.owner],
      filing.netExcludedForeignIncomeDollars
    );
  }
  const combinedSchedule1Line8kStockOptionsDollars = addDollars(
    esppResult.schedule1Line8kStockOptionsDollars,
    form3921Result.schedule1Line8kAdditionDollars
  );
  const form2441EarnedIncomeByOwner = computeForm2441EarnedIncomeByOwner({
    input,
    roundingMode,
    line1bHouseholdWagesDollars,
    line1cTipIncomeDollars,
    line1hOtherEarnedIncomeDollars,
    schedule1Line8kStockOptionsDollars: combinedSchedule1Line8kStockOptionsDollars,
    scheduleCNetProfitByOwner,
    halfSeDeductionDollars: scheduleSE.halfSeDeductionDollars,
    form2555ExcludedByOwner,
  });
  const form2441PartIII = computeForm2441PartIIIDcap({
    input,
    ruleset,
    roundingMode,
    earnedIncomeByOwner: form2441EarnedIncomeByOwner,
    record,
  });
  const line1eDependentCareBenefitsDollars = form2441PartIII.taxableDcapBenefitsLine26Dollars;
  const line1zTotalWagesDollars = addDollars(
    line1aWagesDollars,
    line1bHouseholdWagesDollars,
    line1cTipIncomeDollars,
    line1eDependentCareBenefitsDollars,
    line1hOtherEarnedIncomeDollars
  );

  const schedule1Line3BusinessIncomeDollars = scheduleC.totalNetProfitOrLossDollars;
  const schedule1Line4OtherGainsOrLossesDollars = form4797.partIITotalOrdinaryGainOrLossLine18bDollars;
  const schedule1Line8dForeignExclusionDollars = form2555.schedule1Line8dExclusionDollars;
  const schedule1Line8fTaxableHsaDollars = form8889.taxableDistributionsDollars;
  const schedule1Line8kStockOptionsDollars = combinedSchedule1Line8kStockOptionsDollars;

  const schedule1Line13HsaDeductionDollars = form8889.deductibleHsaContributionDollars;
  const schedule1Line15HalfSeDeductionDollars = scheduleSE.halfSeDeductionDollars;
  const schedule1Line16SepDeductionDollars = scheduleSE.sepContributionDeductionDollars;
  const schedule1Line17SehiDeductionDollars = scheduleSE.seHealthInsuranceDeductionDollars;
  const schedule1Line18EarlyWithdrawalPenaltyDollars = earlyWithdrawalPenaltyAgg.outputDollars;
  const schedule1Line24jForeignHousingDeductionDollars =
    form2555.schedule1Line24jHousingDeductionDollars;

  const schedule1Line26TotalAdjustmentsDollars = addDollars(
    schedule1Line11EducatorExpensesDollars,
    schedule1Line13HsaDeductionDollars,
    schedule1Line15HalfSeDeductionDollars,
    schedule1Line16SepDeductionDollars,
    schedule1Line17SehiDeductionDollars,
    schedule1Line18EarlyWithdrawalPenaltyDollars,
    schedule1Line24jForeignHousingDeductionDollars
  );

  const totalIncomeBeforeScheduleEDollars = addDollars(
    line1zTotalWagesDollars,
    line2bTaxableInterestDollars,
    line3bOrdinaryDividendsDollars,
    line4bTaxableIraDistributionsDollars,
    line5bTaxablePensionsAnnuitiesDollars,
    line7aCapitalGainOrLossDollars,
    schedule1Line1TaxableRefundsDollars,
    schedule1Line3BusinessIncomeDollars,
    schedule1Line4OtherGainsOrLossesDollars,
    schedule1Line7UnemploymentDollars,
    schedule1Line8bGamblingIncomeDollars,
    schedule1Line8dForeignExclusionDollars,
    schedule1Line8fTaxableHsaDollars,
    schedule1Line8kStockOptionsDollars,
    schedule1Line8zOtherIncomeDollars
  );

  const preScheduleEAgiDollars = subDollars(
    totalIncomeBeforeScheduleEDollars,
    schedule1Line26TotalAdjustmentsDollars
  );

  // IRC § 469(i)(3)(F) does NOT list IRC § 911, so Form 2555 (Line 8d & Line 24j) remains
  // subtracted in Form 8582 MAGI. Schedule 1 Line 15 half-SE tax is excluded through TY 2025
  // per IRS Form 8582 Instructions / Pub. 925 and deducted starting TY 2026 per 2026 What's New.
  const preScheduleEMagiForPalDollars = ruleset.passiveRental.excludeHalfSeTaxFromPalMagi.value
    ? addDollars(preScheduleEAgiDollars, schedule1Line15HalfSeDeductionDollars)
    : preScheduleEAgiDollars;

  const dependentEarnedIncomeDollars = addDollars(
    line1zTotalWagesDollars,
    schedule1Line8kStockOptionsDollars,
    maxDollars(
      ZERO_DOLLARS,
      subDollars(schedule1Line3BusinessIncomeDollars, schedule1Line15HalfSeDeductionDollars)
    )
  );

  const qbiNetCapitalGainDollars = addDollars(
    line3aQualifiedDividendsDollars,
    initialScheduleDResult.isAttached
      ? minDollars(
          maxDollars(ZERO_DOLLARS, initialScheduleDResult.netLongTermGainOrLossDollars),
          maxDollars(ZERO_DOLLARS, initialScheduleDResult.combinedNetGainOrLossDollars)
        )
      : maxDollars(ZERO_DOLLARS, line7aCapitalGainOrLossDollars)
  );

  return Object.freeze({
    line1aWagesAgg,
    line2aTaxExemptInterestAgg,
    line2bTaxableInterestAgg,
    earlyWithdrawalPenaltyAgg,
    line3aQualifiedDividendsAgg,
    line3bOrdinaryDividendsAgg,
    line7aDivOnlyAgg,
    line1aWagesDollars,
    line1bHouseholdWagesDollars,
    line1cTipIncomeDollars,
    line1eDependentCareBenefitsDollars,
    line1hOtherEarnedIncomeDollars,
    line1zTotalWagesDollars,
    line2aTaxExemptInterestDollars,
    line2bTaxableInterestDollars,
    line3aQualifiedDividendsDollars,
    line3bOrdinaryDividendsDollars,
    line4aIraDistributionsDollars,
    line4bTaxableIraDistributionsDollars,
    line5aPensionsAnnuitiesDollars,
    line5bTaxablePensionsAnnuitiesDollars,
    line7aDivOnlyDistributionsDollars,
    line7aCapitalGainOrLossDollars,
    form1099R,
    form8606,
    espp: esppResult.summary,
    form3921: form3921Result.summary,
    form8949: form8949Result.summary,
    initialScheduleD: initialScheduleDResult.summary,
    scheduleC,
    scheduleSE,
    form4562,
    form8829,
    form4797,
    k1Layers1And2,
    form8889,
    form2555,
    form2441PartIII,
    form2441EarnedIncomeByOwner,
    schedule1Line1TaxableRefundsDollars,
    schedule1Line3BusinessIncomeDollars,
    schedule1Line4OtherGainsOrLossesDollars,
    schedule1Line7UnemploymentDollars,
    schedule1Line8bGamblingIncomeDollars,
    schedule1Line8dForeignExclusionDollars,
    schedule1Line8fTaxableHsaDollars,
    schedule1Line8kStockOptionsDollars,
    schedule1Line8zOtherIncomeDollars,
    schedule1Line11EducatorExpensesDollars,
    schedule1Line13HsaDeductionDollars,
    schedule1Line15HalfSeDeductionDollars,
    schedule1Line16SepDeductionDollars,
    schedule1Line17SehiDeductionDollars,
    schedule1Line18EarlyWithdrawalPenaltyDollars,
    schedule1Line24jForeignHousingDeductionDollars,
    schedule1Line26TotalAdjustmentsDollars,
    totalIncomeBeforeScheduleEDollars,
    preScheduleEAgiDollars,
    preScheduleEMagiForPalDollars,
    dependentEarnedIncomeDollars,
    qbiNetCapitalGainDollars,
  });
}
