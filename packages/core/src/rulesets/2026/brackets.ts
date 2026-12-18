import {
  rateBps,
  wholeDollars,
  type FilingStatus,
} from '../../types/index.js';
import type { QdcgtwThresholds, TaxBracketStep } from '../types.js';
import { auth2026 } from './authorities.js';

function makeBrackets(
  citation: string,
  thresholds: readonly [number, number, number, number, number, number]
): readonly TaxBracketStep[] {
  const rates = [1000, 1200, 2200, 2400, 3200, 3500, 3700] as const;
  const authority = auth2026({
    citation,
    sourceId: 'rev-proc-2025-32',
    status: 'STATUTORY_FINAL',
    irsFormLine: 'Form 1040 Line 16 / Tax Computation Worksheet',
  });

  const bounds: readonly (readonly [number, number | null])[] = [
    [0, thresholds[0]],
    [thresholds[0], thresholds[1]],
    [thresholds[1], thresholds[2]],
    [thresholds[2], thresholds[3]],
    [thresholds[3], thresholds[4]],
    [thresholds[4], thresholds[5]],
    [thresholds[5], null],
  ];

  return rates.map((bps, idx) => {
    const [min, max] = bounds[idx]!;
    return {
      rateBps: rateBps(bps),
      minDollars: wholeDollars(min),
      maxDollars: max === null ? null : wholeDollars(max),
      authority,
    };
  });
}

export const ORDINARY_BRACKETS_2026: Readonly<Record<FilingStatus, readonly TaxBracketStep[]>> = {
  SINGLE: makeBrackets('Rev. Proc. 2025-32 § 4.01, Table 3; IRC § 1(j)(2)(C)', [
    12_400,
    50_400,
    105_700,
    201_775,
    256_225,
    640_600,
  ]),
  MFJ: makeBrackets('Rev. Proc. 2025-32 § 4.01, Table 1; IRC § 1(j)(2)(A)', [
    24_800,
    100_800,
    211_400,
    403_550,
    512_450,
    768_700,
  ]),
  QSS: makeBrackets('Rev. Proc. 2025-32 § 4.01, Table 1; IRC § 1(j)(2)(A)', [
    24_800,
    100_800,
    211_400,
    403_550,
    512_450,
    768_700,
  ]),
  MFS: makeBrackets('Rev. Proc. 2025-32 § 4.01, Table 4; IRC § 1(j)(2)(D)', [
    12_400,
    50_400,
    105_700,
    201_775,
    256_225,
    384_350,
  ]),
  HOH: makeBrackets('Rev. Proc. 2025-32 § 4.01, Table 2; IRC § 1(j)(2)(B)', [
    17_700,
    67_450,
    105_700,
    201_750,
    256_200,
    640_600,
  ]),
};

export const QDCGTW_2026: Readonly<Record<FilingStatus, QdcgtwThresholds>> = {
  SINGLE: {
    zeroRateCeilingDollars: wholeDollars(49_450),
    fifteenRateCeilingDollars: wholeDollars(545_500),
    authority: auth2026({
      citation: 'Rev. Proc. 2025-32 § 4.03; IRC § 1(h)(1), § 1(j)(5)',
      sourceId: 'rev-proc-2025-32',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Qualified Dividends and Capital Gain Tax Worksheet',
    }),
  },
  MFJ: {
    zeroRateCeilingDollars: wholeDollars(98_900),
    fifteenRateCeilingDollars: wholeDollars(613_700),
    authority: auth2026({
      citation: 'Rev. Proc. 2025-32 § 4.03; IRC § 1(h)(1), § 1(j)(5)',
      sourceId: 'rev-proc-2025-32',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Qualified Dividends and Capital Gain Tax Worksheet',
    }),
  },
  QSS: {
    zeroRateCeilingDollars: wholeDollars(98_900),
    fifteenRateCeilingDollars: wholeDollars(613_700),
    authority: auth2026({
      citation: 'Rev. Proc. 2025-32 § 4.03; IRC § 1(h)(1), § 1(j)(5)',
      sourceId: 'rev-proc-2025-32',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Qualified Dividends and Capital Gain Tax Worksheet',
    }),
  },
  MFS: {
    zeroRateCeilingDollars: wholeDollars(49_450),
    fifteenRateCeilingDollars: wholeDollars(306_850),
    authority: auth2026({
      citation: 'Rev. Proc. 2025-32 § 4.03; IRC § 1(h)(1), § 1(j)(5)',
      sourceId: 'rev-proc-2025-32',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Qualified Dividends and Capital Gain Tax Worksheet',
    }),
  },
  HOH: {
    zeroRateCeilingDollars: wholeDollars(66_200),
    fifteenRateCeilingDollars: wholeDollars(579_600),
    authority: auth2026({
      citation: 'Rev. Proc. 2025-32 § 4.03; IRC § 1(h)(1), § 1(j)(5)',
      sourceId: 'rev-proc-2025-32',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Qualified Dividends and Capital Gain Tax Worksheet',
    }),
  },
};
