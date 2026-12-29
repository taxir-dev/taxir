import {
  SCHEMA_VERSION,
  cents,
  employerRef,
  gift8283Ref,
  isoRef,
  payerRef,
  trumpAccountRef,
  w2Ref,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { calculateReturn } from '../src/index.js';

function baseInput(raw: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInputRaw {
  return {
    schemaVersion: SCHEMA_VERSION,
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
  };
}

describe('Wave 7 — Forms 3921, 8801, 4952, 8283 & 4547', () => {
  describe('Form 3921 — ISO AMT Preference, Disqualifying Disposition & Basis Reversal', () => {
    it('adds Form 6251 Line 2i AMT spread for held ISO exercises and triggers AMT', () => {
      const result = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                owner: 'TAXPAYER',
                box1WagesCents: cents(25_000_000), // $250,000
                box2FedTaxWithheldCents: cents(4_000_000),
              },
            ],
            isoExercises: [
              {
                iso_ref: isoRef('iso_held_1'),
                employer_ref: employerRef('emp_1'),
                owner: 'TAXPAYER',
                dateOptionGranted: '2023-03-01',
                dateOptionExercised: '2026-04-01',
                exercisePricePerShareCents: cents(1_000), // $10
                exerciseDateFmvPerShareCents: cents(11_000), // $110 -> $100 spread
                sharesTransferredMicros: 2_000_000_000, // 2,000 shares -> $200,000 spread
                isDisposedInTaxYearInd: false,
              },
            ],
          },
        })
      );

      expect(result.attachedForms).toContain('F3921');
      expect(result.attachedForms).toContain('F6251');
      expect(result.forms.form3921?.isAttached).toBe(true);
      expect(result.forms.form3921?.totalAmtPreferenceLine2iDollars).toBe(200_000);
      expect(result.forms.form3921?.totalAmtDispositionAdjustmentLine2kDollars).toBe(0);
      expect(result.forms.form6251?.isoAmtPreferenceLine2iDollars).toBe(200_000);
      expect(result.forms.form6251?.amtTaxLine11Dollars).toBeGreaterThan(0);
      expect(result.forms.schedule2.line1AmtTaxDollars).toBe(result.forms.form6251?.amtTaxLine11Dollars);
    });

    it('treats same-year exercise+sale as disqualifying with $0 Line 2i, unreported Schedule 1 Line 8k, and Form 8949 code B', () => {
      const result = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                owner: 'TAXPAYER',
                box1WagesCents: cents(10_000_000),
              },
            ],
            isoExercises: [
              {
                iso_ref: isoRef('iso_dq_1'),
                payer_ref: payerRef('brk_1'),
                owner: 'TAXPAYER',
                dateOptionGranted: '2023-01-15',
                dateOptionExercised: '2026-02-01',
                exercisePricePerShareCents: cents(1_000), // $10
                exerciseDateFmvPerShareCents: cents(4_000), // $40 -> $30 spread
                sharesTransferredMicros: 1_000_000_000, // 1,000 shares -> $30,000 spread
                isDisposedInTaxYearInd: true,
                dateSold: '2026-06-01',
                proceedsCents: cents(5_000_000), // $50,000 proceeds -> $30k ord + $10k STCG
                receivedForm1099BInd: true,
                basisReportedToIrsInd: true,
                reported1099BCostBasisCents: cents(1_000_000), // $10k basis reported on 1099-B
                ordinaryIncomeIncludedInW2Box1Ind: false,
              },
            ],
          },
        })
      );

      const lot = result.forms.form3921!.lots[0]!;
      expect(lot.dispositionType).toBe('DISQUALIFYING');
      expect(lot.amtPreferenceLine2iDollars).toBe(0);
      expect(lot.ordinaryIncomeDollars).toBe(30_000);
      expect(lot.schedule1Line8kAdditionDollars).toBe(30_000);
      expect(lot.capitalGainOrLossDollars).toBe(10_000);
      expect(lot.form8949BoxCategory).toBe('A');
      expect(lot.form8949AdjustmentCodes).toContain('B');
      expect(result.forms.schedule1.line8kStockOptionsDollars).toBe(30_000);
      expect(result.forms.form6251.isoAmtPreferenceLine2iDollars ?? 0).toBe(0);
      expect(result.forms.scheduleD.combinedNetGainOrLossDollars).toBe(10_000);
      expect(result.attachedForms).toContain('F8949');
      expect(result.attachedForms).toContain('SCH_D');
    });

    it('reverses prior-year AMT basis on Form 6251 Line 2k for qualifying disposition', () => {
      const result = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                owner: 'TAXPAYER',
                box1WagesCents: cents(30_000_000),
              },
            ],
            isoExercises: [
              {
                iso_ref: isoRef('iso_qual_1'),
                payer_ref: payerRef('brk_1'),
                owner: 'TAXPAYER',
                dateOptionGranted: '2022-01-10',
                dateOptionExercised: '2024-02-15',
                exercisePricePerShareCents: cents(2_000), // $20
                exerciseDateFmvPerShareCents: cents(12_000), // $120 -> $100 spread
                sharesTransferredMicros: 500_000_000, // 500 shares -> $50,000 spread
                isDisposedInTaxYearInd: true,
                dateSold: '2026-03-01',
                proceedsCents: cents(7_500_000), // $75,000 proceeds -> $65,000 LTCG
                receivedForm1099BInd: true,
                basisReportedToIrsInd: true,
                reported1099BCostBasisCents: cents(1_000_000), // $10,000 exercise cost
                exercisedInPriorYearAmtBasisAlreadyRecognizedInd: true,
              },
            ],
          },
        })
      );

      const lot = result.forms.form3921!.lots[0]!;
      expect(lot.dispositionType).toBe('QUALIFYING');
      expect(lot.ordinaryIncomeDollars).toBe(0);
      expect(lot.capitalGainOrLossDollars).toBe(65_000);
      expect(lot.amtDispositionAdjustmentLine2kDollars).toBe(-50_000);
      expect(result.forms.form6251.isoDispositionAdjustmentLine2kDollars).toBe(-50_000);
      expect(result.forms.scheduleD.netLongTermGainOrLossDollars).toBe(65_000);
    });

    it('is order-invariant across arbitrary isoExercises permutations', () => {
      fc.assert(
        fc.property(fc.boolean(), (swap) => {
          const lotA = {
            iso_ref: isoRef('iso_a'),
            owner: 'TAXPAYER' as const,
            dateOptionGranted: '2023-01-01',
            dateOptionExercised: '2026-02-01',
            exercisePricePerShareCents: cents(1_000),
            exerciseDateFmvPerShareCents: cents(6_000),
            sharesTransferredMicros: 100_000_000,
            isDisposedInTaxYearInd: false,
          };
          const lotB = {
            iso_ref: isoRef('iso_b'),
            owner: 'TAXPAYER' as const,
            dateOptionGranted: '2023-01-01',
            dateOptionExercised: '2026-03-01',
            exercisePricePerShareCents: cents(500),
            exerciseDateFmvPerShareCents: cents(2_500),
            sharesTransferredMicros: 200_000_000,
            isDisposedInTaxYearInd: false,
          };
          const r1 = calculateReturn(
            baseInput({ income: { w2: [], isoExercises: swap ? [lotB, lotA] : [lotA, lotB] } })
          );
          const r2 = calculateReturn(
            baseInput({ income: { w2: [], isoExercises: [lotA, lotB] } })
          );
          expect(r1.forms.form3921).toEqual(r2.forms.form3921);
          expect(r1.hashes.draftHash).toBe(r2.hashes.draftHash);
        }),
        { numRuns: 10 }
      );
    });
  });

  describe('Form 8801 — Minimum Tax Credit & Carryforward', () => {
    it('isolates deferral AMT from direct exclusion AMT, caps credit at regular tax - TMT, and flows to Schedule 3 Line 6b', () => {
      const result = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                owner: 'TAXPAYER',
                box1WagesCents: cents(18_000_000), // $180,000
              },
            ],
          },
          form8801: {
            priorYearAmtPaidCents: cents(2_500_000), // $25,000
            priorYearExclusionItemsAmtCents: cents(500_000), // $5,000 exclusion -> $20,000 deferral
            priorYearMinimumTaxCreditCarryforwardCents: cents(1_000_000), // $10,000 CF -> $30,000 total MTC
          },
        })
      );

      const f8801 = result.forms.form8801!;
      expect(result.attachedForms).toContain('F8801');
      expect(f8801.isAttached).toBe(true);
      expect(f8801.line10ExclusionItemsAmtDollars).toBe(5_000);
      expect(f8801.line12NetDeferralAmtDollars).toBe(20_000);
      expect(f8801.line21TotalAvailableMtcDollars).toBe(30_000);
      const expectedLim = Math.max(
        0,
        result.forms.f1040.line16Tax - result.forms.form6251.tentativeMinimumTaxDollars
      );
      expect(f8801.line24TaxLimitationDollars).toBe(expectedLim);
      expect(f8801.allowableCreditLine25Dollars).toBe(Math.min(30_000, expectedLim));
      expect(f8801.carryforwardOutLine26Dollars).toBe(30_000 - f8801.allowableCreditLine25Dollars);
      expect(result.forms.schedule3.line6bMinimumTaxCreditDollars).toBe(
        f8801.allowableCreditLine25Dollars
      );
      expect(result.forms.schedule3.line8TotalNonrefundableCreditsDollars).toBe(
        f8801.allowableCreditLine25Dollars
      );
    });

    it('computes Part I exclusion-item AMT using prior-year 2024 vs 2025 AMT parameters', () => {
      const makeInput = (taxYear: 2025 | 2026, priorYearTaxYear: 2024 | 2025) =>
        baseInput({
          taxYear,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                owner: 'TAXPAYER',
                box1WagesCents: cents(20_000_000),
              },
            ],
          },
          form8801: {
            priorYearTaxYear,
            priorYearAmtPaidCents: cents(3_000_000),
            priorYearTaxableIncomeBeforeExemptionCents: cents(20_000_000), // $200,000
            priorYearExclusionAdjustmentsCents: cents(5_000_000), // $50,000 SALT -> $250,000 AMTI
            priorYearRegularTaxAfterFtcCents: cents(3_800_000), // $38,000
            priorYearFilingStatus: 'SINGLE',
          },
        });

      const r2025 = calculateReturn(makeInput(2025, 2024));
      const r2026 = calculateReturn(makeInput(2026, 2025));

      // 2024 SINGLE exemption $85,700 -> excess $164,300 * 26% = $42,718 - $38,000 = $4,718
      expect(r2025.forms.form8801?.line10ExclusionItemsAmtDollars).toBe(4_718);
      // 2025 SINGLE exemption $88,100 -> excess $161,900 * 26% = $42,094 - $38,000 = $4,094
      expect(r2026.forms.form8801?.line10ExclusionItemsAmtDollars).toBe(4_094);
    });
  });

  describe('Form 4952 — Investment Interest, Line 4g Election, AMT Line 2c & Form 8960', () => {
    it('routes prior carryforward, Line 4g QD election to Schedule D Tax Worksheet, AMT Line 2c, and Form 8960 NII', () => {
      const result = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                owner: 'TAXPAYER',
                box1WagesCents: cents(30_000_000), // $300,000
              },
            ],
            interest1099: [
              {
                payer_ref: payerRef('int_1'),
                owner: 'TAXPAYER',
                box1InterestIncomeCents: cents(500_000), // $5,000 taxable interest
                box9SpecifiedPrivateActivityBondInterestCents: cents(400_000), // $4,000 PAB interest
              },
            ],
            dividends1099: [
              {
                payer_ref: payerRef('div_1'),
                owner: 'TAXPAYER',
                box1aOrdinaryDividendsCents: cents(2_000_000), // $20,000 ordinary
                box1bQualifiedDividendsCents: cents(1_800_000), // $18,000 qualified ($2k non-qual)
              },
            ],
          },
          deductions: {
            method: 'ITEMIZED',
            itemized: {
              stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
              mortgageInterestLine8aCents: cents(1_500_000),
              investmentInterestCents: cents(1_000_000), // $10,000 current year
            },
          },
          investmentInterest4952: {
            priorYearDisallowedInvestmentInterestCents: cents(500_000), // $5,000 CF -> $15,000 Line 3
            electQualifiedDividendsAndLtcgCents: cents(600_000), // $6,000 Line 4g election
          },
        })
      );

      const f4952 = result.forms.form4952!;
      expect(result.attachedForms).toContain('F4952');
      expect(f4952.isAttached).toBe(true);
      expect(f4952.line3TotalInvestmentInterestDollars).toBe(15_000);
      expect(f4952.line4cNetNonQualifiedInvestmentIncomeDollars).toBe(7_000); // $5k int + $2k non-qual div
      expect(f4952.line4gElectedQualifiedDividendsAndLtcgDollars).toBe(6_000);
      expect(f4952.line6NetInvestmentIncomeDollars).toBe(13_000);
      expect(f4952.line8DeductibleInvestmentInterestDollars).toBe(13_000);
      expect(f4952.line7DisallowedCarryforwardOutDollars).toBe(2_000);
      // AMT adds $4,000 PAB interest -> AMT Line 6 = $17,000 -> AMT Line 8 = $15,000 -> Line 2c = -$2,000
      expect(f4952.amtLine6NetInvestmentIncomeDollars).toBe(17_000);
      expect(f4952.amtLine8DeductibleInvestmentInterestDollars).toBe(15_000);
      expect(f4952.amtAdjustmentLine2cDollars).toBe(-2_000);
      expect(result.forms.scheduleA.deductibleInvestmentInterestDollars).toBe(13_000);
      expect(result.forms.form6251.investmentInterestAmtAdjustmentLine2cDollars).toBe(-2_000);
      expect(result.forms.f1040.taxComputationMethod).toBe('SCHEDULE_D_TAX_WORKSHEET');
      // Form 8960 NII = $5k interest + $20k ord div - $13k deductible inv int = $12,000
      expect(result.forms.form8960.netInvestmentIncomeDollars).toBe(12_000);
    });
  });

  describe('Form 8283 — Noncash Charity (> $500), Bargain Sale, Buckets & 0.5% Floor', () => {
    it('classifies Section A/B, prorates bargain sales, zeroes poor-condition clothing, applies 50%/30%/20% buckets and TY 2026 0.5% floor vs TY 2025', () => {
      const makeInput = (taxYear: 2025 | 2026) =>
        baseInput({
          taxYear,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                owner: 'TAXPAYER',
                box1WagesCents: cents(10_000_000), // $100,000 AGI
              },
            ],
          },
          deductions: {
            method: 'ITEMIZED',
            itemized: {
              mortgageInterestLine8aCents: cents(1_000_000),
            },
          },
          noncashCharity8283: [
            {
              gift_8283_ref: gift8283Ref('g_stock_pub'),
              donee_ref: payerRef('ch_1'),
              propertyCategory: 'PUBLICLY_TRADED_SECURITIES',
              doneeType: 'PUBLIC_CHARITY_50PCT',
              holdingPeriod: 'LONG_TERM',
              dateContributed: `${taxYear}-05-01`,
              donorCostOrAdjustedBasisCents: cents(200_000),
              fairMarketValueCents: cents(1_000_000), // $10,000 -> Section A (public stock exception), 30% bucket
            },
            {
              gift_8283_ref: gift8283Ref('g_art_b'),
              donee_ref: payerRef('ch_2'),
              propertyCategory: 'ART_COLLECTIBLES',
              doneeType: 'PUBLIC_CHARITY_50PCT',
              holdingPeriod: 'SHORT_TERM_OR_ORDINARY',
              dateContributed: `${taxYear}-06-01`,
              donorCostOrAdjustedBasisCents: cents(800_000), // $8k basis
              fairMarketValueCents: cents(1_200_000), // $12k FMV
              bargainSaleAmountReceivedCents: cents(300_000), // $3k received -> $9k net FMV, prorated basis $6k -> 50% bucket
              hasQualifiedAppraisalInd: true,
            },
            {
              gift_8283_ref: gift8283Ref('g_clothes_bad'),
              donee_ref: payerRef('ch_3'),
              propertyCategory: 'CLOTHING_HOUSEHOLD',
              doneeType: 'PUBLIC_CHARITY_50PCT',
              holdingPeriod: 'SHORT_TERM_OR_ORDINARY',
              dateContributed: `${taxYear}-07-01`,
              donorCostOrAdjustedBasisCents: cents(100_000),
              fairMarketValueCents: cents(80_000),
              isGoodUsedConditionOrBetterInd: false, // $0 deduction
            },
          ],
        });

      const r2025 = calculateReturn(makeInput(2025));
      const r2026 = calculateReturn(makeInput(2026));

      expect(r2026.attachedForms).toContain('F8283');
      const f8283 = r2026.forms.form8283!;
      expect(f8283.sectionACount).toBe(2); // public stock + clothes
      expect(f8283.sectionBCount).toBe(1); // art > $5,000
      expect(f8283.bucket30PctDollars).toBe(10_000);
      expect(f8283.bucket50PctDollars).toBe(6_000);
      expect(f8283.bucket20PctDollars).toBe(0);
      expect(f8283.totalDeductibleDollars).toBe(16_000);

      // TY 2025: no 0.5% floor -> full $16,000 deducted
      expect(r2025.forms.scheduleA.charitableFloorDollars).toBe(0);
      expect(r2025.forms.scheduleA.deductibleCharitableDollars).toBe(16_000);
      // TY 2026: OBBBA 0.5% floor on $100k AGI = $500 -> $15,500 deducted
      expect(r2026.forms.scheduleA.charitableFloorDollars).toBe(500);
      expect(r2026.forms.scheduleA.deductibleCharitableDollars).toBe(15_500);
    });
  });

  describe('Form 4547 — Trump Accounts (Strictly Informational)', () => {
    it('is disabled in TY 2025 and enabled in TY 2026 with pilot/annual/§128 caps while leaving Form 1040 unchanged', () => {
      const accounts = [
        {
          trump_account_ref: trumpAccountRef('ta_1'),
          owner: 'TAXPAYER' as const,
          beneficiaryUnder18AtYearEndInd: true,
          hasValidWorkSsnInd: true,
          bornInPilotWindow2025To2028Ind: true,
          isUsCitizenInd: true,
          electsInitialAccountEstablishmentInd: true,
          electsSection6434PilotContributionInd: true,
          priorSection6434ElectionMadeInd: false,
          annualPrivateContributionCents: cents(350_000), // $3,500
          employerSection128ContributionCents: cents(300_000), // $3,000 ($500 over §128 $2.5k cap; total $6.5k = $1.5k over $5k cap)
          qualifiedGeneralContributionCents: cents(100_000), // $1,000 exempt
        },
        {
          trump_account_ref: trumpAccountRef('ta_2'),
          owner: 'TAXPAYER' as const,
          beneficiaryUnder18AtYearEndInd: true,
          hasValidWorkSsnInd: false, // disqualifies §6434 pilot
          bornInPilotWindow2025To2028Ind: true,
          isUsCitizenInd: true,
          electsInitialAccountEstablishmentInd: true,
          electsSection6434PilotContributionInd: true,
          priorSection6434ElectionMadeInd: false,
          annualPrivateContributionCents: cents(100_000),
          employerSection128ContributionCents: cents(0),
          qualifiedGeneralContributionCents: cents(0),
        },
      ];

      const base2026 = baseInput({
        taxYear: 2026,
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              owner: 'TAXPAYER',
              box1WagesCents: cents(8_500_000),
              box2FedTaxWithheldCents: cents(1_000_000),
            },
          ],
        },
      });
      const r2026Without = calculateReturn(base2026);
      const r2026With = calculateReturn({ ...base2026, trumpAccounts4547: accounts });
      const r2025With = calculateReturn({
        ...base2026,
        taxYear: 2025,
        trumpAccounts4547: accounts,
      });

      // Strictly informational: zero change to Form 1040 tax/payments/refund/owe
      expect(r2026With.forms.f1040.line24TotalTax).toBe(r2026Without.forms.f1040.line24TotalTax);
      expect(r2026With.forms.f1040.line33TotalPayments).toBe(
        r2026Without.forms.f1040.line33TotalPayments
      );
      expect(r2026With.forms.f1040.line34Overpaid).toBe(r2026Without.forms.f1040.line34Overpaid);
      expect(r2026With.forms.f1040.line37AmountYouOwe).toBe(
        r2026Without.forms.f1040.line37AmountYouOwe
      );

      expect(r2026With.attachedForms).toContain('F4547');
      const f2026 = r2026With.forms.form4547!;
      expect(f2026.enabledForTaxYear).toBe(true);
      expect(f2026.eligiblePilotCount).toBe(1);
      expect(f2026.ineligiblePilotCount).toBe(1);
      expect(f2026.totalPilotContributionsDollars).toBe(1_000);
      expect(f2026.totalExcessContributionsDollars).toBe(1_500);
      expect(f2026.totalEmployerExcessOverCapDollars).toBe(500);
      expect(f2026.accounts[0]?.qualifiedGeneralContributionExemptDollars).toBe(1_000);

      const f2025 = r2025With.forms.form4547!;
      expect(f2025.enabledForTaxYear).toBe(false);
      expect(f2025.eligiblePilotCount).toBe(0);
      expect(f2025.ineligiblePilotCount).toBe(2);
      expect(f2025.totalPilotContributionsDollars).toBe(0);
      expect(f2025.totalExcessContributionsDollars).toBe(0);
      expect(f2025.totalEmployerExcessOverCapDollars).toBe(0);
    });
  });
});
