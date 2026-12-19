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
  return ageBand === '55_to_64' || ageBand === '65_or_older';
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
 * - Offset strictly limited to regular income tax + AMT (never NIIT or Form 8959).
 */
export function computeForm1116Reference(params: {
  readonly input: TaxIRReturnInput;
  readonly ruleset: TaxYearRuleset;
  readonly form2555: ComputedForm2555Tier3;
  readonly taxableIncomeLine15Dollars: WholeDollars;
  readonly seniorDeductionLine18AddBackDollars: WholeDollars;
  readonly regularTaxBeforeCreditsLine18Dollars: WholeDollars;
  readonly worldwideGrossIncomeDollars?: WholeDollars;
  readonly apportionableDeductionsLine3aDollars?: WholeDollars;
}): ComputedForm1116Tier3 {
  const {
    input,
    ruleset,
    form2555,
    taxableIncomeLine15Dollars,
    seniorDeductionLine18AddBackDollars,
    regularTaxBeforeCreditsLine18Dollars,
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
      maxDollars(ZERO_DOLLARS, regularTaxBeforeCreditsLine18Dollars)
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
    addDollars(totalNonSanctionedForeignGrossDollars, totalExcludedDollars)
  );

  let remainingTaxCapacity = maxDollars(ZERO_DOLLARS, regularTaxBeforeCreditsLine18Dollars);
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
        ? addDollars(grossForeignIncomeDollars, totalExcludedDollars)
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
            maxDollars(ZERO_DOLLARS, regularTaxBeforeCreditsLine18Dollars),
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
  const line4aIraDistributions =
    form8606.isAttached && form1099R.line4aIraDistributionsDollars === 0
      ? addDollars(
          ...form8606.filings.map((f) => f.totalDistributionsAndConversionsDollars)
        )
      : form1099R.line4aIraDistributionsDollars;
  const line4bTaxableIraDistributions = addDollars(
    form1099R.line4bTaxableIraDistributionsDollars,
    form8606.totalTaxableIraAdditionDollars
  );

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

  // Pass 5: AMT -> Form 1116 FTC (BEFORE Schedule 8812 Credit Limit Worksheet A!)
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
  });
  const line17Schedule2PartITax = form6251.amtTaxLine11Dollars;
  const line18TaxPlusSchedule2 = addDollars(line16Tax, line17Schedule2PartITax);

  const form1116 = computeForm1116Reference({
    input,
    ruleset,
    form2555,
    taxableIncomeLine15Dollars: line15TaxableIncome,
    seniorDeductionLine18AddBackDollars: pass3.schedule1APartV.allowableSeniorDeductionDollars,
    regularTaxBeforeCreditsLine18Dollars: line18TaxPlusSchedule2,
    worldwideGrossIncomeDollars: addDollars(
      maxDollars(ZERO_DOLLARS, line9TotalIncome),
      form2555.totalNetExcludedForMagiAndFeitwDollars
    ),
    apportionableDeductionsLine3aDollars:
      pass3.selectedMethod === 'STANDARD'
        ? addDollars(pass3.line12eDeductionDollars, pass3.line12fNonItemizerCharitableDollars)
        : pass3.line12eDeductionDollars,
  });
  const line20Schedule3NonrefundableCredits = form1116.schedule3Line1ForeignTaxCreditDollars;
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

  // Pass 6: SE, Form 8959, Form 8960 (with Form 2555 Line 13 MAGI add-back)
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
    form2555ExcludedDollars: form2555.totalNetExcludedForMagiAndFeitwDollars,
  });

  const sch2Line4 = scheduleSE.totalSelfEmploymentTaxDollars;
  const sch2Line11 = form8959.totalAdditionalMedicareTaxLine18Dollars;
  const sch2Line12 = form8960.netInvestmentIncomeTaxLine17Dollars;
  const sch2Line21 = addDollars(sch2Line4, sch2Line11, sch2Line12);
  const schedule2: ComputedSchedule2Tier1 = Object.freeze({
    isAttached: line17Schedule2PartITax > 0 || sch2Line21 > 0,
    line1AmtTaxDollars: line17Schedule2PartITax,
    line3PartITotalDollars: line17Schedule2PartITax,
    line4SelfEmploymentTaxDollars: sch2Line4,
    line11AdditionalMedicareTaxDollars: sch2Line11,
    line12NetInvestmentIncomeTaxDollars: sch2Line12,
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

function snapshotFromResult(res: Tier3ReferenceReturnResult): Stratum5ExpectedSnapshot {
  return {
    f1040: res.forms.f1040,
    scheduleB: res.forms.scheduleB,
    schedule1: res.forms.schedule1,
    schedule2: res.forms.schedule2,
    schedule3: res.forms.schedule3,
    schedule8812: res.forms.schedule8812,
    form8960: res.forms.form8960,
    form2555: res.forms.form2555,
    form1116: res.forms.form1116,
    form8938: res.forms.form8938,
    form8606: res.forms.form8606,
    attachedForms: res.attachedForms,
    expectedTier3LintCodes: res.tier3LintCodes,
  };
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
}): Stratum5GoldenCase {
  const input = TaxIRReturnInputSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    ...params.raw,
    taxYear: params.taxYear,
  });
  const evaluated = evaluateTier3ReferenceReturn(input);
  return {
    id: params.id,
    stratum: 5,
    isPrimary: params.isPrimary,
    taxYear: params.taxYear,
    title: params.title,
    description: params.description,
    authorityCitation: params.authorityCitation,
    input,
    expected: snapshotFromResult(evaluated),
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
    authorityCitation: 'IRC § 911(a)–(f); Rev. Proc. 2025-32 § 3.38; IRS Notice 2026-25',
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
    authorityCitation: 'Rev. Proc. 2024-40 § 2.38; IRS Notice 2025-16',
    raw: {
      ...STRATUM_5_GOLDEN_RETURNS[0]!.input,
      taxYear: 2025,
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
    },
  }),
];

/** Complete Stratum 5 suite (`14 primary + 6 variants = 20 cases`). */
export const ALL_STRATUM_5_CASES: readonly Stratum5GoldenCase[] = [
  ...STRATUM_5_GOLDEN_RETURNS,
  ...STRATUM_5_VARIANT_CASES,
];
