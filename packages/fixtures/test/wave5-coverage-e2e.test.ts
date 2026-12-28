import { describe, expect, it } from 'vitest';
import {
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  bizRef,
  cents,
  depAssetRef,
  employerRef,
  homeOfficeRef,
  propDispRef,
  rateBps,
  rentalRef,
  w2Ref,
  type TaxIRReturnInputRaw,
  type TaxYear,
} from '@taxir/core';
import { calculateReturn } from '@taxir/calc';
import { lintReturn } from '@taxir/lint';
import { assessIntake, getMissingInputs } from '@taxir/intake';
import { assertAccountingConservation, assertStatutoryBounds } from '../src/index.js';

function makeRaw(raw: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInputRaw {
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

describe('Wave 5 cross-package E2E — Forms 4562, 8829, and 4797', () => {
  it('1. Schedule C + Form 4562: OBBBA 100% vs legacy 40% bonus, mid-quarter convention, heavy SUV cap, and AMT Line 2l', () => {
    const raw = makeRaw({
      taxYear: 2025,
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(15_000_000),
            box2FedTaxWithheldCents: cents(2_500_000),
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(30_000_000),
            otherExpensesCents: cents(2_000_000),
          },
        ],
      },
      depreciation4562: {
        assets: [
          // Post-Jan 19, 2025 OBBBA 100% bonus asset placed in service Q4 -> drives >40% MQ test
          {
            dep_asset_ref: depAssetRef('a_obbba'),
            activityType: 'SCHEDULE_C',
            biz_ref: bizRef('biz_1'),
            recoveryClass: '5_YR',
            convention: 'AUTO',
            placedInServiceYear: 2025,
            placedInServiceMonth: 11,
            costBasisCents: cents(5_000_000),
            acquiredBeforeJan202025Ind: false,
          },
          // Pre-Jan 20, 2025 legacy 40% bonus asset
          {
            dep_asset_ref: depAssetRef('a_legacy'),
            activityType: 'SCHEDULE_C',
            biz_ref: bizRef('biz_1'),
            recoveryClass: '5_YR',
            convention: 'AUTO',
            placedInServiceYear: 2025,
            placedInServiceMonth: 3,
            costBasisCents: cents(2_000_000),
            acquiredBeforeJan202025Ind: true,
          },
          // Heavy SUV over 6,000 lbs electing § 179 above TY 2025 $31,300 cap + opting out of bonus for AMT 2l
          {
            dep_asset_ref: depAssetRef('a_suv'),
            activityType: 'SCHEDULE_C',
            biz_ref: bizRef('biz_1'),
            recoveryClass: '5_YR',
            method: 'GDS_200DB',
            convention: 'AUTO',
            placedInServiceYear: 2025,
            placedInServiceMonth: 5,
            costBasisCents: cents(6_000_000),
            listedPropertyType: 'HEAVY_SUV_OVER_6000_LBS',
            electSection179Cents: cents(5_000_000),
            electOutBonusInd: true,
          },
        ],
      },
    });

    const parsed = TaxIRReturnInputSchema.parse(raw);
    const computed = calculateReturn(parsed);
    assertAccountingConservation(parsed, computed);
    assertStatutoryBounds(parsed, computed);

    const f4562 = computed.forms.form4562!;
    expect(f4562.isAttached).toBe(true);
    expect(f4562.usedMidQuarterConvention).toBe(true);
    // Heavy SUV § 179 capped at $31,300 in TY 2025
    expect(f4562.section179AllowedDollars).toBe(31_300);
    // OBBBA 100% bonus on $50k + legacy 40% bonus on $20k = $58,000
    expect(f4562.totalBonusDepreciationDollars).toBe(58_000);
    // Non-bonus GDS 200DB SUV produces positive Form 6251 Line 2l AMT adjustment
    expect(f4562.amtDepreciationAdjustmentLine2lDollars).toBeGreaterThan(0);
    expect(computed.forms.form6251.depreciationAdjustmentLine2lDollars).toBe(
      f4562.amtDepreciationAdjustmentLine2lDollars
    );
    expect(computed.forms.scheduleC.businesses[0]!.form4562DepreciationDollars).toBe(
      f4562.totalDepreciationLine22Dollars
    );

    const lint = lintReturn(parsed, computed);
    expect(lint.passed).toBe(true);
    expect(lint.hardBlocked).toBe(false);
    expect(lint.findings.some((f) => f.code === 'INFO_FORM_4562_MID_QUARTER_CONVENTION_APPLIED')).toBe(true);
    expect(lint.findings.some((f) => f.code === 'INFO_FORM_4562_AMT_ADJUSTMENT_APPLIED')).toBe(true);

    const intake = assessIntake(
      {
        filingStatus: 'SINGLE',
        ageBand: '24_to_54',
        hasW2Wages: true,
        hasScheduleCBusiness: true,
        hasForm4562Depreciation: true,
      },
      2025
    );
    expect(intake.supported).toBe(true);
    expect(intake.requiredForms.some((f) => f.formId === 'F4562')).toBe(true);
    expect(getMissingInputs(raw as unknown as Record<string, unknown>).isCompleteForCalculation).toBe(true);
  });

  it('2. Form 8829: 3-tier waterfall carryover, daycare time-space ratio, and Schedule A split anti-double-count', () => {
    const raw = makeRaw({
      taxYear: 2026,
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_dc'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '624410',
            grossReceiptsCents: cents(900_000), // $9,000 tentative profit -> forces waterfall carryover
            otherExpensesCents: cents(100_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(500_000),
          stateAndLocalRealEstateTaxCents: cents(800_000),
          mortgageInterestLine8aCents: cents(2_000_000),
          charitableCashCurrentYearCents: cents(1_500_000),
        },
      },
      homeOffice8829: [
        {
          home_office_ref: homeOfficeRef('ho_1'),
          biz_ref: bizRef('biz_dc'),
          officeSqFt: 1_000,
          totalHomeSqFt: 2_000, // 50% area
          isDaycareFacilityInd: true,
          daycareHoursUsedInYear: 2_190, // 25% time -> 12.5% combined business-use ratio
          indirectMortgageInterestCents: cents(2_000_000), // 12.5% = $2,500
          indirectRealEstateTaxesCents: cents(800_000), // 12.5% = $1,000
          indirectUtilitiesCents: cents(1_600_000), // 12.5% = $2,000
          indirectInsuranceCents: cents(800_000), // 12.5% = $1,000
          indirectRepairsAndMaintenanceCents: cents(1_600_000), // 12.5% = $2,000
          homeAdjustedBasisCents: cents(40_000_000),
          landValueCents: cents(8_000_000),
          firstBusinessUseYear: 2024,
          firstBusinessUseMonth: 1,
          scheduleAAlreadyNetOfHomeOfficeInd: false,
        },
      ],
    });

    const parsed = TaxIRReturnInputSchema.parse(raw);
    const computed = calculateReturn(parsed);
    assertAccountingConservation(parsed, computed);
    assertStatutoryBounds(parsed, computed);

    const f8829 = computed.forms.form8829!;
    expect(f8829.isAttached).toBe(true);
    expect(f8829.totalScheduleAMortgageInterestOffsetDollars).toBe(2_500);
    expect(f8829.totalScheduleARealEstateTaxOffsetDollars).toBe(1_000);

    // Schedule A split anti-double-count verification
    expect(computed.forms.scheduleA.isAttached).toBe(true);
    expect(computed.forms.scheduleA.deductibleInterestDollars).toBe(17_500);
    expect(computed.forms.scheduleA.deductibleSaltDollars).toBe(12_000);

    const b = f8829.businesses[0]!;
    expect(b.businessUseBps).toBe(1_250); // 12.5%
    expect(b.tier1MortgageAndTaxesLine14Dollars).toBe(3_500);
    // $8,000 tentative profit - $3,500 Tier 1 = $4,500 left; $5,000 Tier 2 -> $500 operating carryover
    expect(b.tier2AllowableOperatingLine26Dollars).toBe(4_500);
    expect(b.carryoverOperatingOutLine43Dollars).toBe(500);
    expect(b.carryoverDepreciationOutLine44Dollars).toBeGreaterThan(0);
    expect(b.allowableHomeOfficeLine36Dollars).toBe(8_000);
    // Schedule C net profit wiped to $0 by Form 8829 deduction
    expect(computed.forms.scheduleC.businesses[0]!.form8829HomeOfficeDeductionDollars).toBe(8_000);
    expect(computed.forms.scheduleC.totalNetProfitOrLossDollars).toBe(0);

    const lint = lintReturn(parsed, computed);
    expect(lint.passed).toBe(true);
    expect(lint.findings.some((f) => f.code === 'INFO_FORM_8829_SCHEDULE_A_SPLIT_APPLIED')).toBe(true);
    expect(lint.findings.some((f) => f.code === 'INFO_FORM_8829_CARRYOVER_GENERATED')).toBe(true);

    const intake = assessIntake(
      {
        filingStatus: 'SINGLE',
        ageBand: '24_to_54',
        hasScheduleCBusiness: true,
        hasForm8829HomeOffice: true,
      },
      2026
    );
    expect(intake.supported).toBe(true);
    expect(intake.requiredForms.some((f) => f.formId === 'F8829')).toBe(true);
    expect(getMissingInputs(raw as unknown as Record<string, unknown>).isCompleteForCalculation).toBe(true);
  });

  it('3. Schedule E rental + Form 4562 27.5-yr depreciation + Form 8582 passive loss limitation', () => {
    const raw = makeRaw({
      taxYear: 2026,
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(18_000_000), // Above $150k active-rental phase-out
            box2FedTaxWithheldCents: cents(3_000_000),
          },
        ],
        scheduleERentals: [
          {
            rental_ref: rentalRef('rent_1'),
            propertyType: 'SINGLE_FAMILY',
            activeParticipationInd: true,
            fairRentalDays: 365,
            personalUseDays: 0,
            rentsReceivedCents: cents(1_800_000),
            taxesCents: cents(600_000),
            insuranceCents: cents(300_000),
            newCurrentYearDepreciableAssetInd: true,
          },
        ],
      },
      depreciation4562: {
        assets: [
          {
            dep_asset_ref: depAssetRef('r_bldg'),
            activityType: 'SCHEDULE_E_RENTAL',
            rental_ref: rentalRef('rent_1'),
            recoveryClass: '27_5_YR',
            convention: 'AUTO',
            placedInServiceYear: 2026,
            placedInServiceMonth: 1,
            costBasisCents: cents(33_000_000), // $330k * 3.485% = $11,500.50 -> $11,501
          },
        ],
      },
    });

    const parsed = TaxIRReturnInputSchema.parse(raw);
    const computed = calculateReturn(parsed);
    assertAccountingConservation(parsed, computed);
    assertStatutoryBounds(parsed, computed);

    expect(computed.forms.form4562?.byRentalRef['rent_1']).toBe(11_501);
    expect(computed.forms.scheduleE.properties[0]!.totalExpensesIncludingDepreciationDollars).toBe(
      20_501
    );
    expect(computed.forms.scheduleE.properties[0]!.netIncomeOrLossBeforePalDollars).toBe(-2_501);
    // $18,000 - $6,000 - $3,000 - $11,501 = -$2,501 loss, suspended by Form 8582 above $150k MAGI
    expect(computed.forms.form8582.suspendedPassiveLossCarryforwardOutDollars).toBe(2_501);
    expect(computed.forms.schedule1.line5RentalRealEstateRoyaltiesDollars).toBe(0);

    const lint = lintReturn(parsed, computed);
    expect(lint.passed).toBe(true);
    expect(lint.hardBlocked).toBe(false);

    const intake = assessIntake(
      {
        filingStatus: 'SINGLE',
        ageBand: '24_to_54',
        hasW2Wages: true,
        hasScheduleERental: true,
        hasNewDepreciableRentalAsset: true,
      },
      2026
    );
    expect(intake.supported).toBe(true);
    expect(intake.requiredForms.some((f) => f.formId === 'F4562')).toBe(true);
    expect(getMissingInputs(raw as unknown as Record<string, unknown>).isCompleteForCalculation).toBe(true);
  });

  it('4. Form 4797: § 1245 & § 1250 recapture, 5-year § 1231 lookback, Schedule D Line 19, and Form 8960 NIIT adjustment', () => {
    const raw = makeRaw({
      taxYear: 2026,
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(25_000_000), // Over $200k NIIT threshold
            box2FedTaxWithheldCents: cents(4_500_000),
          },
        ],
      },
      businessPropertySales4797: {
        prior5YearNonrecapturedSec1231LossesCents: cents(1_000_000), // $10,000 lookback
        dispositions: [
          // § 1245 equipment sold at $40k gain with $25k depreciation -> $25k ordinary recapture, $15k § 1231
          {
            prop_disp_ref: propDispRef('d_1245'),
            activityType: 'SCHEDULE_C',
            biz_ref: bizRef('biz_1'),
            propertyClass: 'SEC_1245_PERSONAL',
            heldMoreThanOneYearInd: true,
            isPassiveActivityInd: false,
            grossSalesPriceCents: cents(7_000_000),
            costOrOtherBasisCents: cents(5_500_000),
            depreciationAllowedOrAllowableCents: cents(2_500_000),
          },
          // Passive § 1250 building sold at $50k gain with $30k SL depreciation ($0 excess) -> Unrecaptured § 1250
          {
            prop_disp_ref: propDispRef('d_1250'),
            activityType: 'SCHEDULE_E_RENTAL',
            rental_ref: rentalRef('rent_1'),
            propertyClass: 'SEC_1250_REAL',
            heldMoreThanOneYearInd: true,
            isPassiveActivityInd: true,
            grossSalesPriceCents: cents(20_000_000),
            costOrOtherBasisCents: cents(18_000_000),
            depreciationAllowedOrAllowableCents: cents(3_000_000),
            sec1250AdditionalDepreciationOverSlCents: cents(0),
          },
        ],
      },
    });

    const parsed = TaxIRReturnInputSchema.parse(raw);
    const computed = calculateReturn(parsed);
    assertAccountingConservation(parsed, computed);
    assertStatutoryBounds(parsed, computed);

    const f4797 = computed.forms.form4797!;
    expect(f4797.isAttached).toBe(true);
    expect(f4797.partIIIRecaptureOrdinaryLine13Dollars).toBe(25_000);
    // Net § 1231 gain = $15,000 + $50,000 = $65,000; $10,000 lookback -> $55,000 to Sch D Line 9
    expect(f4797.partIPrior5YearLossRecaptureLine8Dollars).toBe(10_000);
    expect(f4797.partINetLongTermCapitalGainLine9Dollars).toBe(55_000);
    // Ordinary recapture ($25,000) + lookback ($10,000) = $35,000 on Sch 1 Line 4
    expect(f4797.partIITotalOrdinaryGainOrLossLine18bDollars).toBe(35_000);
    expect(computed.forms.schedule1.line4OtherGainsOrLossesDollars).toBe(35_000);
    // $30,000 raw Unrecaptured § 1250 reduced first by $10,000 lookback -> $20,000 to Schedule D Line 19
    expect(f4797.unrecapturedSec1250GainToScheduleDLine19Dollars).toBe(20_000);
    expect(computed.forms.scheduleD.unrecapturedSec1250GainDollars).toBe(20_000);
    // Active $15k share of $55k LTCG (-$12,692) excluded + passive $50k share of $10k lookback (+$7,692) = -$5,000
    expect(f4797.niitForm8960AdjustmentDollars).toBe(-5_000);
    expect(computed.forms.form8960.netInvestmentIncomeDollars).toBe(50_000);

    const lint = lintReturn(parsed, computed);
    expect(lint.passed).toBe(true);
    expect(lint.findings.some((f) => f.code === 'INFO_FORM_4797_SEC1245_RECAPTURE_APPLIED')).toBe(true);
    expect(lint.findings.some((f) => f.code === 'INFO_FORM_4797_SEC1231_LOOKBACK_RECAPTURED')).toBe(true);

    const intake = assessIntake(
      {
        filingStatus: 'SINGLE',
        ageBand: '24_to_54',
        hasW2Wages: true,
        hasForm4797BusinessPropertySale: true,
      },
      2026
    );
    expect(intake.supported).toBe(true);
    expect(intake.requiredForms.some((f) => f.formId === 'F4797')).toBe(true);
    expect(intake.requiredForms.some((f) => f.formId === 'SCH_1')).toBe(true);
    expect(getMissingInputs(raw as unknown as Record<string, unknown>).isCompleteForCalculation).toBe(true);
  });

  it('5. TY 2025 vs TY 2026 ruleset comparison: § 179 caps, heavy SUV cap, § 280F luxury auto limits, and listed <=50% lint', () => {
    const runYear = (taxYear: TaxYear) => {
      const raw = makeRaw({
        taxYear,
        income: {
          scheduleC: [
            {
              biz_ref: bizRef('biz_1'),
              owner: 'TAXPAYER',
              principalBusinessActivityCd: '541511',
              grossReceiptsCents: cents(50_000_000),
            },
          ],
        },
        depreciation4562: {
          assets: [
            {
              dep_asset_ref: depAssetRef('suv_1'),
              activityType: 'SCHEDULE_C',
              biz_ref: bizRef('biz_1'),
              recoveryClass: '5_YR',
              placedInServiceYear: taxYear,
              placedInServiceMonth: 4,
              costBasisCents: cents(5_000_000),
              listedPropertyType: 'HEAVY_SUV_OVER_6000_LBS',
              electSection179Cents: cents(4_000_000),
            },
            {
              dep_asset_ref: depAssetRef('auto_low'),
              activityType: 'SCHEDULE_C',
              biz_ref: bizRef('biz_1'),
              recoveryClass: '5_YR',
              placedInServiceYear: taxYear,
              placedInServiceMonth: 6,
              costBasisCents: cents(4_000_000),
              businessUseBps: rateBps(4_000), // 40% <= 50% -> ADS SL, no § 179 / bonus + warning
              listedPropertyType: 'PASSENGER_AUTO',
              electSection179Cents: cents(1_000_000),
            },
          ],
        },
      });

      const parsed = TaxIRReturnInputSchema.parse(raw);
      const computed = calculateReturn(parsed);
      assertAccountingConservation(parsed, computed);
      assertStatutoryBounds(parsed, computed);

      const lint = lintReturn(parsed, computed);
      expect(lint.passed).toBe(true);
      expect(lint.findings.some((f) => f.code === 'WARN_FORM_4562_LISTED_PROPERTY_50_PCT_OR_LESS')).toBe(
        true
      );
      return computed;
    };

    const y2025 = runYear(2025);
    const y2026 = runYear(2026);

    // Heavy SUV § 179 limit: TY 2025 = $31,300, TY 2026 = $32,000
    expect(y2025.forms.form4562?.section179AllowedDollars).toBe(31_300);
    expect(y2026.forms.form4562?.section179AllowedDollars).toBe(32_000);
    // Low-use passenger auto must use ADS_SL and receive zero § 179 / bonus
    const low26 = y2026.forms.form4562!.assets.find((a) => a.dep_asset_ref === 'auto_low')!;
    expect(low26.methodUsed).toBe('ADS_SL');
    expect(low26.section179AllowedDollars).toBe(0);
    expect(low26.bonusDepreciationDollars).toBe(0);
  });
});
