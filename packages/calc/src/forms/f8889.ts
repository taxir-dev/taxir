import type {
  AgeBand,
  Cents,
  ComputedForm8889Tier1,
  OwnerRole,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  OWNER_ROLES,
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  dollarsToCents,
  isAgeBandAtLeast55,
  isAgeBandAtLeast65,
  maxDollars,
  minDollars,
  multiplyDollarsByRateBpsToDollars,
  multiplyDollarsByRationalToDollars,
  roundCentsToDollars,
  subDollars,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';

function isAge55OrOlder(ageBand: AgeBand | undefined): boolean {
  return isAgeBandAtLeast55(ageBand);
}

function getW2Box12WByOwner(input: TaxIRReturnInput): Record<OwnerRole, Cents> {
  const byOwner: Record<OwnerRole, Cents> = {
    TAXPAYER: ZERO_CENTS,
    SPOUSE: ZERO_CENTS,
  };
  for (const w2 of input.income.w2) {
    for (const entry of w2.box12) {
      if (entry.code === 'W') {
        byOwner[w2.owner] = addCents(byOwner[w2.owner], entry.amountCents);
      }
    }
  }
  return byOwner;
}

/**
 * Computes Tier 1 Form 8889 Health Savings Account (HSA) annual limits, employer
 * W-2 Box 12 code `W` contributions, direct deductible contributions, excess
 * contributions, taxable non-qualified distributions, and Line 17b 20% additional tax.
 */
export function computeForm8889Tier1(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  record?: AuditTraceRecorder
): ComputedForm8889Tier1 {
  const hsaRules = ruleset.hsa;
  const hsaAuth = hsaRules.selfLimitDollars.authority;
  const hsaRecords = input.adjustments?.hsa ?? [];
  const w2Box12WRemaining = getW2Box12WByOwner(input);
  const totalW2Box12WCents = addCents(w2Box12WRemaining.TAXPAYER, w2Box12WRemaining.SPOUSE);

  if (hsaRecords.length === 0 && totalW2Box12WCents === 0) {
    return Object.freeze({
      isAttached: false,
      totalAnnualLimitDollars: ZERO_DOLLARS,
      employerBox12WContributionsDollars: ZERO_DOLLARS,
      directContributionsDollars: ZERO_DOLLARS,
      deductibleHsaContributionDollars: ZERO_DOLLARS,
      excessContributionDollars: ZERO_DOLLARS,
      taxableDistributionsDollars: ZERO_DOLLARS,
      additionalTaxLine17bDollars: ZERO_DOLLARS,
    });
  }

  if (hsaRecords.length === 0 && totalW2Box12WCents > 0) {
    const employerDollars = roundCentsToDollars(totalW2Box12WCents);
    return Object.freeze({
      isAttached: true,
      totalAnnualLimitDollars: ZERO_DOLLARS,
      employerBox12WContributionsDollars: employerDollars,
      directContributionsDollars: ZERO_DOLLARS,
      deductibleHsaContributionDollars: ZERO_DOLLARS,
      excessContributionDollars: employerDollars,
      taxableDistributionsDollars: ZERO_DOLLARS,
      additionalTaxLine17bDollars: ZERO_DOLLARS,
    });
  }

  interface EvaluatedRecord {
    readonly owner: OwnerRole;
    readonly coverageType: 'SELF' | 'FAMILY';
    readonly baseProratedDollars: WholeDollars;
    readonly catchUpProratedDollars: WholeDollars;
    readonly employerDollars: WholeDollars;
    readonly directDollars: WholeDollars;
    readonly taxableDistributionsDollars: WholeDollars;
    readonly additionalTaxLine17bDollars: WholeDollars;
  }

  const evaluated: EvaluatedRecord[] = [];
  for (const rec of hsaRecords) {
    const ownerAgeBand =
      rec.owner === 'SPOUSE' ? input.header.spouseAgeBand : input.header.taxpayerAgeBand;
    const eligibleAge55Plus = isAge55OrOlder(ownerAgeBand);

    const acaDisqualified =
      rec.acaBronzeOrCatastrophicHdhpInd && !hsaRules.acaBronzeCatastrophicEligible.value;
    const dpcCapDollars =
      rec.coverageType === 'FAMILY'
        ? hsaRules.dpcFamilyMonthlyCapDollars.value
        : hsaRules.dpcSelfMonthlyCapDollars.value;
    const dpcDisqualified =
      rec.dpcArrangementMonthlyFeeCents > 0 &&
      rec.dpcArrangementMonthlyFeeCents > dollarsToCents(dpcCapDollars);

    const effectiveMonths =
      acaDisqualified || dpcDisqualified
        ? 0
        : rec.lastMonthRuleTestingPeriodAppliedInd
          ? 12
          : rec.monthsEligible;

    const baseCapDollars =
      rec.coverageType === 'FAMILY'
        ? hsaRules.familyLimitDollars.value
        : hsaRules.selfLimitDollars.value;

    const baseProratedDollars = multiplyDollarsByRationalToDollars(
      baseCapDollars,
      BigInt(effectiveMonths),
      12n
    );
    const catchUpProratedDollars = eligibleAge55Plus
      ? multiplyDollarsByRationalToDollars(
          hsaRules.catchUpAge55Dollars.value,
          BigInt(effectiveMonths),
          12n
        )
      : ZERO_DOLLARS;

    let employerCents: Cents;
    if (rec.employerContributionsOverrideCents !== undefined) {
      employerCents = rec.employerContributionsOverrideCents;
      w2Box12WRemaining[rec.owner] = ZERO_CENTS;
    } else {
      employerCents = w2Box12WRemaining[rec.owner];
      w2Box12WRemaining[rec.owner] = ZERO_CENTS;
    }

    const employerDollars = roundCentsToDollars(employerCents);
    const directDollars = roundCentsToDollars(rec.directContributionsCents);
    const taxableDistributionsDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(
        roundCentsToDollars(rec.distributionsCents),
        roundCentsToDollars(rec.qualifiedMedicalExpensesCents)
      )
    );
    // IRC § 223(f)(4)(B)–(C): 20% additional tax waived for age 65+, death, or disability.
    const isExemptFrom20PctTax =
      isAgeBandAtLeast65(ownerAgeBand) || rec.exceptionTo20PctAdditionalTaxInd === true;
    const additionalTaxLine17bDollars =
      isExemptFrom20PctTax || taxableDistributionsDollars <= 0
        ? ZERO_DOLLARS
        : multiplyDollarsByRateBpsToDollars(
            taxableDistributionsDollars,
            hsaRules.nonQualifiedDistributionPenaltyRateBps.value
          );

    evaluated.push({
      owner: rec.owner,
      coverageType: rec.coverageType,
      baseProratedDollars,
      catchUpProratedDollars,
      employerDollars,
      directDollars,
      taxableDistributionsDollars,
      additionalTaxLine17bDollars,
    });
  }

  // On MFJ with two eligible FAMILY records, IRC § 223(b)(5) caps combined base limit at familyLimitDollars.
  const eligibleFamilyRecords = evaluated.filter(
    (e) => e.coverageType === 'FAMILY' && e.baseProratedDollars > 0
  );
  const rawBaseSum = addDollars(...evaluated.map((e) => e.baseProratedDollars));
  const combinedBaseLimitDollars =
    eligibleFamilyRecords.length > 1
      ? minDollars(rawBaseSum, hsaRules.familyLimitDollars.value)
      : rawBaseSum;
  const totalCatchUpDollars = addDollars(...evaluated.map((e) => e.catchUpProratedDollars));
  const totalAnnualLimitDollars = addDollars(combinedBaseLimitDollars, totalCatchUpDollars);

  let extraBox12WDollars = ZERO_DOLLARS;
  for (const owner of OWNER_ROLES) {
    if (w2Box12WRemaining[owner] > 0) {
      extraBox12WDollars = addDollars(
        extraBox12WDollars,
        roundCentsToDollars(w2Box12WRemaining[owner])
      );
    }
  }

  const employerBox12WContributionsDollars = addDollars(
    ...evaluated.map((e) => e.employerDollars),
    extraBox12WDollars
  );
  const directContributionsDollars = addDollars(...evaluated.map((e) => e.directDollars));
  const taxableDistributionsDollars = addDollars(
    ...evaluated.map((e) => e.taxableDistributionsDollars)
  );
  const additionalTaxLine17bDollars = addDollars(
    ...evaluated.map((e) => e.additionalTaxLine17bDollars)
  );

  const remainingRoomAfterEmployer = maxDollars(
    ZERO_DOLLARS,
    subDollars(totalAnnualLimitDollars, employerBox12WContributionsDollars)
  );
  const deductibleHsaContributionDollars = minDollars(
    directContributionsDollars,
    remainingRoomAfterEmployer
  );
  const totalContributionsDollars = addDollars(
    employerBox12WContributionsDollars,
    directContributionsDollars
  );
  const excessContributionDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(totalContributionsDollars, totalAnnualLimitDollars)
  );

  if (record !== undefined) {
    record(
      createDollarLineTrace({
        lineId: 'f8889.line3.limit',
        outputDollars: totalAnnualLimitDollars,
        inputs: ['adjustments.hsa[*].coverageType', 'adjustments.hsa[*].monthsEligible', 'header.taxpayerAgeBand'],
        formulaId: 'form_8889_prorated_limit_plus_catchup',
        authorityRef: withAuthorityLine(hsaAuth, 'Form 8889 Lines 3 & 7'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f8889.line9.employerBox12W',
        outputDollars: employerBox12WContributionsDollars,
        inputs: ['income.w2[*].box12[W]', 'adjustments.hsa[*].employerContributionsOverrideCents'],
        formulaId: 'form_8889_employer_box12_w',
        authorityRef: withAuthorityLine(hsaAuth, 'Form 8889 Line 9'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f8889.line13.deductible',
        outputDollars: deductibleHsaContributionDollars,
        inputs: ['f8889.line3.limit', 'f8889.line9.employerBox12W', 'adjustments.hsa[*].directContributionsCents'],
        formulaId: 'form_8889_deductible_contribution',
        authorityRef: withAuthorityLine(hsaAuth, 'Form 8889 Line 13 / Schedule 1 Line 13'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f8889.excessContribution',
        outputDollars: excessContributionDollars,
        inputs: ['f8889.line3.limit', 'f8889.line9.employerBox12W', 'adjustments.hsa[*].directContributionsCents'],
        formulaId: 'form_8889_excess_contribution',
        authorityRef: withAuthorityLine(hsaAuth, 'Form 8889 Excess / Form 5329 Part VII'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f8889.line16.taxableDistributions',
        outputDollars: taxableDistributionsDollars,
        inputs: ['adjustments.hsa[*].distributionsCents', 'adjustments.hsa[*].qualifiedMedicalExpensesCents'],
        formulaId: 'form_8889_taxable_distributions',
        authorityRef: withAuthorityLine(hsaAuth, 'Form 8889 Line 16 / Schedule 1 Line 8f'),
      })
    );
    if (additionalTaxLine17bDollars > 0) {
      record(
        createDollarLineTrace({
          lineId: 'f8889.line17b.additionalTax',
          outputDollars: additionalTaxLine17bDollars,
          inputs: [
            'f8889.line16.taxableDistributions',
            'header.taxpayerAgeBand',
            'adjustments.hsa[*].exceptionTo20PctAdditionalTaxInd',
          ],
          formulaId: 'form_8889_line17b_20pct_additional_tax',
          authorityRef: hsaRules.nonQualifiedDistributionPenaltyRateBps.authority,
        })
      );
    }
  }

  return Object.freeze({
    isAttached: true,
    totalAnnualLimitDollars,
    employerBox12WContributionsDollars,
    directContributionsDollars,
    deductibleHsaContributionDollars,
    excessContributionDollars,
    taxableDistributionsDollars,
    additionalTaxLine17bDollars,
  });
}
