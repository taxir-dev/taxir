import type {
  ComputedForm4547AccountTier7,
  ComputedForm4547Tier7,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_DOLLARS,
  addDollars,
  compareUtf16CodeUnits,
  getRuleset,
  maxDollars,
  minDollars,
  roundCentsToDollars,
  subDollars,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';

/**
 * Computes informational Form 4547 Trump Account elections (`P.L. 119-21 § 70204; IRC §§ 530A, 128, 6434`).
 * Strictly informational: NEVER alters Form 1040 Line 24, Line 33, Line 34, or Line 37.
 */
export function computeForm4547Tier7(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  record?: AuditTraceRecorder
): ComputedForm4547Tier7 {
  const rawAccounts = input.trumpAccounts4547 ?? [];
  const rules = ruleset.wave7Polish.trumpAccount4547;
  const enabledForTaxYear = rules.enabled.value;

  if (rawAccounts.length === 0) {
    return Object.freeze({
      isAttached: false,
      enabledForTaxYear,
      accounts: Object.freeze([]),
      eligiblePilotCount: 0,
      ineligiblePilotCount: 0,
      totalPilotContributionsDollars: ZERO_DOLLARS,
      totalExcessContributionsDollars: ZERO_DOLLARS,
      totalEmployerExcessOverCapDollars: ZERO_DOLLARS,
    });
  }

  const sorted = [...rawAccounts].sort((a, b) =>
    compareUtf16CodeUnits(a.trump_account_ref, b.trump_account_ref)
  );

  const annualLimitDollars = rules.annualContributionLimitDollars.value;
  const employerCapDollars = rules.employerSec128ExclusionLimitDollars.value;
  const pilotAmountDollars = rules.pilotContributionDollars.value;

  const accounts: ComputedForm4547AccountTier7[] = [];
  let eligiblePilotCount = 0;
  let ineligiblePilotCount = 0;
  let totalPilotContributionsDollars: WholeDollars = ZERO_DOLLARS;
  let totalExcessContributionsDollars: WholeDollars = ZERO_DOLLARS;
  let totalEmployerExcessOverCapDollars: WholeDollars = ZERO_DOLLARS;

  for (const acct of sorted) {
    const privateDollars = roundCentsToDollars(acct.annualPrivateContributionCents);
    const employerDollars = roundCentsToDollars(acct.employerSection128ContributionCents);
    const generalDollars = roundCentsToDollars(acct.qualifiedGeneralContributionCents);
    const nonExemptContributionsDollars = addDollars(privateDollars, employerDollars);

    if (!enabledForTaxYear) {
      if (acct.electsSection6434PilotContributionInd) {
        ineligiblePilotCount += 1;
      }
      accounts.push(
        Object.freeze({
          trump_account_ref: acct.trump_account_ref,
          owner: acct.owner,
          electsInitialAccountEstablishmentInd: acct.electsInitialAccountEstablishmentInd,
          pilotContributionEligibleInd: false,
          pilotContributionDollars: ZERO_DOLLARS,
          nonExemptContributionsDollars,
          allowableAnnualContributionDollars: ZERO_DOLLARS,
          excessContributionDollars: ZERO_DOLLARS,
          employerSec128ExcludedDollars: ZERO_DOLLARS,
          employerExcessOverCapDollars: ZERO_DOLLARS,
          qualifiedGeneralContributionExemptDollars: ZERO_DOLLARS,
        })
      );
      continue;
    }

    const pilotContributionEligibleInd =
      acct.electsSection6434PilotContributionInd &&
      acct.beneficiaryUnder18AtYearEndInd &&
      acct.hasValidWorkSsnInd &&
      acct.bornInPilotWindow2025To2028Ind &&
      acct.isUsCitizenInd &&
      !acct.priorSection6434ElectionMadeInd;

    if (acct.electsSection6434PilotContributionInd) {
      if (pilotContributionEligibleInd) {
        eligiblePilotCount += 1;
      } else {
        ineligiblePilotCount += 1;
      }
    }

    const pilotContributionDollars = pilotContributionEligibleInd ? pilotAmountDollars : ZERO_DOLLARS;
    const allowableAnnualContributionDollars = minDollars(
      nonExemptContributionsDollars,
      annualLimitDollars
    );
    const excessContributionDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(nonExemptContributionsDollars, annualLimitDollars)
    );
    const employerSec128ExcludedDollars = minDollars(employerDollars, employerCapDollars);
    const employerExcessOverCapDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(employerDollars, employerCapDollars)
    );

    totalPilotContributionsDollars = addDollars(
      totalPilotContributionsDollars,
      pilotContributionDollars
    );
    totalExcessContributionsDollars = addDollars(
      totalExcessContributionsDollars,
      excessContributionDollars
    );
    totalEmployerExcessOverCapDollars = addDollars(
      totalEmployerExcessOverCapDollars,
      employerExcessOverCapDollars
    );

    accounts.push(
      Object.freeze({
        trump_account_ref: acct.trump_account_ref,
        owner: acct.owner,
        electsInitialAccountEstablishmentInd: acct.electsInitialAccountEstablishmentInd,
        pilotContributionEligibleInd,
        pilotContributionDollars,
        nonExemptContributionsDollars,
        allowableAnnualContributionDollars,
        excessContributionDollars,
        employerSec128ExcludedDollars,
        employerExcessOverCapDollars,
        qualifiedGeneralContributionExemptDollars: generalDollars,
      })
    );
  }

  if (record !== undefined) {
    record(
      createDollarLineTrace({
        lineId: 'f4547.totalPilotContributions',
        outputDollars: totalPilotContributionsDollars,
        inputs: ['trumpAccounts4547[*]'],
        formulaId: enabledForTaxYear ? 'irc_6434_pilot_contribution' : 'irc_530a_not_effective_2025',
        authorityRef: withAuthorityLine(rules.enabled.authority, 'Form 4547 / IRC § 6434'),
      })
    );
  }

  return Object.freeze({
    isAttached: true,
    enabledForTaxYear,
    accounts: Object.freeze(accounts),
    eligiblePilotCount,
    ineligiblePilotCount,
    totalPilotContributionsDollars,
    totalExcessContributionsDollars,
    totalEmployerExcessOverCapDollars,
  });
}
