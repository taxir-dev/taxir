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
import {
  computeFeitwStackedQdcgtw,
  computeFeitwStackedScheduleDWorksheet,
  computeFeitwTaxTier3,
  computeForm2555Line45ExclusionDollars,
  computeForm2555Tier3,
  computeQualifyingForm2555ForeignEarnedIncomeDollars,
} from './f2555.js';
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
  readonly form2555RelatedDisallowedDeductionsDollars?: WholeDollars;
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

function synthesizeK1ForeignTaxByBasket(input: TaxIRReturnInput): {
  readonly byBasket: ReadonlyMap<Form1116IncomeCategory, Form1116CountryItem[]>;
  readonly hasAny: boolean;
} {
  const byBasket = new Map<Form1116IncomeCategory, Form1116CountryItem[]>();
  let hasAny = false;
  for (const k1 of input.income.scheduleK1 ?? []) {
    if (k1.foreignTaxesPaidCents <= 0) {
      continue;
    }
    hasAny = true;
    const countryCd = (k1.foreignCountryCd ?? 'OC').toUpperCase();
    const sanctioned = isSec901jSanctionedCountry(countryCd);
    const list = byBasket.get(k1.foreignTaxBasket) ?? [];
    list.push({
      foreignCountryCd: countryCd,
      grossForeignIncomeCents: k1.foreignGrossIncomeCents,
      grossForeignQualifiedDividendsAndLtcgCents: ZERO_CENTS,
      definitelyRelatedDeductionsCents: ZERO_CENTS,
      foreignTaxesPaidOrAccruedCents: k1.foreignTaxesPaidCents,
      isForeignEarnedIncomeSubjectTo2555Ind: false,
      isSanctionedSec901jCountryInd: sanctioned,
    });
    byBasket.set(k1.foreignTaxBasket, list);
  }
  return { byBasket, hasAny };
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

  // 2. Auto-synthesize payee-statement PASSIVE basket & K-1 foreign baskets if absent; avoid double counting.
  const payeeSynthesis = synthesizePayeeStatementItems(input);
  const k1Foreign = synthesizeK1ForeignTaxByBasket(input);
  const explicitBaskets = input.form1116?.baskets ?? [];
  const explicitCats = new Set<Form1116IncomeCategory>(
    explicitBaskets.map((b) => b.incomeCategoryCd)
  );
  const hasExplicitPassive = explicitCats.has('PASSIVE');

  const unsortableBaskets: Form1116BasketInput[] = [...explicitBaskets];
  const synthesizedPassiveItems: Form1116CountryItem[] = [
    ...payeeSynthesis.items,
    ...(k1Foreign.byBasket.get('PASSIVE') ?? []),
  ];
  if (!hasExplicitPassive && synthesizedPassiveItems.length > 0) {
    unsortableBaskets.push({
      incomeCategoryCd: 'PASSIVE',
      paidOrAccruedInd: 'PAID',
      items: synthesizedPassiveItems,
      priorCarryforwards: [],
      carrybackToPriorYearCents: ZERO_CENTS,
    });
  }
  for (const cat of ['GENERAL', 'FOREIGN_BRANCH'] as const) {
    const items = k1Foreign.byBasket.get(cat);
    if (!explicitCats.has(cat) && items !== undefined && items.length > 0) {
      unsortableBaskets.push({
        incomeCategoryCd: cat,
        paidOrAccruedInd: 'PAID',
        items: [...items],
        priorCarryforwards: [],
        carrybackToPriorYearCents: ZERO_CENTS,
      });
    }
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
    (input.income.scheduleK1?.length ?? 0) > 0 ||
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
    params.seniorDeductionLine13aDollars ??
      resolvedPass3?.schedule1APartV.allowableSeniorDeductionDollars ??
      ZERO_DOLLARS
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

  const resolvedForm2555: ComputedForm2555Tier3 | undefined =
    params.form2555 ??
    snapshot?.form2555 ??
    ((input.form2555?.length ?? 0) > 0
      ? computeForm2555Tier3(input, ruleset, roundingMode)
      : undefined);

  const excluded2555Dollars = maxDollars(
    ZERO_DOLLARS,
    params.form2555ExcludedForeignEarnedIncomeDollars ??
      resolvedForm2555?.totalNetExcludedForMagiAndFeitwDollars ??
      ZERO_DOLLARS
  );

  // FEITW Line 2b disallowed § 911(d)(6) deductions and Line 2c net stacking add-back.
  // Used strictly for IRC § 911(f) FEITW stacking & standalone Line 16 regular tax fallback;
  // Line 12 foreign-tax scale-down and Lines 3d/3e gross income keep excluded2555Dollars / Line 45.
  const feitwRelatedDisallowed2555Dollars = maxDollars(
    ZERO_DOLLARS,
    params.form2555RelatedDisallowedDeductionsDollars ?? ZERO_DOLLARS
  );
  const feitwLine2c2555Dollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(excluded2555Dollars, feitwRelatedDisallowed2555Dollars)
  );

  // Form 2555 Line 45 (§ 911(a) gross-income exclusion ONLY, excluding Line 50 § 911(c)(3) deduction)
  // for Form 1116 Lines 3d/3e gross-income apportionment.
  const excluded2555Line45Dollars = maxDollars(
    ZERO_DOLLARS,
    params.form2555ExcludedForeignEarnedIncomeDollars !== undefined
      ? resolvedForm2555 !== undefined &&
        params.form2555ExcludedForeignEarnedIncomeDollars ===
          resolvedForm2555.totalNetExcludedForMagiAndFeitwDollars
        ? computeForm2555Line45ExclusionDollars(resolvedForm2555)
        : params.form2555ExcludedForeignEarnedIncomeDollars
      : resolvedForm2555 !== undefined
        ? computeForm2555Line45ExclusionDollars(resolvedForm2555)
        : ZERO_DOLLARS
  );

  const usesSchDWorksheet =
    resolvedSchD !== undefined &&
    resolvedSchD.isAttached &&
    resolvedSchD.requiresScheduleDTaxWorksheet;

  const useFeitwStackedPrefBuckets =
    feitwLine2c2555Dollars > 0 && taxableIncomeLine15Dollars > 0;

  const schDWs = usesSchDWorksheet
    ? useFeitwStackedPrefBuckets
      ? computeFeitwStackedScheduleDWorksheet({
          taxableIncomeLine15Dollars,
          excludedAddBackDollars: feitwLine2c2555Dollars,
          qualifiedDividendsDollars: rawWorldwideQdDollars,
          scheduleDLine15Dollars: resolvedSchD.netLongTermGainOrLossDollars,
          scheduleDLine16Dollars: resolvedSchD.combinedNetGainOrLossDollars,
          scheduleDLine18Dollars: resolvedSchD.collectibles28PctGainDollars,
          scheduleDLine19Dollars: resolvedSchD.unrecapturedSec1250GainDollars,
          filingStatus,
          ruleset,
        }).worksheet
      : computeScheduleDTaxWorksheet({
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
      ? useFeitwStackedPrefBuckets
        ? computeFeitwStackedQdcgtw({
            taxableIncomeLine15Dollars,
            excludedAddBackDollars: feitwLine2c2555Dollars,
            qualifiedDividendsDollars: rawWorldwideQdDollars,
            capitalGainDistributionsDollars: rawWorldwideNetLtcgDollars,
            filingStatus,
            ruleset,
          }).qdcgtw
        : computeQdcgtw({
            taxableIncomeDollars: taxableIncomeLine15Dollars,
            qualifiedDividendsDollars: rawWorldwideQdDollars,
            capitalGainDistributionsDollars: rawWorldwideNetLtcgDollars,
            filingStatus,
            ruleset,
          })
      : undefined;

  let standaloneRegularTaxDollars: WholeDollars;
  if (params.regularTaxBeforeCreditsDollars !== undefined) {
    standaloneRegularTaxDollars = params.regularTaxBeforeCreditsDollars;
  } else if (taxableIncomeLine15Dollars <= 0) {
    standaloneRegularTaxDollars = ZERO_DOLLARS;
  } else if (feitwLine2c2555Dollars > 0) {
    standaloneRegularTaxDollars = computeFeitwTaxTier3({
      taxableIncomeDollars: taxableIncomeLine15Dollars,
      netExcludedForeignIncomeDollars: excluded2555Dollars,
      relatedDisallowedDeductionsDollars: feitwRelatedDisallowed2555Dollars,
      filingStatus,
      ruleset,
      qualifiedDividendsDollars: rawWorldwideQdDollars,
      capitalGainDistributionsDollars: rawWorldwideNetLtcgDollars,
      scheduleDLine15Dollars:
        resolvedSchD !== undefined && resolvedSchD.isAttached
          ? resolvedSchD.netLongTermGainOrLossDollars
          : undefined,
      scheduleDLine16Dollars:
        resolvedSchD !== undefined && resolvedSchD.isAttached
          ? resolvedSchD.combinedNetGainOrLossDollars
          : undefined,
      scheduleDLine18Dollars:
        resolvedSchD !== undefined && resolvedSchD.isAttached
          ? resolvedSchD.collectibles28PctGainDollars
          : undefined,
      scheduleDLine19Dollars:
        resolvedSchD !== undefined && resolvedSchD.isAttached
          ? resolvedSchD.unrecapturedSec1250GainDollars
          : undefined,
      requiresScheduleDTaxWorksheet: usesSchDWorksheet,
    }).line6FinalTaxDollars;
  } else if (schDWs !== undefined) {
    standaloneRegularTaxDollars = schDWs.line47FinalTaxDollars;
  } else if (initialQdcgtw !== undefined) {
    standaloneRegularTaxDollars = initialQdcgtw.line25FinalTaxDollars;
  } else {
    standaloneRegularTaxDollars = computeRegularTax(
      taxableIncomeLine15Dollars,
      filingStatus,
      ruleset
    ).taxDollars;
  }

  const regularTaxBeforeCreditsDollars = maxDollars(ZERO_DOLLARS, standaloneRegularTaxDollars);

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
      !k1Foreign.hasAny &&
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

  const qualifyingForeignEarned2555Dollars =
    params.form2555TotalForeignEarnedIncomeDollars === undefined &&
    (input.form2555?.length ?? 0) > 0
      ? computeQualifyingForm2555ForeignEarnedIncomeDollars(
          input,
          resolvedForm2555,
          ruleset,
          roundingMode
        )
      : ZERO_DOLLARS;

  const totalForeignEarned2555Dollars = maxDollars(
    ZERO_DOLLARS,
    params.form2555TotalForeignEarnedIncomeDollars ??
      (qualifyingForeignEarned2555Dollars > 0
        ? qualifyingForeignEarned2555Dollars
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
        ? useFeitwStackedPrefBuckets
          ? computeFeitwStackedQdcgtw({
              taxableIncomeLine15Dollars,
              excludedAddBackDollars: feitwLine2c2555Dollars,
              qualifiedDividendsDollars: totalForeignQdLtcgDollars,
              capitalGainDistributionsDollars: ZERO_DOLLARS,
              filingStatus,
              ruleset,
            }).qdcgtw
          : computeQdcgtw({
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
            ? resolvedPass3.line12eDeductionDollars
            : maxDollars(
                ZERO_DOLLARS,
                subDollars(
                  resolvedPass3.line12eDeductionDollars,
                  resolvedPass3.scheduleA.deductibleCharitableDollars
                )
              )
          : ZERO_DOLLARS;

  const snapshotLine10ExclLine50: WholeDollars =
    snapshot !== undefined
      ? subDollars(
          snapshot.pass1.schedule1Line26TotalAdjustmentsDollars,
          snapshot.pass1.schedule1Line24jForeignHousingDeductionDollars
        )
      : ZERO_DOLLARS;

  let baseWorldwideGrossDollars: WholeDollars;
  if (params.worldwideGrossIncomeDollars !== undefined) {
    baseWorldwideGrossDollars = maxDollars(ZERO_DOLLARS, params.worldwideGrossIncomeDollars);
  } else if (params.agiDollars !== undefined) {
    // Exact identity: AGI + (Line 10 excl. Form 2555 Line 50) + (Line 45 + Line 50) === Line 9 + Line 45
    // on all real returns, while honoring synthetic agiDollars / excluded2555Dollars overrides.
    baseWorldwideGrossDollars = maxDollars(
      ZERO_DOLLARS,
      addDollars(params.agiDollars, snapshotLine10ExclLine50, excluded2555Dollars)
    );
  } else if (snapshot !== undefined) {
    const line9FromSnapshot = snapshot.line9TotalIncomeDollars;
    // Form 1040 Line 9 subtracted ONLY snapshot.form2555's Line 45 (Schedule 1 Line 8d), never
    // Line 50 or a synthetic form2555ExcludedForeignEarnedIncomeDollars override.
    baseWorldwideGrossDollars = maxDollars(
      ZERO_DOLLARS,
      addDollars(line9FromSnapshot, computeForm2555Line45ExclusionDollars(snapshot.form2555))
    );
  } else {
    baseWorldwideGrossDollars = ZERO_DOLLARS;
  }

  const worldwideGrossLine3eDollars = maxDollars(
    baseWorldwideGrossDollars,
    addDollars(totalNonSanctionedForeignGrossDollars, excluded2555Line45Dollars)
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
        ? addDollars(grossForeignIncomeDollars, excluded2555Line45Dollars)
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

/** Input parameters for pure `computeAmtForeignTaxCreditDollars` (`Form 6251 Line 8`, `IRC § 59(a)`). */
export interface AmtForeignTaxCreditParams {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly form1116: ComputedForm1116Tier3;
  readonly pass3: ComputedPass3DeductionsTier1;
  readonly amtiDollars: WholeDollars;
  readonly line7AmtTaxBeforeFtcDollars: WholeDollars;
  readonly worldwideGrossIncomeDollars: WholeDollars;
  readonly privateActivityBondInterestDollars?: WholeDollars;
  readonly otherAmtAdjustmentsDollars?: WholeDollars;
  readonly form2555?: ComputedForm2555Tier3;
  readonly form2555ExcludedForeignEarnedIncomeDollars?: WholeDollars;
  readonly amtPartIIITaxedAt0Dollars?: WholeDollars;
  readonly amtPartIIITaxedAt15Dollars?: WholeDollars;
  readonly amtPartIIITaxedAt20Dollars?: WholeDollars;
  readonly amtPartIIITaxedAt25Dollars?: WholeDollars;
}

/**
 * Pure, zero-float, zero-trace computation of IRS Form 6251 Line 8 Alternative Minimum Tax
 * Foreign Tax Credit (`IRC § 59(a)(1)(B)` default AMT Form 1116 + `IRC § 904(j)` direct
 * credit pass-through):
 * - When `form1116.usedSec904jDirectCreditBypass` is true: returns `min(Line 7, Sch 3 Line 1)`
 * - When `form1116.isAttached` is true and `amtiDollars > 0`:
 *   - Recomputes AMT Form 1116 Line 3a apportionable deductions (disallowing Standard Deduction
 *     per `IRC § 56(b)(1)(E)` and SALT per `IRC § 56(b)(1)(A)(ii)`, restoring § 68 per
 *     `IRC § 56(b)(1)(F)`, and keeping TY 2026 `IRC § 170(p)` Line 12f charity allowed)
 *   - Uses AMT Form 1116 Line 18 = `amtiDollars` with 28% top-rate Part III capital-gain
 *     rate-differential adjustment when non-exempt (`Treas. Reg. § 1.904(b)-1(g)`)
 *   - Limits each basket in canonical `FORM1116_INCOME_CATEGORIES` order against
 *     `line7AmtTaxBeforeFtcDollars` with shared sequential headroom.
 */
export function computeAmtForeignTaxCreditDollars(
  params: AmtForeignTaxCreditParams
): WholeDollars {
  const { input, form1116, pass3, amtiDollars, line7AmtTaxBeforeFtcDollars } = params;
  if (line7AmtTaxBeforeFtcDollars <= 0 || form1116.deductionInsteadOfCreditApplied) {
    return ZERO_DOLLARS;
  }

  if (form1116.usedSec904jDirectCreditBypass) {
    return minDollars(line7AmtTaxBeforeFtcDollars, form1116.schedule3Line1ForeignTaxCreditDollars);
  }

  if (!form1116.isAttached || amtiDollars <= 0) {
    return ZERO_DOLLARS;
  }

  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const ftcRules = ruleset.foreignTaxCredit;

  // Reconstruct canonical effective baskets (explicit + auto-synthesized PASSIVE & K-1 baskets if absent)
  const payeeSynthesis = synthesizePayeeStatementItems(input);
  const k1Foreign = synthesizeK1ForeignTaxByBasket(input);
  const explicitBaskets = input.form1116?.baskets ?? [];
  const explicitCats = new Set<Form1116IncomeCategory>(
    explicitBaskets.map((b) => b.incomeCategoryCd)
  );
  const hasExplicitPassive = explicitCats.has('PASSIVE');
  const unsortableBaskets: Form1116BasketInput[] = [...explicitBaskets];
  const synthesizedPassiveItems: Form1116CountryItem[] = [
    ...payeeSynthesis.items,
    ...(k1Foreign.byBasket.get('PASSIVE') ?? []),
  ];
  if (!hasExplicitPassive && synthesizedPassiveItems.length > 0) {
    unsortableBaskets.push({
      incomeCategoryCd: 'PASSIVE',
      paidOrAccruedInd: 'PAID',
      items: synthesizedPassiveItems,
      priorCarryforwards: [],
      carrybackToPriorYearCents: ZERO_CENTS,
    });
  }
  for (const cat of ['GENERAL', 'FOREIGN_BRANCH'] as const) {
    const items = k1Foreign.byBasket.get(cat);
    if (!explicitCats.has(cat) && items !== undefined && items.length > 0) {
      unsortableBaskets.push({
        incomeCategoryCd: cat,
        paidOrAccruedInd: 'PAID',
        items: [...items],
        priorCarryforwards: [],
        carrybackToPriorYearCents: ZERO_CENTS,
      });
    }
  }

  const effectiveBaskets = unsortableBaskets.sort(
    (a, b) =>
      basketCategoryOrderIndex(a.incomeCategoryCd) - basketCategoryOrderIndex(b.incomeCategoryCd)
  );
  if (effectiveBaskets.length === 0) {
    return ZERO_DOLLARS;
  }

  const scratches: BasketTaxAndIncomeScratch[] = [];
  let totalNonSanctionedForeignGrossCents: Cents = ZERO_CENTS;
  let totalForeignQdLtcgCents: Cents = ZERO_CENTS;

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

  const resolvedForm2555: ComputedForm2555Tier3 | undefined =
    params.form2555 ??
    ((input.form2555?.length ?? 0) > 0
      ? computeForm2555Tier3(input, ruleset, roundingMode)
      : undefined);

  // Form 2555 Line 45 (§ 911(a) gross-income exclusion ONLY, excluding Line 50 § 911(c)(3) deduction)
  // for AMT Form 1116 Lines 3d/3e gross-income apportionment.
  const excluded2555Line45Dollars = maxDollars(
    ZERO_DOLLARS,
    params.form2555ExcludedForeignEarnedIncomeDollars !== undefined
      ? resolvedForm2555 !== undefined &&
        params.form2555ExcludedForeignEarnedIncomeDollars ===
          resolvedForm2555.totalNetExcludedForMagiAndFeitwDollars
        ? computeForm2555Line45ExclusionDollars(resolvedForm2555)
        : params.form2555ExcludedForeignEarnedIncomeDollars
      : resolvedForm2555 !== undefined
        ? computeForm2555Line45ExclusionDollars(resolvedForm2555)
        : ZERO_DOLLARS
  );

  // AMT Capital Gain Rate-Differential Adjustment (28% top AMT rate = ruleset.amt.rate28Bps)
  const amtTaxedAt0 = maxDollars(ZERO_DOLLARS, params.amtPartIIITaxedAt0Dollars ?? ZERO_DOLLARS);
  const amtTaxedAt15 = maxDollars(ZERO_DOLLARS, params.amtPartIIITaxedAt15Dollars ?? ZERO_DOLLARS);
  const amtTaxedAt20 = maxDollars(ZERO_DOLLARS, params.amtPartIIITaxedAt20Dollars ?? ZERO_DOLLARS);
  const amtTaxedAt25 = maxDollars(ZERO_DOLLARS, params.amtPartIIITaxedAt25Dollars ?? ZERO_DOLLARS);
  const totalAmtPref = addDollars(amtTaxedAt0, amtTaxedAt15, amtTaxedAt20, amtTaxedAt25);

  const exemptCapDollars = ftcRules.qdcgtwAdjustmentExemptForeignGainCapDollars.value;
  const requiresAmtRateDiff =
    totalAmtPref > 0 &&
    (totalForeignQdLtcgDollars > exemptCapDollars || amtTaxedAt20 > 0 || amtTaxedAt25 > 0);

  const amtTopBps = BigInt(ruleset.amt.rate28Bps.value);
  const rate15Bps = 1_500n;
  const rate20Bps = 2_000n;
  const rate25Bps = BigInt(ruleset.capitalGains.unrecapturedSec1250RateBps.value);

  let amtLine18ReductionDollars: WholeDollars = ZERO_DOLLARS;
  if (requiresAmtRateDiff) {
    const reductionNumerator =
      BigInt(amtTaxedAt0) * amtTopBps +
      BigInt(amtTaxedAt15) * (amtTopBps - rate15Bps) +
      BigInt(amtTaxedAt20) * (amtTopBps - rate20Bps) +
      BigInt(amtTaxedAt25) * (amtTopBps - rate25Bps);
    amtLine18ReductionDollars = wholeDollarsFromBigInt(
      roundRationalHalfUp(reductionNumerator, amtTopBps)
    );
  }

  const amtDenominatorLine18Dollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(amtiDollars, amtLine18ReductionDollars)
  );
  if (amtDenominatorLine18Dollars <= 0) {
    return ZERO_DOLLARS;
  }

  let rem25: WholeDollars = amtTaxedAt25;
  let rem20: WholeDollars = amtTaxedAt20;
  let rem15: WholeDollars = amtTaxedAt15;
  let rem0: WholeDollars = amtTaxedAt0;

  // AMT Form 1116 Line 3a apportionable deductions
  const amtApportionableLine3aDollars: WholeDollars =
    pass3.selectedMethod === 'STANDARD'
      ? ZERO_DOLLARS
      : maxDollars(
          ZERO_DOLLARS,
          addDollars(
            subDollars(
              subDollars(pass3.line12eDeductionDollars, pass3.scheduleA.deductibleSaltDollars),
              pass3.scheduleA.deductibleCharitableDollars
            ),
            pass3.scheduleA.sec68ReductionDollars
          )
        );

  // AMT Form 1116 Line 3e worldwide gross income (excludes MFS AMTI add-back per IRC § 55(d)(2);
  // preserves signed Form 6251 Line 2b state tax refund exclusions & negative ISO basis adjustments)
  const amtWorldwideGrossLine3eDollars = maxDollars(
    addDollars(
      maxDollars(ZERO_DOLLARS, params.worldwideGrossIncomeDollars),
      maxDollars(ZERO_DOLLARS, params.privateActivityBondInterestDollars ?? ZERO_DOLLARS),
      params.otherAmtAdjustmentsDollars ?? ZERO_DOLLARS
    ),
    addDollars(totalNonSanctionedForeignGrossDollars, excluded2555Line45Dollars)
  );

  let remainingLine7HeadroomDollars: WholeDollars = line7AmtTaxBeforeFtcDollars;
  let totalAmtFtcDollars: WholeDollars = ZERO_DOLLARS;

  for (const scratch of scratches) {
    const { basket, nonSanctionedItems } = scratch;
    const regBasket = form1116.baskets.find(
      (b) => b.incomeCategoryCd === basket.incomeCategoryCd
    );
    if (regBasket === undefined) {
      continue;
    }

    let amtGrossForeignIncomeDollars = scratch.rawGrossDollars;
    if (requiresAmtRateDiff && scratch.rawQdLtcgDollars > 0) {
      let unallocated = scratch.rawQdLtcgDollars;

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

      const residualOrdinary = unallocated;
      const adjustedPrefNumerator =
        BigInt(slice25) * rate25Bps +
        BigInt(slice20) * rate20Bps +
        BigInt(slice15) * rate15Bps;
      const adjustedPrefDollars = wholeDollarsFromBigInt(
        roundRationalHalfUp(adjustedPrefNumerator, amtTopBps)
      );

      amtGrossForeignIncomeDollars = addDollars(
        scratch.rawOrdinaryDollars,
        residualOrdinary,
        adjustedPrefDollars
      );
    }

    const definitelyRelatedDollars = aggregateCentsForLine(
      nonSanctionedItems.map((item) => item.definitelyRelatedDeductionsCents),
      roundingMode
    ).outputDollars;

    let amtApportionedLine3gDollars: WholeDollars = ZERO_DOLLARS;
    if (
      amtApportionableLine3aDollars > 0 &&
      amtWorldwideGrossLine3eDollars > 0 &&
      amtGrossForeignIncomeDollars > 0
    ) {
      const basketHas2555 = nonSanctionedItems.some(
        (item) => item.isForeignEarnedIncomeSubjectTo2555Ind
      );
      const line3d = basketHas2555
        ? addDollars(amtGrossForeignIncomeDollars, excluded2555Line45Dollars)
        : amtGrossForeignIncomeDollars;
      const line3e = maxDollars(amtWorldwideGrossLine3eDollars, line3d);
      amtApportionedLine3gDollars = multiplyDollarsByRationalToDollars(
        amtApportionableLine3aDollars,
        BigInt(line3d),
        BigInt(line3e)
      );
    }

    const amtAllocableDeductionsDollars = addDollars(
      definitelyRelatedDollars,
      amtApportionedLine3gDollars
    );
    const amtForeignTiDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(amtGrossForeignIncomeDollars, amtAllocableDeductionsDollars)
    );

    let amtBasketLimitDollars: WholeDollars = ZERO_DOLLARS;
    if (amtForeignTiDollars > 0) {
      const cappedAmtForeignTi = minDollars(amtForeignTiDollars, amtDenominatorLine18Dollars);
      amtBasketLimitDollars = multiplyDollarsByRationalToDollars(
        line7AmtTaxBeforeFtcDollars,
        BigInt(cappedAmtForeignTi),
        BigInt(amtDenominatorLine18Dollars)
      );
    }

    const availableTaxesDollars = addDollars(
      regBasket.creditableCurrentTaxesDollars,
      regBasket.priorCarryoverAvailableDollars
    );
    const effectiveAmtCeilingDollars = minDollars(
      amtBasketLimitDollars,
      remainingLine7HeadroomDollars
    );
    const amtBasketCreditDollars = minDollars(availableTaxesDollars, effectiveAmtCeilingDollars);

    remainingLine7HeadroomDollars = subDollars(
      remainingLine7HeadroomDollars,
      amtBasketCreditDollars
    );
    totalAmtFtcDollars = addDollars(totalAmtFtcDollars, amtBasketCreditDollars);
  }

  return totalAmtFtcDollars;
}
