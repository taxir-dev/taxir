import type {
  Cents,
  ComputedForm1116Tier3,
  ComputedForm2555Tier3,
  ComputedForm3921Tier7,
  ComputedForm4952Tier7,
  ComputedForm6251Tier2,
  ComputedPass3DeductionsTier1,
  ComputedScheduleDTier1,
  FilingStatus,
  Rational,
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
  addRational,
  getRuleset,
  maxDollars,
  minDollars,
  multiplyDollarsByRateBpsToDollars,
  rational,
  roundCentsToDollars,
  roundRationalHalfUp,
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
import { computeAmtForeignTaxCreditDollars, computeForm1116Tier3 } from './f1116.js';
import {
  computeFeitwStackedScheduleDWorksheet,
  computeFeitwTaxTier3,
  computeForm2555Line45ExclusionDollars,
  computeForm2555Tier3,
} from './f2555.js';
import { computeForm3921IsoTier7 } from './f3921.js';
import { computeForm4952Tier7 } from './f4952.js';
import { computeTier2BaselineIncomeSnapshot } from './f8960.js';
import { computeQdcgtw } from './qdcgtw.js';
import { computeScheduleDTaxWorksheet } from './sch-d-worksheet.js';

/** Input parameters for `computeForm6251Tier2`. */
export interface Form6251Tier2Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly agiDollars?: WholeDollars;
  readonly pass3?: ComputedPass3DeductionsTier1;
  readonly scheduleD?: ComputedScheduleDTier1;
  readonly line3aQualifiedDividendsDollars?: WholeDollars;
  readonly line7aCapitalGainDistributionsDollars?: WholeDollars;
  readonly regularTaxLine16Dollars?: WholeDollars;
  readonly isoSpreadCents?: Cents;
  readonly form3921?: ComputedForm3921Tier7;
  readonly form4952?: ComputedForm4952Tier7;
  readonly form1116?: ComputedForm1116Tier3;
  readonly form2555?: ComputedForm2555Tier3;
  readonly form2555ExcludedForeignIncomeDollars?: WholeDollars;
  readonly form2555RelatedDisallowedDeductionsDollars?: WholeDollars;
  readonly worldwideGrossIncomeDollars?: WholeDollars;
  readonly form4562AmtDepreciationAdjustmentDollars?: WholeDollars;
  readonly record?: AuditTraceRecorder;
}

function computeAmtBracketTaxRational(
  amountDollars: WholeDollars,
  filingStatus: FilingStatus,
  ruleset: TaxYearRuleset
): Rational {
  if (amountDollars <= 0) {
    return rational(0n, 1n);
  }

  const split = ruleset.amt.rate28ThresholdByStatus[filingStatus].value;
  const at26 = minDollars(amountDollars, split);
  const at28 = maxDollars(ZERO_DOLLARS, subDollars(amountDollars, split));
  const taxNum =
    BigInt(at26) * BigInt(ruleset.amt.rate26Bps.value) +
    BigInt(at28) * BigInt(ruleset.amt.rate28Bps.value);

  return rational(taxNum, 10_000n);
}

/**
 * Computes Tier 2 Core Alternative Minimum Tax (`Form 6251`, `IRC § 55`):
 * - Lines 1a–1b: Unfloored taxable income excluding Schedule 1-A Part V Enhanced Senior
 *   Deduction (`IRC § 56(b)(1)(E); § 151(d)(5)(C); P.L. 119-21 § 70103`), preserving negative
 *   values while leaving TY 2026 `IRC § 170(p)` Line 12f charity and `IRC § 199A` QBI deducted
 * - Line 2a: Schedule A deductible SALT add-back (when itemizing) or Form 1040 Line 12e
 *   standard deduction add-back (when taking the standard deduction)
 * - Line 2g: Tax-exempt specified private activity bond interest (`1099-INT Box 9`)
 * - Other adjustments (`amt.otherAmtAdjustmentsCents`, optional `isoSpreadCents`) minus
 *   prior-year taxable state/local tax refund (`amt.priorYearTaxRefundIncludedInIncomeCents`)
 * - `IRC § 55(d)(2)` MFS high-income AMTI add-back above complete phaseout threshold
 * - Exemption phaseout across BOTH TY 2026 (`50%` = `5000` bps above `$500k/$1M`) and
 *   TY 2025 (`25%` = `2500` bps above `$626,350/$1,252,700`)
 * - Form 6251 Foreign Earned Income Tax Worksheet—Line 7 (`IRC § 911(f)`) & Form 6251 Part III
 *   preferential capital gains/qualified dividends rate ceiling (`0% / 15% / 20%` and `25%`
 *   unrecaptured § 1250) with exact AMT capital gain excess vs. Form 6251 Line 6
 * - Line 8 AMT Foreign Tax Credit (`IRC § 59(a)` default AMT Form 1116 / `§ 904(j)` bypass),
 *   Line 9 Tentative Minimum Tax (`max(0, Line 7 - Line 8)`), Line 10 regular tax reduced by
 *   regular FTC (`max(0, Line 16 - Sch 3 Line 1)`), and Line 11 AMT (`max(0, Line 9 - Line 10)`).
 */
export function computeForm6251Tier2(params: Form6251Tier2Params): ComputedForm6251Tier2 {
  const { input } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const { filingStatus } = input.header;
  const amtRules = ruleset.amt;

  const hasForeignTaxInputs =
    input.form1116?.electDeductionInsteadOfCreditInd !== true &&
    ((input.form1116?.baskets.length ?? 0) > 0 ||
      input.income.interest1099.some((slip) => slip.box6ForeignTaxPaidCents > 0) ||
      input.income.dividends1099.some((slip) => slip.box7ForeignTaxPaidCents > 0) ||
      (input.income.scheduleK1 ?? []).some((k1) => k1.foreignTaxesPaidCents > 0));

  const needsSnapshot =
    params.agiDollars === undefined ||
    params.pass3 === undefined ||
    params.scheduleD === undefined ||
    params.line3aQualifiedDividendsDollars === undefined ||
    params.line7aCapitalGainDistributionsDollars === undefined ||
    ((hasForeignTaxInputs || (params.form1116?.isAttached ?? false)) &&
      params.worldwideGrossIncomeDollars === undefined) ||
    (params.form4562AmtDepreciationAdjustmentDollars === undefined &&
      (input.depreciation4562?.assets.length ?? 0) > 0);

  const snapshot = needsSnapshot
    ? computeTier2BaselineIncomeSnapshot(input, ruleset, roundingMode)
    : undefined;

  const agiDollars = params.agiDollars ?? snapshot!.agiDollars;
  const pass3 = params.pass3 ?? snapshot!.pass3;
  const schD = params.scheduleD ?? snapshot!.scheduleD;
  const qualifiedDividendsDollars =
    params.line3aQualifiedDividendsDollars ?? snapshot!.line3aQualifiedDividendsDollars;
  const line7aDivOnlyDollars =
    params.line7aCapitalGainDistributionsDollars ?? snapshot!.line7aDivOnlyDistributionsDollars;

  // True regular Form 1040 Line 15 taxable income (deducts Schedule 1-A Part V Senior Deduction).
  // Kept strictly separate from Form 6251 Line 1b for Part III Lines 20/27 and regular-tax fallback.
  const form1040Line15UnflooredDollars = subDollars(
    agiDollars,
    pass3.line14TotalDeductionsDollars
  );
  const regularTaxableIncomeFloored = maxDollars(
    ZERO_DOLLARS,
    form1040Line15UnflooredDollars
  );

  // IRS Form 6251 (2025/2026) Lines 1a–1b (IRC § 56(b)(1)(E); IRC § 151(d)(5)(C); P.L. 119-21 § 70103):
  // The Enhanced Senior Deduction is disallowed for AMT; negative Line 1b values are preserved.
  const seniorDeductionAddBackDollars = maxDollars(
    ZERO_DOLLARS,
    pass3.schedule1APartV.allowableSeniorDeductionDollars
  );
  const line1aDeductionsExcludingSeniorDollars = subDollars(
    pass3.line14TotalDeductionsDollars,
    seniorDeductionAddBackDollars
  );
  const regularTaxableIncomeUnflooredDollars = subDollars(
    agiDollars,
    line1aDeductionsExcludingSeniorDollars
  );

  // Form 6251 Line 2a: Schedule A SALT (when itemizing) or Standard Deduction Line 12e (when not).
  // TY 2026 IRC § 170(p) Line 12f charity and IRC § 199A Line 13b QBI remain deducted in AMTI.
  const saltAddBackDollars =
    pass3.selectedMethod === 'ITEMIZED'
      ? pass3.scheduleA.deductibleSaltDollars
      : pass3.line12eDeductionDollars;

  // Form 6251 Line 2g: Specified Private Activity Bond Interest (1099-INT Box 9 + Schedule K-1)
  const pabAggregate = aggregateCentsForLine(
    [
      ...input.income.interest1099.map((slip) => slip.box9SpecifiedPrivateActivityBondInterestCents),
      ...(input.income.scheduleK1 ?? []).map((k1) => k1.privateActivityBondInterestCents),
    ],
    roundingMode
  );
  const privateActivityBondInterestDollars = pabAggregate.outputDollars;

  // Other AMT adjustments + K-1 AMT adjustment + optional ISO spread - prior-year tax refund included in income
  const rawOtherAdjDollars = roundCentsToDollars(
    input.amt?.otherAmtAdjustmentsCents ?? ZERO_CENTS
  );
  const k1AmtAdjDollars = aggregateCentsForLine(
    (input.income.scheduleK1 ?? []).map((k1) => k1.amtAdjustmentCents),
    roundingMode
  ).outputDollars;
  const priorRefundDollars = roundCentsToDollars(
    input.amt?.priorYearTaxRefundIncludedInIncomeCents ?? ZERO_CENTS
  );
  const isoSpreadDollars = roundCentsToDollars(params.isoSpreadCents ?? ZERO_CENTS);
  const otherAmtAdjustmentsDollars = addDollars(
    subDollars(rawOtherAdjDollars, priorRefundDollars),
    k1AmtAdjDollars,
    isoSpreadDollars
  );

  // IRC § 56(b)(1)(F): IRC § 68 overall itemized deduction reduction does not apply for AMT.
  const sec68RestoreDollars =
    pass3.selectedMethod === 'ITEMIZED'
      ? pass3.scheduleA.sec68ReductionDollars
      : ZERO_DOLLARS;

  // IRC § 56(a)(1)(A)(ii): Form 6251 Line 2l post-1986 depreciation adjustment (non-bonus GDS 200% DB)
  const depreciationAdjustmentLine2lDollars =
    params.form4562AmtDepreciationAdjustmentDollars ??
    snapshot?.pass1.form4562.amtDepreciationAdjustmentLine2lDollars ??
    ZERO_DOLLARS;

  // IRC § 56(b)(3): Form 3921 ISO exercise preference (Line 2i) & prior-year basis reversal (Line 2k)
  const resolvedForm3921 =
    params.form3921 ??
    ((input.income.isoExercises?.length ?? 0) > 0
      ? computeForm3921IsoTier7(input, ruleset, roundingMode)
      : undefined);
  const isoAmtPreferenceLine2iDollars =
    resolvedForm3921?.totalAmtPreferenceLine2iDollars ?? ZERO_DOLLARS;
  const isoDispositionAdjustmentLine2kDollars =
    resolvedForm3921?.totalAmtDispositionAdjustmentLine2kDollars ?? ZERO_DOLLARS;

  // IRC § 56(b)(1)(C): Form 4952 investment interest expense AMT adjustment (Line 2c)
  const rawInvIntForAmtCents = addCents(
    input.deductions.itemized?.investmentInterestCents ?? ZERO_CENTS,
    ...(input.income.scheduleK1 ?? []).map((k1) => k1.investmentInterestExpenseCents)
  );
  const resolvedForm4952 =
    params.form4952 ??
    (rawInvIntForAmtCents > 0 ||
    (input.investmentInterest4952?.priorYearDisallowedInvestmentInterestCents ?? 0) > 0
      ? computeForm4952Tier7({
          input,
          ruleset,
          roundingMode,
          scheduleD: schD,
          line7aDivOnlyDistributionsDollars: line7aDivOnlyDollars,
        })
      : undefined);
  const investmentInterestAmtAdjustmentLine2cDollars =
    pass3.selectedMethod === 'ITEMIZED' && resolvedForm4952?.isAttached
      ? resolvedForm4952.amtAdjustmentLine2cDollars
      : ZERO_DOLLARS;

  const amtiBeforeMfsAddBackDollars = subDollars(
    addDollars(
      regularTaxableIncomeUnflooredDollars,
      saltAddBackDollars,
      privateActivityBondInterestDollars,
      otherAmtAdjustmentsDollars,
      depreciationAdjustmentLine2lDollars,
      isoAmtPreferenceLine2iDollars,
      isoDispositionAdjustmentLine2kDollars,
      investmentInterestAmtAdjustmentLine2cDollars
    ),
    sec68RestoreDollars
  );

  const exemptionBeforePhaseoutDollars = amtRules.exemptionByStatus[filingStatus].value;
  const phaseoutThresholdDollars = amtRules.phaseoutThresholdByStatus[filingStatus].value;
  const phaseoutRateBps = amtRules.phaseoutRateBps.value;

  // IRC § 55(d)(2) flush sentence: MFS AMTI add-back above complete exemption phaseout threshold
  let mfsAddBackDollars: WholeDollars = ZERO_DOLLARS;
  if (filingStatus === 'MFS') {
    const mfsPhaseoutSpanDollars = wholeDollarsFromBigInt(
      roundRationalHalfUp(
        BigInt(exemptionBeforePhaseoutDollars) * 10_000n,
        BigInt(phaseoutRateBps)
      )
    );
    const mfsZeroExemptionThreshold = addDollars(phaseoutThresholdDollars, mfsPhaseoutSpanDollars);
    if (amtiBeforeMfsAddBackDollars > mfsZeroExemptionThreshold) {
      const excessOverZeroThresh = subDollars(
        amtiBeforeMfsAddBackDollars,
        mfsZeroExemptionThreshold
      );
      const rawAddBack = multiplyDollarsByRateBpsToDollars(excessOverZeroThresh, phaseoutRateBps);
      mfsAddBackDollars = minDollars(exemptionBeforePhaseoutDollars, rawAddBack);
    }
  }

  const amtiDollars = addDollars(amtiBeforeMfsAddBackDollars, mfsAddBackDollars);

  const excessOverPhaseoutStart = maxDollars(
    ZERO_DOLLARS,
    subDollars(amtiDollars, phaseoutThresholdDollars)
  );
  const rawPhaseoutReduction = multiplyDollarsByRateBpsToDollars(
    excessOverPhaseoutStart,
    phaseoutRateBps
  );
  const exemptionPhaseoutReductionDollars = minDollars(
    exemptionBeforePhaseoutDollars,
    rawPhaseoutReduction
  );
  const allowableExemptionDollars = subDollars(
    exemptionBeforePhaseoutDollars,
    exemptionPhaseoutReductionDollars
  );

  const amtTaxableExcessDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(amtiDollars, allowableExemptionDollars)
  );

  // 5-level Form 2555 resolution for Form 6251 FEITW—Line 7 & AMT Form 1116
  const resolvedForm2555: ComputedForm2555Tier3 | undefined =
    params.form2555 !== undefined
      ? params.form2555
      : snapshot !== undefined
        ? snapshot.form2555
        : (input.form2555?.length ?? 0) > 0
          ? computeForm2555Tier3(input, ruleset, roundingMode)
          : undefined;

  const wsLine2a: WholeDollars =
    params.form2555ExcludedForeignIncomeDollars !== undefined
      ? maxDollars(ZERO_DOLLARS, params.form2555ExcludedForeignIncomeDollars)
      : resolvedForm2555 !== undefined
        ? maxDollars(ZERO_DOLLARS, resolvedForm2555.totalNetExcludedForMagiAndFeitwDollars)
        : ZERO_DOLLARS;
  const wsLine2b = maxDollars(
    ZERO_DOLLARS,
    params.form2555RelatedDisallowedDeductionsDollars ?? ZERO_DOLLARS
  );
  const wsLine2c = maxDollars(ZERO_DOLLARS, subDollars(wsLine2a, wsLine2b));

  const netCapGainDollars = schD.isAttached
    ? minDollars(
        maxDollars(ZERO_DOLLARS, schD.netLongTermGainOrLossDollars),
        maxDollars(ZERO_DOLLARS, schD.combinedNetGainOrLossDollars)
      )
    : maxDollars(ZERO_DOLLARS, line7aDivOnlyDollars);

  const f4952Line4g =
    resolvedForm4952?.isAttached && resolvedForm4952.line4gElectedQualifiedDividendsAndLtcgDollars > 0
      ? resolvedForm4952.line4gElectedQualifiedDividendsAndLtcgDollars
      : ZERO_DOLLARS;
  const f4952Line4e =
    f4952Line4g > 0 ? resolvedForm4952!.line4eNetLongTermCapitalGainDollars : ZERO_DOLLARS;
  const f4952Line8 = minDollars(f4952Line4g, f4952Line4e);
  const f4952Line5 = maxDollars(ZERO_DOLLARS, subDollars(f4952Line4g, f4952Line4e));
  const effectiveNetCapGainDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(netCapGainDollars, f4952Line8)
  );
  const effectiveQualDivsDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(qualifiedDividendsDollars, f4952Line5)
  );

  const usesSchDWorksheet = (schD.isAttached && schD.requiresScheduleDTaxWorksheet) || f4952Line4g > 0;
  const rawTotalPrefDollars = addDollars(effectiveQualDivsDollars, effectiveNetCapGainDollars);

  // Regular-tax Schedule D Tax Worksheet (used for Part III Lines 20/27 and non-FEITW Line 16 fallback).
  // When wsLine2c > 0 and regularTI > 0, matches regular FEITW (f2555.ts) with 4-step cap-gain excess.
  let regSchDWs: ReturnType<typeof computeScheduleDTaxWorksheet> | undefined;
  if (usesSchDWorksheet && regularTaxableIncomeFloored > 0) {
    if (wsLine2c > 0) {
      regSchDWs = computeFeitwStackedScheduleDWorksheet({
        taxableIncomeLine15Dollars: regularTaxableIncomeFloored,
        excludedAddBackDollars: wsLine2c,
        qualifiedDividendsDollars,
        scheduleDLine15Dollars: schD.isAttached
          ? schD.netLongTermGainOrLossDollars
          : line7aDivOnlyDollars,
        scheduleDLine16Dollars: schD.isAttached
          ? schD.combinedNetGainOrLossDollars
          : line7aDivOnlyDollars,
        scheduleDLine18Dollars: schD.isAttached ? schD.collectibles28PctGainDollars : ZERO_DOLLARS,
        scheduleDLine19Dollars: schD.isAttached
          ? schD.unrecapturedSec1250GainDollars
          : ZERO_DOLLARS,
        ...(f4952Line4g > 0
          ? { form4952Line4gDollars: f4952Line4g, form4952Line4eDollars: f4952Line4e }
          : {}),
        filingStatus,
        ruleset,
      }).worksheet;
    } else {
      regSchDWs = computeScheduleDTaxWorksheet({
        taxableIncomeDollars: regularTaxableIncomeFloored,
        qualifiedDividendsDollars,
        scheduleDLine15Dollars: schD.isAttached
          ? schD.netLongTermGainOrLossDollars
          : line7aDivOnlyDollars,
        scheduleDLine16Dollars: schD.isAttached
          ? schD.combinedNetGainOrLossDollars
          : line7aDivOnlyDollars,
        scheduleDLine18Dollars: schD.isAttached ? schD.collectibles28PctGainDollars : ZERO_DOLLARS,
        scheduleDLine19Dollars: schD.isAttached
          ? schD.unrecapturedSec1250GainDollars
          : ZERO_DOLLARS,
        ...(f4952Line4g > 0
          ? { form4952Line4gDollars: f4952Line4g, form4952Line4eDollars: f4952Line4e }
          : {}),
        filingStatus,
        ruleset,
      });
    }
  }

  // Form 6251 Foreign Earned Income Tax Worksheet—Line 7 applies ONLY when Line 6 > 0 && wsLine2c > 0
  const useAmtFeitw = amtTaxableExcessDollars > 0 && wsLine2c > 0;
  const partIIILine12 = useAmtFeitw
    ? addDollars(amtTaxableExcessDollars, wsLine2c)
    : amtTaxableExcessDollars;

  const hasPreferentialIncome = amtTaxableExcessDollars > 0 && rawTotalPrefDollars > 0;

  let usedPartIIIPreferentialRates = false;
  let amtCapGainExcessDollars: WholeDollars = ZERO_DOLLARS;
  let amtLine4OrTmt: WholeDollars = ZERO_DOLLARS;
  let amtPartIIITaxedAt0Dollars: WholeDollars = ZERO_DOLLARS;
  let amtPartIIITaxedAt15Dollars: WholeDollars = ZERO_DOLLARS;
  let amtPartIIITaxedAt20Dollars: WholeDollars = ZERO_DOLLARS;
  let amtPartIIITaxedAt25Dollars: WholeDollars = ZERO_DOLLARS;

  // Part III Line 39 / flat 26%-28% bracket ceiling on partIIILine12 (wsLine3 when AMT FEITW active)
  const flatLine12Exact = computeAmtBracketTaxRational(partIIILine12, filingStatus, ruleset);
  const flatLine12Dollars = wholeDollarsFromBigInt(
    roundRationalHalfUp(flatLine12Exact.num, flatLine12Exact.den)
  );

  if (!hasPreferentialIncome) {
    amtLine4OrTmt = flatLine12Dollars;
  } else {
    usedPartIIIPreferentialRates = true;
    const qdcgtwThresholds = ruleset.qdcgtw[filingStatus];

    // IRS Form 6251 Part III "Form 2555": AMT capital gain excess compares raw preferential
    // income against Form 6251 Line 6 (amtTaxableExcessDollars), NEVER wsLine3 (partIIILine12)!
    amtCapGainExcessDollars = useAmtFeitw
      ? maxDollars(ZERO_DOLLARS, subDollars(rawTotalPrefDollars, amtTaxableExcessDollars))
      : ZERO_DOLLARS;

    let amtNetCapGain = effectiveNetCapGainDollars;
    let amtQualDivs = effectiveQualDivsDollars;
    let amtSchD18 = usesSchDWorksheet
      ? maxDollars(ZERO_DOLLARS, schD.collectibles28PctGainDollars)
      : ZERO_DOLLARS;
    let amtSchD19 = usesSchDWorksheet
      ? maxDollars(ZERO_DOLLARS, schD.unrecapturedSec1250GainDollars)
      : ZERO_DOLLARS;

    if (amtCapGainExcessDollars > 0) {
      // 1. Reduce net capital gain (QDCGTW Line 3 / Schedule D Tax WS Line 9)
      const reducedFromCapGain = minDollars(amtNetCapGain, amtCapGainExcessDollars);
      amtNetCapGain = subDollars(amtNetCapGain, reducedFromCapGain);
      // 2. Reduce qualified dividends (QDCGTW Line 2 / Schedule D Tax WS Line 6) by remainder
      const remainingExcessForQd = subDollars(amtCapGainExcessDollars, reducedFromCapGain);
      if (remainingExcessForQd > 0) {
        amtQualDivs = maxDollars(ZERO_DOLLARS, subDollars(amtQualDivs, remainingExcessForQd));
      }
      if (usesSchDWorksheet) {
        // 3. Reduce Schedule D Line 18 (28% collectibles) by amtCapGainExcess
        const reducedFrom28Pct = minDollars(amtSchD18, amtCapGainExcessDollars);
        amtSchD18 = subDollars(amtSchD18, reducedFrom28Pct);
        // 4. Unrecaptured § 1250 Gain WS Lines 14–18: excess remaining after 28% collectibles
        //    reduces § 1250 gain, capped at reduced net capital gain (preserves 0%/15%/20% pool).
        const remainingExcessFor1250 = subDollars(amtCapGainExcessDollars, reducedFrom28Pct);
        amtSchD19 = minDollars(
          amtNetCapGain,
          maxDollars(ZERO_DOLLARS, subDollars(amtSchD19, remainingExcessFor1250))
        );
      }
    }

    const amtTotalPrefLine10 = addDollars(amtQualDivs, amtNetCapGain);
    let line13Zero15Or20Pool: WholeDollars;
    let line14Sec1250: WholeDollars;
    let line15CombinedPref: WholeDollars;

    if (usesSchDWorksheet) {
      const amtLine11 = addDollars(amtSchD18, amtSchD19);
      const amtLine12Min = minDollars(amtNetCapGain, amtLine11);
      line13Zero15Or20Pool = maxDollars(ZERO_DOLLARS, subDollars(amtTotalPrefLine10, amtLine12Min));
      line14Sec1250 = amtSchD19;
      line15CombinedPref = minDollars(
        addDollars(line13Zero15Or20Pool, line14Sec1250),
        amtTotalPrefLine10
      );
    } else {
      line13Zero15Or20Pool = amtTotalPrefLine10;
      line14Sec1250 = ZERO_DOLLARS;
      line15CombinedPref = line13Zero15Or20Pool;
    }

    const line16 = minDollars(partIIILine12, line15CombinedPref);
    const line17 = maxDollars(ZERO_DOLLARS, subDollars(partIIILine12, line16));
    const line18Exact = computeAmtBracketTaxRational(line17, filingStatus, ruleset);

    // Part III Line 20 (QDCGTW Line 5 or Sch D WS Line 14) and Line 27 (QDCGTW Line 5 or Sch D WS Line 21)
    // Strictly regular-tax values (never refigured for AMT capital gain excess).
    let partIIILine20: WholeDollars;
    let partIIILine27: WholeDollars;
    if (regularTaxableIncomeFloored <= 0) {
      // Continuous with regularTI = $1 when Form 2555 applies: enter regular FEITW Line 3 (= wsLine2c)
      partIIILine20 = wsLine2c;
      partIIILine27 = wsLine2c;
    } else if (regSchDWs !== undefined) {
      partIIILine20 = regSchDWs.line14TaxableMinusPool;
      partIIILine27 = regSchDWs.line21OrdinaryIncomeTaxBase;
    } else {
      const regQdcgtwLine5 = addDollars(
        maxDollars(ZERO_DOLLARS, subDollars(regularTaxableIncomeFloored, rawTotalPrefDollars)),
        wsLine2c
      );
      partIIILine20 = regQdcgtwLine5;
      partIIILine27 = regQdcgtwLine5;
    }

    const line19ZeroCeiling = qdcgtwThresholds.zeroRateCeilingDollars;
    const line21RoomAt0 = maxDollars(ZERO_DOLLARS, subDollars(line19ZeroCeiling, partIIILine20));
    const line22 = minDollars(partIIILine12, line13Zero15Or20Pool);
    const line23TaxedAt0 = minDollars(line21RoomAt0, line22);
    const line24 = subDollars(line22, line23TaxedAt0);

    const line25FifteenCeiling = qdcgtwThresholds.fifteenRateCeilingDollars;
    const line28 = addDollars(line21RoomAt0, partIIILine27);
    const line29RoomAt15 = maxDollars(ZERO_DOLLARS, subDollars(line25FifteenCeiling, line28));
    const line30TaxedAt15 = minDollars(line24, line29RoomAt15);
    const line31Exact = rational(BigInt(line30TaxedAt15) * 15n, 100n);

    const line32 = addDollars(line23TaxedAt0, line30TaxedAt15);
    const line33TaxedAt20 = maxDollars(ZERO_DOLLARS, subDollars(line22, line32));
    const line34Exact = rational(BigInt(line33TaxedAt20) * 20n, 100n);

    let line36TaxedAt25: WholeDollars = ZERO_DOLLARS;
    let line37Exact = rational(0n, 1n);
    if (line14Sec1250 > 0) {
      const line35 = addDollars(line17, line32, line33TaxedAt20);
      line36TaxedAt25 = maxDollars(ZERO_DOLLARS, subDollars(partIIILine12, line35));
      line37Exact = rational(
        BigInt(line36TaxedAt25) * BigInt(ruleset.capitalGains.unrecapturedSec1250RateBps.value),
        10_000n
      );
    }

    const line38Exact = addRational(
      addRational(line18Exact, line31Exact),
      addRational(line34Exact, line37Exact)
    );
    const line38Dollars = wholeDollarsFromBigInt(
      roundRationalHalfUp(line38Exact.num, line38Exact.den)
    );

    if (line38Dollars <= flatLine12Dollars) {
      amtPartIIITaxedAt0Dollars = line23TaxedAt0;
      amtPartIIITaxedAt15Dollars = line30TaxedAt15;
      amtPartIIITaxedAt20Dollars = line33TaxedAt20;
      amtPartIIITaxedAt25Dollars = line36TaxedAt25;
    }

    // Part III Line 40 = min(Line 38, Line 39)
    amtLine4OrTmt = minDollars(line38Dollars, flatLine12Dollars);
  }

  let amtFeitwLine4Dollars: WholeDollars = ZERO_DOLLARS;
  let amtFeitwLine5Dollars: WholeDollars = ZERO_DOLLARS;
  let line7BeforeAmtFtcDollars: WholeDollars = ZERO_DOLLARS;

  if (useAmtFeitw) {
    amtFeitwLine4Dollars = amtLine4OrTmt;
    // AMT FEITW Line 5: ALWAYS flat 26%/28% AMT brackets on Line 2c (NEVER Part III!)
    const wsLine5Exact = computeAmtBracketTaxRational(wsLine2c, filingStatus, ruleset);
    amtFeitwLine5Dollars = wholeDollarsFromBigInt(
      roundRationalHalfUp(wsLine5Exact.num, wsLine5Exact.den)
    );
    // AMT FEITW Line 6 -> Form 6251 Line 7
    line7BeforeAmtFtcDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(amtFeitwLine4Dollars, amtFeitwLine5Dollars)
    );
  } else {
    line7BeforeAmtFtcDollars = amtLine4OrTmt;
  }

  // Standalone Form 1040 Line 16 regular-tax fallback (includes FEITW when Form 2555 applies)
  let regularTaxLine16Resolved: WholeDollars;
  if (params.regularTaxLine16Dollars !== undefined) {
    regularTaxLine16Resolved = params.regularTaxLine16Dollars;
  } else if (regularTaxableIncomeFloored <= 0) {
    regularTaxLine16Resolved = ZERO_DOLLARS;
  } else if (wsLine2c > 0) {
    // Never pass `record` here — avoids duplicate `feitw.*` lineIds in DAG (`dag.ts:105`)
    regularTaxLine16Resolved = computeFeitwTaxTier3({
      taxableIncomeDollars: regularTaxableIncomeFloored,
      netExcludedForeignIncomeDollars: wsLine2a,
      relatedDisallowedDeductionsDollars: wsLine2b,
      filingStatus,
      ruleset,
      qualifiedDividendsDollars,
      capitalGainDistributionsDollars: netCapGainDollars,
      scheduleDLine15Dollars: schD.isAttached
        ? schD.netLongTermGainOrLossDollars
        : f4952Line4g > 0
          ? line7aDivOnlyDollars
          : undefined,
      scheduleDLine16Dollars: schD.isAttached
        ? schD.combinedNetGainOrLossDollars
        : f4952Line4g > 0
          ? line7aDivOnlyDollars
          : undefined,
      scheduleDLine18Dollars: schD.isAttached ? schD.collectibles28PctGainDollars : undefined,
      scheduleDLine19Dollars: schD.isAttached ? schD.unrecapturedSec1250GainDollars : undefined,
      ...(f4952Line4g > 0
        ? { form4952Line4gDollars: f4952Line4g, form4952Line4eDollars: f4952Line4e }
        : {}),
      requiresScheduleDTaxWorksheet: usesSchDWorksheet,
    }).line6FinalTaxDollars;
  } else if (regSchDWs !== undefined) {
    regularTaxLine16Resolved = regSchDWs.line47FinalTaxDollars;
  } else if (qualifiedDividendsDollars > 0 || netCapGainDollars > 0) {
    regularTaxLine16Resolved = computeQdcgtw({
      taxableIncomeDollars: regularTaxableIncomeFloored,
      qualifiedDividendsDollars,
      capitalGainDistributionsDollars: netCapGainDollars,
      filingStatus,
      ruleset,
    }).line25FinalTaxDollars;
  } else {
    regularTaxLine16Resolved = computeRegularTax(
      regularTaxableIncomeFloored,
      filingStatus,
      ruleset
    ).taxDollars;
  }

  // Form 6251 Line 8 (AMTFTC), Line 9 (TMT), Line 10 (Regular Tax - Regular FTC), Line 11 (AMT)
  // Exact identity: AGI + (Line 10 excl. Form 2555 Line 50) + (Line 45 + Line 50) === Line 9 + Line 45
  // on all real returns, while honoring synthetic agiDollars / form2555ExcludedForeignIncomeDollars
  // without double-counting onto un-excluded snapshot Line 9.
  const snapshotLine10ExclLine50: WholeDollars =
    snapshot !== undefined
      ? subDollars(
          snapshot.pass1.schedule1Line26TotalAdjustmentsDollars,
          snapshot.pass1.schedule1Line24jForeignHousingDeductionDollars
        )
      : ZERO_DOLLARS;

  const worldwideGrossIncomeResolved: WholeDollars =
    params.worldwideGrossIncomeDollars !== undefined
      ? maxDollars(ZERO_DOLLARS, params.worldwideGrossIncomeDollars)
      : params.agiDollars !== undefined
        ? maxDollars(ZERO_DOLLARS, addDollars(params.agiDollars, snapshotLine10ExclLine50, wsLine2a))
        : snapshot !== undefined
          ? maxDollars(
              ZERO_DOLLARS,
              addDollars(
                snapshot.line9TotalIncomeDollars,
                computeForm2555Line45ExclusionDollars(snapshot.form2555)
              )
            )
          : maxDollars(ZERO_DOLLARS, addDollars(agiDollars, wsLine2a));

  // Standalone fallback: resolve regular Form 1116 without `record` so no `f1116.*`/`sch3.line1`
  // traces are emitted inside Form 6251.
  const resolvedForm1116: ComputedForm1116Tier3 | undefined =
    params.form1116 !== undefined
      ? params.form1116
      : hasForeignTaxInputs
        ? computeForm1116Tier3({
            input,
            ruleset,
            roundingMode,
            agiDollars,
            taxableIncomeLine15Dollars: regularTaxableIncomeFloored,
            regularTaxBeforeCreditsDollars: regularTaxLine16Resolved,
            seniorDeductionLine13aDollars: seniorDeductionAddBackDollars,
            pass3,
            scheduleD: schD,
            worldwideQualifiedDividendsDollars: qualifiedDividendsDollars,
            worldwideNetLtcgDollars: netCapGainDollars,
            ...(resolvedForm2555 !== undefined ? { form2555: resolvedForm2555 } : {}),
            ...(params.form2555ExcludedForeignIncomeDollars !== undefined
              ? { form2555ExcludedForeignEarnedIncomeDollars: wsLine2a }
              : {}),
            ...(wsLine2b > 0 ? { form2555RelatedDisallowedDeductionsDollars: wsLine2b } : {}),
            worldwideGrossIncomeDollars: worldwideGrossIncomeResolved,
          })
        : undefined;

  const regularFtcLine10SubDollars =
    resolvedForm1116?.schedule3Line1ForeignTaxCreditDollars ?? ZERO_DOLLARS;
  const amtForeignTaxCreditLine8Dollars =
    resolvedForm1116 !== undefined
      ? computeAmtForeignTaxCreditDollars({
          input,
          ruleset,
          roundingMode,
          form1116: resolvedForm1116,
          pass3,
          amtiDollars,
          line7AmtTaxBeforeFtcDollars: line7BeforeAmtFtcDollars,
          worldwideGrossIncomeDollars: worldwideGrossIncomeResolved,
          privateActivityBondInterestDollars,
          otherAmtAdjustmentsDollars,
          ...(resolvedForm2555 !== undefined ? { form2555: resolvedForm2555 } : {}),
          ...(params.form2555ExcludedForeignIncomeDollars !== undefined
            ? { form2555ExcludedForeignEarnedIncomeDollars: wsLine2a }
            : {}),
          amtPartIIITaxedAt0Dollars,
          amtPartIIITaxedAt15Dollars,
          amtPartIIITaxedAt20Dollars,
          amtPartIIITaxedAt25Dollars,
        })
      : ZERO_DOLLARS;

  // Form 6251 Line 9: Tentative Minimum Tax = max(0, Line 7 - Line 8)
  const tentativeMinimumTaxDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(line7BeforeAmtFtcDollars, amtForeignTaxCreditLine8Dollars)
  );
  // Form 6251 Line 10: Regular Tax minus Regular FTC = max(0, Line 16 - Sch 3 Line 1)
  const regularTaxForAmtComparisonDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(regularTaxLine16Resolved, regularFtcLine10SubDollars)
  );
  // Form 6251 Line 11: Alternative Minimum Tax = max(0, Line 9 - Line 10)
  const amtTaxLine11Dollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(tentativeMinimumTaxDollars, regularTaxForAmtComparisonDollars)
  );

  const isAttached =
    amtTaxLine11Dollars > 0 ||
    privateActivityBondInterestDollars > 0 ||
    otherAmtAdjustmentsDollars !== 0 ||
    isoAmtPreferenceLine2iDollars > 0 ||
    isoDispositionAdjustmentLine2kDollars !== 0 ||
    investmentInterestAmtAdjustmentLine2cDollars !== 0 ||
    Boolean(input.scopeTriggers?.hasAmtPreferenceItems6251);

  const result: ComputedForm6251Tier2 = Object.freeze({
    isAttached,
    regularTaxableIncomeUnflooredDollars,
    saltAddBackDollars,
    privateActivityBondInterestDollars,
    otherAmtAdjustmentsDollars,
    amtiBeforeMfsAddBackDollars,
    mfsAddBackDollars,
    amtiDollars,
    exemptionBeforePhaseoutDollars,
    exemptionPhaseoutReductionDollars,
    allowableExemptionDollars,
    amtTaxableExcessDollars,
    tentativeMinimumTaxDollars,
    regularTaxForAmtComparisonDollars,
    amtTaxLine11Dollars,
    usedPartIIIPreferentialRates,
    ...(useAmtFeitw ? { usedForeignEarnedIncomeTaxWorksheet: true } : {}),
    ...(seniorDeductionAddBackDollars > 0 ? { seniorDeductionAddBackDollars } : {}),
    ...(amtForeignTaxCreditLine8Dollars > 0 ? { amtForeignTaxCreditLine8Dollars } : {}),
    ...(depreciationAdjustmentLine2lDollars !== 0 ? { depreciationAdjustmentLine2lDollars } : {}),
    ...(isoAmtPreferenceLine2iDollars !== 0 ? { isoAmtPreferenceLine2iDollars } : {}),
    ...(isoDispositionAdjustmentLine2kDollars !== 0
      ? { isoDispositionAdjustmentLine2kDollars }
      : {}),
    ...(investmentInterestAmtAdjustmentLine2cDollars !== 0
      ? { investmentInterestAmtAdjustmentLine2cDollars }
      : {}),
  });

  if (params.record !== undefined && isAttached) {
    const amtRateAuth = amtRules.rate26Bps.authority;
    const exemptionAuth = amtRules.exemptionByStatus[filingStatus].authority;
    const phaseoutAuth = amtRules.phaseoutRateBps.authority;
    const amtFeitwAuth = ruleset.foreignEarnedIncome.maxExclusionDollars.authority;

    if (seniorDeductionAddBackDollars > 0) {
      params.record(
        createDollarLineTrace({
          lineId: 'f6251.line1a',
          outputDollars: line1aDeductionsExcludingSeniorDollars,
          inputs: ['f1040.line14', 'f1040.line13a'],
          formulaId: 'f6251_line1a_deductions_excluding_senior',
          authorityRef: withAuthorityLine(
            ruleset.seniorDeduction.enabled.authority,
            'Form 6251 Line 1a'
          ),
        })
      );
    }

    params.record(
      createDollarLineTrace({
        lineId: 'f6251.line1',
        outputDollars: regularTaxableIncomeUnflooredDollars,
        inputs:
          seniorDeductionAddBackDollars > 0
            ? ['f1040.line11', 'f6251.line1a']
            : ['f1040.line11', 'f1040.line14'],
        formulaId:
          seniorDeductionAddBackDollars > 0
            ? 'f6251_line1b_unfloored_ti_with_senior_addback'
            : 'f6251_unfloored_regular_taxable_income',
        authorityRef: withAuthorityLine(
          exemptionAuth,
          seniorDeductionAddBackDollars > 0 ? 'Form 6251 Line 1b' : 'Form 6251 Line 1'
        ),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f6251.line2a',
        outputDollars: saltAddBackDollars,
        inputs:
          pass3.selectedMethod === 'ITEMIZED' ? ['schA.line5eSalt'] : ['f1040.line12e'],
        formulaId:
          pass3.selectedMethod === 'ITEMIZED'
            ? 'f6251_salt_addback_itemized'
            : 'f6251_standard_deduction_addback',
        authorityRef: withAuthorityLine(exemptionAuth, 'Form 6251 Line 2a'),
      })
    );
    params.record(
      createRoundedLineTrace({
        lineId: 'f6251.line2g',
        rawValueCents: pabAggregate.rawValueCents,
        outputDollars: privateActivityBondInterestDollars,
        inputs: ['income.interest1099[*].box9SpecifiedPrivateActivityBondInterestCents'],
        formulaId: `aggregate(${roundingMode})`,
        authorityRef: withAuthorityLine(exemptionAuth, 'Form 6251 Line 2g'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f6251.line2other',
        outputDollars: otherAmtAdjustmentsDollars,
        inputs: [
          'amt.otherAmtAdjustmentsCents',
          'amt.priorYearTaxRefundIncludedInIncomeCents',
        ],
        formulaId: 'f6251_other_adjustments_net_refund',
        authorityRef: withAuthorityLine(exemptionAuth, 'Form 6251 Lines 2b–3'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f6251.line4',
        outputDollars: amtiDollars,
        inputs: ['f6251.line1', 'f6251.line2a', 'f6251.line2g', 'f6251.line2other'],
        formulaId:
          mfsAddBackDollars > 0 ? 'f6251_amti_with_mfs_addback' : 'f6251_amti',
        authorityRef: withAuthorityLine(phaseoutAuth, 'Form 6251 Line 4'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f6251.line5',
        outputDollars: allowableExemptionDollars,
        inputs: ['f6251.line4', 'header.filingStatus'],
        formulaId: 'f6251_exemption_phaseout',
        authorityRef: withAuthorityLine(phaseoutAuth, 'Form 6251 Line 5'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f6251.line6',
        outputDollars: amtTaxableExcessDollars,
        inputs: ['f6251.line4', 'f6251.line5'],
        formulaId: 'f6251_amt_taxable_excess',
        authorityRef: withAuthorityLine(exemptionAuth, 'Form 6251 Line 6'),
      })
    );

    if (useAmtFeitw) {
      params.record(
        createDollarLineTrace({
          lineId: 'f6251.feitw.line2c',
          outputDollars: wsLine2c,
          inputs: ['f2555.totalNetExcluded'],
          formulaId: 'f6251_feitw_line2c_net_excluded',
          authorityRef: withAuthorityLine(amtFeitwAuth, 'Form 6251 FEITW Line 2c'),
        })
      );
      params.record(
        createDollarLineTrace({
          lineId: 'f6251.feitw.line3',
          outputDollars: partIIILine12,
          inputs: ['f6251.line6', 'f6251.feitw.line2c'],
          formulaId: 'f6251_feitw_line3_combined_excess',
          authorityRef: withAuthorityLine(amtFeitwAuth, 'Form 6251 FEITW Line 3'),
        })
      );
      params.record(
        createDollarLineTrace({
          lineId: 'f6251.feitw.line4',
          outputDollars: amtFeitwLine4Dollars,
          inputs: ['f6251.feitw.line3'],
          formulaId: usedPartIIIPreferentialRates
            ? amtCapGainExcessDollars > 0
              ? 'f6251_feitw_line4_part_iii_amt_cap_gain_excess'
              : 'f6251_feitw_line4_part_iii'
            : 'f6251_feitw_line4_26_28_brackets',
          authorityRef: withAuthorityLine(amtRateAuth, 'Form 6251 FEITW Line 4'),
        })
      );
      params.record(
        createDollarLineTrace({
          lineId: 'f6251.feitw.line5',
          outputDollars: amtFeitwLine5Dollars,
          inputs: ['f6251.feitw.line2c'],
          formulaId: 'f6251_feitw_line5_26_28_brackets',
          authorityRef: withAuthorityLine(amtRateAuth, 'Form 6251 FEITW Line 5'),
        })
      );
    }

    params.record(
      createDollarLineTrace({
        lineId: 'f6251.line7',
        outputDollars: line7BeforeAmtFtcDollars,
        inputs: useAmtFeitw ? ['f6251.feitw.line4', 'f6251.feitw.line5'] : ['f6251.line6'],
        formulaId: useAmtFeitw
          ? usedPartIIIPreferentialRates
            ? 'f6251_feitw_part_iii_line7_tmt'
            : 'f6251_feitw_26_28_line7_tmt'
          : usedPartIIIPreferentialRates
            ? 'f6251_part_iii_preferential_tmt'
            : 'f6251_26_28_bracket_tmt',
        authorityRef: withAuthorityLine(amtRateAuth, 'Form 6251 Line 7'),
      })
    );

    if (amtForeignTaxCreditLine8Dollars > 0) {
      const ftcAuth = ruleset.foreignTaxCredit.sec904jDirectCreditCapByStatus[filingStatus].authority;
      params.record(
        createDollarLineTrace({
          lineId: 'f6251.line8',
          outputDollars: amtForeignTaxCreditLine8Dollars,
          inputs: ['f6251.line4', 'f6251.line7'],
          formulaId: resolvedForm1116?.usedSec904jDirectCreditBypass
            ? 'f6251_line8_amt_ftc_sec904j_bypass'
            : 'f6251_line8_amt_ftc_f1116',
          authorityRef: withAuthorityLine(ftcAuth, 'Form 6251 Line 8'),
        })
      );
      params.record(
        createDollarLineTrace({
          lineId: 'f6251.line9',
          outputDollars: tentativeMinimumTaxDollars,
          inputs: ['f6251.line7', 'f6251.line8'],
          formulaId: 'f6251_line9_tentative_minimum_tax',
          authorityRef: withAuthorityLine(amtRateAuth, 'Form 6251 Line 9'),
        })
      );
    }

    params.record(
      createDollarLineTrace({
        lineId: 'f6251.line10',
        outputDollars: regularTaxForAmtComparisonDollars,
        inputs: regularFtcLine10SubDollars > 0 ? ['f1040.line16', 'sch3.line1'] : ['f1040.line16'],
        formulaId:
          regularFtcLine10SubDollars > 0
            ? 'f6251_regular_tax_minus_ftc'
            : 'f6251_regular_tax_comparison',
        authorityRef: withAuthorityLine(amtRateAuth, 'Form 6251 Line 10'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f6251.line11',
        outputDollars: amtTaxLine11Dollars,
        inputs:
          amtForeignTaxCreditLine8Dollars > 0
            ? ['f6251.line9', 'f6251.line10']
            : ['f6251.line7', 'f6251.line10'],
        formulaId: 'f6251_amt_tax_owed',
        authorityRef: withAuthorityLine(amtRateAuth, 'Form 6251 Line 11 / Schedule 2 Line 1'),
      })
    );
  }

  return result;
}
