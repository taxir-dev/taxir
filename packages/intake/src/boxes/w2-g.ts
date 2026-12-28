import { TAX_YEAR, type TaxYear } from '@taxir/core';
import { makeFormLineAuthority } from '../authorities.js';
import type { BoxCatalogEntry } from '../types.js';

/** Form W-2G box catalog entry with `docType: 'W2_G'`. */
export type FormW2GBoxCatalogEntry = Omit<BoxCatalogEntry, 'docType'> & {
  readonly docType: 'W2_G';
};

/**
 * Authoritative Form W-2G box catalog (certain gambling winnings & Box 4 federal withholding;
 * zero payer PII via opaque `payer_ref`).
 */
export function getW2GBoxCatalog(
  taxYear: TaxYear = TAX_YEAR
): readonly FormW2GBoxCatalogEntry[] {
  const auth = (line: string, citation: string) =>
    makeFormLineAuthority(taxYear, citation, line, 'form1040');

  return [
    {
      id: 'w2g_ref',
      docType: 'W2_G',
      boxRef: 'W-2G Statement Ref',
      label: 'Opaque Form W-2G statement identifier',
      pointerPattern: '/income/gamblingW2G/{i}/w2g_ref',
      unit: 'OpaqueRef',
      required: true,
      targetForms: ['SCH_1'],
      targetFormLines: ['Schedule 1 Part I Line 8b'],
      guardrails: [],
      authorityRef: auth('Schedule 1 Line 8b', 'IRC § 61(a), § 165(d); Form W-2G'),
    },
    {
      id: 'w2g_payer_ref',
      docType: 'W2_G',
      boxRef: 'W-2G Payer Ref',
      label: 'Opaque gambling payer identifier (replaces TIN/name)',
      pointerPattern: '/income/gamblingW2G/{i}/payer_ref',
      unit: 'OpaqueRef',
      required: true,
      targetForms: ['SCH_1', 'F1040'],
      targetFormLines: ['Schedule 1 Part I Line 8b', 'Form 1040 Line 25b'],
      guardrails: [],
      authorityRef: auth('Form 1040 Line 25b', 'IRC § 3402(q); Form W-2G'),
    },
    {
      id: 'w2g_owner',
      docType: 'W2_G',
      boxRef: 'W-2G Owner Role',
      label: 'Winner role (TAXPAYER or SPOUSE)',
      pointerPattern: '/income/gamblingW2G/{i}/owner',
      unit: 'OwnerRole',
      required: false,
      targetForms: ['SCH_1'],
      targetFormLines: ['Schedule 1 Part I Line 8b'],
      guardrails: [],
      authorityRef: auth('Schedule 1 Line 8b', 'Form W-2G Instructions'),
    },
    {
      id: 'w2g_box1_winnings',
      docType: 'W2_G',
      boxRef: 'W-2G Box 1',
      label: 'Gross gambling winnings reported on Form W-2G',
      pointerPattern: '/income/gamblingW2G/{i}/box1GrossWinningsCents',
      unit: 'Cents',
      required: true,
      targetForms: ['SCH_1'],
      targetFormLines: ['Schedule 1 Part I Line 8b'],
      guardrails: [],
      authorityRef: auth('Schedule 1 Line 8b', 'IRC § 61(a); Form W-2G Box 1'),
    },
    {
      id: 'w2g_box4_fed_withheld',
      docType: 'W2_G',
      boxRef: 'W-2G Box 4',
      label: 'Federal income tax withheld',
      pointerPattern: '/income/gamblingW2G/{i}/box4FedTaxWithheldCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F1040'],
      targetFormLines: ['Form 1040 Line 25b'],
      guardrails: [
        {
          lintCode: 'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED',
          severity: 'WARNING',
          condition: 'box4FedTaxWithheldCents > 0',
        },
      ],
      authorityRef: auth('Form 1040 Line 25b', 'IRC § 31(a), § 3402(q); Form W-2G Box 4'),
    },
  ];
}

/** Default TY 2026 Form W-2G box catalog. */
export const W2_G_BOX_CATALOG: readonly FormW2GBoxCatalogEntry[] = getW2GBoxCatalog();
