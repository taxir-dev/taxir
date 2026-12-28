import * as fc from 'fast-check';
import {
  getRuleset,
  wholeDollars,
  type ComputedFederalReturn,
  type TaxIRReturnInput,
} from '@taxir/core';
import type { Form1040Tier0PdfInput } from '@taxir/pdf';
import type {
  AssessIntakeFn,
  CalculateReturnFn,
  GetMissingInputsFn,
  IntakeSignalsInput,
  LintReturnFn,
  RenderForm1040PdfFn,
} from '../contracts.js';
import {
  ALL_STRATUM_1_CASES,
  STRATUM_1_GOLDEN_RETURNS,
  type Stratum1GoldenCase,
} from '../golden/stratum-1-tier0.js';
import { type Stratum6GuardrailCase } from '../golden/stratum-6-guardrails.js';
import {
  arbitraryBoundaryProbeReturnInput,
  arbitraryTier0ReturnInput,
  assertAccountingConservation,
  assertOrderInvarianceAndDeterminism,
  assertPiecewiseMonotonicity,
  assertStatutoryBounds,
  expectedPreferentialDollars,
} from '../invariants/fast-check.js';
import {
  verifyHardStopReachability,
  verifySchemaFieldClassification,
  verifyStratum1IntakeCompleteness,
  type HardStopReachabilityReport,
  type IntakeCompletenessReport,
  type SchemaFieldClassificationReport,
} from '../invariants/layer5-parity.js';
import {
  assertOracleReconciled,
  reconcileOracleDelta,
} from '../oracles/explainable-deltas.js';
import {
  createPolicyEngineTaxsimDriver,
  createPolicyEngineUsDriver,
  createReferenceContinuousOracleDriver,
  runDifferentialOracleBatchComparison,
  type OpenOracleDriver,
  type OpenOracleEngineId,
} from '../oracles/open-oracle-adapter.js';

/** Dependency-injected Wave 1B package entrypoints verified by `runWave1VerificationSuite`. */
export interface Wave1VerificationDeps {
  readonly calculateReturn: CalculateReturnFn;
  readonly lintReturn: LintReturnFn;
  readonly assessIntake?: AssessIntakeFn;
  readonly getMissingInputs?: GetMissingInputsFn;
  readonly renderForm1040Pdf?: RenderForm1040PdfFn;
  readonly oracleDrivers?: readonly OpenOracleDriver[];
  readonly mapToIntakeSignals?: (testCase: Stratum6GuardrailCase) => IntakeSignalsInput;
}

/** Execution options for `runWave1VerificationSuite`. */
export interface Wave1VerificationOptions {
  readonly fuzzRuns?: number;
  readonly boundaryProbeRuns?: number;
  readonly fuzzSeed?: number;
  readonly runOracleChecks?: boolean;
  readonly runPdfSmokeChecks?: boolean;
  readonly throwOnFailure?: boolean;
}

/** Aggregate report emitted by `runWave1VerificationSuite`. */
export interface Wave1VerificationReport {
  readonly passed: boolean;
  readonly stratum1Checked: number;
  readonly stratum1Failures: readonly string[];
  readonly stratum6Report: HardStopReachabilityReport;
  readonly oracleSummary: {
    readonly driversChecked: readonly OpenOracleEngineId[];
    readonly skippedDrivers: readonly string[];
    readonly comparisonsRun: number;
    readonly failures: readonly string[];
  };
  readonly fuzzSummary: {
    readonly tier0Runs: number;
    readonly boundaryProbeRuns: number;
    readonly passed: boolean;
    readonly failureMessage?: string;
  };
  readonly layer5Summary: {
    readonly schemaClassification: SchemaFieldClassificationReport;
    readonly intakeCompleteness?: IntakeCompletenessReport;
  };
  readonly pdfSmokeSummary: {
    readonly checkedCaseIds: readonly string[];
    readonly failures: readonly string[];
  };
}

/** Maps a computed Tier 0 return into `@taxir/pdf`'s `Form1040Tier0PdfInput`. */
export function computedReturnToForm1040PdfInput(
  input: TaxIRReturnInput,
  computed: ComputedFederalReturn
): Form1040Tier0PdfInput {
  const f = computed.forms.f1040;
  return {
    filingStatus: input.header.filingStatus,
    digitalAssets: 'no',
    scheduleDNotRequired:
      !(computed.forms.scheduleD?.isAttached ?? false) && f.line7aCapitalGainDistributions > 0,
    taxpayerCanBeClaimedAsDependent: input.header.canBeClaimedAsDependent,
    spouseCanBeClaimedAsDependent: input.header.spouseCanBeClaimedAsDependent,
    spouseItemizesSeparately: input.header.spouseItemizes,
    taxpayerAge65OrOlder: input.header.taxpayerAgeBand === '65_or_older',
    taxpayerIsBlind: input.header.isBlind,
    spouseAge65OrOlder: input.header.spouseAgeBand === '65_or_older',
    spouseIsBlind: input.header.spouseIsBlind,
    line1aWages: f.line1aWages,
    line1zTotalWages: f.line1zTotalWages,
    line2aTaxExemptInterest: f.line2aTaxExemptInterest,
    line2bTaxableInterest: f.line2bTaxableInterest,
    line3aQualifiedDividends: f.line3aQualifiedDividends,
    line3bOrdinaryDividends: f.line3bOrdinaryDividends,
    line4aIraDistributions: f.line4aIraDistributions ?? 0,
    line4bTaxableIraDistributions: f.line4bTaxableIraDistributions ?? 0,
    line5aPensionsAnnuities: f.line5aPensionsAnnuities ?? 0,
    line5bTaxablePensionsAnnuities: f.line5bTaxablePensionsAnnuities ?? 0,
    line6aSocialSecurityBenefits: f.line6aSocialSecurityBenefits ?? 0,
    line6bTaxableSocialSecurity: f.line6bTaxableSocialSecurity ?? 0,
    line7aCapitalGainOrLoss: f.line7aCapitalGainDistributions,
    line8AdditionalIncome: f.line8AdditionalIncome ?? 0,
    line9TotalIncome: f.line9TotalIncome,
    line10AdjustmentsToIncome: f.line10AdjustmentsToIncome,
    line11aAdjustedGrossIncome: f.line11AdjustedGrossIncome,
    line11bAdjustedGrossIncome: f.line11AdjustedGrossIncome,
    line12eDeductions: f.line12eStandardDeduction,
    line13aQbiDeduction: f.line13bQbiDeduction ?? 0,
    line13bAdditionalDeductions:
      f.line12fNonItemizerCharitableDeduction + (f.line13aSchedule1APartV ?? 0),
    line14TotalDeductions: f.line14TotalDeductions,
    line15TaxableIncome: f.line15TaxableIncome,
    line16Tax: f.line16Tax,
    line17Schedule2Line3Tax: f.line17Schedule2PartITax ?? 0,
    line18TaxPlusSchedule2: f.line18TaxPlusSchedule2 ?? f.line16Tax,
    line19ChildTaxCredit: f.line19ChildTaxCredit ?? 0,
    line21TotalCredits: f.line21TotalCredits ?? 0,
    line22TaxAfterCredits: f.line22TaxAfterCredits ?? f.line16Tax,
    line23OtherTaxes: f.line23OtherTaxes ?? 0,
    line24TotalTax: f.line24TotalTax,
    line25aWithheldW2: f.line25aWithheldW2,
    line25bWithheld1099: f.line25bWithheld1099,
    line25cWithheldOther: f.line25cWithheldOther,
    line25dTotalWithheld: f.line25dTotalWithheld,
    line26EstimatedTaxPayments: f.line26EstimatedTaxPayments,
    line28AdditionalChildTaxCredit: f.line28AdditionalChildTaxCredit ?? 0,
    line31Schedule3Line15Payments: f.line31Schedule3Line15Payments,
    line32TotalOtherPayments: f.line32TotalOtherPayments,
    line33TotalPayments: f.line33TotalPayments,
    line34Overpaid: f.line34Overpaid,
    line35aRefunded: f.line35aRefunded,
    line37AmountYouOwe: f.line37AmountYouOwe,
  };
}

function compareStratum1Case(
  testCase: Stratum1GoldenCase,
  deps: Wave1VerificationDeps
): string[] {
  const failures: string[] = [];
  const computed = deps.calculateReturn(testCase.input);

  const actualF1040 = computed.forms.f1040;
  const expectedF1040 = testCase.expected.f1040;
  for (const key of Object.keys(expectedF1040) as Array<keyof typeof expectedF1040>) {
    if (actualF1040[key] !== expectedF1040[key]) {
      failures.push(
        `${testCase.id}: f1040.${key} actual=${String(actualF1040[key])} !== expected=${String(expectedF1040[key])}`
      );
    }
  }

  const actualSb = computed.forms.scheduleB;
  const expectedSb = testCase.expected.scheduleB;
  for (const key of Object.keys(expectedSb) as Array<keyof typeof expectedSb>) {
    if (actualSb[key] !== expectedSb[key]) {
      failures.push(
        `${testCase.id}: scheduleB.${key} actual=${String(actualSb[key])} !== expected=${String(expectedSb[key])}`
      );
    }
  }

  const actualS3 = computed.forms.schedule3;
  const expectedS3 = testCase.expected.schedule3;
  for (const key of Object.keys(expectedS3) as Array<keyof typeof expectedS3>) {
    if (actualS3[key] !== expectedS3[key]) {
      failures.push(
        `${testCase.id}: schedule3.${key} actual=${String(actualS3[key])} !== expected=${String(expectedS3[key])}`
      );
    }
  }

  const expectedForms = [...testCase.expected.attachedForms].sort();
  const actualForms = [...computed.attachedForms].sort();
  if (JSON.stringify(actualForms) !== JSON.stringify(expectedForms)) {
    failures.push(
      `${testCase.id}: attachedForms actual=[${actualForms.join(',')}] !== expected=[${expectedForms.join(',')}]`
    );
  }

  if (testCase.expected.excessSsDiagnostics?.TAXPAYER !== undefined) {
    const expDiag = testCase.expected.excessSsDiagnostics.TAXPAYER;
    const actDiag = computed.excessSsDiagnostics.TAXPAYER;
    if (actDiag === undefined) {
      failures.push(`${testCase.id}: missing excessSsDiagnostics.TAXPAYER`);
    } else {
      for (const key of Object.keys(expDiag) as Array<keyof typeof expDiag>) {
        if (actDiag[key] !== expDiag[key]) {
          failures.push(
            `${testCase.id}: excessSsDiagnostics.TAXPAYER.${key} actual=${String(actDiag[key])} !== expected=${String(expDiag[key])}`
          );
        }
      }
    }
  }

  if (testCase.expected.perDocumentRoundingLine1aDollars !== undefined) {
    const perDoc = deps.calculateReturn(testCase.input, {
      roundingMode: 'per_document_rounding',
    });
    if (perDoc.forms.f1040.line1aWages !== testCase.expected.perDocumentRoundingLine1aDollars) {
      failures.push(
        `${testCase.id}: per_document_rounding line1a=${perDoc.forms.f1040.line1aWages} !== expected=${testCase.expected.perDocumentRoundingLine1aDollars}`
      );
    }
  }

  try {
    assertAccountingConservation(testCase.input, computed);
    assertStatutoryBounds(testCase.input, computed);
    assertOrderInvarianceAndDeterminism(testCase.input, deps.calculateReturn);
  } catch (err) {
    failures.push(`${testCase.id}: ${(err as Error).message}`);
  }

  const lintReport = deps.lintReturn(testCase.input, computed);
  const expLint = testCase.expected.expectedLint;
  if (!expLint.allowTier2NiitScopeGateInTier0) {
    if (lintReport.hardBlocked !== expLint.expectedHardBlocked) {
      failures.push(
        `${testCase.id}: lint.hardBlocked=${lintReport.hardBlocked} !== expected=${expLint.expectedHardBlocked}`
      );
    }
    if (lintReport.passed !== expLint.expectedPassed) {
      failures.push(
        `${testCase.id}: lint.passed=${lintReport.passed} !== expected=${expLint.expectedPassed}`
      );
    }
  }

  const actualCodes = new Set(lintReport.findings.map((f) => f.code));
  for (const warnCode of expLint.expectedWarningCodes) {
    if (!actualCodes.has(warnCode)) {
      failures.push(`${testCase.id}: missing expected warning lint code ${warnCode}`);
    }
  }
  for (const infoCode of expLint.expectedInfoCodes) {
    if (!actualCodes.has(infoCode)) {
      failures.push(`${testCase.id}: missing expected info lint code ${infoCode}`);
    }
  }
  for (const errCode of expLint.expectedErrorCodes) {
    if (!actualCodes.has(errCode)) {
      failures.push(`${testCase.id}: missing expected error lint code ${errCode}`);
    }
  }

  return failures;
}

/**
 * Executes the complete Wave 1 verification suite across:
 * 1. Stratum 1 `$0` exact golden matrix (TY 2026 + variants + paired TY 2025)
 * 2. Stratum 6 closed-world hard-stop guardrail matrix (`8/8` `HARD_STOP_LINT_CODES`)
 * 3. Layer 1 open differential oracles + `ExplainableDeltaRegistry`
 * 4. Layer 3 `fast-check` algebraic & boundary fuzzing
 * 5. Layer 5 schema classification & `@taxir/intake` parity
 * 6. `@taxir/pdf` AcroForm smoke render (when `renderForm1040Pdf` is injected)
 */
export async function runWave1VerificationSuite(
  deps: Wave1VerificationDeps,
  options: Wave1VerificationOptions = {}
): Promise<Wave1VerificationReport> {
  const fuzzRuns = options.fuzzRuns ?? 100;
  const boundaryProbeRuns = options.boundaryProbeRuns ?? 60;
  const runOracleChecks = options.runOracleChecks ?? true;
  const runPdfSmokeChecks = options.runPdfSmokeChecks ?? deps.renderForm1040Pdf !== undefined;

  // 1. Stratum 1 exact golden matrix
  const stratum1Failures: string[] = [];
  for (const testCase of ALL_STRATUM_1_CASES) {
    stratum1Failures.push(...compareStratum1Case(testCase, deps));
  }

  // 2. Stratum 6 + Layer 5 hard-stop reachability
  const stratum6Report = verifyHardStopReachability({
    lintReturn: deps.lintReturn,
    assessIntake: deps.assessIntake,
    getMissingInputs: deps.getMissingInputs,
    mapToIntakeSignals: deps.mapToIntakeSignals,
  });

  // 3. Open differential oracle comparisons
  const drivers = deps.oracleDrivers ?? [
    createReferenceContinuousOracleDriver(),
    createPolicyEngineUsDriver(),
    createPolicyEngineTaxsimDriver(),
  ];
  const driversChecked: OpenOracleEngineId[] = [];
  const skippedDrivers: string[] = [];
  const oracleFailures: string[] = [];
  let comparisonsRun = 0;

  if (runOracleChecks) {
    for (const driver of drivers) {
      const avail = await driver.checkAvailability();
      if (!avail.available) {
        skippedDrivers.push(`${driver.engineId}: ${avail.reason ?? 'unavailable'}`);
        continue;
      }
      driversChecked.push(driver.engineId);
      const eligibleCases = ALL_STRATUM_1_CASES.filter((testCase) => {
        if (!driver.supportedTaxYears.includes(testCase.taxYear)) {
          return false;
        }
        if (
          driver.engineId === 'policyengine-taxsim' &&
          (testCase.input.header.isBlind || testCase.input.header.spouseIsBlind)
        ) {
          return false;
        }
        return true;
      });
      if (eligibleCases.length === 0) {
        continue;
      }
      const batch = await runDifferentialOracleBatchComparison({
        cases: eligibleCases.map((testCase) => ({
          id: testCase.id,
          input: testCase.input,
          computed: deps.calculateReturn(testCase.input),
        })),
        driver,
      });
      for (const diff of batch.results) {
        if (!diff.skipped) {
          comparisonsRun += 1;
          for (const rec of diff.reconciliations) {
            if (!rec.reconciled) {
              oracleFailures.push(`[${driver.engineId} ${diff.id}] ${rec.reason}`);
            }
          }
        }
      }
    }
  }

  // 4. fast-check property & boundary fuzzing
  const refDriver = createReferenceContinuousOracleDriver();
  let fuzzPassed = true;
  let fuzzFailureMessage: string | undefined;

  try {
    fc.assert(
      fc.property(arbitraryTier0ReturnInput(), (input) => {
        const computed = deps.calculateReturn(input);
        assertAccountingConservation(input, computed);
        assertStatutoryBounds(input, computed);
        assertPiecewiseMonotonicity(input, deps.calculateReturn, 1);
        assertOrderInvarianceAndDeterminism(input, deps.calculateReturn);
      }),
      {
        numRuns: fuzzRuns,
        ...(options.fuzzSeed !== undefined ? { seed: options.fuzzSeed } : {}),
      }
    );

    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<2025 | 2026>(2025, 2026).chain((yr) =>
          arbitraryBoundaryProbeReturnInput(yr)
        ),
        async (input) => {
          const computed = deps.calculateReturn(input);
          assertAccountingConservation(input, computed);
          assertStatutoryBounds(input, computed);
          assertPiecewiseMonotonicity(input, deps.calculateReturn, 1);

          const oracleOut = await refDriver.evaluateReturn(input);
          const ruleset = getRuleset(input.taxYear);
          const pref = wholeDollars(expectedPreferentialDollars(input));
          assertOracleReconciled(
            reconcileOracleDelta({
              lineId: 'regularTax',
              actualDollars: computed.forms.f1040.line16Tax,
              oracleDollars: oracleOut.regularTaxDollars,
              taxableIncomeDollars: computed.forms.f1040.line15TaxableIncome,
              filingStatus: input.header.filingStatus,
              ruleset,
              preferentialIncomeDollars: pref,
            }),
            `BoundaryProbe TY${input.taxYear} ${input.header.filingStatus}`
          );
        }
      ),
      {
        numRuns: boundaryProbeRuns,
        ...(options.fuzzSeed !== undefined ? { seed: options.fuzzSeed } : {}),
      }
    );
  } catch (err) {
    fuzzPassed = false;
    fuzzFailureMessage = (err as Error).message;
  }

  // 5. Layer 5 schema classification & intake completeness
  const schemaClassification = verifySchemaFieldClassification();
  const intakeCompleteness =
    deps.getMissingInputs !== undefined
      ? verifyStratum1IntakeCompleteness({ getMissingInputs: deps.getMissingInputs })
      : undefined;

  // 6. PDF smoke checks
  const pdfCheckedIds: string[] = [];
  const pdfFailures: string[] = [];
  if (runPdfSmokeChecks && deps.renderForm1040Pdf !== undefined) {
    for (const testCase of STRATUM_1_GOLDEN_RETURNS.slice(0, 4)) {
      pdfCheckedIds.push(testCase.id);
      try {
        const computed = deps.calculateReturn(testCase.input);
        const pdfInput = computedReturnToForm1040PdfInput(testCase.input, computed);
        const rendered = await deps.renderForm1040Pdf(pdfInput, { mode: 'draft_watermarked' });
        if (rendered.primaryPdfBytes.byteLength === 0 || rendered.filledFieldCount === 0) {
          pdfFailures.push(`${testCase.id}: rendered PDF was empty`);
        }
      } catch (err) {
        pdfFailures.push(`${testCase.id}: PDF render failed: ${(err as Error).message}`);
      }
    }
  }

  const passed =
    stratum1Failures.length === 0 &&
    stratum6Report.passed &&
    oracleFailures.length === 0 &&
    fuzzPassed &&
    schemaClassification.passed &&
    (intakeCompleteness === undefined || intakeCompleteness.passed) &&
    pdfFailures.length === 0;

  const report: Wave1VerificationReport = {
    passed,
    stratum1Checked: ALL_STRATUM_1_CASES.length,
    stratum1Failures,
    stratum6Report,
    oracleSummary: {
      driversChecked,
      skippedDrivers,
      comparisonsRun,
      failures: oracleFailures,
    },
    fuzzSummary: {
      tier0Runs: fuzzRuns,
      boundaryProbeRuns,
      passed: fuzzPassed,
      ...(fuzzFailureMessage !== undefined ? { failureMessage: fuzzFailureMessage } : {}),
    },
    layer5Summary: {
      schemaClassification,
      ...(intakeCompleteness !== undefined ? { intakeCompleteness } : {}),
    },
    pdfSmokeSummary: {
      checkedCaseIds: pdfCheckedIds,
      failures: pdfFailures,
    },
  };

  if (options.throwOnFailure && !passed) {
    const allErrors = [
      ...stratum1Failures,
      ...stratum6Report.failures,
      ...oracleFailures,
      ...(fuzzFailureMessage ? [fuzzFailureMessage] : []),
      ...schemaClassification.missingLeaves.map((m) => `Unclassified schema leaf: ${m}`),
      ...(intakeCompleteness?.failures ?? []),
      ...pdfFailures,
    ];
    throw new Error(`Wave 1 Verification Suite failed:\n- ${allErrors.join('\n- ')}`);
  }

  return report;
}
