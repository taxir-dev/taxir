import { rateBps, wholeDollars } from '../../types/index.js';
import type { Schedule1AParts2To4Rules, SocialSecurityRules } from '../types.js';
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
