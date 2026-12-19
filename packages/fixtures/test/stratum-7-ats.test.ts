import { describe, expect, it } from 'vitest';
import { calculateReturn, computeForm8606Tier3, computeForm8938Tier3 } from '@taxir/calc';
import {
  assertNoForbiddenIdentityKeys,
  TaxIRReturnInputSchema,
} from '@taxir/core';
import { evaluateTier3Form8938And8606Lint, lintReturn } from '@taxir/lint';
import { WAVE3_PRIMARY_GOLDEN_RETURNS } from '../src/golden/index.js';
import {
  evaluateTier3ReferenceReturn,
  STRATUM_5_GOLDEN_RETURNS,
} from '../src/golden/stratum-5-cross-border.js';
import {
  ALL_STRATUM_7_CASES,
  STRATUM_7_ATS_RETURNS,
  STRATUM_7_VARIANT_CASES,
} from '../src/golden/stratum-7-ats.js';

describe('Stratum 7 Official-Style IRS Pub 1436 ATS Golden Suite (Completing 80/80 Matrix)', () => {
  it('completes the exact 80/80 primary golden matrix (58 Wave 3 + 14 Stratum 5 + 8 Stratum 7)', () => {
    expect(WAVE3_PRIMARY_GOLDEN_RETURNS).toHaveLength(58);
    expect(STRATUM_5_GOLDEN_RETURNS).toHaveLength(14);
    expect(STRATUM_7_ATS_RETURNS).toHaveLength(8);
    expect(STRATUM_7_VARIANT_CASES).toHaveLength(2);
    expect(STRATUM_7_ATS_RETURNS.map((c) => c.id)).toEqual([
      'S7-01',
      'S7-02',
      'S7-03',
      'S7-04',
      'S7-05',
      'S7-06',
      'S7-07',
      'S7-08',
    ]);
    expect(STRATUM_7_ATS_RETURNS.map((c) => c.atsScenarioCode)).toEqual([
      'ATS-2026-IND-01',
      'ATS-2026-IND-02',
      'ATS-2026-IND-03',
      'ATS-2026-IND-04',
      'ATS-2026-IND-05',
      'ATS-2026-IND-06',
      'ATS-2026-IND-07',
      'ATS-2026-IND-08',
    ]);

    const allPrimaryIds = new Set([
      ...WAVE3_PRIMARY_GOLDEN_RETURNS.map((c) => c.id),
      ...STRATUM_5_GOLDEN_RETURNS.map((c) => c.id),
      ...STRATUM_7_ATS_RETURNS.map((c) => c.id),
    ]);
    expect(allPrimaryIds.size).toBe(80);
  });

  it('validates all 10 Stratum 7 ATS payloads against TaxIRReturnInputSchema and zero-PII boundary', () => {
    for (const item of ALL_STRATUM_7_CASES) {
      expect(() => assertNoForbiddenIdentityKeys(item.input)).not.toThrow();
      const parsed = TaxIRReturnInputSchema.safeParse(item.input);
      expect(parsed.success, `${item.id} failed TaxIRReturnInputSchema`).toBe(true);
    }
  });

  it('achieves $0 exact parity on all 10 ATS scenarios via evaluateTier3ReferenceReturn, live @taxir/calc, and live @taxir/lint', () => {
    for (const item of ALL_STRATUM_7_CASES) {
      const refResult = evaluateTier3ReferenceReturn(item.input);
      expect(refResult.forms.f1040, `${item.id} ref f1040`).toEqual(item.expected.f1040);
      expect(refResult.forms.scheduleB, `${item.id} ref scheduleB`).toEqual(item.expected.scheduleB);
      expect(refResult.forms.schedule1, `${item.id} ref schedule1`).toEqual(item.expected.schedule1);
      expect(refResult.forms.schedule2, `${item.id} ref schedule2`).toEqual(item.expected.schedule2);
      expect(refResult.forms.schedule3, `${item.id} ref schedule3`).toEqual(item.expected.schedule3);
      expect(refResult.forms.schedule8812, `${item.id} ref schedule8812`).toEqual(item.expected.schedule8812);
      expect(refResult.forms.form8960, `${item.id} ref form8960`).toEqual(item.expected.form8960);
      expect(refResult.forms.form2555, `${item.id} ref form2555`).toEqual(item.expected.form2555);
      expect(refResult.forms.form1116, `${item.id} ref form1116`).toEqual(item.expected.form1116);
      expect(refResult.forms.form8938, `${item.id} ref form8938`).toEqual(item.expected.form8938);
      expect(refResult.forms.form8606, `${item.id} ref form8606`).toEqual(item.expected.form8606);
      expect(refResult.attachedForms, `${item.id} ref attachedForms`).toEqual(item.expected.attachedForms);

      const liveCalc = calculateReturn(item.input);
      expect(liveCalc.forms.f1040, `${item.id} live f1040`).toEqual(item.expected.f1040);
      expect(liveCalc.forms.scheduleB, `${item.id} live scheduleB`).toEqual(item.expected.scheduleB);
      expect(liveCalc.forms.schedule1, `${item.id} live schedule1`).toEqual(item.expected.schedule1);
      expect(liveCalc.forms.schedule2, `${item.id} live schedule2`).toEqual(item.expected.schedule2);
      expect(liveCalc.forms.schedule3, `${item.id} live schedule3`).toEqual(item.expected.schedule3);
      expect(liveCalc.forms.schedule8812, `${item.id} live schedule8812`).toEqual(item.expected.schedule8812);
      expect(liveCalc.forms.form8960, `${item.id} live form8960`).toEqual(item.expected.form8960);
      expect(liveCalc.forms.form2555, `${item.id} live form2555`).toEqual(item.expected.form2555);
      expect(liveCalc.forms.form1116, `${item.id} live form1116`).toEqual(item.expected.form1116);
      expect(liveCalc.forms.form8938, `${item.id} live form8938`).toEqual(item.expected.form8938);
      expect(liveCalc.forms.form8606, `${item.id} live form8606`).toEqual(item.expected.form8606);
      expect(liveCalc.attachedForms, `${item.id} live attachedForms`).toEqual(
        item.expected.attachedForms
      );

      const liveLint = lintReturn(item.input, liveCalc);
      expect(liveLint.hardBlocked, `${item.id} live lint hardBlocked`).toBe(false);
      expect(liveLint.passed, `${item.id} live lint passed`).toBe(true);
      const liveLintCodes = liveLint.findings.map((f) => f.code);
      for (const expectedCode of item.expected.expectedTier3LintCodes) {
        expect(liveLintCodes, `${item.id} missing lint ${expectedCode}`).toContain(expectedCode);
      }

      if (!item.isDomesticLiveCalcVerified) {
        const live8938 = computeForm8938Tier3({
          input: item.input,
          form2555: liveCalc.forms.form2555,
        });
        const live8606 = computeForm8606Tier3({ input: item.input });
        expect(live8938, `${item.id} standalone f8938`).toEqual(item.expected.form8938);
        expect(live8606, `${item.id} standalone f8606`).toEqual(item.expected.form8606);

        const standaloneTier3Lint = evaluateTier3Form8938And8606Lint(item.input, undefined, {
          form8938: live8938,
          form8606: live8606,
          form2555Attached: liveCalc.forms.form2555!.isAttached,
        });
        for (const finding of standaloneTier3Lint) {
          expect(item.expected.expectedTier3LintCodes, `${item.id} ${finding.code}`).toContain(
            finding.code
          );
        }
      }
    }
  });

  it('verifies TY 2026 vs TY 2025 ATS contrasts (Line 12f & London housing cap)', () => {
    const byId = new Map(ALL_STRATUM_7_CASES.map((c) => [c.id, c]));
    const s701 = byId.get('S7-01')!;
    const s701_25 = byId.get('S7-01-2025')!;
    expect(s701.expected.f1040.line12fNonItemizerCharitableDeduction).toBe(1_000);
    expect(s701_25.expected.f1040.line12fNonItemizerCharitableDeduction).toBe(0);

    const s707 = byId.get('S7-07')!;
    const s707_25 = byId.get('S7-07-2025')!;
    expect(s707.expected.form2555.filings[0]!.proratedMaxExclusionDollars).toBe(132_900);
    expect(s707.expected.form2555.filings[0]!.proratedHousingLimitDollars).toBe(68_600);
    expect(s707_25.expected.form2555.filings[0]!.proratedMaxExclusionDollars).toBe(130_000);
    expect(s707_25.expected.form2555.filings[0]!.proratedHousingLimitDollars).toBe(67_000);
  });
});
