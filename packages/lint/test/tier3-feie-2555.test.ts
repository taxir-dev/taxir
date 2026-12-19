import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  OTHER_LINT_CODES,
  SUPPORTED_TAX_YEARS,
  TaxIRReturnInputSchema,
  cents,
  depRef,
  getRuleset,
  wholeDollars,
  type AuthorityManifest,
  type ComputedForm2555Tier3,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
} from '@taxir/core';
import {
  TIER3_FEIE_2555_LINT_CODES,
  checkForm2555ActcBarred,
  checkForm2555FeitwStackingApplied,
  checkForm2555PptDaysBelow330,
  checkForm2555RevokedWithin5Years,
  checkForm2555UsGovtDisqualified,
  checkTotalizationSeExemptionApplied,
  evaluateTier3Feie2555Lint,
} from '../src/rules/tier3-feie-2555.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

function makeReturn(
  overrides: Partial<TaxIRReturnInputRaw> = {},
  taxYear: TaxYear = 2026
): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      ...overrides.header,
    },
    income: {
      w2: [],
      interest1099: [],
      dividends1099: [],
      ...overrides.income,
    },
    ...overrides,
  });
}

describe('@taxir/lint Tier 3 Form 2555 FEIE & Totalization rules', () => {
  it('registers all 6 frozen Wave 4 FEIE/Totalization codes in OTHER_LINT_CODES', () => {
    for (const code of TIER3_FEIE_2555_LINT_CODES) {
      expect(OTHER_LINT_CODES).toContain(code);
    }
    expect(TIER3_FEIE_2555_LINT_CODES).toHaveLength(6);
  });

  it('returns empty findings for plain domestic returns without Form 2555 or Totalization', () => {
    expect(evaluateTier3Feie2555Lint(makeReturn())).toEqual([]);
  });

  it.each(SUPPORTED_TAX_YEARS)(
    'emits all 3 disqualification ERROR codes with valid TY %d manifest sourceIds',
    (taxYear) => {
      const ruleset = getRuleset(taxYear);
      const manifest = loadManifest(taxYear);

      const disqualified = makeReturn(
        {
          header: {
            filingStatus: 'MFJ',
            taxpayerAgeBand: '24_to_54',
            spouseAgeBand: '24_to_54',
          },
          form2555: [
            {
              owner: 'TAXPAYER',
              employerTypeCd: 'US_GOVT',
              taxHomeCountryCd: 'DE',
              taxHomeEstablishedDt: '2023-01-01',
              qualificationTest: 'PHYSICAL_PRESENCE',
              pptPeriodStartDt: `${taxYear}-01-01`,
              pptPeriodEndDt: `${taxYear}-12-31`,
              qualifyingDaysInTaxYear: 300,
              foreignEmployerWagesCents: cents(12_000_000),
            },
            {
              owner: 'SPOUSE',
              employerTypeCd: 'FOREIGN_ENTITY',
              taxHomeCountryCd: 'DE',
              taxHomeEstablishedDt: '2023-01-01',
              qualificationTest: 'BONA_FIDE_RESIDENCE',
              bonaFideResidenceStartDt: '2023-01-01',
              qualifyingDaysInTaxYear: 365,
              foreignEmployerWagesCents: cents(10_000_000),
              revokedPriorFeieWithin5YearsInd: true,
            },
          ],
        },
        taxYear
      );

      const findings = evaluateTier3Feie2555Lint(disqualified, undefined, ruleset);
      const codes = findings.map((f) => f.code);
      expect(codes).toContain('ERR_FORM_2555_US_GOVT_DISQUALIFIED');
      expect(codes).toContain('ERR_FORM_2555_PPT_DAYS_BELOW_330');
      expect(codes).toContain('ERR_FORM_2555_REVOKED_WITHIN_5_YEARS');
      expect(codes).not.toContain('INFO_FORM_2555_FEITW_STACKING_APPLIED');

      for (const f of findings) {
        expect(f.severity).toBe('ERROR');
        expect(f.authorityRef.effectiveTaxYear).toBe(taxYear);
        expect(manifest.sources[f.authorityRef.sourceId]).toBeDefined();
      }

      // Direct rule checks verify exact pointer paths
      expect(checkForm2555UsGovtDisqualified(disqualified, ruleset)[0]?.pointers).toEqual([
        '/form2555/0/employerTypeCd',
      ]);
      expect(checkForm2555PptDaysBelow330(disqualified, ruleset)[0]?.pointers).toEqual([
        '/form2555/0/qualifyingDaysInTaxYear',
        '/form2555/0/pptPeriodStartDt',
        '/form2555/0/pptPeriodEndDt',
      ]);
      expect(checkForm2555RevokedWithin5Years(disqualified, ruleset)[0]?.pointers).toEqual([
        '/form2555/1/revokedPriorFeieWithin5YearsInd',
      ]);
    }
  );

  it('detects PPT travelLog below 330 foreign days even when qualifyingDaysInTaxYear >= 330', () => {
    const input = makeReturn({
      form2555: [
        {
          owner: 'TAXPAYER',
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2025-01-01',
          qualificationTest: 'PHYSICAL_PRESENCE',
          pptPeriodStartDt: '2026-01-01',
          pptPeriodEndDt: '2026-12-31',
          qualifyingDaysInTaxYear: 335,
          travelLog: [
            { countryCd: 'GB', arrivalDt: '2026-01-01', departureDt: '2026-11-25', daysInUs: 0 }, // 329 days
          ],
          foreignEmployerWagesCents: cents(12_000_000),
        },
      ],
    });

    const findings = checkForm2555PptDaysBelow330(input, getRuleset(2026));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.pointers).toContain('/form2555/0/travelLog');
  });

  it.each(SUPPORTED_TAX_YEARS)(
    'emits INFO_FORM_2555_FEITW_STACKING_APPLIED, INFO_FORM_2555_ACTC_BARRED, and INFO_TOTALIZATION_SE_EXEMPTION_APPLIED in TY %d',
    (taxYear) => {
      const ruleset = getRuleset(taxYear);
      const manifest = loadManifest(taxYear);

      const activeReturn = makeReturn(
        {
          header: {
            filingStatus: 'SINGLE',
            taxpayerAgeBand: '24_to_54',
            taxpayerHasValidWorkSsnInd: true,
          },
          dependents: [
            {
              dep_ref: depRef('dep_1'),
              relationshipCd: 'CHILD',
              ageTierTaxYearEnd: 'under_17',
              monthsLivedInHome: 12,
              usCitizenOrResidentInd: true,
              hasValidWorkSsnInd: true,
            },
          ],
          selfEmployment: {
            exemptTotalizationInd: true,
            totalizationCountryCd: 'GB',
          },
          form2555: [
            {
              owner: 'TAXPAYER',
              employerTypeCd: 'FOREIGN_ENTITY',
              taxHomeCountryCd: 'GB',
              taxHomeEstablishedDt: '2023-01-01',
              qualificationTest: 'BONA_FIDE_RESIDENCE',
              bonaFideResidenceStartDt: '2023-01-01',
              qualifyingDaysInTaxYear: 365,
              foreignEmployerWagesCents: cents(18_000_000), // $180,000 -> leaves positive TI
              housingLocalityCd: 'GB_LONDON',
            },
          ],
        },
        taxYear
      );

      // Standalone evaluation
      const standalone = evaluateTier3Feie2555Lint(activeReturn, undefined, ruleset);
      expect(standalone.map((f) => f.code)).toEqual([
        'INFO_FORM_2555_FEITW_STACKING_APPLIED',
        'INFO_FORM_2555_ACTC_BARRED',
        'INFO_TOTALIZATION_SE_EXEMPTION_APPLIED',
      ]);
      for (const f of standalone) {
        expect(f.severity).toBe('INFO');
        expect(f.authorityRef.effectiveTaxYear).toBe(taxYear);
        expect(manifest.sources[f.authorityRef.sourceId]).toBeDefined();
      }

      // Precomputed context overrides standalone cleanly
      const precomputed2555: ComputedForm2555Tier3 = {
        isAttached: true,
        filings: [],
        schedule1Line8dExclusionDollars: wholeDollars(-130_000),
        schedule1Line24jHousingDeductionDollars: wholeDollars(0),
        totalNetExcludedForMagiAndFeitwDollars: wholeDollars(130_000),
        barsRefundableActc: true,
      };
      const feitw = checkForm2555FeitwStackingApplied(activeReturn, ruleset, {
        form2555: precomputed2555,
        taxableIncomeLine15Dollars: wholeDollars(25_000),
      });
      expect(feitw?.code).toBe('INFO_FORM_2555_FEITW_STACKING_APPLIED');
      expect(feitw?.message).toContain('$130,000');

      const feitwZeroTi = checkForm2555FeitwStackingApplied(activeReturn, ruleset, {
        form2555: precomputed2555,
        taxableIncomeLine15Dollars: wholeDollars(0),
      });
      expect(feitwZeroTi).toBeNull();

      const actcBar = checkForm2555ActcBarred(activeReturn, ruleset, {
        form2555: precomputed2555,
      });
      expect(actcBar?.code).toBe('INFO_FORM_2555_ACTC_BARRED');

      const totalization = checkTotalizationSeExemptionApplied(activeReturn, ruleset);
      expect(totalization?.code).toBe('INFO_TOTALIZATION_SE_EXEMPTION_APPLIED');
      expect(totalization?.pointers).toEqual([
        '/selfEmployment/exemptTotalizationInd',
        '/selfEmployment/totalizationCountryCd',
      ]);
      expect(totalization?.message).toContain('GB');
    }
  );
});
