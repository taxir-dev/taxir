import { calculateReturn } from '@taxir/calc';
import {
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  cents,
  employerRef,
  gift8283Ref,
  isoRef,
  payerRef,
  trumpAccountRef,
  w2Ref,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { describe, expect, it } from 'vitest';
import { WAVE7_LINT_CODES, lintReturn } from '../src/index.js';

function makeInput(raw: Partial<TaxIRReturnInputRaw> = {}) {
  return TaxIRReturnInputSchema.parse({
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
  });
}

describe('Wave 7 lint rules (all 13 codes)', () => {
  it('emits Form 3921 invalid date order, W-2 mismatch warning, and ISO AMT info', () => {
    const input = makeInput({
      income: {
        w2: [],
        isoExercises: [
          {
            iso_ref: isoRef('iso_bad_dates'),
            owner: 'TAXPAYER',
            dateOptionGranted: '2026-05-01',
            dateOptionExercised: '2026-02-01', // invalid < grant
            exercisePricePerShareCents: cents(1_000),
            exerciseDateFmvPerShareCents: cents(3_000),
            sharesTransferredMicros: 100_000_000,
            isDisposedInTaxYearInd: false,
          },
          {
            iso_ref: isoRef('iso_mismatch'),
            owner: 'TAXPAYER',
            dateOptionGranted: '2023-01-01',
            dateOptionExercised: '2026-01-10',
            exercisePricePerShareCents: cents(1_000),
            exerciseDateFmvPerShareCents: cents(4_000),
            sharesTransferredMicros: 100_000_000, // $3,000 spread
            isDisposedInTaxYearInd: true,
            dateSold: '2026-04-01',
            proceedsCents: cents(500_000), // $5,000 proceeds -> $3,000 ordinary income
            ordinaryIncomeIncludedInW2Box1Ind: true,
            w2Box1ReportedOrdinaryIncomeCents: cents(150_000), // mismatch ($1,500 vs $3,000)
          },
        ],
      },
    });
    const report = lintReturn(input);
    const codes = report.findings.map((f) => f.code);
    expect(codes).toContain('ERR_FORM_3921_INVALID_DATE_ORDER');
    expect(codes).toContain('WARN_FORM_3921_W2_ORDINARY_INCOME_MISMATCH');
    expect(codes).toContain('INFO_FORM_3921_ISO_AMT_PREFERENCE_APPLIED');
    expect(report.passed).toBe(false);
    expect(report.hardBlocked).toBe(false);
  });

  it('emits Form 8801 MTC applied and carryforward generated info codes when computed is passed', () => {
    const input = makeInput({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(18_000_000),
          },
        ],
      },
      form8801: {
        priorYearAmtPaidCents: cents(5_000_000), // $50,000
        priorYearExclusionItemsAmtCents: cents(500_000), // $5,000 -> $45,000 deferral > tax gap
      },
    });
    const computed = calculateReturn(input);
    const report = lintReturn(input, computed);
    const codes = report.findings.map((f) => f.code);
    expect(codes).toContain('INFO_FORM_8801_MINIMUM_TAX_CREDIT_APPLIED');
    expect(codes).toContain('INFO_FORM_8801_CARRYFORWARD_GENERATED');
    expect(report.passed).toBe(true);
  });

  it('emits Form 4952 Line 4g election and carryforward info codes', () => {
    const input = makeInput({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(20_000_000),
          },
        ],
        interest1099: [
          { payer_ref: payerRef('int_1'), owner: 'TAXPAYER', box1InterestIncomeCents: cents(200_000) },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            owner: 'TAXPAYER',
            box1aOrdinaryDividendsCents: cents(1_000_000),
            box1bQualifiedDividendsCents: cents(900_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: { investmentInterestCents: cents(1_200_000) },
      },
      investmentInterest4952: {
        electQualifiedDividendsAndLtcgCents: cents(500_000),
      },
    });
    const computed = calculateReturn(input);
    const report = lintReturn(input, computed);
    const codes = report.findings.map((f) => f.code);
    expect(codes).toContain('INFO_FORM_4952_LINE4G_PREFERENTIAL_ELECTION_APPLIED');
    expect(codes).toContain('INFO_FORM_4952_CARRYFORWARD_GENERATED');
    expect(report.passed).toBe(true);
  });

  it('emits Form 8283 schedule required, appraisal required, and 1098-C/condition warnings', () => {
    const missingSchedule = makeInput({
      scopeTriggers: { hasNoncashCharityOver500Form8283: true },
    });
    expect(lintReturn(missingSchedule).findings.map((f) => f.code)).toContain(
      'ERR_FORM_8283_SCHEDULE_REQUIRED'
    );

    const giftsInput = makeInput({
      noncashCharity8283: [
        {
          gift_8283_ref: gift8283Ref('g_art'),
          donee_ref: payerRef('d_1'),
          propertyCategory: 'ART_COLLECTIBLES',
          dateContributed: '2026-04-01',
          donorCostOrAdjustedBasisCents: cents(200_000),
          fairMarketValueCents: cents(800_000), // > $5k non-public-stock
          hasQualifiedAppraisalInd: false,
          hasDoneeAcknowledgmentInd: false,
        },
        {
          gift_8283_ref: gift8283Ref('g_car'),
          donee_ref: payerRef('d_2'),
          propertyCategory: 'VEHICLE_BOAT_PLANE',
          dateContributed: '2026-05-01',
          donorCostOrAdjustedBasisCents: cents(300_000),
          fairMarketValueCents: cents(200_000), // > $500 missing 1098-C
          hasForm1098CInd: false,
        },
        {
          gift_8283_ref: gift8283Ref('g_clothes'),
          donee_ref: payerRef('d_3'),
          propertyCategory: 'CLOTHING_HOUSEHOLD',
          dateContributed: '2026-06-01',
          donorCostOrAdjustedBasisCents: cents(80_000),
          fairMarketValueCents: cents(60_000),
          isGoodUsedConditionOrBetterInd: false,
        },
      ],
    });
    const report = lintReturn(giftsInput);
    const codes = report.findings.map((f) => f.code);
    expect(codes).toContain('ERR_FORM_8283_QUALIFIED_APPRAISAL_REQUIRED');
    expect(codes).toContain('WARN_FORM_8283_FORM_1098C_OR_CONDITION_MISSING');
    expect(report.passed).toBe(false);
    expect(report.hardBlocked).toBe(false);
  });

  it('emits Form 4547 not-effective-before-2026, pilot-ineligible, and contribution-limit-exceeded codes', () => {
    const r2025 = lintReturn(
      makeInput({
        taxYear: 2025,
        trumpAccounts4547: [
          {
            trump_account_ref: trumpAccountRef('ta_1'),
            owner: 'TAXPAYER',
            electsInitialAccountEstablishmentInd: true,
          },
        ],
      })
    );
    expect(r2025.findings.map((f) => f.code)).toContain('ERR_FORM_4547_NOT_EFFECTIVE_BEFORE_2026');
    expect(r2025.passed).toBe(false);

    const r2026 = lintReturn(
      makeInput({
        taxYear: 2026,
        trumpAccounts4547: [
          {
            trump_account_ref: trumpAccountRef('ta_1'),
            owner: 'TAXPAYER',
            beneficiaryUnder18AtYearEndInd: true,
            hasValidWorkSsnInd: false,
            bornInPilotWindow2025To2028Ind: true,
            isUsCitizenInd: true,
            electsSection6434PilotContributionInd: true,
            annualPrivateContributionCents: cents(400_000),
            employerSection128ContributionCents: cents(300_000), // exceeds both $5k total & $2.5k §128
          },
        ],
      })
    );
    const codes = r2026.findings.map((f) => f.code);
    expect(codes).toContain('ERR_FORM_4547_PILOT_INELIGIBLE');
    expect(codes).toContain('WARN_FORM_4547_CONTRIBUTION_LIMIT_EXCEEDED');
    expect(WAVE7_LINT_CODES).toHaveLength(13);
  });
});
