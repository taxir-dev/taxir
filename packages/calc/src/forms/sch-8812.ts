import type {
  ComputedSchedule8812Tier1,
  DependentRelationshipCd,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_DOLLARS,
  addDollars,
  compareUtf16CodeUnits,
  maxDollars,
  minDollars,
  multiplyDollarsByRateBpsToDollars,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';

const QUALIFYING_CHILD_RELATIONSHIPS: ReadonlySet<DependentRelationshipCd> = new Set([
  'CHILD',
  'STEPCHILD',
  'FOSTER_CHILD',
  'SIBLING',
  'GRANDCHILD',
]);

/**
 * Computes Tier 1 Schedule 8812 Child Tax Credit (`$2,200`), Additional Child Tax Credit
 * (`$1,700` max per child, `15%` of earned income over `$2,500`), and Credit for Other
 * Dependents (`$500`), enforcing:
 * - `$50` per `$1,000` (or fraction thereof) MAGI/AGI phaseout above `$200k` (`$400k` MFJ)
 * - OBBBA work-eligible SSN requirement for BOTH qualifying child AND taxpayer/spouse
 *   (at least one spouse on MFJ), with ODC fallback when U.S.-citizen/resident child lacks work SSN
 * - `Form 2555` refundable ACTC bar
 * - Credit Limit Worksheet A nonrefundable vs. refundable split after Form 1116 FTC.
 */
export function computeSchedule8812Tier1(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  agiDollars: WholeDollars,
  earnedIncomeDollars: WholeDollars,
  regularTaxAfterFtcDollars: WholeDollars,
  claimsForm2555?: boolean,
  record?: AuditTraceRecorder
): ComputedSchedule8812Tier1 {
  const { header, dependents } = input;
  const ctcRules = ruleset.childTaxCredit;
  const ctcAuth = ctcRules.ctcPerChildDollars.authority;

  if (dependents.length === 0) {
    return Object.freeze({
      isAttached: false,
      qualifyingChildrenUnder17Count: 0,
      otherDependentsCount: 0,
      initialCreditDollars: ZERO_DOLLARS,
      phaseoutReductionDollars: ZERO_DOLLARS,
      creditAfterPhaseoutDollars: ZERO_DOLLARS,
      nonrefundableCreditLine19Dollars: ZERO_DOLLARS,
      additionalChildTaxCreditLine28Dollars: ZERO_DOLLARS,
    });
  }

  const taxpayerSsnEligibleForCtc =
    header.filingStatus === 'MFJ'
      ? header.taxpayerHasValidWorkSsnInd || header.spouseHasValidWorkSsnInd
      : header.taxpayerHasValidWorkSsnInd;

  const sortedDependents = [...dependents].sort((a, b) =>
    compareUtf16CodeUnits(a.dep_ref, b.dep_ref)
  );

  let qualifyingChildrenUnder17Count = 0;
  let otherDependentsCount = 0;

  for (const dep of sortedDependents) {
    if (!dep.usCitizenOrResidentInd) {
      continue;
    }

    const isQualifyingChild =
      QUALIFYING_CHILD_RELATIONSHIPS.has(dep.relationshipCd) &&
      dep.ageTierTaxYearEnd === 'under_17' &&
      dep.monthsLivedInHome > 6 &&
      !dep.providedOwnHalfSupportInd;

    if (isQualifyingChild && dep.hasValidWorkSsnInd && taxpayerSsnEligibleForCtc) {
      qualifyingChildrenUnder17Count += 1;
    } else {
      otherDependentsCount += 1;
    }
  }

  if (qualifyingChildrenUnder17Count === 0 && otherDependentsCount === 0) {
    return Object.freeze({
      isAttached: false,
      qualifyingChildrenUnder17Count: 0,
      otherDependentsCount: 0,
      initialCreditDollars: ZERO_DOLLARS,
      phaseoutReductionDollars: ZERO_DOLLARS,
      creditAfterPhaseoutDollars: ZERO_DOLLARS,
      nonrefundableCreditLine19Dollars: ZERO_DOLLARS,
      additionalChildTaxCreditLine28Dollars: ZERO_DOLLARS,
    });
  }

  const ctcGross = wholeDollarsFromBigInt(
    BigInt(qualifyingChildrenUnder17Count) * BigInt(ctcRules.ctcPerChildDollars.value)
  );
  const odcGross = wholeDollarsFromBigInt(
    BigInt(otherDependentsCount) * BigInt(ctcRules.odcPerDependentDollars.value)
  );
  const initialCreditDollars = addDollars(ctcGross, odcGross);

  const phaseoutThreshold = ctcRules.phaseoutThresholdByStatus[header.filingStatus].value;
  const excessAgi = maxDollars(ZERO_DOLLARS, subDollars(agiDollars, phaseoutThreshold));
  const thousandsSteps = excessAgi > 0 ? (BigInt(excessAgi) + 999n) / 1000n : 0n;
  const rawPhaseoutDollars = wholeDollarsFromBigInt(
    thousandsSteps * BigInt(ctcRules.phaseoutPerThousandDollars.value)
  );
  const phaseoutReductionDollars = minDollars(initialCreditDollars, rawPhaseoutDollars);
  const creditAfterPhaseoutDollars = subDollars(initialCreditDollars, phaseoutReductionDollars);

  const taxCapacity = maxDollars(ZERO_DOLLARS, regularTaxAfterFtcDollars);
  const nonrefundableCreditLine19Dollars = minDollars(creditAfterPhaseoutDollars, taxCapacity);

  const isForm2555Barred =
    claimsForm2555 === true || input.scopeTriggers?.claimsForm2555Feie === true;

  let additionalChildTaxCreditLine28Dollars = ZERO_DOLLARS;
  if (!isForm2555Barred && qualifyingChildrenUnder17Count > 0) {
    const remainingCredit = subDollars(
      creditAfterPhaseoutDollars,
      nonrefundableCreditLine19Dollars
    );
    const maxActc = wholeDollarsFromBigInt(
      BigInt(qualifyingChildrenUnder17Count) * BigInt(ctcRules.actcMaxPerChildDollars.value)
    );
    const earnedOverThreshold = maxDollars(
      ZERO_DOLLARS,
      subDollars(earnedIncomeDollars, ctcRules.actcEarnedIncomeThresholdDollars.value)
    );
    const earnedIncomeAllowance = multiplyDollarsByRateBpsToDollars(
      earnedOverThreshold,
      ctcRules.actcEarnedIncomeRateBps.value
    );
    additionalChildTaxCreditLine28Dollars = minDollars(
      minDollars(remainingCredit, maxActc),
      earnedIncomeAllowance
    );
  }

  if (record !== undefined) {
    record(
      createDollarLineTrace({
        lineId: 'sch8812.line8.initialCredit',
        outputDollars: initialCreditDollars,
        inputs: ['dependents[*].ageTierTaxYearEnd', 'dependents[*].hasValidWorkSsnInd'],
        formulaId: 'sch_8812_initial_ctc_odc',
        authorityRef: withAuthorityLine(ctcAuth, 'Schedule 8812 Line 8'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'sch8812.line11.phaseoutReduction',
        outputDollars: phaseoutReductionDollars,
        inputs: ['f1040.line11', 'header.filingStatus'],
        formulaId: 'sch_8812_50_per_1000_ceil_phaseout',
        authorityRef: withAuthorityLine(ctcAuth, 'Schedule 8812 Line 11'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'sch8812.line14.nonrefundableLine19',
        outputDollars: nonrefundableCreditLine19Dollars,
        inputs: ['sch8812.line8.initialCredit', 'sch8812.line11.phaseoutReduction', 'f1040.taxAfterFtc'],
        formulaId: 'sch_8812_credit_limit_worksheet_a',
        authorityRef: withAuthorityLine(ctcAuth, 'Schedule 8812 Line 14 / Form 1040 Line 19'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'sch8812.line27.actcLine28',
        outputDollars: additionalChildTaxCreditLine28Dollars,
        inputs: [
          'sch8812.line14.nonrefundableLine19',
          'f1040.earnedIncome',
          'scopeTriggers.claimsForm2555Feie',
        ],
        formulaId: isForm2555Barred ? 'sch_8812_form2555_actc_bar' : 'sch_8812_actc_15pct_over_2500',
        authorityRef: withAuthorityLine(ctcAuth, 'Schedule 8812 Line 27 / Form 1040 Line 28'),
      })
    );
  }

  return Object.freeze({
    isAttached: true,
    qualifyingChildrenUnder17Count,
    otherDependentsCount,
    initialCreditDollars,
    phaseoutReductionDollars,
    creditAfterPhaseoutDollars,
    nonrefundableCreditLine19Dollars,
    additionalChildTaxCreditLine28Dollars,
  });
}
