import type {
  ComputedForm5329Tier4,
  ComputedForm8606Tier3,
  ComputedForm8889Tier1,
  ComputedTraditionalIraTier4,
  Form5329ExcessContributionPart,
  RateBps,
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
  subDollars,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';

/** Input parameters for `computeForm5329Tier4`. */
export interface Form5329Tier4Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly form8889: ComputedForm8889Tier1;
  readonly traditionalIra: ComputedTraditionalIraTier4;
  readonly form8606: ComputedForm8606Tier3;
  readonly record?: AuditTraceRecorder;
}

function computeExcessContributionTax(
  part: Form5329ExcessContributionPart | undefined,
  computedCurrentYearExcessDollars: WholeDollars,
  rateBpsValue: RateBps
): WholeDollars {
  if (part === undefined) {
    return ZERO_DOLLARS;
  }
  const priorYearExcess = roundCentsToDollars(part.priorYearExcessCents);
  const currentYearExcess =
    part.currentYearExcessOverrideCents !== undefined
      ? roundCentsToDollars(part.currentYearExcessOverrideCents)
      : computedCurrentYearExcessDollars;
  const withdrawnOrAbsorbed = roundCentsToDollars(part.withdrawnOrAbsorbedCents);

  let taxableExcess = maxDollars(
    ZERO_DOLLARS,
    subDollars(addDollars(priorYearExcess, currentYearExcess), withdrawnOrAbsorbed)
  );
  if (part.yearEndAccountValueCents !== undefined) {
    taxableExcess = minDollars(taxableExcess, roundCentsToDollars(part.yearEndAccountValueCents));
  }
  return multiplyDollarsByRateBpsToDollars(taxableExcess, rateBpsValue);
}

/**
 * Computes Form 5329 Additional Taxes on Qualified Plans (Parts I, III, IV, VII, IX)
 * flowing to Schedule 2 Line 8 -> Form 1040 Line 23 (IRC §§ 72(t), 4973, 4974).
 */
export function computeForm5329Tier4(params: Form5329Tier4Params): ComputedForm5329Tier4 {
  const { input, form8889, traditionalIra, form8606, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const rules = ruleset.additionalTaxes5329;
  const f5329 = input.form5329;

  if (f5329 === undefined) {
    return Object.freeze({
      isAttached: false,
      partIEarlyDistributionTaxableDollars: ZERO_DOLLARS,
      partIExceptionReducedDollars: ZERO_DOLLARS,
      partITaxLine4Dollars: ZERO_DOLLARS,
      partIIIExcessTraditionalIraTaxLine17Dollars: ZERO_DOLLARS,
      partIVExcessRothIraTaxLine25Dollars: ZERO_DOLLARS,
      partVIIExcessHsaTaxLine49Dollars: ZERO_DOLLARS,
      partIXMissedRmdShortfallDollars: ZERO_DOLLARS,
      partIXMissedRmdTaxLine55Dollars: ZERO_DOLLARS,
      reasonableCauseWaiverRequested: false,
      totalAdditionalTaxLine8Dollars: ZERO_DOLLARS,
    });
  }

  let partIEarlyDistributionTaxableDollars = ZERO_DOLLARS;
  let partIExceptionReducedDollars = ZERO_DOLLARS;
  let partITaxLine4Dollars = ZERO_DOLLARS;

  const referenced1099RRefs = new Set<string>();
  for (const item of f5329.partIEarlyDistributions) {
    if (item.f1099r_ref !== undefined) {
      referenced1099RRefs.add(item.f1099r_ref);
    }
    const grossEarly = roundCentsToDollars(item.earlyDistributionCents);
    const exception = minDollars(grossEarly, roundCentsToDollars(item.exceptionAmountCents));
    const taxable = maxDollars(ZERO_DOLLARS, subDollars(grossEarly, exception));
    const rate = item.isSimpleIraWithin2YearsInd
      ? rules.earlyDistributionSimple2YrRateBps.value
      : rules.earlyDistributionStandardRateBps.value;

    partIExceptionReducedDollars = addDollars(partIExceptionReducedDollars, exception);
    partIEarlyDistributionTaxableDollars = addDollars(partIEarlyDistributionTaxableDollars, taxable);
    partITaxLine4Dollars = addDollars(
      partITaxLine4Dollars,
      multiplyDollarsByRateBpsToDollars(taxable, rate)
    );
  }

  let derivedFrom1099RCount = 0;
  if (f5329.computeEarlyDistributionTaxFrom1099RInd) {
    for (const slip of input.income.retirement1099R) {
      if (slip.isRolloverInd || referenced1099RRefs.has(slip.f1099r_ref)) {
        continue;
      }
      const code = slip.box7DistributionCodeTxt.trim().toUpperCase();
      const hasEarlyCode = code.includes('1') || code.includes('S');
      if (!hasEarlyCode) {
        continue;
      }
      const taxable = roundCentsToDollars(slip.box2aTaxableAmountCents);
      if (taxable <= 0) {
        continue;
      }
      derivedFrom1099RCount += 1;
      const rate = code.includes('S')
        ? rules.earlyDistributionSimple2YrRateBps.value
        : rules.earlyDistributionStandardRateBps.value;
      partIEarlyDistributionTaxableDollars = addDollars(
        partIEarlyDistributionTaxableDollars,
        taxable
      );
      partITaxLine4Dollars = addDollars(
        partITaxLine4Dollars,
        multiplyDollarsByRateBpsToDollars(taxable, rate)
      );
    }
  }

  // Part III: combine traditionalIra excess (already includes form8606 for shared owners) plus any form8606-only owner.
  const iraOwnersInTrad = new Set(traditionalIra.owners.map((o) => o.owner));
  let computedTradExcess = ZERO_DOLLARS;
  for (const owner of traditionalIra.owners) {
    computedTradExcess = addDollars(computedTradExcess, owner.excessContributionDollars);
  }
  for (const filing of form8606.filings) {
    if (!iraOwnersInTrad.has(filing.owner)) {
      computedTradExcess = addDollars(computedTradExcess, filing.excessNondeductibleContributionDollars);
    }
  }

  const excessRate = rules.excessContributionRateBps.value;
  const partIIIExcessTraditionalIraTaxLine17Dollars = computeExcessContributionTax(
    f5329.partIIIExcessTraditionalIra,
    computedTradExcess,
    excessRate
  );
  const partIVExcessRothIraTaxLine25Dollars = computeExcessContributionTax(
    f5329.partIVExcessRothIra,
    ZERO_DOLLARS,
    excessRate
  );
  const partVIIExcessHsaTaxLine49Dollars = computeExcessContributionTax(
    f5329.partVIIExcessHsa,
    form8889.excessContributionDollars,
    excessRate
  );

  // Part IX: Missed RMD excise tax (25%, or 10% if timely corrected within correction window).
  let partIXMissedRmdShortfallDollars = ZERO_DOLLARS;
  let partIXMissedRmdTaxLine55Dollars = ZERO_DOLLARS;
  let reasonableCauseWaiverRequested = false;

  if (f5329.partIXMissedRmd !== undefined) {
    const rmd = f5329.partIXMissedRmd;
    const required = roundCentsToDollars(rmd.requiredMinimumDistributionCents);
    const actual = roundCentsToDollars(rmd.actualDistributionCents);
    partIXMissedRmdShortfallDollars = maxDollars(ZERO_DOLLARS, subDollars(required, actual));
    reasonableCauseWaiverRequested = rmd.reasonableCauseWaiverRequestedInd;

    const waived = rmd.reasonableCauseWaiverRequestedInd
      ? rmd.waiverAmountCents !== undefined
        ? minDollars(partIXMissedRmdShortfallDollars, roundCentsToDollars(rmd.waiverAmountCents))
        : partIXMissedRmdShortfallDollars
      : ZERO_DOLLARS;
    const taxableShortfall = maxDollars(
      ZERO_DOLLARS,
      subDollars(partIXMissedRmdShortfallDollars, waived)
    );
    const rmdRate = rmd.timelyCorrectedWithinWindowInd
      ? rules.missedRmdTimelyCorrectedRateBps.value
      : rules.missedRmdStandardRateBps.value;
    partIXMissedRmdTaxLine55Dollars = multiplyDollarsByRateBpsToDollars(taxableShortfall, rmdRate);
  }

  const totalAdditionalTaxLine8Dollars = addDollars(
    partITaxLine4Dollars,
    partIIIExcessTraditionalIraTaxLine17Dollars,
    partIVExcessRothIraTaxLine25Dollars,
    partVIIExcessHsaTaxLine49Dollars,
    partIXMissedRmdTaxLine55Dollars
  );

  const hasAnyPartInput =
    f5329.partIEarlyDistributions.length > 0 ||
    derivedFrom1099RCount > 0 ||
    f5329.partIIIExcessTraditionalIra !== undefined ||
    f5329.partIVExcessRothIra !== undefined ||
    f5329.partVIIExcessHsa !== undefined ||
    f5329.partIXMissedRmd !== undefined;
  const isAttached = hasAnyPartInput || totalAdditionalTaxLine8Dollars > 0;

  if (record !== undefined && isAttached) {
    record(
      createDollarLineTrace({
        lineId: 'f5329.line8',
        outputDollars: totalAdditionalTaxLine8Dollars,
        inputs: ['form5329'],
        formulaId: 'irc_72t_4973_4974_additional_taxes',
        authorityRef: withAuthorityLine(
          rules.earlyDistributionStandardRateBps.authority,
          'Form 5329 / Schedule 2 Line 8'
        ),
      })
    );
  }

  return Object.freeze({
    isAttached,
    partIEarlyDistributionTaxableDollars,
    partIExceptionReducedDollars,
    partITaxLine4Dollars,
    partIIIExcessTraditionalIraTaxLine17Dollars,
    partIVExcessRothIraTaxLine25Dollars,
    partVIIExcessHsaTaxLine49Dollars,
    partIXMissedRmdShortfallDollars,
    partIXMissedRmdTaxLine55Dollars,
    reasonableCauseWaiverRequested,
    totalAdditionalTaxLine8Dollars,
  });
}
