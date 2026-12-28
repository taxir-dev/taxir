import { TAX_YEAR, type AuthorityRef, type TaxYear } from '@taxir/core';
import type { BoxCatalogEntry } from '../types.js';
import { makeFormLineAuthority } from '../authorities.js';

function f1095aAuthority(taxYear: TaxYear, irsFormLine: string): AuthorityRef {
  return makeFormLineAuthority(
    taxYear,
    'IRC § 36B; Form 1095-A Part III; Form 8962 Instructions',
    irsFormLine,
    'form1040'
  );
}

/** Builds the Form 1095-A box catalog mapping Part III annual & monthly columns A/B/C to Form 8962. */
export function get1095ABoxCatalog(taxYear: TaxYear = TAX_YEAR): readonly BoxCatalogEntry[] {
  return [
    {
      id: 'f1095a_annual_col_a',
      docType: '1095_A',
      boxRef: 'Part III Line 33 Col A',
      label: 'Annual enrollment premiums',
      pointerPattern: '/credits/aca8962/form1095A/{i}/annualEnrollmentPremiumCents',
      unit: 'Cents',
      required: true,
      targetForms: ['F8962', 'SCH_2', 'SCH_3'],
      targetFormLines: ['Form 8962 Line 11 Col (a)'],
      guardrails: [],
      authorityRef: f1095aAuthority(taxYear, 'Form 1095-A Part III Line 33 Col A'),
    },
    {
      id: 'f1095a_annual_col_b',
      docType: '1095_A',
      boxRef: 'Part III Line 33 Col B',
      label: 'Annual applicable SLCSP premium',
      pointerPattern: '/credits/aca8962/form1095A/{i}/annualSlcspPremiumCents',
      unit: 'Cents',
      required: true,
      targetForms: ['F8962', 'SCH_2', 'SCH_3'],
      targetFormLines: ['Form 8962 Line 11 Col (b)'],
      guardrails: [
        {
          lintCode: 'WARN_FORM_8962_MISSING_SLCSP',
          severity: 'WARNING',
          condition: 'annualEnrollmentPremiumCents > 0 && annualSlcspPremiumCents === 0',
        },
      ],
      authorityRef: f1095aAuthority(taxYear, 'Form 1095-A Part III Line 33 Col B'),
    },
    {
      id: 'f1095a_annual_col_c',
      docType: '1095_A',
      boxRef: 'Part III Line 33 Col C',
      label: 'Annual advance payment of PTC (APTC)',
      pointerPattern: '/credits/aca8962/form1095A/{i}/annualAptcPaidCents',
      unit: 'Cents',
      required: true,
      targetForms: ['F8962', 'SCH_2', 'SCH_3'],
      targetFormLines: ['Form 8962 Line 11 Col (f)', 'Form 8962 Line 25'],
      guardrails: [
        {
          lintCode: 'INFO_FORM_8962_TY2026_CLIFF_FULL_REPAYMENT',
          severity: 'INFO',
          condition: 'taxYear >= 2026 && excess APTC repayment applies with no cap',
        },
      ],
      authorityRef: f1095aAuthority(taxYear, 'Form 1095-A Part III Line 33 Col C'),
    },
    {
      id: 'f1095a_monthly_col_a',
      docType: '1095_A',
      boxRef: 'Part III Lines 21–32 Col A',
      label: 'Monthly enrollment premiums',
      pointerPattern: '/credits/aca8962/form1095A/{i}/monthlyRows/{j}/enrollmentPremiumCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F8962', 'SCH_2', 'SCH_3'],
      targetFormLines: ['Form 8962 Lines 12–23 Col (a)'],
      guardrails: [],
      authorityRef: f1095aAuthority(taxYear, 'Form 1095-A Part III Lines 21–32 Col A'),
    },
    {
      id: 'f1095a_monthly_col_b',
      docType: '1095_A',
      boxRef: 'Part III Lines 21–32 Col B',
      label: 'Monthly applicable SLCSP premium',
      pointerPattern: '/credits/aca8962/form1095A/{i}/monthlyRows/{j}/slcspPremiumCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F8962', 'SCH_2', 'SCH_3'],
      targetFormLines: ['Form 8962 Lines 12–23 Col (b)'],
      guardrails: [
        {
          lintCode: 'WARN_FORM_8962_MISSING_SLCSP',
          severity: 'WARNING',
          condition: 'enrollmentPremiumCents > 0 && slcspPremiumCents === 0',
        },
      ],
      authorityRef: f1095aAuthority(taxYear, 'Form 1095-A Part III Lines 21–32 Col B'),
    },
    {
      id: 'f1095a_monthly_col_c',
      docType: '1095_A',
      boxRef: 'Part III Lines 21–32 Col C',
      label: 'Monthly advance payment of PTC (APTC)',
      pointerPattern: '/credits/aca8962/form1095A/{i}/monthlyRows/{j}/aptcPaidCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F8962', 'SCH_2', 'SCH_3'],
      targetFormLines: ['Form 8962 Lines 12–23 Col (f)'],
      guardrails: [],
      authorityRef: f1095aAuthority(taxYear, 'Form 1095-A Part III Lines 21–32 Col C'),
    },
  ];
}

export const F1095_A_BOX_CATALOG: readonly BoxCatalogEntry[] = get1095ABoxCatalog(TAX_YEAR);
