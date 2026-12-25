import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addDollars,
  dollarsToCents,
  getRuleset,
  maxDollars,
  minDollars,
  roundCentsToDollars,
  subDollars,
  type ComputedForm1116Tier3,
  type ComputedForm2555Tier3,
  type ComputedForm6251Tier2,
  type ComputedForm8959Tier2,
  type ComputedForm8960Tier2,
  type ComputedPass3DeductionsTier1,
  type ComputedScheduleDTier1,
  type LintFinding,
  type TaxIRReturnInput,
  type TaxYearRuleset,
  type WholeDollars,
} from '@taxir/core';
import {
  computeFeitwTaxTier3,
  computeForm1116Tier3,
  computeForm2555Line45ExclusionDollars,
  computeForm2555NiitMagiAddBackDollars,
  computeForm6251Tier2,
  computeForm8959Tier2,
  computeForm8960Tier2,
  computeQdcgtw,
  computeRegularTax,
  computeScheduleDTaxWorksheet,
  computeTier2BaselineIncomeSnapshot,
  type Tier2BaselineIncomeSnapshot,
} from '@taxir/calc';

/** Wave 3 Tier 2 surtax & AMT lint codes emitted by `evaluateTier2SurtaxesAmtLint`. */
export const TIER2_SURTAXES_AMT_LINT_CODES = [
  'INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED',
  'INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED',
  'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED',
] as const;

export type Tier2SurtaxesAmtLintCode = (typeof TIER2_SURTAXES_AMT_LINT_CODES)[number];

/** Optional precomputed Tier 1/Tier 2 outputs passed into `evaluateTier2SurtaxesAmtLint`. */
export interface Tier2SurtaxesAmtLintContext {
  readonly form8959?: ComputedForm8959Tier2;
  readonly form8960?: ComputedForm8960Tier2;
  readonly form6251?: ComputedForm6251Tier2;
  readonly form1116?: ComputedForm1116Tier3;
  readonly form2555?: ComputedForm2555Tier3;
  readonly pass3?: ComputedPass3DeductionsTier1;
  readonly regularTaxLine16Dollars?: WholeDollars;
  readonly agiDollars?: WholeDollars;
}

function computeRegularTaxLine16Fallback(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  agiDollars: WholeDollars,
  pass3: ComputedPass3DeductionsTier1,
  schD: ComputedScheduleDTier1,
  qualifiedDividendsDollars: WholeDollars,
  line7aDivOnlyDollars: WholeDollars,
  form2555: ComputedForm2555Tier3
): WholeDollars {
  const taxableIncomeFloored = maxDollars(
    ZERO_DOLLARS,
    subDollars(agiDollars, pass3.line14TotalDeductionsDollars)
  );
  if (taxableIncomeFloored <= 0) {
    return ZERO_DOLLARS;
  }

  const { filingStatus } = input.header;
  const qdcgtwCapGainDollars = schD.isAttached
    ? minDollars(
        maxDollars(ZERO_DOLLARS, schD.netLongTermGainOrLossDollars),
        maxDollars(ZERO_DOLLARS, schD.combinedNetGainOrLossDollars)
      )
    : maxDollars(ZERO_DOLLARS, line7aDivOnlyDollars);

  if (form2555.isAttached && form2555.totalNetExcludedForMagiAndFeitwDollars > 0) {
    return computeFeitwTaxTier3({
      taxableIncomeDollars: taxableIncomeFloored,
      netExcludedForeignIncomeDollars: form2555.totalNetExcludedForMagiAndFeitwDollars,
      filingStatus,
      ruleset,
      qualifiedDividendsDollars,
      capitalGainDistributionsDollars: qdcgtwCapGainDollars,
      scheduleDLine15Dollars: schD.isAttached ? schD.netLongTermGainOrLossDollars : undefined,
      scheduleDLine16Dollars: schD.isAttached ? schD.combinedNetGainOrLossDollars : undefined,
      scheduleDLine18Dollars: schD.isAttached ? schD.collectibles28PctGainDollars : undefined,
      scheduleDLine19Dollars: schD.isAttached ? schD.unrecapturedSec1250GainDollars : undefined,
      requiresScheduleDTaxWorksheet: schD.requiresScheduleDTaxWorksheet,
    }).line6FinalTaxDollars;
  }

  if (schD.isAttached && schD.requiresScheduleDTaxWorksheet) {
    return computeScheduleDTaxWorksheet({
      taxableIncomeDollars: taxableIncomeFloored,
      qualifiedDividendsDollars,
      scheduleDLine15Dollars: schD.netLongTermGainOrLossDollars,
      scheduleDLine16Dollars: schD.combinedNetGainOrLossDollars,
      scheduleDLine18Dollars: schD.collectibles28PctGainDollars,
      scheduleDLine19Dollars: schD.unrecapturedSec1250GainDollars,
      filingStatus,
      ruleset,
    }).line47FinalTaxDollars;
  }

  if (qualifiedDividendsDollars > 0 || qdcgtwCapGainDollars > 0) {
    return computeQdcgtw({
      taxableIncomeDollars: taxableIncomeFloored,
      qualifiedDividendsDollars,
      capitalGainDistributionsDollars: qdcgtwCapGainDollars,
      filingStatus,
      ruleset,
    }).line25FinalTaxDollars;
  }

  return computeRegularTax(taxableIncomeFloored, filingStatus, ruleset).taxDollars;
}

/**
 * Evaluates `INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED` when Qualifying Surviving Spouse (`QSS`)
 * exceeds the `$200,000` Form 8959 Additional Medicare Tax threshold (`IRC § 3101(b)(2)`).
 */
export function checkForm8959Qss200kThresholdApplied(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  context?: Tier2SurtaxesAmtLintContext
): LintFinding | null {
  if (input.header.filingStatus !== 'QSS') {
    return null;
  }

  const qssThreshold = ruleset.additionalMedicareTax.thresholdByStatus.QSS.value;
  const form8959 = context?.form8959 ?? computeForm8959Tier2({ input, ruleset });
  const combinedBase = addDollars(
    form8959.w2MedicareWagesDollars,
    form8959.netSeEarningsDollars
  );
  const triggered =
    form8959.isAttached &&
    (form8959.totalAdditionalMedicareTaxLine18Dollars > 0 ||
      combinedBase > form8959.filingThresholdDollars);

  if (!triggered) {
    return null;
  }

  const pointers = ['/header/filingStatus'];
  if (input.income.w2.length > 0) {
    pointers.push('/income/w2');
  }
  if (input.income.scheduleC.length > 0) {
    pointers.push('/income/scheduleC');
  }

  return {
    code: 'INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED',
    severity: 'INFO',
    message: `Form 8959 Additional Medicare Tax applies the $${qssThreshold.toLocaleString('en-US')} Qualifying Surviving Spouse (QSS) threshold under IRC § 3101(b)(2) (unlike Form 8960 NIIT's $250,000 QSS threshold).`,
    pointers,
    authorityRef: ruleset.additionalMedicareTax.thresholdByStatus.QSS.authority,
  };
}

/**
 * Evaluates `INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED` when Qualifying Surviving Spouse (`QSS`)
 * is subject to Form 8960 NIIT under the `$250,000` QSS threshold (`IRC § 1411(b)`).
 */
export function checkForm8960Qss250kThresholdApplied(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  context?: Tier2SurtaxesAmtLintContext
): LintFinding | null {
  if (input.header.filingStatus !== 'QSS') {
    return null;
  }

  const qssThreshold = ruleset.niit.thresholdByStatus.QSS.value;
  const form8960 =
    context?.form8960 ??
    computeForm8960Tier2({
      input,
      ruleset,
      ...(context?.agiDollars !== undefined ? { agiDollars: context.agiDollars } : {}),
      ...(context?.pass3 !== undefined ? { scheduleA: context.pass3.scheduleA } : {}),
      ...(context?.form2555 !== undefined
        ? { form2555ExcludedDollars: computeForm2555NiitMagiAddBackDollars(context.form2555) }
        : {}),
    });

  const triggered =
    form8960.isAttached &&
    (form8960.netInvestmentIncomeTaxLine17Dollars > 0 || form8960.taxableNiiBaseDollars > 0);

  if (!triggered) {
    return null;
  }

  const pointers = ['/header/filingStatus'];
  if (input.income.interest1099.length > 0) {
    pointers.push('/income/interest1099');
  }
  if (input.income.dividends1099.length > 0) {
    pointers.push('/income/dividends1099');
  }
  if (input.income.capitalAssets !== undefined) {
    pointers.push('/income/capitalAssets');
  }
  if (input.income.scheduleERentals.length > 0) {
    pointers.push('/income/scheduleERentals');
  }

  return {
    code: 'INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED',
    severity: 'INFO',
    message: `Form 8960 Net Investment Income Tax (3.8%) applies the $${qssThreshold.toLocaleString('en-US')} Qualifying Surviving Spouse (QSS) threshold under IRC § 1411(b) (higher than Form 8959's $200,000 QSS threshold).`,
    pointers,
    authorityRef: ruleset.niit.thresholdByStatus.QSS.authority,
  };
}

/**
 * Evaluates `INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED` when Schedule A SALT deduction add-back
 * on Form 6251 Line 2a triggers or increases Alternative Minimum Tax (`IRC § 55` / `§ 56(b)(1)(A)(ii)`).
 */
export function checkForm6251SaltDrivenAmtApplied(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  context?: Tier2SurtaxesAmtLintContext
): LintFinding | null {
  let cachedSnapshot: Tier2BaselineIncomeSnapshot | undefined;
  const getSnapshot = (): Tier2BaselineIncomeSnapshot =>
    (cachedSnapshot ??= computeTier2BaselineIncomeSnapshot(input, ruleset));

  const resolvedPass3 = context?.pass3 ?? getSnapshot().pass3;

  if (resolvedPass3.selectedMethod !== 'ITEMIZED') {
    return null;
  }

  const saltAddBackDollars =
    context?.form6251 !== undefined
      ? context.pass3 !== undefined
        ? context.pass3.scheduleA.deductibleSaltDollars
        : context.form6251.saltAddBackDollars
      : resolvedPass3.scheduleA.deductibleSaltDollars;
  if (saltAddBackDollars <= 0) {
    return null;
  }

  const hasForeignTaxInputs =
    input.form1116?.electDeductionInsteadOfCreditInd !== true &&
    ((input.form1116?.baskets.length ?? 0) > 0 ||
      input.income.interest1099.some((slip) => slip.box6ForeignTaxPaidCents > 0) ||
      input.income.dividends1099.some((slip) => slip.box7ForeignTaxPaidCents > 0));

  let form6251WithSalt: ComputedForm6251Tier2;
  let computedStandaloneRegularTaxLine16: WholeDollars | undefined;
  let computedStandaloneForm1116: ComputedForm1116Tier3 | undefined;

  if (context?.form6251 !== undefined) {
    form6251WithSalt = context.form6251;
  } else {
    const snapshot = getSnapshot();
    const resolvedAgiDollars = context?.agiDollars ?? snapshot.agiDollars;
    const resolvedForm2555 = context?.form2555 ?? snapshot.form2555;
    const line9FromSnapshot = addDollars(
      snapshot.pass1.totalIncomeBeforeScheduleEDollars,
      snapshot.netScheduleELine5Dollars
    );
    const worldwideGrossIncomeDollars = maxDollars(
      ZERO_DOLLARS,
      addDollars(line9FromSnapshot, computeForm2555Line45ExclusionDollars(resolvedForm2555))
    );

    computedStandaloneRegularTaxLine16 =
      context?.regularTaxLine16Dollars ??
      computeRegularTaxLine16Fallback(
        input,
        ruleset,
        resolvedAgiDollars,
        resolvedPass3,
        snapshot.scheduleD,
        snapshot.line3aQualifiedDividendsDollars,
        snapshot.line7aDivOnlyDistributionsDollars,
        resolvedForm2555
      );

    computedStandaloneForm1116 =
      context?.form1116 ??
      (hasForeignTaxInputs
        ? computeForm1116Tier3({
            input,
            ruleset,
            agiDollars: resolvedAgiDollars,
            taxableIncomeLine15Dollars: maxDollars(
              ZERO_DOLLARS,
              subDollars(resolvedAgiDollars, resolvedPass3.line14TotalDeductionsDollars)
            ),
            regularTaxBeforeCreditsDollars: computedStandaloneRegularTaxLine16,
            seniorDeductionLine13aDollars: resolvedPass3.line13aSchedule1APartVDollars,
            pass3: resolvedPass3,
            scheduleD: snapshot.scheduleD,
            worldwideQualifiedDividendsDollars: snapshot.line3aQualifiedDividendsDollars,
            form2555: resolvedForm2555,
            worldwideGrossIncomeDollars,
          })
        : undefined);

    form6251WithSalt = computeForm6251Tier2({
      input,
      ruleset,
      agiDollars: resolvedAgiDollars,
      pass3: resolvedPass3,
      scheduleD: snapshot.scheduleD,
      line3aQualifiedDividendsDollars: snapshot.line3aQualifiedDividendsDollars,
      line7aCapitalGainDistributionsDollars: snapshot.line7aDivOnlyDistributionsDollars,
      regularTaxLine16Dollars: computedStandaloneRegularTaxLine16,
      ...(computedStandaloneForm1116 !== undefined ? { form1116: computedStandaloneForm1116 } : {}),
      form2555: resolvedForm2555,
      worldwideGrossIncomeDollars,
    });
  }

  const amtWithSalt = form6251WithSalt.amtTaxLine11Dollars;
  if (amtWithSalt <= 0) {
    return null;
  }

  // Exact counterfactual Form 6251 evaluation with SALT add-back removed, holding regular
  // taxable income, regular tax Line 16, regular Form 1116, and any custom ISO/other AMT
  // adjustments fixed. Note: Form 6251 Line 1b = AGI - (Line 14 - Sch 1-A Senior Deduction),
  // so reconstructing AGI adds (Line 14 - Senior Deduction) to avoid double-counting Senior Deduction.
  const snapshot = getSnapshot();
  const resolvedForm2555 = context?.form2555 ?? snapshot.form2555;
  const line9FromSnapshot = addDollars(
    snapshot.pass1.totalIncomeBeforeScheduleEDollars,
    snapshot.netScheduleELine5Dollars
  );
  const worldwideGrossIncomeDollars = maxDollars(
    ZERO_DOLLARS,
    addDollars(line9FromSnapshot, computeForm2555Line45ExclusionDollars(resolvedForm2555))
  );

  const pass3WithoutSalt: ComputedPass3DeductionsTier1 = {
    ...resolvedPass3,
    scheduleA: {
      ...resolvedPass3.scheduleA,
      deductibleSaltDollars: ZERO_DOLLARS,
    },
  };
  const line1aDeductionsExcludingSeniorDollars = subDollars(
    resolvedPass3.line14TotalDeductionsDollars,
    resolvedPass3.line13aSchedule1APartVDollars
  );
  const counterfactualAgiDollars = addDollars(
    form6251WithSalt.regularTaxableIncomeUnflooredDollars,
    line1aDeductionsExcludingSeniorDollars
  );

  // Never pass Form 6251 Line 10 (Line 16 - Regular FTC) as Line 16 when foreign taxes apply!
  const hasActiveFtc =
    hasForeignTaxInputs ||
    (context?.form1116 !== undefined && context.form1116.schedule3Line1ForeignTaxCreditDollars > 0);
  const counterfactualRegularTaxLine16Dollars: WholeDollars =
    context?.regularTaxLine16Dollars ??
    computedStandaloneRegularTaxLine16 ??
    (hasActiveFtc
      ? computeRegularTaxLine16Fallback(
          input,
          ruleset,
          counterfactualAgiDollars,
          resolvedPass3,
          snapshot.scheduleD,
          snapshot.line3aQualifiedDividendsDollars,
          snapshot.line7aDivOnlyDistributionsDollars,
          resolvedForm2555
        )
      : form6251WithSalt.regularTaxForAmtComparisonDollars);

  const counterfactualForm1116: ComputedForm1116Tier3 | undefined =
    context?.form1116 ??
    computedStandaloneForm1116 ??
    (hasForeignTaxInputs
      ? computeForm1116Tier3({
          input,
          ruleset,
          agiDollars: counterfactualAgiDollars,
          taxableIncomeLine15Dollars: maxDollars(
            ZERO_DOLLARS,
            subDollars(counterfactualAgiDollars, resolvedPass3.line14TotalDeductionsDollars)
          ),
          regularTaxBeforeCreditsDollars: counterfactualRegularTaxLine16Dollars,
          seniorDeductionLine13aDollars: resolvedPass3.line13aSchedule1APartVDollars,
          pass3: resolvedPass3,
          scheduleD: snapshot.scheduleD,
          worldwideQualifiedDividendsDollars: snapshot.line3aQualifiedDividendsDollars,
          form2555: resolvedForm2555,
          worldwideGrossIncomeDollars,
        })
      : undefined);

  const inputBaseOtherAdjDollars = subDollars(
    roundCentsToDollars(input.amt?.otherAmtAdjustmentsCents ?? ZERO_CENTS),
    roundCentsToDollars(input.amt?.priorYearTaxRefundIncludedInIncomeCents ?? ZERO_CENTS)
  );
  const customIsoDeltaDollars = subDollars(
    form6251WithSalt.otherAmtAdjustmentsDollars,
    inputBaseOtherAdjDollars
  );

  const amtWithoutSalt = computeForm6251Tier2({
    input,
    ruleset,
    agiDollars: counterfactualAgiDollars,
    pass3: pass3WithoutSalt,
    scheduleD: snapshot.scheduleD,
    line3aQualifiedDividendsDollars: snapshot.line3aQualifiedDividendsDollars,
    line7aCapitalGainDistributionsDollars: snapshot.line7aDivOnlyDistributionsDollars,
    regularTaxLine16Dollars: counterfactualRegularTaxLine16Dollars,
    ...(counterfactualForm1116 !== undefined ? { form1116: counterfactualForm1116 } : {}),
    form2555: resolvedForm2555,
    worldwideGrossIncomeDollars,
    ...(customIsoDeltaDollars !== ZERO_DOLLARS
      ? { isoSpreadCents: dollarsToCents(customIsoDeltaDollars) }
      : {}),
  }).amtTaxLine11Dollars;

  if (amtWithSalt <= amtWithoutSalt) {
    return null;
  }

  const pointers = ['/deductions/method'];
  const itemized = input.deductions.itemized;
  if ((itemized?.stateAndLocalIncomeOrSalesTaxCents ?? 0) > 0) {
    pointers.push('/deductions/itemized/stateAndLocalIncomeOrSalesTaxCents');
  }
  if ((itemized?.stateAndLocalRealEstateTaxCents ?? 0) > 0) {
    pointers.push('/deductions/itemized/stateAndLocalRealEstateTaxCents');
  }
  if ((itemized?.stateAndLocalPersonalPropertyTaxCents ?? 0) > 0) {
    pointers.push('/deductions/itemized/stateAndLocalPersonalPropertyTaxCents');
  }

  return {
    code: 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED',
    severity: 'INFO',
    message: `Schedule A SALT deduction add-back of $${saltAddBackDollars.toLocaleString('en-US')} on Form 6251 Line 2a triggers or increases Alternative Minimum Tax ($${amtWithSalt.toLocaleString('en-US')} AMT on Line 11 vs. $${amtWithoutSalt.toLocaleString('en-US')} without SALT add-back).`,
    pointers,
    authorityRef: ruleset.amt.phaseoutRateBps.authority,
  };
}

/**
 * Evaluates all Wave 3 Tier 2 surtax and Core AMT lint rules (`Form 8959` QSS `$200k`,
 * `Form 8960` QSS `$250k`, and `Form 6251` SALT-driven AMT).
 */
export function evaluateTier2SurtaxesAmtLint(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  context?: Tier2SurtaxesAmtLintContext
): LintFinding[] {
  const candidates: Array<LintFinding | null> = [
    checkForm8959Qss200kThresholdApplied(input, ruleset, context),
    checkForm8960Qss250kThresholdApplied(input, ruleset, context),
    checkForm6251SaltDrivenAmtApplied(input, ruleset, context),
  ];

  return candidates.filter((finding): finding is LintFinding => finding !== null);
}
