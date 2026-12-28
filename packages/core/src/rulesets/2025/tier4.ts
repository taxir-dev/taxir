import { rateBps, wholeDollars } from '../../types/index.js';
import type { SocialSecurityRules } from '../types.js';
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
