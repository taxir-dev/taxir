import { TAX_YEAR, type TaxYear } from '@taxir/core';
import { makeFormLineAuthority } from '../authorities.js';
import type { BoxCatalogEntry } from '../types.js';

/** Form 1099-G box catalog entry with `docType: '1099_G'`. */
export type Form1099GBoxCatalogEntry = Omit<BoxCatalogEntry, 'docType'> & {
  readonly docType: '1099_G';
};

/**
 * Authoritative Form 1099-G box catalog (unemployment compensation, state/local tax refunds,
 * and Box 4 federal tax withheld; zero payer PII via opaque `payer_ref`).
 */
export function get1099GBoxCatalog(
  taxYear: TaxYear = TAX_YEAR
): readonly Form1099GBoxCatalogEntry[] {
  const auth = (line: string, citation: string) =>
    makeFormLineAuthority(taxYear, citation, line, 'form1040');

  return [
    {
      id: 'f1099g_ref',
      docType: '1099_G',
      boxRef: '1099-G Statement Ref',
      label: 'Opaque Form 1099-G statement identifier',
      pointerPattern: '/income/form1099G/{i}/f1099g_ref',
      unit: 'OpaqueRef',
      required: true,
      targetForms: ['SCH_1'],
      targetFormLines: ['Schedule 1 Part I Lines 1 & 7'],
      guardrails: [],
      authorityRef: auth('Schedule 1 Lines 1 & 7', 'IRC § 85, § 111; Form 1099-G'),
    },
    {
      id: 'f1099g_payer_ref',
      docType: '1099_G',
      boxRef: '1099-G Payer Ref',
      label: 'Opaque government payer identifier (replaces TIN/name)',
      pointerPattern: '/income/form1099G/{i}/payer_ref',
      unit: 'OpaqueRef',
      required: true,
      targetForms: ['SCH_1', 'F1040'],
      targetFormLines: ['Form 1040 Line 25b', 'Schedule 1 Lines 1 & 7'],
      guardrails: [],
      authorityRef: auth('Form 1040 Line 25b', 'IRC § 6050B, § 6050E; Form 1099-G'),
    },
    {
      id: 'f1099g_owner',
      docType: '1099_G',
      boxRef: '1099-G Owner Role',
      label: 'Recipient role (TAXPAYER or SPOUSE)',
      pointerPattern: '/income/form1099G/{i}/owner',
      unit: 'OwnerRole',
      required: false,
      targetForms: ['SCH_1'],
      targetFormLines: ['Schedule 1 Lines 1 & 7'],
      guardrails: [],
      authorityRef: auth('Schedule 1 Lines 1 & 7', 'Form 1099-G Instructions'),
    },
    {
      id: 'f1099g_box1_unemployment',
      docType: '1099_G',
      boxRef: '1099-G Box 1',
      label: 'Unemployment compensation received',
      pointerPattern: '/income/form1099G/{i}/box1UnemploymentCompensationCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_1'],
      targetFormLines: ['Schedule 1 Part I Line 7'],
      guardrails: [],
      authorityRef: auth('Schedule 1 Line 7', 'IRC § 85; Form 1099-G Box 1'),
    },
    {
      id: 'f1099g_repaid_unemployment',
      docType: '1099_G',
      boxRef: '1099-G Same-Year Repayment',
      label: 'Unemployment compensation repaid in the same tax year',
      pointerPattern: '/income/form1099G/{i}/repaidUnemploymentCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_1'],
      targetFormLines: ['Schedule 1 Part I Line 7'],
      guardrails: [],
      authorityRef: auth('Schedule 1 Line 7', 'IRS Form 1040 Schedule 1 Line 7 Instructions'),
    },
    {
      id: 'f1099g_box2_state_refund',
      docType: '1099_G',
      boxRef: '1099-G Box 2',
      label: 'State or local income tax refunds, credits, or offsets',
      pointerPattern: '/income/form1099G/{i}/box2StateOrLocalTaxRefundCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_1'],
      targetFormLines: ['Schedule 1 Part I Line 1'],
      guardrails: [],
      authorityRef: auth('Schedule 1 Line 1', 'IRC § 111; Form 1099-G Box 2'),
    },
    {
      id: 'f1099g_prior_year_itemized',
      docType: '1099_G',
      boxRef: '1099-G Tax Benefit Indicator',
      label: 'Whether taxpayer itemized deductions in the prior tax year',
      pointerPattern: '/income/form1099G/{i}/priorYearItemizedDeductionsInd',
      unit: 'boolean',
      required: false,
      targetForms: ['SCH_1'],
      targetFormLines: ['Schedule 1 Part I Line 1'],
      guardrails: [],
      authorityRef: auth('Schedule 1 Line 1', 'IRC § 111 tax-benefit rule'),
    },
    {
      id: 'f1099g_taxable_refund_override',
      docType: '1099_G',
      boxRef: '1099-G Taxable Refund Override',
      label: 'Taxable portion of state/local tax refund per prior-year worksheet',
      pointerPattern: '/income/form1099G/{i}/taxableStateRefundOverrideCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_1'],
      targetFormLines: ['Schedule 1 Part I Line 1'],
      guardrails: [],
      authorityRef: auth('Schedule 1 Line 1', 'IRS Pub. 525 / Schedule 1 Line 1 Worksheet'),
    },
    {
      id: 'f1099g_box4_fed_withheld',
      docType: '1099_G',
      boxRef: '1099-G Box 4',
      label: 'Federal income tax withheld',
      pointerPattern: '/income/form1099G/{i}/box4FedTaxWithheldCents',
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
      authorityRef: auth('Form 1040 Line 25b', 'IRC § 31(a); Form 1099-G Box 4'),
    },
  ];
}

/** Default TY 2026 Form 1099-G box catalog. */
export const F1099_G_BOX_CATALOG: readonly Form1099GBoxCatalogEntry[] = get1099GBoxCatalog();
