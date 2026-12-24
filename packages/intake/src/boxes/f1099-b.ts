import {
  TAX_YEAR,
  type AuthorityRef,
  type FormId,
  type LintCode,
  type LintSeverity,
  type TaxYear,
} from '@taxir/core';
import { makeFormLineAuthority } from '../authorities.js';
import type { BoxUnitSemantic } from '../types.js';

/** Extended unit semantics for Form 1099-B / Form 8949 lot fields. */
export type Form1099BBoxUnitSemantic =
  | BoxUnitSemantic
  | 'IsoDate'
  | 'Form8949Box'
  | 'CapitalGainTerm'
  | 'CapitalAssetClass'
  | 'Text';

/** Guardrail trigger attached to a Form 1099-B / Form 8949 box catalog entry. */
export interface Form1099BBoxGuardrailTrigger {
  readonly lintCode: LintCode;
  readonly severity: LintSeverity;
  readonly condition: string;
  readonly blockedFormIds?: readonly FormId[];
  readonly triggerCodes?: readonly string[];
}

/** Canonical mapping from a Form 1099-B / Form 8949 leaf to its RFC 6901 pointer pattern. */
export interface Form1099BBoxCatalogEntry {
  readonly id: string;
  readonly docType: '1099_B';
  readonly boxRef: string;
  readonly label: string;
  readonly pointerPattern: string;
  readonly unit: Form1099BBoxUnitSemantic;
  readonly required: boolean;
  readonly targetForms: readonly FormId[];
  readonly targetFormLines: readonly string[];
  readonly guardrails: readonly Form1099BBoxGuardrailTrigger[];
  readonly authorityRef: AuthorityRef;
}

/**
 * Returns the authoritative Form 1099-B / Form 8949 box catalog mapping 100% of
 * `CapitalAssetsSliceSchema` leaf paths to RFC 6901 pointer patterns, units,
 * Tier-1 `AuthorityRef` provenance, and validation guardrails.
 */
export function get1099BBoxCatalog(
  taxYear: TaxYear = TAX_YEAR
): readonly Form1099BBoxCatalogEntry[] {
  const f8949Auth = (line: string, citation: string) =>
    makeFormLineAuthority(taxYear, citation, line, 'form1040');

  return [
    {
      id: 'f1099b_lot_ref',
      docType: '1099_B',
      boxRef: '1099-B Lot Ref',
      label: 'Opaque capital asset lot identifier',
      pointerPattern: '/income/capitalAssets/lots/{i}/lot_ref',
      unit: 'OpaqueRef',
      required: true,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Row Ref'],
      guardrails: [],
      authorityRef: f8949Auth(
        'Form 8949',
        'Form 8949 Instructions; TaxIR Zero-Identity Lot Ref'
      ),
    },
    {
      id: 'f1099b_payer_ref',
      docType: '1099_B',
      boxRef: '1099-B Payer Ref',
      label: 'Opaque brokerage payer identifier',
      pointerPattern: '/income/capitalAssets/lots/{i}/payer_ref',
      unit: 'OpaqueRef',
      required: false,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Brokerage Ref'],
      guardrails: [],
      authorityRef: f8949Auth(
        'Form 8949',
        'Form 1099-B Instructions; TaxIR Zero-Identity Payer Ref'
      ),
    },
    {
      id: 'f1099b_owner',
      docType: '1099_B',
      boxRef: '1099-B Owner Role',
      label: 'Lot owner role (TAXPAYER or SPOUSE)',
      pointerPattern: '/income/capitalAssets/lots/{i}/owner',
      unit: 'OwnerRole',
      required: false,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: ['Schedule D'],
      guardrails: [],
      authorityRef: f8949Auth('Schedule D', 'Form 1040 Schedule D Instructions'),
    },
    {
      id: 'f1099b_box_category',
      docType: '1099_B',
      boxRef: 'Form 8949 Box (A–F)',
      label: 'Form 8949 reporting checkbox category (A–C short-term, D–F long-term)',
      pointerPattern: '/income/capitalAssets/lots/{i}/boxCategory',
      unit: 'Form8949Box',
      required: true,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: [
        'Form 8949 Boxes A–F',
        'Schedule D Lines 1a/1b/2/3 & 8a/8b/9/10',
      ],
      guardrails: [
        {
          lintCode: 'ERR_F8949_BOX_TERM_MISMATCH',
          severity: 'ERROR',
          condition: 'Boxes A–C require SHORT_TERM; Boxes D–F require LONG_TERM',
        },
      ],
      authorityRef: f8949Auth(
        'Form 8949 Part I / Part II',
        'Form 8949 Instructions (Checkboxes A–F); Schedule D Lines 1a–3 & 8a–10'
      ),
    },
    {
      id: 'f1099b_term',
      docType: '1099_B',
      boxRef: '1099-B Box 2 Term',
      label: 'Holding-period classification (SHORT_TERM vs LONG_TERM)',
      pointerPattern: '/income/capitalAssets/lots/{i}/term',
      unit: 'CapitalGainTerm',
      required: true,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Part I / Part II', 'Schedule D Part I / Part II'],
      guardrails: [
        {
          lintCode: 'ERR_F8949_BOX_TERM_MISMATCH',
          severity: 'ERROR',
          condition: 'term must match Form 8949 boxCategory (A–C SHORT_TERM, D–F LONG_TERM)',
        },
      ],
      authorityRef: f8949Auth(
        'Schedule D Part I / Part II',
        'IRC § 1222; Form 1099-B Box 2; Schedule D Instructions'
      ),
    },
    {
      id: 'f1099b_asset_class',
      docType: '1099_B',
      boxRef: '1099-B Asset Class',
      label: 'Non-PII capital asset category tag (equity, crypto, collectible, qsbs, real_estate, other)',
      pointerPattern: '/income/capitalAssets/lots/{i}/assetClass',
      unit: 'CapitalAssetClass',
      required: false,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Column (a)'],
      guardrails: [],
      authorityRef: f8949Auth(
        'Form 8949 Column (a)',
        'IRC § 1(h); Form 8949 Instructions Column (a)'
      ),
    },
    {
      id: 'f1099b_box1a_desc',
      docType: '1099_B',
      boxRef: '1099-B Box 1a',
      label: 'Description of property / security symbol (Form 8949 Column (a))',
      pointerPattern: '/income/capitalAssets/lots/{i}/securitySymbolOrDesc',
      unit: 'Text',
      required: false,
      targetForms: ['F8949'],
      targetFormLines: ['Form 8949 Column (a)'],
      guardrails: [],
      authorityRef: f8949Auth(
        'Form 8949 Column (a)',
        'Form 1099-B Box 1a; Form 8949 Instructions Column (a)'
      ),
    },
    {
      id: 'f1099b_box1b_date_acquired',
      docType: '1099_B',
      boxRef: '1099-B Box 1b',
      label: 'Date acquired (ISO YYYY-MM-DD, Form 8949 Column (b))',
      pointerPattern: '/income/capitalAssets/lots/{i}/dateAcquired',
      unit: 'IsoDate',
      required: false,
      targetForms: ['F8949'],
      targetFormLines: ['Form 8949 Column (b)'],
      guardrails: [],
      authorityRef: f8949Auth(
        'Form 8949 Column (b)',
        'Form 1099-B Box 1b; Form 8949 Instructions Column (b)'
      ),
    },
    {
      id: 'f1099b_box1c_date_sold',
      docType: '1099_B',
      boxRef: '1099-B Box 1c',
      label: 'Date sold or disposed (ISO YYYY-MM-DD, Form 8949 Column (c))',
      pointerPattern: '/income/capitalAssets/lots/{i}/dateSold',
      unit: 'IsoDate',
      required: true,
      targetForms: ['F8949'],
      targetFormLines: ['Form 8949 Column (c)'],
      guardrails: [],
      authorityRef: f8949Auth(
        'Form 8949 Column (c)',
        'Form 1099-B Box 1c; Form 8949 Instructions Column (c)'
      ),
    },
    {
      id: 'f1099b_various_acquired',
      docType: '1099_B',
      boxRef: 'Form 8949 VARIOUS',
      label: 'Indicates multiple acquisition dates ("VARIOUS") for Column (b)',
      pointerPattern: '/income/capitalAssets/lots/{i}/isVariousAcquiredDtInd',
      unit: 'boolean',
      required: false,
      targetForms: ['F8949'],
      targetFormLines: ['Form 8949 Column (b)'],
      guardrails: [],
      authorityRef: f8949Auth(
        'Form 8949 Column (b)',
        'Form 8949 Instructions Column (b) — VARIOUS Indicator'
      ),
    },
    {
      id: 'f1099b_box1d_proceeds',
      docType: '1099_B',
      boxRef: '1099-B Box 1d',
      label: 'Proceeds (gross sales price less commissions/option premiums)',
      pointerPattern: '/income/capitalAssets/lots/{i}/proceedsCents',
      unit: 'Cents',
      required: true,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Column (d)', 'Schedule D Column (d)'],
      guardrails: [],
      authorityRef: f8949Auth(
        'Form 8949 Column (d)',
        'IRC § 1001; Form 1099-B Box 1d; Form 8949 Instructions Column (d)'
      ),
    },
    {
      id: 'f1099b_box1e_basis',
      docType: '1099_B',
      boxRef: '1099-B Box 1e',
      label: 'Cost or other basis',
      pointerPattern: '/income/capitalAssets/lots/{i}/costBasisCents',
      unit: 'Cents',
      required: true,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Column (e)', 'Schedule D Column (e)'],
      guardrails: [
        {
          lintCode: 'WARN_F8949_ZERO_BASIS_EQUITY_LOT',
          severity: 'WARNING',
          condition:
            'assetClass === "equity" && proceedsCents > 0 && costBasisCents === 0 && adjustmentAmtCents === 0',
        },
      ],
      authorityRef: f8949Auth(
        'Form 8949 Column (e)',
        'IRC § 1012; Form 1099-B Box 1e; Form 8949 Instructions Column (e)'
      ),
    },
    {
      id: 'f1099b_adj_codes',
      docType: '1099_B',
      boxRef: 'Form 8949 Column (f)',
      label: 'Adjustment code(s) (e.g., W wash sale, B basis adjustment, M Exception 2 summary)',
      pointerPattern: '/income/capitalAssets/lots/{i}/adjustmentCodes/{j}',
      unit: 'BoxCode',
      required: false,
      targetForms: ['F8949'],
      targetFormLines: ['Form 8949 Column (f)'],
      guardrails: [
        {
          lintCode: 'ERR_F8949_WASH_SALE_NEGATIVE_ADJUSTMENT',
          severity: 'ERROR',
          condition: 'Code "W" requires adjustmentAmtCents >= 0',
          triggerCodes: ['W'],
        },
        {
          lintCode: 'INFO_F8949_EXCEPTION_2_STATEMENT_REQUIRED',
          severity: 'INFO',
          condition: 'Non-Exception-1 lots > 25 emit summary code "M" with attached PDF statement',
          triggerCodes: ['M'],
        },
      ],
      authorityRef: f8949Auth(
        'Form 8949 Column (f)',
        'Form 8949 Instructions Columns (f)–(g) Codes W, M, B'
      ),
    },
    {
      id: 'f1099b_box1g_adjustment_amt',
      docType: '1099_B',
      boxRef: '1099-B Box 1g / Col (g)',
      label: 'Amount of adjustment to gain or loss (wash sale loss disallowed, basis correction)',
      pointerPattern: '/income/capitalAssets/lots/{i}/adjustmentAmtCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F8949', 'SCH_D'],
      targetFormLines: ['Form 8949 Column (g)', 'Schedule D Column (g)'],
      guardrails: [
        {
          lintCode: 'ERR_F8949_WASH_SALE_NEGATIVE_ADJUSTMENT',
          severity: 'ERROR',
          condition: 'adjustmentCodes includes "W" and adjustmentAmtCents < 0',
        },
      ],
      authorityRef: f8949Auth(
        'Form 8949 Column (g)',
        'IRC § 1091; Form 1099-B Box 1g; Form 8949 Instructions Column (g)'
      ),
    },
    {
      id: 'f1099b_unrecaptured_sec1250',
      docType: '1099_B',
      boxRef: 'Sch D Line 19 (§ 1250)',
      label: 'Unrecaptured Section 1250 gain (25% maximum rate bucket)',
      pointerPattern: '/income/capitalAssets/lots/{i}/unrecapturedSec1250GainCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_D'],
      targetFormLines: ['Schedule D Line 19', 'Schedule D Tax Worksheet Line 35'],
      guardrails: [
        {
          lintCode: 'ERR_F8949_SPECIAL_RATE_BUCKET_SHORT_TERM',
          severity: 'ERROR',
          condition: 'unrecapturedSec1250GainCents > 0 requires term === "LONG_TERM"',
        },
        {
          lintCode: 'INFO_SCH_D_TAX_WORKSHEET_REQUIRED',
          severity: 'INFO',
          condition: 'unrecapturedSec1250GainCents > 0 routes through Schedule D Tax Worksheet',
        },
      ],
      authorityRef: f8949Auth(
        'Schedule D Line 19',
        'IRC § 1(h)(6); Schedule D Unrecaptured Section 1250 Gain Worksheet'
      ),
    },
    {
      id: 'f1099b_collectibles_28pct',
      docType: '1099_B',
      boxRef: 'Sch D Line 18 (28%)',
      label: 'Collectibles / § 1202 (28% maximum rate) gain',
      pointerPattern: '/income/capitalAssets/lots/{i}/collectibles28PctGainCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_D'],
      targetFormLines: ['Schedule D Line 18', 'Schedule D Tax Worksheet Line 42'],
      guardrails: [
        {
          lintCode: 'ERR_F8949_SPECIAL_RATE_BUCKET_SHORT_TERM',
          severity: 'ERROR',
          condition: 'collectibles28PctGainCents > 0 requires term === "LONG_TERM"',
        },
        {
          lintCode: 'INFO_SCH_D_TAX_WORKSHEET_REQUIRED',
          severity: 'INFO',
          condition: 'collectibles28PctGainCents > 0 routes through Schedule D Tax Worksheet',
        },
      ],
      authorityRef: f8949Auth(
        'Schedule D Line 18',
        'IRC § 1(h)(4); Schedule D 28% Rate Gain Worksheet'
      ),
    },
    {
      id: 'schd_prior_st_carryover',
      docType: '1099_B',
      boxRef: 'Schedule D Line 6',
      label: 'Prior-year short-term capital loss carryover',
      pointerPattern: '/income/capitalAssets/priorShortTermLossCarryoverCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_D'],
      targetFormLines: ['Schedule D Line 6'],
      guardrails: [],
      authorityRef: f8949Auth(
        'Schedule D Line 6',
        'IRC § 1212(b); Schedule D Line 6 & Capital Loss Carryover Worksheet'
      ),
    },
    {
      id: 'schd_prior_lt_carryover',
      docType: '1099_B',
      boxRef: 'Schedule D Line 14',
      label: 'Prior-year long-term capital loss carryover',
      pointerPattern: '/income/capitalAssets/priorLongTermLossCarryoverCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_D'],
      targetFormLines: ['Schedule D Line 14'],
      guardrails: [],
      authorityRef: f8949Auth(
        'Schedule D Line 14',
        'IRC § 1212(b); Schedule D Line 14 & Capital Loss Carryover Worksheet'
      ),
    },
  ];
}

/** Default TY 2026 Form 1099-B / Form 8949 box catalog. */
export const F1099_B_BOX_CATALOG: readonly Form1099BBoxCatalogEntry[] =
  get1099BBoxCatalog(TAX_YEAR);
