import { calculateReturn, toForm1040Tier0PdfInput } from '@taxir/calc';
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
import { assessIntake, getMissingInputs } from '@taxir/intake';
import { lintReturn } from '@taxir/lint';
import { formatWholeDollars, renderForm1040Pdf } from '@taxir/pdf';
import { describe, expect, it } from 'vitest';
import {
  assertAccountingConservation,
  assertStatutoryBounds,
  verifySchemaFieldClassification,
} from '../src/index.js';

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

describe('Wave 7 Coverage Expansion E2E (intake -> lint -> calc -> pdf)', () => {
  it('verifies 100% Layer 5 schema leaf classification (729 leaves, 0 missing, 0 extra)', () => {
    const parity = verifySchemaFieldClassification();
    expect(parity.passed).toBe(true);
    expect(parity.totalSchemaLeaves).toBe(729);
    expect(parity.missingLeaves).toEqual([]);
    expect(parity.extraRegistryEntries).toEqual([]);
  });

  it('1. Form 3921 ISO held + same-year disqualifying + prior-year qualifying basis reversal', () => {
    const intake = assessIntake({ filingStatus: 'SINGLE', hasIsoExercise3921: true }, 2026);
    expect(intake.supported).toBe(true);
    expect(intake.requiredForms.some((f) => f.formId === 'F3921')).toBe(true);
    expect(intake.requiredForms.some((f) => f.formId === 'F6251')).toBe(true);

    const input = TaxIRReturnInputSchema.parse(
      makeRaw({
        taxYear: 2026,
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              owner: 'TAXPAYER',
              box1WagesCents: cents(25_000_000),
              box2FedTaxWithheldCents: cents(5_000_000),
            },
          ],
          isoExercises: [
            {
              iso_ref: isoRef('iso_held'),
              employer_ref: employerRef('emp_1'),
              owner: 'TAXPAYER',
              dateOptionGranted: '2023-01-01',
              dateOptionExercised: '2026-03-01',
              exercisePricePerShareCents: cents(1_000),
              exerciseDateFmvPerShareCents: cents(11_000),
              sharesTransferredMicros: 1_000_000_000, // $100k Line 2i
              isDisposedInTaxYearInd: false,
            },
            {
              iso_ref: isoRef('iso_dq'),
              payer_ref: payerRef('brk_1'),
              owner: 'TAXPAYER',
              dateOptionGranted: '2023-01-01',
              dateOptionExercised: '2026-02-01',
              exercisePricePerShareCents: cents(1_000),
              exerciseDateFmvPerShareCents: cents(3_000),
              sharesTransferredMicros: 500_000_000, // $10k DQ spread
              isDisposedInTaxYearInd: true,
              dateSold: '2026-08-01',
              proceedsCents: cents(2_000_000), // $10k ord + $5k STCG
              ordinaryIncomeIncludedInW2Box1Ind: false,
            },
            {
              iso_ref: isoRef('iso_qual'),
              payer_ref: payerRef('brk_1'),
              owner: 'TAXPAYER',
              dateOptionGranted: '2022-01-01',
              dateOptionExercised: '2024-02-01',
              exercisePricePerShareCents: cents(1_000),
              exerciseDateFmvPerShareCents: cents(6_000),
              sharesTransferredMicros: 400_000_000, // -$20k Line 2k reversal
              isDisposedInTaxYearInd: true,
              dateSold: '2026-04-01',
              proceedsCents: cents(3_000_000), // $26k LTCG
              exercisedInPriorYearAmtBasisAlreadyRecognizedInd: true,
            },
          ],
        },
      })
    );

    const missing = getMissingInputs(input as unknown as Record<string, unknown>, {
      hasIsoExercise3921: true,
    });
    expect(missing.resolvedForms).toContain('F3921');
    expect(missing.activeBlockedCodes).toEqual([]);

    const computed = calculateReturn(input);
    assertAccountingConservation(input, computed);
    assertStatutoryBounds(input, computed);
    expect(computed.forms.form3921?.totalAmtPreferenceLine2iDollars).toBe(100_000);
    expect(computed.forms.form3921?.totalAmtDispositionAdjustmentLine2kDollars).toBe(-20_000);
    expect(computed.forms.form3921?.schedule1Line8kAdditionDollars).toBe(10_000);
    expect(computed.forms.schedule1.line8kStockOptionsDollars).toBe(10_000);
    expect(computed.forms.form6251.isoAmtPreferenceLine2iDollars).toBe(100_000);
    expect(computed.forms.form6251.isoDispositionAdjustmentLine2kDollars).toBe(-20_000);

    const lint = lintReturn(input, computed);
    expect(lint.passed).toBe(true);
    expect(lint.findings.some((f) => f.code === 'INFO_FORM_3921_ISO_AMT_PREFERENCE_APPLIED')).toBe(true);
  });

  it('2. Form 8801 MTC deferral vs exclusion + TMT floor + Schedule 3 Line 6b + PDF Line 20', async () => {
    const input = TaxIRReturnInputSchema.parse(
      makeRaw({
        taxYear: 2026,
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              owner: 'TAXPAYER',
              box1WagesCents: cents(22_000_000),
              box2FedTaxWithheldCents: cents(4_000_000),
            },
          ],
        },
        form8801: {
          priorYearAmtPaidCents: cents(4_000_000), // $40k
          priorYearExclusionItemsAmtCents: cents(500_000), // $5k exclusion -> $35k deferral
          priorYearMinimumTaxCreditCarryforwardCents: cents(500_000), // $5k CF -> $40k total
        },
      })
    );

    const computed = calculateReturn(input);
    assertAccountingConservation(input, computed);
    assertStatutoryBounds(input, computed);
    const f8801 = computed.forms.form8801!;
    expect(f8801.line12NetDeferralAmtDollars).toBe(35_000);
    expect(f8801.line21TotalAvailableMtcDollars).toBe(40_000);
    expect(f8801.allowableCreditLine25Dollars).toBeGreaterThan(0);
    expect(f8801.carryforwardOutLine26Dollars).toBe(40_000 - f8801.allowableCreditLine25Dollars);
    expect(computed.forms.schedule3.line6bMinimumTaxCreditDollars).toBe(
      f8801.allowableCreditLine25Dollars
    );

    const lint = lintReturn(input, computed);
    expect(lint.passed).toBe(true);
    expect(lint.findings.some((f) => f.code === 'INFO_FORM_8801_MINIMUM_TAX_CREDIT_APPLIED')).toBe(true);
    expect(lint.findings.some((f) => f.code === 'INFO_FORM_8801_CARRYFORWARD_GENERATED')).toBe(true);

    const pdfInput = toForm1040Tier0PdfInput(computed);
    expect(pdfInput.line20Schedule3Line8Credits).toBe(f8801.allowableCreditLine25Dollars);
    const rendered = await renderForm1040Pdf(pdfInput, { mode: 'clean_flattened' });
    expect(rendered.primaryPdfBytes.byteLength).toBeGreaterThan(1000);
    expect(formatWholeDollars(pdfInput.line20Schedule3Line8Credits)).toBeTruthy();
  });

  it('3. Form 4952 carryforward + Line 4g Schedule D Tax Worksheet + AMT Line 2c + Form 8960 Line 9a', () => {
    const input = TaxIRReturnInputSchema.parse(
      makeRaw({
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
          interest1099: [
            {
              payer_ref: payerRef('int_1'),
              owner: 'TAXPAYER',
              box1InterestIncomeCents: cents(500_000),
              box9SpecifiedPrivateActivityBondInterestCents: cents(300_000),
            },
          ],
          dividends1099: [
            {
              payer_ref: payerRef('div_1'),
              owner: 'TAXPAYER',
              box1aOrdinaryDividendsCents: cents(2_000_000),
              box1bQualifiedDividendsCents: cents(1_800_000),
            },
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
            mortgageInterestLine8aCents: cents(1_500_000),
            investmentInterestCents: cents(1_000_000),
          },
        },
        investmentInterest4952: {
          priorYearDisallowedInvestmentInterestCents: cents(500_000),
          electQualifiedDividendsAndLtcgCents: cents(500_000),
        },
      })
    );

    const computed = calculateReturn(input);
    assertAccountingConservation(input, computed);
    assertStatutoryBounds(input, computed);

    expect(computed.forms.form4952?.line8DeductibleInvestmentInterestDollars).toBe(12_000);
    expect(computed.forms.form4952?.line7DisallowedCarryforwardOutDollars).toBe(3_000);
    expect(computed.forms.form4952?.amtAdjustmentLine2cDollars).toBe(-3_000);
    expect(computed.forms.f1040.taxComputationMethod).toBe('SCHEDULE_D_TAX_WORKSHEET');
    expect(computed.forms.form6251.investmentInterestAmtAdjustmentLine2cDollars).toBe(-3_000);
    expect(computed.forms.form8960.netInvestmentIncomeDollars).toBe(13_000);

    const lint = lintReturn(input, computed);
    expect(lint.passed).toBe(true);
    expect(lint.hardBlocked).toBe(false);
    expect(lint.findings.some((f) => f.code === 'INFO_FORM_4952_LINE4G_PREFERENTIAL_ELECTION_APPLIED')).toBe(true);
    expect(lint.findings.some((f) => f.code === 'INFO_FORM_4952_CARRYFORWARD_GENERATED')).toBe(true);
  });

  it('4. Form 8283 Section A/B + bargain sale + 50%/30%/20% + TY 2026 0.5% floor vs TY 2025', () => {
    const build = (taxYear: 2025 | 2026) =>
      TaxIRReturnInputSchema.parse(
        makeRaw({
          taxYear,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                owner: 'TAXPAYER',
                box1WagesCents: cents(10_000_000),
              },
            ],
          },
          deductions: {
            method: 'ITEMIZED',
            itemized: { mortgageInterestLine8aCents: cents(1_000_000) },
          },
          noncashCharity8283: [
            {
              gift_8283_ref: gift8283Ref('g_pub_stock'),
              donee_ref: payerRef('ch_1'),
              propertyCategory: 'PUBLICLY_TRADED_SECURITIES',
              doneeType: 'PRIVATE_NONOPERATING_FOUNDATION_30PCT',
              holdingPeriod: 'LONG_TERM',
              dateContributed: `${taxYear}-04-01`,
              donorCostOrAdjustedBasisCents: cents(300_000),
              fairMarketValueCents: cents(800_000), // 20% bucket, Section A
            },
            {
              gift_8283_ref: gift8283Ref('g_real_est'),
              donee_ref: payerRef('ch_2'),
              propertyCategory: 'REAL_ESTATE',
              doneeType: 'PUBLIC_CHARITY_50PCT',
              holdingPeriod: 'LONG_TERM',
              dateContributed: `${taxYear}-06-01`,
              donorCostOrAdjustedBasisCents: cents(1_000_000),
              fairMarketValueCents: cents(2_000_000),
              bargainSaleAmountReceivedCents: cents(500_000), // net $15k -> Section B, 30% bucket
              hasQualifiedAppraisalInd: true,
              hasDoneeAcknowledgmentInd: true,
            },
          ],
        })
      );

    const r2025 = calculateReturn(build(2025));
    const r2026 = calculateReturn(build(2026));
    assertAccountingConservation(build(2025), r2025);
    assertAccountingConservation(build(2026), r2026);
    expect(r2026.forms.form8283?.sectionACount).toBe(1);
    expect(r2026.forms.form8283?.sectionBCount).toBe(1);
    expect(r2026.forms.form8283?.bucket20PctDollars).toBe(8_000);
    expect(r2026.forms.form8283?.bucket30PctDollars).toBe(15_000);
    expect(r2025.forms.scheduleA.deductibleCharitableDollars).toBe(23_000);
    expect(r2026.forms.scheduleA.charitableFloorDollars).toBe(500);
    expect(r2026.forms.scheduleA.deductibleCharitableDollars).toBe(22_500);
    expect(lintReturn(build(2026), r2026).passed).toBe(true);
  });

  it('5. Form 4547 TY 2025 disabled vs TY 2026 $1,000 pilot / $5,000 cap / $2,500 §128 (strictly informational)', () => {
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
        annualPrivateContributionCents: cents(300_000),
        employerSection128ContributionCents: cents(250_000),
      },
    ];
    const base2026 = TaxIRReturnInputSchema.parse(
      makeRaw({
        taxYear: 2026,
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              owner: 'TAXPAYER',
              box1WagesCents: cents(9_000_000),
            },
          ],
        },
      })
    );
    const i2026 = TaxIRReturnInputSchema.parse({ ...base2026, trumpAccounts4547: accounts });
    const i2025 = TaxIRReturnInputSchema.parse({ ...base2026, taxYear: 2025, trumpAccounts4547: accounts });

    const rWithout = calculateReturn(base2026);
    const r2026 = calculateReturn(i2026);
    const r2025 = calculateReturn(i2025);

    expect(r2026.forms.f1040.line24TotalTax).toBe(rWithout.forms.f1040.line24TotalTax);
    expect(r2026.forms.f1040.line34Overpaid).toBe(rWithout.forms.f1040.line34Overpaid);
    expect(r2026.forms.f1040.line37AmountYouOwe).toBe(rWithout.forms.f1040.line37AmountYouOwe);
    expect(r2026.forms.form4547?.totalPilotContributionsDollars).toBe(1_000);
    expect(r2026.forms.form4547?.totalExcessContributionsDollars).toBe(500);
    expect(r2026.forms.form4547?.totalEmployerExcessOverCapDollars).toBe(0);
    expect(lintReturn(i2026, r2026).findings.some((f) => f.code === 'WARN_FORM_4547_CONTRIBUTION_LIMIT_EXCEEDED')).toBe(true);

    expect(r2025.forms.form4547?.enabledForTaxYear).toBe(false);
    expect(r2025.forms.form4547?.totalPilotContributionsDollars).toBe(0);
    expect(lintReturn(i2025, r2025).findings.some((f) => f.code === 'ERR_FORM_4547_NOT_EFFECTIVE_BEFORE_2026')).toBe(true);
  });

  it('6. Retained ~5% tail hard-blocks remain enforced (F1040NR, F8621, F5471, F8865, F3520, F8615, F8814, SCH_F, SCH_H, F3800, F8833)', () => {
    const blockedCases: Array<[Partial<TaxIRReturnInputRaw>, string]> = [
      [{ header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residencyStatus: 'NRA' } }, 'ERR_1040NR_OR_DUAL_STATUS'],
      [{ scopeTriggers: { ownsForeignPooledFundPfic: true, hasPficSaleOrDistribution: true } }, 'ERR_PFIC_8621_REQUIRED'],
      [{ scopeTriggers: { ownsForeignCorp10PctPlus: true } }, 'ERR_INTL_ENTITY_OR_GIFT'],
      [{ scopeTriggers: { ownsForeignPartnership10PctOr100k: true } }, 'ERR_INTL_ENTITY_OR_GIFT'],
      [{ scheduleB: { hasForeignTrust: true } }, 'ERR_INTL_ENTITY_OR_GIFT'],
      [{ scopeTriggers: { electsForm8814: true } }, 'ERR_KIDDIE_TAX_UNSUPPORTED'],
      [{ scopeTriggers: { hasScheduleFOrH: true } }, 'ERR_UNSUPPORTED_COMPLEX_FORM'],
      [{ scopeTriggers: { hasForm3800GeneralBusinessCredit: true } }, 'ERR_UNSUPPORTED_COMPLEX_FORM'],
      [{ scopeTriggers: { hasForm8833TreatyPosition: true } }, 'ERR_UNSUPPORTED_COMPLEX_FORM'],
      [{ scopeTriggers: { hasForm6781Sec1256Contracts: true } }, 'ERR_UNSUPPORTED_COMPLEX_FORM'],
      [{ scopeTriggers: { hasForm6252InstallmentSale: true } }, 'ERR_UNSUPPORTED_COMPLEX_FORM'],
      [{ scopeTriggers: { hasPriorYearNolCarryover: true } }, 'ERR_UNSUPPORTED_COMPLEX_FORM'],
      [{ scopeTriggers: { hasForm8839AdoptionCredit: true } }, 'ERR_UNSUPPORTED_COMPLEX_FORM'],
      [{ scopeTriggers: { hasForm2210UnderpaymentPenalty: true } }, 'ERR_UNSUPPORTED_COMPLEX_FORM'],
      [{ scopeTriggers: { hasOtherUnsupportedTaxFormOrCredit: true } }, 'ERR_UNSUPPORTED_COMPLEX_FORM'],
      [
        {
          income: {
            w2: [],
            scheduleK1: [
              {
                k1_ref: 'k1_tail',
                entityType: 'PARTNERSHIP_1065',
                hasUnsupportedK1OtherCodesInd: true,
              },
            ],
          },
        },
        'ERR_UNSUPPORTED_COMPLEX_FORM',
      ],
    ];

    for (const [override, expectedCode] of blockedCases) {
      const input = TaxIRReturnInputSchema.parse(makeRaw(override));
      const report = lintReturn(input);
      expect(report.hardBlocked).toBe(true);
      expect(report.blockedCodes).toContain(expectedCode);
    }

    expect(assessIntake({ hasForm3800GeneralBusinessCredit: true }).supported).toBe(false);
    expect(assessIntake({ electsForm8814: true }).supported).toBe(false);
    for (const signalKey of [
      'hasForm6781Sec1256Contracts',
      'hasForm6252InstallmentSale',
      'hasPriorYearNolCarryover',
      'hasForm8839AdoptionCredit',
      'hasForm2210UnderpaymentPenalty',
      'hasOtherUnsupportedTaxFormOrCredit',
      'hasScheduleK1UnsupportedOtherCodes',
    ] as const) {
      expect(assessIntake({ [signalKey]: true }).supported, signalKey).toBe(false);
    }
  });
});
