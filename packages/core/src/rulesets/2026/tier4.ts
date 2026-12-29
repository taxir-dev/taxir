import { rateBps, wholeDollars } from '../../types/index.js';
import type {
  Depreciation4562Rules,
  EitcScheduleRules,
  PassThroughLossRules,
  SaversCredit8880Rules,
  Schedule1AParts2To4Rules,
  Schedule1CommonRules,
  SocialSecurityRules,
  Wave7PolishRules,
} from '../types.js';
import { auth2026 } from './authorities.js';

const ssAuth2026 = (irsFormLine: string) =>
  auth2026({
    citation: 'IRC § 86; IRS Pub. 915; Form 1040 (2026 Draft) Social Security Benefits Worksheet (Lines 6a–6b)',
    sourceId: 'irs-f1040-2026-draft',
    status: 'IRS_DRAFT',
    irsFormLine,
  });

export const SOCIAL_SECURITY_2026: SocialSecurityRules = {
  baseAmountSingleOrHohOrQssOrMfsApartDollars: {
    value: wholeDollars(25_000),
    authority: ssAuth2026('Social Security Benefits Worksheet Line 8 (Single/HOH/QSS/MFS apart)'),
  },
  baseAmountMfjDollars: {
    value: wholeDollars(32_000),
    authority: ssAuth2026('Social Security Benefits Worksheet Line 8 (MFJ)'),
  },
  baseAmountMfsLivedTogetherDollars: {
    value: wholeDollars(0),
    authority: ssAuth2026('Social Security Benefits Worksheet Line 8 (MFS lived with spouse)'),
  },
  tier2GapSingleOrHohOrQssOrMfsApartDollars: {
    value: wholeDollars(9_000),
    authority: ssAuth2026('Social Security Benefits Worksheet Line 10 ($34,000 - $25,000)'),
  },
  tier2GapMfjDollars: {
    value: wholeDollars(12_000),
    authority: ssAuth2026('Social Security Benefits Worksheet Line 10 ($44,000 - $32,000)'),
  },
  tier1RateBps: {
    value: rateBps(5_000),
    authority: ssAuth2026('IRC § 86(a)(1) (50% Tier 1 inclusion rate)'),
  },
  tier2RateBps: {
    value: rateBps(8_500),
    authority: ssAuth2026('IRC § 86(a)(2) (85% Tier 2 inclusion rate & cap)'),
  },
};

const tipsAuth2026 = auth2026({
  citation: 'P.L. 119-21 § 70201; IRC § 224; Schedule 1-A (Form 1040) (2026 Final)',
  sourceId: 'irs-sch1a-2026-final',
  status: 'IRS_FINAL',
  irsFormLine: 'Schedule 1-A Part II (Lines 4–15)',
});

const overtimeAuth2026 = auth2026({
  citation: 'P.L. 119-21 § 70202; IRC § 225; Schedule 1-A (Form 1040) (2026 Final)',
  sourceId: 'irs-sch1a-2026-final',
  status: 'IRS_FINAL',
  irsFormLine: 'Schedule 1-A Part III (Lines 16–27)',
});

const carLoanAuth2026 = auth2026({
  citation: 'P.L. 119-21 § 70203; IRC § 163(h)(4); Schedule 1-A (Form 1040) (2026 Final)',
  sourceId: 'irs-sch1a-2026-final',
  status: 'IRS_FINAL',
  irsFormLine: 'Schedule 1-A Part IV (Lines 28–36)',
});

export const SCHEDULE_1A_PARTS_2_TO_4_2026: Schedule1AParts2To4Rules = {
  tips: {
    enabled: { value: true, authority: tipsAuth2026 },
    maxDeductionByStatus: {
      SINGLE: { value: wholeDollars(25_000), authority: tipsAuth2026 },
      MFJ: { value: wholeDollars(25_000), authority: tipsAuth2026 },
      HOH: { value: wholeDollars(25_000), authority: tipsAuth2026 },
      QSS: { value: wholeDollars(25_000), authority: tipsAuth2026 },
      MFS: { value: null, authority: tipsAuth2026 },
    },
    magiThresholdByStatus: {
      SINGLE: { value: wholeDollars(150_000), authority: tipsAuth2026 },
      MFJ: { value: wholeDollars(300_000), authority: tipsAuth2026 },
      HOH: { value: wholeDollars(150_000), authority: tipsAuth2026 },
      QSS: { value: wholeDollars(150_000), authority: tipsAuth2026 },
      MFS: { value: null, authority: tipsAuth2026 },
    },
    phaseoutIncrementDollars: { value: wholeDollars(1_000), authority: tipsAuth2026 },
    phaseoutReductionPerIncrementDollars: { value: wholeDollars(100), authority: tipsAuth2026 },
  },
  overtime: {
    enabled: { value: true, authority: overtimeAuth2026 },
    maxDeductionByStatus: {
      SINGLE: { value: wholeDollars(12_500), authority: overtimeAuth2026 },
      MFJ: { value: wholeDollars(25_000), authority: overtimeAuth2026 },
      HOH: { value: wholeDollars(12_500), authority: overtimeAuth2026 },
      QSS: { value: wholeDollars(12_500), authority: overtimeAuth2026 },
      MFS: { value: null, authority: overtimeAuth2026 },
    },
    magiThresholdByStatus: {
      SINGLE: { value: wholeDollars(150_000), authority: overtimeAuth2026 },
      MFJ: { value: wholeDollars(300_000), authority: overtimeAuth2026 },
      HOH: { value: wholeDollars(150_000), authority: overtimeAuth2026 },
      QSS: { value: wholeDollars(150_000), authority: overtimeAuth2026 },
      MFS: { value: null, authority: overtimeAuth2026 },
    },
    phaseoutIncrementDollars: { value: wholeDollars(1_000), authority: overtimeAuth2026 },
    phaseoutReductionPerIncrementDollars: { value: wholeDollars(100), authority: overtimeAuth2026 },
  },
  vehicleLoanInterest: {
    enabled: { value: true, authority: carLoanAuth2026 },
    maxDeductionByStatus: {
      SINGLE: { value: wholeDollars(10_000), authority: carLoanAuth2026 },
      MFJ: { value: wholeDollars(10_000), authority: carLoanAuth2026 },
      HOH: { value: wholeDollars(10_000), authority: carLoanAuth2026 },
      QSS: { value: wholeDollars(10_000), authority: carLoanAuth2026 },
      MFS: { value: wholeDollars(10_000), authority: carLoanAuth2026 },
    },
    magiThresholdByStatus: {
      SINGLE: { value: wholeDollars(100_000), authority: carLoanAuth2026 },
      MFJ: { value: wholeDollars(200_000), authority: carLoanAuth2026 },
      HOH: { value: wholeDollars(100_000), authority: carLoanAuth2026 },
      QSS: { value: wholeDollars(100_000), authority: carLoanAuth2026 },
      MFS: { value: wholeDollars(100_000), authority: carLoanAuth2026 },
    },
    phaseoutIncrementDollars: { value: wholeDollars(1_000), authority: carLoanAuth2026 },
    phaseoutReductionPerIncrementDollars: { value: wholeDollars(200), authority: carLoanAuth2026 },
  },
};

const educatorAuth2026 = auth2026({
  citation: 'Rev. Proc. 2025-32 § 4.12; IRC § 62(a)(2)(D)',
  sourceId: 'rev-proc-2025-32',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule 1 Line 11',
});

const iraAuth2026 = auth2026({
  citation: 'IRS Notice 2025-67; IRC § 219(g)',
  sourceId: 'irs-notice-2025-67',
  status: 'IRS_FINAL',
  irsFormLine: 'Schedule 1 Line 20',
});

const sliAuth2026 = auth2026({
  citation: 'Rev. Proc. 2025-32 § 4.29; IRC § 221',
  sourceId: 'rev-proc-2025-32',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule 1 Line 21',
});

export const SCHEDULE_1_COMMON_2026: Schedule1CommonRules = {
  educatorExpenseMaxPerPersonDollars: { value: wholeDollars(350), authority: educatorAuth2026 },
  traditionalIra: {
    singleOrHohOrMfsApartStartDollars: { value: wholeDollars(81_000), authority: iraAuth2026 },
    singleOrHohOrMfsApartEndDollars: { value: wholeDollars(91_000), authority: iraAuth2026 },
    mfjOrQssCoveredStartDollars: { value: wholeDollars(129_000), authority: iraAuth2026 },
    mfjOrQssCoveredEndDollars: { value: wholeDollars(149_000), authority: iraAuth2026 },
    mfjNonCoveredWithCoveredSpouseStartDollars: { value: wholeDollars(242_000), authority: iraAuth2026 },
    mfjNonCoveredWithCoveredSpouseEndDollars: { value: wholeDollars(252_000), authority: iraAuth2026 },
    mfsLivedTogetherStartDollars: { value: wholeDollars(0), authority: iraAuth2026 },
    mfsLivedTogetherEndDollars: { value: wholeDollars(10_000), authority: iraAuth2026 },
    partialPhaseoutRoundingStepDollars: { value: wholeDollars(10), authority: iraAuth2026 },
    partialPhaseoutMinimumDollars: { value: wholeDollars(200), authority: iraAuth2026 },
  },
  studentLoanInterest: {
    maxDeductionDollars: { value: wholeDollars(2_500), authority: sliAuth2026 },
    phaseoutStartByStatus: {
      SINGLE: { value: wholeDollars(85_000), authority: sliAuth2026 },
      HOH: { value: wholeDollars(85_000), authority: sliAuth2026 },
      QSS: { value: wholeDollars(85_000), authority: sliAuth2026 },
      MFJ: { value: wholeDollars(175_000), authority: sliAuth2026 },
      MFS: { value: null, authority: sliAuth2026 },
    },
    phaseoutWidthByStatus: {
      SINGLE: { value: wholeDollars(15_000), authority: sliAuth2026 },
      HOH: { value: wholeDollars(15_000), authority: sliAuth2026 },
      QSS: { value: wholeDollars(15_000), authority: sliAuth2026 },
      MFJ: { value: wholeDollars(30_000), authority: sliAuth2026 },
      MFS: { value: null, authority: sliAuth2026 },
    },
  },
};

const saversAuth2026 = auth2026({
  citation: 'IRS Notice 2025-67; IRC § 25B',
  sourceId: 'irs-notice-2025-67',
  status: 'IRS_FINAL',
  irsFormLine: 'Form 8880 / Schedule 3 Line 4',
});

export const SAVERS_CREDIT_8880_2026: SaversCredit8880Rules = {
  maxEligibleContributionPerPersonDollars: { value: wholeDollars(2_000), authority: saversAuth2026 },
  rate50Bps: { value: rateBps(5_000), authority: saversAuth2026 },
  rate20Bps: { value: rateBps(2_000), authority: saversAuth2026 },
  rate10Bps: { value: rateBps(1_000), authority: saversAuth2026 },
  agiThresholdsByStatus: {
    MFJ: {
      value: {
        rate50MaxDollars: wholeDollars(48_500),
        rate20MaxDollars: wholeDollars(52_500),
        rate10MaxDollars: wholeDollars(80_500),
      },
      authority: saversAuth2026,
    },
    HOH: {
      value: {
        rate50MaxDollars: wholeDollars(36_375),
        rate20MaxDollars: wholeDollars(39_375),
        rate10MaxDollars: wholeDollars(60_375),
      },
      authority: saversAuth2026,
    },
    SINGLE: {
      value: {
        rate50MaxDollars: wholeDollars(24_250),
        rate20MaxDollars: wholeDollars(26_250),
        rate10MaxDollars: wholeDollars(40_250),
      },
      authority: saversAuth2026,
    },
    MFS: {
      value: {
        rate50MaxDollars: wholeDollars(24_250),
        rate20MaxDollars: wholeDollars(26_250),
        rate10MaxDollars: wholeDollars(40_250),
      },
      authority: saversAuth2026,
    },
    QSS: {
      value: {
        rate50MaxDollars: wholeDollars(24_250),
        rate20MaxDollars: wholeDollars(26_250),
        rate10MaxDollars: wholeDollars(40_250),
      },
      authority: saversAuth2026,
    },
  },
};

const eicAuth2026 = auth2026({
  citation: 'Rev. Proc. 2025-32 § 4.06; IRC § 32',
  sourceId: 'rev-proc-2025-32',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule EIC / Form 1040 Line 27',
});

export const EITC_SCHEDULE_2026: EitcScheduleRules = {
  tableBracketStepDollars: { value: wholeDollars(50), authority: eicAuth2026 },
  investmentIncomeLimitDollars: { value: wholeDollars(12_200), authority: eicAuth2026 },
  byQualifyingChildren: {
    0: {
      value: {
        phaseInRateBps: rateBps(765),
        phaseOutRateBps: rateBps(765),
        earnedIncomeAmountDollars: wholeDollars(8_680),
        maxCreditDollars: wholeDollars(664),
        phaseoutStartSingleOrHohOrQssDollars: wholeDollars(10_860),
        phaseoutStartMfjDollars: wholeDollars(18_140),
        completedPhaseoutSingleOrHohOrQssDollars: wholeDollars(19_540),
        completedPhaseoutMfjDollars: wholeDollars(26_820),
      },
      authority: eicAuth2026,
    },
    1: {
      value: {
        phaseInRateBps: rateBps(3_400),
        phaseOutRateBps: rateBps(1_598),
        earnedIncomeAmountDollars: wholeDollars(13_020),
        maxCreditDollars: wholeDollars(4_427),
        phaseoutStartSingleOrHohOrQssDollars: wholeDollars(23_890),
        phaseoutStartMfjDollars: wholeDollars(31_160),
        completedPhaseoutSingleOrHohOrQssDollars: wholeDollars(51_593),
        completedPhaseoutMfjDollars: wholeDollars(58_863),
      },
      authority: eicAuth2026,
    },
    2: {
      value: {
        phaseInRateBps: rateBps(4_000),
        phaseOutRateBps: rateBps(2_106),
        earnedIncomeAmountDollars: wholeDollars(18_290),
        maxCreditDollars: wholeDollars(7_316),
        phaseoutStartSingleOrHohOrQssDollars: wholeDollars(23_890),
        phaseoutStartMfjDollars: wholeDollars(31_160),
        completedPhaseoutSingleOrHohOrQssDollars: wholeDollars(58_629),
        completedPhaseoutMfjDollars: wholeDollars(65_899),
      },
      authority: eicAuth2026,
    },
    3: {
      value: {
        phaseInRateBps: rateBps(4_500),
        phaseOutRateBps: rateBps(2_106),
        earnedIncomeAmountDollars: wholeDollars(18_290),
        maxCreditDollars: wholeDollars(8_231),
        phaseoutStartSingleOrHohOrQssDollars: wholeDollars(23_890),
        phaseoutStartMfjDollars: wholeDollars(31_160),
        completedPhaseoutSingleOrHohOrQssDollars: wholeDollars(62_974),
        completedPhaseoutMfjDollars: wholeDollars(70_244),
      },
      authority: eicAuth2026,
    },
  },
};

const f2441Auth2026 = auth2026({
  citation: 'P.L. 119-21 §§ 70404–70405; IRC §§ 21, 129 (TY 2026 50%→35%→20% rate & $7,500 DCAP cap)',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 2441 Parts II–III / Schedule 3 Line 2 / Form 1040 Line 1e',
});

export const CHILD_CARE_2441_2026 = {
  maxExpensesOnePersonDollars: { value: wholeDollars(3_000), authority: f2441Auth2026 },
  maxExpensesTwoPlusPersonsDollars: { value: wholeDollars(6_000), authority: f2441Auth2026 },
  deemedMonthlyIncomeOnePersonDollars: { value: wholeDollars(250), authority: f2441Auth2026 },
  deemedMonthlyIncomeTwoPlusDollars: { value: wholeDollars(500), authority: f2441Auth2026 },
  dcapMaxExclusionDollars: { value: wholeDollars(7_500), authority: f2441Auth2026 },
  dcapMfsExclusionDollars: { value: wholeDollars(3_750), authority: f2441Auth2026 },
  topRateBps: { value: rateBps(5_000), authority: f2441Auth2026 },
  midRateBps: { value: rateBps(3_500), authority: f2441Auth2026 },
  floorRateBps: { value: rateBps(2_000), authority: f2441Auth2026 },
  phaseout1StartDollars: { value: wholeDollars(15_000), authority: f2441Auth2026 },
  phaseout1StepDollars: { value: wholeDollars(2_000), authority: f2441Auth2026 },
  rateDropPerStepBps: { value: rateBps(100), authority: f2441Auth2026 },
  phaseout2StartByStatus: {
    value: {
      SINGLE: wholeDollars(75_000),
      HOH: wholeDollars(75_000),
      QSS: wholeDollars(75_000),
      MFS: wholeDollars(75_000),
      MFJ: wholeDollars(150_000),
    },
    authority: f2441Auth2026,
  },
  phaseout2StepByStatus: {
    value: {
      SINGLE: wholeDollars(2_000),
      HOH: wholeDollars(2_000),
      QSS: wholeDollars(2_000),
      MFS: wholeDollars(2_000),
      MFJ: wholeDollars(4_000),
    },
    authority: f2441Auth2026,
  },
} as const;

const f8863Auth2026 = auth2026({
  citation: 'IRC § 25A; P.L. 119-21 § 70606 (TY 2026 valid work-SSN requirement for AOTC & LLC)',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 8863 / Schedule 3 Line 3 / Form 1040 Line 29',
});

export const EDUCATION_8863_2026 = {
  aotcTier1CapDollars: { value: wholeDollars(2_000), authority: f8863Auth2026 },
  aotcTier1RateBps: { value: rateBps(10_000), authority: f8863Auth2026 },
  aotcTier2CapDollars: { value: wholeDollars(2_000), authority: f8863Auth2026 },
  aotcTier2RateBps: { value: rateBps(2_500), authority: f8863Auth2026 },
  aotcMaxPerStudentDollars: { value: wholeDollars(2_500), authority: f8863Auth2026 },
  aotcRefundableRateBps: { value: rateBps(4_000), authority: f8863Auth2026 },
  aotcMaxRefundablePerStudentDollars: { value: wholeDollars(1_000), authority: f8863Auth2026 },
  llcMaxQualifiedExpensesReturnDollars: { value: wholeDollars(10_000), authority: f8863Auth2026 },
  llcRateBps: { value: rateBps(2_000), authority: f8863Auth2026 },
  llcMaxCreditReturnDollars: { value: wholeDollars(2_000), authority: f8863Auth2026 },
  phaseoutStartByStatus: {
    SINGLE: { value: wholeDollars(80_000), authority: f8863Auth2026 },
    HOH: { value: wholeDollars(80_000), authority: f8863Auth2026 },
    QSS: { value: wholeDollars(80_000), authority: f8863Auth2026 },
    MFJ: { value: wholeDollars(160_000), authority: f8863Auth2026 },
    MFS: { value: null, authority: f8863Auth2026 },
  },
  phaseoutEndByStatus: {
    SINGLE: { value: wholeDollars(90_000), authority: f8863Auth2026 },
    HOH: { value: wholeDollars(90_000), authority: f8863Auth2026 },
    QSS: { value: wholeDollars(90_000), authority: f8863Auth2026 },
    MFJ: { value: wholeDollars(180_000), authority: f8863Auth2026 },
    MFS: { value: null, authority: f8863Auth2026 },
  },
  requireValidWorkSsnForEducationCredits: { value: true, authority: f8863Auth2026 },
} as const;

const f8962Auth2026 = auth2026({
  citation: 'IRC § 36B; P.L. 119-21 § 71305 (repayment caps repealed); Rev. Proc. 2025-25 / 2025-32; 2025 HHS FPL Guidelines',
  sourceId: 'rev-proc-2025-32',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 8962 / Schedule 2 Line 1a / Schedule 3 Line 9',
});

export const ACA_PTC_8962_2026 = {
  fplByRegion: {
    CONTIGUOUS_48_DC: {
      value: { onePersonDollars: wholeDollars(15_650), additionalPersonDollars: wholeDollars(5_500) },
      authority: f8962Auth2026,
    },
    ALASKA: {
      value: { onePersonDollars: wholeDollars(19_550), additionalPersonDollars: wholeDollars(6_880) },
      authority: f8962Auth2026,
    },
    HAWAII: {
      value: { onePersonDollars: wholeDollars(17_990), additionalPersonDollars: wholeDollars(6_330) },
      authority: f8962Auth2026,
    },
  },
  enforce400FplCliff: { value: true, authority: f8962Auth2026 },
  applicableFigureBands: {
    value: [
      { minFplPctInclusive: 0, maxFplPctInclusive: 132, initialRateTenThousandths: 210, finalRateTenThousandths: 210 },
      { minFplPctInclusive: 133, maxFplPctInclusive: 150, initialRateTenThousandths: 314, finalRateTenThousandths: 419 },
      { minFplPctInclusive: 150, maxFplPctInclusive: 200, initialRateTenThousandths: 419, finalRateTenThousandths: 660 },
      { minFplPctInclusive: 200, maxFplPctInclusive: 250, initialRateTenThousandths: 660, finalRateTenThousandths: 844 },
      { minFplPctInclusive: 250, maxFplPctInclusive: 300, initialRateTenThousandths: 844, finalRateTenThousandths: 996 },
      { minFplPctInclusive: 300, maxFplPctInclusive: 400, initialRateTenThousandths: 996, finalRateTenThousandths: 996 },
    ],
    authority: f8962Auth2026,
  },
  repaymentCaps: {
    value: {
      enabled: false,
      under200SingleDollars: wholeDollars(0),
      under200OtherDollars: wholeDollars(0),
      band200To299SingleDollars: wholeDollars(0),
      band200To299OtherDollars: wholeDollars(0),
      band300To399SingleDollars: wholeDollars(0),
      band300To399OtherDollars: wholeDollars(0),
    },
    authority: f8962Auth2026,
  },
} as const;

const f5329Auth2026 = auth2026({
  citation: 'IRC §§ 72(t), 4973, 4974; Form 5329 (2026) Instructions',
  sourceId: 'irs-f1040-2026-draft',
  status: 'IRS_DRAFT',
  irsFormLine: 'Form 5329 Parts I, III, IV, VII, IX / Schedule 2 Line 8',
});

export const ADDITIONAL_TAXES_5329_2026 = {
  earlyDistributionStandardRateBps: { value: rateBps(1_000), authority: f5329Auth2026 },
  earlyDistributionSimple2YrRateBps: { value: rateBps(2_500), authority: f5329Auth2026 },
  excessContributionRateBps: { value: rateBps(600), authority: f5329Auth2026 },
  missedRmdStandardRateBps: { value: rateBps(2_500), authority: f5329Auth2026 },
  missedRmdTimelyCorrectedRateBps: { value: rateBps(1_000), authority: f5329Auth2026 },
} as const;

const f4562RevProcAuth2026 = auth2026({
  citation: 'Rev. Proc. 2025-32; IRC §§ 179, 280F (TY 2026 inflation-adjusted § 179 & auto caps)',
  sourceId: 'rev-proc-2025-32',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 4562 Parts I & V',
});

const f4562ObbbaAuth2026 = auth2026({
  citation: 'P.L. 119-21 § 70301; IRC §§ 168(k), 168(d), 280F (TY 2026 100% / legacy 20% bonus)',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 4562 Parts II–V / Form 8829 Line 30 / Form 6251 Line 2l',
});

export const DEPRECIATION_4562_2026: Depreciation4562Rules = {
  section179MaxDollars: { value: wholeDollars(2_560_000), authority: f4562RevProcAuth2026 },
  section179PhaseoutThresholdDollars: { value: wholeDollars(4_090_000), authority: f4562RevProcAuth2026 },
  section179HeavySuvCapDollars: { value: wholeDollars(32_000), authority: f4562RevProcAuth2026 },
  obbbaBonusRateBps: { value: rateBps(10_000), authority: f4562ObbbaAuth2026 },
  legacyPreJan202025BonusRateBps: { value: rateBps(2_000), authority: f4562ObbbaAuth2026 },
  midQuarterThresholdBps: { value: rateBps(4_000), authority: f4562ObbbaAuth2026 },
  listedPropertyMinBusinessUseBps: { value: rateBps(5_000), authority: f4562ObbbaAuth2026 },
  sec280FAutoLimitsDollars: {
    value: {
      year1WithBonus: wholeDollars(20_400),
      year1WithoutBonus: wholeDollars(12_400),
      year2: wholeDollars(19_900),
      year3: wholeDollars(11_900),
      year4Plus: wholeDollars(7_160),
    },
    authority: f4562RevProcAuth2026,
  },
  homeOfficeDepreciationRecoveryYears: { value: 39, authority: f4562ObbbaAuth2026 },
};

const f461Auth2026 = auth2026({
  citation: 'Rev. Proc. 2025-32 § 4.31; IRC § 461(l)(3)(A)(ii)(II) (TY 2026 Excess Business Loss reset)',
  sourceId: 'rev-proc-2025-32',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 461 Line 15 / Schedule 1 Line 8p',
});

const f461PermAuth2026 = auth2026({
  citation: 'P.L. 119-21 (OBBBA); IRC § 461(l) permanent limitation',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 461 / Schedule 1 Line 8p',
});

const k1SeAuth2026 = auth2026({
  citation: 'IRC § 1402(a)(13); Form 1065 Schedule K-1 Box 14A / Form 1040 (2026 Draft) Instructions',
  sourceId: 'irs-f1040-2026-draft',
  status: 'IRS_DRAFT',
  irsFormLine: 'Schedule K-1 (1065) Box 14A / Schedule SE',
});

export const PASS_THROUGH_LOSS_2026: PassThroughLossRules = {
  excessBusinessLossLimitByStatus: {
    SINGLE: { value: wholeDollars(256_000), authority: f461Auth2026 },
    MFJ: { value: wholeDollars(512_000), authority: f461Auth2026 },
    HOH: { value: wholeDollars(256_000), authority: f461Auth2026 },
    MFS: { value: wholeDollars(256_000), authority: f461Auth2026 },
    QSS: { value: wholeDollars(256_000), authority: f461Auth2026 },
  },
  excessBusinessLossPermanentInd: { value: true, authority: f461PermAuth2026 },
  scheduleK1PartIISeTaxAppliesToGeneralPartner: { value: true, authority: k1SeAuth2026 },
};

const f8283Auth2026 = auth2026({
  citation: 'IRC § 170(b), § 170(e), § 170(f)(11); Form 8283 Instructions',
  sourceId: 'irs-f1040-2026-draft',
  status: 'IRS_DRAFT',
  irsFormLine: 'Form 8283 / Schedule A Line 12',
});

const f8801Auth2026 = auth2026({
  citation: 'IRC § 53, § 55(d); Rev. Proc. 2024-40 (TY 2025 prior-year AMT parameters for TY 2026 Form 8801)',
  sourceId: 'irs-f1040-2026-draft',
  status: 'IRS_DRAFT',
  irsFormLine: 'Form 8801 Part I / Schedule 3 Line 6b',
});

const f4547Auth2026 = auth2026({
  citation: 'P.L. 119-21 § 70204; IRC §§ 530A, 128, 6434',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 4547 (Trump Account Election)',
});

export const WAVE7_POLISH_2026: Wave7PolishRules = {
  form8283SectionAThresholdDollars: { value: wholeDollars(500), authority: f8283Auth2026 },
  form8283SectionBAppraisalThresholdDollars: {
    value: wholeDollars(5_000),
    authority: f8283Auth2026,
  },
  noncashCharity50PctAgiCeilingBps: { value: rateBps(5_000), authority: f8283Auth2026 },
  noncashCharity30PctAgiCeilingBps: { value: rateBps(3_000), authority: f8283Auth2026 },
  noncashCharity20PctAgiCeilingBps: { value: rateBps(2_000), authority: f8283Auth2026 },
  form8801PriorYearAmt: {
    priorTaxYear: { value: 2025, authority: f8801Auth2026 },
    exemptionByStatus: {
      SINGLE: { value: wholeDollars(88_100), authority: f8801Auth2026 },
      HOH: { value: wholeDollars(88_100), authority: f8801Auth2026 },
      MFJ: { value: wholeDollars(137_000), authority: f8801Auth2026 },
      QSS: { value: wholeDollars(137_000), authority: f8801Auth2026 },
      MFS: { value: wholeDollars(68_500), authority: f8801Auth2026 },
    },
    phaseoutThresholdByStatus: {
      SINGLE: { value: wholeDollars(626_350), authority: f8801Auth2026 },
      HOH: { value: wholeDollars(626_350), authority: f8801Auth2026 },
      MFS: { value: wholeDollars(626_350), authority: f8801Auth2026 },
      MFJ: { value: wholeDollars(1_252_700), authority: f8801Auth2026 },
      QSS: { value: wholeDollars(1_252_700), authority: f8801Auth2026 },
    },
    phaseoutRateBps: { value: rateBps(2_500), authority: f8801Auth2026 },
    rate26Bps: { value: rateBps(2_600), authority: f8801Auth2026 },
    rate28Bps: { value: rateBps(2_800), authority: f8801Auth2026 },
    rate28ThresholdByStatus: {
      SINGLE: { value: wholeDollars(239_100), authority: f8801Auth2026 },
      HOH: { value: wholeDollars(239_100), authority: f8801Auth2026 },
      MFJ: { value: wholeDollars(239_100), authority: f8801Auth2026 },
      QSS: { value: wholeDollars(239_100), authority: f8801Auth2026 },
      MFS: { value: wholeDollars(119_550), authority: f8801Auth2026 },
    },
  },
  trumpAccount4547: {
    enabled: { value: true, authority: f4547Auth2026 },
    annualContributionLimitDollars: { value: wholeDollars(5_000), authority: f4547Auth2026 },
    employerSec128ExclusionLimitDollars: { value: wholeDollars(2_500), authority: f4547Auth2026 },
    pilotContributionDollars: { value: wholeDollars(1_000), authority: f4547Auth2026 },
  },
};
