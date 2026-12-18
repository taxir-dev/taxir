import type {
  Cents,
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
 * - Line 1: Unfloored regular taxable income (`AGI - Line 14 Total Deductions`)
 * - Line 2a: Schedule A deductible SALT add-back (when itemizing) or Form 1040 Line 12e
 *   standard deduction add-back (when taking the standard deduction)
 * - Line 2g: Tax-exempt specified private activity bond interest (`1099-INT Box 9`)
 * - Other adjustments (`amt.otherAmtAdjustmentsCents`, optional `isoSpreadCents`) minus
 *   prior-year taxable state/local tax refund (`amt.priorYearTaxRefundIncludedInIncomeCents`)
 * - `IRC § 55(d)(2)` MFS high-income AMTI add-back above complete phaseout threshold
 * - Exemption phaseout across BOTH TY 2026 (`50%` = `5000` bps above `$500k/$1M`) and
 *   TY 2025 (`25%` = `2500` bps above `$626,350/$1,252,700`)
 * - Form 6251 Part III preferential capital gains/qualified dividends rate ceiling
 *   (`0% / 15% / 20%` and `25%` unrecaptured § 1250) so LTCG/QDIV never pay 26%/28% AMT
 * - Output `amtTaxLine11Dollars = max(0, TMT - regularTax)` flowing to Schedule 2 Part I Line 1.
 */
export function computeForm6251Tier2(params: Form6251Tier2Params): ComputedForm6251Tier2 {
  const { input } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const { filingStatus } = input.header;
  const amtRules = ruleset.amt;

  const needsSnapshot =
    params.agiDollars === undefined ||
    params.pass3 === undefined ||
    params.scheduleD === undefined ||
    params.line3aQualifiedDividendsDollars === undefined ||
    params.line7aCapitalGainDistributionsDollars === undefined;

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

  // Form 6251 Line 1: unfloored taxable income (AGI - Total Deductions)
  const regularTaxableIncomeUnflooredDollars = subDollars(
    agiDollars,
    pass3.line14TotalDeductionsDollars
  );
  const regularTaxableIncomeFloored = maxDollars(
    ZERO_DOLLARS,
    regularTaxableIncomeUnflooredDollars
  );

  // Form 6251 Line 2a: Schedule A SALT (when itemizing) or Standard Deduction (when not)
  const saltAddBackDollars =
    pass3.selectedMethod === 'ITEMIZED'
      ? pass3.scheduleA.deductibleSaltDollars
      : pass3.line12eDeductionDollars;

  // Form 6251 Line 2g: Specified Private Activity Bond Interest (1099-INT Box 9)
  const pabAggregate = aggregateCentsForLine(
    input.income.interest1099.map((slip) => slip.box9SpecifiedPrivateActivityBondInterestCents),
    roundingMode
  );
  const privateActivityBondInterestDollars = pabAggregate.outputDollars;

  // Other AMT adjustments + optional ISO spread - prior-year tax refund included in income
  const rawOtherAdjDollars = roundCentsToDollars(
    input.amt?.otherAmtAdjustmentsCents ?? ZERO_CENTS
  );
  const priorRefundDollars = roundCentsToDollars(
    input.amt?.priorYearTaxRefundIncludedInIncomeCents ?? ZERO_CENTS
  );
  const isoSpreadDollars = roundCentsToDollars(params.isoSpreadCents ?? ZERO_CENTS);
  const otherAmtAdjustmentsDollars = addDollars(
    subDollars(rawOtherAdjDollars, priorRefundDollars),
    isoSpreadDollars
  );

  // IRC § 56(b)(1)(F): IRC § 68 overall itemized deduction reduction does not apply for AMT.
  const sec68RestoreDollars =
    pass3.selectedMethod === 'ITEMIZED'
      ? pass3.scheduleA.sec68ReductionDollars
      : ZERO_DOLLARS;

  const amtiBeforeMfsAddBackDollars = subDollars(
    addDollars(
      regularTaxableIncomeUnflooredDollars,
      saltAddBackDollars,
      privateActivityBondInterestDollars,
      otherAmtAdjustmentsDollars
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

  const netCapGainDollars = schD.isAttached
    ? minDollars(
        maxDollars(ZERO_DOLLARS, schD.netLongTermGainOrLossDollars),
        maxDollars(ZERO_DOLLARS, schD.combinedNetGainOrLossDollars)
      )
    : maxDollars(ZERO_DOLLARS, line7aDivOnlyDollars);

  const usesSchDWorksheet = schD.isAttached && schD.requiresScheduleDTaxWorksheet;
  const schDWs = usesSchDWorksheet
    ? computeScheduleDTaxWorksheet({
        taxableIncomeDollars: regularTaxableIncomeFloored,
        qualifiedDividendsDollars,
        scheduleDLine15Dollars: schD.netLongTermGainOrLossDollars,
        scheduleDLine16Dollars: schD.combinedNetGainOrLossDollars,
        scheduleDLine18Dollars: schD.collectibles28PctGainDollars,
        scheduleDLine19Dollars: schD.unrecapturedSec1250GainDollars,
        filingStatus,
        ruleset,
      })
    : undefined;

  const hasPreferentialIncome =
    amtTaxableExcessDollars > 0 && (qualifiedDividendsDollars > 0 || netCapGainDollars > 0);

  let usedPartIIIPreferentialRates = false;
  let tentativeMinimumTaxDollars: WholeDollars = ZERO_DOLLARS;

  const flatBracketExact = computeAmtBracketTaxRational(
    amtTaxableExcessDollars,
    filingStatus,
    ruleset
  );
  const flatBracketDollars = wholeDollarsFromBigInt(
    roundRationalHalfUp(flatBracketExact.num, flatBracketExact.den)
  );

  if (!hasPreferentialIncome) {
    tentativeMinimumTaxDollars = flatBracketDollars;
  } else {
    usedPartIIIPreferentialRates = true;
    const qdcgtwThresholds = ruleset.qdcgtw[filingStatus];

    const line13Zero15Or20Pool = schDWs
      ? schDWs.line13Zero15Or20PctPool
      : addDollars(qualifiedDividendsDollars, netCapGainDollars);
    const line14Sec1250 = schDWs ? maxDollars(ZERO_DOLLARS, schD.unrecapturedSec1250GainDollars) : ZERO_DOLLARS;
    const line15CombinedPref = schDWs
      ? minDollars(
          addDollars(line13Zero15Or20Pool, line14Sec1250),
          schDWs.line10TotalPreferentialIncome
        )
      : line13Zero15Or20Pool;

    const line16 = minDollars(amtTaxableExcessDollars, line15CombinedPref);
    const line17 = maxDollars(ZERO_DOLLARS, subDollars(amtTaxableExcessDollars, line16));
    const line18Exact = computeAmtBracketTaxRational(line17, filingStatus, ruleset);

    const regularOrdinaryIncome =
      regularTaxableIncomeFloored <= 0
        ? ZERO_DOLLARS
        : schDWs
          ? schDWs.line21OrdinaryIncomeTaxBase
          : maxDollars(ZERO_DOLLARS, subDollars(regularTaxableIncomeFloored, line13Zero15Or20Pool));

    const line19ZeroCeiling = qdcgtwThresholds.zeroRateCeilingDollars;
    const line21RoomAt0 = maxDollars(ZERO_DOLLARS, subDollars(line19ZeroCeiling, regularOrdinaryIncome));
    const line22 = minDollars(amtTaxableExcessDollars, line13Zero15Or20Pool);
    const line23TaxedAt0 = minDollars(line21RoomAt0, line22);
    const line24 = subDollars(line22, line23TaxedAt0);

    const line25FifteenCeiling = qdcgtwThresholds.fifteenRateCeilingDollars;
    const line28 = addDollars(line21RoomAt0, regularOrdinaryIncome);
    const line29RoomAt15 = maxDollars(ZERO_DOLLARS, subDollars(line25FifteenCeiling, line28));
    const line30TaxedAt15 = minDollars(line24, line29RoomAt15);
    const line31Exact = rational(BigInt(line30TaxedAt15) * 15n, 100n);

    const line32 = addDollars(line23TaxedAt0, line30TaxedAt15);
    const line33TaxedAt20 = maxDollars(ZERO_DOLLARS, subDollars(line22, line32));
    const line34Exact = rational(BigInt(line33TaxedAt20) * 20n, 100n);

    let line37Exact = rational(0n, 1n);
    if (line14Sec1250 > 0) {
      const line35 = addDollars(line17, line32, line33TaxedAt20);
      const line36TaxedAt25 = maxDollars(ZERO_DOLLARS, subDollars(amtTaxableExcessDollars, line35));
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

    tentativeMinimumTaxDollars = minDollars(line38Dollars, flatBracketDollars);
  }

  let regularTaxForAmtComparisonDollars: WholeDollars;
  if (params.regularTaxLine16Dollars !== undefined) {
    regularTaxForAmtComparisonDollars = params.regularTaxLine16Dollars;
  } else if (regularTaxableIncomeFloored <= 0) {
    regularTaxForAmtComparisonDollars = ZERO_DOLLARS;
  } else if (schDWs !== undefined) {
    regularTaxForAmtComparisonDollars = schDWs.line47FinalTaxDollars;
  } else if (qualifiedDividendsDollars > 0 || netCapGainDollars > 0) {
    regularTaxForAmtComparisonDollars = computeQdcgtw({
      taxableIncomeDollars: regularTaxableIncomeFloored,
      qualifiedDividendsDollars,
      capitalGainDistributionsDollars: netCapGainDollars,
      filingStatus,
      ruleset,
    }).line25FinalTaxDollars;
  } else {
    regularTaxForAmtComparisonDollars = computeRegularTax(
      regularTaxableIncomeFloored,
      filingStatus,
      ruleset
    ).taxDollars;
  }

  const amtTaxLine11Dollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(tentativeMinimumTaxDollars, regularTaxForAmtComparisonDollars)
  );

  const isAttached =
    amtTaxLine11Dollars > 0 ||
    privateActivityBondInterestDollars > 0 ||
    otherAmtAdjustmentsDollars !== 0 ||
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
  });

  if (params.record !== undefined && isAttached) {
    const amtRateAuth = amtRules.rate26Bps.authority;
    const exemptionAuth = amtRules.exemptionByStatus[filingStatus].authority;
    const phaseoutAuth = amtRules.phaseoutRateBps.authority;

    params.record(
      createDollarLineTrace({
        lineId: 'f6251.line1',
        outputDollars: regularTaxableIncomeUnflooredDollars,
        inputs: ['f1040.line11', 'f1040.line14'],
        formulaId: 'f6251_unfloored_regular_taxable_income',
        authorityRef: withAuthorityLine(exemptionAuth, 'Form 6251 Line 1'),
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
    params.record(
      createDollarLineTrace({
        lineId: 'f6251.line7',
        outputDollars: tentativeMinimumTaxDollars,
        inputs: ['f6251.line6'],
        formulaId: usedPartIIIPreferentialRates
          ? 'f6251_part_iii_preferential_tmt'
          : 'f6251_26_28_bracket_tmt',
        authorityRef: withAuthorityLine(amtRateAuth, 'Form 6251 Line 7'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f6251.line10',
        outputDollars: regularTaxForAmtComparisonDollars,
        inputs: ['f1040.line16'],
        formulaId: 'f6251_regular_tax_comparison',
        authorityRef: withAuthorityLine(amtRateAuth, 'Form 6251 Line 10'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f6251.line11',
        outputDollars: amtTaxLine11Dollars,
        inputs: ['f6251.line7', 'f6251.line10'],
        formulaId: 'f6251_amt_tax_owed',
        authorityRef: withAuthorityLine(amtRateAuth, 'Form 6251 Line 11 / Schedule 2 Line 1'),
      })
    );
  }

  return result;
}
