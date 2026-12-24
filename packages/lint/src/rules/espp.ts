import { computeEsppTier1 } from '@taxir/calc';
import {
  getRuleset,
  type AuthorityRef,
  type ComputedEsppSummaryTier1,
  type FormId,
  type LintSeverity,
  type TaxIRReturnInput,
  type TaxYearRuleset,
} from '@taxir/core';

/** ESPP / Form 3922 lint codes emitted by `evaluateEsppLint`. */
export const ESPP_LINT_CODES = [
  'ERR_ESPP_INVALID_DATE_ORDER',
  'WARN_ESPP_DISCOUNT_EXCEEDS_15_PCT',
  'WARN_ESPP_W2_ORDINARY_INCOME_MISMATCH',
  'WARN_ESPP_MISSING_1099B_REPORTED_BASIS',
  'INFO_ESPP_SCHEDULE_1_LINE_8K_APPLIED',
] as const;

export type EsppLintCode = (typeof ESPP_LINT_CODES)[number];

/** Structured diagnostic emitted by `@taxir/lint` ESPP validation rules. */
export interface EsppLintFinding {
  readonly code: EsppLintCode;
  readonly severity: LintSeverity;
  readonly message: string;
  readonly pointers: readonly string[];
  readonly blockedFormIds?: readonly FormId[];
  readonly authorityRef: AuthorityRef;
}

const BPS_DEN = 10_000n;
const W2_ORDINARY_INCOME_TOLERANCE_CENTS = 100;

/**
 * Validates chronological order of Form 3922 dates for every ESPP disposition:
 * `dateOptionGranted <= dateOptionExercised <= transferDate <= dateSold`.
 */
export function checkEsppDateOrder(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): EsppLintFinding[] {
  const dispositions = input.income.esppDispositions ?? [];
  const findings: EsppLintFinding[] = [];
  const authorityRef = ruleset.espp.qualifyingGrantHoldingYears.authority;

  dispositions.forEach((disp, idx) => {
    const transferDate = disp.dateLegalTitleTransferred ?? disp.dateOptionExercised;
    const violations: string[] = [];
    const pointers: string[] = [];

    if (disp.dateOptionExercised < disp.dateOptionGranted) {
      violations.push(
        `dateOptionExercised (${disp.dateOptionExercised}) < dateOptionGranted (${disp.dateOptionGranted})`
      );
      pointers.push(
        `/income/esppDispositions/${idx}/dateOptionGranted`,
        `/income/esppDispositions/${idx}/dateOptionExercised`
      );
    }
    if (transferDate < disp.dateOptionExercised) {
      violations.push(
        `dateLegalTitleTransferred (${transferDate}) < dateOptionExercised (${disp.dateOptionExercised})`
      );
      pointers.push(
        `/income/esppDispositions/${idx}/dateOptionExercised`,
        `/income/esppDispositions/${idx}/dateLegalTitleTransferred`
      );
    }
    if (disp.dateSold < transferDate) {
      violations.push(`dateSold (${disp.dateSold}) < transferDate (${transferDate})`);
      pointers.push(
        ...(disp.dateLegalTitleTransferred !== undefined
          ? [`/income/esppDispositions/${idx}/dateLegalTitleTransferred`]
          : [`/income/esppDispositions/${idx}/dateOptionExercised`]),
        `/income/esppDispositions/${idx}/dateSold`
      );
    }

    if (violations.length > 0) {
      findings.push({
        code: 'ERR_ESPP_INVALID_DATE_ORDER',
        severity: 'ERROR',
        message: `ESPP disposition (${disp.espp_ref}) has invalid chronological date order: ${violations.join('; ')}.`,
        pointers: [...new Set(pointers)],
        authorityRef,
      });
    }
  });

  return findings;
}

/**
 * Warns (`WARN_ESPP_DISCOUNT_EXCEEDS_15_PCT`) when the Form 3922 exercise price (or
 * Box 8 grant-date option price) reflects a discount deeper than IRC § 423(b)(6)'s 15% cap
 * (allowing 1 cent rounding tolerance per share).
 */
export function checkEsppDiscountLimit(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): EsppLintFinding[] {
  const dispositions = input.income.esppDispositions ?? [];
  const findings: EsppLintFinding[] = [];
  const maxDiscountBps = BigInt(ruleset.espp.maxStatutoryDiscountBps.value);
  const minPriceFactorBps = BPS_DEN - maxDiscountBps;
  const authorityRef = ruleset.espp.maxStatutoryDiscountBps.authority;

  dispositions.forEach((disp, idx) => {
    const lowerFmvCents =
      disp.grantDateFmvPerShareCents < disp.exerciseDateFmvPerShareCents
        ? disp.grantDateFmvPerShareCents
        : disp.exerciseDateFmvPerShareCents;

    const exerciseTooLow =
      BigInt(disp.exercisePricePerShareCents) * BPS_DEN + BPS_DEN <
      BigInt(lowerFmvCents) * minPriceFactorBps;

    const box8TooLow =
      disp.box8GrantDateExercisePricePerShareCents !== undefined &&
      BigInt(disp.box8GrantDateExercisePricePerShareCents) * BPS_DEN + BPS_DEN <
        BigInt(disp.grantDateFmvPerShareCents) * minPriceFactorBps;

    if (exerciseTooLow || box8TooLow) {
      const pointers: string[] = [];
      if (exerciseTooLow) {
        pointers.push(
          `/income/esppDispositions/${idx}/exercisePricePerShareCents`,
          `/income/esppDispositions/${idx}/grantDateFmvPerShareCents`,
          `/income/esppDispositions/${idx}/exerciseDateFmvPerShareCents`
        );
      }
      if (box8TooLow) {
        pointers.push(
          `/income/esppDispositions/${idx}/box8GrantDateExercisePricePerShareCents`,
          `/income/esppDispositions/${idx}/grantDateFmvPerShareCents`
        );
      }

      findings.push({
        code: 'WARN_ESPP_DISCOUNT_EXCEEDS_15_PCT',
        severity: 'WARNING',
        message: `ESPP disposition (${disp.espp_ref}) implies a purchase discount exceeding the statutory 15% limit under IRC § 423(b)(6); verify Form 3922 Boxes 3–5 and Box 8 (or confirm whether this is a non-qualified ESPP).`,
        pointers: [...new Set(pointers)],
        authorityRef,
      });
    }
  });

  return findings;
}

/**
 * Warns (`WARN_ESPP_W2_ORDINARY_INCOME_MISMATCH`) when an ESPP disposition asserts that
 * ordinary income is already included in W-2 Box 1, yet either the reported W-2 ordinary
 * income differs from the computed § 423(c)/§ 421(b) amount by > $1.00 or matching W-2
 * Box 1 wages are smaller than the computed ordinary income.
 */
export function checkEsppW2Reconciliation(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  computedEspp?: ComputedEsppSummaryTier1
): EsppLintFinding[] {
  const dispositions = input.income.esppDispositions ?? [];
  if (dispositions.length === 0) {
    return [];
  }

  const espp = computedEspp ?? computeEsppTier1(input, ruleset).summary;
  const lotByRef = new Map(espp.dispositions.map((lot) => [lot.espp_ref, lot]));
  const findings: EsppLintFinding[] = [];
  const authorityRef = ruleset.espp.schedule1Line8kAuthority;

  dispositions.forEach((disp, idx) => {
    if (!disp.ordinaryIncomeIncludedInW2Box1Ind) {
      return;
    }
    const lot = lotByRef.get(disp.espp_ref);
    if (lot === undefined) {
      return;
    }

    if (
      disp.w2Box1ReportedOrdinaryIncomeCents !== undefined &&
      Math.abs(disp.w2Box1ReportedOrdinaryIncomeCents - lot.ordinaryIncomeCents) >
        W2_ORDINARY_INCOME_TOLERANCE_CENTS
    ) {
      findings.push({
        code: 'WARN_ESPP_W2_ORDINARY_INCOME_MISMATCH',
        severity: 'WARNING',
        message: `ESPP disposition (${disp.espp_ref}) reports w2Box1ReportedOrdinaryIncomeCents (${disp.w2Box1ReportedOrdinaryIncomeCents}) differing from computed IRC § 423 ordinary income (${lot.ordinaryIncomeCents}) by more than $1.00.`,
        pointers: [
          `/income/esppDispositions/${idx}/ordinaryIncomeIncludedInW2Box1Ind`,
          `/income/esppDispositions/${idx}/w2Box1ReportedOrdinaryIncomeCents`,
        ],
        authorityRef,
      });
      return;
    }

    if (lot.ordinaryIncomeCents > 0) {
      const matchingW2s = input.income.w2.filter(
        (w2) =>
          w2.owner === disp.owner &&
          (disp.employer_ref === undefined || w2.employer_ref === disp.employer_ref)
      );
      let totalMatchingWagesCents = 0n;
      for (const w2 of matchingW2s) {
        totalMatchingWagesCents += BigInt(w2.box1WagesCents);
      }

      if (totalMatchingWagesCents < BigInt(lot.ordinaryIncomeCents)) {
        findings.push({
          code: 'WARN_ESPP_W2_ORDINARY_INCOME_MISMATCH',
          severity: 'WARNING',
          message: `ESPP disposition (${disp.espp_ref}) marks ordinary income (${lot.ordinaryIncomeCents} cents) as included in W-2 Box 1, but matching W-2 Box 1 wages total only ${totalMatchingWagesCents.toString()} cents.`,
          pointers: [
            `/income/esppDispositions/${idx}/ordinaryIncomeIncludedInW2Box1Ind`,
            ...(disp.employer_ref !== undefined
              ? [`/income/esppDispositions/${idx}/employer_ref`]
              : []),
          ],
          authorityRef,
        });
      }
    }
  });

  return findings;
}

/**
 * Warns (`WARN_ESPP_MISSING_1099B_REPORTED_BASIS`) when a covered Form 1099-B ESPP sale
 * (`receivedForm1099BInd && basisReportedToIrsInd`) omits `reported1099BCostBasisCents`,
 * forcing TaxIR to assume the broker reported raw purchase cost.
 */
export function checkEsppMissing1099BReportedBasis(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): EsppLintFinding[] {
  const dispositions = input.income.esppDispositions ?? [];
  const findings: EsppLintFinding[] = [];
  const authorityRef = ruleset.espp.form8949CodeBAuthority;

  dispositions.forEach((disp, idx) => {
    if (
      disp.receivedForm1099BInd &&
      disp.basisReportedToIrsInd &&
      disp.reported1099BCostBasisCents === undefined
    ) {
      findings.push({
        code: 'WARN_ESPP_MISSING_1099B_REPORTED_BASIS',
        severity: 'WARNING',
        message: `ESPP disposition (${disp.espp_ref}) indicates a covered Form 1099-B (basis reported to IRS) but omits reported1099BCostBasisCents; defaulting Form 8949 Column (e) to raw purchase cost. Confirm Box 1e on Form 1099-B.`,
        pointers: [
          `/income/esppDispositions/${idx}/basisReportedToIrsInd`,
          `/income/esppDispositions/${idx}/reported1099BCostBasisCents`,
        ],
        authorityRef,
      });
    }
  });

  return findings;
}

/**
 * Emits an informational advisory (`INFO_ESPP_SCHEDULE_1_LINE_8K_APPLIED`) whenever
 * unreported ESPP ordinary income (not included in W-2 Box 1) is added to Schedule 1 Line 8k.
 */
export function checkEsppSchedule1Line8kAdvisory(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  computedEspp?: ComputedEsppSummaryTier1
): EsppLintFinding | null {
  const dispositions = input.income.esppDispositions ?? [];
  if (dispositions.length === 0) {
    return null;
  }

  const espp = computedEspp ?? computeEsppTier1(input, ruleset).summary;
  if (espp.schedule1Line8kStockOptionsDollars <= 0) {
    return null;
  }

  const indexByRef = new Map(dispositions.map((disp, idx) => [disp.espp_ref, idx]));
  const pointers: string[] = [];
  for (const lot of espp.dispositions) {
    if (lot.schedule1Line8kAdditionCents > 0) {
      const idx = indexByRef.get(lot.espp_ref);
      if (idx !== undefined) {
        pointers.push(`/income/esppDispositions/${idx}/ordinaryIncomeIncludedInW2Box1Ind`);
      }
    }
  }

  return {
    code: 'INFO_ESPP_SCHEDULE_1_LINE_8K_APPLIED',
    severity: 'INFO',
    message: `Added $${espp.schedule1Line8kStockOptionsDollars} of unreported ESPP ordinary income (not included in W-2 Box 1) to Schedule 1 Line 8k ("Stock options") and adjusted Form 8949 basis accordingly to prevent double taxation.`,
    pointers,
    authorityRef: ruleset.espp.schedule1Line8kAuthority,
  };
}

/**
 * Evaluates all ESPP (IRC § 423 / Form 3922) validation checks and advisories across
 * `income.esppDispositions` and cross-references W-2 Box 1 wages when applicable.
 */
export function evaluateEsppLint(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  computedEspp?: ComputedEsppSummaryTier1
): EsppLintFinding[] {
  const dispositions = input.income.esppDispositions ?? [];
  if (dispositions.length === 0) {
    return [];
  }

  const espp = computedEspp ?? computeEsppTier1(input, ruleset).summary;
  const findings: EsppLintFinding[] = [
    ...checkEsppDateOrder(input, ruleset),
    ...checkEsppDiscountLimit(input, ruleset),
    ...checkEsppW2Reconciliation(input, ruleset, espp),
    ...checkEsppMissing1099BReportedBasis(input, ruleset),
  ];

  const sch1Info = checkEsppSchedule1Line8kAdvisory(input, ruleset, espp);
  if (sch1Info !== null) {
    findings.push(sch1Info);
  }

  return findings;
}
