import type {
  ComputedForm8880OwnerTier4,
  ComputedForm8880Tier4,
  OwnerRole,
  RoundingMode,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  getRuleset,
  maxDollars,
  minDollars,
  multiplyDollarsByRateBpsToDollars,
  subDollars,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';

const ELECTIVE_DEFERRAL_BOX12_CODES: ReadonlySet<string> = new Set([
  'D',
  'E',
  'F',
  'G',
  'H',
  'S',
  'AA',
  'BB',
  'EE',
]);

/** Input parameters for `computeForm8880Tier4`. */
export interface Form8880Tier4Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly agiDollars: WholeDollars;
  readonly form2555ExcludedDollars: WholeDollars;
  readonly taxLimitBeforeSaversDollars: WholeDollars;
  readonly record?: AuditTraceRecorder;
}

/**
 * Computes Form 8880 Saver's Credit (IRC § 25B -> Schedule 3 Line 4).
 * Nonrefundable credit running after Form 1116 FTC and before Schedule 8812 CTC/ODC.
 */
export function computeForm8880Tier4(params: Form8880Tier4Params): ComputedForm8880Tier4 {
  const { input, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const saversRules = ruleset.saversCredit8880;
  const saversInput = input.credits?.saversCredit8880;
  const { header } = input;
  const isMfj = header.filingStatus === 'MFJ';

  const magiDollars = maxDollars(
    ZERO_DOLLARS,
    addDollars(params.agiDollars, params.form2555ExcludedDollars)
  );
  const thresholds = saversRules.agiThresholdsByStatus[header.filingStatus].value;

  const creditRateBps =
    magiDollars <= thresholds.rate50MaxDollars
      ? saversRules.rate50Bps.value
      : magiDollars <= thresholds.rate20MaxDollars
        ? saversRules.rate20Bps.value
        : magiDollars <= thresholds.rate10MaxDollars
          ? saversRules.rate10Bps.value
          : 0;

  const ownerRoles: readonly OwnerRole[] = isMfj ? ['TAXPAYER', 'SPOUSE'] : ['TAXPAYER'];
  const maxPerPerson = saversRules.maxEligibleContributionPerPersonDollars.value;
  const owners: ComputedForm8880OwnerTier4[] = [];
  let totalEligibleContributionsDollars = ZERO_DOLLARS;
  let hasAnyContributionInput = false;

  for (const owner of ownerRoles) {
    const isSpouse = owner === 'SPOUSE';
    const ageBand = isSpouse ? header.spouseAgeBand : header.taxpayerAgeBand;
    const age18Override = isSpouse
      ? saversInput?.spouseAge18OrOlderInd
      : saversInput?.taxpayerAge18OrOlderInd;
    const isAge18OrOlder =
      ageBand === 'under_19' ? age18Override === true : age18Override !== false;
    const isDependent = isSpouse
      ? header.spouseCanBeClaimedAsDependent
      : header.canBeClaimedAsDependent;
    const isFullTimeStudent = isSpouse
      ? header.spouseIsFullTimeStudent
      : header.isFullTimeStudent;

    const disqualificationReason: ComputedForm8880OwnerTier4['disqualificationReason'] =
      !isAge18OrOlder
        ? 'UNDER_18'
        : isDependent
          ? 'DEPENDENT'
          : isFullTimeStudent
            ? 'FULL_TIME_STUDENT'
            : 'NONE';
    const eligible = disqualificationReason === 'NONE';

    const overrideDeferralsCents = isSpouse
      ? saversInput?.spouseElectiveDeferralsOverrideCents
      : saversInput?.taxpayerElectiveDeferralsOverrideCents;
    let deferralsCents = ZERO_CENTS;
    if (overrideDeferralsCents !== undefined) {
      deferralsCents = overrideDeferralsCents;
    } else {
      for (const w2 of input.income.w2) {
        if (w2.owner === owner) {
          for (const b12 of w2.box12) {
            if (ELECTIVE_DEFERRAL_BOX12_CODES.has(b12.code.toUpperCase())) {
              deferralsCents = addCents(deferralsCents, b12.amountCents);
            }
          }
        }
      }
    }
    const electiveDeferralsDollars = aggregateCentsForLine([deferralsCents], roundingMode).outputDollars;

    const tradIraCents =
      input.adjustments?.traditionalIra.find((e) => e.owner === owner)?.contributionCents ??
      ZERO_CENTS;
    const f8606Cents =
      input.form8606?.find((e) => e.owner === owner)?.nondeductibleContributionsCents ?? ZERO_CENTS;
    const rothAndAbleCents = isSpouse
      ? (saversInput?.spouseRothIraAndAbleContributionsCents ?? ZERO_CENTS)
      : (saversInput?.taxpayerRothIraAndAbleContributionsCents ?? ZERO_CENTS);
    const iraAndAbleContributionsDollars = aggregateCentsForLine(
      [tradIraCents, f8606Cents, rothAndAbleCents],
      roundingMode
    ).outputDollars;

    const testingDistCents = isSpouse
      ? (saversInput?.spouseTestingPeriodDistributionsCents ?? ZERO_CENTS)
      : (saversInput?.taxpayerTestingPeriodDistributionsCents ?? ZERO_CENTS);
    const testingPeriodDistributionsDollars = aggregateCentsForLine(
      [testingDistCents],
      roundingMode
    ).outputDollars;

    const grossContribDollars = addDollars(electiveDeferralsDollars, iraAndAbleContributionsDollars);
    if (grossContribDollars > 0) {
      hasAnyContributionInput = true;
    }

    const netEligibleContributionsDollars = eligible
      ? minDollars(
          maxPerPerson,
          maxDollars(ZERO_DOLLARS, subDollars(grossContribDollars, testingPeriodDistributionsDollars))
        )
      : ZERO_DOLLARS;

    totalEligibleContributionsDollars = addDollars(
      totalEligibleContributionsDollars,
      netEligibleContributionsDollars
    );
    owners.push(
      Object.freeze({
        owner,
        eligible,
        disqualificationReason,
        electiveDeferralsDollars,
        iraAndAbleContributionsDollars,
        testingPeriodDistributionsDollars,
        netEligibleContributionsDollars,
      })
    );
  }

  const taxLimitBeforeSaversDollars = maxDollars(ZERO_DOLLARS, params.taxLimitBeforeSaversDollars);
  const tentativeCreditDollars =
    creditRateBps > 0 && totalEligibleContributionsDollars > 0
      ? multiplyDollarsByRateBpsToDollars(
          totalEligibleContributionsDollars,
          creditRateBps as Parameters<typeof multiplyDollarsByRateBpsToDollars>[1]
        )
      : ZERO_DOLLARS;
  const allowableCreditLine12Dollars = minDollars(
    tentativeCreditDollars,
    taxLimitBeforeSaversDollars
  );

  // Activate when explicitly provided or when eligible contributions meet the AGI ceiling.
  const isAttached =
    saversInput !== undefined
      ? allowableCreditLine12Dollars > 0
      : hasAnyContributionInput && creditRateBps > 0 && allowableCreditLine12Dollars > 0;

  if (record !== undefined && isAttached) {
    record(
      createDollarLineTrace({
        lineId: 'f8880.line12',
        outputDollars: allowableCreditLine12Dollars,
        inputs: ['f1040.line11', 'f1040.line18', 'sch3.line1'],
        formulaId: 'irc_25b_savers_credit',
        authorityRef: withAuthorityLine(
          saversRules.maxEligibleContributionPerPersonDollars.authority,
          'Form 8880 Line 12 / Schedule 3 Line 4'
        ),
      })
    );
  }

  return Object.freeze({
    isAttached,
    magiDollars,
    creditRateBps,
    owners: Object.freeze(owners),
    totalEligibleContributionsDollars,
    tentativeCreditDollars,
    taxLimitBeforeSaversDollars,
    allowableCreditLine12Dollars,
  });
}
