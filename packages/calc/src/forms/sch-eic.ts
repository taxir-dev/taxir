import type {
  AgeBand,
  ComputedForm2555Tier3,
  ComputedScheduleEicTier4,
  EitcBucketScheduleParams,
  EitcQualifyingChildrenBucket,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_DOLLARS,
  addDollars,
  getRuleset,
  isAgeBandAtLeast25Under65,
  maxDollars,
  minDollars,
  roundRationalHalfUp,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';

const EIC_QUALIFYING_RELATIONSHIPS: ReadonlySet<string> = new Set([
  'CHILD',
  'STEPCHILD',
  'FOSTER_CHILD',
  'SIBLING',
  'GRANDCHILD',
]);

/**
 * Exact BigInt IRS EIC Table lookup (`IRC § 32(f)`) using `$50` bracket midpoints.
 * Matches the published IRS Pub. 596 / Form 1040 Instructions EIC Table to the exact dollar,
 * including the final truncated row `[low, completedPhaseout)`.
 */
export function lookupEicTableDollars(
  amountDollars: WholeDollars,
  bucketParams: EitcBucketScheduleParams,
  useMfjThresholds: boolean,
  stepDollars: WholeDollars = 50 as WholeDollars
): WholeDollars {
  const completedPhaseout = useMfjThresholds
    ? bucketParams.completedPhaseoutMfjDollars
    : bucketParams.completedPhaseoutSingleOrHohOrQssDollars;
  if (amountDollars <= 0 || amountDollars >= completedPhaseout) {
    return ZERO_DOLLARS;
  }

  const phaseoutStart = useMfjThresholds
    ? bucketParams.phaseoutStartMfjDollars
    : bucketParams.phaseoutStartSingleOrHohOrQssDollars;

  const stepBig = BigInt(stepDollars);
  const amtBig = BigInt(amountDollars);
  const completedBig = BigInt(completedPhaseout);
  const low = (amtBig / stepBig) * stepBig;
  const highCandidate = low + stepBig;
  const high = highCandidate < completedBig ? highCandidate : completedBig;
  // Twice the exact midpoint to stay in pure integers (denominator becomes 20_000n).
  const midTwice = low + high;

  const eiAmtTwice = BigInt(bucketParams.earnedIncomeAmountDollars) * 2n;
  const poStartTwice = BigInt(phaseoutStart) * 2n;
  const phaseInRate = BigInt(bucketParams.phaseInRateBps);
  const phaseOutRate = BigInt(bucketParams.phaseOutRateBps);
  const maxCredit = bucketParams.maxCreditDollars;

  if (midTwice < eiAmtTwice) {
    const raw = wholeDollarsFromBigInt(roundRationalHalfUp(midTwice * phaseInRate, 20_000n));
    return minDollars(raw, maxCredit);
  }
  if (midTwice <= poStartTwice) {
    return maxCredit;
  }
  const diffNum =
    BigInt(bucketParams.earnedIncomeAmountDollars) * phaseInRate * 2n -
    (midTwice - poStartTwice) * phaseOutRate;
  if (diffNum <= 0n) {
    return ZERO_DOLLARS;
  }
  const raw = wholeDollarsFromBigInt(roundRationalHalfUp(diffNum, 20_000n));
  return minDollars(maxDollars(ZERO_DOLLARS, raw), maxCredit);
}

function isOwnerChildlessAgeEligible(
  ageBand: AgeBand | undefined,
  atLeast25Override: boolean | undefined
): boolean {
  const fromBand = isAgeBandAtLeast25Under65(ageBand);
  if (fromBand !== undefined) {
    return fromBand;
  }
  // Legacy ambiguous `'24_to_54'` fails closed unless caller confirms age 25+.
  return ageBand === '24_to_54' && atLeast25Override === true;
}

/** Input parameters for `computeScheduleEicTier4`. */
export interface ScheduleEicTier4Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly earnedIncomeDollars: WholeDollars;
  readonly agiDollars: WholeDollars;
  readonly investmentIncomeDollars: WholeDollars;
  readonly form2555?: ComputedForm2555Tier3;
  readonly record?: AuditTraceRecorder;
}

/**
 * Computes Schedule EIC / Form 1040 Line 27 Earned Income Credit (IRC § 32).
 * Supports 0, 1, 2, and 3+ qualifying children, childless 25–64 checks,
 * IRC § 32(d) separated-spouse MFS relief, work-SSN checks, Form 2555 exclusion check,
 * and exact `$50` IRS EIC Table midpoint calculation.
 */
export function computeScheduleEicTier4(
  params: ScheduleEicTier4Params
): ComputedScheduleEicTier4 {
  const { input, earnedIncomeDollars, agiDollars, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const eitcRules = ruleset.eitcSchedule;
  const { header, scopeTriggers } = input;
  const opts = input.credits?.eitc;
  const eitcInvestmentIncomeDollars = maxDollars(ZERO_DOLLARS, params.investmentIncomeDollars);

  // Count EIC qualifying children with valid work SSNs.
  const qualifyingChildrenCount =
    input.dependents.length > 0
      ? input.dependents.filter(
          (dep) =>
            EIC_QUALIFYING_RELATIONSHIPS.has(dep.relationshipCd) &&
            (dep.ageTierTaxYearEnd !== 'other' || dep.permanentlyAndTotallyDisabledInd) &&
            dep.monthsLivedInHome > 6 &&
            dep.hasValidWorkSsnInd === true
        ).length
      : header.qualifyingChildrenCount;
  const qualifyingChildrenBucket: EitcQualifyingChildrenBucket =
    qualifyingChildrenCount >= 3 ? 3 : (qualifyingChildrenCount as 0 | 1 | 2);

  const mfsSeparatedSpouseApplied =
    header.filingStatus === 'MFS' &&
    opts?.mfsSeparatedSpouseQualifiesInd === true &&
    qualifyingChildrenCount >= 1;

  const baseResult = (
    disqualificationReason: NonNullable<ComputedScheduleEicTier4['disqualificationReason']>
  ): ComputedScheduleEicTier4 =>
    Object.freeze({
      isAttached: false,
      eligible: false,
      disqualificationReason,
      qualifyingChildrenCount,
      qualifyingChildrenBucket,
      earnedIncomeDollars,
      agiDollars,
      investmentIncomeDollars: eitcInvestmentIncomeDollars,
      mfsSeparatedSpouseApplied,
      creditBasedOnEarnedIncomeDollars: ZERO_DOLLARS,
      creditBasedOnAgiDollars: ZERO_DOLLARS,
      creditDollars: ZERO_DOLLARS,
    });

  if (opts?.electsNotToClaimInd === true) {
    return baseResult('OPTED_OUT');
  }
  if (
    scopeTriggers?.hasPriorEitcDisallowanceForm8862 === true ||
    scopeTriggers?.electsCombatPayForEitc === true
  ) {
    return baseResult('GATED_FORM_8862_OR_COMBAT_PAY');
  }
  if (
    params.form2555?.isAttached === true ||
    scopeTriggers?.claimsForm2555Feie === true ||
    (input.form2555?.length ?? 0) > 0
  ) {
    return baseResult('FORM_2555');
  }
  if (header.residencyStatus !== 'US_CITIZEN_OR_RESIDENT' || scopeTriggers?.isDualStatusYear === true) {
    return baseResult('NONRESIDENT');
  }
  if (
    !header.taxpayerHasValidWorkSsnInd ||
    (header.filingStatus === 'MFJ' && !header.spouseHasValidWorkSsnInd)
  ) {
    return baseResult('NO_VALID_SSN');
  }
  if (
    header.canBeClaimedAsDependent ||
    (header.filingStatus === 'MFJ' && header.spouseCanBeClaimedAsDependent)
  ) {
    return baseResult('DEPENDENT');
  }
  if (header.filingStatus === 'MFS' && !mfsSeparatedSpouseApplied) {
    return baseResult('MFS_INELIGIBLE');
  }
  if (eitcInvestmentIncomeDollars > eitcRules.investmentIncomeLimitDollars.value) {
    return baseResult('INVESTMENT_INCOME_OVER_LIMIT');
  }
  if (qualifyingChildrenBucket === 0) {
    const homeOk = opts?.usMainHomeMoreThanHalfYearInd !== false;
    const ageOk =
      header.filingStatus === 'MFJ'
        ? isOwnerChildlessAgeEligible(header.taxpayerAgeBand, opts?.taxpayerAtLeast25Ind) ||
          isOwnerChildlessAgeEligible(header.spouseAgeBand, opts?.spouseAtLeast25Ind)
        : isOwnerChildlessAgeEligible(header.taxpayerAgeBand, opts?.taxpayerAtLeast25Ind);
    if (!homeOk || !ageOk) {
      return baseResult('CHILDLESS_AGE_OR_HOME');
    }
  }
  if (earnedIncomeDollars <= 0) {
    return baseResult('NO_EARNED_INCOME');
  }

  const bucketParams = eitcRules.byQualifyingChildren[qualifyingChildrenBucket].value;
  const useMfjThresholds = header.filingStatus === 'MFJ';
  const completedPhaseout = useMfjThresholds
    ? bucketParams.completedPhaseoutMfjDollars
    : bucketParams.completedPhaseoutSingleOrHohOrQssDollars;
  const phaseoutStart = useMfjThresholds
    ? bucketParams.phaseoutStartMfjDollars
    : bucketParams.phaseoutStartSingleOrHohOrQssDollars;

  if (earnedIncomeDollars >= completedPhaseout || agiDollars >= completedPhaseout) {
    return baseResult('OVER_AGI_OR_EARNED_LIMIT');
  }

  const step = eitcRules.tableBracketStepDollars.value;
  const creditBasedOnEarnedIncomeDollars = lookupEicTableDollars(
    earnedIncomeDollars,
    bucketParams,
    useMfjThresholds,
    step
  );
  const creditBasedOnAgiDollars =
    agiDollars < phaseoutStart
      ? creditBasedOnEarnedIncomeDollars
      : lookupEicTableDollars(agiDollars, bucketParams, useMfjThresholds, step);
  const creditDollars = minDollars(creditBasedOnEarnedIncomeDollars, creditBasedOnAgiDollars);
  const isAttached = creditDollars > 0 && qualifyingChildrenCount > 0;

  if (record !== undefined && creditDollars > 0) {
    record(
      createDollarLineTrace({
        lineId: 'f1040.line27',
        outputDollars: creditDollars,
        inputs: ['f1040.line1z', 'f1040.line11', 'header.qualifyingChildrenCount'],
        formulaId: 'irc_32_eitc_50_table',
        authorityRef: withAuthorityLine(
          eitcRules.investmentIncomeLimitDollars.authority,
          'Form 1040 Line 27 / Schedule EIC'
        ),
      })
    );
  }

  return Object.freeze({
    isAttached,
    eligible: creditDollars > 0,
    disqualificationReason: creditDollars > 0 ? 'NONE' : 'OVER_AGI_OR_EARNED_LIMIT',
    qualifyingChildrenCount,
    qualifyingChildrenBucket,
    earnedIncomeDollars,
    agiDollars,
    investmentIncomeDollars: eitcInvestmentIncomeDollars,
    mfsSeparatedSpouseApplied,
    creditBasedOnEarnedIncomeDollars,
    creditBasedOnAgiDollars,
    creditDollars,
  });
}

/** Helper computing Pub. 596 Worksheet 1 EIC investment income from computed Form 1040 lines. */
export function computeEitcInvestmentIncomeDollars(params: {
  readonly line2aTaxExemptInterestDollars: WholeDollars;
  readonly line2bTaxableInterestDollars: WholeDollars;
  readonly line3bOrdinaryDividendsDollars: WholeDollars;
  readonly line7aCapitalGainOrLossDollars: WholeDollars;
  readonly netPassiveRentalAndRoyaltiesDollars: WholeDollars;
}): WholeDollars {
  return addDollars(
    params.line2aTaxExemptInterestDollars,
    params.line2bTaxableInterestDollars,
    params.line3bOrdinaryDividendsDollars,
    maxDollars(ZERO_DOLLARS, params.line7aCapitalGainOrLossDollars),
    maxDollars(ZERO_DOLLARS, params.netPassiveRentalAndRoyaltiesDollars)
  );
}
