import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  cents,
  employerRef,
  getRuleset,
  line8bLenderRef,
  payerRef,
  w2Ref,
  wholeDollars,
  type AuditTraceEntry,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type WholeDollars,
} from '@taxir/core';
import {
  computeBasicNetInvestmentIncomeDollars,
  computeScheduleATier1,
  getScheduleASec68Authority,
} from '../src/forms/sch-a.js';
import { computeSchedule1APartVTier1 } from '../src/forms/sch-1a-part5.js';
import {
  PASS3_DEFAULT_MAX_ITERATIONS,
  computePass3DeductionsTier1,
  computeStandardDeductionTier1,
} from '../src/forms/pass3-deductions.js';
import { calculateReturn } from '../src/forms/f1040.js';
import { computeTier2BaselineIncomeSnapshot } from '../src/forms/f8960.js';

function makeInput(raw: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear: raw.taxYear ?? 2026,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      ...raw.header,
    },
    income: {
      w2: [
        {
          w2_ref: w2Ref('w2_1'),
          employer_ref: employerRef('emp_1'),
          box1WagesCents: cents(10_000_000),
        },
      ],
      ...raw.income,
    },
    ...raw,
  });
}

describe('@taxir/calc Wave 2B: Schedule A, Schedule 1-A Part V & Pass 3 Fixed-Point', () => {
  it('computes Schedule A medical 7.5% floor, interest lines 8a+8b+points+investment, and SALT 2026 & 2025 caps/phaseouts', () => {
    const ruleset2026 = getRuleset(2026);
    const ruleset2025 = getRuleset(2025);

    const input2026 = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        interest1099: [
          {
            payer_ref: payerRef('int_1'),
            box1InterestIncomeCents: cents(500_000), // $5,000 basic NII > $3,000 investment interest
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          medicalAndDentalExpensesCents: cents(5_000_000), // $50,000 - 7.5% * $545,000 ($40,875) = $9,125
          stateAndLocalIncomeOrSalesTaxCents: cents(2_500_000),
          stateAndLocalRealEstateTaxCents: cents(1_500_000),
          stateAndLocalPersonalPropertyTaxCents: cents(500_000), // $45,000 SALT paid
          mortgageInterestLine8aCents: cents(1_000_000),
          mortgageInterestLine8bCents: cents(200_000),
          line8b_lender_ref: line8bLenderRef('lender_1'),
          mortgagePointsCents: cents(100_000),
          investmentInterestCents: cents(300_000), // $16,000 interest
          otherItemizedDeductionsCents: cents(50_000), // $500
        },
      },
    });

    const res2026 = computeScheduleATier1(
      input2026,
      ruleset2026,
      wholeDollars(545_000),
      wholeDollars(545_000),
      wholeDollars(545_000)
    );
    expect(res2026.isAttached).toBe(true);
    expect(res2026.deductibleMedicalDollars).toBe(9_125);
    expect(res2026.totalSaltPaidDollars).toBe(45_000);
    expect(res2026.effectiveSaltCapDollars).toBe(28_400);
    expect(res2026.deductibleSaltDollars).toBe(28_400);
    expect(res2026.deductibleInterestDollars).toBe(16_000);
    expect(res2026.deductibleInvestmentInterestDollars).toBe(3_000);
    expect(res2026.otherItemizedDollars).toBe(500);
    expect(res2026.otherwiseAllowableItemizedDollars).toBe(54_025);
    expect(res2026.sec68ReductionDollars).toBe(0);
    expect(res2026.finalItemizedDeductionsDollars).toBe(54_025);

    // Form 2555 add-back without double counting when passed as form2555ExcludedDollars vs already in magiSaltDollars
    const with2555Param = computeScheduleATier1(
      input2026,
      ruleset2026,
      wholeDollars(445_000),
      wholeDollars(445_000),
      wholeDollars(445_000),
      wholeDollars(100_000)
    );
    const with2555InMagi = computeScheduleATier1(
      input2026,
      ruleset2026,
      wholeDollars(445_000),
      wholeDollars(545_000),
      wholeDollars(445_000),
      wholeDollars(100_000)
    );
    expect(with2555Param.effectiveSaltCapDollars).toBe(28_400);
    expect(with2555InMagi.effectiveSaltCapDollars).toBe(28_400);

    // MFS 2026 SALT floor at $303,167 -> $5,000; 2025 SALT cap $40,000 / $500k threshold
    const mfs2026 = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
      deductions: {
        method: 'ITEMIZED',
        itemized: { stateAndLocalIncomeOrSalesTaxCents: cents(2_500_000) },
      },
    });
    expect(
      computeScheduleATier1(
        mfs2026,
        ruleset2026,
        wholeDollars(303_167),
        wholeDollars(303_167),
        wholeDollars(303_167)
      ).effectiveSaltCapDollars
    ).toBe(5_000);

    const mfj2025 = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      deductions: {
        method: 'ITEMIZED',
        itemized: { stateAndLocalIncomeOrSalesTaxCents: cents(4_500_000) },
      },
    });
    expect(
      computeScheduleATier1(
        mfj2025,
        ruleset2025,
        wholeDollars(500_000),
        wholeDollars(500_000),
        wholeDollars(500_000)
      ).effectiveSaltCapDollars
    ).toBe(40_000);
    expect(
      computeScheduleATier1(
        mfj2025,
        ruleset2025,
        wholeDollars(540_000),
        wholeDollars(540_000),
        wholeDollars(540_000)
      ).effectiveSaltCapDollars
    ).toBe(28_000);
  });

  it('computes charitable 0.5% AGI floor, pre-2026 exempt carryover, and § 170(d)(1)(C) add-back in 2026 vs 0% floor in 2025', () => {
    const ruleset2026 = getRuleset(2026);
    const ruleset2025 = getRuleset(2025);

    // Below 60% ceiling -> 0.5% floor permanently lost; pre-2026 carryover exempt
    const lostFloorInput = makeInput({
      taxYear: 2026,
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          charitableCashCurrentYearCents: cents(1_000_000), // $10k
          charitableCashPre2026CarryoverCents: cents(500_000), // $5k exempt
        },
      },
    });
    const lostFloorRes = computeScheduleATier1(
      lostFloorInput,
      ruleset2026,
      wholeDollars(200_000),
      wholeDollars(200_000),
      wholeDollars(200_000)
    );
    expect(lostFloorRes.charitableFloorDollars).toBe(1_000);
    expect(lostFloorRes.charitableCurrentYearAllowedDollars).toBe(9_000);
    expect(lostFloorRes.charitableCarryoverPre2026UsedDollars).toBe(5_000);
    expect(lostFloorRes.deductibleCharitableDollars).toBe(14_000);
    expect(lostFloorRes.charitableCarryforwardDollars).toBe(0);

    // Exceeds 60% ceiling -> disallowed 0.5% floor added back to carryforward per § 170(d)(1)(C)
    const addBackInput = makeInput({
      taxYear: 2026,
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          charitableCashCurrentYearCents: cents(7_000_000), // $70k on $100k AGI
        },
      },
    });
    const addBackRes = computeScheduleATier1(
      addBackInput,
      ruleset2026,
      wholeDollars(100_000),
      wholeDollars(100_000),
      wholeDollars(100_000)
    );
    expect(addBackRes.charitableFloorDollars).toBe(500);
    expect(addBackRes.charitableCurrentYearAllowedDollars).toBe(60_000);
    expect(addBackRes.charitableCarryforwardDollars).toBe(10_000);

    // Pre-2026 carryover alone with $0 current-year gifts -> charitableFloorDollars = $0
    const carryoverOnly = makeInput({
      taxYear: 2026,
      deductions: {
        method: 'ITEMIZED',
        itemized: { charitableCashPre2026CarryoverCents: cents(1_500_000) },
      },
    });
    const carryoverOnlyRes = computeScheduleATier1(
      carryoverOnly,
      ruleset2026,
      wholeDollars(100_000),
      wholeDollars(100_000),
      wholeDollars(100_000)
    );
    expect(carryoverOnlyRes.charitableFloorDollars).toBe(0);
    expect(carryoverOnlyRes.deductibleCharitableDollars).toBe(15_000);

    // TY 2025: 0% charitable floor
    const ty2025Res = computeScheduleATier1(
      makeInput({
        taxYear: 2025,
        deductions: {
          method: 'ITEMIZED',
          itemized: { charitableCashCurrentYearCents: cents(1_000_000) },
        },
      }),
      ruleset2025,
      wholeDollars(200_000),
      wholeDollars(200_000),
      wholeDollars(200_000)
    );
    expect(ty2025Res.charitableFloorDollars).toBe(0);
    expect(ty2025Res.deductibleCharitableDollars).toBe(10_000);
  });

  it('computes IRC § 68 2/37 cap with IRS_DRAFT authority in 2026 and disabled in 2025', () => {
    const ruleset2026 = getRuleset(2026);
    const ruleset2025 = getRuleset(2025);
    expect(getScheduleASec68Authority(ruleset2026).status).toBe('IRS_DRAFT');
    expect(getScheduleASec68Authority(ruleset2025).status).toBe('IRS_FINAL');

    const traces: AuditTraceEntry[] = [];
    const input = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(3_000_000), // capped at $10k
          mortgageInterestLine8aCents: cents(4_000_000), // $40k
        },
      },
    });
    const res = computeScheduleATier1(
      input,
      ruleset2026,
      wholeDollars(700_000),
      wholeDollars(700_000),
      wholeDollars(700_000),
      wholeDollars(0),
      (entry) => traces.push(entry)
    );
    expect(res.otherwiseAllowableItemizedDollars).toBe(50_000);
    expect(res.sec68ReductionDollars).toBe(2_703); // roundHalfUp(50,000 * 2n / 37n)
    expect(res.finalItemizedDeductionsDollars).toBe(47_297);

    const sec68Trace = traces.find((t) => t.lineId === 'schA.sec68Reduction');
    expect(sec68Trace?.authorityRef.status).toBe('IRS_DRAFT');
    expect(sec68Trace?.outputDollars).toBe(2_703);

    // 2025 disabled
    const res2025 = computeScheduleATier1(
      makeInput({
        taxYear: 2025,
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(3_000_000),
            mortgageInterestLine8aCents: cents(4_000_000),
          },
        },
      }),
      ruleset2025,
      wholeDollars(700_000),
      wholeDollars(700_000),
      wholeDollars(700_000)
    );
    expect(res2025.sec68ReductionDollars).toBe(0);
    expect(res2025.finalItemizedDeductionsDollars).toBe(50_000);
  });

  it('computes Schedule 1-A Part V Senior Deduction across all thresholds, MFS ineligibility, and SSN flags', () => {
    const ruleset2026 = getRuleset(2026);
    const single65 = makeInput({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
    });
    expect(computeSchedule1APartVTier1(single65, ruleset2026, wholeDollars(74_999)).allowableSeniorDeductionDollars).toBe(6_000);
    expect(computeSchedule1APartVTier1(single65, ruleset2026, wholeDollars(75_000)).allowableSeniorDeductionDollars).toBe(6_000);
    expect(computeSchedule1APartVTier1(single65, ruleset2026, wholeDollars(125_000)).allowableSeniorDeductionDollars).toBe(3_000);
    expect(computeSchedule1APartVTier1(single65, ruleset2026, wholeDollars(175_000)).allowableSeniorDeductionDollars).toBe(0);

    const mfjBoth65 = makeInput({
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '65_or_older', spouseAgeBand: '65_or_older' },
    });
    expect(computeSchedule1APartVTier1(mfjBoth65, ruleset2026, wholeDollars(150_000)).allowableSeniorDeductionDollars).toBe(12_000);
    expect(computeSchedule1APartVTier1(mfjBoth65, ruleset2026, wholeDollars(200_000)).allowableSeniorDeductionDollars).toBe(6_000);
    expect(computeSchedule1APartVTier1(mfjBoth65, ruleset2026, wholeDollars(250_000)).allowableSeniorDeductionDollars).toBe(0);

    const mfs65 = makeInput({
      header: { filingStatus: 'MFS', taxpayerAgeBand: '65_or_older' },
    });
    expect(computeSchedule1APartVTier1(mfs65, ruleset2026, wholeDollars(50_000)).allowableSeniorDeductionDollars).toBe(0);

    const invalidSsn = makeInput({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      deductions: {
        method: 'STANDARD',
        seniorDeduction: { hasValidSsnForSeniorDeduction: false },
      },
    });
    expect(computeSchedule1APartVTier1(invalidSsn, ruleset2026, wholeDollars(50_000)).allowableSeniorDeductionDollars).toBe(0);
  });

  it('orchestrates Pass 3 fixed-point loop, optimal selector, Line 12f, Senior stacking, and QBI convergence bounds', () => {
    const ruleset2026 = getRuleset(2026);
    const traces: AuditTraceEntry[] = [];

    // Optimal selector picks STANDARD when itemized < standard + Line 12f
    const stdWins = makeInput({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: cents(100_000),
        qualifyingPublicCharityCashOnlyAttested: true,
        itemized: {
          stateAndLocalRealEstateTaxCents: cents(1_000_000),
          mortgageInterestLine8aCents: cents(800_000), // $18,000 < $18,150 + $1,000
        },
      },
    });
    const stdResult = computePass3DeductionsTier1({
      input: stdWins,
      ruleset: ruleset2026,
      agiDollars: wholeDollars(70_000),
      magiDollars: wholeDollars(70_000),
      record: (entry) => traces.push(entry),
    });
    expect(stdResult.selectedMethod).toBe('STANDARD');
    expect(stdResult.line12eDeductionDollars).toBe(18_150);
    expect(stdResult.line12fNonItemizerCharitableDollars).toBe(1_000);
    expect(stdResult.line13aSchedule1APartVDollars).toBe(6_000);
    expect(stdResult.line14TotalDeductionsDollars).toBe(25_150);
    expect(stdResult.scheduleA.isAttached).toBe(false);
    expect(stdResult.convergence).toEqual({
      iterations: 1,
      converged: true,
      maxIterations: PASS3_DEFAULT_MAX_ITERATIONS,
    });
    expect(new Set(traces.map((t) => t.lineId)).size).toBe(traces.length);

    // Coupled QBI + IRC § 68 fixed-point convergence
    const qbiCoupledInput = makeInput({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
          mortgageInterestLine8aCents: cents(4_000_000),
        },
      },
    });
    const qbiCoupled = computePass3DeductionsTier1({
      input: qbiCoupledInput,
      ruleset: ruleset2026,
      agiDollars: wholeDollars(700_000),
      magiDollars: wholeDollars(700_000),
      computeQbiDeduction: (tiBeforeQbi: WholeDollars) =>
        wholeDollars(Math.min(40_000, Math.round(tiBeforeQbi * 0.1))),
    });
    expect(qbiCoupled.convergence.converged).toBe(true);
    expect(qbiCoupled.convergence.iterations).toBeLessThanOrEqual(10);
    expect(qbiCoupled.line13bQbiDeductionDollars).toBe(40_000);
    // taxableBeforeItemized = 700,000 - 40,000 = 660,000; excessOver37 = 660,000 - 640,600 = 19,400 < 50,000
    // sec68 = roundHalfUp(19,400 * 2 / 37) = roundHalfUp(38,800 / 37) = 1,049 -> 50,000 - 1,049 = 48,951
    expect(qbiCoupled.scheduleA.sec68ReductionDollars).toBe(1_049);
    expect(qbiCoupled.line12eDeductionDollars).toBe(48_951);

    // Bounded non-convergent mock callback hits maxIterations = 10 with converged: false
    let toggle = 0;
    const nonConvergent = computePass3DeductionsTier1({
      input: qbiCoupledInput,
      ruleset: ruleset2026,
      agiDollars: wholeDollars(700_000),
      magiDollars: wholeDollars(700_000),
      computeQbiDeduction: () => {
        toggle = toggle === 1_000 ? 2_000 : 1_000;
        return wholeDollars(toggle);
      },
    });
    expect(nonConvergent.convergence).toEqual({
      iterations: 10,
      converged: false,
      maxIterations: 10,
    });

    // Dependent standard deduction helper sanity check
    const depInput = makeInput({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '19_to_23', canBeClaimedAsDependent: true },
    });
    expect(computeStandardDeductionTier1(depInput, ruleset2026, wholeDollars(4_000))).toBe(4_450);
  });

  it('caps Schedule A Line 9 investment interest at IRC § 163(d) basic NII and omits deductibleInvestmentInterestDollars when zero', () => {
    const ruleset2025 = getRuleset(2025);

    // (a) $5,000 investment interest with $0 NII -> capped to $0 and excluded from Line 10
    const zeroNiiInput = makeInput({
      taxYear: 2025,
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          mortgageInterestLine8aCents: cents(1_000_000), // $10,000
          investmentInterestCents: cents(500_000), // $5,000 -> capped to $0
        },
      },
    });
    const zeroNiiRes = computeScheduleATier1(
      zeroNiiInput,
      ruleset2025,
      wholeDollars(100_000),
      wholeDollars(100_000),
      wholeDollars(100_000)
    );
    expect(computeBasicNetInvestmentIncomeDollars(zeroNiiInput)).toBe(0);
    expect(zeroNiiRes.deductibleInvestmentInterestDollars).toBe(0);
    expect(zeroNiiRes.deductibleInterestDollars).toBe(10_000);

    // (b) $12,000 investment interest with $2,000 taxable interest + $5,000 ordinary / $4,000 qualified dividends
    // ($3,000 basic NII) + $10,000 tax-exempt / PAB interest (excluded) -> capped at $3,000
    const partialNiiInput = makeInput({
      taxYear: 2025,
      income: {
        interest1099: [
          {
            payer_ref: payerRef('int_1'),
            box1InterestIncomeCents: cents(150_000), // $1,500
            box3UsSavingsBondsTreasuryCents: cents(50_000), // $500 -> $2,000 taxable interest
            box8TaxExemptInterestCents: cents(1_000_000), // excluded
            box9SpecifiedPrivateActivityBondInterestCents: cents(400_000), // excluded
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(500_000), // $5,000 ordinary
            box1bQualifiedDividendsCents: cents(400_000), // $4,000 qualified -> $1,000 non-qualified
            box12ExemptInterestDividendsCents: cents(200_000), // excluded
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          mortgageInterestLine8aCents: cents(1_000_000), // $10,000
          investmentInterestCents: cents(1_200_000), // $12,000 -> capped at $3,000
        },
      },
    });
    const traces: AuditTraceEntry[] = [];
    const partialNiiRes = computeScheduleATier1(
      partialNiiInput,
      ruleset2025,
      wholeDollars(150_000),
      wholeDollars(150_000),
      wholeDollars(150_000),
      wholeDollars(0),
      (entry) => traces.push(entry)
    );
    expect(computeBasicNetInvestmentIncomeDollars(partialNiiInput)).toBe(3_000);
    expect(partialNiiRes.deductibleInvestmentInterestDollars).toBe(3_000);
    expect(partialNiiRes.deductibleInterestDollars).toBe(13_000);
    expect(traces.find((t) => t.lineId === 'schA.line9InvestmentInterest')?.outputDollars).toBe(3_000);

    // (c) $0 investment interest -> deductibleInvestmentInterestDollars omitted for snapshot parity
    const noInvIntInput = makeInput({
      taxYear: 2025,
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          mortgageInterestLine8aCents: cents(1_000_000),
        },
      },
    });
    const noInvTraces: AuditTraceEntry[] = [];
    const noInvRes = computeScheduleATier1(
      noInvIntInput,
      ruleset2025,
      wholeDollars(100_000),
      wholeDollars(100_000),
      wholeDollars(100_000),
      wholeDollars(0),
      (entry) => noInvTraces.push(entry)
    );
    expect('deductibleInvestmentInterestDollars' in noInvRes).toBe(false);
    expect(noInvRes.deductibleInvestmentInterestDollars).toBeUndefined();
    expect(noInvTraces.some((t) => t.lineId === 'schA.line9InvestmentInterest')).toBe(false);

    // (d) BUG-F3-1: per_document_rounding caps Schedule A Line 9 at $200 matching Form 1040 Line 2b ($100.40 + $100.40)
    const perDocInput = makeInput({
      taxYear: 2026,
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
            payer_ref: payerRef('int_1'),
            box1InterestIncomeCents: cents(10_040),
          },
          {
            payer_ref: payerRef('int_2'),
            box1InterestIncomeCents: cents(10_040),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          mortgageInterestLine8aCents: cents(2_000_000),
          investmentInterestCents: cents(20_100), // $201
        },
      },
    });
    const perDocCalc = calculateReturn(perDocInput, { roundingMode: 'per_document_rounding' });
    expect(perDocCalc.forms.f1040.line2bTaxableInterest).toBe(200);
    expect(perDocCalc.forms.scheduleA?.deductibleInvestmentInterestDollars).toBe(200);
    expect(perDocCalc.forms.scheduleA?.deductibleInterestDollars).toBe(20_200);

    const perDocSnapshot = computeTier2BaselineIncomeSnapshot(
      perDocInput,
      getRuleset(2026),
      'per_document_rounding'
    );
    expect(perDocSnapshot.pass3.scheduleA.deductibleInvestmentInterestDollars).toBe(200);

    const wholeDollarCalc = calculateReturn(perDocInput, { roundingMode: 'irs_whole_dollar' });
    expect(wholeDollarCalc.forms.f1040.line2bTaxableInterest).toBe(201);
    expect(wholeDollarCalc.forms.scheduleA?.deductibleInvestmentInterestDollars).toBe(201);
  });
});
