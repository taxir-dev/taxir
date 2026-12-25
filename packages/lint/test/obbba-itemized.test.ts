import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  cents,
  employerRef,
  getRuleset,
  line8bLenderRef,
  lotRef,
  w2Ref,
  wholeDollars,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { calculateReturn } from '../../calc/src/forms/f1040.js';
import { computePass3DeductionsTier1 } from '../../calc/src/forms/pass3-deductions.js';
import { evaluateObbbaItemizedLint } from '../src/rules/obbba-itemized.js';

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

describe('@taxir/lint Wave 2B: OBBBA Itemized Lint Rules', () => {
  it('emits INFO_SALT_CAP_PHASEOUT_APPLIED and INFO_SEC68_ITEMIZED_CAP_APPLIED both with and without pass3 in 2026', () => {
    const ruleset2026 = getRuleset(2026);
    const input = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(70_000_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(3_000_000),
          mortgageInterestLine8aCents: cents(4_000_000),
        },
      },
    });

    const pass3 = computePass3DeductionsTier1({
      input,
      ruleset: ruleset2026,
      agiDollars: wholeDollars(700_000),
      magiDollars: wholeDollars(700_000),
    });

    const withPass3 = evaluateObbbaItemizedLint(input, ruleset2026, pass3);
    const withoutPass3 = evaluateObbbaItemizedLint(input, ruleset2026);

    expect(withPass3.map((f) => f.code)).toEqual([
      'INFO_SALT_CAP_PHASEOUT_APPLIED',
      'INFO_SEC68_ITEMIZED_CAP_APPLIED',
    ]);
    expect(withoutPass3.map((f) => f.code)).toEqual([
      'INFO_SALT_CAP_PHASEOUT_APPLIED',
      'INFO_SEC68_ITEMIZED_CAP_APPLIED',
    ]);

    const sec68Finding = withPass3.find((f) => f.code === 'INFO_SEC68_ITEMIZED_CAP_APPLIED');
    expect(sec68Finding?.authorityRef.status).toBe('IRS_DRAFT');
    expect(sec68Finding?.severity).toBe('INFO');

    // In TY 2025, IRC § 68 is disabled so only SALT phaseout fires
    const ruleset2025 = getRuleset(2025);
    const input2025 = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: input.income,
      deductions: input.deductions,
    });
    const findings2025 = evaluateObbbaItemizedLint(input2025, ruleset2025);
    expect(findings2025.map((f) => f.code)).toEqual(['INFO_SALT_CAP_PHASEOUT_APPLIED']);
  });

  it('emits INFO_CHARITABLE_FLOOR_CARRYOVER_ADDBACK only when current-year gifts exceed upper AGI limits', () => {
    const ruleset2026 = getRuleset(2026);

    // Pre-2026 carryover only (with small CY gift < 60%): must NOT trigger add-back
    const noAddBack = makeInput({
      taxYear: 2026,
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(20_000_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          charitableCashCurrentYearCents: cents(1_000_000),
          charitableCashPre2026CarryoverCents: cents(12_000_000), // exceeds room -> carryforward, NOT add-back
        },
      },
    });
    const pass3NoAddBack = computePass3DeductionsTier1({
      input: noAddBack,
      ruleset: ruleset2026,
      agiDollars: wholeDollars(200_000),
      magiDollars: wholeDollars(200_000),
    });
    expect(pass3NoAddBack.scheduleA.charitableCarryforwardDollars).toBe(9_000);
    expect(evaluateObbbaItemizedLint(noAddBack, ruleset2026, pass3NoAddBack)).toEqual([]);
    expect(evaluateObbbaItemizedLint(noAddBack, ruleset2026)).toEqual([]);

    // Current-year gift > 60% AGI -> triggers INFO_CHARITABLE_FLOOR_CARRYOVER_ADDBACK
    const withAddBack = makeInput({
      taxYear: 2026,
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(10_000_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: { charitableCashCurrentYearCents: cents(7_000_000) },
      },
    });
    const pass3AddBack = computePass3DeductionsTier1({
      input: withAddBack,
      ruleset: ruleset2026,
      agiDollars: wholeDollars(100_000),
      magiDollars: wholeDollars(100_000),
    });
    expect(evaluateObbbaItemizedLint(withAddBack, ruleset2026, pass3AddBack).map((f) => f.code)).toEqual([
      'INFO_CHARITABLE_FLOOR_CARRYOVER_ADDBACK',
    ]);
    expect(evaluateObbbaItemizedLint(withAddBack, ruleset2026).map((f) => f.code)).toEqual([
      'INFO_CHARITABLE_FLOOR_CARRYOVER_ADDBACK',
    ]);
  });

  it('validates MFS spouseItemizes and Schedule A Line 8b line8b_lender_ref presence', () => {
    const ruleset2026 = getRuleset(2026);
    const missingRef = makeInput({
      header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54', spouseItemizes: true },
      deductions: {
        method: 'STANDARD',
        itemized: {
          mortgageInterestLine8bCents: cents(500_000),
        },
      },
    });
    const findingsMissing = evaluateObbbaItemizedLint(missingRef, ruleset2026);
    expect(findingsMissing.map((f) => f.code)).toEqual([
      'INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED',
      'ERR_SCH_A_LINE8B_LENDER_REF_REQUIRED',
    ]);
    expect(findingsMissing[1]?.severity).toBe('ERROR');

    const withRef = makeInput({
      header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54', spouseItemizes: true },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          mortgageInterestLine8bCents: cents(500_000),
          line8b_lender_ref: line8bLenderRef('seller_1'),
        },
      },
    });
    const findingsWithRef = evaluateObbbaItemizedLint(withRef, ruleset2026);
    expect(findingsWithRef.map((f) => f.code)).toEqual([
      'INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED',
    ]);
  });

  it('detects INFO_SALT_CAP_PHASEOUT_APPLIED standalone when Form 8606 conversion or Schedule D gain pushes MAGI over $505k (F4)', () => {
    const ruleset2026 = getRuleset(2026);

    // $460k W-2 + $60k Form 8606 taxable conversion -> MAGI $520k > $505k -> SALT cap phases down from $40,400 to $35,900
    const conversionSalt = makeInput({
      taxYear: 2026,
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(46_000_000),
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          totalRothConversionsCents: cents(6_000_000),
        },
      ],
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(4_000_000), // $40k paid > $35,900 phased cap
        },
      },
    });
    const fullConv = calculateReturn(conversionSalt);
    expect(evaluateObbbaItemizedLint(conversionSalt, ruleset2026)).toEqual(
      evaluateObbbaItemizedLint(conversionSalt, ruleset2026, fullConv.forms.pass3)
    );
    expect(evaluateObbbaItemizedLint(conversionSalt, ruleset2026).map((f) => f.code)).toEqual([
      'INFO_SALT_CAP_PHASEOUT_APPLIED',
    ]);

    // $460k W-2 + $60k Schedule D LTCG -> MAGI $520k > $505k
    const capGainSalt = makeInput({
      taxYear: 2026,
      income: {
        w2: conversionSalt.income.w2,
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_1'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2026-06-01',
              proceedsCents: cents(10_000_000),
              costBasisCents: cents(4_000_000),
            },
          ],
        },
      },
      deductions: conversionSalt.deductions,
    });
    const fullCap = calculateReturn(capGainSalt);
    expect(evaluateObbbaItemizedLint(capGainSalt, ruleset2026)).toEqual(
      evaluateObbbaItemizedLint(capGainSalt, ruleset2026, fullCap.forms.pass3)
    );
    expect(evaluateObbbaItemizedLint(capGainSalt, ruleset2026).map((f) => f.code)).toEqual([
      'INFO_SALT_CAP_PHASEOUT_APPLIED',
    ]);
  });
});
