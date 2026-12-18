import { describe, expect, it } from 'vitest';
import {
  bizRef,
  cents,
  employerRef,
  getRuleset,
  multiplyCentsByRateBps,
  rateBps,
  TaxIRReturnInputSchema,
  w2Ref,
  type AuditTraceEntry,
} from '@taxir/core';
import { computeScheduleCTier1 } from '../src/forms/sch-c.js';
import { computeScheduleSETier1 } from '../src/forms/sch-se.js';

function makeBaseInput(overrides: Record<string, unknown>) {
  return TaxIRReturnInputSchema.parse({
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    ...overrides,
  });
}

describe('Tier 1 Schedule C & Schedule SE', () => {
  it('computes Schedule C gross income, expenses, simplified home office cap, and loss guard', () => {
    const ruleset = getRuleset(2026);
    const input = makeBaseInput({
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_b'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(2_000_00),
            returnsAndAllowancesCents: cents(100_00),
            costOfGoodsSoldCents: cents(400_00),
            otherIncomeCents: cents(100_00),
            advertisingExpensesCents: cents(500_00),
            simplifiedHomeOfficeSqFt: 300, // max $1,500, capped at tentative profit $1,100
          },
          {
            biz_ref: bizRef('biz_a'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541611',
            grossReceiptsCents: cents(1_000_00),
            officeExpensesCents: cents(1_500_00), // tentative loss -$500
            simplifiedHomeOfficeSqFt: 200, // must remain $0 under Rev. Proc. 2013-13
          },
        ],
      },
    });

    const trace: AuditTraceEntry[] = [];
    const schC = computeScheduleCTier1(input, ruleset, (e) => trace.push(e));

    expect(schC.isAttached).toBe(true);
    // Sorted deterministically by biz_ref: biz_a before biz_b
    expect(schC.businesses.map((b) => b.biz_ref)).toEqual([bizRef('biz_a'), bizRef('biz_b')]);
    expect(schC.businesses[0]!.simplifiedHomeOfficeDeductionDollars).toBe(0);
    expect(schC.businesses[0]!.netProfitOrLossDollars).toBe(-500);
    expect(schC.businesses[1]!.grossIncomeDollars).toBe(1_600);
    expect(schC.businesses[1]!.totalExpensesExcludingHomeOfficeDollars).toBe(500);
    expect(schC.businesses[1]!.simplifiedHomeOfficeDeductionDollars).toBe(1_100);
    expect(schC.businesses[1]!.netProfitOrLossDollars).toBe(0);
    expect(schC.totalNetProfitOrLossDollars).toBe(-500);
    expect(trace.length).toBeGreaterThan(0);
  });

  it('enforces the $400 net SE earnings filing threshold and statutory employee exclusion', () => {
    const ruleset = getRuleset(2026);

    // $433 Schedule C -> 0.9235 * 433 = $399.8755 -> $400 (triggers SE)
    const atThreshold = makeBaseInput({
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541990',
            grossReceiptsCents: cents(43_300),
          },
        ],
      },
    });
    const schCAt = computeScheduleCTier1(atThreshold, ruleset);
    const seAt = computeScheduleSETier1(atThreshold, ruleset, schCAt);
    expect(seAt.isAttached).toBe(true);
    expect(seAt.netSelfEmploymentEarningsDollars).toBe(400);
    expect(seAt.totalSelfEmploymentTaxDollars).toBe(62); // 50 + 12

    // $432 Schedule C -> 0.9235 * 432 = $398.952 -> $399 (< $400, no SE)
    const belowThreshold = makeBaseInput({
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541990',
            grossReceiptsCents: cents(43_200),
          },
        ],
      },
    });
    const schCBelow = computeScheduleCTier1(belowThreshold, ruleset);
    const seBelow = computeScheduleSETier1(belowThreshold, ruleset, schCBelow);
    expect(seBelow.isAttached).toBe(false);
    expect(seBelow.totalSelfEmploymentTaxDollars).toBe(0);

    // Statutory employee Schedule C does NOT trigger Schedule SE
    const statutoryInput = makeBaseInput({
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_stat'),
            principalBusinessActivityCd: '524210',
            statutoryEmployeeInd: true,
            grossReceiptsCents: cents(8_000_000),
          },
        ],
      },
    });
    const schCStat = computeScheduleCTier1(statutoryInput, ruleset);
    const seStat = computeScheduleSETier1(statutoryInput, ruleset, schCStat);
    expect(seStat.isAttached).toBe(false);
    expect(seStat.totalSelfEmploymentTaxDollars).toBe(0);
  });

  it('coordinates per-owner OASDI cap with W-2 Box 3+7 and honors Totalization / 4361 / 4029 exemptions', () => {
    const ruleset2026 = getRuleset(2026);
    const ruleset2025 = getRuleset(2025);

    const mfjInput = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_tp'),
            employer_ref: employerRef('emp_1'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(19_000_000),
            box3SsWagesCents: cents(18_000_000),
            box4SsTaxWithheldCents: multiplyCentsByRateBps(cents(18_000_000), rateBps(620)),
            box7SsTipsCents: cents(450_000), // $184,500 total SS wages+tips -> $0 room for TAXPAYER
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_tp'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(4_000_000),
          },
          {
            biz_ref: bizRef('biz_sp'),
            owner: 'SPOUSE',
            principalBusinessActivityCd: '541611',
            grossReceiptsCents: cents(4_000_000),
          },
        ],
      },
    });

    const schCMfj = computeScheduleCTier1(mfjInput, ruleset2026);
    const seMfj = computeScheduleSETier1(mfjInput, ruleset2026, schCMfj);
    expect(seMfj.isAttached).toBe(true);
    // Taxpayer has $0 OASDI room; Spouse has full $184,500 OASDI room -> $36,940 taxable SS SE
    expect(seMfj.taxableSocialSecuritySelfEmploymentDollars).toBe(36_940);
    expect(seMfj.netSelfEmploymentEarningsDollars).toBe(73_880);

    // Totalization / Form 4361 / Form 4029 exemptions suppress Schedule SE tax
    for (const flag of ['exemptTotalizationInd', 'exemptForm4361Ind', 'exemptForm4029Ind'] as const) {
      const exemptInput = makeBaseInput({
        income: {
          scheduleC: [
            {
              biz_ref: bizRef('biz_1'),
              principalBusinessActivityCd: '813110',
              grossReceiptsCents: cents(5_000_000),
            },
          ],
        },
        selfEmployment: { [flag]: true },
      });
      const schCExempt = computeScheduleCTier1(exemptInput, ruleset2026);
      const seExempt = computeScheduleSETier1(exemptInput, ruleset2026, schCExempt);
      expect(seExempt.isAttached).toBe(false);
      expect(seExempt.totalSelfEmploymentTaxDollars).toBe(0);
      expect(seExempt.halfSeDeductionDollars).toBe(0);
    }

    // Explicit SEP cap check in TY 2025 ($70,000) vs TY 2026 ($72,000)
    const highSepInput = makeBaseInput({
      taxYear: 2025,
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_high'),
            principalBusinessActivityCd: '541611',
            grossReceiptsCents: cents(50_000_000), // $500,000
          },
        ],
      },
      adjustments: {
        sepContributionRateBps: rateBps(2_500),
      },
    });
    const schCHigh2025 = computeScheduleCTier1(highSepInput, ruleset2025);
    const seHigh2025 = computeScheduleSETier1(highSepInput, ruleset2025, schCHigh2025);
    expect(seHigh2025.sepContributionDeductionDollars).toBe(70_000);
  });
});
