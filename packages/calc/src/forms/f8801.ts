import type {
  ComputedForm6251Tier2,
  ComputedForm8801Tier7,
  Form8801PriorYearAmtRules,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_DOLLARS,
  addDollars,
  getRuleset,
  maxDollars,
  minDollars,
  multiplyDollarsByRateBpsToDollars,
  roundCentsToDollars,
  roundRationalHalfUp,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';

/** Input parameters for `computeForm8801Tier7`. */
export interface Form8801Tier7Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly form6251: ComputedForm6251Tier2;
  /** Regular tax (`Line 16 + Sch 2 Line 1a`, excluding AMT) minus prior Schedule 3 Lines 1–4 credits. */
  readonly line22RegularTaxReducedByOtherCreditsDollars: WholeDollars;
  readonly record?: AuditTraceRecorder;
}

function computePriorYearExclusionAmtDollars(
  priorAmtRules: Form8801PriorYearAmtRules,
  input: TaxIRReturnInput
): WholeDollars {
  const f8801 = input.form8801;
  if (f8801 === undefined) {
    return ZERO_DOLLARS;
  }

  if (f8801.priorYearExclusionItemsAmtCents !== undefined) {
    return roundCentsToDollars(f8801.priorYearExclusionItemsAmtCents);
  }

  if (f8801.priorYearTaxableIncomeBeforeExemptionCents === undefined) {
    return ZERO_DOLLARS;
  }

  const status = f8801.priorYearFilingStatus ?? input.header.filingStatus;
  const tiDollars = roundCentsToDollars(f8801.priorYearTaxableIncomeBeforeExemptionCents);
  const exclAdjDollars = roundCentsToDollars(f8801.priorYearExclusionAdjustmentsCents);
  const amtiBeforeMfsAddBack = addDollars(tiDollars, exclAdjDollars);

  const exemptionBeforePhaseout = priorAmtRules.exemptionByStatus[status].value;
  const phaseoutThresh = priorAmtRules.phaseoutThresholdByStatus[status].value;
  const phaseoutRateBps = priorAmtRules.phaseoutRateBps.value;

  let mfsAddBack = ZERO_DOLLARS;
  if (status === 'MFS') {
    const span = wholeDollarsFromBigInt(
      roundRationalHalfUp(BigInt(exemptionBeforePhaseout) * 10_000n, BigInt(phaseoutRateBps))
    );
    const zeroThresh = addDollars(phaseoutThresh, span);
    if (amtiBeforeMfsAddBack > zeroThresh) {
      mfsAddBack = minDollars(
        exemptionBeforePhaseout,
        multiplyDollarsByRateBpsToDollars(
          subDollars(amtiBeforeMfsAddBack, zeroThresh),
          phaseoutRateBps
        )
      );
    }
  }

  const amti = addDollars(amtiBeforeMfsAddBack, mfsAddBack);
  const phaseoutReduction = multiplyDollarsByRateBpsToDollars(
    maxDollars(ZERO_DOLLARS, subDollars(amti, phaseoutThresh)),
    phaseoutRateBps
  );
  const exemption = maxDollars(ZERO_DOLLARS, subDollars(exemptionBeforePhaseout, phaseoutReduction));
  const taxableExcess = maxDollars(ZERO_DOLLARS, subDollars(amti, exemption));

  const split = priorAmtRules.rate28ThresholdByStatus[status].value;
  const at26 = minDollars(taxableExcess, split);
  const at28 = maxDollars(ZERO_DOLLARS, subDollars(taxableExcess, split));
  const exclTentativeTax = wholeDollarsFromBigInt(
    roundRationalHalfUp(
      BigInt(at26) * BigInt(priorAmtRules.rate26Bps.value) +
        BigInt(at28) * BigInt(priorAmtRules.rate28Bps.value),
      10_000n
    )
  );

  const exclAmtFtc = roundCentsToDollars(f8801.priorYearAmtFtcOnExclusionItemsCents);
  const exclTmt = maxDollars(ZERO_DOLLARS, subDollars(exclTentativeTax, exclAmtFtc));
  const priorRegTaxAfterFtc = roundCentsToDollars(f8801.priorYearRegularTaxAfterFtcCents);
  return maxDollars(ZERO_DOLLARS, subDollars(exclTmt, priorRegTaxAfterFtc));
}

/**
 * Computes Form 8801 Credit for Prior Year Minimum Tax (`IRC § 53`, Schedule 3 Line 6b):
 * isolates deferral-item AMT from exclusion-item AMT, combines with prior MTC carryforward,
 * and caps the nonrefundable credit at `max(0, regularTaxAfterOtherCredits - currentYearTmt)`.
 */
export function computeForm8801Tier7(params: Form8801Tier7Params): ComputedForm8801Tier7 {
  const { input, form6251, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const f8801 = input.form8801;

  if (f8801 === undefined) {
    return Object.freeze({
      isAttached: false,
      line10ExclusionItemsAmtDollars: ZERO_DOLLARS,
      line11PriorYearAmtPaidDollars: ZERO_DOLLARS,
      line12NetDeferralAmtDollars: ZERO_DOLLARS,
      line19PriorYearCarryforwardInDollars: ZERO_DOLLARS,
      line21TotalAvailableMtcDollars: ZERO_DOLLARS,
      line22RegularTaxReducedByOtherCreditsDollars: ZERO_DOLLARS,
      line23CurrentYearTmtDollars: ZERO_DOLLARS,
      line24TaxLimitationDollars: ZERO_DOLLARS,
      allowableCreditLine25Dollars: ZERO_DOLLARS,
      carryforwardOutLine26Dollars: ZERO_DOLLARS,
    });
  }

  const priorAmtRules =
    f8801.priorYearTaxYear === 2024
      ? getRuleset(2025).wave7Polish.form8801PriorYearAmt
      : f8801.priorYearTaxYear === 2025
        ? getRuleset(2026).wave7Polish.form8801PriorYearAmt
        : ruleset.wave7Polish.form8801PriorYearAmt;

  const line10ExclusionItemsAmtDollars = computePriorYearExclusionAmtDollars(priorAmtRules, input);
  const line11PriorYearAmtPaidDollars = roundCentsToDollars(f8801.priorYearAmtPaidCents);
  const line12NetDeferralAmtDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(line11PriorYearAmtPaidDollars, line10ExclusionItemsAmtDollars)
  );
  const line19PriorYearCarryforwardInDollars = roundCentsToDollars(
    f8801.priorYearMinimumTaxCreditCarryforwardCents
  );
  const line21TotalAvailableMtcDollars = addDollars(
    line12NetDeferralAmtDollars,
    line19PriorYearCarryforwardInDollars
  );

  const isAttached = line21TotalAvailableMtcDollars > 0 || line11PriorYearAmtPaidDollars > 0;
  const line22RegularTaxReducedByOtherCreditsDollars = maxDollars(
    ZERO_DOLLARS,
    params.line22RegularTaxReducedByOtherCreditsDollars
  );
  const line23CurrentYearTmtDollars = maxDollars(ZERO_DOLLARS, form6251.tentativeMinimumTaxDollars);
  const line24TaxLimitationDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(line22RegularTaxReducedByOtherCreditsDollars, line23CurrentYearTmtDollars)
  );
  const allowableCreditLine25Dollars = isAttached
    ? minDollars(line21TotalAvailableMtcDollars, line24TaxLimitationDollars)
    : ZERO_DOLLARS;
  const carryforwardOutLine26Dollars = isAttached
    ? subDollars(line21TotalAvailableMtcDollars, allowableCreditLine25Dollars)
    : ZERO_DOLLARS;

  if (record !== undefined && isAttached) {
    const auth = ruleset.capabilityManifest.forms.F8801.authority;
    record(
      createDollarLineTrace({
        lineId: 'f8801.line25MtcCredit',
        outputDollars: allowableCreditLine25Dollars,
        inputs: ['form8801', 'f6251.line9', 'f1040.line16'],
        formulaId: 'irc_53_minimum_tax_credit',
        authorityRef: withAuthorityLine(auth, 'Form 8801 Line 25 / Schedule 3 Line 6b'),
      })
    );
  }

  return Object.freeze({
    isAttached,
    line10ExclusionItemsAmtDollars,
    line11PriorYearAmtPaidDollars,
    line12NetDeferralAmtDollars,
    line19PriorYearCarryforwardInDollars,
    line21TotalAvailableMtcDollars,
    line22RegularTaxReducedByOtherCreditsDollars,
    line23CurrentYearTmtDollars,
    line24TaxLimitationDollars,
    allowableCreditLine25Dollars,
    carryforwardOutLine26Dollars,
  });
}
