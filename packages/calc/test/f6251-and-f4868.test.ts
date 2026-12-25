import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  bizRef,
  cents,
  employerRef,
  getRuleset,
  lotRef,
  payerRef,
  w2Ref,
  wholeDollars,
  type AuditTraceEntry,
  type AuthorityManifest,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { calculateReturn } from '../src/forms/f1040.js';
import { computeForm1116Tier3 } from '../src/forms/f1116.js';
import { computeForm4868Tier2 } from '../src/forms/f4868.js';
import { computeForm6251Tier2 } from '../src/forms/f6251.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: 2025 | 2026): AuthorityManifest {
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

describe('@taxir/calc Tier 2: Form 6251 Core AMT & Form 4868 Extension', () => {
  it('computes OBBBA SALT-driven AMT in TY 2026 (50% phaseout at $500k) vs $0 AMT in TY 2025 (25% phaseout at $626,350)', () => {
    // Single with $200k wages + $360k LTCG = $560k AGI, paying $50k SALT.
    // TY 2026: SALT cap = $40,400 - 30%*($560k - $505k) = $23,900 -> Reg TI = $536,100 -> Reg Tax = $88,862
    // AMTI = $560,000 -> Exemption = $90,100 - 50%*($560k - $500k) = $60,100 -> Excess = $499,900
    // Part III TMT = 26%*$139,900 ($36,374) + 15%*$360,000 ($54,000) = $90,374 -> AMT = $1,512!
    const saltDrivenInput2026 = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(20_000_000),
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_1'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-15',
              dateSold: '2026-08-01',
              proceedsCents: cents(40_000_000),
              costBasisCents: cents(4_000_000),
            },
          ],
        },
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(5_000_000),
        },
      },
    });

    const trace: AuditTraceEntry[] = [];
    const res2026 = computeForm6251Tier2({
      input: saltDrivenInput2026,
      record: (entry) => trace.push(entry),
    });

    expect(res2026.isAttached).toBe(true);
    expect(res2026.regularTaxableIncomeUnflooredDollars).toBe(536_100);
    expect(res2026.saltAddBackDollars).toBe(23_900);
    expect(res2026.amtiDollars).toBe(560_000);
    expect(res2026.exemptionBeforePhaseoutDollars).toBe(90_100);
    expect(res2026.exemptionPhaseoutReductionDollars).toBe(30_000);
    expect(res2026.allowableExemptionDollars).toBe(60_100);
    expect(res2026.amtTaxableExcessDollars).toBe(499_900);
    expect(res2026.usedPartIIIPreferentialRates).toBe(true);
    expect(res2026.tentativeMinimumTaxDollars).toBe(90_374);
    expect(res2026.regularTaxForAmtComparisonDollars).toBe(88_862);
    expect(res2026.amtTaxLine11Dollars).toBe(1_512);
    expect(trace.map((t) => t.lineId)).toContain('f6251.line11');

    // Same exact return in TY 2025: 25% phaseout starts at $626,350 -> $0 reduction -> $0 AMT
    const saltDrivenInput2025 = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: saltDrivenInput2026.income,
      deductions: saltDrivenInput2026.deductions,
    });
    const res2025 = computeForm6251Tier2({ input: saltDrivenInput2025 });
    expect(res2025.exemptionBeforePhaseoutDollars).toBe(88_100);
    expect(res2025.exemptionPhaseoutReductionDollars).toBe(0);
    expect(res2025.allowableExemptionDollars).toBe(88_100);
    expect(res2025.amtTaxLine11Dollars).toBe(0);
    expect(res2025.isAttached).toBe(false);
  });

  it('compares TY 2026 (50% phaseout) vs TY 2025 (25% phaseout) cliff and MFS IRC § 55(d)(2) add-back', () => {
    // Single at exactly $680,200 AMTI: 2026 exemption hits $0 ($500k + 2*$90,100), while 2025 still allows $74,637.50 -> $74,638
    const singleCliff2026 = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(68_020_000),
          },
        ],
      },
    });
    const resCliff2026 = computeForm6251Tier2({ input: singleCliff2026 });
    expect(resCliff2026.amtiDollars).toBe(680_200);
    expect(resCliff2026.exemptionPhaseoutReductionDollars).toBe(90_100);
    expect(resCliff2026.allowableExemptionDollars).toBe(0);

    const singleCliff2025 = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: singleCliff2026.income,
    });
    const resCliff2025 = computeForm6251Tier2({ input: singleCliff2025 });
    expect(resCliff2025.amtiDollars).toBe(680_200);
    // 25% * (680,200 - 626,350) = 25% * 53,850 = 13,462.5 -> 13,463; 88,100 - 13,463 = 74,637
    expect(resCliff2025.exemptionPhaseoutReductionDollars).toBe(13_463);
    expect(resCliff2025.allowableExemptionDollars).toBe(74_637);

    // MFJ $1,000,000 threshold at 50% in TY 2026 (vanishes at $1,280,400)
    const mfj2026 = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(114_020_000), // $1,140,200 AMTI -> 50% * $140,200 = $70,100 reduction -> $70,100 left
          },
        ],
      },
    });
    const resMfj2026 = computeForm6251Tier2({ input: mfj2026 });
    expect(resMfj2026.exemptionBeforePhaseoutDollars).toBe(140_200);
    expect(resMfj2026.exemptionPhaseoutReductionDollars).toBe(70_100);
    expect(resMfj2026.allowableExemptionDollars).toBe(70_100);

    // MFS IRC § 55(d)(2) add-back:
    // TY 2025 exact IRS Form 6251 Line 4 instruction check: AMTI before add-back = $920,350 (> $900,350 by $20,000) -> +$5,000 add-back -> $925,350
    const mfs2025 = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(92_035_000),
          },
        ],
      },
    });
    const resMfs2025 = computeForm6251Tier2({ input: mfs2025 });
    expect(resMfs2025.amtiBeforeMfsAddBackDollars).toBe(920_350);
    expect(resMfs2025.mfsAddBackDollars).toBe(5_000);
    expect(resMfs2025.amtiDollars).toBe(925_350);
    expect(resMfs2025.allowableExemptionDollars).toBe(0);

    // TY 2026 MFS: $700,000 AMTI before add-back (> $640,200 by $59,800) -> 50% = +$29,900 add-back -> $729,900
    const mfs2026 = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(70_000_000),
          },
        ],
      },
    });
    const resMfs2026 = computeForm6251Tier2({ input: mfs2026 });
    expect(resMfs2026.amtiBeforeMfsAddBackDollars).toBe(700_000);
    expect(resMfs2026.mfsAddBackDollars).toBe(29_900);
    expect(resMfs2026.amtiDollars).toBe(729_900);
    expect(resMfs2026.allowableExemptionDollars).toBe(0);
  });

  it('handles ISO spread (Line 2i), private activity bond interest (Line 2g), prior-year refund subtraction, and negative unfloored TI', () => {
    // 1. ISO spread $150,000 on $200,000 W-2 wages + $2,000 prior-year state tax refund included in income (subtracted)
    const isoInput = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(20_000_000),
          },
        ],
      },
      amt: {
        otherAmtAdjustmentsCents: cents(0),
        priorYearTaxRefundIncludedInIncomeCents: cents(200_000), // -$2,000
      },
    });

    const isoRes = computeForm6251Tier2({
      input: isoInput,
      isoSpreadCents: cents(15_000_000), // +$150,000
    });
    expect(isoRes.isAttached).toBe(true);
    expect(isoRes.otherAmtAdjustmentsDollars).toBe(148_000);
    expect(isoRes.amtiDollars).toBe(348_000); // $200k + $148k
    expect(isoRes.allowableExemptionDollars).toBe(90_100);
    expect(isoRes.amtTaxableExcessDollars).toBe(257_900); // > $244,500 split
    // 26% * 244,500 + 28% * (257,900 - 244,500) = 63,570 + 3,752 = 67,322
    expect(isoRes.tentativeMinimumTaxDollars).toBe(67_322);
    expect(isoRes.amtTaxLine11Dollars).toBeGreaterThan(25_000);

    // 2. Private activity bond interest (Line 2g) = $220,000 + $100,000 W-2 wages + negative unfloored TI test
    const pabInput = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(10_000_000),
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('int_pab'),
            box1InterestIncomeCents: cents(0),
            box8TaxExemptInterestCents: cents(22_000_000),
            box9SpecifiedPrivateActivityBondInterestCents: cents(22_000_000),
          },
        ],
      },
    });
    const pabRes = computeForm6251Tier2({ input: pabInput });
    expect(pabRes.isAttached).toBe(true);
    expect(pabRes.privateActivityBondInterestDollars).toBe(220_000);
    expect(pabRes.amtiDollars).toBe(320_000); // $100k wages + $220k PAB
    expect(pabRes.amtTaxableExcessDollars).toBe(229_900);
    expect(pabRes.tentativeMinimumTaxDollars).toBe(59_774); // 26% * 229,900
    expect(pabRes.amtTaxLine11Dollars).toBeGreaterThan(45_000);

    // 3. Negative unfloored TI ($10,000 wages - $16,100 std ded = -$6,100) + $16,100 add-back = $10,000 AMTI
    const lowWageInput = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(1_000_000),
          },
        ],
      },
    });
    const lowRes = computeForm6251Tier2({ input: lowWageInput });
    expect(lowRes.regularTaxableIncomeUnflooredDollars).toBe(-6_100);
    expect(lowRes.saltAddBackDollars).toBe(16_100);
    expect(lowRes.amtiDollars).toBe(10_000);
    expect(lowRes.amtTaxableExcessDollars).toBe(0);
    expect(lowRes.amtTaxLine11Dollars).toBe(0);
  });

  it('preserves 0%/15%/20% LTCG/QDIV and 25% unrecaptured § 1250 rates in Form 6251 Part III', () => {
    // 1. Pure $500,000 LTCG (Single): Part III keeps 0% ($49,450) and 15% ($360,450) instead of 26%/28% ($109,872)
    const pureLtcg = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_lt'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2018-03-01',
              dateSold: '2026-07-01',
              proceedsCents: cents(60_000_000),
              costBasisCents: cents(10_000_000),
            },
          ],
        },
      },
    });
    const ltcgRes = computeForm6251Tier2({ input: pureLtcg });
    expect(ltcgRes.usedPartIIIPreferentialRates).toBe(true);
    expect(ltcgRes.amtTaxableExcessDollars).toBe(409_900);
    // 0% on $49,450 + 15% on ($409,900 - $49,450 = $360,450) = $54,067.50 -> $54,068
    expect(ltcgRes.tentativeMinimumTaxDollars).toBe(54_068);
    expect(ltcgRes.amtTaxLine11Dollars).toBe(0);

    // 2. Schedule D Tax Worksheet bucket test: $200k W-2 + $200k LTCG (incl. $100k unrecaptured § 1250 gain)
    // + $100k PAB interest -> triggers AMT, and § 1250 is capped at 25% while regular LTCG stays at 15%
    const sec1250Input = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(20_000_000),
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('int_1'),
            box1InterestIncomeCents: cents(0),
            box8TaxExemptInterestCents: cents(10_000_000),
            box9SpecifiedPrivateActivityBondInterestCents: cents(10_000_000),
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_1250'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2015-05-01',
              dateSold: '2026-09-15',
              proceedsCents: cents(30_000_000),
              costBasisCents: cents(10_000_000),
              unrecapturedSec1250GainCents: cents(10_000_000), // $100k at 25%
            },
          ],
        },
      },
    });
    const sec1250Res = computeForm6251Tier2({ input: sec1250Input });
    expect(sec1250Res.usedPartIIIPreferentialRates).toBe(true);
    // AMTI = $500k ($200k wages + $200k LTCG + $100k PAB); exemption = $90,100 -> excess = $409,900
    // Line 17 ordinary = $409,900 - $200,000 = $209,900 -> 26% * 209,900 = $54,574
    // Regular LTCG (0%/15% pool = $100k) -> all at 15% = $15,000
    // Unrecaptured § 1250 ($100k) -> 25% = $25,000
    // Total Part III TMT = $54,574 + $15,000 + $25,000 = $94,574 (vs 26%/28% flat = $109,872)
    expect(sec1250Res.tentativeMinimumTaxDollars).toBe(94_574);
    expect(sec1250Res.amtTaxLine11Dollars).toBeGreaterThan(0);
  });

  it('computes Form 4868 automatic extension balance due, payment override, out-of-country indicator, and audit traces', () => {
    const ruleset2026 = getRuleset(2026);

    // 1. Not attached when extension4868 omitted or requestingExtensionInd === false
    const noExtInput = makeInput({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(10_000_000),
          },
        ],
      },
    });
    const inactive = computeForm4868Tier2({ input: noExtInput, ruleset: ruleset2026 });
    expect(inactive.isAttached).toBe(false);
    expect(inactive.balanceDueDollars).toBe(0);

    // 2. Explicit estimatedTotalTaxLiabilityCents override & W-2/estimated payments
    const explicitExtInput = makeInput({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(12_000_000),
            box2FedTaxWithheldCents: cents(1_500_000), // $15,000
          },
        ],
      },
      payments: {
        estimatedTaxPaymentsCents: cents(400_000), // $4,000
        extensionPaymentCents: cents(100_000), // prior Sch 3 Line 10 excluded from Form 4868 Line 5
      },
      extension4868: {
        requestingExtensionInd: true,
        outOfCountryOnDueDateInd: true,
        estimatedTotalTaxLiabilityCents: cents(2_350_000), // $23,500
        amountPaidWithExtensionCents: cents(450_000), // $4,500
      },
    });

    const trace: AuditTraceEntry[] = [];
    const extRes = computeForm4868Tier2({
      input: explicitExtInput,
      ruleset: ruleset2026,
      record: (entry) => trace.push(entry),
    });

    expect(extRes.isAttached).toBe(true);
    expect(extRes.estimatedTotalTaxDollars).toBe(23_500);
    expect(extRes.totalPaymentsDollars).toBe(19_000);
    expect(extRes.balanceDueDollars).toBe(4_500);
    expect(extRes.amountPayingWithExtensionDollars).toBe(4_500);
    expect(extRes.outOfCountryOnDueDateInd).toBe(true);
    expect(trace.map((t) => t.lineId)).toEqual([
      'f4868.line4',
      'f4868.line5',
      'f4868.line6',
      'f4868.line7',
    ]);

    // 3. Fallback computed tax when estimatedTotalTaxLiabilityCents is omitted & payments exceed tax -> balanceDue = 0
    const computedExtInput = makeInput({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(10_000_000), // $100k -> TI $83,900 -> Tax Table
            box2FedTaxWithheldCents: cents(1_000_000), // $10,000
          },
        ],
      },
      extension4868: {
        requestingExtensionInd: true,
        amountPaidWithExtensionCents: cents(300_000),
      },
    });
    const computedExtRes = computeForm4868Tier2({ input: computedExtInput });
    expect(computedExtRes.isAttached).toBe(true);
    expect(computedExtRes.estimatedTotalTaxDollars).toBeGreaterThan(10_000);
    expect(computedExtRes.totalPaymentsDollars).toBe(10_000);
    expect(computedExtRes.balanceDueDollars).toBe(
      computedExtRes.estimatedTotalTaxDollars - 10_000
    );
    expect(computedExtRes.amountPayingWithExtensionDollars).toBe(3_000);

    // Explicit parameters passed from f1040 DAG
    const directRes = computeForm4868Tier2({
      input: computedExtInput,
      totalTaxLine24Dollars: wholeDollars(9_000),
      totalPaymentsExcludingExtensionDollars: wholeDollars(10_000),
    });
    expect(directRes.balanceDueDollars).toBe(0);
  });

  it('contains zero floating-point literals in packages/calc/src/forms/f6251.ts and f4868.ts', () => {
    for (const relPath of ['../src/forms/f6251.ts', '../src/forms/f4868.ts'] as const) {
      const src = readFileSync(resolve(__dirname, relPath), 'utf8');
      const stripped = src
        .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
        .replace(/\/\/[^\n]*/g, '');
      expect(stripped.match(/\b\d+\.\d+\b/g) ?? []).toEqual([]);
    }
  });

  it('computes IRS Form 6251 Foreign Earned Income Tax Worksheet—Line 7 ordinary 26%->28% stacking across TY 2025 & TY 2026 (Single & MFS)', () => {
    // 1. TY 2025 Single (split $239,100): Line 6 = $150,000, wsLine2c = $130,000
    // -> wsLine3 = $280,000 -> wsLine4 = 26%*$239,100 + 28%*$40,900 = $73,618; wsLine5 = 26%*$130,000 = $33,800
    // -> Form 6251 Line 7 = $39,818 (+$818 vs $39,000 unstacked!)
    const single2025 = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(25_000_000), // $250k wages
          },
        ],
      },
      amt: {
        otherAmtAdjustmentsCents: cents(11_810_000), // AGI = $120k + $118,100 ISO = $238,100 AMTI -> Line 6 = $150,000
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_1'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(25_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    });
    const resSingle2025 = computeForm6251Tier2({ input: single2025 });
    const fullSingle2025 = calculateReturn(single2025);
    expect(resSingle2025.amtTaxableExcessDollars).toBe(150_000);
    expect(resSingle2025.usedForeignEarnedIncomeTaxWorksheet).toBe(true);
    expect(resSingle2025.tentativeMinimumTaxDollars).toBe(39_818);
    expect(fullSingle2025.forms.form6251).toEqual(resSingle2025);

    // 2. TY 2026 Single (split $244,500): Line 6 = $150,000, wsLine2c = $132,900
    // -> wsLine3 = $282,900 -> wsLine4 = $74,322; wsLine5 = $34,554 -> Line 7 = $39,768 (+$768)
    const single2026 = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(25_000_000),
          },
        ],
      },
      amt: {
        otherAmtAdjustmentsCents: cents(12_300_000), // AGI = $117,100 + $123,000 = $240,100 AMTI; exemp $90,100 -> Line 6 = $150,000
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_1'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(25_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    });
    const resSingle2026 = computeForm6251Tier2({ input: single2026 });
    expect(resSingle2026.amtTaxableExcessDollars).toBe(150_000);
    expect(resSingle2026.usedForeignEarnedIncomeTaxWorksheet).toBe(true);
    expect(resSingle2026.tentativeMinimumTaxDollars).toBe(39_768);
    expect(calculateReturn(single2026).forms.form6251).toEqual(resSingle2026);

    // 3. TY 2025 MFS (split $119,550): Line 6 = $80,000, wsLine2c = $130,000 (> split!)
    // -> wsLine4 = $56,409; wsLine5 = $34,009 -> Line 7 = $22,400 (= 28% * $80,000 vs $20,800 at 26%!)
    const mfs2025 = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(20_000_000), // AGI = $70k
          },
        ],
      },
      amt: {
        otherAmtAdjustmentsCents: cents(7_850_000), // AMTI = $148,500; MFS exemp $68,500 -> Line 6 = $80,000
      },
      form2555: single2025.form2555,
    });
    const resMfs2025 = computeForm6251Tier2({ input: mfs2025 });
    expect(resMfs2025.amtTaxableExcessDollars).toBe(80_000);
    expect(resMfs2025.usedForeignEarnedIncomeTaxWorksheet).toBe(true);
    expect(resMfs2025.tentativeMinimumTaxDollars).toBe(22_400);

    // 4. wsLine2b reduces wsLine2c; wsLine2b >= wsLine2a skips AMT FEITW; Line 6 === 0 skips AMT FEITW
    const skippedViaLine2b = computeForm6251Tier2({
      input: single2025,
      form2555RelatedDisallowedDeductionsDollars: wholeDollars(130_000),
    });
    expect(skippedViaLine2b.usedForeignEarnedIncomeTaxWorksheet).toBeUndefined();
    expect(skippedViaLine2b.tentativeMinimumTaxDollars).toBe(39_000);

    const zeroExcessExpat = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(15_000_000), // AGI = $20k < $88,100 exemption -> Line 6 = $0
          },
        ],
      },
      form2555: single2025.form2555,
    });
    const resZeroExcess = computeForm6251Tier2({ input: zeroExcessExpat });
    expect(resZeroExcess.amtTaxableExcessDollars).toBe(0);
    expect(resZeroExcess.usedForeignEarnedIncomeTaxWorksheet).toBeUndefined();
  });

  it('computes AMT FEITW Part III LTCG/QDIV stacking, regularTI === 0 continuity, and 4-step amtCapGainExcess (QDCGTW & Sch D 28%/25%)', () => {
    // 1. Spec Miner 3 Ex 2(b) — TY 2025 Single, amtCapGainExcess === 0:
    // $180k foreign wages ($130k FEIE) + $30k QD + $20k LTCG + $100k ISO
    // Regular FEITW Line 16 = $15,720; Line 6 = $111,900; Line 7 = $23,594; AMT = $7,874
    const ex2b = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(18_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(3_000_000),
            box1bQualifiedDividendsCents: cents(3_000_000),
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_lt'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(4_000_000),
              costBasisCents: cents(2_000_000), // $20k LTCG
            },
          ],
        },
      },
      amt: { otherAmtAdjustmentsCents: cents(10_000_000) },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_1'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(18_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    });
    const full2b = calculateReturn(ex2b);
    const standalone2b = computeForm6251Tier2({ input: ex2b });
    expect(full2b.forms.f1040.line16Tax).toBe(15_720);
    expect(standalone2b.amtTaxableExcessDollars).toBe(111_900);
    expect(standalone2b.usedForeignEarnedIncomeTaxWorksheet).toBe(true);
    expect(standalone2b.usedPartIIIPreferentialRates).toBe(true);
    expect(standalone2b.tentativeMinimumTaxDollars).toBe(23_594);
    expect(standalone2b.regularTaxForAmtComparisonDollars).toBe(15_720);
    expect(standalone2b.amtTaxLine11Dollars).toBe(7_874);
    expect(full2b.forms.form6251).toEqual(standalone2b);

    // 2. Spec Miner 3 Ex 2(c) — TY 2025 Single, regularTI === 0 AND amtCapGainExcess = $20,000:
    // $130k foreign wages ($130k FEIE) + $25k QD + $35k LTCG, $40k SALT + $20k mortgage, $88,100 ISO
    // Regular TI = $0 (Line 16 = $0); Line 6 = $40,000; amtCapGainExcess = $20,000; Part III Line 20/27 = $130,000
    // -> Form 6251 Line 7 = $6,000 (= 15% * $40,000, NOT $0 and NOT $3,800!); AMT = $6,000!
    const ex2c = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(13_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(2_500_000),
            box1bQualifiedDividendsCents: cents(2_500_000),
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_lt'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(5_500_000),
              costBasisCents: cents(2_000_000), // $35k LTCG
            },
          ],
        },
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(4_000_000),
          mortgageInterestLine8aCents: cents(2_000_000),
        },
      },
      amt: { otherAmtAdjustmentsCents: cents(8_810_000) },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_1'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(13_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    });
    const full2c = calculateReturn(ex2c);
    expect(full2c.forms.f1040.line15TaxableIncome).toBe(0);
    expect(full2c.forms.f1040.line16Tax).toBe(0);
    expect(full2c.forms.form6251?.amtTaxableExcessDollars).toBe(40_000);
    expect(full2c.forms.form6251?.tentativeMinimumTaxDollars).toBe(6_000);
    expect(full2c.forms.form6251?.amtTaxLine11Dollars).toBe(6_000);

    // Continuity at regularTI = $1 vs regularTI = $0 (no $1,500+ cliff!):
    const ex2cPlus1 = makeInput({
      ...ex2c,
      income: {
        ...ex2c.income,
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(13_000_100), // +$1 wages -> regularTI = $1
          },
        ],
      },
    });
    const full2cPlus1 = calculateReturn(ex2cPlus1);
    expect(full2cPlus1.forms.f1040.line15TaxableIncome).toBe(1);
    expect(full2cPlus1.forms.form6251?.tentativeMinimumTaxDollars).toBe(6_000);

    // 3. Conservation-preserving 28% collectibles + 25% § 1250 + regular LTCG under amtCapGainExcess:
    // Line 6 = $50,000, wsLine2c = $130,000, QD = $25k, LTCG = $35k ($18k 28% collectibles + $12k 25% § 1250 + $5k reg LTCG)
    // amtCapGainExcess = $10,000 -> Step 1: LTCG = $25k; Step 2: QD = $25k; Step 3: 28% = $8k (absorbs all $10k!);
    // Step 4: remainingExcessFor1250 = $0 -> § 1250 stays $12k -> 0/15/20% pool stays conserved at $30k ($25k QD + $5k reg LTCG)!
    // -> Line 7 = $8k*26% ($2,080) + $12k*25% ($3,000) + $30k*15% ($4,500) = $9,580!
    const schDAmtExcess = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(13_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(2_500_000),
            box1bQualifiedDividendsCents: cents(2_500_000),
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_coll'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(2_800_000),
              costBasisCents: cents(1_000_000), // $18k collectibles
              assetClass: 'collectible',
              collectibles28PctGainCents: cents(1_800_000),
            },
            {
              lot_ref: lotRef('lot_1250'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(2_700_000),
              costBasisCents: cents(1_000_000), // $17k total LTCG incl. $12k § 1250 + $5k reg LTCG
              unrecapturedSec1250GainCents: cents(1_200_000),
            },
          ],
        },
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(4_000_000),
          mortgageInterestLine8aCents: cents(2_000_000),
        },
      },
      amt: { otherAmtAdjustmentsCents: cents(9_810_000) }, // AMTI = $138,100 -> Line 6 = $50,000
      form2555: ex2c.form2555,
    });
    const resSchDAmtExcess = calculateReturn(schDAmtExcess);
    expect(resSchDAmtExcess.forms.form6251?.amtTaxableExcessDollars).toBe(50_000);
    expect(resSchDAmtExcess.forms.form6251?.tentativeMinimumTaxDollars).toBe(9_580);
    expect(resSchDAmtExcess.forms.form6251?.amtTaxLine11Dollars).toBe(9_580);
  });

  it('adds back Schedule 1-A Part V Enhanced Senior Deduction on Form 6251 Lines 1a–1b across TY 2025 & TY 2026 while preserving negative Line 1b and TY 2026 Line 12f charity', () => {
    // 1. Spec Miner 3 Ex 3.1 — TY 2025 Single age 65+, $100k W-2, $4,500 Senior Ded, $120k ISO
    // Line 14 = $22,250, Line 15 = $77,750, Line 16 = $12,025; Line 1a = $17,750, Line 1b = $82,250, AMTI = $220,000, AMT = $22,269
    const ex31 = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(10_000_000),
          },
        ],
      },
      amt: { otherAmtAdjustmentsCents: cents(12_000_000) },
    });
    const full31 = calculateReturn(ex31);
    const standalone31 = computeForm6251Tier2({ input: ex31 });
    expect(full31.forms.f1040.line13aSchedule1APartV).toBe(4_500);
    expect(full31.forms.f1040.line15TaxableIncome).toBe(77_750);
    expect(full31.forms.f1040.line16Tax).toBe(12_025);
    expect(standalone31.regularTaxableIncomeUnflooredDollars).toBe(82_250);
    expect(standalone31.seniorDeductionAddBackDollars).toBe(4_500);
    expect(standalone31.amtiDollars).toBe(220_000);
    expect(standalone31.regularTaxForAmtComparisonDollars).toBe(12_025);
    expect(standalone31.amtTaxLine11Dollars).toBe(22_269);
    expect(full31.forms.form6251).toEqual(standalone31);

    // 2. Spec Miner 3 Ex 3.2 — TY 2025 MFJ both 65+, $180k W-2, $35k SALT + $10k mortgage, $8,400 Senior Ded, $150k ISO
    // Line 1b = $135,000, AMTI = $320,000, Line 16 = $17,680, Line 7 = $47,580, AMT = $29,900
    const ex32 = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '65_or_older', spouseAgeBand: '65_or_older' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(18_000_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(3_500_000),
          mortgageInterestLine8aCents: cents(1_000_000),
        },
      },
      amt: { otherAmtAdjustmentsCents: cents(15_000_000) },
    });
    const full32 = calculateReturn(ex32);
    expect(full32.forms.f1040.line13aSchedule1APartV).toBe(8_400);
    expect(full32.forms.f1040.line16Tax).toBe(17_680);
    expect(full32.forms.form6251?.regularTaxableIncomeUnflooredDollars).toBe(135_000);
    expect(full32.forms.form6251?.seniorDeductionAddBackDollars).toBe(8_400);
    expect(full32.forms.form6251?.amtiDollars).toBe(320_000);
    expect(full32.forms.form6251?.amtTaxLine11Dollars).toBe(29_900);

    // 3. Spec Miner 3 Ex 3.3 — Negative Line 1b preservation: TY 2025 Single 65+, $10k W-2, $17,750 std ded, $6k senior, $110k ISO
    const ex33 = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(1_000_000),
          },
        ],
      },
      amt: { otherAmtAdjustmentsCents: cents(11_000_000) },
    });
    const full33 = calculateReturn(ex33);
    expect(full33.forms.f1040.line15TaxableIncome).toBe(0);
    expect(full33.forms.form6251?.regularTaxableIncomeUnflooredDollars).toBe(-7_750);
    expect(full33.forms.form6251?.amtiDollars).toBe(120_000);
    expect(full33.forms.form6251?.amtTaxLine11Dollars).toBe(8_294);

    // 4. Spec Miner 3 Ex 3.4 — TY 2026 Single 65+ with $1,000 IRC § 170(p) Line 12f charity + $6k Senior Ded + $120k ISO
    // Line 1a = $19,150 ($18,150 std ded + $1,000 charity), Line 1b = $50,850, Line 2a = $18,150 (NOT charity!) -> AMTI = $189,000
    const ex34 = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(7_000_000),
          },
        ],
      },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: cents(100_000),
        qualifyingPublicCharityCashOnlyAttested: true,
      },
      amt: { otherAmtAdjustmentsCents: cents(12_000_000) },
    });
    const full34 = calculateReturn(ex34);
    expect(full34.forms.f1040.line12fNonItemizerCharitableDeduction).toBe(1_000);
    expect(full34.forms.f1040.line13aSchedule1APartV).toBe(6_000);
    expect(full34.forms.form6251?.regularTaxableIncomeUnflooredDollars).toBe(50_850);
    expect(full34.forms.form6251?.saltAddBackDollars).toBe(18_150);
    expect(full34.forms.form6251?.amtiDollars).toBe(189_000);
    expect(full34.forms.form6251?.seniorDeductionAddBackDollars).toBe(6_000);

    // 5. Non-senior return omits optional senior/FEITW/AMTFTC fields
    const nonSenior = computeForm6251Tier2({
      input: makeInput({
        taxYear: 2025,
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(10_000_000),
            },
          ],
        },
      }),
    });
    expect('seniorDeductionAddBackDollars' in nonSenior).toBe(false);
    expect('usedForeignEarnedIncomeTaxWorksheet' in nonSenior).toBe(false);
    expect('amtForeignTaxCreditLine8Dollars' in nonSenior).toBe(false);
  });

  it('computes Form 6251 Line 8 AMTFTC / Line 9 / Line 10 / Line 11 with standalone parity and standalone Form 4868 parity', () => {
    // 1. PAB $100k AMT + $20k foreign div ($5k tax), TY 2025 Single, $150k W-2
    const pabFtcInput = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(15_000_000),
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('pab_1'),
            box1InterestIncomeCents: cents(0),
            box8TaxExemptInterestCents: cents(10_000_000),
            box9SpecifiedPrivateActivityBondInterestCents: cents(10_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_f'),
            box1aOrdinaryDividendsCents: cents(2_000_000),
            box7ForeignTaxPaidCents: cents(500_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
    });
    const fullPabFtc = calculateReturn(pabFtcInput);
    const standalonePabFtc = computeForm6251Tier2({ input: pabFtcInput });
    expect(fullPabFtc.forms.f1040.line16Tax).toBe(29_867);
    expect(fullPabFtc.forms.form1116?.schedule3Line1ForeignTaxCreditDollars).toBe(3_514);
    expect(fullPabFtc.forms.form1116?.totalExcessCreditCarryforwardOutDollars).toBe(1_486);
    expect(standalonePabFtc.amtForeignTaxCreditLine8Dollars).toBe(3_503);
    expect(standalonePabFtc.tentativeMinimumTaxDollars).toBe(43_791);
    expect(standalonePabFtc.regularTaxForAmtComparisonDollars).toBe(26_353);
    expect(standalonePabFtc.amtTaxLine11Dollars).toBe(17_438);
    expect(fullPabFtc.forms.f1040.line22TaxAfterCredits).toBe(43_791);
    expect(fullPabFtc.forms.form6251).toEqual(standalonePabFtc);

    // 2. US ISO $200k + $150k foreign wages ($45k tax), TY 2025 Single: AMTFTC ($29,379) > Regular FTC ($25,067)!
    const isoForeignWages = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_f'),
            employer_ref: employerRef('emp_f'),
            box1WagesCents: cents(15_000_000),
          },
        ],
      },
      amt: { otherAmtAdjustmentsCents: cents(20_000_000) },
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(15_000_000),
                foreignTaxesPaidOrAccruedCents: cents(4_500_000),
              },
            ],
          },
        ],
      },
    });
    const fullIsoForeign = calculateReturn(isoForeignWages);
    expect(fullIsoForeign.forms.f1040.line16Tax).toBe(25_067);
    expect(fullIsoForeign.forms.form1116?.schedule3Line1ForeignTaxCreditDollars).toBe(25_067);
    expect(fullIsoForeign.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBe(29_379);
    expect(fullIsoForeign.forms.form6251?.tentativeMinimumTaxDollars).toBe(39_171);
    expect(fullIsoForeign.forms.form6251?.regularTaxForAmtComparisonDollars).toBe(0);
    expect(fullIsoForeign.forms.form6251?.amtTaxLine11Dollars).toBe(39_171);
    expect(fullIsoForeign.forms.f1040.line22TaxAfterCredits).toBe(39_171);

    // 3. IRC § 904(j) $250 bypass + $150k ISO AMT, TY 2025 Single
    const sec904jAmt = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(15_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(200_000),
            box7ForeignTaxPaidCents: cents(25_000),
            foreignCountryCd: 'CA',
          },
        ],
      },
      amt: { otherAmtAdjustmentsCents: cents(15_000_000) },
    });
    const full904jAmt = calculateReturn(sec904jAmt);
    expect(full904jAmt.forms.form1116?.usedSec904jDirectCreditBypass).toBe(true);
    expect(full904jAmt.forms.form1116?.schedule3Line1ForeignTaxCreditDollars).toBe(250);
    expect(full904jAmt.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBe(250);
    expect(full904jAmt.forms.form6251?.tentativeMinimumTaxDollars).toBe(55_364);
    expect(full904jAmt.forms.form6251?.regularTaxForAmtComparisonDollars).toBe(25_297);
    expect(full904jAmt.forms.form6251?.amtTaxLine11Dollars).toBe(30_067);

    // 4. Standalone Form 4868 parity on combined Form 2555 + Form 1116 + Form 6251 AMT + Form 8960 return
    const expatExtInput = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(24_000_000),
            box2FedTaxWithheldCents: cents(1_500_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_f'),
            box1aOrdinaryDividendsCents: cents(3_000_000),
            box7ForeignTaxPaidCents: cents(600_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
      amt: { otherAmtAdjustmentsCents: cents(12_000_000) },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_1'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(20_000_000),
          employerProvidedHousingCents: cents(4_000_000),
          claimsHousingExclusionOrDeductionInd: true,
          housingLocalityCd: 'GB_LONDON',
          qualifiedHousingExpensesCents: cents(6_000_000),
        },
      ],
      extension4868: {
        requestingExtensionInd: true,
        outOfCountryOnDueDateInd: true,
        amountPaidWithExtensionCents: cents(1_000_000),
      },
    });
    const fullExpatExt = calculateReturn(expatExtInput);
    const standaloneExpatExt = computeForm4868Tier2({ input: expatExtInput });
    expect(standaloneExpatExt).toEqual(fullExpatExt.forms.form4868);

    // Verify manifest backing & unique DAG auditTrace lineIds on combined 2555 + 1116 + 6251 + Senior return
    const manifest2025 = loadManifest(2025);
    const lineIds = fullExpatExt.auditTrace.map((t) => t.lineId);
    expect(new Set(lineIds).size).toBe(lineIds.length);
    for (const entry of fullExpatExt.auditTrace) {
      expect(manifest2025.sources[entry.authorityRef.sourceId]).toBeDefined();
    }
    expect(lineIds).toContain('f6251.feitw.line2c');
    expect(lineIds).toContain('f6251.feitw.line3');
    expect(lineIds).toContain('f6251.feitw.line4');
    expect(lineIds).toContain('f6251.feitw.line5');
    expect(lineIds).toContain('f6251.line8');
    expect(lineIds).toContain('f6251.line9');
    expect(lineIds).toContain('sch3.line1');
  });

  it('does not double-count Form 2555 Line 50 self-employed housing deduction in worldwideGrossIncomeDollars / Form 1116 / Form 6251 (FIX-4)', () => {
    // 1. Challenger 2 reproducer: TY 2025 Single, Totalization SE-exempt,
    // $100k W-2 + $200k foreign Sch C + $20k foreign div ($5k tax) + $20k SALT + $30k mortgage + $120k ISO
    // Form 2555 SELF_EMPLOYED London: Line 45 = $130k, Line 50 = $30k -> Line 9 = $190k, Worldwide Gross = $320k (NOT $350k!)
    const line50Ch2 = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      selfEmployment: {
        exemptTotalizationInd: true,
        totalizationCountryCd: 'GB',
      },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_us'),
            employer_ref: employerRef('emp_us'),
            box1WagesCents: cents(10_000_000),
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_uk'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(20_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_gb'),
            box1aOrdinaryDividendsCents: cents(2_000_000),
            box7ForeignTaxPaidCents: cents(500_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
          mortgageInterestLine8aCents: cents(3_000_000),
        },
      },
      amt: { otherAmtAdjustmentsCents: cents(12_000_000) },
      form2555: [
        {
          owner: 'TAXPAYER',
          employerTypeCd: 'SELF_EMPLOYED',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignSelfEmploymentIncomeCents: cents(20_000_000),
          claimsHousingExclusionOrDeductionInd: true,
          housingLocalityCd: 'GB_LONDON',
          qualifiedHousingExpensesCents: cents(5_080_000), // $50,800 - $20,800 = $30,000 Line 50
        },
      ],
      extension4868: {
        requestingExtensionInd: true,
        outOfCountryOnDueDateInd: true,
      },
    });
    const fullCh2 = calculateReturn(line50Ch2);
    expect(fullCh2.forms.f1040.line9TotalIncome).toBe(190_000);
    expect(fullCh2.forms.f1040.line11AdjustedGrossIncome).toBe(160_000);
    expect(fullCh2.forms.form1116?.baskets[0]?.allocableDeductionsDollars).toBe(3_125);
    expect(fullCh2.forms.form1116?.schedule3Line1ForeignTaxCreditDollars).toBe(4_828);
    expect(fullCh2.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBe(3_072);
    expect(fullCh2.forms.form6251?.tentativeMinimumTaxDollars).toBe(34_518);
    expect(fullCh2.forms.form6251?.regularTaxForAmtComparisonDollars).toBe(20_348);
    expect(fullCh2.forms.form6251?.amtTaxLine11Dollars).toBe(14_170);
    expect(fullCh2.forms.f1040.line22TaxAfterCredits).toBe(34_518);
    expect(computeForm1116Tier3({ input: line50Ch2 })).toEqual(fullCh2.forms.form1116);
    expect(computeForm6251Tier2({ input: line50Ch2 })).toEqual(fullCh2.forms.form6251);
    expect(
      computeForm6251Tier2({
        input: line50Ch2,
        agiDollars: fullCh2.forms.f1040.line11AdjustedGrossIncome,
        pass3: fullCh2.forms.pass3!,
        scheduleD: fullCh2.forms.scheduleD!,
        line3aQualifiedDividendsDollars: fullCh2.forms.f1040.line3aQualifiedDividends,
        line7aCapitalGainDistributionsDollars: fullCh2.forms.f1040.line7aCapitalGainDistributions,
      })
    ).toEqual(fullCh2.forms.form6251);
    expect(computeForm4868Tier2({ input: line50Ch2 })).toEqual(fullCh2.forms.form4868);

    // 2. Challenger 1 reproducer: TY 2025 Single, Totalization SE-exempt,
    // $200k foreign Sch C + $50k foreign div ($15k tax) + $40k mortgage + Form 2555 Line 50 $30k + $150k ISO
    // Line 3e = $250k (NOT $280k!), Regular Line 3g = $8,000, AMT Line 8 = $6,383, Line 11 AMT = $20,567
    const line50Ch1 = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      selfEmployment: {
        exemptTotalizationInd: true,
        totalizationCountryCd: 'GB',
      },
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_uk'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(20_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_gb'),
            box1aOrdinaryDividendsCents: cents(5_000_000),
            box7ForeignTaxPaidCents: cents(1_500_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          mortgageInterestLine8aCents: cents(4_000_000),
        },
      },
      amt: { otherAmtAdjustmentsCents: cents(15_000_000) },
      form2555: line50Ch2.form2555,
    });
    const fullCh1 = calculateReturn(line50Ch1);
    expect(fullCh1.forms.form1116?.baskets[0]?.allocableDeductionsDollars).toBe(8_000);
    expect(fullCh1.forms.form1116?.baskets[0]?.foreignTaxableIncomeDollars).toBe(42_000);
    expect(fullCh1.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBe(6_383);
    expect(fullCh1.forms.form6251?.amtTaxLine11Dollars).toBe(20_567);
    expect(fullCh1.forms.f1040.line22TaxAfterCredits).toBe(20_567);
    expect(computeForm6251Tier2({ input: line50Ch1 })).toEqual(fullCh1.forms.form6251);
  });

  it('maintains $0 parity for partial-param computeForm6251Tier2 omitting worldwideGrossIncomeDollars when Line 10 adjustments exist (FIX-5)', () => {
    // Challenger 2 BUG-CH2-2 reproducer: TY 2025 Single, $200k Sch C (half-SE tax Line 10 = $13,596),
    // $20k foreign div ($5k tax), $20k SALT + $30k mortgage, $120k ISO
    const seFtcInput = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(20_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_gb'),
            box1aOrdinaryDividendsCents: cents(2_000_000),
            box7ForeignTaxPaidCents: cents(500_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
          mortgageInterestLine8aCents: cents(3_000_000),
        },
      },
      amt: { otherAmtAdjustmentsCents: cents(12_000_000) },
    });
    const fullSe = calculateReturn(seFtcInput);
    expect(fullSe.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBe(3_166);
    expect(fullSe.forms.form6251?.amtTaxLine11Dollars).toBe(22_809);

    // Partial-param call passing all 5 Pass 1-3 params while omitting worldwideGrossIncomeDollars
    const partialSe = computeForm6251Tier2({
      input: seFtcInput,
      agiDollars: fullSe.forms.f1040.line11AdjustedGrossIncome,
      pass3: fullSe.forms.pass3!,
      scheduleD: fullSe.forms.scheduleD!,
      line3aQualifiedDividendsDollars: fullSe.forms.f1040.line3aQualifiedDividends,
      line7aCapitalGainDistributionsDollars: fullSe.forms.f1040.line7aCapitalGainDistributions,
    });
    expect(partialSe).toEqual(fullSe.forms.form6251);
  });

  it('honors synthetic agiDollars and form2555ExcludedForeignIncomeDollars without double-counting snapshot Line 9 in computeForm6251Tier2 (R3-FIX-3)', () => {
    // Counterexample 1A (W-2): TY 2025 Single, $300k W-2 + $20k foreign div ($5k tax), $20k SALT + $30k mortgage, $120k ISO
    const no2555W2 = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_ce1a'),
            employer_ref: employerRef('emp_ce1a'),
            box1WagesCents: cents(30_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_ce1a'),
            box1aOrdinaryDividendsCents: cents(2_000_000),
            box7ForeignTaxPaidCents: cents(500_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
          mortgageInterestLine8aCents: cents(3_000_000),
        },
      },
      amt: { otherAmtAdjustmentsCents: cents(12_000_000) },
    });
    const real2555W2 = makeInput({
      taxYear: 2025,
      header: no2555W2.header,
      income: no2555W2.income,
      deductions: no2555W2.deductions,
      amt: no2555W2.amt,
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_ce1a'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(30_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    });
    const fullRealW2 = calculateReturn(real2555W2);
    expect(fullRealW2.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBe(3_431);
    expect(fullRealW2.forms.form6251?.tentativeMinimumTaxDollars).toBe(48_119);
    expect(fullRealW2.forms.form6251?.regularTaxForAmtComparisonDollars).toBe(35_179);
    expect(fullRealW2.forms.form6251?.amtTaxLine11Dollars).toBe(12_940);

    const syntheticW2 = computeForm6251Tier2({
      input: no2555W2,
      agiDollars: wholeDollars(190_000),
      pass3: fullRealW2.forms.pass3!,
      scheduleD: fullRealW2.forms.scheduleD!,
      line3aQualifiedDividendsDollars: wholeDollars(0),
      line7aCapitalGainDistributionsDollars: wholeDollars(0),
      form2555ExcludedForeignIncomeDollars: wholeDollars(130_000),
    });
    expect(syntheticW2.amtForeignTaxCreditLine8Dollars).toBe(3_431);
    expect(syntheticW2.tentativeMinimumTaxDollars).toBe(48_119);
    expect(syntheticW2.regularTaxForAmtComparisonDollars).toBe(35_179);
    expect(syntheticW2.amtTaxLine11Dollars).toBe(12_940);
    expect(syntheticW2).toEqual(fullRealW2.forms.form6251);

    // Branch 3 (omitting agiDollars): synthetic form2555ExcludedForeignIncomeDollars must NOT double-count onto snapshot Line 9 ($320k, not $450k)
    const noAgiW2 = computeForm6251Tier2({
      input: no2555W2,
      form2555ExcludedForeignIncomeDollars: wholeDollars(130_000),
    });
    const noAgiW2ExplicitWwg = computeForm6251Tier2({
      input: no2555W2,
      form2555ExcludedForeignIncomeDollars: wholeDollars(130_000),
      worldwideGrossIncomeDollars: wholeDollars(320_000),
    });
    expect(noAgiW2).toEqual(noAgiW2ExplicitWwg);

    // Counterexample 1A (Schedule C half-SE variant): $200k Sch C (half-SE = $13,596) + $20k div ($5k tax)
    // + $50k itemized + $120k ISO; synthetic agiDollars = $76,404 + form2555Excluded = $130,000 -> WWG = $220,000
    const no2555SchC = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_ce1a'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(20_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_ce1a_sc'),
            box1aOrdinaryDividendsCents: cents(2_000_000),
            box7ForeignTaxPaidCents: cents(500_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
          mortgageInterestLine8aCents: cents(3_000_000),
        },
      },
      amt: { otherAmtAdjustmentsCents: cents(12_000_000) },
    });
    const real2555SchC = makeInput({
      taxYear: 2025,
      header: no2555SchC.header,
      income: no2555SchC.income,
      deductions: no2555SchC.deductions,
      amt: no2555SchC.amt,
      form2555: [
        {
          owner: 'TAXPAYER',
          employerTypeCd: 'SELF_EMPLOYED',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignSelfEmploymentIncomeCents: cents(20_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    });
    const fullRealSchC = calculateReturn(real2555SchC);
    expect(fullRealSchC.forms.f1040.line11AdjustedGrossIncome).toBe(76_404);
    expect(fullRealSchC.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBe(2_149);
    expect(fullRealSchC.forms.form6251?.amtTaxLine11Dollars).toBe(15_477);

    const syntheticSchC = computeForm6251Tier2({
      input: no2555SchC,
      agiDollars: wholeDollars(76_404),
      pass3: fullRealSchC.forms.pass3!,
      scheduleD: fullRealSchC.forms.scheduleD!,
      line3aQualifiedDividendsDollars: wholeDollars(0),
      line7aCapitalGainDistributionsDollars: wholeDollars(0),
      form2555ExcludedForeignIncomeDollars: wholeDollars(130_000),
    });
    expect(syntheticSchC.amtForeignTaxCreditLine8Dollars).toBe(2_149);
    expect(syntheticSchC.amtTaxLine11Dollars).toBe(15_477);
    expect(syntheticSchC).toEqual(fullRealSchC.forms.form6251);

    // Counterexample 1B: Minimal div-only input ($20k div, no W-2 slips) + synthetic agiDollars = $220k
    // (and variant with synthetic agiDollars = $190k + form2555Excluded = $130k)
    const minDivOnly = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        dividends1099: [
          {
            payer_ref: payerRef('div_ce1b'),
            box1aOrdinaryDividendsCents: cents(2_000_000),
            box7ForeignTaxPaidCents: cents(500_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
          mortgageInterestLine8aCents: cents(3_000_000),
        },
      },
      amt: { otherAmtAdjustmentsCents: cents(12_000_000) },
    });
    const minDivBase = calculateReturn(minDivOnly);

    const syntheticMinDiv = computeForm6251Tier2({
      input: minDivOnly,
      agiDollars: wholeDollars(220_000),
      pass3: minDivBase.forms.pass3!,
      scheduleD: minDivBase.forms.scheduleD!,
      line3aQualifiedDividendsDollars: wholeDollars(0),
      line7aCapitalGainDistributionsDollars: wholeDollars(0),
    });
    expect(syntheticMinDiv.amtForeignTaxCreditLine8Dollars).toBe(3_394);
    expect(syntheticMinDiv.tentativeMinimumTaxDollars).toBe(54_300);
    expect(syntheticMinDiv.regularTaxForAmtComparisonDollars).toBe(30_588);
    expect(syntheticMinDiv.amtTaxLine11Dollars).toBe(23_712);

    const syntheticMinDivFeie = computeForm6251Tier2({
      input: minDivOnly,
      agiDollars: wholeDollars(190_000),
      pass3: minDivBase.forms.pass3!,
      scheduleD: minDivBase.forms.scheduleD!,
      line3aQualifiedDividendsDollars: wholeDollars(0),
      line7aCapitalGainDistributionsDollars: wholeDollars(0),
      form2555ExcludedForeignIncomeDollars: wholeDollars(130_000),
    });
    expect(syntheticMinDivFeie.amtForeignTaxCreditLine8Dollars).toBe(3_431);
    expect(syntheticMinDivFeie.regularTaxForAmtComparisonDollars).toBe(35_179);
    expect(syntheticMinDivFeie.amtTaxLine11Dollars).toBe(12_940);
  });

  it('forwards form2555RelatedDisallowedDeductionsDollars (wsLine2b) from computeForm6251Tier2 into computeForm1116Tier3 across QDCGTW and Schedule D 25%/28% (R4-FIX-1)', () => {
    // Shared base: TY 2025 Single, residesAbroadInd, $250k W-2, $40k foreign QD ($10k tax),
    // $350k LTCG, $150k ISO, real Form 2555 ($250k foreign wages -> $130k FEIE), Standard Deduction $15,750.
    const ce1Base = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_r4_6251'),
            employer_ref: employerRef('emp_r4_6251'),
            box1WagesCents: cents(25_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_r4_6251'),
            box1aOrdinaryDividendsCents: cents(4_000_000),
            box1bQualifiedDividendsCents: cents(4_000_000),
            box7ForeignTaxPaidCents: cents(1_000_000),
            foreignCountryCd: 'GB',
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_r4_6251'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(40_000_000),
              costBasisCents: cents(5_000_000),
            },
          ],
        },
      },
      amt: { otherAmtAdjustmentsCents: cents(15_000_000) },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_r4_6251'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(25_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    });

    // 1. Counterexample 1A: wsLine2b = $130,000 -> wsLine2c = $0 (QDCGTW, FEITW skipped)
    const ce1aF1116 = computeForm1116Tier3({
      input: ce1Base,
      form2555RelatedDisallowedDeductionsDollars: wholeDollars(130_000),
    });
    expect(ce1aF1116.baskets[0]?.grossForeignIncomeDollars).toBe(16_216);
    expect(ce1aF1116.baskets[0]?.allocableDeductionsDollars).toBe(399);
    expect(ce1aF1116.baskets[0]?.worldwideDenominatorLine18Dollars).toBe(262_358);
    expect(ce1aF1116.schedule3Line1ForeignTaxCreditDollars).toBe(4_604);

    const ce1aAmt = computeForm6251Tier2({
      input: ce1Base,
      form2555RelatedDisallowedDeductionsDollars: wholeDollars(130_000),
    });
    expect('usedForeignEarnedIncomeTaxWorksheet' in ce1aAmt).toBe(false);
    expect(ce1aAmt.amtForeignTaxCreditLine8Dollars).toBe(4_831);
    expect(ce1aAmt.tentativeMinimumTaxDollars).toBe(103_150);
    expect(ce1aAmt.regularTaxForAmtComparisonDollars).toBe(71_763);
    expect(ce1aAmt.amtTaxLine11Dollars).toBe(31_387);
    expect(
      computeForm6251Tier2({
        input: ce1Base,
        form1116: ce1aF1116,
        form2555RelatedDisallowedDeductionsDollars: wholeDollars(130_000),
      })
    ).toEqual(ce1aAmt);

    // 2. Counterexample 1B: partial wsLine2b = $100,000 -> wsLine2c = $30,000 (QDCGTW, BOTH real & synthetic Form 2555)
    const ce1bF1116 = computeForm1116Tier3({
      input: ce1Base,
      form2555RelatedDisallowedDeductionsDollars: wholeDollars(100_000),
    });
    expect(ce1bF1116.schedule3Line1ForeignTaxCreditDollars).toBe(4_835);

    const ce1bAmtReal = computeForm6251Tier2({
      input: ce1Base,
      form2555RelatedDisallowedDeductionsDollars: wholeDollars(100_000),
    });
    expect(ce1bAmtReal.usedForeignEarnedIncomeTaxWorksheet).toBe(true);
    expect(ce1bAmtReal.amtForeignTaxCreditLine8Dollars).toBe(4_831);
    expect(ce1bAmtReal.tentativeMinimumTaxDollars).toBe(103_150);
    expect(ce1bAmtReal.regularTaxForAmtComparisonDollars).toBe(75_367);
    expect(ce1bAmtReal.amtTaxLine11Dollars).toBe(27_783);
    expect(
      computeForm6251Tier2({
        input: ce1Base,
        form1116: ce1bF1116,
        form2555RelatedDisallowedDeductionsDollars: wholeDollars(100_000),
      })
    ).toEqual(ce1bAmtReal);

    const ce1bNo2555Input = makeInput({
      taxYear: 2025,
      header: ce1Base.header,
      income: ce1Base.income,
      amt: ce1Base.amt,
    });
    const ce1BaseFull = calculateReturn(ce1Base);
    const ce1bAmtSynthetic = computeForm6251Tier2({
      input: ce1bNo2555Input,
      agiDollars: ce1BaseFull.forms.f1040.line11AdjustedGrossIncome,
      pass3: ce1BaseFull.forms.pass3!,
      scheduleD: ce1BaseFull.forms.scheduleD!,
      line3aQualifiedDividendsDollars: ce1BaseFull.forms.f1040.line3aQualifiedDividends,
      line7aCapitalGainDistributionsDollars: ce1BaseFull.forms.f1040.line7aCapitalGainDistributions,
      form2555ExcludedForeignIncomeDollars: wholeDollars(130_000),
      form2555RelatedDisallowedDeductionsDollars: wholeDollars(100_000),
    });
    expect(ce1bAmtSynthetic.regularTaxForAmtComparisonDollars).toBe(75_367);
    expect(ce1bAmtSynthetic.amtTaxLine11Dollars).toBe(27_783);
    expect(ce1bAmtSynthetic).toEqual(ce1bAmtReal);

    // 3. Counterexample 1C: wsLine2b = $130,000 -> wsLine2c = $0 (Schedule D 25%/28%)
    const ce1cInput = makeInput({
      ...ce1Base,
      income: {
        ...ce1Base.income,
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_r4_6251_1250'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(36_000_000),
              costBasisCents: cents(5_000_000), // $310k LTCG incl. $30k unrecaptured § 1250
              unrecapturedSec1250GainCents: cents(3_000_000),
            },
            {
              lot_ref: lotRef('lot_r4_6251_coll'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(5_000_000),
              costBasisCents: cents(1_000_000), // $40k 28% collectibles
              assetClass: 'collectible',
              collectibles28PctGainCents: cents(4_000_000),
            },
          ],
        },
      },
    });
    const ce1cF1116 = computeForm1116Tier3({
      input: ce1cInput,
      form2555RelatedDisallowedDeductionsDollars: wholeDollars(130_000),
    });
    expect(ce1cF1116.baskets[0]?.grossForeignIncomeDollars).toBe(16_216);
    expect(ce1cF1116.baskets[0]?.worldwideDenominatorLine18Dollars).toBe(303_980);
    expect(ce1cF1116.schedule3Line1ForeignTaxCreditDollars).toBe(4_301);

    const ce1cAmt = computeForm6251Tier2({
      input: ce1cInput,
      form2555RelatedDisallowedDeductionsDollars: wholeDollars(130_000),
    });
    expect('usedForeignEarnedIncomeTaxWorksheet' in ce1cAmt).toBe(false);
    expect(ce1cAmt.regularTaxForAmtComparisonDollars).toBe(78_366);
    expect(ce1cAmt.amtTaxLine11Dollars).toBe(29_718);
    expect(
      computeForm6251Tier2({
        input: ce1cInput,
        form1116: ce1cF1116,
        form2555RelatedDisallowedDeductionsDollars: wholeDollars(130_000),
      })
    ).toEqual(ce1cAmt);
  });

  it('forwards worldwideNetLtcgDollars (netCapGainDollars) from computeForm6251Tier2 into computeForm1116Tier3 for synthetic line7aCapitalGainDistributionsDollars and attached Schedule D (R4-FIX-2)', () => {
    // Counterexample 2: TY 2025 Single, Standard Deduction $15,750, no Schedule D attached.
    // Real return: $250k W-2 + $40k foreign QD ($10k tax) + $350k 1099-DIV Box 2a + $150k ISO.
    const realDivCapGainInput = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_r4_ce2'),
            employer_ref: employerRef('emp_r4_ce2'),
            box1WagesCents: cents(25_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_r4_ce2_f'),
            box1aOrdinaryDividendsCents: cents(4_000_000),
            box1bQualifiedDividendsCents: cents(4_000_000),
            box7ForeignTaxPaidCents: cents(1_000_000),
            foreignCountryCd: 'GB',
          },
          {
            payer_ref: payerRef('div_r4_ce2_us'),
            box1aOrdinaryDividendsCents: cents(0),
            box2aTotalCapitalGainDistributionsCents: cents(35_000_000),
          },
        ],
      },
      amt: { otherAmtAdjustmentsCents: cents(15_000_000) },
    });
    const fullRealCe2 = calculateReturn(realDivCapGainInput);
    expect(fullRealCe2.forms.scheduleD?.isAttached).toBe(false);
    expect(fullRealCe2.forms.form1116?.baskets[0]?.worldwideDenominatorLine18Dollars).toBe(404_635);
    expect(fullRealCe2.forms.form1116?.schedule3Line1ForeignTaxCreditDollars).toBe(5_997);
    expect(fullRealCe2.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBe(7_177);
    expect(fullRealCe2.forms.form6251?.tentativeMinimumTaxDollars).toBe(149_871);
    expect(fullRealCe2.forms.form6251?.regularTaxForAmtComparisonDollars).toBe(109_069);
    expect(fullRealCe2.forms.form6251?.amtTaxLine11Dollars).toBe(40_802);

    // Minimal input with $0 Box 2a + synthetic line7aCapitalGainDistributionsDollars = $350,000
    const minimalCe2Input = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        dividends1099: [
          {
            payer_ref: payerRef('div_r4_ce2_f'),
            box1aOrdinaryDividendsCents: cents(4_000_000),
            box1bQualifiedDividendsCents: cents(4_000_000),
            box7ForeignTaxPaidCents: cents(1_000_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
      amt: { otherAmtAdjustmentsCents: cents(15_000_000) },
    });
    const minimalBase = calculateReturn(minimalCe2Input);
    expect(minimalBase.forms.scheduleD?.isAttached).toBe(false);

    const syntheticCe2Amt = computeForm6251Tier2({
      input: minimalCe2Input,
      agiDollars: wholeDollars(640_000),
      pass3: minimalBase.forms.pass3!,
      scheduleD: minimalBase.forms.scheduleD!,
      line3aQualifiedDividendsDollars: wholeDollars(40_000),
      line7aCapitalGainDistributionsDollars: wholeDollars(350_000),
    });
    expect(syntheticCe2Amt.amtForeignTaxCreditLine8Dollars).toBe(7_177);
    expect(syntheticCe2Amt.tentativeMinimumTaxDollars).toBe(149_871);
    expect(syntheticCe2Amt.regularTaxForAmtComparisonDollars).toBe(109_069);
    expect(syntheticCe2Amt.amtTaxLine11Dollars).toBe(40_802);
    expect(syntheticCe2Amt).toEqual(fullRealCe2.forms.form6251);

    // Attached Schedule D with negative Line 15/16 capital loss preserves exact standalone/calculateReturn parity
    const negSchDInput = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_r4_negd'),
            employer_ref: employerRef('emp_r4_negd'),
            box1WagesCents: cents(25_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_r4_negd'),
            box1aOrdinaryDividendsCents: cents(4_000_000),
            box1bQualifiedDividendsCents: cents(4_000_000),
            box7ForeignTaxPaidCents: cents(1_000_000),
            foreignCountryCd: 'GB',
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_r4_loss'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(1_000_000),
              costBasisCents: cents(5_000_000), // -$40k LT loss
            },
          ],
        },
      },
      amt: { otherAmtAdjustmentsCents: cents(15_000_000) },
    });
    const fullNegSchD = calculateReturn(negSchDInput);
    expect(fullNegSchD.forms.scheduleD?.isAttached).toBe(true);
    expect(fullNegSchD.forms.scheduleD?.netLongTermGainOrLossDollars).toBe(-40_000);
    expect(computeForm6251Tier2({ input: negSchDInput })).toEqual(fullNegSchD.forms.form6251);
  });
});
