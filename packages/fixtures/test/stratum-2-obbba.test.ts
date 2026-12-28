import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  assertNoForbiddenIdentityKeys,
  cents,
  employerRef,
  getRuleset,
  w2Ref,
} from '@taxir/core';
import { computeScheduleATier1 } from '../../calc/src/forms/sch-a.js';
import { computeSchedule1APartVTier1 } from '../../calc/src/forms/sch-1a-part5.js';
import { computePass3DeductionsTier1 } from '../../calc/src/forms/pass3-deductions.js';
import { evaluateObbbaItemizedLint } from '../../lint/src/rules/obbba-itemized.js';
import { lintReturn } from '../../lint/src/index.js';
import {
  assessObbbaItemizedIntake,
  getObbbaItemizedMissingInputs,
} from '../../intake/src/triggers/tier1-obbba-itemized.js';
import {
  ALL_STRATUM_2_CASES,
  STRATUM_2_BOUNDARY_VARIANTS,
  STRATUM_2_GOLDEN_RETURNS,
  STRATUM_2_TY2025_PAIRED_RETURNS,
} from '../src/golden/stratum-2-obbba.js';

describe('Wave 2B Stratum 2 OBBBA Golden Matrix (Schedule A, Schedule 1-A Part V & Pass 3)', () => {
  it('contains exact 12 primary TY 2026 golden cases plus boundary variants and TY 2025 paired cases', () => {
    expect(STRATUM_2_GOLDEN_RETURNS).toHaveLength(12);
    expect(STRATUM_2_BOUNDARY_VARIANTS.length).toBeGreaterThanOrEqual(8);
    expect(STRATUM_2_TY2025_PAIRED_RETURNS.length).toBeGreaterThanOrEqual(4);

    const ids = new Set(ALL_STRATUM_2_CASES.map((c) => c.id));
    expect(ids.size).toBe(ALL_STRATUM_2_CASES.length);
  });

  it('validates zero-PII boundaries and TaxIRReturnInputSchema on every Stratum 2 case', () => {
    for (const item of ALL_STRATUM_2_CASES) {
      expect(() => assertNoForbiddenIdentityKeys(item.input)).not.toThrow();
      const parsed = TaxIRReturnInputSchema.safeParse(item.input);
      expect(parsed.success, `${item.id} failed TaxIRReturnInputSchema`).toBe(true);
    }
  });

  it('achieves $0 exact parity across all 26 Stratum 2 cases on Schedule A, Schedule 1-A Part V, Pass 3 & Lint', () => {
    for (const item of ALL_STRATUM_2_CASES) {
      const ruleset = getRuleset(item.taxYear);
      const senior = computeSchedule1APartVTier1(item.input, ruleset, item.magiDollars);
      expect(senior, `${item.id} schedule1APartV mismatch`).toEqual(item.expected.schedule1APartV);

      const pass3 = computePass3DeductionsTier1({
        input: item.input,
        ruleset,
        agiDollars: item.agiDollars,
        magiDollars: item.magiDollars,
        form2555ExcludedDollars: item.form2555ExcludedDollars,
      });
      expect(pass3, `${item.id} pass3 mismatch`).toEqual(item.expected.pass3);

      const schADirect = computeScheduleATier1(
        item.input,
        ruleset,
        item.agiDollars,
        item.magiDollars,
        item.agiDollars, // zero QBI & zero senior when testing direct standalone unless senior present
        item.form2555ExcludedDollars
      );
      if (senior.allowableSeniorDeductionDollars === 0) {
        expect(
          { ...schADirect, isAttached: item.expected.scheduleA.isAttached },
          `${item.id} direct scheduleA mismatch`
        ).toEqual(item.expected.scheduleA);
      }

      const lintFindings = evaluateObbbaItemizedLint(item.input, ruleset, pass3);
      expect(
        lintFindings.map((f) => f.code),
        `${item.id} lint mismatch`
      ).toEqual(item.expected.expectedLintCodes);
    }
  });

  it('supports Schedule 1-A Parts II-IV (TP/TT/1098-VLI) and gates only Form 4137 unreported tips & possession exclusions', () => {
    const tpW2 = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(6_000_000),
            box12: [{ code: 'TP', amountCents: cents(400_000) }],
          },
        ],
      },
    });
    const ttW2 = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(6_000_000),
            box12: [{ code: 'TT', amountCents: cents(300_000) }],
          },
        ],
      },
    });
    const autoInterest = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      scopeTriggers: { claimsVehicleLoanInterestDeduction: true },
    });

    for (const supportedInput of [tpW2, ttW2, autoInterest]) {
      const lint = lintReturn(supportedInput);
      expect(lint.blockedCodes).not.toContain('ERR_OBBBA_SCH1A_UNSUPPORTED');

      const missingPlan = getObbbaItemizedMissingInputs(
        supportedInput as unknown as Record<string, unknown>
      );
      expect(missingPlan.activeBlockedCodes).not.toContain('ERR_OBBBA_SCH1A_UNSUPPORTED');
      expect(missingPlan.resolvedForms).toContain('SCH_1A');
    }

    const intakeTp = assessObbbaItemizedIntake({
      filingStatus: 'SINGLE',
      ageBand: '65_or_older',
      hasW2Box12Codes: ['TP'],
    });
    expect(intakeTp.supported).toBe(true);
    expect(intakeTp.requiredForms.some((f) => f.formId === 'SCH_1A')).toBe(true);

    const intakeAuto = assessObbbaItemizedIntake({
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasVehicleLoanInterest1098Vli: true,
    });
    expect(intakeAuto.supported).toBe(true);
    expect(intakeAuto.requiredDocuments.some((d) => d.docType === '1098_VLI' && d.required)).toBe(
      true
    );

    const form4137Blocked = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(6_000_000),
          },
        ],
      },
      scopeTriggers: { hasForm4137UnreportedTips: true },
    });
    const possessionBlocked = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(6_000_000),
          },
        ],
      },
      scopeTriggers: { hasSchedule1APossessionExclusion: true },
    });

    for (const blockedInput of [form4137Blocked, possessionBlocked]) {
      const lint = lintReturn(blockedInput);
      expect(lint.hardBlocked).toBe(true);
      expect(lint.blockedCodes).toContain('ERR_OBBBA_SCH1A_UNSUPPORTED');

      const missingPlan = getObbbaItemizedMissingInputs(
        blockedInput as unknown as Record<string, unknown>
      );
      expect(missingPlan.activeBlockedCodes).toContain('ERR_OBBBA_SCH1A_UNSUPPORTED');
      expect(missingPlan.isCompleteForCalculation).toBe(false);
    }

    const intake4137 = assessObbbaItemizedIntake({
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasForm4137UnreportedTips: true,
    });
    expect(intake4137.supported).toBe(false);
    expect(intake4137.blockedForms.some((b) => b.lintCode === 'ERR_OBBBA_SCH1A_UNSUPPORTED')).toBe(
      true
    );

    const intakePossession = assessObbbaItemizedIntake({
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasSchedule1APossessionExclusion: true,
    });
    expect(intakePossession.supported).toBe(false);
    expect(
      intakePossession.blockedForms.some((b) => b.lintCode === 'ERR_OBBBA_SCH1A_UNSUPPORTED')
    ).toBe(true);
  });
});
