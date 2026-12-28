import { TAX_YEAR, type TaxYear } from '@taxir/core';
import { makeFormLineAuthority } from '../authorities.js';
import type { BoxCatalogEntry } from '../types.js';

/** Form 1098-E box catalog entry with `docType: '1098_E'`. */
export type Form1098EBoxCatalogEntry = Omit<BoxCatalogEntry, 'docType'> & {
  readonly docType: '1098_E';
};

/**
 * Authoritative Form 1098-E box catalog (student loan interest paid -> Schedule 1 Line 21;
 * zero lender PII via opaque `lender_ref`).
 */
export function get1098EBoxCatalog(
  taxYear: TaxYear = TAX_YEAR
): readonly Form1098EBoxCatalogEntry[] {
  const auth = (line: string, citation: string) =>
    makeFormLineAuthority(taxYear, citation, line, 'revproc');

  return [
    {
      id: 'f1098e_ref',
      docType: '1098_E',
      boxRef: '1098-E Statement Ref',
      label: 'Opaque Form 1098-E statement identifier',
      pointerPattern: '/adjustments/studentLoanInterest1098E/{i}/f1098e_ref',
      unit: 'OpaqueRef',
      required: true,
      targetForms: ['SCH_1'],
      targetFormLines: ['Schedule 1 Part II Line 21'],
      guardrails: [],
      authorityRef: auth('Schedule 1 Line 21', 'IRC § 221; Form 1098-E'),
    },
    {
      id: 'f1098e_lender_ref',
      docType: '1098_E',
      boxRef: '1098-E Lender Ref',
      label: 'Opaque student loan servicer/lender identifier (replaces TIN/name)',
      pointerPattern: '/adjustments/studentLoanInterest1098E/{i}/lender_ref',
      unit: 'OpaqueRef',
      required: true,
      targetForms: ['SCH_1'],
      targetFormLines: ['Schedule 1 Part II Line 21'],
      guardrails: [],
      authorityRef: auth('Schedule 1 Line 21', 'IRC § 221, § 6050S; Form 1098-E'),
    },
    {
      id: 'f1098e_box1_interest',
      docType: '1098_E',
      boxRef: '1098-E Box 1',
      label: 'Student loan interest received by lender',
      pointerPattern: '/adjustments/studentLoanInterest1098E/{i}/box1InterestPaidCents',
      unit: 'Cents',
      required: true,
      targetForms: ['SCH_1'],
      targetFormLines: ['Schedule 1 Part II Line 21'],
      guardrails: [
        {
          lintCode: 'INFO_STUDENT_LOAN_INTEREST_MFS_DISQUALIFIED',
          severity: 'INFO',
          condition: "filingStatus === 'MFS' && box1InterestPaidCents > 0",
        },
      ],
      authorityRef: auth('Schedule 1 Line 21', 'IRC § 221; Form 1098-E Box 1'),
    },
  ];
}

/** Default TY 2026 Form 1098-E box catalog. */
export const F1098_E_BOX_CATALOG: readonly Form1098EBoxCatalogEntry[] = get1098EBoxCatalog();
