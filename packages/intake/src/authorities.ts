import {
  getRuleset,
  serializeRfc8785,
  type AuthorityRef,
  type AuthorityStatus,
  type FormId,
  type TaxYear,
} from '@taxir/core';

export const INTAKE_VERIFIED_BY = {
  engineer: 'taxir-intake-wave1b',
  taxReviewer: 'taxir-tier1-primary-audit',
} as const;

export const INTAKE_VERIFIED_AT = '2026-12-18' as const;

export type IntakeAuthoritySourceKind =
  | 'form1040'
  | 'form3922'
  | 'form8949'
  | 'sch1a'
  | 'obbba'
  | 'oasdi'
  | 'revproc';

/**
 * Returns the canonical Tier-1 `AuthorityRef` registered for `formId` in the
 * active `TaxYearRuleset.capabilityManifest`.
 */
export function getFormAuthority(taxYear: TaxYear, formId: FormId): AuthorityRef {
  return getRuleset(taxYear).capabilityManifest.forms[formId].authority;
}

/**
 * Builds a year-valid Tier-1 `AuthorityRef` whose `sourceId` matches
 * `sources/<taxYear>/manifest.json`.
 */
export function makeFormLineAuthority(
  taxYear: TaxYear,
  citation: string,
  irsFormLine: string,
  sourceKind: IntakeAuthoritySourceKind = 'form1040'
): AuthorityRef {
  let sourceId: string;
  let status: AuthorityStatus;

  if (sourceKind === 'form3922') {
    sourceId = 'irs-i3921-3922';
    status = 'IRS_FINAL';
  } else if (sourceKind === 'form8949') {
    sourceId = 'irs-i8949';
    status = 'IRS_FINAL';
  } else if (taxYear === 2026) {
    switch (sourceKind) {
      case 'sch1a':
        sourceId = 'irs-sch1a-2026-draft';
        status = 'IRS_DRAFT';
        break;
      case 'obbba':
        sourceId = 'pl-119-21-obbba';
        status = 'STATUTORY_FINAL';
        break;
      case 'oasdi':
        sourceId = 'ssa-2026-oasdi';
        status = 'STATUTORY_FINAL';
        break;
      case 'revproc':
        sourceId = 'rev-proc-2025-32';
        status = 'STATUTORY_FINAL';
        break;
      case 'form1040':
      default:
        sourceId = 'irs-f1040-2026-draft';
        status = 'IRS_DRAFT';
        break;
    }
  } else {
    switch (sourceKind) {
      case 'obbba':
        sourceId = 'pl-119-21-obbba';
        status = 'STATUTORY_FINAL';
        break;
      case 'oasdi':
        sourceId = 'ssa-2025-oasdi';
        status = 'STATUTORY_FINAL';
        break;
      case 'revproc':
        sourceId = 'rev-proc-2024-40';
        status = 'STATUTORY_FINAL';
        break;
      case 'sch1a':
      case 'form1040':
      default:
        sourceId = 'irs-f1040-2025-inst';
        status = 'IRS_FINAL';
        break;
    }
  }

  return {
    citation,
    sourceId,
    effectiveTaxYear: taxYear,
    irsFormLine,
    status,
    verifiedBy: INTAKE_VERIFIED_BY,
    verifiedAt: INTAKE_VERIFIED_AT,
  };
}

/**
 * Deduplicates an array of `AuthorityRef` records deterministically using canonical
 * RFC 8785 serialization while preserving first-seen order.
 */
export function dedupeAuthorityRefs(refs: readonly AuthorityRef[]): AuthorityRef[] {
  const seen = new Set<string>();
  const unique: AuthorityRef[] = [];
  for (const ref of refs) {
    const key = serializeRfc8785(ref);
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(ref);
    }
  }
  return unique;
}
