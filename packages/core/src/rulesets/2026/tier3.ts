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
import { auth2026 } from './authorities.js';

type Source2026 =
  | 'rev-proc-2025-32'
  | 'irs-f1040-2026-draft'
  | 'irs-notice-2025-67'
  | 'irs-notice-2026-25';

function val2026<T>(
  value: T,
  citation: string,
  sourceId: Source2026,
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
  sourceId: Source2026,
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

const HOUSING_CAPS_2026: Record<HousingLocalityCode, number> = {
  DEFAULT: 39_870,
  GB_LONDON: 68_600,
  CH_ZURICH: 67_218,
  CH_GENEVA: 116_900,
  FR_PARIS: 73_600,
  HK_HONG_KONG: 114_300,
  SG_SINGAPORE: 86_700,
  JP_TOKYO: 67_300,
};

function buildHousingLimits2026(): Readonly<
  Record<HousingLocalityCode, AuthoritativeValue<WholeDollars>>
> {
  const result = {} as Record<HousingLocalityCode, AuthoritativeValue<WholeDollars>>;
  for (const loc of HOUSING_LOCALITY_CODES) {
    result[loc] = val2026(
      wholeDollars(HOUSING_CAPS_2026[loc]),
      `IRS Notice 2026-25; IRC § 911(c)(2)(B) (${loc} full-year housing cap)`,
      'irs-notice-2026-25',
      'Form 2555 Line 29b'
    );
  }
  return result;
}

export const FOREIGN_EARNED_INCOME_2026: ForeignEarnedIncomeRules = {
  maxExclusionDollars: val2026(
    wholeDollars(132_900),
    'Rev. Proc. 2025-32 § 4.39; IRC § 911(b)(2)(D) (TY 2026 FEIE max $132,900)',
    'rev-proc-2025-32',
    'Form 2555 Line 37'
  ),
  housingBaseRateBps: val2026(
    rateBps(1_600),
    'IRC § 911(c)(1)(B) (16% base housing amount rate)',
    'rev-proc-2025-32',
    'Form 2555 Line 32'
  ),
  housingStandardCapRateBps: val2026(
    rateBps(3_000),
    'IRC § 911(c)(2)(A) (30% standard foreign housing expense limitation)',
    'rev-proc-2025-32',
    'Form 2555 Line 29b'
  ),
  housingBaseAnnualDollars: val2026(
    wholeDollars(21_264),
    'IRS Notice 2026-25; IRC § 911(c)(1)(B) (16% of $132,900 = $21,264)',
    'irs-notice-2026-25',
    'Form 2555 Line 32'
  ),
  housingStandardCapAnnualDollars: val2026(
    wholeDollars(39_870),
    'IRS Notice 2026-25; IRC § 911(c)(2)(A) (30% of $132,900 = $39,870)',
    'irs-notice-2026-25',
    'Form 2555 Line 29b'
  ),
  daysInTaxYear: val2026(
    365,
    'IRC § 911; Form 2555 Instructions (365-day standard non-leap tax year 2026)',
    'irs-f1040-2026-draft',
    'Form 2555 Lines 31 & 38',
    'IRS_DRAFT'
  ),
  pptRequiredForeignDays: val2026(
    330,
    'IRC § 911(d)(1)(B) (Physical Presence Test >= 330 full foreign days in 12-month period)',
    'rev-proc-2025-32',
    'Form 2555 Part III'
  ),
  housingLimitByLocalityDollars: buildHousingLimits2026(),
};

export const FOREIGN_TAX_CREDIT_2026: ForeignTaxCreditRules = {
  sec904jDirectCreditCapByStatus: perStatusDollars2026(
    {
      SINGLE: 300,
      MFJ: 600,
      QSS: 600,
      MFS: 300,
      HOH: 300,
    },
    'IRC § 904(j)(2)(B); Form 1116 Instructions ($300 / $600 MFJ/QSS direct credit cap)',
    'irs-f1040-2026-draft',
    'Schedule 3 Line 1',
    'IRS_DRAFT'
  ),
  carrybackYears: val2026(
    1,
    'IRC § 904(c) (1-year unused foreign tax credit carryback)',
    'irs-f1040-2026-draft',
    'Form 1116 Schedule B',
    'IRS_DRAFT'
  ),
  carryforwardYears: val2026(
    10,
    'IRC § 904(c) (10-year unused foreign tax credit FIFO carryforward)',
    'irs-f1040-2026-draft',
    'Form 1116 Schedule B',
    'IRS_DRAFT'
  ),
  qdcgtwAdjustmentExemptForeignGainCapDollars: val2026(
    wholeDollars(20_000),
    'Treas. Reg. § 1.904(b)-1(b)(3); Form 1116 Instructions ($20,000 net foreign cap gain/QD exemption)',
    'irs-f1040-2026-draft',
    'Form 1116 Line 1a / Line 5',
    'IRS_DRAFT'
  ),
  topOrdinaryRateBps: val2026(
    rateBps(3_700),
    'Rev. Proc. 2025-32 § 4.01; IRC § 1(j) (37% top ordinary rate for Form 1116 cap-gain adjustment)',
    'rev-proc-2025-32',
    'Form 1116 Capital Gain Adjustment Worksheet'
  ),
};

export const FATCA_FORM_8938_2026: FatcaForm8938Rules = {
  domesticYearEndThresholdByStatus: perStatusDollars2026(
    {
      SINGLE: 50_000,
      MFJ: 100_000,
      QSS: 50_000,
      MFS: 50_000,
      HOH: 50_000,
    },
    'Treas. Reg. § 1.6038D-2(a)(1)–(2); Form 8938 Instructions (Domestic year-end thresholds)',
    'irs-f1040-2026-draft',
    'Form 8938 Part I',
    'IRS_DRAFT'
  ),
  domesticAnyDayThresholdByStatus: perStatusDollars2026(
    {
      SINGLE: 75_000,
      MFJ: 150_000,
      QSS: 75_000,
      MFS: 75_000,
      HOH: 75_000,
    },
    'Treas. Reg. § 1.6038D-2(a)(1)–(2); Form 8938 Instructions (Domestic any-day thresholds)',
    'irs-f1040-2026-draft',
    'Form 8938 Part I',
    'IRS_DRAFT'
  ),
  abroadYearEndThresholdByStatus: perStatusDollars2026(
    {
      SINGLE: 200_000,
      MFJ: 400_000,
      QSS: 200_000,
      MFS: 200_000,
      HOH: 200_000,
    },
    'Treas. Reg. § 1.6038D-2(a)(3)–(4); Form 8938 Instructions (Abroad year-end thresholds)',
    'irs-f1040-2026-draft',
    'Form 8938 Part I',
    'IRS_DRAFT'
  ),
  abroadAnyDayThresholdByStatus: perStatusDollars2026(
    {
      SINGLE: 300_000,
      MFJ: 600_000,
      QSS: 300_000,
      MFS: 300_000,
      HOH: 300_000,
    },
    'Treas. Reg. § 1.6038D-2(a)(3)–(4); Form 8938 Instructions (Abroad any-day thresholds)',
    'irs-f1040-2026-draft',
    'Form 8938 Part I',
    'IRS_DRAFT'
  ),
};

export const FORM_8606_2026: Form8606Rules = {
  line10RatioDecimalPlaces: val2026(
    5,
    'IRS Form 8606 Line 10 Instructions (round pro-rata basis ratio to at least 5 decimal places)',
    'irs-f1040-2026-draft',
    'Form 8606 Line 10',
    'IRS_DRAFT'
  ),
  iraAnnualContributionLimitUnder50Dollars: val2026(
    wholeDollars(7_500),
    'IRS Notice 2025-67; IRC § 219(b)(5)(A) (TY 2026 traditional/Roth IRA annual limit $7,500)',
    'irs-notice-2025-67',
    'Form 8606 Line 1'
  ),
  iraCatchUpAge50Dollars: val2026(
    wholeDollars(1_100),
    'IRS Notice 2025-67; IRC § 219(b)(5)(B) (TY 2026 age 50+ IRA catch-up limit $1,100)',
    'irs-notice-2025-67',
    'Form 8606 Line 1'
  ),
};
