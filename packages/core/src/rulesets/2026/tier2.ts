import {
  rateBps,
  wholeDollars,
  type AuthoritativeValue,
  type FilingStatus,
  type WholeDollars,
} from '../../types/index.js';
import type {
  AdditionalMedicareTaxRules,
  AmtRules,
  NiitRules,
  PassiveRentalRules,
} from '../types.js';
import { auth2026 } from './authorities.js';

function val2026<T>(
  value: T,
  citation: string,
  sourceId: 'rev-proc-2025-32' | 'pl-119-21-obbba' | 'irs-f1040-2026-draft',
  irsFormLine?: string,
  status: 'STATUTORY_FINAL' | 'IRS_DRAFT' = 'STATUTORY_FINAL'
): AuthoritativeValue<T> {
  return {
    value,
    authority: auth2026({ citation, sourceId, status, irsFormLine }),
  };
}

function perStatusDollars2026(
  values: Record<FilingStatus, number>,
  citation: string,
  sourceId: 'rev-proc-2025-32' | 'pl-119-21-obbba' | 'irs-f1040-2026-draft',
  irsFormLine: string,
  status: 'STATUTORY_FINAL' | 'IRS_DRAFT' = 'STATUTORY_FINAL'
): Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>> {
  return {
    SINGLE: val2026(wholeDollars(values.SINGLE), citation, sourceId, irsFormLine, status),
    MFJ: val2026(wholeDollars(values.MFJ), citation, sourceId, irsFormLine, status),
    QSS: val2026(wholeDollars(values.QSS), citation, sourceId, irsFormLine, status),
    MFS: val2026(wholeDollars(values.MFS), citation, sourceId, irsFormLine, status),
    HOH: val2026(wholeDollars(values.HOH), citation, sourceId, irsFormLine, status),
  };
}

export const PASSIVE_RENTAL_2026: PassiveRentalRules = {
  specialAllowanceByStatus: perStatusDollars2026(
    {
      SINGLE: 25_000,
      MFJ: 25_000,
      QSS: 25_000,
      MFS: 12_500,
      HOH: 25_000,
    },
    'IRC § 469(i)(2), § 469(i)(5)(A); Form 8582 Part II',
    'irs-f1040-2026-draft',
    'Form 8582 Part II',
    'IRS_DRAFT'
  ),
  magiPhaseoutStartByStatus: perStatusDollars2026(
    {
      SINGLE: 100_000,
      MFJ: 100_000,
      QSS: 100_000,
      MFS: 50_000,
      HOH: 100_000,
    },
    'IRC § 469(i)(3)(A), § 469(i)(5)(A); Form 8582 Part II Line 7',
    'irs-f1040-2026-draft',
    'Form 8582 Line 7',
    'IRS_DRAFT'
  ),
  phaseoutRateBps: val2026(
    rateBps(5_000),
    'IRC § 469(i)(3)(A) (50% active-participation phaseout); Form 8582 Line 8',
    'irs-f1040-2026-draft',
    'Form 8582 Line 8',
    'IRS_DRAFT'
  ),
  scheduleEDirectPropertyLimit: val2026(
    3,
    'Schedule E Instructions (Direct property columns A, B, C before overflow statement)',
    'irs-f1040-2026-draft',
    'Schedule E Part I Columns A–C',
    'IRS_DRAFT'
  ),
  excludeHalfSeTaxFromPalMagi: val2026(
    false,
    'IRC § 469(i)(3)(F); Form 8582 (2026) Instructions What\'s New (deductible half of SE tax deducted in PAL MAGI starting TY 2026)',
    'irs-f1040-2026-draft',
    'Form 8582 Line 6',
    'IRS_DRAFT'
  ),
};

export const ADDITIONAL_MEDICARE_TAX_2026: AdditionalMedicareTaxRules = {
  rateBps: val2026(
    rateBps(90),
    'IRC § 3101(b)(2), § 1401(b)(2) (0.9% Additional Medicare Tax)',
    'irs-f1040-2026-draft',
    'Form 8959 Lines 6 & 12',
    'IRS_DRAFT'
  ),
  employerWithholdingThresholdDollars: val2026(
    wholeDollars(200_000),
    'IRC § 3102(f)(1); Form 8959 Part V Line 20 ($200,000 per employer)',
    'irs-f1040-2026-draft',
    'Form 8959 Line 20',
    'IRS_DRAFT'
  ),
  thresholdByStatus: perStatusDollars2026(
    {
      SINGLE: 200_000,
      MFJ: 250_000,
      QSS: 200_000,
      MFS: 125_000,
      HOH: 200_000,
    },
    'IRC § 3101(b)(2)(A)–(C) (Single/HOH/QSS = $200,000; MFJ = $250,000; MFS = $125,000)',
    'irs-f1040-2026-draft',
    'Form 8959 Lines 5 & 11',
    'IRS_DRAFT'
  ),
};

export const NIIT_2026: NiitRules = {
  rateBps: val2026(
    rateBps(380),
    'IRC § 1411(a)(1) (3.8% Net Investment Income Tax)',
    'irs-f1040-2026-draft',
    'Form 8960 Line 16',
    'IRS_DRAFT'
  ),
  thresholdByStatus: perStatusDollars2026(
    {
      SINGLE: 200_000,
      MFJ: 250_000,
      QSS: 250_000,
      MFS: 125_000,
      HOH: 200_000,
    },
    'IRC § 1411(b)(1)–(3) (MFJ/QSS = $250,000; Single/HOH = $200,000; MFS = $125,000)',
    'irs-f1040-2026-draft',
    'Form 8960 Line 14',
    'IRS_DRAFT'
  ),
};

export const AMT_2026: AmtRules = {
  rate26Bps: val2026(
    rateBps(2_600),
    'IRC § 55(b)(1)(A)(i)(I); Form 6251 Line 7 (26% AMT bracket)',
    'rev-proc-2025-32',
    'Form 6251 Line 7'
  ),
  rate28Bps: val2026(
    rateBps(2_800),
    'IRC § 55(b)(1)(A)(i)(II); Form 6251 Line 7 (28% AMT bracket)',
    'rev-proc-2025-32',
    'Form 6251 Line 7'
  ),
  exemptionByStatus: perStatusDollars2026(
    {
      SINGLE: 90_100,
      MFJ: 140_200,
      QSS: 140_200,
      MFS: 70_100,
      HOH: 90_100,
    },
    'Rev. Proc. 2025-32 § 4.10; IRC § 55(d)(1)',
    'rev-proc-2025-32',
    'Form 6251 Line 5'
  ),
  phaseoutThresholdByStatus: perStatusDollars2026(
    {
      SINGLE: 500_000,
      MFJ: 1_000_000,
      QSS: 1_000_000,
      MFS: 500_000,
      HOH: 500_000,
    },
    'P.L. 119-21 (OBBBA); IRC § 55(d)(2) (TY 2026+ reset to $500,000 / $1,000,000)',
    'pl-119-21-obbba',
    'Form 6251 Exemption Worksheet'
  ),
  phaseoutRateBps: val2026(
    rateBps(5_000),
    'P.L. 119-21 (OBBBA); IRC § 55(d)(2) (50% AMT exemption phaseout rate)',
    'pl-119-21-obbba',
    'Form 6251 Exemption Worksheet'
  ),
  rate28ThresholdByStatus: perStatusDollars2026(
    {
      SINGLE: 244_500,
      MFJ: 244_500,
      QSS: 244_500,
      MFS: 122_250,
      HOH: 244_500,
    },
    'Rev. Proc. 2025-32 § 4.10; IRC § 55(b)(1)(A)(ii)',
    'rev-proc-2025-32',
    'Form 6251 Line 7'
  ),
};
