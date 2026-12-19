import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  FILING_STATUSES,
  TaxIRReturnInputSchema,
  cents,
  getRuleset,
  payerRef,
  resolveJsonPointer,
  type AuthorityManifest,
  type TaxYear,
} from '@taxir/core';
import {
  assessTier3Ftc1116Intake,
  buildTier3Ftc1116FormTriggers,
  getTier3Ftc1116MissingInputs,
  getTier3Ftc1116RuleFacts,
} from '../src/triggers/tier3-ftc-1116.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

describe('@taxir/intake Tier 3: Form 1116 Foreign Tax Credit Triggers', () => {
  it('returns accurate rule fact cards for topic ftc across TY 2025 & TY 2026', () => {
    for (const year of [2025, 2026] as const) {
      const ruleset = getRuleset(year);
      const manifest = loadManifest(year);

      const allCards = getTier3Ftc1116RuleFacts({}, year);
      expect(allCards).toHaveLength(6); // 5 per status + 1 cross-form rules card

      for (const card of allCards) {
        expect(card.taxYear).toBe(year);
        expect(card.topic).toBe('ftc');
        expect(card.formId).toBe('F1116');
        expect(card.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[card.authorityRef.sourceId]).toBeDefined();
      }

      for (const status of FILING_STATUSES) {
        const card = getTier3Ftc1116RuleFacts({ topic: 'ftc', filingStatus: status }, year).find(
          (c) => c.filingStatus === status
        );
        expect(card?.parameters.sec904jDirectCreditCapDollars).toBe(
          ruleset.foreignTaxCredit.sec904jDirectCreditCapByStatus[status].value
        );
        expect(card?.parameters.carrybackYears).toBe(1);
        expect(card?.parameters.carryforwardYears).toBe(10);
        expect(card?.parameters.qdcgtwAdjustmentExemptForeignGainCapDollars).toBe(20_000);
        expect(card?.parameters.topOrdinaryRateBps).toBe(3_700);
      }

      // Filtering by unrelated topic yields empty
      expect(getTier3Ftc1116RuleFacts({ topic: 'amt' }, year)).toEqual([]);
    }
  });

  it('discovers § 904(j) direct bypass, full multi-basket Form 1116, deduction election, and advisories', () => {
    for (const year of [2025, 2026] as const) {
      // 1. Clean § 904(j) direct bypass (MFJ $500 <= $600)
      const bypass = assessTier3Ftc1116Intake(
        {
          filingStatus: 'MFJ',
          hasForeignTaxesPaid: true,
          approximateForeignTaxesPaidUsd: 500,
          allForeignIncomePassivePayeeStatements: true,
        },
        year
      );
      expect(bypass.supported).toBe(true);
      expect(bypass.requiredForms.map((f) => f.formId)).toEqual(['F1040', 'SCH_3']);
      expect(bypass.warnings.map((w) => w.code)).toEqual(['INFO_FORM_1116_SEC904J_DIRECT_BYPASS']);

      // 2. Multi-basket Form 1116 with Form 2555, sanctioned country, carryover & dependents
      const full = assessTier3Ftc1116Intake(
        {
          filingStatus: 'SINGLE',
          claimsForm1116Ftc: true,
          approximateForeignTaxesPaidUsd: 2_500,
          hasForeignGeneralOrBranchIncome: true,
          hasPriorFtcCarryforwards: true,
          hasForeignEarnedIncomeOrPresence: true,
          hasSanctionedSec901jCountryTax: true,
          hasQualifyingChildrenOrDependents: true,
        },
        year
      );
      expect(full.requiredForms.map((f) => f.formId)).toEqual(['F1040', 'F1116', 'SCH_3']);
      expect(full.optionalForms.map((f) => f.formId)).toEqual(['SCH_8812']);
      expect(full.warnings.map((w) => w.code)).toEqual([
        'ERR_FORM_1116_SEC901J_SANCTIONED_COUNTRY',
        'INFO_FORM_1116_FORM2555_SCALEDOWN_APPLIED',
        'INFO_FORM_1116_CARRYOVER_GENERATED',
      ]);
      expect(full.requiredDocuments.map((d) => d.docType)).toEqual([
        '1099_INT',
        '1099_DIV',
        'FOREIGN_ACCOUNT_STATEMENT',
      ]);

      // 3. Deduction elected instead of credit routes to Schedule A
      const ded = assessTier3Ftc1116Intake(
        {
          filingStatus: 'SINGLE',
          hasForeignTaxesPaid: true,
          electsForeignTaxDeductionInsteadOfCredit: true,
        },
        year
      );
      expect(ded.requiredForms.map((f) => f.formId)).toEqual(['F1040', 'SCH_A']);
    }
  });

  it('builds valid declarative form triggers and performs branch-pruned missing-input resolution with valid RFC 6901 pointers', () => {
    for (const year of [2025, 2026] as const) {
      const manifest = loadManifest(year);
      const triggers = buildTier3Ftc1116FormTriggers(year);
      expect(triggers).toHaveLength(7);
      for (const trigger of triggers) {
        expect(trigger.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[trigger.authorityRef.sourceId]).toBeDefined();
      }
    }

    // Pruned when no FTC signal exists
    const pruned = getTier3Ftc1116MissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: { w2: [] },
    });
    expect(pruned.isCompleteForCalculation).toBe(true);
    expect(pruned.prunedBranches.map((b) => b.branchId)).toEqual(['tier3_form_1116_ftc']);

    // Pruned when § 904(j) direct bypass satisfied by payee statements
    const bypassPruned = getTier3Ftc1116MissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(200_000),
            box7ForeignTaxPaidCents: cents(20_000),
            foreignCountryCd: 'CA',
          },
        ],
      },
    });
    expect(bypassPruned.isCompleteForCalculation).toBe(true);
    expect(bypassPruned.resolvedForms).toEqual(['F1040', 'SCH_3']);
    expect(bypassPruned.prunedBranches.map((b) => b.branchId)).toEqual([
      'tier3_form_1116_sec904j_bypass',
    ]);

    // Pruned when deduction elected instead of credit
    const dedPruned = getTier3Ftc1116MissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      form1116: { electDeductionInsteadOfCreditInd: true },
    });
    expect(dedPruned.isCompleteForCalculation).toBe(true);
    expect(dedPruned.resolvedForms).toEqual(['F1040', 'SCH_A']);
    expect(dedPruned.prunedBranches.map((b) => b.branchId)).toEqual([
      'tier3_form_1116_deduction_elected',
    ]);

    // Incomplete Form 1116 basket surfaces exact required pointers
    const incomplete = getTier3Ftc1116MissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      form1116: {
        baskets: [
          {
            items: [{}],
            priorCarryforwards: [{}],
          },
        ],
      },
    });
    expect(incomplete.isCompleteForCalculation).toBe(false);
    expect(incomplete.missingInputs.filter((m) => m.required).map((m) => m.pointer)).toEqual([
      '/form1116/baskets/0/incomeCategoryCd',
      '/form1116/baskets/0/items/0/foreignCountryCd',
      '/form1116/baskets/0/items/0/grossForeignIncomeCents',
      '/form1116/baskets/0/items/0/foreignTaxesPaidOrAccruedCents',
      '/form1116/baskets/0/priorCarryforwards/0/originTaxYear',
      '/form1116/baskets/0/priorCarryforwards/0/remainingCarryforwardCents',
    ]);

    // Fully populated Form 1116 resolves cleanly and passes resolveJsonPointer checks
    const populated = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'PASSIVE',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(500_000),
                grossForeignQualifiedDividendsAndLtcgCents: cents(200_000),
                definitelyRelatedDeductionsCents: cents(10_000),
                foreignTaxesPaidOrAccruedCents: cents(75_000),
              },
            ],
            priorCarryforwards: [
              {
                originTaxYear: 2024,
                remainingCarryforwardCents: cents(5_000),
              },
            ],
          },
        ],
      },
    });

    const complete = getTier3Ftc1116MissingInputs(
      populated as unknown as Record<string, unknown>
    );
    expect(complete.isCompleteForCalculation).toBe(true);
    expect(complete.missingInputs).toEqual([]);

    for (const ptr of [
      '/form1116/baskets/0/incomeCategoryCd',
      '/form1116/baskets/0/items/0/foreignCountryCd',
      '/form1116/baskets/0/items/0/grossForeignIncomeCents',
      '/form1116/baskets/0/items/0/grossForeignQualifiedDividendsAndLtcgCents',
      '/form1116/baskets/0/items/0/definitelyRelatedDeductionsCents',
      '/form1116/baskets/0/items/0/foreignTaxesPaidOrAccruedCents',
      '/form1116/baskets/0/priorCarryforwards/0/originTaxYear',
      '/form1116/baskets/0/priorCarryforwards/0/remainingCarryforwardCents',
    ]) {
      expect(resolveJsonPointer(populated, ptr).ok, `Expected ${ptr} to resolve`).toBe(true);
    }
  });
});
