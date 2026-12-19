import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  FILING_STATUSES,
  assetRef,
  cents,
  getRuleset,
  type AuthorityManifest,
  type TaxYear,
} from '@taxir/core';
import {
  assessTier3Form8938And8606Intake,
  buildTier3Form8938And8606FormTriggers,
  getTier3Form8938And8606MissingInputs,
  getTier3Form8938And8606RuleFacts,
} from '../src/triggers/tier3-8938-8606.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

describe('@taxir/intake Tier 3: Form 8938 & Form 8606 Triggers', () => {
  it('returns manifest-valid rule fact cards for fatca_8938, form_8606, and fbar across TY 2025 & TY 2026', () => {
    for (const year of [2025, 2026] as const) {
      const ruleset = getRuleset(year);
      const manifest = loadManifest(year);
      const cards = getTier3Form8938And8606RuleFacts({}, year);

      expect(cards).toHaveLength(7);
      for (const card of cards) {
        expect(card.taxYear).toBe(year);
        expect(card.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[card.authorityRef.sourceId]).toBeDefined();
      }

      for (const status of FILING_STATUSES) {
        const fatca = getTier3Form8938And8606RuleFacts(
          { topic: 'fatca_8938', filingStatus: status },
          year
        );
        expect(fatca).toHaveLength(1);
        expect(fatca[0]?.parameters.domesticYearEndThresholdDollars).toBe(
          ruleset.fatcaForm8938.domesticYearEndThresholdByStatus[status].value
        );
        expect(fatca[0]?.parameters.abroadAnyDayThresholdDollars).toBe(
          ruleset.fatcaForm8938.abroadAnyDayThresholdByStatus[status].value
        );
      }

      const f8606 = getTier3Form8938And8606RuleFacts({ topic: 'form_8606' }, year)[0]!;
      expect(f8606.parameters.iraAnnualContributionLimitUnder50Dollars).toBe(
        year === 2026 ? 7_500 : 7_000
      );
      expect(f8606.parameters.iraCatchUpAge50Dollars).toBe(year === 2026 ? 1_100 : 1_000);
      expect(f8606.parameters.iraTotalLimitAge50PlusDollars).toBe(year === 2026 ? 8_600 : 8_000);
      expect(f8606.parameters.line10RatioScale).toBe(100_000);

      const triggers = buildTier3Form8938And8606FormTriggers(year);
      expect(triggers).toHaveLength(7);
      for (const trig of triggers) {
        expect(manifest.sources[trig.authorityRef.sourceId]).toBeDefined();
      }
    }
  });

  it('discovers Form 8938 domestic vs abroad thresholds, FBAR warnings, and Form 8606 Backdoor Roth pro-rata warnings', () => {
    // 1. MFJ domestic $180k -> requires F8938 + SCH_B + INFO + WARN_FBAR_REQUIRED
    const dom = assessTier3Form8938And8606Intake({
      filingStatus: 'MFJ',
      qualifiesAbroadThresholdInd: false,
      yearEndForeignAssetValueUsd: 180_000,
      maxForeignAssetValueUsd: 210_000,
    });
    expect(dom.supported).toBe(true);
    expect(dom.requiredForms.map((f) => f.formId)).toEqual(['F1040', 'F8938', 'SCH_B']);
    expect(dom.warnings.map((w) => w.code)).toEqual([
      'INFO_FORM_8938_THRESHOLD_MET',
      'WARN_FBAR_REQUIRED',
    ]);

    // 2. Same $180k/$210k abroad -> F8938 optional, FBAR still warned
    const abr = assessTier3Form8938And8606Intake({
      filingStatus: 'MFJ',
      qualifiesAbroadThresholdInd: true,
      yearEndForeignAssetValueUsd: 180_000,
      maxForeignAssetValueUsd: 210_000,
    });
    expect(abr.requiredForms.map((f) => f.formId)).toEqual(['F1040', 'SCH_B']);
    expect(abr.optionalForms.map((f) => f.formId)).toEqual(['F8938']);
    expect(abr.warnings.map((w) => w.code)).toEqual(['WARN_FBAR_REQUIRED']);

    // 3. Backdoor Roth with existing pre-tax IRA balance -> requires F8606 + 1099_R + pro-rata warning
    const roth = assessTier3Form8938And8606Intake({
      hasBackdoorRothConversion: true,
      hasExistingPreTaxTradIraBalance: true,
    });
    expect(roth.requiredForms.map((f) => f.formId)).toEqual(['F1040', 'F8606']);
    expect(roth.requiredDocuments.map((d) => d.docType)).toEqual(['1099_R']);
    expect(roth.warnings.map((w) => w.code)).toEqual(['WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION']);
  });

  it('prunes inactive branches and surfaces exact missing RFC 6901 pointers when active', () => {
    const pruned = getTier3Form8938And8606MissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    });
    expect(pruned.isCompleteForCalculation).toBe(true);
    expect(pruned.missingInputs).toEqual([]);
    expect(pruned.prunedBranches.map((b) => b.branchId)).toEqual([
      'tier3_form_8938_fatca',
      'tier3_form_8606_backdoor_roth',
    ]);

    const incomplete = getTier3Form8938And8606MissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      form8938: { assets: [{}] },
      form8606: [{}],
    });
    expect(incomplete.isCompleteForCalculation).toBe(false);
    expect(incomplete.resolvedForms).toEqual(['F1040', 'F8938', 'F8606']);
    const pointers = incomplete.missingInputs.map((m) => m.pointer);
    expect(pointers).toContain('/form8938/assets/0/asset_ref');
    expect(pointers).toContain('/form8938/assets/0/assetClass');
    expect(pointers).toContain('/form8938/assets/0/institutionCountryCd');
    expect(pointers).toContain('/form8938/assets/0/maxValueCents');
    expect(pointers).toContain('/form8938/assets/0/yearEndValueCents');
    expect(pointers).toContain('/form8606/0/nondeductibleContributionsCents');
    expect(pointers).toContain('/form8606/0/priorYearTotalBasisCents');
    expect(pointers).toContain('/form8606/0/yearEndTradSepSimpleIraValueCents');
    expect(pointers).toContain('/form8606/0/totalRothConversionsCents');
    expect(pointers).toContain('/form8606/0/age50OrOlderInd');

    const complete = getTier3Form8938And8606MissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      form8938: {
        assets: [
          {
            asset_ref: assetRef('a_1'),
            assetClass: 'DEPOSIT_ACCOUNT',
            institutionCountryCd: 'GB',
            maxValueCents: cents(5_000_000),
            yearEndValueCents: cents(4_000_000),
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          age50OrOlderInd: false,
          nondeductibleContributionsCents: cents(750_000),
          priorYearTotalBasisCents: cents(0),
          yearEndTradSepSimpleIraValueCents: cents(0),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    expect(complete.isCompleteForCalculation).toBe(true);
    expect(complete.missingInputs).toEqual([]);
  });
});
