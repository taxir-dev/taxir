import { TAX_YEAR, type TaxYear } from '@taxir/core';
import { makeFormLineAuthority } from '../authorities.js';
import type { BoxCatalogEntry } from '../types.js';

/** Canonical Form 3922 / ESPP box catalog entry. */
export interface Form3922BoxCatalogEntry extends BoxCatalogEntry {
  readonly docType: 'FORM_3922';
}

/**
 * Returns the authoritative Form 3922 / IRC § 423 ESPP box catalog mapping 100% of
 * `EsppDispositionSchema` leaf paths (21 fields) to RFC 6901 pointer patterns, units,
 * Tier-1 `AuthorityRef` provenance, and validation guardrails.
 */
export function getForm3922BoxCatalog(
  taxYear: TaxYear = TAX_YEAR
): readonly Form3922BoxCatalogEntry[] {
  const f3922Auth = (line: string, citation: string) =>
    makeFormLineAuthority(taxYear, citation, line, 'form3922');
  const f8949Auth = (line: string, citation: string) =>
    makeFormLineAuthority(taxYear, citation, line, 'form8949');
  const sch1Auth = (line: string, citation: string) =>
    makeFormLineAuthority(taxYear, citation, line, 'form1040');

  return [
    {
      id: 'f3922_espp_ref',
      docType: 'FORM_3922',
      boxRef: 'Form 3922 ESPP Ref',
      label: 'Opaque ESPP disposition identifier',
      pointerPattern: '/income/esppDispositions/{i}/espp_ref',
      unit: 'OpaqueRef',
      required: true,
      targetForms: ['F3922', 'F8949', 'SCH_D'],
      targetFormLines: ['Form 3922', 'Form 8949 Row Ref'],
      guardrails: [],
      authorityRef: f3922Auth(
        'Form 3922',
        'Instructions for Forms 3921 and 3922; TaxIR Zero-Identity ESPP Ref'
      ),
    },
    {
      id: 'f3922_employer_ref',
      docType: 'FORM_3922',
      boxRef: 'Form 3922 Employer Ref',
      label: 'Opaque employer identifier for W-2 Box 1 reconciliation',
      pointerPattern: '/income/esppDispositions/{i}/employer_ref',
      unit: 'OpaqueRef',
      required: false,
      targetForms: ['F3922', 'SCH_1'],
      targetFormLines: ['Form 3922 Transferor', 'W-2 Box 1 Reconciliation'],
      guardrails: [
        {
          lintCode: 'WARN_ESPP_W2_ORDINARY_INCOME_MISMATCH',
          severity: 'WARNING',
          condition:
            'Matching W-2 Box 1 wages for employer_ref are less than computed ESPP ordinary income',
        },
      ],
      authorityRef: f3922Auth(
        'Form 3922',
        'Instructions for Forms 3921 and 3922 (Corporation Transferring Stock)'
      ),
    },
    {
      id: 'f3922_payer_ref',
      docType: 'FORM_3922',
      boxRef: '1099-B Payer Ref',
      label: 'Opaque brokerage payer identifier for paired Form 1099-B sale',
      pointerPattern: '/income/esppDispositions/{i}/payer_ref',
      unit: 'OpaqueRef',
      required: false,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Brokerage Ref'],
      guardrails: [],
      authorityRef: f8949Auth(
        'Form 8949',
        'Form 8949 Instructions; TaxIR Zero-Identity Payer Ref'
      ),
    },
    {
      id: 'f3922_owner',
      docType: 'FORM_3922',
      boxRef: 'Form 3922 Owner Role',
      label: 'Disposition owner role (TAXPAYER or SPOUSE)',
      pointerPattern: '/income/esppDispositions/{i}/owner',
      unit: 'OwnerRole',
      required: false,
      targetForms: ['F3922', 'F8949', 'SCH_D', 'SCH_1'],
      targetFormLines: ['Form 3922', 'Schedule D', 'Schedule 1 Line 8k'],
      guardrails: [],
      authorityRef: f3922Auth('Form 3922', 'Instructions for Forms 3921 and 3922'),
    },
    {
      id: 'f3922_security_symbol_or_desc',
      docType: 'FORM_3922',
      boxRef: '1099-B Box 1a',
      label: 'Ticker symbol or security description for Form 8949 Column (a)',
      pointerPattern: '/income/esppDispositions/{i}/securitySymbolOrDesc',
      unit: 'Text',
      required: false,
      targetForms: ['F8949'],
      targetFormLines: ['Form 8949 Column (a)'],
      guardrails: [],
      authorityRef: f8949Auth('Form 8949 Column (a)', 'Form 8949 Instructions Column (a)'),
    },
    {
      id: 'f3922_date_option_granted',
      docType: 'FORM_3922',
      boxRef: 'Form 3922 Box 1',
      label: 'Date option was granted (YYYY-MM-DD)',
      pointerPattern: '/income/esppDispositions/{i}/dateOptionGranted',
      unit: 'IsoDate',
      required: true,
      targetForms: ['F3922', 'F8949', 'SCH_D'],
      targetFormLines: ['Form 3922 Box 1'],
      guardrails: [
        {
          lintCode: 'ERR_ESPP_INVALID_DATE_ORDER',
          severity: 'ERROR',
          condition: 'dateOptionExercised < dateOptionGranted',
        },
      ],
      authorityRef: f3922Auth(
        'Form 3922 Box 1',
        'IRC § 423(a)(1); Instructions for Forms 3921 and 3922 Box 1'
      ),
    },
    {
      id: 'f3922_date_option_exercised',
      docType: 'FORM_3922',
      boxRef: 'Form 3922 Box 2',
      label: 'Date option was exercised / shares purchased (YYYY-MM-DD)',
      pointerPattern: '/income/esppDispositions/{i}/dateOptionExercised',
      unit: 'IsoDate',
      required: true,
      targetForms: ['F3922', 'F8949', 'SCH_D'],
      targetFormLines: ['Form 3922 Box 2', 'Form 8949 Column (b)'],
      guardrails: [
        {
          lintCode: 'ERR_ESPP_INVALID_DATE_ORDER',
          severity: 'ERROR',
          condition:
            'dateOptionExercised < dateOptionGranted or transferDate < dateOptionExercised or dateSold < transferDate',
        },
      ],
      authorityRef: f3922Auth(
        'Form 3922 Box 2',
        'IRC § 423(a)(1); Instructions for Forms 3921 and 3922 Box 2'
      ),
    },
    {
      id: 'f3922_date_legal_title_transferred',
      docType: 'FORM_3922',
      boxRef: 'Form 3922 Box 7',
      label: 'Date legal title was transferred (defaults to Box 2 if omitted)',
      pointerPattern: '/income/esppDispositions/{i}/dateLegalTitleTransferred',
      unit: 'IsoDate',
      required: false,
      targetForms: ['F3922', 'SCH_D'],
      targetFormLines: ['Form 3922 Box 7'],
      guardrails: [
        {
          lintCode: 'ERR_ESPP_INVALID_DATE_ORDER',
          severity: 'ERROR',
          condition: 'dateLegalTitleTransferred < dateOptionExercised or dateSold < dateLegalTitleTransferred',
        },
      ],
      authorityRef: f3922Auth(
        'Form 3922 Box 7',
        'IRC § 423(a)(1); Instructions for Forms 3921 and 3922 Box 7'
      ),
    },
    {
      id: 'f3922_date_sold',
      docType: 'FORM_3922',
      boxRef: '1099-B Box 1c',
      label: 'Date shares were sold or disposed of (YYYY-MM-DD)',
      pointerPattern: '/income/esppDispositions/{i}/dateSold',
      unit: 'IsoDate',
      required: true,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Column (c)'],
      guardrails: [
        {
          lintCode: 'ERR_ESPP_INVALID_DATE_ORDER',
          severity: 'ERROR',
          condition: 'dateSold < transferDate',
        },
      ],
      authorityRef: f8949Auth('Form 8949 Column (c)', 'Form 8949 Instructions Column (c)'),
    },
    {
      id: 'f3922_grant_date_fmv_per_share_cents',
      docType: 'FORM_3922',
      boxRef: 'Form 3922 Box 3',
      label: 'Fair market value per share on grant date (cents)',
      pointerPattern: '/income/esppDispositions/{i}/grantDateFmvPerShareCents',
      unit: 'Cents',
      required: true,
      targetForms: ['F3922', 'F8949', 'SCH_1'],
      targetFormLines: ['Form 3922 Box 3'],
      guardrails: [
        {
          lintCode: 'WARN_ESPP_DISCOUNT_EXCEEDS_15_PCT',
          severity: 'WARNING',
          condition: 'Purchase discount exceeds statutory 15% cap under IRC § 423(b)(6)',
        },
      ],
      authorityRef: f3922Auth(
        'Form 3922 Box 3',
        'IRC § 423(c); Instructions for Forms 3921 and 3922 Box 3'
      ),
    },
    {
      id: 'f3922_exercise_date_fmv_per_share_cents',
      docType: 'FORM_3922',
      boxRef: 'Form 3922 Box 4',
      label: 'Fair market value per share on exercise date (cents)',
      pointerPattern: '/income/esppDispositions/{i}/exerciseDateFmvPerShareCents',
      unit: 'Cents',
      required: true,
      targetForms: ['F3922', 'F8949', 'SCH_1'],
      targetFormLines: ['Form 3922 Box 4'],
      guardrails: [
        {
          lintCode: 'WARN_ESPP_DISCOUNT_EXCEEDS_15_PCT',
          severity: 'WARNING',
          condition: 'Purchase discount exceeds statutory 15% cap under IRC § 423(b)(6)',
        },
      ],
      authorityRef: f3922Auth(
        'Form 3922 Box 4',
        'IRC § 421(b); Instructions for Forms 3921 and 3922 Box 4'
      ),
    },
    {
      id: 'f3922_exercise_price_per_share_cents',
      docType: 'FORM_3922',
      boxRef: 'Form 3922 Box 5',
      label: 'Exercise (purchase) price paid per share (cents)',
      pointerPattern: '/income/esppDispositions/{i}/exercisePricePerShareCents',
      unit: 'Cents',
      required: true,
      targetForms: ['F3922', 'F8949', 'SCH_1'],
      targetFormLines: ['Form 3922 Box 5'],
      guardrails: [
        {
          lintCode: 'WARN_ESPP_DISCOUNT_EXCEEDS_15_PCT',
          severity: 'WARNING',
          condition: 'Exercise price reflects a discount exceeding 15% of lower FMV',
        },
      ],
      authorityRef: f3922Auth(
        'Form 3922 Box 5',
        'IRC § 423(b)(6), § 423(c); Instructions for Forms 3921 and 3922 Box 5'
      ),
    },
    {
      id: 'f3922_box8_grant_date_exercise_price_per_share_cents',
      docType: 'FORM_3922',
      boxRef: 'Form 3922 Box 8',
      label: 'Exercise price per share determined as if option exercised on grant date (cents)',
      pointerPattern: '/income/esppDispositions/{i}/box8GrantDateExercisePricePerShareCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F3922', 'F8949', 'SCH_1'],
      targetFormLines: ['Form 3922 Box 8'],
      guardrails: [
        {
          lintCode: 'WARN_ESPP_DISCOUNT_EXCEEDS_15_PCT',
          severity: 'WARNING',
          condition: 'Box 8 price reflects a discount exceeding 15% of grant-date FMV',
        },
      ],
      authorityRef: f3922Auth(
        'Form 3922 Box 8',
        'IRC § 423(c); Instructions for Forms 3921 and 3922 Box 8'
      ),
    },
    {
      id: 'f3922_shares_sold_micros',
      docType: 'FORM_3922',
      boxRef: 'Form 3922 Box 6 (Sold)',
      label: 'Number of shares sold in micro-shares (1_000_000 = 1.000000 share)',
      pointerPattern: '/income/esppDispositions/{i}/sharesSoldMicros',
      unit: 'MicroShares',
      required: true,
      targetForms: ['F3922', 'F8949', 'SCH_1'],
      targetFormLines: ['Form 3922 Box 6'],
      guardrails: [],
      authorityRef: f3922Auth(
        'Form 3922 Box 6',
        'Instructions for Forms 3921 and 3922 Box 6 (Number of Shares Transferred)'
      ),
    },
    {
      id: 'f3922_proceeds_cents',
      docType: 'FORM_3922',
      boxRef: '1099-B Box 1d',
      label: 'Gross sale proceeds for ESPP shares sold (cents)',
      pointerPattern: '/income/esppDispositions/{i}/proceedsCents',
      unit: 'Cents',
      required: true,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Column (d)'],
      guardrails: [],
      authorityRef: f8949Auth('Form 8949 Column (d)', 'Form 8949 Instructions Column (d)'),
    },
    {
      id: 'f3922_received_form_1099b_ind',
      docType: 'FORM_3922',
      boxRef: 'Form 8949 Box Indicator',
      label: 'Whether taxpayer received Form 1099-B for the ESPP sale',
      pointerPattern: '/income/esppDispositions/{i}/receivedForm1099BInd',
      unit: 'boolean',
      required: false,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Boxes A–F'],
      guardrails: [
        {
          lintCode: 'WARN_ESPP_MISSING_1099B_REPORTED_BASIS',
          severity: 'WARNING',
          condition:
            'receivedForm1099BInd && basisReportedToIrsInd && reported1099BCostBasisCents === undefined',
        },
      ],
      authorityRef: f8949Auth(
        'Form 8949 Boxes A–F',
        'Form 8949 Instructions (Choosing the Correct Box)'
      ),
    },
    {
      id: 'f3922_basis_reported_to_irs_ind',
      docType: 'FORM_3922',
      boxRef: '1099-B Box 12',
      label: 'Whether cost basis was reported to the IRS on Form 1099-B (covered lot)',
      pointerPattern: '/income/esppDispositions/{i}/basisReportedToIrsInd',
      unit: 'boolean',
      required: false,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Boxes A/B/D/E'],
      guardrails: [
        {
          lintCode: 'WARN_ESPP_MISSING_1099B_REPORTED_BASIS',
          severity: 'WARNING',
          condition:
            'receivedForm1099BInd && basisReportedToIrsInd && reported1099BCostBasisCents === undefined',
        },
      ],
      authorityRef: f8949Auth(
        'Form 8949 Boxes A/B/D/E',
        'Form 8949 Instructions (Covered vs. Noncovered Securities)'
      ),
    },
    {
      id: 'f3922_reported_1099b_cost_basis_cents',
      docType: 'FORM_3922',
      boxRef: '1099-B Box 1e',
      label: 'Cost or other basis reported by broker on Form 1099-B (cents)',
      pointerPattern: '/income/esppDispositions/{i}/reported1099BCostBasisCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Column (e)', 'Form 8949 Column (g) Code B'],
      guardrails: [
        {
          lintCode: 'WARN_ESPP_MISSING_1099B_REPORTED_BASIS',
          severity: 'WARNING',
          condition:
            'Omitted on a covered Form 1099-B sale (defaults Column (e) to raw purchase cost)',
        },
      ],
      authorityRef: f8949Auth(
        'Form 8949 Columns (e)–(g), Code B',
        'Form 8949 Instructions (Code B — Basis Reported on Form 1099-B Is Incorrect)'
      ),
    },
    {
      id: 'f3922_wash_sale_disallowed_cents',
      docType: 'FORM_3922',
      boxRef: '1099-B Box 1g',
      label: 'Wash sale loss disallowed under IRC § 1091 (cents)',
      pointerPattern: '/income/esppDispositions/{i}/washSaleDisallowedCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Column (f) Code W', 'Form 8949 Column (g)'],
      guardrails: [],
      authorityRef: f8949Auth(
        'Form 8949 Columns (f)–(g), Code W',
        'IRC § 1091; Form 8949 Instructions Code W'
      ),
    },
    {
      id: 'f3922_ordinary_income_included_in_w2_box1_ind',
      docType: 'FORM_3922',
      boxRef: 'W-2 Box 1 Reconciliation',
      label: 'Whether ESPP ordinary income is already included in W-2 Box 1 wages',
      pointerPattern: '/income/esppDispositions/{i}/ordinaryIncomeIncludedInW2Box1Ind',
      unit: 'boolean',
      required: false,
      targetForms: ['SCH_1', 'F1040'],
      targetFormLines: ['Schedule 1 Line 8k', 'Form 1040 Line 8'],
      guardrails: [
        {
          lintCode: 'INFO_ESPP_SCHEDULE_1_LINE_8K_APPLIED',
          severity: 'INFO',
          condition: 'ordinaryIncomeIncludedInW2Box1Ind === false and ordinary income > 0',
        },
        {
          lintCode: 'WARN_ESPP_W2_ORDINARY_INCOME_MISMATCH',
          severity: 'WARNING',
          condition:
            'ordinaryIncomeIncludedInW2Box1Ind === true with mismatching W-2 ordinary income',
        },
      ],
      authorityRef: sch1Auth(
        'Schedule 1 Line 8k',
        'IRC § 423(c), § 421(b); Form 1040 Instructions Schedule 1 Line 8k'
      ),
    },
    {
      id: 'f3922_w2_box1_reported_ordinary_income_cents',
      docType: 'FORM_3922',
      boxRef: 'W-2 Box 1 (ESPP Amount)',
      label: 'Employer-reported ESPP ordinary income included in W-2 Box 1 (cents)',
      pointerPattern: '/income/esppDispositions/{i}/w2Box1ReportedOrdinaryIncomeCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_1', 'F1040'],
      targetFormLines: ['Schedule 1 Line 8k Reconciliation'],
      guardrails: [
        {
          lintCode: 'WARN_ESPP_W2_ORDINARY_INCOME_MISMATCH',
          severity: 'WARNING',
          condition:
            'Differs from computed IRC § 423 ordinary income by more than $1.00 when included in W-2 Box 1',
        },
      ],
      authorityRef: sch1Auth(
        'Schedule 1 Line 8k',
        'IRC § 423(c), § 421(b); Form 1040 Instructions Schedule 1 Line 8k'
      ),
    },
  ];
}

/** Default TY 2026 Form 3922 / ESPP box catalog. */
export const F3922_BOX_CATALOG: readonly Form3922BoxCatalogEntry[] = getForm3922BoxCatalog(TAX_YEAR);
