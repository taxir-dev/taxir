import type {
  Cents,
  ComputedForm1116BasketTier3,
  ComputedForm1116Tier3,
  ComputedForm2555Tier3,
  ComputedPass3DeductionsTier1,
  ComputedScheduleDTier1,
  Form1116BasketInput,
  Form1116CountryItem,
  Form1116IncomeCategory,
  RoundingMode,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  FORM1116_INCOME_CATEGORIES,
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  getRuleset,
  maxCents,
  maxDollars,
  minCents,
  minDollars,
  multiplyDollarsByRationalToDollars,
  roundCentsToDollars,
  roundRationalHalfUp,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';
import { computeRegularTax } from '../engine/tax-table.js';
import { computeTier2BaselineIncomeSnapshot } from './f8960.js';
import { computeQdcgtw } from './qdcgtw.js';
import { computeScheduleDTaxWorksheet } from './sch-d-worksheet.js';

/**
 * Countries currently flagged under IRC § 901(j) (no diplomatic relations, unrecognized
 * government, or designated state sponsor of terrorism). Used as a defense-in-depth
 * complement to the explicit item-level `isSanctionedSec901jCountryInd` flag.
 */
export const SEC_901J_SANCTIONED_COUNTRY_CODES = ['CU', 'IR', 'KP', 'SY'] as const;

const SEC_901J_COUNTRY_SET: ReadonlySet<string> = new Set(SEC_901J_SANCTIONED_COUNTRY_CODES);

/** Returns `true` when `countryCd` matches an IRC § 901(j) sanctioned country code. */
export function isSec901jSanctionedCountry(countryCd?: string): boolean {
  if (countryCd === undefined) {
    return false;
  }
  return SEC_901J_COUNTRY_SET.has(countryCd.toUpperCase());
}

/** Input parameters for `computeForm1116Tier3`. */
export interface Form1116Tier3Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly agiDollars?: WholeDollars;
  readonly taxableIncomeLine15Dollars?: WholeDollars;
  readonly regularTaxBeforeCreditsDollars?: WholeDollars;
  readonly seniorDeductionLine13aDollars?: WholeDollars;
  readonly pass3?: ComputedPass3DeductionsTier1;
  readonly scheduleD?: ComputedScheduleDTier1;
  readonly worldwideQualifiedDividendsDollars?: WholeDollars;
  readonly worldwideNetLtcgDollars?: WholeDollars;
  readonly form2555?: ComputedForm2555Tier3;
  readonly form2555ExcludedForeignEarnedIncomeDollars?: WholeDollars;
  readonly form2555TotalForeignEarnedIncomeDollars?: WholeDollars;
  readonly worldwideGrossIncomeDollars?: WholeDollars;
  readonly apportionableDeductionsLine3aDollars?: WholeDollars;
  readonly record?: AuditTraceRecorder;
}

interface PayeeStatementSynthesis {
  readonly items: readonly Form1116CountryItem[];
  readonly totalTaxesCents: Cents;
  readonly hasSanctionedCountry: boolean;
}

interface EstimatedForm2555Totals {
  readonly excludedDollars: WholeDollars;
  readonly totalForeignEarnedDollars: WholeDollars;
}

interface BasketTaxAndIncomeScratch {
  readonly basket: Form1116BasketInput;
  readonly nonSanctionedItems: readonly Form1116CountryItem[];
  readonly sanctionedItems: readonly Form1116CountryItem[];
  readonly nonSanctionedGrossCents: Cents;
  readonly nonSanctionedQdLtcgCents: Cents;
  readonly rawGrossDollars: WholeDollars;
  readonly rawQdLtcgDollars: WholeDollars;
  readonly rawOrdinaryDollars: WholeDollars;
}

function buildEmptyForm1116Result(
  deductionInsteadOfCreditApplied: boolean
): ComputedForm1116Tier3 {
  return Object.freeze({
    isAttached: false,
    usedSec904jDirectCreditBypass: false,
    deductionInsteadOfCreditApplied,
    schedule3Line1ForeignTaxCreditDollars: ZERO_DOLLARS,
    totalCreditableForeignTaxDollars: ZERO_DOLLARS,
    totalExcessCreditCarryforwardOutDollars: ZERO_DOLLARS,
    seniorDeductionLine18AddBackDollars: ZERO_DOLLARS,
    baskets: Object.freeze([]),
  });
}

function synthesizePayeeStatementItems(input: TaxIRReturnInput): PayeeStatementSynthesis {
  const items: Form1116CountryItem[] = [];
  let totalTaxesCents: Cents = ZERO_CENTS;
  let hasSanctionedCountry = false;

  for (const slip of input.income.interest1099) {
    if (slip.box6ForeignTaxPaidCents <= 0) {
      continue;
    }
    const grossIncomeCents = addCents(
      slip.box1InterestIncomeCents,
      slip.box3UsSavingsBondsTreasuryCents
    );
    const countryCd = (slip.foreignCountryCd ?? 'OC').toUpperCase();
    const sanctioned = isSec901jSanctionedCountry(countryCd);
    if (sanctioned) {
      hasSanctionedCountry = true;
    }
    totalTaxesCents = addCents(totalTaxesCents, slip.box6ForeignTaxPaidCents);
    items.push({
      foreignCountryCd: countryCd,
      grossForeignIncomeCents: grossIncomeCents,
      grossForeignQualifiedDividendsAndLtcgCents: ZERO_CENTS,
      definitelyRelatedDeductionsCents: ZERO_CENTS,
      foreignTaxesPaidOrAccruedCents: slip.box6ForeignTaxPaidCents,
      isForeignEarnedIncomeSubjectTo2555Ind: false,
      isSanctionedSec901jCountryInd: sanctioned,
    });
  }

  for (const slip of input.income.dividends1099) {
    if (slip.box7ForeignTaxPaidCents <= 0) {
      continue;
    }
    const grossIncomeCents = addCents(
      slip.box1aOrdinaryDividendsCents,
      slip.box2aTotalCapitalGainDistributionsCents
    );
    const qdAndLtcgCents = minCents(
      grossIncomeCents,
      addCents(slip.box1bQualifiedDividendsCents, slip.box2aTotalCapitalGainDistributionsCents)
    );
    const countryCd = (slip.foreignCountryCd ?? 'OC').toUpperCase();
    const sanctioned = isSec901jSanctionedCountry(countryCd);
    if (sanctioned) {
      hasSanctionedCountry = true;
    }
    totalTaxesCents = addCents(totalTaxesCents, slip.box7ForeignTaxPaidCents);
    items.push({
      foreignCountryCd: countryCd,
      grossForeignIncomeCents: grossIncomeCents,
      grossForeignQualifiedDividendsAndLtcgCents: qdAndLtcgCents,
      definitelyRelatedDeductionsCents: ZERO_CENTS,
      foreignTaxesPaidOrAccruedCents: slip.box7ForeignTaxPaidCents,
      isForeignEarnedIncomeSubjectTo2555Ind: false,
      isSanctionedSec901jCountryInd: sanctioned,
    });
  }

  return { items, totalTaxesCents, hasSanctionedCountry };
}

function estimateForm2555Totals(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): EstimatedForm2555Totals {
  const filings = input.form2555 ?? [];
  if (filings.length === 0) {
    return {
      excludedDollars: ZERO_DOLLARS,
      totalForeignEarnedDollars: ZERO_DOLLARS,
    };
  }

  const feieRules = ruleset.foreignEarnedIncome;
  const daysInYear = BigInt(feieRules.daysInTaxYear.value);
  const maxExclusion = feieRules.maxExclusionDollars.value;
  const housingBaseAnnual = feieRules.housingBaseAnnualDollars.value;
  const pptMinDays = feieRules.pptRequiredForeignDays.value;

  let excludedTotalDollars = ZERO_DOLLARS;
  let earnedTotalDollars = ZERO_DOLLARS;

  for (const filing of filings) {
    const filingForeignEarnedDollars = roundCentsToDollars(
      addCents(filing.foreignEmployerWagesCents, filing.foreignSelfEmploymentIncomeCents)
    );
    earnedTotalDollars = addDollars(earnedTotalDollars, filingForeignEarnedDollars);

    if (filing.employerTypeCd === 'US_GOVT' || filing.revokedPriorFeieWithin5YearsInd) {
      continue;
    }
    if (
      filing.qualificationTest === 'PHYSICAL_PRESENCE' &&
      filing.qualifyingDaysInTaxYear < pptMinDays
    ) {
      continue;
    }
    if (filing.qualifyingDaysInTaxYear <= 0) {
      continue;
    }

    const qDaysNum = Math.min(filing.qualifyingDaysInTaxYear, feieRules.daysInTaxYear.value);
    const qDays = BigInt(qDaysNum);
    const proratedMaxExcl = multiplyDollarsByRationalToDollars(maxExclusion, qDays, daysInYear);

    let housingExclusionDollars = ZERO_DOLLARS;
    if (filing.claimsHousingExclusionOrDeductionInd && filing.qualifiedHousingExpensesCents > 0) {
      const annualHousingLimit =
        filing.customAnnualHousingLimitDollars ??
        feieRules.housingLimitByLocalityDollars[filing.housingLocalityCd].value;
      const proratedHousingBase = multiplyDollarsByRationalToDollars(
        housingBaseAnnual,
        qDays,
        daysInYear
      );
      const proratedHousingLimit = multiplyDollarsByRationalToDollars(
        annualHousingLimit,
        qDays,
        daysInYear
      );
      const qualifiedHousingDollars = roundCentsToDollars(filing.qualifiedHousingExpensesCents);
      const eligibleHousing = maxDollars(
        ZERO_DOLLARS,
        subDollars(minDollars(qualifiedHousingDollars, proratedHousingLimit), proratedHousingBase)
      );
      const employerProvidedHousingDollars = roundCentsToDollars(filing.employerProvidedHousingCents);
      housingExclusionDollars = minDollars(
        eligibleHousing,
        minDollars(filingForeignEarnedDollars, employerProvidedHousingDollars)
      );
    }

    const remainingEarnedForFeie = maxDollars(
      ZERO_DOLLARS,
      subDollars(filingForeignEarnedDollars, housingExclusionDollars)
    );
    const feieDollars = minDollars(remainingEarnedForFeie, proratedMaxExcl);
    const grossExcludedDollars = addDollars(feieDollars, housingExclusionDollars);

    let disallowedDeductionsDollars = ZERO_DOLLARS;
    const allocableDeductionsDollars = roundCentsToDollars(filing.allocableDeductionsCents);
    if (
      allocableDeductionsDollars > 0 &&
      grossExcludedDollars > 0 &&
      filingForeignEarnedDollars > 0
    ) {
      disallowedDeductionsDollars = minDollars(
        allocableDeductionsDollars,
        multiplyDollarsByRationalToDollars(
          allocableDeductionsDollars,
          BigInt(grossExcludedDollars),
          BigInt(filingForeignEarnedDollars)
        )
      );
    }

    const netExcludedDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(grossExcludedDollars, disallowedDeductionsDollars)
    );
    excludedTotalDollars = addDollars(excludedTotalDollars, netExcludedDollars);
  }

  return {
    excludedDollars: excludedTotalDollars,
    totalForeignEarnedDollars: earnedTotalDollars,
  };
}

function basketCategoryOrderIndex(category: Form1116IncomeCategory): number {
  return FORM1116_INCOME_CATEGORIES.indexOf(category);
}

/**
 * Computes Tier 3 Multi-Basket Form 1116 Foreign Tax Credit (`IRC §§ 901, 904`):
 * - Isolated `GENERAL`, `PASSIVE`, and `FOREIGN_BRANCH` baskets; carryovers never cross baskets
 * - Auto-synthesizes payee-statement `PASSIVE` foreign taxes from `1099-INT Box 6` and
 *   `1099-DIV Box 7` when no explicit `PASSIVE` basket is provided (avoids double counting)
 * - Supports `IRC § 904(j)` de minimis direct credit bypass (`<= $300` Single/HOH/MFS or
 *   `<= $600` MFJ/QSS on Schedule 3 Line 1) when eligible
 * - Enforces Form 2555 Line 12 proportional tax scale-down (`IRC § 911(d)(6)`) in exact `BigInt`
 * - Disallows `IRC § 901(j)` sanctioned-country taxes and excludes their income from limits
 * - Line 18 worldwide taxable income denominator adds back Schedule 1-A Part V Senior Deduction
 *   and applies QDCGTW / Schedule D rate-differential adjustment when non-exempt
 * - Limits FTC strictly against U.S. regular tax BEFORE Form 8960 NIIT and Form 8959 Additional
 *   Medicare Tax, tracking remaining regular-tax headroom sequentially across baskets
 * - Tracks 1-year carryback subtraction, 10-year FIFO carryover consumption, expiration of
 *   `> 10`-year carryovers (and unconsumed 10th-year carryovers), and new carryforward generation
 * - Handles `electDeductionInsteadOfCreditInd` cleanly (`$0` FTC when deduction elected)
 */
export function computeForm1116Tier3(
  params: Form1116Tier3Params,
  record?: AuditTraceRecorder
): ComputedForm1116Tier3 {
  const { input } = params;
  const activeRecord = record ?? params.record;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const { filingStatus } = input.header;
  const ftcRules = ruleset.foreignTaxCredit;
  const ftcAuth = ftcRules.sec904jDirectCreditCapByStatus[filingStatus].authority;

  // 1. Deduction election instead of credit yields $0 FTC cleanly.
  if (input.form1116?.electDeductionInsteadOfCreditInd === true) {
    return buildEmptyForm1116Result(true);
  }

  // 2. Auto-synthesize payee-statement PASSIVE basket if absent; avoid double counting.
  const payeeSynthesis = synthesizePayeeStatementItems(input);
  const explicitBaskets = input.form1116?.baskets ?? [];
  const hasExplicitPassive = explicitBaskets.some((b) => b.incomeCategoryCd === 'PASSIVE');

  const unsortableBaskets: Form1116BasketInput[] = [...explicitBaskets];
  if (!hasExplicitPassive && payeeSynthesis.items.length > 0) {
    unsortableBaskets.push({
      incomeCategoryCd: 'PASSIVE',
      paidOrAccruedInd: 'PAID',
      items: [...payeeSynthesis.items],
      priorCarryforwards: [],
      carrybackToPriorYearCents: ZERO_CENTS,
    });
  }

  const effectiveBaskets = unsortableBaskets.sort(
    (a, b) =>
      basketCategoryOrderIndex(a.incomeCategoryCd) - basketCategoryOrderIndex(b.incomeCategoryCd)
  );

  if (effectiveBaskets.length === 0) {
    return buildEmptyForm1116Result(false);
  }

  // 3. Standalone baseline snapshot & regular tax fallback (never includes NIIT / 8959 / SE tax).
  const hasIncomeSlips =
    input.income.w2.length > 0 ||
    input.income.interest1099.length > 0 ||
    input.income.dividends1099.length > 0 ||
    input.income.retirement1099R.length > 0 ||
    input.income.scheduleC.length > 0 ||
    input.income.scheduleERentals.length > 0 ||
    (input.income.capitalAssets?.lots.length ?? 0) > 0 ||
    (input.income.esppDispositions?.length ?? 0) > 0;

  const isSyntheticMinimalOverride =
    !hasIncomeSlips &&
    params.taxableIncomeLine15Dollars !== undefined &&
    params.pass3 === undefined &&
    params.agiDollars === undefined &&
    params.worldwideGrossIncomeDollars === undefined;

  const needsSnapshot =
    !isSyntheticMinimalOverride &&
    (params.taxableIncomeLine15Dollars === undefined ||
      params.regularTaxBeforeCreditsDollars === undefined ||
      (params.seniorDeductionLine13aDollars === undefined && params.pass3 === undefined) ||
      params.apportionableDeductionsLine3aDollars === undefined ||
      params.worldwideGrossIncomeDollars === undefined ||
      params.worldwideQualifiedDividendsDollars === undefined ||
      (params.worldwideNetLtcgDollars === undefined && params.scheduleD === undefined));

  const snapshot = needsSnapshot
    ? computeTier2BaselineIncomeSnapshot(input, ruleset, roundingMode)
    : undefined;

  const resolvedPass3 = params.pass3 ?? snapshot?.pass3;
  const resolvedSchD = params.scheduleD ?? snapshot?.scheduleD;

  const taxableIncomeLine15Dollars =
    params.taxableIncomeLine15Dollars ??
    maxDollars(
      ZERO_DOLLARS,
      subDollars(
        params.agiDollars ?? snapshot?.agiDollars ?? ZERO_DOLLARS,
        resolvedPass3?.line14TotalDeductionsDollars ?? ZERO_DOLLARS
      )
    );

  const seniorDeductionLine18AddBackDollars = maxDollars(
    ZERO_DOLLARS,
    params.seniorDeductionLine13aDollars ?? resolvedPass3?.line13aSchedule1APartVDollars ?? ZERO_DOLLARS
  );

  const rawWorldwideQdDollars =
    params.worldwideQualifiedDividendsDollars ??
    snapshot?.line3aQualifiedDividendsDollars ??
    aggregateCentsForLine(
      input.income.dividends1099.map((slip) => slip.box1bQualifiedDividendsCents),
      roundingMode
    ).outputDollars;

  const rawWorldwideNetLtcgDollars =
    params.worldwideNetLtcgDollars ??
    (resolvedSchD !== undefined && resolvedSchD.isAttached
      ? minDollars(
          maxDollars(ZERO_DOLLARS, resolvedSchD.netLongTermGainOrLossDollars),
          maxDollars(ZERO_DOLLARS, resolvedSchD.combinedNetGainOrLossDollars)
        )
      : maxDollars(
          ZERO_DOLLARS,
          snapshot?.line7aDivOnlyDistributionsDollars ??
            aggregateCentsForLine(
              input.income.dividends1099.map((slip) => slip.box2aTotalCapitalGainDistributionsCents),
              roundingMode
            ).outputDollars
        ));

  const usesSchDWorksheet =
    resolvedSchD !== undefined &&
    resolvedSchD.isAttached &&
    resolvedSchD.requiresScheduleDTaxWorksheet;

  const schDWs = usesSchDWorksheet
    ? computeScheduleDTaxWorksheet({
        taxableIncomeDollars: taxableIncomeLine15Dollars,
        qualifiedDividendsDollars: rawWorldwideQdDollars,
        scheduleDLine15Dollars: resolvedSchD.netLongTermGainOrLossDollars,
        scheduleDLine16Dollars: resolvedSchD.combinedNetGainOrLossDollars,
        scheduleDLine18Dollars: resolvedSchD.collectibles28PctGainDollars,
        scheduleDLine19Dollars: resolvedSchD.unrecapturedSec1250GainDollars,
        filingStatus,
        ruleset,
      })
    : undefined;

  const initialQdcgtw =
    schDWs === undefined && (rawWorldwideQdDollars > 0 || rawWorldwideNetLtcgDollars > 0)
      ? computeQdcgtw({
          taxableIncomeDollars: taxableIncomeLine15Dollars,
          qualifiedDividendsDollars: rawWorldwideQdDollars,
          capitalGainDistributionsDollars: rawWorldwideNetLtcgDollars,
          filingStatus,
          ruleset,
        })
      : undefined;

  const regularTaxBeforeCreditsDollars = maxDollars(
    ZERO_DOLLARS,
    params.regularTaxBeforeCreditsDollars ??
      (schDWs !== undefined
        ? schDWs.line47FinalTaxDollars
        : initialQdcgtw !== undefined
          ? initialQdcgtw.line25FinalTaxDollars
          : computeRegularTax(taxableIncomeLine15Dollars, filingStatus, ruleset).taxDollars)
  );

  // 4. IRC § 904(j) de minimis direct credit bypass check.
  const electDirect904j = input.form1116?.electDirectCreditSec904jInd ?? true;
  const sec904jCapDollars = ftcRules.sec904jDirectCreditCapByStatus[filingStatus].value;

  if (
    electDirect904j &&
    effectiveBaskets.length === 1 &&
    effectiveBaskets[0]!.incomeCategoryCd === 'PASSIVE'
  ) {
    const passiveBasket = effectiveBaskets[0]!;
    const hasCarryoverOrCarryback =
      passiveBasket.priorCarryforwards.length > 0 || passiveBasket.carrybackToPriorYearCents > 0;
    const hasSanctionedInBasket = passiveBasket.items.some(
      (item) =>
        item.isSanctionedSec901jCountryInd || isSec901jSanctionedCountry(item.foreignCountryCd)
    );
    const has2555InBasket = passiveBasket.items.some(
      (item) => item.isForeignEarnedIncomeSubjectTo2555Ind
    );
    const passiveBasketRawTaxesAgg = aggregateCentsForLine(
      passiveBasket.items.map((item) => item.foreignTaxesPaidOrAccruedCents),
      roundingMode
    );
    const passiveBasketRawTaxesCents = passiveBasketRawTaxesAgg.rawValueCents;
    const passiveBasketRawTaxesDollars = passiveBasketRawTaxesAgg.outputDollars;

    const allOnPayeeStatements =
      !payeeSynthesis.hasSanctionedCountry &&
      payeeSynthesis.totalTaxesCents > 0 &&
      passiveBasketRawTaxesCents <= payeeSynthesis.totalTaxesCents;

    if (
      !hasCarryoverOrCarryback &&
      !hasSanctionedInBasket &&
      !has2555InBasket &&
      allOnPayeeStatements &&
      passiveBasketRawTaxesDollars > 0 &&
      passiveBasketRawTaxesDollars <= sec904jCapDollars
    ) {
      const creditDollars = minDollars(passiveBasketRawTaxesDollars, regularTaxBeforeCreditsDollars);
      if (activeRecord !== undefined) {
        activeRecord(
          createDollarLineTrace({
            lineId: 'sch3.line1',
            outputDollars: creditDollars,
            inputs: [
              'income.interest1099[*].box6ForeignTaxPaidCents',
              'income.dividends1099[*].box7ForeignTaxPaidCents',
              'f1040.line16',
            ],
            formulaId: 'irc_904j_direct_credit_bypass',
            authorityRef: withAuthorityLine(ftcAuth, 'Schedule 3 Line 1'),
          })
        );
      }

      return Object.freeze({
        isAttached: false,
        usedSec904jDirectCreditBypass: true,
        deductionInsteadOfCreditApplied: false,
        schedule3Line1ForeignTaxCreditDollars: creditDollars,
        totalCreditableForeignTaxDollars: passiveBasketRawTaxesDollars,
        totalExcessCreditCarryforwardOutDollars: ZERO_DOLLARS,
        seniorDeductionLine18AddBackDollars: ZERO_DOLLARS,
        baskets: Object.freeze([]),
      });
    }
  }

  // 5. Prepare per-basket non-sanctioned income scratches & Form 2555 totals.
  const scratches: BasketTaxAndIncomeScratch[] = [];
  let totalNonSanctionedForeignGrossCents: Cents = ZERO_CENTS;
  let totalForeignQdLtcgCents: Cents = ZERO_CENTS;
  let nonExcludedSubject2555GrossCents: Cents = ZERO_CENTS;

  for (const basket of effectiveBaskets) {
    const nonSanctionedItems: Form1116CountryItem[] = [];
    const sanctionedItems: Form1116CountryItem[] = [];
    let nonSanctionedGrossCents: Cents = ZERO_CENTS;
    let nonSanctionedQdLtcgCents: Cents = ZERO_CENTS;

    for (const item of basket.items) {
      const isSanctioned =
        item.isSanctionedSec901jCountryInd || isSec901jSanctionedCountry(item.foreignCountryCd);
      if (isSanctioned) {
        sanctionedItems.push(item);
        continue;
      }
      nonSanctionedItems.push(item);
      nonSanctionedGrossCents = addCents(nonSanctionedGrossCents, item.grossForeignIncomeCents);
      const itemQdLtcg = minCents(
        item.grossForeignQualifiedDividendsAndLtcgCents,
        item.grossForeignIncomeCents
      );
      nonSanctionedQdLtcgCents = addCents(nonSanctionedQdLtcgCents, itemQdLtcg);
      if (item.isForeignEarnedIncomeSubjectTo2555Ind) {
        nonExcludedSubject2555GrossCents = addCents(
          nonExcludedSubject2555GrossCents,
          item.grossForeignIncomeCents
        );
      }
    }

    totalNonSanctionedForeignGrossCents = addCents(
      totalNonSanctionedForeignGrossCents,
      nonSanctionedGrossCents
    );
    totalForeignQdLtcgCents = addCents(totalForeignQdLtcgCents, nonSanctionedQdLtcgCents);

    const rawGrossDollars = roundCentsToDollars(nonSanctionedGrossCents);
    const rawQdLtcgDollars = minDollars(
      rawGrossDollars,
      roundCentsToDollars(nonSanctionedQdLtcgCents)
    );
    const rawOrdinaryDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(rawGrossDollars, rawQdLtcgDollars)
    );

    scratches.push({
      basket,
      nonSanctionedItems,
      sanctionedItems,
      nonSanctionedGrossCents,
      nonSanctionedQdLtcgCents,
      rawGrossDollars,
      rawQdLtcgDollars,
      rawOrdinaryDollars,
    });
  }

  const totalNonSanctionedForeignGrossDollars = roundCentsToDollars(
    totalNonSanctionedForeignGrossCents
  );
  const totalForeignQdLtcgDollars = roundCentsToDollars(totalForeignQdLtcgCents);
  const nonExcludedSubject2555GrossDollars = roundCentsToDollars(nonExcludedSubject2555GrossCents);

  const needsEstimated2555 =
    (input.form2555?.length ?? 0) > 0 &&
    ((params.form2555 === undefined &&
      params.form2555ExcludedForeignEarnedIncomeDollars === undefined) ||
      params.form2555TotalForeignEarnedIncomeDollars === undefined);

  const estimated2555 = needsEstimated2555
    ? estimateForm2555Totals(input, ruleset)
    : { excludedDollars: ZERO_DOLLARS, totalForeignEarnedDollars: ZERO_DOLLARS };

  const excluded2555Dollars = maxDollars(
    ZERO_DOLLARS,
    params.form2555ExcludedForeignEarnedIncomeDollars ??
      params.form2555?.totalNetExcludedForMagiAndFeitwDollars ??
      ((input.form2555?.length ?? 0) > 0
        ? estimated2555.excludedDollars
        : roundCentsToDollars(input.niit?.form2555ExcludedForeignIncomeCents ?? ZERO_CENTS))
  );

  const totalForeignEarned2555Dollars = maxDollars(
    ZERO_DOLLARS,
    params.form2555TotalForeignEarnedIncomeDollars ??
      (estimated2555.totalForeignEarnedDollars > 0
        ? estimated2555.totalForeignEarnedDollars
        : addDollars(nonExcludedSubject2555GrossDollars, excluded2555Dollars))
  );

  // 6. QDCGTW / Schedule D rate-differential adjustment (Line 1a & Line 18).
  const noWorldwidePrefProvided =
    rawWorldwideQdDollars === 0 &&
    rawWorldwideNetLtcgDollars === 0 &&
    totalForeignQdLtcgDollars > 0 &&
    params.worldwideQualifiedDividendsDollars === undefined &&
    params.worldwideNetLtcgDollars === undefined &&
    params.scheduleD === undefined &&
    input.income.capitalAssets === undefined &&
    (input.income.esppDispositions?.length ?? 0) === 0 &&
    input.income.dividends1099.length === 0;

  const qdcgtwForRateDiff =
    schDWs !== undefined
      ? undefined
      : noWorldwidePrefProvided
        ? computeQdcgtw({
            taxableIncomeDollars: taxableIncomeLine15Dollars,
            qualifiedDividendsDollars: totalForeignQdLtcgDollars,
            capitalGainDistributionsDollars: ZERO_DOLLARS,
            filingStatus,
            ruleset,
          })
        : initialQdcgtw;

  let taxedAt0: WholeDollars = ZERO_DOLLARS;
  let taxedAt15: WholeDollars = ZERO_DOLLARS;
  let taxedAt20: WholeDollars = ZERO_DOLLARS;
  let taxedAt25: WholeDollars = ZERO_DOLLARS;
  let taxedAt28: WholeDollars = ZERO_DOLLARS;
  let totalWorldwidePreferential: WholeDollars = ZERO_DOLLARS;

  if (schDWs !== undefined) {
    taxedAt0 = schDWs.line22TaxedAt0Pct;
    taxedAt15 = schDWs.line30TaxedAt15Pct;
    taxedAt20 = schDWs.line33TaxedAt20Pct;
    taxedAt25 = schDWs.line39TaxedAt25PctSec1250;
    taxedAt28 = schDWs.line42TaxedAt28PctCollectibles;
    totalWorldwidePreferential = addDollars(taxedAt0, taxedAt15, taxedAt20, taxedAt25, taxedAt28);
  } else if (qdcgtwForRateDiff !== undefined) {
    taxedAt0 = qdcgtwForRateDiff.line9TaxedAt0Pct;
    taxedAt15 = qdcgtwForRateDiff.line17TaxedAt15Pct;
    taxedAt20 = qdcgtwForRateDiff.line20TaxedAt20Pct;
    totalWorldwidePreferential = addDollars(taxedAt0, taxedAt15, taxedAt20);
  }

  const exemptCapDollars = ftcRules.qdcgtwAdjustmentExemptForeignGainCapDollars.value;
  const requiresRateDifferentialAdjustment =
    totalWorldwidePreferential > 0 &&
    (totalForeignQdLtcgDollars > exemptCapDollars ||
      taxedAt20 > 0 ||
      taxedAt25 > 0 ||
      taxedAt28 > 0);

  const topBps = BigInt(ftcRules.topOrdinaryRateBps.value);
  const rate15Bps = 1_500n;
  const rate20Bps = 2_000n;
  const rate25Bps = BigInt(ruleset.capitalGains.unrecapturedSec1250RateBps.value);
  const rate28Bps = BigInt(ruleset.capitalGains.collectibles28PctRateBps.value);

  const line18BaseDollars = addDollars(
    taxableIncomeLine15Dollars,
    seniorDeductionLine18AddBackDollars
  );

  let line18RateDiffReductionDollars: WholeDollars = ZERO_DOLLARS;
  if (requiresRateDifferentialAdjustment) {
    const reductionNumerator =
      BigInt(taxedAt0) * topBps +
      BigInt(taxedAt15) * (topBps - rate15Bps) +
      BigInt(taxedAt20) * (topBps - rate20Bps) +
      BigInt(taxedAt25) * (topBps - rate25Bps) +
      BigInt(taxedAt28) * (topBps - rate28Bps);
    line18RateDiffReductionDollars = wholeDollarsFromBigInt(
      roundRationalHalfUp(reductionNumerator, topBps)
    );
  }

  const worldwideDenominatorLine18Dollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(line18BaseDollars, line18RateDiffReductionDollars)
  );

  // Remaining worldwide preferential buckets allocated across baskets (highest rate first).
  let rem28: WholeDollars = taxedAt28;
  let rem25: WholeDollars = taxedAt25;
  let rem20: WholeDollars = taxedAt20;
  let rem15: WholeDollars = taxedAt15;
  let rem0: WholeDollars = taxedAt0;

  // 7. Apportionable deductions (Line 3a) and worldwide gross income (Line 3e).
  const apportionableLine3aDollars: WholeDollars =
    params.apportionableDeductionsLine3aDollars !== undefined
      ? maxDollars(ZERO_DOLLARS, params.apportionableDeductionsLine3aDollars)
      : isSyntheticMinimalOverride
        ? ZERO_DOLLARS
        : resolvedPass3 !== undefined
          ? resolvedPass3.selectedMethod === 'STANDARD'
            ? addDollars(
                resolvedPass3.line12eDeductionDollars,
                resolvedPass3.line12fNonItemizerCharitableDollars
              )
            : resolvedPass3.line12eDeductionDollars
          : ZERO_DOLLARS;

  let baseWorldwideGrossDollars: WholeDollars;
  if (params.worldwideGrossIncomeDollars !== undefined) {
    baseWorldwideGrossDollars = maxDollars(ZERO_DOLLARS, params.worldwideGrossIncomeDollars);
  } else if (snapshot !== undefined) {
    const grossFromSnapshot = addDollars(
      snapshot.line1zTotalWagesDollars,
      snapshot.line2bTaxableInterestDollars,
      snapshot.line3bOrdinaryDividendsDollars,
      snapshot.form1099R.line4bTaxableIraDistributionsDollars,
      snapshot.form1099R.line5bTaxablePensionsAnnuitiesDollars,
      maxDollars(ZERO_DOLLARS, snapshot.line7aCapitalGainOrLossDollars),
      maxDollars(ZERO_DOLLARS, snapshot.scheduleC.totalNetProfitOrLossDollars),
      maxDollars(ZERO_DOLLARS, snapshot.netScheduleELine5Dollars),
      snapshot.form8889.taxableDistributionsDollars
    );
    baseWorldwideGrossDollars = addDollars(grossFromSnapshot, excluded2555Dollars);
  } else if (params.agiDollars !== undefined) {
    baseWorldwideGrossDollars = addDollars(
      maxDollars(ZERO_DOLLARS, params.agiDollars),
      excluded2555Dollars
    );
  } else {
    baseWorldwideGrossDollars = ZERO_DOLLARS;
  }

  const worldwideGrossLine3eDollars = maxDollars(
    baseWorldwideGrossDollars,
    addDollars(totalNonSanctionedForeignGrossDollars, excluded2555Dollars)
  );

  // 8. Per-basket Form 1116 computation with sequential regular-tax headroom tracking.
  const cfYears = ftcRules.carryforwardYears.value;
  let remainingRegularTaxHeadroomDollars: WholeDollars = maxDollars(
    ZERO_DOLLARS,
    regularTaxBeforeCreditsDollars
  );

  const computedBaskets: ComputedForm1116BasketTier3[] = [];
  let schedule3Line1ForeignTaxCreditDollars: WholeDollars = ZERO_DOLLARS;
  let totalCreditableForeignTaxDollars: WholeDollars = ZERO_DOLLARS;
  let totalExcessCreditCarryforwardOutDollars: WholeDollars = ZERO_DOLLARS;

  for (const scratch of scratches) {
    const { basket, nonSanctionedItems, sanctionedItems } = scratch;
    const catLower = basket.incomeCategoryCd.toLowerCase();

    // Line 1a gross foreign income (with QDCGTW rate-differential adjustment when non-exempt).
    let grossForeignIncomeDollars = scratch.rawGrossDollars;
    if (requiresRateDifferentialAdjustment && scratch.rawQdLtcgDollars > 0) {
      let unallocated = scratch.rawQdLtcgDollars;

      const slice28 = minDollars(unallocated, rem28);
      rem28 = subDollars(rem28, slice28);
      unallocated = subDollars(unallocated, slice28);

      const slice25 = minDollars(unallocated, rem25);
      rem25 = subDollars(rem25, slice25);
      unallocated = subDollars(unallocated, slice25);

      const slice20 = minDollars(unallocated, rem20);
      rem20 = subDollars(rem20, slice20);
      unallocated = subDollars(unallocated, slice20);

      const slice15 = minDollars(unallocated, rem15);
      rem15 = subDollars(rem15, slice15);
      unallocated = subDollars(unallocated, slice15);

      const slice0 = minDollars(unallocated, rem0);
      rem0 = subDollars(rem0, slice0);
      unallocated = subDollars(unallocated, slice0);

      // Any residual above worldwide preferential tiers is treated as ordinary.
      const residualOrdinary = unallocated;

      const adjustedPrefNumerator =
        BigInt(slice28) * rate28Bps +
        BigInt(slice25) * rate25Bps +
        BigInt(slice20) * rate20Bps +
        BigInt(slice15) * rate15Bps;
      const adjustedPrefDollars = wholeDollarsFromBigInt(
        roundRationalHalfUp(adjustedPrefNumerator, topBps)
      );

      grossForeignIncomeDollars = addDollars(
        scratch.rawOrdinaryDollars,
        residualOrdinary,
        adjustedPrefDollars
      );
    }

    // Line 2 definitely related deductions (non-sanctioned items only).
    const definitelyRelatedDollars = aggregateCentsForLine(
      nonSanctionedItems.map((item) => item.definitelyRelatedDeductionsCents),
      roundingMode
    ).outputDollars;

    // Line 3g ratably apportioned deductions (Lines 3a–3e include Form 2555 excluded income).
    let apportionedLine3gDollars: WholeDollars = ZERO_DOLLARS;
    if (
      apportionableLine3aDollars > 0 &&
      worldwideGrossLine3eDollars > 0 &&
      grossForeignIncomeDollars > 0
    ) {
      const basketHas2555 = nonSanctionedItems.some(
        (item) => item.isForeignEarnedIncomeSubjectTo2555Ind
      );
      const line3d = basketHas2555
        ? addDollars(grossForeignIncomeDollars, excluded2555Dollars)
        : grossForeignIncomeDollars;
      const line3e = maxDollars(worldwideGrossLine3eDollars, line3d);
      apportionedLine3gDollars = multiplyDollarsByRationalToDollars(
        apportionableLine3aDollars,
        BigInt(line3d),
        BigInt(line3e)
      );
    }

    const allocableDeductionsDollars = addDollars(
      definitelyRelatedDollars,
      apportionedLine3gDollars
    );
    const foreignTaxableIncomeDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(grossForeignIncomeDollars, allocableDeductionsDollars)
    );

    // Part II foreign taxes, § 901(j) disallowance, and Form 2555 Line 12 scale-down.
    const rawForeignTaxesPaidDollars = aggregateCentsForLine(
      basket.items.map((item) => item.foreignTaxesPaidOrAccruedCents),
      roundingMode
    ).outputDollars;

    const sanctionedRawTaxesDollars = aggregateCentsForLine(
      sanctionedItems.map((item) => item.foreignTaxesPaidOrAccruedCents),
      roundingMode
    ).outputDollars;
    const sec901jSanctionedDisallowedTaxesDollars = minDollars(
      rawForeignTaxesPaidDollars,
      sanctionedRawTaxesDollars
    );
    const after901jDollars = subDollars(
      rawForeignTaxesPaidDollars,
      sec901jSanctionedDisallowedTaxesDollars
    );

    const subject2555RawTaxesDollars = aggregateCentsForLine(
      nonSanctionedItems
        .filter((item) => item.isForeignEarnedIncomeSubjectTo2555Ind)
        .map((item) => item.foreignTaxesPaidOrAccruedCents),
      roundingMode
    ).outputDollars;
    const subject2555TaxesDollars = minDollars(after901jDollars, subject2555RawTaxesDollars);

    let form2555DisallowedTaxesDollars: WholeDollars = ZERO_DOLLARS;
    if (
      subject2555TaxesDollars > 0 &&
      excluded2555Dollars > 0 &&
      totalForeignEarned2555Dollars > 0
    ) {
      const cappedExcluded = minDollars(excluded2555Dollars, totalForeignEarned2555Dollars);
      form2555DisallowedTaxesDollars = minDollars(
        subject2555TaxesDollars,
        multiplyDollarsByRationalToDollars(
          subject2555TaxesDollars,
          BigInt(cappedExcluded),
          BigInt(totalForeignEarned2555Dollars)
        )
      );
    }

    const creditableCurrentTaxesDollars = subDollars(
      after901jDollars,
      form2555DisallowedTaxesDollars
    );

    // Line 21 FTC limitation against US regular tax BEFORE NIIT / Form 8959.
    let ftcLimitationDollars: WholeDollars = ZERO_DOLLARS;
    if (
      foreignTaxableIncomeDollars > 0 &&
      worldwideDenominatorLine18Dollars > 0 &&
      regularTaxBeforeCreditsDollars > 0
    ) {
      const cappedForeignTi = minDollars(
        foreignTaxableIncomeDollars,
        worldwideDenominatorLine18Dollars
      );
      ftcLimitationDollars = multiplyDollarsByRationalToDollars(
        regularTaxBeforeCreditsDollars,
        BigInt(cappedForeignTi),
        BigInt(worldwideDenominatorLine18Dollars)
      );
    }

    const effectiveBasketCeilingDollars = minDollars(
      ftcLimitationDollars,
      remainingRegularTaxHeadroomDollars
    );

    // Schedule B: group prior carryforwards by originTaxYear, enforce 10-yr FIFO & expiration.
    const groupedPriorByYear = new Map<number, Cents>();
    for (const entry of basket.priorCarryforwards) {
      if (entry.originTaxYear >= input.taxYear) {
        continue;
      }
      const existing = groupedPriorByYear.get(entry.originTaxYear) ?? ZERO_CENTS;
      groupedPriorByYear.set(
        entry.originTaxYear,
        addCents(existing, maxCents(ZERO_CENTS, entry.remainingCarryforwardCents))
      );
    }

    const sortedPriorYears = [...groupedPriorByYear.keys()].sort((a, b) => a - b);

    let expiredCarryoverDollars: WholeDollars = ZERO_DOLLARS;
    let priorCarryoverAvailableDollars: WholeDollars = ZERO_DOLLARS;
    const eligibleQueue: Array<{ originTaxYear: number; age: number; dollars: WholeDollars }> = [];

    for (const originTaxYear of sortedPriorYears) {
      const entryCents = groupedPriorByYear.get(originTaxYear)!;
      const entryDollars = roundCentsToDollars(entryCents);
      if (entryDollars <= 0) {
        continue;
      }
      const age = input.taxYear - originTaxYear;
      if (age > cfYears) {
        expiredCarryoverDollars = addDollars(expiredCarryoverDollars, entryDollars);
      } else {
        priorCarryoverAvailableDollars = addDollars(priorCarryoverAvailableDollars, entryDollars);
        eligibleQueue.push({ originTaxYear, age, dollars: entryDollars });
      }
    }

    // Current-year creditable taxes consume limitation first; prior carryforwards fill remainder FIFO.
    const currentTaxesAppliedDollars = minDollars(
      creditableCurrentTaxesDollars,
      effectiveBasketCeilingDollars
    );
    let remainingCeilingForCarryover = subDollars(
      effectiveBasketCeilingDollars,
      currentTaxesAppliedDollars
    );

    let priorCarryoverAppliedDollars: WholeDollars = ZERO_DOLLARS;
    let survivingPriorCarryforwardDollars: WholeDollars = ZERO_DOLLARS;

    for (const entry of eligibleQueue) {
      const used = minDollars(entry.dollars, remainingCeilingForCarryover);
      priorCarryoverAppliedDollars = addDollars(priorCarryoverAppliedDollars, used);
      remainingCeilingForCarryover = subDollars(remainingCeilingForCarryover, used);
      const leftover = subDollars(entry.dollars, used);
      if (entry.age === cfYears) {
        // 10th and final eligible year expires unused at year-end.
        expiredCarryoverDollars = addDollars(expiredCarryoverDollars, leftover);
      } else {
        survivingPriorCarryforwardDollars = addDollars(survivingPriorCarryforwardDollars, leftover);
      }
    }

    const allowableBasketCreditDollars = addDollars(
      currentTaxesAppliedDollars,
      priorCarryoverAppliedDollars
    );
    remainingRegularTaxHeadroomDollars = subDollars(
      remainingRegularTaxHeadroomDollars,
      allowableBasketCreditDollars
    );

    // Current-year unused taxes less optional 1-year carryback become new carryforward.
    const unusedCurrentTaxesDollars = subDollars(
      creditableCurrentTaxesDollars,
      currentTaxesAppliedDollars
    );
    const carrybackDollars = roundCentsToDollars(basket.carrybackToPriorYearCents);
    const effectiveCarrybackDollars = minDollars(unusedCurrentTaxesDollars, carrybackDollars);
    const newCurrentCarryforwardDollars = subDollars(
      unusedCurrentTaxesDollars,
      effectiveCarrybackDollars
    );

    const carryforwardOutDollars = addDollars(
      survivingPriorCarryforwardDollars,
      newCurrentCarryforwardDollars
    );

    computedBaskets.push(
      Object.freeze({
        incomeCategoryCd: basket.incomeCategoryCd,
        grossForeignIncomeDollars,
        allocableDeductionsDollars,
        foreignTaxableIncomeDollars,
        rawForeignTaxesPaidDollars,
        form2555DisallowedTaxesDollars,
        sec901jSanctionedDisallowedTaxesDollars,
        creditableCurrentTaxesDollars,
        priorCarryoverAvailableDollars,
        priorCarryoverAppliedDollars,
        expiredCarryoverDollars,
        worldwideDenominatorLine18Dollars,
        ftcLimitationDollars,
        allowableBasketCreditDollars,
        carryforwardOutDollars,
      })
    );

    schedule3Line1ForeignTaxCreditDollars = addDollars(
      schedule3Line1ForeignTaxCreditDollars,
      allowableBasketCreditDollars
    );
    totalCreditableForeignTaxDollars = addDollars(
      totalCreditableForeignTaxDollars,
      creditableCurrentTaxesDollars
    );
    totalExcessCreditCarryforwardOutDollars = addDollars(
      totalExcessCreditCarryforwardOutDollars,
      carryforwardOutDollars
    );

    if (activeRecord !== undefined) {
      const catLabel = basket.incomeCategoryCd;
      activeRecord(
        createDollarLineTrace({
          lineId: `f1116.${catLower}.line1a`,
          outputDollars: grossForeignIncomeDollars,
          inputs: [`form1116.baskets.${catLower}.items[*].grossForeignIncomeCents`],
          formulaId: requiresRateDifferentialAdjustment
            ? 'f1116_gross_foreign_qdcgtw_adjusted'
            : 'f1116_gross_foreign_unadjusted',
          authorityRef: withAuthorityLine(ftcAuth, `Form 1116 (${catLabel}) Line 1a`),
        })
      );
      activeRecord(
        createDollarLineTrace({
          lineId: `f1116.${catLower}.line6`,
          outputDollars: allocableDeductionsDollars,
          inputs: [
            `form1116.baskets.${catLower}.items[*].definitelyRelatedDeductionsCents`,
            'f1040.line12e',
          ],
          formulaId: 'f1116_definitely_related_plus_apportioned',
          authorityRef: withAuthorityLine(ftcAuth, `Form 1116 (${catLabel}) Line 6`),
        })
      );
      activeRecord(
        createDollarLineTrace({
          lineId: `f1116.${catLower}.line7`,
          outputDollars: foreignTaxableIncomeDollars,
          inputs: [`f1116.${catLower}.line1a`, `f1116.${catLower}.line6`],
          formulaId: 'f1116_foreign_taxable_income',
          authorityRef: withAuthorityLine(ftcAuth, `Form 1116 (${catLabel}) Line 7`),
        })
      );
      activeRecord(
        createDollarLineTrace({
          lineId: `f1116.${catLower}.line9`,
          outputDollars: rawForeignTaxesPaidDollars,
          inputs: [`form1116.baskets.${catLower}.items[*].foreignTaxesPaidOrAccruedCents`],
          formulaId: 'f1116_raw_foreign_taxes_paid',
          authorityRef: withAuthorityLine(ftcAuth, `Form 1116 (${catLabel}) Line 9`),
        })
      );
      activeRecord(
        createDollarLineTrace({
          lineId: `f1116.${catLower}.sec901jDisallowed`,
          outputDollars: sec901jSanctionedDisallowedTaxesDollars,
          inputs: [`form1116.baskets.${catLower}.items[*].isSanctionedSec901jCountryInd`],
          formulaId: 'f1116_sec901j_disallowed',
          authorityRef: withAuthorityLine(ftcAuth, `Form 1116 (${catLabel}) IRC § 901(j)`),
        })
      );
      activeRecord(
        createDollarLineTrace({
          lineId: `f1116.${catLower}.line12`,
          outputDollars: form2555DisallowedTaxesDollars,
          inputs: [`f1116.${catLower}.line9`, 'f2555.totalNetExcludedForMagiAndFeitwDollars'],
          formulaId: 'f1116_form2555_proportional_scaledown',
          authorityRef: withAuthorityLine(ftcAuth, `Form 1116 (${catLabel}) Line 12`),
        })
      );
      activeRecord(
        createDollarLineTrace({
          lineId: `f1116.${catLower}.line10`,
          outputDollars: priorCarryoverAppliedDollars,
          inputs: [`form1116.baskets.${catLower}.priorCarryforwards`],
          formulaId: 'f1116_10yr_fifo_carryover_applied',
          authorityRef: withAuthorityLine(ftcAuth, `Form 1116 (${catLabel}) Line 10 / Schedule B`),
        })
      );
      activeRecord(
        createDollarLineTrace({
          lineId: `f1116.${catLower}.line18`,
          outputDollars: worldwideDenominatorLine18Dollars,
          inputs: ['f1040.line15', 'sch1a.partV.allowable'],
          formulaId: requiresRateDifferentialAdjustment
            ? 'f1116_line18_senior_addback_qdcgtw_adjusted'
            : 'f1116_line18_senior_addback',
          authorityRef: withAuthorityLine(ftcAuth, `Form 1116 (${catLabel}) Line 18`),
        })
      );
      activeRecord(
        createDollarLineTrace({
          lineId: `f1116.${catLower}.line21`,
          outputDollars: ftcLimitationDollars,
          inputs: [`f1116.${catLower}.line7`, `f1116.${catLower}.line18`, 'f1040.line16'],
          formulaId: 'f1116_regular_tax_before_niit_limitation',
          authorityRef: withAuthorityLine(ftcAuth, `Form 1116 (${catLabel}) Line 21`),
        })
      );
      activeRecord(
        createDollarLineTrace({
          lineId: `f1116.${catLower}.line24`,
          outputDollars: allowableBasketCreditDollars,
          inputs: [
            `f1116.${catLower}.line21`,
            `f1116.${catLower}.line9`,
            `f1116.${catLower}.line10`,
          ],
          formulaId: 'f1116_allowable_basket_credit',
          authorityRef: withAuthorityLine(ftcAuth, `Form 1116 (${catLabel}) Line 24`),
        })
      );
      activeRecord(
        createDollarLineTrace({
          lineId: `f1116.${catLower}.carryforwardOut`,
          outputDollars: carryforwardOutDollars,
          inputs: [
            `f1116.${catLower}.line9`,
            `f1116.${catLower}.line10`,
            `f1116.${catLower}.line24`,
          ],
          formulaId: 'f1116_schedule_b_carryforward_out',
          authorityRef: withAuthorityLine(ftcAuth, `Form 1116 (${catLabel}) Schedule B`),
        })
      );
    }
  }

  if (activeRecord !== undefined) {
    activeRecord(
      createDollarLineTrace({
        lineId: 'sch3.line1',
        outputDollars: schedule3Line1ForeignTaxCreditDollars,
        inputs: computedBaskets.map((b) => `f1116.${b.incomeCategoryCd.toLowerCase()}.line24`),
        formulaId: 'sum_f1116_basket_credits',
        authorityRef: withAuthorityLine(ftcAuth, 'Schedule 3 Line 1'),
      })
    );
  }

  return Object.freeze({
    isAttached: true,
    usedSec904jDirectCreditBypass: false,
    deductionInsteadOfCreditApplied: false,
    schedule3Line1ForeignTaxCreditDollars,
    totalCreditableForeignTaxDollars,
    totalExcessCreditCarryforwardOutDollars,
    seniorDeductionLine18AddBackDollars,
    baskets: Object.freeze(computedBaskets),
  });
}
