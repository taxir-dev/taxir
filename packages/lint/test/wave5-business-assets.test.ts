import {
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  bizRef,
  cents,
  depAssetRef,
  homeOfficeRef,
  propDispRef,
  rateBps,
  rentalRef,
  type TaxIRReturnInput,
} from '@taxir/core';
import { calculateReturn } from '@taxir/calc';
import { describe, expect, it } from 'vitest';
import { WAVE5_LINT_CODES, lintReturn } from '../src/index.js';

function parseInput(raw: Record<string, unknown>): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: { w2: [] },
    ...raw,
  });
}

describe('Wave 5 lint rules (Form 4562, Form 8829, Form 4797)', () => {
  it('emits all 10 Wave 5 lint codes across valid and invalid scenarios', () => {
    const seen = new Set<string>();

    // 1. Form 4562: listed property <= 50%, Mid-Quarter, § 179 carryforward, AMT Line 2l
    const f4562Input = parseInput({
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(3_000_000),
          },
        ],
      },
      depreciation4562: {
        electOutBonusClasses: ['5_YR'],
        assets: [
          {
            dep_asset_ref: depAssetRef('a_q4'),
            activityType: 'SCHEDULE_C',
            biz_ref: bizRef('biz_1'),
            recoveryClass: '5_YR',
            placedInServiceYear: 2026,
            placedInServiceMonth: 11,
            costBasisCents: cents(5_000_000),
          },
          {
            dep_asset_ref: depAssetRef('a_179'),
            activityType: 'SCHEDULE_C',
            biz_ref: bizRef('biz_1'),
            recoveryClass: '5_YR',
            placedInServiceYear: 2026,
            placedInServiceMonth: 2,
            costBasisCents: cents(8_000_000),
            electSection179Cents: cents(8_000_000),
          },
          {
            dep_asset_ref: depAssetRef('auto_50'),
            activityType: 'SCHEDULE_C',
            biz_ref: bizRef('biz_1'),
            recoveryClass: '5_YR',
            placedInServiceYear: 2026,
            placedInServiceMonth: 3,
            costBasisCents: cents(4_000_000),
            listedPropertyType: 'PASSENGER_AUTO',
            businessUseBps: rateBps(5_000),
          },
        ],
      },
    });
    const f4562Report = lintReturn(f4562Input, calculateReturn(f4562Input));
    f4562Report.findings.forEach((f) => seen.add(f.code));
    expect(f4562Report.hardBlocked).toBe(false);

    // 2. Form 8829: Schedule A split + carryover
    const f8829Input = parseInput({
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(500_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          mortgageInterestLine8aCents: cents(2_000_000),
          stateAndLocalRealEstateTaxCents: cents(1_000_000),
        },
      },
      homeOffice8829: [
        {
          home_office_ref: homeOfficeRef('ho_1'),
          biz_ref: bizRef('biz_1'),
          officeSqFt: 400,
          totalHomeSqFt: 2_000,
          indirectMortgageInterestCents: cents(2_000_000),
          indirectRealEstateTaxesCents: cents(1_000_000),
          indirectUtilitiesCents: cents(500_000),
        },
      ],
    });
    const f8829Report = lintReturn(f8829Input, calculateReturn(f8829Input));
    f8829Report.findings.forEach((f) => seen.add(f.code));

    // 3. Form 8829 errors: conflicts with simplified & invalid sq ft
    const f8829ErrInput = parseInput({
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(500_000),
            simplifiedHomeOfficeSqFt: 100,
          },
        ],
      },
      homeOffice8829: [
        {
          home_office_ref: homeOfficeRef('ho_bad'),
          biz_ref: bizRef('biz_1'),
          officeSqFt: 3_000,
          totalHomeSqFt: 2_000,
        },
      ],
    });
    const f8829ErrReport = lintReturn(f8829ErrInput, calculateReturn(f8829ErrInput));
    f8829ErrReport.findings.forEach((f) => seen.add(f.code));
    expect(f8829ErrReport.passed).toBe(false);
    expect(f8829ErrReport.hardBlocked).toBe(false);

    // 4. Form 4797: § 1245 recapture + § 1231 lookback
    const f4797Input = parseInput({
      businessPropertySales4797: {
        prior5YearNonrecapturedSec1231LossesCents: cents(1_000_000),
        dispositions: [
          {
            prop_disp_ref: propDispRef('d_1245'),
            activityType: 'SCHEDULE_C',
            biz_ref: bizRef('biz_1'),
            propertyClass: 'SEC_1245_PERSONAL',
            heldMoreThanOneYearInd: true,
            grossSalesPriceCents: cents(12_000_000),
            costOrOtherBasisCents: cents(10_000_000),
            depreciationAllowedOrAllowableCents: cents(3_000_000),
          },
          {
            prop_disp_ref: propDispRef('d_1231'),
            activityType: 'SCHEDULE_E_RENTAL',
            rental_ref: rentalRef('rent_1'),
            propertyClass: 'SEC_1231_NONDEPRECIABLE',
            heldMoreThanOneYearInd: true,
            grossSalesPriceCents: cents(5_000_000),
            costOrOtherBasisCents: cents(4_000_000),
          },
        ],
      },
    });
    const f4797Report = lintReturn(f4797Input, calculateReturn(f4797Input));
    f4797Report.findings.forEach((f) => seen.add(f.code));

    for (const code of WAVE5_LINT_CODES) {
      expect(seen.has(code), `Missing Wave 5 lint code ${code}`).toBe(true);
    }
  });
});
