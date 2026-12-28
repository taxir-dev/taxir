import { rateBps, wholeDollars } from '../../types/index.js';
import type {
  EitcScheduleRules,
  SaversCredit8880Rules,
  Schedule1AParts2To4Rules,
  Schedule1CommonRules,
  SocialSecurityRules,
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
