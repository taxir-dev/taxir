import {
  addCents,
  addDollars,
  assetRef,
  bizRef,
  cents,
  depRef,
  dollarsToCents,
  employerRef,
  f1099rRef,
  FORM1116_INCOME_CATEGORIES,
  getRuleset,
  isAgeBandAtLeast50,
  maxDollars,
  minDollars,
  multiplyCentsByRateBps,
  multiplyDollarsByRationalToDollars,
  payerRef,
  rateBps,
  roundCentsToDollars,
  roundRationalHalfUp,
  SCHEMA_VERSION,
  subDollars,
  TaxIRReturnInputSchema,
  w2Ref,
  wholeDollars,
  wholeDollarsFromBigInt,
  ZERO_CENTS,
  ZERO_DOLLARS,
  type AgeBand,
  type Cents,
  type Computed1099RSummaryTier1,
  type ComputedForm1040Tier0,
  type ComputedForm1116BasketTier3,
  type ComputedForm1116Tier3,
  type ComputedForm2555IndividualTier3,
  type ComputedForm2555Tier3,
  type ComputedForm4868Tier2,
  type ComputedForm6251Tier2,
  type ComputedForm8582Tier2,
  type ComputedForm8606IndividualTier3,
  type ComputedForm8606Tier3,
  type ComputedForm8889Tier1,
  type ComputedForm8938Tier3,
  type ComputedForm8949Tier1,
  type ComputedForm8959Tier2,
  type ComputedForm8960Tier2,
  type ComputedForm8995Tier1,
  type ComputedPass3DeductionsTier1,
  type ComputedSchedule1APartVTier1,
  type ComputedSchedule1Tier1,
  type ComputedSchedule2Tier1,
  type ComputedSchedule3Tier0,
  type ComputedSchedule8812Tier1,
  type ComputedScheduleATier1,
  type ComputedScheduleBTier0,
  type ComputedScheduleCTier1,
  type ComputedScheduleDTier1,
  type ComputedScheduleETier2,
  type ComputedScheduleSETier1,
  type FilingStatus,
  type FormId,
  type LintCode,
  type OwnerRole,
  type TaxComputationMethod,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
  type TaxYearRuleset,
  type WholeDollars,
} from '@taxir/core';
import {
  compute1099RTier1,
  computeForm2555NiitMagiAddBackDollars,
  computeForm4868Tier2,
  computeForm6251Tier2,
  computeForm8582Tier2,
  computeForm8889Tier1,
  computeForm8949Tier1,
  computeForm8959Tier2,
  computeForm8960Tier2,
  computeForm8995Tier1,
  computePass3DeductionsTier1,
  computeQdcgtw,
  computeRegularTax,
  computeSchedule3Tier0,
  computeSchedule8812Tier1,
  computeScheduleCTier1,
  computeScheduleDTaxWorksheet,
  computeScheduleDTier1,
  computeScheduleETier2,
  computeScheduleSETier1,
  reconcileIraLine4WithForm8606,
} from '@taxir/calc';

/** Expected `$0`-tolerance snapshot for a Stratum 5 or Stratum 7 Tier 3 golden return. */
export interface Stratum5ExpectedSnapshot {
  readonly f1040: ComputedForm1040Tier0;
  readonly scheduleB: ComputedScheduleBTier0;
  readonly schedule1: ComputedSchedule1Tier1;
  readonly schedule2: ComputedSchedule2Tier1;
  readonly schedule3: ComputedSchedule3Tier0;
  readonly schedule8812: ComputedSchedule8812Tier1;
  readonly form8960: ComputedForm8960Tier2;
  readonly form2555: ComputedForm2555Tier3;
  readonly form1116: ComputedForm1116Tier3;
  readonly form8938: ComputedForm8938Tier3;
  readonly form8606: ComputedForm8606Tier3;
  readonly attachedForms: readonly FormId[];
  readonly expectedTier3LintCodes: readonly LintCode[];
}

/** Curated Stratum 5 cross-border & Backdoor Roth golden return (`docs/authority-and-verification.md` §2.4). */
export interface Stratum5GoldenCase {
  readonly id: string;
  readonly stratum: 5;
  readonly isPrimary: boolean;
  readonly taxYear: TaxYear;
  readonly title: string;
  readonly description: string;
  readonly authorityCitation: string;
  readonly input: TaxIRReturnInput;
  readonly expected: Stratum5ExpectedSnapshot;
}

/** Complete Tier 3 standalone reference evaluation result compatible with `ComputedFederalReturn.forms`. */
export interface Tier3ReferenceReturnResult {
  readonly taxYear: TaxYear;
  readonly filingStatus: FilingStatus;
  readonly forms: {
    readonly f1040: ComputedForm1040Tier0;
    readonly scheduleB: ComputedScheduleBTier0;
    readonly schedule1: ComputedSchedule1Tier1;
    readonly schedule2: ComputedSchedule2Tier1;
    readonly schedule3: ComputedSchedule3Tier0;
    readonly scheduleA: ComputedScheduleATier1;
    readonly schedule1APartV: ComputedSchedule1APartVTier1;
    readonly pass3: ComputedPass3DeductionsTier1;
    readonly scheduleC: ComputedScheduleCTier1;
    readonly scheduleSE: ComputedScheduleSETier1;
    readonly form8995: ComputedForm8995Tier1;
    readonly schedule8812: ComputedSchedule8812Tier1;
    readonly form8889: ComputedForm8889Tier1;
    readonly form1099R: Computed1099RSummaryTier1;
    readonly form8949: ComputedForm8949Tier1;
    readonly scheduleD: ComputedScheduleDTier1;
    readonly scheduleE: ComputedScheduleETier2;
    readonly form8582: ComputedForm8582Tier2;
    readonly form8959: ComputedForm8959Tier2;
    readonly form8960: ComputedForm8960Tier2;
    readonly form6251: ComputedForm6251Tier2;
    readonly form4868: ComputedForm4868Tier2;
    readonly form2555: ComputedForm2555Tier3;
    readonly form1116: ComputedForm1116Tier3;
    readonly form8938: ComputedForm8938Tier3;
    readonly form8606: ComputedForm8606Tier3;
  };
  readonly attachedForms: readonly FormId[];
  readonly tier3LintCodes: readonly LintCode[];
}

const FBAR_THRESHOLD_CENTS: Cents = cents(1_000_000);
const FORM8606_RATIO_SCALE = 100_000n;

function sumCents(values: readonly Cents[]): Cents {
  return values.length === 0 ? ZERO_CENTS : addCents(...values);
}

function ownerSortOrder(owner: OwnerRole): number {
  return owner === 'TAXPAYER' ? 0 : 1;
}

function isAge50OrOlderFromBand(ageBand: AgeBand | undefined): boolean {
  return isAgeBandAtLeast50(ageBand) === true;
}

/**
 * Pure reference evaluator for Form 2555 (FEIE & Foreign Housing Exclusion/Deduction).
 */
export function computeForm2555Reference(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear)
): ComputedForm2555Tier3 {
  const rawFilings = input.form2555;
  if (rawFilings === undefined || rawFilings.length === 0) {
    return Object.freeze({
      isAttached: false,
      filings: Object.freeze([]),
      schedule1Line8dExclusionDollars: ZERO_DOLLARS,
      schedule1Line24jHousingDeductionDollars: ZERO_DOLLARS,
      totalNetExcludedForMagiAndFeitwDollars: ZERO_DOLLARS,
      barsRefundableActc: false,
    });
  }

  const feieRules = ruleset.foreignEarnedIncome;
  const daysInYear = feieRules.daysInTaxYear.value;
  const pptRequired = feieRules.pptRequiredForeignDays.value;
  const sorted = [...rawFilings].sort((a, b) => ownerSortOrder(a.owner) - ownerSortOrder(b.owner));

  const filings: ComputedForm2555IndividualTier3[] = [];
  let sumNetExcluded = ZERO_DOLLARS;
  let sumHousingDeduction = ZERO_DOLLARS;
  let anyQualifies = false;

  for (const filing of sorted) {
    let qualifies = true;
    let disqualificationReason:
      | 'US_GOVT_EMPLOYER'
      | 'INSUFFICIENT_QUALIFYING_DAYS'
      | 'REVOKED_WITHIN_5_YEARS'
      | 'NONE' = 'NONE';

    const totalUsDaysInLog = filing.travelLog.reduce((acc, entry) => acc + entry.daysInUs, 0);
    const hasCrossYearPptWindow =
      filing.qualificationTest === 'PHYSICAL_PRESENCE' &&
      filing.pptPeriodStartDt !== undefined &&
      filing.pptPeriodEndDt !== undefined &&
      (filing.pptPeriodStartDt.slice(0, 4) !== String(input.taxYear) ||
        filing.pptPeriodEndDt.slice(0, 4) !== String(input.taxYear));

    if (filing.employerTypeCd === 'US_GOVT') {
      qualifies = false;
      disqualificationReason = 'US_GOVT_EMPLOYER';
    } else if (filing.revokedPriorFeieWithin5YearsInd) {
      qualifies = false;
      disqualificationReason = 'REVOKED_WITHIN_5_YEARS';
    } else if (filing.qualificationTest === 'PHYSICAL_PRESENCE') {
      if (filing.travelLog.length > 0 && daysInYear - totalUsDaysInLog < pptRequired) {
        qualifies = false;
        disqualificationReason = 'INSUFFICIENT_QUALIFYING_DAYS';
      } else if (
        filing.travelLog.length === 0 &&
        !hasCrossYearPptWindow &&
        filing.qualifyingDaysInTaxYear < pptRequired
      ) {
        qualifies = false;
        disqualificationReason = 'INSUFFICIENT_QUALIFYING_DAYS';
      }
    } else if (filing.qualifyingDaysInTaxYear <= 0) {
      qualifies = false;
      disqualificationReason = 'INSUFFICIENT_QUALIFYING_DAYS';
    }

    const effectiveDays = Math.min(Math.max(0, filing.qualifyingDaysInTaxYear), daysInYear);
    const proratedMaxExclusionDollars = multiplyDollarsByRationalToDollars(
      feieRules.maxExclusionDollars.value,
      BigInt(effectiveDays),
      BigInt(daysInYear)
    );
    const proratedHousingBaseDollars = multiplyDollarsByRationalToDollars(
      feieRules.housingBaseAnnualDollars.value,
      BigInt(effectiveDays),
      BigInt(daysInYear)
    );
    const annualHousingCap =
      filing.customAnnualHousingLimitDollars ??
      feieRules.housingLimitByLocalityDollars[filing.housingLocalityCd].value;
    const proratedHousingLimitDollars = multiplyDollarsByRationalToDollars(
      annualHousingCap,
      BigInt(effectiveDays),
      BigInt(daysInYear)
    );

    if (!qualifies) {
      filings.push(
        Object.freeze({
          owner: filing.owner,
          qualifies: false,
          disqualificationReason,
          housingLocalityCd: filing.housingLocalityCd,
          qualifyingDaysInTaxYear: effectiveDays,
          proratedMaxExclusionDollars,
          foreignEarnedIncomeExclusionDollars: ZERO_DOLLARS,
          proratedHousingBaseDollars,
          proratedHousingLimitDollars,
          housingExclusionDollars: ZERO_DOLLARS,
          housingDeductionDollars: ZERO_DOLLARS,
          disallowedAllocableDeductionsDollars: ZERO_DOLLARS,
          netExcludedForeignIncomeDollars: ZERO_DOLLARS,
        })
      );
      continue;
    }

    anyQualifies = true;
    const foreignWagesDollars = roundCentsToDollars(filing.foreignEmployerWagesCents);
    const employerHousingBenefitDollars = roundCentsToDollars(filing.employerProvidedHousingCents);
    const foreignSeDollars = roundCentsToDollars(filing.foreignSelfEmploymentIncomeCents);
    const employerEarnedDollars = addDollars(foreignWagesDollars, employerHousingBenefitDollars);
    const totalForeignEarnedDollars = addDollars(employerEarnedDollars, foreignSeDollars);

    let housingExclusionDollars = ZERO_DOLLARS;
    let housingDeductionDollars = ZERO_DOLLARS;
    let foreignEarnedIncomeExclusionDollars = ZERO_DOLLARS;

    if (filing.claimsHousingExclusionOrDeductionInd) {
      const qualifiedHousingDollars = roundCentsToDollars(filing.qualifiedHousingExpensesCents);
      const cappedHousing = minDollars(qualifiedHousingDollars, proratedHousingLimitDollars);
      const allowableHousingAmount = maxDollars(
        ZERO_DOLLARS,
        subDollars(cappedHousing, proratedHousingBaseDollars)
      );

      // Employer-provided amounts excluded under § 911(a)(2) before FEIE; self-employed deducted on Sch 1 Line 24j
      housingExclusionDollars = minDollars(allowableHousingAmount, employerEarnedDollars);
      const remainingAfterHousingExclusion = maxDollars(
        ZERO_DOLLARS,
        subDollars(totalForeignEarnedDollars, housingExclusionDollars)
      );
      foreignEarnedIncomeExclusionDollars = minDollars(
        proratedMaxExclusionDollars,
        remainingAfterHousingExclusion
      );
      const excessOverFeieAndHousingExcl = maxDollars(
        ZERO_DOLLARS,
        subDollars(remainingAfterHousingExclusion, foreignEarnedIncomeExclusionDollars)
      );
      const remainingHousingForDeduction = subDollars(
        allowableHousingAmount,
        housingExclusionDollars
      );
      housingDeductionDollars = minDollars(
        remainingHousingForDeduction,
        minDollars(foreignSeDollars, excessOverFeieAndHousingExcl)
      );
    } else {
      foreignEarnedIncomeExclusionDollars = minDollars(
        proratedMaxExclusionDollars,
        totalForeignEarnedDollars
      );
    }

    const grossExcludedDollars = addDollars(
      foreignEarnedIncomeExclusionDollars,
      housingExclusionDollars
    );
    const rawAllocableDollars = roundCentsToDollars(filing.allocableDeductionsCents);
    const disallowedAllocableDeductionsDollars =
      totalForeignEarnedDollars > 0 && rawAllocableDollars > 0
        ? minDollars(
            rawAllocableDollars,
            multiplyDollarsByRationalToDollars(
              rawAllocableDollars,
              BigInt(grossExcludedDollars),
              BigInt(totalForeignEarnedDollars)
            )
          )
        : ZERO_DOLLARS;

    const line45NetExclusionDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(grossExcludedDollars, disallowedAllocableDeductionsDollars)
    );
    const netExcludedForeignIncomeDollars = addDollars(
      line45NetExclusionDollars,
      housingDeductionDollars
    );

    sumNetExcluded = addDollars(sumNetExcluded, line45NetExclusionDollars);
    sumHousingDeduction = addDollars(sumHousingDeduction, housingDeductionDollars);

    filings.push(
      Object.freeze({
        owner: filing.owner,
        qualifies: true,
        disqualificationReason: 'NONE',
        housingLocalityCd: filing.housingLocalityCd,
        qualifyingDaysInTaxYear: effectiveDays,
        proratedMaxExclusionDollars,
        foreignEarnedIncomeExclusionDollars,
        proratedHousingBaseDollars,
        proratedHousingLimitDollars,
        housingExclusionDollars,
        housingDeductionDollars,
        disallowedAllocableDeductionsDollars,
        netExcludedForeignIncomeDollars,
      })
    );
  }

  const schedule1Line8dExclusionDollars =
    sumNetExcluded > 0 ? wholeDollarsFromBigInt(-BigInt(sumNetExcluded)) : ZERO_DOLLARS;
  const totalNetExcludedForMagiAndFeitwDollars = addDollars(sumNetExcluded, sumHousingDeduction);

  return Object.freeze({
    isAttached: anyQualifies,
    filings: Object.freeze(filings),
    schedule1Line8dExclusionDollars,
    schedule1Line24jHousingDeductionDollars: sumHousingDeduction,
    totalNetExcludedForMagiAndFeitwDollars,
    barsRefundableActc: anyQualifies,
  });
}

/**
 * Pure reference evaluator for the IRS Foreign Earned Income Tax Worksheet (IRC § 911(f)),
 * including the IRC § 911(f)(2) capital gain excess adjustment when preferential income > Line 15.
 */
export function computeFeitwReference(params: {
  readonly taxableIncomeDollars: WholeDollars;
  readonly netExcludedForeignDollars: WholeDollars;
  readonly qualifiedDividendsDollars: WholeDollars;
  readonly netLtcgDollars: WholeDollars;
  readonly filingStatus: FilingStatus;
  readonly ruleset: TaxYearRuleset;
}): WholeDollars {
  const {
    taxableIncomeDollars,
    netExcludedForeignDollars,
    qualifiedDividendsDollars,
    netLtcgDollars,
    filingStatus,
    ruleset,
  } = params;

  const line1 = maxDollars(ZERO_DOLLARS, taxableIncomeDollars);
  const line2 = maxDollars(ZERO_DOLLARS, netExcludedForeignDollars);
  const line3 = addDollars(line1, line2);
  const prefTotal = addDollars(
    maxDollars(ZERO_DOLLARS, qualifiedDividendsDollars),
    maxDollars(ZERO_DOLLARS, netLtcgDollars)
  );

  if (prefTotal <= 0) {
    const line4 = computeRegularTax(line3, filingStatus, ruleset).taxDollars;
    const line5 = computeRegularTax(line2, filingStatus, ruleset).taxDollars;
    return maxDollars(ZERO_DOLLARS, subDollars(line4, line5));
  }

  const line4 = computeQdcgtw({
    taxableIncomeDollars: line3,
    qualifiedDividendsDollars: maxDollars(ZERO_DOLLARS, qualifiedDividendsDollars),
    capitalGainDistributionsDollars: maxDollars(ZERO_DOLLARS, netLtcgDollars),
    filingStatus,
    ruleset,
  }).line25FinalTaxDollars;

  let line5: WholeDollars;
  if (prefTotal > line1) {
    // IRC § 911(f)(2) capital gain excess: preferential income exceeding Line 15 taxable income
    const capGainExcess = minDollars(line2, subDollars(prefTotal, line1));
    const excessQd = minDollars(capGainExcess, maxDollars(ZERO_DOLLARS, qualifiedDividendsDollars));
    const excessLtcg = subDollars(capGainExcess, excessQd);
    line5 = computeQdcgtw({
      taxableIncomeDollars: line2,
      qualifiedDividendsDollars: excessQd,
      capitalGainDistributionsDollars: excessLtcg,
      filingStatus,
      ruleset,
    }).line25FinalTaxDollars;
  } else {
    line5 = computeRegularTax(line2, filingStatus, ruleset).taxDollars;
  }

  return maxDollars(ZERO_DOLLARS, subDollars(line4, line5));
}

/**
 * Pure reference evaluator for multi-basket Form 1116 Foreign Tax Credit:
 * - Separate `GENERAL`, `PASSIVE`, and `FOREIGN_BRANCH` baskets
 * - IRC § 904(j) `$300` / `$600` direct passive credit bypass
 * - IRC § 901(j) sanctioned-country disallowance
 * - Form 2555 Line 12 proportional tax scale-down
 * - Schedule 1-A Part V Senior Deduction Line 18 denominator add-back
 * - 10-year FIFO carryforward expiration & consumption
 * - Offset strictly limited to regular income tax (Form 1040 Line 16, excluding AMT, NIIT, and Form 8959).
 */
export function computeForm1116Reference(params: {
  readonly input: TaxIRReturnInput;
  readonly ruleset: TaxYearRuleset;
  readonly form2555: ComputedForm2555Tier3;
  readonly taxableIncomeLine15Dollars: WholeDollars;
  readonly seniorDeductionLine18AddBackDollars: WholeDollars;
  readonly regularTaxBeforeCreditsLine16Dollars: WholeDollars;
  readonly worldwideGrossIncomeDollars?: WholeDollars;
  readonly apportionableDeductionsLine3aDollars?: WholeDollars;
}): ComputedForm1116Tier3 {
  const {
    input,
    ruleset,
    form2555,
    taxableIncomeLine15Dollars,
    seniorDeductionLine18AddBackDollars,
    regularTaxBeforeCreditsLine16Dollars,
  } = params;

  const slice = input.form1116;
  if (slice === undefined || slice.baskets.length === 0) {
    return Object.freeze({
      isAttached: false,
      usedSec904jDirectCreditBypass: false,
      deductionInsteadOfCreditApplied: false,
      schedule3Line1ForeignTaxCreditDollars: ZERO_DOLLARS,
      totalCreditableForeignTaxDollars: ZERO_DOLLARS,
      totalExcessCreditCarryforwardOutDollars: ZERO_DOLLARS,
      seniorDeductionLine18AddBackDollars: ZERO_DOLLARS,
      baskets: Object.freeze([]),
    });
  }

  if (slice.electDeductionInsteadOfCreditInd) {
    return Object.freeze({
      isAttached: false,
      usedSec904jDirectCreditBypass: false,
      deductionInsteadOfCreditApplied: true,
      schedule3Line1ForeignTaxCreditDollars: ZERO_DOLLARS,
      totalCreditableForeignTaxDollars: ZERO_DOLLARS,
      totalExcessCreditCarryforwardOutDollars: ZERO_DOLLARS,
      seniorDeductionLine18AddBackDollars: ZERO_DOLLARS,
      baskets: Object.freeze([]),
    });
  }

  const ftcRules = ruleset.foreignTaxCredit;
  const sec904jCap = ftcRules.sec904jDirectCreditCapByStatus[input.header.filingStatus].value;
  const carryforwardYears = ftcRules.carryforwardYears.value;
  const worldwideDenominatorLine18Dollars = addDollars(
    maxDollars(ZERO_DOLLARS, taxableIncomeLine15Dollars),
    maxDollars(ZERO_DOLLARS, seniorDeductionLine18AddBackDollars)
  );

  // Total qualifying Form 2555 foreign earned income for Line 12 scale-down denominator
  const totalQualifyingForeignEarnedCents = sumCents(
    (input.form2555 ?? [])
      .filter((f) =>
        form2555.filings.some((cf) => cf.owner === f.owner && cf.qualifies)
      )
      .map((f) =>
        addCents(
          f.foreignEmployerWagesCents,
          f.foreignSelfEmploymentIncomeCents,
          f.employerProvidedHousingCents
        )
      )
  );
  const totalExcludedDollars = form2555.totalNetExcludedForMagiAndFeitwDollars;
  const excludedLine45Dollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(ZERO_DOLLARS, form2555.schedule1Line8dExclusionDollars)
  );
  const totalForeignEarnedDollars = roundCentsToDollars(totalQualifyingForeignEarnedCents);

  const sortedBaskets = [...slice.baskets].sort(
    (a, b) =>
      FORM1116_INCOME_CATEGORIES.indexOf(a.incomeCategoryCd) -
      FORM1116_INCOME_CATEGORIES.indexOf(b.incomeCategoryCd)
  );

  // Check IRC § 904(j) direct passive credit bypass eligibility
  const allPassive = sortedBaskets.every((b) => b.incomeCategoryCd === 'PASSIVE');
  const hasAnyCarryforward = sortedBaskets.some((b) => b.priorCarryforwards.length > 0);
  const hasAnySpecialItem = sortedBaskets.some((b) =>
    b.items.some(
      (i) => i.isSanctionedSec901jCountryInd || i.isForeignEarnedIncomeSubjectTo2555Ind
    )
  );
  const totalRawTaxesAllDollars = roundCentsToDollars(
    sumCents(
      sortedBaskets.flatMap((b) => b.items.map((i) => i.foreignTaxesPaidOrAccruedCents))
    )
  );

  if (
    slice.electDirectCreditSec904jInd &&
    allPassive &&
    !hasAnyCarryforward &&
    !hasAnySpecialItem &&
    totalRawTaxesAllDollars <= sec904jCap
  ) {
    const directCredit = minDollars(
      totalRawTaxesAllDollars,
      maxDollars(ZERO_DOLLARS, regularTaxBeforeCreditsLine16Dollars)
    );
    return Object.freeze({
      isAttached: false,
      usedSec904jDirectCreditBypass: true,
      deductionInsteadOfCreditApplied: false,
      schedule3Line1ForeignTaxCreditDollars: directCredit,
      totalCreditableForeignTaxDollars: totalRawTaxesAllDollars,
      totalExcessCreditCarryforwardOutDollars: ZERO_DOLLARS,
      seniorDeductionLine18AddBackDollars: ZERO_DOLLARS,
      baskets: Object.freeze([]),
    });
  }

  const totalNonSanctionedForeignGrossDollars = roundCentsToDollars(
    sumCents(
      sortedBaskets.flatMap((b) =>
        b.items
          .filter((i) => !i.isSanctionedSec901jCountryInd)
          .map((i) => i.grossForeignIncomeCents)
      )
    )
  );
  const apportionableLine3aDollars = maxDollars(
    ZERO_DOLLARS,
    params.apportionableDeductionsLine3aDollars ?? ZERO_DOLLARS
  );
  const worldwideGrossLine3eDollars = maxDollars(
    maxDollars(ZERO_DOLLARS, params.worldwideGrossIncomeDollars ?? ZERO_DOLLARS),
    addDollars(totalNonSanctionedForeignGrossDollars, excludedLine45Dollars)
  );

  let remainingTaxCapacity = maxDollars(ZERO_DOLLARS, regularTaxBeforeCreditsLine16Dollars);
  let totalCredit = ZERO_DOLLARS;
  let totalCreditable = ZERO_DOLLARS;
  let totalCarryforwardOut = ZERO_DOLLARS;
  const computedBaskets: ComputedForm1116BasketTier3[] = [];

  for (const basket of sortedBaskets) {
    const nonSanctionedItems = basket.items.filter((i) => !i.isSanctionedSec901jCountryInd);
    const grossForeignIncomeDollars = roundCentsToDollars(
      sumCents(nonSanctionedItems.map((i) => i.grossForeignIncomeCents))
    );
    const definitelyRelatedDollars = roundCentsToDollars(
      sumCents(nonSanctionedItems.map((i) => i.definitelyRelatedDeductionsCents))
    );

    // IRS Form 1116 Lines 3a–3g ratable deduction apportionment (including Form 2555 excluded income).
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
        ? addDollars(grossForeignIncomeDollars, excludedLine45Dollars)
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

    let rawForeignTaxesPaidDollars = ZERO_DOLLARS;
    let form2555DisallowedTaxesDollars = ZERO_DOLLARS;
    let sec901jSanctionedDisallowedTaxesDollars = ZERO_DOLLARS;

    for (const item of basket.items) {
      const itemTaxDollars = roundCentsToDollars(item.foreignTaxesPaidOrAccruedCents);
      rawForeignTaxesPaidDollars = addDollars(rawForeignTaxesPaidDollars, itemTaxDollars);

      if (item.isSanctionedSec901jCountryInd) {
        sec901jSanctionedDisallowedTaxesDollars = addDollars(
          sec901jSanctionedDisallowedTaxesDollars,
          itemTaxDollars
        );
      } else if (
        item.isForeignEarnedIncomeSubjectTo2555Ind &&
        form2555.isAttached &&
        totalExcludedDollars > 0 &&
        totalForeignEarnedDollars > 0
      ) {
        const clampedNum = minDollars(totalExcludedDollars, totalForeignEarnedDollars);
        const disallowed = multiplyDollarsByRationalToDollars(
          itemTaxDollars,
          BigInt(clampedNum),
          BigInt(totalForeignEarnedDollars)
        );
        form2555DisallowedTaxesDollars = addDollars(form2555DisallowedTaxesDollars, disallowed);
      }
    }

    const creditableCurrentTaxesDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(
        rawForeignTaxesPaidDollars,
        addDollars(form2555DisallowedTaxesDollars, sec901jSanctionedDisallowedTaxesDollars)
      )
    );

    // 10-year FIFO carryover pool
    const sortedCarryovers = [...basket.priorCarryforwards].sort(
      (a, b) => a.originTaxYear - b.originTaxYear
    );
    let priorCarryoverAvailableDollars = ZERO_DOLLARS;
    let expiredCarryoverDollars = ZERO_DOLLARS;
    for (const co of sortedCarryovers) {
      const coDollars = roundCentsToDollars(co.remainingCarryforwardCents);
      if (input.taxYear - co.originTaxYear > carryforwardYears) {
        expiredCarryoverDollars = addDollars(expiredCarryoverDollars, coDollars);
      } else {
        priorCarryoverAvailableDollars = addDollars(priorCarryoverAvailableDollars, coDollars);
      }
    }

    const effectiveNumerator = minDollars(foreignTaxableIncomeDollars, worldwideDenominatorLine18Dollars);
    const ftcLimitationDollars =
      worldwideDenominatorLine18Dollars > 0 && effectiveNumerator > 0
        ? multiplyDollarsByRationalToDollars(
            maxDollars(ZERO_DOLLARS, regularTaxBeforeCreditsLine16Dollars),
            BigInt(effectiveNumerator),
            BigInt(worldwideDenominatorLine18Dollars)
          )
        : ZERO_DOLLARS;

    const effectiveLimitWithCapacity = minDollars(ftcLimitationDollars, remainingTaxCapacity);
    const currentApplied = minDollars(creditableCurrentTaxesDollars, effectiveLimitWithCapacity);
    const roomForCarryover = subDollars(effectiveLimitWithCapacity, currentApplied);
    const priorCarryoverAppliedDollars = minDollars(priorCarryoverAvailableDollars, roomForCarryover);
    const allowableBasketCreditDollars = addDollars(currentApplied, priorCarryoverAppliedDollars);

    const unusedCurrent = subDollars(creditableCurrentTaxesDollars, currentApplied);
    const carrybackDollars = roundCentsToDollars(basket.carrybackToPriorYearCents);
    const currentToCarryforward = maxDollars(ZERO_DOLLARS, subDollars(unusedCurrent, carrybackDollars));
    const remainingPriorCarryover = subDollars(
      priorCarryoverAvailableDollars,
      priorCarryoverAppliedDollars
    );
    const carryforwardOutDollars = addDollars(remainingPriorCarryover, currentToCarryforward);

    remainingTaxCapacity = subDollars(remainingTaxCapacity, allowableBasketCreditDollars);
    totalCredit = addDollars(totalCredit, allowableBasketCreditDollars);
    totalCreditable = addDollars(totalCreditable, creditableCurrentTaxesDollars);
    totalCarryforwardOut = addDollars(totalCarryforwardOut, carryforwardOutDollars);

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
  }

  return Object.freeze({
    isAttached: true,
    usedSec904jDirectCreditBypass: false,
    deductionInsteadOfCreditApplied: false,
    schedule3Line1ForeignTaxCreditDollars: totalCredit,
    totalCreditableForeignTaxDollars: totalCreditable,
    totalExcessCreditCarryforwardOutDollars: totalCarryforwardOut,
    seniorDeductionLine18AddBackDollars,
    baskets: Object.freeze(computedBaskets),
  });
}

/**
 * Pure reference evaluator for Form 8938 (FATCA Specified Foreign Financial Assets).
 */
export function computeForm8938Reference(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  form2555?: ComputedForm2555Tier3
): ComputedForm8938Tier3 {
  const { filingStatus } = input.header;
  const abroadThresholdApplied =
    input.form8938?.qualifiesAbroadThresholdInd ??
    Boolean(input.header.residesAbroadInd || form2555?.isAttached);

  const fatca = ruleset.fatcaForm8938;
  const thresholdYearEndDollars = (
    abroadThresholdApplied
      ? fatca.abroadYearEndThresholdByStatus[filingStatus]
      : fatca.domesticYearEndThresholdByStatus[filingStatus]
  ).value;
  const thresholdAnyDayDollars = (
    abroadThresholdApplied
      ? fatca.abroadAnyDayThresholdByStatus[filingStatus]
      : fatca.domesticAnyDayThresholdByStatus[filingStatus]
  ).value;

  const assets = input.form8938?.assets ?? [];
  if (assets.length === 0) {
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

  const totalMaxCents = sumCents(assets.map((a) => a.maxValueCents));
  const totalYearEndCents = sumCents(assets.map((a) => a.yearEndValueCents));
  const totalTaxItemsCents = sumCents(
    assets.map((a) =>
      addCents(
        a.taxItemInterestCents,
        a.taxItemDividendsCents,
        a.taxItemRoyaltiesOrOtherCents,
        a.taxItemGainsOrLossesCents
      )
    )
  );

  let partIDepositAndCustodialCount = 0;
  let partIIOtherAssetsCount = 0;
  for (const asset of assets) {
    if (asset.assetClass === 'DEPOSIT_ACCOUNT' || asset.assetClass === 'CUSTODIAL_ACCOUNT') {
      partIDepositAndCustodialCount += 1;
    } else {
      partIIOtherAssetsCount += 1;
    }
  }

  const isAttached =
    totalYearEndCents > dollarsToCents(thresholdYearEndDollars) ||
    totalMaxCents > dollarsToCents(thresholdAnyDayDollars);
  const requiresFbarWarning =
    isAttached || totalMaxCents > FBAR_THRESHOLD_CENTS || totalYearEndCents > FBAR_THRESHOLD_CENTS;

  return Object.freeze({
    isAttached,
    abroadThresholdApplied,
    totalMaxValueDollars: roundCentsToDollars(totalMaxCents),
    totalYearEndValueDollars: roundCentsToDollars(totalYearEndCents),
    thresholdYearEndDollars,
    thresholdAnyDayDollars,
    requiresFbarWarning,
    partIDepositAndCustodialCount,
    partIIOtherAssetsCount,
    partIIITotalTaxItemsDollars: roundCentsToDollars(totalTaxItemsCents),
  });
}

/**
 * Pure reference evaluator for Form 8606 Parts I–II (Nondeductible IRAs & Backdoor Roth Pro-Rata).
 */
export function computeForm8606Reference(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear)
): ComputedForm8606Tier3 {
  const rawFilings = input.form8606;
  if (rawFilings === undefined || rawFilings.length === 0) {
    return Object.freeze({
      isAttached: false,
      filings: Object.freeze([]),
      totalTaxableIraAdditionDollars: ZERO_DOLLARS,
      totalEndingBasisCarryforwardDollars: ZERO_DOLLARS,
    });
  }

  const f8606Rules = ruleset.form8606;
  const sorted = [...rawFilings].sort((a, b) => ownerSortOrder(a.owner) - ownerSortOrder(b.owner));
  const filings: ComputedForm8606IndividualTier3[] = [];

  for (const filing of sorted) {
    const ownerAgeBand =
      filing.owner === 'SPOUSE' ? input.header.spouseAgeBand : input.header.taxpayerAgeBand;
    const isAge50Plus = filing.age50OrOlderInd ?? isAge50OrOlderFromBand(ownerAgeBand);
    const annualIraContributionLimitDollars = isAge50Plus
      ? addDollars(
          f8606Rules.iraAnnualContributionLimitUnder50Dollars.value,
          f8606Rules.iraCatchUpAge50Dollars.value
        )
      : f8606Rules.iraAnnualContributionLimitUnder50Dollars.value;

    const nondeductibleContributionsDollars = roundCentsToDollars(
      filing.nondeductibleContributionsCents
    );
    const excessNondeductibleContributionDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(nondeductibleContributionsDollars, annualIraContributionLimitDollars)
    );
    const priorYearTotalBasisDollars = roundCentsToDollars(filing.priorYearTotalBasisCents);
    const totalBasisAvailableDollars = addDollars(
      nondeductibleContributionsDollars,
      priorYearTotalBasisDollars
    );
    const line4 = minDollars(
      roundCentsToDollars(filing.contributionsMadeBetweenJan1AndFilingDeadlineCents),
      nondeductibleContributionsDollars
    );
    const line5 = subDollars(totalBasisAvailableDollars, line4);
    const yearEndTradSepSimpleValueDollars = roundCentsToDollars(
      filing.yearEndTradSepSimpleIraValueCents
    );
    const nonConversionDistributionsDollars = roundCentsToDollars(
      filing.totalNonConversionDistributionsCents
    );
    const rothConversionsDollars = roundCentsToDollars(filing.totalRothConversionsCents);
    const totalDistributionsAndConversionsDollars = addDollars(
      nonConversionDistributionsDollars,
      rothConversionsDollars
    );
    const line9 = addDollars(yearEndTradSepSimpleValueDollars, totalDistributionsAndConversionsDollars);

    let line10NontaxableRatioScaled100k = 0;
    let nontaxablePortionOfDistributionsAndConversionsDollars = ZERO_DOLLARS;
    let taxableRothConversionDollars = ZERO_DOLLARS;
    let taxableIraDistributionsAdditionDollars = ZERO_DOLLARS;
    let endingBasisCarryforwardDollars = totalBasisAvailableDollars;

    if (totalDistributionsAndConversionsDollars > 0) {
      const rawRatio = roundRationalHalfUp(BigInt(line5) * FORM8606_RATIO_SCALE, BigInt(line9));
      const clampedRatio =
        rawRatio > FORM8606_RATIO_SCALE ? FORM8606_RATIO_SCALE : rawRatio < 0n ? 0n : rawRatio;
      line10NontaxableRatioScaled100k = Number(clampedRatio);

      const rawNontaxableConv = minDollars(
        rothConversionsDollars,
        multiplyDollarsByRationalToDollars(rothConversionsDollars, clampedRatio, FORM8606_RATIO_SCALE)
      );
      const rawNontaxableNonConv = minDollars(
        nonConversionDistributionsDollars,
        multiplyDollarsByRationalToDollars(
          nonConversionDistributionsDollars,
          clampedRatio,
          FORM8606_RATIO_SCALE
        )
      );
      const nontaxableConv = minDollars(rawNontaxableConv, line5);
      const nontaxableNonConv = minDollars(rawNontaxableNonConv, subDollars(line5, nontaxableConv));

      nontaxablePortionOfDistributionsAndConversionsDollars = addDollars(
        nontaxableConv,
        nontaxableNonConv
      );
      taxableRothConversionDollars = subDollars(rothConversionsDollars, nontaxableConv);
      taxableIraDistributionsAdditionDollars = addDollars(
        subDollars(nonConversionDistributionsDollars, nontaxableNonConv),
        taxableRothConversionDollars
      );
      endingBasisCarryforwardDollars = subDollars(
        totalBasisAvailableDollars,
        nontaxablePortionOfDistributionsAndConversionsDollars
      );
    }

    filings.push(
      Object.freeze({
        owner: filing.owner,
        nondeductibleContributionsDollars,
        priorYearTotalBasisDollars,
        totalBasisAvailableDollars,
        yearEndTradSepSimpleValueDollars,
        totalDistributionsAndConversionsDollars,
        line10NontaxableRatioScaled100k,
        nontaxablePortionOfDistributionsAndConversionsDollars,
        taxableIraDistributionsAdditionDollars,
        taxableRothConversionDollars,
        endingBasisCarryforwardDollars,
        annualIraContributionLimitDollars,
        excessNondeductibleContributionDollars,
      })
    );
  }

  return Object.freeze({
    isAttached: filings.some(
      (f) => f.nondeductibleContributionsDollars > 0 || f.totalDistributionsAndConversionsDollars > 0
    ),
    filings: Object.freeze(filings),
    totalTaxableIraAdditionDollars: addDollars(
      ...filings.map((f) => f.taxableIraDistributionsAdditionDollars)
    ),
    totalEndingBasisCarryforwardDollars: addDollars(
      ...filings.map((f) => f.endingBasisCarryforwardDollars)
    ),
  });
}

function evaluateTier3LintCodes(params: {
  readonly input: TaxIRReturnInput;
  readonly form2555: ComputedForm2555Tier3;
  readonly form1116: ComputedForm1116Tier3;
  readonly form8938: ComputedForm8938Tier3;
  readonly form8606: ComputedForm8606Tier3;
  readonly taxComputationMethod: TaxComputationMethod;
  readonly hasQualifyingChildren: boolean;
}): readonly LintCode[] {
  const {
    input,
    form2555,
    form1116,
    form8938,
    form8606,
    taxComputationMethod,
    hasQualifyingChildren,
  } = params;
  const codes: LintCode[] = [];

  for (const f of form2555.filings) {
    if (f.disqualificationReason === 'US_GOVT_EMPLOYER') {
      codes.push('ERR_FORM_2555_US_GOVT_DISQUALIFIED');
    } else if (f.disqualificationReason === 'INSUFFICIENT_QUALIFYING_DAYS') {
      codes.push('ERR_FORM_2555_PPT_DAYS_BELOW_330');
    } else if (f.disqualificationReason === 'REVOKED_WITHIN_5_YEARS') {
      codes.push('ERR_FORM_2555_REVOKED_WITHIN_5_YEARS');
    }
  }
  if (form2555.isAttached && taxComputationMethod === 'FEITW') {
    codes.push('INFO_FORM_2555_FEITW_STACKING_APPLIED');
  }
  if (form2555.barsRefundableActc && hasQualifyingChildren) {
    codes.push('INFO_FORM_2555_ACTC_BARRED');
  }
  if (input.selfEmployment?.exemptTotalizationInd) {
    codes.push('INFO_TOTALIZATION_SE_EXEMPTION_APPLIED');
  }

  if (form1116.baskets.some((b) => b.sec901jSanctionedDisallowedTaxesDollars > 0)) {
    codes.push('ERR_FORM_1116_SEC901J_SANCTIONED_COUNTRY');
  }
  if (form1116.usedSec904jDirectCreditBypass) {
    codes.push('INFO_FORM_1116_SEC904J_DIRECT_BYPASS');
  }
  if (form1116.baskets.some((b) => b.form2555DisallowedTaxesDollars > 0)) {
    codes.push('INFO_FORM_1116_FORM2555_SCALEDOWN_APPLIED');
  }
  if (form1116.totalExcessCreditCarryforwardOutDollars > 0) {
    codes.push('INFO_FORM_1116_CARRYOVER_GENERATED');
  }

  if (form8938.isAttached) {
    codes.push('INFO_FORM_8938_THRESHOLD_MET');
  }
  if (
    form8938.requiresFbarWarning ||
    form8938.isAttached ||
    input.scheduleB?.fbarFilingRequiredInd ||
    (input.scheduleB?.maxAggregateForeignAccountValueCents ?? ZERO_CENTS) > FBAR_THRESHOLD_CENTS
  ) {
    codes.push('WARN_FBAR_REQUIRED');
  }

  if (form8606.filings.some((f) => f.taxableRothConversionDollars > 0)) {
    codes.push('WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION');
  }
  if (form8606.filings.some((f) => f.excessNondeductibleContributionDollars > 0)) {
    codes.push('ERR_FORM_8606_EXCESS_IRA_CONTRIBUTION');
  }

  return Object.freeze([...new Set(codes)]);
}

/**
 * End-to-end standalone Tier 0 + Tier 1 + Tier 2 + Tier 3 pure reference evaluator
 * composing `@taxir/calc` public Tier 0/1/2 engines with Tier 3 reference evaluators.
 *
 * Matches live `@taxir/calc` `calculateReturn` to `$0` exact parity on domestic returns
 * while also executing full Form 2555, FEITW, Form 1116, Form 8938, and Form 8606 wiring.
 */
export function evaluateTier3ReferenceReturn(
  rawInput: TaxIRReturnInputRaw | TaxIRReturnInput
): Tier3ReferenceReturnResult {
  const input = TaxIRReturnInputSchema.parse(rawInput);
  const ruleset = getRuleset(input.taxYear);
  const roundingMode = 'irs_whole_dollar' as const;

  const line1aWages = roundCentsToDollars(sumCents(input.income.w2.map((w) => w.box1WagesCents)));
  const line2aTaxExemptInterest = roundCentsToDollars(
    addCents(
      sumCents(input.income.interest1099.map((i) => i.box8TaxExemptInterestCents)),
      sumCents(input.income.dividends1099.map((d) => d.box12ExemptInterestDividendsCents))
    )
  );
  const line2bTaxableInterest = roundCentsToDollars(
    sumCents(
      input.income.interest1099.map((i) =>
        addCents(i.box1InterestIncomeCents, i.box3UsSavingsBondsTreasuryCents)
      )
    )
  );
  const earlyWithdrawalPenaltyDollars = roundCentsToDollars(
    sumCents(input.income.interest1099.map((i) => i.box2EarlyWithdrawalPenaltyCents))
  );
  const line3aQualifiedDividends = roundCentsToDollars(
    sumCents(input.income.dividends1099.map((d) => d.box1bQualifiedDividendsCents))
  );
  const line3bOrdinaryDividends = roundCentsToDollars(
    sumCents(input.income.dividends1099.map((d) => d.box1aOrdinaryDividendsCents))
  );
  const divCapGainDistOnly = roundCentsToDollars(
    sumCents(input.income.dividends1099.map((d) => d.box2aTotalCapitalGainDistributionsCents))
  );

  const form1099R = compute1099RTier1(input, roundingMode);
  const form8606 = computeForm8606Reference(input, ruleset);
  const reconciledIra = reconcileIraLine4WithForm8606(input, form1099R, form8606, roundingMode);
  const line4aIraDistributions = reconciledIra.line4aIraDistributionsDollars;
  const line4bTaxableIraDistributions = reconciledIra.line4bTaxableIraDistributionsDollars;

  const form8949Result = computeForm8949Tier1(input, ruleset);
  const initialSchD = computeScheduleDTier1(input, ruleset, form8949Result.summary);
  const line7aCapitalGainDistributions = initialSchD.isAttached
    ? initialSchD.form1040Line7aCapitalGainOrLossDollars
    : divCapGainDistOnly;

  const scheduleC = computeScheduleCTier1(input, ruleset);
  const scheduleSE = computeScheduleSETier1(input, ruleset, scheduleC);
  const form8889 = computeForm8889Tier1(input, ruleset);
  const form2555 = computeForm2555Reference(input, ruleset);

  const schEResult = computeScheduleETier2(input, ruleset);
  const f8582Result = computeForm8582Tier2(input, ruleset, schEResult, { roundingMode });

  let reProNonPassiveNetDollars: WholeDollars = ZERO_DOLLARS;
  for (const detail of schEResult.propertyDetails) {
    if (detail.propertyType !== 'ROYALTIES' && detail.realEstateProfessionalInd) {
      let effectiveNet = detail.netIncomeOrLossBeforePalDollars;
      if (effectiveNet > 0 && detail.priorYearUnallowedLossDollars > 0) {
        const absorbed = minDollars(effectiveNet, detail.priorYearUnallowedLossDollars);
        effectiveNet = subDollars(effectiveNet, absorbed);
      }
      reProNonPassiveNetDollars = addDollars(reProNonPassiveNetDollars, effectiveNet);
    }
  }
  const netPassiveRentalAndRoyaltiesForNiitDollars = subDollars(
    f8582Result.netScheduleEToSchedule1Line5Dollars,
    reProNonPassiveNetDollars
  );

  const sch1Line3 = scheduleC.totalNetProfitOrLossDollars;
  const sch1Line5 = f8582Result.netScheduleEToSchedule1Line5Dollars;
  const sch1Line8d = form2555.schedule1Line8dExclusionDollars;
  const sch1Line8f = form8889.taxableDistributionsDollars;
  const sch1Line10 = addDollars(sch1Line3, sch1Line5, sch1Line8d, sch1Line8f);
  const sch1Line13 = form8889.deductibleHsaContributionDollars;
  const sch1Line15 = scheduleSE.halfSeDeductionDollars;
  const sch1Line16 = scheduleSE.sepContributionDeductionDollars;
  const sch1Line17 = scheduleSE.seHealthInsuranceDeductionDollars;
  const sch1Line18 = earlyWithdrawalPenaltyDollars;
  const sch1Line24j = form2555.schedule1Line24jHousingDeductionDollars;
  const sch1Line26 = addDollars(
    sch1Line13,
    sch1Line15,
    sch1Line16,
    sch1Line17,
    sch1Line18,
    sch1Line24j
  );
  const sch1Attached =
    scheduleC.isAttached ||
    sch1Line5 !== 0 ||
    sch1Line8d !== 0 ||
    sch1Line8f > 0 ||
    sch1Line26 > 0;

  const schedule1: ComputedSchedule1Tier1 = Object.freeze({
    isAttached: sch1Attached,
    line3BusinessIncomeOrLossDollars: sch1Line3,
    line5RentalRealEstateRoyaltiesDollars: sch1Line5,
    line8dForeignEarnedIncomeExclusionDollars: sch1Line8d,
    line8fTaxableHsaDistributionsDollars: sch1Line8f,
    line10TotalAdditionalIncomeDollars: sch1Line10,
    line13HsaDeductionDollars: sch1Line13,
    line15DeductiblePartOfSeTaxDollars: sch1Line15,
    line16SepSimpleQualifiedPlansDollars: sch1Line16,
    line17SelfEmployedHealthInsuranceDollars: sch1Line17,
    line18EarlyWithdrawalPenaltyDollars: sch1Line18,
    line24jForeignHousingDeductionDollars: sch1Line24j,
    line26TotalAdjustmentsDollars: sch1Line26,
  });

  const form8938 = computeForm8938Reference(input, ruleset, form2555);
  const partIIIFbarRequired =
    Boolean(input.scheduleB?.fbarFilingRequiredInd) ||
    (input.scheduleB?.maxAggregateForeignAccountValueCents ?? ZERO_CENTS) > FBAR_THRESHOLD_CENTS ||
    form8938.requiresFbarWarning;
  const partIIIHasForeignAccounts =
    Boolean(input.scheduleB?.hasForeignAccounts) ||
    partIIIFbarRequired ||
    (input.scheduleB?.foreignAccountCountryCds.length ?? 0) > 0 ||
    (input.scheduleB?.maxAggregateForeignAccountValueCents ?? ZERO_CENTS) > 0 ||
    form8938.isAttached;
  const partIIIHasForeignTrust = Boolean(input.scheduleB?.hasForeignTrust);

  const schBThresholdDollars =
    ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value;
  const scheduleB: ComputedScheduleBTier0 = Object.freeze({
    isAttached:
      line2bTaxableInterest > schBThresholdDollars ||
      line3bOrdinaryDividends > schBThresholdDollars ||
      partIIIHasForeignAccounts ||
      partIIIFbarRequired ||
      partIIIHasForeignTrust,
    partITotalInterestDollars: line2bTaxableInterest,
    partIITotalDividendsDollars: line3bOrdinaryDividends,
    partIIIHasForeignAccounts,
    partIIIFbarRequired,
    partIIIHasForeignTrust,
  });

  const line9TotalIncome = addDollars(
    line1aWages,
    line2bTaxableInterest,
    line3bOrdinaryDividends,
    line4bTaxableIraDistributions,
    form1099R.line5bTaxablePensionsAnnuitiesDollars,
    line7aCapitalGainDistributions,
    sch1Line10
  );
  const line10AdjustmentsToIncome = sch1Line26;
  const line11AdjustedGrossIncome = subDollars(line9TotalIncome, line10AdjustmentsToIncome);

  const magiWithForm2555AddBack = addDollars(
    line11AdjustedGrossIncome,
    form2555.totalNetExcludedForMagiAndFeitwDollars
  );

  const dependentEarnedIncome = addDollars(
    line1aWages,
    maxDollars(
      ZERO_DOLLARS,
      subDollars(scheduleC.totalNetProfitOrLossDollars, scheduleSE.halfSeDeductionDollars)
    )
  );
  const qbiNetCapGain = addDollars(
    line3aQualifiedDividends,
    initialSchD.isAttached
      ? minDollars(
          maxDollars(ZERO_DOLLARS, initialSchD.netLongTermGainOrLossDollars),
          maxDollars(ZERO_DOLLARS, initialSchD.combinedNetGainOrLossDollars)
        )
      : maxDollars(ZERO_DOLLARS, line7aCapitalGainDistributions)
  );

  const pass3 = computePass3DeductionsTier1({
    input,
    ruleset,
    agiDollars: line11AdjustedGrossIncome,
    magiDollars: magiWithForm2555AddBack,
    form2555ExcludedDollars: form2555.totalNetExcludedForMagiAndFeitwDollars,
    earnedIncomeDollars: dependentEarnedIncome,
    computeQbiDeduction: (tiBeforeQbi) =>
      computeForm8995Tier1(input, ruleset, scheduleC, scheduleSE, tiBeforeQbi, qbiNetCapGain)
        .qbiDeductionDollars,
  });

  const tiBeforeQbi = maxDollars(
    ZERO_DOLLARS,
    subDollars(
      line11AdjustedGrossIncome,
      addDollars(
        pass3.line12eDeductionDollars,
        pass3.line12fNonItemizerCharitableDollars,
        pass3.line13aSchedule1APartVDollars
      )
    )
  );
  const form8995 = computeForm8995Tier1(
    input,
    ruleset,
    scheduleC,
    scheduleSE,
    tiBeforeQbi,
    qbiNetCapGain
  );

  const unflooredTaxableIncome = subDollars(
    line11AdjustedGrossIncome,
    pass3.line14TotalDeductionsDollars
  );
  const line15TaxableIncome = maxDollars(ZERO_DOLLARS, unflooredTaxableIncome);

  const finalSchD = computeScheduleDTier1(input, ruleset, form8949Result.summary, {
    unflooredTaxableIncomeDollars: unflooredTaxableIncome,
  });

  const qdcgtwCapGain = finalSchD.isAttached
    ? minDollars(
        maxDollars(ZERO_DOLLARS, finalSchD.netLongTermGainOrLossDollars),
        maxDollars(ZERO_DOLLARS, finalSchD.combinedNetGainOrLossDollars)
      )
    : maxDollars(ZERO_DOLLARS, line7aCapitalGainDistributions);
  const hasPreferentialIncome =
    line15TaxableIncome > 0 && (line3aQualifiedDividends > 0 || qdcgtwCapGain > 0);

  let line16Tax = ZERO_DOLLARS;
  let taxComputationMethod: TaxComputationMethod = 'TAX_TABLE';

  if (
    form2555.isAttached &&
    form2555.totalNetExcludedForMagiAndFeitwDollars > 0 &&
    line15TaxableIncome > 0
  ) {
    line16Tax = computeFeitwReference({
      taxableIncomeDollars: line15TaxableIncome,
      netExcludedForeignDollars: form2555.totalNetExcludedForMagiAndFeitwDollars,
      qualifiedDividendsDollars: line3aQualifiedDividends,
      netLtcgDollars: qdcgtwCapGain,
      filingStatus: input.header.filingStatus,
      ruleset,
    });
    taxComputationMethod = 'FEITW';
  } else if (line15TaxableIncome > 0 && finalSchD.requiresScheduleDTaxWorksheet) {
    const ws = computeScheduleDTaxWorksheet({
      taxableIncomeDollars: line15TaxableIncome,
      qualifiedDividendsDollars: line3aQualifiedDividends,
      scheduleDLine15Dollars: finalSchD.netLongTermGainOrLossDollars,
      scheduleDLine16Dollars: finalSchD.combinedNetGainOrLossDollars,
      scheduleDLine18Dollars: finalSchD.collectibles28PctGainDollars,
      scheduleDLine19Dollars: finalSchD.unrecapturedSec1250GainDollars,
      filingStatus: input.header.filingStatus,
      ruleset,
    });
    line16Tax = ws.line47FinalTaxDollars;
    taxComputationMethod = 'SCHEDULE_D_TAX_WORKSHEET';
  } else if (hasPreferentialIncome) {
    const qdcgtw = computeQdcgtw({
      taxableIncomeDollars: line15TaxableIncome,
      qualifiedDividendsDollars: line3aQualifiedDividends,
      capitalGainDistributionsDollars: qdcgtwCapGain,
      filingStatus: input.header.filingStatus,
      ruleset,
    });
    line16Tax = qdcgtw.line25FinalTaxDollars;
    taxComputationMethod = 'QDCGTW';
  } else {
    const reg = computeRegularTax(line15TaxableIncome, input.header.filingStatus, ruleset);
    line16Tax = reg.taxDollars;
    taxComputationMethod = reg.method;
  }

  // Pass 5: Form 1116 FTC (on Form 1040 Line 16) -> Form 6251 AMT -> Schedule 8812 Credit Limit Worksheet A
  const worldwideGrossIncomeDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(line9TotalIncome, form2555.schedule1Line8dExclusionDollars)
  );
  const form1116 = computeForm1116Reference({
    input,
    ruleset,
    form2555,
    taxableIncomeLine15Dollars: line15TaxableIncome,
    seniorDeductionLine18AddBackDollars: pass3.schedule1APartV.allowableSeniorDeductionDollars,
    regularTaxBeforeCreditsLine16Dollars: line16Tax,
    worldwideGrossIncomeDollars,
    apportionableDeductionsLine3aDollars:
      pass3.selectedMethod === 'STANDARD'
        ? addDollars(pass3.line12eDeductionDollars, pass3.line12fNonItemizerCharitableDollars)
        : pass3.line12eDeductionDollars,
  });
  const line20Schedule3NonrefundableCredits = form1116.schedule3Line1ForeignTaxCreditDollars;

  const form6251 = computeForm6251Tier2({
    input,
    ruleset,
    roundingMode,
    agiDollars: line11AdjustedGrossIncome,
    pass3,
    scheduleD: finalSchD.summary,
    line3aQualifiedDividendsDollars: line3aQualifiedDividends,
    line7aCapitalGainDistributionsDollars: line7aCapitalGainDistributions,
    regularTaxLine16Dollars: line16Tax,
    form1116,
    form2555,
    worldwideGrossIncomeDollars,
  });
  const line17Schedule2PartITax = form6251.amtTaxLine11Dollars;
  const line18TaxPlusSchedule2 = addDollars(line16Tax, line17Schedule2PartITax);

  const regularTaxAfterFtcDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(line18TaxPlusSchedule2, line20Schedule3NonrefundableCredits)
  );

  // Schedule 8812 Credit Limit Worksheet A receives regularTaxAfterFtcDollars AND Form 2555 ACTC bar!
  const schedule8812 = computeSchedule8812Tier1(
    input,
    ruleset,
    magiWithForm2555AddBack,
    dependentEarnedIncome,
    regularTaxAfterFtcDollars,
    form2555.barsRefundableActc
  );
  const line19ChildTaxCredit = schedule8812.nonrefundableCreditLine19Dollars;
  const line21TotalCredits = addDollars(line19ChildTaxCredit, line20Schedule3NonrefundableCredits);
  const line22TaxAfterCredits = maxDollars(
    ZERO_DOLLARS,
    subDollars(line18TaxPlusSchedule2, line21TotalCredits)
  );

  // Pass 6: SE, Form 8959, Form 8960 (with IRC § 1411(d)(1) Form 2555 Line 13 MAGI add-back)
  const form8959 = computeForm8959Tier2({
    input,
    ruleset,
    roundingMode,
    scheduleSE,
  });
  const form8960 = computeForm8960Tier2({
    input,
    ruleset,
    roundingMode,
    agiDollars: line11AdjustedGrossIncome,
    taxableInterestDollars: line2bTaxableInterest,
    ordinaryDividendsDollars: line3bOrdinaryDividends,
    capitalGainDistributionsDollars: line7aCapitalGainDistributions,
    scheduleD: finalSchD.summary,
    scheduleE: schEResult.summary,
    form8582: f8582Result.summary,
    scheduleA: pass3.scheduleA,
    netPassiveRentalAndRoyaltiesDollars: netPassiveRentalAndRoyaltiesForNiitDollars,
    form2555ExcludedDollars: computeForm2555NiitMagiAddBackDollars(form2555),
  });

  const sch2Line4 = scheduleSE.totalSelfEmploymentTaxDollars;
  const sch2Line11 = form8959.totalAdditionalMedicareTaxLine18Dollars;
  const sch2Line12 = form8960.netInvestmentIncomeTaxLine17Dollars;
  const sch2Line17c = form8889.additionalTaxLine17bDollars;
  const sch2Line21 = addDollars(sch2Line4, sch2Line11, sch2Line12, sch2Line17c);
  const schedule2: ComputedSchedule2Tier1 = Object.freeze({
    isAttached: line17Schedule2PartITax > 0 || sch2Line21 > 0,
    line1AmtTaxDollars: line17Schedule2PartITax,
    line3PartITotalDollars: line17Schedule2PartITax,
    line4SelfEmploymentTaxDollars: sch2Line4,
    line11AdditionalMedicareTaxDollars: sch2Line11,
    line12NetInvestmentIncomeTaxDollars: sch2Line12,
    ...(sch2Line17c > 0 ? { line17cHsaAdditionalTaxDollars: sch2Line17c } : {}),
    line21TotalOtherTaxesDollars: sch2Line21,
  });

  const line23OtherTaxes = sch2Line21;
  const line24TotalTax = addDollars(line22TaxAfterCredits, line23OtherTaxes);

  // Pass 7: Payments & Schedule 3
  const line25aWithheldW2 = roundCentsToDollars(
    sumCents(input.income.w2.map((w) => w.box2FedTaxWithheldCents))
  );
  const line25bWithheld1099 = roundCentsToDollars(
    addCents(
      sumCents(input.income.interest1099.map((i) => i.box4FedTaxWithheldCents)),
      sumCents(input.income.dividends1099.map((d) => d.box4FedTaxWithheldCents)),
      sumCents(input.income.retirement1099R.map((r) => r.box4FedTaxWithheldCents))
    )
  );
  const line25cWithheldOther = addDollars(
    roundCentsToDollars(input.payments.otherFederalWithholdingCents),
    form8959.excessBox6MedicareWithholdingCreditLine24Dollars
  );
  const line25dTotalWithheld = addDollars(
    line25aWithheldW2,
    line25bWithheld1099,
    line25cWithheldOther
  );
  const line26EstimatedTaxPayments = roundCentsToDollars(
    addCents(
      input.payments.estimatedTaxPaymentsCents,
      input.payments.appliedPriorYearOverpaymentCents
    )
  );

  const effectiveExtensionPaymentCents =
    input.payments.extensionPaymentCents > 0
      ? input.payments.extensionPaymentCents
      : (input.extension4868?.amountPaidWithExtensionCents ?? ZERO_CENTS);
  const sch3Result = computeSchedule3Tier0({
    w2s: input.income.w2,
    extensionPaymentCents: effectiveExtensionPaymentCents,
    ruleset,
    roundingMode,
  });
  const line1ForeignTaxCreditDollars = line20Schedule3NonrefundableCredits;
  const line8TotalNonrefundableCreditsDollars = line20Schedule3NonrefundableCredits;
  const schedule3: ComputedSchedule3Tier0 = Object.freeze({
    ...sch3Result.schedule3,
    isAttached:
      sch3Result.schedule3.isAttached || line8TotalNonrefundableCreditsDollars > 0,
    line1ForeignTaxCreditDollars,
    line8TotalNonrefundableCreditsDollars,
  });

  const line28AdditionalChildTaxCredit = schedule8812.additionalChildTaxCreditLine28Dollars;
  const preExtensionPaymentsFor4868 = addDollars(
    line25dTotalWithheld,
    line26EstimatedTaxPayments,
    line28AdditionalChildTaxCredit,
    sch3Result.schedule3.line11ExcessSocialSecurityWithheldDollars
  );
  const form4868 = computeForm4868Tier2({
    input,
    ruleset,
    roundingMode,
    totalTaxLine24Dollars: line24TotalTax,
    totalPaymentsExcludingExtensionDollars: preExtensionPaymentsFor4868,
  });

  const line31Schedule3Line15Payments = schedule3.line15TotalOtherPaymentsDollars;
  const line32TotalOtherPayments = addDollars(
    line28AdditionalChildTaxCredit,
    line31Schedule3Line15Payments
  );
  const line33TotalPayments = addDollars(
    line25dTotalWithheld,
    line26EstimatedTaxPayments,
    line32TotalOtherPayments
  );
  const line34Overpaid =
    line33TotalPayments > line24TotalTax
      ? subDollars(line33TotalPayments, line24TotalTax)
      : ZERO_DOLLARS;
  const line35aRefunded = line34Overpaid;
  const line37AmountYouOwe =
    line24TotalTax > line33TotalPayments
      ? subDollars(line24TotalTax, line33TotalPayments)
      : ZERO_DOLLARS;

  const f1040: ComputedForm1040Tier0 = Object.freeze({
    line1aWages,
    line1zTotalWages: line1aWages,
    line2aTaxExemptInterest,
    line2bTaxableInterest,
    line3aQualifiedDividends,
    line3bOrdinaryDividends,
    line4aIraDistributions,
    line4bTaxableIraDistributions,
    line5aPensionsAnnuities: form1099R.line5aPensionsAnnuitiesDollars,
    line5bTaxablePensionsAnnuities: form1099R.line5bTaxablePensionsAnnuitiesDollars,
    line7aCapitalGainDistributions,
    line8AdditionalIncome: sch1Line10,
    line9TotalIncome,
    line10AdjustmentsToIncome,
    line11AdjustedGrossIncome,
    line12eStandardDeduction: pass3.line12eDeductionDollars,
    line12eDeductionMethod: pass3.selectedMethod,
    line12fNonItemizerCharitableDeduction: pass3.line12fNonItemizerCharitableDollars,
    line13aSchedule1APartV: pass3.line13aSchedule1APartVDollars,
    line13aSchedule1ATotal: pass3.line13aSchedule1APartVDollars,
    line13bQbiDeduction: pass3.line13bQbiDeductionDollars,
    line14TotalDeductions: pass3.line14TotalDeductionsDollars,
    line15TaxableIncome,
    line16Tax,
    line17Schedule2PartITax,
    line18TaxPlusSchedule2,
    line19ChildTaxCredit,
    line20Schedule3NonrefundableCredits,
    line21TotalCredits,
    line22TaxAfterCredits,
    line23OtherTaxes,
    line24TotalTax,
    line25aWithheldW2,
    line25bWithheld1099,
    line25cWithheldOther,
    line25dTotalWithheld,
    line26EstimatedTaxPayments,
    line28AdditionalChildTaxCredit,
    line31Schedule3Line15Payments,
    line32TotalOtherPayments,
    line33TotalPayments,
    line34Overpaid,
    line35aRefunded,
    line37AmountYouOwe,
    taxComputationMethod,
  });

  const attachedFormsList: FormId[] = ['F1040'];
  if (scheduleB.isAttached) attachedFormsList.push('SCH_B');
  if (schedule3.isAttached) attachedFormsList.push('SCH_3');
  if (schedule1.isAttached) attachedFormsList.push('SCH_1');
  if (pass3.schedule1APartV.isAttached) attachedFormsList.push('SCH_1A');
  if (schedule2.isAttached) attachedFormsList.push('SCH_2');
  if (pass3.scheduleA.isAttached) attachedFormsList.push('SCH_A');
  if (scheduleC.isAttached) attachedFormsList.push('SCH_C');
  if (finalSchD.isAttached) attachedFormsList.push('SCH_D');
  if (schEResult.summary.isAttached) attachedFormsList.push('SCH_E');
  if (scheduleSE.isAttached) attachedFormsList.push('SCH_SE');
  if (schedule8812.isAttached) attachedFormsList.push('SCH_8812');
  if (form8949Result.summary.isAttached) attachedFormsList.push('F8949');
  if (form8995.isAttached) {
    attachedFormsList.push(form8995.formUsed === 'F8995A' ? 'F8995A' : 'F8995');
  }
  if (form8889.isAttached) attachedFormsList.push('F8889');
  if (f8582Result.summary.isAttached) attachedFormsList.push('F8582');
  if (form8959.isAttached) attachedFormsList.push('F8959');
  if (form8960.isAttached) attachedFormsList.push('F8960');
  if (form6251.isAttached) attachedFormsList.push('F6251');
  if (form4868.isAttached) attachedFormsList.push('F4868');
  if (form2555.isAttached) attachedFormsList.push('F2555');
  if (form1116.isAttached) attachedFormsList.push('F1116');
  if (form8938.isAttached) attachedFormsList.push('F8938');
  if (form8606.isAttached) attachedFormsList.push('F8606');

  const tier3LintCodes = evaluateTier3LintCodes({
    input,
    form2555,
    form1116,
    form8938,
    form8606,
    taxComputationMethod,
    hasQualifyingChildren: schedule8812.qualifyingChildrenUnder17Count > 0,
  });

  return Object.freeze({
    taxYear: input.taxYear,
    filingStatus: input.header.filingStatus,
    forms: Object.freeze({
      f1040,
      scheduleB,
      schedule1,
      schedule2,
      schedule3,
      scheduleA: pass3.scheduleA,
      schedule1APartV: pass3.schedule1APartV,
      pass3,
      scheduleC,
      scheduleSE,
      form8995,
      schedule8812,
      form8889,
      form1099R,
      form8949: form8949Result.summary,
      scheduleD: finalSchD.summary,
      scheduleE: schEResult.summary,
      form8582: f8582Result.summary,
      form8959,
      form8960,
      form6251,
      form4868,
      form2555,
      form1116,
      form8938,
      form8606,
    }),
    attachedForms: Object.freeze(attachedFormsList),
    tier3LintCodes,
  });
}

// ---------------------------------------------------------------------------
// Pure-Literal Zero-Arithmetic Expected Snapshot Constructors
// ---------------------------------------------------------------------------

function makeF1040Expected(fields: {
  readonly line1aWages?: number;
  readonly line1zTotalWages?: number;
  readonly line2aTaxExemptInterest?: number;
  readonly line2bTaxableInterest?: number;
  readonly line3aQualifiedDividends?: number;
  readonly line3bOrdinaryDividends?: number;
  readonly line4aIraDistributions?: number;
  readonly line4bTaxableIraDistributions?: number;
  readonly line5aPensionsAnnuities?: number;
  readonly line5bTaxablePensionsAnnuities?: number;
  readonly line7aCapitalGainDistributions?: number;
  readonly line8AdditionalIncome?: number;
  readonly line9TotalIncome?: number;
  readonly line10AdjustmentsToIncome?: number;
  readonly line11AdjustedGrossIncome?: number;
  readonly line12eStandardDeduction?: number;
  readonly line12eDeductionMethod?: 'STANDARD' | 'ITEMIZED';
  readonly line12fNonItemizerCharitableDeduction?: number;
  readonly line13aSchedule1APartV?: number;
  readonly line13bQbiDeduction?: number;
  readonly line14TotalDeductions?: number;
  readonly line15TaxableIncome?: number;
  readonly line16Tax?: number;
  readonly line17Schedule2PartITax?: number;
  readonly line18TaxPlusSchedule2?: number;
  readonly line19ChildTaxCredit?: number;
  readonly line20Schedule3NonrefundableCredits?: number;
  readonly line21TotalCredits?: number;
  readonly line22TaxAfterCredits?: number;
  readonly line23OtherTaxes?: number;
  readonly line24TotalTax?: number;
  readonly line25aWithheldW2?: number;
  readonly line25bWithheld1099?: number;
  readonly line25cWithheldOther?: number;
  readonly line25dTotalWithheld?: number;
  readonly line26EstimatedTaxPayments?: number;
  readonly line28AdditionalChildTaxCredit?: number;
  readonly line31Schedule3Line15Payments?: number;
  readonly line32TotalOtherPayments?: number;
  readonly line33TotalPayments?: number;
  readonly line34Overpaid?: number;
  readonly line35aRefunded?: number;
  readonly line37AmountYouOwe?: number;
  readonly taxComputationMethod: TaxComputationMethod;
}): ComputedForm1040Tier0 {
  return Object.freeze({
    line1aWages: wholeDollars(fields.line1aWages ?? 0),
    line1zTotalWages: wholeDollars(fields.line1zTotalWages ?? 0),
    line2aTaxExemptInterest: wholeDollars(fields.line2aTaxExemptInterest ?? 0),
    line2bTaxableInterest: wholeDollars(fields.line2bTaxableInterest ?? 0),
    line3aQualifiedDividends: wholeDollars(fields.line3aQualifiedDividends ?? 0),
    line3bOrdinaryDividends: wholeDollars(fields.line3bOrdinaryDividends ?? 0),
    line4aIraDistributions: wholeDollars(fields.line4aIraDistributions ?? 0),
    line4bTaxableIraDistributions: wholeDollars(fields.line4bTaxableIraDistributions ?? 0),
    line5aPensionsAnnuities: wholeDollars(fields.line5aPensionsAnnuities ?? 0),
    line5bTaxablePensionsAnnuities: wholeDollars(fields.line5bTaxablePensionsAnnuities ?? 0),
    line7aCapitalGainDistributions: wholeDollars(fields.line7aCapitalGainDistributions ?? 0),
    line8AdditionalIncome: wholeDollars(fields.line8AdditionalIncome ?? 0),
    line9TotalIncome: wholeDollars(fields.line9TotalIncome ?? 0),
    line10AdjustmentsToIncome: wholeDollars(fields.line10AdjustmentsToIncome ?? 0),
    line11AdjustedGrossIncome: wholeDollars(fields.line11AdjustedGrossIncome ?? 0),
    line12eStandardDeduction: wholeDollars(fields.line12eStandardDeduction ?? 0),
    line12eDeductionMethod: fields.line12eDeductionMethod ?? 'STANDARD',
    line12fNonItemizerCharitableDeduction: wholeDollars(
      fields.line12fNonItemizerCharitableDeduction ?? 0
    ),
    line13aSchedule1APartV: wholeDollars(fields.line13aSchedule1APartV ?? 0),
    line13aSchedule1ATotal: wholeDollars(fields.line13aSchedule1APartV ?? 0),
    line13bQbiDeduction: wholeDollars(fields.line13bQbiDeduction ?? 0),
    line14TotalDeductions: wholeDollars(fields.line14TotalDeductions ?? 0),
    line15TaxableIncome: wholeDollars(fields.line15TaxableIncome ?? 0),
    line16Tax: wholeDollars(fields.line16Tax ?? 0),
    line17Schedule2PartITax: wholeDollars(fields.line17Schedule2PartITax ?? 0),
    line18TaxPlusSchedule2: wholeDollars(fields.line18TaxPlusSchedule2 ?? 0),
    line19ChildTaxCredit: wholeDollars(fields.line19ChildTaxCredit ?? 0),
    line20Schedule3NonrefundableCredits: wholeDollars(
      fields.line20Schedule3NonrefundableCredits ?? 0
    ),
    line21TotalCredits: wholeDollars(fields.line21TotalCredits ?? 0),
    line22TaxAfterCredits: wholeDollars(fields.line22TaxAfterCredits ?? 0),
    line23OtherTaxes: wholeDollars(fields.line23OtherTaxes ?? 0),
    line24TotalTax: wholeDollars(fields.line24TotalTax ?? 0),
    line25aWithheldW2: wholeDollars(fields.line25aWithheldW2 ?? 0),
    line25bWithheld1099: wholeDollars(fields.line25bWithheld1099 ?? 0),
    line25cWithheldOther: wholeDollars(fields.line25cWithheldOther ?? 0),
    line25dTotalWithheld: wholeDollars(fields.line25dTotalWithheld ?? 0),
    line26EstimatedTaxPayments: wholeDollars(fields.line26EstimatedTaxPayments ?? 0),
    line28AdditionalChildTaxCredit: wholeDollars(fields.line28AdditionalChildTaxCredit ?? 0),
    line31Schedule3Line15Payments: wholeDollars(fields.line31Schedule3Line15Payments ?? 0),
    line32TotalOtherPayments: wholeDollars(fields.line32TotalOtherPayments ?? 0),
    line33TotalPayments: wholeDollars(fields.line33TotalPayments ?? 0),
    line34Overpaid: wholeDollars(fields.line34Overpaid ?? 0),
    line35aRefunded: wholeDollars(fields.line35aRefunded ?? 0),
    line37AmountYouOwe: wholeDollars(fields.line37AmountYouOwe ?? 0),
    taxComputationMethod: fields.taxComputationMethod,
  });
}

function makeScheduleBExpected(fields?: {
  readonly isAttached?: boolean;
  readonly partITotalInterestDollars?: number;
  readonly partIITotalDividendsDollars?: number;
  readonly partIIIHasForeignAccounts?: boolean;
  readonly partIIIFbarRequired?: boolean;
  readonly partIIIHasForeignTrust?: boolean;
}): ComputedScheduleBTier0 {
  return Object.freeze({
    isAttached: fields?.isAttached ?? false,
    partITotalInterestDollars: wholeDollars(fields?.partITotalInterestDollars ?? 0),
    partIITotalDividendsDollars: wholeDollars(fields?.partIITotalDividendsDollars ?? 0),
    partIIIHasForeignAccounts: fields?.partIIIHasForeignAccounts ?? false,
    partIIIFbarRequired: fields?.partIIIFbarRequired ?? false,
    partIIIHasForeignTrust: fields?.partIIIHasForeignTrust ?? false,
  });
}

function makeSchedule1Expected(fields?: {
  readonly isAttached?: boolean;
  readonly line3BusinessIncomeOrLossDollars?: number;
  readonly line5RentalRealEstateRoyaltiesDollars?: number;
  readonly line8dForeignEarnedIncomeExclusionDollars?: number;
  readonly line8fTaxableHsaDistributionsDollars?: number;
  readonly line10TotalAdditionalIncomeDollars?: number;
  readonly line13HsaDeductionDollars?: number;
  readonly line15DeductiblePartOfSeTaxDollars?: number;
  readonly line16SepSimpleQualifiedPlansDollars?: number;
  readonly line17SelfEmployedHealthInsuranceDollars?: number;
  readonly line18EarlyWithdrawalPenaltyDollars?: number;
  readonly line24jForeignHousingDeductionDollars?: number;
  readonly line26TotalAdjustmentsDollars?: number;
}): ComputedSchedule1Tier1 {
  return Object.freeze({
    isAttached: fields?.isAttached ?? false,
    line3BusinessIncomeOrLossDollars: wholeDollars(fields?.line3BusinessIncomeOrLossDollars ?? 0),
    line5RentalRealEstateRoyaltiesDollars: wholeDollars(
      fields?.line5RentalRealEstateRoyaltiesDollars ?? 0
    ),
    line8dForeignEarnedIncomeExclusionDollars: wholeDollars(
      fields?.line8dForeignEarnedIncomeExclusionDollars ?? 0
    ),
    line8fTaxableHsaDistributionsDollars: wholeDollars(
      fields?.line8fTaxableHsaDistributionsDollars ?? 0
    ),
    line10TotalAdditionalIncomeDollars: wholeDollars(
      fields?.line10TotalAdditionalIncomeDollars ?? 0
    ),
    line13HsaDeductionDollars: wholeDollars(fields?.line13HsaDeductionDollars ?? 0),
    line15DeductiblePartOfSeTaxDollars: wholeDollars(
      fields?.line15DeductiblePartOfSeTaxDollars ?? 0
    ),
    line16SepSimpleQualifiedPlansDollars: wholeDollars(
      fields?.line16SepSimpleQualifiedPlansDollars ?? 0
    ),
    line17SelfEmployedHealthInsuranceDollars: wholeDollars(
      fields?.line17SelfEmployedHealthInsuranceDollars ?? 0
    ),
    line18EarlyWithdrawalPenaltyDollars: wholeDollars(
      fields?.line18EarlyWithdrawalPenaltyDollars ?? 0
    ),
    line24jForeignHousingDeductionDollars: wholeDollars(
      fields?.line24jForeignHousingDeductionDollars ?? 0
    ),
    line26TotalAdjustmentsDollars: wholeDollars(fields?.line26TotalAdjustmentsDollars ?? 0),
  });
}

function makeSchedule2Expected(fields?: {
  readonly isAttached?: boolean;
  readonly line1AmtTaxDollars?: number;
  readonly line3PartITotalDollars?: number;
  readonly line4SelfEmploymentTaxDollars?: number;
  readonly line11AdditionalMedicareTaxDollars?: number;
  readonly line12NetInvestmentIncomeTaxDollars?: number;
  readonly line21TotalOtherTaxesDollars?: number;
}): ComputedSchedule2Tier1 {
  return Object.freeze({
    isAttached: fields?.isAttached ?? false,
    line1AmtTaxDollars: wholeDollars(fields?.line1AmtTaxDollars ?? 0),
    line3PartITotalDollars: wholeDollars(fields?.line3PartITotalDollars ?? 0),
    line4SelfEmploymentTaxDollars: wholeDollars(fields?.line4SelfEmploymentTaxDollars ?? 0),
    line11AdditionalMedicareTaxDollars: wholeDollars(
      fields?.line11AdditionalMedicareTaxDollars ?? 0
    ),
    line12NetInvestmentIncomeTaxDollars: wholeDollars(
      fields?.line12NetInvestmentIncomeTaxDollars ?? 0
    ),
    line21TotalOtherTaxesDollars: wholeDollars(fields?.line21TotalOtherTaxesDollars ?? 0),
  });
}

function makeSchedule3Expected(fields?: {
  readonly isAttached?: boolean;
  readonly line1ForeignTaxCreditDollars?: number;
  readonly line8TotalNonrefundableCreditsDollars?: number;
  readonly line10ExtensionPaymentDollars?: number;
  readonly line11ExcessSocialSecurityWithheldDollars?: number;
  readonly line15TotalOtherPaymentsDollars?: number;
}): ComputedSchedule3Tier0 {
  return Object.freeze({
    isAttached: fields?.isAttached ?? false,
    line1ForeignTaxCreditDollars: wholeDollars(fields?.line1ForeignTaxCreditDollars ?? 0),
    line8TotalNonrefundableCreditsDollars: wholeDollars(
      fields?.line8TotalNonrefundableCreditsDollars ?? 0
    ),
    line10ExtensionPaymentDollars: wholeDollars(fields?.line10ExtensionPaymentDollars ?? 0),
    line11ExcessSocialSecurityWithheldDollars: wholeDollars(
      fields?.line11ExcessSocialSecurityWithheldDollars ?? 0
    ),
    line15TotalOtherPaymentsDollars: wholeDollars(fields?.line15TotalOtherPaymentsDollars ?? 0),
  });
}

function makeSchedule8812Expected(fields?: {
  readonly isAttached?: boolean;
  readonly qualifyingChildrenUnder17Count?: number;
  readonly otherDependentsCount?: number;
  readonly initialCreditDollars?: number;
  readonly phaseoutReductionDollars?: number;
  readonly creditAfterPhaseoutDollars?: number;
  readonly nonrefundableCreditLine19Dollars?: number;
  readonly additionalChildTaxCreditLine28Dollars?: number;
}): ComputedSchedule8812Tier1 {
  return Object.freeze({
    isAttached: fields?.isAttached ?? false,
    qualifyingChildrenUnder17Count: fields?.qualifyingChildrenUnder17Count ?? 0,
    otherDependentsCount: fields?.otherDependentsCount ?? 0,
    initialCreditDollars: wholeDollars(fields?.initialCreditDollars ?? 0),
    phaseoutReductionDollars: wholeDollars(fields?.phaseoutReductionDollars ?? 0),
    creditAfterPhaseoutDollars: wholeDollars(fields?.creditAfterPhaseoutDollars ?? 0),
    nonrefundableCreditLine19Dollars: wholeDollars(fields?.nonrefundableCreditLine19Dollars ?? 0),
    additionalChildTaxCreditLine28Dollars: wholeDollars(
      fields?.additionalChildTaxCreditLine28Dollars ?? 0
    ),
  });
}

function makeForm8960Expected(fields: {
  readonly isAttached?: boolean;
  readonly filingThresholdDollars: number;
  readonly netInvestmentIncomeDollars?: number;
  readonly magiWithForm2555AddBackDollars: number;
  readonly excessMagiOverThresholdDollars?: number;
  readonly taxableNiiBaseDollars?: number;
  readonly netInvestmentIncomeTaxLine17Dollars?: number;
}): ComputedForm8960Tier2 {
  return Object.freeze({
    isAttached: fields.isAttached ?? false,
    filingThresholdDollars: wholeDollars(fields.filingThresholdDollars),
    netInvestmentIncomeDollars: wholeDollars(fields.netInvestmentIncomeDollars ?? 0),
    magiWithForm2555AddBackDollars: wholeDollars(fields.magiWithForm2555AddBackDollars),
    excessMagiOverThresholdDollars: wholeDollars(fields.excessMagiOverThresholdDollars ?? 0),
    taxableNiiBaseDollars: wholeDollars(fields.taxableNiiBaseDollars ?? 0),
    netInvestmentIncomeTaxLine17Dollars: wholeDollars(
      fields.netInvestmentIncomeTaxLine17Dollars ?? 0
    ),
  });
}

function makeForm2555Filing(fields: {
  readonly owner: OwnerRole;
  readonly qualifies?: boolean;
  readonly disqualificationReason?: ComputedForm2555IndividualTier3['disqualificationReason'];
  readonly housingLocalityCd: ComputedForm2555IndividualTier3['housingLocalityCd'];
  readonly qualifyingDaysInTaxYear: number;
  readonly proratedMaxExclusionDollars?: number;
  readonly foreignEarnedIncomeExclusionDollars?: number;
  readonly proratedHousingBaseDollars?: number;
  readonly proratedHousingLimitDollars?: number;
  readonly housingExclusionDollars?: number;
  readonly housingDeductionDollars?: number;
  readonly disallowedAllocableDeductionsDollars?: number;
  readonly netExcludedForeignIncomeDollars?: number;
}): ComputedForm2555IndividualTier3 {
  return Object.freeze({
    owner: fields.owner,
    qualifies: fields.qualifies ?? true,
    disqualificationReason: fields.disqualificationReason ?? 'NONE',
    housingLocalityCd: fields.housingLocalityCd,
    qualifyingDaysInTaxYear: fields.qualifyingDaysInTaxYear,
    proratedMaxExclusionDollars: wholeDollars(fields.proratedMaxExclusionDollars ?? 0),
    foreignEarnedIncomeExclusionDollars: wholeDollars(
      fields.foreignEarnedIncomeExclusionDollars ?? 0
    ),
    proratedHousingBaseDollars: wholeDollars(fields.proratedHousingBaseDollars ?? 0),
    proratedHousingLimitDollars: wholeDollars(fields.proratedHousingLimitDollars ?? 0),
    housingExclusionDollars: wholeDollars(fields.housingExclusionDollars ?? 0),
    housingDeductionDollars: wholeDollars(fields.housingDeductionDollars ?? 0),
    disallowedAllocableDeductionsDollars: wholeDollars(
      fields.disallowedAllocableDeductionsDollars ?? 0
    ),
    netExcludedForeignIncomeDollars: wholeDollars(fields.netExcludedForeignIncomeDollars ?? 0),
  });
}

function makeForm2555Expected(fields?: {
  readonly isAttached?: boolean;
  readonly filings?: readonly ComputedForm2555IndividualTier3[];
  readonly schedule1Line8dExclusionDollars?: number;
  readonly schedule1Line24jHousingDeductionDollars?: number;
  readonly totalNetExcludedForMagiAndFeitwDollars?: number;
  readonly barsRefundableActc?: boolean;
}): ComputedForm2555Tier3 {
  return Object.freeze({
    isAttached: fields?.isAttached ?? false,
    filings: Object.freeze([...(fields?.filings ?? [])]),
    schedule1Line8dExclusionDollars: wholeDollars(fields?.schedule1Line8dExclusionDollars ?? 0),
    schedule1Line24jHousingDeductionDollars: wholeDollars(
      fields?.schedule1Line24jHousingDeductionDollars ?? 0
    ),
    totalNetExcludedForMagiAndFeitwDollars: wholeDollars(
      fields?.totalNetExcludedForMagiAndFeitwDollars ?? 0
    ),
    barsRefundableActc: fields?.barsRefundableActc ?? false,
  });
}

function makeForm1116Basket(fields: {
  readonly incomeCategoryCd: ComputedForm1116BasketTier3['incomeCategoryCd'];
  readonly grossForeignIncomeDollars?: number;
  readonly allocableDeductionsDollars?: number;
  readonly foreignTaxableIncomeDollars?: number;
  readonly rawForeignTaxesPaidDollars?: number;
  readonly form2555DisallowedTaxesDollars?: number;
  readonly sec901jSanctionedDisallowedTaxesDollars?: number;
  readonly creditableCurrentTaxesDollars?: number;
  readonly priorCarryoverAvailableDollars?: number;
  readonly priorCarryoverAppliedDollars?: number;
  readonly expiredCarryoverDollars?: number;
  readonly worldwideDenominatorLine18Dollars?: number;
  readonly ftcLimitationDollars?: number;
  readonly allowableBasketCreditDollars?: number;
  readonly carryforwardOutDollars?: number;
}): ComputedForm1116BasketTier3 {
  return Object.freeze({
    incomeCategoryCd: fields.incomeCategoryCd,
    grossForeignIncomeDollars: wholeDollars(fields.grossForeignIncomeDollars ?? 0),
    allocableDeductionsDollars: wholeDollars(fields.allocableDeductionsDollars ?? 0),
    foreignTaxableIncomeDollars: wholeDollars(fields.foreignTaxableIncomeDollars ?? 0),
    rawForeignTaxesPaidDollars: wholeDollars(fields.rawForeignTaxesPaidDollars ?? 0),
    form2555DisallowedTaxesDollars: wholeDollars(fields.form2555DisallowedTaxesDollars ?? 0),
    sec901jSanctionedDisallowedTaxesDollars: wholeDollars(
      fields.sec901jSanctionedDisallowedTaxesDollars ?? 0
    ),
    creditableCurrentTaxesDollars: wholeDollars(fields.creditableCurrentTaxesDollars ?? 0),
    priorCarryoverAvailableDollars: wholeDollars(fields.priorCarryoverAvailableDollars ?? 0),
    priorCarryoverAppliedDollars: wholeDollars(fields.priorCarryoverAppliedDollars ?? 0),
    expiredCarryoverDollars: wholeDollars(fields.expiredCarryoverDollars ?? 0),
    worldwideDenominatorLine18Dollars: wholeDollars(fields.worldwideDenominatorLine18Dollars ?? 0),
    ftcLimitationDollars: wholeDollars(fields.ftcLimitationDollars ?? 0),
    allowableBasketCreditDollars: wholeDollars(fields.allowableBasketCreditDollars ?? 0),
    carryforwardOutDollars: wholeDollars(fields.carryforwardOutDollars ?? 0),
  });
}

function makeForm1116Expected(fields?: {
  readonly isAttached?: boolean;
  readonly usedSec904jDirectCreditBypass?: boolean;
  readonly deductionInsteadOfCreditApplied?: boolean;
  readonly schedule3Line1ForeignTaxCreditDollars?: number;
  readonly totalCreditableForeignTaxDollars?: number;
  readonly totalExcessCreditCarryforwardOutDollars?: number;
  readonly seniorDeductionLine18AddBackDollars?: number;
  readonly baskets?: readonly ComputedForm1116BasketTier3[];
}): ComputedForm1116Tier3 {
  return Object.freeze({
    isAttached: fields?.isAttached ?? false,
    usedSec904jDirectCreditBypass: fields?.usedSec904jDirectCreditBypass ?? false,
    deductionInsteadOfCreditApplied: fields?.deductionInsteadOfCreditApplied ?? false,
    schedule3Line1ForeignTaxCreditDollars: wholeDollars(
      fields?.schedule3Line1ForeignTaxCreditDollars ?? 0
    ),
    totalCreditableForeignTaxDollars: wholeDollars(fields?.totalCreditableForeignTaxDollars ?? 0),
    totalExcessCreditCarryforwardOutDollars: wholeDollars(
      fields?.totalExcessCreditCarryforwardOutDollars ?? 0
    ),
    seniorDeductionLine18AddBackDollars: wholeDollars(
      fields?.seniorDeductionLine18AddBackDollars ?? 0
    ),
    baskets: Object.freeze([...(fields?.baskets ?? [])]),
  });
}

function makeForm8938Expected(fields: {
  readonly isAttached?: boolean;
  readonly abroadThresholdApplied?: boolean;
  readonly totalMaxValueDollars?: number;
  readonly totalYearEndValueDollars?: number;
  readonly thresholdYearEndDollars: number;
  readonly thresholdAnyDayDollars: number;
  readonly requiresFbarWarning?: boolean;
  readonly partIDepositAndCustodialCount?: number;
  readonly partIIOtherAssetsCount?: number;
  readonly partIIITotalTaxItemsDollars?: number;
}): ComputedForm8938Tier3 {
  return Object.freeze({
    isAttached: fields.isAttached ?? false,
    abroadThresholdApplied: fields.abroadThresholdApplied ?? false,
    totalMaxValueDollars: wholeDollars(fields.totalMaxValueDollars ?? 0),
    totalYearEndValueDollars: wholeDollars(fields.totalYearEndValueDollars ?? 0),
    thresholdYearEndDollars: wholeDollars(fields.thresholdYearEndDollars),
    thresholdAnyDayDollars: wholeDollars(fields.thresholdAnyDayDollars),
    requiresFbarWarning: fields.requiresFbarWarning ?? false,
    partIDepositAndCustodialCount: fields.partIDepositAndCustodialCount ?? 0,
    partIIOtherAssetsCount: fields.partIIOtherAssetsCount ?? 0,
    partIIITotalTaxItemsDollars: wholeDollars(fields.partIIITotalTaxItemsDollars ?? 0),
  });
}

function makeForm8606Filing(fields: {
  readonly owner: OwnerRole;
  readonly nondeductibleContributionsDollars?: number;
  readonly priorYearTotalBasisDollars?: number;
  readonly totalBasisAvailableDollars?: number;
  readonly yearEndTradSepSimpleValueDollars?: number;
  readonly totalDistributionsAndConversionsDollars?: number;
  readonly line10NontaxableRatioScaled100k?: number;
  readonly nontaxablePortionOfDistributionsAndConversionsDollars?: number;
  readonly taxableIraDistributionsAdditionDollars?: number;
  readonly taxableRothConversionDollars?: number;
  readonly endingBasisCarryforwardDollars?: number;
  readonly annualIraContributionLimitDollars?: number;
  readonly excessNondeductibleContributionDollars?: number;
}): ComputedForm8606IndividualTier3 {
  return Object.freeze({
    owner: fields.owner,
    nondeductibleContributionsDollars: wholeDollars(fields.nondeductibleContributionsDollars ?? 0),
    priorYearTotalBasisDollars: wholeDollars(fields.priorYearTotalBasisDollars ?? 0),
    totalBasisAvailableDollars: wholeDollars(fields.totalBasisAvailableDollars ?? 0),
    yearEndTradSepSimpleValueDollars: wholeDollars(fields.yearEndTradSepSimpleValueDollars ?? 0),
    totalDistributionsAndConversionsDollars: wholeDollars(
      fields.totalDistributionsAndConversionsDollars ?? 0
    ),
    line10NontaxableRatioScaled100k: fields.line10NontaxableRatioScaled100k ?? 0,
    nontaxablePortionOfDistributionsAndConversionsDollars: wholeDollars(
      fields.nontaxablePortionOfDistributionsAndConversionsDollars ?? 0
    ),
    taxableIraDistributionsAdditionDollars: wholeDollars(
      fields.taxableIraDistributionsAdditionDollars ?? 0
    ),
    taxableRothConversionDollars: wholeDollars(fields.taxableRothConversionDollars ?? 0),
    endingBasisCarryforwardDollars: wholeDollars(fields.endingBasisCarryforwardDollars ?? 0),
    annualIraContributionLimitDollars: wholeDollars(fields.annualIraContributionLimitDollars ?? 0),
    excessNondeductibleContributionDollars: wholeDollars(
      fields.excessNondeductibleContributionDollars ?? 0
    ),
  });
}

function makeForm8606Expected(fields?: {
  readonly isAttached?: boolean;
  readonly filings?: readonly ComputedForm8606IndividualTier3[];
  readonly totalTaxableIraAdditionDollars?: number;
  readonly totalEndingBasisCarryforwardDollars?: number;
}): ComputedForm8606Tier3 {
  return Object.freeze({
    isAttached: fields?.isAttached ?? false,
    filings: Object.freeze([...(fields?.filings ?? [])]),
    totalTaxableIraAdditionDollars: wholeDollars(fields?.totalTaxableIraAdditionDollars ?? 0),
    totalEndingBasisCarryforwardDollars: wholeDollars(
      fields?.totalEndingBasisCarryforwardDollars ?? 0
    ),
  });
}

function makeForeignW2(params: {
  readonly ref: string;
  readonly emp: string;
  readonly owner?: OwnerRole;
  readonly wagesDollars: number;
  readonly fedWithheldDollars?: number;
}) {
  return {
    w2_ref: w2Ref(params.ref),
    employer_ref: employerRef(params.emp),
    owner: params.owner ?? ('TAXPAYER' as const),
    box1WagesCents: cents(params.wagesDollars * 100),
    box2FedTaxWithheldCents: cents((params.fedWithheldDollars ?? 0) * 100),
    box3SsWagesCents: ZERO_CENTS,
    box4SsTaxWithheldCents: ZERO_CENTS,
    box5MedicareWagesCents: ZERO_CENTS,
    box6MedicareTaxWithheldCents: ZERO_CENTS,
  };
}

function makeUsW2(params: {
  readonly ref: string;
  readonly emp: string;
  readonly owner?: OwnerRole;
  readonly wagesDollars: number;
  readonly fedWithheldDollars: number;
  readonly oasdiCapDollars?: number;
}) {
  const wagesCents = cents(params.wagesDollars * 100);
  const ssWagesCents = cents(Math.min(params.wagesDollars, params.oasdiCapDollars ?? 184_500) * 100);
  return {
    w2_ref: w2Ref(params.ref),
    employer_ref: employerRef(params.emp),
    owner: params.owner ?? ('TAXPAYER' as const),
    box1WagesCents: wagesCents,
    box2FedTaxWithheldCents: cents(params.fedWithheldDollars * 100),
    box3SsWagesCents: ssWagesCents,
    box4SsTaxWithheldCents: multiplyCentsByRateBps(ssWagesCents, rateBps(620)),
    box5MedicareWagesCents: wagesCents,
    box6MedicareTaxWithheldCents: multiplyCentsByRateBps(wagesCents, rateBps(145)),
  };
}

function buildCase(params: {
  readonly id: string;
  readonly isPrimary: boolean;
  readonly taxYear: TaxYear;
  readonly title: string;
  readonly description: string;
  readonly authorityCitation: string;
  readonly raw: TaxIRReturnInputRaw;
  readonly expected: Stratum5ExpectedSnapshot;
}): Stratum5GoldenCase {
  const input = TaxIRReturnInputSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    ...params.raw,
    taxYear: params.taxYear,
  });
  return {
    id: params.id,
    stratum: 5,
    isPrimary: params.isPrimary,
    taxYear: params.taxYear,
    title: params.title,
    description: params.description,
    authorityCitation: params.authorityCitation,
    input,
    expected: params.expected,
  };
}

// ---------------------------------------------------------------------------
// 14 Curated Primary Stratum 5 Cross-Border & Backdoor Roth Cases (TY 2026)
// ---------------------------------------------------------------------------

export const STRATUM_5_GOLDEN_RETURNS: readonly Stratum5GoldenCase[] = [
  buildCase({
    id: 'S5-01',
    isPrimary: true,
    taxYear: 2026,
    title: 'Full-Year FEIE ($132,900) + Standard Housing + FEITW Stacking',
    description:
      'Single expatriate with $180,000 foreign wages and $35,000 qualified housing expenses (standard $21,264 base / $39,870 cap -> $13,736 housing exclusion + $132,900 FEIE = $146,636 excluded) stacked via FEITW.',
    authorityCitation: 'IRC § 911(a)–(f); Rev. Proc. 2025-32 § 4.39; IRS Notice 2026-25',
    raw: {
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [makeForeignW2({ ref: 'w2_s501', emp: 'emp_s501', wagesDollars: 180_000, fedWithheldDollars: 8_000 })],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_s501'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'DE',
          taxHomeEstablishedDt: '2024-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2024-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(18_000_000),
          qualifiedHousingExpensesCents: cents(3_500_000),
          housingLocalityCd: 'DEFAULT',
          claimsHousingExclusionOrDeductionInd: true,
        },
      ],
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 180_000,
        line1zTotalWages: 180_000,
        line8AdditionalIncome: -146_636,
        line9TotalIncome: 33_364,
        line11AdjustedGrossIncome: 33_364,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 17_264,
        line16Tax: 4_143,
        line18TaxPlusSchedule2: 4_143,
        line22TaxAfterCredits: 4_143,
        line24TotalTax: 4_143,
        line25aWithheldW2: 8_000,
        line25dTotalWithheld: 8_000,
        line33TotalPayments: 8_000,
        line34Overpaid: 3_857,
        line35aRefunded: 3_857,
        taxComputationMethod: 'FEITW',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line8dForeignEarnedIncomeExclusionDollars: -146_636,
        line10TotalAdditionalIncomeDollars: -146_636,
      }),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        magiWithForm2555AddBackDollars: 166_264,
      }),
      form2555: makeForm2555Expected({
        isAttached: true,
        schedule1Line8dExclusionDollars: -146_636,
        totalNetExcludedForMagiAndFeitwDollars: 146_636,
        barsRefundableActc: true,
        filings: [
          makeForm2555Filing({
            owner: 'TAXPAYER',
            housingLocalityCd: 'DEFAULT',
            qualifyingDaysInTaxYear: 365,
            proratedMaxExclusionDollars: 132_900,
            foreignEarnedIncomeExclusionDollars: 132_900,
            proratedHousingBaseDollars: 21_264,
            proratedHousingLimitDollars: 39_870,
            housingExclusionDollars: 13_736,
            netExcludedForeignIncomeDollars: 146_636,
          }),
        ],
      }),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        abroadThresholdApplied: true,
        thresholdYearEndDollars: 200_000,
        thresholdAnyDayDollars: 300_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_1', 'F2555'],
      expectedTier3LintCodes: ['INFO_FORM_2555_FEITW_STACKING_APPLIED'],
    },
  }),
  buildCase({
    id: 'S5-02',
    isPrimary: true,
    taxYear: 2026,
    title: 'Partial-Year PPT (280/365) + London High-Cost Housing ($68,600)',
    description:
      'Single taxpayer qualifying under cross-year 12-month Physical Presence Test with 280 qualifying days in TY 2026, prorated FEIE and London housing cap ($68,600 * 280/365).',
    authorityCitation: 'IRC § 911(b)–(c); IRS Notice 2026-25 (GB_LONDON)',
    raw: {
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [makeForeignW2({ ref: 'w2_s502', emp: 'emp_s502', wagesDollars: 165_000, fedWithheldDollars: 12_000 })],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_s502'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2026-03-26',
          qualificationTest: 'PHYSICAL_PRESENCE',
          pptPeriodStartDt: '2026-03-26',
          pptPeriodEndDt: '2027-03-25',
          qualifyingDaysInTaxYear: 280,
          foreignEmployerWagesCents: cents(16_500_000),
          qualifiedHousingExpensesCents: cents(5_500_000),
          housingLocalityCd: 'GB_LONDON',
          claimsHousingExclusionOrDeductionInd: true,
        },
      ],
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 165_000,
        line1zTotalWages: 165_000,
        line8AdditionalIncome: -138_264,
        line9TotalIncome: 26_736,
        line11AdjustedGrossIncome: 26_736,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 10_636,
        line16Tax: 2_553,
        line18TaxPlusSchedule2: 2_553,
        line22TaxAfterCredits: 2_553,
        line24TotalTax: 2_553,
        line25aWithheldW2: 12_000,
        line25dTotalWithheld: 12_000,
        line33TotalPayments: 12_000,
        line34Overpaid: 9_447,
        line35aRefunded: 9_447,
        taxComputationMethod: 'FEITW',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line8dForeignEarnedIncomeExclusionDollars: -138_264,
        line10TotalAdditionalIncomeDollars: -138_264,
      }),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        magiWithForm2555AddBackDollars: 128_687,
      }),
      form2555: makeForm2555Expected({
        isAttached: true,
        schedule1Line8dExclusionDollars: -138_264,
        totalNetExcludedForMagiAndFeitwDollars: 138_264,
        barsRefundableActc: true,
        filings: [
          makeForm2555Filing({
            owner: 'TAXPAYER',
            housingLocalityCd: 'GB_LONDON',
            qualifyingDaysInTaxYear: 280,
            proratedMaxExclusionDollars: 101_951,
            foreignEarnedIncomeExclusionDollars: 101_951,
            proratedHousingBaseDollars: 16_312,
            proratedHousingLimitDollars: 52_625,
            housingExclusionDollars: 36_313,
            netExcludedForeignIncomeDollars: 138_264,
          }),
        ],
      }),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        abroadThresholdApplied: true,
        thresholdYearEndDollars: 200_000,
        thresholdAnyDayDollars: 300_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_1', 'F2555'],
      expectedTier3LintCodes: ['INFO_FORM_2555_FEITW_STACKING_APPLIED'],
    },
  }),
  buildCase({
    id: 'S5-03',
    isPrimary: true,
    taxYear: 2026,
    title: 'MFJ Dual-Spouse Form 2555 + Zurich High-Cost Housing ($67,218)',
    description:
      'Married Filing Jointly expatriates in Zurich where both spouses claim full-year FEIE ($132,900 each) and Taxpayer claims TY 2026 Zurich high-cost housing ($67,218 cap vs TY 2025 $39,219).',
    authorityCitation: 'IRC § 911(b)(2), (c)(2)(B); IRS Notice 2026-25 (CH_ZURICH)',
    raw: {
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        residesAbroadInd: true,
      },
      income: {
        w2: [
          makeForeignW2({ ref: 'w2_s503_tp', emp: 'emp_s503_a', owner: 'TAXPAYER', wagesDollars: 200_000, fedWithheldDollars: 6_000 }),
          makeForeignW2({ ref: 'w2_s503_sp', emp: 'emp_s503_b', owner: 'SPOUSE', wagesDollars: 150_000, fedWithheldDollars: 4_000 }),
        ],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_s503_a'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'CH',
          taxHomeEstablishedDt: '2023-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2023-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(20_000_000),
          qualifiedHousingExpensesCents: cents(7_000_000),
          housingLocalityCd: 'CH_ZURICH',
          claimsHousingExclusionOrDeductionInd: true,
        },
        {
          owner: 'SPOUSE',
          employer_ref: employerRef('emp_s503_b'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'CH',
          taxHomeEstablishedDt: '2023-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2023-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(15_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 350_000,
        line1zTotalWages: 350_000,
        line8AdditionalIncome: -311_754,
        line9TotalIncome: 38_246,
        line11AdjustedGrossIncome: 38_246,
        line12eStandardDeduction: 32_200,
        line14TotalDeductions: 32_200,
        line15TaxableIncome: 6_046,
        line16Tax: 1_451,
        line18TaxPlusSchedule2: 1_451,
        line22TaxAfterCredits: 1_451,
        line24TotalTax: 1_451,
        line25aWithheldW2: 10_000,
        line25dTotalWithheld: 10_000,
        line33TotalPayments: 10_000,
        line34Overpaid: 8_549,
        line35aRefunded: 8_549,
        taxComputationMethod: 'FEITW',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line8dForeignEarnedIncomeExclusionDollars: -311_754,
        line10TotalAdditionalIncomeDollars: -311_754,
      }),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 250_000,
        magiWithForm2555AddBackDollars: 304_046,
        excessMagiOverThresholdDollars: 54_046,
      }),
      form2555: makeForm2555Expected({
        isAttached: true,
        schedule1Line8dExclusionDollars: -311_754,
        totalNetExcludedForMagiAndFeitwDollars: 311_754,
        barsRefundableActc: true,
        filings: [
          makeForm2555Filing({
            owner: 'TAXPAYER',
            housingLocalityCd: 'CH_ZURICH',
            qualifyingDaysInTaxYear: 365,
            proratedMaxExclusionDollars: 132_900,
            foreignEarnedIncomeExclusionDollars: 132_900,
            proratedHousingBaseDollars: 21_264,
            proratedHousingLimitDollars: 67_218,
            housingExclusionDollars: 45_954,
            netExcludedForeignIncomeDollars: 178_854,
          }),
          makeForm2555Filing({
            owner: 'SPOUSE',
            housingLocalityCd: 'DEFAULT',
            qualifyingDaysInTaxYear: 365,
            proratedMaxExclusionDollars: 132_900,
            foreignEarnedIncomeExclusionDollars: 132_900,
            proratedHousingBaseDollars: 21_264,
            proratedHousingLimitDollars: 39_870,
            netExcludedForeignIncomeDollars: 132_900,
          }),
        ],
      }),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        abroadThresholdApplied: true,
        thresholdYearEndDollars: 400_000,
        thresholdAnyDayDollars: 600_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_1', 'F2555'],
      expectedTier3LintCodes: ['INFO_FORM_2555_FEITW_STACKING_APPLIED'],
    },
  }),
  buildCase({
    id: 'S5-04',
    isPrimary: true,
    taxYear: 2026,
    title: 'FEITW + IRC § 911(f)(2) Capital Gain Excess Stacking ($3,585 Exact)',
    description:
      'Single filer with $132,900 excluded foreign wages and $40,000 capital gain distribution ($23,900 taxable income < $40,000 preferential income), triggering IRC § 911(f)(2) so all $23,900 is taxed at 15% = $3,585.',
    authorityCitation: 'IRC § 911(f)(2); Treas. Reg. § 1.911-6; Form 1040 FEITW',
    raw: {
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [makeForeignW2({ ref: 'w2_s504', emp: 'emp_s504', wagesDollars: 132_900 })],
        dividends1099: [
          {
            payer_ref: payerRef('div_s504'),
            box1aOrdinaryDividendsCents: ZERO_CENTS,
            box2aTotalCapitalGainDistributionsCents: cents(4_000_000),
          },
        ],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_s504'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2023-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2023-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(13_290_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 132_900,
        line1zTotalWages: 132_900,
        line7aCapitalGainDistributions: 40_000,
        line8AdditionalIncome: -132_900,
        line9TotalIncome: 40_000,
        line11AdjustedGrossIncome: 40_000,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 23_900,
        line16Tax: 3_585,
        line18TaxPlusSchedule2: 3_585,
        line22TaxAfterCredits: 3_585,
        line24TotalTax: 3_585,
        line37AmountYouOwe: 3_585,
        taxComputationMethod: 'FEITW',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line8dForeignEarnedIncomeExclusionDollars: -132_900,
        line10TotalAdditionalIncomeDollars: -132_900,
      }),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        netInvestmentIncomeDollars: 40_000,
        magiWithForm2555AddBackDollars: 172_900,
      }),
      form2555: makeForm2555Expected({
        isAttached: true,
        schedule1Line8dExclusionDollars: -132_900,
        totalNetExcludedForMagiAndFeitwDollars: 132_900,
        barsRefundableActc: true,
        filings: [
          makeForm2555Filing({
            owner: 'TAXPAYER',
            housingLocalityCd: 'DEFAULT',
            qualifyingDaysInTaxYear: 365,
            proratedMaxExclusionDollars: 132_900,
            foreignEarnedIncomeExclusionDollars: 132_900,
            proratedHousingBaseDollars: 21_264,
            proratedHousingLimitDollars: 39_870,
            netExcludedForeignIncomeDollars: 132_900,
          }),
        ],
      }),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        abroadThresholdApplied: true,
        thresholdYearEndDollars: 200_000,
        thresholdAnyDayDollars: 300_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_1', 'F2555'],
      expectedTier3LintCodes: ['INFO_FORM_2555_FEITW_STACKING_APPLIED'],
    },
  }),
  buildCase({
    id: 'S5-05',
    isPrimary: true,
    taxYear: 2026,
    title: 'Self-Employed Totalization SE Exemption (GB) + Line 24j Housing Deduction',
    description:
      'Self-employed consultant in the UK with $170,000 Schedule C foreign profit claiming US-UK Totalization SE exemption ($0 SE tax) plus $132,900 FEIE and $18,606 Schedule 1 Line 24j housing deduction.',
    authorityCitation: 'IRC § 911(c)(3); US-UK Totalization Agreement; Schedule 1 Line 24j',
    raw: {
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_s505'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(17_000_000),
          },
        ],
      },
      selfEmployment: {
        exemptTotalizationInd: true,
        totalizationCountryCd: 'GB',
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employerTypeCd: 'SELF_EMPLOYED',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignSelfEmploymentIncomeCents: cents(17_000_000),
          qualifiedHousingExpensesCents: cents(4_500_000),
          housingLocalityCd: 'DEFAULT',
          claimsHousingExclusionOrDeductionInd: true,
        },
      ],
    },
    // Backlog note (M7): IRC § 199A(c)(3)(A)(i) restricts QBI to US-ECI only; ScheduleC currently
    // has no `isForeignBusinessInd` leaf (schema locked at 364 leaves), so Form 8995 computes $479 QBI
    // (20% of $2,394 TI before QBI) -> TI $1,915, Line 16 tax $460.
    expected: {
      f1040: makeF1040Expected({
        line8AdditionalIncome: 37_100,
        line9TotalIncome: 37_100,
        line10AdjustmentsToIncome: 18_606,
        line11AdjustedGrossIncome: 18_494,
        line12eStandardDeduction: 16_100,
        line13bQbiDeduction: 479,
        line14TotalDeductions: 16_579,
        line15TaxableIncome: 1_915,
        line16Tax: 460,
        line18TaxPlusSchedule2: 460,
        line22TaxAfterCredits: 460,
        line24TotalTax: 460,
        line37AmountYouOwe: 460,
        taxComputationMethod: 'FEITW',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line3BusinessIncomeOrLossDollars: 170_000,
        line8dForeignEarnedIncomeExclusionDollars: -132_900,
        line10TotalAdditionalIncomeDollars: 37_100,
        line24jForeignHousingDeductionDollars: 18_606,
        line26TotalAdjustmentsDollars: 18_606,
      }),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        magiWithForm2555AddBackDollars: 151_394,
      }),
      form2555: makeForm2555Expected({
        isAttached: true,
        schedule1Line8dExclusionDollars: -132_900,
        schedule1Line24jHousingDeductionDollars: 18_606,
        totalNetExcludedForMagiAndFeitwDollars: 151_506,
        barsRefundableActc: true,
        filings: [
          makeForm2555Filing({
            owner: 'TAXPAYER',
            housingLocalityCd: 'DEFAULT',
            qualifyingDaysInTaxYear: 365,
            proratedMaxExclusionDollars: 132_900,
            foreignEarnedIncomeExclusionDollars: 132_900,
            proratedHousingBaseDollars: 21_264,
            proratedHousingLimitDollars: 39_870,
            housingDeductionDollars: 18_606,
            netExcludedForeignIncomeDollars: 151_506,
          }),
        ],
      }),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        abroadThresholdApplied: true,
        thresholdYearEndDollars: 200_000,
        thresholdAnyDayDollars: 300_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_1', 'SCH_C', 'F8995', 'F2555'],
      expectedTier3LintCodes: [
        'INFO_FORM_2555_FEITW_STACKING_APPLIED',
        'INFO_TOTALIZATION_SE_EXEMPTION_APPLIED',
      ],
    },
  }),
  buildCase({
    id: 'S5-06',
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 1116 IRC § 904(j) Direct Passive Credit Bypass ($550 <= $600 MFJ)',
    description:
      'MFJ investor with passive foreign dividends and $550 foreign tax paid electing IRC § 904(j) bypass directly onto Schedule 3 Line 1 without attaching Form 1116.',
    authorityCitation: 'IRC § 904(j)(2)(B); Schedule 3 Line 1',
    raw: {
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        w2: [makeUsW2({ ref: 'w2_s506', emp: 'emp_s506', wagesDollars: 140_000, fedWithheldDollars: 14_000 })],
        dividends1099: [
          {
            payer_ref: payerRef('div_s506'),
            box1aOrdinaryDividendsCents: cents(400_000),
            box1bQualifiedDividendsCents: cents(400_000),
            box7ForeignTaxPaidCents: cents(55_000),
            foreignCountryCd: 'CA',
          },
        ],
      },
      form1116: {
        electDirectCreditSec904jInd: true,
        baskets: [
          {
            incomeCategoryCd: 'PASSIVE',
            items: [
              {
                foreignCountryCd: 'CA',
                grossForeignIncomeCents: cents(400_000),
                foreignTaxesPaidOrAccruedCents: cents(55_000),
              },
            ],
          },
        ],
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 140_000,
        line1zTotalWages: 140_000,
        line3aQualifiedDividends: 4_000,
        line3bOrdinaryDividends: 4_000,
        line9TotalIncome: 144_000,
        line11AdjustedGrossIncome: 144_000,
        line12eStandardDeduction: 32_200,
        line14TotalDeductions: 32_200,
        line15TaxableIncome: 111_800,
        line16Tax: 13_740,
        line18TaxPlusSchedule2: 13_740,
        line20Schedule3NonrefundableCredits: 550,
        line21TotalCredits: 550,
        line22TaxAfterCredits: 13_190,
        line24TotalTax: 13_190,
        line25aWithheldW2: 14_000,
        line25dTotalWithheld: 14_000,
        line33TotalPayments: 14_000,
        line34Overpaid: 810,
        line35aRefunded: 810,
        taxComputationMethod: 'QDCGTW',
      }),
      scheduleB: makeScheduleBExpected({
        isAttached: true,
        partIITotalDividendsDollars: 4_000,
      }),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected({
        isAttached: true,
        line1ForeignTaxCreditDollars: 550,
        line8TotalNonrefundableCreditsDollars: 550,
      }),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 250_000,
        netInvestmentIncomeDollars: 4_000,
        magiWithForm2555AddBackDollars: 144_000,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected({
        usedSec904jDirectCreditBypass: true,
        schedule3Line1ForeignTaxCreditDollars: 550,
        totalCreditableForeignTaxDollars: 550,
      }),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 100_000,
        thresholdAnyDayDollars: 150_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_B', 'SCH_3'],
      expectedTier3LintCodes: ['INFO_FORM_1116_SEC904J_DIRECT_BYPASS'],
    },
  }),
  buildCase({
    id: 'S5-07',
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 1116 Multi-Basket (GENERAL + PASSIVE + FOREIGN_BRANCH) & Carryforward',
    description:
      'Single taxpayer with income and foreign taxes across all three separate Form 1116 baskets (GENERAL, PASSIVE, FOREIGN_BRANCH), producing excess credit carryforwards inside the high-tax FOREIGN_BRANCH basket.',
    authorityCitation: 'IRC § 904(d)(1); Form 1116 Schedule B',
    raw: {
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeUsW2({ ref: 'w2_s507', emp: 'emp_s507', wagesDollars: 180_000, fedWithheldDollars: 28_000 })],
        dividends1099: [
          {
            payer_ref: payerRef('div_s507'),
            box1aOrdinaryDividendsCents: cents(1_000_000),
            box7ForeignTaxPaidCents: cents(150_000),
            foreignCountryCd: 'DE',
          },
        ],
      },
      form1116: {
        electDirectCreditSec904jInd: false,
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'DE',
                grossForeignIncomeCents: cents(4_000_000),
                foreignTaxesPaidOrAccruedCents: cents(800_000),
              },
            ],
          },
          {
            incomeCategoryCd: 'PASSIVE',
            items: [
              {
                foreignCountryCd: 'DE',
                grossForeignIncomeCents: cents(1_000_000),
                foreignTaxesPaidOrAccruedCents: cents(150_000),
              },
            ],
          },
          {
            incomeCategoryCd: 'FOREIGN_BRANCH',
            items: [
              {
                foreignCountryCd: 'FR',
                grossForeignIncomeCents: cents(2_000_000),
                foreignTaxesPaidOrAccruedCents: cents(700_000),
              },
            ],
          },
        ],
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 180_000,
        line1zTotalWages: 180_000,
        line3bOrdinaryDividends: 10_000,
        line9TotalIncome: 190_000,
        line11AdjustedGrossIncome: 190_000,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 173_900,
        line16Tax: 34_334,
        line18TaxPlusSchedule2: 34_334,
        line20Schedule3NonrefundableCredits: 12_342,
        line21TotalCredits: 12_342,
        line22TaxAfterCredits: 21_992,
        line24TotalTax: 21_992,
        line25aWithheldW2: 28_000,
        line25dTotalWithheld: 28_000,
        line33TotalPayments: 28_000,
        line34Overpaid: 6_008,
        line35aRefunded: 6_008,
        taxComputationMethod: 'TAX_COMPUTATION_WORKSHEET',
      }),
      scheduleB: makeScheduleBExpected({
        isAttached: true,
        partIITotalDividendsDollars: 10_000,
      }),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected({
        isAttached: true,
        line1ForeignTaxCreditDollars: 12_342,
        line8TotalNonrefundableCreditsDollars: 12_342,
      }),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        netInvestmentIncomeDollars: 10_000,
        magiWithForm2555AddBackDollars: 190_000,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected({
        isAttached: true,
        schedule3Line1ForeignTaxCreditDollars: 12_342,
        totalCreditableForeignTaxDollars: 16_500,
        totalExcessCreditCarryforwardOutDollars: 4_158,
        baskets: [
          makeForm1116Basket({
            incomeCategoryCd: 'GENERAL',
            grossForeignIncomeDollars: 40_000,
            allocableDeductionsDollars: 3_389,
            foreignTaxableIncomeDollars: 36_611,
            rawForeignTaxesPaidDollars: 8_000,
            creditableCurrentTaxesDollars: 8_000,
            worldwideDenominatorLine18Dollars: 173_900,
            ftcLimitationDollars: 7_228,
            allowableBasketCreditDollars: 7_228,
            carryforwardOutDollars: 772,
          }),
          makeForm1116Basket({
            incomeCategoryCd: 'PASSIVE',
            grossForeignIncomeDollars: 10_000,
            allocableDeductionsDollars: 847,
            foreignTaxableIncomeDollars: 9_153,
            rawForeignTaxesPaidDollars: 1_500,
            creditableCurrentTaxesDollars: 1_500,
            worldwideDenominatorLine18Dollars: 173_900,
            ftcLimitationDollars: 1_807,
            allowableBasketCreditDollars: 1_500,
          }),
          makeForm1116Basket({
            incomeCategoryCd: 'FOREIGN_BRANCH',
            grossForeignIncomeDollars: 20_000,
            allocableDeductionsDollars: 1_695,
            foreignTaxableIncomeDollars: 18_305,
            rawForeignTaxesPaidDollars: 7_000,
            creditableCurrentTaxesDollars: 7_000,
            worldwideDenominatorLine18Dollars: 173_900,
            ftcLimitationDollars: 3_614,
            allowableBasketCreditDollars: 3_614,
            carryforwardOutDollars: 3_386,
          }),
        ],
      }),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 50_000,
        thresholdAnyDayDollars: 75_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_B', 'SCH_3', 'F1116'],
      expectedTier3LintCodes: ['INFO_FORM_1116_CARRYOVER_GENERATED'],
    },
  }),
  buildCase({
    id: 'S5-08',
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 1116 + Form 2555 Line 12 Proportional Foreign Tax Scale-Down',
    description:
      'Single expatriate earning $200,000 foreign wages with $132,900 FEIE excluded (66.45% scale-down) and $50,000 foreign income tax paid, disallowing $33,225 of foreign taxes on Form 1116 Line 12.',
    authorityCitation: 'IRC § 911(d)(6); Form 1116 Line 12 Reduction Worksheet',
    raw: {
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [makeForeignW2({ ref: 'w2_s508', emp: 'emp_s508', wagesDollars: 200_000 })],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_s508'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'DE',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(20_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'DE',
                grossForeignIncomeCents: cents(6_710_000),
                foreignTaxesPaidOrAccruedCents: cents(5_000_000),
                isForeignEarnedIncomeSubjectTo2555Ind: true,
              },
            ],
          },
        ],
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 200_000,
        line1zTotalWages: 200_000,
        line8AdditionalIncome: -132_900,
        line9TotalIncome: 67_100,
        line11AdjustedGrossIncome: 67_100,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 51_000,
        line16Tax: 12_240,
        line18TaxPlusSchedule2: 12_240,
        line20Schedule3NonrefundableCredits: 12_240,
        line21TotalCredits: 12_240,
        taxComputationMethod: 'FEITW',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line8dForeignEarnedIncomeExclusionDollars: -132_900,
        line10TotalAdditionalIncomeDollars: -132_900,
      }),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected({
        isAttached: true,
        line1ForeignTaxCreditDollars: 12_240,
        line8TotalNonrefundableCreditsDollars: 12_240,
      }),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        magiWithForm2555AddBackDollars: 200_000,
      }),
      form2555: makeForm2555Expected({
        isAttached: true,
        schedule1Line8dExclusionDollars: -132_900,
        totalNetExcludedForMagiAndFeitwDollars: 132_900,
        barsRefundableActc: true,
        filings: [
          makeForm2555Filing({
            owner: 'TAXPAYER',
            housingLocalityCd: 'DEFAULT',
            qualifyingDaysInTaxYear: 365,
            proratedMaxExclusionDollars: 132_900,
            foreignEarnedIncomeExclusionDollars: 132_900,
            proratedHousingBaseDollars: 21_264,
            proratedHousingLimitDollars: 39_870,
            netExcludedForeignIncomeDollars: 132_900,
          }),
        ],
      }),
      form1116: makeForm1116Expected({
        isAttached: true,
        schedule3Line1ForeignTaxCreditDollars: 12_240,
        totalCreditableForeignTaxDollars: 16_775,
        totalExcessCreditCarryforwardOutDollars: 4_535,
        baskets: [
          makeForm1116Basket({
            incomeCategoryCd: 'GENERAL',
            grossForeignIncomeDollars: 67_100,
            allocableDeductionsDollars: 16_100,
            foreignTaxableIncomeDollars: 51_000,
            rawForeignTaxesPaidDollars: 50_000,
            form2555DisallowedTaxesDollars: 33_225,
            creditableCurrentTaxesDollars: 16_775,
            worldwideDenominatorLine18Dollars: 51_000,
            ftcLimitationDollars: 12_240,
            allowableBasketCreditDollars: 12_240,
            carryforwardOutDollars: 4_535,
          }),
        ],
      }),
      form8938: makeForm8938Expected({
        abroadThresholdApplied: true,
        thresholdYearEndDollars: 200_000,
        thresholdAnyDayDollars: 300_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_3', 'SCH_1', 'F2555', 'F1116'],
      expectedTier3LintCodes: [
        'INFO_FORM_2555_FEITW_STACKING_APPLIED',
        'INFO_FORM_1116_FORM2555_SCALEDOWN_APPLIED',
        'INFO_FORM_1116_CARRYOVER_GENERATED',
      ],
    },
  }),
  buildCase({
    id: 'S5-09',
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 1116 Schedule 1-A Part V Senior Deduction ($6,000) Line 18 Add-Back',
    description:
      'Single filer age 65+ claiming $6,000 OBBBA Senior Deduction on Schedule 1-A Part V; Form 1116 Line 18 adds back $6,000 to the worldwide taxable income denominator.',
    authorityCitation: 'P.L. 119-21; IRC § 904(a); Form 1116 Line 18',
    raw: {
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [makeUsW2({ ref: 'w2_s509', emp: 'emp_s509', wagesDollars: 60_000, fedWithheldDollars: 6_000 })],
        dividends1099: [
          {
            payer_ref: payerRef('div_s509'),
            box1aOrdinaryDividendsCents: cents(1_500_000),
            box7ForeignTaxPaidCents: cents(225_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'PASSIVE',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(1_500_000),
                foreignTaxesPaidOrAccruedCents: cents(225_000),
              },
            ],
          },
        ],
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 60_000,
        line1zTotalWages: 60_000,
        line3bOrdinaryDividends: 15_000,
        line9TotalIncome: 75_000,
        line11AdjustedGrossIncome: 75_000,
        line12eStandardDeduction: 18_150,
        line13aSchedule1APartV: 6_000,
        line14TotalDeductions: 24_150,
        line15TaxableIncome: 50_850,
        line16Tax: 5_905,
        line18TaxPlusSchedule2: 5_905,
        line20Schedule3NonrefundableCredits: 1_181,
        line21TotalCredits: 1_181,
        line22TaxAfterCredits: 4_724,
        line24TotalTax: 4_724,
        line25aWithheldW2: 6_000,
        line25dTotalWithheld: 6_000,
        line33TotalPayments: 6_000,
        line34Overpaid: 1_276,
        line35aRefunded: 1_276,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeScheduleBExpected({
        isAttached: true,
        partIITotalDividendsDollars: 15_000,
      }),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected({
        isAttached: true,
        line1ForeignTaxCreditDollars: 1_181,
        line8TotalNonrefundableCreditsDollars: 1_181,
      }),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        netInvestmentIncomeDollars: 15_000,
        magiWithForm2555AddBackDollars: 75_000,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected({
        isAttached: true,
        schedule3Line1ForeignTaxCreditDollars: 1_181,
        totalCreditableForeignTaxDollars: 2_250,
        totalExcessCreditCarryforwardOutDollars: 1_069,
        seniorDeductionLine18AddBackDollars: 6_000,
        baskets: [
          makeForm1116Basket({
            incomeCategoryCd: 'PASSIVE',
            grossForeignIncomeDollars: 15_000,
            allocableDeductionsDollars: 3_630,
            foreignTaxableIncomeDollars: 11_370,
            rawForeignTaxesPaidDollars: 2_250,
            creditableCurrentTaxesDollars: 2_250,
            worldwideDenominatorLine18Dollars: 56_850,
            ftcLimitationDollars: 1_181,
            allowableBasketCreditDollars: 1_181,
            carryforwardOutDollars: 1_069,
          }),
        ],
      }),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 50_000,
        thresholdAnyDayDollars: 75_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_B', 'SCH_3', 'SCH_1A', 'F1116'],
      expectedTier3LintCodes: ['INFO_FORM_1116_CARRYOVER_GENERATED'],
    },
  }),
  buildCase({
    id: 'S5-10',
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 1116 10-Year FIFO Carryover (2015 Expired, 2016 Consumed, 2023 Partial)',
    description:
      'Single taxpayer with three prior-year GENERAL basket carryforwards: 2015 ($2,000 expired at age 11 > 10), 2016 ($1,500 eligible last year), and 2023 ($3,000 partial carryforward).',
    authorityCitation: 'IRC § 904(c); Form 1116 Schedule B',
    raw: {
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeUsW2({ ref: 'w2_s510', emp: 'emp_s510', wagesDollars: 150_000, fedWithheldDollars: 25_000 })],
      },
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'JP',
                grossForeignIncomeCents: cents(2_500_000),
                foreignTaxesPaidOrAccruedCents: cents(200_000),
              },
            ],
            priorCarryforwards: [
              { originTaxYear: 2015, remainingCarryforwardCents: cents(200_000) },
              { originTaxYear: 2016, remainingCarryforwardCents: cents(150_000) },
              { originTaxYear: 2023, remainingCarryforwardCents: cents(300_000) },
            ],
          },
        ],
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 150_000,
        line1zTotalWages: 150_000,
        line9TotalIncome: 150_000,
        line11AdjustedGrossIncome: 150_000,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line15TaxableIncome: 133_900,
        line16Tax: 24_734,
        line18TaxPlusSchedule2: 24_734,
        line20Schedule3NonrefundableCredits: 4_122,
        line21TotalCredits: 4_122,
        line22TaxAfterCredits: 20_612,
        line24TotalTax: 20_612,
        line25aWithheldW2: 25_000,
        line25dTotalWithheld: 25_000,
        line33TotalPayments: 25_000,
        line34Overpaid: 4_388,
        line35aRefunded: 4_388,
        taxComputationMethod: 'TAX_COMPUTATION_WORKSHEET',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected({
        isAttached: true,
        line1ForeignTaxCreditDollars: 4_122,
        line8TotalNonrefundableCreditsDollars: 4_122,
      }),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        magiWithForm2555AddBackDollars: 150_000,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected({
        isAttached: true,
        schedule3Line1ForeignTaxCreditDollars: 4_122,
        totalCreditableForeignTaxDollars: 2_000,
        totalExcessCreditCarryforwardOutDollars: 2_378,
        baskets: [
          makeForm1116Basket({
            incomeCategoryCd: 'GENERAL',
            grossForeignIncomeDollars: 25_000,
            allocableDeductionsDollars: 2_683,
            foreignTaxableIncomeDollars: 22_317,
            rawForeignTaxesPaidDollars: 2_000,
            creditableCurrentTaxesDollars: 2_000,
            priorCarryoverAvailableDollars: 4_500,
            priorCarryoverAppliedDollars: 2_122,
            expiredCarryoverDollars: 2_000,
            worldwideDenominatorLine18Dollars: 133_900,
            ftcLimitationDollars: 4_122,
            allowableBasketCreditDollars: 4_122,
            carryforwardOutDollars: 2_378,
          }),
        ],
      }),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 50_000,
        thresholdAnyDayDollars: 75_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_3', 'F1116'],
      expectedTier3LintCodes: ['INFO_FORM_1116_CARRYOVER_GENERATED'],
    },
  }),
  buildCase({
    id: 'S5-11',
    isPrimary: true,
    taxYear: 2026,
    title: 'Pass 5 Ordering: Form 1116 FTC Before Schedule 8812 Credit Limit Worksheet A',
    description:
      'MFJ return with 2 qualifying children under 17 ($4,400 CTC) and $3,000 foreign tax paid ($2,786 Form 1116 FTC after Lines 3a–3g deduction apportionment). Applying Form 1116 FIRST reduces regular tax inside Worksheet A, shifting unused CTC into refundable ACTC on Line 28.',
    authorityCitation: 'IRC § 24(d); Schedule 8812 Credit Limit Worksheet A; Form 1116',
    raw: {
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        qualifyingChildrenCount: 2,
      },
      dependents: [
        {
          dep_ref: depRef('dep_s511_1'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
        {
          dep_ref: depRef('dep_s511_2'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
      ],
      income: {
        w2: [makeUsW2({ ref: 'w2_s511', emp: 'emp_s511', wagesDollars: 75_000, fedWithheldDollars: 4_000 })],
      },
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'CA',
                grossForeignIncomeCents: cents(4_500_000),
                foreignTaxesPaidOrAccruedCents: cents(300_000),
              },
            ],
          },
        ],
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 75_000,
        line1zTotalWages: 75_000,
        line9TotalIncome: 75_000,
        line11AdjustedGrossIncome: 75_000,
        line12eStandardDeduction: 32_200,
        line14TotalDeductions: 32_200,
        line15TaxableIncome: 42_800,
        line16Tax: 4_643,
        line18TaxPlusSchedule2: 4_643,
        line19ChildTaxCredit: 1_857,
        line20Schedule3NonrefundableCredits: 2_786,
        line21TotalCredits: 4_643,
        line25aWithheldW2: 4_000,
        line25dTotalWithheld: 4_000,
        line28AdditionalChildTaxCredit: 2_543,
        line32TotalOtherPayments: 2_543,
        line33TotalPayments: 6_543,
        line34Overpaid: 6_543,
        line35aRefunded: 6_543,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected({
        isAttached: true,
        line1ForeignTaxCreditDollars: 2_786,
        line8TotalNonrefundableCreditsDollars: 2_786,
      }),
      schedule8812: makeSchedule8812Expected({
        isAttached: true,
        qualifyingChildrenUnder17Count: 2,
        initialCreditDollars: 4_400,
        creditAfterPhaseoutDollars: 4_400,
        nonrefundableCreditLine19Dollars: 1_857,
        additionalChildTaxCreditLine28Dollars: 2_543,
      }),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 250_000,
        magiWithForm2555AddBackDollars: 75_000,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected({
        isAttached: true,
        schedule3Line1ForeignTaxCreditDollars: 2_786,
        totalCreditableForeignTaxDollars: 3_000,
        totalExcessCreditCarryforwardOutDollars: 214,
        baskets: [
          makeForm1116Basket({
            incomeCategoryCd: 'GENERAL',
            grossForeignIncomeDollars: 45_000,
            allocableDeductionsDollars: 19_320,
            foreignTaxableIncomeDollars: 25_680,
            rawForeignTaxesPaidDollars: 3_000,
            creditableCurrentTaxesDollars: 3_000,
            worldwideDenominatorLine18Dollars: 42_800,
            ftcLimitationDollars: 2_786,
            allowableBasketCreditDollars: 2_786,
            carryforwardOutDollars: 214,
          }),
        ],
      }),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 100_000,
        thresholdAnyDayDollars: 150_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_3', 'SCH_8812', 'F1116'],
      expectedTier3LintCodes: ['INFO_FORM_1116_CARRYOVER_GENERATED'],
    },
  }),
  buildCase({
    id: 'S5-12',
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 2555 ACTC Bar + Form 8960 Line 13 MAGI Add-Back (FTC Non-Creditable vs NIIT)',
    description:
      'MFJ expatriate claiming Form 2555 with 1 qualifying child (bars refundable ACTC Line 28 = $0) and $30,000 passive interest; Form 8960 Line 13 adds back excluded FEIE pushing MAGI above $250k -> $1,140 NIIT unaffected by Form 1116 FTC.',
    authorityCitation: 'IRC § 24(d)(3); IRC § 1411(d); Form 8960 Line 13; IRC § 901',
    raw: {
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        residesAbroadInd: true,
        qualifyingChildrenCount: 1,
      },
      dependents: [
        {
          dep_ref: depRef('dep_s512_1'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
      ],
      income: {
        w2: [
          makeForeignW2({ ref: 'w2_s512_a', emp: 'emp_s512_a', owner: 'TAXPAYER', wagesDollars: 132_900 }),
          makeForeignW2({ ref: 'w2_s512_b', emp: 'emp_s512_b', owner: 'SPOUSE', wagesDollars: 132_900 }),
        ],
        interest1099: [
          {
            payer_ref: payerRef('int_s512'),
            box1InterestIncomeCents: cents(3_000_000),
          },
        ],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_s512_a'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2023-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2023-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(13_290_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
        {
          owner: 'SPOUSE',
          employer_ref: employerRef('emp_s512_b'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2023-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2023-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(13_290_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'PASSIVE',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(3_000_000),
                foreignTaxesPaidOrAccruedCents: cents(1_000_000),
              },
            ],
          },
        ],
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 265_800,
        line1zTotalWages: 265_800,
        line2bTaxableInterest: 30_000,
        line8AdditionalIncome: -265_800,
        line9TotalIncome: 30_000,
        line11AdjustedGrossIncome: 30_000,
        line12eStandardDeduction: 32_200,
        line14TotalDeductions: 32_200,
        line23OtherTaxes: 1_140,
        line24TotalTax: 1_140,
        line37AmountYouOwe: 1_140,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeScheduleBExpected({
        isAttached: true,
        partITotalInterestDollars: 30_000,
      }),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line8dForeignEarnedIncomeExclusionDollars: -265_800,
        line10TotalAdditionalIncomeDollars: -265_800,
      }),
      schedule2: makeSchedule2Expected({
        isAttached: true,
        line12NetInvestmentIncomeTaxDollars: 1_140,
        line21TotalOtherTaxesDollars: 1_140,
      }),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected({
        isAttached: true,
        qualifyingChildrenUnder17Count: 1,
        initialCreditDollars: 2_200,
        creditAfterPhaseoutDollars: 2_200,
      }),
      form8960: makeForm8960Expected({
        isAttached: true,
        filingThresholdDollars: 250_000,
        netInvestmentIncomeDollars: 30_000,
        magiWithForm2555AddBackDollars: 295_800,
        excessMagiOverThresholdDollars: 45_800,
        taxableNiiBaseDollars: 30_000,
        netInvestmentIncomeTaxLine17Dollars: 1_140,
      }),
      form2555: makeForm2555Expected({
        isAttached: true,
        schedule1Line8dExclusionDollars: -265_800,
        totalNetExcludedForMagiAndFeitwDollars: 265_800,
        barsRefundableActc: true,
        filings: [
          makeForm2555Filing({
            owner: 'TAXPAYER',
            housingLocalityCd: 'DEFAULT',
            qualifyingDaysInTaxYear: 365,
            proratedMaxExclusionDollars: 132_900,
            foreignEarnedIncomeExclusionDollars: 132_900,
            proratedHousingBaseDollars: 21_264,
            proratedHousingLimitDollars: 39_870,
            netExcludedForeignIncomeDollars: 132_900,
          }),
          makeForm2555Filing({
            owner: 'SPOUSE',
            housingLocalityCd: 'DEFAULT',
            qualifyingDaysInTaxYear: 365,
            proratedMaxExclusionDollars: 132_900,
            foreignEarnedIncomeExclusionDollars: 132_900,
            proratedHousingBaseDollars: 21_264,
            proratedHousingLimitDollars: 39_870,
            netExcludedForeignIncomeDollars: 132_900,
          }),
        ],
      }),
      form1116: makeForm1116Expected({
        isAttached: true,
        totalCreditableForeignTaxDollars: 10_000,
        totalExcessCreditCarryforwardOutDollars: 10_000,
        baskets: [
          makeForm1116Basket({
            incomeCategoryCd: 'PASSIVE',
            grossForeignIncomeDollars: 30_000,
            allocableDeductionsDollars: 3_266,
            foreignTaxableIncomeDollars: 26_734,
            rawForeignTaxesPaidDollars: 10_000,
            creditableCurrentTaxesDollars: 10_000,
            carryforwardOutDollars: 10_000,
          }),
        ],
      }),
      form8938: makeForm8938Expected({
        abroadThresholdApplied: true,
        thresholdYearEndDollars: 400_000,
        thresholdAnyDayDollars: 600_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_B', 'SCH_1', 'SCH_2', 'SCH_8812', 'F8960', 'F2555', 'F1116'],
      expectedTier3LintCodes: ['INFO_FORM_2555_ACTC_BARRED', 'INFO_FORM_1116_CARRYOVER_GENERATED'],
    },
  }),
  buildCase({
    id: 'S5-13',
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 8938 Domestic MFJ ($210k/$150k > $150k/$100k) + Part I/II/III + FBAR',
    description:
      'U.S.-resident MFJ couple holding one foreign deposit account ($110k max / $80k year-end) and one foreign equity position ($100k max / $70k year-end), triggering Form 8938 attachment, Schedule B Part III, and WARN_FBAR_REQUIRED.',
    authorityCitation: 'IRC § 6038D; Treas. Reg. § 1.6038D-2(a)(2); FinCEN Form 114',
    raw: {
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        w2: [makeUsW2({ ref: 'w2_s513', emp: 'emp_s513', wagesDollars: 160_000, fedWithheldDollars: 20_000 })],
        interest1099: [
          { payer_ref: payerRef('int_s513'), box1InterestIncomeCents: cents(240_000) },
        ],
        dividends1099: [
          { payer_ref: payerRef('div_s513'), box1aOrdinaryDividendsCents: cents(180_000) },
        ],
      },
      form8938: {
        qualifiesAbroadThresholdInd: false,
        assets: [
          {
            asset_ref: assetRef('ast_s513_dep'),
            assetClass: 'DEPOSIT_ACCOUNT',
            institutionCountryCd: 'CH',
            maxValueCents: cents(11_000_000),
            yearEndValueCents: cents(8_000_000),
            foreignCurrencyCd: 'CHF',
            fxRateMicros: 1_140_000,
            taxItemInterestCents: cents(240_000),
          },
          {
            asset_ref: assetRef('ast_s513_eq'),
            assetClass: 'FOREIGN_STOCK_OR_SECURITY',
            institutionCountryCd: 'GB',
            maxValueCents: cents(10_000_000),
            yearEndValueCents: cents(7_000_000),
            foreignCurrencyCd: 'GBP',
            fxRateMicros: 1_270_000,
            taxItemDividendsCents: cents(180_000),
          },
        ],
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 160_000,
        line1zTotalWages: 160_000,
        line2bTaxableInterest: 2_400,
        line3bOrdinaryDividends: 1_800,
        line9TotalIncome: 164_200,
        line11AdjustedGrossIncome: 164_200,
        line12eStandardDeduction: 32_200,
        line14TotalDeductions: 32_200,
        line15TaxableIncome: 132_000,
        line16Tax: 18_464,
        line18TaxPlusSchedule2: 18_464,
        line22TaxAfterCredits: 18_464,
        line24TotalTax: 18_464,
        line25aWithheldW2: 20_000,
        line25dTotalWithheld: 20_000,
        line33TotalPayments: 20_000,
        line34Overpaid: 1_536,
        line35aRefunded: 1_536,
        taxComputationMethod: 'TAX_COMPUTATION_WORKSHEET',
      }),
      scheduleB: makeScheduleBExpected({
        isAttached: true,
        partITotalInterestDollars: 2_400,
        partIITotalDividendsDollars: 1_800,
        partIIIHasForeignAccounts: true,
        partIIIFbarRequired: true,
      }),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 250_000,
        netInvestmentIncomeDollars: 4_200,
        magiWithForm2555AddBackDollars: 164_200,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        isAttached: true,
        totalMaxValueDollars: 210_000,
        totalYearEndValueDollars: 150_000,
        thresholdYearEndDollars: 100_000,
        thresholdAnyDayDollars: 150_000,
        requiresFbarWarning: true,
        partIDepositAndCustodialCount: 1,
        partIIOtherAssetsCount: 1,
        partIIITotalTaxItemsDollars: 4_200,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_B', 'F8938'],
      expectedTier3LintCodes: ['INFO_FORM_8938_THRESHOLD_MET', 'WARN_FBAR_REQUIRED'],
    },
  }),
  buildCase({
    id: 'S5-14',
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 8606 MFJ Dual-Spouse Backdoor Roth (Clean vs Age 55+ Pro-Rata)',
    description:
      'MFJ couple: Taxpayer (age 24–54) executes clean $7,500 Backdoor Roth (line10=100_000, $0 taxable), while Spouse (age 55–64) hits pro-rata trap ($8,600 basis + $91,400 Rollover IRA -> line10=8_600, $7,860 taxable & ending basis).',
    authorityCitation: 'IRC § 408(d)(2); IRS Notice 2025-67; Form 8606 Parts I–II',
    raw: {
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '55_to_64' },
      income: {
        w2: [
          makeUsW2({ ref: 'w2_s514_tp', emp: 'emp_s514_a', owner: 'TAXPAYER', wagesDollars: 180_000, fedWithheldDollars: 28_000 }),
          makeUsW2({ ref: 'w2_s514_sp', emp: 'emp_s514_b', owner: 'SPOUSE', wagesDollars: 120_000, fedWithheldDollars: 18_000 }),
        ],
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_s514_tp'),
            payer_ref: payerRef('ira_s514_a'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: ZERO_CENTS,
            iraSepSimpleInd: true,
            box7DistributionCodeTxt: '2',
          },
          {
            f1099r_ref: f1099rRef('r_s514_sp'),
            payer_ref: payerRef('ira_s514_b'),
            owner: 'SPOUSE',
            box1GrossDistributionCents: cents(860_000),
            box2aTaxableAmountCents: ZERO_CENTS,
            iraSepSimpleInd: true,
            box7DistributionCodeTxt: '7',
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          totalRothConversionsCents: cents(750_000),
        },
        {
          owner: 'SPOUSE',
          nondeductibleContributionsCents: cents(860_000),
          yearEndTradSepSimpleIraValueCents: cents(9_140_000),
          totalRothConversionsCents: cents(860_000),
        },
      ],
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 300_000,
        line1zTotalWages: 300_000,
        line4aIraDistributions: 16_100,
        line4bTaxableIraDistributions: 7_860,
        line9TotalIncome: 307_860,
        line11AdjustedGrossIncome: 307_860,
        line12eStandardDeduction: 32_200,
        line14TotalDeductions: 32_200,
        line15TaxableIncome: 275_660,
        line16Tax: 51_354,
        line18TaxPlusSchedule2: 51_354,
        line22TaxAfterCredits: 51_354,
        line23OtherTaxes: 450,
        line24TotalTax: 51_804,
        line25aWithheldW2: 46_000,
        line25dTotalWithheld: 46_000,
        line33TotalPayments: 46_000,
        line37AmountYouOwe: 5_804,
        taxComputationMethod: 'TAX_COMPUTATION_WORKSHEET',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected({
        isAttached: true,
        line11AdditionalMedicareTaxDollars: 450,
        line21TotalOtherTaxesDollars: 450,
      }),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 250_000,
        magiWithForm2555AddBackDollars: 307_860,
        excessMagiOverThresholdDollars: 57_860,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 100_000,
        thresholdAnyDayDollars: 150_000,
      }),
      form8606: makeForm8606Expected({
        isAttached: true,
        totalTaxableIraAdditionDollars: 7_860,
        totalEndingBasisCarryforwardDollars: 7_860,
        filings: [
          makeForm8606Filing({
            owner: 'TAXPAYER',
            nondeductibleContributionsDollars: 7_500,
            totalBasisAvailableDollars: 7_500,
            totalDistributionsAndConversionsDollars: 7_500,
            line10NontaxableRatioScaled100k: 100_000,
            nontaxablePortionOfDistributionsAndConversionsDollars: 7_500,
            annualIraContributionLimitDollars: 7_500,
          }),
          makeForm8606Filing({
            owner: 'SPOUSE',
            nondeductibleContributionsDollars: 8_600,
            totalBasisAvailableDollars: 8_600,
            yearEndTradSepSimpleValueDollars: 91_400,
            totalDistributionsAndConversionsDollars: 8_600,
            line10NontaxableRatioScaled100k: 8_600,
            nontaxablePortionOfDistributionsAndConversionsDollars: 740,
            taxableIraDistributionsAdditionDollars: 7_860,
            taxableRothConversionDollars: 7_860,
            endingBasisCarryforwardDollars: 7_860,
            annualIraContributionLimitDollars: 8_600,
          }),
        ],
      }),
      attachedForms: ['F1040', 'SCH_2', 'F8959', 'F8606'],
      expectedTier3LintCodes: ['WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION'],
    },
  }),
];

// ---------------------------------------------------------------------------
// 6 Paired TY 2025 & Boundary Variants
// ---------------------------------------------------------------------------

export const STRATUM_5_VARIANT_CASES: readonly Stratum5GoldenCase[] = [
  buildCase({
    id: 'S5-01-2025',
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 Paired S5-01 ($130,000 FEIE & $20,800/$39,000 Standard Housing)',
    description: 'TY 2025 bootstrap counterpart to S5-01 verifying Rev. Proc. 2024-40 $130k FEIE and IRS Notice 2025-16 housing limits.',
    authorityCitation: 'Rev. Proc. 2024-40 § 2.39; IRS Notice 2025-16',
    raw: {
      ...STRATUM_5_GOLDEN_RETURNS[0]!.input,
      taxYear: 2025,
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 180_000,
        line1zTotalWages: 180_000,
        line8AdditionalIncome: -144_200,
        line9TotalIncome: 35_800,
        line11AdjustedGrossIncome: 35_800,
        line12eStandardDeduction: 15_750,
        line14TotalDeductions: 15_750,
        line15TaxableIncome: 20_050,
        line16Tax: 4_812,
        line18TaxPlusSchedule2: 4_812,
        line22TaxAfterCredits: 4_812,
        line24TotalTax: 4_812,
        line25aWithheldW2: 8_000,
        line25dTotalWithheld: 8_000,
        line33TotalPayments: 8_000,
        line34Overpaid: 3_188,
        line35aRefunded: 3_188,
        taxComputationMethod: 'FEITW',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line8dForeignEarnedIncomeExclusionDollars: -144_200,
        line10TotalAdditionalIncomeDollars: -144_200,
      }),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        magiWithForm2555AddBackDollars: 165_800,
      }),
      form2555: makeForm2555Expected({
        isAttached: true,
        schedule1Line8dExclusionDollars: -144_200,
        totalNetExcludedForMagiAndFeitwDollars: 144_200,
        barsRefundableActc: true,
        filings: [
          makeForm2555Filing({
            owner: 'TAXPAYER',
            housingLocalityCd: 'DEFAULT',
            qualifyingDaysInTaxYear: 365,
            proratedMaxExclusionDollars: 130_000,
            foreignEarnedIncomeExclusionDollars: 130_000,
            proratedHousingBaseDollars: 20_800,
            proratedHousingLimitDollars: 39_000,
            housingExclusionDollars: 14_200,
            netExcludedForeignIncomeDollars: 144_200,
          }),
        ],
      }),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        abroadThresholdApplied: true,
        thresholdYearEndDollars: 200_000,
        thresholdAnyDayDollars: 300_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_1', 'F2555'],
      expectedTier3LintCodes: ['INFO_FORM_2555_FEITW_STACKING_APPLIED'],
    },
  }),
  buildCase({
    id: 'S5-03-2025',
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 Paired S5-03 (Zurich Housing Cap $39,219 vs TY 2026 $67,218)',
    description: 'TY 2025 counterpart to S5-03 highlighting the IRS Notice Zurich housing cap jump from $39,219 (TY 2025) to $67,218 (TY 2026).',
    authorityCitation: 'IRS Notice 2025-16 (CH_ZURICH TY 2025)',
    raw: {
      ...STRATUM_5_GOLDEN_RETURNS[2]!.input,
      taxYear: 2025,
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 350_000,
        line1zTotalWages: 350_000,
        line8AdditionalIncome: -278_419,
        line9TotalIncome: 71_581,
        line11AdjustedGrossIncome: 71_581,
        line12eStandardDeduction: 31_500,
        line14TotalDeductions: 31_500,
        line15TaxableIncome: 40_081,
        line16Tax: 9_619,
        line18TaxPlusSchedule2: 9_619,
        line22TaxAfterCredits: 9_619,
        line24TotalTax: 9_619,
        line25aWithheldW2: 10_000,
        line25dTotalWithheld: 10_000,
        line33TotalPayments: 10_000,
        line34Overpaid: 381,
        line35aRefunded: 381,
        taxComputationMethod: 'FEITW',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line8dForeignEarnedIncomeExclusionDollars: -278_419,
        line10TotalAdditionalIncomeDollars: -278_419,
      }),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 250_000,
        magiWithForm2555AddBackDollars: 331_581,
        excessMagiOverThresholdDollars: 81_581,
      }),
      form2555: makeForm2555Expected({
        isAttached: true,
        schedule1Line8dExclusionDollars: -278_419,
        totalNetExcludedForMagiAndFeitwDollars: 278_419,
        barsRefundableActc: true,
        filings: [
          makeForm2555Filing({
            owner: 'TAXPAYER',
            housingLocalityCd: 'CH_ZURICH',
            qualifyingDaysInTaxYear: 365,
            proratedMaxExclusionDollars: 130_000,
            foreignEarnedIncomeExclusionDollars: 130_000,
            proratedHousingBaseDollars: 20_800,
            proratedHousingLimitDollars: 39_219,
            housingExclusionDollars: 18_419,
            netExcludedForeignIncomeDollars: 148_419,
          }),
          makeForm2555Filing({
            owner: 'SPOUSE',
            housingLocalityCd: 'DEFAULT',
            qualifyingDaysInTaxYear: 365,
            proratedMaxExclusionDollars: 130_000,
            foreignEarnedIncomeExclusionDollars: 130_000,
            proratedHousingBaseDollars: 20_800,
            proratedHousingLimitDollars: 39_000,
            netExcludedForeignIncomeDollars: 130_000,
          }),
        ],
      }),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        abroadThresholdApplied: true,
        thresholdYearEndDollars: 400_000,
        thresholdAnyDayDollars: 600_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_1', 'F2555'],
      expectedTier3LintCodes: ['INFO_FORM_2555_FEITW_STACKING_APPLIED'],
    },
  }),
  buildCase({
    id: 'S5-05-NO-TOTALIZATION',
    isPrimary: false,
    taxYear: 2026,
    title: 'Self-Employed Without Totalization (FEIE Does NOT Reduce SE Tax)',
    description: 'Counterpart to S5-05 proving Form 2555 FEIE does NOT reduce Schedule SE net earnings or self-employment tax.',
    authorityCitation: 'IRC § 1402(a)(11); Schedule SE Instructions',
    raw: {
      ...STRATUM_5_GOLDEN_RETURNS[4]!.input,
      selfEmployment: { exemptTotalizationInd: false },
    },
    expected: {
      f1040: makeF1040Expected({
        line8AdditionalIncome: 37_100,
        line9TotalIncome: 37_100,
        line10AdjustmentsToIncome: 30_616,
        line11AdjustedGrossIncome: 6_484,
        line12eStandardDeduction: 16_100,
        line14TotalDeductions: 16_100,
        line23OtherTaxes: 24_020,
        line24TotalTax: 24_020,
        line37AmountYouOwe: 24_020,
        taxComputationMethod: 'TAX_TABLE',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected({
        isAttached: true,
        line3BusinessIncomeOrLossDollars: 170_000,
        line8dForeignEarnedIncomeExclusionDollars: -132_900,
        line10TotalAdditionalIncomeDollars: 37_100,
        line15DeductiblePartOfSeTaxDollars: 12_010,
        line24jForeignHousingDeductionDollars: 18_606,
        line26TotalAdjustmentsDollars: 30_616,
      }),
      schedule2: makeSchedule2Expected({
        isAttached: true,
        line4SelfEmploymentTaxDollars: 24_020,
        line21TotalOtherTaxesDollars: 24_020,
      }),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 200_000,
        magiWithForm2555AddBackDollars: 139_384,
      }),
      form2555: makeForm2555Expected({
        isAttached: true,
        schedule1Line8dExclusionDollars: -132_900,
        schedule1Line24jHousingDeductionDollars: 18_606,
        totalNetExcludedForMagiAndFeitwDollars: 151_506,
        barsRefundableActc: true,
        filings: [
          makeForm2555Filing({
            owner: 'TAXPAYER',
            housingLocalityCd: 'DEFAULT',
            qualifyingDaysInTaxYear: 365,
            proratedMaxExclusionDollars: 132_900,
            foreignEarnedIncomeExclusionDollars: 132_900,
            proratedHousingBaseDollars: 21_264,
            proratedHousingLimitDollars: 39_870,
            housingDeductionDollars: 18_606,
            netExcludedForeignIncomeDollars: 151_506,
          }),
        ],
      }),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        abroadThresholdApplied: true,
        thresholdYearEndDollars: 200_000,
        thresholdAnyDayDollars: 300_000,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_1', 'SCH_2', 'SCH_C', 'SCH_SE', 'F8995', 'F2555'],
      expectedTier3LintCodes: [],
    },
  }),
  buildCase({
    id: 'S5-13-ABROAD-BELOW',
    isPrimary: false,
    taxYear: 2026,
    title: 'Form 8938 Abroad MFJ Below Threshold ($210k/$150k <= $600k/$400k, FBAR Active)',
    description: 'Same assets as S5-13 under abroad regime: Form 8938 unattached, yet WARN_FBAR_REQUIRED still fires (> $10k).',
    authorityCitation: 'Treas. Reg. § 1.6038D-2(a)(4); FinCEN Form 114',
    raw: {
      ...STRATUM_5_GOLDEN_RETURNS[12]!.input,
      header: { ...STRATUM_5_GOLDEN_RETURNS[12]!.input.header, residesAbroadInd: true },
      form8938: {
        ...STRATUM_5_GOLDEN_RETURNS[12]!.input.form8938!,
        qualifiesAbroadThresholdInd: true,
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 160_000,
        line1zTotalWages: 160_000,
        line2bTaxableInterest: 2_400,
        line3bOrdinaryDividends: 1_800,
        line9TotalIncome: 164_200,
        line11AdjustedGrossIncome: 164_200,
        line12eStandardDeduction: 32_200,
        line14TotalDeductions: 32_200,
        line15TaxableIncome: 132_000,
        line16Tax: 18_464,
        line18TaxPlusSchedule2: 18_464,
        line22TaxAfterCredits: 18_464,
        line24TotalTax: 18_464,
        line25aWithheldW2: 20_000,
        line25dTotalWithheld: 20_000,
        line33TotalPayments: 20_000,
        line34Overpaid: 1_536,
        line35aRefunded: 1_536,
        taxComputationMethod: 'TAX_COMPUTATION_WORKSHEET',
      }),
      scheduleB: makeScheduleBExpected({
        isAttached: true,
        partITotalInterestDollars: 2_400,
        partIITotalDividendsDollars: 1_800,
        partIIIHasForeignAccounts: true,
        partIIIFbarRequired: true,
      }),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 250_000,
        netInvestmentIncomeDollars: 4_200,
        magiWithForm2555AddBackDollars: 164_200,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        isAttached: false,
        abroadThresholdApplied: true,
        totalMaxValueDollars: 210_000,
        totalYearEndValueDollars: 150_000,
        thresholdYearEndDollars: 400_000,
        thresholdAnyDayDollars: 600_000,
        requiresFbarWarning: true,
        partIDepositAndCustodialCount: 1,
        partIIOtherAssetsCount: 1,
        partIIITotalTaxItemsDollars: 4_200,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_B'],
      expectedTier3LintCodes: ['WARN_FBAR_REQUIRED'],
    },
  }),
  buildCase({
    id: 'S5-13-ABROAD-ABOVE',
    isPrimary: false,
    taxYear: 2026,
    title: 'Form 8938 Abroad MFJ Above Threshold ($650k/$450k > $600k/$400k)',
    description: 'Expatriate MFJ couple exceeding abroad FATCA threshold -> Form 8938 attached + Schedule B Part III + FBAR warning.',
    authorityCitation: 'Treas. Reg. § 1.6038D-2(a)(4); FinCEN Form 114',
    raw: {
      ...STRATUM_5_GOLDEN_RETURNS[12]!.input,
      header: { ...STRATUM_5_GOLDEN_RETURNS[12]!.input.header, residesAbroadInd: true },
      form8938: {
        qualifiesAbroadThresholdInd: true,
        assets: [
          {
            asset_ref: assetRef('ast_s513_abr_1'),
            assetClass: 'DEPOSIT_ACCOUNT',
            institutionCountryCd: 'CH',
            maxValueCents: cents(35_000_000),
            yearEndValueCents: cents(25_000_000),
            foreignCurrencyCd: 'CHF',
            fxRateMicros: 1_140_000,
          },
          {
            asset_ref: assetRef('ast_s513_abr_2'),
            assetClass: 'CUSTODIAL_ACCOUNT',
            institutionCountryCd: 'GB',
            maxValueCents: cents(30_000_000),
            yearEndValueCents: cents(20_000_000),
            foreignCurrencyCd: 'GBP',
            fxRateMicros: 1_270_000,
          },
        ],
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 160_000,
        line1zTotalWages: 160_000,
        line2bTaxableInterest: 2_400,
        line3bOrdinaryDividends: 1_800,
        line9TotalIncome: 164_200,
        line11AdjustedGrossIncome: 164_200,
        line12eStandardDeduction: 32_200,
        line14TotalDeductions: 32_200,
        line15TaxableIncome: 132_000,
        line16Tax: 18_464,
        line18TaxPlusSchedule2: 18_464,
        line22TaxAfterCredits: 18_464,
        line24TotalTax: 18_464,
        line25aWithheldW2: 20_000,
        line25dTotalWithheld: 20_000,
        line33TotalPayments: 20_000,
        line34Overpaid: 1_536,
        line35aRefunded: 1_536,
        taxComputationMethod: 'TAX_COMPUTATION_WORKSHEET',
      }),
      scheduleB: makeScheduleBExpected({
        isAttached: true,
        partITotalInterestDollars: 2_400,
        partIITotalDividendsDollars: 1_800,
        partIIIHasForeignAccounts: true,
        partIIIFbarRequired: true,
      }),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected(),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 250_000,
        netInvestmentIncomeDollars: 4_200,
        magiWithForm2555AddBackDollars: 164_200,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        isAttached: true,
        abroadThresholdApplied: true,
        totalMaxValueDollars: 650_000,
        totalYearEndValueDollars: 450_000,
        thresholdYearEndDollars: 400_000,
        thresholdAnyDayDollars: 600_000,
        requiresFbarWarning: true,
        partIDepositAndCustodialCount: 2,
      }),
      form8606: makeForm8606Expected(),
      attachedForms: ['F1040', 'SCH_B', 'F8938'],
      expectedTier3LintCodes: ['INFO_FORM_8938_THRESHOLD_MET', 'WARN_FBAR_REQUIRED'],
    },
  }),
  buildCase({
    id: 'S5-14-2025',
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 Paired S5-14 ($7,000 / $8,000 IRA Contribution Limits -> Excess Triggered)',
    description: 'TY 2025 counterpart to S5-14 demonstrating $7,500 and $8,600 contributions exceed TY 2025 $7,000 / $8,000 limits.',
    authorityCitation: 'IRS Notice 2024-80; IRC § 219(b)(5)',
    raw: {
      ...STRATUM_5_GOLDEN_RETURNS[13]!.input,
      taxYear: 2025,
      income: {
        ...STRATUM_5_GOLDEN_RETURNS[13]!.input.income,
        w2: [
          makeUsW2({
            ref: 'w2_s514_tp',
            emp: 'emp_s514_a',
            owner: 'TAXPAYER',
            wagesDollars: 180_000,
            fedWithheldDollars: 28_000,
            oasdiCapDollars: 176_100,
          }),
          makeUsW2({
            ref: 'w2_s514_sp',
            emp: 'emp_s514_b',
            owner: 'SPOUSE',
            wagesDollars: 120_000,
            fedWithheldDollars: 18_000,
            oasdiCapDollars: 176_100,
          }),
        ],
      },
    },
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 300_000,
        line1zTotalWages: 300_000,
        line4aIraDistributions: 16_100,
        line4bTaxableIraDistributions: 7_860,
        line9TotalIncome: 307_860,
        line11AdjustedGrossIncome: 307_860,
        line12eStandardDeduction: 31_500,
        line14TotalDeductions: 31_500,
        line15TaxableIncome: 276_360,
        line16Tax: 52_020,
        line18TaxPlusSchedule2: 52_020,
        line22TaxAfterCredits: 52_020,
        line23OtherTaxes: 450,
        line24TotalTax: 52_470,
        line25aWithheldW2: 46_000,
        line25dTotalWithheld: 46_000,
        line33TotalPayments: 46_000,
        line37AmountYouOwe: 6_470,
        taxComputationMethod: 'TAX_COMPUTATION_WORKSHEET',
      }),
      scheduleB: makeScheduleBExpected(),
      schedule1: makeSchedule1Expected(),
      schedule2: makeSchedule2Expected({
        isAttached: true,
        line11AdditionalMedicareTaxDollars: 450,
        line21TotalOtherTaxesDollars: 450,
      }),
      schedule3: makeSchedule3Expected(),
      schedule8812: makeSchedule8812Expected(),
      form8960: makeForm8960Expected({
        filingThresholdDollars: 250_000,
        magiWithForm2555AddBackDollars: 307_860,
        excessMagiOverThresholdDollars: 57_860,
      }),
      form2555: makeForm2555Expected(),
      form1116: makeForm1116Expected(),
      form8938: makeForm8938Expected({
        thresholdYearEndDollars: 100_000,
        thresholdAnyDayDollars: 150_000,
      }),
      form8606: makeForm8606Expected({
        isAttached: true,
        totalTaxableIraAdditionDollars: 7_860,
        totalEndingBasisCarryforwardDollars: 7_860,
        filings: [
          makeForm8606Filing({
            owner: 'TAXPAYER',
            nondeductibleContributionsDollars: 7_500,
            totalBasisAvailableDollars: 7_500,
            totalDistributionsAndConversionsDollars: 7_500,
            line10NontaxableRatioScaled100k: 100_000,
            nontaxablePortionOfDistributionsAndConversionsDollars: 7_500,
            annualIraContributionLimitDollars: 7_000,
            excessNondeductibleContributionDollars: 500,
          }),
          makeForm8606Filing({
            owner: 'SPOUSE',
            nondeductibleContributionsDollars: 8_600,
            totalBasisAvailableDollars: 8_600,
            yearEndTradSepSimpleValueDollars: 91_400,
            totalDistributionsAndConversionsDollars: 8_600,
            line10NontaxableRatioScaled100k: 8_600,
            nontaxablePortionOfDistributionsAndConversionsDollars: 740,
            taxableIraDistributionsAdditionDollars: 7_860,
            taxableRothConversionDollars: 7_860,
            endingBasisCarryforwardDollars: 7_860,
            annualIraContributionLimitDollars: 8_000,
            excessNondeductibleContributionDollars: 600,
          }),
        ],
      }),
      attachedForms: ['F1040', 'SCH_2', 'F8959', 'F8606'],
      expectedTier3LintCodes: [
        'WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION',
        'ERR_FORM_8606_EXCESS_IRA_CONTRIBUTION',
      ],
    },
  }),
];

/** Complete Stratum 5 suite (`14 primary + 6 variants = 20 cases`). */
export const ALL_STRATUM_5_CASES: readonly Stratum5GoldenCase[] = [
  ...STRATUM_5_GOLDEN_RETURNS,
  ...STRATUM_5_VARIANT_CASES,
];
