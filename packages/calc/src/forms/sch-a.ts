import type {
  AuthorityRef,
  Cents,
  ComputedForm4952Tier7,
  ComputedForm8283Tier7,
  ComputedScheduleATier1,
  RoundingMode,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  centsFromBigInt,
  dollarsToCents,
  maxDollars,
  minDollars,
  multiplyDollarsByRateBpsToDollars,
  multiplyDollarsByRationalToDollars,
  roundCentsToDollars,
  roundRationalHalfUp,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import {
  createDollarLineTrace,
  createRoundedLineTrace,
  withAuthorityLine,
} from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';

/**
 * Computes basic non-election net investment income for IRC § 163(d) / Form 4952 Exception:
 * taxable interest (Form 1099-INT Boxes 1 + 3) plus non-qualified ordinary dividends
 * (`max(0, 1099-DIV Box 1a - Box 1b)`), excluding tax-exempt and PAB interest.
 */
export function computeBasicNetInvestmentIncomeDollars(
  input: TaxIRReturnInput,
  roundingMode: RoundingMode = DEFAULT_ROUNDING_MODE
): WholeDollars {
  const taxableInterestDollars = aggregateCentsForLine(
    [
      ...input.income.interest1099.map((slip) =>
        addCents(slip.box1InterestIncomeCents, slip.box3UsSavingsBondsTreasuryCents)
      ),
      ...(input.income.scheduleK1 ?? []).map((k1) => k1.interestIncomeCents),
    ],
    roundingMode
  ).outputDollars;
  const ordinaryDividendsDollars = aggregateCentsForLine(
    [
      ...input.income.dividends1099.map((slip) => slip.box1aOrdinaryDividendsCents),
      ...(input.income.scheduleK1 ?? []).map((k1) => k1.ordinaryDividendsCents),
    ],
    roundingMode
  ).outputDollars;
  const qualifiedDividendsDollars = aggregateCentsForLine(
    [
      ...input.income.dividends1099.map((slip) => slip.box1bQualifiedDividendsCents),
      ...(input.income.scheduleK1 ?? []).map((k1) => k1.qualifiedDividendsCents),
    ],
    roundingMode
  ).outputDollars;
  const nonQualifiedOrdinaryDividendsDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(ordinaryDividendsDollars, qualifiedDividendsDollars)
  );
  return addDollars(taxableInterestDollars, nonQualifiedOrdinaryDividendsDollars);
}

/**
 * Returns the Tier-1 `AuthorityRef` governing `IRC § 68` itemized deduction capping
 * (`IRS_DRAFT` in TY 2026 for QBI ordering reconciliation; `IRS_FINAL` in TY 2025).
 */
export function getScheduleASec68Authority(ruleset: TaxYearRuleset): AuthorityRef {
  return ruleset.scheduleA.sec68Enabled.authority;
}

/**
 * Computes Tier 1 OBBBA Schedule A Itemized Deductions for TY 2026 and TY 2025
 * using exact integer-cents and `BigInt` rational arithmetic:
 * - Medical & dental expenses (`7.5%` AGI floor)
 * - SALT (`$40,400` / `$20,200` MFS in 2026; `$40,000` / `$20,000` MFS in 2025) with
 *   `30%` MAGI phaseout down to `$10,000` / `$5,000` floor
 * - Mortgage interest (Lines 8a, 8b, points) + investment interest (Line 9)
 * - Charitable contributions (`0.5%` AGI floor on current-year gifts in 2026, pre-2026
 *   carryovers exempt, `60%`/`30%` AGI ceilings, and `IRC § 170(d)(1)(C)` carryover add-back)
 * - `IRC § 68` top-bracket `35%` cap (`2n / 37n` reduction in 2026, disabled in 2025)
 */
export interface ScheduleAHomeOfficeOffsets {
  readonly mortgageInterestOffsetDollars: WholeDollars;
  readonly realEstateTaxOffsetDollars: WholeDollars;
}

export function computeScheduleATier1(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  agiDollars: WholeDollars,
  magiSaltDollars: WholeDollars,
  taxableIncomeBeforeItemizedDollars: WholeDollars,
  form2555ExcludedDollars: WholeDollars = ZERO_DOLLARS,
  record?: AuditTraceRecorder,
  roundingMode: RoundingMode = DEFAULT_ROUNDING_MODE,
  gamblingWinningsLine8bDollars: WholeDollars = ZERO_DOLLARS,
  homeOfficeOffsets?: ScheduleAHomeOfficeOffsets,
  form4952?: ComputedForm4952Tier7,
  form8283?: ComputedForm8283Tier7
): ComputedScheduleATier1 {
  const { filingStatus } = input.header;
  const itemized = input.deductions.itemized;
  const schARules = ruleset.scheduleA;
  const schAAuth = ruleset.capabilityManifest.forms.SCH_A.authority;

  const agiNonNeg = maxDollars(ZERO_DOLLARS, agiDollars);
  const nonNeg2555 = maxDollars(ZERO_DOLLARS, form2555ExcludedDollars);
  const effectiveMagiSaltDollars =
    nonNeg2555 > 0 ? maxDollars(magiSaltDollars, addDollars(agiDollars, nonNeg2555)) : magiSaltDollars;

  // 1. Medical and dental expenses (Schedule A Lines 1-4)
  const medicalRawCents = itemized?.medicalAndDentalExpensesCents ?? ZERO_CENTS;
  const medicalExpensesDollars = roundCentsToDollars(medicalRawCents);
  const medicalFloorDollars = multiplyDollarsByRateBpsToDollars(
    agiNonNeg,
    schARules.medicalFloorBps.value
  );
  const deductibleMedicalDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(medicalExpensesDollars, medicalFloorDollars)
  );

  // 2. State and local taxes (Schedule A Lines 5a-5e)
  const rawReTaxCents = itemized?.stateAndLocalRealEstateTaxCents ?? ZERO_CENTS;
  const reTaxOffsetCents = dollarsToCents(homeOfficeOffsets?.realEstateTaxOffsetDollars ?? ZERO_DOLLARS);
  const adjustedReTaxCents =
    reTaxOffsetCents > 0
      ? centsFromBigInt(
          BigInt(rawReTaxCents) > BigInt(reTaxOffsetCents)
            ? BigInt(rawReTaxCents) - BigInt(reTaxOffsetCents)
            : 0n
        )
      : rawReTaxCents;
  const totalSaltPaidCents = addCents(
    itemized?.stateAndLocalIncomeOrSalesTaxCents ?? ZERO_CENTS,
    adjustedReTaxCents,
    itemized?.stateAndLocalPersonalPropertyTaxCents ?? ZERO_CENTS
  );
  const totalSaltPaidDollars = roundCentsToDollars(totalSaltPaidCents);
  const baseCap = schARules.saltBaseCapByStatus[filingStatus].value;
  const saltFloor = schARules.saltFloorByStatus[filingStatus].value;
  const magiThresh = schARules.saltMagiThresholdByStatus[filingStatus].value;
  const saltPhaseoutRateBps = schARules.saltPhaseoutRateBps.value;

  const magiExcess = maxDollars(ZERO_DOLLARS, subDollars(effectiveMagiSaltDollars, magiThresh));
  const rawCapNum = BigInt(baseCap) * 10_000n - BigInt(magiExcess) * BigInt(saltPhaseoutRateBps);
  const floorScaled = BigInt(saltFloor) * 10_000n;
  const clampedCapNum = rawCapNum > floorScaled ? rawCapNum : floorScaled;
  const effectiveSaltCapDollars = wholeDollarsFromBigInt(roundRationalHalfUp(clampedCapNum, 10_000n));
  const effectiveSaltCapRawCents = centsFromBigInt(
    roundRationalHalfUp(clampedCapNum * 100n, 10_000n)
  );
  const deductibleSaltDollars = minDollars(totalSaltPaidDollars, effectiveSaltCapDollars);

  // 3. Interest you paid (Schedule A Lines 8a, 8b, 8c, 9, 10; IRC § 163(d))
  const rawMortgageAndPointsCents = addCents(
    itemized?.mortgageInterestLine8aCents ?? ZERO_CENTS,
    itemized?.mortgageInterestLine8bCents ?? ZERO_CENTS,
    itemized?.mortgagePointsCents ?? ZERO_CENTS
  );
  const mortgageOffsetCents = dollarsToCents(
    homeOfficeOffsets?.mortgageInterestOffsetDollars ?? ZERO_DOLLARS
  );
  const mortgageAndPointsCents =
    mortgageOffsetCents > 0
      ? centsFromBigInt(
          BigInt(rawMortgageAndPointsCents) > BigInt(mortgageOffsetCents)
            ? BigInt(rawMortgageAndPointsCents) - BigInt(mortgageOffsetCents)
            : 0n
        )
      : rawMortgageAndPointsCents;
  const rawInvestmentInterestCents = addCents(
    itemized?.investmentInterestCents ?? ZERO_CENTS,
    ...(input.income.scheduleK1 ?? []).map((k1) => k1.investmentInterestExpenseCents)
  );
  const rawInvestmentInterestDollars = roundCentsToDollars(rawInvestmentInterestCents);
  const basicNiiDollars =
    rawInvestmentInterestCents > 0
      ? computeBasicNetInvestmentIncomeDollars(input, roundingMode)
      : ZERO_DOLLARS;
  const deductibleInvestmentInterestDollars =
    rawInvestmentInterestCents > 0
      ? minDollars(rawInvestmentInterestDollars, basicNiiDollars)
      : ZERO_DOLLARS;
  const hasForm4952Override = form4952 !== undefined && form4952.isAttached;
  const effectiveDeductibleInvestmentInterestDollars = hasForm4952Override
    ? form4952.line8DeductibleInvestmentInterestDollars
    : deductibleInvestmentInterestDollars;
  const hasAnyInvestmentInterest = rawInvestmentInterestCents > 0 || hasForm4952Override;
  const deductibleInterestCents =
    hasAnyInvestmentInterest
      ? addCents(
          mortgageAndPointsCents,
          dollarsToCents(effectiveDeductibleInvestmentInterestDollars)
        )
      : mortgageAndPointsCents;
  const deductibleInterestDollars =
    hasAnyInvestmentInterest
      ? addDollars(
          roundCentsToDollars(mortgageAndPointsCents),
          effectiveDeductibleInvestmentInterestDollars
        )
      : roundCentsToDollars(mortgageAndPointsCents);

  // 4. Gifts to charity (Schedule A Lines 11-14; IRC § 170(b)(1)(I) & § 170(d)(1)(C))
  const cyCash = roundCentsToDollars(
    addCents(
      itemized?.charitableCashCurrentYearCents ?? ZERO_CENTS,
      ...(input.income.scheduleK1 ?? []).map((k1) => k1.cashCharitableContributionsCents)
    )
  );
  const cyNonCash = roundCentsToDollars(
    addCents(
      itemized?.charitableNonCashCurrentYearCents ?? ZERO_CENTS,
      ...(input.income.scheduleK1 ?? []).map((k1) => k1.nonCashCharitableContributionsCents)
    )
  );
  const hasForm8283Gifts = form8283 !== undefined && form8283.gifts.length > 0;
  const f8283Bucket50 = hasForm8283Gifts ? form8283.bucket50PctDollars : ZERO_DOLLARS;
  const f8283Bucket30 = hasForm8283Gifts ? form8283.bucket30PctDollars : ZERO_DOLLARS;
  const f8283Bucket20 = hasForm8283Gifts ? form8283.bucket20PctDollars : ZERO_DOLLARS;
  const cyNonCashTotal = hasForm8283Gifts
    ? addDollars(cyNonCash, form8283.totalDeductibleDollars)
    : cyNonCash;
  const cyTotal = addDollars(cyCash, cyNonCashTotal);
  const pre2026CashCo = roundCentsToDollars(
    itemized?.charitableCashPre2026CarryoverCents ?? ZERO_CENTS
  );
  const pre2026NonCashCo = roundCentsToDollars(
    itemized?.charitableNonCashPre2026CarryoverCents ?? ZERO_CENTS
  );

  const rawFloor = multiplyDollarsByRateBpsToDollars(
    agiNonNeg,
    schARules.charitableAgiFloorBps.value
  );
  const charitableFloorDollars = cyTotal > 0 ? rawFloor : ZERO_DOLLARS;

  // Apply 0.5% AGI floor to lower-limit non-cash gifts first (20% -> 30% -> 50%), then 60% cash gifts.
  const floorDisallowedNonCash = minDollars(cyNonCashTotal, charitableFloorDollars);
  const remainingFloor = subDollars(charitableFloorDollars, floorDisallowedNonCash);
  const floorDisallowedCash = minDollars(cyCash, remainingFloor);

  const cyNonCashAfterFloor = subDollars(cyNonCashTotal, floorDisallowedNonCash);
  const cyCashAfterFloor = subDollars(cyCash, floorDisallowedCash);

  const cashCeiling = multiplyDollarsByRateBpsToDollars(
    agiNonNeg,
    schARules.charitableCashAgiCeilingBps.value
  );
  const nonCashCeiling = multiplyDollarsByRateBpsToDollars(
    agiNonNeg,
    schARules.charitableNonCashAgiCeilingBps.value
  );

  const cyCashAllowed = minDollars(cyCashAfterFloor, cashCeiling);
  const cyCashExcessOverCeiling = subDollars(cyCashAfterFloor, cyCashAllowed);
  const remainingOverallAfterCyCash = maxDollars(
    ZERO_DOLLARS,
    subDollars(cashCeiling, cyCashAllowed)
  );
  let cyNonCashAllowed: WholeDollars;
  let cyNonCashExcessOverCeiling: WholeDollars;
  if (hasForm8283Gifts) {
    const floorOn20 = minDollars(f8283Bucket20, charitableFloorDollars);
    const remFloorAfter20 = subDollars(charitableFloorDollars, floorOn20);
    const cy30Total = addDollars(cyNonCash, f8283Bucket30);
    const floorOn30 = minDollars(cy30Total, remFloorAfter20);
    const remFloorAfter30 = subDollars(remFloorAfter20, floorOn30);
    const floorOn50 = minDollars(f8283Bucket50, remFloorAfter30);

    const b20AfterFloor = subDollars(f8283Bucket20, floorOn20);
    const b30AfterFloor = subDollars(cy30Total, floorOn30);
    const b50AfterFloor = subDollars(f8283Bucket50, floorOn50);

    const ceiling50 = multiplyDollarsByRateBpsToDollars(
      agiNonNeg,
      ruleset.wave7Polish.noncashCharity50PctAgiCeilingBps.value
    );
    const ceiling20 = multiplyDollarsByRateBpsToDollars(
      agiNonNeg,
      ruleset.wave7Polish.noncashCharity20PctAgiCeilingBps.value
    );

    const roomAfterCash50 = minDollars(ceiling50, remainingOverallAfterCyCash);
    const allowed50 = minDollars(b50AfterFloor, roomAfterCash50);
    const roomAfter50 = maxDollars(ZERO_DOLLARS, subDollars(roomAfterCash50, allowed50));
    const allowed30 = minDollars(b30AfterFloor, minDollars(nonCashCeiling, roomAfter50));
    const roomAfter30 = maxDollars(ZERO_DOLLARS, subDollars(roomAfter50, allowed30));
    const allowed20 = minDollars(b20AfterFloor, minDollars(ceiling20, roomAfter30));

    cyNonCashAllowed = addDollars(allowed50, allowed30, allowed20);
    cyNonCashExcessOverCeiling = addDollars(
      subDollars(b50AfterFloor, allowed50),
      subDollars(b30AfterFloor, allowed30),
      subDollars(b20AfterFloor, allowed20)
    );
  } else {
    const cyNonCashCap = minDollars(nonCashCeiling, remainingOverallAfterCyCash);
    cyNonCashAllowed = minDollars(cyNonCashAfterFloor, cyNonCashCap);
    cyNonCashExcessOverCeiling = subDollars(cyNonCashAfterFloor, cyNonCashAllowed);
  }

  const charitableCurrentYearAllowedDollars = addDollars(cyCashAllowed, cyNonCashAllowed);

  // Pre-2026 carryovers are exempt from the 0.5% AGI floor and consume remaining AGI room.
  const remainingOverallAfterCy = maxDollars(
    ZERO_DOLLARS,
    subDollars(cashCeiling, charitableCurrentYearAllowedDollars)
  );
  const pre2026CashUsed = minDollars(pre2026CashCo, remainingOverallAfterCy);
  const pre2026CashUnused = subDollars(pre2026CashCo, pre2026CashUsed);

  const remainingNonCashRoom = maxDollars(ZERO_DOLLARS, subDollars(nonCashCeiling, cyNonCashAllowed));
  const remainingOverallAfterPre2026Cash = maxDollars(
    ZERO_DOLLARS,
    subDollars(remainingOverallAfterCy, pre2026CashUsed)
  );
  const pre2026NonCashUsed = minDollars(
    pre2026NonCashCo,
    minDollars(remainingNonCashRoom, remainingOverallAfterPre2026Cash)
  );
  const pre2026NonCashUnused = subDollars(pre2026NonCashCo, pre2026NonCashUsed);

  const charitableCarryoverPre2026UsedDollars = addDollars(pre2026CashUsed, pre2026NonCashUsed);
  const deductibleCharitableDollars = addDollars(
    charitableCurrentYearAllowedDollars,
    charitableCarryoverPre2026UsedDollars
  );

  const currentYearExceededCeiling =
    cyCashExcessOverCeiling > 0 || cyNonCashExcessOverCeiling > 0;
  const floorDisallowedTotal = addDollars(floorDisallowedNonCash, floorDisallowedCash);
  const floorAddBack = currentYearExceededCeiling ? floorDisallowedTotal : ZERO_DOLLARS;
  const charitableCarryforwardDollars = addDollars(
    cyCashExcessOverCeiling,
    cyNonCashExcessOverCeiling,
    floorAddBack,
    pre2026CashUnused,
    pre2026NonCashUnused
  );

  // 5. Other itemized deductions (Schedule A Line 16; IRC § 165(d) gambling loss cap)
  const rawGamblingLossesCents = itemized?.gamblingLossesCents ?? ZERO_CENTS;
  const rawGamblingLossesDollars = roundCentsToDollars(rawGamblingLossesCents);
  const scaledGamblingLossesDollars =
    rawGamblingLossesDollars > 0
      ? multiplyDollarsByRateBpsToDollars(
          rawGamblingLossesDollars,
          schARules.gamblingLossCapRateBps.value
        )
      : ZERO_DOLLARS;
  const deductibleGamblingLossesDollars = minDollars(
    scaledGamblingLossesDollars,
    maxDollars(ZERO_DOLLARS, gamblingWinningsLine8bDollars)
  );
  const otherItemizedCents = itemized?.otherItemizedDeductionsCents ?? ZERO_CENTS;
  const otherItemizedDollars = addDollars(
    roundCentsToDollars(otherItemizedCents),
    deductibleGamblingLossesDollars
  );

  const otherwiseAllowableItemizedDollars = addDollars(
    deductibleMedicalDollars,
    deductibleSaltDollars,
    deductibleInterestDollars,
    deductibleCharitableDollars,
    otherItemizedDollars
  );

  // 6. IRC § 68 top-bracket 35% itemized deduction cap (2n / 37n rational reduction)
  const sec68Authority = getScheduleASec68Authority(ruleset);
  let sec68ReductionDollars = ZERO_DOLLARS;
  let sec68ReductionRawCents: Cents = ZERO_CENTS;

  if (
    schARules.sec68Enabled.value &&
    schARules.sec68ReductionNumerator.value > 0 &&
    otherwiseAllowableItemizedDollars > 0
  ) {
    const bracket37Threshold = schARules.sec68Bracket37ThresholdByStatus[filingStatus].value;
    const excessOver37 = maxDollars(
      ZERO_DOLLARS,
      subDollars(taxableIncomeBeforeItemizedDollars, bracket37Threshold)
    );
    const cappedBase = minDollars(otherwiseAllowableItemizedDollars, excessOver37);
    if (cappedBase > 0) {
      const num = BigInt(schARules.sec68ReductionNumerator.value);
      const den = BigInt(schARules.sec68ReductionDenominator.value);
      sec68ReductionDollars = multiplyDollarsByRationalToDollars(cappedBase, num, den);
      sec68ReductionRawCents = centsFromBigInt(
        roundRationalHalfUp(BigInt(cappedBase) * num * 100n, den)
      );
    }
  }

  const finalItemizedDeductionsDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(otherwiseAllowableItemizedDollars, sec68ReductionDollars)
  );
  const isAttached = finalItemizedDeductionsDollars > 0 || input.deductions.method === 'ITEMIZED';

  if (record !== undefined) {
    record(
      createDollarLineTrace({
        lineId: 'schA.line4Medical',
        outputDollars: deductibleMedicalDollars,
        inputs: ['deductions.itemized.medicalAndDentalExpensesCents', 'f1040.line11'],
        formulaId: 'schA_medical_7_5pct_floor',
        authorityRef: withAuthorityLine(schARules.medicalFloorBps.authority, 'Schedule A Line 4'),
      })
    );
    record(
      createRoundedLineTrace({
        lineId: 'schA.line5eSaltCap',
        rawValueCents: effectiveSaltCapRawCents,
        outputDollars: effectiveSaltCapDollars,
        inputs: ['header.filingStatus', 'magiSaltDollars', 'form2555ExcludedDollars'],
        formulaId: 'schA_salt_cap_magi_phaseout',
        authorityRef: withAuthorityLine(schARules.saltPhaseoutRateBps.authority, 'Schedule A Line 5e'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'schA.line5eSalt',
        outputDollars: deductibleSaltDollars,
        inputs: [
          'deductions.itemized.stateAndLocalIncomeOrSalesTaxCents',
          'deductions.itemized.stateAndLocalRealEstateTaxCents',
          'deductions.itemized.stateAndLocalPersonalPropertyTaxCents',
          'schA.line5eSaltCap',
        ],
        formulaId: 'schA_min_salt_paid_effective_cap',
        authorityRef: withAuthorityLine(
          schARules.saltBaseCapByStatus[filingStatus].authority,
          'Schedule A Line 5e'
        ),
      })
    );
    if (hasAnyInvestmentInterest) {
      record(
        createDollarLineTrace({
          lineId: 'schA.line9InvestmentInterest',
          outputDollars: effectiveDeductibleInvestmentInterestDollars,
          inputs: [
            'deductions.itemized.investmentInterestCents',
            'income.interest1099[*].box1InterestIncomeCents',
            'income.interest1099[*].box3UsSavingsBondsTreasuryCents',
            'income.dividends1099[*].box1aOrdinaryDividendsCents',
            'income.dividends1099[*].box1bQualifiedDividendsCents',
          ],
          formulaId: hasForm4952Override ? 'irc_163d_form_4952' : 'irc_163d_basic_nii_cap',
          authorityRef: withAuthorityLine(schAAuth, 'Schedule A Line 9'),
        })
      );
    }
    record(
      createRoundedLineTrace({
        lineId: 'schA.line10Interest',
        rawValueCents: deductibleInterestCents,
        outputDollars: deductibleInterestDollars,
        inputs: [
          'deductions.itemized.mortgageInterestLine8aCents',
          'deductions.itemized.mortgageInterestLine8bCents',
          'deductions.itemized.mortgagePointsCents',
          'deductions.itemized.investmentInterestCents',
        ],
        formulaId: 'schA_sum_deductible_interest',
        authorityRef: withAuthorityLine(schAAuth, 'Schedule A Line 10'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'schA.charitableFloor',
        outputDollars: charitableFloorDollars,
        inputs: [
          'deductions.itemized.charitableCashCurrentYearCents',
          'deductions.itemized.charitableNonCashCurrentYearCents',
          'f1040.line11',
        ],
        formulaId: 'irc_170b1I_0_5pct_agi_floor',
        authorityRef: withAuthorityLine(
          schARules.charitableAgiFloorBps.authority,
          'Schedule A Lines 11-12'
        ),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'schA.line14Charitable',
        outputDollars: deductibleCharitableDollars,
        inputs: ['schA.charitableFloor', 'f1040.line11'],
        formulaId: 'irc_170_floor_ceilings_and_pre2026_carryover',
        authorityRef: withAuthorityLine(
          schARules.charitableCashAgiCeilingBps.authority,
          'Schedule A Line 14'
        ),
      })
    );
    record(
      createRoundedLineTrace({
        lineId: 'schA.line16Other',
        rawValueCents: otherItemizedCents,
        outputDollars: otherItemizedDollars,
        inputs: ['deductions.itemized.otherItemizedDeductionsCents'],
        formulaId: 'schA_other_itemized',
        authorityRef: withAuthorityLine(schAAuth, 'Schedule A Line 16'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'schA.otherwiseAllowable',
        outputDollars: otherwiseAllowableItemizedDollars,
        inputs: [
          'schA.line4Medical',
          'schA.line5eSalt',
          'schA.line10Interest',
          'schA.line14Charitable',
          'schA.line16Other',
        ],
        formulaId: 'schA_sum_otherwise_allowable',
        authorityRef: withAuthorityLine(schAAuth, 'Schedule A Line 17 (Pre-Sec 68)'),
      })
    );
    record(
      createRoundedLineTrace({
        lineId: 'schA.sec68Reduction',
        rawValueCents: sec68ReductionRawCents,
        outputDollars: sec68ReductionDollars,
        inputs: ['schA.otherwiseAllowable', 'taxableIncomeBeforeItemizedDollars'],
        formulaId: schARules.sec68Enabled.value
          ? 'irc_68_2_37_top_bracket_reduction'
          : 'irc_68_disabled',
        authorityRef: withAuthorityLine(sec68Authority, 'Schedule A / IRC § 68'),
      })
    );
    record(
      createRoundedLineTrace({
        lineId: 'schA.line17Total',
        rawValueCents: dollarsToCents(finalItemizedDeductionsDollars),
        outputDollars: finalItemizedDeductionsDollars,
        inputs: ['schA.otherwiseAllowable', 'schA.sec68Reduction'],
        formulaId: 'schA_final_itemized_after_sec68',
        authorityRef: withAuthorityLine(sec68Authority, 'Schedule A Line 17'),
      })
    );
  }

  return Object.freeze({
    isAttached,
    deductibleMedicalDollars,
    totalSaltPaidDollars,
    effectiveSaltCapDollars,
    deductibleSaltDollars,
    deductibleInterestDollars,
    ...(hasAnyInvestmentInterest
      ? { deductibleInvestmentInterestDollars: effectiveDeductibleInvestmentInterestDollars }
      : {}),
    charitableFloorDollars,
    charitableCurrentYearAllowedDollars,
    charitableCarryoverPre2026UsedDollars,
    deductibleCharitableDollars,
    charitableCarryforwardDollars,
    ...(rawGamblingLossesDollars > 0 ? { deductibleGamblingLossesDollars } : {}),
    otherItemizedDollars,
    otherwiseAllowableItemizedDollars,
    sec68ReductionDollars,
    finalItemizedDeductionsDollars,
  });
}
