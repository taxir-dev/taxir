import { TAX_YEAR, type TaxYear } from '@taxir/core';
import { makeFormLineAuthority } from '../authorities.js';
import type { BoxCatalogEntry } from '../types.js';

/**
 * Returns the authoritative Form 1099-DIV box catalog mapping every leaf of `Dividends1099Schema`
 * to its RFC 6901 pointer pattern, unit semantics, Tier-1 `AuthorityRef`, and guardrails.
 */
export function get1099DivBoxCatalog(taxYear: TaxYear = TAX_YEAR): readonly BoxCatalogEntry[] {
  const f1040Auth = (line: string, citation: string) =>
    makeFormLineAuthority(taxYear, citation, line, 'form1040');

  return [
    {
      id: 'f1099div_payer_ref',
      docType: '1099_DIV',
      boxRef: '1099-DIV Payer Ref',
      label: 'Opaque dividend payer identifier',
      pointerPattern: '/income/dividends1099/{i}/payer_ref',
      unit: 'OpaqueRef',
      required: true,
      targetForms: ['F1040', 'SCH_B'],
      targetFormLines: ['Form 1040 Line 3b', 'Schedule B Part II Line 5'],
      guardrails: [],
      authorityRef: f1040Auth('Schedule B Part II', 'Form 1040 Schedule B Instructions; TaxIR Zero-Identity Ref'),
    },
    {
      id: 'f1099div_owner',
      docType: '1099_DIV',
      boxRef: '1099-DIV Owner Role',
      label: 'Slip owner role (TAXPAYER or SPOUSE)',
      pointerPattern: '/income/dividends1099/{i}/owner',
      unit: 'OwnerRole',
      required: false,
      targetForms: ['F1040', 'SCH_B'],
      targetFormLines: ['Form 1040 Line 3b'],
      guardrails: [],
      authorityRef: f1040Auth('Form 1040 Line 3b', 'Form 1040 Instructions Line 3b'),
    },
    {
      id: 'f1099div_box1a',
      docType: '1099_DIV',
      boxRef: '1099-DIV Box 1a',
      label: 'Total ordinary dividends',
      pointerPattern: '/income/dividends1099/{i}/box1aOrdinaryDividendsCents',
      unit: 'Cents',
      required: true,
      targetForms: ['F1040', 'SCH_B'],
      targetFormLines: ['Form 1040 Line 3b', 'Schedule B Part II Line 5'],
      guardrails: [],
      authorityRef: f1040Auth('Form 1040 Line 3b', 'IRC § 61(a)(7); Form 1040 Instructions Line 3b'),
    },
    {
      id: 'f1099div_box1b',
      docType: '1099_DIV',
      boxRef: '1099-DIV Box 1b',
      label: 'Qualified dividends',
      pointerPattern: '/income/dividends1099/{i}/box1bQualifiedDividendsCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F1040'],
      targetFormLines: ['Form 1040 Line 3a', 'Form 1040 Line 16 (QDCGTW)'],
      guardrails: [
        {
          lintCode: 'ERR_DIV_QUALIFIED_EXCEEDS_ORDINARY',
          severity: 'ERROR',
          condition: 'box1bQualifiedDividendsCents > box1aOrdinaryDividendsCents (routes positive qualified dividends through QDCGTW)',
        },
      ],
      authorityRef: f1040Auth('Form 1040 Line 3a', 'IRC § 1(h)(11); Form 1040 Instructions Line 3a & QDCGTW'),
    },
    {
      id: 'f1099div_box2a',
      docType: '1099_DIV',
      boxRef: '1099-DIV Box 2a',
      label: 'Total capital gain distributions',
      pointerPattern: '/income/dividends1099/{i}/box2aTotalCapitalGainDistributionsCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F1040'],
      targetFormLines: ['Form 1040 Line 7a', 'Form 1040 Line 16 (QDCGTW)'],
      guardrails: [],
      authorityRef: f1040Auth('Form 1040 Line 7a', 'IRC § 1(h); Form 1040 Instructions Line 7a (no Schedule D needed when Box 2b/2d = 0)'),
    },
    {
      id: 'f1099div_box2b',
      docType: '1099_DIV',
      boxRef: '1099-DIV Box 2b',
      label: 'Unrecaptured Section 1250 gain',
      pointerPattern: '/income/dividends1099/{i}/box2bUnrecapturedSec1250GainCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_D'],
      targetFormLines: ['Schedule D Line 19 / Schedule D Tax Worksheet'],
      guardrails: [
        {
          lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
          severity: 'HARD_BLOCK',
          condition: 'box2bUnrecapturedSec1250GainCents > 0 requires Schedule D & Schedule D Tax Worksheet',
          blockedFormIds: ['SCH_D'],
        },
      ],
      authorityRef: f1040Auth('Schedule D Line 19', 'IRC § 1(h)(6); Schedule D Tax Worksheet'),
    },
    {
      id: 'f1099div_box2d',
      docType: '1099_DIV',
      boxRef: '1099-DIV Box 2d',
      label: 'Section 1202 / Collectibles (28% rate) gain',
      pointerPattern: '/income/dividends1099/{i}/box2dCollectibles28PctGainCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_D'],
      targetFormLines: ['Schedule D Line 18 / Schedule D Tax Worksheet'],
      guardrails: [
        {
          lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
          severity: 'HARD_BLOCK',
          condition: 'box2dCollectibles28PctGainCents > 0 requires Schedule D & Schedule D Tax Worksheet',
          blockedFormIds: ['SCH_D'],
        },
      ],
      authorityRef: f1040Auth('Schedule D Line 18', 'IRC § 1(h)(4); Schedule D Tax Worksheet'),
    },
    {
      id: 'f1099div_box4',
      docType: '1099_DIV',
      boxRef: '1099-DIV Box 4',
      label: 'Federal income tax withheld',
      pointerPattern: '/income/dividends1099/{i}/box4FedTaxWithheldCents',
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
      id: 'f1099div_box5',
      docType: '1099_DIV',
      boxRef: '1099-DIV Box 5',
      label: 'Section 199A dividends',
      pointerPattern: '/income/dividends1099/{i}/box5Sec199ADividendsCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F8995'],
      targetFormLines: ['Form 8995 Line 6'],
      guardrails: [
        {
          lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
          severity: 'HARD_BLOCK',
          condition: 'box5Sec199ADividendsCents > 0 triggers Form 8995 QBI REIT dividend deduction',
          blockedFormIds: ['F8995'],
        },
      ],
      authorityRef: f1040Auth('Form 8995 Line 6', 'IRC § 199A(b)(1)(B); Form 8995 Instructions'),
    },
    {
      id: 'f1099div_box7',
      docType: '1099_DIV',
      boxRef: '1099-DIV Box 7',
      label: 'Foreign tax paid',
      pointerPattern: '/income/dividends1099/{i}/box7ForeignTaxPaidCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F1116', 'SCH_3'],
      targetFormLines: ['Form 1116 / Schedule 3 Line 1'],
      guardrails: [
        {
          lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
          severity: 'HARD_BLOCK',
          condition: 'box7ForeignTaxPaidCents > 0 triggers Foreign Tax Credit (Form 1116 / § 904(j) check)',
          blockedFormIds: ['F1116'],
        },
      ],
      authorityRef: f1040Auth('Form 1116 / Schedule 3 Line 1', 'IRC §§ 901, 904(j); Form 1099-DIV Box 7'),
    },
    {
      id: 'f1099div_foreign_country',
      docType: '1099_DIV',
      boxRef: '1099-DIV Box 8 Country',
      label: 'Foreign country or U.S. possession ISO-2 code',
      pointerPattern: '/income/dividends1099/{i}/foreignCountryCd',
      unit: 'IsoCountryCode',
      required: false,
      targetForms: ['F1116'],
      targetFormLines: ['Form 1116 Column'],
      guardrails: [],
      authorityRef: f1040Auth('Form 1116', 'IRC § 901(j); Form 1099-DIV Box 8'),
    },
    {
      id: 'f1099div_box12',
      docType: '1099_DIV',
      boxRef: '1099-DIV Box 12',
      label: 'Exempt-interest dividends',
      pointerPattern: '/income/dividends1099/{i}/box12ExemptInterestDividendsCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F1040'],
      targetFormLines: ['Form 1040 Line 2a'],
      guardrails: [],
      authorityRef: f1040Auth('Form 1040 Line 2a', 'IRC § 852(b)(5); Form 1040 Instructions Line 2a'),
    },
  ];
}

/** Default TY 2026 Form 1099-DIV box catalog. */
export const F1099_DIV_BOX_CATALOG: readonly BoxCatalogEntry[] = get1099DivBoxCatalog(TAX_YEAR);
