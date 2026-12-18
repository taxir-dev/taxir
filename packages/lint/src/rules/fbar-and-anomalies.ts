import {
  addCents,
  cents,
  getRuleset,
  multiplyCentsByRateBps,
  rateBps,
  subCents,
  ZERO_CENTS,
  type Cents,
  type ComputedFederalReturn,
  type LintFinding,
  type OwnerRole,
  type TaxIRReturnInput,
  type TaxYearRuleset,
} from '@taxir/core';
import { form1040Authority } from '../authorities.js';

/** FinCEN Form 114 (FBAR) aggregate foreign account threshold ($10,000.00 in cents). */
export const FBAR_THRESHOLD_CENTS = cents(1_000_000);

/** Per-slip W-2 OASDI/Medicare withholding rounding tolerance ($1.00 in cents). */
export const W2_WITHHOLDING_TOLERANCE_CENTS = cents(100);

/** IRC § 3101(b)(2) employer Additional Medicare Tax withholding threshold ($200,000 in cents). */
export const W2_ADDITIONAL_MEDICARE_THRESHOLD_CENTS = cents(20_000_000);

/** IRC § 3101(b)(2) Additional Medicare Tax withholding rate (0.9% = 90 bps). */
export const W2_ADDITIONAL_MEDICARE_RATE_BPS = rateBps(90);

/** Evaluates `WARN_FBAR_REQUIRED` (non-blocking FinCEN Form 114 advisory). */
export function checkFbarRequired(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): LintFinding | null {
  const sb = input.scheduleB;
  if (sb === undefined) {
    return null;
  }

  const pointers: string[] = [];
  if (sb.hasForeignAccounts) {
    pointers.push('/scheduleB/hasForeignAccounts');
  }
  if (sb.fbarFilingRequiredInd) {
    pointers.push('/scheduleB/fbarFilingRequiredInd');
  }
  if (sb.maxAggregateForeignAccountValueCents > FBAR_THRESHOLD_CENTS) {
    pointers.push('/scheduleB/maxAggregateForeignAccountValueCents');
  }

  if (pointers.length === 0) {
    return null;
  }

  return {
    code: 'WARN_FBAR_REQUIRED',
    severity: 'WARNING',
    message:
      'Foreign financial accounts exceed $10,000 aggregate value or are flagged on Schedule B Part III; FinCEN Form 114 (FBAR) filing may be required separately from Form 1040.',
    pointers,
    authorityRef: form1040Authority(
      input.taxYear,
      '31 U.S.C. § 5314; 31 C.F.R. § 1010.350; FinCEN Form 114; Schedule B Part III Lines 7a–7b',
      'Schedule B Part III / FinCEN Form 114'
    ),
  };
}

/**
 * Evaluates `WARN_SINGLE_EMPLOYER_EXCESS_SS` by grouping W-2 slips by `(owner, employer_ref)`.
 * Works directly from `input` even when `computed` is omitted.
 */
export function checkSingleEmployerExcessSs(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): LintFinding[] {
  const maxWithholdingCents = ruleset.payroll.oasdiMaxEmployeeWithholdingCents.value;
  const groups = new Map<
    string,
    {
      owner: OwnerRole;
      employerRef: string;
      totalSsWithheldCents: Cents;
      pointers: string[];
    }
  >();

  input.income.w2.forEach((slip, idx) => {
    const key = `${slip.owner}::${slip.employer_ref}`;
    const existing = groups.get(key);
    const pointer = `/income/w2/${idx}/box4SsTaxWithheldCents`;
    if (existing === undefined) {
      groups.set(key, {
        owner: slip.owner,
        employerRef: slip.employer_ref,
        totalSsWithheldCents: slip.box4SsTaxWithheldCents,
        pointers: [pointer],
      });
    } else {
      existing.totalSsWithheldCents = addCents(
        existing.totalSsWithheldCents,
        slip.box4SsTaxWithheldCents
      );
      existing.pointers.push(pointer);
    }
  });

  const sortedGroups = [...groups.values()].sort(
    (a, b) => a.owner.localeCompare(b.owner) || a.employerRef.localeCompare(b.employerRef)
  );

  const findings: LintFinding[] = [];
  for (const group of sortedGroups) {
    if (group.totalSsWithheldCents > maxWithholdingCents) {
      const overwithheldDollars = (
        Number(subCents(group.totalSsWithheldCents, maxWithholdingCents)) / 100
      ).toFixed(2);
      const maxDollars = (Number(maxWithholdingCents) / 100).toFixed(2);
      findings.push({
        code: 'WARN_SINGLE_EMPLOYER_EXCESS_SS',
        severity: 'WARNING',
        message: `Owner ${group.owner} W-2(s) for employer_ref "${group.employerRef}" withheld $${overwithheldDollars} above the $${maxDollars} statutory OASDI limit; single-employer excess Social Security tax is NOT refundable on Schedule 3 Line 11 and must be reclaimed directly from the employer.`,
        pointers: group.pointers,
        authorityRef: ruleset.payroll.oasdiMaxEmployeeWithholdingCents.authority,
      });
    }
  }

  return findings;
}

/** Evaluates `WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED` when any 1099 Box 4 > $0. */
export function check1099WithholdingPayerHydration(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): LintFinding | null {
  const pointers: string[] = [];

  input.income.interest1099.forEach((slip, idx) => {
    if (slip.box4FedTaxWithheldCents > 0) {
      pointers.push(`/income/interest1099/${idx}/box4FedTaxWithheldCents`);
    }
  });

  input.income.dividends1099.forEach((slip, idx) => {
    if (slip.box4FedTaxWithheldCents > 0) {
      pointers.push(`/income/dividends1099/${idx}/box4FedTaxWithheldCents`);
    }
  });

  if (pointers.length === 0) {
    return null;
  }

  return {
    code: 'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED',
    severity: 'WARNING',
    message:
      'One or more Form 1099-INT/1099-DIV slips report Federal income tax withheld (Box 4 > $0); downstream Payer TIN and Name Control hydration is required before MeF transmission.',
    pointers,
    authorityRef: form1040Authority(
      input.taxYear,
      'IRS Pub 1436 / MeF Info-Return Withholding Precondition; Form 1040 Line 25b',
      'Form 1040 Line 25b'
    ),
  };
}

/** Evaluates `ERR_W2_BOX_CONSISTENCY` for OASDI and Medicare wage/withholding consistency. */
export function checkW2BoxConsistency(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): LintFinding[] {
  const findings: LintFinding[] = [];
  const oasdiRateBps = ruleset.payroll.oasdiEmployeeRateBps.value;
  const medicareRateBps = ruleset.payroll.medicareEmployeeRateBps.value;

  input.income.w2.forEach((slip, idx) => {
    const pointers: string[] = [];
    const reasons: string[] = [];

    const ssBaseCents = addCents(slip.box3SsWagesCents, slip.box7SsTipsCents);
    if (slip.box4SsTaxWithheldCents > 0 && ssBaseCents === 0) {
      pointers.push(
        `/income/w2/${idx}/box4SsTaxWithheldCents`,
        `/income/w2/${idx}/box3SsWagesCents`
      );
      reasons.push('Box 4 Social Security tax withheld > $0 while Box 3 wages and Box 7 tips are $0');
    } else if (ssBaseCents > 0) {
      const expectedMaxSsCents = addCents(
        multiplyCentsByRateBps(ssBaseCents, oasdiRateBps),
        W2_WITHHOLDING_TOLERANCE_CENTS
      );
      if (slip.box4SsTaxWithheldCents > expectedMaxSsCents) {
        pointers.push(
          `/income/w2/${idx}/box4SsTaxWithheldCents`,
          `/income/w2/${idx}/box3SsWagesCents`
        );
        if (slip.box7SsTipsCents > 0) {
          pointers.push(`/income/w2/${idx}/box7SsTipsCents`);
        }
        reasons.push('Box 4 Social Security tax withheld exceeds 6.2% of Box 3 + Box 7 wages/tips');
      }
    }

    if (slip.box6MedicareTaxWithheldCents > 0 && slip.box5MedicareWagesCents === 0) {
      pointers.push(
        `/income/w2/${idx}/box6MedicareTaxWithheldCents`,
        `/income/w2/${idx}/box5MedicareWagesCents`
      );
      reasons.push('Box 6 Medicare tax withheld > $0 while Box 5 Medicare wages are $0');
    } else if (slip.box5MedicareWagesCents > 0) {
      const baseMedicareCents = multiplyCentsByRateBps(slip.box5MedicareWagesCents, medicareRateBps);
      const additionalMedicareCents =
        slip.box5MedicareWagesCents > W2_ADDITIONAL_MEDICARE_THRESHOLD_CENTS
          ? multiplyCentsByRateBps(
              subCents(slip.box5MedicareWagesCents, W2_ADDITIONAL_MEDICARE_THRESHOLD_CENTS),
              W2_ADDITIONAL_MEDICARE_RATE_BPS
            )
          : ZERO_CENTS;
      const expectedMaxMedicareCents = addCents(
        baseMedicareCents,
        additionalMedicareCents,
        W2_WITHHOLDING_TOLERANCE_CENTS
      );
      if (slip.box6MedicareTaxWithheldCents > expectedMaxMedicareCents) {
        pointers.push(
          `/income/w2/${idx}/box6MedicareTaxWithheldCents`,
          `/income/w2/${idx}/box5MedicareWagesCents`
        );
        reasons.push(
          'Box 6 Medicare tax withheld exceeds 1.45% base (+ 0.9% over $200,000) of Box 5 Medicare wages'
        );
      }
    }

    if (reasons.length > 0) {
      findings.push({
        code: 'ERR_W2_BOX_CONSISTENCY',
        severity: 'ERROR',
        message: `Form W-2 (${slip.w2_ref}) box consistency error: ${reasons.join('; ')}.`,
        pointers: [...new Set(pointers)],
        authorityRef: ruleset.payroll.oasdiEmployeeRateBps.authority,
      });
    }
  });

  return findings;
}

/** Evaluates `ERR_DIV_QUALIFIED_EXCEEDS_ORDINARY` when 1099-DIV Box 1b > Box 1a. */
export function checkDivQualifiedExceedsOrdinary(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): LintFinding[] {
  const findings: LintFinding[] = [];

  input.income.dividends1099.forEach((slip, idx) => {
    if (slip.box1bQualifiedDividendsCents > slip.box1aOrdinaryDividendsCents) {
      findings.push({
        code: 'ERR_DIV_QUALIFIED_EXCEEDS_ORDINARY',
        severity: 'ERROR',
        message: `Form 1099-DIV (${slip.payer_ref}) Box 1b qualified dividends (${slip.box1bQualifiedDividendsCents} cents) cannot exceed Box 1a ordinary dividends (${slip.box1aOrdinaryDividendsCents} cents).`,
        pointers: [
          `/income/dividends1099/${idx}/box1bQualifiedDividendsCents`,
          `/income/dividends1099/${idx}/box1aOrdinaryDividendsCents`,
        ],
        authorityRef: form1040Authority(
          input.taxYear,
          'Form 1099-DIV Instructions; Form 1040 Lines 3a–3b',
          'Form 1040 Lines 3a–3b'
        ),
      });
    }
  });

  return findings;
}

/** Evaluates `ERR_LINE12F_ATTESTATION_REQUIRED` when Line 12f cash charity lacks attestation. */
export function checkLine12fAttestation(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): LintFinding | null {
  const { nonItemizerCashCharitableContributionsCents, qualifyingPublicCharityCashOnlyAttested } =
    input.deductions;

  if (nonItemizerCashCharitableContributionsCents > 0 && !qualifyingPublicCharityCashOnlyAttested) {
    return {
      code: 'ERR_LINE12F_ATTESTATION_REQUIRED',
      severity: 'ERROR',
      message:
        'Non-itemizer cash charitable deduction (Draft Form 1040 Line 12f / IRC § 170(p)) requires `qualifyingPublicCharityCashOnlyAttested === true` confirming cash-only gifts to qualifying § 170(b)(1)(A) public charities.',
      pointers: [
        '/deductions/nonItemizerCashCharitableContributionsCents',
        '/deductions/qualifyingPublicCharityCashOnlyAttested',
      ],
      authorityRef: ruleset.nonItemizerCharitableCap.enabled.authority,
    };
  }

  return null;
}

/** Evaluates `INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED` when MFS spouse itemizes. */
export function checkMfsSpouseItemizes(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): LintFinding | null {
  if (
    input.header.filingStatus === 'MFS' &&
    input.header.spouseItemizes &&
    ruleset.standardDeduction.mfsSpouseItemizesZeroRule.value
  ) {
    return {
      code: 'INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED',
      severity: 'INFO',
      message:
        'Married Filing Separately (MFS) with `spouseItemizes === true`: IRC § 63(c)(6)(A) sets the standard deduction to $0.',
      pointers: ['/header/filingStatus', '/header/spouseItemizes'],
      authorityRef: ruleset.standardDeduction.mfsSpouseItemizesZeroRule.authority,
    };
  }

  return null;
}

/**
 * Evaluates all non-hard-stop validation, anomaly, warning, and informational rules (`OTHER_LINT_CODES`).
 */
export function evaluateFbarAndAnomalies(
  input: TaxIRReturnInput,
  _computed?: ComputedFederalReturn
): LintFinding[] {
  const ruleset = getRuleset(input.taxYear);
  const findings: LintFinding[] = [];

  const fbar = checkFbarRequired(input, ruleset);
  if (fbar !== null) {
    findings.push(fbar);
  }

  findings.push(...checkSingleEmployerExcessSs(input, ruleset));

  const hydration = check1099WithholdingPayerHydration(input, ruleset);
  if (hydration !== null) {
    findings.push(hydration);
  }

  findings.push(...checkW2BoxConsistency(input, ruleset));
  findings.push(...checkDivQualifiedExceedsOrdinary(input, ruleset));

  const line12f = checkLine12fAttestation(input, ruleset);
  if (line12f !== null) {
    findings.push(line12f);
  }

  const mfsInfo = checkMfsSpouseItemizes(input, ruleset);
  if (mfsInfo !== null) {
    findings.push(mfsInfo);
  }

  return findings;
}
