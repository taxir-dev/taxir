import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { calculateReturn, toForm1040Tier0PdfInput } from '@taxir/calc';
import {
  cents,
  employerRef,
  getRuleset,
  payerRef,
  rentalRef,
  TaxIRReturnInputSchema,
  w2Ref,
} from '@taxir/core';
import { assessIntake, getMissingInputs, getRuleFacts } from '@taxir/intake';
import { lintReturn } from '@taxir/lint';
import {
  buildScheduleEOverflowSpecs,
  renderForm1040Pdf,
  renderScheduleEStatementPdf,
  SCHEDULE_E_DIRECT_PROPERTY_LIMIT,
  SCHEDULE_E_OVERFLOW_STATEMENT_FILENAME,
} from '@taxir/pdf';
import {
  ALL_STRATUM_4B_CASES,
  ALL_WAVE3_GOLDEN_CASES,
  arbitraryTier2BoundaryProbeInput,
  arbitraryTier2ReturnInput,
  assertAccountingConservation,
  assertAmt2026PhaseoutExceeds2025Above1252700,
  assertForm8582MagiMonotonicity,
  assertStatutoryBounds,
  assertTier2OrderInvariance,
  assertTier2StatutoryInvariants,
  runTier01MutationAudit,
  STRATUM_1_GOLDEN_RETURNS,
  STRATUM_2_GOLDEN_RETURNS,
  STRATUM_3_GOLDEN_RETURNS,
  STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS,
  STRATUM_4B_GOLDEN_RETURNS,
  STRATUM_6_GUARDRAIL_RETURNS,
  verifySchemaFieldClassification,
  WAVE3_PRIMARY_GOLDEN_RETURNS,
} from '../src/index.js';

describe('Wave 3 end-to-end cross-package convergence verification (58/80 primary golden milestone)', () => {
  it('locks the 58/80 primary golden milestone across Strata 1, 2, 3, 4a, 4b, and 6 (109 total cases)', () => {
    expect(STRATUM_1_GOLDEN_RETURNS).toHaveLength(12);
    expect(STRATUM_2_GOLDEN_RETURNS).toHaveLength(12);
    expect(STRATUM_3_GOLDEN_RETURNS).toHaveLength(12);
    expect(STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS).toHaveLength(6);
    expect(STRATUM_4B_GOLDEN_RETURNS).toHaveLength(8);
    expect(STRATUM_6_GUARDRAIL_RETURNS).toHaveLength(8);
    expect(WAVE3_PRIMARY_GOLDEN_RETURNS).toHaveLength(58);
    expect(ALL_WAVE3_GOLDEN_CASES).toHaveLength(109);

    const primaryIds = new Set(WAVE3_PRIMARY_GOLDEN_RETURNS.map((c) => c.id));
    expect(primaryIds.size).toBe(58);

    const allIds = new Set(ALL_WAVE3_GOLDEN_CASES.map((c) => c.id));
    expect(allIds.size).toBe(109);

    for (const year of [2025, 2026] as const) {
      const manifest = getRuleset(year).capabilityManifest;
      for (const formId of ['SCH_E', 'F8582', 'F8959', 'F8960', 'F6251', 'F4868'] as const) {
        expect(manifest.forms[formId].status).toBe('SUPPORTED');
      }
    }

    const parity = verifySchemaFieldClassification();
    expect(parity.passed).toBe(true);
    expect(parity.totalSchemaLeaves).toBe(343);
  });

  it('converges all 13 Stratum 4b cases end-to-end across @taxir/calc, @taxir/lint, and @taxir/intake', () => {
    for (const item of ALL_STRATUM_4B_CASES) {
      const computed = calculateReturn(item.input);
      assertAccountingConservation(item.input, computed);
      assertStatutoryBounds(item.input, computed);

      expect(computed.forms.f1040, `${item.id} f1040`).toEqual(item.expected.f1040);
      expect(computed.forms.schedule1, `${item.id} schedule1`).toEqual(item.expected.schedule1);
      expect(computed.forms.schedule2, `${item.id} schedule2`).toEqual(item.expected.schedule2);
      expect(computed.forms.schedule3, `${item.id} schedule3`).toEqual(item.expected.schedule3);
      expect(computed.forms.scheduleE, `${item.id} scheduleE`).toEqual(item.expected.scheduleE);
      expect(computed.forms.form8582, `${item.id} form8582`).toEqual(item.expected.form8582);
      expect(computed.forms.form8959, `${item.id} form8959`).toEqual(item.expected.form8959);
      expect(computed.forms.form8960, `${item.id} form8960`).toEqual(item.expected.form8960);
      expect(computed.forms.form6251, `${item.id} form6251`).toEqual(item.expected.form6251);
      expect(computed.forms.form4868, `${item.id} form4868`).toEqual(item.expected.form4868);
      expect([...computed.attachedForms].sort(), `${item.id} attachedForms`).toEqual(
        [...item.expected.attachedForms].sort()
      );

      const lint = lintReturn(item.input, computed);
      expect(lint.hardBlocked, `${item.id} hardBlocked`).toBe(false);
      expect(lint.passed, `${item.id} lint.passed`).toBe(true);
      expect(lint.findings.map((f) => f.code), `${item.id} lint codes`).toEqual(
        item.expected.expectedTier2LintCodes
      );

      const missing = getMissingInputs(item.input as unknown as Record<string, unknown>);
      expect(missing.isCompleteForCalculation, `${item.id} intake complete`).toBe(true);
      expect(missing.activeBlockedCodes, `${item.id} blockedCodes`).toEqual([]);
    }
  });

  it('verifies live @taxir/calc against Tier 2 fast-check property invariants, monotonicity & order invariance', () => {
    const liveEvaluate = (input: Parameters<typeof calculateReturn>[0]) => calculateReturn(input);

    fc.assert(
      fc.property(arbitraryTier2ReturnInput({ includeBoundaryProbes: true }), (payload) => {
        const result = liveEvaluate(payload);
        assertAccountingConservation(payload, result);
        assertStatutoryBounds(payload, result);
        assertTier2StatutoryInvariants(payload, result);
      }),
      { numRuns: 150, seed: 20261219 }
    );

    fc.assert(
      fc.property(arbitraryTier2BoundaryProbeInput(), (payload) => {
        const result = liveEvaluate(payload);
        assertAccountingConservation(payload, result);
        assertTier2StatutoryInvariants(payload, result);
      }),
      { numRuns: 80, seed: 20261220 }
    );

    fc.assert(
      fc.property(
        arbitraryTier2ReturnInput({ maxRentals: 4, includeBoundaryProbes: false }),
        fc.integer({ min: 1_000, max: 50_000 }),
        (payload, bumpDollars) => {
          assertForm8582MagiMonotonicity(payload, liveEvaluate, bumpDollars);
        }
      ),
      { numRuns: 80, seed: 20261221 }
    );

    fc.assert(
      fc.property(
        arbitraryTier2ReturnInput({ maxRentals: 0, includeBoundaryProbes: false }),
        fc.integer({ min: 1_252_701, max: 1_650_000 }),
        (payload, targetAmti) => {
          assertAmt2026PhaseoutExceeds2025Above1252700(payload, liveEvaluate, targetAmti);
        }
      ),
      { numRuns: 60, seed: 20261222 }
    );

    fc.assert(
      fc.property(arbitraryTier2ReturnInput({ maxRentals: 5 }), (payload) => {
        assertTier2OrderInvariance(payload, liveEvaluate);
      }),
      { numRuns: 60, seed: 20261223 }
    );
  });

  it('compiles a combined Tier 2 stress return through calc, lint, intake, Form 1040 PDF & >3 Schedule E overflow PDF', async () => {
    const stressInput = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
      },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(32_000_000),
            box2FedTaxWithheldCents: cents(7_000_000),
            box5MedicareWagesCents: cents(32_000_000),
            box6MedicareTaxWithheldCents: cents(572_000),
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('bank_1'),
            box1InterestIncomeCents: cents(1_500_000),
            box8TaxExemptInterestCents: cents(1_500_000),
            box9SpecifiedPrivateActivityBondInterestCents: cents(1_500_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('brok_1'),
            box1aOrdinaryDividendsCents: cents(3_000_000),
            box1bQualifiedDividendsCents: cents(2_500_000),
          },
        ],
        scheduleERentals: [
          {
            rental_ref: rentalRef('prop_1'),
            propertyType: 'SINGLE_FAMILY',
            activeParticipationInd: true,
            rentsReceivedCents: cents(3_600_000),
            mortgageInterestPaidBanksCents: cents(2_200_000),
            taxesCents: cents(600_000),
            priorYearContinuingDepreciationCents: cents(1_200_000),
          },
          {
            rental_ref: rentalRef('prop_2'),
            propertyType: 'MULTI_FAMILY',
            activeParticipationInd: true,
            rentsReceivedCents: cents(2_400_000),
            mortgageInterestPaidBanksCents: cents(1_800_000),
            taxesCents: cents(500_000),
          },
          {
            rental_ref: rentalRef('prop_3'),
            propertyType: 'COMMERCIAL',
            activeParticipationInd: true,
            rentsReceivedCents: cents(4_000_000),
            managementFeesCents: cents(800_000),
            repairsCents: cents(600_000),
          },
          {
            rental_ref: rentalRef('prop_4'),
            propertyType: 'VACATION_SHORT_TERM',
            fairRentalDays: 100,
            personalUseDays: 20,
            rentsReceivedCents: cents(1_500_000),
            cleaningAndMaintenanceCents: cents(800_000),
            utilitiesCents: cents(1_100_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(3_500_000),
          mortgageInterestLine8aCents: cents(1_800_000),
        },
      },
      amt: {
        otherAmtAdjustmentsCents: cents(25_000_000),
      },
      payments: {
        extensionPaymentCents: cents(1_000_000),
      },
      extension4868: {
        requestingExtensionInd: true,
        outOfCountryOnDueDateInd: false,
        amountPaidWithExtensionCents: cents(1_000_000),
      },
    });

    const computed = calculateReturn(stressInput);
    assertAccountingConservation(stressInput, computed);
    assertStatutoryBounds(stressInput, computed);
    assertTier2StatutoryInvariants(stressInput, computed);

    expect(computed.forms.scheduleE?.requiresOverflowStatementPdf).toBe(true);
    expect(computed.forms.scheduleE?.properties).toHaveLength(4);
    expect(computed.attachedForms).toEqual(
      expect.arrayContaining([
        'F1040',
        'SCH_B',
        'SCH_3',
        'SCH_1',
        'SCH_2',
        'SCH_A',
        'SCH_E',
        'F8959',
        'F8960',
        'F6251',
        'F4868',
      ])
    );

    const lint = lintReturn(stressInput, computed);
    expect(lint.hardBlocked).toBe(false);
    expect(lint.passed).toBe(true);
    const lintCodes = new Set(lint.findings.map((f) => f.code));
    expect(lintCodes.has('WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT')).toBe(true);
    expect(lintCodes.has('INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED')).toBe(true);

    const missing = getMissingInputs(stressInput as unknown as Record<string, unknown>);
    expect(missing.isCompleteForCalculation).toBe(true);

    const intake = assessIntake({
      filingStatus: 'MFJ',
      ageBand: '24_to_54',
      spouseAgeBand: '24_to_54',
      hasW2Wages: true,
      hasRentalRealEstate: true,
      rentalPropertyCount: 4,
      hasAmtPreferenceItems6251: true,
      hasPrivateActivityBondInterest: true,
      requestingExtension4868: true,
    });
    expect(intake.supported).toBe(true);
    expect(getRuleFacts({ topic: 'amt' }, 2026).length).toBeGreaterThanOrEqual(5);
    expect(getRuleFacts({ topic: 'rental_real_estate' }, 2026).length).toBeGreaterThanOrEqual(1);

    const rendered1040 = await renderForm1040Pdf(toForm1040Tier0PdfInput(computed, stressInput.header), {
      mode: 'draft_watermarked',
    });
    expect(rendered1040.pageCount).toBe(2);

    const specs = buildScheduleEOverflowSpecs({ returnInput: stressInput });
    expect(specs.length).toBeGreaterThanOrEqual(1);

    const overflowPdf = await renderScheduleEStatementPdf(
      { returnInput: stressInput },
      { mode: 'draft_watermarked' }
    );
    expect(overflowPdf.fileName).toBe(SCHEDULE_E_OVERFLOW_STATEMENT_FILENAME);
    expect(overflowPdf.directPropertyCount).toBe(SCHEDULE_E_DIRECT_PROPERTY_LIMIT);
    expect(overflowPdf.overflowPropertyCount).toBe(1);
    expect(overflowPdf.requiresOverflowStatementPdf).toBe(true);
    expect(overflowPdf.pageCount).toBeGreaterThanOrEqual(1);
    expect(overflowPdf.pdfBytes.byteLength).toBeGreaterThan(1_000);
  });

  it('maintains >= 90% Tier 0–1 critical-boundary mutation kill score after Wave 3 convergence', async () => {
    const report = await runTier01MutationAudit();
    expect(report.totalMutants).toBeGreaterThan(0);
    expect(report.killScore).toBeGreaterThanOrEqual(0.9);
  });
});
