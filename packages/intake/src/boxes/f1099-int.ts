import { TAX_YEAR, type TaxYear } from '@taxir/core';
import { makeFormLineAuthority } from '../authorities.js';
import type { BoxCatalogEntry } from '../types.js';

/**
 * Returns the authoritative Form 1099-INT box catalog mapping every leaf of `Interest1099Schema`
 * to its RFC 6901 pointer pattern, unit semantics, Tier-1 `AuthorityRef`, and guardrails.
 */
export function get1099IntBoxCatalog(taxYear: TaxYear = TAX_YEAR): readonly BoxCatalogEntry[] {
  const f1040Auth = (line: string, citation: string) =>
    makeFormLineAuthority(taxYear, citation, line, 'form1040');

  return [
    {
      id: 'f1099int_payer_ref',
      docType: '1099_INT',
      boxRef: '1099-INT Payer Ref',
      label: 'Opaque interest payer identifier',
      pointerPattern: '/income/interest1099/{i}/payer_ref',
      unit: 'OpaqueRef',
      required: true,
      targetForms: ['F1040', 'SCH_B'],
      targetFormLines: ['Form 1040 Line 2b', 'Schedule B Part I Line 1'],
      guardrails: [],
      authorityRef: f1040Auth('Schedule B Part I', 'Form 1040 Schedule B Instructions; TaxIR Zero-Identity Ref'),
    },
    {
      id: 'f1099int_owner',
      docType: '1099_INT',
      boxRef: '1099-INT Owner Role',
      label: 'Slip owner role (TAXPAYER or SPOUSE)',
      pointerPattern: '/income/interest1099/{i}/owner',
      unit: 'OwnerRole',
      required: false,
      targetForms: ['F1040', 'SCH_B'],
      targetFormLines: ['Form 1040 Line 2b'],
      guardrails: [],
      authorityRef: f1040Auth('Form 1040 Line 2b', 'Form 1040 Instructions Line 2b'),
    },
    {
      id: 'f1099int_box1',
      docType: '1099_INT',
      boxRef: '1099-INT Box 1',
      label: 'Interest income',
      pointerPattern: '/income/interest1099/{i}/box1InterestIncomeCents',
      unit: 'Cents',
      required: true,
      targetForms: ['F1040', 'SCH_B'],
      targetFormLines: ['Form 1040 Line 2b', 'Schedule B Part I Line 1'],
      guardrails: [],
      authorityRef: f1040Auth('Form 1040 Line 2b', 'IRC § 61(a)(4); Form 1040 Instructions Line 2b'),
    },
    {
      id: 'f1099int_box2',
      docType: '1099_INT',
      boxRef: '1099-INT Box 2',
      label: 'Early withdrawal penalty',
      pointerPattern: '/income/interest1099/{i}/box2EarlyWithdrawalPenaltyCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_1'],
      targetFormLines: ['Schedule 1 Line 18'],
      guardrails: [
        {
          lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
          severity: 'HARD_BLOCK',
          condition: 'box2EarlyWithdrawalPenaltyCents > 0 (Schedule 1 Line 18 adjustment out of Tier 0 scope)',
          blockedFormIds: ['SCH_1'],
        },
      ],
      authorityRef: f1040Auth('Schedule 1 Line 18', 'IRC § 62(a)(9); Schedule 1 Line 18'),
    },
    {
      id: 'f1099int_box3',
      docType: '1099_INT',
      boxRef: '1099-INT Box 3',
      label: 'Interest on U.S. Savings Bonds and Treasury obligations',
      pointerPattern: '/income/interest1099/{i}/box3UsSavingsBondsTreasuryCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F1040', 'SCH_B'],
      targetFormLines: ['Form 1040 Line 2b', 'Schedule B Part I Line 1'],
      guardrails: [],
      authorityRef: f1040Auth('Form 1040 Line 2b', '31 U.S.C. § 3124(a); Form 1099-INT Box 3'),
    },
    {
      id: 'f1099int_box4',
      docType: '1099_INT',
      boxRef: '1099-INT Box 4',
      label: 'Federal income tax withheld',
      pointerPattern: '/income/interest1099/{i}/box4FedTaxWithheldCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F1040'],
      targetFormLines: ['Form 1040 Line 25b'],
      guardrails: [
        {
          lintCode: 'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED',
          severity: 'WARNING',
          condition: 'box4FedTaxWithheldCents > 0 requires downstream payer identity hydration before MeF filing',
        },
      ],
      authorityRef: f1040Auth('Form 1040 Line 25b', 'IRC § 3406; Form 1040 Instructions Line 25b'),
    },
    {
      id: 'f1099int_box6',
      docType: '1099_INT',
      boxRef: '1099-INT Box 6',
      label: 'Foreign tax paid',
      pointerPattern: '/income/interest1099/{i}/box6ForeignTaxPaidCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F1116', 'SCH_3'],
      targetFormLines: ['Form 1116 / Schedule 3 Line 1'],
      guardrails: [
        {
          lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
          severity: 'HARD_BLOCK',
          condition: 'box6ForeignTaxPaidCents > 0 triggers Foreign Tax Credit (Form 1116 / § 904(j) check)',
          blockedFormIds: ['F1116'],
        },
      ],
      authorityRef: f1040Auth('Form 1116 / Schedule 3 Line 1', 'IRC §§ 901, 904(j); Form 1099-INT Box 6'),
    },
    {
      id: 'f1099int_foreign_country',
      docType: '1099_INT',
      boxRef: '1099-INT Box 7 Country',
      label: 'Foreign country or U.S. possession ISO-2 code',
      pointerPattern: '/income/interest1099/{i}/foreignCountryCd',
      unit: 'IsoCountryCode',
      required: false,
      targetForms: ['F1116'],
      targetFormLines: ['Form 1116 Column'],
      guardrails: [],
      authorityRef: f1040Auth('Form 1116', 'IRC § 901(j); Form 1099-INT Box 7'),
    },
    {
      id: 'f1099int_box8',
      docType: '1099_INT',
      boxRef: '1099-INT Box 8',
      label: 'Tax-exempt interest',
      pointerPattern: '/income/interest1099/{i}/box8TaxExemptInterestCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F1040'],
      targetFormLines: ['Form 1040 Line 2a'],
      guardrails: [],
      authorityRef: f1040Auth('Form 1040 Line 2a', 'IRC § 103; Form 1040 Instructions Line 2a'),
    },
    {
      id: 'f1099int_box9',
      docType: '1099_INT',
      boxRef: '1099-INT Box 9',
      label: 'Specified private activity bond interest',
      pointerPattern: '/income/interest1099/{i}/box9SpecifiedPrivateActivityBondInterestCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F6251'],
      targetFormLines: ['Form 6251 Line 2g'],
      guardrails: [
        {
          lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
          severity: 'HARD_BLOCK',
          condition: 'box9SpecifiedPrivateActivityBondInterestCents > 0 triggers AMT Form 6251 Line 2g preference check',
          blockedFormIds: ['F6251'],
        },
      ],
      authorityRef: f1040Auth('Form 6251 Line 2g', 'IRC § 57(a)(5); Form 6251 Line 2g'),
    },
  ];
}

/** Default TY 2026 Form 1099-INT box catalog. */
export const F1099_INT_BOX_CATALOG: readonly BoxCatalogEntry[] = get1099IntBoxCatalog(TAX_YEAR);
