import { describe, expect, it } from 'vitest';
import { calculateReturn } from '@taxir/calc';
import {
  assertNoForbiddenIdentityKeys,
  TaxIRReturnInputSchema,
  type ComputedFederalReturn,
  type FormId,
  type TaxIRReturnInput,
} from '@taxir/core';
import { getMissingInputs } from '@taxir/intake';
import { lintReturn } from '@taxir/lint';
import {
  TY2025_IRS_PUB_EXAMPLES,
  TY2025_IRS_PUB_SOURCE_GROUPS,
  type Ty2025ExpectedFormsSnapshot,
  type Ty2025IrsPubSourceGroup,
} from '../src/golden/ty2025-irs-pub-examples.js';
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

function assertExpectedFormsExact(
  caseId: string,
  input: TaxIRReturnInput,
  computed: ComputedFederalReturn,
  expected: Ty2025ExpectedFormsSnapshot
): void {
  expect(computed.taxYear, `${caseId} taxYear`).toBe(2025);
  expect(computed.forms.f1040, `${caseId} f1040`).toEqual(expected.f1040);

  // Every attached non-F1040 form MUST have a hardcoded expected snapshot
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

  // Unique DAG audit trace lineId invariant
  expect(computed.auditTrace.length, `${caseId} auditTrace non-empty`).toBeGreaterThan(0);
  const lineIds = computed.auditTrace.map((entry) => entry.lineId);
  expect(new Set(lineIds).size, `${caseId} unique auditTrace lineIds`).toBe(lineIds.length);

  // Complete exact Form 1040 accounting conservation (supports Box 3 Treasury interest)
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
  });
}

describe('TY 2025 IRS Publication & Instruction Worked Examples (Track A / F7 — 37 Hardcoded Cases)', () => {
  it('locks structural metadata, uniqueness, TY 2025 scope, and all 8 IRS source groups', () => {
    expect(TY2025_IRS_PUB_EXAMPLES).toHaveLength(37);

    const ids = new Set(TY2025_IRS_PUB_EXAMPLES.map((c) => c.id));
    expect(ids.size).toBe(37);

    const countsByGroup = new Map<Ty2025IrsPubSourceGroup, number>();
    for (const c of TY2025_IRS_PUB_EXAMPLES) {
      expect(c.taxYear, `${c.id} case taxYear`).toBe(2025);
      expect(c.input.taxYear, `${c.id} input taxYear`).toBe(2025);
      expect(c.irsPublication.trim().length, `${c.id} irsPublication`).toBeGreaterThan(0);
      expect(c.authorityCitation.trim().length, `${c.id} authorityCitation`).toBeGreaterThan(0);
      expect(c.title.trim().length, `${c.id} title`).toBeGreaterThan(0);
      expect(c.description.trim().length, `${c.id} description`).toBeGreaterThan(0);
      countsByGroup.set(c.sourceGroup, (countsByGroup.get(c.sourceGroup) ?? 0) + 1);
    }

    for (const group of TY2025_IRS_PUB_SOURCE_GROUPS) {
      expect(countsByGroup.get(group) ?? 0, `group ${group} coverage`).toBeGreaterThan(0);
    }
    expect(countsByGroup.get('PUB_525_I8949_ESPP')).toBe(6);
    expect(countsByGroup.get('PUB_550_INVESTMENTS')).toBe(5);
    expect(countsByGroup.get('PUB_925_PAL_8582')).toBe(5);
    expect(countsByGroup.get('PUB_527_RENTALS_SCH_E')).toBe(4);
    expect(countsByGroup.get('PUB_514_FTC_1116')).toBe(4);
    expect(countsByGroup.get('PUB_590_IRA_8606')).toBe(2);
    expect(countsByGroup.get('PUB_969_HSA_8889')).toBe(2);
    expect(countsByGroup.get('PUB_54_I6251_I8959_DIRECT_FILE')).toBe(9);
  });

  it.each(TY2025_IRS_PUB_EXAMPLES)(
    '$id — $title ($0 exact calc, lint & intake parity)',
    (testCase) => {
      // 1. Zero-PII boundary & Zod schema strictness
      expect(() => assertNoForbiddenIdentityKeys(testCase.input)).not.toThrow();
      const parsed = TaxIRReturnInputSchema.parse(testCase.input);

      // 2. Live @taxir/calc verification against hardcoded IRS-verified literals
      const computed = calculateReturn(parsed);
      assertExpectedFormsExact(testCase.id, parsed, computed, testCase.expected);
      assertStatutoryBounds(parsed, computed);

      // 3. Live @taxir/lint verification
      const lint = lintReturn(parsed, computed);
      expect(lint.taxYear, `${testCase.id} lint.taxYear`).toBe(2025);
      expect(lint.hardBlocked, `${testCase.id} lint.hardBlocked`).toBe(
        testCase.expected.expectedLint.hardBlocked
      );
      expect(lint.passed, `${testCase.id} lint.passed`).toBe(testCase.expected.expectedLint.passed);

      const actualSortedCodes = lint.findings.map((f) => f.code).sort();
      const expectedSortedCodes = [...testCase.expected.expectedLint.codes].sort();
      expect(actualSortedCodes, `${testCase.id} exact lint codes`).toEqual(expectedSortedCodes);

      const expectedBlockedCodes = testCase.expected.expectedLint.blockedCodes ?? [];
      expect(lint.blockedCodes, `${testCase.id} blockedCodes`).toEqual(expectedBlockedCodes);

      const actualBlockedForms = Array.from(
        new Set<FormId>(lint.findings.flatMap((f) => f.blockedFormIds ?? []))
      ).sort();
      const expectedBlockedForms = [...(testCase.expected.expectedLint.blockedFormIds ?? [])].sort();
      expect(actualBlockedForms, `${testCase.id} blockedFormIds`).toEqual(expectedBlockedForms);

      // 4. Live @taxir/intake verification
      const missing = getMissingInputs(parsed as unknown as Record<string, unknown>);
      expect(missing.taxYear, `${testCase.id} intake.taxYear`).toBe(2025);
      expect(missing.isCompleteForCalculation, `${testCase.id} intake complete`).toBe(
        testCase.expected.expectedIntakeComplete
      );
      expect(missing.activeBlockedCodes, `${testCase.id} intake blockedCodes`).toEqual(
        testCase.expected.expectedIntakeBlockedCodes ?? []
      );
      expect(
        missing.missingInputs.filter((item) => item.required),
        `${testCase.id} zero required missing inputs`
      ).toEqual([]);
    }
  );

  it('preserves exact order invariance across all multi-slip, multi-lot, and multi-rental IRS Pub examples', () => {
    let checkedCount = 0;
    for (const testCase of TY2025_IRS_PUB_EXAMPLES) {
      const reversed = reverseMultiItemArrays(testCase.input);
      if (reversed === null) {
        continue;
      }
      checkedCount += 1;
      const baseline = calculateReturn(testCase.input);
      const permuted = calculateReturn(reversed);
      expect(permuted.forms, `${testCase.id} order invariance forms`).toEqual(baseline.forms);
      expect(permuted.attachedForms, `${testCase.id} order invariance attachedForms`).toEqual(
        baseline.attachedForms
      );
      expect(permuted.hashes.returnHash, `${testCase.id} order invariance returnHash`).toBe(
        baseline.hashes.returnHash
      );
    }
    expect(checkedCount).toBeGreaterThanOrEqual(8);
  });
});
