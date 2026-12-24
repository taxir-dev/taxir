import type {
  Cents,
  Computed1099RSummaryTier1,
  ComputedForm8582Tier2,
  ComputedForm8889Tier1,
  ComputedForm8949Tier1,
  ComputedForm8960Tier2,
  ComputedPass3DeductionsTier1,
  ComputedScheduleATier1,
  ComputedScheduleCTier1,
  ComputedScheduleDTier1,
  ComputedScheduleETier2,
  ComputedScheduleSETier1,
  RoundingMode,
  ScheduleERentalProperty,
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
  multiplyDollarsByRateBpsToDollars,
  roundCentsToDollars,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';
import { compute1099RTier1 } from './f1099-r.js';
import { computeEsppTier1 } from './espp.js';
import { computeForm8889Tier1 } from './f8889.js';
import { computeForm8949Tier1 } from './f8949.js';
import { computeForm8995Tier1 } from './f8995.js';
import { computePass3DeductionsTier1 } from './pass3-deductions.js';
import { computeScheduleCTier1 } from './sch-c.js';
import { computeScheduleDTier1 } from './sch-d.js';
import { computeScheduleSETier1 } from './sch-se.js';

/** Input parameters for `computeForm8960Tier2`. */
export interface Form8960Tier2Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly agiDollars?: WholeDollars;
  readonly taxableInterestDollars?: WholeDollars;
  readonly ordinaryDividendsDollars?: WholeDollars;
  readonly capitalGainDistributionsDollars?: WholeDollars;
  readonly scheduleD?: ComputedScheduleDTier1;
  readonly scheduleE?: ComputedScheduleETier2;
  readonly form8582?: ComputedForm8582Tier2;
  readonly netPassiveRentalAndRoyaltiesDollars?: WholeDollars;
  readonly scheduleA?: ComputedScheduleATier1;
  readonly form2555ExcludedDollars?: WholeDollars;
  readonly record?: AuditTraceRecorder;
}

/** Shared baseline income & deduction snapshot used when Tier 2 forms run standalone. */
export interface Tier2BaselineIncomeSnapshot {
  readonly line1zTotalWagesDollars: WholeDollars;
  readonly line2bTaxableInterestDollars: WholeDollars;
  readonly line3aQualifiedDividendsDollars: WholeDollars;
  readonly line3bOrdinaryDividendsDollars: WholeDollars;
  readonly line7aCapitalGainOrLossDollars: WholeDollars;
  readonly line7aDivOnlyDistributionsDollars: WholeDollars;
  readonly netScheduleELine5Dollars: WholeDollars;
  readonly agiDollars: WholeDollars;
  readonly scheduleC: ComputedScheduleCTier1;
  readonly scheduleSE: ComputedScheduleSETier1;
  readonly form8889: ComputedForm8889Tier1;
  readonly form1099R: Computed1099RSummaryTier1;
  readonly form8949: ComputedForm8949Tier1;
  readonly scheduleD: ComputedScheduleDTier1;
  readonly pass3: ComputedPass3DeductionsTier1;
}

function sumRentalPropertyExpensesCents(prop: ScheduleERentalProperty): Cents {
  return addCents(
    prop.advertisingCents,
    prop.autoAndTravelCents,
    prop.cleaningAndMaintenanceCents,
    prop.commissionsCents,
    prop.insuranceCents,
    prop.legalAndProfessionalCents,
    prop.managementFeesCents,
    prop.mortgageInterestPaidBanksCents,
    prop.otherInterestCents,
    prop.repairsCents,
    prop.suppliesCents,
    prop.taxesCents,
    prop.utilitiesCents,
    prop.priorYearContinuingDepreciationCents,
    prop.otherExpensesCents
  );
}

function computeFallbackScheduleENetDollars(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  magiBeforeScheduleEDollars: WholeDollars,
  roundingMode: RoundingMode
): WholeDollars {
  const properties = input.income.scheduleERentals;
  if (properties.length === 0) {
    return ZERO_DOLLARS;
  }

  let totalNetBeforePalBig = 0n;
  let totalPriorUnallowedBig = BigInt(
    roundCentsToDollars(input.passiveActivity?.priorYearUnallowedPassiveLossCents ?? ZERO_CENTS)
  );
  let hasActiveParticipationLoss = false;

  for (const prop of properties) {
    const rentsDollars = aggregateCentsForLine([prop.rentsReceivedCents], roundingMode).outputDollars;
    const expensesDollars = aggregateCentsForLine(
      [sumRentalPropertyExpensesCents(prop)],
      roundingMode
    ).outputDollars;
    const propNet = subDollars(rentsDollars, expensesDollars);
    totalNetBeforePalBig += BigInt(propNet);
    totalPriorUnallowedBig += BigInt(roundCentsToDollars(prop.priorYearUnallowedLossCents));
    if (prop.activeParticipationInd && propNet < 0) {
      hasActiveParticipationLoss = true;
    }
  }

  const netAfterPrior = wholeDollarsFromBigInt(totalNetBeforePalBig - totalPriorUnallowedBig);
  if (netAfterPrior >= 0) {
    return netAfterPrior;
  }

  const { filingStatus } = input.header;
  if (
    !hasActiveParticipationLoss ||
    (filingStatus === 'MFS' && !(input.passiveActivity?.mfsLivedApartAllYearInd ?? false))
  ) {
    return ZERO_DOLLARS;
  }

  const palRules = ruleset.passiveRental;
  const maxAllowance = palRules.specialAllowanceByStatus[filingStatus].value;
  const magiStart = palRules.magiPhaseoutStartByStatus[filingStatus].value;
  const phaseoutExcess = maxDollars(ZERO_DOLLARS, subDollars(magiBeforeScheduleEDollars, magiStart));
  const phaseoutReduction = multiplyDollarsByRateBpsToDollars(
    phaseoutExcess,
    palRules.phaseoutRateBps.value
  );
  const allowedAllowance = maxDollars(ZERO_DOLLARS, subDollars(maxAllowance, phaseoutReduction));
  const absLoss = wholeDollarsFromBigInt(-BigInt(netAfterPrior));
  const allowedLoss = minDollars(absLoss, allowedAllowance);

  return wholeDollarsFromBigInt(-BigInt(allowedLoss));
}

/**
 * Computes a standalone baseline Tier 1 + Schedule E income/deduction snapshot for
 * Tier 2 modules when invoked directly without precomputed Pass 1–3 outputs from `f1040.ts`.
 */
export function computeTier2BaselineIncomeSnapshot(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  roundingMode: RoundingMode = DEFAULT_ROUNDING_MODE,
  overrideNetScheduleEDollars?: WholeDollars
): Tier2BaselineIncomeSnapshot {
  const line1zTotalWagesDollars = aggregateCentsForLine(
    input.income.w2.map((slip) => slip.box1WagesCents),
    roundingMode
  ).outputDollars;

  const line2bTaxableInterestDollars = aggregateCentsForLine(
    input.income.interest1099.map((slip) =>
      addCents(slip.box1InterestIncomeCents, slip.box3UsSavingsBondsTreasuryCents)
    ),
    roundingMode
  ).outputDollars;

  const earlyWithdrawalPenaltyDollars = aggregateCentsForLine(
    input.income.interest1099.map((slip) => slip.box2EarlyWithdrawalPenaltyCents),
    roundingMode
  ).outputDollars;

  const line3aQualifiedDividendsDollars = aggregateCentsForLine(
    input.income.dividends1099.map((slip) => slip.box1bQualifiedDividendsCents),
    roundingMode
  ).outputDollars;

  const line3bOrdinaryDividendsDollars = aggregateCentsForLine(
    input.income.dividends1099.map((slip) => slip.box1aOrdinaryDividendsCents),
    roundingMode
  ).outputDollars;

  const line7aDivOnlyDistributionsDollars = aggregateCentsForLine(
    input.income.dividends1099.map((slip) => slip.box2aTotalCapitalGainDistributionsCents),
    roundingMode
  ).outputDollars;

  const form1099R = compute1099RTier1(input, roundingMode);
  const espp = computeEsppTier1(input, ruleset, roundingMode);
  const form8949 = computeForm8949Tier1(input, ruleset, espp.syntheticForm8949Lots);
  const initialSchD = computeScheduleDTier1(input, ruleset, form8949.summary);
  const line7aBeforeCarryover = initialSchD.isAttached
    ? initialSchD.form1040Line7aCapitalGainOrLossDollars
    : line7aDivOnlyDistributionsDollars;

  const scheduleC = computeScheduleCTier1(input, ruleset);
  const scheduleSE = computeScheduleSETier1(input, ruleset, scheduleC);
  const form8889 = computeForm8889Tier1(input, ruleset);

  const totalAdjustmentsDollars = addDollars(
    form8889.deductibleHsaContributionDollars,
    scheduleSE.halfSeDeductionDollars,
    scheduleSE.sepContributionDeductionDollars,
    scheduleSE.seHealthInsuranceDeductionDollars,
    earlyWithdrawalPenaltyDollars
  );

  const agiBeforeScheduleEDollars = subDollars(
    addDollars(
      line1zTotalWagesDollars,
      line2bTaxableInterestDollars,
      line3bOrdinaryDividendsDollars,
      form1099R.line4bTaxableIraDistributionsDollars,
      form1099R.line5bTaxablePensionsAnnuitiesDollars,
      line7aBeforeCarryover,
      scheduleC.totalNetProfitOrLossDollars,
      form8889.taxableDistributionsDollars,
      espp.schedule1Line8kStockOptionsDollars
    ),
    totalAdjustmentsDollars
  );

  const netScheduleELine5Dollars =
    overrideNetScheduleEDollars ??
    computeFallbackScheduleENetDollars(input, ruleset, agiBeforeScheduleEDollars, roundingMode);

  const agiDollars = addDollars(agiBeforeScheduleEDollars, netScheduleELine5Dollars);

  const dependentEarnedIncome = addDollars(
    line1zTotalWagesDollars,
    espp.schedule1Line8kStockOptionsDollars,
    maxDollars(
      ZERO_DOLLARS,
      subDollars(scheduleC.totalNetProfitOrLossDollars, scheduleSE.halfSeDeductionDollars)
    )
  );

  const qbiNetCapitalGainDollars = addDollars(
    line3aQualifiedDividendsDollars,
    initialSchD.isAttached
      ? minDollars(
          maxDollars(ZERO_DOLLARS, initialSchD.netLongTermGainOrLossDollars),
          maxDollars(ZERO_DOLLARS, initialSchD.combinedNetGainOrLossDollars)
        )
      : maxDollars(ZERO_DOLLARS, line7aBeforeCarryover)
  );

  const pass3 = computePass3DeductionsTier1({
    input,
    ruleset,
    agiDollars,
    magiDollars: agiDollars,
    earnedIncomeDollars: dependentEarnedIncome,
    computeQbiDeduction: (tiBeforeQbi) =>
      computeForm8995Tier1(
        input,
        ruleset,
        scheduleC,
        scheduleSE,
        tiBeforeQbi,
        qbiNetCapitalGainDollars
      ).qbiDeductionDollars,
  });

  const unflooredTaxableIncomeDollars = subDollars(agiDollars, pass3.line14TotalDeductionsDollars);
  const scheduleD = computeScheduleDTier1(input, ruleset, form8949.summary, {
    unflooredTaxableIncomeDollars,
  });

  const line7aCapitalGainOrLossDollars = scheduleD.isAttached
    ? scheduleD.form1040Line7aCapitalGainOrLossDollars
    : line7aDivOnlyDistributionsDollars;

  return Object.freeze({
    line1zTotalWagesDollars,
    line2bTaxableInterestDollars,
    line3aQualifiedDividendsDollars,
    line3bOrdinaryDividendsDollars,
    line7aCapitalGainOrLossDollars,
    line7aDivOnlyDistributionsDollars,
    netScheduleELine5Dollars,
    agiDollars,
    scheduleC,
    scheduleSE,
    form8889,
    form1099R,
    form8949: form8949.summary,
    scheduleD: scheduleD.summary,
    pass3,
  });
}

/**
 * Computes Tier 2 Form 8960 Net Investment Income Tax (`3.8%` = `380` bps, `IRC § 1411`):
 * - Computes NII from taxable interest (`1040 Line 2b`), ordinary dividends (`1040 Line 3b`),
 *   net capital gain/loss (`Form 1040 Line 7a` / Schedule D), and net passive rental/royalty
 *   income (`Schedule E` / `Form 8582`), less allocable investment interest expense (`Schedule A Line 9`
 *   when itemizing) and Form 8960 allocable deductions (`niit.investmentExpensesAllocableToNiiCents`)
 * - Adds back `Form 2555` excluded foreign income (`IRC § 1411(d)`) to MAGI
 * - Applies filing-status thresholds: Single/HOH `$200,000`, MFJ/**QSS** `$250,000`, MFS `$125,000`
 *   (note QSS `$250k` asymmetry vs. Form 8959 `$200k`)
 * - Computes `3.8% * min(max(0, NII), max(0, MAGI - threshold))` flowing to Schedule 2 Line 12.
 */
export function computeForm8960Tier2(params: Form8960Tier2Params): ComputedForm8960Tier2 {
  const { input } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const { filingStatus } = input.header;

  const niitRules = ruleset.niit;
  const rateBps = niitRules.rateBps.value;
  const filingThresholdEntry = niitRules.thresholdByStatus[filingStatus];
  const filingThresholdDollars = filingThresholdEntry.value;

  const needsSnapshot =
    params.agiDollars === undefined ||
    params.taxableInterestDollars === undefined ||
    params.ordinaryDividendsDollars === undefined ||
    (params.scheduleD === undefined && params.capitalGainDistributionsDollars === undefined) ||
    (params.form8582 === undefined && params.scheduleE === undefined && input.income.scheduleERentals.length > 0) ||
    (params.scheduleA === undefined && (input.deductions.itemized?.investmentInterestCents ?? 0) > 0);

  const snapshot = needsSnapshot
    ? computeTier2BaselineIncomeSnapshot(
        input,
        ruleset,
        roundingMode,
        params.form8582?.netScheduleEToSchedule1Line5Dollars
      )
    : undefined;

  const taxableInterestDollars =
    params.taxableInterestDollars ?? snapshot!.line2bTaxableInterestDollars;
  const ordinaryDividendsDollars =
    params.ordinaryDividendsDollars ?? snapshot!.line3bOrdinaryDividendsDollars;

  const capitalGainOrLossDollars =
    params.scheduleD !== undefined
      ? params.scheduleD.isAttached
        ? params.scheduleD.form1040Line7aCapitalGainOrLossDollars
        : (params.capitalGainDistributionsDollars ??
          aggregateCentsForLine(
            input.income.dividends1099.map((slip) => slip.box2aTotalCapitalGainDistributionsCents),
            roundingMode
          ).outputDollars)
      : (params.capitalGainDistributionsDollars ?? snapshot!.line7aCapitalGainOrLossDollars);

  const netPassiveRentalDollars =
    params.netPassiveRentalAndRoyaltiesDollars !== undefined
      ? params.netPassiveRentalAndRoyaltiesDollars
      : params.form8582 !== undefined
        ? params.form8582.netScheduleEToSchedule1Line5Dollars
        : params.scheduleE !== undefined
          ? maxDollars(ZERO_DOLLARS, params.scheduleE.totalRentalNetBeforePalDollars)
          : (snapshot?.netScheduleELine5Dollars ?? ZERO_DOLLARS);

  const grossInvestmentIncomeDollars = addDollars(
    taxableInterestDollars,
    ordinaryDividendsDollars,
    netPassiveRentalDollars,
    capitalGainOrLossDollars
  );

  const isItemizing =
    params.scheduleA !== undefined
      ? params.scheduleA.isAttached
      : snapshot !== undefined
        ? snapshot.pass3.selectedMethod === 'ITEMIZED'
        : input.deductions.method === 'ITEMIZED';

  const itemizedInvestmentInterestDollars = isItemizing
    ? roundCentsToDollars(input.deductions.itemized?.investmentInterestCents ?? ZERO_CENTS)
    : ZERO_DOLLARS;

  const allocableNiiExpensesDollars = roundCentsToDollars(
    input.niit?.investmentExpensesAllocableToNiiCents ?? ZERO_CENTS
  );
  const totalNiiDeductionsDollars = addDollars(
    itemizedInvestmentInterestDollars,
    allocableNiiExpensesDollars
  );

  const netInvestmentIncomeDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(grossInvestmentIncomeDollars, totalNiiDeductionsDollars)
  );

  const agiDollars = params.agiDollars ?? snapshot!.agiDollars;
  const input2555Dollars = roundCentsToDollars(
    input.niit?.form2555ExcludedForeignIncomeCents ?? ZERO_CENTS
  );
  const param2555Dollars = maxDollars(ZERO_DOLLARS, params.form2555ExcludedDollars ?? ZERO_DOLLARS);
  const effectiveForm2555AddBackDollars = maxDollars(input2555Dollars, param2555Dollars);

  const magiWithForm2555AddBackDollars = addDollars(agiDollars, effectiveForm2555AddBackDollars);
  const excessMagiOverThresholdDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(magiWithForm2555AddBackDollars, filingThresholdDollars)
  );

  const taxableNiiBaseDollars = minDollars(
    netInvestmentIncomeDollars,
    excessMagiOverThresholdDollars
  );
  const netInvestmentIncomeTaxLine17Dollars = multiplyDollarsByRateBpsToDollars(
    taxableNiiBaseDollars,
    rateBps
  );

  const isAttached = netInvestmentIncomeTaxLine17Dollars > 0 || taxableNiiBaseDollars > 0;

  const result: ComputedForm8960Tier2 = Object.freeze({
    isAttached,
    filingThresholdDollars,
    netInvestmentIncomeDollars,
    magiWithForm2555AddBackDollars,
    excessMagiOverThresholdDollars,
    taxableNiiBaseDollars,
    netInvestmentIncomeTaxLine17Dollars,
  });

  if (params.record !== undefined && isAttached) {
    const rateAuth = niitRules.rateBps.authority;
    const threshAuth = filingThresholdEntry.authority;

    params.record(
      createDollarLineTrace({
        lineId: 'f8960.line12',
        outputDollars: netInvestmentIncomeDollars,
        inputs: [
          'f1040.line2b',
          'f1040.line3b',
          'f1040.line7a',
          'sch1.line5',
          'niit.investmentExpensesAllocableToNiiCents',
        ],
        formulaId: 'f8960_net_investment_income',
        authorityRef: withAuthorityLine(rateAuth, 'Form 8960 Line 12'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f8960.line13',
        outputDollars: magiWithForm2555AddBackDollars,
        inputs: ['f1040.line11', 'niit.form2555ExcludedForeignIncomeCents'],
        formulaId: 'f8960_magi_with_form2555_addback',
        authorityRef: withAuthorityLine(threshAuth, 'Form 8960 Line 13'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f8960.line14',
        outputDollars: filingThresholdDollars,
        inputs: ['header.filingStatus'],
        formulaId: 'f8960_filing_status_threshold',
        authorityRef: withAuthorityLine(threshAuth, 'Form 8960 Line 14'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f8960.line15',
        outputDollars: excessMagiOverThresholdDollars,
        inputs: ['f8960.line13', 'f8960.line14'],
        formulaId: 'f8960_excess_magi',
        authorityRef: withAuthorityLine(threshAuth, 'Form 8960 Line 15'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f8960.line16',
        outputDollars: taxableNiiBaseDollars,
        inputs: ['f8960.line12', 'f8960.line15'],
        formulaId: 'f8960_min_nii_excess_magi',
        authorityRef: withAuthorityLine(rateAuth, 'Form 8960 Line 16'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f8960.line17',
        outputDollars: netInvestmentIncomeTaxLine17Dollars,
        inputs: ['f8960.line16'],
        formulaId: 'f8960_niit_380bps',
        authorityRef: withAuthorityLine(rateAuth, 'Form 8960 Line 17 / Schedule 2 Line 12'),
      })
    );
  }

  return result;
}
