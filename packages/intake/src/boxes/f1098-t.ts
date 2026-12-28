import { TAX_YEAR, type AuthorityRef, type TaxYear } from '@taxir/core';
import type { BoxCatalogEntry } from '../types.js';
import { makeFormLineAuthority } from '../authorities.js';

function f1098tAuthority(taxYear: TaxYear, irsFormLine: string): AuthorityRef {
  return makeFormLineAuthority(
    taxYear,
    'IRC § 25A; Form 1098-T Tuition Statement; Form 8863 Instructions',
    irsFormLine,
    'form1040'
  );
}

/** Builds the Form 1098-T box catalog mapping Boxes 1/4/5/6/7/8/9 to Form 8863 pointers. */
export function get1098TBoxCatalog(taxYear: TaxYear = TAX_YEAR): readonly BoxCatalogEntry[] {
  return [
    {
      id: 'f1098t_box1_payments',
      docType: '1098_T',
      boxRef: 'Box 1',
      label: 'Payments received for qualified tuition and related expenses',
      pointerPattern: '/credits/education8863/form1098T/{i}/box1PaymentsReceivedCents',
      unit: 'Cents',
      required: true,
      targetForms: ['F8863', 'SCH_3', 'F1040'],
      targetFormLines: ['Form 8863 Line 27 / Line 31', 'Schedule 3 Line 3', 'Form 1040 Line 29'],
      guardrails: [],
      authorityRef: f1098tAuthority(taxYear, 'Form 1098-T Box 1'),
    },
    {
      id: 'f1098t_box4_adjustments',
      docType: '1098_T',
      boxRef: 'Box 4',
      label: 'Adjustments made for a prior year',
      pointerPattern: '/credits/education8863/form1098T/{i}/box4PriorYearAdjustmentsCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F8863'],
      targetFormLines: ['Form 8863 Part III'],
      guardrails: [],
      authorityRef: f1098tAuthority(taxYear, 'Form 1098-T Box 4'),
    },
    {
      id: 'f1098t_box5_scholarships',
      docType: '1098_T',
      boxRef: 'Box 5',
      label: 'Scholarships or grants',
      pointerPattern: '/credits/education8863/form1098T/{i}/box5ScholarshipsOrGrantsCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F8863'],
      targetFormLines: ['Form 8863 Line 27 / Line 31 (reduces qualified expenses)'],
      guardrails: [],
      authorityRef: f1098tAuthority(taxYear, 'Form 1098-T Box 5'),
    },
    {
      id: 'f1098t_box6_scholarship_adj',
      docType: '1098_T',
      boxRef: 'Box 6',
      label: 'Adjustments to scholarships or grants for a prior year',
      pointerPattern: '/credits/education8863/form1098T/{i}/box6PriorYearScholarshipAdjustmentsCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F8863'],
      targetFormLines: ['Form 8863 Part III'],
      guardrails: [],
      authorityRef: f1098tAuthority(taxYear, 'Form 1098-T Box 6'),
    },
    {
      id: 'f1098t_box7_next_year',
      docType: '1098_T',
      boxRef: 'Box 7',
      label: 'Checked if Box 1 includes amounts for an academic period beginning Jan–Mar next year',
      pointerPattern: '/credits/education8863/form1098T/{i}/box7IncludesNextYearPeriodInd',
      unit: 'boolean',
      required: false,
      targetForms: ['F8863'],
      targetFormLines: ['Form 8863 Part III'],
      guardrails: [],
      authorityRef: f1098tAuthority(taxYear, 'Form 1098-T Box 7'),
    },
    {
      id: 'f1098t_box8_half_time',
      docType: '1098_T',
      boxRef: 'Box 8',
      label: 'Checked if at least half-time student',
      pointerPattern: '/credits/education8863/form1098T/{i}/box8HalfTimeStudentInd',
      unit: 'boolean',
      required: false,
      targetForms: ['F8863'],
      targetFormLines: ['Form 8863 Line 25 (AOTC eligibility)'],
      guardrails: [
        {
          lintCode: 'INFO_FORM_8863_STUDENT_DISQUALIFIED',
          severity: 'INFO',
          condition: 'Box 8 is false when claiming AOTC',
        },
      ],
      authorityRef: f1098tAuthority(taxYear, 'Form 1098-T Box 8'),
    },
    {
      id: 'f1098t_box9_graduate',
      docType: '1098_T',
      boxRef: 'Box 9',
      label: 'Checked if graduate student',
      pointerPattern: '/credits/education8863/form1098T/{i}/box9GraduateStudentInd',
      unit: 'boolean',
      required: false,
      targetForms: ['F8863'],
      targetFormLines: ['Form 8863 Line 24 (AOTC 4-year completion check)'],
      guardrails: [
        {
          lintCode: 'INFO_FORM_8863_STUDENT_DISQUALIFIED',
          severity: 'INFO',
          condition: 'Box 9 is true when claiming AOTC',
        },
      ],
      authorityRef: f1098tAuthority(taxYear, 'Form 1098-T Box 9'),
    },
  ];
}

export const F1098_T_BOX_CATALOG: readonly BoxCatalogEntry[] = get1098TBoxCatalog(TAX_YEAR);
