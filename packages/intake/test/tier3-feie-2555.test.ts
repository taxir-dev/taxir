import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  SUPPORTED_TAX_YEARS,
  TaxIRReturnInputSchema,
  cents,
  resolveJsonPointer,
  type AuthorityManifest,
  type TaxYear,
} from '@taxir/core';
import {
  TIER3_FEIE_2555_RULE_FACT_TOPICS,
  assessTier3Feie2555Intake,
  buildTier3Feie2555FormTriggers,
  getTier3Feie2555MissingInputs,
  getTier3Feie2555RuleFacts,
} from '../src/triggers/tier3-feie-2555.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

describe('@taxir/intake Tier 3 Form 2555 FEIE triggers, missing inputs & rule facts', () => {
  it.each(SUPPORTED_TAX_YEARS)(
    'emits declarative triggers with valid TY %d manifest sourceIds',
    (taxYear) => {
      const manifest = loadManifest(taxYear);
      const triggers = buildTier3Feie2555FormTriggers(taxYear);
      expect(triggers.length).toBeGreaterThanOrEqual(8);

      const lintCodes = triggers.map((t) => t.lintCode).filter(Boolean);
      expect(lintCodes).toContain('ERR_FORM_2555_US_GOVT_DISQUALIFIED');
      expect(lintCodes).toContain('ERR_FORM_2555_PPT_DAYS_BELOW_330');
      expect(lintCodes).toContain('ERR_FORM_2555_REVOKED_WITHIN_5_YEARS');
      expect(lintCodes).toContain('INFO_FORM_2555_FEITW_STACKING_APPLIED');
      expect(lintCodes).toContain('INFO_FORM_2555_ACTC_BARRED');
      expect(lintCodes).toContain('INFO_TOTALIZATION_SE_EXEMPTION_APPLIED');

      for (const trigger of triggers) {
        expect(trigger.authorityRef.effectiveTaxYear).toBe(taxYear);
        expect(manifest.sources[trigger.authorityRef.sourceId]).toBeDefined();
      }
    }
  );

  it.each(SUPPORTED_TAX_YEARS)(
    'assesses Form 2555, housing, disqualifiers, ACTC bar, and Totalization signals in TY %d',
    (taxYear) => {
      const manifest = loadManifest(taxYear);

      const empty = assessTier3Feie2555Intake({}, taxYear);
      expect(empty.requiredForms).toEqual([]);
      expect(empty.optionalForms).toEqual([]);
      expect(empty.warnings).toEqual([]);

      const assessed = assessTier3Feie2555Intake(
        {
          claimsForm2555Feie: true,
          hasForeignHousingExpenses: true,
          hasForeignSelfEmploymentIncome: true,
          hasUsGovtForeignEmployer: true,
          revokedPriorFeieWithin5Years: true,
          hasQualifyingChildrenOrDependents: true,
          hasTotalizationSeExemption: true,
        },
        taxYear
      );

      expect(assessed.requiredForms.map((f) => f.formId)).toEqual(['F2555', 'SCH_1']);
      expect(assessed.optionalForms.map((f) => f.formId)).toEqual(['SCH_SE']);
      expect(assessed.activeTopics).toEqual(['feie']);
      expect(assessed.requiredDocuments.map((d) => d.docType)).toContain('1099_NEC');
      expect(assessed.requiredDocuments.map((d) => d.docType)).toContain('PAYMENT_RECORD');

      const warningCodes = assessed.warnings.map((w) => w.code);
      expect(warningCodes).toContain('ERR_FORM_2555_US_GOVT_DISQUALIFIED');
      expect(warningCodes).toContain('ERR_FORM_2555_REVOKED_WITHIN_5_YEARS');
      expect(warningCodes).toContain('INFO_FORM_2555_ACTC_BARRED');
      expect(warningCodes).toContain('INFO_FORM_2555_FEITW_STACKING_APPLIED');
      expect(warningCodes).toContain('INFO_TOTALIZATION_SE_EXEMPTION_APPLIED');

      for (const ref of assessed.authorityRefs) {
        expect(ref.effectiveTaxYear).toBe(taxYear);
        expect(manifest.sources[ref.sourceId]).toBeDefined();
      }
    }
  );

  it('prunes inactive branches and emits resolvable RFC 6901 missing-input pointers', () => {
    // 1. No Form 2555 or Totalization -> both pruned cleanly
    const pruned = getTier3Feie2555MissingInputs({ taxYear: 2026 });
    expect(pruned.isCompleteForCalculation).toBe(true);
    expect(pruned.resolvedForms).toEqual([]);
    expect(pruned.prunedBranches.map((b) => b.branchId)).toContain('tier3_form_2555');
    expect(pruned.prunedBranches.map((b) => b.branchId)).toContain('self_employment_totalization');

    // 2. Signal without array emits /form2555/0/* skeleton pointers
    const skeleton = getTier3Feie2555MissingInputs(
      { taxYear: 2026 },
      { claimsForm2555Feie: true }
    );
    expect(skeleton.isCompleteForCalculation).toBe(false);
    expect(skeleton.resolvedForms).toEqual(['F2555', 'SCH_1']);
    expect(skeleton.missingInputs.map((m) => m.pointer)).toEqual([
      '/form2555/0/employerTypeCd',
      '/form2555/0/taxHomeCountryCd',
      '/form2555/0/taxHomeEstablishedDt',
      '/form2555/0/qualificationTest',
      '/form2555/0/qualifyingDaysInTaxYear',
    ]);

    // 3. BFR filing without housing prunes PPT dates AND housing fields
    const bfrNoHousing = getTier3Feie2555MissingInputs({
      taxYear: 2026,
      form2555: [
        {
          owner: 'TAXPAYER',
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2024-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(15_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    });
    expect(bfrNoHousing.missingInputs.map((m) => m.pointer)).toEqual([
      '/form2555/0/bonaFideResidenceStartDt',
    ]);
    expect(bfrNoHousing.prunedBranches.map((b) => b.branchId)).toContain('form2555_0_ppt_dates');
    expect(bfrNoHousing.prunedBranches.map((b) => b.branchId)).toContain('form2555_0_housing');

    // 4. PPT filing claiming housing requires PPT dates, housing locality & expenses, prunes BFR dates
    const pptHousing = getTier3Feie2555MissingInputs({
      taxYear: 2026,
      form2555: [
        {
          owner: 'TAXPAYER',
          employerTypeCd: 'US_COMPANY',
          taxHomeCountryCd: 'SG',
          taxHomeEstablishedDt: '2025-01-01',
          qualificationTest: 'PHYSICAL_PRESENCE',
          qualifyingDaysInTaxYear: 300,
          foreignEmployerWagesCents: cents(15_000_000),
          claimsHousingExclusionOrDeductionInd: true,
        },
      ],
      selfEmployment: {
        exemptTotalizationInd: true,
      },
    });
    expect(pptHousing.isCompleteForCalculation).toBe(false);
    expect(pptHousing.prunedBranches.map((b) => b.branchId)).toContain('form2555_0_bfr_dates');
    expect(pptHousing.missingInputs.map((m) => m.pointer)).toEqual([
      '/form2555/0/pptPeriodStartDt',
      '/form2555/0/pptPeriodEndDt',
      '/form2555/0/housingLocalityCd',
      '/form2555/0/qualifiedHousingExpensesCents',
      '/selfEmployment/totalizationCountryCd',
    ]);
    expect(pptHousing.activeLintCodes).toContain('ERR_FORM_2555_PPT_DAYS_BELOW_330');
    expect(pptHousing.activeLintCodes).toContain('INFO_TOTALIZATION_SE_EXEMPTION_APPLIED');

    // Every emitted pointer must resolve cleanly against a fully populated TaxIRReturnInput
    const populatedSample = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      selfEmployment: { exemptTotalizationInd: true, totalizationCountryCd: 'SG' },
      form2555: [
        {
          owner: 'TAXPAYER',
          employerTypeCd: 'US_COMPANY',
          taxHomeCountryCd: 'SG',
          taxHomeEstablishedDt: '2025-01-01',
          qualificationTest: 'PHYSICAL_PRESENCE',
          bonaFideResidenceStartDt: '2025-01-01',
          pptPeriodStartDt: '2026-01-01',
          pptPeriodEndDt: '2026-12-31',
          qualifyingDaysInTaxYear: 340,
          foreignEmployerWagesCents: cents(15_000_000),
          qualifiedHousingExpensesCents: cents(5_000_000),
          housingLocalityCd: 'SG_SINGAPORE',
          claimsHousingExclusionOrDeductionInd: true,
        },
      ],
    });
    for (const item of [...skeleton.missingInputs, ...bfrNoHousing.missingInputs, ...pptHousing.missingInputs]) {
      const resolved = resolveJsonPointer(populatedSample, item.pointer);
      expect(resolved.ok, `Expected ${item.pointer} to resolve`).toBe(true);
    }
  });

  it.each(SUPPORTED_TAX_YEARS)(
    'returns authoritative TY %d rule fact cards derived from ruleset',
    (taxYear) => {
      const manifest = loadManifest(taxYear);
      const cards = getTier3Feie2555RuleFacts({}, taxYear);
      expect(TIER3_FEIE_2555_RULE_FACT_TOPICS).toEqual(['feie']);
      expect(cards).toHaveLength(4);

      const maxCard = cards.find((c) => c.factId.includes('max_exclusion'));
      expect(maxCard?.parameters.maxExclusionDollars).toBe(taxYear === 2026 ? 132_900 : 130_000);

      const housingCard = cards.find((c) => c.factId.includes('housing_limits'));
      expect(housingCard?.parameters.housingBaseAnnualDollars).toBe(
        taxYear === 2026 ? 21_264 : 20_800
      );

      const seCards = getTier3Feie2555RuleFacts({ formId: 'SCH_SE' }, taxYear);
      expect(seCards).toHaveLength(1);
      expect(seCards[0]?.factId).toContain('totalization');

      for (const card of cards) {
        expect(card.authorityRef.effectiveTaxYear).toBe(taxYear);
        expect(manifest.sources[card.authorityRef.sourceId]).toBeDefined();
      }
    }
  );
});
