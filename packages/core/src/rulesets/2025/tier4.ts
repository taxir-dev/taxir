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

const f2441Auth2025 = auth2025({
  citation: 'IRC § 21, § 129; Form 2441 (2025) Instructions (pre-OBBBA rates & $5,000 DCAP cap)',
  sourceId: 'irs-f1040-2025-inst',
  status: 'IRS_FINAL',
  irsFormLine: 'Form 2441 Parts II–III / Schedule 3 Line 2 / Form 1040 Line 1e',
});

export const CHILD_CARE_2441_2025 = {
  maxExpensesOnePersonDollars: { value: wholeDollars(3_000), authority: f2441Auth2025 },
  maxExpensesTwoPlusPersonsDollars: { value: wholeDollars(6_000), authority: f2441Auth2025 },
  deemedMonthlyIncomeOnePersonDollars: { value: wholeDollars(250), authority: f2441Auth2025 },
  deemedMonthlyIncomeTwoPlusDollars: { value: wholeDollars(500), authority: f2441Auth2025 },
  dcapMaxExclusionDollars: { value: wholeDollars(5_000), authority: f2441Auth2025 },
  dcapMfsExclusionDollars: { value: wholeDollars(2_500), authority: f2441Auth2025 },
  topRateBps: { value: rateBps(3_500), authority: f2441Auth2025 },
  midRateBps: { value: rateBps(2_000), authority: f2441Auth2025 },
  floorRateBps: { value: rateBps(2_000), authority: f2441Auth2025 },
  phaseout1StartDollars: { value: wholeDollars(15_000), authority: f2441Auth2025 },
  phaseout1StepDollars: { value: wholeDollars(2_000), authority: f2441Auth2025 },
  rateDropPerStepBps: { value: rateBps(100), authority: f2441Auth2025 },
  phaseout2StartByStatus: { value: null, authority: f2441Auth2025 },
  phaseout2StepByStatus: { value: null, authority: f2441Auth2025 },
} as const;

const f8863Auth2025 = auth2025({
  citation: 'IRC § 25A; Form 8863 (2025) Instructions (pre-OBBBA § 70606)',
  sourceId: 'irs-f1040-2025-inst',
  status: 'IRS_FINAL',
  irsFormLine: 'Form 8863 / Schedule 3 Line 3 / Form 1040 Line 29',
});

export const EDUCATION_8863_2025 = {
  aotcTier1CapDollars: { value: wholeDollars(2_000), authority: f8863Auth2025 },
  aotcTier1RateBps: { value: rateBps(10_000), authority: f8863Auth2025 },
  aotcTier2CapDollars: { value: wholeDollars(2_000), authority: f8863Auth2025 },
  aotcTier2RateBps: { value: rateBps(2_500), authority: f8863Auth2025 },
  aotcMaxPerStudentDollars: { value: wholeDollars(2_500), authority: f8863Auth2025 },
  aotcRefundableRateBps: { value: rateBps(4_000), authority: f8863Auth2025 },
  aotcMaxRefundablePerStudentDollars: { value: wholeDollars(1_000), authority: f8863Auth2025 },
  llcMaxQualifiedExpensesReturnDollars: { value: wholeDollars(10_000), authority: f8863Auth2025 },
  llcRateBps: { value: rateBps(2_000), authority: f8863Auth2025 },
  llcMaxCreditReturnDollars: { value: wholeDollars(2_000), authority: f8863Auth2025 },
  phaseoutStartByStatus: {
    SINGLE: { value: wholeDollars(80_000), authority: f8863Auth2025 },
    HOH: { value: wholeDollars(80_000), authority: f8863Auth2025 },
    QSS: { value: wholeDollars(80_000), authority: f8863Auth2025 },
    MFJ: { value: wholeDollars(160_000), authority: f8863Auth2025 },
    MFS: { value: null, authority: f8863Auth2025 },
  },
  phaseoutEndByStatus: {
    SINGLE: { value: wholeDollars(90_000), authority: f8863Auth2025 },
    HOH: { value: wholeDollars(90_000), authority: f8863Auth2025 },
    QSS: { value: wholeDollars(90_000), authority: f8863Auth2025 },
    MFJ: { value: wholeDollars(180_000), authority: f8863Auth2025 },
    MFS: { value: null, authority: f8863Auth2025 },
  },
  requireValidWorkSsnForEducationCredits: { value: false, authority: f8863Auth2025 },
} as const;

const f8962Auth2025 = auth2025({
  citation: 'IRC § 36B; Rev. Proc. 2024-40 (Table 5 caps); 2024 HHS FPL Guidelines; ARPA/IRA enhanced schedule',
  sourceId: 'rev-proc-2024-40',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 8962 / Schedule 2 Line 1a / Schedule 3 Line 9',
});

export const ACA_PTC_8962_2025 = {
  fplByRegion: {
    CONTIGUOUS_48_DC: {
      value: { onePersonDollars: wholeDollars(15_060), additionalPersonDollars: wholeDollars(5_380) },
      authority: f8962Auth2025,
    },
    ALASKA: {
      value: { onePersonDollars: wholeDollars(18_810), additionalPersonDollars: wholeDollars(6_730) },
      authority: f8962Auth2025,
    },
    HAWAII: {
      value: { onePersonDollars: wholeDollars(17_310), additionalPersonDollars: wholeDollars(6_190) },
      authority: f8962Auth2025,
    },
  },
  enforce400FplCliff: { value: false, authority: f8962Auth2025 },
  applicableFigureBands: {
    value: [
      { minFplPctInclusive: 0, maxFplPctInclusive: 149, initialRateTenThousandths: 0, finalRateTenThousandths: 0 },
      { minFplPctInclusive: 150, maxFplPctInclusive: 200, initialRateTenThousandths: 0, finalRateTenThousandths: 200 },
      { minFplPctInclusive: 200, maxFplPctInclusive: 250, initialRateTenThousandths: 200, finalRateTenThousandths: 400 },
      { minFplPctInclusive: 250, maxFplPctInclusive: 300, initialRateTenThousandths: 400, finalRateTenThousandths: 600 },
      { minFplPctInclusive: 300, maxFplPctInclusive: 400, initialRateTenThousandths: 600, finalRateTenThousandths: 850 },
      { minFplPctInclusive: 400, maxFplPctInclusive: null, initialRateTenThousandths: 850, finalRateTenThousandths: 850 },
    ],
    authority: f8962Auth2025,
  },
  repaymentCaps: {
    value: {
      enabled: true,
      under200SingleDollars: wholeDollars(375),
      under200OtherDollars: wholeDollars(750),
      band200To299SingleDollars: wholeDollars(975),
      band200To299OtherDollars: wholeDollars(1_950),
      band300To399SingleDollars: wholeDollars(1_625),
      band300To399OtherDollars: wholeDollars(3_250),
    },
    authority: f8962Auth2025,
  },
} as const;

const f5329Auth2025 = auth2025({
  citation: 'IRC §§ 72(t), 4973, 4974; Form 5329 (2025) Instructions',
  sourceId: 'irs-f1040-2025-inst',
  status: 'IRS_FINAL',
  irsFormLine: 'Form 5329 Parts I, III, IV, VII, IX / Schedule 2 Line 8',
});

export const ADDITIONAL_TAXES_5329_2025 = {
  earlyDistributionStandardRateBps: { value: rateBps(1_000), authority: f5329Auth2025 },
  earlyDistributionSimple2YrRateBps: { value: rateBps(2_500), authority: f5329Auth2025 },
  excessContributionRateBps: { value: rateBps(600), authority: f5329Auth2025 },
  missedRmdStandardRateBps: { value: rateBps(2_500), authority: f5329Auth2025 },
  missedRmdTimelyCorrectedRateBps: { value: rateBps(1_000), authority: f5329Auth2025 },
} as const;

const f4562ObbbaAuth2025 = auth2025({
  citation: 'P.L. 119-21 §§ 70301, 70306; IRC §§ 168(k), 179 (TY 2025 § 179 & 100% bonus)',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 4562 Parts I–II',
});

const f4562SuvAuth2025 = auth2025({
  citation: 'Rev. Proc. 2024-40 § 2.15; IRC § 179(b)(5)(A) (TY 2025 heavy SUV cap)',
  sourceId: 'rev-proc-2024-40',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 4562 Part I',
});

const f4562InstAuth2025 = auth2025({
  citation: 'IRC §§ 168, 280F, 56(a)(1); IRS Pub. 946 / Form 1040 (2025) Instructions',
  sourceId: 'irs-f1040-2025-inst',
  status: 'IRS_FINAL',
  irsFormLine: 'Form 4562 Parts III–V / Form 8829 Line 30 / Form 6251 Line 2l',
});

export const DEPRECIATION_4562_2025: Depreciation4562Rules = {
  section179MaxDollars: { value: wholeDollars(2_500_000), authority: f4562ObbbaAuth2025 },
  section179PhaseoutThresholdDollars: { value: wholeDollars(4_000_000), authority: f4562ObbbaAuth2025 },
  section179HeavySuvCapDollars: { value: wholeDollars(31_300), authority: f4562SuvAuth2025 },
  obbbaBonusRateBps: { value: rateBps(10_000), authority: f4562ObbbaAuth2025 },
  legacyPreJan202025BonusRateBps: { value: rateBps(4_000), authority: f4562ObbbaAuth2025 },
  midQuarterThresholdBps: { value: rateBps(4_000), authority: f4562InstAuth2025 },
  listedPropertyMinBusinessUseBps: { value: rateBps(5_000), authority: f4562InstAuth2025 },
  sec280FAutoLimitsDollars: {
    value: {
      year1WithBonus: wholeDollars(20_200),
      year1WithoutBonus: wholeDollars(12_200),
      year2: wholeDollars(19_600),
      year3: wholeDollars(11_700),
      year4Plus: wholeDollars(6_960),
    },
    authority: f4562InstAuth2025,
  },
  homeOfficeDepreciationRecoveryYears: { value: 39, authority: f4562InstAuth2025 },
};

const f461Auth2025 = auth2025({
  citation: 'Rev. Proc. 2024-40 § 2.32; IRC § 461(l)(3)(A)(ii)(II) (TY 2025 Excess Business Loss)',
  sourceId: 'rev-proc-2024-40',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 461 Line 15 / Schedule 1 Line 8p',
});

const k1SeAuth2025 = auth2025({
  citation: 'IRC § 1402(a)(13); Form 1065 Schedule K-1 Box 14A / Form 1040 (2025) Instructions',
  sourceId: 'irs-f1040-2025-inst',
  status: 'IRS_FINAL',
  irsFormLine: 'Schedule K-1 (1065) Box 14A / Schedule SE',
});

export const PASS_THROUGH_LOSS_2025: PassThroughLossRules = {
  excessBusinessLossLimitByStatus: {
    SINGLE: { value: wholeDollars(313_000), authority: f461Auth2025 },
    MFJ: { value: wholeDollars(626_000), authority: f461Auth2025 },
    HOH: { value: wholeDollars(313_000), authority: f461Auth2025 },
    MFS: { value: wholeDollars(313_000), authority: f461Auth2025 },
    QSS: { value: wholeDollars(313_000), authority: f461Auth2025 },
  },
  excessBusinessLossPermanentInd: { value: false, authority: f461Auth2025 },
  scheduleK1PartIISeTaxAppliesToGeneralPartner: { value: true, authority: k1SeAuth2025 },
};

const f8283Auth2025 = auth2025({
  citation: 'IRC § 170(b), § 170(e), § 170(f)(11); Form 8283 Instructions',
  sourceId: 'irs-f1040-2025-inst',
  status: 'IRS_FINAL',
  irsFormLine: 'Form 8283 / Schedule A Line 12',
});

const f8801Auth2025 = auth2025({
  citation: 'IRC § 53, § 55(d); Rev. Proc. 2023-34 (TY 2024 prior-year AMT parameters for TY 2025 Form 8801)',
  sourceId: 'irs-f1040-2025-inst',
  status: 'IRS_FINAL',
  irsFormLine: 'Form 8801 Part I / Schedule 3 Line 6b',
});

const f4547Auth2025 = auth2025({
  citation: 'P.L. 119-21 § 70204(e); IRC §§ 530A, 128, 6434 (not effective before Jan. 1, 2026)',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 4547 (effective TY 2026+)',
});

export const WAVE7_POLISH_2025: Wave7PolishRules = {
  form8283SectionAThresholdDollars: { value: wholeDollars(500), authority: f8283Auth2025 },
  form8283SectionBAppraisalThresholdDollars: {
    value: wholeDollars(5_000),
    authority: f8283Auth2025,
  },
  noncashCharity50PctAgiCeilingBps: { value: rateBps(5_000), authority: f8283Auth2025 },
  noncashCharity30PctAgiCeilingBps: { value: rateBps(3_000), authority: f8283Auth2025 },
  noncashCharity20PctAgiCeilingBps: { value: rateBps(2_000), authority: f8283Auth2025 },
  form8801PriorYearAmt: {
    priorTaxYear: { value: 2024, authority: f8801Auth2025 },
    exemptionByStatus: {
      SINGLE: { value: wholeDollars(85_700), authority: f8801Auth2025 },
      HOH: { value: wholeDollars(85_700), authority: f8801Auth2025 },
      MFJ: { value: wholeDollars(133_300), authority: f8801Auth2025 },
      QSS: { value: wholeDollars(133_300), authority: f8801Auth2025 },
      MFS: { value: wholeDollars(66_650), authority: f8801Auth2025 },
    },
    phaseoutThresholdByStatus: {
      SINGLE: { value: wholeDollars(609_350), authority: f8801Auth2025 },
      HOH: { value: wholeDollars(609_350), authority: f8801Auth2025 },
      MFS: { value: wholeDollars(609_350), authority: f8801Auth2025 },
      MFJ: { value: wholeDollars(1_218_700), authority: f8801Auth2025 },
      QSS: { value: wholeDollars(1_218_700), authority: f8801Auth2025 },
    },
    phaseoutRateBps: { value: rateBps(2_500), authority: f8801Auth2025 },
    rate26Bps: { value: rateBps(2_600), authority: f8801Auth2025 },
    rate28Bps: { value: rateBps(2_800), authority: f8801Auth2025 },
    rate28ThresholdByStatus: {
      SINGLE: { value: wholeDollars(232_600), authority: f8801Auth2025 },
      HOH: { value: wholeDollars(232_600), authority: f8801Auth2025 },
      MFJ: { value: wholeDollars(232_600), authority: f8801Auth2025 },
      QSS: { value: wholeDollars(232_600), authority: f8801Auth2025 },
      MFS: { value: wholeDollars(116_300), authority: f8801Auth2025 },
    },
  },
  trumpAccount4547: {
    enabled: { value: false, authority: f4547Auth2025 },
    annualContributionLimitDollars: { value: wholeDollars(0), authority: f4547Auth2025 },
    employerSec128ExclusionLimitDollars: { value: wholeDollars(0), authority: f4547Auth2025 },
    pilotContributionDollars: { value: wholeDollars(0), authority: f4547Auth2025 },
  },
};
