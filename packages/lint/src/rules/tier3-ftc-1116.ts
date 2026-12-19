import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  getRuleset,
  maxCents,
  maxDollars,
  minDollars,
  multiplyDollarsByRationalToDollars,
  roundCentsToDollars,
  roundRationalHalfUp,
  subDollars,
  wholeDollarsFromBigInt,
  type Cents,
  type ComputedFederalReturn,
  type ComputedForm1116Tier3,
  type ComputedForm2555Tier3,
  type FilingStatus,
  type LintFinding,
  type TaxBracketStep,
  type TaxIRReturnInput,
  type TaxYearRuleset,
  type WholeDollars,
} from '@taxir/core';
import { form1040Authority } from '../authorities.js';

/** Wave 4 Tier 3 Form 1116 lint codes emitted by `evaluateTier3Ftc1116Lint`. */
export const TIER3_FTC_1116_LINT_CODES = [
  'ERR_FORM_1116_SEC901J_SANCTIONED_COUNTRY',
  'ERR_FORM_1116_DEDUCTION_AND_CREDIT_CONFLICT',
  'INFO_FORM_1116_SEC904J_DIRECT_BYPASS',
  'INFO_FORM_1116_FORM2555_SCALEDOWN_APPLIED',
  'INFO_FORM_1116_CARRYOVER_GENERATED',
] as const;

export type Tier3Ftc1116LintCode = (typeof TIER3_FTC_1116_LINT_CODES)[number];

/** Countries currently flagged under IRC § 901(j) (sanctioned-country FTC disallowance). */
export const SEC_901J_SANCTIONED_COUNTRY_CODES = ['CU', 'IR', 'KP', 'SY'] as const;

const SEC_901J_COUNTRY_SET: ReadonlySet<string> = new Set(SEC_901J_SANCTIONED_COUNTRY_CODES);

/** Optional precomputed Tier 3 context passed into `evaluateTier3Ftc1116Lint`. */
export interface Tier3Ftc1116LintContext {
  readonly form1116?: ComputedForm1116Tier3;
  readonly form2555?: ComputedForm2555Tier3;
  readonly ruleset?: TaxYearRuleset;
}

/** Accepted second parameter for `evaluateTier3Ftc1116Lint`. */
export type Tier3Ftc1116LintComputedArg =
  | ComputedFederalReturn
  | ComputedForm1116Tier3
  | Tier3Ftc1116LintContext;

function isSanctionedCountryCode(countryCd?: string): boolean {
  if (countryCd === undefined) {
    return false;
  }
  return SEC_901J_COUNTRY_SET.has(countryCd.toUpperCase());
}

function isComputedFederalReturn(
  arg: Tier3Ftc1116LintComputedArg
): arg is ComputedFederalReturn {
  return 'forms' in arg && 'auditTrace' in arg;
}

function isComputedForm1116Tier3(
  arg: Tier3Ftc1116LintComputedArg
): arg is ComputedForm1116Tier3 {
  return 'schedule3Line1ForeignTaxCreditDollars' in arg && 'baskets' in arg;
}

function normalizeContext(
  input: TaxIRReturnInput,
  computed?: Tier3Ftc1116LintComputedArg
): {
  readonly form1116?: ComputedForm1116Tier3;
  readonly form2555?: ComputedForm2555Tier3;
  readonly ruleset: TaxYearRuleset;
} {
  if (computed === undefined) {
    return { ruleset: getRuleset(input.taxYear) };
  }
  if (isComputedFederalReturn(computed)) {
    return {
      form1116: computed.forms.form1116,
      form2555: computed.forms.form2555,
      ruleset: getRuleset(input.taxYear),
    };
  }
  if (isComputedForm1116Tier3(computed)) {
    return {
      form1116: computed,
      ruleset: getRuleset(input.taxYear),
    };
  }
  return {
    form1116: computed.form1116,
    form2555: computed.form2555,
    ruleset: computed.ruleset ?? getRuleset(input.taxYear),
  };
}

interface PayeeForeignTaxSummary {
  readonly totalTaxesCents: Cents;
  readonly hasAnyTax: boolean;
  readonly hasSanctionedCountry: boolean;
  readonly sanctionedPointers: readonly string[];
  readonly allTaxPointers: readonly string[];
}

function summarizePayeeForeignTaxes(input: TaxIRReturnInput): PayeeForeignTaxSummary {
  let totalTaxesCents: Cents = ZERO_CENTS;
  let hasSanctionedCountry = false;
  const sanctionedPointers: string[] = [];
  const allTaxPointers: string[] = [];

  input.income.interest1099.forEach((slip, idx) => {
    if (slip.box6ForeignTaxPaidCents > 0) {
      totalTaxesCents = addCents(totalTaxesCents, slip.box6ForeignTaxPaidCents);
      allTaxPointers.push(`/income/interest1099/${idx}/box6ForeignTaxPaidCents`);
      if (isSanctionedCountryCode(slip.foreignCountryCd)) {
        hasSanctionedCountry = true;
        sanctionedPointers.push(`/income/interest1099/${idx}/foreignCountryCd`);
      }
    }
  });

  input.income.dividends1099.forEach((slip, idx) => {
    if (slip.box7ForeignTaxPaidCents > 0) {
      totalTaxesCents = addCents(totalTaxesCents, slip.box7ForeignTaxPaidCents);
      allTaxPointers.push(`/income/dividends1099/${idx}/box7ForeignTaxPaidCents`);
      if (isSanctionedCountryCode(slip.foreignCountryCd)) {
        hasSanctionedCountry = true;
        sanctionedPointers.push(`/income/dividends1099/${idx}/foreignCountryCd`);
      }
    }
  });

  return {
    totalTaxesCents,
    hasAnyTax: totalTaxesCents > 0,
    hasSanctionedCountry,
    sanctionedPointers,
    allTaxPointers,
  };
}

function hasQualifyingForm2555Exclusion(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  form2555?: ComputedForm2555Tier3
): boolean {
  if (form2555 !== undefined) {
    return form2555.totalNetExcludedForMagiAndFeitwDollars > 0;
  }
  if ((input.niit?.form2555ExcludedForeignIncomeCents ?? 0) > 0) {
    return true;
  }
  const pptMinDays = ruleset.foreignEarnedIncome.pptRequiredForeignDays.value;
  return (input.form2555 ?? []).some((filing) => {
    if (filing.employerTypeCd === 'US_GOVT' || filing.revokedPriorFeieWithin5YearsInd) {
      return false;
    }
    if (
      filing.qualificationTest === 'PHYSICAL_PRESENCE' &&
      filing.qualifyingDaysInTaxYear < pptMinDays
    ) {
      return false;
    }
    const earned = addCents(
      filing.foreignEmployerWagesCents,
      filing.foreignSelfEmploymentIncomeCents
    );
    return filing.qualifyingDaysInTaxYear > 0 && earned > 0;
  });
}

function computeBracketTaxDollars(
  amountDollars: WholeDollars,
  brackets: readonly TaxBracketStep[]
): WholeDollars {
  if (amountDollars <= 0) {
    return ZERO_DOLLARS;
  }
  const amountBig = BigInt(amountDollars);
  let taxNum = 0n;
  for (const step of brackets) {
    const minBig = BigInt(step.minDollars);
    if (amountBig <= minBig) {
      break;
    }
    const maxBig =
      step.maxDollars !== null && BigInt(step.maxDollars) < amountBig
        ? BigInt(step.maxDollars)
        : amountBig;
    if (maxBig > minBig) {
      taxNum += (maxBig - minBig) * BigInt(step.rateBps);
    }
  }
  return wholeDollarsFromBigInt(roundRationalHalfUp(taxNum, 10_000n));
}

function estimateFallbackRegularTaxAndTi(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): { readonly taxableIncomeDollars: WholeDollars; readonly regularTaxDollars: WholeDollars } {
  const filingStatus: FilingStatus = input.header.filingStatus;
  const wages = roundCentsToDollars(addCents(...input.income.w2.map((w) => w.box1WagesCents)));
  const interest = roundCentsToDollars(
    addCents(
      ...input.income.interest1099.map((s) =>
        addCents(s.box1InterestIncomeCents, s.box3UsSavingsBondsTreasuryCents)
      )
    )
  );
  const dividends = roundCentsToDollars(
    addCents(...input.income.dividends1099.map((s) => s.box1aOrdinaryDividendsCents))
  );
  const capDist = roundCentsToDollars(
    addCents(...input.income.dividends1099.map((s) => s.box2aTotalCapitalGainDistributionsCents))
  );
  const retirement = roundCentsToDollars(
    addCents(
      ...input.income.retirement1099R.map((s) =>
        s.isRolloverInd ? ZERO_CENTS : s.box2aTaxableAmountCents
      )
    )
  );

  const grossIncome = addDollars(wages, interest, dividends, capDist, retirement);
  const stdDed =
    filingStatus === 'MFS' && input.header.spouseItemizes
      ? ZERO_DOLLARS
      : ruleset.standardDeduction.baseByStatus[filingStatus].value;
  const taxableIncomeDollars = maxDollars(ZERO_DOLLARS, subDollars(grossIncome, stdDed));
  const regularTaxDollars = computeBracketTaxDollars(
    taxableIncomeDollars,
    ruleset.ordinaryBrackets[filingStatus]
  );

  return { taxableIncomeDollars, regularTaxDollars };
}

function isSec904jEligibleFromInput(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): { readonly eligible: boolean; readonly totalDollars: WholeDollars } {
  if (input.form1116?.electDeductionInsteadOfCreditInd === true) {
    return { eligible: false, totalDollars: ZERO_DOLLARS };
  }
  const electDirect = input.form1116?.electDirectCreditSec904jInd ?? true;
  if (!electDirect) {
    return { eligible: false, totalDollars: ZERO_DOLLARS };
  }

  const payee = summarizePayeeForeignTaxes(input);
  if (!payee.hasAnyTax || payee.hasSanctionedCountry) {
    return { eligible: false, totalDollars: ZERO_DOLLARS };
  }

  const explicitBaskets = input.form1116?.baskets ?? [];
  if (explicitBaskets.length > 1) {
    return { eligible: false, totalDollars: ZERO_DOLLARS };
  }

  const capDollars =
    ruleset.foreignTaxCredit.sec904jDirectCreditCapByStatus[input.header.filingStatus].value;

  if (explicitBaskets.length === 1) {
    const basket = explicitBaskets[0]!;
    if (basket.incomeCategoryCd !== 'PASSIVE') {
      return { eligible: false, totalDollars: ZERO_DOLLARS };
    }
    if (basket.priorCarryforwards.length > 0 || basket.carrybackToPriorYearCents > 0) {
      return { eligible: false, totalDollars: ZERO_DOLLARS };
    }
    let basketTaxCents: Cents = ZERO_CENTS;
    for (const item of basket.items) {
      if (
        item.isSanctionedSec901jCountryInd ||
        isSanctionedCountryCode(item.foreignCountryCd) ||
        item.isForeignEarnedIncomeSubjectTo2555Ind
      ) {
        return { eligible: false, totalDollars: ZERO_DOLLARS };
      }
      basketTaxCents = addCents(basketTaxCents, item.foreignTaxesPaidOrAccruedCents);
    }
    const basketTaxDollars = roundCentsToDollars(basketTaxCents);
    if (
      basketTaxCents <= payee.totalTaxesCents &&
      basketTaxDollars > 0 &&
      basketTaxDollars <= capDollars
    ) {
      return { eligible: true, totalDollars: basketTaxDollars };
    }
    return { eligible: false, totalDollars: ZERO_DOLLARS };
  }

  const payeeDollars = roundCentsToDollars(payee.totalTaxesCents);
  return {
    eligible: payeeDollars > 0 && payeeDollars <= capDollars,
    totalDollars: payeeDollars,
  };
}

/**
 * Evaluates `ERR_FORM_1116_SEC901J_SANCTIONED_COUNTRY` when foreign taxes are attributed
 * to an IRC § 901(j) sanctioned country (via explicit flag or ISO-2 code).
 */
export function checkForm1116Sec901jSanctionedCountry(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  form1116?: ComputedForm1116Tier3
): LintFinding | null {
  const pointers: string[] = [];

  (input.form1116?.baskets ?? []).forEach((basket, bIdx) => {
    basket.items.forEach((item, iIdx) => {
      if (item.isSanctionedSec901jCountryInd || isSanctionedCountryCode(item.foreignCountryCd)) {
        pointers.push(
          item.isSanctionedSec901jCountryInd
            ? `/form1116/baskets/${bIdx}/items/${iIdx}/isSanctionedSec901jCountryInd`
            : `/form1116/baskets/${bIdx}/items/${iIdx}/foreignCountryCd`
        );
      }
    });
  });

  const payee = summarizePayeeForeignTaxes(input);
  pointers.push(...payee.sanctionedPointers);

  const computedDisallowed = (form1116?.baskets ?? []).some(
    (b) => b.sec901jSanctionedDisallowedTaxesDollars > 0
  );

  if (pointers.length === 0 && !computedDisallowed) {
    return null;
  }

  if (pointers.length === 0) {
    pointers.push('/form1116/baskets');
  }

  return {
    code: 'ERR_FORM_1116_SEC901J_SANCTIONED_COUNTRY',
    severity: 'ERROR',
    message:
      'Foreign taxes paid or accrued to an IRC § 901(j) sanctioned country are disallowed for the Foreign Tax Credit and excluded from creditable basket limits.',
    pointers,
    authorityRef: form1040Authority(
      ruleset.taxYear,
      'IRC § 901(j); IRS Pub. 514; Form 1116 Instructions (Sanctioned Countries)',
      'Form 1116 Box e / Part II'
    ),
  };
}

/**
 * Evaluates `ERR_FORM_1116_DEDUCTION_AND_CREDIT_CONFLICT` when a filer elects to deduct
 * foreign taxes (`electDeductionInsteadOfCreditInd`) while simultaneously claiming Form 1116 FTC.
 * Does NOT fire on a clean deduction election (`baskets: []`, `claimsForm1116Ftc: false`).
 */
export function checkForm1116DeductionAndCreditConflict(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  form1116?: ComputedForm1116Tier3
): LintFinding | null {
  if (input.form1116?.electDeductionInsteadOfCreditInd !== true) {
    return null;
  }

  const pointers: string[] = ['/form1116/electDeductionInsteadOfCreditInd'];
  let hasConflict = false;

  if (input.scopeTriggers?.claimsForm1116Ftc === true) {
    hasConflict = true;
    pointers.push('/scopeTriggers/claimsForm1116Ftc');
  }

  (input.form1116.baskets ?? []).forEach((basket, bIdx) => {
    const hasPositiveTaxes = basket.items.some((item) => item.foreignTaxesPaidOrAccruedCents > 0);
    const hasPositiveCarryforwards = basket.priorCarryforwards.some(
      (cf) => cf.remainingCarryforwardCents > 0
    );
    if (hasPositiveTaxes || hasPositiveCarryforwards) {
      hasConflict = true;
      pointers.push(`/form1116/baskets/${bIdx}`);
    }
  });

  if (
    form1116 !== undefined &&
    (form1116.schedule3Line1ForeignTaxCreditDollars > 0 ||
      form1116.isAttached ||
      form1116.usedSec904jDirectCreditBypass)
  ) {
    hasConflict = true;
    if (!pointers.includes('/form1116/baskets')) {
      pointers.push('/form1116/electDeductionInsteadOfCreditInd');
    }
  }

  if (!hasConflict) {
    return null;
  }

  return {
    code: 'ERR_FORM_1116_DEDUCTION_AND_CREDIT_CONFLICT',
    severity: 'ERROR',
    message:
      'Cannot simultaneously elect an itemized deduction for foreign taxes (IRC § 164(a)(3)) and claim a Foreign Tax Credit on Form 1116 / Schedule 3 Line 1 for the same tax year (IRC § 275(a)(4)).',
    pointers: [...new Set(pointers)],
    authorityRef: form1040Authority(
      ruleset.taxYear,
      'IRC §§ 275(a)(4), 901(a); Treas. Reg. § 1.901-1(c); Form 1116 Instructions',
      'Form 1116 / Schedule A Line 6'
    ),
  };
}

/**
 * Evaluates `INFO_FORM_1116_SEC904J_DIRECT_BYPASS` when passive payee-statement foreign taxes
 * qualify for the IRC § 904(j) direct credit bypass (`<= $300` Single/HOH/MFS, `<= $600` MFJ/QSS).
 */
export function checkForm1116Sec904jDirectBypass(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  form1116?: ComputedForm1116Tier3
): LintFinding | null {
  if (input.form1116?.electDeductionInsteadOfCreditInd === true) {
    return null;
  }

  const capEntry = ruleset.foreignTaxCredit.sec904jDirectCreditCapByStatus[input.header.filingStatus];
  let triggered = false;

  if (form1116 !== undefined) {
    triggered = form1116.usedSec904jDirectCreditBypass;
  } else {
    triggered = isSec904jEligibleFromInput(input, ruleset).eligible;
  }

  if (!triggered) {
    return null;
  }

  const payee = summarizePayeeForeignTaxes(input);
  const pointers: string[] = [...payee.allTaxPointers];
  if (input.form1116 !== undefined) {
    pointers.push('/form1116/electDirectCreditSec904jInd');
  }
  if (pointers.length === 0) {
    pointers.push('/form1116');
  }

  return {
    code: 'INFO_FORM_1116_SEC904J_DIRECT_BYPASS',
    severity: 'INFO',
    message: `Foreign taxes qualify for the IRC § 904(j) de minimis direct credit bypass (<= $${capEntry.value.toLocaleString('en-US')} for ${input.header.filingStatus}); credit flows directly to Schedule 3 Line 1 without attaching Form 1116.`,
    pointers,
    authorityRef: capEntry.authority,
  };
}

/**
 * Evaluates `INFO_FORM_1116_FORM2555_SCALEDOWN_APPLIED` when foreign taxes on excluded
 * Form 2555 foreign earned income are proportionally disallowed (`IRC § 911(d)(6)`).
 */
export function checkForm1116Form2555ScaleDownApplied(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  form1116?: ComputedForm1116Tier3,
  form2555?: ComputedForm2555Tier3
): LintFinding | null {
  if (input.form1116?.electDeductionInsteadOfCreditInd === true) {
    return null;
  }

  const pointers: string[] = [];
  let triggered = false;

  if (form1116 !== undefined) {
    triggered = form1116.baskets.some((b) => b.form2555DisallowedTaxesDollars > 0);
    if (triggered) {
      (input.form1116?.baskets ?? []).forEach((basket, bIdx) => {
        basket.items.forEach((item, iIdx) => {
          if (item.isForeignEarnedIncomeSubjectTo2555Ind && item.foreignTaxesPaidOrAccruedCents > 0) {
            pointers.push(`/form1116/baskets/${bIdx}/items/${iIdx}/isForeignEarnedIncomeSubjectTo2555Ind`);
          }
        });
      });
    }
  } else if (hasQualifyingForm2555Exclusion(input, ruleset, form2555)) {
    (input.form1116?.baskets ?? []).forEach((basket, bIdx) => {
      basket.items.forEach((item, iIdx) => {
        if (
          !item.isSanctionedSec901jCountryInd &&
          !isSanctionedCountryCode(item.foreignCountryCd) &&
          item.isForeignEarnedIncomeSubjectTo2555Ind &&
          item.foreignTaxesPaidOrAccruedCents > 0
        ) {
          triggered = true;
          pointers.push(`/form1116/baskets/${bIdx}/items/${iIdx}/isForeignEarnedIncomeSubjectTo2555Ind`);
        }
      });
    });
  }

  if (!triggered) {
    return null;
  }

  if (pointers.length === 0) {
    pointers.push('/form1116/baskets');
  }

  return {
    code: 'INFO_FORM_1116_FORM2555_SCALEDOWN_APPLIED',
    severity: 'INFO',
    message:
      'Form 1116 Line 12 proportional tax scale-down applied under IRC § 911(d)(6) to disallow foreign taxes attributable to Form 2555 excluded foreign earned income.',
    pointers,
    authorityRef: form1040Authority(
      ruleset.taxYear,
      'IRC § 911(d)(6); Form 1116 Instructions (Line 12 Reduction for Excluded Income)',
      'Form 1116 Line 12'
    ),
  };
}

/**
 * Evaluates `INFO_FORM_1116_CARRYOVER_GENERATED` when unused creditable foreign taxes
 * generate a 10-year FIFO carryforward out of the current tax year (`IRC § 904(c)`).
 */
export function checkForm1116CarryoverGenerated(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  form1116?: ComputedForm1116Tier3
): LintFinding | null {
  if (input.form1116?.electDeductionInsteadOfCreditInd === true) {
    return null;
  }

  if (form1116 !== undefined) {
    if (form1116.usedSec904jDirectCreditBypass || form1116.totalExcessCreditCarryforwardOutDollars <= 0) {
      return null;
    }
    const pointers: string[] = [];
    (input.form1116?.baskets ?? []).forEach((basket, bIdx) => {
      const match = form1116.baskets.find((b) => b.incomeCategoryCd === basket.incomeCategoryCd);
      if (match !== undefined && match.carryforwardOutDollars > 0) {
        pointers.push(`/form1116/baskets/${bIdx}`);
      }
    });
    if (pointers.length === 0) {
      pointers.push('/form1116/baskets');
    }

    return {
      code: 'INFO_FORM_1116_CARRYOVER_GENERATED',
      severity: 'INFO',
      message: `Unused creditable foreign taxes generated $${form1116.totalExcessCreditCarryforwardOutDollars.toLocaleString('en-US')} of Form 1116 Schedule B carryforward eligible for up to ${ruleset.foreignTaxCredit.carryforwardYears.value} years (IRC § 904(c)).`,
      pointers,
      authorityRef: ruleset.foreignTaxCredit.carryforwardYears.authority,
    };
  }

  // Fallback input-only estimator when precomputed form1116 output is not supplied.
  if (isSec904jEligibleFromInput(input, ruleset).eligible) {
    return null;
  }

  const baskets = input.form1116?.baskets ?? [];
  if (baskets.length === 0) {
    return null;
  }

  const { taxableIncomeDollars, regularTaxDollars } = estimateFallbackRegularTaxAndTi(
    input,
    ruleset
  );
  const cfYears = ruleset.foreignTaxCredit.carryforwardYears.value;
  let totalCarryforwardOut: WholeDollars = ZERO_DOLLARS;
  const pointers: string[] = [];

  baskets.forEach((basket, bIdx) => {
    let grossCents: Cents = ZERO_CENTS;
    let dedCents: Cents = ZERO_CENTS;
    let taxCents: Cents = ZERO_CENTS;
    for (const item of basket.items) {
      if (item.isSanctionedSec901jCountryInd || isSanctionedCountryCode(item.foreignCountryCd)) {
        continue;
      }
      grossCents = addCents(grossCents, item.grossForeignIncomeCents);
      dedCents = addCents(dedCents, item.definitelyRelatedDeductionsCents);
      taxCents = addCents(taxCents, item.foreignTaxesPaidOrAccruedCents);
    }

    const foreignTi = maxDollars(
      ZERO_DOLLARS,
      subDollars(roundCentsToDollars(grossCents), roundCentsToDollars(dedCents))
    );
    const creditableTax = roundCentsToDollars(taxCents);
    const limit =
      foreignTi > 0 && taxableIncomeDollars > 0 && regularTaxDollars > 0
        ? multiplyDollarsByRationalToDollars(
            regularTaxDollars,
            BigInt(minDollars(foreignTi, taxableIncomeDollars)),
            BigInt(taxableIncomeDollars)
          )
        : ZERO_DOLLARS;

    let eligiblePriorDollars: WholeDollars = ZERO_DOLLARS;
    for (const cf of basket.priorCarryforwards) {
      const age = input.taxYear - cf.originTaxYear;
      if (age >= 1 && age < cfYears) {
        eligiblePriorDollars = addDollars(
          eligiblePriorDollars,
          roundCentsToDollars(maxCents(ZERO_CENTS, cf.remainingCarryforwardCents))
        );
      }
    }

    const currentApplied = minDollars(creditableTax, limit);
    const carryback = roundCentsToDollars(basket.carrybackToPriorYearCents);
    const unusedCurrent = maxDollars(
      ZERO_DOLLARS,
      subDollars(subDollars(creditableTax, currentApplied), carryback)
    );
    const remLimit = subDollars(limit, currentApplied);
    const survivingPrior = maxDollars(ZERO_DOLLARS, subDollars(eligiblePriorDollars, remLimit));
    const outDollars = addDollars(unusedCurrent, survivingPrior);

    if (outDollars > 0) {
      totalCarryforwardOut = addDollars(totalCarryforwardOut, outDollars);
      pointers.push(`/form1116/baskets/${bIdx}`);
    }
  });

  if (totalCarryforwardOut <= 0) {
    return null;
  }

  return {
    code: 'INFO_FORM_1116_CARRYOVER_GENERATED',
    severity: 'INFO',
    message: `Unused creditable foreign taxes are estimated to generate $${totalCarryforwardOut.toLocaleString('en-US')} of Form 1116 Schedule B carryforward eligible for up to ${cfYears} years (IRC § 904(c)).`,
    pointers,
    authorityRef: ruleset.foreignTaxCredit.carryforwardYears.authority,
  };
}

/**
 * Evaluates all Wave 4 Tier 3 Form 1116 Foreign Tax Credit lint rules:
 * - `ERR_FORM_1116_SEC901J_SANCTIONED_COUNTRY`
 * - `ERR_FORM_1116_DEDUCTION_AND_CREDIT_CONFLICT`
 * - `INFO_FORM_1116_SEC904J_DIRECT_BYPASS`
 * - `INFO_FORM_1116_FORM2555_SCALEDOWN_APPLIED`
 * - `INFO_FORM_1116_CARRYOVER_GENERATED`
 */
export function evaluateTier3Ftc1116Lint(
  input: TaxIRReturnInput,
  computed?: Tier3Ftc1116LintComputedArg
): LintFinding[] {
  const { form1116, form2555, ruleset } = normalizeContext(input, computed);
  const candidates: Array<LintFinding | null> = [
    checkForm1116Sec901jSanctionedCountry(input, ruleset, form1116),
    checkForm1116DeductionAndCreditConflict(input, ruleset, form1116),
    checkForm1116Sec904jDirectBypass(input, ruleset, form1116),
    checkForm1116Form2555ScaleDownApplied(input, ruleset, form1116, form2555),
    checkForm1116CarryoverGenerated(input, ruleset, form1116),
  ];

  return candidates.filter((finding): finding is LintFinding => finding !== null);
}
