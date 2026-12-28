import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { calculateReturn } from '@taxir/calc';
import {
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  bizRef,
  cents,
  employerRef,
  k1Ref,
  qbiAggRef,
  w2Ref,
  type AuthorityManifest,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { describe, expect, it } from 'vitest';
import { WAVE6_LINT_CODES, lintReturn } from '../src/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: 2025 | 2026): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

function makeInput(overrides: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    taxYear: overrides.taxYear ?? 2026,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      ...overrides.header,
    },
    income: {
      w2: [
        {
          w2_ref: w2Ref('w2_1'),
          employer_ref: employerRef('emp_1'),
          box1WagesCents: cents(20_000_000),
        },
      ],
      ...overrides.income,
    },
    ...overrides,
  });
}

describe('Wave 6 — Schedule K-1, Form 7203, § 465, Form 461 & QBI Schedule B Lint', () => {
  it('verifies all 10 WAVE6_LINT_CODES have valid archived sourceIds in manifest', () => {
    expect(WAVE6_LINT_CODES).toHaveLength(10);
    const m2026 = loadManifest(2026);
    const input = makeInput({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(60_000_000),
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(5_000_000),
          },
        ],
        scheduleK1: [
          {
            k1_ref: k1Ref('k1_ok'),
            entityType: 'SCORP_1120S',
            ordinaryBusinessIncomeCents: cents(5_000_000),
            qbiW2WagesCents: cents(5_000_000),
          },
          {
            k1_ref: k1Ref('k1_loss'),
            entityType: 'SCORP_1120S',
            ordinaryBusinessIncomeCents: cents(-50_000_000),
            stockOrOutsideBasisBeforeLossCents: cents(45_000_000),
            atRiskAmountBeforeLossCents: cents(40_000_000),
          },
          {
            k1_ref: k1Ref('k1_ptp'),
            entityType: 'PARTNERSHIP_1065',
            isPassiveActivityInd: true,
            isPubliclyTradedPartnershipInd: true,
            ordinaryBusinessIncomeCents: cents(-1_000_000),
          },
        ],
      },
      selfEmployment: { electsAggregationScheduleBInd: true },
      qbiAggregations: [
        {
          qbi_agg_ref: qbiAggRef('agg_1'),
          bizRefs: [bizRef('biz_1')],
          k1Refs: [k1Ref('k1_ok')],
          samePersonOrGroup50PctOwnershipInd: true,
          meetsAtLeastTwoOperationalFactorsInd: true,
        },
      ],
    });
    const computed = calculateReturn(input);
    const report = lintReturn(input, computed);
    const codes = report.findings.map((f) => f.code);
    expect(codes).toContain('INFO_FORM_7203_BASIS_LIMIT_APPLIED');
    expect(codes).toContain('INFO_SEC_465_AT_RISK_LIMIT_APPLIED');
    expect(codes).toContain('INFO_K1_PTP_SEPARATE_PAL_BASKET_APPLIED');
    expect(codes).toContain('INFO_FORM_461_EXCESS_BUSINESS_LOSS_APPLIED');
    expect(codes).toContain('INFO_QBI_SCHEDULE_B_AGGREGATION_APPLIED');
    expect(codes).not.toContain('ERR_QBI_AGGREGATION_UNSUPPORTED');
    expect(report.passed).toBe(true);
    for (const f of report.findings) {
      expect(m2026.sources[f.authorityRef.sourceId]).toBeDefined();
    }
  });

  it('emits errors and warnings for SSTB agg, unmet agg reqs, K-1 qual>ord div, missing basis, and missing GP SE Box 14A', () => {
    const input = makeInput({
      income: {
        w2: [],
        scheduleK1: [
          {
            k1_ref: k1Ref('k1_sstb'),
            entityType: 'PARTNERSHIP_1065',
            isGeneralPartnerOrActiveLlcMemberInd: true,
            isPassiveActivityInd: false,
            isSstbInd: true,
            ordinaryBusinessIncomeCents: cents(5_000_000),
            selfEmploymentEarningsBox14ACents: cents(0),
            ordinaryDividendsCents: cents(100_000),
            qualifiedDividendsCents: cents(200_000),
          },
          {
            k1_ref: k1Ref('k1_nobasis_loss'),
            entityType: 'SCORP_1120S',
            ordinaryBusinessIncomeCents: cents(-2_000_000),
          },
        ],
      },
      qbiAggregations: [
        {
          qbi_agg_ref: qbiAggRef('agg_bad'),
          bizRefs: [],
          k1Refs: [k1Ref('k1_sstb')],
          samePersonOrGroup50PctOwnershipInd: false,
          meetsAtLeastTwoOperationalFactorsInd: false,
        },
      ],
    });
    const report = lintReturn(input);
    const codes = report.findings.map((f) => f.code);
    expect(report.passed).toBe(false);
    expect(codes).toContain('ERR_QBI_AGGREGATION_SSTB_PROHIBITED');
    expect(codes).toContain('ERR_QBI_AGGREGATION_REQUIREMENTS_UNMET');
    expect(codes).toContain('ERR_K1_QUALIFIED_EXCEEDS_ORDINARY_DIVIDENDS');
    expect(codes).toContain('WARN_K1_BASIS_NOT_PROVIDED_WITH_LOSS');
    expect(codes).toContain('WARN_K1_PARTNERSHIP_SE_EARNINGS_MISSING');
  });

  it('hard-blocks narrow exotic K-1 flags and Form 4952 triggered via K-1 investment interest / PAB', () => {
    for (const flag of [
      { hasSec754ElectionInd: true },
      { hasComplexForm6198AtRiskInd: true },
      { hasScheduleK3GiltiOrSubpartFInd: true },
    ] as const) {
      const r = lintReturn(
        makeInput({
          income: {
            w2: [],
            scheduleK1: [{ k1_ref: k1Ref('k1_x'), entityType: 'PARTNERSHIP_1065', ...flag }],
          },
        })
      );
      expect(r.hardBlocked).toBe(true);
      expect(r.blockedCodes).toContain('ERR_UNSUPPORTED_COMPLEX_FORM');
      expect(r.findings.find((f) => f.code === 'ERR_UNSUPPORTED_COMPLEX_FORM')?.blockedFormIds).toContain('SCH_K1');
    }

    const r8865 = lintReturn(
      makeInput({
        income: {
          w2: [],
          scheduleK1: [
            {
              k1_ref: k1Ref('k1_fp'),
              entityType: 'PARTNERSHIP_1065',
              hasForm8865ForeignPartnershipInd: true,
            },
          ],
        },
      })
    );
    expect(r8865.blockedCodes).toContain('ERR_INTL_ENTITY_OR_GIFT');
    expect(r8865.findings.find((f) => f.code === 'ERR_INTL_ENTITY_OR_GIFT')?.blockedFormIds).toContain('F8865');

    const r4952 = lintReturn(
      makeInput({
        deductions: { method: 'ITEMIZED' },
        income: {
          w2: [],
          scheduleK1: [
            {
              k1_ref: k1Ref('k1_inv'),
              entityType: 'PARTNERSHIP_1065',
              interestIncomeCents: cents(100_000),
              investmentInterestExpenseCents: cents(200_000),
            },
          ],
        },
      })
    );
    expect(r4952.blockedCodes).toContain('ERR_UNSUPPORTED_COMPLEX_FORM');
    expect(r4952.findings.find((f) => f.code === 'ERR_UNSUPPORTED_COMPLEX_FORM')?.blockedFormIds).toContain('F4952');

    const r4952Pab = lintReturn(
      makeInput({
        income: {
          w2: [],
          scheduleK1: [
            {
              k1_ref: k1Ref('k1_pab'),
              entityType: 'PARTNERSHIP_1065',
              interestIncomeCents: cents(500_000),
              investmentInterestExpenseCents: cents(100_000),
              privateActivityBondInterestCents: cents(50_000),
            },
          ],
        },
      })
    );
    expect(r4952Pab.blockedCodes).toContain('ERR_UNSUPPORTED_COMPLEX_FORM');
    expect(r4952Pab.findings.find((f) => f.code === 'ERR_UNSUPPORTED_COMPLEX_FORM')?.blockedFormIds).toContain('F4952');
  });
});
