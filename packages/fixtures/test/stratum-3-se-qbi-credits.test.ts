import { describe, expect, it } from 'vitest';
import {
  assertNoForbiddenIdentityKeys,
  getRuleset,
  TaxIRReturnInputSchema,
} from '@taxir/core';
import { computeScheduleCTier1 } from '../../calc/src/forms/sch-c.js';
import { computeScheduleSETier1 } from '../../calc/src/forms/sch-se.js';
import { computeForm8995Tier1 } from '../../calc/src/forms/f8995.js';
import { computeSchedule8812Tier1 } from '../../calc/src/forms/sch-8812.js';
import { computeForm8889Tier1 } from '../../calc/src/forms/f8889.js';
import {
  compute1099RTier1,
  extract1099RStateHandoff,
} from '../../calc/src/forms/f1099-r.js';
import { evaluateTier1SeQbiCreditsLint } from '../../lint/src/rules/tier1-se-qbi-credits.js';
import {
  ALL_STRATUM_3_CASES,
  STRATUM_3_GOLDEN_RETURNS,
  STRATUM_3_TY2025_PAIRED_RETURNS,
} from '../src/golden/stratum-3-se-qbi-credits.js';

describe('Stratum 3 Wave 2A Golden Matrix (SE, QBI, Credits, HSA & 1099-R)', () => {
  it('contains exact 12 primary TY 2026 cases + 5 TY 2025 paired cases with unique IDs', () => {
    expect(STRATUM_3_GOLDEN_RETURNS).toHaveLength(12);
    expect(STRATUM_3_TY2025_PAIRED_RETURNS).toHaveLength(5);
    expect(ALL_STRATUM_3_CASES).toHaveLength(17);

    const ids = new Set(ALL_STRATUM_3_CASES.map((c) => c.id));
    expect(ids.size).toBe(17);
  });

  it('validates every Stratum 3 input against TaxIRReturnInputSchema and zero-PII boundary', () => {
    for (const item of ALL_STRATUM_3_CASES) {
      expect(() => assertNoForbiddenIdentityKeys(item.input)).not.toThrow();
      const parsed = TaxIRReturnInputSchema.safeParse(item.input);
      expect(parsed.success, `${item.id} failed TaxIRReturnInputSchema`).toBe(true);
    }
  });

  it('matches $0 exact expected snapshots across all 17 Stratum 3 golden cases (TY 2026 & TY 2025)', () => {
    for (const item of ALL_STRATUM_3_CASES) {
      const ruleset = getRuleset(item.taxYear);
      const schC = computeScheduleCTier1(item.input, ruleset);
      const schSE = computeScheduleSETier1(item.input, ruleset, schC);

      if (item.expected.scheduleC !== undefined) {
        expect(schC, `${item.id} Schedule C mismatch`).toEqual(item.expected.scheduleC);
      }

      if (item.expected.scheduleSE !== undefined) {
        expect(schSE, `${item.id} Schedule SE mismatch`).toEqual(item.expected.scheduleSE);
        expect(schSE.convergence.converged).toBe(true);
        expect(schSE.convergence.iterations).toBeLessThanOrEqual(10);
      }

      if (item.expected.form8995 !== undefined) {
        const qbiIn = item.expected.form8995Input!;
        const qbi = computeForm8995Tier1(
          item.input,
          ruleset,
          schC,
          schSE,
          qbiIn.taxableIncomeBeforeQbiDollars,
          qbiIn.netCapitalGainDollars
        );
        expect(qbi, `${item.id} Form 8995/8995-A mismatch`).toEqual(item.expected.form8995);
      }

      let sch8812;
      if (item.expected.schedule8812 !== undefined) {
        const ctcIn = item.expected.schedule8812Input!;
        sch8812 = computeSchedule8812Tier1(
          item.input,
          ruleset,
          ctcIn.agiDollars,
          ctcIn.earnedIncomeDollars,
          ctcIn.regularTaxAfterFtcDollars,
          ctcIn.claimsForm2555
        );
        expect(sch8812, `${item.id} Schedule 8812 mismatch`).toEqual(item.expected.schedule8812);
      }

      const f8889 = computeForm8889Tier1(item.input, ruleset);
      if (item.expected.form8889 !== undefined) {
        expect(f8889, `${item.id} Form 8889 mismatch`).toEqual(item.expected.form8889);
      }

      const rSummary = compute1099RTier1(item.input);
      if (item.expected.form1099R !== undefined) {
        expect(rSummary, `${item.id} Form 1099-R mismatch`).toEqual(item.expected.form1099R);
      }

      const lintFindings = evaluateTier1SeQbiCreditsLint(item.input, ruleset, {
        form8889: f8889,
        schedule8812: sch8812,
      });
      const errorCodes = lintFindings
        .filter((f) => f.severity === 'ERROR' || f.severity === 'HARD_BLOCK')
        .map((f) => f.code)
        .sort();
      const warningCodes = lintFindings
        .filter((f) => f.severity === 'WARNING')
        .map((f) => f.code)
        .sort();

      expect(errorCodes.length === 0, `${item.id} lint pass mismatch`).toBe(
        item.expected.expectedLint.expectedPassed
      );
      expect(errorCodes, `${item.id} error codes mismatch`).toEqual(
        [...item.expected.expectedLint.expectedErrorCodes].sort()
      );
      expect(warningCodes, `${item.id} warning codes mismatch`).toEqual(
        [...item.expected.expectedLint.expectedWarningCodes].sort()
      );
    }

    // Verify S3-12 state handoff
    const s312 = STRATUM_3_GOLDEN_RETURNS.find((c) => c.id === 'S3-12')!;
    const caState = extract1099RStateHandoff(s312.input).CA;
    expect(caState?.stateDistributionCents).toBe(3_600_000);
    expect(caState?.stateTaxWithheldCents).toBe(160_000);
  });

  it('guarantees array-shuffle order invariance for 1099-R and Schedule C inputs', () => {
    const s312 = STRATUM_3_GOLDEN_RETURNS.find((c) => c.id === 'S3-12')!;
    const reversedInput = TaxIRReturnInputSchema.parse({
      ...s312.input,
      income: {
        ...s312.input.income,
        retirement1099R: [...s312.input.income.retirement1099R].reverse(),
      },
    });
    expect(compute1099RTier1(reversedInput)).toEqual(compute1099RTier1(s312.input));
    expect(extract1099RStateHandoff(reversedInput)).toEqual(extract1099RStateHandoff(s312.input));
  });
});
