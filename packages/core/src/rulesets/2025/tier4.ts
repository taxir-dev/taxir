import { rateBps, wholeDollars } from '../../types/index.js';
import type {
  EitcScheduleRules,
  SaversCredit8880Rules,
  Schedule1AParts2To4Rules,
  Schedule1CommonRules,
  SocialSecurityRules,
} from '../types.js';
import { auth2025 } from './authorities.js';

const ssAuth2025 = (irsFormLine: string) =>
  auth2025({
    citation: 'IRC § 86; IRS Pub. 915; Form 1040 (2025) Social Security Benefits Worksheet (Lines 6a–6b)',
    sourceId: 'irs-f1040-2025-inst',
    status: 'IRS_FINAL',
    irsFormLine,
  });

export const SOCIAL_SECURITY_2025: SocialSecurityRules = {
  baseAmountSingleOrHohOrQssOrMfsApartDollars: {
    value: wholeDollars(25_000),
    authority: ssAuth2025('Social Security Benefits Worksheet Line 8 (Single/HOH/QSS/MFS apart)'),
  },
  baseAmountMfjDollars: {
    value: wholeDollars(32_000),
    authority: ssAuth2025('Social Security Benefits Worksheet Line 8 (MFJ)'),
  },
  baseAmountMfsLivedTogetherDollars: {
    value: wholeDollars(0),
    authority: ssAuth2025('Social Security Benefits Worksheet Line 8 (MFS lived with spouse)'),
  },
  tier2GapSingleOrHohOrQssOrMfsApartDollars: {
    value: wholeDollars(9_000),
    authority: ssAuth2025('Social Security Benefits Worksheet Line 10 ($34,000 - $25,000)'),
  },
  tier2GapMfjDollars: {
    value: wholeDollars(12_000),
    authority: ssAuth2025('Social Security Benefits Worksheet Line 10 ($44,000 - $32,000)'),
  },
  tier1RateBps: {
    value: rateBps(5_000),
    authority: ssAuth2025('IRC § 86(a)(1) (50% Tier 1 inclusion rate)'),
  },
  tier2RateBps: {
    value: rateBps(8_500),
    authority: ssAuth2025('IRC § 86(a)(2) (85% Tier 2 inclusion rate & cap)'),
  },
};

const tipsAuth2025 = auth2025({
  citation: 'P.L. 119-21 § 70201; IRC § 224 (TY 2025 Qualified Tips Deduction)',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule 1-A Part II (Lines 4–15)',
});

const overtimeAuth2025 = auth2025({
  citation: 'P.L. 119-21 § 70202; IRC § 225 (TY 2025 Qualified Overtime Deduction)',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule 1-A Part III (Lines 16–27)',
});

const carLoanAuth2025 = auth2025({
  citation: 'P.L. 119-21 § 70203; IRC § 163(h)(4) (TY 2025 Passenger Vehicle Loan Interest)',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule 1-A Part IV (Lines 28–36)',
});

export const SCHEDULE_1A_PARTS_2_TO_4_2025: Schedule1AParts2To4Rules = {
  tips: {
    enabled: { value: true, authority: tipsAuth2025 },
    maxDeductionByStatus: {
      SINGLE: { value: wholeDollars(25_000), authority: tipsAuth2025 },
      MFJ: { value: wholeDollars(25_000), authority: tipsAuth2025 },
      HOH: { value: wholeDollars(25_000), authority: tipsAuth2025 },
      QSS: { value: wholeDollars(25_000), authority: tipsAuth2025 },
      MFS: { value: null, authority: tipsAuth2025 },
    },
    magiThresholdByStatus: {
      SINGLE: { value: wholeDollars(150_000), authority: tipsAuth2025 },
      MFJ: { value: wholeDollars(300_000), authority: tipsAuth2025 },
      HOH: { value: wholeDollars(150_000), authority: tipsAuth2025 },
      QSS: { value: wholeDollars(150_000), authority: tipsAuth2025 },
      MFS: { value: null, authority: tipsAuth2025 },
    },
    phaseoutIncrementDollars: { value: wholeDollars(1_000), authority: tipsAuth2025 },
    phaseoutReductionPerIncrementDollars: { value: wholeDollars(100), authority: tipsAuth2025 },
  },
  overtime: {
    enabled: { value: true, authority: overtimeAuth2025 },
    maxDeductionByStatus: {
      SINGLE: { value: wholeDollars(12_500), authority: overtimeAuth2025 },
      MFJ: { value: wholeDollars(25_000), authority: overtimeAuth2025 },
      HOH: { value: wholeDollars(12_500), authority: overtimeAuth2025 },
      QSS: { value: wholeDollars(12_500), authority: overtimeAuth2025 },
      MFS: { value: null, authority: overtimeAuth2025 },
    },
    magiThresholdByStatus: {
      SINGLE: { value: wholeDollars(150_000), authority: overtimeAuth2025 },
      MFJ: { value: wholeDollars(300_000), authority: overtimeAuth2025 },
      HOH: { value: wholeDollars(150_000), authority: overtimeAuth2025 },
      QSS: { value: wholeDollars(150_000), authority: overtimeAuth2025 },
      MFS: { value: null, authority: overtimeAuth2025 },
    },
    phaseoutIncrementDollars: { value: wholeDollars(1_000), authority: overtimeAuth2025 },
    phaseoutReductionPerIncrementDollars: { value: wholeDollars(100), authority: overtimeAuth2025 },
  },
  vehicleLoanInterest: {
    enabled: { value: true, authority: carLoanAuth2025 },
    maxDeductionByStatus: {
      SINGLE: { value: wholeDollars(10_000), authority: carLoanAuth2025 },
      MFJ: { value: wholeDollars(10_000), authority: carLoanAuth2025 },
      HOH: { value: wholeDollars(10_000), authority: carLoanAuth2025 },
      QSS: { value: wholeDollars(10_000), authority: carLoanAuth2025 },
      MFS: { value: wholeDollars(10_000), authority: carLoanAuth2025 },
    },
    magiThresholdByStatus: {
      SINGLE: { value: wholeDollars(100_000), authority: carLoanAuth2025 },
      MFJ: { value: wholeDollars(200_000), authority: carLoanAuth2025 },
      HOH: { value: wholeDollars(100_000), authority: carLoanAuth2025 },
      QSS: { value: wholeDollars(100_000), authority: carLoanAuth2025 },
      MFS: { value: wholeDollars(100_000), authority: carLoanAuth2025 },
    },
    phaseoutIncrementDollars: { value: wholeDollars(1_000), authority: carLoanAuth2025 },
    phaseoutReductionPerIncrementDollars: { value: wholeDollars(200), authority: carLoanAuth2025 },
  },
};

const educatorAuth2025 = auth2025({
  citation: 'Rev. Proc. 2024-40 § 2.13; IRC § 62(a)(2)(D)',
  sourceId: 'rev-proc-2024-40',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule 1 Line 11',
});

const iraAuth2025 = auth2025({
  citation: 'IRS Notice 2024-80; IRC § 219(g)',
  sourceId: 'irs-notice-2024-80',
  status: 'IRS_FINAL',
  irsFormLine: 'Schedule 1 Line 20',
});

const sliAuth2025 = auth2025({
  citation: 'Rev. Proc. 2024-40 § 2.30; IRC § 221',
  sourceId: 'rev-proc-2024-40',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule 1 Line 21',
});

export const SCHEDULE_1_COMMON_2025: Schedule1CommonRules = {
  educatorExpenseMaxPerPersonDollars: { value: wholeDollars(300), authority: educatorAuth2025 },
  traditionalIra: {
    singleOrHohOrMfsApartStartDollars: { value: wholeDollars(79_000), authority: iraAuth2025 },
    singleOrHohOrMfsApartEndDollars: { value: wholeDollars(89_000), authority: iraAuth2025 },
    mfjOrQssCoveredStartDollars: { value: wholeDollars(126_000), authority: iraAuth2025 },
    mfjOrQssCoveredEndDollars: { value: wholeDollars(146_000), authority: iraAuth2025 },
    mfjNonCoveredWithCoveredSpouseStartDollars: { value: wholeDollars(236_000), authority: iraAuth2025 },
    mfjNonCoveredWithCoveredSpouseEndDollars: { value: wholeDollars(246_000), authority: iraAuth2025 },
    mfsLivedTogetherStartDollars: { value: wholeDollars(0), authority: iraAuth2025 },
    mfsLivedTogetherEndDollars: { value: wholeDollars(10_000), authority: iraAuth2025 },
    partialPhaseoutRoundingStepDollars: { value: wholeDollars(10), authority: iraAuth2025 },
    partialPhaseoutMinimumDollars: { value: wholeDollars(200), authority: iraAuth2025 },
  },
  studentLoanInterest: {
    maxDeductionDollars: { value: wholeDollars(2_500), authority: sliAuth2025 },
    phaseoutStartByStatus: {
      SINGLE: { value: wholeDollars(85_000), authority: sliAuth2025 },
      HOH: { value: wholeDollars(85_000), authority: sliAuth2025 },
      QSS: { value: wholeDollars(85_000), authority: sliAuth2025 },
      MFJ: { value: wholeDollars(170_000), authority: sliAuth2025 },
      MFS: { value: null, authority: sliAuth2025 },
    },
    phaseoutWidthByStatus: {
      SINGLE: { value: wholeDollars(15_000), authority: sliAuth2025 },
      HOH: { value: wholeDollars(15_000), authority: sliAuth2025 },
      QSS: { value: wholeDollars(15_000), authority: sliAuth2025 },
      MFJ: { value: wholeDollars(30_000), authority: sliAuth2025 },
      MFS: { value: null, authority: sliAuth2025 },
    },
  },
};

const saversAuth2025 = auth2025({
  citation: 'IRS Notice 2024-80; IRC § 25B',
  sourceId: 'irs-notice-2024-80',
  status: 'IRS_FINAL',
  irsFormLine: 'Form 8880 / Schedule 3 Line 4',
});

export const SAVERS_CREDIT_8880_2025: SaversCredit8880Rules = {
  maxEligibleContributionPerPersonDollars: { value: wholeDollars(2_000), authority: saversAuth2025 },
  rate50Bps: { value: rateBps(5_000), authority: saversAuth2025 },
  rate20Bps: { value: rateBps(2_000), authority: saversAuth2025 },
  rate10Bps: { value: rateBps(1_000), authority: saversAuth2025 },
  agiThresholdsByStatus: {
    MFJ: {
      value: {
        rate50MaxDollars: wholeDollars(47_500),
        rate20MaxDollars: wholeDollars(51_000),
        rate10MaxDollars: wholeDollars(79_000),
      },
      authority: saversAuth2025,
    },
    HOH: {
      value: {
        rate50MaxDollars: wholeDollars(35_625),
        rate20MaxDollars: wholeDollars(38_250),
        rate10MaxDollars: wholeDollars(59_250),
      },
      authority: saversAuth2025,
    },
    SINGLE: {
      value: {
        rate50MaxDollars: wholeDollars(23_750),
        rate20MaxDollars: wholeDollars(25_500),
        rate10MaxDollars: wholeDollars(39_500),
      },
      authority: saversAuth2025,
    },
    MFS: {
      value: {
        rate50MaxDollars: wholeDollars(23_750),
        rate20MaxDollars: wholeDollars(25_500),
        rate10MaxDollars: wholeDollars(39_500),
      },
      authority: saversAuth2025,
    },
    QSS: {
      value: {
        rate50MaxDollars: wholeDollars(23_750),
        rate20MaxDollars: wholeDollars(25_500),
        rate10MaxDollars: wholeDollars(39_500),
      },
      authority: saversAuth2025,
    },
  },
};

const eicAuth2025 = auth2025({
  citation: 'Rev. Proc. 2024-40 § 2.06; IRC § 32',
  sourceId: 'rev-proc-2024-40',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule EIC / Form 1040 Line 27',
});

export const EITC_SCHEDULE_2025: EitcScheduleRules = {
  tableBracketStepDollars: { value: wholeDollars(50), authority: eicAuth2025 },
  investmentIncomeLimitDollars: { value: wholeDollars(11_950), authority: eicAuth2025 },
  byQualifyingChildren: {
    0: {
      value: {
        phaseInRateBps: rateBps(765),
        phaseOutRateBps: rateBps(765),
        earnedIncomeAmountDollars: wholeDollars(8_490),
        maxCreditDollars: wholeDollars(649),
        phaseoutStartSingleOrHohOrQssDollars: wholeDollars(10_620),
        phaseoutStartMfjDollars: wholeDollars(17_730),
        completedPhaseoutSingleOrHohOrQssDollars: wholeDollars(19_104),
        completedPhaseoutMfjDollars: wholeDollars(26_214),
      },
      authority: eicAuth2025,
    },
    1: {
      value: {
        phaseInRateBps: rateBps(3_400),
        phaseOutRateBps: rateBps(1_598),
        earnedIncomeAmountDollars: wholeDollars(12_730),
        maxCreditDollars: wholeDollars(4_328),
        phaseoutStartSingleOrHohOrQssDollars: wholeDollars(23_350),
        phaseoutStartMfjDollars: wholeDollars(30_470),
        completedPhaseoutSingleOrHohOrQssDollars: wholeDollars(50_434),
        completedPhaseoutMfjDollars: wholeDollars(57_554),
      },
      authority: eicAuth2025,
    },
    2: {
      value: {
        phaseInRateBps: rateBps(4_000),
        phaseOutRateBps: rateBps(2_106),
        earnedIncomeAmountDollars: wholeDollars(17_880),
        maxCreditDollars: wholeDollars(7_152),
        phaseoutStartSingleOrHohOrQssDollars: wholeDollars(23_350),
        phaseoutStartMfjDollars: wholeDollars(30_470),
        completedPhaseoutSingleOrHohOrQssDollars: wholeDollars(57_310),
        completedPhaseoutMfjDollars: wholeDollars(64_430),
      },
      authority: eicAuth2025,
    },
    3: {
      value: {
        phaseInRateBps: rateBps(4_500),
        phaseOutRateBps: rateBps(2_106),
        earnedIncomeAmountDollars: wholeDollars(17_880),
        maxCreditDollars: wholeDollars(8_046),
        phaseoutStartSingleOrHohOrQssDollars: wholeDollars(23_350),
        phaseoutStartMfjDollars: wholeDollars(30_470),
        completedPhaseoutSingleOrHohOrQssDollars: wholeDollars(61_555),
        completedPhaseoutMfjDollars: wholeDollars(68_675),
      },
      authority: eicAuth2025,
    },
  },
};
