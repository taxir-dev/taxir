import { describe, expect, it } from 'vitest';
import { calculateReturn } from '@taxir/calc';
import {
  assertNoForbiddenIdentityKeys,
  getRuleset,
  TaxIRReturnInputSchema,
  wholeDollars,
} from '@taxir/core';
import { lintReturn } from '@taxir/lint';
import {
  ALL_STRATUM_4B_CASES,
  evaluateTier2ReferenceReturn,
  STRATUM_4B_GOLDEN_RETURNS,
  STRATUM_4B_VARIANT_CASES,
} from '../src/golden/stratum-4b-tier2.js';

describe('Stratum 4b Tier 2 Golden Suite (Rentals, PAL, Surtaxes, Core AMT & Form 4868)', () => {
  it('contains exact 8 curated primary Stratum 4b TY 2026 cases + 5 boundary/cross-year variants', () => {
    expect(STRATUM_4B_GOLDEN_RETURNS).toHaveLength(8);
    expect(STRATUM_4B_GOLDEN_RETURNS.map((c) => c.id)).toEqual([
      'S4B-01',
      'S4B-02',
      'S4B-03',
      'S4B-04',
      'S4B-05',
      'S4B-06',
      'S4B-07',
      'S4B-08',
    ]);
    expect(STRATUM_4B_GOLDEN_RETURNS.every((c) => c.isPrimary && c.taxYear === 2026)).toBe(true);
    expect(STRATUM_4B_VARIANT_CASES).toHaveLength(5);

    const uniqueIds = new Set(ALL_STRATUM_4B_CASES.map((c) => c.id));
    expect(uniqueIds.size).toBe(13);
  });

  it('validates all 13 Stratum 4b payloads against TaxIRReturnInputSchema, PII boundary, and Tier 2 rulesets', () => {
    const r26 = getRuleset(2026);
    const r25 = getRuleset(2025);

    expect(r26.additionalMedicareTax.thresholdByStatus.QSS.value).toBe(200_000);
    expect(r26.niit.thresholdByStatus.QSS.value).toBe(250_000);
    expect(r26.amt.phaseoutRateBps.value).toBe(5_000);
    expect(r25.amt.phaseoutRateBps.value).toBe(2_500);
    expect(r26.passiveRental.scheduleEDirectPropertyLimit.value).toBe(3);

    for (const item of ALL_STRATUM_4B_CASES) {
      expect(() => assertNoForbiddenIdentityKeys(item.input)).not.toThrow();
      const parsed = TaxIRReturnInputSchema.safeParse(item.input);
      expect(parsed.success, `${item.id} failed TaxIRReturnInputSchema`).toBe(true);
      const ruleset = getRuleset(item.taxYear);
      expect(ruleset.taxYear).toBe(item.taxYear);
    }
  });

  it('achieves $0 exact parity across all 13 Stratum 4b cases on Schedule E, 8582, 8959, 8960, 6251, 4868 & Form 1040', () => {
    for (const item of ALL_STRATUM_4B_CASES) {
      const actual = evaluateTier2ReferenceReturn(item.input);

      expect(actual.forms.f1040, `${item.id} f1040 mismatch`).toEqual(item.expected.f1040);
      expect(actual.forms.schedule1, `${item.id} schedule1 mismatch`).toEqual(
        item.expected.schedule1
      );
      expect(actual.forms.schedule2, `${item.id} schedule2 mismatch`).toEqual(
        item.expected.schedule2
      );
      expect(actual.forms.schedule3, `${item.id} schedule3 mismatch`).toEqual(
        item.expected.schedule3
      );
      expect(actual.forms.scheduleE, `${item.id} scheduleE mismatch`).toEqual(
        item.expected.scheduleE
      );
      expect(actual.forms.form8582, `${item.id} form8582 mismatch`).toEqual(item.expected.form8582);
      expect(actual.forms.form8959, `${item.id} form8959 mismatch`).toEqual(item.expected.form8959);
      expect(actual.forms.form8960, `${item.id} form8960 mismatch`).toEqual(item.expected.form8960);
      expect(actual.forms.form6251, `${item.id} form6251 mismatch`).toEqual(item.expected.form6251);
      expect(actual.forms.form4868, `${item.id} form4868 mismatch`).toEqual(item.expected.form4868);
      expect(actual.attachedForms, `${item.id} attachedForms mismatch`).toEqual(
        item.expected.attachedForms
      );
      expect(actual.tier2LintCodes, `${item.id} tier2LintCodes mismatch`).toEqual(
        item.expected.expectedTier2LintCodes
      );

      // Live @taxir/calc & @taxir/lint convergence check
      const liveCalc = calculateReturn(item.input);
      const liveLint = lintReturn(item.input, liveCalc);
      expect(liveLint.hardBlocked, `${item.id} live lint hardBlocked`).toBe(false);
      expect(liveLint.passed, `${item.id} live lint passed`).toBe(true);
      expect(liveCalc.forms.f1040, `${item.id} live f1040 mismatch`).toEqual(item.expected.f1040);
      expect(liveCalc.forms.schedule1, `${item.id} live schedule1 mismatch`).toEqual(
        item.expected.schedule1
      );
      expect(liveCalc.forms.schedule2, `${item.id} live schedule2 mismatch`).toEqual(
        item.expected.schedule2
      );
      expect(liveCalc.forms.schedule3, `${item.id} live schedule3 mismatch`).toEqual(
        item.expected.schedule3
      );
      expect(liveCalc.forms.scheduleE, `${item.id} live scheduleE mismatch`).toEqual(
        item.expected.scheduleE
      );
      expect(liveCalc.forms.form8582, `${item.id} live form8582 mismatch`).toEqual(
        item.expected.form8582
      );
      expect(liveCalc.forms.form8959, `${item.id} live form8959 mismatch`).toEqual(
        item.expected.form8959
      );
      expect(liveCalc.forms.form8960, `${item.id} live form8960 mismatch`).toEqual(
        item.expected.form8960
      );
      expect(liveCalc.forms.form6251, `${item.id} live form6251 mismatch`).toEqual(
        item.expected.form6251
      );
      expect(liveCalc.forms.form4868, `${item.id} live form4868 mismatch`).toEqual(
        item.expected.form4868
      );
      expect([...liveCalc.attachedForms].sort(), `${item.id} live attachedForms mismatch`).toEqual(
        [...item.expected.attachedForms].sort()
      );
      expect(liveLint.findings.map((f) => f.code), `${item.id} live lint codes mismatch`).toEqual(
        item.expected.expectedTier2LintCodes
      );
    }
  });

  it('verifies key Tier 2 statutory contrasts, boundaries, and Form 3921 lint guardrail', () => {
    const byId = new Map(ALL_STRATUM_4B_CASES.map((c) => [c.id, c]));

    // 1. MFS lived-together ($0) vs lived-apart ($12,500 phased above $50k)
    const mfsTogether = byId.get('S4B-02-MFS-TOGETHER')!;
    const mfsApart = byId.get('S4B-02-MFS-APART')!;
    expect(mfsTogether.expected.form8582.specialAllowanceMaxDollars).toBe(0);
    expect(mfsTogether.expected.form8582.allowablePassiveLossDollars).toBe(0);
    expect(mfsTogether.expected.form8582.suspendedPassiveLossCarryforwardOutDollars).toBe(28_000);
    expect(mfsApart.expected.form8582.specialAllowanceMaxDollars).toBe(7_500);
    expect(mfsApart.expected.form8582.allowablePassiveLossDollars).toBe(7_500);
    expect(mfsApart.expected.form8582.suspendedPassiveLossCarryforwardOutDollars).toBe(20_500);

    // 2. Schedule E > 3 overflow PDF boundary + § 280A vacation home cap
    const s4b03 = byId.get('S4B-03')!;
    const s4b03Exact3 = byId.get('S4B-03-EXACT-3')!;
    expect(s4b03.expected.scheduleE.requiresOverflowStatementPdf).toBe(true);
    expect(s4b03Exact3.expected.scheduleE.requiresOverflowStatementPdf).toBe(false);
    expect(s4b03.expected.scheduleE.properties[0]!.netIncomeOrLossBeforePalDollars).toBe(0);

    // 3. QSS $200k Form 8959 vs $250k Form 8960 asymmetry + MFJ $275k NIIT
    const s4b05 = byId.get('S4B-05')!;
    const s4b05Mfj = byId.get('S4B-05-MFJ-275K')!;
    expect(s4b05.expected.form8959.filingThresholdDollars).toBe(200_000);
    expect(s4b05.expected.form8959.totalAdditionalMedicareTaxLine18Dollars).toBe(54);
    expect(s4b05.expected.form8960.filingThresholdDollars).toBe(250_000);
    expect(s4b05.expected.form8960.netInvestmentIncomeTaxLine17Dollars).toBe(0);
    expect(s4b05Mfj.expected.form8959.totalAdditionalMedicareTaxLine18Dollars).toBe(0);
    expect(s4b05Mfj.expected.form8959.excessBox6MedicareWithholdingCreditLine24Dollars).toBe(396);
    expect(s4b05Mfj.expected.form8960.netInvestmentIncomeTaxLine17Dollars).toBe(950);

    // 4. S4B-06 SALT-driven AMT proof: removing SALT eliminates AMT
    const s4b06 = byId.get('S4B-06')!;
    expect(s4b06.expected.form6251.saltAddBackDollars).toBe(28_400);
    expect(s4b06.expected.form6251.amtTaxLine11Dollars).toBe(1_142);
    const s4b06NoSalt = evaluateTier2ReferenceReturn({
      ...s4b06.input,
      deductions: { method: 'STANDARD' },
    });
    expect(s4b06NoSalt.forms.form6251.amtTaxLine11Dollars).toBe(0);

    // 5. S4B-07 TY 2026 OBBBA 50% phaseout >= TY 2025 25% phaseout + Form 3921 hard stop
    const s4b07 = byId.get('S4B-07')!;
    const s4b07_2025 = byId.get('S4B-07-2025')!;
    expect(s4b07.expected.form6251.amtiDollars).toBe(wholeDollars(1_270_000));
    expect(s4b07_2025.expected.form6251.amtiDollars).toBe(wholeDollars(1_270_000));
    expect(s4b07.expected.form6251.exemptionPhaseoutReductionDollars).toBe(135_000);
    expect(s4b07_2025.expected.form6251.exemptionPhaseoutReductionDollars).toBe(4_325);
    expect(s4b07.expected.form6251.usedPartIIIPreferentialRates).toBe(true);

    const form3921Blocked = TaxIRReturnInputSchema.parse({
      ...s4b07.input,
      scopeTriggers: { hasForm3921IsoExercise: true },
    });
    const f3921Lint = lintReturn(form3921Blocked);
    expect(f3921Lint.hardBlocked).toBe(true);
    expect(f3921Lint.blockedCodes).toContain('ERR_UNSUPPORTED_COMPLEX_FORM');

    // 6. Schedule E array-shuffle order invariance on S4B-03 (4 properties)
    const reversedRentals = TaxIRReturnInputSchema.parse({
      ...s4b03.input,
      income: {
        ...s4b03.input.income,
        scheduleERentals: [...s4b03.input.income.scheduleERentals].reverse(),
      },
    });
    expect(evaluateTier2ReferenceReturn(reversedRentals)).toEqual(
      evaluateTier2ReferenceReturn(s4b03.input)
    );
  });
});
