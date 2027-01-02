import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  Form4562DepreciationSchema,
  SUPPORTED_TAX_YEARS,
  ScheduleERentalPropertySchema,
  TaxIRReturnInputSchema,
  bizRef,
  cents,
  depAssetRef,
  employerRef,
  f1099rRef,
  getRuleset,
  payerRef,
  rateBps,
  rentalRef,
  w2Ref,
  wholeDollars,
  type AuditTraceEntry,
} from '@taxir/core';
import { calculateReturn } from '../src/forms/f1040.js';
import { computeForm8582Tier2 } from '../src/forms/f8582.js';
import {
  SCHEDULE_E_DIRECT_PROPERTY_LIMIT,
  computeScheduleETier2,
  evaluateScheduleERentalStandalone,
} from '../src/forms/sch-e.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function makeBaseInput(overrides: Record<string, unknown>, taxYear: 2025 | 2026 = 2026) {
  return TaxIRReturnInputSchema.parse({
    taxYear,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      ...((overrides.header as Record<string, unknown> | undefined) ?? {}),
    },
    ...overrides,
  });
}

describe('Tier 2 Schedule E Part I & Form 8582 Passive Activity Loss Limitations', () => {
  it('computes per-property Schedule E Part I across all 15 expense lines, sorts deterministically, and tracks overflow > 3', () => {
    const ruleset = getRuleset(2026);
    const input = makeBaseInput({
      income: {
        scheduleERentals: [
          {
            rental_ref: rentalRef('prop_d'),
            owner: 'SPOUSE',
            propertyType: 'MULTI_FAMILY',
            rentsReceivedCents: cents(3_000_000), // $30,000
            repairsCents: cents(400_000),
            priorYearContinuingDepreciationCents: cents(600_000),
          },
          {
            rental_ref: rentalRef('prop_b'),
            propertyType: 'SINGLE_FAMILY',
            rentsReceivedCents: cents(1_800_000), // $18,000
            taxesCents: cents(500_000),
            mortgageInterestPaidBanksCents: cents(1_500_000),
            priorYearUnallowedLossCents: cents(250_000), // $2,500
          },
          {
            rental_ref: rentalRef('prop_a'),
            propertyType: 'SINGLE_FAMILY',
            rentsReceivedCents: cents(2_400_000), // $24,000
            advertisingCents: cents(10_000),
            autoAndTravelCents: cents(20_000),
            cleaningAndMaintenanceCents: cents(30_000),
            commissionsCents: cents(40_000),
            insuranceCents: cents(50_000),
            legalAndProfessionalCents: cents(60_000),
            managementFeesCents: cents(70_000),
            mortgageInterestPaidBanksCents: cents(200_000),
            otherInterestCents: cents(15_000),
            repairsCents: cents(45_000),
            suppliesCents: cents(25_000),
            taxesCents: cents(150_000),
            utilitiesCents: cents(85_000),
            priorYearContinuingDepreciationCents: cents(350_000),
            otherExpensesCents: cents(50_000), // total expenses = $12,000
          },
          {
            rental_ref: rentalRef('prop_c'),
            propertyType: 'COMMERCIAL',
            activeParticipationInd: false,
            rentsReceivedCents: cents(5_000_000), // $50,000
            managementFeesCents: cents(500_000),
            taxesCents: cents(1_000_000),
            priorYearContinuingDepreciationCents: cents(1_500_000),
          },
        ],
      },
    });

    const trace: AuditTraceEntry[] = [];
    const schE = computeScheduleETier2(input, ruleset, (e) => trace.push(e));

    expect(SCHEDULE_E_DIRECT_PROPERTY_LIMIT).toBe(3);
    expect(schE.isAttached).toBe(true);
    expect(schE.propertyCount).toBe(4);
    expect(schE.directSlotPropertyCount).toBe(3);
    expect(schE.overflowPropertyCount).toBe(1);
    expect(schE.requiresOverflowStatementPdf).toBe(true);
    expect(schE.qualifiesAsRealEstatePro).toBe(false);
    expect(schE.activelyParticipatesInRental).toBe(true);

    // Sorted deterministically by rental_ref
    expect(schE.properties.map((p) => p.rental_ref)).toEqual([
      rentalRef('prop_a'),
      rentalRef('prop_b'),
      rentalRef('prop_c'),
      rentalRef('prop_d'),
    ]);

    expect(schE.properties[0]!.rentsReceivedDollars).toBe(24_000);
    expect(schE.properties[0]!.totalExpensesIncludingDepreciationDollars).toBe(12_000);
    expect(schE.properties[0]!.netIncomeOrLossBeforePalDollars).toBe(12_000);

    expect(schE.properties[1]!.netIncomeOrLossBeforePalDollars).toBe(-2_000);
    expect(schE.properties[1]!.priorYearUnallowedLossDollars).toBe(2_500);

    expect(schE.properties[2]!.netIncomeOrLossBeforePalDollars).toBe(20_000);
    expect(schE.properties[3]!.netIncomeOrLossBeforePalDollars).toBe(20_000);

    // Total = 12,000 - 2,000 + 20,000 + 20,000 = 50,000
    expect(schE.totalRentalNetBeforePalDollars).toBe(50_000);
    expect(schE.schedule1Line5CandidateDollars).toBe(50_000);
    expect(trace.length).toBeGreaterThan(0);

    // Strict order invariance under permutation
    const reversed = makeBaseInput({
      income: {
        scheduleERentals: [...input.income.scheduleERentals].reverse(),
      },
    });
    expect(computeScheduleETier2(reversed, ruleset).summary).toEqual(schE.summary);
  });

  it('enforces IRC § 280A vacation-home personal-use limit and < 15 rental day de minimis exclusion', () => {
    const ruleset = getRuleset(2026);

    // 1. Exactly at boundary: 189 fair rental days -> trunc(18.9) = 18 personal days -> NOT limited
    const atBoundary = makeBaseInput({
      income: {
        scheduleERentals: [
          {
            rental_ref: rentalRef('vac_boundary'),
            propertyType: 'VACATION_SHORT_TERM',
            fairRentalDays: 189,
            personalUseDays: 18,
            rentsReceivedCents: cents(1_000_000), // $10,000
            repairsCents: cents(1_500_000), // $15,000
          },
        ],
      },
    });
    const resBoundary = computeScheduleETier2(atBoundary, ruleset);
    expect(resBoundary.propertyDetails[0]!.sec280APersonalUseThresholdDays).toBe(18);
    expect(resBoundary.propertyDetails[0]!.isPersonalUseResidence).toBe(false);
    expect(resBoundary.propertyDetails[0]!.sec280ALossLimited).toBe(false);
    expect(resBoundary.properties[0]!.netIncomeOrLossBeforePalDollars).toBe(-5_000);
    expect(resBoundary.totalSec280ADisallowedExpenseCarryforwardDollars).toBe(0);

    // 2. Strictly over boundary: 189 fair rental days, 19 personal days -> expenses capped at $10,000, $5,000 carried forward
    const overBoundary = makeBaseInput({
      income: {
        scheduleERentals: [
          {
            rental_ref: rentalRef('vac_over'),
            propertyType: 'VACATION_SHORT_TERM',
            fairRentalDays: 189,
            personalUseDays: 19,
            rentsReceivedCents: cents(1_000_000), // $10,000
            taxesCents: cents(400_000),
            repairsCents: cents(1_100_000), // $15,000 total
          },
        ],
      },
    });
    const resOver = computeScheduleETier2(overBoundary, ruleset);
    expect(resOver.propertyDetails[0]!.isPersonalUseResidence).toBe(true);
    expect(resOver.propertyDetails[0]!.sec280ALossLimited).toBe(true);
    expect(resOver.properties[0]!.rentsReceivedDollars).toBe(10_000);
    expect(resOver.properties[0]!.totalExpensesIncludingDepreciationDollars).toBe(10_000);
    expect(resOver.properties[0]!.netIncomeOrLossBeforePalDollars).toBe(0);
    expect(resOver.propertyDetails[0]!.sec280ADisallowedExpenseCarryforwardDollars).toBe(5_000);
    expect(resOver.totalRentalNetBeforePalDollars).toBe(0);

    // 3. Over personal-use threshold but profitable (rents > expenses) -> profit remains taxable
    const profitablePersonal = makeBaseInput({
      income: {
        scheduleERentals: [
          {
            rental_ref: rentalRef('vac_profit'),
            propertyType: 'VACATION_SHORT_TERM',
            fairRentalDays: 100,
            personalUseDays: 20, // > max(14, 10) = 14
            rentsReceivedCents: cents(1_200_000),
            repairsCents: cents(700_000),
          },
        ],
      },
    });
    const resProfit = computeScheduleETier2(profitablePersonal, ruleset);
    expect(resProfit.propertyDetails[0]!.isPersonalUseResidence).toBe(true);
    expect(resProfit.propertyDetails[0]!.sec280ALossLimited).toBe(false);
    expect(resProfit.properties[0]!.netIncomeOrLossBeforePalDollars).toBe(5_000);

    // 4. IRC § 280A(g) < 15 rental days de minimis exclusion when used as residence (personalUseDays > 14)
    const deMinimis15 = makeBaseInput({
      income: {
        scheduleERentals: [
          {
            rental_ref: rentalRef('vac_10days'),
            propertyType: 'VACATION_SHORT_TERM',
            fairRentalDays: 10,
            personalUseDays: 20,
            rentsReceivedCents: cents(800_000), // $8,000 tax-free under § 280A(g)
            cleaningAndMaintenanceCents: cents(150_000),
          },
        ],
      },
    });
    const resDeMinimis = computeScheduleETier2(deMinimis15, ruleset);
    expect(resDeMinimis.isAttached).toBe(false);
    expect(resDeMinimis.propertyDetails[0]!.isDeMinimis15DayExcluded).toBe(true);
    expect(resDeMinimis.properties[0]!.rentsReceivedDollars).toBe(0);
    expect(resDeMinimis.properties[0]!.totalExpensesIncludingDepreciationDollars).toBe(0);
    expect(resDeMinimis.properties[0]!.netIncomeOrLossBeforePalDollars).toBe(0);
    expect(resDeMinimis.totalRentalNetBeforePalDollars).toBe(0);
    expect(resDeMinimis.totalSec280ADisallowedExpenseCarryforwardDollars).toBe(0);

    // 5. < 15 rental days with 0 personal-use days is NOT a personal residence -> fully reportable
    const shortNewRental = makeBaseInput({
      income: {
        scheduleERentals: [
          {
            rental_ref: rentalRef('new_dec_rental'),
            propertyType: 'SINGLE_FAMILY',
            fairRentalDays: 10,
            personalUseDays: 0,
            rentsReceivedCents: cents(200_000),
            repairsCents: cents(350_000),
          },
        ],
      },
    });
    const resShortNew = computeScheduleETier2(shortNewRental, ruleset);
    expect(resShortNew.isAttached).toBe(true);
    expect(resShortNew.propertyDetails[0]!.isDeMinimis15DayExcluded).toBe(false);
    expect(resShortNew.properties[0]!.netIncomeOrLossBeforePalDollars).toBe(-1_500);
  });

  it('enforces Form 8582 $25,000 allowance, $100k-$150k MAGI phaseout without subtracting passive loss, and exact cents math', () => {
    const ruleset = getRuleset(2026);

    // MAGI = $125,000 W-2 (do NOT subtract -$25,000 rental loss -> MAGI remains $125,000)
    const phaseoutReturn = makeBaseInput({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(12_500_000), // $125,000
          },
        ],
        scheduleERentals: [
          {
            rental_ref: rentalRef('rental_1'),
            activeParticipationInd: true,
            rentsReceivedCents: cents(1_500_000), // $15,000
            mortgageInterestPaidBanksCents: cents(2_500_000),
            taxesCents: cents(500_000),
            priorYearContinuingDepreciationCents: cents(1_000_000), // $40,000 expenses -> -$25,000 loss
          },
        ],
      },
    });

    const schE = computeScheduleETier2(phaseoutReturn, ruleset);
    const f8582 = computeForm8582Tier2(phaseoutReturn, ruleset, schE);

    expect(f8582.isAttached).toBe(true);
    expect(f8582.totalRentalNetBeforePalDollars).toBe(-25_000);
    expect(f8582.modifiedAgiForPalDollars).toBe(125_000);
    // ($125,000 - $100,000) * 50% = $12,500 reduction -> $12,500 max allowance
    expect(f8582.specialAllowanceMaxDollars).toBe(12_500);
    expect(f8582.specialAllowanceAllowedDollars).toBe(12_500);
    expect(f8582.allowablePassiveLossDollars).toBe(12_500);
    expect(f8582.suspendedPassiveLossCarryforwardOutDollars).toBe(12_500);
    expect(f8582.netScheduleEToSchedule1Line5Dollars).toBe(-12_500);

    // Exact cents phaseout test: $100,001.20 MAGI -> $1.20 excess -> $0.60 reduction -> $24,999.40 -> $24,999
    const exactCentsLow = computeForm8582Tier2(phaseoutReturn, ruleset, schE, {
      modifiedAgiForPalCents: cents(10_000_120),
    });
    expect(exactCentsLow.phaseoutReductionCents).toBe(60);
    expect(exactCentsLow.specialAllowanceMaxCents).toBe(2_499_940);
    expect(exactCentsLow.specialAllowanceMaxDollars).toBe(24_999);

    // At $100,001.00 MAGI -> $1.00 excess -> $0.50 reduction -> $24,999.50 -> IRS HALF_UP = $25,000
    const exactCentsHalf = computeForm8582Tier2(phaseoutReturn, ruleset, schE, {
      modifiedAgiForPalCents: cents(10_000_100),
    });
    expect(exactCentsHalf.phaseoutReductionCents).toBe(50);
    expect(exactCentsHalf.specialAllowanceMaxDollars).toBe(25_000);

    // At $150,000 MAGI -> $0 allowance, full $25,000 suspended
    const atPhaseoutEnd = computeForm8582Tier2(phaseoutReturn, ruleset, schE, {
      modifiedAgiForPalDollars: wholeDollars(150_000),
    });
    expect(atPhaseoutEnd.specialAllowanceMaxDollars).toBe(0);
    expect(atPhaseoutEnd.specialAllowanceAllowedDollars).toBe(0);
    expect(atPhaseoutEnd.suspendedPassiveLossCarryforwardOutDollars).toBe(25_000);
    expect(atPhaseoutEnd.netScheduleEToSchedule1Line5Dollars).toBe(0);

    // Below $100,000 MAGI -> full $25,000 allowance
    const belowStart = computeForm8582Tier2(phaseoutReturn, ruleset, schE, {
      modifiedAgiForPalDollars: wholeDollars(85_000),
    });
    expect(belowStart.specialAllowanceMaxDollars).toBe(25_000);
    expect(belowStart.specialAllowanceAllowedDollars).toBe(25_000);
    expect(belowStart.suspendedPassiveLossCarryforwardOutDollars).toBe(0);
    expect(belowStart.netScheduleEToSchedule1Line5Dollars).toBe(-25_000);

    // Non-active participation -> $0 special allowance even below $100k MAGI
    const nonActive = makeBaseInput({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(5_000_000),
          },
        ],
        scheduleERentals: [
          {
            rental_ref: rentalRef('lp_rental'),
            activeParticipationInd: false,
            rentsReceivedCents: cents(1_000_000),
            repairsCents: cents(2_000_000), // -$10,000
          },
        ],
      },
    });
    const resNonActive = computeForm8582Tier2(nonActive, ruleset);
    expect(resNonActive.specialAllowanceMaxDollars).toBe(0);
    expect(resNonActive.specialAllowanceAllowedDollars).toBe(0);
    expect(resNonActive.suspendedPassiveLossCarryforwardOutDollars).toBe(10_000);
    expect(resNonActive.netScheduleEToSchedule1Line5Dollars).toBe(0);
  });

  it('handles MFS lived-apart ($12,500 / $50k-$75k) vs MFS lived-together ($0 allowance)', () => {
    const ruleset = getRuleset(2026);

    const makeMfsInput = (mfsLivedApartAllYearInd: boolean, wageDollars: number) =>
      makeBaseInput({
        header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(wageDollars * 100),
            },
          ],
          scheduleERentals: [
            {
              rental_ref: rentalRef('rental_mfs'),
              activeParticipationInd: true,
              rentsReceivedCents: cents(1_000_000),
              mortgageInterestPaidBanksCents: cents(2_500_000), // -$15,000 loss
            },
          ],
        },
        passiveActivity: {
          mfsLivedApartAllYearInd,
        },
      });

    // MFS lived together -> strictly $0 allowance even at $30,000 MAGI
    const mfsTogether = computeForm8582Tier2(makeMfsInput(false, 30_000), ruleset);
    expect(mfsTogether.statutorySpecialAllowanceCapDollars).toBe(0);
    expect(mfsTogether.specialAllowanceMaxDollars).toBe(0);
    expect(mfsTogether.specialAllowanceAllowedDollars).toBe(0);
    expect(mfsTogether.allowablePassiveLossDollars).toBe(0);
    expect(mfsTogether.suspendedPassiveLossCarryforwardOutDollars).toBe(15_000);
    expect(mfsTogether.netScheduleEToSchedule1Line5Dollars).toBe(0);

    // MFS lived apart at $45,000 MAGI -> full $12,500 allowance, $2,500 suspended
    const mfsApartLow = computeForm8582Tier2(makeMfsInput(true, 45_000), ruleset);
    expect(mfsApartLow.statutorySpecialAllowanceCapDollars).toBe(12_500);
    expect(mfsApartLow.specialAllowanceMaxDollars).toBe(12_500);
    expect(mfsApartLow.specialAllowanceAllowedDollars).toBe(12_500);
    expect(mfsApartLow.suspendedPassiveLossCarryforwardOutDollars).toBe(2_500);
    expect(mfsApartLow.netScheduleEToSchedule1Line5Dollars).toBe(-12_500);

    // MFS lived apart at $60,000 MAGI -> ($60k - $50k) * 50% = $5,000 reduction -> $7,500 allowance
    const mfsApartMid = computeForm8582Tier2(makeMfsInput(true, 60_000), ruleset);
    expect(mfsApartMid.specialAllowanceMaxDollars).toBe(7_500);
    expect(mfsApartMid.specialAllowanceAllowedDollars).toBe(7_500);
    expect(mfsApartMid.suspendedPassiveLossCarryforwardOutDollars).toBe(7_500);
    expect(mfsApartMid.netScheduleEToSchedule1Line5Dollars).toBe(-7_500);

    // MFS lived apart at $75,000 MAGI -> $0 allowance
    const mfsApartEnd = computeForm8582Tier2(makeMfsInput(true, 75_000), ruleset);
    expect(mfsApartEnd.specialAllowanceMaxDollars).toBe(0);
    expect(mfsApartEnd.suspendedPassiveLossCarryforwardOutDollars).toBe(15_000);
  });

  it('absorbs prior-year PAL carryforward against net rental income and special allowance', () => {
    const ruleset = getRuleset(2026);

    // Case A: +$14,000 current net rental income absorbs $9,000 prior-year PAL -> +$5,000 Schedule 1 Line 5
    const absorbedProfit = makeBaseInput({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(20_000_000), // $200,000 MAGI
          },
        ],
        scheduleERentals: [
          {
            rental_ref: rentalRef('rental_profit'),
            rentsReceivedCents: cents(2_400_000), // $24,000
            taxesCents: cents(1_000_000), // $10,000 -> +$14,000 net
          },
        ],
      },
      passiveActivity: {
        priorYearUnallowedPassiveLossCents: cents(900_000), // $9,000
      },
    });
    const resAbsorbed = computeForm8582Tier2(absorbedProfit, ruleset);
    expect(resAbsorbed.isAttached).toBe(true);
    expect(resAbsorbed.totalRentalNetBeforePalDollars).toBe(14_000);
    expect(resAbsorbed.priorYearUnallowedPassiveLossAppliedDollars).toBe(9_000);
    expect(resAbsorbed.allowablePassiveLossDollars).toBe(9_000);
    expect(resAbsorbed.suspendedPassiveLossCarryforwardOutDollars).toBe(0);
    expect(resAbsorbed.netScheduleEToSchedule1Line5Dollars).toBe(5_000);

    // Case B: +$5,000 current net income, $20,000 prior PAL, MAGI $200,000 -> $5k absorbed, $15k suspended
    const partialAbsorbed = makeBaseInput({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(20_000_000),
          },
        ],
        scheduleERentals: [
          {
            rental_ref: rentalRef('rental_small_profit'),
            rentsReceivedCents: cents(1_500_000),
            taxesCents: cents(1_000_000), // +$5,000
            priorYearUnallowedLossCents: cents(2_000_000), // $20,000 per-property
          },
        ],
      },
      passiveActivity: {
        priorYearUnallowedPassiveLossCents: cents(2_000_000), // matching return-level (no double count)
      },
    });
    const resPartial = computeForm8582Tier2(partialAbsorbed, ruleset);
    expect(resPartial.totalPriorYearUnallowedPassiveLossDollars).toBe(20_000);
    expect(resPartial.priorYearUnallowedPassiveLossAppliedDollars).toBe(5_000);
    expect(resPartial.allowablePassiveLossDollars).toBe(5_000);
    expect(resPartial.suspendedPassiveLossCarryforwardOutDollars).toBe(15_000);
    expect(resPartial.netScheduleEToSchedule1Line5Dollars).toBe(0);

    // Case C: +$5,000 current net income, $20,000 prior PAL, MAGI $80,000 -> $5k absorbed + $15k special allowance!
    const priorWithAllowance = makeBaseInput({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(8_000_000),
          },
        ],
        scheduleERentals: [
          {
            rental_ref: rentalRef('rental_prior_allowance'),
            activeParticipationInd: true,
            rentsReceivedCents: cents(1_500_000),
            taxesCents: cents(1_000_000), // +$5,000
          },
        ],
      },
      passiveActivity: {
        priorYearUnallowedPassiveLossCents: cents(2_000_000),
      },
    });
    const resPriorAllowance = computeForm8582Tier2(priorWithAllowance, ruleset);
    expect(resPriorAllowance.specialAllowanceMaxDollars).toBe(25_000);
    expect(resPriorAllowance.specialAllowanceAllowedDollars).toBe(15_000);
    expect(resPriorAllowance.allowablePassiveLossDollars).toBe(20_000);
    expect(resPriorAllowance.priorYearUnallowedPassiveLossAppliedDollars).toBe(20_000);
    expect(resPriorAllowance.suspendedPassiveLossCarryforwardOutDollars).toBe(0);
    expect(resPriorAllowance.netScheduleEToSchedule1Line5Dollars).toBe(-15_000);
  });

  it('handles Real Estate Professional non-passive losses and IRC § 469(i)(3)(F)(iv) MAGI exclusion across TY 2025 & TY 2026', () => {
    for (const year of SUPPORTED_TAX_YEARS) {
      const ruleset = getRuleset(year);

      // Pure RE Pro with high W-2 MAGI ($250k) and -$40k rental loss -> fully deductible non-passive
      const reProOnly = makeBaseInput(
        {
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(25_000_000),
              },
            ],
            scheduleERentals: [
              {
                rental_ref: rentalRef('repro_1'),
                realEstateProfessionalInd: true,
                rentsReceivedCents: cents(2_000_000), // $20,000
                mortgageInterestPaidBanksCents: cents(3_500_000),
                priorYearContinuingDepreciationCents: cents(2_500_000), // $60,000 -> -$40,000
              },
            ],
          },
        },
        year
      );

      const schERePro = computeScheduleETier2(reProOnly, ruleset);
      const f8582RePro = computeForm8582Tier2(reProOnly, ruleset, schERePro);

      expect(schERePro.qualifiesAsRealEstatePro).toBe(true);
      expect(f8582RePro.isAttached).toBe(false);
      expect(f8582RePro.totalRentalNetBeforePalDollars).toBe(-40_000);
      expect(f8582RePro.suspendedPassiveLossCarryforwardOutDollars).toBe(0);
      expect(f8582RePro.netScheduleEToSchedule1Line5Dollars).toBe(-40_000);

      // Mixed RE Pro loss (-$30k) + passive rental loss (-$10k) at $120k W-2 MAGI:
      // IRC § 469(i)(3)(F)(iv) requires MAGI WITHOUT subtracting the § 469(c)(7) RE Pro loss -> MAGI = $120k!
      const mixedReProAndPassive = makeBaseInput(
        {
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(12_000_000), // $120,000
              },
            ],
            scheduleERentals: [
              {
                rental_ref: rentalRef('repro_loss'),
                realEstateProfessionalInd: true,
                rentsReceivedCents: cents(1_000_000),
                repairsCents: cents(4_000_000), // -$30,000 non-passive
              },
              {
                rental_ref: rentalRef('passive_loss'),
                realEstateProfessionalInd: false,
                activeParticipationInd: true,
                rentsReceivedCents: cents(1_000_000),
                repairsCents: cents(2_000_000), // -$10,000 passive
              },
            ],
          },
        },
        year
      );
      const resMixed = computeForm8582Tier2(mixedReProAndPassive, ruleset);
      expect(resMixed.isAttached).toBe(true);
      expect(resMixed.modifiedAgiForPalDollars).toBe(120_000);
      expect(resMixed.specialAllowanceMaxDollars).toBe(15_000);
      expect(resMixed.specialAllowanceAllowedDollars).toBe(10_000);
      expect(resMixed.suspendedPassiveLossCarryforwardOutDollars).toBe(0);
      expect(resMixed.netScheduleEToSchedule1Line5Dollars).toBe(-40_000);

      // Former-passive RE Pro income (+$12k) absorbs prior-year passive loss ($7k) under § 469(f)(1)(A)
      const formerPassive = makeBaseInput(
        {
          income: {
            scheduleERentals: [
              {
                rental_ref: rentalRef('former_passive'),
                realEstateProfessionalInd: true,
                rentsReceivedCents: cents(2_000_000),
                taxesCents: cents(800_000), // +$12,000
                priorYearUnallowedLossCents: cents(700_000), // $7,000
              },
            ],
          },
        },
        year
      );
      const resFormer = computeForm8582Tier2(formerPassive, ruleset);
      expect(resFormer.isAttached).toBe(true);
      expect(resFormer.priorYearUnallowedPassiveLossAppliedDollars).toBe(7_000);
      expect(resFormer.suspendedPassiveLossCarryforwardOutDollars).toBe(0);
      expect(resFormer.netScheduleEToSchedule1Line5Dollars).toBe(5_000);
    }
  });

  it('treats ROYALTIES as non-passive portfolio income that does not shelter passive rental losses', () => {
    const ruleset = getRuleset(2026);
    const input = makeBaseInput({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(18_000_000), // $180,000
          },
        ],
        scheduleERentals: [
          {
            rental_ref: rentalRef('royalty_1'),
            propertyType: 'ROYALTIES',
            rentsReceivedCents: cents(1_000_000), // $10,000
            otherExpensesCents: cents(200_000), // +$8,000 net royalty
          },
          {
            rental_ref: rentalRef('rental_1'),
            propertyType: 'SINGLE_FAMILY',
            rentsReceivedCents: cents(1_000_000),
            repairsCents: cents(2_200_000), // -$12,000 passive loss
          },
        ],
      },
    });

    const f8582 = computeForm8582Tier2(input, ruleset);
    expect(f8582.modifiedAgiForPalDollars).toBe(188_000);
    expect(f8582.specialAllowanceAllowedDollars).toBe(0);
    expect(f8582.suspendedPassiveLossCarryforwardOutDollars).toBe(12_000);
    expect(f8582.netScheduleEToSchedule1Line5Dollars).toBe(8_000);
  });

  it('maintains Form 8582 MAGI parity across Form 8606 conversions, reconciled Backdoor Roth, TY 2025 vs TY 2026 half-SE tax, and Form 2555 reduction', () => {
    const r25 = getRuleset(2025);
    const r26 = getRuleset(2026);

    // 1. Form 8606 taxable Roth conversion ($30k) + $90k W-2 + -$25k active rental loss -> MAGI = $120k, allowed = $15k, suspended = $10k
    const f8606OnlyInput = makeBaseInput(
      {
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(9_000_000),
            },
          ],
          scheduleERentals: [
            {
              rental_ref: rentalRef('rent_1'),
              activeParticipationInd: true,
              rentsReceivedCents: cents(1_000_000),
              repairsCents: cents(3_500_000), // -$25,000
            },
          ],
        },
        form8606: [
          {
            owner: 'TAXPAYER',
            totalRothConversionsCents: cents(3_000_000), // $30,000 taxable (0 basis)
          },
        ],
      },
      2025
    );
    const standalone8606 = computeForm8582Tier2(f8606OnlyInput, r25);
    const full8606 = calculateReturn(f8606OnlyInput);
    expect(standalone8606.modifiedAgiForPalDollars).toBe(120_000);
    expect(standalone8606.specialAllowanceAllowedDollars).toBe(15_000);
    expect(standalone8606.suspendedPassiveLossCarryforwardOutDollars).toBe(10_000);
    expect(full8606.forms.form8582).toEqual(standalone8606.summary);

    // Same conversion WITH matching custodian 1099-R Box 1 = Box 2a = $30k -> reconciled (no double-count to $150k!)
    const f8606With1099R = makeBaseInput(
      {
        ...f8606OnlyInput,
        income: {
          ...f8606OnlyInput.income,
          retirement1099R: [
            {
              f1099r_ref: f1099rRef('r_conv'),
              payer_ref: payerRef('cust_1'),
              owner: 'TAXPAYER',
              box1GrossDistributionCents: cents(3_000_000),
              box2aTaxableAmountCents: cents(3_000_000),
              taxableAmountNotDeterminedInd: true,
              box7DistributionCodeTxt: '2',
              iraSepSimpleInd: true,
            },
          ],
        },
      },
      2025
    );
    const standaloneReconciled = computeForm8582Tier2(f8606With1099R, r25);
    const fullReconciled = calculateReturn(f8606With1099R);
    expect(standaloneReconciled.modifiedAgiForPalDollars).toBe(120_000);
    expect(standaloneReconciled.specialAllowanceAllowedDollars).toBe(15_000);
    expect(fullReconciled.forms.form8582).toEqual(standaloneReconciled.summary);

    // 2. Clean Backdoor Roth ($0 taxable) with custodian Box 2a = $7,000 must NOT inflate Form 8582 MAGI
    const cleanBackdoorRental = makeBaseInput(
      {
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(10_000_000),
            },
          ],
          retirement1099R: [
            {
              f1099r_ref: f1099rRef('r_bd'),
              payer_ref: payerRef('cust_1'),
              owner: 'TAXPAYER',
              box1GrossDistributionCents: cents(700_000),
              box2aTaxableAmountCents: cents(700_000),
              taxableAmountNotDeterminedInd: true,
              box7DistributionCodeTxt: '2',
              iraSepSimpleInd: true,
            },
          ],
          scheduleERentals: [
            {
              rental_ref: rentalRef('rent_1'),
              activeParticipationInd: true,
              rentsReceivedCents: cents(1_000_000),
              repairsCents: cents(3_500_000),
            },
          ],
        },
        form8606: [
          {
            owner: 'TAXPAYER',
            nondeductibleContributionsCents: cents(700_000),
            totalRothConversionsCents: cents(700_000),
          },
        ],
      },
      2025
    );
    const bd8582 = computeForm8582Tier2(cleanBackdoorRental, r25);
    expect(bd8582.modifiedAgiForPalDollars).toBe(100_000);
    expect(bd8582.specialAllowanceAllowedDollars).toBe(25_000);
    expect(bd8582.suspendedPassiveLossCarryforwardOutDollars).toBe(0);
    expect(calculateReturn(cleanBackdoorRental).forms.form8582).toEqual(bd8582.summary);

    // 3. TY 2025 vs TY 2026 Half-SE-Tax rule ($120k Sch C profit, halfSeDeduction = $8,478, -$25k active rental loss)
    const seRental2025 = makeBaseInput(
      {
        income: {
          scheduleC: [
            {
              biz_ref: bizRef('biz_1'),
              principalBusinessActivityCd: '541511',
              grossReceiptsCents: cents(12_000_000),
            },
          ],
          scheduleERentals: [
            {
              rental_ref: rentalRef('rent_se'),
              activeParticipationInd: true,
              rentsReceivedCents: cents(1_000_000),
              repairsCents: cents(3_500_000),
            },
          ],
        },
      },
      2025
    );
    const se8582_2025 = computeForm8582Tier2(seRental2025, r25);
    expect(se8582_2025.modifiedAgiForPalDollars).toBe(120_000); // half-SE tax excluded in TY 2025
    expect(se8582_2025.specialAllowanceAllowedDollars).toBe(15_000);
    expect(se8582_2025.suspendedPassiveLossCarryforwardOutDollars).toBe(10_000);
    expect(calculateReturn(seRental2025).forms.form8582).toEqual(se8582_2025.summary);

    const seRental2026 = makeBaseInput(
      {
        income: seRental2025.income,
      },
      2026
    );
    const se8582_2026 = computeForm8582Tier2(seRental2026, r26);
    expect(se8582_2026.modifiedAgiForPalDollars).toBe(111_522); // half-SE ($8,478) deducted starting TY 2026
    expect(se8582_2026.specialAllowanceAllowedDollars).toBe(19_239);
    expect(se8582_2026.suspendedPassiveLossCarryforwardOutDollars).toBe(5_761);
    expect(calculateReturn(seRental2026).forms.form8582).toEqual(se8582_2026.summary);

    // 4. Form 2555 reduces Form 8582 MAGI per IRC § 469(i)(3)(F) ($200k foreign wages - $130k FEIE = $70k <= $100k)
    const expatRental2025 = makeBaseInput(
      {
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_f'),
              employer_ref: employerRef('emp_f'),
              box1WagesCents: cents(20_000_000),
            },
          ],
          scheduleERentals: [
            {
              rental_ref: rentalRef('rent_expat'),
              activeParticipationInd: true,
              rentsReceivedCents: cents(1_000_000),
              repairsCents: cents(3_500_000), // -$25,000
            },
          ],
        },
        form2555: [
          {
            owner: 'TAXPAYER',
            employer_ref: employerRef('emp_f'),
            employerTypeCd: 'FOREIGN_ENTITY',
            taxHomeCountryCd: 'GB',
            taxHomeEstablishedDt: '2023-01-01',
            qualificationTest: 'BONA_FIDE_RESIDENCE',
            bonaFideResidenceStartDt: '2023-01-01',
            qualifyingDaysInTaxYear: 365,
            foreignEmployerWagesCents: cents(20_000_000),
            claimsHousingExclusionOrDeductionInd: false,
          },
        ],
      },
      2025
    );
    const expat8582 = computeForm8582Tier2(expatRental2025, r25);
    expect(expat8582.modifiedAgiForPalDollars).toBe(70_000);
    expect(expat8582.specialAllowanceAllowedDollars).toBe(25_000);
    expect(expat8582.suspendedPassiveLossCarryforwardOutDollars).toBe(0);
    expect(calculateReturn(expatRental2025).forms.form8582).toEqual(expat8582.summary);
  });

  it('contains zero floating-point literals in pass1-baseline.ts, sch-a.ts, f8582.ts, and f8960.ts', () => {
    for (const name of ['pass1-baseline.ts', 'sch-a.ts', 'f8582.ts', 'f8960.ts']) {
      const src = readFileSync(resolve(__dirname, '../src/forms', name), 'utf8');
      const stripped = src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '')
        .replace(/'[^']*'/g, "''")
        .replace(/`[^`]*`/g, '``');
      expect(stripped, `${name} must contain zero float literals`).not.toMatch(/\b\d+\.\d+\b/);
    }
  });

  it('prorates prepaid rental insurance across exact calendar days including leap years and future-year deferral', () => {
    const baseRental = {
      rental_ref: rentalRef('prop_ins'),
      rentsReceivedCents: cents(2_400_000),
    };

    // Full year 2025-01-01..2025-12-31 -> 100%
    const fullYear = evaluateScheduleERentalStandalone({
      taxYear: 2025,
      scheduleERentals: [
        ScheduleERentalPropertySchema.parse({
          ...baseRental,
          insuranceCents: cents(120_000),
          insuranceCoverageStartDate: '2025-01-01',
          insuranceCoverageEndDate: '2025-12-31',
        }),
      ],
    });
    expect(fullYear.scheduleE.propertyDetails[0]?.deductibleInsuranceCents).toBe(120_000);
    expect(fullYear.scheduleE.propertyDetails[0]?.nonCurrentYearInsuranceCents).toBe(0);
    expect('nonCurrentYearInsuranceDollars' in fullYear.scheduleE.properties[0]!).toBe(false);
    expect(fullYear.unresolvedLines).toEqual([]);

    // Cross-year 12-month policy 2025-07-01..2026-06-30 -> 184 / 365 days in 2025
    const crossYear = evaluateScheduleERentalStandalone({
      taxYear: 2025,
      scheduleERentals: [
        ScheduleERentalPropertySchema.parse({
          ...baseRental,
          insuranceCents: cents(365_000), // $10/day
          insuranceCoverageStartDate: '2025-07-01',
          insuranceCoverageEndDate: '2026-06-30',
        }),
      ],
    });
    expect(crossYear.scheduleE.propertyDetails[0]?.deductibleInsuranceCents).toBe(184_000);
    expect(crossYear.scheduleE.propertyDetails[0]?.nonCurrentYearInsuranceCents).toBe(181_000);
    expect(crossYear.scheduleE.properties[0]?.nonCurrentYearInsuranceDollars).toBe(1_810);

    // 2-year policy 2025-01-01..2026-12-31 -> 365 / 730 = 50%
    const twoYear = evaluateScheduleERentalStandalone({
      taxYear: 2025,
      scheduleERentals: [
        ScheduleERentalPropertySchema.parse({
          ...baseRental,
          insuranceCents: cents(240_000),
          insuranceCoverageStartDate: '2025-01-01',
          insuranceCoverageEndDate: '2026-12-31',
        }),
      ],
    });
    expect(twoYear.scheduleE.propertyDetails[0]?.deductibleInsuranceCents).toBe(120_000);
    expect(twoYear.scheduleE.propertyDetails[0]?.nonCurrentYearInsuranceCents).toBe(120_000);

    // Leap-year policy 2024-01-01..2024-12-31 (366 days) evaluated for TY 2025 -> $0 deductible
    const futureOrPrior = evaluateScheduleERentalStandalone({
      taxYear: 2025,
      scheduleERentals: [
        ScheduleERentalPropertySchema.parse({
          ...baseRental,
          insuranceCents: cents(100_000),
          insuranceCoverageStartDate: '2026-01-01',
          insuranceCoverageEndDate: '2026-12-31',
        }),
      ],
    });
    expect(futureOrPrior.scheduleE.propertyDetails[0]?.deductibleInsuranceCents).toBe(0);
    expect(futureOrPrior.scheduleE.propertyDetails[0]?.nonCurrentYearInsuranceCents).toBe(100_000);

    // Leap-year spanning policy 2024-01-01..2025-12-31 (366 + 365 = 731 days) evaluated for TY 2025 -> 365/731
    const leapSpan = evaluateScheduleERentalStandalone({
      taxYear: 2025,
      scheduleERentals: [
        ScheduleERentalPropertySchema.parse({
          ...baseRental,
          insuranceCents: cents(73_100),
          insuranceCoverageStartDate: '2024-01-01',
          insuranceCoverageEndDate: '2025-12-31',
        }),
      ],
    });
    expect(leapSpan.scheduleE.propertyDetails[0]?.deductibleInsuranceCents).toBe(36_500);
    expect(leapSpan.scheduleE.propertyDetails[0]?.nonCurrentYearInsuranceCents).toBe(36_600);
  });

  it('tracks unresolvedLines in standalone Schedule E and propagates taint through Form 1040 while preserving resolved lines', () => {
    const standaloneUnresolved = evaluateScheduleERentalStandalone({
      taxYear: 2025,
      scheduleERentals: [
        ScheduleERentalPropertySchema.parse({
          rental_ref: rentalRef('prop_a'),
          rentsReceivedCents: cents(2_400_000),
          insuranceCents: cents(120_000),
          insuranceCoveragePeriodUnverifiedInd: true,
        }),
      ],
      depreciation4562: Form4562DepreciationSchema.parse({
        assets: [
          {
            dep_asset_ref: depAssetRef('dep_a'),
            activityType: 'SCHEDULE_E_RENTAL',
            rental_ref: rentalRef('prop_a'),
            recoveryClass: '27_5_YR',
            method: 'GDS_SL',
            computationMethod: 'DIRECT_STRAIGHT_LINE_WORKSHEET',
            convention: 'MID_MONTH',
            placedInServiceYear: 2025,
            placedInServiceMonth: 1,
            costBasisCents: cents(11_000_000),
            businessUseBps: rateBps(10_000),
            electOutBonusInd: true,
          },
        ],
      }),
    });
    expect(standaloneUnresolved.scheduleE.properties[0]?.rentsReceivedDollars).toBe(24_000);
    expect(standaloneUnresolved.form4562.byRentalRef['prop_a']).toBe(3_833);
    expect(standaloneUnresolved.scheduleE.properties[0]?.insuranceCoveragePeriodUnresolved).toBe(
      true
    );
    expect(standaloneUnresolved.unresolvedLines).toEqual([
      'schE.prop_a.line9Insurance',
      'schE.prop_a.line20Expenses',
      'schE.prop_a.line21NetBeforePal',
      'schE.line24',
      'schE.line26',
    ]);

    const fullUnresolved = calculateReturn(
      makeBaseInput(
        {
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(5_000_000),
                box2FedTaxWithheldCents: cents(500_000),
              },
            ],
            scheduleERentals: [
              {
                rental_ref: rentalRef('prop_a'),
                rentsReceivedCents: cents(2_400_000),
                insuranceCents: cents(120_000),
                insuranceCoveragePeriodUnverifiedInd: true,
              },
            ],
          },
        },
        2025
      )
    );
    expect(fullUnresolved.unresolvedLines).toBeDefined();
    for (const line of [
      'schE.prop_a.line9Insurance',
      'schE.prop_a.line20Expenses',
      'schE.prop_a.line21NetBeforePal',
      'schE.line24',
      'schE.line26',
      'sch1.line5',
      'f1040.line8',
      'f1040.line9',
      'f1040.line11',
      'f1040.line15',
      'f1040.line16',
      'f1040.line22',
      'f1040.line24',
      'f1040.line34',
      'f1040.line37',
    ]) {
      expect(fullUnresolved.unresolvedLines).toContain(line);
    }
    for (const resolvedLine of [
      'f1040.line1a',
      'f1040.line1z',
      'f1040.line3a',
      'f1040.line3b',
      'f1040.line12e',
      'f1040.line25a',
    ]) {
      expect(fullUnresolved.unresolvedLines).not.toContain(resolvedLine);
    }

    const fullResolved = calculateReturn(
      makeBaseInput(
        {
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(5_000_000),
              },
            ],
            scheduleERentals: [
              {
                rental_ref: rentalRef('prop_a'),
                rentsReceivedCents: cents(2_400_000),
                insuranceCents: cents(120_000),
              },
            ],
          },
        },
        2025
      )
    );
    expect('unresolvedLines' in fullResolved).toBe(false);
    expect('unresolvedLines' in fullResolved.forms.scheduleE!).toBe(false);
  });
});
