import type {
  Cents,
  ComputedSchedule3Tier0,
  ExcessSsDiagnostic,
  OwnerRole,
  RoundingMode,
  TaxYearRuleset,
  W2,
} from '@taxir/core';
import {
  OWNER_ROLES,
  ZERO_CENTS,
  addCents,
  addDollars,
  maxCents,
  minCents,
  roundCentsToDollars,
  subCents,
} from '@taxir/core';
import { aggregateCentsForLine } from '../engine/rounding.js';

/** Full Schedule 3 Tier 0 computation output including per-owner Excess SS diagnostics. */
export interface Schedule3ComputationResult {
  readonly schedule3: ComputedSchedule3Tier0;
  readonly excessSsDiagnostics: Readonly<Partial<Record<OwnerRole, ExcessSsDiagnostic>>>;
  readonly line10RawValueCents: Cents;
  readonly line11RawValueCents: Cents;
}

interface EmployerSsAggregate {
  ssWagesCents: Cents;
  ssTaxWithheldCents: Cents;
}

/**
 * Computes Tier 0 Schedule 3 Part II payments:
 * - Line 10: Amount paid with request for extension to file
 * - Line 11: Excess Social Security tax withheld across `2+` distinct `employer_ref`s
 *   per `owner` (`TAXPAYER` / `SPOUSE`). Single-employer over-withholding is surfaced in
 *   `excessSsDiagnostics[owner].singleEmployerOverwithheldCents` and yields `$0` refundable.
 */
export function computeSchedule3Tier0(params: {
  readonly w2s: readonly W2[];
  readonly extensionPaymentCents: Cents;
  readonly ruleset: TaxYearRuleset;
  readonly roundingMode: RoundingMode;
}): Schedule3ComputationResult {
  const { w2s, extensionPaymentCents, ruleset, roundingMode } = params;
  const maxStatutoryWithholdingCents = ruleset.payroll.oasdiMaxEmployeeWithholdingCents.value;

  const diagnostics: Partial<Record<OwnerRole, ExcessSsDiagnostic>> = {};
  const refundableOwnerCents: Cents[] = [];

  for (const owner of OWNER_ROLES) {
    const ownerW2s = w2s.filter((slip) => slip.owner === owner);
    if (ownerW2s.length === 0) {
      continue;
    }

    const byEmployer = new Map<string, EmployerSsAggregate>();
    for (const slip of ownerW2s) {
      const slipSsWages = addCents(slip.box3SsWagesCents, slip.box7SsTipsCents);
      const existing = byEmployer.get(slip.employer_ref);
      if (existing === undefined) {
        byEmployer.set(slip.employer_ref, {
          ssWagesCents: slipSsWages,
          ssTaxWithheldCents: slip.box4SsTaxWithheldCents,
        });
      } else {
        existing.ssWagesCents = addCents(existing.ssWagesCents, slipSsWages);
        existing.ssTaxWithheldCents = addCents(
          existing.ssTaxWithheldCents,
          slip.box4SsTaxWithheldCents
        );
      }
    }

    let totalSsWagesCents = ZERO_CENTS;
    let totalSsTaxWithheldCents = ZERO_CENTS;
    let singleEmployerOverwithheldCents = ZERO_CENTS;
    let employerCappedWithheldSumCents = ZERO_CENTS;

    for (const agg of byEmployer.values()) {
      totalSsWagesCents = addCents(totalSsWagesCents, agg.ssWagesCents);
      totalSsTaxWithheldCents = addCents(totalSsTaxWithheldCents, agg.ssTaxWithheldCents);

      const empOver = maxCents(
        ZERO_CENTS,
        subCents(agg.ssTaxWithheldCents, maxStatutoryWithholdingCents)
      );
      singleEmployerOverwithheldCents = addCents(singleEmployerOverwithheldCents, empOver);
      employerCappedWithheldSumCents = addCents(
        employerCappedWithheldSumCents,
        minCents(agg.ssTaxWithheldCents, maxStatutoryWithholdingCents)
      );
    }

    const distinctEmployerCount = byEmployer.size;
    const excessWithheldCents = maxCents(
      ZERO_CENTS,
      subCents(totalSsTaxWithheldCents, maxStatutoryWithholdingCents)
    );

    // IRS Schedule 3 Line 11: only multi-employer excess is claimable on Form 1040;
    // single-employer over-withholding must be recovered directly from the employer.
    const refundableExcessCents =
      distinctEmployerCount >= 2
        ? maxCents(
            ZERO_CENTS,
            subCents(employerCappedWithheldSumCents, maxStatutoryWithholdingCents)
          )
        : ZERO_CENTS;
    const refundableExcessDollars = roundCentsToDollars(refundableExcessCents);

    diagnostics[owner] = Object.freeze({
      owner,
      distinctEmployerCount,
      totalSsWagesCents,
      totalSsTaxWithheldCents,
      maxStatutoryWithholdingCents,
      excessWithheldCents,
      refundableExcessDollars,
      singleEmployerOverwithheldCents,
    });

    if (refundableExcessCents > 0) {
      refundableOwnerCents.push(refundableExcessCents);
    }
  }

  const line10Rounded = aggregateCentsForLine([extensionPaymentCents], roundingMode);
  const line11Rounded = aggregateCentsForLine(refundableOwnerCents, roundingMode);
  const line15TotalOtherPaymentsDollars = addDollars(
    line10Rounded.outputDollars,
    line11Rounded.outputDollars
  );

  const schedule3: ComputedSchedule3Tier0 = Object.freeze({
    isAttached: line15TotalOtherPaymentsDollars > 0,
    line10ExtensionPaymentDollars: line10Rounded.outputDollars,
    line11ExcessSocialSecurityWithheldDollars: line11Rounded.outputDollars,
    line15TotalOtherPaymentsDollars,
  });

  return Object.freeze({
    schedule3,
    excessSsDiagnostics: Object.freeze(diagnostics),
    line10RawValueCents: line10Rounded.rawValueCents,
    line11RawValueCents: line11Rounded.rawValueCents,
  });
}
