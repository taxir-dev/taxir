import { rateBps, wholeDollars } from '../../types/index.js';
import type {
  CapitalGainsRules,
  ChildTaxCreditRules,
  EsppRules,
  HsaRules,
  QbiRules,
  ScheduleARules,
  SelfEmploymentRules,
  SeniorDeductionRules,
} from '../types.js';
import { auth2025 } from './authorities.js';

const salt2025Authority = auth2025({
  citation: 'P.L. 119-21 § 70120; IRC § 164(b)(6) (TY 2025 $40,000 SALT Cap)',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule A Line 5e',
});

const schA2025Authority = auth2025({
  citation: 'IRC § 170(b), § 213(a); Form 1040 (2025) Schedule A Instructions',
  sourceId: 'irs-f1040-2025-inst',
  status: 'IRS_FINAL',
  irsFormLine: 'Schedule A',
});

const sec68Threshold2025Authority = auth2025({
  citation: 'Rev. Proc. 2024-40 § 2.01; IRC § 1(j)(2)',
  sourceId: 'rev-proc-2024-40',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule A',
});

export const SCHEDULE_A_2025: ScheduleARules = {
  medicalFloorBps: { value: rateBps(750), authority: schA2025Authority },
  saltBaseCapByStatus: {
    SINGLE: { value: wholeDollars(40_000), authority: salt2025Authority },
    MFJ: { value: wholeDollars(40_000), authority: salt2025Authority },
    HOH: { value: wholeDollars(40_000), authority: salt2025Authority },
    QSS: { value: wholeDollars(40_000), authority: salt2025Authority },
    MFS: { value: wholeDollars(20_000), authority: salt2025Authority },
  },
  saltFloorByStatus: {
    SINGLE: { value: wholeDollars(10_000), authority: salt2025Authority },
    MFJ: { value: wholeDollars(10_000), authority: salt2025Authority },
    HOH: { value: wholeDollars(10_000), authority: salt2025Authority },
    QSS: { value: wholeDollars(10_000), authority: salt2025Authority },
    MFS: { value: wholeDollars(5_000), authority: salt2025Authority },
  },
  saltMagiThresholdByStatus: {
    SINGLE: { value: wholeDollars(500_000), authority: salt2025Authority },
    MFJ: { value: wholeDollars(500_000), authority: salt2025Authority },
    HOH: { value: wholeDollars(500_000), authority: salt2025Authority },
    QSS: { value: wholeDollars(500_000), authority: salt2025Authority },
    MFS: { value: wholeDollars(250_000), authority: salt2025Authority },
  },
  saltPhaseoutRateBps: { value: rateBps(3_000), authority: salt2025Authority },
  charitableAgiFloorBps: { value: rateBps(0), authority: schA2025Authority },
  charitableCashAgiCeilingBps: { value: rateBps(6_000), authority: schA2025Authority },
  charitableNonCashAgiCeilingBps: { value: rateBps(3_000), authority: schA2025Authority },
  sec68Enabled: { value: false, authority: schA2025Authority },
  sec68ReductionNumerator: { value: 0, authority: schA2025Authority },
  sec68ReductionDenominator: { value: 37, authority: schA2025Authority },
  sec68Bracket37ThresholdByStatus: {
    SINGLE: { value: wholeDollars(626_350), authority: sec68Threshold2025Authority },
    HOH: { value: wholeDollars(626_350), authority: sec68Threshold2025Authority },
    MFJ: { value: wholeDollars(751_600), authority: sec68Threshold2025Authority },
    QSS: { value: wholeDollars(751_600), authority: sec68Threshold2025Authority },
    MFS: { value: wholeDollars(375_800), authority: sec68Threshold2025Authority },
  },
  gamblingLossCapRateBps: {
    value: rateBps(10_000),
    authority: auth2025({
      citation: 'IRC § 165(d) (TY 2025 100% wagering loss cap up to winnings)',
      sourceId: 'irs-f1040-2025-inst',
      status: 'IRS_FINAL',
      irsFormLine: 'Schedule A Line 16',
    }),
  },
};

const senior2025Authority = auth2025({
  citation: 'P.L. 119-21 § 70103; Schedule 1-A (2025) Part V',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule 1-A Part V / Form 1040 Line 13b',
});

export const SENIOR_DEDUCTION_2025: SeniorDeductionRules = {
  enabled: { value: true, authority: senior2025Authority },
  amountPerQualifyingIndividualDollars: { value: wholeDollars(6_000), authority: senior2025Authority },
  phaseoutRateBps: { value: rateBps(600), authority: senior2025Authority },
  magiThresholdByStatus: {
    SINGLE: { value: wholeDollars(75_000), authority: senior2025Authority },
    HOH: { value: wholeDollars(75_000), authority: senior2025Authority },
    MFJ: { value: wholeDollars(150_000), authority: senior2025Authority },
    QSS: { value: wholeDollars(75_000), authority: senior2025Authority },
    MFS: { value: null, authority: senior2025Authority },
  },
};

const se2025Authority = auth2025({
  citation: 'IRC § 1401, § 1402(a)(12), § 164(f); SSA 2025 Wage Base',
  sourceId: 'ssa-2025-oasdi',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule SE / Schedule 1 Line 15',
});

export const SELF_EMPLOYMENT_2025: SelfEmploymentRules = {
  netEarningsFactorBps: { value: rateBps(9_235), authority: se2025Authority },
  oasdiSeRateBps: { value: rateBps(1_240), authority: se2025Authority },
  medicareSeRateBps: { value: rateBps(290), authority: se2025Authority },
  halfSeDeductionBps: { value: rateBps(5_000), authority: se2025Authority },
  seFilingThresholdDollars: { value: wholeDollars(400), authority: se2025Authority },
  simplifiedHomeOfficeRatePerSqFtDollars: {
    value: wholeDollars(5),
    authority: auth2025({
      citation: 'Rev. Proc. 2013-13; Schedule C (2025) Line 30',
      sourceId: 'irs-f1040-2025-inst',
      status: 'IRS_FINAL',
      irsFormLine: 'Schedule C Line 30',
    }),
  },
  simplifiedHomeOfficeMaxSqFt: {
    value: 300,
    authority: auth2025({
      citation: 'Rev. Proc. 2013-13 § 4.01',
      sourceId: 'irs-f1040-2025-inst',
      status: 'IRS_FINAL',
      irsFormLine: 'Schedule C Line 30',
    }),
  },
  sepMaxContributionDollars: {
    value: wholeDollars(70_000),
    authority: auth2025({
      citation: 'IRS Notice 2024-80; IRC § 415(c)(1)(A), § 404(h)',
      sourceId: 'irs-notice-2024-80',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Schedule 1 Line 16',
    }),
  },
  sepEffectiveRateBps: {
    value: rateBps(2_000),
    authority: auth2025({
      citation: 'IRC § 404(a)(8)(C), § 401(c)(2); IRS Pub. 560 Deduction Worksheet',
      sourceId: 'irs-notice-2024-80',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Schedule 1 Line 16',
    }),
  },
};

const qbi2025Authority = auth2025({
  citation: 'Rev. Proc. 2024-40 § 2.27; IRC § 199A(e)(2)',
  sourceId: 'rev-proc-2024-40',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 8995 / Form 8995-A',
});

export const QBI_2025: QbiRules = {
  deductionRateBps: { value: rateBps(2_000), authority: qbi2025Authority },
  thresholdByStatus: {
    SINGLE: { value: wholeDollars(197_300), authority: qbi2025Authority },
    HOH: { value: wholeDollars(197_300), authority: qbi2025Authority },
    MFS: { value: wholeDollars(197_300), authority: qbi2025Authority },
    MFJ: { value: wholeDollars(394_600), authority: qbi2025Authority },
    QSS: { value: wholeDollars(197_300), authority: qbi2025Authority },
  },
  phaseInRangeByStatus: {
    SINGLE: { value: wholeDollars(50_000), authority: qbi2025Authority },
    HOH: { value: wholeDollars(50_000), authority: qbi2025Authority },
    MFS: { value: wholeDollars(50_000), authority: qbi2025Authority },
    MFJ: { value: wholeDollars(100_000), authority: qbi2025Authority },
    QSS: { value: wholeDollars(50_000), authority: qbi2025Authority },
  },
  activeMinimumDeductionDollars: { value: wholeDollars(0), authority: qbi2025Authority },
  activeMinimumQbiThresholdDollars: { value: wholeDollars(0), authority: qbi2025Authority },
};

const ctc2025Authority = auth2025({
  citation: 'P.L. 119-21 § 70104; IRC § 24(a), § 24(d), § 24(h)',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule 8812 / Form 1040 Line 19 & Line 28',
});

export const CHILD_TAX_CREDIT_2025: ChildTaxCreditRules = {
  ctcPerChildDollars: { value: wholeDollars(2_200), authority: ctc2025Authority },
  actcMaxPerChildDollars: { value: wholeDollars(1_700), authority: ctc2025Authority },
  actcEarnedIncomeThresholdDollars: { value: wholeDollars(2_500), authority: ctc2025Authority },
  actcEarnedIncomeRateBps: { value: rateBps(1_500), authority: ctc2025Authority },
  odcPerDependentDollars: { value: wholeDollars(500), authority: ctc2025Authority },
  phaseoutThresholdByStatus: {
    SINGLE: { value: wholeDollars(200_000), authority: ctc2025Authority },
    HOH: { value: wholeDollars(200_000), authority: ctc2025Authority },
    MFS: { value: wholeDollars(200_000), authority: ctc2025Authority },
    QSS: { value: wholeDollars(200_000), authority: ctc2025Authority },
    MFJ: { value: wholeDollars(400_000), authority: ctc2025Authority },
  },
  phaseoutPerThousandDollars: { value: wholeDollars(50), authority: ctc2025Authority },
};

const hsa2025Authority = auth2025({
  citation: 'Rev. Proc. 2024-25 § 2.01(1); IRC § 223(b)',
  sourceId: 'rev-proc-2024-25',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 8889 Line 3 & Line 7',
});

const hsaPenalty2025Authority = auth2025({
  citation: 'IRC § 223(f)(4)(A)–(C); Form 8889 Part II Lines 17a–17b',
  sourceId: 'rev-proc-2024-25',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 8889 Line 17b / Schedule 2 Line 17c',
});

export const HSA_2025: HsaRules = {
  selfLimitDollars: { value: wholeDollars(4_300), authority: hsa2025Authority },
  familyLimitDollars: { value: wholeDollars(8_550), authority: hsa2025Authority },
  catchUpAge55Dollars: { value: wholeDollars(1_000), authority: hsa2025Authority },
  dpcSelfMonthlyCapDollars: { value: wholeDollars(0), authority: hsa2025Authority },
  dpcFamilyMonthlyCapDollars: { value: wholeDollars(0), authority: hsa2025Authority },
  acaBronzeCatastrophicEligible: { value: false, authority: hsa2025Authority },
  nonQualifiedDistributionPenaltyRateBps: {
    value: rateBps(2_000),
    authority: hsaPenalty2025Authority,
  },
};

const capGains2025Authority = auth2025({
  citation: 'IRC § 1211(b), § 1(h)(4), § 1(h)(6); Form 8949 / Schedule D (2025) Instructions',
  sourceId: 'irs-f1040-2025-inst',
  status: 'IRS_FINAL',
  irsFormLine: 'Schedule D Line 21 / Schedule D Tax Worksheet',
});

export const CAPITAL_GAINS_2025: CapitalGainsRules = {
  netLossDeductionCapByStatus: {
    SINGLE: { value: wholeDollars(3_000), authority: capGains2025Authority },
    MFJ: { value: wholeDollars(3_000), authority: capGains2025Authority },
    HOH: { value: wholeDollars(3_000), authority: capGains2025Authority },
    QSS: { value: wholeDollars(3_000), authority: capGains2025Authority },
    MFS: { value: wholeDollars(1_500), authority: capGains2025Authority },
  },
  unrecapturedSec1250RateBps: { value: rateBps(2_500), authority: capGains2025Authority },
  collectibles28PctRateBps: { value: rateBps(2_800), authority: capGains2025Authority },
  form8949DirectRowLimit: { value: 25, authority: capGains2025Authority },
};

const espp2025StatuteAuthority = auth2025({
  citation: 'IRC § 423(a)(1), § 423(b)(6), § 423(c); Instructions for Forms 3921 and 3922 (Rev. April 2025)',
  sourceId: 'irs-i3921-3922',
  status: 'IRS_FINAL',
  irsFormLine: 'Form 3922 Boxes 1–8',
});

const espp2025Form8949CodeBAuthority = auth2025({
  citation: 'Form 8949 Instructions (Columns (e)–(g), Code B — Incorrect Basis on Form 1099-B)',
  sourceId: 'irs-i8949',
  status: 'IRS_FINAL',
  irsFormLine: 'Form 8949 Columns (e)–(g), Code B',
});

const espp2025Sch1Line8kAuthority = auth2025({
  citation: 'IRC § 423(c), § 421(b); Form 1040 (2025) Instructions, Schedule 1 Line 8k',
  sourceId: 'irs-f1040-2025-inst',
  status: 'IRS_FINAL',
  irsFormLine: 'Schedule 1 Line 8k',
});

export const ESPP_2025: EsppRules = {
  qualifyingGrantHoldingYears: { value: 2, authority: espp2025StatuteAuthority },
  qualifyingTransferHoldingYears: { value: 1, authority: espp2025StatuteAuthority },
  maxStatutoryDiscountBps: { value: rateBps(1_500), authority: espp2025StatuteAuthority },
  form8949CodeBAuthority: espp2025Form8949CodeBAuthority,
  schedule1Line8kAuthority: espp2025Sch1Line8kAuthority,
};
