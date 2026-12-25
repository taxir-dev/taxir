import { describe, expect, it } from 'vitest';
import { calculateReturn, toForm1040Tier0PdfInput } from '@taxir/calc';
import {
  HARD_STOP_LINT_CODES,
  SUPPORTED_TAX_YEARS,
  type TaxIRReturnInput,
} from '@taxir/core';
import {
  assessIntake,
  getMissingInputs,
  getRuleFacts,
  type IntakeSignals,
} from '@taxir/intake';
import {
  explainIrsReject,
  IRS_REJECT_CODES,
  lintReturn,
} from '@taxir/lint';
import { renderForm1040Pdf } from '@taxir/pdf';
import {
  ALL_STRATUM_1_CASES,
  ALL_STRATUM_6_CASES,
  runWave1VerificationSuite,
  STRATUM_1_GOLDEN_RETURNS,
  type IntakeSignalsInput,
} from '../src/index.js';

function adaptIntakeSignals(signals: IntakeSignalsInput): IntakeSignals {
  return {
    ...signals,
    ...(signals.hasPficExposure !== undefined
      ? { hasForeignPooledFundPfic: signals.hasPficExposure }
      : {}),
    ...(signals.claimsVehicleLoanInterest !== undefined
      ? { claimsSelfEmployedTipsOrOvertimeOrAutoInterest: signals.claimsVehicleLoanInterest }
      : {}),
    ...(signals.eligibleForEic !== undefined
      ? { potentiallyEitcEligible: signals.eligibleForEic }
      : {}),
    ...(signals.kiddieTaxApplies !== undefined
      ? { hasUnearnedIncomeOverKiddieThreshold: signals.kiddieTaxApplies }
      : {}),
  };
}

describe('Wave 1 end-to-end cross-package convergence verification', () => {
  it('passes runWave1VerificationSuite across real @taxir/calc, @taxir/lint, @taxir/intake, and @taxir/pdf', async () => {
    const report = await runWave1VerificationSuite(
      {
        calculateReturn: (input, options) => calculateReturn(input, options),
        lintReturn: (input, computed) => lintReturn(input, computed),
        assessIntake: (signals, taxYear) => assessIntake(adaptIntakeSignals(signals), taxYear),
        getMissingInputs: (partialReturn, signals) =>
          getMissingInputs(partialReturn, signals ? adaptIntakeSignals(signals) : undefined),
        renderForm1040Pdf: (input, options) => renderForm1040Pdf(input, options),
      },
      {
        fuzzRuns: 100,
        boundaryProbeRuns: 50,
        fuzzSeed: 20261218,
        runOracleChecks: true,
        runPdfSmokeChecks: true,
        throwOnFailure: true,
      }
    );

    expect(report.passed).toBe(true);
    expect(report.stratum1Checked).toBe(ALL_STRATUM_1_CASES.length);
    expect(report.stratum1Failures).toEqual([]);
    expect(report.stratum6Report.passed).toBe(true);
    expect(report.stratum6Report.coveredHardStopCodes).toEqual([...HARD_STOP_LINT_CODES]);
    expect(report.oracleSummary.failures).toEqual([]);
    expect(report.fuzzSummary.passed).toBe(true);
    expect(report.layer5Summary.schemaClassification.passed).toBe(true);
    expect(report.layer5Summary.intakeCompleteness?.passed).toBe(true);
    expect(report.pdfSmokeSummary.failures).toEqual([]);
  }, 180_000);

  it('passes every Stratum 1 golden return cleanly through @taxir/lint without false hard-stops', () => {
    for (const testCase of ALL_STRATUM_1_CASES) {
      const computed = calculateReturn(testCase.input);
      const lintReport = lintReturn(testCase.input, computed);
      expect(lintReport.hardBlocked, `${testCase.id} unexpectedly hard-blocked`).toBe(false);
    }
  });

  it('maps @taxir/calc output via toForm1040Tier0PdfInput into @taxir/pdf renderForm1040Pdf', async () => {
    const sample = STRATUM_1_GOLDEN_RETURNS[0]!;
    const computed = calculateReturn(sample.input);
    const pdfInput = toForm1040Tier0PdfInput(computed, sample.input.header);
    const pdf = await renderForm1040Pdf(pdfInput, { mode: 'draft_watermarked' });

    expect(pdf.hadXfa).toBe(true);
    expect(pdf.pageCount).toBe(2);
    expect(pdf.mode).toBe('draft_watermarked');
    expect(pdf.primaryPdfBytes.byteLength).toBeGreaterThan(100_000);
  });

  it('resolves every IRS reject code in @taxir/lint and returns TY 2025/2026 rule facts in @taxir/intake', () => {
    for (const code of IRS_REJECT_CODES) {
      const remediation = explainIrsReject(code);
      expect(remediation, `Missing remediation for ${code}`).not.toBeNull();
      expect(remediation?.irsErrorCode).toBe(code);
    }

    for (const taxYear of SUPPORTED_TAX_YEARS) {
      const facts = getRuleFacts({}, taxYear);
      expect(facts.length).toBeGreaterThan(0);
    }

    // Verify all Stratum 6 cases trigger hardBlocked === true on live lintReturn
    for (const testCase of ALL_STRATUM_6_CASES) {
      const lintReport = lintReturn(testCase.input as TaxIRReturnInput);
      expect(lintReport.hardBlocked, `${testCase.id} should be hard-blocked`).toBe(true);
      expect(lintReport.blockedCodes).toContain(testCase.expectedHardStopCode);
    }
  });
});
