import type {
  ComputedForm4952Tier7,
  ComputedScheduleDTier1,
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
  minDollars,
  roundCentsToDollars,
  subDollars,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';
import { computeBasicNetInvestmentIncomeDollars } from './sch-a.js';

/** Input parameters for `computeForm4952Tier7`. */
export interface Form4952Tier7Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly scheduleD?: ComputedScheduleDTier1;
  readonly line7aDivOnlyDistributionsDollars?: WholeDollars;
  readonly record?: AuditTraceRecorder;
}

/**
 * Computes Form 4952 Investment Interest Expense Deduction (`IRC § 163(d)`) for both regular
 * tax (Schedule A Line 9) and AMT (Form 6251 Line 2c adjustment accounting for PAB interest).
 */
export function computeForm4952Tier7(params: Form4952Tier7Params): ComputedForm4952Tier7 {
  const { input, scheduleD, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const f4952 = input.investmentInterest4952;
  const k1List = input.income.scheduleK1 ?? [];

  const line1Cents = addCents(
    input.deductions.itemized?.investmentInterestCents ?? ZERO_CENTS,
    ...k1List.map((k1) => k1.investmentInterestExpenseCents)
  );
  const line1CurrentYearInvestmentInterestDollars = roundCentsToDollars(line1Cents);
  const line2PriorYearDisallowedCarryforwardInDollars = roundCentsToDollars(
    f4952?.priorYearDisallowedInvestmentInterestCents ?? ZERO_CENTS
  );
  const line3TotalInvestmentInterestDollars = addDollars(
    line1CurrentYearInvestmentInterestDollars,
    line2PriorYearDisallowedCarryforwardInDollars
  );

  const taxableInterestDollars = aggregateCentsForLine(
    [
      ...input.income.interest1099.map((slip) =>
        addCents(slip.box1InterestIncomeCents, slip.box3UsSavingsBondsTreasuryCents)
      ),
      ...k1List.map((k1) => k1.interestIncomeCents),
    ],
    roundingMode
  ).outputDollars;
  const ordinaryDividendsDollars = aggregateCentsForLine(
    [
      ...input.income.dividends1099.map((slip) => slip.box1aOrdinaryDividendsCents),
      ...k1List.map((k1) => k1.ordinaryDividendsCents),
    ],
    roundingMode
  ).outputDollars;
  const qualifiedDividendsDollars = aggregateCentsForLine(
    [
      ...input.income.dividends1099.map((slip) => slip.box1bQualifiedDividendsCents),
      ...k1List.map((k1) => k1.qualifiedDividendsCents),
    ],
    roundingMode
  ).outputDollars;
  const otherInvIncomeDollars = roundCentsToDollars(f4952?.otherInvestmentIncomeCents ?? ZERO_CENTS);
  const line4aGrossInvestmentIncomeDollars = addDollars(
    taxableInterestDollars,
    ordinaryDividendsDollars,
    otherInvIncomeDollars
  );
  const line4bQualifiedDividendsDollars = qualifiedDividendsDollars;
  const line4cNetNonQualifiedInvestmentIncomeDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(line4aGrossInvestmentIncomeDollars, line4bQualifiedDividendsDollars)
  );

  const divOnlyFallback =
    params.line7aDivOnlyDistributionsDollars ??
    aggregateCentsForLine(
      input.income.dividends1099.map((d) => d.box2aTotalCapitalGainDistributionsCents),
      roundingMode
    ).outputDollars;

  const line4dNetGainFromPropertyHeldDollars = scheduleD?.isAttached
    ? maxDollars(ZERO_DOLLARS, scheduleD.combinedNetGainOrLossDollars)
    : maxDollars(ZERO_DOLLARS, divOnlyFallback);
  const line4eNetLongTermCapitalGainDollars = scheduleD?.isAttached
    ? minDollars(
        maxDollars(ZERO_DOLLARS, scheduleD.netLongTermGainOrLossDollars),
        maxDollars(ZERO_DOLLARS, scheduleD.combinedNetGainOrLossDollars)
      )
    : maxDollars(ZERO_DOLLARS, divOnlyFallback);
  const line4fNetShortTermCapitalGainDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(line4dNetGainFromPropertyHeldDollars, line4eNetLongTermCapitalGainDollars)
  );

  const electedCapPool = addDollars(
    line4bQualifiedDividendsDollars,
    line4eNetLongTermCapitalGainDollars
  );
  const rawElectedDollars = roundCentsToDollars(
    f4952?.electQualifiedDividendsAndLtcgCents ?? ZERO_CENTS
  );
  const line4gElectedQualifiedDividendsAndLtcgDollars = minDollars(rawElectedDollars, electedCapPool);

  const line4hTotalInvestmentIncomeDollars = addDollars(
    line4cNetNonQualifiedInvestmentIncomeDollars,
    line4fNetShortTermCapitalGainDollars,
    line4gElectedQualifiedDividendsAndLtcgDollars
  );

  const line5InvestmentExpensesDollars = roundCentsToDollars(
    f4952 !== undefined
      ? f4952.investmentExpensesLine5Cents
      : (input.niit?.investmentExpensesAllocableToNiiCents ?? ZERO_CENTS)
  );
  const line6NetInvestmentIncomeDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(line4hTotalInvestmentIncomeDollars, line5InvestmentExpensesDollars)
  );
  const line7DisallowedCarryforwardOutDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(line3TotalInvestmentInterestDollars, line6NetInvestmentIncomeDollars)
  );
  const line8DeductibleInvestmentInterestDollars = minDollars(
    line3TotalInvestmentInterestDollars,
    line6NetInvestmentIncomeDollars
  );

  const pabInterestDollars = aggregateCentsForLine(
    [
      ...input.income.interest1099.map((slip) => slip.box9SpecifiedPrivateActivityBondInterestCents),
      ...k1List.map((k1) => k1.privateActivityBondInterestCents),
    ],
    roundingMode
  ).outputDollars;
  const basicNiiDollars = computeBasicNetInvestmentIncomeDollars(input, roundingMode);
  const hasAmtCf = f4952?.amtInvestmentInterestCarryforwardInCents !== undefined;

  const isAttached =
    line3TotalInvestmentInterestDollars > 0 &&
    (line2PriorYearDisallowedCarryforwardInDollars > 0 ||
      line4gElectedQualifiedDividendsAndLtcgDollars > 0 ||
      line5InvestmentExpensesDollars > 0 ||
      line1CurrentYearInvestmentInterestDollars >= basicNiiDollars ||
      pabInterestDollars > 0 ||
      hasAmtCf);

  // AMT Form 4952 includes tax-exempt specified PAB interest in investment income (`IRC § 56(b)(1)(C)`)
  const amtCarryforwardInDollars = roundCentsToDollars(
    f4952?.amtInvestmentInterestCarryforwardInCents ??
      f4952?.priorYearDisallowedInvestmentInterestCents ??
      ZERO_CENTS
  );
  const amtLine3 = addDollars(line1CurrentYearInvestmentInterestDollars, amtCarryforwardInDollars);
  const amtLine6NetInvestmentIncomeDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(
      addDollars(line4hTotalInvestmentIncomeDollars, pabInterestDollars),
      line5InvestmentExpensesDollars
    )
  );
  const amtLine8DeductibleInvestmentInterestDollars = minDollars(
    amtLine3,
    amtLine6NetInvestmentIncomeDollars
  );
  const amtAdjustmentLine2cDollars =
    isAttached && (pabInterestDollars > 0 || hasAmtCf)
      ? subDollars(line8DeductibleInvestmentInterestDollars, amtLine8DeductibleInvestmentInterestDollars)
      : ZERO_DOLLARS;

  if (record !== undefined && isAttached) {
    const auth = ruleset.capabilityManifest.forms.F4952.authority;
    record(
      createDollarLineTrace({
        lineId: 'f4952.line8Deductible',
        outputDollars: line8DeductibleInvestmentInterestDollars,
        inputs: [
          'deductions.itemized.investmentInterestCents',
          'investmentInterest4952',
          'income.scheduleK1[*]',
        ],
        formulaId: 'irc_163d_form_4952_limit',
        authorityRef: withAuthorityLine(auth, 'Form 4952 Line 8 / Schedule A Line 9'),
      })
    );
    if (amtAdjustmentLine2cDollars !== 0) {
      record(
        createDollarLineTrace({
          lineId: 'f4952.amtLine2cAdj',
          outputDollars: amtAdjustmentLine2cDollars,
          inputs: ['f4952.line8Deductible', 'f6251.line2g'],
          formulaId: 'irc_56b1C_form_4952_amt_adjustment',
          authorityRef: withAuthorityLine(auth, 'Form 6251 Line 2c'),
        })
      );
    }
  }

  return Object.freeze({
    isAttached,
    line1CurrentYearInvestmentInterestDollars,
    line2PriorYearDisallowedCarryforwardInDollars,
    line3TotalInvestmentInterestDollars,
    line4aGrossInvestmentIncomeDollars,
    line4bQualifiedDividendsDollars,
    line4cNetNonQualifiedInvestmentIncomeDollars,
    line4dNetGainFromPropertyHeldDollars,
    line4eNetLongTermCapitalGainDollars,
    line4fNetShortTermCapitalGainDollars,
    line4gElectedQualifiedDividendsAndLtcgDollars,
    line4hTotalInvestmentIncomeDollars,
    line5InvestmentExpensesDollars,
    line6NetInvestmentIncomeDollars,
    line7DisallowedCarryforwardOutDollars,
    line8DeductibleInvestmentInterestDollars,
    amtLine6NetInvestmentIncomeDollars,
    amtLine8DeductibleInvestmentInterestDollars,
    amtAdjustmentLine2cDollars,
  });
}
