import { TAX_YEAR, type TaxYear } from '@taxir/core';
import { makeFormLineAuthority } from '../authorities.js';
import type { BoxCatalogEntry } from '../types.js';

/** Form SSA-1099 / RRB-1099 box catalog entry mirroring `BoxCatalogEntry` with `docType: 'SSA_1099'`. */
export type Ssa1099BoxCatalogEntry = Omit<BoxCatalogEntry, 'docType'> & {
  readonly docType: 'SSA_1099';
};

/**
 * Returns the authoritative Form SSA-1099 / RRB-1099 box catalog mapping every leaf of
 * `Ssa1099Schema` to its RFC 6901 pointer pattern, unit semantics, Tier-1 `AuthorityRef`,
 * and closed-world guardrails.
 */
export function getSsa1099BoxCatalog(
  taxYear: TaxYear = TAX_YEAR
): readonly Ssa1099BoxCatalogEntry[] {
  const f1040Auth = (line: string, citation: string) =>
    makeFormLineAuthority(taxYear, citation, line, 'form1040');

  return [
    {
      id: 'ssa1099_ref',
      docType: 'SSA_1099',
      boxRef: 'SSA-1099 Statement Ref',
      label: 'Opaque Form SSA-1099 / RRB-1099 statement identifier',
      pointerPattern: '/income/ssa1099/{i}/ssa1099_ref',
      unit: 'OpaqueRef',
      required: true,
      targetForms: ['F1040'],
      targetFormLines: ['Form 1040 Lines 6a/6b'],
      guardrails: [],
      authorityRef: f1040Auth('Form 1040 Lines 6a–6b', 'Form 1040 Instructions; TaxIR Zero-Identity Ref'),
    },
    {
      id: 'ssa1099_owner',
      docType: 'SSA_1099',
      boxRef: 'SSA-1099 Owner Role',
      label: 'Benefit recipient role (TAXPAYER or SPOUSE)',
      pointerPattern: '/income/ssa1099/{i}/owner',
      unit: 'OwnerRole',
      required: false,
      targetForms: ['F1040'],
      targetFormLines: ['Form 1040 Lines 6a/6b'],
      guardrails: [],
      authorityRef: f1040Auth('Form 1040 Lines 6a–6b', 'IRC § 86; Form 1040 Instructions Lines 6a–6b'),
    },
    {
      id: 'ssa1099_benefit_source',
      docType: 'SSA_1099',
      boxRef: 'SSA-1099 / RRB-1099 Source',
      label: 'Social Security (SSA-1099) or Tier 1 Railroad Retirement (RRB-1099) indicator',
      pointerPattern: '/income/ssa1099/{i}/benefitSource',
      unit: 'BoxCode',
      required: false,
      targetForms: ['F1040'],
      targetFormLines: ['Form 1040 Lines 6a/6b'],
      guardrails: [],
      authorityRef: f1040Auth('Form 1040 Lines 6a–6b', 'IRC § 86(d); IRS Pub. 915'),
    },
    {
      id: 'ssa1099_box5',
      docType: 'SSA_1099',
      boxRef: 'SSA-1099 Box 5',
      label: 'Net benefits paid minus repaid (may be negative)',
      pointerPattern: '/income/ssa1099/{i}/box5NetBenefitsCents',
      unit: 'Cents',
      required: true,
      targetForms: ['F1040'],
      targetFormLines: ['Form 1040 Line 6a', 'Form 1040 Line 6b (IRC § 86 Worksheet)'],
      guardrails: [],
      authorityRef: f1040Auth('Form 1040 Lines 6a–6b', 'IRC § 86; IRS Pub. 915'),
    },
    {
      id: 'ssa1099_box6',
      docType: 'SSA_1099',
      boxRef: 'SSA-1099 Box 6',
      label: 'Voluntary federal income tax withheld',
      pointerPattern: '/income/ssa1099/{i}/box6FedTaxWithheldCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F1040'],
      targetFormLines: ['Form 1040 Line 25b'],
      guardrails: [],
      authorityRef: f1040Auth('Form 1040 Line 25b', 'Form 1040 Instructions Line 25b'),
    },
    {
      id: 'ssa1099_lump_sum_election',
      docType: 'SSA_1099',
      boxRef: 'SSA-1099 Lump-Sum Election',
      label: 'Prior-year lump-sum benefit election (IRS Pub. 915)',
      pointerPattern: '/income/ssa1099/{i}/electsLumpSumPriorYearInd',
      unit: 'boolean',
      required: false,
      targetForms: ['F1040'],
      targetFormLines: ['Form 1040 Line 6b (Line 6c LSE checkbox)'],
      guardrails: [
        {
          lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
          severity: 'HARD_BLOCK',
          condition: 'electsLumpSumPriorYearInd === true',
          blockedFormIds: ['F1040'],
        },
      ],
      authorityRef: f1040Auth('Form 1040 Line 6b', 'IRC § 86(e); IRS Pub. 915 Lump-Sum Election'),
    },
  ];
}

/** Default TY 2026 SSA-1099 / RRB-1099 box catalog. */
export const SSA_1099_BOX_CATALOG: readonly Ssa1099BoxCatalogEntry[] = getSsa1099BoxCatalog();
