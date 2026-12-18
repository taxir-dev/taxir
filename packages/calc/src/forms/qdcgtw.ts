import type {
  AuthorityRef,
  Cents,
  FilingStatus,
  Rational,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_DOLLARS,
  addDollars,
  addRational,
  centsFromBigInt,
  maxDollars,
  minDollars,
  rational,
  roundRationalHalfUp,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { type RegularTaxResult, computeRegularTax } from '../engine/tax-table.js';

/** Inputs for the IRS Qualified Dividends and Capital Gain Tax Worksheet (Tier 0). */
export interface QdcgtwInput {
  readonly taxableIncomeDollars: WholeDollars;
  readonly qualifiedDividendsDollars: WholeDollars;
  readonly capitalGainDistributionsDollars: WholeDollars;
  readonly filingStatus: FilingStatus;
  readonly ruleset: TaxYearRuleset;
}

/** Complete line-by-line output of the IRS QDCGTW computation. */
export interface QdcgtwResult {
  readonly line1TaxableIncome: WholeDollars;
  readonly line2QualifiedDividends: WholeDollars;
  readonly line3CapitalGainDistributions: WholeDollars;
  readonly line4TotalPreferential: WholeDollars;
  readonly line5OrdinaryIncome: WholeDollars;
  readonly line6ZeroRateCeiling: WholeDollars;
  readonly line7MinLine1Line6: WholeDollars;
  readonly line8MinLine5Line7: WholeDollars;
  readonly line9TaxedAt0Pct: WholeDollars;
  readonly line10EffectivePreferential: WholeDollars;
  readonly line12RemainingAfter0Pct: WholeDollars;
  readonly line13FifteenRateCeiling: WholeDollars;
  readonly line14MinLine1Line13: WholeDollars;
  readonly line15Line5PlusLine9: WholeDollars;
  readonly line16RoomAt15Pct: WholeDollars;
  readonly line17TaxedAt15Pct: WholeDollars;
  readonly line18TaxAt15PctExact: Rational;
  readonly line19Line9PlusLine17: WholeDollars;
  readonly line20TaxedAt20Pct: WholeDollars;
  readonly line21TaxAt20PctExact: Rational;
  readonly line22OrdinaryTaxResult: RegularTaxResult;
  readonly line23WorksheetTaxExact: Rational;
  readonly line23WorksheetTaxDollars: WholeDollars;
  readonly line24RegularTaxAllIncomeResult: RegularTaxResult;
  readonly line25FinalTaxDollars: WholeDollars;
  readonly finalTaxRawCents: Cents;
  readonly authorityRef: AuthorityRef;
}

/**
 * Evaluates the official IRS Qualified Dividends and Capital Gain Tax Worksheet
 * (`0% -> 15% -> 20%` preferential stacking) using ruleset thresholds and exact
 * `BigInt` rationals, applying `< $100,000` Tax Table vs `>= $100,000` Tax Computation
 * Worksheet lookup whenever regular tax is invoked on Line 22 and Line 24.
 */
export function computeQdcgtw(input: QdcgtwInput): QdcgtwResult {
  const { filingStatus, ruleset } = input;
  const thresholds = ruleset.qdcgtw[filingStatus];

  const line1TaxableIncome = maxDollars(ZERO_DOLLARS, input.taxableIncomeDollars);
  const line2QualifiedDividends = maxDollars(ZERO_DOLLARS, input.qualifiedDividendsDollars);
  const line3CapitalGainDistributions = maxDollars(
    ZERO_DOLLARS,
    input.capitalGainDistributionsDollars
  );
  const line4TotalPreferential = addDollars(
    line2QualifiedDividends,
    line3CapitalGainDistributions
  );
  const line5OrdinaryIncome = maxDollars(
    ZERO_DOLLARS,
    subDollars(line1TaxableIncome, line4TotalPreferential)
  );

  const line6ZeroRateCeiling = thresholds.zeroRateCeilingDollars;
  const line7MinLine1Line6 = minDollars(line1TaxableIncome, line6ZeroRateCeiling);
  const line8MinLine5Line7 = minDollars(line5OrdinaryIncome, line7MinLine1Line6);
  const line9TaxedAt0Pct = subDollars(line7MinLine1Line6, line8MinLine5Line7);

  const line10EffectivePreferential = minDollars(line1TaxableIncome, line4TotalPreferential);
  const line12RemainingAfter0Pct = subDollars(line10EffectivePreferential, line9TaxedAt0Pct);

  const line13FifteenRateCeiling = thresholds.fifteenRateCeilingDollars;
  const line14MinLine1Line13 = minDollars(line1TaxableIncome, line13FifteenRateCeiling);
  const line15Line5PlusLine9 = addDollars(line5OrdinaryIncome, line9TaxedAt0Pct);
  const line16RoomAt15Pct = maxDollars(
    ZERO_DOLLARS,
    subDollars(line14MinLine1Line13, line15Line5PlusLine9)
  );

  const line17TaxedAt15Pct = minDollars(line12RemainingAfter0Pct, line16RoomAt15Pct);
  const line18TaxAt15PctExact = rational(BigInt(line17TaxedAt15Pct) * 15n, 100n);

  const line19Line9PlusLine17 = addDollars(line9TaxedAt0Pct, line17TaxedAt15Pct);
  const line20TaxedAt20Pct = subDollars(line10EffectivePreferential, line19Line9PlusLine17);
  const line21TaxAt20PctExact = rational(BigInt(line20TaxedAt20Pct) * 20n, 100n);

  // Line 22: Regular tax on ordinary portion (Tax Table if < $100k, Worksheet if >= $100k)
  const line22OrdinaryTaxResult = computeRegularTax(line5OrdinaryIncome, filingStatus, ruleset);

  const line23WorksheetTaxExact = addRational(
    addRational(rational(BigInt(line22OrdinaryTaxResult.taxDollars), 1n), line18TaxAt15PctExact),
    line21TaxAt20PctExact
  );
  const line23WorksheetTaxDollars = wholeDollarsFromBigInt(
    roundRationalHalfUp(line23WorksheetTaxExact.num, line23WorksheetTaxExact.den)
  );

  // Line 24: Regular tax on total taxable income (Tax Table if < $100k, Worksheet if >= $100k)
  const line24RegularTaxAllIncomeResult = computeRegularTax(
    line1TaxableIncome,
    filingStatus,
    ruleset
  );

  const line25FinalTaxDollars = minDollars(
    line23WorksheetTaxDollars,
    line24RegularTaxAllIncomeResult.taxDollars
  );

  const finalTaxRawCents =
    line23WorksheetTaxDollars <= line24RegularTaxAllIncomeResult.taxDollars
      ? centsFromBigInt(
          roundRationalHalfUp(line23WorksheetTaxExact.num * 100n, line23WorksheetTaxExact.den)
        )
      : line24RegularTaxAllIncomeResult.rawValueCents;

  return Object.freeze({
    line1TaxableIncome,
    line2QualifiedDividends,
    line3CapitalGainDistributions,
    line4TotalPreferential,
    line5OrdinaryIncome,
    line6ZeroRateCeiling,
    line7MinLine1Line6,
    line8MinLine5Line7,
    line9TaxedAt0Pct,
    line10EffectivePreferential,
    line12RemainingAfter0Pct,
    line13FifteenRateCeiling,
    line14MinLine1Line13,
    line15Line5PlusLine9,
    line16RoomAt15Pct,
    line17TaxedAt15Pct,
    line18TaxAt15PctExact,
    line19Line9PlusLine17,
    line20TaxedAt20Pct,
    line21TaxAt20PctExact,
    line22OrdinaryTaxResult,
    line23WorksheetTaxExact,
    line23WorksheetTaxDollars,
    line24RegularTaxAllIncomeResult,
    line25FinalTaxDollars,
    finalTaxRawCents,
    authorityRef: thresholds.authority,
  });
}
