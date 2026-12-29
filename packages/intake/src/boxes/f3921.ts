import { TAX_YEAR, type TaxYear } from '@taxir/core';
import { makeFormLineAuthority } from '../authorities.js';
import type { BoxCatalogEntry } from '../types.js';

/** Canonical Form 3921 / IRC § 422 ISO exercise & disposition box catalog entry. */
export interface Form3921BoxCatalogEntry extends BoxCatalogEntry {
  readonly docType: 'FORM_3921';
}

/**
 * Returns the authoritative Form 3921 / IRC § 422 Incentive Stock Option box catalog mapping
 * zero-PII `IsoExercise3921Schema` fields (Boxes 1–5 + paired 1099-B / AMT basis tracking) to
 * RFC 6901 pointer patterns, units, Tier-1 `AuthorityRef` provenance, and guardrails.
 */
export function getForm3921BoxCatalog(
  taxYear: TaxYear = TAX_YEAR
): readonly Form3921BoxCatalogEntry[] {
  const f3921Auth = (line: string, citation: string) =>
    makeFormLineAuthority(taxYear, citation, line, 'form1040');

  return [
    {
      id: 'f3921_iso_ref',
      docType: 'FORM_3921',
      boxRef: 'Form 3921 ISO Ref',
      label: 'Opaque Form 3921 ISO exercise/disposition identifier',
      pointerPattern: '/income/isoExercises/{i}/iso_ref',
      unit: 'OpaqueRef',
      required: true,
      targetForms: ['F3921', 'F6251', 'F8949', 'SCH_D'],
      targetFormLines: ['Form 3921', 'Form 6251 Line 2i / 2k'],
      guardrails: [],
      authorityRef: f3921Auth('Form 3921', 'IRC § 422; Instructions for Forms 3921 and 3922'),
    },
    {
      id: 'f3921_employer_ref',
      docType: 'FORM_3921',
      boxRef: 'Form 3921 Employer Ref',
      label: 'Opaque employer identifier for W-2 Box 1 disqualifying disposition reconciliation',
      pointerPattern: '/income/isoExercises/{i}/employer_ref',
      unit: 'OpaqueRef',
      required: false,
      targetForms: ['F3921', 'SCH_1'],
      targetFormLines: ['Form 3921 Transferor', 'W-2 Box 1 Reconciliation'],
      guardrails: [
        {
          lintCode: 'WARN_FORM_3921_W2_ORDINARY_INCOME_MISMATCH',
          severity: 'WARNING',
          condition: 'Reported W-2 Box 1 disqualifying ordinary income differs from computed spread',
        },
      ],
      authorityRef: f3921Auth('Form 3921', 'Instructions for Forms 3921 and 3922'),
    },
    {
      id: 'f3921_payer_ref',
      docType: 'FORM_3921',
      boxRef: '1099-B Payer Ref',
      label: 'Opaque brokerage payer identifier for paired Form 1099-B sale',
      pointerPattern: '/income/isoExercises/{i}/payer_ref',
      unit: 'OpaqueRef',
      required: false,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Brokerage Ref'],
      guardrails: [],
      authorityRef: f3921Auth('Form 8949', 'Form 8949 Instructions'),
    },
    {
      id: 'f3921_owner',
      docType: 'FORM_3921',
      boxRef: 'Form 3921 Owner Role',
      label: 'Option holder role (TAXPAYER or SPOUSE)',
      pointerPattern: '/income/isoExercises/{i}/owner',
      unit: 'OwnerRole',
      required: false,
      targetForms: ['F3921', 'F6251'],
      targetFormLines: ['Form 3921', 'Form 6251'],
      guardrails: [],
      authorityRef: f3921Auth('Form 3921', 'IRC § 422'),
    },
    {
      id: 'f3921_date_option_granted',
      docType: 'FORM_3921',
      boxRef: 'Form 3921 Box 1',
      label: 'Date option granted (YYYY-MM-DD)',
      pointerPattern: '/income/isoExercises/{i}/dateOptionGranted',
      unit: 'IsoDate',
      required: true,
      targetForms: ['F3921', 'F6251', 'F8949'],
      targetFormLines: ['Form 3921 Box 1'],
      guardrails: [
        {
          lintCode: 'ERR_FORM_3921_INVALID_DATE_ORDER',
          severity: 'ERROR',
          condition: 'dateOptionExercised < dateOptionGranted',
          blockedFormIds: ['F3921'],
        },
      ],
      authorityRef: f3921Auth('Form 3921 Box 1', 'IRC § 422(a)(1); Form 3921 Box 1'),
    },
    {
      id: 'f3921_date_option_exercised',
      docType: 'FORM_3921',
      boxRef: 'Form 3921 Box 2',
      label: 'Date option exercised (YYYY-MM-DD)',
      pointerPattern: '/income/isoExercises/{i}/dateOptionExercised',
      unit: 'IsoDate',
      required: true,
      targetForms: ['F3921', 'F6251', 'F8949'],
      targetFormLines: ['Form 3921 Box 2'],
      guardrails: [
        {
          lintCode: 'ERR_FORM_3921_INVALID_DATE_ORDER',
          severity: 'ERROR',
          condition: 'dateOptionExercised < dateOptionGranted or dateSold < dateOptionExercised',
          blockedFormIds: ['F3921'],
        },
      ],
      authorityRef: f3921Auth('Form 3921 Box 2', 'IRC § 422(a)(1); Form 3921 Box 2'),
    },
    {
      id: 'f3921_exercise_price_per_share',
      docType: 'FORM_3921',
      boxRef: 'Form 3921 Box 3',
      label: 'Exercise price per share (integer cents)',
      pointerPattern: '/income/isoExercises/{i}/exercisePricePerShareCents',
      unit: 'Cents',
      required: true,
      targetForms: ['F3921', 'F6251', 'F8949'],
      targetFormLines: ['Form 3921 Box 3', 'Form 6251 Line 2i'],
      guardrails: [
        {
          lintCode: 'INFO_FORM_3921_ISO_AMT_PREFERENCE_APPLIED',
          severity: 'INFO',
          condition: 'Held ISO spread increases Form 6251 Line 2i AMTI',
        },
      ],
      authorityRef: f3921Auth('Form 3921 Box 3', 'IRC § 56(b)(3); Form 3921 Box 3'),
    },
    {
      id: 'f3921_exercise_date_fmv_per_share',
      docType: 'FORM_3921',
      boxRef: 'Form 3921 Box 4',
      label: 'Fair market value per share on exercise date (integer cents)',
      pointerPattern: '/income/isoExercises/{i}/exerciseDateFmvPerShareCents',
      unit: 'Cents',
      required: true,
      targetForms: ['F3921', 'F6251', 'F8949'],
      targetFormLines: ['Form 3921 Box 4', 'Form 6251 Line 2i'],
      guardrails: [
        {
          lintCode: 'INFO_FORM_3921_ISO_AMT_PREFERENCE_APPLIED',
          severity: 'INFO',
          condition: 'Held ISO spread increases Form 6251 Line 2i AMTI',
        },
      ],
      authorityRef: f3921Auth('Form 3921 Box 4', 'IRC § 56(b)(3); Form 3921 Box 4'),
    },
    {
      id: 'f3921_shares_transferred_micros',
      docType: 'FORM_3921',
      boxRef: 'Form 3921 Box 5',
      label: 'Number of shares transferred (micro-shares = shares * 1,000,000)',
      pointerPattern: '/income/isoExercises/{i}/sharesTransferredMicros',
      unit: 'MicroShares',
      required: true,
      targetForms: ['F3921', 'F6251', 'F8949'],
      targetFormLines: ['Form 3921 Box 5'],
      guardrails: [],
      authorityRef: f3921Auth('Form 3921 Box 5', 'IRC § 422; Form 3921 Box 5'),
    },
    {
      id: 'f3921_is_disposed_in_tax_year',
      docType: 'FORM_3921',
      boxRef: 'Paired 1099-B Sale Flag',
      label: 'Whether the ISO shares were sold during the tax year',
      pointerPattern: '/income/isoExercises/{i}/isDisposedInTaxYearInd',
      unit: 'boolean',
      required: false,
      targetForms: ['F3921', 'F6251', 'F8949', 'SCH_D'],
      targetFormLines: ['Form 6251 Line 2i / 2k', 'Form 8949'],
      guardrails: [],
      authorityRef: f3921Auth('Form 6251 Line 2i / 2k', 'IRC § 56(b)(3)'),
    },
    {
      id: 'f3921_date_sold',
      docType: 'FORM_3921',
      boxRef: '1099-B Box 1c',
      label: 'Date ISO shares were sold (YYYY-MM-DD; required when disposed)',
      pointerPattern: '/income/isoExercises/{i}/dateSold',
      unit: 'IsoDate',
      required: false,
      targetForms: ['F3921', 'F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Column (c)'],
      guardrails: [],
      authorityRef: f3921Auth('Form 8949 Column (c)', 'IRC § 422; Form 8949 Instructions'),
    },
    {
      id: 'f3921_proceeds_cents',
      docType: 'FORM_3921',
      boxRef: '1099-B Box 1d',
      label: 'Sale proceeds in integer cents (required when disposed)',
      pointerPattern: '/income/isoExercises/{i}/proceedsCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F3921', 'F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Column (d)'],
      guardrails: [],
      authorityRef: f3921Auth('Form 8949 Column (d)', 'IRC § 422; Form 8949 Instructions'),
    },
    {
      id: 'f3921_prior_year_amt_basis_recognized',
      docType: 'FORM_3921',
      boxRef: 'AMT Basis Adjustment Flag',
      label: 'Prior-year ISO exercise AMT basis already recognized (drives negative Form 6251 Line 2k)',
      pointerPattern: '/income/isoExercises/{i}/exercisedInPriorYearAmtBasisAlreadyRecognizedInd',
      unit: 'boolean',
      required: false,
      targetForms: ['F3921', 'F6251'],
      targetFormLines: ['Form 6251 Line 2k'],
      guardrails: [
        {
          lintCode: 'INFO_FORM_3921_ISO_AMT_PREFERENCE_APPLIED',
          severity: 'INFO',
          condition: 'Prior-year AMT basis reversal emits negative Form 6251 Line 2k adjustment',
        },
      ],
      authorityRef: f3921Auth('Form 6251 Line 2k', 'IRC § 56(b)(3); Form 6251 Instructions'),
    },
  ];
}

export const F3921_BOX_CATALOG: readonly Form3921BoxCatalogEntry[] = getForm3921BoxCatalog(TAX_YEAR);
