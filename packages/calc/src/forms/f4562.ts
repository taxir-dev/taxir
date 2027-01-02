import type {
  Cents,
  ComputedForm4562AssetTier5,
  ComputedForm4562Tier5,
  DepreciationComputationMethod,
  DepreciationConvention,
  DepreciationMethod,
  Form4562Asset,
  MacrsRecoveryClass,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addDollars,
  centsFromBigInt,
  compareUtf16CodeUnits,
  getRuleset,
  maxDollars,
  minDollars,
  multiplyDollarsByRateBpsToDollars,
  rateBps,
  roundCentsToDollars,
  roundRationalHalfUp,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import {
  MACRS_RATE_SCALE,
  applyDispositionProrationScaled,
  computeDirectStraightLineMacrsDollars,
  defaultGdsMethod,
  getMacrsAnnualRateScaled,
  getRecoveryYears,
} from './macrs-tables.js';

/** Minimal input slice required by `computeForm4562Tier5` (strict supertype of `TaxIRReturnInput`). */
export type Form4562InputSlice = Pick<TaxIRReturnInput, 'taxYear' | 'depreciation4562'> & {
  readonly income: Pick<TaxIRReturnInput['income'], 'w2'>;
};

function isRealPropertyClass(recoveryClass: MacrsRecoveryClass): boolean {
  return recoveryClass === '27_5_YR' || recoveryClass === '39_YR';
}

function isPersonalProperty200DbClass(recoveryClass: MacrsRecoveryClass): boolean {
  return (
    recoveryClass === '3_YR' ||
    recoveryClass === '5_YR' ||
    recoveryClass === '7_YR' ||
    recoveryClass === '10_YR'
  );
}

function getSec280FYearCapDollars(
  ruleset: TaxYearRuleset,
  recoveryYear: number,
  bonusEligible: boolean
): WholeDollars {
  const limits = ruleset.depreciation4562.sec280FAutoLimitsDollars.value;
  if (recoveryYear <= 1) {
    return bonusEligible ? limits.year1WithBonus : limits.year1WithoutBonus;
  }
  if (recoveryYear === 2) {
    return limits.year2;
  }
  if (recoveryYear === 3) {
    return limits.year3;
  }
  return limits.year4Plus;
}

function computeBusinessBasisCents(asset: Form4562Asset): Cents {
  const raw = roundRationalHalfUp(
    BigInt(asset.costBasisCents) * BigInt(asset.businessUseBps),
    10_000n
  );
  return centsFromBigInt(raw);
}

function computeMacrsForMethod(params: {
  readonly basisDollars: WholeDollars;
  readonly recoveryClass: MacrsRecoveryClass;
  readonly method: DepreciationMethod;
  readonly computationMethod: DepreciationComputationMethod;
  readonly convention: Exclude<DepreciationConvention, 'AUTO'>;
  readonly recoveryYear: number;
  readonly placedInServiceMonth: number;
  readonly disposedInCurrentYearInd: boolean;
  readonly disposedMonth?: number;
}): WholeDollars {
  const {
    basisDollars,
    recoveryClass,
    method,
    computationMethod,
    convention,
    recoveryYear,
    placedInServiceMonth,
    disposedInCurrentYearInd,
    disposedMonth,
  } = params;
  if (basisDollars <= 0 || recoveryYear < 1) {
    return ZERO_DOLLARS;
  }

  if (computationMethod !== 'PUB_946_TABLE') {
    const direct = computeDirectStraightLineMacrsDollars({
      basisDollars,
      recoveryClass,
      method,
      computationMethod,
      convention,
      recoveryYear,
      placedInServiceMonth,
      disposedInCurrentYearInd,
      ...(disposedMonth !== undefined ? { disposedMonth } : {}),
    });
    if (direct !== null) {
      return direct;
    }
  }

  let rateScaled = getMacrsAnnualRateScaled({
    recoveryClass,
    method,
    convention,
    recoveryYear,
    placedInServiceMonth,
  });

  if (disposedInCurrentYearInd && rateScaled > 0n) {
    const recYears = getRecoveryYears(recoveryClass, method);
    const isFinalTableYear =
      recoveryClass === '27_5_YR'
        ? recoveryYear >= 28
        : recoveryYear >= Math.ceil(recYears) + 1;
    rateScaled = applyDispositionProrationScaled({
      fullYearRateScaled: rateScaled,
      convention,
      recoveryYear,
      placedInServiceMonth,
      disposedMonth: disposedMonth ?? 6,
      isFinalTableYear,
    });
  }

  return wholeDollarsFromBigInt(
    roundRationalHalfUp(BigInt(basisDollars) * rateScaled, MACRS_RATE_SCALE)
  );
}

/** Input parameters for `computeForm4562Tier5`. */
export interface Form4562Tier5Params {
  readonly input: Form4562InputSlice;
  readonly ruleset?: TaxYearRuleset;
  /** Aggregate taxable income from active trades/businesses (incl. W-2 wages & active K-1 income) before § 179. */
  readonly businessIncomeBeforeSec179Dollars?: WholeDollars;
  /** Optional Schedule K-1 § 179 deduction items sharing Line 5 dollar limit & Line 11 business income limit. */
  readonly k1Sec179Items?: readonly { readonly k1_ref: string; readonly section179DeductionCents: Cents }[];
  readonly record?: AuditTraceRecorder;
}

/**
 * Computes Form 4562 Depreciation & Amortization (`IRC §§ 168, 168(k), 179, 280F, 56(a)(1)`):
 * - Automatic Mid-Quarter convention trigger (`> 40%` Q4 personal property basis)
 * - Listed property `<= 50%` disqualification (`ADS_SL`, no § 179, no bonus)
 * - Section 179 dollar limit, phaseout, heavy SUV cap, business-income limit & carryforward
 * - OBBBA `100%` bonus vs legacy pre-Jan-20-2025 `40%`/`20%` bonus with class opt-out
 * - Pub. 946 MACRS depreciation clamped to remaining basis & § 280F auto caps
 * - Form 6251 Line 2l AMT adjustment strictly for non-bonus `GDS_200DB` personal property
 * - Activity routing maps (`byBizRef`, `byRentalRef`, `homeOfficeDepreciationByBizRef`, `k1Sec179AllowedByRef`).
 */
export function computeForm4562Tier5(params: Form4562Tier5Params): ComputedForm4562Tier5 {
  const { input, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const rules = ruleset.depreciation4562;
  const f4562 = input.depreciation4562;
  const k1Sec179Items = (params.k1Sec179Items ?? []).filter((item) => item.section179DeductionCents > 0);

  if (
    k1Sec179Items.length === 0 &&
    (f4562 === undefined ||
      (f4562.assets.length === 0 &&
        f4562.priorYearSection179CarryoverCents === 0 &&
        f4562.priorYearMacrsContinuingCents === 0))
  ) {
    return Object.freeze({
      isAttached: false,
      usedMidQuarterConvention: false,
      section179DollarLimitDollars: rules.section179MaxDollars.value,
      section179ElectedDollars: ZERO_DOLLARS,
      section179BusinessIncomeLimitDollars: ZERO_DOLLARS,
      section179AllowedDollars: ZERO_DOLLARS,
      section179CarryforwardOutDollars: ZERO_DOLLARS,
      totalBonusDepreciationDollars: ZERO_DOLLARS,
      totalMacrsDepreciationDollars: ZERO_DOLLARS,
      priorYearMacrsContinuingDollars: ZERO_DOLLARS,
      totalDepreciationLine22Dollars: ZERO_DOLLARS,
      amtDepreciationAdjustmentLine2lDollars: ZERO_DOLLARS,
      byBizRef: Object.freeze({}),
      byRentalRef: Object.freeze({}),
      homeOfficeDepreciationByBizRef: Object.freeze({}),
      assets: Object.freeze([]),
    });
  }

  const sortedAssets = [...(f4562?.assets ?? [])].sort((a, b) =>
    compareUtf16CodeUnits(a.dep_asset_ref, b.dep_asset_ref)
  );
  const electOutClassSet = new Set<MacrsRecoveryClass>(f4562?.electOutBonusClasses ?? []);
  const minListedBps = rules.listedPropertyMinBusinessUseBps.value;

  // Compute Section 179 phaseout basis total (all qualifying personal/QIP property placed in service in taxYear)
  let totalSec179PlacedInServiceBasisBig = 0n;
  let totalPersonalCyBasisBig = 0n;
  let q4PersonalCyBasisBig = 0n;

  for (const asset of sortedAssets) {
    const bizBasisCents = computeBusinessBasisCents(asset);
    const bizBasisDollars = BigInt(roundCentsToDollars(bizBasisCents));
    const isCurrentYear = asset.placedInServiceYear === input.taxYear;
    const isReal = isRealPropertyClass(asset.recoveryClass);

    if (isCurrentYear && !isReal && asset.isSection179EligibleInd) {
      totalSec179PlacedInServiceBasisBig += bizBasisDollars;
    }

    if (isCurrentYear && !isReal && asset.convention === 'AUTO') {
      // Exclude § 179-elected basis from the 40% mid-quarter test (Treas. Reg. § 1.168(d)-1(b)(4))
      const listedDisq =
        asset.listedPropertyType !== 'NONE' && asset.businessUseBps <= minListedBps;
      const electedRawDollars =
        !listedDisq && asset.isSection179EligibleInd
          ? BigInt(roundCentsToDollars(asset.electSection179Cents))
          : 0n;
      const cappedElected =
        asset.listedPropertyType === 'HEAVY_SUV_OVER_6000_LBS'
          ? electedRawDollars < BigInt(rules.section179HeavySuvCapDollars.value)
            ? electedRawDollars
            : BigInt(rules.section179HeavySuvCapDollars.value)
          : electedRawDollars;
      const non179Basis =
        bizBasisDollars > cappedElected ? bizBasisDollars - cappedElected : 0n;
      totalPersonalCyBasisBig += non179Basis;
      if (asset.placedInServiceMonth >= 10) {
        q4PersonalCyBasisBig += non179Basis;
      }
    }
  }

  const autoMidQuarter =
    totalPersonalCyBasisBig > 0n &&
    q4PersonalCyBasisBig * 10_000n >
      totalPersonalCyBasisBig * BigInt(rules.midQuarterThresholdBps.value);
  const usedMidQuarterConvention = (f4562?.forceMidQuarterConventionInd ?? false) || autoMidQuarter;

  const phaseoutThreshold = rules.section179PhaseoutThresholdDollars.value;
  const maxSec179 = rules.section179MaxDollars.value;
  const phaseoutExcess =
    totalSec179PlacedInServiceBasisBig > BigInt(phaseoutThreshold)
      ? totalSec179PlacedInServiceBasisBig - BigInt(phaseoutThreshold)
      : 0n;
  const section179DollarLimitDollars = wholeDollarsFromBigInt(
    BigInt(maxSec179) > phaseoutExcess ? BigInt(maxSec179) - phaseoutExcess : 0n
  );

  // Business income limit before § 179 (caller may supply W-2 + Sch C pre-§179 profit)
  let fallbackBizIncomeBig = 0n;
  for (const w2 of input.income.w2) {
    fallbackBizIncomeBig += BigInt(w2.box1WagesCents);
  }
  const fallbackBizIncomeDollars = maxDollars(
    ZERO_DOLLARS,
    roundCentsToDollars(centsFromBigInt(fallbackBizIncomeBig))
  );
  const section179BusinessIncomeLimitDollars = maxDollars(
    ZERO_DOLLARS,
    params.businessIncomeBeforeSec179Dollars ?? fallbackBizIncomeDollars
  );

  const priorSec179CarryoverDollars = roundCentsToDollars(f4562?.priorYearSection179CarryoverCents ?? ZERO_CENTS);
  let remainingLine5DollarLimit = section179DollarLimitDollars;
  // Allocate prior-year § 179 carryover against Line 11 business income limit (does NOT consume current-year Line 5 dollar cap).
  const priorSec179AllowedDollars = minDollars(
    priorSec179CarryoverDollars,
    section179BusinessIncomeLimitDollars
  );
  let remainingBizIncomePool = subDollars(
    section179BusinessIncomeLimitDollars,
    priorSec179AllowedDollars
  );

  let totalElectedSec179Dollars = priorSec179CarryoverDollars;
  let totalSec179TentativeLine9Dollars = ZERO_DOLLARS;
  let totalSec179AllowedDollars = priorSec179AllowedDollars;
  let totalBonusDepreciationDollars = ZERO_DOLLARS;
  let totalMacrsDepreciationDollars = ZERO_DOLLARS;
  let amtDepreciationAdjustmentLine2lDollars = ZERO_DOLLARS;

  const byBizRefMap = new Map<string, WholeDollars>();
  const byRentalRefMap = new Map<string, WholeDollars>();
  const homeOfficeByBizRefMap = new Map<string, WholeDollars>();
  const computedAssets: ComputedForm4562AssetTier5[] = [];

  const addToMap = (map: Map<string, WholeDollars>, key: string | undefined, amt: WholeDollars) => {
    if (key === undefined || amt === 0) return;
    map.set(key, addDollars(map.get(key) ?? ZERO_DOLLARS, amt));
  };

  for (const asset of sortedAssets) {
    const bizBasisCents = computeBusinessBasisCents(asset);
    const businessBasisDollars = roundCentsToDollars(bizBasisCents);
    const priorDepDollars = roundCentsToDollars(asset.priorDepreciationAllowedCents);
    const maxRemainingBasisDollars = maxDollars(ZERO_DOLLARS, subDollars(businessBasisDollars, priorDepDollars));
    const isReal = isRealPropertyClass(asset.recoveryClass);
    const isCurrentYear = asset.placedInServiceYear === input.taxYear;
    const recoveryYear = input.taxYear - asset.placedInServiceYear + 1;

    const listedPropertyDisqualified =
      asset.listedPropertyType !== 'NONE' && asset.businessUseBps <= minListedBps;

    const methodUsed: DepreciationMethod = listedPropertyDisqualified
      ? 'ADS_SL'
      : (asset.method ?? defaultGdsMethod(asset.recoveryClass));

    const conventionUsed: Exclude<DepreciationConvention, 'AUTO'> = isReal
      ? 'MID_MONTH'
      : asset.convention === 'AUTO'
        ? usedMidQuarterConvention
          ? 'MID_QUARTER'
          : 'HALF_YEAR'
        : asset.convention === 'MID_MONTH'
          ? 'HALF_YEAR'
          : asset.convention;

    // 1. Section 179 election (same-year placed & disposed personal property gets $0)
    const canElect179 =
      isCurrentYear &&
      !asset.disposedInCurrentYearInd &&
      !isReal &&
      asset.isSection179EligibleInd &&
      !listedPropertyDisqualified &&
      asset.electSection179Cents > 0;
    let elected179Dollars = canElect179
      ? minDollars(roundCentsToDollars(asset.electSection179Cents), maxRemainingBasisDollars)
      : ZERO_DOLLARS;
    if (asset.listedPropertyType === 'HEAVY_SUV_OVER_6000_LBS') {
      elected179Dollars = minDollars(elected179Dollars, rules.section179HeavySuvCapDollars.value);
    }

    totalElectedSec179Dollars = addDollars(totalElectedSec179Dollars, elected179Dollars);

    let sec179TentativeLine9 = minDollars(elected179Dollars, remainingLine5DollarLimit);
    let sec280FCapped = false;

    const bonusEligible =
      isCurrentYear &&
      !asset.disposedInCurrentYearInd &&
      !isReal &&
      !listedPropertyDisqualified &&
      methodUsed !== 'ADS_SL' &&
      !asset.electOutBonusInd &&
      !electOutClassSet.has(asset.recoveryClass);

    const bonusRateBpsUsed = bonusEligible
      ? asset.acquiredBeforeJan202025Ind
        ? rules.legacyPreJan202025BonusRateBps.value
        : rules.obbbaBonusRateBps.value
      : rateBps(0);

    const proratedAutoCapDollars =
      asset.listedPropertyType === 'PASSENGER_AUTO'
        ? multiplyDollarsByRateBpsToDollars(
            getSec280FYearCapDollars(ruleset, recoveryYear, bonusEligible),
            asset.businessUseBps
          )
        : null;

    if (proratedAutoCapDollars !== null && sec179TentativeLine9 > proratedAutoCapDollars) {
      sec179TentativeLine9 = proratedAutoCapDollars;
      sec280FCapped = true;
    }

    remainingLine5DollarLimit = subDollars(remainingLine5DollarLimit, sec179TentativeLine9);
    totalSec179TentativeLine9Dollars = addDollars(
      totalSec179TentativeLine9Dollars,
      sec179TentativeLine9
    );

    const sec179AllowedDollars = minDollars(sec179TentativeLine9, remainingBizIncomePool);
    remainingBizIncomePool = subDollars(remainingBizIncomePool, sec179AllowedDollars);
    totalSec179AllowedDollars = addDollars(totalSec179AllowedDollars, sec179AllowedDollars);

    // 2. Bonus depreciation (reduce basis by tentative Line 9 § 179 so carried-forward § 179 cannot double-dip)
    const basisAfter179Dollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(maxRemainingBasisDollars, sec179TentativeLine9)
    );
    let bonusDepreciationDollars = bonusEligible
      ? multiplyDollarsByRateBpsToDollars(basisAfter179Dollars, bonusRateBpsUsed)
      : ZERO_DOLLARS;

    if (proratedAutoCapDollars !== null) {
      const remCapAfter179 = maxDollars(
        ZERO_DOLLARS,
        subDollars(proratedAutoCapDollars, sec179TentativeLine9)
      );
      if (bonusDepreciationDollars > remCapAfter179) {
        bonusDepreciationDollars = remCapAfter179;
        sec280FCapped = true;
      }
    }

    // 3. Regular MACRS depreciation (on basis remaining after tentative § 179 + bonus; prior depreciation already clamped)
    const basisAfter179AndBonusDollars = isCurrentYear
      ? maxDollars(ZERO_DOLLARS, subDollars(basisAfter179Dollars, bonusDepreciationDollars))
      : businessBasisDollars;
    const remBasisForMacrsDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(basisAfter179Dollars, bonusDepreciationDollars)
    );

    let macrsRegularDepreciationDollars =
      remBasisForMacrsDollars > 0
        ? minDollars(
            remBasisForMacrsDollars,
            computeMacrsForMethod({
              basisDollars: basisAfter179AndBonusDollars,
              recoveryClass: asset.recoveryClass,
              method: methodUsed,
              computationMethod: asset.computationMethod,
              convention: conventionUsed,
              recoveryYear,
              placedInServiceMonth: asset.placedInServiceMonth,
              disposedInCurrentYearInd: asset.disposedInCurrentYearInd,
              ...(asset.disposedMonth !== undefined ? { disposedMonth: asset.disposedMonth } : {}),
            })
          )
        : ZERO_DOLLARS;

    if (proratedAutoCapDollars !== null) {
      const remCap = maxDollars(
        ZERO_DOLLARS,
        subDollars(proratedAutoCapDollars, addDollars(sec179TentativeLine9, bonusDepreciationDollars))
      );
      if (macrsRegularDepreciationDollars > remCap) {
        macrsRegularDepreciationDollars = remCap;
        sec280FCapped = true;
      }
    }

    // 4. Form 6251 Line 2l AMT depreciation adjustment ONLY for non-bonus GDS 200% DB personal property
    const hasAmtDiff =
      bonusDepreciationDollars === 0 &&
      bonusRateBpsUsed === 0 &&
      methodUsed === 'GDS_200DB' &&
      isPersonalProperty200DbClass(asset.recoveryClass) &&
      !isReal;

    let macrsAmtDepreciationDollars = macrsRegularDepreciationDollars;
    let amtDepreciationAdjustmentDollars = ZERO_DOLLARS;
    if (hasAmtDiff) {
      macrsAmtDepreciationDollars = minDollars(
        remBasisForMacrsDollars,
        computeMacrsForMethod({
          basisDollars: basisAfter179AndBonusDollars,
          recoveryClass: asset.recoveryClass,
          method: 'GDS_150DB',
          computationMethod: 'PUB_946_TABLE',
          convention: conventionUsed,
          recoveryYear,
          placedInServiceMonth: asset.placedInServiceMonth,
          disposedInCurrentYearInd: asset.disposedInCurrentYearInd,
          ...(asset.disposedMonth !== undefined ? { disposedMonth: asset.disposedMonth } : {}),
        })
      );
      if (proratedAutoCapDollars !== null && macrsAmtDepreciationDollars > proratedAutoCapDollars) {
        macrsAmtDepreciationDollars = proratedAutoCapDollars;
      }
      amtDepreciationAdjustmentDollars = subDollars(
        macrsRegularDepreciationDollars,
        macrsAmtDepreciationDollars
      );
    }

    const totalAllowedDepreciationDollars = addDollars(
      sec179AllowedDollars,
      bonusDepreciationDollars,
      macrsRegularDepreciationDollars
    );

    totalBonusDepreciationDollars = addDollars(totalBonusDepreciationDollars, bonusDepreciationDollars);
    totalMacrsDepreciationDollars = addDollars(totalMacrsDepreciationDollars, macrsRegularDepreciationDollars);
    amtDepreciationAdjustmentLine2lDollars = addDollars(
      amtDepreciationAdjustmentLine2lDollars,
      amtDepreciationAdjustmentDollars
    );

    if (asset.activityType === 'SCHEDULE_C') {
      addToMap(byBizRefMap, asset.biz_ref, totalAllowedDepreciationDollars);
    } else if (asset.activityType === 'SCHEDULE_E_RENTAL') {
      addToMap(byRentalRefMap, asset.rental_ref, totalAllowedDepreciationDollars);
    } else if (asset.activityType === 'FORM_8829_HOME_OFFICE') {
      addToMap(homeOfficeByBizRefMap, asset.biz_ref, totalAllowedDepreciationDollars);
    }

    computedAssets.push(
      Object.freeze({
        dep_asset_ref: asset.dep_asset_ref,
        activityType: asset.activityType,
        ...(asset.biz_ref !== undefined ? { biz_ref: asset.biz_ref } : {}),
        ...(asset.rental_ref !== undefined ? { rental_ref: asset.rental_ref } : {}),
        recoveryClass: asset.recoveryClass,
        methodUsed,
        ...(asset.computationMethod !== 'PUB_946_TABLE'
          ? { computationMethodUsed: asset.computationMethod }
          : {}),
        conventionUsed,
        listedPropertyType: asset.listedPropertyType,
        listedPropertyDisqualified,
        businessBasisDollars,
        section179AllowedDollars: sec179AllowedDollars,
        bonusRateBpsUsed,
        bonusDepreciationDollars,
        macrsRegularDepreciationDollars,
        macrsAmtDepreciationDollars,
        amtDepreciationAdjustmentDollars,
        sec280FCapped,
        totalAllowedDepreciationDollars,
      })
    );
  }

  // Allocate remaining Line 5 dollar limit and Line 11 business-income limit to Schedule K-1 § 179 items
  const sortedK1Sec179 = [...k1Sec179Items].sort((a, b) =>
    compareUtf16CodeUnits(a.k1_ref, b.k1_ref)
  );
  const k1Sec179AllowedByRefMap = new Map<string, WholeDollars>();
  for (const item of sortedK1Sec179) {
    const elected179Dollars = roundCentsToDollars(item.section179DeductionCents);
    totalElectedSec179Dollars = addDollars(totalElectedSec179Dollars, elected179Dollars);
    const sec179TentativeLine9 = minDollars(elected179Dollars, remainingLine5DollarLimit);
    remainingLine5DollarLimit = subDollars(remainingLine5DollarLimit, sec179TentativeLine9);
    totalSec179TentativeLine9Dollars = addDollars(
      totalSec179TentativeLine9Dollars,
      sec179TentativeLine9
    );
    const sec179AllowedDollars = minDollars(sec179TentativeLine9, remainingBizIncomePool);
    remainingBizIncomePool = subDollars(remainingBizIncomePool, sec179AllowedDollars);
    totalSec179AllowedDollars = addDollars(totalSec179AllowedDollars, sec179AllowedDollars);
    k1Sec179AllowedByRefMap.set(
      item.k1_ref,
      addDollars(k1Sec179AllowedByRefMap.get(item.k1_ref) ?? ZERO_DOLLARS, sec179AllowedDollars)
    );
  }

  // Only Line 11 business-income-limited § 179 (prior carryover + current tentative Line 9 - Line 12 allowed) carries forward.
  const section179CarryforwardOutDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(
      addDollars(priorSec179CarryoverDollars, totalSec179TentativeLine9Dollars),
      totalSec179AllowedDollars
    )
  );
  const priorYearMacrsContinuingDollars = roundCentsToDollars(
    f4562?.priorYearMacrsContinuingCents ?? ZERO_CENTS
  );
  const totalDepreciationLine22Dollars = addDollars(
    totalSec179AllowedDollars,
    totalBonusDepreciationDollars,
    totalMacrsDepreciationDollars,
    priorYearMacrsContinuingDollars
  );

  const byBizRef: Record<string, WholeDollars> = {};
  for (const key of Array.from(byBizRefMap.keys()).sort(compareUtf16CodeUnits)) {
    byBizRef[key] = byBizRefMap.get(key)!;
  }
  const byRentalRef: Record<string, WholeDollars> = {};
  for (const key of Array.from(byRentalRefMap.keys()).sort(compareUtf16CodeUnits)) {
    byRentalRef[key] = byRentalRefMap.get(key)!;
  }
  const homeOfficeDepreciationByBizRef: Record<string, WholeDollars> = {};
  for (const key of Array.from(homeOfficeByBizRefMap.keys()).sort(compareUtf16CodeUnits)) {
    homeOfficeDepreciationByBizRef[key] = homeOfficeByBizRefMap.get(key)!;
  }
  const k1Sec179AllowedByRef: Record<string, WholeDollars> = {};
  for (const key of Array.from(k1Sec179AllowedByRefMap.keys()).sort(compareUtf16CodeUnits)) {
    k1Sec179AllowedByRef[key] = k1Sec179AllowedByRefMap.get(key)!;
  }

  if (record !== undefined) {
    const f4562Auth = ruleset.capabilityManifest.forms.F4562.authority;
    record(
      createDollarLineTrace({
        lineId: 'f4562.line22',
        outputDollars: totalDepreciationLine22Dollars,
        inputs: [
          ...(f4562 !== undefined ? ['depreciation4562.assets[*]'] : []),
          ...(sortedK1Sec179.length > 0 ? ['income.scheduleK1[*].section179DeductionCents'] : []),
        ],
        formulaId: 'f4562_total_depreciation_line22',
        authorityRef: withAuthorityLine(f4562Auth, 'Form 4562 Line 22'),
      })
    );
    if (amtDepreciationAdjustmentLine2lDollars !== 0) {
      record(
        createDollarLineTrace({
          lineId: 'f6251.line2l',
          outputDollars: amtDepreciationAdjustmentLine2lDollars,
          inputs: ['depreciation4562.assets[*]'],
          formulaId: 'irc_56a1_amt_depreciation_200db_vs_150db',
          authorityRef: withAuthorityLine(f4562Auth, 'Form 6251 Line 2l'),
        })
      );
    }
  }

  return Object.freeze({
    isAttached: true,
    usedMidQuarterConvention,
    section179DollarLimitDollars,
    section179ElectedDollars: totalElectedSec179Dollars,
    section179BusinessIncomeLimitDollars,
    section179AllowedDollars: totalSec179AllowedDollars,
    section179CarryforwardOutDollars,
    totalBonusDepreciationDollars,
    totalMacrsDepreciationDollars,
    priorYearMacrsContinuingDollars,
    totalDepreciationLine22Dollars,
    amtDepreciationAdjustmentLine2lDollars,
    byBizRef: Object.freeze(byBizRef),
    byRentalRef: Object.freeze(byRentalRef),
    homeOfficeDepreciationByBizRef: Object.freeze(homeOfficeDepreciationByBizRef),
    ...(k1Sec179AllowedByRefMap.size > 0
      ? { k1Sec179AllowedByRef: Object.freeze(k1Sec179AllowedByRef) }
      : {}),
    assets: Object.freeze(computedAssets),
  });
}
