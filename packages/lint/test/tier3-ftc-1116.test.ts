import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  cents,
  employerRef,
  getRuleset,
  payerRef,
  resolveJsonPointer,
  w2Ref,
  wholeDollars,
  type AuthorityManifest,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
} from '@taxir/core';
import { computeForm1116Tier3 } from '../../calc/src/forms/f1116.js';
import {
  TIER3_FTC_1116_LINT_CODES,
  evaluateTier3Ftc1116Lint,
} from '../src/rules/tier3-ftc-1116.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

function makeInput(raw: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear: raw.taxYear ?? 2026,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      ...raw.header,
    },
    income: {
      w2: [],
      ...raw.income,
    },
    ...raw,
  });
}

describe('@taxir/lint Tier 3: Form 1116 Foreign Tax Credit Rules', () => {
  it('exports the exact 5 canonical Form 1116 lint codes', () => {
    expect(TIER3_FTC_1116_LINT_CODES).toEqual([
      'ERR_FORM_1116_SEC901J_SANCTIONED_COUNTRY',
      'ERR_FORM_1116_DEDUCTION_AND_CREDIT_CONFLICT',
      'INFO_FORM_1116_SEC904J_DIRECT_BYPASS',
      'INFO_FORM_1116_FORM2555_SCALEDOWN_APPLIED',
      'INFO_FORM_1116_CARRYOVER_GENERATED',
    ]);
  });

  it('emits ERR_FORM_1116_SEC901J_SANCTIONED_COUNTRY for explicit flag, ISO-2 codes, and payee statements across TY 2025 & TY 2026', () => {
    for (const taxYear of [2025, 2026] as const) {
      const manifest = loadManifest(taxYear);

      const input = makeInput({
        taxYear,
        income: {
          interest1099: [
            {
              payer_ref: payerRef('int_1'),
              box1InterestIncomeCents: cents(100_000),
              box6ForeignTaxPaidCents: cents(10_000),
              foreignCountryCd: 'KP',
            },
          ],
        },
        form1116: {
          baskets: [
            {
              incomeCategoryCd: 'GENERAL',
              items: [
                {
                  foreignCountryCd: 'IR',
                  grossForeignIncomeCents: cents(1_000_000),
                  foreignTaxesPaidOrAccruedCents: cents(200_000),
                  isSanctionedSec901jCountryInd: true,
                },
              ],
            },
          ],
        },
      });

      const computed = computeForm1116Tier3({
        input,
        taxableIncomeLine15Dollars: wholeDollars(50_000),
        regularTaxBeforeCreditsDollars: wholeDollars(6_000),
      });

      for (const findings of [
        evaluateTier3Ftc1116Lint(input, computed),
        evaluateTier3Ftc1116Lint(input),
      ]) {
        const err = findings.find((f) => f.code === 'ERR_FORM_1116_SEC901J_SANCTIONED_COUNTRY');
        expect(err).toBeDefined();
        expect(err?.severity).toBe('ERROR');
        expect(err?.authorityRef.effectiveTaxYear).toBe(taxYear);
        expect(manifest.sources[err!.authorityRef.sourceId]).toBeDefined();
        for (const ptr of err!.pointers) {
          expect(resolveJsonPointer(input, ptr).ok, `pointer ${ptr}`).toBe(true);
        }
      }
    }
  });

  it('emits ERR_FORM_1116_DEDUCTION_AND_CREDIT_CONFLICT on conflict and stays silent on clean deduction election', () => {
    for (const taxYear of [2025, 2026] as const) {
      const manifest = loadManifest(taxYear);

      // Clean deduction election (even though electDirectCreditSec904jInd defaults to true)
      const cleanDed = makeInput({
        taxYear,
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
        form1116: {
          electDeductionInsteadOfCreditInd: true,
          baskets: [],
        },
      });
      const cleanComputed = computeForm1116Tier3({ input: cleanDed });
      expect(evaluateTier3Ftc1116Lint(cleanDed, cleanComputed)).toEqual([]);
      expect(evaluateTier3Ftc1116Lint(cleanDed)).toEqual([]);

      // Conflict: deduction elected + claimsForm1116Ftc / baskets with foreign taxes
      const conflict = makeInput({
        taxYear,
        scopeTriggers: {
          claimsForm1116Ftc: true,
        },
        form1116: {
          electDeductionInsteadOfCreditInd: true,
          baskets: [
            {
              incomeCategoryCd: 'PASSIVE',
              items: [
                {
                  foreignCountryCd: 'CA',
                  grossForeignIncomeCents: cents(200_000),
                  foreignTaxesPaidOrAccruedCents: cents(20_000),
                },
              ],
            },
          ],
        },
      });
      const conflictFindings = evaluateTier3Ftc1116Lint(conflict);
      const err = conflictFindings.find(
        (f) => f.code === 'ERR_FORM_1116_DEDUCTION_AND_CREDIT_CONFLICT'
      );
      expect(err).toBeDefined();
      expect(err?.severity).toBe('ERROR');
      expect(err?.authorityRef.effectiveTaxYear).toBe(taxYear);
      expect(manifest.sources[err!.authorityRef.sourceId]).toBeDefined();
    }
  });

  it('emits INFO_FORM_1116_SEC904J_DIRECT_BYPASS for qualifying passive taxes across TY 2025 & TY 2026', () => {
    for (const taxYear of [2025, 2026] as const) {
      const ruleset = getRuleset(taxYear);
      const input = makeInput({
        taxYear,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(12_000_000),
            },
          ],
          dividends1099: [
            {
              payer_ref: payerRef('div_1'),
              box1aOrdinaryDividendsCents: cents(400_000),
              box7ForeignTaxPaidCents: cents(60_000),
              foreignCountryCd: 'GB',
            },
          ],
        },
      });

      const computed = computeForm1116Tier3({ input, ruleset });
      for (const findings of [
        evaluateTier3Ftc1116Lint(input, computed),
        evaluateTier3Ftc1116Lint(input),
      ]) {
        expect(findings.map((f) => f.code)).toEqual(['INFO_FORM_1116_SEC904J_DIRECT_BYPASS']);
        expect(findings[0]?.severity).toBe('INFO');
      }

      // $601 MFJ exceeds § 904(j) cap -> MUST NOT emit bypass
      const overCap = makeInput({
        taxYear,
        header: input.header,
        income: {
          w2: input.income.w2,
          dividends1099: [
            {
              payer_ref: payerRef('div_1'),
              box1aOrdinaryDividendsCents: cents(400_000),
              box7ForeignTaxPaidCents: cents(60_100),
              foreignCountryCd: 'GB',
            },
          ],
        },
      });
      const overComputed = computeForm1116Tier3({ input: overCap, ruleset });
      expect(
        evaluateTier3Ftc1116Lint(overCap, overComputed).some(
          (f) => f.code === 'INFO_FORM_1116_SEC904J_DIRECT_BYPASS'
        )
      ).toBe(false);
    }
  });

  it('emits INFO_FORM_1116_FORM2555_SCALEDOWN_APPLIED and INFO_FORM_1116_CARRYOVER_GENERATED across TY 2025 & TY 2026', () => {
    for (const taxYear of [2025, 2026] as const) {
      const ruleset = getRuleset(taxYear);
      const input = makeInput({
        taxYear,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        form2555: [
          {
            owner: 'TAXPAYER',
            employerTypeCd: 'FOREIGN_ENTITY',
            taxHomeCountryCd: 'DE',
            taxHomeEstablishedDt: '2022-01-01',
            qualificationTest: 'PHYSICAL_PRESENCE',
            qualifyingDaysInTaxYear: 365,
            foreignEmployerWagesCents: cents(20_000_000),
          },
        ],
        form1116: {
          baskets: [
            {
              incomeCategoryCd: 'GENERAL',
              items: [
                {
                  foreignCountryCd: 'DE',
                  grossForeignIncomeCents: cents(6_000_000),
                  foreignTaxesPaidOrAccruedCents: cents(5_000_000),
                  isForeignEarnedIncomeSubjectTo2555Ind: true,
                },
              ],
            },
          ],
        },
      });

      const computed = computeForm1116Tier3({
        input,
        ruleset,
        taxableIncomeLine15Dollars: wholeDollars(60_000),
        regularTaxBeforeCreditsDollars: wholeDollars(8_000),
        apportionableDeductionsLine3aDollars: wholeDollars(0),
      });

      for (const findings of [
        evaluateTier3Ftc1116Lint(input, computed),
        evaluateTier3Ftc1116Lint(input),
      ]) {
        expect(findings.map((f) => f.code)).toEqual([
          'INFO_FORM_1116_FORM2555_SCALEDOWN_APPLIED',
          'INFO_FORM_1116_CARRYOVER_GENERATED',
        ]);
        for (const f of findings) {
          expect(f.severity).toBe('INFO');
          expect(f.authorityRef.effectiveTaxYear).toBe(taxYear);
        }
      }
    }
  });
});
