import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  cents,
  employerRef,
  getRuleset,
  lotRef,
  payerRef,
  w2Ref,
  wholeDollars,
  type AuditTraceEntry,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { computeForm4868Tier2 } from '../src/forms/f4868.js';
import { computeForm6251Tier2 } from '../src/forms/f6251.js';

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
});
