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
import { auth2025 } from './authorities.js';

function val2025<T>(
  value: T,
  citation: string,
  sourceId: 'rev-proc-2024-40' | 'irs-f1040-2025-inst',
  irsFormLine?: string,
  status: 'STATUTORY_FINAL' | 'IRS_FINAL' = 'STATUTORY_FINAL'
): AuthoritativeValue<T> {
  return {
    value,
    authority: auth2025({ citation, sourceId, status, irsFormLine }),
  };
}

function perStatusDollars2025(
  values: Record<FilingStatus, number>,
  citation: string,
  sourceId: 'rev-proc-2024-40' | 'irs-f1040-2025-inst',
  irsFormLine: string,
  status: 'STATUTORY_FINAL' | 'IRS_FINAL' = 'STATUTORY_FINAL'
): Readonly<Record<FilingStatus, AuthoritativeValue<WholeDollars>>> {
  return {
    SINGLE: val2025(wholeDollars(values.SINGLE), citation, sourceId, irsFormLine, status),
    MFJ: val2025(wholeDollars(values.MFJ), citation, sourceId, irsFormLine, status),
    QSS: val2025(wholeDollars(values.QSS), citation, sourceId, irsFormLine, status),
    MFS: val2025(wholeDollars(values.MFS), citation, sourceId, irsFormLine, status),
    HOH: val2025(wholeDollars(values.HOH), citation, sourceId, irsFormLine, status),
  };
}

export const PASSIVE_RENTAL_2025: PassiveRentalRules = {
  specialAllowanceByStatus: perStatusDollars2025(
    {
      SINGLE: 25_000,
      MFJ: 25_000,
      QSS: 25_000,
      MFS: 12_500,
      HOH: 25_000,
    },
    'IRC § 469(i)(2), § 469(i)(5)(A); Form 8582 (2025) Part II',
    'irs-f1040-2025-inst',
    'Form 8582 Part II',
    'IRS_FINAL'
  ),
  magiPhaseoutStartByStatus: perStatusDollars2025(
    {
      SINGLE: 100_000,
      MFJ: 100_000,
      QSS: 100_000,
      MFS: 50_000,
      HOH: 100_000,
    },
    'IRC § 469(i)(3)(A), § 469(i)(5)(A); Form 8582 (2025) Line 7',
    'irs-f1040-2025-inst',
    'Form 8582 Line 7',
    'IRS_FINAL'
  ),
  phaseoutRateBps: val2025(
    rateBps(5_000),
    'IRC § 469(i)(3)(A) (50% active-participation phaseout); Form 8582 Line 8',
    'irs-f1040-2025-inst',
    'Form 8582 Line 8',
    'IRS_FINAL'
  ),
  scheduleEDirectPropertyLimit: val2025(
    3,
    'Schedule E (2025) Instructions (Direct property columns A, B, C before overflow statement)',
    'irs-f1040-2025-inst',
    'Schedule E Part I Columns A–C',
    'IRS_FINAL'
  ),
  excludeHalfSeTaxFromPalMagi: val2025(
    true,
    'Form 8582 (2025) Instructions Line 6 MAGI & Pub. 925 (2025) (deductible half of SE tax excluded from PAL MAGI through TY 2025)',
    'irs-f1040-2025-inst',
    'Form 8582 Line 6',
    'IRS_FINAL'
  ),
};

export const ADDITIONAL_MEDICARE_TAX_2025: AdditionalMedicareTaxRules = {
  rateBps: val2025(
    rateBps(90),
    'IRC § 3101(b)(2), § 1401(b)(2) (0.9% Additional Medicare Tax)',
    'irs-f1040-2025-inst',
    'Form 8959 Lines 6 & 12',
    'IRS_FINAL'
  ),
  employerWithholdingThresholdDollars: val2025(
    wholeDollars(200_000),
    'IRC § 3102(f)(1); Form 8959 (2025) Part V Line 20',
    'irs-f1040-2025-inst',
    'Form 8959 Line 20',
    'IRS_FINAL'
  ),
  thresholdByStatus: perStatusDollars2025(
    {
      SINGLE: 200_000,
      MFJ: 250_000,
      QSS: 200_000,
      MFS: 125_000,
      HOH: 200_000,
    },
    'IRC § 3101(b)(2)(A)–(C) (Single/HOH/QSS = $200,000; MFJ = $250,000; MFS = $125,000)',
    'irs-f1040-2025-inst',
    'Form 8959 Lines 5 & 11',
    'IRS_FINAL'
  ),
};

export const NIIT_2025: NiitRules = {
  rateBps: val2025(
    rateBps(380),
    'IRC § 1411(a)(1) (3.8% Net Investment Income Tax)',
    'irs-f1040-2025-inst',
    'Form 8960 Line 16',
    'IRS_FINAL'
  ),
  thresholdByStatus: perStatusDollars2025(
    {
      SINGLE: 200_000,
      MFJ: 250_000,
      QSS: 250_000,
      MFS: 125_000,
      HOH: 200_000,
    },
    'IRC § 1411(b)(1)–(3) (MFJ/QSS = $250,000; Single/HOH = $200,000; MFS = $125,000)',
    'irs-f1040-2025-inst',
    'Form 8960 Line 14',
    'IRS_FINAL'
  ),
};

export const AMT_2025: AmtRules = {
  rate26Bps: val2025(
    rateBps(2_600),
    'IRC § 55(b)(1)(A)(i)(I); Form 6251 (2025) Line 7',
    'rev-proc-2024-40',
    'Form 6251 Line 7'
  ),
  rate28Bps: val2025(
    rateBps(2_800),
    'IRC § 55(b)(1)(A)(i)(II); Form 6251 (2025) Line 7',
    'rev-proc-2024-40',
    'Form 6251 Line 7'
  ),
  exemptionByStatus: perStatusDollars2025(
    {
      SINGLE: 88_100,
      MFJ: 137_000,
      QSS: 137_000,
      MFS: 68_500,
      HOH: 88_100,
    },
    'Rev. Proc. 2024-40 § 2.11; IRC § 55(d)(1)',
    'rev-proc-2024-40',
    'Form 6251 Line 5'
  ),
  phaseoutThresholdByStatus: perStatusDollars2025(
    {
      SINGLE: 626_350,
      MFJ: 1_252_700,
      QSS: 1_252_700,
      MFS: 626_350,
      HOH: 626_350,
    },
    'Rev. Proc. 2024-40 § 2.11; IRC § 55(d)(2)',
    'rev-proc-2024-40',
    'Form 6251 Exemption Worksheet'
  ),
  phaseoutRateBps: val2025(
    rateBps(2_500),
    'IRC § 55(d)(2) (Pre-OBBBA 25% AMT exemption phaseout rate)',
    'rev-proc-2024-40',
    'Form 6251 Exemption Worksheet'
  ),
  rate28ThresholdByStatus: perStatusDollars2025(
    {
      SINGLE: 239_100,
      MFJ: 239_100,
      QSS: 239_100,
      MFS: 119_550,
      HOH: 239_100,
    },
    'Rev. Proc. 2024-40 § 2.11; IRC § 55(b)(1)(A)(ii)',
    'rev-proc-2024-40',
    'Form 6251 Line 7'
  ),
};
