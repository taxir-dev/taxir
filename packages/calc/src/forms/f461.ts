import type {
  ComputedForm461Tier6,
  ComputedForm4797Tier5,
  ComputedScheduleCTier1,
  ComputedScheduleDTier1,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addDollars,
  getRuleset,
  maxDollars,
  minDollars,
  roundCentsToDollars,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';

/** Input parameters for `computeForm461Tier6`. */
export interface Form461Tier6Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly scheduleC: ComputedScheduleCTier1;
  readonly form4797: ComputedForm4797Tier5;
  /** Net Schedule E trade/business income/loss after Form 8582 (excluding portfolio royalties & 1041 portfolio). */
  readonly scheduleEBusinessNetDollars: WholeDollars;
  readonly scheduleD: ComputedScheduleDTier1;
  readonly record?: AuditTraceRecorder;
}

/**
 * Computes Form 461 Limitation on Business Losses (`IRC § 461(l)`, Layer 4 of the loss stack).
 * Strictly excludes W-2 wages per `IRC § 461(l)(3)(A)`. Any excess loss above the filing-status
 * threshold (`$313k/$626k` TY 2025; `$256k/$512k` TY 2026 OBBBA permanent reset) flows as a
 * positive adjustment on `Schedule 1 Line 8p` and carries forward as an NOL.
 */
export function computeForm461Tier6(params: Form461Tier6Params): ComputedForm461Tier6 {
  const { input, scheduleC, form4797, scheduleEBusinessNetDollars, scheduleD, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const { filingStatus } = input.header;
  const limitEntry = ruleset.passThroughLoss.excessBusinessLossLimitByStatus[filingStatus];
  const filingStatusThresholdDollars = limitEntry.value;
  const permanentRuleAppliedInd = ruleset.passThroughLoss.excessBusinessLossPermanentInd.value;

  const otherBusinessDollars = roundCentsToDollars(
    input.excessBusinessLoss461?.otherBusinessIncomeOrLossCents ?? ZERO_CENTS
  );
  const businessNetCapGainInputDollars = roundCentsToDollars(
    input.excessBusinessLoss461?.businessNetCapitalGainCents ?? ZERO_CENTS
  );
  const netCapGainAllowedDollars = minDollars(
    businessNetCapGainInputDollars,
    maxDollars(ZERO_DOLLARS, scheduleD.combinedNetGainOrLossDollars)
  );

  // Aggregate trade/business income/loss ONLY (W-2 wages are strictly excluded under IRC § 461(l)(3)(A))
  const aggregateTradeBusinessIncomeOrLossDollars = addDollars(
    scheduleC.totalNetProfitOrLossDollars,
    form4797.partIITotalOrdinaryGainOrLossLine18bDollars,
    form4797.partINetLongTermCapitalGainLine9Dollars,
    scheduleEBusinessNetDollars,
    otherBusinessDollars,
    netCapGainAllowedDollars
  );

  const negativeThreshold = wholeDollarsFromBigInt(-BigInt(filingStatusThresholdDollars));
  const excessBusinessLossLine16Dollars =
    aggregateTradeBusinessIncomeOrLossDollars < negativeThreshold
      ? subDollars(
          wholeDollarsFromBigInt(-BigInt(aggregateTradeBusinessIncomeOrLossDollars)),
          filingStatusThresholdDollars
        )
      : ZERO_DOLLARS;

  const isAttached = excessBusinessLossLine16Dollars > 0;

  if (record !== undefined && isAttached) {
    record(
      createDollarLineTrace({
        lineId: 'f461.line16',
        outputDollars: excessBusinessLossLine16Dollars,
        inputs: [
          'schC.totalNetProfit',
          'f4797.line18b',
          'f4797.line9',
          'schE.businessNet',
        ],
        formulaId: 'irc_461l_excess_business_loss',
        authorityRef: withAuthorityLine(limitEntry.authority, 'Form 461 Line 16 / Schedule 1 Line 8p'),
      })
    );
  }

  return Object.freeze({
    isAttached,
    aggregateTradeBusinessIncomeOrLossDollars,
    filingStatusThresholdDollars,
    excessBusinessLossLine16Dollars,
    nolCarryforwardOutDollars: excessBusinessLossLine16Dollars,
    permanentRuleAppliedInd,
  });
}
