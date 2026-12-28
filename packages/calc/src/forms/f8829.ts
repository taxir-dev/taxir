import type {
  ComputedForm4562Tier5,
  ComputedForm8829BusinessTier5,
  ComputedForm8829Tier5,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_DOLLARS,
  addDollars,
  centsFromBigInt,
  compareUtf16CodeUnits,
  getRuleset,
  maxDollars,
  minDollars,
  rateBps,
  roundCentsToDollars,
  roundRationalHalfUp,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { MACRS_RATE_SCALE, getMacrsAnnualRateScaled } from './macrs-tables.js';

const HOURS_PER_NON_LEAP_YEAR = 8_760n;

/** Input parameters for `computeForm8829Tier5`. */
export interface Form8829Tier5Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly form4562?: ComputedForm4562Tier5;
  /** Map of `biz_ref` -> tentative profit (`grossIncome - schCExpenses - form4562BizDep`). */
  readonly tentativeProfitByBizRef: Readonly<Record<string, WholeDollars>>;
  readonly record?: AuditTraceRecorder;
}

function prorateCentsByRatio(centsVal: bigint, num: bigint, den: bigint): bigint {
  if (centsVal <= 0n || den <= 0n || num <= 0n) {
    return 0n;
  }
  return roundRationalHalfUp(centsVal * num, den);
}

/**
 * Computes Form 8829 Actual Expenses for Business Use of Your Home (`IRC § 280A`):
 * - Exact square-footage ratio (× daycare `hours / 8760` time factor when `isDaycareFacilityInd`)
 * - 3-tier ordering waterfall (Line 14 mortgage/taxes/casualty always allowed ->
 *   Line 26 operating + carryover -> Line 33 39-yr building & linked 4562 depreciation + carryover)
 * - Exact Schedule A mortgage interest / real estate tax split offsets unless
 *   `scheduleAAlreadyNetOfHomeOfficeInd` is set.
 */
export function computeForm8829Tier5(params: Form8829Tier5Params): ComputedForm8829Tier5 {
  const { input, form4562, tentativeProfitByBizRef, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const entries = input.homeOffice8829;

  if (entries === undefined || entries.length === 0) {
    return Object.freeze({
      isAttached: false,
      businesses: Object.freeze([]),
      totalAllowableHomeOfficeDollars: ZERO_DOLLARS,
      totalScheduleAMortgageInterestOffsetDollars: ZERO_DOLLARS,
      totalScheduleARealEstateTaxOffsetDollars: ZERO_DOLLARS,
    });
  }

  const bizByRef = new Map(input.income.scheduleC.map((b) => [b.biz_ref, b]));
  const sortedEntries = [...entries].sort((a, b) =>
    compareUtf16CodeUnits(a.home_office_ref, b.home_office_ref)
  );

  const computedBusinesses: ComputedForm8829BusinessTier5[] = [];
  let totalAllowableHomeOfficeDollars = ZERO_DOLLARS;
  let totalScheduleAMortgageInterestOffsetDollars = ZERO_DOLLARS;
  let totalScheduleARealEstateTaxOffsetDollars = ZERO_DOLLARS;

  for (const entry of sortedEntries) {
    const rawBiz = bizByRef.get(entry.biz_ref);
    // Do not apply Form 8829 when simplified home office conflicts or sq ft is invalid; lint emits ERROR.
    if (
      rawBiz === undefined ||
      rawBiz.simplifiedHomeOfficeSqFt > 0 ||
      entry.officeSqFt > entry.totalHomeSqFt
    ) {
      continue;
    }

    const ratioNum = entry.isDaycareFacilityInd
      ? BigInt(entry.officeSqFt) * BigInt(entry.daycareHoursUsedInYear ?? 0)
      : BigInt(entry.officeSqFt);
    const ratioDen = entry.isDaycareFacilityInd
      ? BigInt(entry.totalHomeSqFt) * HOURS_PER_NON_LEAP_YEAR
      : BigInt(entry.totalHomeSqFt);

    const bpsNumber = Number(
      roundRationalHalfUp(ratioNum * 10_000n, ratioDen > 0n ? ratioDen : 1n)
    );
    const businessUseBps = rateBps(Math.min(10_000, Math.max(0, bpsNumber)));

    const tentativeProfitLine8Dollars = maxDollars(
      ZERO_DOLLARS,
      tentativeProfitByBizRef[entry.biz_ref] ?? ZERO_DOLLARS
    );

    // Tier 1 (Form 8829 Line 14): Direct + indirect * % mortgage interest, real estate taxes, casualty
    const mortgageCents =
      BigInt(entry.directMortgageInterestCents) +
      prorateCentsByRatio(BigInt(entry.indirectMortgageInterestCents), ratioNum, ratioDen);
    const reTaxCents =
      BigInt(entry.directRealEstateTaxesCents) +
      prorateCentsByRatio(BigInt(entry.indirectRealEstateTaxesCents), ratioNum, ratioDen);
    const casualtyCents =
      BigInt(entry.directCasualtyLossCents) +
      prorateCentsByRatio(BigInt(entry.indirectCasualtyLossCents), ratioNum, ratioDen);

    const tier1MortgageAndTaxesLine14Dollars = roundCentsToDollars(
      centsFromBigInt(mortgageCents + reTaxCents + casualtyCents)
    );

    const scheduleAMortgageInterestOffsetDollars = entry.scheduleAAlreadyNetOfHomeOfficeInd
      ? ZERO_DOLLARS
      : roundCentsToDollars(centsFromBigInt(mortgageCents));
    const scheduleARealEstateTaxOffsetDollars = entry.scheduleAAlreadyNetOfHomeOfficeInd
      ? ZERO_DOLLARS
      : roundCentsToDollars(centsFromBigInt(reTaxCents));

    // Line 15 = max(0, Line 8 - Line 14)
    const line15Dollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(tentativeProfitLine8Dollars, tier1MortgageAndTaxesLine14Dollars)
    );

    // Tier 2 (Lines 16–26, carryover Line 43): operating expenses + prior carryover
    const indirectOperatingCents =
      BigInt(entry.indirectInsuranceCents) +
      BigInt(entry.indirectRentCents) +
      BigInt(entry.indirectRepairsAndMaintenanceCents) +
      BigInt(entry.indirectUtilitiesCents) +
      BigInt(entry.indirectOtherExpensesCents);
    const currentOperatingCents =
      BigInt(entry.directOperatingExpensesCents) +
      prorateCentsByRatio(indirectOperatingCents, ratioNum, ratioDen);
    const operatingPoolLine25Dollars = addDollars(
      roundCentsToDollars(centsFromBigInt(currentOperatingCents)),
      roundCentsToDollars(entry.priorYearCarryoverOperatingCents)
    );
    const tier2AllowableOperatingLine26Dollars = minDollars(line15Dollars, operatingPoolLine25Dollars);
    const carryoverOperatingOutLine43Dollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(operatingPoolLine25Dollars, tier2AllowableOperatingLine26Dollars)
    );

    // Tier 3 (Lines 27–33, carryover Line 44): 39-yr home depreciation + linked Form 4562 home office dep
    const line27Dollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(line15Dollars, tier2AllowableOperatingLine26Dollars)
    );

    const basisCapBig =
      entry.homeFmvAtFirstBusinessUseCents !== undefined
        ? BigInt(Math.min(entry.homeAdjustedBasisCents, entry.homeFmvAtFirstBusinessUseCents))
        : BigInt(entry.homeAdjustedBasisCents);
    const buildingDepreciableCents =
      basisCapBig > BigInt(entry.landValueCents) ? basisCapBig - BigInt(entry.landValueCents) : 0n;
    const allocatedBuildingBasisDollars = roundCentsToDollars(
      centsFromBigInt(prorateCentsByRatio(buildingDepreciableCents, ratioNum, ratioDen))
    );

    let buildingDepreciationDollars = ZERO_DOLLARS;
    if (
      allocatedBuildingBasisDollars > 0 &&
      entry.firstBusinessUseYear !== undefined &&
      entry.firstBusinessUseMonth !== undefined
    ) {
      const recoveryYear = input.taxYear - entry.firstBusinessUseYear + 1;
      const rateScaled = getMacrsAnnualRateScaled({
        recoveryClass: '39_YR',
        method: 'GDS_SL',
        convention: 'MID_MONTH',
        recoveryYear,
        placedInServiceMonth: entry.firstBusinessUseMonth,
      });
      buildingDepreciationDollars = wholeDollarsFromBigInt(
        roundRationalHalfUp(BigInt(allocatedBuildingBasisDollars) * rateScaled, MACRS_RATE_SCALE)
      );
    }

    const linkedForm4562HomeOfficeDepDollars =
      form4562?.homeOfficeDepreciationByBizRef[entry.biz_ref] ?? ZERO_DOLLARS;
    const tier3HomeDepreciationLine30Dollars = addDollars(
      buildingDepreciationDollars,
      linkedForm4562HomeOfficeDepDollars
    );
    const depPoolLine32Dollars = addDollars(
      tier3HomeDepreciationLine30Dollars,
      roundCentsToDollars(entry.priorYearCarryoverDepreciationCents)
    );
    const tier3AllowableDepreciationLine33Dollars = minDollars(line27Dollars, depPoolLine32Dollars);
    const carryoverDepreciationOutLine44Dollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(depPoolLine32Dollars, tier3AllowableDepreciationLine33Dollars)
    );

    // Total Line 36 = Line 14 (always allowed) + Line 26 + Line 33
    const allowableHomeOfficeLine36Dollars = addDollars(
      tier1MortgageAndTaxesLine14Dollars,
      tier2AllowableOperatingLine26Dollars,
      tier3AllowableDepreciationLine33Dollars
    );

    totalAllowableHomeOfficeDollars = addDollars(
      totalAllowableHomeOfficeDollars,
      allowableHomeOfficeLine36Dollars
    );
    totalScheduleAMortgageInterestOffsetDollars = addDollars(
      totalScheduleAMortgageInterestOffsetDollars,
      scheduleAMortgageInterestOffsetDollars
    );
    totalScheduleARealEstateTaxOffsetDollars = addDollars(
      totalScheduleARealEstateTaxOffsetDollars,
      scheduleARealEstateTaxOffsetDollars
    );

    computedBusinesses.push(
      Object.freeze({
        home_office_ref: entry.home_office_ref,
        biz_ref: entry.biz_ref,
        businessUseBps,
        tentativeProfitLine8Dollars,
        tier1MortgageAndTaxesLine14Dollars,
        tier2AllowableOperatingLine26Dollars,
        tier3HomeDepreciationLine30Dollars,
        tier3AllowableDepreciationLine33Dollars,
        allowableHomeOfficeLine36Dollars,
        carryoverOperatingOutLine43Dollars,
        carryoverDepreciationOutLine44Dollars,
        scheduleAMortgageInterestOffsetDollars,
        scheduleARealEstateTaxOffsetDollars,
      })
    );

    if (record !== undefined) {
      const f8829Auth = ruleset.capabilityManifest.forms.F8829.authority;
      record(
        createDollarLineTrace({
          lineId: `f8829.${entry.home_office_ref}.line36`,
          outputDollars: allowableHomeOfficeLine36Dollars,
          inputs: [
            `homeOffice8829[${entry.home_office_ref}]`,
            `schC.${entry.biz_ref}.tentativeProfit`,
          ],
          formulaId: 'f8829_three_tier_ordering_waterfall',
          authorityRef: withAuthorityLine(f8829Auth, 'Form 8829 Line 36'),
        })
      );
    }
  }

  return Object.freeze({
    isAttached: computedBusinesses.length > 0,
    businesses: Object.freeze(computedBusinesses),
    totalAllowableHomeOfficeDollars,
    totalScheduleAMortgageInterestOffsetDollars,
    totalScheduleARealEstateTaxOffsetDollars,
  });
}
