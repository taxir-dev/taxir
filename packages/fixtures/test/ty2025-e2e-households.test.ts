import { describe, expect, it } from 'vitest';
import { calculateReturn, toForm1040Tier0PdfInput } from '@taxir/calc';
import {
  assertNoForbiddenIdentityKeys,
  TaxIRReturnInputSchema,
  type ComputedFederalReturn,
  type FilingStatus,
  type FormId,
  type TaxIRReturnInput,
} from '@taxir/core';
import { getMissingInputs } from '@taxir/intake';
import { lintReturn } from '@taxir/lint';
import {
  buildEsppReconciliationSpecs,
  loadXfaSafePdf,
  renderForm1040Pdf,
  renderScheduleEStatementPdf,
  renderTier1SupportingStatementsPdf,
  SCHEDULE_E_OVERFLOW_STATEMENT_FILENAME,
} from '@taxir/pdf';
import {
  TY2025_E2E_HOUSEHOLDS,
  TY2025_E2E_NEGATIVE_CASES,
} from '../src/golden/ty2025-e2e-households.js';
import type { Ty2025ExpectedFormsSnapshot } from '../src/golden/ty2025-irs-pub-examples.js';
import { assertStatutoryBounds } from '../src/invariants/fast-check.js';

const SUBFORM_KEYS = [
  'scheduleB',
  'schedule1',
  'schedule2',
  'schedule3',
  'scheduleA',
  'schedule1APartV',
  'scheduleC',
  'scheduleSE',
  'form8995',
  'schedule8812',
  'form8889',
  'form1099R',
  'form8949',
  'espp',
  'scheduleD',
  'scheduleE',
  'form8582',
  'form8959',
  'form8960',
  'form6251',
  'form4868',
  'form2555',
  'form1116',
  'form8938',
  'form8606',
  'form4952',
] as const;

const ALL_FIVE_FILING_STATUSES: readonly FilingStatus[] = ['SINGLE', 'MFJ', 'MFS', 'HOH', 'QSS'];

const FORM_ID_TO_SUBFORM_KEY: Readonly<
  Partial<Record<FormId, (typeof SUBFORM_KEYS)[number]>>
> = {
  SCH_B: 'scheduleB',
  SCH_1: 'schedule1',
  SCH_2: 'schedule2',
  SCH_3: 'schedule3',
  SCH_A: 'scheduleA',
  SCH_1A: 'schedule1APartV',
  SCH_C: 'scheduleC',
  SCH_SE: 'scheduleSE',
  F8995: 'form8995',
  F8995A: 'form8995',
  SCH_8812: 'schedule8812',
  F8889: 'form8889',
  F8949: 'form8949',
  F3922: 'espp',
  SCH_D: 'scheduleD',
  SCH_E: 'scheduleE',
  F8582: 'form8582',
  F8959: 'form8959',
  F8960: 'form8960',
  F6251: 'form6251',
  F4868: 'form4868',
  F2555: 'form2555',
  F1116: 'form1116',
  F8938: 'form8938',
  F8606: 'form8606',
  F4952: 'form4952',
};

const EXPECTED_ESPP_ROWS: Readonly<Record<string, readonly (readonly string[])[]>> = {
  'TY25-E2E-01-MFJ-PRINCIPAL-ENG': [
    ['espp_h1_disq', 'D / ST', 'A (B)', '15,000', '3,800', '0', '14,000', '1,000'],
    ['espp_h1_qual', 'Q / LT', 'D (B)', '28,000', '3,000', '3,000', '20,000', '8,000'],
  ],
  'TY25-E2E-02-SINGLE-LONDON-EXPAT': [
    ['espp_h2_disq', 'D / ST', 'A (B)', '14,000', '4,000', '4,000', '12,500', '1,500'],
  ],
  'TY25-E2E-03-HOH-ENG-MANAGER': [
    ['espp_h3_box8', 'Q / LT', 'D (B)', '16,000', '2,100', '2,100', '10,600', '5,400'],
  ],
  'TY25-E2E-06-MFJ-REPRO-FOUNDER': [
    ['espp_h6_cap', 'Q / LT', 'D (B)', '9,100', '600', '600', '9,100', '0'],
  ],
};

function assertPdfMagicHeader(bytes: Uint8Array, label: string): void {
  expect(bytes.byteLength, `${label} non-empty PDF bytes`).toBeGreaterThan(1_000);
  expect(Buffer.from(bytes.subarray(0, 5)).toString('ascii'), `${label} %PDF- header`).toBe(
    '%PDF-'
  );
  const tail = Buffer.from(bytes.subarray(Math.max(0, bytes.byteLength - 64))).toString('ascii');
  expect(tail, `${label} %%EOF trailer`).toContain('%%EOF');
}

function assertExpectedFormsExact(
  caseId: string,
  input: TaxIRReturnInput,
  computed: ComputedFederalReturn,
  expected: Ty2025ExpectedFormsSnapshot
): void {
  expect(computed.taxYear, `${caseId} taxYear`).toBe(2025);
  expect(computed.forms.f1040, `${caseId} f1040`).toEqual(expected.f1040);

  for (const fid of computed.attachedForms) {
    if (fid === 'F1040') continue;
    const key = FORM_ID_TO_SUBFORM_KEY[fid];
    expect(key, `${caseId} unmapped attachedForm ${fid}`).toBeDefined();
    expect(
      expected[key!],
      `${caseId} missing hardcoded expected snapshot for attached ${fid} (${key})`
    ).toBeDefined();
  }
  if (input.income.retirement1099R.length > 0) {
    expect(expected.form1099R, `${caseId} missing hardcoded expected form1099R`).toBeDefined();
  }
  if ((computed.forms.form8949?.boxes.length ?? 0) > 0) {
    expect(expected.form8949, `${caseId} missing hardcoded expected form8949`).toBeDefined();
  }

  for (const key of SUBFORM_KEYS) {
    if (expected[key] !== undefined) {
      expect(computed.forms[key], `${caseId} ${key}`).toEqual(expected[key]);
    }
  }

  expect(computed.attachedForms, `${caseId} attachedForms`).toEqual(expected.attachedForms);

  expect(computed.auditTrace.length, `${caseId} auditTrace non-empty`).toBeGreaterThan(0);
  const lineIds = computed.auditTrace.map((entry) => entry.lineId);
  expect(new Set(lineIds).size, `${caseId} unique auditTrace lineIds`).toBe(lineIds.length);

  const f = computed.forms.f1040;
  expect(f.line1aWages, `${caseId} 1a === 1z`).toBe(f.line1zTotalWages);
  expect(
    f.line1zTotalWages +
      f.line2bTaxableInterest +
      f.line3bOrdinaryDividends +
      f.line4bTaxableIraDistributions +
      f.line5bTaxablePensionsAnnuities +
      (f.line6bTaxableSocialSecurity ?? 0) +
      f.line7aCapitalGainDistributions +
      f.line8AdditionalIncome,
    `${caseId} Line 9 total income`
  ).toBe(f.line9TotalIncome);
  expect(f.line9TotalIncome - f.line10AdjustmentsToIncome, `${caseId} AGI conservation`).toBe(
    f.line11AdjustedGrossIncome
  );
  expect(
    f.line12eStandardDeduction +
      f.line12fNonItemizerCharitableDeduction +
      f.line13aSchedule1APartV +
      f.line13bQbiDeduction,
    `${caseId} Line 14 total deductions`
  ).toBe(f.line14TotalDeductions);
  expect(Math.max(0, f.line11AdjustedGrossIncome - f.line14TotalDeductions), `${caseId} TI`).toBe(
    f.line15TaxableIncome
  );
  expect(f.line16Tax + f.line17Schedule2PartITax, `${caseId} Line 18 tax + Sch 2`).toBe(
    f.line18TaxPlusSchedule2
  );
  expect(
    f.line19ChildTaxCredit + f.line20Schedule3NonrefundableCredits,
    `${caseId} Line 21 total credits`
  ).toBe(f.line21TotalCredits);
  expect(
    Math.max(0, f.line18TaxPlusSchedule2 - f.line21TotalCredits),
    `${caseId} Line 22 tax after credits`
  ).toBe(f.line22TaxAfterCredits);
  expect(f.line22TaxAfterCredits + f.line23OtherTaxes, `${caseId} Line 24 total tax`).toBe(
    f.line24TotalTax
  );
  expect(
    f.line25aWithheldW2 + f.line25bWithheld1099 + f.line25cWithheldOther,
    `${caseId} Line 25d total withheld`
  ).toBe(f.line25dTotalWithheld);
  expect(
    f.line28AdditionalChildTaxCredit + f.line31Schedule3Line15Payments,
    `${caseId} Line 32 total other payments`
  ).toBe(f.line32TotalOtherPayments);
  expect(
    f.line25dTotalWithheld + f.line26EstimatedTaxPayments + f.line32TotalOtherPayments,
    `${caseId} Line 33 total payments`
  ).toBe(f.line33TotalPayments);
  expect(
    f.line34Overpaid === 0 || f.line37AmountYouOwe === 0,
    `${caseId} refund/owe mutual exclusion`
  ).toBe(true);
  expect(f.line33TotalPayments - f.line24TotalTax, `${caseId} net refund/owe balance`).toBe(
    f.line34Overpaid - f.line37AmountYouOwe
  );
}

function reverseMultiItemArrays(input: TaxIRReturnInput): TaxIRReturnInput | null {
  let mutated = false;
  const reverseIfMulti = <T>(arr: readonly T[] | undefined): T[] | undefined => {
    if (arr !== undefined && arr.length >= 2) {
      mutated = true;
      return [...arr].reverse();
    }
    return arr !== undefined ? [...arr] : undefined;
  };

  const w2 = reverseIfMulti(input.income.w2) ?? [];
  const interest1099 = reverseIfMulti(input.income.interest1099) ?? [];
  const dividends1099 = reverseIfMulti(input.income.dividends1099) ?? [];
  const retirement1099R = reverseIfMulti(input.income.retirement1099R) ?? [];
  const scheduleC = reverseIfMulti(input.income.scheduleC) ?? [];
  const scheduleERentals = reverseIfMulti(input.income.scheduleERentals) ?? [];
  const esppDispositions = reverseIfMulti(input.income.esppDispositions) ?? [];
  const lots = reverseIfMulti(input.income.capitalAssets?.lots);
  const dependents = reverseIfMulti(input.dependents) ?? [];
  const form8606 = reverseIfMulti(input.form8606);
  const hsa = reverseIfMulti(input.adjustments?.hsa);
  const form8938Assets = reverseIfMulti(input.form8938?.assets);
  const form1116Baskets = reverseIfMulti(input.form1116?.baskets);

  if (!mutated) {
    return null;
  }

  return TaxIRReturnInputSchema.parse({
    ...input,
    dependents,
    income: {
      ...input.income,
      w2,
      interest1099,
      dividends1099,
      retirement1099R,
      scheduleC,
      scheduleERentals,
      esppDispositions,
      ...(input.income.capitalAssets !== undefined
        ? {
            capitalAssets: {
              ...input.income.capitalAssets,
              lots: lots ?? [],
            },
          }
        : {}),
    },
    ...(input.adjustments !== undefined
      ? {
          adjustments: {
            ...input.adjustments,
            ...(hsa !== undefined ? { hsa } : {}),
          },
        }
      : {}),
    ...(form8606 !== undefined ? { form8606 } : {}),
    ...(input.form8938 !== undefined
      ? {
          form8938: {
            ...input.form8938,
            assets: form8938Assets ?? [],
          },
        }
      : {}),
    ...(input.form1116 !== undefined
      ? {
          form1116: {
            ...input.form1116,
            baskets: form1116Baskets ?? [],
          },
        }
      : {}),
  });
}

describe('TY 2025 Multi-Form Tech-Household E2E Golden Suite (Track A / F8)', () => {
  it('locks dataset counts, unique IDs, TY 2025 scope, and coverage of all 5 IRS filing statuses', () => {
    expect(TY2025_E2E_HOUSEHOLDS).toHaveLength(7);
    expect(TY2025_E2E_NEGATIVE_CASES).toHaveLength(4);

    const allCases = [...TY2025_E2E_HOUSEHOLDS, ...TY2025_E2E_NEGATIVE_CASES];
    const ids = new Set(allCases.map((c) => c.id));
    expect(ids.size).toBe(11);

    const coveredStatuses = new Set(TY2025_E2E_HOUSEHOLDS.map((c) => c.filingStatus));
    for (const status of ALL_FIVE_FILING_STATUSES) {
      expect(coveredStatuses.has(status), `missing filing status ${status}`).toBe(true);
    }

    for (const c of allCases) {
      expect(c.taxYear, `${c.id} case taxYear`).toBe(2025);
      expect(c.input.taxYear, `${c.id} input taxYear`).toBe(2025);
      expect(c.input.header.filingStatus, `${c.id} filingStatus match`).toBe(c.filingStatus);
      expect(c.exercisedFeatures.length, `${c.id} exercisedFeatures`).toBeGreaterThan(0);
    }
  });

  describe('Clean Multi-Form TY 2025 Tech Households (Full Calc + Lint + Intake + Non-Pixel PDF)', () => {
    it.each(TY2025_E2E_HOUSEHOLDS)(
      '$id ($filingStatus) — full E2E pipeline convergence',
      async (household) => {
        // 1. Zero-PII & Zod schema validation
        expect(() => assertNoForbiddenIdentityKeys(household.input)).not.toThrow();
        const parsed = TaxIRReturnInputSchema.parse(household.input);

        // 2. Live @taxir/calc exact $0 verification + statutory bounds + order invariance
        const computed = calculateReturn(parsed);
        assertExpectedFormsExact(household.id, parsed, computed, household.expected);
        assertStatutoryBounds(parsed, computed);

        const reversed = reverseMultiItemArrays(parsed);
        if (reversed !== null) {
          const permuted = calculateReturn(reversed);
          expect(permuted.forms, `${household.id} order invariance forms`).toEqual(computed.forms);
          expect(permuted.attachedForms, `${household.id} order invariance attachedForms`).toEqual(
            computed.attachedForms
          );
          expect(permuted.hashes.returnHash, `${household.id} order invariance returnHash`).toBe(
            computed.hashes.returnHash
          );
        }

        // 3. Live @taxir/lint clean verdict (zero hard-blocks, passed === true, exact codes)
        const lint = lintReturn(parsed, computed);
        expect(lint.taxYear, `${household.id} lint.taxYear`).toBe(2025);
        expect(lint.hardBlocked, `${household.id} hardBlocked`).toBe(false);
        expect(lint.passed, `${household.id} lint.passed`).toBe(true);
        expect(lint.blockedCodes, `${household.id} blockedCodes`).toEqual([]);

        const actualBlockedForms = Array.from(
          new Set<FormId>(lint.findings.flatMap((f) => f.blockedFormIds ?? []))
        ).sort();
        expect(actualBlockedForms, `${household.id} blockedFormIds`).toEqual([]);

        const actualSortedCodes = lint.findings.map((f) => f.code).sort();
        const expectedSortedCodes = [...household.expected.expectedLint.codes].sort();
        expect(actualSortedCodes, `${household.id} exact lint codes`).toEqual(expectedSortedCodes);

        // 4. Live @taxir/intake completeness check
        const missing = getMissingInputs(parsed as unknown as Record<string, unknown>);
        expect(missing.taxYear, `${household.id} intake.taxYear`).toBe(2025);
        expect(missing.isCompleteForCalculation, `${household.id} intake complete`).toBe(true);
        expect(missing.activeBlockedCodes, `${household.id} intake blockedCodes`).toEqual([]);
        expect(
          missing.missingInputs.filter((item) => item.required),
          `${household.id} zero required missing inputs`
        ).toEqual([]);

        // 5. Non-pixel @taxir/pdf E2E verification (strictly M6-isolated: no pdftoppm, no pixel diffs, no checkbox state assertions)
        expect(household.pdf.renderForm1040).toBe(true);
        const f1040PdfInput = toForm1040Tier0PdfInput(computed, parsed.header);
        const f1040Rendered = await renderForm1040Pdf(f1040PdfInput, {
          mode: 'draft_watermarked',
        });

        expect(f1040Rendered.pageCount, `${household.id} Form 1040 pageCount`).toBe(2);
        expect(f1040Rendered.hadXfa, `${household.id} Form 1040 source hadXfa`).toBe(true);
        expect(f1040Rendered.mode, `${household.id} Form 1040 mode`).toBe('draft_watermarked');
        expect(
          f1040Rendered.filledFieldCount,
          `${household.id} Form 1040 filledFieldCount`
        ).toBeGreaterThan(25);
        expect(
          f1040Rendered.primaryPdfBytes.byteLength,
          `${household.id} Form 1040 PDF size`
        ).toBeGreaterThan(50_000);
        assertPdfMagicHeader(f1040Rendered.primaryPdfBytes, `${household.id} Form 1040`);

        // Structural round-trip verification via @taxir/pdf's loadXfaSafePdf (no pdf-lib import needed)
        const roundTrip = await loadXfaSafePdf(f1040Rendered.primaryPdfBytes);
        expect(roundTrip.hadXfa, `${household.id} output XFA stripped`).toBe(false);
        expect(roundTrip.pdfDoc.getPageCount(), `${household.id} round-trip pageCount`).toBe(2);
        expect(roundTrip.form.getFields(), `${household.id} flattened zero fields`).toHaveLength(0);

        // ESPP Reconciliation & Tier 1 Supporting Statements PDF
        if (household.pdf.expectEsppReconciliationStatement) {
          const esppSpecs = buildEsppReconciliationSpecs(parsed);
          expect(esppSpecs, `${household.id} ESPP reconciliation spec count`).toHaveLength(1);
          expect(esppSpecs[0]?.formTitle).toBe('ESPP IRC § 423 Reconciliation');
          expect(esppSpecs[0]?.taxYear).toBe(2025);
          expect(esppSpecs[0]?.rows).toHaveLength(
            household.pdf.expectEsppRowCount ?? parsed.income.esppDispositions.length
          );
          const expectedRows = EXPECTED_ESPP_ROWS[household.id];
          expect(expectedRows, `${household.id} expected ESPP row fixture`).toBeDefined();
          expect(esppSpecs[0]?.rows, `${household.id} ESPP row values`).toEqual(expectedRows);

          const tier1Pdf = await renderTier1SupportingStatementsPdf(
            {
              taxYear: 2025,
              returnInput: parsed,
              primaryParts: [
                {
                  formId: 'f1040',
                  attachmentOrder: 1,
                  primaryPdfBytes: f1040Rendered.primaryPdfBytes,
                },
              ],
            },
            { mode: 'draft_watermarked' }
          );

          assertPdfMagicHeader(tier1Pdf.pdfBytes, `${household.id} Tier 1 statements`);
          expect(tier1Pdf.pdfBytes.byteLength).toBeGreaterThan(50_000);
          expect(tier1Pdf.statementPageCount).toBeGreaterThanOrEqual(1);
          expect(tier1Pdf.pageCount).toBe(2 + tier1Pdf.statementPageCount);
          expect(tier1Pdf.includedFormIds).toContain('f1040');
          expect(tier1Pdf.specs.some((s) => s.formTitle === 'ESPP IRC § 423 Reconciliation')).toBe(
            true
          );

          const tier1RoundTrip = await loadXfaSafePdf(tier1Pdf.pdfBytes);
          expect(tier1RoundTrip.hadXfa, `${household.id} tier1 output XFA stripped`).toBe(false);
          expect(
            tier1RoundTrip.pdfDoc.getPageCount(),
            `${household.id} tier1 round-trip pageCount`
          ).toBe(tier1Pdf.pageCount);
          expect(
            tier1RoundTrip.form.getFields(),
            `${household.id} tier1 flattened zero fields`
          ).toHaveLength(0);
        } else {
          expect(
            buildEsppReconciliationSpecs(parsed),
            `${household.id} non-ESPP household must emit zero ESPP specs`
          ).toEqual([]);
        }

        // Schedule E > 3 Properties Overflow Continuation Statement PDF
        if (household.pdf.expectScheduleEOverflowStatement) {
          const schEPdf = await renderScheduleEStatementPdf(
            {
              taxYear: 2025,
              returnInput: parsed,
              primaryParts: [
                {
                  formId: 'f1040',
                  attachmentOrder: 1,
                  primaryPdfBytes: f1040Rendered.primaryPdfBytes,
                },
              ],
            },
            { mode: 'draft_watermarked' }
          );

          expect(schEPdf.fileName).toBe(SCHEDULE_E_OVERFLOW_STATEMENT_FILENAME);
          expect(schEPdf.requiresOverflowStatementPdf).toBe(true);
          expect(schEPdf.totalPropertyCount).toBe(
            household.pdf.expectedScheduleETotalProperties ?? 4
          );
          expect(schEPdf.directPropertyCount).toBe(3);
          expect(schEPdf.overflowPropertyCount).toBe(
            household.pdf.expectedScheduleEOverflowProperties ?? 1
          );
          expect(schEPdf.statementPageCount).toBeGreaterThanOrEqual(1);
          expect(schEPdf.pageCount).toBe(2 + schEPdf.statementPageCount);
          expect(schEPdf.pdfBytes.byteLength).toBeGreaterThan(50_000);
          assertPdfMagicHeader(schEPdf.pdfBytes, `${household.id} Schedule E overflow`);

          const schERoundTrip = await loadXfaSafePdf(schEPdf.pdfBytes);
          expect(schERoundTrip.hadXfa, `${household.id} schE output XFA stripped`).toBe(false);
          expect(
            schERoundTrip.pdfDoc.getPageCount(),
            `${household.id} schE round-trip pageCount`
          ).toBe(schEPdf.pageCount);
          expect(
            schERoundTrip.form.getFields(),
            `${household.id} schE flattened zero fields`
          ).toHaveLength(0);
        } else {
          const schENonOverflow = await renderScheduleEStatementPdf(
            { taxYear: 2025, returnInput: parsed },
            { mode: 'draft_watermarked' }
          );
          expect(
            schENonOverflow.requiresOverflowStatementPdf,
            `${household.id} non-overflow Schedule E`
          ).toBe(false);
          expect(
            schENonOverflow.overflowPropertyCount,
            `${household.id} non-overflow property count`
          ).toBe(0);
        }
      }
    );

    it('renders clean_flattened Form 1040 PDFs cleanly on representative multi-form TY 2025 households', async () => {
      const representatives = TY2025_E2E_HOUSEHOLDS.filter(
        (h) =>
          h.id === 'TY25-E2E-01-MFJ-PRINCIPAL-ENG' || h.id === 'TY25-E2E-02-SINGLE-LONDON-EXPAT'
      );
      expect(representatives).toHaveLength(2);

      for (const household of representatives) {
        const computed = calculateReturn(household.input);
        const rendered = await renderForm1040Pdf(
          toForm1040Tier0PdfInput(computed, household.input.header),
          { mode: 'clean_flattened' }
        );
        expect(rendered.mode).toBe('clean_flattened');
        expect(rendered.pageCount).toBe(2);
        expect(rendered.hadXfa).toBe(true);
        assertPdfMagicHeader(rendered.primaryPdfBytes, `${household.id} clean_flattened`);

        const loaded = await loadXfaSafePdf(rendered.primaryPdfBytes);
        expect(loaded.hadXfa).toBe(false);
        expect(loaded.pdfDoc.getPageCount()).toBe(2);
        expect(loaded.form.getFields()).toHaveLength(0);
      }
    });
  });

  describe('Negative & Robustness TY 2025 Guardrail Cases (Zero Uncaught Exceptions)', () => {
    it.each(TY2025_E2E_NEGATIVE_CASES)(
      '$id — deterministic calc + structured lint/intake error without throwing',
      (negCase) => {
        expect(() => assertNoForbiddenIdentityKeys(negCase.input)).not.toThrow();
        const parsed = TaxIRReturnInputSchema.parse(negCase.input);

        // Calc MUST NOT throw and MUST match exact hardcoded statutory behavior
        const computed = calculateReturn(parsed);
        assertExpectedFormsExact(negCase.id, parsed, computed, negCase.expected);
        assertStatutoryBounds(parsed, computed);

        // Lint MUST surface exact structured HARD_BLOCK / ERROR findings
        const lint = lintReturn(parsed, computed);
        expect(lint.taxYear, `${negCase.id} lint.taxYear`).toBe(2025);
        expect(lint.hardBlocked, `${negCase.id} lint.hardBlocked`).toBe(
          negCase.expected.expectedLint.hardBlocked
        );
        expect(lint.passed, `${negCase.id} lint.passed`).toBe(false);

        if (negCase.expected.expectedLint.hardBlocked) {
          expect(
            lint.findings.some((f) => f.severity === 'HARD_BLOCK'),
            `${negCase.id} must emit HARD_BLOCK severity`
          ).toBe(true);
        } else {
          expect(
            lint.findings.some((f) => f.severity === 'HARD_BLOCK'),
            `${negCase.id} must not emit HARD_BLOCK severity`
          ).toBe(false);
          expect(
            lint.findings.some((f) => f.severity === 'ERROR'),
            `${negCase.id} must emit ERROR severity`
          ).toBe(true);
        }

        const actualSortedCodes = lint.findings.map((f) => f.code).sort();
        const expectedSortedCodes = [...negCase.expected.expectedLint.codes].sort();
        expect(actualSortedCodes, `${negCase.id} exact lint codes`).toEqual(expectedSortedCodes);

        expect(lint.blockedCodes, `${negCase.id} blockedCodes`).toEqual(
          negCase.expected.expectedLint.blockedCodes ?? []
        );

        const actualBlockedForms = Array.from(
          new Set<FormId>(lint.findings.flatMap((f) => f.blockedFormIds ?? []))
        ).sort();
        const expectedBlockedForms = [...(negCase.expected.expectedLint.blockedFormIds ?? [])].sort();
        expect(actualBlockedForms, `${negCase.id} blockedFormIds`).toEqual(expectedBlockedForms);

        // Intake MUST NOT throw and MUST report exact completeness / activeBlockedCodes
        const missing = getMissingInputs(parsed as unknown as Record<string, unknown>);
        expect(missing.taxYear, `${negCase.id} intake.taxYear`).toBe(2025);
        expect(missing.isCompleteForCalculation, `${negCase.id} intake complete`).toBe(
          negCase.expected.expectedIntakeComplete
        );
        expect(missing.activeBlockedCodes, `${negCase.id} intake blockedCodes`).toEqual(
          negCase.expected.expectedIntakeBlockedCodes ?? []
        );
        expect(
          missing.missingInputs.filter((item) => item.required),
          `${negCase.id} zero required missing inputs`
        ).toEqual([]);
      }
    );
  });
});
