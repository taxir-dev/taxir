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
import { auth2026 } from './authorities.js';

const salt2026Authority = auth2026({
  citation: 'P.L. 119-21 § 70120; IRC § 164(b)(6)',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule A Line 5e',
});

const charity2026Authority = auth2026({
  citation: 'P.L. 119-21 § 70425; IRC § 170(b)(1)(I), § 170(d)(1)(C)',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule A Lines 11–14',
});

const sec68DraftAuthority = auth2026({
  citation: 'P.L. 119-21 § 70111; IRC § 68 (Draft TY 2026 ordering guard vs. QBI)',
  sourceId: 'irs-f1040-2026-draft',
  status: 'IRS_DRAFT',
  irsFormLine: 'Schedule A / Itemized Deductions Worksheet',
});

const sec68ThresholdAuthority = auth2026({
  citation: 'Rev. Proc. 2025-32 § 4.01; IRC § 1(j)(2), § 68',
  sourceId: 'rev-proc-2025-32',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule A / IRC § 68',
});

export const SCHEDULE_A_2026: ScheduleARules = {
  medicalFloorBps: {
    value: rateBps(750),
    authority: auth2026({
      citation: 'IRC § 213(a); Schedule A Instructions',
      sourceId: 'irs-f1040-2026-draft',
      status: 'IRS_DRAFT',
      irsFormLine: 'Schedule A Line 3',
    }),
  },
  saltBaseCapByStatus: {
    SINGLE: { value: wholeDollars(40_400), authority: salt2026Authority },
    MFJ: { value: wholeDollars(40_400), authority: salt2026Authority },
    HOH: { value: wholeDollars(40_400), authority: salt2026Authority },
    QSS: { value: wholeDollars(40_400), authority: salt2026Authority },
    MFS: { value: wholeDollars(20_200), authority: salt2026Authority },
  },
  saltFloorByStatus: {
    SINGLE: { value: wholeDollars(10_000), authority: salt2026Authority },
    MFJ: { value: wholeDollars(10_000), authority: salt2026Authority },
    HOH: { value: wholeDollars(10_000), authority: salt2026Authority },
    QSS: { value: wholeDollars(10_000), authority: salt2026Authority },
    MFS: { value: wholeDollars(5_000), authority: salt2026Authority },
  },
  saltMagiThresholdByStatus: {
    SINGLE: { value: wholeDollars(505_000), authority: salt2026Authority },
    MFJ: { value: wholeDollars(505_000), authority: salt2026Authority },
    HOH: { value: wholeDollars(505_000), authority: salt2026Authority },
    QSS: { value: wholeDollars(505_000), authority: salt2026Authority },
    MFS: { value: wholeDollars(252_500), authority: salt2026Authority },
  },
  saltPhaseoutRateBps: {
    value: rateBps(3_000),
    authority: salt2026Authority,
  },
  charitableAgiFloorBps: {
    value: rateBps(50),
    authority: charity2026Authority,
  },
  charitableCashAgiCeilingBps: {
    value: rateBps(6_000),
    authority: charity2026Authority,
  },
  charitableNonCashAgiCeilingBps: {
    value: rateBps(3_000),
    authority: charity2026Authority,
  },
  sec68Enabled: {
    value: true,
    authority: sec68DraftAuthority,
  },
  sec68ReductionNumerator: {
    value: 2,
    authority: sec68DraftAuthority,
  },
  sec68ReductionDenominator: {
    value: 37,
    authority: sec68DraftAuthority,
  },
  sec68Bracket37ThresholdByStatus: {
    SINGLE: { value: wholeDollars(640_600), authority: sec68ThresholdAuthority },
    HOH: { value: wholeDollars(640_600), authority: sec68ThresholdAuthority },
    MFJ: { value: wholeDollars(768_700), authority: sec68ThresholdAuthority },
    QSS: { value: wholeDollars(768_700), authority: sec68ThresholdAuthority },
    MFS: { value: wholeDollars(384_350), authority: sec68ThresholdAuthority },
  },
  gamblingLossCapRateBps: {
    value: rateBps(9_000),
    authority: auth2026({
      citation: 'P.L. 119-21 § 70114(a); IRC § 165(d) (TY 2026 90% wagering loss cap up to winnings)',
      sourceId: 'pl-119-21-obbba',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Schedule A Line 16',
    }),
  },
};

const senior2026Authority = auth2026({
  citation: 'P.L. 119-21 § 70103; Schedule 1-A (2026 Draft) Part V',
  sourceId: 'irs-sch1a-2026-draft',
  status: 'IRS_DRAFT',
  irsFormLine: 'Schedule 1-A Part V / Form 1040 (2026 Draft) Line 13a',
});

export const SENIOR_DEDUCTION_2026: SeniorDeductionRules = {
  enabled: { value: true, authority: senior2026Authority },
  amountPerQualifyingIndividualDollars: { value: wholeDollars(6_000), authority: senior2026Authority },
  phaseoutRateBps: { value: rateBps(600), authority: senior2026Authority },
  magiThresholdByStatus: {
    SINGLE: { value: wholeDollars(75_000), authority: senior2026Authority },
    HOH: { value: wholeDollars(75_000), authority: senior2026Authority },
    MFJ: { value: wholeDollars(150_000), authority: senior2026Authority },
    QSS: { value: wholeDollars(150_000), authority: senior2026Authority },
    MFS: { value: null, authority: senior2026Authority },
  },
};

const se2026Authority = auth2026({
  citation: 'IRC § 1401, § 1402(a)(12), § 164(f); SSA 2026 Wage Base',
  sourceId: 'ssa-2026-oasdi',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule SE / Schedule 1 Line 15',
});

export const SELF_EMPLOYMENT_2026: SelfEmploymentRules = {
  netEarningsFactorBps: { value: rateBps(9_235), authority: se2026Authority },
  oasdiSeRateBps: { value: rateBps(1_240), authority: se2026Authority },
  medicareSeRateBps: { value: rateBps(290), authority: se2026Authority },
  halfSeDeductionBps: { value: rateBps(5_000), authority: se2026Authority },
  seFilingThresholdDollars: { value: wholeDollars(400), authority: se2026Authority },
  simplifiedHomeOfficeRatePerSqFtDollars: {
    value: wholeDollars(5),
    authority: auth2026({
      citation: 'Rev. Proc. 2013-13; Schedule C Instructions Line 30',
      sourceId: 'irs-f1040-2026-draft',
      status: 'IRS_DRAFT',
      irsFormLine: 'Schedule C Line 30',
    }),
  },
  simplifiedHomeOfficeMaxSqFt: {
    value: 300,
    authority: auth2026({
      citation: 'Rev. Proc. 2013-13 § 4.01',
      sourceId: 'irs-f1040-2026-draft',
      status: 'IRS_DRAFT',
      irsFormLine: 'Schedule C Line 30',
    }),
  },
  sepMaxContributionDollars: {
    value: wholeDollars(72_000),
    authority: auth2026({
      citation: 'IRS Notice 2025-67; IRC § 415(c)(1)(A), § 404(h)',
      sourceId: 'irs-notice-2025-67',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Schedule 1 Line 16',
    }),
  },
  sepEffectiveRateBps: {
    value: rateBps(2_000),
    authority: auth2026({
      citation: 'IRC § 404(a)(8)(C), § 401(c)(2); IRS Pub. 560 Deduction Worksheet',
      sourceId: 'irs-notice-2025-67',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Schedule 1 Line 16',
    }),
  },
};

const qbiThreshold2026Authority = auth2026({
  citation: 'Rev. Proc. 2025-32 § 4.26; IRC § 199A(e)(2)',
  sourceId: 'rev-proc-2025-32',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 8995 / Form 8995-A',
});

const qbiObbba2026Authority = auth2026({
  citation: 'P.L. 119-21 § 70105; IRC § 199A(b)(3)(B), § 199A(i)',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 8995 / Form 8995-A / Form 1040 (2026 Draft) Line 13b',
});

export const QBI_2026: QbiRules = {
  deductionRateBps: { value: rateBps(2_000), authority: qbiObbba2026Authority },
  thresholdByStatus: {
    SINGLE: { value: wholeDollars(201_750), authority: qbiThreshold2026Authority },
    HOH: { value: wholeDollars(201_750), authority: qbiThreshold2026Authority },
    MFS: { value: wholeDollars(201_775), authority: qbiThreshold2026Authority },
    MFJ: { value: wholeDollars(403_500), authority: qbiThreshold2026Authority },
    QSS: { value: wholeDollars(403_500), authority: qbiThreshold2026Authority },
  },
  phaseInRangeByStatus: {
    SINGLE: { value: wholeDollars(75_000), authority: qbiObbba2026Authority },
    HOH: { value: wholeDollars(75_000), authority: qbiObbba2026Authority },
    MFS: { value: wholeDollars(75_000), authority: qbiObbba2026Authority },
    MFJ: { value: wholeDollars(150_000), authority: qbiObbba2026Authority },
    QSS: { value: wholeDollars(150_000), authority: qbiObbba2026Authority },
  },
  activeMinimumDeductionDollars: { value: wholeDollars(400), authority: qbiObbba2026Authority },
  activeMinimumQbiThresholdDollars: { value: wholeDollars(1_000), authority: qbiObbba2026Authority },
};

const ctc2026Authority = auth2026({
  citation: 'P.L. 119-21 § 70104; IRC § 24(a), § 24(d), § 24(h)',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule 8812 / Form 1040 Line 19 & Line 28',
});

export const CHILD_TAX_CREDIT_2026: ChildTaxCreditRules = {
  ctcPerChildDollars: { value: wholeDollars(2_200), authority: ctc2026Authority },
  actcMaxPerChildDollars: { value: wholeDollars(1_700), authority: ctc2026Authority },
  actcEarnedIncomeThresholdDollars: { value: wholeDollars(2_500), authority: ctc2026Authority },
  actcEarnedIncomeRateBps: { value: rateBps(1_500), authority: ctc2026Authority },
  odcPerDependentDollars: { value: wholeDollars(500), authority: ctc2026Authority },
  phaseoutThresholdByStatus: {
    SINGLE: { value: wholeDollars(200_000), authority: ctc2026Authority },
    HOH: { value: wholeDollars(200_000), authority: ctc2026Authority },
    MFS: { value: wholeDollars(200_000), authority: ctc2026Authority },
    QSS: { value: wholeDollars(200_000), authority: ctc2026Authority },
    MFJ: { value: wholeDollars(400_000), authority: ctc2026Authority },
  },
  phaseoutPerThousandDollars: { value: wholeDollars(50), authority: ctc2026Authority },
};

const hsa2026Authority = auth2026({
  citation: 'Rev. Proc. 2025-19 § 2.01(1); IRC § 223(b)',
  sourceId: 'rev-proc-2025-19',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 8889 Line 3 & Line 7',
});

const hsaObbba2026Authority = auth2026({
  citation: 'P.L. 119-21 § 71307, § 71308; IRC § 223(c)(1)(E)',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 8889',
});

const hsaPenalty2026Authority = auth2026({
  citation: 'IRC § 223(f)(4)(A)–(C); Form 8889 Part II Lines 17a–17b',
  sourceId: 'rev-proc-2025-19',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 8889 Line 17b / Schedule 2 Line 17c',
});

export const HSA_2026: HsaRules = {
  selfLimitDollars: { value: wholeDollars(4_400), authority: hsa2026Authority },
  familyLimitDollars: { value: wholeDollars(8_750), authority: hsa2026Authority },
  catchUpAge55Dollars: { value: wholeDollars(1_000), authority: hsa2026Authority },
  dpcSelfMonthlyCapDollars: { value: wholeDollars(150), authority: hsaObbba2026Authority },
  dpcFamilyMonthlyCapDollars: { value: wholeDollars(300), authority: hsaObbba2026Authority },
  acaBronzeCatastrophicEligible: { value: true, authority: hsaObbba2026Authority },
  nonQualifiedDistributionPenaltyRateBps: {
    value: rateBps(2_000),
    authority: hsaPenalty2026Authority,
  },
};

const capGains2026Authority = auth2026({
  citation: 'IRC § 1211(b), § 1(h)(4), § 1(h)(6); Form 8949 / Schedule D Instructions',
  sourceId: 'irs-f1040-2026-draft',
  status: 'IRS_DRAFT',
  irsFormLine: 'Schedule D Line 21 / Schedule D Tax Worksheet',
});

export const CAPITAL_GAINS_2026: CapitalGainsRules = {
  netLossDeductionCapByStatus: {
    SINGLE: { value: wholeDollars(3_000), authority: capGains2026Authority },
    MFJ: { value: wholeDollars(3_000), authority: capGains2026Authority },
    HOH: { value: wholeDollars(3_000), authority: capGains2026Authority },
    QSS: { value: wholeDollars(3_000), authority: capGains2026Authority },
    MFS: { value: wholeDollars(1_500), authority: capGains2026Authority },
  },
  unrecapturedSec1250RateBps: { value: rateBps(2_500), authority: capGains2026Authority },
  collectibles28PctRateBps: { value: rateBps(2_800), authority: capGains2026Authority },
  form8949DirectRowLimit: { value: 25, authority: capGains2026Authority },
};

const espp2026StatuteAuthority = auth2026({
  citation: 'IRC § 423(a)(1), § 423(b)(6), § 423(c); Instructions for Forms 3921 and 3922 (Rev. April 2025)',
  sourceId: 'irs-i3921-3922',
  status: 'IRS_FINAL',
  irsFormLine: 'Form 3922 Boxes 1–8',
});

const espp2026Form8949CodeBAuthority = auth2026({
  citation: 'Form 8949 Instructions (Columns (e)–(g), Code B — Incorrect Basis on Form 1099-B)',
  sourceId: 'irs-i8949',
  status: 'IRS_FINAL',
  irsFormLine: 'Form 8949 Columns (e)–(g), Code B',
});

const espp2026Sch1Line8kAuthority = auth2026({
  citation: 'IRC § 423(c), § 421(b); Form 1040 (2026 Draft) Instructions, Schedule 1 Line 8k',
  sourceId: 'irs-f1040-2026-draft',
  status: 'IRS_DRAFT',
  irsFormLine: 'Schedule 1 Line 8k',
});

export const ESPP_2026: EsppRules = {
  qualifyingGrantHoldingYears: { value: 2, authority: espp2026StatuteAuthority },
  qualifyingTransferHoldingYears: { value: 1, authority: espp2026StatuteAuthority },
  maxStatutoryDiscountBps: { value: rateBps(1_500), authority: espp2026StatuteAuthority },
  form8949CodeBAuthority: espp2026Form8949CodeBAuthority,
  schedule1Line8kAuthority: espp2026Sch1Line8kAuthority,
};
