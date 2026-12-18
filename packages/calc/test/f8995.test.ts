import { describe, expect, it } from 'vitest';
import {
  bizRef,
  cents,
  getRuleset,
  payerRef,
  TaxIRReturnInputSchema,
  wholeDollars,
} from '@taxir/core';
import { computeScheduleCTier1 } from '../src/forms/sch-c.js';
import { computeScheduleSETier1 } from '../src/forms/sch-se.js';
import { computeForm8995Tier1 } from '../src/forms/f8995.js';

describe('Tier 1 Form 8995 / Form 8995-A QBI', () => {
  it('transitions from Form 8995 to Form 8995-A strictly above TY 2026 thresholds ($201,750 / $201,775 / $403,500)', () => {
    const ruleset = getRuleset(2026);
    const makeSingleInput = (isSstbInd: boolean) =>
      TaxIRReturnInputSchema.parse({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          scheduleC: [
            {
              biz_ref: bizRef('biz_1'),
              principalBusinessActivityCd: '541110',
              isSstbInd,
              grossReceiptsCents: cents(10_000_000),
            },
          ],
        },
      });

    const inputSstb = makeSingleInput(true);
    const schC = computeScheduleCTier1(inputSstb, ruleset);
    const se = computeScheduleSETier1(inputSstb, ruleset, schC);

    const atThresh = computeForm8995Tier1(
      inputSstb,
      ruleset,
      schC,
      se,
      wholeDollars(201_750),
      wholeDollars(0)
    );
    expect(atThresh.formUsed).toBe('F8995');
    expect(atThresh.qbiDeductionDollars).toBe(18_587); // 20% of 92,935

    const overRange = computeForm8995Tier1(
      inputSstb,
      ruleset,
      schC,
      se,
      wholeDollars(276_750), // 201,750 + 75,000 -> SSTB 100% phased out
      wholeDollars(0)
    );
    expect(overRange.formUsed).toBe('F8995A');
    expect(overRange.qbiDeductionDollars).toBe(0);
  });

  it('caps QBI deduction at 20% of (taxableIncomeBeforeQbi - netCapitalGain) and tracks prior-year loss carryforward', () => {
    const ruleset = getRuleset(2026);
    const input = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541511',
            materialParticipationInd: false,
            grossReceiptsCents: cents(5_000_000), // $50,000 profit
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('reit_1'),
            box1aOrdinaryDividendsCents: cents(500_000),
            box5Sec199ADividendsCents: cents(500_000), // $5,000 REIT 199A dividends
          },
        ],
      },
      selfEmployment: {
        priorYearQbiLossCarryforwardCents: cents(6_000_000), // $60,000 prior loss > $46,467 QBI
      },
    });

    const schC = computeScheduleCTier1(input, ruleset);
    const se = computeScheduleSETier1(input, ruleset, schC);
    const qbi = computeForm8995Tier1(
      input,
      ruleset,
      schC,
      se,
      wholeDollars(40_000),
      wholeDollars(30_000) // net non-cap-gain taxable = $10,000 -> cap = $2,000
    );

    expect(qbi.formUsed).toBe('F8995');
    expect(qbi.totalQualifiedBusinessIncomeDollars).toBe(46_467);
    expect(qbi.priorYearQbiLossCarryforwardAppliedDollars).toBe(46_467);
    expect(qbi.nextYearQbiLossCarryforwardDollars).toBe(13_533);
    // REIT $5,000 * 20% = $1,000 <= $2,000 taxable cap
    expect(qbi.tentativeQbiDeductionDollars).toBe(1_000);
    expect(qbi.taxableIncomeLimitationDollars).toBe(2_000);
    expect(qbi.qbiDeductionDollars).toBe(1_000);
  });

  it('does NOT apply OBBBA $400 active minimum when active QBI < $1,000 or materialParticipationInd is false', () => {
    const ruleset = getRuleset(2026);
    const passiveInput = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_passive'),
            principalBusinessActivityCd: '541990',
            materialParticipationInd: false,
            grossReceiptsCents: cents(150_000), // $1,500
          },
        ],
      },
    });

    const schCPassive = computeScheduleCTier1(passiveInput, ruleset);
    const sePassive = computeScheduleSETier1(passiveInput, ruleset, schCPassive);
    const qbiPassive = computeForm8995Tier1(
      passiveInput,
      ruleset,
      schCPassive,
      sePassive,
      wholeDollars(10_000),
      wholeDollars(0)
    );
    expect(qbiPassive.activeMinimumApplied).toBe(false);
    expect(qbiPassive.qbiDeductionDollars).toBe(279);
  });
});
