import { describe, expect, it } from 'vitest';
import {
  assertNoForbiddenIdentityKeys,
  getRuleset,
  HARD_STOP_LINT_CODES,
  roundCentsToDollars,
  TaxIRReturnInputSchema,
  addCents,
} from '@taxir/core';
import {
  ALL_STRATUM_1_CASES,
  ALL_STRATUM_6_CASES,
  STRATUM_1_BOUNDARY_VARIANTS,
  STRATUM_1_GOLDEN_RETURNS,
  STRATUM_1_TY2025_PAIRED_RETURNS,
  STRATUM_6_GUARDRAIL_RETURNS,
  WAVE1_PRIMARY_GOLDEN_RETURNS,
} from '../src/index.js';

describe('Wave 1 Golden Matrix (Stratum 1 & Stratum 6)', () => {
  it('contains exact 12 primary Stratum 1 + 8 primary Stratum 6 = 20 primary golden returns', () => {
    expect(STRATUM_1_GOLDEN_RETURNS).toHaveLength(12);
    expect(STRATUM_6_GUARDRAIL_RETURNS).toHaveLength(8);
    expect(WAVE1_PRIMARY_GOLDEN_RETURNS).toHaveLength(20);
    expect(STRATUM_1_BOUNDARY_VARIANTS.length).toBeGreaterThanOrEqual(10);
    expect(STRATUM_1_TY2025_PAIRED_RETURNS.length).toBeGreaterThanOrEqual(6);

    const ids = new Set(WAVE1_PRIMARY_GOLDEN_RETURNS.map((c) => c.id));
    expect(ids.size).toBe(20);
  });

  it('validates every golden return against TaxIRReturnInputSchema and assertNoForbiddenIdentityKeys', () => {
    const allCases = [...ALL_STRATUM_1_CASES, ...ALL_STRATUM_6_CASES];
    for (const item of allCases) {
      expect(() => assertNoForbiddenIdentityKeys(item.input)).not.toThrow();
      const reparsed = TaxIRReturnInputSchema.safeParse(item.input);
      expect(reparsed.success, `${item.id} failed TaxIRReturnInputSchema`).toBe(true);
    }
  });

  it('enforces conservation, HALF_UP rounding, and statutory edge invariants across Stratum 1 expected snapshots', () => {
    for (const item of ALL_STRATUM_1_CASES) {
      const f = item.expected.f1040;
      const sb = item.expected.scheduleB;
      const s3 = item.expected.schedule3;
      const ruleset = getRuleset(item.taxYear);

      expect(f.line1zTotalWages).toBe(f.line1aWages);
      expect(f.line9TotalIncome).toBe(
        f.line1zTotalWages +
          f.line2bTaxableInterest +
          f.line3bOrdinaryDividends +
          f.line7aCapitalGainDistributions
      );
      expect(f.line11AdjustedGrossIncome).toBe(f.line9TotalIncome - f.line10AdjustmentsToIncome);
      expect(f.line14TotalDeductions).toBe(
        f.line12eStandardDeduction +
          f.line12fNonItemizerCharitableDeduction +
          (f.line13aSchedule1APartV ?? 0) +
          (f.line13bQbiDeduction ?? 0)
      );
      expect(f.line15TaxableIncome).toBe(
        Math.max(0, f.line11AdjustedGrossIncome - f.line14TotalDeductions)
      );
      expect(f.line25dTotalWithheld).toBe(
        f.line25aWithheldW2 + f.line25bWithheld1099 + f.line25cWithheldOther
      );
      expect(s3.line15TotalOtherPaymentsDollars).toBe(
        s3.line10ExtensionPaymentDollars + s3.line11ExcessSocialSecurityWithheldDollars
      );
      expect(f.line31Schedule3Line15Payments).toBe(s3.line15TotalOtherPaymentsDollars);
      expect(f.line32TotalOtherPayments).toBe(f.line31Schedule3Line15Payments);
      expect(f.line33TotalPayments).toBe(
        f.line25dTotalWithheld + f.line26EstimatedTaxPayments + f.line32TotalOtherPayments
      );
      expect(f.line34Overpaid === 0 || f.line37AmountYouOwe === 0).toBe(true);
      expect(f.line35aRefunded).toBe(f.line34Overpaid);

      const schBThresh = ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value;
      expect(sb.isAttached).toBe(
        f.line2bTaxableInterest > schBThresh || f.line3bOrdinaryDividends > schBThresh
      );
    }

    // Specific Stratum 1 key probes
    const s102 = STRATUM_1_GOLDEN_RETURNS.find((c) => c.id === 'S1-02')!;
    expect(
      roundCentsToDollars(
        addCents(...s102.input.income.w2.map((w) => w.box1WagesCents))
      )
    ).toBe(80_001);
    expect(s102.expected.f1040.line1aWages).toBe(80_001);
    expect(s102.expected.perDocumentRoundingLine1aDollars).toBe(80_000);

    const s103 = STRATUM_1_GOLDEN_RETURNS.find((c) => c.id === 'S1-03')!;
    const s104 = STRATUM_1_GOLDEN_RETURNS.find((c) => c.id === 'S1-04')!;
    expect(s103.expected.f1040.line15TaxableIncome).toBe(99_999);
    expect(s103.expected.f1040.taxComputationMethod).toBe('TAX_TABLE');
    expect(s104.expected.f1040.line15TaxableIncome).toBe(100_000);
    expect(s104.expected.f1040.taxComputationMethod).toBe('TAX_COMPUTATION_WORKSHEET');

    const s111 = STRATUM_1_GOLDEN_RETURNS.find((c) => c.id === 'S1-11')!;
    const s112 = STRATUM_1_GOLDEN_RETURNS.find((c) => c.id === 'S1-12')!;
    expect(s111.expected.schedule3.line11ExcessSocialSecurityWithheldDollars).toBe(651);
    expect(s112.expected.schedule3.line11ExcessSocialSecurityWithheldDollars).toBe(0);
    expect(s112.expected.expectedLint.expectedWarningCodes).toContain(
      'WARN_SINGLE_EMPLOYER_EXCESS_SS'
    );
  });

  it('covers 100% (8/8) of HARD_STOP_LINT_CODES in Stratum 6 primary returns', () => {
    const covered = new Set(STRATUM_6_GUARDRAIL_RETURNS.map((c) => c.expectedHardStopCode));
    for (const code of HARD_STOP_LINT_CODES) {
      expect(covered.has(code), `Missing Stratum 6 primary fixture for ${code}`).toBe(true);
    }
    expect(covered.size).toBe(HARD_STOP_LINT_CODES.length);
  });
});
