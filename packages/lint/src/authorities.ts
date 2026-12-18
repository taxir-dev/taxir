import type { AuthorityRef, TaxYear } from '@taxir/core';

/** Dual sign-off verifier metadata for `@taxir/lint` rules. */
export const LINT_VERIFIED_BY = {
  engineer: 'taxir-lint-wave1b',
  taxReviewer: 'taxir-tier1-primary-audit',
} as const;

/** ISO-8601 verification date for Wave 1B `@taxir/lint` rules. */
export const LINT_VERIFIED_AT = '2026-12-18' as const;

/** Builds an `AuthorityRef` anchored to the active tax year's Form 1040 instructions. */
export function form1040Authority(
  taxYear: TaxYear,
  citation: string,
  irsFormLine?: string
): AuthorityRef {
  if (taxYear === 2025) {
    return {
      citation,
      sourceId: 'irs-f1040-2025-inst',
      effectiveTaxYear: 2025,
      ...(irsFormLine !== undefined ? { irsFormLine } : {}),
      status: 'IRS_FINAL',
      verifiedBy: LINT_VERIFIED_BY,
      verifiedAt: LINT_VERIFIED_AT,
    };
  }

  return {
    citation,
    sourceId: 'irs-f1040-2026-draft',
    effectiveTaxYear: 2026,
    ...(irsFormLine !== undefined ? { irsFormLine } : {}),
    status: 'IRS_DRAFT',
    verifiedBy: LINT_VERIFIED_BY,
    verifiedAt: LINT_VERIFIED_AT,
  };
}

/** Builds an `AuthorityRef` for P.L. 119-21 (OBBBA) Schedule 1-A scope gates. */
export function obbbaSch1AAuthority(
  taxYear: TaxYear,
  citation: string,
  irsFormLine?: string
): AuthorityRef {
  if (taxYear === 2025) {
    return {
      citation,
      sourceId: 'pl-119-21-obbba',
      effectiveTaxYear: 2025,
      ...(irsFormLine !== undefined ? { irsFormLine } : {}),
      status: 'STATUTORY_FINAL',
      verifiedBy: LINT_VERIFIED_BY,
      verifiedAt: LINT_VERIFIED_AT,
    };
  }

  return {
    citation,
    sourceId: 'irs-sch1a-2026-draft',
    effectiveTaxYear: 2026,
    ...(irsFormLine !== undefined ? { irsFormLine } : {}),
    status: 'IRS_DRAFT',
    verifiedBy: LINT_VERIFIED_BY,
    verifiedAt: LINT_VERIFIED_AT,
  };
}

/** Builds an `AuthorityRef` for IRS MeF acknowledgment reject remediation rules. */
export function mefRejectAuthority(citation: string, irsFormLine?: string): AuthorityRef {
  return {
    citation,
    sourceId: 'irs-pub-1436-2026',
    effectiveTaxYear: 2026,
    ...(irsFormLine !== undefined ? { irsFormLine } : {}),
    status: 'IRS_DRAFT',
    verifiedBy: LINT_VERIFIED_BY,
    verifiedAt: LINT_VERIFIED_AT,
  };
}
