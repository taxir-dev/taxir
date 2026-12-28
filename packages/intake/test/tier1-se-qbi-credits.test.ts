import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildTaxIRInputJsonSchema,
  cents,
  f1099rRef,
  payerRef,
  resolveJsonPointer,
  TaxIRReturnInputSchema,
  type AuthorityManifest,
  type TaxYear,
} from '@taxir/core';
import { F1099_R_BOX_CATALOG, get1099RBoxCatalog } from '../src/boxes/f1099-r.js';
import {
  assessTier1SeQbiCreditsIntake,
  buildTier1SeQbiCreditsFormTriggers,
  getTier1SeQbiCreditsMissingInputs,
} from '../src/triggers/tier1-se-qbi-credits.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

function collectLeafPointers(
  node: Record<string, unknown>,
  prefix: string,
  out: string[]
): void {
  if (node.type === 'object' && node.properties !== undefined) {
    for (const [k, child] of Object.entries(node.properties as Record<string, Record<string, unknown>>)) {
      collectLeafPointers(child, `${prefix}/${k}`, out);
    }
    return;
  }
  if (node.type === 'array' && node.items !== undefined) {
    const token = prefix.split('/').filter(Boolean).length <= 2 ? '{i}' : '{j}';
    collectLeafPointers(node.items as Record<string, unknown>, `${prefix}/${token}`, out);
    return;
  }
  out.push(prefix);
}

describe('Wave 2A Form 1099-R Box Catalog & Tier 1 Triggers', () => {
  it('maps 100% of Retirement1099RSchema leaf fields and resolves against populated input', () => {
    const schema = buildTaxIRInputJsonSchema() as Record<string, unknown>;
    const rootProps = schema.properties as Record<string, Record<string, unknown>>;
    const incomeProps = rootProps.income!.properties as Record<string, Record<string, unknown>>;

    const expectedPointers: string[] = [];
    collectLeafPointers(incomeProps.retirement1099R!, '/income/retirement1099R', expectedPointers);

    expect(F1099_R_BOX_CATALOG.map((b) => b.pointerPattern).sort()).toEqual(expectedPointers.sort());

    const sample = TaxIRReturnInputSchema.parse({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_1'),
            payer_ref: payerRef('p_1'),
            box1GrossDistributionCents: cents(1_000_000),
            stateTaxes: [{ stateCode: 'CA', stateDistributionCents: cents(1_000_000) }],
          },
        ],
      },
    });

    for (const entry of F1099_R_BOX_CATALOG) {
      const concrete = entry.pointerPattern.replace('{i}', '0').replace('{j}', '0');
      const resolved = resolveJsonPointer(sample, concrete);
      expect(resolved.ok, `Expected ${concrete} to resolve`).toBe(true);
    }

    for (const year of [2025, 2026] as const) {
      const manifest = loadManifest(year);
      for (const entry of get1099RBoxCatalog(year)) {
        expect(entry.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[entry.authorityRef.sourceId]).toBeDefined();
      }
      for (const trig of buildTier1SeQbiCreditsFormTriggers(year)) {
        expect(trig.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[trig.authorityRef.sourceId]).toBeDefined();
      }
    }
  });

  it('discovers Tier 1 forms, documents, warnings, and missing inputs across TY 2025 & 2026', () => {
    const assessment = assessTier1SeQbiCreditsIntake(
      {
        filingStatus: 'HOH',
        hasSelfEmploymentIncome: true,
        approximateTaxableIncomeBeforeQbiUsd: 250_000,
        hasQualifyingChildrenOrDependents: true,
        hasHsaActivity: true,
        hasW2Box12Codes: ['W'],
        hasRetirementDistributions: true,
        has1099RWithholding: true,
        hasNonRollover1099RPenaltyCode: true,
        electsQbiAggregationScheduleB: true,
      },
      2026
    );

    const formIds = assessment.requiredForms.map((f) => f.formId);
    expect(formIds).toEqual(
      expect.arrayContaining(['SCH_C', 'SCH_SE', 'F8995A', 'SCH_8812', 'F8889', 'SCH_1', 'SCH_2'])
    );
    expect(assessment.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining([
        'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED',
        'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED',
      ])
    );
    expect(assessment.blockedLintCodes).toEqual(
      expect.arrayContaining(['ERR_1099R_PENALTY_FORM5329_REQUIRED'])
    );
    expect(assessment.blockedLintCodes).not.toContain('ERR_QBI_AGGREGATION_UNSUPPORTED');

    const missing = getTier1SeQbiCreditsMissingInputs(
      { taxYear: 2026 },
      {
        hasSelfEmploymentIncome: true,
        hasQualifyingChildrenOrDependents: true,
        hasHsaActivity: true,
        hasRetirementDistributions: true,
      }
    );
    expect(missing.missingInputs.map((m) => m.pointer)).toEqual(
      expect.arrayContaining([
        '/income/scheduleC/0/grossReceiptsCents',
        '/dependents/0/ageTierTaxYearEnd',
        '/adjustments/hsa/0/coverageType',
        '/income/retirement1099R/0/box1GrossDistributionCents',
      ])
    );

    const pruned = getTier1SeQbiCreditsMissingInputs({ taxYear: 2025 });
    expect(pruned.missingInputs).toHaveLength(0);
    expect(pruned.prunedBranches.length).toBe(4);

    // F2: ERR_1099R_TAXABLE_NOT_DETERMINED suppressed in intake when same-owner Form 8606 covers Trad IRA gross
    const coveredBackdoor = getTier1SeQbiCreditsMissingInputs({
      taxYear: 2026,
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_conv'),
            payer_ref: payerRef('p_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: cents(750_000),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    expect(coveredBackdoor.activeLintCodes).not.toContain('ERR_1099R_TAXABLE_NOT_DETERMINED');

    const uncoveredPension = getTier1SeQbiCreditsMissingInputs({
      taxYear: 2026,
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_pen'),
            payer_ref: payerRef('p_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: cents(0),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: false,
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    expect(uncoveredPension.activeLintCodes).toContain('ERR_1099R_TAXABLE_NOT_DETERMINED');

    // BUG-F2-1: Roth IRA Code T with box2a > 0 and taxableAmountNotDeterminedInd = true STILL triggers ERR_1099R_TAXABLE_NOT_DETERMINED
    const codeTNotDet = getTier1SeQbiCreditsMissingInputs({
      taxYear: 2026,
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_roth_t'),
            payer_ref: payerRef('p_roth'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(500_000),
            box2aTaxableAmountCents: cents(100_000),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: 'T',
            iraSepSimpleInd: true,
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    expect(codeTNotDet.activeLintCodes).toContain('ERR_1099R_TAXABLE_NOT_DETERMINED');

    // BUG-F2-1: Roth Code T with box2a > 0 (determined) does NOT inflate Trad IRA gross to block Backdoor Roth suppression
    const codeTPlusBackdoor = getTier1SeQbiCreditsMissingInputs({
      taxYear: 2026,
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_roth_t'),
            payer_ref: payerRef('p_roth'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(1_000_000),
            box2aTaxableAmountCents: cents(200_000),
            taxableAmountNotDeterminedInd: false,
            box7DistributionCodeTxt: 'T',
            iraSepSimpleInd: true,
          },
          {
            f1099r_ref: f1099rRef('r_conv'),
            payer_ref: payerRef('p_trad'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: cents(750_000),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    expect(codeTPlusBackdoor.activeLintCodes).not.toContain('ERR_1099R_TAXABLE_NOT_DETERMINED');

    // BUG-F2-2 Repro A ($100.50 + $100.50 -> $202 covers $202) & Repro B ($100.40 + $100.40 -> $200 < $201)
    const halfCentCovered = getTier1SeQbiCreditsMissingInputs({
      taxYear: 2026,
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_202'),
            payer_ref: payerRef('p_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(20_200),
            box2aTaxableAmountCents: cents(20_200),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          totalNonConversionDistributionsCents: cents(10_050),
          totalRothConversionsCents: cents(10_050),
        },
      ],
    });
    expect(halfCentCovered.activeLintCodes).not.toContain('ERR_1099R_TAXABLE_NOT_DETERMINED');

    const halfCentUncovered = getTier1SeQbiCreditsMissingInputs({
      taxYear: 2026,
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_201'),
            payer_ref: payerRef('p_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(20_100),
            box2aTaxableAmountCents: cents(0),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          totalNonConversionDistributionsCents: cents(10_040),
          totalRothConversionsCents: cents(10_040),
        },
      ],
    });
    expect(halfCentUncovered.activeLintCodes).toContain('ERR_1099R_TAXABLE_NOT_DETERMINED');

    // BUG-F2-3: Mixed determined ($7,500) + uncovered not-determined ($5,000) Trad IRA slips with $7,500 Form 8606
    const mixedUncovered = getTier1SeQbiCreditsMissingInputs({
      taxYear: 2026,
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_det'),
            payer_ref: payerRef('p_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: cents(750_000),
            taxableAmountNotDeterminedInd: false,
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
          },
          {
            f1099r_ref: f1099rRef('r_uncov'),
            payer_ref: payerRef('p_2'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(500_000),
            box2aTaxableAmountCents: cents(0),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: true,
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    expect(mixedUncovered.activeLintCodes).toContain('ERR_1099R_TAXABLE_NOT_DETERMINED');
  });
});
