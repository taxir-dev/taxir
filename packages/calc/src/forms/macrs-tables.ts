import {
  ZERO_DOLLARS,
  roundRationalHalfUp,
  wholeDollarsFromBigInt,
  type DepreciationComputationMethod,
  type DepreciationConvention,
  type DepreciationMethod,
  type MacrsRecoveryClass,
  type WholeDollars,
} from '@taxir/core';

/** Scale factor for exact integer MACRS rates (`100_000n` = `100.000%`). */
export const MACRS_RATE_SCALE = 100_000n;

/** Scale factor for IRS Form 4562 Instructions Column (g) 4-decimal mid-month multipliers. */
export const FORM_4562_MID_MONTH_MULTIPLIER_SCALE = 10_000n;

/**
 * IRS Form 4562 Instructions Column (g) first-year mid-month multipliers scaled by `10_000n`
 * for placed-in-service months 1..12 (`(25 - 2*m) / 24` rounded to 4 decimals).
 */
export const FORM_4562_MID_MONTH_MULTIPLIERS_SCALED: readonly number[] = Object.freeze([
  9_583, 8_750, 7_917, 7_083, 6_250, 5_417, 4_583, 3_750, 2_917, 2_083, 1_250, 417,
]);

/**
 * IRS Pub. 946 Table A-1: GDS Half-Year (200% DB for 3/5/7/10-yr; 150% DB for 15/20-yr).
 * All arrays are 0-indexed (`index 0` = recovery year 1) and sum to `100_000`.
 */
export const PUB_946_TABLE_A1_HALF_YEAR: Readonly<
  Record<'3_YR' | '5_YR' | '7_YR' | '10_YR' | '15_YR' | '20_YR', readonly number[]>
> = Object.freeze({
  '3_YR': Object.freeze([33_330, 44_450, 14_810, 7_410]),
  '5_YR': Object.freeze([20_000, 32_000, 19_200, 11_520, 11_520, 5_760]),
  '7_YR': Object.freeze([14_290, 24_490, 17_490, 12_490, 8_930, 8_920, 8_930, 4_460]),
  '10_YR': Object.freeze([
    10_000, 18_000, 14_400, 11_520, 9_220, 7_370, 6_550, 6_550, 6_560, 6_550, 3_280,
  ]),
  '15_YR': Object.freeze([
    5_000, 9_500, 8_550, 7_700, 6_930, 6_230, 5_900, 5_900, 5_910, 5_900, 5_910, 5_900, 5_910,
    5_900, 5_910, 2_950,
  ]),
  '20_YR': Object.freeze([
    3_750, 7_219, 6_677, 6_177, 5_713, 5_285, 4_888, 4_522, 4_462, 4_461, 4_462, 4_461, 4_462,
    4_461, 4_462, 4_461, 4_462, 4_461, 4_462, 4_461, 2_231,
  ]),
});

/**
 * IRS Pub. 946 Table A-14: GDS/AMT 150% DB Half-Year for 3/5/7/10-yr personal property.
 */
export const PUB_946_TABLE_A14_150DB_HALF_YEAR: Readonly<
  Record<'3_YR' | '5_YR' | '7_YR' | '10_YR', readonly number[]>
> = Object.freeze({
  '3_YR': Object.freeze([25_000, 37_500, 25_000, 12_500]),
  '5_YR': Object.freeze([15_000, 25_500, 17_850, 16_660, 16_660, 8_330]),
  '7_YR': Object.freeze([10_710, 19_130, 15_030, 12_250, 12_250, 12_250, 12_250, 6_130]),
  '10_YR': Object.freeze([
    7_500, 13_880, 11_790, 10_020, 8_740, 8_740, 8_740, 8_740, 8_740, 8_740, 4_370,
  ]),
});

/** IRS Pub. 946 Tables A-2..A-5 for 5-year GDS 200% DB Mid-Quarter (Q1..Q4). */
export const PUB_946_5YR_MID_QUARTER: Readonly<Record<1 | 2 | 3 | 4, readonly number[]>> =
  Object.freeze({
    1: Object.freeze([35_000, 26_000, 15_600, 11_010, 11_010, 1_380]),
    2: Object.freeze([25_000, 30_000, 18_000, 11_370, 11_370, 4_260]),
    3: Object.freeze([15_000, 34_000, 20_400, 12_240, 11_300, 7_060]),
    4: Object.freeze([5_000, 38_000, 22_800, 13_680, 10_940, 9_580]),
  });

/** IRS Pub. 946 Table A-6: 27.5-yr Residential Rental Property Year 1 by placed-in-service month (1..12). */
export const PUB_946_TABLE_A6_27_5_YR_YEAR1: readonly number[] = Object.freeze([
  3_485, 3_182, 2_879, 2_576, 2_273, 1_970, 1_667, 1_364, 1_061, 758, 455, 152,
]);

/** IRS Pub. 946 Table A-7a: 39-yr Nonresidential Real Property Year 1 by placed-in-service month (1..12). */
export const PUB_946_TABLE_A7A_39_YR_YEAR1: readonly number[] = Object.freeze([
  2_461, 2_247, 2_033, 1_819, 1_605, 1_391, 1_177, 963, 749, 535, 321, 107,
]);

/** IRS Pub. 946 Table A-7a: 39-yr final year (year 40) by placed-in-service month (1..12). */
export const PUB_946_TABLE_A7A_39_YR_YEAR40: readonly number[] = Object.freeze([
  107, 321, 535, 749, 963, 1_177, 1_391, 1_605, 1_819, 2_033, 2_247, 2_461,
]);

/** Returns quarter number (1..4) for a calendar month (1..12). */
export function monthToQuarter(month: number): 1 | 2 | 3 | 4 {
  if (month <= 3) return 1;
  if (month <= 6) return 2;
  if (month <= 9) return 3;
  return 4;
}

/** Returns GDS recovery period in years as an integer multiplier (`27.5` uses `55/2` internally). */
export function getRecoveryYears(
  recoveryClass: MacrsRecoveryClass,
  method: DepreciationMethod
): number {
  switch (recoveryClass) {
    case '3_YR':
      return 3;
    case '5_YR':
      return 5;
    case '7_YR':
      return 7;
    case '10_YR':
      return 10;
    case '15_YR':
      return method === 'ADS_SL' ? 20 : 15;
    case 'QIP_15_YR':
      return method === 'ADS_SL' ? 20 : 15;
    case '20_YR':
      return method === 'ADS_SL' ? 25 : 20;
    case '27_5_YR':
      return method === 'ADS_SL' ? 30 : 27.5;
    case '39_YR':
      return method === 'ADS_SL' ? 40 : 39;
  }
}

/** Exact Rev. Proc. 87-57 declining-balance to straight-line schedule scaled by `100_000n`. */
function computeExactDbToSlSchedule(
  recoveryYears: number,
  dbFactorNum: bigint,
  dbFactorDen: bigint,
  firstYearNum: bigint,
  firstYearDen: bigint
): bigint[] {
  const N = BigInt(recoveryYears);
  const scale = MACRS_RATE_SCALE * 1_000_000n;
  let remaining = scale;
  const rates: bigint[] = [];
  const totalYears = recoveryYears + 1;

  for (let year = 1; year <= totalYears; year++) {
    if (remaining <= 0n) {
      rates.push(0n);
      continue;
    }
    if (year === totalYears) {
      rates.push((remaining + 500_000n) / 1_000_000n);
      remaining = 0n;
      continue;
    }

    // Remaining recovery life at start of `year` expressed in `firstYearDen`ths
    const elapsedNum =
      year === 1 ? 0n : firstYearNum + BigInt(year - 2) * firstYearDen;
    const remLifeNum = N * firstYearDen - elapsedNum;

    let deduction: bigint;
    if (remLifeNum <= firstYearDen) {
      deduction = remaining;
    } else if (year === 1) {
      deduction = (remaining * dbFactorNum * firstYearNum) / (N * dbFactorDen * firstYearDen);
    } else {
      const dbDed = (remaining * dbFactorNum) / (N * dbFactorDen);
      const slDed = (remaining * firstYearDen) / remLifeNum;
      deduction = dbDed >= slDed ? dbDed : slDed;
    }

    if (deduction > remaining) {
      deduction = remaining;
    }
    rates.push((deduction + 500_000n) / 1_000_000n);
    remaining -= deduction;
  }

  return rates;
}

/** Default GDS method for a MACRS recovery class. */
export function defaultGdsMethod(recoveryClass: MacrsRecoveryClass): DepreciationMethod {
  switch (recoveryClass) {
    case '3_YR':
    case '5_YR':
    case '7_YR':
    case '10_YR':
      return 'GDS_200DB';
    case '15_YR':
    case '20_YR':
      return 'GDS_150DB';
    case 'QIP_15_YR':
    case '27_5_YR':
    case '39_YR':
      return 'GDS_SL';
  }
}

/** Returns exact annual MACRS percentage rate scaled by `100_000n` (e.g. `20_000n` = `20.00%`). */
export function getMacrsAnnualRateScaled(params: {
  readonly recoveryClass: MacrsRecoveryClass;
  readonly method: DepreciationMethod;
  readonly convention: Exclude<DepreciationConvention, 'AUTO'>;
  readonly recoveryYear: number;
  readonly placedInServiceMonth: number;
}): bigint {
  const { recoveryClass, method, convention, recoveryYear, placedInServiceMonth } = params;
  if (recoveryYear < 1) {
    return 0n;
  }

  const mIdx = Math.min(12, Math.max(1, placedInServiceMonth)) - 1;

  // 27.5-yr Residential Rental Property (Table A-6 Mid-Month)
  if (recoveryClass === '27_5_YR') {
    if (method === 'ADS_SL') {
      if (recoveryYear === 1) {
        return ((25n - 2n * BigInt(mIdx + 1)) * MACRS_RATE_SCALE + 360n) / 720n;
      }
      if (recoveryYear <= 30) {
        return (MACRS_RATE_SCALE + 15n) / 30n;
      }
      if (recoveryYear === 31) {
        const used =
          ((25n - 2n * BigInt(mIdx + 1)) * MACRS_RATE_SCALE + 360n) / 720n +
          29n * ((MACRS_RATE_SCALE + 15n) / 30n);
        return used < MACRS_RATE_SCALE ? MACRS_RATE_SCALE - used : 0n;
      }
      return 0n;
    }

    if (recoveryYear === 1) {
      return BigInt(PUB_946_TABLE_A6_27_5_YR_YEAR1[mIdx]!);
    }
    if (recoveryYear >= 2 && recoveryYear <= 27) {
      if (recoveryYear >= 10 && recoveryYear % 2 === 0) {
        return 3_637n;
      }
      return 3_636n;
    }
    const priorSum = BigInt(PUB_946_TABLE_A6_27_5_YR_YEAR1[mIdx]!) + 94_545n;
    const rem = MACRS_RATE_SCALE - priorSum;
    if (recoveryYear === 28) {
      return rem > 3_636n ? 3_636n : rem;
    }
    if (recoveryYear === 29) {
      return rem > 3_636n ? rem - 3_636n : 0n;
    }
    return 0n;
  }

  // 39-yr Nonresidential Real Property & Form 8829 Home Office (Table A-7a Mid-Month)
  if (recoveryClass === '39_YR') {
    if (method === 'ADS_SL') {
      if (recoveryYear === 1) {
        return ((25n - 2n * BigInt(mIdx + 1)) * MACRS_RATE_SCALE + 480n) / 960n;
      }
      if (recoveryYear <= 40) {
        return 2_500n;
      }
      if (recoveryYear === 41) {
        const y1 = ((25n - 2n * BigInt(mIdx + 1)) * MACRS_RATE_SCALE + 480n) / 960n;
        const used = y1 + 39n * 2_500n;
        return used < MACRS_RATE_SCALE ? MACRS_RATE_SCALE - used : 0n;
      }
      return 0n;
    }

    if (recoveryYear === 1) {
      return BigInt(PUB_946_TABLE_A7A_39_YR_YEAR1[mIdx]!);
    }
    if (recoveryYear >= 2 && recoveryYear <= 39) {
      return 2_564n;
    }
    if (recoveryYear === 40) {
      return BigInt(PUB_946_TABLE_A7A_39_YR_YEAR40[mIdx]!);
    }
    return 0n;
  }

  // Personal property & QIP (3/5/7/10/15/20/QIP_15_YR)
  if (convention === 'HALF_YEAR') {
    if (method === 'GDS_200DB' && (recoveryClass === '3_YR' || recoveryClass === '5_YR' || recoveryClass === '7_YR' || recoveryClass === '10_YR')) {
      const table = PUB_946_TABLE_A1_HALF_YEAR[recoveryClass];
      return BigInt(table[recoveryYear - 1] ?? 0);
    }
    if (method === 'GDS_150DB') {
      if (recoveryClass === '3_YR' || recoveryClass === '5_YR' || recoveryClass === '7_YR' || recoveryClass === '10_YR') {
        const table = PUB_946_TABLE_A14_150DB_HALF_YEAR[recoveryClass];
        return BigInt(table[recoveryYear - 1] ?? 0);
      }
      if (recoveryClass === '15_YR' || recoveryClass === '20_YR') {
        const table = PUB_946_TABLE_A1_HALF_YEAR[recoveryClass];
        return BigInt(table[recoveryYear - 1] ?? 0);
      }
    }
  }

  if (
    convention === 'MID_QUARTER' &&
    method === 'GDS_200DB' &&
    recoveryClass === '5_YR'
  ) {
    const q = monthToQuarter(placedInServiceMonth);
    return BigInt(PUB_946_5YR_MID_QUARTER[q][recoveryYear - 1] ?? 0);
  }

  const recoveryYears = getRecoveryYears(recoveryClass, method);
  const [dbNum, dbDen] =
    method === 'GDS_200DB' ? [2n, 1n] : method === 'GDS_150DB' ? [3n, 2n] : [1n, 1n];
  const [fyNum, fyDen] =
    convention === 'MID_QUARTER'
      ? [BigInt(9 - 2 * monthToQuarter(placedInServiceMonth)), 8n]
      : [1n, 2n];
  const schedule = computeExactDbToSlSchedule(recoveryYears, dbNum, dbDen, fyNum, fyDen);
  return schedule[recoveryYear - 1] ?? 0n;
}

/**
 * Applies disposition-year proration per IRS Pub. 946:
 * - `MID_MONTH`: `(2 * disposedMonth - 1) / 24` (or `(disposedMonth - placedInServiceMonth) / 12` if same year)
 * - `MID_QUARTER`: `(2 * disposedQuarter - 1) / 8` (or `0` if placed & disposed in same year)
 * - `HALF_YEAR`: `1 / 2` (or `0` if placed & disposed in same year)
 */
export function applyDispositionProrationScaled(params: {
  readonly fullYearRateScaled: bigint;
  readonly convention: Exclude<DepreciationConvention, 'AUTO'>;
  readonly recoveryYear: number;
  readonly placedInServiceMonth: number;
  readonly disposedMonth: number;
  readonly isFinalTableYear: boolean;
}): bigint {
  const {
    fullYearRateScaled,
    convention,
    recoveryYear,
    placedInServiceMonth,
    disposedMonth,
    isFinalTableYear,
  } = params;
  const dMonth = Math.min(12, Math.max(1, disposedMonth));

  if (convention === 'MID_MONTH') {
    if (recoveryYear === 1) {
      const held = Math.max(0, dMonth - placedInServiceMonth);
      const y1HalfMonths = BigInt(25 - 2 * placedInServiceMonth);
      return (fullYearRateScaled * BigInt(2 * held) + y1HalfMonths / 2n) / y1HalfMonths;
    }
    if (isFinalTableYear) {
      return fullYearRateScaled;
    }
    const factorNum = BigInt(2 * dMonth - 1);
    return (fullYearRateScaled * factorNum + 12n) / 24n;
  }

  // Personal property disposed in same year placed in service receives $0 depreciation.
  if (recoveryYear === 1) {
    return 0n;
  }
  if (isFinalTableYear) {
    return fullYearRateScaled;
  }

  if (convention === 'MID_QUARTER') {
    const q = monthToQuarter(dMonth);
    const factorNum = BigInt(2 * q - 1);
    return (fullYearRateScaled * factorNum + 4n) / 8n;
  }

  return (fullYearRateScaled + 1n) / 2n;
}

/**
 * Computes direct straight-line mid-month MACRS depreciation in whole dollars for real property
 * (`27_5_YR` and `39_YR`, `GDS_SL` or `ADS_SL`) using either:
 * - `DIRECT_STRAIGHT_LINE_WORKSHEET`: Form 4562 Instructions Col. (g) 4-decimal mid-month multipliers
 * - `DIRECT_EXACT_FORMULA`: Pub. 946 exact `(25 - 2*m) / 24` mid-month formula
 *
 * Returns `null` for non-real-property or non-straight-line/non-mid-month assets so callers fall back
 * cleanly to tabulated Pub. 946 percentage rates.
 */
export function computeDirectStraightLineMacrsDollars(params: {
  readonly basisDollars: WholeDollars;
  readonly recoveryClass: MacrsRecoveryClass;
  readonly method: DepreciationMethod;
  readonly computationMethod: Exclude<DepreciationComputationMethod, 'PUB_946_TABLE'>;
  readonly convention: Exclude<DepreciationConvention, 'AUTO'>;
  readonly recoveryYear: number;
  readonly placedInServiceMonth: number;
  readonly disposedInCurrentYearInd: boolean;
  readonly disposedMonth?: number;
}): WholeDollars | null {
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

  if (
    (method !== 'GDS_SL' && method !== 'ADS_SL') ||
    convention !== 'MID_MONTH' ||
    (recoveryClass !== '27_5_YR' && recoveryClass !== '39_YR')
  ) {
    return null;
  }

  if (basisDollars <= 0 || recoveryYear < 1) {
    return ZERO_DOLLARS;
  }

  const [recNum, recDen]: readonly [bigint, bigint] =
    recoveryClass === '27_5_YR'
      ? method === 'ADS_SL'
        ? [30n, 1n]
        : [55n, 2n]
      : method === 'ADS_SL'
        ? [40n, 1n]
        : [39n, 1n];

  const basis = BigInt(basisDollars);
  const m = Math.min(12, Math.max(1, placedInServiceMonth));
  const d = Math.min(12, Math.max(1, disposedMonth ?? 6));

  if (recoveryYear === 1) {
    if (disposedInCurrentYearInd) {
      const held = BigInt(Math.max(0, d - m));
      return wholeDollarsFromBigInt(roundRationalHalfUp(basis * recDen * held, recNum * 12n));
    }
    if (computationMethod === 'DIRECT_STRAIGHT_LINE_WORKSHEET') {
      const mult = BigInt(FORM_4562_MID_MONTH_MULTIPLIERS_SCALED[m - 1]!);
      return wholeDollarsFromBigInt(
        roundRationalHalfUp(
          basis * recDen * mult,
          recNum * FORM_4562_MID_MONTH_MULTIPLIER_SCALE
        )
      );
    }
    const y1HalfMonths = BigInt(25 - 2 * m);
    return wholeDollarsFromBigInt(roundRationalHalfUp(basis * recDen * y1HalfMonths, recNum * 24n));
  }

  const total24 = (recNum * 24n) / recDen;
  const elapsed24 = BigInt(25 - 2 * m) + BigInt(recoveryYear - 2) * 24n;
  const rem24 = total24 - elapsed24;

  if (rem24 <= 0n) {
    return ZERO_DOLLARS;
  }

  if (rem24 < 24n) {
    const effectiveRem24 = disposedInCurrentYearInd
      ? rem24 < BigInt(2 * d - 1)
        ? rem24
        : BigInt(2 * d - 1)
      : rem24;
    return wholeDollarsFromBigInt(
      roundRationalHalfUp(basis * recDen * effectiveRem24, recNum * 24n)
    );
  }

  if (disposedInCurrentYearInd) {
    return wholeDollarsFromBigInt(
      roundRationalHalfUp(basis * recDen * BigInt(2 * d - 1), recNum * 24n)
    );
  }

  return wholeDollarsFromBigInt(roundRationalHalfUp(basis * recDen, recNum));
}
