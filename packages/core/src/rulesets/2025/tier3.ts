import {
  HOUSING_LOCALITY_CODES,
  rateBps,
  wholeDollars,
  type AuthoritativeValue,
  type FilingStatus,
  type HousingLocalityCode,
  type WholeDollars,
} from '../../types/index.js';
import type {
  FatcaForm8938Rules,
  ForeignEarnedIncomeRules,
  ForeignTaxCreditRules,
  Form8606Rules,
} from '../types.js';
import { auth2025 } from './authorities.js';

type Source2025 =
  | 'rev-proc-2024-40'
  | 'irs-f1040-2025-inst'
  | 'irs-notice-2024-80'
  | 'irs-notice-2025-16';

function val2025<T>(
  value: T,
  citation: string,
  sourceId: Source2025,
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
  sourceId: Source2025,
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

const HOUSING_CAPS_2025: Record<HousingLocalityCode, number> = {
  DEFAULT: 39_000,
  GB_LONDON: 67_000,
  CH_ZURICH: 39_219,
  CH_GENEVA: 102_600,
  FR_PARIS: 65_700,
  HK_HONG_KONG: 114_300,
  SG_SINGAPORE: 82_900,
  JP_TOKYO: 67_700,
};

function buildHousingLimits2025(): Readonly<
  Record<HousingLocalityCode, AuthoritativeValue<WholeDollars>>
> {
  const result = {} as Record<HousingLocalityCode, AuthoritativeValue<WholeDollars>>;
  for (const loc of HOUSING_LOCALITY_CODES) {
    result[loc] = val2025(
      wholeDollars(HOUSING_CAPS_2025[loc]),
      `IRS Notice 2025-16; IRC § 911(c)(2)(B) (${loc} TY 2025 full-year housing cap)`,
      'irs-notice-2025-16',
      'Form 2555 (2025) Line 29b'
    );
  }
  return result;
}

export const FOREIGN_EARNED_INCOME_2025: ForeignEarnedIncomeRules = {
  maxExclusionDollars: val2025(
    wholeDollars(130_000),
    'Rev. Proc. 2024-40 § 2.38; IRC § 911(b)(2)(D) (TY 2025 FEIE max $130,000)',
    'rev-proc-2024-40',
    'Form 2555 (2025) Line 37'
  ),
  housingBaseRateBps: val2025(
    rateBps(1_600),
    'IRC § 911(c)(1)(B) (16% base housing amount rate)',
    'rev-proc-2024-40',
    'Form 2555 (2025) Line 32'
  ),
  housingStandardCapRateBps: val2025(
    rateBps(3_000),
    'IRC § 911(c)(2)(A) (30% standard foreign housing expense limitation)',
    'rev-proc-2024-40',
    'Form 2555 (2025) Line 29b'
  ),
  housingBaseAnnualDollars: val2025(
    wholeDollars(20_800),
    'IRS Notice 2025-16; IRC § 911(c)(1)(B) (16% of $130,000 = $20,800)',
    'irs-notice-2025-16',
    'Form 2555 (2025) Line 32'
  ),
  housingStandardCapAnnualDollars: val2025(
    wholeDollars(39_000),
    'IRS Notice 2025-16; IRC § 911(c)(2)(A) (30% of $130,000 = $39,000)',
    'irs-notice-2025-16',
    'Form 2555 (2025) Line 29b'
  ),
  daysInTaxYear: val2025(
    365,
    'IRC § 911; Form 2555 (2025) Instructions (365-day standard non-leap tax year 2025)',
    'irs-f1040-2025-inst',
    'Form 2555 (2025) Lines 31 & 38',
    'IRS_FINAL'
  ),
  pptRequiredForeignDays: val2025(
    330,
    'IRC § 911(d)(1)(B) (Physical Presence Test >= 330 full foreign days in 12-month period)',
    'rev-proc-2024-40',
    'Form 2555 (2025) Part III'
  ),
  housingLimitByLocalityDollars: buildHousingLimits2025(),
};

export const FOREIGN_TAX_CREDIT_2025: ForeignTaxCreditRules = {
  sec904jDirectCreditCapByStatus: perStatusDollars2025(
    {
      SINGLE: 300,
      MFJ: 600,
      QSS: 600,
      MFS: 300,
      HOH: 300,
    },
    'IRC § 904(j)(2)(B); Form 1116 (2025) Instructions ($300 / $600 MFJ/QSS direct credit cap)',
    'irs-f1040-2025-inst',
    'Schedule 3 (2025) Line 1',
    'IRS_FINAL'
  ),
  carrybackYears: val2025(
    1,
    'IRC § 904(c) (1-year unused foreign tax credit carryback)',
    'irs-f1040-2025-inst',
    'Form 1116 (2025) Schedule B',
    'IRS_FINAL'
  ),
  carryforwardYears: val2025(
    10,
    'IRC § 904(c) (10-year unused foreign tax credit FIFO carryforward)',
    'irs-f1040-2025-inst',
    'Form 1116 (2025) Schedule B',
    'IRS_FINAL'
  ),
  qdcgtwAdjustmentExemptForeignGainCapDollars: val2025(
    wholeDollars(20_000),
    'Treas. Reg. § 1.904(b)-1(b)(3); Form 1116 (2025) Instructions ($20,000 net foreign cap gain/QD exemption)',
    'irs-f1040-2025-inst',
    'Form 1116 (2025) Line 1a / Line 5',
    'IRS_FINAL'
  ),
  topOrdinaryRateBps: val2025(
    rateBps(3_700),
    'Rev. Proc. 2024-40 § 2.01; IRC § 1(j) (37% top ordinary rate for Form 1116 cap-gain adjustment)',
    'rev-proc-2024-40',
    'Form 1116 (2025) Capital Gain Adjustment Worksheet'
  ),
};

export const FATCA_FORM_8938_2025: FatcaForm8938Rules = {
  domesticYearEndThresholdByStatus: perStatusDollars2025(
    {
      SINGLE: 50_000,
      MFJ: 100_000,
      QSS: 50_000,
      MFS: 50_000,
      HOH: 50_000,
    },
    'Treas. Reg. § 1.6038D-2(a)(1)–(2); Form 8938 (2025) Instructions (Domestic year-end thresholds)',
    'irs-f1040-2025-inst',
    'Form 8938 (2025) Part I',
    'IRS_FINAL'
  ),
  domesticAnyDayThresholdByStatus: perStatusDollars2025(
    {
      SINGLE: 75_000,
      MFJ: 150_000,
      QSS: 75_000,
      MFS: 75_000,
      HOH: 75_000,
    },
    'Treas. Reg. § 1.6038D-2(a)(1)–(2); Form 8938 (2025) Instructions (Domestic any-day thresholds)',
    'irs-f1040-2025-inst',
    'Form 8938 (2025) Part I',
    'IRS_FINAL'
  ),
  abroadYearEndThresholdByStatus: perStatusDollars2025(
    {
      SINGLE: 200_000,
      MFJ: 400_000,
      QSS: 200_000,
      MFS: 200_000,
      HOH: 200_000,
    },
    'Treas. Reg. § 1.6038D-2(a)(3)–(4); Form 8938 (2025) Instructions (Abroad year-end thresholds)',
    'irs-f1040-2025-inst',
    'Form 8938 (2025) Part I',
    'IRS_FINAL'
  ),
  abroadAnyDayThresholdByStatus: perStatusDollars2025(
    {
      SINGLE: 300_000,
      MFJ: 600_000,
      QSS: 300_000,
      MFS: 300_000,
      HOH: 300_000,
    },
    'Treas. Reg. § 1.6038D-2(a)(3)–(4); Form 8938 (2025) Instructions (Abroad any-day thresholds)',
    'irs-f1040-2025-inst',
    'Form 8938 (2025) Part I',
    'IRS_FINAL'
  ),
};

export const FORM_8606_2025: Form8606Rules = {
  line10RatioDecimalPlaces: val2025(
    5,
    'IRS Form 8606 (2025) Line 10 Instructions (round pro-rata basis ratio to at least 5 decimal places)',
    'irs-f1040-2025-inst',
    'Form 8606 (2025) Line 10',
    'IRS_FINAL'
  ),
  iraAnnualContributionLimitUnder50Dollars: val2025(
    wholeDollars(7_000),
    'IRS Notice 2024-80; IRC § 219(b)(5)(A) (TY 2025 traditional/Roth IRA annual limit $7,000)',
    'irs-notice-2024-80',
    'Form 8606 (2025) Line 1'
  ),
  iraCatchUpAge50Dollars: val2025(
    wholeDollars(1_000),
    'IRC § 219(b)(5)(B) (TY 2025 age 50+ IRA catch-up limit $1,000)',
    'rev-proc-2024-40',
    'Form 8606 (2025) Line 1'
  ),
};
