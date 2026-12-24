import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  cents,
  employerRef,
  esppRef,
  getRuleset,
  payerRef,
  rentalRef,
  w2Ref,
  type EsppDisposition,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { calculateReturn } from '../src/forms/f1040.js';
import {
  addCalendarYearsIso,
  computeEsppDispositionLot,
  computeEsppTier1,
  multiplyPerShareCentsByMicroShares,
} from '../src/forms/espp.js';

function makeBaseInput(overrides: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear: overrides.taxYear ?? 2026,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      ...overrides.header,
    },
    income: {
      w2: [],
      interest1099: [],
      dividends1099: [],
      esppDispositions: [],
      ...overrides.income,
    },
    ...overrides,
  });
}

function makeDisp(overrides: Partial<EsppDisposition> = {}): EsppDisposition {
  return {
    espp_ref: esppRef('espp_1'),
    owner: 'TAXPAYER',
    dateOptionGranted: '2023-01-01',
    dateOptionExercised: '2024-06-30',
    dateSold: '2025-07-01',
    grantDateFmvPerShareCents: cents(10_000),
    exerciseDateFmvPerShareCents: cents(12_000),
    exercisePricePerShareCents: cents(8_500),
    sharesSoldMicros: 10_000_000,
    proceedsCents: cents(150_000),
    receivedForm1099BInd: true,
    basisReportedToIrsInd: true,
    reported1099BCostBasisCents: cents(85_000),
    washSaleDisallowedCents: cents(0),
    ordinaryIncomeIncludedInW2Box1Ind: false,
    ...overrides,
  };
}

describe('IRC § 423 ESPP Tier 1 calculation & cross-form integration', () => {
  it('computes qualifying dispositions (fixed discount, Box 8 lookback, capped gain, and loss)', () => {
    const r2026 = getRuleset(2026);

    // 1. Gain > fixed grant discount (no Box 8)
    const fixed = computeEsppDispositionLot(makeDisp(), r2026).computed;
    expect(fixed.dispositionType).toBe('QUALIFYING');
    expect(fixed.term).toBe('LONG_TERM');
    expect(fixed.purchaseCostCents).toBe(85_000);
    expect(fixed.ordinaryIncomeCents).toBe(15_000);
    expect(fixed.adjustedBasisCents).toBe(100_000);
    expect(fixed.capitalGainOrLossCents).toBe(50_000);
    expect(fixed.form8949BoxCategory).toBe('D');
    expect(fixed.form8949AdjustmentCodes).toEqual(['B']);
    expect(fixed.form8949AdjustmentAmtCents).toBe(-15_000);

    // 2. Lookback plan with Box 8 grant-date exercise price
    const lookback = computeEsppDispositionLot(
      makeDisp({
        espp_ref: esppRef('espp_lb'),
        exerciseDateFmvPerShareCents: cents(9_000),
        exercisePricePerShareCents: cents(7_650),
        box8GrantDateExercisePricePerShareCents: cents(8_500),
        proceedsCents: cents(130_000),
        reported1099BCostBasisCents: cents(76_500),
      }),
      r2026
    ).computed;
    expect(lookback.dispositionType).toBe('QUALIFYING');
    expect(lookback.purchaseCostCents).toBe(76_500);
    expect(lookback.ordinaryIncomeCents).toBe(15_000);
    expect(lookback.adjustedBasisCents).toBe(91_500);
    expect(lookback.capitalGainOrLossCents).toBe(38_500);
    expect(lookback.form8949AdjustmentAmtCents).toBe(-15_000);

    // 3. Qualifying gain < grant-date discount (ordinary income capped at actual gain)
    const capped = computeEsppDispositionLot(
      makeDisp({
        espp_ref: esppRef('espp_cap'),
        proceedsCents: cents(92_000),
      }),
      r2026
    ).computed;
    expect(capped.dispositionType).toBe('QUALIFYING');
    expect(capped.ordinaryIncomeCents).toBe(7_000);
    expect(capped.adjustedBasisCents).toBe(92_000);
    expect(capped.capitalGainOrLossCents).toBe(0);
    expect(capped.form8949AdjustmentAmtCents).toBe(-7_000);

    // 4. Qualifying sold at a loss ($0 ordinary income, long-term capital loss)
    const loss = computeEsppDispositionLot(
      makeDisp({
        espp_ref: esppRef('espp_loss'),
        proceedsCents: cents(70_000),
      }),
      r2026
    ).computed;
    expect(loss.dispositionType).toBe('QUALIFYING');
    expect(loss.ordinaryIncomeCents).toBe(0);
    expect(loss.adjustedBasisCents).toBe(85_000);
    expect(loss.capitalGainOrLossCents).toBe(-15_000);
    expect(loss.form8949AdjustmentCodes).toEqual([]);
    expect(loss.form8949AdjustmentAmtCents).toBe(0);
  });

  it('computes disqualifying dispositions (ST, LT, and sold at a loss)', () => {
    const r2026 = getRuleset(2026);

    // 1. Short-term disqualifying (<= 1 yr from exercise)
    const dqSt = computeEsppDispositionLot(
      makeDisp({
        dateOptionGranted: '2023-01-01',
        dateOptionExercised: '2025-02-01',
        dateSold: '2025-08-01',
        proceedsCents: cents(140_000),
      }),
      r2026
    ).computed;
    expect(dqSt.dispositionType).toBe('DISQUALIFYING');
    expect(dqSt.term).toBe('SHORT_TERM');
    expect(dqSt.form8949BoxCategory).toBe('A');
    expect(dqSt.ordinaryIncomeCents).toBe(35_000);
    expect(dqSt.adjustedBasisCents).toBe(120_000);
    expect(dqSt.capitalGainOrLossCents).toBe(20_000);
    expect(dqSt.form8949AdjustmentAmtCents).toBe(-35_000);

    // 2. Long-term disqualifying (> 1 yr from exercise, <= 2 yrs from grant)
    const dqLt = computeEsppDispositionLot(
      makeDisp({
        dateOptionGranted: '2024-06-01',
        dateOptionExercised: '2024-12-01',
        dateSold: '2026-05-01',
        proceedsCents: cents(140_000),
      }),
      r2026
    ).computed;
    expect(dqLt.dispositionType).toBe('DISQUALIFYING');
    expect(dqLt.term).toBe('LONG_TERM');
    expect(dqLt.form8949BoxCategory).toBe('D');
    expect(dqLt.ordinaryIncomeCents).toBe(35_000);

    // 3. Disqualifying sold at a loss (still recognizes exercise spread as ordinary income)
    const dqLoss = computeEsppDispositionLot(
      makeDisp({
        dateOptionGranted: '2024-06-01',
        dateOptionExercised: '2025-02-01',
        dateSold: '2025-08-01',
        proceedsCents: cents(70_000),
      }),
      r2026
    ).computed;
    expect(dqLoss.dispositionType).toBe('DISQUALIFYING');
    expect(dqLoss.ordinaryIncomeCents).toBe(35_000);
    expect(dqLoss.adjustedBasisCents).toBe(120_000);
    expect(dqLoss.capitalGainOrLossCents).toBe(-50_000);
  });

  it('enforces exact anniversary, legal title transfer, and leap-year Feb 29 boundaries', () => {
    const r2026 = getRuleset(2026);
    expect(addCalendarYearsIso('2024-02-29', 2)).toBe('2026-02-28');
    expect(addCalendarYearsIso('2024-02-29', 4)).toBe('2028-02-29');

    // Exact 2-yr grant anniversary is disqualifying; 1 day later is qualifying
    expect(
      computeEsppDispositionLot(
        makeDisp({
          dateOptionGranted: '2024-01-15',
          dateOptionExercised: '2024-06-01',
          dateSold: '2026-01-15',
        }),
        r2026
      ).computed.dispositionType
    ).toBe('DISQUALIFYING');
    expect(
      computeEsppDispositionLot(
        makeDisp({
          dateOptionGranted: '2024-01-15',
          dateOptionExercised: '2024-06-01',
          dateSold: '2026-01-16',
        }),
        r2026
      ).computed.dispositionType
    ).toBe('QUALIFYING');

    // dateLegalTitleTransferred overrides dateOptionExercised for the 1-yr test
    expect(
      computeEsppDispositionLot(
        makeDisp({
          dateOptionGranted: '2023-01-01',
          dateOptionExercised: '2024-06-01',
          dateLegalTitleTransferred: '2024-06-10',
          dateSold: '2025-06-10',
        }),
        r2026
      ).computed.dispositionType
    ).toBe('DISQUALIFYING');
    expect(
      computeEsppDispositionLot(
        makeDisp({
          dateOptionGranted: '2023-01-01',
          dateOptionExercised: '2024-06-01',
          dateLegalTitleTransferred: '2024-06-10',
          dateSold: '2025-06-11',
        }),
        r2026
      ).computed.dispositionType
    ).toBe('QUALIFYING');

    // Leap-year Feb 29 clamps to Feb 28 in non-leap year 2026
    expect(
      computeEsppDispositionLot(
        makeDisp({
          dateOptionGranted: '2024-02-29',
          dateOptionExercised: '2024-06-01',
          dateSold: '2026-02-28',
        }),
        r2026
      ).computed.dispositionType
    ).toBe('DISQUALIFYING');
    expect(
      computeEsppDispositionLot(
        makeDisp({
          dateOptionGranted: '2024-02-29',
          dateOptionExercised: '2024-06-01',
          dateSold: '2026-03-01',
        }),
        r2026
      ).computed.dispositionType
    ).toBe('QUALIFYING');
  });

  it('uses exact BigInt half-up rounding for fractional micro-shares', () => {
    const r2026 = getRuleset(2026);
    expect(multiplyPerShareCentsByMicroShares(cents(8_513), 12_345_600)).toBe(105_098);
    expect(multiplyPerShareCentsByMicroShares(cents(1_502), 12_345_600)).toBe(18_543);

    const lot = computeEsppDispositionLot(
      makeDisp({
        grantDateFmvPerShareCents: cents(10_015),
        exerciseDateFmvPerShareCents: cents(12_000),
        exercisePricePerShareCents: cents(8_513),
        sharesSoldMicros: 12_345_600,
        proceedsCents: cents(150_000),
        reported1099BCostBasisCents: cents(105_098),
      }),
      r2026
    ).computed;
    expect(lot.purchaseCostCents).toBe(105_098);
    expect(lot.ordinaryIncomeCents).toBe(18_543);
    expect(lot.adjustedBasisCents).toBe(123_641);
    expect(lot.capitalGainOrLossCents).toBe(26_359);
  });

  it('applies Form 8949 Code B / W rules across covered, noncovered, and missing 1099-B categories', () => {
    const r2026 = getRuleset(2026);

    // Covered lot with omitted reported1099BCostBasisCents defaults col (e) to purchase cost
    const coveredDefault = computeEsppDispositionLot(
      makeDisp({ reported1099BCostBasisCents: undefined }),
      r2026
    ).computed;
    expect(coveredDefault.form8949BoxCategory).toBe('D');
    expect(coveredDefault.form8949ReportedBasisCents).toBe(85_000);
    expect(coveredDefault.form8949AdjustmentCodes).toEqual(['B']);
    expect(coveredDefault.form8949AdjustmentAmtCents).toBe(-15_000);

    // Covered lot with $0 reported basis (common brokerage mistake)
    const coveredZero = computeEsppDispositionLot(
      makeDisp({ reported1099BCostBasisCents: cents(0) }),
      r2026
    ).computed;
    expect(coveredZero.form8949ReportedBasisCents).toBe(0);
    expect(coveredZero.form8949AdjustmentCodes).toEqual(['B']);
    expect(coveredZero.form8949AdjustmentAmtCents).toBe(-100_000);
    expect(coveredZero.capitalGainOrLossCents).toBe(50_000);

    // Covered lot where broker already adjusted basis -> no Code B, $0 adjustment
    const coveredAlreadyAdjusted = computeEsppDispositionLot(
      makeDisp({ reported1099BCostBasisCents: cents(100_000) }),
      r2026
    ).computed;
    expect(coveredAlreadyAdjusted.form8949AdjustmentCodes).toEqual([]);
    expect(coveredAlreadyAdjusted.form8949AdjustmentAmtCents).toBe(0);

    // Noncovered Box E: col (e) = adjusted basis, col (g) = 0, code B only if 1099-B basis differs
    const noncoveredMismatch = computeEsppDispositionLot(
      makeDisp({
        basisReportedToIrsInd: false,
        reported1099BCostBasisCents: cents(85_000),
      }),
      r2026
    ).computed;
    expect(noncoveredMismatch.form8949BoxCategory).toBe('E');
    expect(noncoveredMismatch.form8949ReportedBasisCents).toBe(100_000);
    expect(noncoveredMismatch.form8949AdjustmentAmtCents).toBe(0);
    expect(noncoveredMismatch.form8949AdjustmentCodes).toEqual(['B']);

    const noncoveredNoReported = computeEsppDispositionLot(
      makeDisp({
        basisReportedToIrsInd: false,
        reported1099BCostBasisCents: undefined,
      }),
      r2026
    ).computed;
    expect(noncoveredNoReported.form8949BoxCategory).toBe('E');
    expect(noncoveredNoReported.form8949AdjustmentCodes).toEqual([]);

    // No 1099-B Box C/F: col (e) = adjusted basis, no code B
    const no1099B = computeEsppDispositionLot(
      makeDisp({
        receivedForm1099BInd: false,
        dateOptionExercised: '2025-02-01',
        dateSold: '2025-08-01',
      }),
      r2026
    ).computed;
    expect(no1099B.form8949BoxCategory).toBe('C');
    expect(no1099B.form8949ReportedBasisCents).toBe(120_000);
    expect(no1099B.form8949AdjustmentCodes).toEqual([]);

    // Covered lot with wash sale combines codes B + W sorted
    const wash = computeEsppDispositionLot(
      makeDisp({
        dateOptionGranted: '2023-01-01',
        dateOptionExercised: '2025-02-01',
        dateSold: '2025-08-01',
        proceedsCents: cents(100_000),
        reported1099BCostBasisCents: cents(85_000),
        washSaleDisallowedCents: cents(10_000),
      }),
      r2026
    ).computed;
    expect(wash.form8949BoxCategory).toBe('A');
    expect(wash.form8949AdjustmentCodes).toEqual(['B', 'W']);
    expect(wash.form8949AdjustmentAmtCents).toBe(-25_000);
    expect(wash.capitalGainOrLossCents).toBe(-10_000);
  });

  it('routes W-2 included vs unreported ordinary income to Schedule 1 Line 8k without attaching F3922', () => {
    for (const year of [2025, 2026] as const) {
      const unreportedInput = makeBaseInput({
        taxYear: year,
        income: {
          w2: [],
          interest1099: [],
          dividends1099: [],
          esppDispositions: [makeDisp({ ordinaryIncomeIncludedInW2Box1Ind: false })],
        },
      });
      const unreported = calculateReturn(unreportedInput);
      expect(unreported.forms.espp?.isAttached).toBe(true);
      expect(unreported.forms.espp?.schedule1Line8kStockOptionsDollars).toBe(150);
      expect(unreported.forms.schedule1.line8kStockOptionsDollars).toBe(150);
      expect(unreported.forms.schedule1.isAttached).toBe(true);
      expect(unreported.forms.f1040.line8AdditionalIncome).toBe(150);
      expect(unreported.forms.f1040.line7aCapitalGainDistributions).toBe(500);
      expect(unreported.attachedForms).toContain('SCH_1');
      expect(unreported.attachedForms).toContain('F8949');
      expect(unreported.attachedForms).toContain('SCH_D');
      expect(unreported.attachedForms).not.toContain('F3922');

      const w2Included = calculateReturn(
        makeBaseInput({
          taxYear: year,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(5_000_000),
              },
            ],
            interest1099: [],
            dividends1099: [],
            esppDispositions: [
              makeDisp({
                ordinaryIncomeIncludedInW2Box1Ind: true,
                w2Box1ReportedOrdinaryIncomeCents: cents(15_000),
              }),
            ],
          },
        })
      );
      expect(w2Included.forms.espp?.w2ReportedOrdinaryIncomeDollars).toBe(150);
      expect(w2Included.forms.espp?.schedule1Line8kStockOptionsDollars).toBe(0);
      expect(w2Included.forms.schedule1.line8kStockOptionsDollars).toBeUndefined();
      expect(w2Included.forms.f1040.line8AdditionalIncome).toBe(0);
    }

    // Empty esppDispositions omits forms.espp and line8kStockOptionsDollars
    const empty = calculateReturn(makeBaseInput());
    expect(empty.forms.espp).toBeUndefined();
    expect(empty.forms.schedule1.line8kStockOptionsDollars).toBeUndefined();
  });

  it('integrates Schedule 1 Line 8k into dependent std deduction, ACTC, Form 8959 exemption, Form 8960 MAGI-vs-NII, and Form 8582 PAL', () => {
    const r2026 = getRuleset(2026);

    // 1. Dependent standard deduction counts Line 8k as earned income
    const depInput = makeBaseInput({
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '24_to_54',
        canBeClaimedAsDependent: true,
      },
      income: {
        w2: [],
        interest1099: [],
        dividends1099: [],
        esppDispositions: [
          makeDisp({
            espp_ref: esppRef('espp_dep'),
            dateOptionGranted: '2025-01-01',
            dateOptionExercised: '2025-06-01',
            dateSold: '2025-12-01',
            grantDateFmvPerShareCents: cents(10_000),
            exerciseDateFmvPerShareCents: cents(15_000),
            exercisePricePerShareCents: cents(8_500),
            sharesSoldMicros: 100_000_000, // 100 sh -> $6,500 ord inc
            proceedsCents: cents(1_500_000),
            reported1099BCostBasisCents: cents(850_000),
            ordinaryIncomeIncludedInW2Box1Ind: false,
          }),
        ],
      },
    });
    const depRes = calculateReturn(depInput);
    const expectedDepStd = Math.min(
      r2026.standardDeduction.baseByStatus.SINGLE.value,
      Math.max(
        r2026.standardDeduction.dependentMinimumDollars.value,
        6_500 + r2026.standardDeduction.dependentEarnedIncomeAddonDollars.value
      )
    );
    expect(depRes.forms.pass3.standardDeductionDollars).toBe(expectedDepStd);

    // 2. Schedule 8812 ACTC counts Line 8k as earned income
    const actcRes = calculateReturn(
      makeBaseInput({
        dependents: [
          {
            dep_ref: 'dep_1',
            relationshipCd: 'CHILD',
            ageTierTaxYearEnd: 'under_17',
            monthsLivedInHome: 12,
            usCitizenOrResidentInd: true,
            hasValidWorkSsnInd: true,
            providedOwnHalfSupportInd: false,
          },
        ],
        income: {
          w2: [],
          interest1099: [],
          dividends1099: [],
          esppDispositions: [
            makeDisp({
              espp_ref: esppRef('espp_actc'),
              dateOptionGranted: '2025-01-01',
              dateOptionExercised: '2025-06-01',
              dateSold: '2025-12-01',
              grantDateFmvPerShareCents: cents(10_000),
              exerciseDateFmvPerShareCents: cents(20_000),
              exercisePricePerShareCents: cents(8_500),
              sharesSoldMicros: 100_000_000, // 100 sh -> $11,500 ord inc
              proceedsCents: cents(2_000_000),
              reported1099BCostBasisCents: cents(850_000),
              ordinaryIncomeIncludedInW2Box1Ind: false,
            }),
          ],
        },
      })
    );
    expect(actcRes.forms.schedule8812.additionalChildTaxCreditLine28Dollars).toBeGreaterThan(0);

    // 3. Form 8959 exempts Line 8k from Medicare wages; Form 8960 raises MAGI without raising NII
    const surtaxRes = calculateReturn(
      makeBaseInput({
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(19_000_000), // $190,000
              box5MedicareWagesCents: cents(19_000_000),
            },
          ],
          interest1099: [],
          dividends1099: [],
          esppDispositions: [
            makeDisp({
              espp_ref: esppRef('espp_surtax'),
              payer_ref: payerRef('brok_1'),
              dateOptionGranted: '2025-01-01',
              dateOptionExercised: '2025-06-01',
              dateSold: '2025-12-01',
              grantDateFmvPerShareCents: cents(10_000),
              exerciseDateFmvPerShareCents: cents(18_000),
              exercisePricePerShareCents: cents(10_000),
              sharesSoldMicros: 1_000_000_000, // 1,000 sh -> $80,000 ord inc
              proceedsCents: cents(19_000_000), // $190k -> $10k cap gain
              reported1099BCostBasisCents: cents(10_000_000),
              ordinaryIncomeIncludedInW2Box1Ind: false,
            }),
          ],
        },
      })
    );
    expect(surtaxRes.forms.form8959.isAttached).toBe(false);
    expect(surtaxRes.forms.form8959.totalAdditionalMedicareTaxLine18Dollars).toBe(0);
    // MAGI = $190k W-2 + $80k Line 8k + $10k cap gain = $280k (> $200k Single NIIT threshold by $80k)
    expect(surtaxRes.forms.form8960.magiWithForm2555AddBackDollars).toBe(280_000);
    expect(surtaxRes.forms.form8960.netInvestmentIncomeDollars).toBe(10_000);
    expect(surtaxRes.forms.form8960.netInvestmentIncomeTaxLine17Dollars).toBe(380);

    // 4. Form 8582 PAL MAGI includes Line 8k, phasing out the $25,000 active rental allowance
    const palRes = calculateReturn(
      makeBaseInput({
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(9_500_000), // $95,000
            },
          ],
          interest1099: [],
          dividends1099: [],
          scheduleERentals: [
            {
              rental_ref: rentalRef('rent_1'),
              owner: 'TAXPAYER',
              propertyType: 'SINGLE_FAMILY',
              fairRentalDays: 365,
              personalUseDays: 0,
              activeParticipationInd: true,
              realEstateProfessionalInd: false,
              rentsReceivedCents: cents(1_000_000),
              repairsCents: cents(3_500_000), // -$25,000 loss
            },
          ],
          esppDispositions: [
            makeDisp({
              espp_ref: esppRef('espp_pal'),
              dateOptionGranted: '2025-01-01',
              dateOptionExercised: '2025-06-01',
              dateSold: '2025-12-01',
              grantDateFmvPerShareCents: cents(10_000),
              exerciseDateFmvPerShareCents: cents(12_000),
              exercisePricePerShareCents: cents(10_000),
              sharesSoldMicros: 1_000_000_000, // 1,000 sh -> $20,000 ord inc (MAGI $115k)
              proceedsCents: cents(12_000_000), // $0 cap gain
              reported1099BCostBasisCents: cents(10_000_000),
              ordinaryIncomeIncludedInW2Box1Ind: false,
            }),
          ],
        },
      })
    );
    // $25k allowance reduced by 50% of ($115k - $100k) = $7,500 -> $17,500 allowed, $7,500 suspended
    expect(palRes.forms.form8582.modifiedAgiForPalDollars).toBe(115_000);
    expect(palRes.forms.form8582.specialAllowanceMaxDollars).toBe(17_500);
    expect(palRes.forms.form8582.allowablePassiveLossDollars).toBe(17_500);
    expect(palRes.forms.form8582.suspendedPassiveLossCarryforwardOutDollars).toBe(7_500);
  });

  it('preserves order invariance across shuffled income.esppDispositions', () => {
    const d1 = makeDisp({ espp_ref: esppRef('espp_a'), proceedsCents: cents(150_000) });
    const d2 = makeDisp({
      espp_ref: esppRef('espp_b'),
      dateOptionGranted: '2025-01-01',
      dateOptionExercised: '2025-06-01',
      dateSold: '2025-12-01',
      proceedsCents: cents(140_000),
      ordinaryIncomeIncludedInW2Box1Ind: true,
      w2Box1ReportedOrdinaryIncomeCents: cents(35_000),
    });

    const a = calculateReturn(
      makeBaseInput({
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(10_000_000),
            },
          ],
          interest1099: [],
          dividends1099: [],
          esppDispositions: [d1, d2],
        },
      })
    );
    const b = calculateReturn(
      makeBaseInput({
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(10_000_000),
            },
          ],
          interest1099: [],
          dividends1099: [],
          esppDispositions: [d2, d1],
        },
      })
    );

    expect(a.forms).toEqual(b.forms);
    expect(a.hashes).toEqual(b.hashes);
    expect(computeEsppTier1(makeBaseInput({ income: { w2: [], interest1099: [], dividends1099: [], esppDispositions: [d2, d1] } })).dispositions.map((d) => d.espp_ref)).toEqual(['espp_a', 'espp_b']);
  });
});
