import {
  rateBps,
  wholeDollars,
  type FilingStatus,
} from '../../types/index.js';
import type { QdcgtwThresholds, TaxBracketStep } from '../types.js';
import { auth2025 } from './authorities.js';

function makeBrackets(
  citation: string,
  thresholds: readonly [number, number, number, number, number, number]
): readonly TaxBracketStep[] {
  const rates = [1000, 1200, 2200, 2400, 3200, 3500, 3700] as const;
  const authority = auth2025({
    citation,
    sourceId: 'rev-proc-2024-40',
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

export const ORDINARY_BRACKETS_2025: Readonly<Record<FilingStatus, readonly TaxBracketStep[]>> = {
  SINGLE: makeBrackets('Rev. Proc. 2024-40 § 2.01, Table 3; IRC § 1(j)(2)(C)', [
    11_925,
    48_475,
    103_350,
    197_300,
    250_525,
    626_350,
  ]),
  MFJ: makeBrackets('Rev. Proc. 2024-40 § 2.01, Table 1; IRC § 1(j)(2)(A)', [
    23_850,
    96_950,
    206_700,
    394_600,
    501_050,
    751_600,
  ]),
  QSS: makeBrackets('Rev. Proc. 2024-40 § 2.01, Table 1; IRC § 1(j)(2)(A)', [
    23_850,
    96_950,
    206_700,
    394_600,
    501_050,
    751_600,
  ]),
  MFS: makeBrackets('Rev. Proc. 2024-40 § 2.01, Table 4; IRC § 1(j)(2)(D)', [
    11_925,
    48_475,
    103_350,
    197_300,
    250_525,
    375_800,
  ]),
  HOH: makeBrackets('Rev. Proc. 2024-40 § 2.01, Table 2; IRC § 1(j)(2)(B)', [
    17_000,
    64_850,
    103_350,
    197_300,
    250_500,
    626_350,
  ]),
};

export const QDCGTW_2025: Readonly<Record<FilingStatus, QdcgtwThresholds>> = {
  SINGLE: {
    zeroRateCeilingDollars: wholeDollars(48_350),
    fifteenRateCeilingDollars: wholeDollars(533_400),
    authority: auth2025({
      citation: 'Rev. Proc. 2024-40 § 2.03; IRC § 1(h)(1), § 1(j)(5)',
      sourceId: 'rev-proc-2024-40',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Qualified Dividends and Capital Gain Tax Worksheet',
    }),
  },
  MFJ: {
    zeroRateCeilingDollars: wholeDollars(96_700),
    fifteenRateCeilingDollars: wholeDollars(600_050),
    authority: auth2025({
      citation: 'Rev. Proc. 2024-40 § 2.03; IRC § 1(h)(1), § 1(j)(5)',
      sourceId: 'rev-proc-2024-40',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Qualified Dividends and Capital Gain Tax Worksheet',
    }),
  },
  QSS: {
    zeroRateCeilingDollars: wholeDollars(96_700),
    fifteenRateCeilingDollars: wholeDollars(600_050),
    authority: auth2025({
      citation: 'Rev. Proc. 2024-40 § 2.03; IRC § 1(h)(1), § 1(j)(5)',
      sourceId: 'rev-proc-2024-40',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Qualified Dividends and Capital Gain Tax Worksheet',
    }),
  },
  MFS: {
    zeroRateCeilingDollars: wholeDollars(48_350),
    fifteenRateCeilingDollars: wholeDollars(300_000),
    authority: auth2025({
      citation: 'Rev. Proc. 2024-40 § 2.03; IRC § 1(h)(1), § 1(j)(5)',
      sourceId: 'rev-proc-2024-40',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Qualified Dividends and Capital Gain Tax Worksheet',
    }),
  },
  HOH: {
    zeroRateCeilingDollars: wholeDollars(64_750),
    fifteenRateCeilingDollars: wholeDollars(566_700),
    authority: auth2025({
      citation: 'Rev. Proc. 2024-40 § 2.03; IRC § 1(h)(1), § 1(j)(5)',
      sourceId: 'rev-proc-2024-40',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Qualified Dividends and Capital Gain Tax Worksheet',
    }),
  },
};
