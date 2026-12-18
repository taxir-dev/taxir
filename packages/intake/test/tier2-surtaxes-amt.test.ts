import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  FILING_STATUSES,
  TaxIRReturnInputSchema,
  cents,
  employerRef,
  getRuleset,
  resolveJsonPointer,
  w2Ref,
  type AuthorityManifest,
  type TaxYear,
} from '@taxir/core';
import {
  assessTier2SurtaxesAmtIntake,
  buildTier2SurtaxesAmtFormTriggers,
  getTier2SurtaxesAmtMissingInputs,
  getTier2SurtaxesAmtRuleFacts,
} from '../src/triggers/tier2-surtaxes-amt.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

describe('@taxir/intake Tier 2: Form 8959, Form 8960, Form 6251 & Form 4868 Triggers', () => {
  it('returns accurate rule fact cards for topics medicare_surtax, niit, and amt across TY 2025 & TY 2026', () => {
    for (const year of [2025, 2026] as const) {
      const ruleset = getRuleset(year);
      const manifest = loadManifest(year);

      const allCards = getTier2SurtaxesAmtRuleFacts({}, year);
      expect(allCards).toHaveLength(16); // 5 per status * 3 topics + 1 Form 8959 withholding card

      for (const card of allCards) {
        expect(card.taxYear).toBe(year);
        expect(card.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[card.authorityRef.sourceId]).toBeDefined();
      }

      for (const status of FILING_STATUSES) {
        const medCard = getTier2SurtaxesAmtRuleFacts(
          { topic: 'medicare_surtax', filingStatus: status },
          year
        ).find((c) => c.filingStatus === status);
        expect(medCard?.parameters.filingThresholdDollars).toBe(
          ruleset.additionalMedicareTax.thresholdByStatus[status].value
        );
        expect(medCard?.parameters.rateBps).toBe(90);

        const niitCard = getTier2SurtaxesAmtRuleFacts(
          { topic: 'niit', filingStatus: status },
          year
        ).find((c) => c.filingStatus === status);
        expect(niitCard?.parameters.filingThresholdDollars).toBe(
          ruleset.niit.thresholdByStatus[status].value
        );
        expect(niitCard?.parameters.rateBps).toBe(380);

        const amtCard = getTier2SurtaxesAmtRuleFacts(
          { topic: 'amt', filingStatus: status },
          year
        ).find((c) => c.filingStatus === status);
        expect(amtCard?.parameters.exemptionDollars).toBe(
          ruleset.amt.exemptionByStatus[status].value
        );
        expect(amtCard?.parameters.phaseoutThresholdDollars).toBe(
          ruleset.amt.phaseoutThresholdByStatus[status].value
        );
        expect(amtCard?.parameters.phaseoutRateBps).toBe(year === 2026 ? 5_000 : 2_500);
      }

      // Explicitly verify QSS $200k vs $250k asymmetry in rule facts
      const qssMed = getTier2SurtaxesAmtRuleFacts(
        { topic: 'medicare_surtax', filingStatus: 'QSS' },
        year
      ).find((c) => c.filingStatus === 'QSS');
      const qssNiit = getTier2SurtaxesAmtRuleFacts(
        { topic: 'niit', filingStatus: 'QSS' },
        year
      ).find((c) => c.filingStatus === 'QSS');
      expect(qssMed?.parameters.filingThresholdDollars).toBe(200_000);
      expect(qssMed?.parameters.qssAsymmetryVsForm8960).toBe(true);
      expect(qssNiit?.parameters.filingThresholdDollars).toBe(250_000);
      expect(qssNiit?.parameters.qssAsymmetryVsForm8959).toBe(true);
    }

    // Complete AMT phaseout thresholds in 2026 vs 2025
    const amtSingle2026 = getTier2SurtaxesAmtRuleFacts(
      { topic: 'amt', filingStatus: 'SINGLE' },
      2026
    )[0];
    const amtSingle2025 = getTier2SurtaxesAmtRuleFacts(
      { topic: 'amt', filingStatus: 'SINGLE' },
      2025
    )[0];
    expect(amtSingle2026?.parameters.completePhaseoutDollars).toBe(680_200);
    expect(amtSingle2025?.parameters.completePhaseoutDollars).toBe(978_750);
  });

  it('discovers Form 8959, Form 8960, Form 6251, Form 4868, QSS/SALT warnings, and Form 3921 ISO hard-stop', () => {
    // 1. QSS at $225,000 -> requires F8959 (with QSS $200k warning) & SCH_2, NOT F8960
    const qss225 = assessTier2SurtaxesAmtIntake({
      filingStatus: 'QSS',
      hasW2Wages: true,
      approximateMedicareWagesUsd: 210_000,
      hasInterestOrDividends: true,
      approximateAgiUsd: 225_000,
    });
    expect(qss225.supported).toBe(true);
    expect(qss225.requiredForms.map((f) => f.formId)).toEqual(['F1040', 'F8959', 'SCH_2']);
    expect(qss225.warnings.map((w) => w.code)).toEqual([
      'INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED',
    ]);

    // 2. QSS at $275,000 with investment income -> requires F8959, F8960, SCH_2 and emits both QSS info warnings
    const qss275 = assessTier2SurtaxesAmtIntake({
      filingStatus: 'QSS',
      hasW2Wages: true,
      approximateMedicareWagesUsd: 225_000,
      hasInterestOrDividends: true,
      approximateAgiUsd: 275_000,
    });
    expect(qss275.requiredForms.map((f) => f.formId)).toEqual([
      'F1040',
      'F8959',
      'F8960',
      'SCH_2',
    ]);
    expect(qss275.warnings.map((w) => w.code)).toEqual([
      'INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED',
      'INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED',
    ]);

    // 3. High SALT + $550,000 AGI + Form 4868 extension + Form 3921 ISO hard-stop
    const complex = assessTier2SurtaxesAmtIntake({
      filingStatus: 'SINGLE',
      hasHighSaltItemizedDeductions: true,
      approximateAgiUsd: 550_000,
      hasPrivateActivityBondInterest: true,
      hasIsoExercise3921: true,
      requestingExtension4868: true,
      outOfCountryOnDueDateInd: true,
    });
    expect(complex.supported).toBe(false);
    expect(complex.blockedForms).toHaveLength(1);
    expect(complex.blockedForms[0]?.formId).toBe('F3921');
    expect(complex.blockedForms[0]?.lintCode).toBe('ERR_UNSUPPORTED_COMPLEX_FORM');
    expect(complex.requiredForms.map((f) => f.formId)).toEqual([
      'F1040',
      'F6251',
      'SCH_2',
      'F4868',
    ]);
    expect(complex.warnings.map((w) => w.code)).toEqual([
      'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED',
    ]);
    expect(complex.requiredDocuments.map((d) => d.docType)).toEqual([
      '1099_INT',
      'PAYMENT_RECORD',
    ]);
  });

  it('builds valid declarative form triggers and performs branch-pruned missing-input resolution for Tier 2 & Form 4868', () => {
    for (const year of [2025, 2026] as const) {
      const manifest = loadManifest(year);
      const triggers = buildTier2SurtaxesAmtFormTriggers(year);
      expect(triggers.map((t) => t.formId)).toEqual([
        'F8959',
        'F8959',
        'F8960',
        'F8960',
        'F6251',
        'F6251',
        'F3921',
        'F4868',
        'SCH_2',
      ]);
      for (const trigger of triggers) {
        expect(trigger.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[trigger.authorityRef.sourceId]).toBeDefined();
      }
    }

    // Pruned when no Tier 2 / Form 4868 triggers are active
    const prunedPlan = getTier2SurtaxesAmtMissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: { w2: [] },
    });
    expect(prunedPlan.isCompleteForCalculation).toBe(true);
    expect(prunedPlan.prunedBranches.map((b) => b.branchId)).toEqual([
      'tier2_form_8959_medicare_surtax',
      'tier2_form_8960_niit',
      'tier2_form_6251_amt',
      'tier2_form_4868_extension',
    ]);

    // Active Form 4868, Form 8960 w/ Form 2555, and Form 8959 missing W-2 Box 5
    const activePlan = getTier2SurtaxesAmtMissingInputs(
      {
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(25_000_000),
            },
          ],
        },
        extension4868: {
          requestingExtensionInd: true,
        },
      },
      {
        hasAdditionalMedicareTax8959: true,
        hasNiit8960: true,
        hasForeignEarnedIncomeOrPresence: true,
        hasAmtPreferenceItems6251: true,
      }
    );
    expect(activePlan.isCompleteForCalculation).toBe(false);
    expect(activePlan.resolvedForms).toEqual(['F1040', 'F8959', 'SCH_2', 'F8960', 'F6251', 'F4868']);
    expect(activePlan.missingInputs.filter((m) => m.required).map((m) => m.pointer)).toEqual([
      '/income/w2/0/box5MedicareWagesCents',
      '/niit/form2555ExcludedForeignIncomeCents',
      '/extension4868/amountPaidWithExtensionCents',
    ]);

    // Verify all schema pointers resolve cleanly on a populated TaxIRReturnInput
    const populated = TaxIRReturnInputSchema.parse({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(25_000_000),
            box5MedicareWagesCents: cents(25_000_000),
            box6MedicareTaxWithheldCents: cents(407_500),
          },
        ],
      },
      amt: {
        otherAmtAdjustmentsCents: cents(100_000),
        priorYearTaxRefundIncludedInIncomeCents: cents(50_000),
      },
      niit: {
        investmentExpensesAllocableToNiiCents: cents(25_000),
        form2555ExcludedForeignIncomeCents: cents(0),
      },
      extension4868: {
        requestingExtensionInd: true,
        outOfCountryOnDueDateInd: false,
        estimatedTotalTaxLiabilityCents: cents(5_000_000),
        amountPaidWithExtensionCents: cents(500_000),
      },
    });
    const resolvedPlan = getTier2SurtaxesAmtMissingInputs(
      populated as unknown as Record<string, unknown>,
      { hasAdditionalMedicareTax8959: true }
    );
    expect(resolvedPlan.isCompleteForCalculation).toBe(true);
    expect(resolvedPlan.missingInputs).toEqual([]);

    for (const ptr of [
      '/amt/otherAmtAdjustmentsCents',
      '/amt/priorYearTaxRefundIncludedInIncomeCents',
      '/niit/investmentExpensesAllocableToNiiCents',
      '/niit/form2555ExcludedForeignIncomeCents',
      '/extension4868/requestingExtensionInd',
      '/extension4868/outOfCountryOnDueDateInd',
      '/extension4868/estimatedTotalTaxLiabilityCents',
      '/extension4868/amountPaidWithExtensionCents',
    ]) {
      const check = resolveJsonPointer(populated, ptr);
      expect(check.ok, `Expected pointer ${ptr} to resolve`).toBe(true);
    }
  });
});
