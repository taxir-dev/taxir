import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  FILING_STATUSES,
  getRuleset,
  type AuthorityManifest,
  type TaxYear,
} from '@taxir/core';
import { getRuleFacts } from '../src/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

describe('getRuleFacts authoritative threshold and rule cards', () => {
  it('returns accurate 2026 and 2025 rule cards matching getRuleset(taxYear)', () => {
    for (const year of [2025, 2026] as const) {
      const ruleset = getRuleset(year);
      const manifest = loadManifest(year);
      const allCards = getRuleFacts({}, year);

      expect(allCards.length).toBeGreaterThanOrEqual(27);

      const topics = new Set(allCards.map((c) => c.topic));
      expect(topics).toEqual(
        new Set([
          'standard_deduction',
          'brackets',
          'charitable',
          'payroll',
          'fbar',
          'scope_gates',
          'salt_cap',
          'sec68',
          'senior_deduction',
          'qbi',
          'ctc',
          'hsa',
          'amt',
          'niit',
          'medicare_surtax',
          'rental_real_estate',
          'passive_activity',
          'real_estate_professional',
          'vacation_home_personal_use',
          'feie',
          'ftc',
          'fatca_8938',
          'form_8606',
          'espp',
        ])
      );

      for (const card of allCards) {
        expect(card.taxYear).toBe(year);
        expect(card.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[card.authorityRef.sourceId]).toBeDefined();
      }

      for (const status of FILING_STATUSES) {
        const stdCard = getRuleFacts(
          { topic: 'standard_deduction', filingStatus: status },
          year
        ).find((c) => c.filingStatus === status);
        expect(stdCard?.parameters.baseStandardDeductionDollars).toBe(
          ruleset.standardDeduction.baseByStatus[status].value
        );

        const qdcgtwCard = getRuleFacts({ topic: 'brackets', filingStatus: status }, year).find(
          (c) => c.factId.startsWith('brackets_qdcgtw_')
        );
        expect(qdcgtwCard?.parameters.zeroRateCeilingDollars).toBe(
          ruleset.qdcgtw[status].zeroRateCeilingDollars
        );
        expect(qdcgtwCard?.parameters.fifteenRateCeilingDollars).toBe(
          ruleset.qdcgtw[status].fifteenRateCeilingDollars
        );

        const charityCard = getRuleFacts({ topic: 'charitable', filingStatus: status }, year).find(
          (c) => c.filingStatus === status
        );
        expect(charityCard?.parameters.enabled).toBe(ruleset.nonItemizerCharitableCap.enabled.value);
        expect(charityCard?.parameters.maxDeductionDollars).toBe(
          ruleset.nonItemizerCharitableCap.byFilingStatus[status].value
        );
      }

      const [payrollCard] = getRuleFacts({ topic: 'payroll' }, year);
      expect(payrollCard?.parameters.oasdiWageBaseDollars).toBe(
        ruleset.payroll.oasdiWageBaseDollars.value
      );
      expect(payrollCard?.parameters.oasdiMaxEmployeeWithholdingCents).toBe(
        ruleset.payroll.oasdiMaxEmployeeWithholdingCents.value
      );

      const [fbarCard] = getRuleFacts({ topic: 'fbar' }, year);
      expect(fbarCard?.parameters.aggregateForeignAccountThresholdUsd).toBe(10_000);
      expect(fbarCard?.parameters.lintCode).toBe('WARN_FBAR_REQUIRED');

      const eitcCard = getRuleFacts({ topic: 'scope_gates', formId: 'SCH_EIC' }, year)[0];
      expect(eitcCard?.parameters.investmentIncomeLimitDollars).toBe(
        ruleset.scopeGates.eitc.investmentIncomeLimitDollars.value
      );
      expect(eitcCard?.parameters.maxAgiMfj3PlusChildrenDollars).toBe(
        ruleset.scopeGates.eitc.maxAgiMfjDollars.value[3]
      );
    }
  });

  it('filters cleanly by topic, formId, and filingStatus', () => {
    const mfjBrackets = getRuleFacts({ topic: 'brackets', filingStatus: 'MFJ' }, 2026);
    expect(mfjBrackets).toHaveLength(2);
    expect(mfjBrackets.every((c) => c.filingStatus === 'MFJ')).toBe(true);

    const schBCards = getRuleFacts({ formId: 'SCH_B' }, 2026);
    expect(schBCards).toHaveLength(1);
    expect(schBCards[0]?.parameters.interestOrDividendsThresholdDollars).toBe(1_500);
  });
});
