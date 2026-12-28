import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CAPABILITY_MANIFEST_2026,
  FORM_IDS,
  HARD_STOP_LINT_CODES,
  TaxIRReturnInputSchema,
  cents,
  employerRef,
  getRuleset,
  payerRef,
  w2Ref,
  wholeDollars,
  type AuthorityManifest,
  type ComputedFederalReturn,
  type EitcQualifyingChildrenBucket,
  type FilingStatus,
  type FormId,
  type HardStopLintCode,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
} from '@taxir/core';
import { calculateReturn } from '@taxir/calc';
import { lintReturn, SCOPE_GATE_CATALOG } from '../src/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  const raw = readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8');
  return JSON.parse(raw) as AuthorityManifest;
}

function makeCleanReturn(overrides: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear: 2026,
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
          box1WagesCents: cents(8_500_000),
          box2FedTaxWithheldCents: cents(1_100_000),
        },
      ],
      interest1099: [],
      dividends1099: [],
      ...overrides.income,
    },
    ...overrides,
  });
}

describe('@taxir/lint Tier 0 Scope Gate & Catalog', () => {
  it('passes clean Tier 0 returns for TY 2026 and TY 2025 with zero findings', () => {
    for (const taxYear of [2025, 2026] as const) {
      const input = makeCleanReturn({ taxYear });
      const report = lintReturn(input);
      expect(report.taxYear).toBe(taxYear);
      expect(report.passed).toBe(true);
      expect(report.hardBlocked).toBe(false);
      expect(report.blockedCodes).toEqual([]);
      expect(report.findings).toEqual([]);
    }
  });

  it('throws RangeError for unsupported tax years', () => {
    const input = { ...makeCleanReturn(), taxYear: 2024 as TaxYear };
    expect(() => lintReturn(input)).toThrow(RangeError);
  });

  it('verifies SCOPE_GATE_CATALOG covers all 8 HARD_STOP_LINT_CODES and matches CAPABILITY_MANIFEST_2026', () => {
    const catalogCodes = Object.keys(SCOPE_GATE_CATALOG).sort();
    expect(catalogCodes).toEqual([...HARD_STOP_LINT_CODES].sort());

    const catalogFormsByCode = new Map<string, Set<FormId>>();
    for (const code of HARD_STOP_LINT_CODES) {
      const entry = SCOPE_GATE_CATALOG[code];
      expect(entry.code).toBe(code);
      expect(entry.severity).toBe('HARD_BLOCK');
      expect(entry.blockedFormIds.length).toBeGreaterThan(0);
      catalogFormsByCode.set(code, new Set(entry.blockedFormIds));
    }

    for (const formId of FORM_IDS) {
      const cap = CAPABILITY_MANIFEST_2026.forms[formId];
      if (cap.status === 'HARD_BLOCK') {
        expect(cap.lintCode).toBeDefined();
        const forms = catalogFormsByCode.get(cap.lintCode!);
        expect(forms?.has(formId)).toBe(true);
      }
    }
  });

  it('blocks ERR_1040NR_OR_DUAL_STATUS on NRA, DUAL_STATUS, isDualStatusYear, and Forms 8840/8843/8854', () => {
    const cases: TaxIRReturnInput[] = [
      makeCleanReturn({ header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residencyStatus: 'NRA' } }),
      makeCleanReturn({ header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residencyStatus: 'DUAL_STATUS' } }),
      makeCleanReturn({ scopeTriggers: { isDualStatusYear: true } }),
      makeCleanReturn({ scopeTriggers: { hasForm8840Or8843Or8854: true } }),
    ];

    for (const input of cases) {
      const report = lintReturn(input);
      expect(report.passed).toBe(false);
      expect(report.hardBlocked).toBe(true);
      expect(report.blockedCodes).toContain('ERR_1040NR_OR_DUAL_STATUS');
      const finding = report.findings.find((f) => f.code === 'ERR_1040NR_OR_DUAL_STATUS');
      expect(finding?.blockedFormIds).toEqual(['F1040NR']);
    }
  });

  it('enforces ERR_PFIC_8621_REQUIRED $25k/$50k value boundaries, sale/distribution, and QEF/MTM elections', () => {
    // Not owning a PFIC never triggers even with stale aggregate value
    expect(
      lintReturn(
        makeCleanReturn({
          scopeTriggers: {
            ownsForeignPooledFundPfic: false,
            aggregatePficValueCents: cents(10_000_000),
          },
        })
      ).blockedCodes
    ).not.toContain('ERR_PFIC_8621_REQUIRED');

    // Single/HOH/QSS/MFS: $25,000.00 allowed; $25,000.01 blocked
    expect(
      lintReturn(
        makeCleanReturn({
          scopeTriggers: {
            ownsForeignPooledFundPfic: true,
            aggregatePficValueCents: cents(2_500_000),
          },
        })
      ).blockedCodes
    ).not.toContain('ERR_PFIC_8621_REQUIRED');

    expect(
      lintReturn(
        makeCleanReturn({
          scopeTriggers: {
            ownsForeignPooledFundPfic: true,
            aggregatePficValueCents: cents(2_500_001),
          },
        })
      ).blockedCodes
    ).toContain('ERR_PFIC_8621_REQUIRED');

    // MFJ: $50,000.00 allowed; $50,000.01 blocked
    expect(
      lintReturn(
        makeCleanReturn({
          header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
          scopeTriggers: {
            ownsForeignPooledFundPfic: true,
            aggregatePficValueCents: cents(5_000_000),
          },
        })
      ).blockedCodes
    ).not.toContain('ERR_PFIC_8621_REQUIRED');

    expect(
      lintReturn(
        makeCleanReturn({
          header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
          scopeTriggers: {
            ownsForeignPooledFundPfic: true,
            aggregatePficValueCents: cents(5_000_001),
          },
        })
      ).blockedCodes
    ).toContain('ERR_PFIC_8621_REQUIRED');

    // Sale/distribution or active QEF/MTM election triggers below $25k
    for (const extra of [
      { hasPficSaleOrDistribution: true },
      { hasActivePficQefOrMtmElection: true },
    ]) {
      const report = lintReturn(
        makeCleanReturn({
          scopeTriggers: {
            ownsForeignPooledFundPfic: true,
            aggregatePficValueCents: cents(10_000),
            ...extra,
          },
        })
      );
      expect(report.blockedCodes).toContain('ERR_PFIC_8621_REQUIRED');
      expect(
        report.findings.find((f) => f.code === 'ERR_PFIC_8621_REQUIRED')?.blockedFormIds
      ).toEqual(['F8621']);
    }
  });

  it('blocks ERR_INTL_ENTITY_OR_GIFT for foreign corps, partnerships, trusts, and large gifts', () => {
    const corp = lintReturn(makeCleanReturn({ scopeTriggers: { ownsForeignCorp10PctPlus: true } }));
    expect(corp.blockedCodes).toContain('ERR_INTL_ENTITY_OR_GIFT');
    expect(corp.findings[0]?.blockedFormIds).toEqual(['F5471']);

    const part = lintReturn(
      makeCleanReturn({ scopeTriggers: { ownsForeignPartnership10PctOr100k: true } })
    );
    expect(part.findings[0]?.blockedFormIds).toEqual(['F8865']);

    const trust = lintReturn(makeCleanReturn({ scheduleB: { hasForeignTrust: true } }));
    expect(trust.findings[0]?.blockedFormIds).toEqual(['F3520']);

    const gift = lintReturn(
      makeCleanReturn({ scopeTriggers: { foreignGiftExceedsThreshold: true } })
    );
    expect(gift.findings[0]?.blockedFormIds).toEqual(['F3520']);
  });

  it('enforces ERR_KIDDIE_TAX_UNSUPPORTED boundaries ($2,700 threshold, student half-support, MFJ, living parent, 8814, tax-exempt interest)', () => {
    // Form 8814 election blocks regardless of age
    const f8814 = lintReturn(makeCleanReturn({ scopeTriggers: { electsForm8814: true } }));
    expect(f8814.blockedCodes).toContain('ERR_KIDDIE_TAX_UNSUPPORTED');
    expect(f8814.findings[0]?.blockedFormIds).toEqual(['F8814']);

    // Under 19: $2,700.00 passes; $2,700.50 (rounds HALF_UP to $2,701) & $2,701.00 block
    const atThreshold = lintReturn(
      makeCleanReturn({
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: 'under_19' },
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(5_000_000) }],
          interest1099: [{ payer_ref: payerRef('p_1'), box1InterestIncomeCents: cents(270_000) }],
          dividends1099: [],
        },
      })
    );
    expect(atThreshold.blockedCodes).not.toContain('ERR_KIDDIE_TAX_UNSUPPORTED');

    const overThreshold = lintReturn(
      makeCleanReturn({
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: 'under_19' },
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(5_000_000) }],
          interest1099: [{ payer_ref: payerRef('p_1'), box1InterestIncomeCents: cents(270_100) }],
          dividends1099: [],
        },
      })
    );
    expect(overThreshold.blockedCodes).toContain('ERR_KIDDIE_TAX_UNSUPPORTED');
    expect(
      overThreshold.findings.find((f) => f.code === 'ERR_KIDDIE_TAX_UNSUPPORTED')?.blockedFormIds
    ).toEqual(['F8615']);

    const halfUpRoundingOver = lintReturn(
      makeCleanReturn({
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: 'under_19' },
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(5_000_000) }],
          interest1099: [{ payer_ref: payerRef('p_1'), box1InterestIncomeCents: cents(270_050) }],
          dividends1099: [],
        },
      })
    );
    expect(halfUpRoundingOver.blockedCodes).toContain('ERR_KIDDIE_TAX_UNSUPPORTED');

    // Tax-exempt interest is excluded from Form 8615 unearned income
    const taxExemptOnly = lintReturn(
      makeCleanReturn({
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: 'under_19' },
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(5_000_000) }],
          interest1099: [
            {
              payer_ref: payerRef('p_1'),
              box1InterestIncomeCents: cents(270_000),
              box8TaxExemptInterestCents: cents(500_000),
            },
          ],
          dividends1099: [],
        },
      })
    );
    expect(taxExemptOnly.blockedCodes).not.toContain('ERR_KIDDIE_TAX_UNSUPPORTED');

    // Student 19-23 variations
    const studentBlocked = lintReturn(
      makeCleanReturn({
        header: {
          filingStatus: 'SINGLE',
          taxpayerAgeBand: '19_to_23',
          isFullTimeStudent: true,
        },
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(5_000_000) }],
          interest1099: [],
          dividends1099: [{ payer_ref: payerRef('p_1'), box1aOrdinaryDividendsCents: cents(280_000) }],
        },
      })
    );
    expect(studentBlocked.blockedCodes).toContain('ERR_KIDDIE_TAX_UNSUPPORTED');

    // Exempt when earnedIncomeExceedsHalfSupport === true, not a full-time student, no living parent, or MFJ
    for (const headerOverride of [
      { taxpayerAgeBand: '19_to_23' as const, isFullTimeStudent: true, earnedIncomeExceedsHalfSupport: true },
      { taxpayerAgeBand: '19_to_23' as const, isFullTimeStudent: false },
      { taxpayerAgeBand: 'under_19' as const, hasLivingParent: false },
      { filingStatus: 'MFJ' as const, taxpayerAgeBand: 'under_19' as const, spouseAgeBand: '24_to_54' as const },
    ]) {
      const res = lintReturn(
        makeCleanReturn({
          header: { filingStatus: 'SINGLE', ...headerOverride },
          income: {
            w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(5_000_000) }],
            interest1099: [{ payer_ref: payerRef('p_1'), box1InterestIncomeCents: cents(300_000) }],
            dividends1099: [],
          },
        })
      );
      expect(res.blockedCodes).not.toContain('ERR_KIDDIE_TAX_UNSUPPORTED');
    }
  });

  it('probes ERR_EIC_ELIGIBLE_UNSUPPORTED ceilings for 0–3+ children Single vs MFJ in 2025 & 2026', () => {
    for (const taxYear of [2025, 2026] as const) {
      const ruleset = getRuleset(taxYear);
      const statuses: Array<{ filingStatus: FilingStatus; isMfj: boolean }> = [
        { filingStatus: 'SINGLE', isMfj: false },
        { filingStatus: 'MFJ', isMfj: true },
      ];

      for (const { filingStatus, isMfj } of statuses) {
        const table = isMfj
          ? ruleset.scopeGates.eitc.maxAgiMfjDollars.value
          : ruleset.scopeGates.eitc.maxAgiSingleOrHohOrQssDollars.value;

        for (const count of [0, 1, 2, 3, 4] as const) {
          const bucket: EitcQualifyingChildrenBucket = count >= 3 ? 3 : count;
          const ceilingDollars = table[bucket];

          // At exact AGI ceiling -> EITC eligible -> HARD_BLOCK
          const atCeiling = lintReturn(
            makeCleanReturn({
              taxYear,
              header: {
                filingStatus,
                taxpayerAgeBand: '24_to_54',
                ...(isMfj ? { spouseAgeBand: '24_to_54' as const } : {}),
                qualifyingChildrenCount: count,
              },
              income: {
                w2: [
                  {
                    w2_ref: w2Ref('w2_1'),
                    employer_ref: employerRef('emp_1'),
                    box1WagesCents: cents(ceilingDollars * 100),
                  },
                ],
                interest1099: [],
                dividends1099: [],
              },
            })
          );
          expect(atCeiling.blockedCodes).toContain('ERR_EIC_ELIGIBLE_UNSUPPORTED');

          // $1 over AGI ceiling -> outside EITC -> NOT blocked by EITC
          const overCeiling = lintReturn(
            makeCleanReturn({
              taxYear,
              header: {
                filingStatus,
                taxpayerAgeBand: '24_to_54',
                ...(isMfj ? { spouseAgeBand: '24_to_54' as const } : {}),
                qualifyingChildrenCount: count,
              },
              income: {
                w2: [
                  {
                    w2_ref: w2Ref('w2_1'),
                    employer_ref: employerRef('emp_1'),
                    box1WagesCents: cents((ceilingDollars + 1) * 100),
                  },
                ],
                interest1099: [],
                dividends1099: [],
              },
            })
          );
          expect(overCeiling.blockedCodes).not.toContain('ERR_EIC_ELIGIBLE_UNSUPPORTED');
        }
      }

      // Investment income limit (includes tax-exempt interest)
      const invLimit = ruleset.scopeGates.eitc.investmentIncomeLimitDollars.value;
      const atInvLimit = lintReturn(
        makeCleanReturn({
          taxYear,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(500_000) }],
            interest1099: [
              {
                payer_ref: payerRef('p_1'),
                box1InterestIncomeCents: cents(invLimit * 100 - 200_000),
                box8TaxExemptInterestCents: cents(200_000),
              },
            ],
            dividends1099: [],
          },
        })
      );
      expect(atInvLimit.blockedCodes).toContain('ERR_EIC_ELIGIBLE_UNSUPPORTED');

      const overInvLimit = lintReturn(
        makeCleanReturn({
          taxYear,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(500_000) }],
            interest1099: [
              {
                payer_ref: payerRef('p_1'),
                box1InterestIncomeCents: cents(invLimit * 100 - 200_000),
                box8TaxExemptInterestCents: cents(200_100),
              },
            ],
            dividends1099: [],
          },
        })
      );
      expect(overInvLimit.blockedCodes).not.toContain('ERR_EIC_ELIGIBLE_UNSUPPORTED');
    }

    // Excluded by MFS, Form 2555, or zero earned income
    expect(
      lintReturn(
        makeCleanReturn({
          header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
          income: { w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(1_000_000) }], interest1099: [], dividends1099: [] },
        })
      ).blockedCodes
    ).not.toContain('ERR_EIC_ELIGIBLE_UNSUPPORTED');

    expect(
      lintReturn(
        makeCleanReturn({
          scopeTriggers: { claimsForm2555Feie: true },
          income: { w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(1_000_000) }], interest1099: [], dividends1099: [] },
        })
      ).blockedCodes
    ).not.toContain('ERR_EIC_ELIGIBLE_UNSUPPORTED');

    expect(
      lintReturn(
        makeCleanReturn({
          income: { w2: [], interest1099: [{ payer_ref: payerRef('p_1'), box1InterestIncomeCents: cents(500_000) }], dividends1099: [] },
        })
      ).blockedCodes
    ).not.toContain('ERR_EIC_ELIGIBLE_UNSUPPORTED');

    // Excluded by IRC § 32(c)(1)(B) dependent status or childless age outside 25-64
    expect(
      lintReturn(
        makeCleanReturn({
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', canBeClaimedAsDependent: true },
          income: { w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(1_000_000) }], interest1099: [], dividends1099: [] },
        })
      ).blockedCodes
    ).not.toContain('ERR_EIC_ELIGIBLE_UNSUPPORTED');

    for (const ineligibleAge of ['19_to_23', '65_or_older'] as const) {
      expect(
        lintReturn(
          makeCleanReturn({
            header: { filingStatus: 'SINGLE', taxpayerAgeBand: ineligibleAge, qualifyingChildrenCount: 0 },
            income: { w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(1_000_000) }], interest1099: [], dividends1099: [] },
          })
        ).blockedCodes
      ).not.toContain('ERR_EIC_ELIGIBLE_UNSUPPORTED');
    }

    // MFJ childless qualifies if either spouse is in 25-64 band
    expect(
      lintReturn(
        makeCleanReturn({
          header: {
            filingStatus: 'MFJ',
            taxpayerAgeBand: '65_or_older',
            spouseAgeBand: '55_to_64',
            qualifyingChildrenCount: 0,
          },
          income: { w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(1_500_000) }], interest1099: [], dividends1099: [] },
        })
      ).blockedCodes
    ).toContain('ERR_EIC_ELIGIBLE_UNSUPPORTED');
  });

  it('produces identical scope-gate results with or without ComputedFederalReturn', () => {
    const input = makeCleanReturn({
      income: {
        w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(1_500_000) }],
        interest1099: [{ payer_ref: payerRef('p_1'), box1InterestIncomeCents: cents(100_000) }],
        dividends1099: [],
      },
    });

    const mockComputed: ComputedFederalReturn = {
      schemaVersion: '2026.0',
      calcVersion: '2026.0.0-alpha.1',
      taxYear: 2026,
      filingStatus: 'SINGLE',
      roundingMode: 'irs_whole_dollar',
      forms: {
        f1040: {
          line1aWages: wholeDollars(15_000),
          line1zTotalWages: wholeDollars(15_000),
          line2aTaxExemptInterest: wholeDollars(0),
          line2bTaxableInterest: wholeDollars(1_000),
          line3aQualifiedDividends: wholeDollars(0),
          line3bOrdinaryDividends: wholeDollars(0),
          line7aCapitalGainDistributions: wholeDollars(0),
          line9TotalIncome: wholeDollars(16_000),
          line10AdjustmentsToIncome: wholeDollars(0),
          line11AdjustedGrossIncome: wholeDollars(16_000),
          line12eStandardDeduction: wholeDollars(16_100),
          line12fNonItemizerCharitableDeduction: wholeDollars(0),
          line14TotalDeductions: wholeDollars(16_100),
          line15TaxableIncome: wholeDollars(0),
          line16Tax: wholeDollars(0),
          line24TotalTax: wholeDollars(0),
          line25aWithheldW2: wholeDollars(0),
          line25bWithheld1099: wholeDollars(0),
          line25cWithheldOther: wholeDollars(0),
          line25dTotalWithheld: wholeDollars(0),
          line26EstimatedTaxPayments: wholeDollars(0),
          line31Schedule3Line15Payments: wholeDollars(0),
          line32TotalOtherPayments: wholeDollars(0),
          line33TotalPayments: wholeDollars(0),
          line34Overpaid: wholeDollars(0),
          line35aRefunded: wholeDollars(0),
          line37AmountYouOwe: wholeDollars(0),
          taxComputationMethod: 'TAX_TABLE',
        },
        scheduleB: {
          isAttached: false,
          partITotalInterestDollars: wholeDollars(1_000),
          partIITotalDividendsDollars: wholeDollars(0),
          partIIIHasForeignAccounts: false,
          partIIIFbarRequired: false,
          partIIIHasForeignTrust: false,
        },
        schedule3: {
          isAttached: false,
          line10ExtensionPaymentDollars: wholeDollars(0),
          line11ExcessSocialSecurityWithheldDollars: wholeDollars(0),
          line15TotalOtherPaymentsDollars: wholeDollars(0),
        },
      },
      attachedForms: ['F1040'],
      excessSsDiagnostics: {},
      stateHandoff: {
        federalAgiDollars: wholeDollars(16_000),
        federalTaxableIncomeDollars: wholeDollars(0),
        byState: {},
      },
      auditTrace: [],
      hashes: {
        schemaVersion: '2026.0',
        calcVersion: '2026.0.0-alpha.1',
        input_hash: 'a'.repeat(64),
        output_hash: 'b'.repeat(64),
        draft_hash: 'c'.repeat(64),
      },
    };

    const withoutComputed = lintReturn(input);
    const withComputed = lintReturn(input, mockComputed);
    expect(withComputed).toEqual(withoutComputed);
    expect(withComputed.blockedCodes).toContain('ERR_EIC_ELIGIBLE_UNSUPPORTED');
  });

  it('blocks ERR_ACA_8962_UNSUPPORTED on Form 1095-A, Marketplace APTC, or PTC claims', () => {
    for (const scopeTriggers of [
      { hasForm1095A: true },
      { receivedMarketplaceAptc: true },
      { claimsPremiumTaxCredit: true },
    ]) {
      const report = lintReturn(makeCleanReturn({ scopeTriggers }));
      expect(report.blockedCodes).toContain('ERR_ACA_8962_UNSUPPORTED');
      expect(
        report.findings.find((f) => f.code === 'ERR_ACA_8962_UNSUPPORTED')?.blockedFormIds
      ).toEqual(['F8962']);
    }
  });

  it('allows Schedule 1-A Parts II-IV inputs and blocks ERR_OBBBA_SCH1A_UNSUPPORTED only on Form 4137 / possession exclusion', () => {
    const w2Cases: TaxIRReturnInput[] = [
      makeCleanReturn({
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(8_500_000),
              box12: [{ code: 'TP', amountCents: cents(200_000) }],
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      }),
      makeCleanReturn({
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(8_500_000),
              box12: [{ code: 'TT', amountCents: cents(200_000) }],
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      }),
      makeCleanReturn({
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(8_500_000),
              box14: [{ code: 'TTOC', amountCents: cents(150_000) }],
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      }),
      makeCleanReturn({
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(8_500_000),
              box14: [{ code: 'ttoc: 1500', amountCents: cents(150_000) }],
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      }),
    ];

    for (const input of w2Cases) {
      const report = lintReturn(input);
      expect(report.blockedCodes).not.toContain('ERR_OBBBA_SCH1A_UNSUPPORTED');
    }

    for (const scopeTriggers of [
      { claimsSeniorDeductionSchedule1A: true },
      { claimsSelfEmployedTipsDeduction: true },
      { claimsOvertimeDeduction: true },
      { claimsVehicleLoanInterestDeduction: true },
    ]) {
      expect(lintReturn(makeCleanReturn({ scopeTriggers })).blockedCodes).toEqual([]);
    }

    for (const scopeTriggers of [
      { hasForm4137UnreportedTips: true },
      { hasSchedule1APossessionExclusion: true },
    ]) {
      const report = lintReturn(makeCleanReturn({ scopeTriggers }));
      expect(report.blockedCodes).toContain('ERR_OBBBA_SCH1A_UNSUPPORTED');
      expect(
        report.findings.find((f) => f.code === 'ERR_OBBBA_SCH1A_UNSUPPORTED')?.blockedFormIds
      ).toEqual(['SCH_1A']);
    }
  });

  it('allows promoted Tier 1 forms/boxes and blocks ERR_UNSUPPORTED_COMPLEX_FORM on Tier 2-4 slip boxes and flags', () => {
    const promotedTier1Inputs: TaxIRReturnInput[] = [
      makeCleanReturn({ deductions: { method: 'ITEMIZED' } }),
      makeCleanReturn({
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(8_500_000),
              box12: [{ code: 'W', amountCents: cents(300_000) }],
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      }),
      makeCleanReturn({
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(8_500_000),
              statutoryEmployeeInd: true,
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      }),
      makeCleanReturn({
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(8_500_000) }],
          interest1099: [{ payer_ref: payerRef('p_1'), box1InterestIncomeCents: cents(50_000), box2EarlyWithdrawalPenaltyCents: cents(500) }],
          dividends1099: [],
        },
      }),
      makeCleanReturn({
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(8_500_000) }],
          interest1099: [],
          dividends1099: [{ payer_ref: payerRef('p_1'), box1aOrdinaryDividendsCents: cents(50_000), box2bUnrecapturedSec1250GainCents: cents(5_000) }],
        },
      }),
      makeCleanReturn({
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(8_500_000) }],
          interest1099: [],
          dividends1099: [{ payer_ref: payerRef('p_1'), box1aOrdinaryDividendsCents: cents(50_000), box2dCollectibles28PctGainCents: cents(5_000) }],
        },
      }),
      makeCleanReturn({
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(8_500_000) }],
          interest1099: [],
          dividends1099: [{ payer_ref: payerRef('p_1'), box1aOrdinaryDividendsCents: cents(50_000), box5Sec199ADividendsCents: cents(5_000) }],
        },
      }),
    ];

    for (const input of promotedTier1Inputs) {
      const report = lintReturn(input);
      expect(report.blockedCodes).not.toContain('ERR_UNSUPPORTED_COMPLEX_FORM');
      expect(report.hardBlocked).toBe(false);
    }

    const complexInputs: Array<{ input: TaxIRReturnInput; expectedForm: FormId }> = [
      {
        input: makeCleanReturn({
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(8_500_000),
                box10DependentCareBenefitsCents: cents(250_000),
              },
            ],
            interest1099: [],
            dividends1099: [],
          },
        }),
        expectedForm: 'F2441',
      },
      {
        input: makeCleanReturn({
          income: {
            w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(8_500_000) }],
            scheduleERentals: [
              {
                rental_ref: 'rental_1' as never,
                propertyType: 'SINGLE_FAMILY',
                newCurrentYearDepreciableAssetInd: true,
                rentsReceivedCents: cents(2_000_000),
              },
            ],
          },
        }),
        expectedForm: 'F4562',
      },
    ];

    for (const { input, expectedForm } of complexInputs) {
      const report = lintReturn(input);
      expect(report.blockedCodes).toContain('ERR_UNSUPPORTED_COMPLEX_FORM');
      const finding = report.findings.find((f) => f.code === 'ERR_UNSUPPORTED_COMPLEX_FORM');
      expect(finding?.blockedFormIds).toContain(expectedForm);
    }

    // Form 6251 Line 2g (1099-INT Box 9 Private Activity Bond interest) & Form 1116 (Box 6/7 foreign tax) are supported
    const promotedBoxInputs = [
      makeCleanReturn({
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(8_500_000) }],
          interest1099: [{ payer_ref: payerRef('p_1'), box1InterestIncomeCents: cents(50_000), box6ForeignTaxPaidCents: cents(1_000) }],
          dividends1099: [],
        },
      }),
      makeCleanReturn({
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(8_500_000) }],
          interest1099: [],
          dividends1099: [{ payer_ref: payerRef('p_1'), box1aOrdinaryDividendsCents: cents(50_000), box7ForeignTaxPaidCents: cents(500) }],
        },
      }),
      makeCleanReturn({
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(8_500_000) }],
          interest1099: [
            {
              payer_ref: payerRef('p_1'),
              box1InterestIncomeCents: cents(50_000),
              box9SpecifiedPrivateActivityBondInterestCents: cents(10_000),
            },
          ],
        },
      }),
    ];
    for (const input of promotedBoxInputs) {
      expect(lintReturn(input).blockedCodes).not.toContain('ERR_UNSUPPORTED_COMPLEX_FORM');
    }

    const promotedTier1And2Flags = [
      'hasScheduleC',
      'hasCapitalAssetSales',
      'hasRetirementDistributions1099R',
      'hasHsaActivity8889',
      'hasItemizedDeductionsScheduleA',
      'claimsChildOrDependentCredits8812',
      'hasQbiDeduction8995',
      'hasRentalOrRoyaltyScheduleE',
      'hasAdditionalMedicareTax8959',
      'hasNiit8960',
      'hasAmtPreferenceItems6251',
      'claimsForm2555Feie',
      'claimsForm1116Ftc',
      'hasForm8938SpecifiedForeignAssets',
      'hasForm8606NondeductibleIra',
    ] as const;

    for (const flag of promotedTier1And2Flags) {
      const report = lintReturn(makeCleanReturn({ scopeTriggers: { [flag]: true } }));
      expect(report.blockedCodes).not.toContain('ERR_UNSUPPORTED_COMPLEX_FORM');
    }

    const tier3To4Flags = [
      'hasScheduleK1',
      'hasForm3921IsoExercise',
      'hasForm8801PriorYearAmtCredit',
      'hasForm4562Depreciation',
      'hasForm8829HomeOffice',
      'hasForm5329AdditionalTax',
      'hasForm8833TreatyPosition',
      'hasForm8863EducationCredits',
      'hasForm2441ChildCareCredit',
      'hasScheduleFOrH',
    ] as const;

    for (const flag of tier3To4Flags) {
      const report = lintReturn(makeCleanReturn({ scopeTriggers: { [flag]: true } }));
      expect(report.blockedCodes).toContain('ERR_UNSUPPORTED_COMPLEX_FORM');
      expect(report.hardBlocked).toBe(true);
      expect(report.passed).toBe(false);
    }
  });

  it('orders blockedCodes canonically when multiple hard-stop rules trigger simultaneously and validates AuthorityRef manifests', () => {
    for (const taxYear of [2025, 2026] as const) {
      const manifest = loadManifest(taxYear);
      const report = lintReturn(
        makeCleanReturn({
          taxYear,
          header: {
            filingStatus: 'SINGLE',
            taxpayerAgeBand: 'under_19',
            qualifyingChildrenCount: 1,
            residencyStatus: 'NRA',
          },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(1_000_000),
                box12: [{ code: 'TP', amountCents: cents(50_000) }],
              },
            ],
            interest1099: [
              {
                payer_ref: payerRef('p_1'),
                box1InterestIncomeCents: cents(300_000),
              },
            ],
            dividends1099: [],
          },
          scheduleB: { hasForeignTrust: true },
          scopeTriggers: {
            ownsForeignPooledFundPfic: true,
            hasPficSaleOrDistribution: true,
            hasForm1095A: true,
            hasForm4137UnreportedTips: true,
            hasScheduleK1: true,
          },
        })
      );

      expect(report.blockedCodes).toEqual([...HARD_STOP_LINT_CODES]);
      for (const finding of report.findings) {
        expect(finding.authorityRef.effectiveTaxYear).toBe(taxYear);
        expect(manifest.sources[finding.authorityRef.sourceId]).toBeDefined();
      }
    }

    // Verify SCOPE_GATE_CATALOG AuthorityRefs against 2026 manifest
    const m2026 = loadManifest(2026);
    for (const code of HARD_STOP_LINT_CODES) {
      const ref = SCOPE_GATE_CATALOG[code].authorityRef;
      expect(ref.effectiveTaxYear).toBe(2026);
      expect(m2026.sources[ref.sourceId]).toBeDefined();
    }
  });

  it('enforces closed-world Form 4952 (F4952) hard-block whenever the Form 4952 filing exception is unmet', () => {
    // (a) Strictly exempt: $3,000 investment interest < $5,000 taxable interest, no other inv expenses, no PAB
    const exempt = lintReturn(
      makeCleanReturn({
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(10_000_000) }],
          interest1099: [{ payer_ref: payerRef('int_1'), box1InterestIncomeCents: cents(500_000) }],
          dividends1099: [],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: { investmentInterestCents: cents(300_000) },
        },
      })
    );
    expect(exempt.hardBlocked).toBe(false);
    expect(exempt.passed).toBe(true);

    // (b) Exact equality ($5,000 === $5,000) conservatively hard-blocks F4952 per Form 4952 p. 2 ("more than")
    const tie = lintReturn(
      makeCleanReturn({
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(10_000_000) }],
          interest1099: [{ payer_ref: payerRef('int_1'), box1InterestIncomeCents: cents(500_000) }],
          dividends1099: [],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: { investmentInterestCents: cents(500_000) },
        },
      })
    );
    expect(tie.hardBlocked).toBe(true);
    expect(tie.blockedCodes).toContain('ERR_UNSUPPORTED_COMPLEX_FORM');
    const tieFinding = tie.findings.find((f) => f.code === 'ERR_UNSUPPORTED_COMPLEX_FORM');
    expect(tieFinding?.blockedFormIds).toContain('F4952');

    // (c) $12,000 investment interest > $3,000 basic NII ($2k interest + $5k ord - $4k qual div) -> F4952 hard-block
    const excessWithQualDiv = lintReturn(
      makeCleanReturn({
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(10_000_000) }],
          interest1099: [{ payer_ref: payerRef('int_1'), box1InterestIncomeCents: cents(200_000) }],
          dividends1099: [
            {
              payer_ref: payerRef('div_1'),
              box1aOrdinaryDividendsCents: cents(500_000),
              box1bQualifiedDividendsCents: cents(400_000),
            },
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: { investmentInterestCents: cents(1_200_000) },
        },
      })
    );
    expect(excessWithQualDiv.hardBlocked).toBe(true);
    expect(
      excessWithQualDiv.findings.find((f) => f.code === 'ERR_UNSUPPORTED_COMPLEX_FORM')
        ?.blockedFormIds
    ).toContain('F4952');

    // (d) $3,000 < $5,000 BUT other allocable investment expenses > $0 -> F4952 hard-block
    const otherExpenses = lintReturn(
      makeCleanReturn({
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(10_000_000) }],
          interest1099: [{ payer_ref: payerRef('int_1'), box1InterestIncomeCents: cents(500_000) }],
          dividends1099: [],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: { investmentInterestCents: cents(300_000) },
        },
        niit: { investmentExpensesAllocableToNiiCents: cents(10_000) },
      })
    );
    expect(otherExpenses.hardBlocked).toBe(true);
    expect(
      otherExpenses.findings.find((f) => f.code === 'ERR_UNSUPPORTED_COMPLEX_FORM')?.blockedFormIds
    ).toContain('F4952');

    // (e) $3,000 < $5,000 BUT specified PAB interest > $0 -> AMT Form 4952 hard-block
    const pabInterest = lintReturn(
      makeCleanReturn({
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(10_000_000) }],
          interest1099: [
            {
              payer_ref: payerRef('int_1'),
              box1InterestIncomeCents: cents(500_000),
              box8TaxExemptInterestCents: cents(100_000),
              box9SpecifiedPrivateActivityBondInterestCents: cents(100_000),
            },
          ],
          dividends1099: [],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: { investmentInterestCents: cents(300_000) },
        },
      })
    );
    expect(pabInterest.hardBlocked).toBe(true);
    expect(
      pabInterest.findings.find((f) => f.code === 'ERR_UNSUPPORTED_COMPLEX_FORM')?.blockedFormIds
    ).toContain('F4952');
  });

  it('hard-blocks all 12 Wave 0 scopeTriggers and ssa1099 lump-sum elections with ERR_UNSUPPORTED_COMPLEX_FORM', () => {
    const wave0Triggers = [
      'hasStudentLoanInterest1098E',
      'hasUnemployment1099G',
      'hasEducatorExpenses',
      'hasDeductibleTraditionalIra',
      'hasStateTaxRefund1099G',
      'hasGamblingW2G',
      'hasOtherIncomeSch1Line8z',
      'claimsSaversCredit8880',
      'hasForm4797BusinessPropertySale',
      'hasNoncashCharityOver500Form8283',
      'hasForm3800GeneralBusinessCredit',
      'hasSocialSecurityLumpSumElection',
    ] as const;

    for (const key of wave0Triggers) {
      const report = lintReturn(
        makeCleanReturn({
          scopeTriggers: { [key]: true },
        })
      );
      expect(report.hardBlocked, `Expected ${key} to hard-block`).toBe(true);
      expect(report.blockedCodes, `Expected ${key} in blockedCodes`).toContain(
        'ERR_UNSUPPORTED_COMPLEX_FORM'
      );
      const finding = report.findings.find((f) => f.code === 'ERR_UNSUPPORTED_COMPLEX_FORM');
      expect(finding?.pointers).toContain(`/scopeTriggers/${key}`);
    }

    const lumpSum = lintReturn(
      makeCleanReturn({
        income: {
          w2: [],
          ssa1099: [
            {
              ssa1099_ref: 'ssa_lse',
              box5NetBenefitsCents: cents(2_000_000),
              electsLumpSumPriorYearInd: true,
            },
          ],
        },
      })
    );
    expect(lumpSum.hardBlocked).toBe(true);
    expect(lumpSum.blockedCodes).toContain('ERR_UNSUPPORTED_COMPLEX_FORM');
    expect(
      lumpSum.findings.find((f) => f.code === 'ERR_UNSUPPORTED_COMPLEX_FORM')?.pointers
    ).toContain('/income/ssa1099/0/electsLumpSumPriorYearInd');
  });

  it('includes taxable Social Security in Kiddie Tax & AGI (not earned/EITC investment income) and skips private payer-TIN warning on Box 6', () => {
    // Kiddie Tax triggered solely by taxable Social Security exceeding threshold
    const kiddieSs = lintReturn(
      makeCleanReturn({
        header: {
          filingStatus: 'SINGLE',
          taxpayerAgeBand: 'under_19',
          hasLivingParent: true,
        },
        income: {
          w2: [],
          ssa1099: [
            {
              ssa1099_ref: 'ssa_child',
              box5NetBenefitsCents: cents(3_000_000),
            },
          ],
          interest1099: [
            {
              payer_ref: payerRef('bank_1'),
              box1InterestIncomeCents: cents(3_000_000), // pushes taxable SS to $25,500
            },
          ],
        },
      })
    );
    expect(kiddieSs.blockedCodes).toContain('ERR_KIDDIE_TAX_UNSUPPORTED');

    // Social Security alone has zero earned income -> must NOT trigger EITC, and Box 6 withholding must NOT trigger payer-TIN warning
    const ssOnly = lintReturn(
      makeCleanReturn({
        header: {
          filingStatus: 'SINGLE',
          taxpayerAgeBand: '65_or_older',
        },
        income: {
          w2: [],
          ssa1099: [
            {
              ssa1099_ref: 'ssa_ret',
              box5NetBenefitsCents: cents(2_000_000),
              box6FedTaxWithheldCents: cents(200_000),
            },
          ],
        },
      })
    );
    expect(ssOnly.blockedCodes).not.toContain('ERR_EIC_ELIGIBLE_UNSUPPORTED');
    expect(
      ssOnly.findings.some((f) => f.code === 'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED')
    ).toBe(false);

    // Standalone lintReturn(input) matches lintReturn(input, calculateReturn(input)) on a 65+ retiree
    // combining 1099-R + SSA-1099 where taxable SS drives Schedule 1-A Part V Senior Deduction phase-out.
    const retireeWithPhaseout = makeCleanReturn({
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '65_or_older',
      },
      income: {
        w2: [],
        retirement1099R: [
          {
            f1099r_ref: 'r_1',
            payer_ref: payerRef('p_1'),
            box1GrossDistributionCents: cents(6_500_000),
            box2aTaxableAmountCents: cents(6_500_000),
            iraSepSimpleInd: true,
          },
        ],
        ssa1099: [
          {
            ssa1099_ref: 'ssa_1',
            box5NetBenefitsCents: cents(4_000_000), // $40k -> $34k taxable -> AGI $99k (> $75k)
            box6FedTaxWithheldCents: cents(300_000),
          },
        ],
      },
    });
    const computedRetiree = calculateReturn(retireeWithPhaseout);
    expect(computedRetiree.forms.schedule1APartV.allowableSeniorDeductionDollars).toBe(4_560);
    const standalone = lintReturn(retireeWithPhaseout);
    const withComputed = lintReturn(retireeWithPhaseout, computedRetiree);
    expect(standalone.blockedCodes).toEqual(withComputed.blockedCodes);
    expect(standalone.findings.map((f) => f.code)).toEqual(withComputed.findings.map((f) => f.code));
    expect(standalone.findings.some((f) => f.code === 'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED')).toBe(false);
  });
});
