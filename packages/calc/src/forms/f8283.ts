import type {
  ComputedForm8283GiftTier7,
  ComputedForm8283Tier7,
  Form8283AgiLimitBucket,
  Form8283Section,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  centsFromBigInt,
  compareUtf16CodeUnits,
  getRuleset,
  maxCents,
  minCents,
  roundCentsToDollars,
  roundRationalHalfUp,
  subCents,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';

/**
 * Computes Form 8283 Noncash Charitable Contributions (> `$500`):
 * assigns Section A vs Section B (`>$5,000` non-public-stock appraisal rule),
 * performs bargain-sale basis proration, applies `IRC § 170(e)` valuation reductions,
 * and partitions deductible amounts across `50%` / `30%` / `20%` AGI limit buckets.
 */
export function computeForm8283Tier7(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  record?: AuditTraceRecorder
): ComputedForm8283Tier7 {
  const giftsInput = input.noncashCharity8283 ?? [];
  const sectionAThresholdDollars = ruleset.wave7Polish.form8283SectionAThresholdDollars.value;
  const appraisalThresholdDollars =
    ruleset.wave7Polish.form8283SectionBAppraisalThresholdDollars.value;

  const scalarAndK1NonCashCents = addCents(
    input.deductions.itemized?.charitableNonCashCurrentYearCents ?? ZERO_CENTS,
    ...(input.income.scheduleK1 ?? []).map((k1) => k1.nonCashCharitableContributionsCents)
  );
  const scalarNonCashDollars = roundCentsToDollars(scalarAndK1NonCashCents);

  if (giftsInput.length === 0) {
    return Object.freeze({
      isAttached: false,
      gifts: Object.freeze([]),
      sectionACount: 0,
      sectionBCount: 0,
      totalDeductibleDollars: ZERO_DOLLARS,
      bucket50PctDollars: ZERO_DOLLARS,
      bucket30PctDollars: ZERO_DOLLARS,
      bucket20PctDollars: ZERO_DOLLARS,
    });
  }

  const sorted = [...giftsInput].sort((a, b) =>
    compareUtf16CodeUnits(a.gift_8283_ref, b.gift_8283_ref)
  );
  const gifts: ComputedForm8283GiftTier7[] = [];
  let sectionACount = 0;
  let sectionBCount = 0;
  let bucket50PctDollars: WholeDollars = ZERO_DOLLARS;
  let bucket30PctDollars: WholeDollars = ZERO_DOLLARS;
  let bucket20PctDollars: WholeDollars = ZERO_DOLLARS;

  for (const g of sorted) {
    const netFmvCents = maxCents(
      ZERO_CENTS,
      subCents(g.fairMarketValueCents, g.bargainSaleAmountReceivedCents)
    );
    const proratedBasisCents =
      g.fairMarketValueCents > 0
        ? centsFromBigInt(
            roundRationalHalfUp(
              BigInt(g.donorCostOrAdjustedBasisCents) * BigInt(netFmvCents),
              BigInt(g.fairMarketValueCents)
            )
          )
        : ZERO_CENTS;

    const netFmvDollars = roundCentsToDollars(netFmvCents);
    const proratedBasisDollars = roundCentsToDollars(proratedBasisCents);

    const isPublicStock = g.propertyCategory === 'PUBLICLY_TRADED_SECURITIES';
    const requiresQualifiedAppraisal = !isPublicStock && netFmvDollars > appraisalThresholdDollars;
    const section: Form8283Section = requiresQualifiedAppraisal ? 'SECTION_B' : 'SECTION_A';
    if (section === 'SECTION_B') {
      sectionBCount += 1;
    } else {
      sectionACount += 1;
    }

    let deductibleCents = netFmvCents;
    if (
      g.propertyCategory === 'CLOTHING_HOUSEHOLD' &&
      !g.isGoodUsedConditionOrBetterInd &&
      !g.hasQualifiedAppraisalInd
    ) {
      deductibleCents = ZERO_CENTS;
    } else if (
      g.holdingPeriod === 'SHORT_TERM_OR_ORDINARY' ||
      g.elects50PctBasisStepDownInd ||
      (g.doneeType === 'PRIVATE_NONOPERATING_FOUNDATION_30PCT' && !isPublicStock)
    ) {
      deductibleCents = minCents(netFmvCents, proratedBasisCents);
    }

    const deductibleAmountDollars = roundCentsToDollars(deductibleCents);

    let agiLimitBucket: Form8283AgiLimitBucket;
    if (g.doneeType === 'PRIVATE_NONOPERATING_FOUNDATION_30PCT') {
      agiLimitBucket = isPublicStock && g.holdingPeriod === 'LONG_TERM' ? '20_PCT' : '30_PCT';
    } else if (g.holdingPeriod === 'SHORT_TERM_OR_ORDINARY' || g.elects50PctBasisStepDownInd) {
      agiLimitBucket = '50_PCT';
    } else {
      agiLimitBucket = '30_PCT';
    }

    if (agiLimitBucket === '50_PCT') {
      bucket50PctDollars = addDollars(bucket50PctDollars, deductibleAmountDollars);
    } else if (agiLimitBucket === '30_PCT') {
      bucket30PctDollars = addDollars(bucket30PctDollars, deductibleAmountDollars);
    } else {
      bucket20PctDollars = addDollars(bucket20PctDollars, deductibleAmountDollars);
    }

    gifts.push(
      Object.freeze({
        gift_8283_ref: g.gift_8283_ref,
        propertyCategory: g.propertyCategory,
        section,
        netFmvDollars,
        proratedBasisDollars,
        deductibleAmountDollars,
        agiLimitBucket,
        requiresQualifiedAppraisal,
      })
    );
  }

  const totalDeductibleDollars = addDollars(
    bucket50PctDollars,
    bucket30PctDollars,
    bucket20PctDollars
  );

  if (record !== undefined) {
    const auth = ruleset.capabilityManifest.forms.F8283.authority;
    record(
      createDollarLineTrace({
        lineId: 'f8283.totalDeductible',
        outputDollars: totalDeductibleDollars,
        inputs: ['noncashCharity8283[*]'],
        formulaId: 'irc_170e_form_8283_noncash_valuation',
        authorityRef: withAuthorityLine(auth, 'Form 8283 / Schedule A Line 12'),
      })
    );
  }

  return Object.freeze({
    isAttached: true,
    gifts: Object.freeze(gifts),
    sectionACount,
    sectionBCount,
    totalDeductibleDollars,
    bucket50PctDollars,
    bucket30PctDollars,
    bucket20PctDollars,
  });
}
