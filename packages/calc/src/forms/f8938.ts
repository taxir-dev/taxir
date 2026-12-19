import type {
  Cents,
  ComputedForm2555Tier3,
  ComputedForm8938Tier3,
  RoundingMode,
  TaxIRReturnInput,
  TaxYearRuleset,
} from '@taxir/core';
import {
  ZERO_DOLLARS,
  addCents,
  cents,
  compareUtf16CodeUnits,
  dollarsToCents,
  getRuleset,
} from '@taxir/core';
import {
  createDollarLineTrace,
  createRoundedLineTrace,
  withAuthorityLine,
} from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';

/** FinCEN Form 114 (FBAR) aggregate foreign financial account threshold ($10,000.00 in cents). */
export const FORM8938_FBAR_THRESHOLD_CENTS: Cents = cents(1_000_000);

/** Input parameters for `computeForm8938Tier3`. */
export interface Form8938Tier3Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly form2555?: ComputedForm2555Tier3;
  readonly record?: AuditTraceRecorder;
}

/**
 * Computes Tier 3 Form 8938 Statement of Specified Foreign Financial Assets (FATCA):
 * - Evaluates domestic (`$50k/$75k`, MFJ `$100k/$150k`) vs abroad (`$200k/$300k`, MFJ `$400k/$600k`)
 *   year-end and any-day filing thresholds in exact integer cents
 * - Separates Part I deposit/custodial accounts from Part II other specified foreign assets
 * - Sums Part III attributable tax items (interest, dividends, royalties/other, signed gains/losses)
 * - Flags `requiresFbarWarning` when Form 8938 is attached or aggregate max/year-end value > `$10,000`.
 */
export function computeForm8938Tier3(params: Form8938Tier3Params): ComputedForm8938Tier3 {
  const { input } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const { filingStatus } = input.header;

  const abroadThresholdApplied =
    input.form8938?.qualifiesAbroadThresholdInd ??
    Boolean(input.header.residesAbroadInd || params.form2555?.isAttached);

  const fatcaRules = ruleset.fatcaForm8938;
  const yearEndThresholdEntry = abroadThresholdApplied
    ? fatcaRules.abroadYearEndThresholdByStatus[filingStatus]
    : fatcaRules.domesticYearEndThresholdByStatus[filingStatus];
  const anyDayThresholdEntry = abroadThresholdApplied
    ? fatcaRules.abroadAnyDayThresholdByStatus[filingStatus]
    : fatcaRules.domesticAnyDayThresholdByStatus[filingStatus];

  const thresholdYearEndDollars = yearEndThresholdEntry.value;
  const thresholdAnyDayDollars = anyDayThresholdEntry.value;

  const rawAssets = input.form8938?.assets ?? [];
  if (rawAssets.length === 0) {
    return Object.freeze({
      isAttached: false,
      abroadThresholdApplied,
      totalMaxValueDollars: ZERO_DOLLARS,
      totalYearEndValueDollars: ZERO_DOLLARS,
      thresholdYearEndDollars,
      thresholdAnyDayDollars,
      requiresFbarWarning: false,
      partIDepositAndCustodialCount: 0,
      partIIOtherAssetsCount: 0,
      partIIITotalTaxItemsDollars: ZERO_DOLLARS,
    });
  }

  const sortedAssets = [...rawAssets].sort((a, b) =>
    compareUtf16CodeUnits(a.asset_ref, b.asset_ref)
  );

  const maxValueAgg = aggregateCentsForLine(
    sortedAssets.map((asset) => asset.maxValueCents),
    roundingMode
  );
  const yearEndAgg = aggregateCentsForLine(
    sortedAssets.map((asset) => asset.yearEndValueCents),
    roundingMode
  );
  const taxItemsAgg = aggregateCentsForLine(
    sortedAssets.map((asset) =>
      addCents(
        asset.taxItemInterestCents,
        asset.taxItemDividendsCents,
        asset.taxItemRoyaltiesOrOtherCents,
        asset.taxItemGainsOrLossesCents
      )
    ),
    roundingMode
  );

  let partIDepositAndCustodialCount = 0;
  let partIIOtherAssetsCount = 0;
  for (const asset of sortedAssets) {
    if (asset.assetClass === 'DEPOSIT_ACCOUNT' || asset.assetClass === 'CUSTODIAL_ACCOUNT') {
      partIDepositAndCustodialCount += 1;
    } else {
      partIIOtherAssetsCount += 1;
    }
  }

  const isAttached =
    yearEndAgg.rawValueCents > dollarsToCents(thresholdYearEndDollars) ||
    maxValueAgg.rawValueCents > dollarsToCents(thresholdAnyDayDollars);

  const requiresFbarWarning =
    isAttached ||
    maxValueAgg.rawValueCents > FORM8938_FBAR_THRESHOLD_CENTS ||
    yearEndAgg.rawValueCents > FORM8938_FBAR_THRESHOLD_CENTS;

  if (params.record !== undefined && (isAttached || sortedAssets.length > 0)) {
    const yearEndAuth = yearEndThresholdEntry.authority;
    const anyDayAuth = anyDayThresholdEntry.authority;

    params.record(
      createRoundedLineTrace({
        lineId: 'f8938.totalMaxValue',
        rawValueCents: maxValueAgg.rawValueCents,
        outputDollars: maxValueAgg.outputDollars,
        inputs: ['form8938.assets[*].maxValueCents'],
        formulaId: `aggregate(${roundingMode})`,
        authorityRef: withAuthorityLine(anyDayAuth, 'Form 8938 Part I / Part II'),
      })
    );
    params.record(
      createRoundedLineTrace({
        lineId: 'f8938.totalYearEndValue',
        rawValueCents: yearEndAgg.rawValueCents,
        outputDollars: yearEndAgg.outputDollars,
        inputs: ['form8938.assets[*].yearEndValueCents'],
        formulaId: `aggregate(${roundingMode})`,
        authorityRef: withAuthorityLine(yearEndAuth, 'Form 8938 Part I / Part II'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f8938.thresholdYearEnd',
        outputDollars: thresholdYearEndDollars,
        inputs: ['header.filingStatus', 'form8938.qualifiesAbroadThresholdInd'],
        formulaId: abroadThresholdApplied
          ? 'f8938_abroad_year_end_threshold'
          : 'f8938_domestic_year_end_threshold',
        authorityRef: withAuthorityLine(yearEndAuth, 'Form 8938 Filing Threshold'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f8938.thresholdAnyDay',
        outputDollars: thresholdAnyDayDollars,
        inputs: ['header.filingStatus', 'form8938.qualifiesAbroadThresholdInd'],
        formulaId: abroadThresholdApplied
          ? 'f8938_abroad_any_day_threshold'
          : 'f8938_domestic_any_day_threshold',
        authorityRef: withAuthorityLine(anyDayAuth, 'Form 8938 Filing Threshold'),
      })
    );
    params.record(
      createRoundedLineTrace({
        lineId: 'f8938.partIIITotalTaxItems',
        rawValueCents: taxItemsAgg.rawValueCents,
        outputDollars: taxItemsAgg.outputDollars,
        inputs: [
          'form8938.assets[*].taxItemInterestCents',
          'form8938.assets[*].taxItemDividendsCents',
          'form8938.assets[*].taxItemRoyaltiesOrOtherCents',
          'form8938.assets[*].taxItemGainsOrLossesCents',
        ],
        formulaId: `aggregate(${roundingMode})`,
        authorityRef: withAuthorityLine(yearEndAuth, 'Form 8938 Part III'),
      })
    );
  }

  return Object.freeze({
    isAttached,
    abroadThresholdApplied,
    totalMaxValueDollars: maxValueAgg.outputDollars,
    totalYearEndValueDollars: yearEndAgg.outputDollars,
    thresholdYearEndDollars,
    thresholdAnyDayDollars,
    requiresFbarWarning,
    partIDepositAndCustodialCount,
    partIIOtherAssetsCount,
    partIIITotalTaxItemsDollars: taxItemsAgg.outputDollars,
  });
}
