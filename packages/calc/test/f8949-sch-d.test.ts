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
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { computeForm8949Tier1, isForm8949Exception1Lot } from '../src/forms/f8949.js';
import { computeScheduleDTier1 } from '../src/forms/sch-d.js';

function makeBaseInput(overrides: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear: 2026,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      ...overrides.header,
    },
    income: {
      w2: [
        {
          w2_ref: w2Ref('w2_1'),
          employer_ref: employerRef('emp_1'),
          box1WagesCents: cents(10_000_000),
          box2FedTaxWithheldCents: cents(1_500_000),
        },
      ],
      interest1099: [],
      dividends1099: [],
      ...overrides.income,
    },
    ...overrides,
  });
}

describe('Form 8949 Exception 1/2 & Schedule D Tier 1 compilation', () => {
  it('routes clean covered Box A & D lots directly to Schedule D via Exception 1 without attaching Form 8949', () => {
    const input = makeBaseInput({
      income: {
        w2: [],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_a1'),
              boxCategory: 'A',
              term: 'SHORT_TERM',
              dateAcquired: '2026-01-15',
              dateSold: '2026-06-01',
              proceedsCents: cents(1_000_040),
              costBasisCents: cents(900_000),
            },
            {
              lot_ref: lotRef('lot_a2'),
              boxCategory: 'A',
              term: 'SHORT_TERM',
              dateAcquired: '2026-02-15',
              dateSold: '2026-07-01',
              proceedsCents: cents(1_000_040),
              costBasisCents: cents(900_000),
            },
            {
              lot_ref: lotRef('lot_d1'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2022-01-01',
              dateSold: '2026-08-01',
              proceedsCents: cents(5_000_000),
              costBasisCents: cents(3_500_000),
            },
          ],
        },
      },
    });

    const ruleset = getRuleset(2026);
    expect(input.income.capitalAssets!.lots.every(isForm8949Exception1Lot)).toBe(true);

    const f8949 = computeForm8949Tier1(input, ruleset);
    expect(f8949.isAttached).toBe(false);
    expect(f8949.requiresException2StatementPdf).toBe(false);
    expect(f8949.directRows).toHaveLength(0);
    expect(f8949.exception2SummaryRows).toHaveLength(0);
    expect(f8949.exception1Lots).toHaveLength(3);

    // Exact cents summed per box before HALF_UP: $1,000.40 + $1,000.40 = $2,000.80 -> $2,001
    expect(f8949.boxes).toEqual([
      {
        boxCategory: 'A',
        routingMode: 'EXCEPTION_1_DIRECT_SCH_D',
        lotCount: 2,
        proceedsDollars: 20_001,
        costBasisDollars: 18_000,
        adjustmentDollars: 0,
        gainOrLossDollars: 2_001,
      },
      {
        boxCategory: 'D',
        routingMode: 'EXCEPTION_1_DIRECT_SCH_D',
        lotCount: 1,
        proceedsDollars: 50_000,
        costBasisDollars: 35_000,
        adjustmentDollars: 0,
        gainOrLossDollars: 15_000,
      },
    ]);

    const schD = computeScheduleDTier1(input, ruleset, f8949.summary);
    expect(schD.isAttached).toBe(true);
    expect(schD.line1aException1ShortTermDollars).toBe(2_001);
    expect(schD.line1bForm8949BoxADollars).toBe(0);
    expect(schD.line8aException1LongTermDollars).toBe(15_000);
    expect(schD.netShortTermGainOrLossDollars).toBe(2_001);
    expect(schD.netLongTermGainOrLossDollars).toBe(15_000);
    expect(schD.combinedNetGainOrLossDollars).toBe(17_001);
    expect(schD.form1040Line7aCapitalGainOrLossDollars).toBe(17_001);
  });

  it('transitions strictly at the 25 vs 26 non-Exception-1 row limit into Exception 2 code M summary', () => {
    const makeNonEx1Lot = (idx: number) => ({
      lot_ref: lotRef(`lot_${String(idx).padStart(3, '0')}`),
      boxCategory: 'B' as const,
      term: 'SHORT_TERM' as const,
      dateAcquired: '2026-01-10',
      dateSold: '2026-05-10',
      proceedsCents: cents(250_000),
      costBasisCents: cents(200_000),
    });

    const atLimit = makeBaseInput({
      income: {
        w2: [],
        capitalAssets: {
          lots: Array.from({ length: 25 }, (_, i) => makeNonEx1Lot(i + 1)),
        },
      },
    });
    const overLimit = makeBaseInput({
      income: {
        w2: [],
        capitalAssets: {
          lots: Array.from({ length: 26 }, (_, i) => makeNonEx1Lot(i + 1)),
        },
      },
    });

    const res25 = computeForm8949Tier1(atLimit);
    expect(res25.isAttached).toBe(true);
    expect(res25.requiresException2StatementPdf).toBe(false);
    expect(res25.directRows).toHaveLength(25);
    expect(res25.exception2SummaryRows).toHaveLength(0);
    expect(res25.boxes[0]?.routingMode).toBe('DIRECT_FORM_8949_ROWS');
    expect(res25.boxes[0]?.gainOrLossDollars).toBe(12_500);

    const res26 = computeForm8949Tier1(overLimit);
    expect(res26.isAttached).toBe(true);
    expect(res26.requiresException2StatementPdf).toBe(true);
    expect(res26.directRows).toHaveLength(0);
    expect(res26.exception2StatementLots).toHaveLength(26);
    expect(res26.boxes[0]?.routingMode).toBe('EXCEPTION_2_SUMMARY_WITH_STATEMENT');
    expect(res26.boxes[0]?.gainOrLossDollars).toBe(13_000);
    expect(res26.exception2SummaryRows).toEqual([
      {
        boxCategory: 'B',
        lotCount: 26,
        description: 'See Attached Statement',
        dateAcquired: 'VARIOUS',
        dateSold: 'VARIOUS',
        adjustmentCodes: ['M'],
        proceedsCents: cents(6_500_000),
        costBasisCents: cents(5_200_000),
        adjustmentAmtCents: cents(0),
        gainOrLossCents: cents(1_300_000),
        proceedsDollars: wholeDollars(65_000),
        costBasisDollars: wholeDollars(52_000),
        adjustmentDollars: wholeDollars(0),
        gainOrLossDollars: wholeDollars(13_000),
      },
    ]);
  });

  it('partitions mixed Exception 1 and adjusted Box A lots cleanly and preserves order-invariance', () => {
    const lotsRaw = [
      {
        lot_ref: lotRef('lot_z_clean'),
        boxCategory: 'A' as const,
        term: 'SHORT_TERM' as const,
        dateAcquired: '2026-01-02',
        dateSold: '2026-03-02',
        proceedsCents: cents(500_000),
        costBasisCents: cents(400_000),
      },
      {
        lot_ref: lotRef('lot_a_wash'),
        boxCategory: 'A' as const,
        term: 'SHORT_TERM' as const,
        dateAcquired: '2026-02-02',
        dateSold: '2026-04-02',
        proceedsCents: cents(300_000),
        costBasisCents: cents(400_000),
        adjustmentCodes: ['W'],
        adjustmentAmtCents: cents(100_000),
      },
    ];

    const forward = computeForm8949Tier1(
      makeBaseInput({ income: { w2: [], capitalAssets: { lots: lotsRaw } } })
    );
    const reversed = computeForm8949Tier1(
      makeBaseInput({ income: { w2: [], capitalAssets: { lots: [...lotsRaw].reverse() } } })
    );

    expect(forward.boxes).toEqual(reversed.boxes);
    expect(forward.directRows).toEqual(reversed.directRows);
    expect(forward.boxes).toHaveLength(2);
    expect(forward.boxes[0]?.routingMode).toBe('EXCEPTION_1_DIRECT_SCH_D');
    expect(forward.boxes[0]?.gainOrLossDollars).toBe(1_000);
    expect(forward.boxes[1]?.routingMode).toBe('DIRECT_FORM_8949_ROWS');
    expect(forward.boxes[1]?.gainOrLossDollars).toBe(0);

    const schD = computeScheduleDTier1(
      makeBaseInput({ income: { w2: [], capitalAssets: { lots: lotsRaw } } }),
      getRuleset(2026),
      forward.summary
    );
    expect(schD.line1aException1ShortTermDollars).toBe(1_000);
    expect(schD.line1bForm8949BoxADollars).toBe(0);
    expect(schD.netShortTermGainOrLossDollars).toBe(1_000);
  });

  it('enforces $3,000 vs $1,500 MFS caps and computes Capital Loss Carryover Worksheet across negative taxable income', () => {
    const input = makeBaseInput({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [],
        capitalAssets: {
          priorShortTermLossCarryoverCents: cents(400_000),
          priorLongTermLossCarryoverCents: cents(500_000),
          lots: [
            {
              lot_ref: lotRef('st_gain'),
              boxCategory: 'A',
              term: 'SHORT_TERM',
              dateAcquired: '2026-01-10',
              dateSold: '2026-04-10',
              proceedsCents: cents(250_000),
              costBasisCents: cents(150_000),
            },
            {
              lot_ref: lotRef('lt_loss'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2022-01-10',
              dateSold: '2026-08-10',
              proceedsCents: cents(300_000),
              costBasisCents: cents(500_000),
            },
          ],
        },
      },
    });

    // Net ST = +$1,000 - $4,000 = -$3,000; Net LT = -$2,000 - $5,000 = -$7,000; Combined = -$10,000
    const sufficientTi = computeScheduleDTier1(input);
    expect(sufficientTi.netShortTermGainOrLossDollars).toBe(-3_000);
    expect(sufficientTi.netLongTermGainOrLossDollars).toBe(-7_000);
    expect(sufficientTi.form1040Line7aCapitalGainOrLossDollars).toBe(-3_000);
    expect(sufficientTi.shortTermCarryoverOutDollars).toBe(0);
    expect(sufficientTi.longTermCarryoverOutDollars).toBe(7_000);

    // When unfloored taxable income before capital loss was -$1,000 -> Line 1 = -$4,000 -> Line 3 = $0 -> Line 4 = $0
    const zeroTiAbsorption = computeScheduleDTier1(input, getRuleset(2026), undefined, {
      unflooredTaxableIncomeDollars: wholeDollars(-4_000),
    });
    expect(zeroTiAbsorption.form1040Line7aCapitalGainOrLossDollars).toBe(-3_000);
    expect(zeroTiAbsorption.shortTermCarryoverOutDollars).toBe(3_000);
    expect(zeroTiAbsorption.longTermCarryoverOutDollars).toBe(7_000);

    // Partial absorption: unfloored TI = -$1,000 -> Line 3 = -1,000 + 3,000 = $2,000 absorbed
    const partialAbsorption = computeScheduleDTier1(input, getRuleset(2026), undefined, {
      unflooredTaxableIncomeDollars: wholeDollars(-1_000),
    });
    expect(partialAbsorption.shortTermCarryoverOutDollars).toBe(1_000);
    expect(partialAbsorption.longTermCarryoverOutDollars).toBe(7_000);
  });

  it('nets net short-term loss and prior LT loss carryover against 28% collectibles then 25% § 1250 gain', () => {
    const input = makeBaseInput({
      income: {
        w2: [],
        dividends1099: [
          {
            payer_ref: payerRef('fund_1'),
            box1aOrdinaryDividendsCents: cents(1_000_000),
            box2aTotalCapitalGainDistributionsCents: cents(1_000_000),
            box2bUnrecapturedSec1250GainCents: cents(500_000),
            box2dCollectibles28PctGainCents: cents(200_000),
          },
        ],
        capitalAssets: {
          priorLongTermLossCarryoverCents: cents(300_000), // $3,000 LT carryover
          lots: [
            {
              lot_ref: lotRef('st_loss'),
              boxCategory: 'A',
              term: 'SHORT_TERM',
              dateAcquired: '2026-01-10',
              dateSold: '2026-05-10',
              proceedsCents: cents(400_000),
              costBasisCents: cents(600_000), // -$2,000 ST loss
            },
            {
              lot_ref: lotRef('lt_1250'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'real_estate',
              dateAcquired: '2020-01-10',
              dateSold: '2026-09-10',
              proceedsCents: cents(3_000_000),
              costBasisCents: cents(1_000_000), // +$20,000 LT gain
              unrecapturedSec1250GainCents: cents(1_000_000), // +$10,000 § 1250
            },
          ],
        },
      },
    });

    // ST = -$2,000; LT = $20,000 + $10,000 (div 2a) - $3,000 (LT carryover) = $27,000; Combined = $25,000
    // Loss offset pool against special rates = $2,000 ST loss + $3,000 LT carryover = $5,000
    // Raw 28% = $2,000 -> after $5,000 pool = $0 (remaining pool = $3,000)
    // Raw 25% = $5,000 (div) + $10,000 (lot) = $15,000 -> after $3,000 remaining pool = $12,000
    const schD = computeScheduleDTier1(input);
    expect(schD.netShortTermGainOrLossDollars).toBe(-2_000);
    expect(schD.line13CapitalGainDistributionsDollars).toBe(10_000);
    expect(schD.netLongTermGainOrLossDollars).toBe(27_000);
    expect(schD.combinedNetGainOrLossDollars).toBe(25_000);
    expect(schD.collectibles28PctGainDollars).toBe(0);
    expect(schD.unrecapturedSec1250GainDollars).toBe(12_000);
    expect(schD.requiresScheduleDTaxWorksheet).toBe(true);
  });
});
