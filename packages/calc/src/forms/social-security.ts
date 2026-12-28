import type {
  ComputedSocialSecuritySummary,
  RoundingMode,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_DOLLARS,
  getRuleset,
  maxDollars,
  minDollars,
  roundRationalHalfUp,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import {
  createDollarLineTrace,
  createRoundedLineTrace,
  withAuthorityLine,
} from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';

/** Input parameters for `computeSocialSecurityTier4`. */
export interface SocialSecurityCalcParams {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly line1zTotalWagesDollars: WholeDollars;
  readonly line2aTaxExemptInterestDollars: WholeDollars;
  readonly line2bTaxableInterestDollars: WholeDollars;
  readonly line3bOrdinaryDividendsDollars: WholeDollars;
  readonly line4bTaxableIraDistributionsDollars: WholeDollars;
  readonly line5bTaxablePensionsAnnuitiesDollars: WholeDollars;
  readonly line7aCapitalGainDistributionsDollars: WholeDollars;
  readonly line8AdditionalIncomeDollars: WholeDollars;
  /** Positive Form 2555 Line 45 exclusion added back per IRC § 86(b)(2)(B) & Pub. 915. */
  readonly form2555Line45ExclusionDollars: WholeDollars;
  /** Schedule 1 adjustments excluding Form 2555 Line 24j foreign housing deduction. */
  readonly eligibleAdjustmentsExcludingHousingDollars: WholeDollars;
  readonly record?: AuditTraceRecorder;
}

/** Complete output from `computeSocialSecurityTier4`. */
export interface SocialSecurityCalcResult {
  readonly summary: ComputedSocialSecuritySummary;
  readonly line6aSocialSecurityBenefitsDollars: WholeDollars;
  readonly line6bTaxableSocialSecurityDollars: WholeDollars;
}

/**
 * Computes Form 1040 Lines 6a/6b using the IRS Form 1040 Social Security Benefits Worksheet
 * (IRC § 86) and Pub. 915 Worksheet 1 (Form 2555 FEIE add-back, Line 24j excluded).
 *
 * Uses exact BigInt rational `HALF_UP` arithmetic and runs in `pass1_income` after
 * Schedule E + Form 8582 (zero circularity: IRC § 469(i)(3)(F) excludes Line 6b from
 * Form 8582 PAL MAGI, while Line 3 of the SS worksheet includes final Schedule E Line 5).
 */
export function computeSocialSecurityTier4(
  params: SocialSecurityCalcParams
): SocialSecurityCalcResult {
  const { input, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const ssRules = ruleset.socialSecurity;
  const ssAuth = ssRules.baseAmountSingleOrHohOrQssOrMfsApartDollars.authority;

  const slips = input.income.ssa1099;
  if (slips.length === 0) {
    const emptySummary: ComputedSocialSecuritySummary = Object.freeze({
      hasBenefits: false,
      line6aNetBenefitsDollars: ZERO_DOLLARS,
      line6bTaxableBenefitsDollars: ZERO_DOLLARS,
      provisionalIncomeDollars: ZERO_DOLLARS,
      baseAmountDollars: ZERO_DOLLARS,
      additionalBaseAmountDollars: ZERO_DOLLARS,
      mfsLivedWithSpouseApplied: false,
      withholdingBox6Dollars: ZERO_DOLLARS,
    });
    return Object.freeze({
      summary: emptySummary,
      line6aSocialSecurityBenefitsDollars: ZERO_DOLLARS,
      line6bTaxableSocialSecurityDollars: ZERO_DOLLARS,
    });
  }

  const netBenefitsAgg = aggregateCentsForLine(
    slips.map((slip) => slip.box5NetBenefitsCents),
    roundingMode
  );
  const withholdingAgg = aggregateCentsForLine(
    slips.map((slip) => slip.box6FedTaxWithheldCents),
    roundingMode
  );
  const withholdingBox6Dollars = withholdingAgg.outputDollars;

  // Per IRS Pub. 915, sum all Box 5 net benefits (repayments may make Box 5 negative).
  // If total net benefits <= $0, Lines 6a and 6b are both $0.
  const line6a =
    netBenefitsAgg.outputDollars > 0 ? netBenefitsAgg.outputDollars : ZERO_DOLLARS;

  const filingStatus = input.header.filingStatus;
  const mfsLivedApartAllYear = Boolean(
    input.header.mfsLivedApartAllYearInd ?? input.passiveActivity?.mfsLivedApartAllYearInd
  );
  const mfsLivedWithSpouseApplied = filingStatus === 'MFS' && !mfsLivedApartAllYear;

  const baseAmountDollars = mfsLivedWithSpouseApplied
    ? ssRules.baseAmountMfsLivedTogetherDollars.value
    : filingStatus === 'MFJ'
      ? ssRules.baseAmountMfjDollars.value
      : ssRules.baseAmountSingleOrHohOrQssOrMfsApartDollars.value;

  const additionalBaseAmountDollars = mfsLivedWithSpouseApplied
    ? ZERO_DOLLARS
    : filingStatus === 'MFJ'
      ? ssRules.tier2GapMfjDollars.value
      : ssRules.tier2GapSingleOrHohOrQssOrMfsApartDollars.value;

  let provisionalIncomeDollars = ZERO_DOLLARS;
  let line6b = ZERO_DOLLARS;

  if (line6a > 0) {
    const tier1Rate = BigInt(ssRules.tier1RateBps.value);
    const tier2Rate = BigInt(ssRules.tier2RateBps.value);

    // Line 2: 50% of net Social Security benefits
    const line2HalfBenefits = wholeDollarsFromBigInt(
      roundRationalHalfUp(BigInt(line6a) * tier1Rate, 10_000n)
    );

    // Line 3: All other taxable income + Form 2555 Line 45 exclusion add-back
    const line3OtherIncomeBig =
      BigInt(params.line1zTotalWagesDollars) +
      BigInt(params.line2bTaxableInterestDollars) +
      BigInt(params.line3bOrdinaryDividendsDollars) +
      BigInt(params.line4bTaxableIraDistributionsDollars) +
      BigInt(params.line5bTaxablePensionsAnnuitiesDollars) +
      BigInt(params.line7aCapitalGainDistributionsDollars) +
      BigInt(params.line8AdditionalIncomeDollars) +
      BigInt(params.form2555Line45ExclusionDollars);

    // Line 4: Tax-exempt interest (Form 1040 Line 2a)
    // Line 5: Line 2 + Line 3 + Line 4
    const line5TotalBig =
      BigInt(line2HalfBenefits) + line3OtherIncomeBig + BigInt(params.line2aTaxExemptInterestDollars);

    // Line 6: Schedule 1 adjustments EXCLUDING Form 2555 Line 24j foreign housing deduction
    const line7Big = line5TotalBig - BigInt(params.eligibleAdjustmentsExcludingHousingDollars);
    provisionalIncomeDollars =
      line7Big > 0n ? wholeDollarsFromBigInt(line7Big) : ZERO_DOLLARS;

    if (provisionalIncomeDollars > 0) {
      // Line 17: 85% cap on taxable benefits
      const line17Cap = wholeDollarsFromBigInt(
        roundRationalHalfUp(BigInt(line6a) * tier2Rate, 10_000n)
      );

      if (mfsLivedWithSpouseApplied) {
        // MFS lived with spouse at any time in the year: base amount is $0 -> min(85% of L7, 85% of L1)
        const line15 = wholeDollarsFromBigInt(
          roundRationalHalfUp(BigInt(provisionalIncomeDollars) * tier2Rate, 10_000n)
        );
        line6b = minDollars(line15, line17Cap);
      } else {
        const line9 = maxDollars(ZERO_DOLLARS, subDollars(provisionalIncomeDollars, baseAmountDollars));
        if (line9 > 0) {
          const line11 = maxDollars(ZERO_DOLLARS, subDollars(line9, additionalBaseAmountDollars));
          const line12 = minDollars(line9, additionalBaseAmountDollars);
          const line13 = wholeDollarsFromBigInt(
            roundRationalHalfUp(BigInt(line12) * tier1Rate, 10_000n)
          );
          const line14 = minDollars(line2HalfBenefits, line13);
          const line15 = wholeDollarsFromBigInt(
            roundRationalHalfUp(BigInt(line11) * tier2Rate, 10_000n)
          );
          const line16 = wholeDollarsFromBigInt(BigInt(line14) + BigInt(line15));
          line6b = minDollars(line16, line17Cap);
        }
      }
    }
  }

  if (record !== undefined) {
    record(
      createRoundedLineTrace({
        lineId: 'f1040.line6a',
        rawValueCents: netBenefitsAgg.rawValueCents,
        outputDollars: line6a,
        inputs: ['income.ssa1099[*].box5NetBenefitsCents'],
        formulaId: `aggregate_non_negative(${roundingMode})`,
        authorityRef: withAuthorityLine(ssAuth, 'Form 1040 Line 6a'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f1040.line6b.provisionalIncome',
        outputDollars: provisionalIncomeDollars,
        inputs: [
          'f1040.line6a',
          'f1040.line1z',
          'f1040.line2a',
          'f1040.line2b',
          'f1040.line3b',
          'f1040.line4b',
          'f1040.line5b',
          'f1040.line7a',
          'f1040.line8',
        ],
        formulaId: 'irc_sec86_provisional_income',
        authorityRef: withAuthorityLine(ssAuth, 'Social Security Benefits Worksheet Line 7'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f1040.line6b',
        outputDollars: line6b,
        inputs: ['f1040.line6a', 'f1040.line6b.provisionalIncome'],
        formulaId: mfsLivedWithSpouseApplied
          ? 'irc_sec86_mfs_lived_together_85pct'
          : 'irc_sec86_two_tier_50_85',
        authorityRef: withAuthorityLine(ssAuth, 'Form 1040 Line 6b'),
      })
    );
  }

  const summary: ComputedSocialSecuritySummary = Object.freeze({
    hasBenefits: true,
    line6aNetBenefitsDollars: line6a,
    line6bTaxableBenefitsDollars: line6b,
    provisionalIncomeDollars,
    baseAmountDollars,
    additionalBaseAmountDollars,
    mfsLivedWithSpouseApplied,
    withholdingBox6Dollars,
  });

  return Object.freeze({
    summary,
    line6aSocialSecurityBenefitsDollars: line6a,
    line6bTaxableSocialSecurityDollars: line6b,
  });
}
