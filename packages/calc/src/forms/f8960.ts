import type {
  Computed1099RSummaryTier1,
  ComputedEsppSummaryTier1,
  ComputedForm2555Tier3,
  ComputedForm4952Tier7,
  ComputedForm8582Tier2,
  ComputedForm8606Tier3,
  ComputedForm8889Tier1,
  ComputedForm8949Tier1,
  ComputedForm8960Tier2,
  ComputedPass3DeductionsTier1,
  ComputedScheduleATier1,
  ComputedScheduleCTier1,
  ComputedScheduleDTier1,
  ComputedScheduleETier2,
  ComputedScheduleSETier1,
  ComputedSocialSecuritySummary,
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
  multiplyDollarsByRateBpsToDollars,
  roundCentsToDollars,
  subDollars,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';
import {
  computeForm2555NiitMagiAddBackDollars,
  computeForm2555Tier3,
} from './f2555.js';
import { computeForm461Tier6 } from './f461.js';
import { computeForm8582Tier2, type Form8582Tier2Result } from './f8582.js';
import { computeForm8995Tier1 } from './f8995.js';
import { computePass1Baseline, type ComputedPass1Baseline } from './pass1-baseline.js';
import { computePass3DeductionsTier1 } from './pass3-deductions.js';
import { computeBasicNetInvestmentIncomeDollars } from './sch-a.js';
import { computePass1PostScheduleESequence } from './sch1-adjustments.js';
import { computeScheduleDTier1 } from './sch-d.js';
import { computeScheduleETier2 } from './sch-e.js';
import { finalizeScheduleK1WithPal } from './sch-k1.js';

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
  readonly form8582?: ComputedForm8582Tier2 | Form8582Tier2Result;
  readonly netPassiveRentalAndRoyaltiesDollars?: WholeDollars;
  readonly scheduleA?: ComputedScheduleATier1;
  readonly form4952?: ComputedForm4952Tier7;
  readonly form2555ExcludedDollars?: WholeDollars;
  readonly form4797NiitAdjustmentDollars?: WholeDollars;
  readonly record?: AuditTraceRecorder;
}

/** Shared baseline income & deduction snapshot used when Tier 2 forms run standalone. */
export interface Tier2BaselineIncomeSnapshot {
  readonly line1zTotalWagesDollars: WholeDollars;
  readonly line2bTaxableInterestDollars: WholeDollars;
  readonly line3aQualifiedDividendsDollars: WholeDollars;
  readonly line3bOrdinaryDividendsDollars: WholeDollars;
  readonly line4aIraDistributionsDollars: WholeDollars;
  readonly line4bTaxableIraDistributionsDollars: WholeDollars;
  readonly line6aSocialSecurityBenefitsDollars: WholeDollars;
  readonly line6bTaxableSocialSecurityDollars: WholeDollars;
  readonly line7aCapitalGainOrLossDollars: WholeDollars;
  readonly line7aDivOnlyDistributionsDollars: WholeDollars;
  readonly line9TotalIncomeDollars: WholeDollars;
  readonly netScheduleELine5Dollars: WholeDollars;
  readonly netPassiveRentalAndRoyaltiesForNiitDollars: WholeDollars;
  readonly agiDollars: WholeDollars;
  readonly magiWithForm2555AddBackDollars: WholeDollars;
  readonly socialSecurity: ComputedSocialSecuritySummary;
  readonly scheduleC: ComputedScheduleCTier1;
  readonly scheduleSE: ComputedScheduleSETier1;
  readonly form8889: ComputedForm8889Tier1;
  readonly form1099R: Computed1099RSummaryTier1;
  readonly form8606: ComputedForm8606Tier3;
  readonly form2555: ComputedForm2555Tier3;
  readonly espp: ComputedEsppSummaryTier1;
  readonly form8949: ComputedForm8949Tier1;
  readonly scheduleD: ComputedScheduleDTier1;
  readonly scheduleE: ComputedScheduleETier2;
  readonly form8582: ComputedForm8582Tier2;
  readonly pass1: ComputedPass1Baseline;
  readonly pass3: ComputedPass3DeductionsTier1;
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
  const pass1 = computePass1Baseline({ input, ruleset, roundingMode });
  const scheduleE = computeScheduleETier2(input, ruleset, undefined, pass1.form4562);
  const form8582 = computeForm8582Tier2(input, ruleset, scheduleE, {
    roundingMode,
    pass1Baseline: pass1,
    ...(pass1.k1Layers1And2.hasEntities ? { k1Layers1And2: pass1.k1Layers1And2 } : {}),
  });
  const scheduleK1 = pass1.k1Layers1And2.hasEntities
    ? finalizeScheduleK1WithPal(pass1.k1Layers1And2, form8582, ruleset)
    : undefined;

  const netScheduleELine5Dollars =
    overrideNetScheduleEDollars ?? form8582.netScheduleEToSchedule1Line5Dollars;
  const netPassiveRentalAndRoyaltiesForNiitDollars =
    overrideNetScheduleEDollars !== undefined &&
    overrideNetScheduleEDollars !== form8582.netScheduleEToSchedule1Line5Dollars
      ? overrideNetScheduleEDollars
      : form8582.netPassiveRentalAndRoyaltiesForNiitDollars;

  let schERoyaltiesFor461Dollars = ZERO_DOLLARS;
  for (const prop of scheduleE.propertyDetails) {
    if (prop.propertyType === 'ROYALTIES' && !prop.isDeMinimis15DayExcluded) {
      schERoyaltiesFor461Dollars = addDollars(
        schERoyaltiesFor461Dollars,
        prop.netIncomeOrLossBeforePalDollars
      );
    }
  }
  const schEBusinessNetFor461Dollars = subDollars(
    netScheduleELine5Dollars,
    addDollars(
      schERoyaltiesFor461Dollars,
      pass1.k1Layers1And2.k1RoyaltiesTotalDollars,
      pass1.k1Layers1And2.estate1041PortfolioNetTotalDollars
    )
  );
  const form461 = computeForm461Tier6({
    input,
    ruleset,
    scheduleC: pass1.scheduleC,
    form4797: pass1.form4797,
    scheduleEBusinessNetDollars: schEBusinessNetFor461Dollars,
    scheduleD: pass1.initialScheduleD,
  });

  const postSchE = computePass1PostScheduleESequence({
    input,
    ruleset,
    roundingMode,
    pass1,
    netScheduleELine5Dollars,
    excessBusinessLossLine8pDollars: form461.excessBusinessLossLine16Dollars,
  });

  const line9TotalIncomeDollars = postSchE.line9TotalIncomeDollars;
  const agiDollars = postSchE.agiDollars;
  const form2555ExcludedDollars = pass1.form2555.totalNetExcludedForMagiAndFeitwDollars;
  const magiWithForm2555AddBackDollars = addDollars(agiDollars, form2555ExcludedDollars);

  const pass3 = computePass3DeductionsTier1({
    input,
    ruleset,
    agiDollars,
    magiDollars: magiWithForm2555AddBackDollars,
    scheduleC: pass1.scheduleC,
    form8829: pass1.form8829,
    form2555ExcludedDollars,
    gamblingWinningsLine8bDollars: pass1.schedule1Line8bGamblingIncomeDollars,
    earnedIncomeDollars: pass1.dependentEarnedIncomeDollars,
    roundingMode,
    computeQbiDeduction: (tiBeforeQbi) =>
      computeForm8995Tier1(
        input,
        ruleset,
        pass1.scheduleC,
        pass1.scheduleSE,
        tiBeforeQbi,
        pass1.qbiNetCapitalGainDollars,
        undefined,
        scheduleK1
      ).qbiDeductionDollars,
  });

  const unflooredTaxableIncomeDollars = subDollars(agiDollars, pass3.line14TotalDeductionsDollars);
  const k1FanOutSummary = pass1.k1Layers1And2.fanOut.summary;
  const scheduleD = computeScheduleDTier1(input, ruleset, pass1.form8949, {
    unflooredTaxableIncomeDollars,
    ...(pass1.form4797.isAttached ? { form4797: pass1.form4797 } : {}),
    ...(pass1.k1Layers1And2.hasEntities ? { k1FanOut: k1FanOutSummary } : {}),
  });

  const line7aCapitalGainOrLossDollars = scheduleD.isAttached
    ? scheduleD.form1040Line7aCapitalGainOrLossDollars
    : pass1.line7aDivOnlyDistributionsDollars;

  return Object.freeze({
    line1zTotalWagesDollars: pass1.line1zTotalWagesDollars,
    line2bTaxableInterestDollars: pass1.line2bTaxableInterestDollars,
    line3aQualifiedDividendsDollars: pass1.line3aQualifiedDividendsDollars,
    line3bOrdinaryDividendsDollars: pass1.line3bOrdinaryDividendsDollars,
    line4aIraDistributionsDollars: pass1.line4aIraDistributionsDollars,
    line4bTaxableIraDistributionsDollars: pass1.line4bTaxableIraDistributionsDollars,
    line6aSocialSecurityBenefitsDollars: postSchE.line6aSocialSecurityBenefitsDollars,
    line6bTaxableSocialSecurityDollars: postSchE.line6bTaxableSocialSecurityDollars,
    line7aCapitalGainOrLossDollars,
    line7aDivOnlyDistributionsDollars: pass1.line7aDivOnlyDistributionsDollars,
    line9TotalIncomeDollars,
    netScheduleELine5Dollars,
    netPassiveRentalAndRoyaltiesForNiitDollars,
    agiDollars,
    magiWithForm2555AddBackDollars,
    socialSecurity: postSchE.socialSecurity,
    scheduleC: pass1.scheduleC,
    scheduleSE: pass1.scheduleSE,
    form8889: pass1.form8889,
    form1099R: pass1.form1099R,
    form8606: pass1.form8606,
    form2555: pass1.form2555,
    espp: pass1.espp,
    form8949: pass1.form8949,
    scheduleD: scheduleD.summary,
    scheduleE: scheduleE.summary,
    form8582: form8582.summary,
    pass1,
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
    (params.form8582 === undefined &&
      params.scheduleE === undefined &&
      (input.income.scheduleERentals.length > 0 || (input.income.scheduleK1?.length ?? 0) > 0)) ||
    (params.form4797NiitAdjustmentDollars === undefined &&
      ((input.businessPropertySales4797?.dispositions.length ?? 0) > 0 ||
        (input.income.scheduleK1 ?? []).some((k) => k.netSec1231GainCents !== 0))) ||
    (params.scheduleA === undefined &&
      ((input.deductions.itemized?.investmentInterestCents ?? 0) > 0 ||
        (input.investmentInterest4952?.priorYearDisallowedInvestmentInterestCents ?? 0) > 0 ||
        (input.income.scheduleK1 ?? []).some((k) => k.investmentInterestExpenseCents > 0)));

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

  let netPassiveRentalDollars: WholeDollars;
  if (params.netPassiveRentalAndRoyaltiesDollars !== undefined) {
    netPassiveRentalDollars = params.netPassiveRentalAndRoyaltiesDollars;
  } else if (params.form8582 !== undefined) {
    if ('netPassiveRentalAndRoyaltiesForNiitDollars' in params.form8582) {
      netPassiveRentalDollars = params.form8582.netPassiveRentalAndRoyaltiesForNiitDollars;
    } else if (
      snapshot !== undefined &&
      snapshot.form8582.netScheduleEToSchedule1Line5Dollars ===
        params.form8582.netScheduleEToSchedule1Line5Dollars
    ) {
      netPassiveRentalDollars = snapshot.netPassiveRentalAndRoyaltiesForNiitDollars;
    } else if (
      snapshot === undefined &&
      input.income.scheduleERentals.some(
        (p) => p.propertyType !== 'ROYALTIES' && p.realEstateProfessionalInd
      )
    ) {
      const derived8582 = computeForm8582Tier2(input, ruleset, undefined, { roundingMode });
      netPassiveRentalDollars =
        derived8582.netScheduleEToSchedule1Line5Dollars ===
        params.form8582.netScheduleEToSchedule1Line5Dollars
          ? derived8582.netPassiveRentalAndRoyaltiesForNiitDollars
          : params.form8582.netScheduleEToSchedule1Line5Dollars;
    } else {
      netPassiveRentalDollars = params.form8582.netScheduleEToSchedule1Line5Dollars;
    }
  } else if (params.scheduleE !== undefined) {
    netPassiveRentalDollars = maxDollars(ZERO_DOLLARS, params.scheduleE.totalRentalNetBeforePalDollars);
  } else {
    netPassiveRentalDollars = snapshot?.netPassiveRentalAndRoyaltiesForNiitDollars ?? ZERO_DOLLARS;
  }

  const form4797NiitAdjDollars =
    params.form4797NiitAdjustmentDollars ??
    snapshot?.pass1.form4797.niitForm8960AdjustmentDollars ??
    ZERO_DOLLARS;

  const grossInvestmentIncomeDollars = addDollars(
    taxableInterestDollars,
    ordinaryDividendsDollars,
    netPassiveRentalDollars,
    capitalGainOrLossDollars,
    form4797NiitAdjDollars
  );

  const isItemizing =
    params.scheduleA !== undefined
      ? params.scheduleA.isAttached
      : snapshot !== undefined
        ? snapshot.pass3.selectedMethod === 'ITEMIZED'
        : input.deductions.method === 'ITEMIZED';

  const rawInvestmentInterestCents = addCents(
    input.deductions.itemized?.investmentInterestCents ?? ZERO_CENTS,
    input.investmentInterest4952?.priorYearDisallowedInvestmentInterestCents ?? ZERO_CENTS,
    ...(input.income.scheduleK1 ?? []).map((k1) => k1.investmentInterestExpenseCents)
  );
  const itemizedInvestmentInterestDollars =
    isItemizing && rawInvestmentInterestCents > 0
      ? params.form4952?.isAttached
        ? params.form4952.line8DeductibleInvestmentInterestDollars
        : (params.scheduleA?.deductibleInvestmentInterestDollars ??
          snapshot?.pass3.scheduleA.deductibleInvestmentInterestDollars ??
          minDollars(
            roundCentsToDollars(rawInvestmentInterestCents),
            computeBasicNetInvestmentIncomeDollars(input, roundingMode)
          ))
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
  const hasStructuredForm2555 = (input.form2555?.length ?? 0) > 0;
  const input2555Dollars = roundCentsToDollars(
    input.niit?.form2555ExcludedForeignIncomeCents ?? ZERO_CENTS
  );
  const param2555Dollars = maxDollars(ZERO_DOLLARS, params.form2555ExcludedDollars ?? ZERO_DOLLARS);
  const computedForm2555Dollars =
    params.form2555ExcludedDollars === undefined && hasStructuredForm2555
      ? computeForm2555NiitMagiAddBackDollars(
          snapshot?.form2555 ?? computeForm2555Tier3(input, ruleset, roundingMode)
        )
      : ZERO_DOLLARS;
  // When structured input.form2555 filings exist, they are the authoritative IRC § 1411(d)(1)–(2)
  // source (ignoring legacy input.niit.form2555ExcludedForeignIncomeCents so housing exclusions and
  // disqualified filings are never re-injected or double-counted).
  const effectiveForm2555AddBackDollars = hasStructuredForm2555
    ? params.form2555ExcludedDollars !== undefined
      ? param2555Dollars
      : computedForm2555Dollars
    : maxDollars(input2555Dollars, param2555Dollars);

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
