import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  buildTaxIRInputJsonSchema,
  cents,
  line8bLenderRef,
  resolveJsonPointer,
  type AuthorityManifest,
  type TaxYear,
} from '@taxir/core';
import {
  F1098_BOX_CATALOG,
  getForm1098BoxByPointer,
  getForm1098BoxCatalog,
  getForm1098BoxesByDocType,
} from '../src/boxes/f1098.js';
import {
  assessObbbaItemizedIntake,
  buildTier1ObbbaItemizedFormTriggers,
  getObbbaItemizedMissingInputs,
  getObbbaItemizedRuleFacts,
} from '../src/triggers/tier1-obbba-itemized.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

describe('@taxir/intake Wave 2B: Form 1098 Box Catalog & OBBBA Itemized Triggers', () => {
  it('maps 100% (15/15) of ScheduleAItemizedSchema leaves and resolves every pointer via resolveJsonPointer', () => {
    const jsonSchema = buildTaxIRInputJsonSchema() as Record<string, unknown>;
    const rootProps = jsonSchema.properties as Record<string, Record<string, unknown>>;
    const deductionsProps = rootProps.deductions!.properties as Record<string, Record<string, unknown>>;
    const itemizedProps = deductionsProps.itemized!.properties as Record<string, Record<string, unknown>>;
    const expectedPointers = Object.keys(itemizedProps)
      .map((key) => `/deductions/itemized/${key}`)
      .sort();

    expect(expectedPointers).toHaveLength(15);
    expect(F1098_BOX_CATALOG.map((b) => b.pointerPattern).sort()).toEqual(expectedPointers);

    const sample = TaxIRReturnInputSchema.parse({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          medicalAndDentalExpensesCents: cents(100_000),
          stateAndLocalIncomeOrSalesTaxCents: cents(500_000),
          stateAndLocalRealEstateTaxCents: cents(600_000),
          stateAndLocalPersonalPropertyTaxCents: cents(50_000),
          mortgageInterestLine8aCents: cents(1_200_000),
          mortgageInterestLine8bCents: cents(200_000),
          line8b_lender_ref: line8bLenderRef('lender_1'),
          mortgagePointsCents: cents(100_000),
          investmentInterestCents: cents(50_000),
          charitableCashCurrentYearCents: cents(300_000),
          charitableNonCashCurrentYearCents: cents(100_000),
          gamblingLossesCents: cents(20_000),
          charitableCashPre2026CarryoverCents: cents(200_000),
          charitableNonCashPre2026CarryoverCents: cents(50_000),
          otherItemizedDeductionsCents: cents(25_000),
        },
      },
    });

    for (const entry of F1098_BOX_CATALOG) {
      const resolved = resolveJsonPointer(sample, entry.pointerPattern);
      expect(resolved.ok, `Expected ${entry.pointerPattern} to resolve`).toBe(true);
      if (resolved.ok) {
        expect(resolved.isLeaf).toBe(true);
      }
    }

    expect(getForm1098BoxesByDocType('1098')).toHaveLength(3);
    expect(getForm1098BoxesByDocType('CHARITABLE_RECEIPT')).toHaveLength(4);
    expect(getForm1098BoxesByDocType('PAYMENT_RECORD')).toHaveLength(8);

    const line8bBox = getForm1098BoxByPointer('/deductions/itemized/mortgageInterestLine8bCents');
    expect(
      line8bBox?.guardrails.some((g) => g.lintCode === 'ERR_SCH_A_LINE8B_LENDER_REF_REQUIRED')
    ).toBe(true);

    for (const year of [2025, 2026] as const) {
      const manifest = loadManifest(year);
      for (const entry of getForm1098BoxCatalog(year)) {
        expect(entry.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[entry.authorityRef.sourceId]).toBeDefined();
      }
    }
  });

  it('discovers Schedule A, Schedule 1-A Part V, and hard-stops Parts II-IV in assessObbbaItemizedIntake', () => {
    const seniorItemizer = assessObbbaItemizedIntake(
      {
        filingStatus: 'MFJ',
        ageBand: '65_or_older',
        spouseAgeBand: '65_or_older',
        wantsToItemizeDeductions: true,
        hasMortgageInterest1098: true,
        hasPropertyOrStateLocalTaxes: true,
        approximateAgiUsd: 160_000,
      },
      2026
    );
    expect(seniorItemizer.supported).toBe(true);
    expect(seniorItemizer.requiredForms.map((f) => f.formId)).toEqual(['F1040', 'SCH_A', 'SCH_1A']);
    expect(seniorItemizer.requiredDocuments.map((d) => d.docType)).toContain('1098');

    const mfsSupportedTipWorker = assessObbbaItemizedIntake(
      {
        filingStatus: 'MFS',
        ageBand: '65_or_older',
        spouseItemizes: true,
        hasW2Box12Codes: ['TP'],
      },
      2026
    );
    expect(mfsSupportedTipWorker.supported).toBe(true);
    expect(mfsSupportedTipWorker.requiredForms.map((f) => f.formId)).toEqual([
      'F1040',
      'SCH_A',
      'SCH_1A',
    ]);
    expect(mfsSupportedTipWorker.warnings.map((w) => w.code)).toContain(
      'INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED'
    );

    const form4137Blocked = assessObbbaItemizedIntake(
      {
        filingStatus: 'SINGLE',
        ageBand: '24_to_54',
        hasForm4137UnreportedTips: true,
      },
      2026
    );
    expect(form4137Blocked.supported).toBe(false);
    expect(form4137Blocked.blockedForms[0]?.lintCode).toBe('ERR_OBBBA_SCH1A_UNSUPPORTED');

    const possessionBlocked = assessObbbaItemizedIntake(
      {
        filingStatus: 'SINGLE',
        ageBand: '24_to_54',
        hasSchedule1APossessionExclusion: true,
      },
      2026
    );
    expect(possessionBlocked.supported).toBe(false);
    expect(possessionBlocked.blockedForms[0]?.lintCode).toBe('ERR_OBBBA_SCH1A_UNSUPPORTED');

    const triggers = buildTier1ObbbaItemizedFormTriggers(2026);
    expect(triggers.some((t) => t.formId === 'SCH_A' && t.disposition === 'REQUIRED')).toBe(true);
    expect(triggers.some((t) => t.formId === 'SCH_1A' && t.disposition === 'REQUIRED')).toBe(true);
    expect(triggers.some((t) => t.lintCode === 'ERR_OBBBA_SCH1A_UNSUPPORTED')).toBe(true);
  });

  it('prunes inactive Schedule A / Senior branches and enforces Line 8b lender ref in getObbbaItemizedMissingInputs', () => {
    const standardUnder65 = getObbbaItemizedMissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      deductions: { method: 'STANDARD' },
    });
    expect(standardUnder65.isCompleteForCalculation).toBe(true);
    expect(standardUnder65.prunedBranches.map((b) => b.branchId)).toContain('schedule_a_itemized');
    expect(standardUnder65.prunedBranches.map((b) => b.branchId)).toContain(
      'schedule_1a_part5_senior_deduction'
    );

    const missingLine8bRef = getObbbaItemizedMissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      deductions: {
        method: 'ITEMIZED',
        itemized: { mortgageInterestLine8bCents: cents(400_000) },
      },
    });
    expect(missingLine8bRef.isCompleteForCalculation).toBe(false);
    expect(missingLine8bRef.missingInputs.map((m) => m.pointer)).toContain(
      '/deductions/itemized/line8b_lender_ref'
    );

    const mfsPrunedSenior = getObbbaItemizedMissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'MFS', taxpayerAgeBand: '65_or_older', spouseItemizes: true },
      deductions: { method: 'STANDARD' },
    });
    expect(mfsPrunedSenior.prunedBranches.map((b) => b.branchId)).toContain(
      'schedule_1a_part5_senior_deduction'
    );
    expect(mfsPrunedSenior.prunedBranches.map((b) => b.branchId)).toContain(
      'deductions_line12f_charitable'
    );
    expect(mfsPrunedSenior.resolvedForms).toContain('SCH_A');

    // Rule facts across 2025 & 2026
    for (const year of [2025, 2026] as const) {
      expect(getObbbaItemizedRuleFacts({ topic: 'salt_cap' }, year)).toHaveLength(5);
      expect(getObbbaItemizedRuleFacts({ topic: 'sec68' }, year)).toHaveLength(5);
      expect(getObbbaItemizedRuleFacts({ topic: 'senior_deduction' }, year)).toHaveLength(5);
      expect(getObbbaItemizedRuleFacts({ topic: 'charitable' }, year)).toHaveLength(1);
    }

    // F3: sch_a_investment_interest guardrail & Form 4952 missing-inputs alignment
    const invIntBox = getForm1098BoxByPointer('/deductions/itemized/investmentInterestCents');
    expect(invIntBox?.targetForms).toEqual(['SCH_A', 'F4952']);
    expect(
      invIntBox?.guardrails.some(
        (g) =>
          g.lintCode === 'ERR_UNSUPPORTED_COMPLEX_FORM' &&
          g.blockedFormIds?.includes('F4952')
      )
    ).toBe(true);

    const f4952Blocked = getObbbaItemizedMissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: { interest1099: [{ box1InterestIncomeCents: cents(300_000) }] },
      deductions: {
        method: 'ITEMIZED',
        itemized: { investmentInterestCents: cents(300_000) }, // tie >= basicNii -> blocked
      },
    });
    expect(f4952Blocked.activeBlockedCodes).toEqual(['ERR_UNSUPPORTED_COMPLEX_FORM']);
    expect(f4952Blocked.isCompleteForCalculation).toBe(false);

    const f4952Exempt = getObbbaItemizedMissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: { interest1099: [{ box1InterestIncomeCents: cents(500_000) }] },
      deductions: {
        method: 'ITEMIZED',
        itemized: { investmentInterestCents: cents(300_000) }, // $3k < $5k -> exempt
      },
    });
    expect(f4952Exempt.activeBlockedCodes).toEqual([]);
    expect(f4952Exempt.isCompleteForCalculation).toBe(true);

    // Wave 2: Schedule 1-A Part IV Form 1098-VLI missing-input prompts
    const emptyVliClaim = getObbbaItemizedMissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      scopeTriggers: { claimsVehicleLoanInterestDeduction: true },
    });
    expect(emptyVliClaim.activeBlockedCodes).toEqual([]);
    expect(emptyVliClaim.resolvedForms).toContain('SCH_1A');
    expect(emptyVliClaim.missingInputs.map((m) => m.pointer)).toContain(
      '/deductions/schedule1A/vehicleLoanInterest/0/box1InterestPaidCents'
    );

    const partialVli = getObbbaItemizedMissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      deductions: {
        schedule1A: {
          vehicleLoanInterest: [{}],
        },
      },
    });
    expect(partialVli.isCompleteForCalculation).toBe(false);
    expect(partialVli.missingInputs.map((m) => m.pointer)).toEqual(
      expect.arrayContaining([
        '/deductions/schedule1A/vehicleLoanInterest/0/vehicle_ref',
        '/deductions/schedule1A/vehicleLoanInterest/0/lender_ref',
        '/deductions/schedule1A/vehicleLoanInterest/0/box1InterestPaidCents',
      ])
    );
  });
});
