import {
  SCHEMA_VERSION,
  bizRef,
  cents,
  depAssetRef,
  employerRef,
  homeOfficeRef,
  payerRef,
  propDispRef,
  rateBps,
  rentalRef,
  w2Ref,
  wholeDollars,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  FORM_4562_MID_MONTH_MULTIPLIERS_SCALED,
  MACRS_RATE_SCALE,
  PUB_946_5YR_MID_QUARTER,
  PUB_946_TABLE_A14_150DB_HALF_YEAR,
  PUB_946_TABLE_A1_HALF_YEAR,
  PUB_946_TABLE_A7A_39_YR_YEAR1,
  PUB_946_TABLE_A7A_39_YR_YEAR40,
  applyDispositionProrationScaled,
  calculateReturn,
  computeDirectStraightLineMacrsDollars,
  computeForm6251Tier2,
  getMacrsAnnualRateScaled,
} from '../src/index.js';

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

describe('Wave 5 — MACRS Tables, Form 4562, Form 8829, and Form 4797', () => {
  describe('MACRS Pub. 946 Tables & Disposition Proration', () => {
    it('all tabulated Pub. 946 Table A-1, A-14, 5-yr MQ A-2..A-5, and A-7a rates sum to 100.000%', () => {
      for (const rates of Object.values(PUB_946_TABLE_A1_HALF_YEAR)) {
        const sum = rates.reduce((a, b) => a + b, 0);
        expect(sum).toBe(Number(MACRS_RATE_SCALE));
      }
      for (const rates of Object.values(PUB_946_TABLE_A14_150DB_HALF_YEAR)) {
        const sum = rates.reduce((a, b) => a + b, 0);
        expect(sum).toBe(Number(MACRS_RATE_SCALE));
      }
      for (const rates of Object.values(PUB_946_5YR_MID_QUARTER)) {
        const sum = rates.reduce((a, b) => a + b, 0);
        expect(sum).toBe(Number(MACRS_RATE_SCALE));
      }
      for (let m = 1; m <= 12; m++) {
        const total =
          PUB_946_TABLE_A7A_39_YR_YEAR1[m - 1]! +
          38 * 2_564 +
          PUB_946_TABLE_A7A_39_YR_YEAR40[m - 1]!;
        expect(total).toBe(Number(MACRS_RATE_SCALE));
      }
    });

    it('prorates Year 1 MID_MONTH same-year dispositions relative to remaining half-months', () => {
      // Placed in service month 4 (y1HalfMonths = 25 - 8 = 17 half-months); disposed month 10 (held = 6 months = 12 half-months).
      const y1Rate = getMacrsAnnualRateScaled({
        recoveryClass: '27_5_YR',
        method: 'GDS_SL',
        convention: 'MID_MONTH',
        recoveryYear: 1,
        placedInServiceMonth: 4,
      });
      const prorated = applyDispositionProrationScaled({
        fullYearRateScaled: y1Rate,
        convention: 'MID_MONTH',
        recoveryYear: 1,
        placedInServiceMonth: 4,
        disposedMonth: 10,
        isFinalTableYear: false,
      });
      // Expected: y1Rate * 12 / 17 rounded half-up (NOT y1Rate * 6 / 12)
      const expected = (y1Rate * 12n + 8n) / 17n;
      expect(prorated).toBe(expected);
      expect(prorated).toBeGreaterThan((y1Rate * 6n) / 12n);
    });

    it('gives $0 depreciation for personal property placed and disposed in the same year', () => {
      const rate = getMacrsAnnualRateScaled({
        recoveryClass: '5_YR',
        method: 'GDS_200DB',
        convention: 'HALF_YEAR',
        recoveryYear: 1,
        placedInServiceMonth: 3,
      });
      expect(
        applyDispositionProrationScaled({
          fullYearRateScaled: rate,
          convention: 'HALF_YEAR',
          recoveryYear: 1,
          placedInServiceMonth: 3,
          disposedMonth: 11,
          isFinalTableYear: false,
        })
      ).toBe(0n);
    });
  });

  describe('Form 4562 — § 179, Bonus, Mid-Quarter, Listed Property, § 280F & AMT Line 2l', () => {
    it('applies OBBBA 100% bonus vs legacy pre-Jan-20-2025 bonus (40% TY 2025 vs 20% TY 2026)', () => {
      const makeReturn = (taxYear: 2025 | 2026, acquiredBeforeJan202025Ind: boolean) =>
        calculateReturn(
          baseInput({
            taxYear,
            income: {
              scheduleC: [
                {
                  biz_ref: bizRef('biz_1'),
                  principalBusinessActivityCd: '541511',
                  grossReceiptsCents: cents(20_000_000),
                },
              ],
            },
            depreciation4562: {
              assets: [
                {
                  dep_asset_ref: depAssetRef('asset_1'),
                  activityType: 'SCHEDULE_C',
                  biz_ref: bizRef('biz_1'),
                  recoveryClass: '5_YR',
                  placedInServiceYear: taxYear,
                  placedInServiceMonth: 6,
                  costBasisCents: cents(10_000_000),
                  acquiredBeforeJan202025Ind,
                },
              ],
            },
          })
        );

      const obbba2025 = makeReturn(2025, false);
      expect(obbba2025.forms.form4562?.totalBonusDepreciationDollars).toBe(100_000);
      expect(obbba2025.forms.form4562?.totalMacrsDepreciationDollars).toBe(0);
      expect(obbba2025.forms.form4562?.amtDepreciationAdjustmentLine2lDollars).toBe(0);

      const legacy2025 = makeReturn(2025, true);
      // 40% bonus = $40,000; remaining $60,000 * 20% HY = $12,000 -> total $52,000; bonus asset -> $0 AMT 2l
      expect(legacy2025.forms.form4562?.totalBonusDepreciationDollars).toBe(40_000);
      expect(legacy2025.forms.form4562?.totalMacrsDepreciationDollars).toBe(12_000);
      expect(legacy2025.forms.form4562?.amtDepreciationAdjustmentLine2lDollars).toBe(0);

      const legacy2026 = makeReturn(2026, true);
      // 20% bonus = $20,000; remaining $80,000 * 20% HY = $16,000 -> total $36,000
      expect(legacy2026.forms.form4562?.totalBonusDepreciationDollars).toBe(20_000);
      expect(legacy2026.forms.form4562?.totalMacrsDepreciationDollars).toBe(16_000);
      expect(legacy2026.forms.scheduleC?.businesses[0]?.form4562DepreciationDollars).toBe(36_000);
    });

    it('triggers automatic Mid-Quarter convention when Q4 basis exceeds 40% and applies AMT Line 2l on non-bonus 200% DB', () => {
      const result = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            scheduleC: [
              {
                biz_ref: bizRef('biz_1'),
                principalBusinessActivityCd: '541511',
                grossReceiptsCents: cents(30_000_000),
              },
            ],
          },
          depreciation4562: {
            electOutBonusClasses: ['5_YR'],
            assets: [
              {
                dep_asset_ref: depAssetRef('a_q1'),
                activityType: 'SCHEDULE_C',
                biz_ref: bizRef('biz_1'),
                recoveryClass: '5_YR',
                placedInServiceYear: 2026,
                placedInServiceMonth: 2,
                costBasisCents: cents(5_000_000),
              },
              {
                dep_asset_ref: depAssetRef('a_q4'),
                activityType: 'SCHEDULE_C',
                biz_ref: bizRef('biz_1'),
                recoveryClass: '5_YR',
                placedInServiceYear: 2026,
                placedInServiceMonth: 11,
                costBasisCents: cents(5_000_000),
              },
            ],
          },
        })
      );

      expect(result.forms.form4562?.usedMidQuarterConvention).toBe(true);
      const q1Asset = result.forms.form4562?.assets.find((a) => a.dep_asset_ref === 'a_q1')!;
      const q4Asset = result.forms.form4562?.assets.find((a) => a.dep_asset_ref === 'a_q4')!;
      // Pub. 946 Table A-2 Q1 = 35% of $50k = $17,500; Table A-5 Q4 = 5% of $50k = $2,500
      expect(q1Asset.conventionUsed).toBe('MID_QUARTER');
      expect(q1Asset.macrsRegularDepreciationDollars).toBe(17_500);
      expect(q4Asset.macrsRegularDepreciationDollars).toBe(2_500);
      expect(result.forms.form4562?.amtDepreciationAdjustmentLine2lDollars).toBeGreaterThan(0);

      // Standalone Form 6251 must match Form 1040 pipeline AMT Line 2l
      const standalone6251 = computeForm6251Tier2({
        input: {
          schemaVersion: SCHEMA_VERSION,
          taxYear: 2026,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [],
            interest1099: [],
            dividends1099: [],
            retirement1099R: [],
            ssa1099: [],
            form1099G: [],
            gamblingW2G: [],
            scheduleC: [
              {
                biz_ref: bizRef('biz_1'),
                owner: 'TAXPAYER',
                principalBusinessActivityCd: '541511',
                accountingMethod: 'CASH',
                required1099FiledInd: true,
                statutoryEmployeeInd: false,
                grossReceiptsCents: cents(30_000_000),
                returnsAndAllowancesCents: cents(0),
                costOfGoodsSoldCents: cents(0),
                otherIncomeCents: cents(0),
                advertisingExpensesCents: cents(0),
                carAndTruckExpensesCents: cents(0),
                contractLaborExpensesCents: cents(0),
                insuranceExpensesCents: cents(0),
                interestExpensesCents: cents(0),
                legalAndProfessionalExpensesCents: cents(0),
                officeExpensesCents: cents(0),
                rentOrLeaseExpensesCents: cents(0),
                repairsAndMaintenanceCents: cents(0),
                suppliesExpensesCents: cents(0),
                taxesAndLicensesExpensesCents: cents(0),
                travelAndMealsDeductibleCents: cents(0),
                utilitiesExpensesCents: cents(0),
                wagesPaidExpenseCents: cents(0),
                otherExpensesCents: cents(0),
                simplifiedHomeOfficeSqFt: 0,
                isSstbInd: false,
                materialParticipationInd: true,
                w2WagesPaidForQbiCents: cents(0),
                ubiaQualifiedPropertyCents: cents(0),
                priorYearQbiLossCarryforwardCents: cents(0),
              },
            ],
            scheduleERentals: [],
            esppDispositions: [],
          },
          deductions: {
            method: 'STANDARD',
            nonItemizerCashCharitableContributionsCents: cents(0),
            qualifyingPublicCharityCashOnlyAttested: false,
          },
          payments: {
            estimatedTaxPaymentsCents: cents(0),
            appliedPriorYearOverpaymentCents: cents(0),
            extensionPaymentCents: cents(0),
            otherFederalWithholdingCents: cents(0),
          },
          depreciation4562: {
            assets: [
              {
                dep_asset_ref: depAssetRef('a_q1'),
                activityType: 'SCHEDULE_C',
                biz_ref: bizRef('biz_1'),
                recoveryClass: '5_YR',
                convention: 'AUTO',
                placedInServiceYear: 2026,
                placedInServiceMonth: 2,
                costBasisCents: cents(5_000_000),
                businessUseBps: rateBps(10_000),
                listedPropertyType: 'NONE',
                electSection179Cents: cents(0),
                isSection179EligibleInd: true,
                acquiredBeforeJan202025Ind: false,
                electOutBonusInd: false,
                priorDepreciationAllowedCents: cents(0),
                disposedInCurrentYearInd: false,
              },
              {
                dep_asset_ref: depAssetRef('a_q4'),
                activityType: 'SCHEDULE_C',
                biz_ref: bizRef('biz_1'),
                recoveryClass: '5_YR',
                convention: 'AUTO',
                placedInServiceYear: 2026,
                placedInServiceMonth: 11,
                costBasisCents: cents(5_000_000),
                businessUseBps: rateBps(10_000),
                listedPropertyType: 'NONE',
                electSection179Cents: cents(0),
                isSection179EligibleInd: true,
                acquiredBeforeJan202025Ind: false,
                electOutBonusInd: false,
                priorDepreciationAllowedCents: cents(0),
                disposedInCurrentYearInd: false,
              },
            ],
            priorYearSection179CarryoverCents: cents(0),
            electOutBonusClasses: ['5_YR'],
            priorYearMacrsContinuingCents: cents(0),
            forceMidQuarterConventionInd: false,
          },
        },
      });
      expect(standalone6251.depreciationAdjustmentLine2lDollars).toBe(
        result.forms.form4562?.amtDepreciationAdjustmentLine2lDollars
      );
      expect(result.forms.form6251?.depreciationAdjustmentLine2lDollars).toBe(
        result.forms.form4562?.amtDepreciationAdjustmentLine2lDollars
      );
    });

    it('prevents carried-forward § 179 from double-dipping into bonus/MACRS basis', () => {
      const result = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            scheduleC: [
              { biz_ref: bizRef('biz_1'), principalBusinessActivityCd: '541511', grossReceiptsCents: cents(3_000_000),
              },
            ],
          },
          depreciation4562: {
            assets: [
              {
                dep_asset_ref: depAssetRef('eq_1'),
                activityType: 'SCHEDULE_C',
                biz_ref: bizRef('biz_1'),
                recoveryClass: '5_YR',
                placedInServiceYear: 2026,
                placedInServiceMonth: 3,
                costBasisCents: cents(8_000_000),
                electSection179Cents: cents(8_000_000),
              },
            ],
          },
        })
      );
      // Tentative Line 9 § 179 = $80k; Line 11 business income limit = $30k -> $30k allowed, $50k carried forward.
      // Basis remaining after tentative § 179 ($80k) = $0 -> bonus = $0, MACRS = $0 (no double-dip).
      expect(result.forms.form4562?.section179AllowedDollars).toBe(30_000);
      expect(result.forms.form4562?.section179CarryforwardOutDollars).toBe(50_000);
      expect(result.forms.form4562?.totalBonusDepreciationDollars).toBe(0);
      expect(result.forms.form4562?.totalMacrsDepreciationDollars).toBe(0);
      expect(result.forms.scheduleC?.totalNetProfitOrLossDollars).toBe(0);
    });

    it('caps Heavy SUV § 179 ($31,300 TY 2025 vs $32,000 TY 2026), § 280F passenger auto, and disqualifies listed <= 50%', () => {
      const suv2025 = calculateReturn(
        baseInput({
          taxYear: 2025,
          income: { scheduleC: [{ biz_ref: bizRef('biz_1'), principalBusinessActivityCd: '541511', grossReceiptsCents: cents(20_000_000) }] },
          depreciation4562: {
            assets: [
              {
                dep_asset_ref: depAssetRef('suv_1'),
                activityType: 'SCHEDULE_C',
                biz_ref: bizRef('biz_1'),
                recoveryClass: '5_YR',
                placedInServiceYear: 2025,
                placedInServiceMonth: 5,
                costBasisCents: cents(7_000_000),
                listedPropertyType: 'HEAVY_SUV_OVER_6000_LBS',
                electSection179Cents: cents(7_000_000),
              },
            ],
          },
        })
      );
      expect(suv2025.forms.form4562?.section179AllowedDollars).toBe(31_300);
      // Remaining $38,700 gets 100% OBBBA bonus; excess above SUV cap is NOT carried forward
      expect(suv2025.forms.form4562?.section179CarryforwardOutDollars).toBe(0);
      expect(suv2025.forms.form4562?.totalBonusDepreciationDollars).toBe(38_700);

      const suv2026 = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: { scheduleC: [{ biz_ref: bizRef('biz_1'), principalBusinessActivityCd: '541511', grossReceiptsCents: cents(20_000_000) }] },
          depreciation4562: {
            assets: [
              {
                dep_asset_ref: depAssetRef('suv_1'),
                activityType: 'SCHEDULE_C',
                biz_ref: bizRef('biz_1'),
                recoveryClass: '5_YR',
                placedInServiceYear: 2026,
                placedInServiceMonth: 5,
                costBasisCents: cents(7_000_000),
                listedPropertyType: 'HEAVY_SUV_OVER_6000_LBS',
                electSection179Cents: cents(7_000_000),
              },
            ],
          },
        })
      );
      expect(suv2026.forms.form4562?.section179AllowedDollars).toBe(32_000);

      const auto2026 = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: { scheduleC: [{ biz_ref: bizRef('biz_1'), principalBusinessActivityCd: '541511', grossReceiptsCents: cents(20_000_000) }] },
          depreciation4562: {
            assets: [
              {
                dep_asset_ref: depAssetRef('auto_1'),
                activityType: 'SCHEDULE_C',
                biz_ref: bizRef('biz_1'),
                recoveryClass: '5_YR',
                placedInServiceYear: 2026,
                placedInServiceMonth: 4,
                costBasisCents: cents(5_000_000),
                businessUseBps: rateBps(8_000),
                listedPropertyType: 'PASSENGER_AUTO',
                electSection179Cents: cents(4_000_000),
              },
              {
                dep_asset_ref: depAssetRef('auto_disq'),
                activityType: 'SCHEDULE_C',
                biz_ref: bizRef('biz_1'),
                recoveryClass: '5_YR',
                placedInServiceYear: 2026,
                placedInServiceMonth: 4,
                costBasisCents: cents(5_000_000),
                businessUseBps: rateBps(5_000),
                listedPropertyType: 'PASSENGER_AUTO',
                electSection179Cents: cents(2_500_000),
              },
            ],
          },
        })
      );
      const a1 = auto2026.forms.form4562!.assets.find((a) => a.dep_asset_ref === 'auto_1')!;
      const a2 = auto2026.forms.form4562!.assets.find((a) => a.dep_asset_ref === 'auto_disq')!;
      // TY 2026 § 280F Year 1 with bonus = $20,400 * 80% = $16,320
      expect(a1.sec280FCapped).toBe(true);
      expect(a1.totalAllowedDepreciationDollars).toBe(16_320);
      // 50% <= 50% -> listed property disqualified -> ADS_SL, no § 179, no bonus, 5-yr SL HY = 10% of $25k = $2,500
      expect(a2.listedPropertyDisqualified).toBe(true);
      expect(a2.methodUsed).toBe('ADS_SL');
      expect(a2.section179AllowedDollars).toBe(0);
      expect(a2.bonusDepreciationDollars).toBe(0);
      expect(a2.macrsRegularDepreciationDollars).toBe(2_500);
    });

    it('routes Schedule E rental 27.5-yr depreciation into Schedule E expenses', () => {
      const result = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(10_000_000),
              },
            ],
            scheduleERentals: [
              {
                rental_ref: rentalRef('rent_1'),
                propertyType: 'SINGLE_FAMILY',
                rentsReceivedCents: cents(3_000_000),
                fairRentalDays: 365,
                personalUseDays: 0,
              },
            ],
          },
          depreciation4562: {
            assets: [
              {
                dep_asset_ref: depAssetRef('bldg_1'),
                activityType: 'SCHEDULE_E_RENTAL',
                rental_ref: rentalRef('rent_1'),
                recoveryClass: '27_5_YR',
                placedInServiceYear: 2026,
                placedInServiceMonth: 1,
                costBasisCents: cents(27_500_000),
              },
            ],
          },
        })
      );
      // Table A-6 Month 1 = 3.485% * $275,000 = $9,583.75 -> $9,584
      expect(result.forms.form4562?.byRentalRef.rent_1).toBe(9_584);
      expect(result.forms.scheduleE?.properties[0]?.totalExpensesIncludingDepreciationDollars).toBe(
        9_584
      );
      expect(result.forms.scheduleE?.totalRentalNetBeforePalDollars).toBe(20_416);
    });
  });

  describe('Form 8829 — 3-Tier Ordering Waterfall, Daycare Time-Space & Schedule A Split', () => {
    it('allows Tier 1 mortgage/taxes even above Line 8 profit and carries over operating & depreciation', () => {
      const result = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            scheduleC: [
              { biz_ref: bizRef('biz_1'), principalBusinessActivityCd: '541511', grossReceiptsCents: cents(500_000),
              },
            ],
          },
          deductions: {
            method: 'ITEMIZED',
            itemized: {
              stateAndLocalRealEstateTaxCents: cents(1_200_000),
              mortgageInterestLine8aCents: cents(2_000_000),
            },
          },
          homeOffice8829: [
            {
              home_office_ref: homeOfficeRef('ho_1'),
              biz_ref: bizRef('biz_1'),
              officeSqFt: 400,
              totalHomeSqFt: 2_000,
              indirectMortgageInterestCents: cents(2_000_000), // 20% = $4,000
              indirectRealEstateTaxesCents: cents(1_200_000), // 20% = $2,400 -> Tier 1 = $6,400 > Line 8 ($5,000)
              indirectUtilitiesCents: cents(600_000), // 20% = $1,200 -> carried over Line 43
              homeAdjustedBasisCents: cents(40_000_000),
              landValueCents: cents(10_000_000),
              firstBusinessUseYear: 2025,
              firstBusinessUseMonth: 1,
            },
          ],
          depreciation4562: {
            assets: [
              {
                dep_asset_ref: depAssetRef('ho_imp'),
                activityType: 'FORM_8829_HOME_OFFICE',
                biz_ref: bizRef('biz_1'),
                recoveryClass: '39_YR',
                placedInServiceYear: 2026,
                placedInServiceMonth: 1,
                costBasisCents: cents(1_000_000),
              },
            ],
          },
        })
      );
      const ho = result.forms.form8829!.businesses[0]!;
      expect(ho.businessUseBps).toBe(2_000);
      expect(ho.tier1MortgageAndTaxesLine14Dollars).toBe(6_400);
      expect(ho.tier2AllowableOperatingLine26Dollars).toBe(0);
      expect(ho.carryoverOperatingOutLine43Dollars).toBe(1_200);
      expect(ho.tier3AllowableDepreciationLine33Dollars).toBe(0);
      expect(ho.carryoverDepreciationOutLine44Dollars).toBeGreaterThan(1_500);
      expect(ho.allowableHomeOfficeLine36Dollars).toBe(6_400);
      // Creates a Schedule C loss of -$1,400
      expect(result.forms.scheduleC?.totalNetProfitOrLossDollars).toBe(-1_400);
      // Schedule A offsets: mortgage $20k - $4k = $16k; RE tax $12k - $2.4k = $9.6k
      expect(result.forms.scheduleA?.deductibleInterestDollars).toBe(16_000);
      expect(result.forms.scheduleA?.deductibleSaltDollars).toBe(9_600);
    });

    it('applies daycare time-space ratio and suppresses Schedule A offsets when already net', () => {
      const result = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            scheduleC: [{ biz_ref: bizRef('biz_dc'), principalBusinessActivityCd: '541511', grossReceiptsCents: cents(10_000_000) }],
          },
          deductions: {
            method: 'ITEMIZED',
            itemized: {
              stateAndLocalRealEstateTaxCents: cents(1_000_000),
              mortgageInterestLine8aCents: cents(2_000_000),
            },
          },
          homeOffice8829: [
            {
              home_office_ref: homeOfficeRef('ho_dc'),
              biz_ref: bizRef('biz_dc'),
              officeSqFt: 1_000,
              totalHomeSqFt: 2_000, // 50% space
              isDaycareFacilityInd: true,
              daycareHoursUsedInYear: 2_190, // 25% time -> 12.5% = 1250 bps
              indirectUtilitiesCents: cents(800_000), // 12.5% = $1,000
              indirectMortgageInterestCents: cents(2_000_000),
              scheduleAAlreadyNetOfHomeOfficeInd: true,
            },
          ],
        })
      );
      const ho = result.forms.form8829!.businesses[0]!;
      expect(ho.businessUseBps).toBe(1_250);
      expect(ho.tier2AllowableOperatingLine26Dollars).toBe(1_000);
      expect(ho.scheduleAMortgageInterestOffsetDollars).toBe(0);
      expect(result.forms.scheduleA?.deductibleInterestDollars).toBe(20_000);
    });
  });

  describe('Form 4797 — § 1245 / § 1250 Recapture, § 1231 Lookback & Form 8960 NIIT', () => {
    it('routes § 1245 recapture to Schedule 1 Line 4 and remaining § 1231 LTCG to Schedule D while excluding active LTCG from NIIT', () => {
      const result = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(25_000_000),
              },
            ],
            interest1099: [{ payer_ref: payerRef('pay_1'), box1InterestIncomeCents: cents(2_000_000) }],
          },
          businessPropertySales4797: {
            dispositions: [
              {
                prop_disp_ref: propDispRef('disp_1'),
                activityType: 'SCHEDULE_C',
                biz_ref: bizRef('biz_1'),
                propertyClass: 'SEC_1245_PERSONAL',
                heldMoreThanOneYearInd: true,
                isPassiveActivityInd: false,
                grossSalesPriceCents: cents(12_000_000),
                costOrOtherBasisCents: cents(10_000_000),
                depreciationAllowedOrAllowableCents: cents(4_000_000),
              },
            ],
          },
        })
      );
      // Adjusted basis = $60k; realized gain = $60k; § 1245 ordinary recapture = $40k; § 1231 LTCG = $20k
      expect(result.forms.form4797?.partIIIRecaptureOrdinaryLine13Dollars).toBe(40_000);
      expect(result.forms.form4797?.partIITotalOrdinaryGainOrLossLine18bDollars).toBe(40_000);
      expect(result.forms.form4797?.partINetLongTermCapitalGainLine9Dollars).toBe(20_000);
      expect(result.forms.schedule1?.line4OtherGainsOrLossesDollars).toBe(40_000);
      expect(result.forms.scheduleD?.netLongTermGainOrLossDollars).toBe(20_000);
      // Active § 1231 LTCG ($20k) excluded from Form 8960 NII -> only $20k interest remains in NII!
      expect(result.forms.form4797?.niitForm8960AdjustmentDollars).toBe(-20_000);
      expect(result.forms.form8960?.netInvestmentIncomeDollars).toBe(20_000);
    });

    it('recaptures Unrecaptured § 1250 gain FIRST under 5-year § 1231(c) lookback', () => {
      const result = calculateReturn(
        baseInput({
          taxYear: 2026,
          businessPropertySales4797: {
            prior5YearNonrecapturedSec1231LossesCents: cents(1_500_000),
            dispositions: [
              {
                prop_disp_ref: propDispRef('bldg_sale'),
                activityType: 'SCHEDULE_E_RENTAL',
                rental_ref: rentalRef('rent_1'),
                propertyClass: 'SEC_1250_REAL',
                heldMoreThanOneYearInd: true,
                isPassiveActivityInd: true,
                grossSalesPriceCents: cents(35_000_000),
                costOrOtherBasisCents: cents(30_000_000),
                depreciationAllowedOrAllowableCents: cents(4_000_000),
                sec1250AdditionalDepreciationOverSlCents: cents(500_000),
              },
            ],
          },
        })
      );
      // Adjusted basis = $260k; realized = $90k; § 1250 excess ordinary = $5k; § 1231 gain = $85k; raw unrecaptured § 1250 = $35k
      // Lookback $15k reduces Unrecaptured § 1250 FIRST -> $35k - $15k = $20k to Schedule D Line 19; Line 9 LTCG = $70k
      expect(result.forms.form4797?.partIIIRecaptureOrdinaryLine13Dollars).toBe(5_000);
      expect(result.forms.form4797?.partIPrior5YearLossRecaptureLine8Dollars).toBe(15_000);
      expect(result.forms.form4797?.partINetLongTermCapitalGainLine9Dollars).toBe(70_000);
      expect(result.forms.form4797?.unrecapturedSec1250GainToScheduleDLine19Dollars).toBe(20_000);
      expect(result.forms.scheduleD?.unrecapturedSec1250GainDollars).toBe(20_000);
      expect(result.forms.schedule1?.line4OtherGainsOrLossesDollars).toBe(20_000);
      // Passive recapture ($5k) + passive lookback ($15k) added to Form 8960 NII (+20,000)
      expect(result.forms.form4797?.niitForm8960AdjustmentDollars).toBe(20_000);
    });

    it('routes net § 1231 loss to Part II Line 11 and reflects passive share in NIIT adjustment', () => {
      const result = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(25_000_000) }],
            interest1099: [{ payer_ref: payerRef('pay_1'), box1InterestIncomeCents: cents(3_000_000) }],
          },
          businessPropertySales4797: {
            dispositions: [
              {
                prop_disp_ref: propDispRef('passive_loss'),
                activityType: 'SCHEDULE_E_RENTAL',
                rental_ref: rentalRef('rent_1'),
                propertyClass: 'SEC_1231_NONDEPRECIABLE',
                heldMoreThanOneYearInd: true,
                isPassiveActivityInd: true,
                grossSalesPriceCents: cents(9_000_000),
                costOrOtherBasisCents: cents(10_000_000),
              },
            ],
          },
        })
      );
      expect(result.forms.form4797?.partIINetSec1231LossLine11Dollars).toBe(-10_000);
      expect(result.forms.schedule1?.line4OtherGainsOrLossesDollars).toBe(-10_000);
      expect(result.forms.form4797?.niitForm8960AdjustmentDollars).toBe(-10_000);
      expect(result.forms.form8960?.netInvestmentIncomeDollars).toBe(20_000);
    });
  });

  describe('Property invariants (fast-check)', () => {
    it('Form 4562 totalAllowedDepreciation never exceeds business basis and Schedule 1 Line 10 stays reconciled', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 100, max: 500_000 }),
          fc.integer({ min: 1_000, max: 10_000 }),
          fc.integer({ min: 1, max: 12 }),
          fc.constantFrom<2025 | 2026>(2025, 2026),
          (costDollars, businessUseBps, month, taxYear) => {
            const res = calculateReturn(
              baseInput({
                taxYear,
                income: {
                  scheduleC: [{ biz_ref: bizRef('biz_1'), principalBusinessActivityCd: '541511', grossReceiptsCents: cents(60_000_000) }],
                },
                depreciation4562: {
                  assets: [
                    {
                      dep_asset_ref: depAssetRef('a1'),
                      activityType: 'SCHEDULE_C',
                      biz_ref: bizRef('biz_1'),
                      recoveryClass: '5_YR',
                      placedInServiceYear: taxYear,
                      placedInServiceMonth: month,
                      costBasisCents: cents(costDollars * 100),
                      businessUseBps: rateBps(businessUseBps),
                    },
                  ],
                },
              })
            );
            const asset = res.forms.form4562!.assets[0]!;
            expect(asset.totalAllowedDepreciationDollars).toBeLessThanOrEqual(
              asset.businessBasisDollars
            );
            expect(asset.totalAllowedDepreciationDollars).toBeGreaterThanOrEqual(0);
            expect(res.forms.f1040.line8AdditionalIncome).toBe(
              res.forms.schedule1!.line10TotalAdditionalIncomeDollars
            );
          }
        ),
        { numRuns: 50 }
      );
    });
  });

  describe('Form 4562 — Direct Straight-Line Worksheet & Exact Formula', () => {
    it('reconciles $110,000 Jan 27.5-yr residential rental: $3,834 table vs $3,833 worksheet and exact formula', () => {
      const runWith = (
        computationMethod?: 'PUB_946_TABLE' | 'DIRECT_STRAIGHT_LINE_WORKSHEET' | 'DIRECT_EXACT_FORMULA'
      ) =>
        calculateReturn(
          baseInput({
            taxYear: 2025,
            income: {
              scheduleERentals: [
                {
                  rental_ref: rentalRef('prop_a'),
                  rentsReceivedCents: cents(2_400_000),
                },
              ],
            },
            depreciation4562: {
              assets: [
                {
                  dep_asset_ref: depAssetRef('dep_a'),
                  activityType: 'SCHEDULE_E_RENTAL',
                  rental_ref: rentalRef('prop_a'),
                  recoveryClass: '27_5_YR',
                  method: 'GDS_SL',
                  convention: 'MID_MONTH',
                  placedInServiceYear: 2025,
                  placedInServiceMonth: 1,
                  costBasisCents: cents(11_000_000),
                  electOutBonusInd: true,
                  ...(computationMethod !== undefined ? { computationMethod } : {}),
                },
              ],
            },
          })
        );

      const tableDefault = runWith();
      const tableAsset = tableDefault.forms.form4562!.assets[0]!;
      expect(tableAsset.macrsRegularDepreciationDollars).toBe(3_834);
      expect('computationMethodUsed' in tableAsset).toBe(false);

      const worksheet = runWith('DIRECT_STRAIGHT_LINE_WORKSHEET');
      const worksheetAsset = worksheet.forms.form4562!.assets[0]!;
      expect(worksheetAsset.macrsRegularDepreciationDollars).toBe(3_833);
      expect(worksheetAsset.computationMethodUsed).toBe('DIRECT_STRAIGHT_LINE_WORKSHEET');

      const exact = runWith('DIRECT_EXACT_FORMULA');
      const exactAsset = exact.forms.form4562!.assets[0]!;
      expect(exactAsset.macrsRegularDepreciationDollars).toBe(3_833);
      expect(exactAsset.computationMethodUsed).toBe('DIRECT_EXACT_FORMULA');
    });

    it('matches worksheet & exact formula formulas across all 12 months for 27.5-yr, 39-yr, and ADS_SL', () => {
      const basis = wholeDollars(300_000);
      expect(FORM_4562_MID_MONTH_MULTIPLIERS_SCALED).toHaveLength(12);

      for (let m = 1; m <= 12; m++) {
        const mult = BigInt(FORM_4562_MID_MONTH_MULTIPLIERS_SCALED[m - 1]!);
        const halfMonths = BigInt(25 - 2 * m);

        // 27.5-yr GDS_SL (55/2)
        expect(
          computeDirectStraightLineMacrsDollars({
            basisDollars: basis,
            recoveryClass: '27_5_YR',
            method: 'GDS_SL',
            computationMethod: 'DIRECT_STRAIGHT_LINE_WORKSHEET',
            convention: 'MID_MONTH',
            recoveryYear: 1,
            placedInServiceMonth: m,
            disposedInCurrentYearInd: false,
          })
        ).toBe(Number((BigInt(basis) * 2n * mult + 275_000n) / 550_000n));
        expect(
          computeDirectStraightLineMacrsDollars({
            basisDollars: basis,
            recoveryClass: '27_5_YR',
            method: 'GDS_SL',
            computationMethod: 'DIRECT_EXACT_FORMULA',
            convention: 'MID_MONTH',
            recoveryYear: 1,
            placedInServiceMonth: m,
            disposedInCurrentYearInd: false,
          })
        ).toBe(Number((BigInt(basis) * 2n * halfMonths + 660n) / 1_320n));

        // 39-yr GDS_SL
        expect(
          computeDirectStraightLineMacrsDollars({
            basisDollars: basis,
            recoveryClass: '39_YR',
            method: 'GDS_SL',
            computationMethod: 'DIRECT_STRAIGHT_LINE_WORKSHEET',
            convention: 'MID_MONTH',
            recoveryYear: 1,
            placedInServiceMonth: m,
            disposedInCurrentYearInd: false,
          })
        ).toBe(Number((BigInt(basis) * mult + 195_000n) / 390_000n));

        // 30-yr ADS_SL and 40-yr ADS_SL
        expect(
          computeDirectStraightLineMacrsDollars({
            basisDollars: basis,
            recoveryClass: '27_5_YR',
            method: 'ADS_SL',
            computationMethod: 'DIRECT_EXACT_FORMULA',
            convention: 'MID_MONTH',
            recoveryYear: 1,
            placedInServiceMonth: m,
            disposedInCurrentYearInd: false,
          })
        ).toBe(Number((BigInt(basis) * halfMonths + 360n) / 720n));

        expect(
          computeDirectStraightLineMacrsDollars({
            basisDollars: basis,
            recoveryClass: '39_YR',
            method: 'ADS_SL',
            computationMethod: 'DIRECT_EXACT_FORMULA',
            convention: 'MID_MONTH',
            recoveryYear: 1,
            placedInServiceMonth: m,
            disposedInCurrentYearInd: false,
          })
        ).toBe(Number((BigInt(basis) * halfMonths + 480n) / 960n));
      }

      // Personal property returns null so caller falls back to tables
      expect(
        computeDirectStraightLineMacrsDollars({
          basisDollars: wholeDollars(10_000),
          recoveryClass: '5_YR',
          method: 'GDS_SL',
          computationMethod: 'DIRECT_STRAIGHT_LINE_WORKSHEET',
          convention: 'HALF_YEAR',
          recoveryYear: 1,
          placedInServiceMonth: 6,
          disposedInCurrentYearInd: false,
        })
      ).toBeNull();
    });

    it('handles multi-year, final partial year, and disposition-year proration accurately', () => {
      const basis = wholeDollars(275_000);
      // Year 2 full year: 275,000 / 27.5 = 10,000
      expect(
        computeDirectStraightLineMacrsDollars({
          basisDollars: basis,
          recoveryClass: '27_5_YR',
          method: 'GDS_SL',
          computationMethod: 'DIRECT_EXACT_FORMULA',
          convention: 'MID_MONTH',
          recoveryYear: 2,
          placedInServiceMonth: 1,
          disposedInCurrentYearInd: false,
        })
      ).toBe(10_000);

      // Final partial year for Jan 27.5-yr: total24 = 660, elapsed before Y28 = 23 + 26*24 = 647 -> rem24 = 13
      // 275,000 * 2 * 13 / (55 * 24) = 10,000 * 13 / 24 = 5,416.66 -> 5,417
      expect(
        computeDirectStraightLineMacrsDollars({
          basisDollars: basis,
          recoveryClass: '27_5_YR',
          method: 'GDS_SL',
          computationMethod: 'DIRECT_EXACT_FORMULA',
          convention: 'MID_MONTH',
          recoveryYear: 28,
          placedInServiceMonth: 1,
          disposedInCurrentYearInd: false,
        })
      ).toBe(5_417);
      expect(
        computeDirectStraightLineMacrsDollars({
          basisDollars: basis,
          recoveryClass: '27_5_YR',
          method: 'GDS_SL',
          computationMethod: 'DIRECT_EXACT_FORMULA',
          convention: 'MID_MONTH',
          recoveryYear: 29,
          placedInServiceMonth: 1,
          disposedInCurrentYearInd: false,
        })
      ).toBe(0);

      // 39-yr final partial year (Year 40) placed Jan: rem24 = 936 - (23 + 38*24) = 1
      expect(
        computeDirectStraightLineMacrsDollars({
          basisDollars: wholeDollars(390_000),
          recoveryClass: '39_YR',
          method: 'GDS_SL',
          computationMethod: 'DIRECT_EXACT_FORMULA',
          convention: 'MID_MONTH',
          recoveryYear: 40,
          placedInServiceMonth: 1,
          disposedInCurrentYearInd: false,
        })
      ).toBe(417);

      // Same-year placed (month 3) & disposed (month 9): held = 6 months -> 10,000 * 6/12 = 5,000
      expect(
        computeDirectStraightLineMacrsDollars({
          basisDollars: basis,
          recoveryClass: '27_5_YR',
          method: 'GDS_SL',
          computationMethod: 'DIRECT_STRAIGHT_LINE_WORKSHEET',
          convention: 'MID_MONTH',
          recoveryYear: 1,
          placedInServiceMonth: 3,
          disposedInCurrentYearInd: true,
          disposedMonth: 9,
        })
      ).toBe(5_000);

      // Intermediate-year disposition (month 6 -> 11/24): 10,000 * 11 / 24 = 4,583.33 -> 4,583
      expect(
        computeDirectStraightLineMacrsDollars({
          basisDollars: basis,
          recoveryClass: '27_5_YR',
          method: 'GDS_SL',
          computationMethod: 'DIRECT_STRAIGHT_LINE_WORKSHEET',
          convention: 'MID_MONTH',
          recoveryYear: 3,
          placedInServiceMonth: 1,
          disposedInCurrentYearInd: true,
          disposedMonth: 6,
        })
      ).toBe(4_583);
    });
  });
});
