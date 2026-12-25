import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assetRef,
  cents,
  f1099rRef,
  getRuleset,
  payerRef,
  TaxIRReturnInputSchema,
  type AuthorityManifest,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
} from '@taxir/core';
import { computeForm8938Tier3 } from '../../calc/src/forms/f8938.js';
import { computeForm8606Tier3 } from '../../calc/src/forms/f8606.js';
import { lintReturn } from '../src/index.js';
import {
  evaluateTier3Form8938And8606Lint,
  TIER3_FORM_8938_8606_LINT_CODES,
} from '../src/rules/tier3-8938-8606.js';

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
    ...raw,
  });
}

describe('@taxir/lint Tier 3: Form 8938 & Form 8606 Rules', () => {
  it('emits INFO_FORM_8938_THRESHOLD_MET and WARN_FBAR_REQUIRED accurately across domestic/abroad thresholds and $10k FBAR cliff', () => {
    const r26 = getRuleset(2026);
    const manifest26 = loadManifest(2026);

    // 1. $10,000 exact -> neither code emitted
    const exact10k = makeInput({
      form8938: {
        assets: [
          {
            asset_ref: assetRef('a_10k'),
            assetClass: 'DEPOSIT_ACCOUNT',
            institutionCountryCd: 'CA',
            maxValueCents: cents(1_000_000),
            yearEndValueCents: cents(1_000_000),
          },
        ],
      },
    });
    expect(evaluateTier3Form8938And8606Lint(exact10k, r26)).toEqual([]);

    // 2. $10,000.01 -> WARN_FBAR_REQUIRED only (below domestic $50k/$75k FATCA threshold)
    const over10k = makeInput({
      form8938: {
        assets: [
          {
            asset_ref: assetRef('a_over10k'),
            assetClass: 'DEPOSIT_ACCOUNT',
            institutionCountryCd: 'CA',
            maxValueCents: cents(1_000_001),
            yearEndValueCents: cents(500_000),
          },
        ],
      },
    });
    const over10kCalc = computeForm8938Tier3({ input: over10k, ruleset: r26 });
    const over10kWithCtx = evaluateTier3Form8938And8606Lint(over10k, r26, {
      form8938: over10kCalc,
    });
    const over10kStandalone = evaluateTier3Form8938And8606Lint(over10k, r26);
    expect(over10kWithCtx).toEqual(over10kStandalone);
    expect(over10kWithCtx.map((f) => f.code)).toEqual(['WARN_FBAR_REQUIRED']);
    expect(over10kWithCtx[0]?.severity).toBe('WARNING');

    // 3. MFJ Domestic $100,001 year-end -> INFO_FORM_8938_THRESHOLD_MET + WARN_FBAR_REQUIRED
    const mfjDomestic = makeInput({
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      form8938: {
        qualifiesAbroadThresholdInd: false,
        assets: [
          {
            asset_ref: assetRef('a_mfj_dom'),
            assetClass: 'CUSTODIAL_ACCOUNT',
            institutionCountryCd: 'GB',
            maxValueCents: cents(10_000_100),
            yearEndValueCents: cents(10_000_100),
          },
        ],
      },
    });
    const mfjDomWithCtx = evaluateTier3Form8938And8606Lint(mfjDomestic, r26, {
      form8938: computeForm8938Tier3({ input: mfjDomestic, ruleset: r26 }),
    });
    expect(mfjDomWithCtx).toEqual(evaluateTier3Form8938And8606Lint(mfjDomestic, r26));
    expect(mfjDomWithCtx.map((f) => f.code)).toEqual([
      'INFO_FORM_8938_THRESHOLD_MET',
      'WARN_FBAR_REQUIRED',
    ]);
    expect(mfjDomWithCtx[0]?.severity).toBe('INFO');
    expect(manifest26.sources[mfjDomWithCtx[0]!.authorityRef.sourceId]).toBeDefined();

    // 4. Same $100,001 under abroad regime ($400k/$600k MFJ) -> FBAR warning only
    const mfjAbroadBelow = makeInput({
      ...mfjDomestic,
      form8938: { ...mfjDomestic.form8938!, qualifiesAbroadThresholdInd: true },
    });
    expect(evaluateTier3Form8938And8606Lint(mfjAbroadBelow, r26).map((f) => f.code)).toEqual([
      'WARN_FBAR_REQUIRED',
    ]);

    // 5. Abroad MFJ $600,001 any-day -> INFO_FORM_8938_THRESHOLD_MET + WARN_FBAR_REQUIRED
    const mfjAbroadAbove = makeInput({
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      form8938: {
        qualifiesAbroadThresholdInd: true,
        assets: [
          {
            asset_ref: assetRef('a_mfj_abr'),
            assetClass: 'FOREIGN_STOCK_OR_SECURITY',
            institutionCountryCd: 'CH',
            maxValueCents: cents(60_000_100),
            yearEndValueCents: cents(25_000_000),
          },
        ],
      },
    });
    expect(evaluateTier3Form8938And8606Lint(mfjAbroadAbove, r26).map((f) => f.code)).toEqual([
      'INFO_FORM_8938_THRESHOLD_MET',
      'WARN_FBAR_REQUIRED',
    ]);
  });

  it('emits WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION and ERR_FORM_8606_EXCESS_IRA_CONTRIBUTION with exact per-spouse pointers across TY 2025 & TY 2026', () => {
    const r26 = getRuleset(2026);
    const r25 = getRuleset(2025);
    const manifest26 = loadManifest(2026);
    const manifest25 = loadManifest(2025);

    // Clean Backdoor Roth with matching 1099-R (box2a=$0) -> zero findings
    const clean = makeInput({
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_clean'),
            payer_ref: payerRef('p_clean'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: cents(0),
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
    expect(evaluateTier3Form8938And8606Lint(clean, r26)).toEqual([]);

    // MFJ: SPOUSE at index 0 (pro-rata + excess over $8,600), TAXPAYER at index 1 (clean $7,500)
    const mfj2026 = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '55_to_64' },
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_sp'),
            payer_ref: payerRef('p_sp'),
            owner: 'SPOUSE',
            box1GrossDistributionCents: cents(900_000),
            box2aTaxableAmountCents: cents(0),
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
          },
          {
            f1099r_ref: f1099rRef('r_tp'),
            payer_ref: payerRef('p_tp'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: cents(0),
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
          },
        ],
      },
      form8606: [
        {
          owner: 'SPOUSE',
          nondeductibleContributionsCents: cents(900_000),
          yearEndTradSepSimpleIraValueCents: cents(9_100_000),
          totalRothConversionsCents: cents(900_000),
        },
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    const withCtx = evaluateTier3Form8938And8606Lint(mfj2026, r26, {
      form8606: computeForm8606Tier3({ input: mfj2026, ruleset: r26 }),
    });
    const standalone = evaluateTier3Form8938And8606Lint(mfj2026, r26);
    expect(withCtx).toEqual(standalone);
    expect(withCtx.map((f) => f.code)).toEqual([
      'WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION',
      'ERR_FORM_8606_EXCESS_IRA_CONTRIBUTION',
    ]);
    expect(withCtx[0]?.severity).toBe('WARNING');
    expect(withCtx[0]?.pointers).toEqual([
      '/form8606/0/totalRothConversionsCents',
      '/form8606/0/yearEndTradSepSimpleIraValueCents',
    ]);
    expect(withCtx[1]?.severity).toBe('ERROR');
    expect(withCtx[1]?.pointers).toEqual(['/form8606/0/nondeductibleContributionsCents']);
    expect(manifest26.sources[withCtx[0]!.authorityRef.sourceId]).toBeDefined();
    expect(manifest26.sources[withCtx[1]!.authorityRef.sourceId]).toBeDefined();

    // TY 2025 $7,000 limit: $7,500 triggers ERR_FORM_8606_EXCESS_IRA_CONTRIBUTION in 2025 but NOT 2026
    const limitBoundary2025 = makeInput({
      taxYear: 2025,
      income: clean.income,
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    const res25 = evaluateTier3Form8938And8606Lint(limitBoundary2025, r25);
    expect(res25.map((f) => f.code)).toEqual(['ERR_FORM_8606_EXCESS_IRA_CONTRIBUTION']);
    expect(manifest25.sources[res25[0]!.authorityRef.sourceId]).toBeDefined();

    // Exported code catalog check
    expect(TIER3_FORM_8938_8606_LINT_CODES).toEqual([
      'INFO_FORM_8938_THRESHOLD_MET',
      'WARN_FBAR_REQUIRED',
      'WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION',
      'ERR_FORM_8606_EXCESS_IRA_CONTRIBUTION',
      'INFO_FORM_8606_1099R_RECONCILED',
      'WARN_FORM_8606_1099R_MISMATCH',
    ]);
  });

  it('emits INFO_FORM_8606_1099R_RECONCILED and WARN_FORM_8606_1099R_MISMATCH accurately across Backdoor Roth, pro-rata, missing 1099-R, uncovered 1099-R, and MFJ mixed-spouse cases', () => {
    const r26 = getRuleset(2026);
    const manifest26 = loadManifest(2026);

    // 1. Clean Backdoor Roth with custodian Box 2a = $7,500 & Box 2b not determined -> lint passes, INFO_FORM_8606_1099R_RECONCILED only
    const realWorldBackdoor = makeInput({
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_conv'),
            payer_ref: payerRef('cust_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: cents(750_000),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
          },
          // Rollover & Qualified Roth Q must be excluded from mismatch
          {
            f1099r_ref: f1099rRef('r_roll'),
            payer_ref: payerRef('cust_2'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(5_000_000),
            box2aTaxableAmountCents: cents(5_000_000),
            box7DistributionCodeTxt: 'G',
            iraSepSimpleInd: true,
            isRolloverInd: true,
          },
          {
            f1099r_ref: f1099rRef('r_roth_q'),
            payer_ref: payerRef('cust_3'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(1_000_000),
            box2aTaxableAmountCents: cents(0),
            box7DistributionCodeTxt: 'Q',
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
    const fullLint = lintReturn(realWorldBackdoor);
    expect(fullLint.passed).toBe(true);
    expect(fullLint.findings.map((f) => f.code)).toEqual(['INFO_FORM_8606_1099R_RECONCILED']);
    expect(fullLint.findings[0]?.severity).toBe('INFO');
    expect(manifest26.sources[fullLint.findings[0]!.authorityRef.sourceId]).toBeDefined();

    // 2. Pro-rata Backdoor Roth with custodian Box 2a = $7,500 -> pro-rata WARNING + reconciled INFO, still passes
    const proRata = makeInput({
      income: realWorldBackdoor.income,
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          yearEndTradSepSimpleIraValueCents: cents(9_250_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    const proRataLint = lintReturn(proRata);
    expect(proRataLint.passed).toBe(true);
    expect(proRataLint.findings.map((f) => f.code)).toEqual([
      'WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION',
      'INFO_FORM_8606_1099R_RECONCILED',
    ]);

    // 3. Missing 1099-R (Form 8606 conversion without matching 1099-R) -> WARN_FORM_8606_1099R_MISMATCH
    const missing1099R = makeInput({
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    const missingFindings = evaluateTier3Form8938And8606Lint(missing1099R, r26);
    expect(missingFindings.map((f) => f.code)).toEqual(['WARN_FORM_8606_1099R_MISMATCH']);
    expect(missingFindings[0]?.severity).toBe('WARNING');

    // 4. Uncovered Trad IRA 1099-R (contribution-only Form 8606 basis + $5,000 Trad IRA 1099-R) -> WARN_FORM_8606_1099R_MISMATCH
    const uncovered1099R = makeInput({
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_uncov'),
            payer_ref: payerRef('cust_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(500_000),
            box2aTaxableAmountCents: cents(500_000),
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: true,
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
        },
      ],
    });
    expect(evaluateTier3Form8938And8606Lint(uncovered1099R, r26).map((f) => f.code)).toEqual([
      'WARN_FORM_8606_1099R_MISMATCH',
    ]);

    // 5. MFJ mixed-spouse: TAXPAYER reconciled Backdoor Roth, SPOUSE normal IRA (no Form 8606) -> INFO for TAXPAYER only, no mismatch
    const mfjMixed = makeInput({
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '65_or_older' },
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_tp_conv'),
            payer_ref: payerRef('cust_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: cents(750_000),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
          },
          {
            f1099r_ref: f1099rRef('r_sp_ira'),
            payer_ref: payerRef('cust_2'),
            owner: 'SPOUSE',
            box1GrossDistributionCents: cents(1_200_000),
            box2aTaxableAmountCents: cents(1_200_000),
            box7DistributionCodeTxt: '7',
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
    const mfjFindings = evaluateTier3Form8938And8606Lint(mfjMixed, r26);
    expect(mfjFindings.map((f) => f.code)).toEqual(['INFO_FORM_8606_1099R_RECONCILED']);

    // 6. BUG-F2-1 Repro A: Roth Code T (box2a > 0) alongside Backdoor Roth -> INFO_FORM_8606_1099R_RECONCILED, NO WARN mismatch
    const codeTWithBackdoor = makeInput({
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_roth_t'),
            payer_ref: payerRef('cust_roth'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(1_000_000),
            box2aTaxableAmountCents: cents(200_000),
            box7DistributionCodeTxt: 'T',
            iraSepSimpleInd: true,
          },
          {
            f1099r_ref: f1099rRef('r_conv'),
            payer_ref: payerRef('cust_trad'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: cents(750_000),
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
    const codeTLint = lintReturn(codeTWithBackdoor);
    expect(codeTLint.passed).toBe(true);
    expect(codeTLint.findings.map((f) => f.code)).toEqual(['INFO_FORM_8606_1099R_RECONCILED']);

    // 7. BUG-F2-2 Repro A & B: end-to-end lintReturn parity between Form 8606 Line 7+8 rounding and ERR_1099R_TAXABLE_NOT_DETERMINED
    const halfCentPass = makeInput({
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_202'),
            payer_ref: payerRef('cust_1'),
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
          nondeductibleContributionsCents: cents(20_200),
          totalNonConversionDistributionsCents: cents(10_050),
          totalRothConversionsCents: cents(10_050),
        },
      ],
    });
    const halfCentPassLint = lintReturn(halfCentPass);
    expect(halfCentPassLint.passed).toBe(true);
    expect(halfCentPassLint.findings.map((f) => f.code)).toEqual(['INFO_FORM_8606_1099R_RECONCILED']);

    const halfCentFail = makeInput({
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_201'),
            payer_ref: payerRef('cust_1'),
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
          nondeductibleContributionsCents: cents(20_000),
          totalNonConversionDistributionsCents: cents(10_040),
          totalRothConversionsCents: cents(10_040),
        },
      ],
    });
    const halfCentFailLint = lintReturn(halfCentFail);
    expect(halfCentFailLint.passed).toBe(false);
    expect(halfCentFailLint.findings.map((f) => f.code)).toContain('ERR_1099R_TAXABLE_NOT_DETERMINED');
    expect(halfCentFailLint.findings.map((f) => f.code)).toContain('WARN_FORM_8606_1099R_MISMATCH');

    // 8. BUG-F2-3: Mixed determined + uncovered not-determined Trad IRA slips must fail lintReturn
    const mixedUncovered = makeInput({
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_det'),
            payer_ref: payerRef('cust_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: cents(750_000),
            taxableAmountNotDeterminedInd: false,
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
          },
          {
            f1099r_ref: f1099rRef('r_uncov'),
            payer_ref: payerRef('cust_2'),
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
          nondeductibleContributionsCents: cents(750_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    const mixedUncoveredLint = lintReturn(mixedUncovered);
    expect(mixedUncoveredLint.passed).toBe(false);
    expect(mixedUncoveredLint.findings.map((f) => f.code)).toContain(
      'ERR_1099R_TAXABLE_NOT_DETERMINED'
    );
  });
});
