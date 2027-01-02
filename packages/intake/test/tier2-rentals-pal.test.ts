import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  SUPPORTED_TAX_YEARS,
  TaxIRReturnInputSchema,
  buildTaxIRInputJsonSchema,
  cents,
  rentalRef,
  resolveJsonPointer,
  type AuthorityManifest,
  type TaxYear,
} from '@taxir/core';
import {
  SCHEDULE_E_BOX_CATALOG,
  getScheduleEBoxByPointer,
  getScheduleEBoxCatalog,
} from '../src/boxes/schedule-e.js';
import {
  TIER2_RENTALS_PAL_RULE_FACT_TOPICS,
  assessTier2RentalsPalIntake,
  buildTier2RentalsPalFormTriggers,
  getTier2RentalsPalMissingInputs,
  getTier2RentalsPalRuleFacts,
} from '../src/triggers/tier2-rentals-pal.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

function collectLeafPointersFromSchema(
  schemaNode: Record<string, unknown>,
  prefix: string,
  out: string[]
): void {
  if (schemaNode.type === 'object' && schemaNode.properties !== undefined) {
    const props = schemaNode.properties as Record<string, Record<string, unknown>>;
    for (const [key, child] of Object.entries(props)) {
      collectLeafPointersFromSchema(child, `${prefix}/${key}`, out);
    }
    return;
  }

  if (schemaNode.type === 'array' && schemaNode.items !== undefined) {
    collectLeafPointersFromSchema(
      schemaNode.items as Record<string, unknown>,
      `${prefix}/{i}`,
      out
    );
    return;
  }

  out.push(prefix);
}

describe('Schedule E / Form 8582 box catalog and Tier 2 rentals & PAL intake triggers', () => {
  it('maps 100% of ScheduleERentalPropertySchema (28) + PassiveActivityOptionsSchema (2) leaves and resolves via resolveJsonPointer', () => {
    const jsonSchema = buildTaxIRInputJsonSchema() as Record<string, unknown>;
    const rootProps = jsonSchema.properties as Record<string, Record<string, unknown>>;
    const incomeProps = rootProps.income!.properties as Record<string, Record<string, unknown>>;

    const expectedRentalPointers: string[] = [];
    collectLeafPointersFromSchema(
      incomeProps.scheduleERentals!,
      '/income/scheduleERentals',
      expectedRentalPointers
    );
    const expectedPalPointers: string[] = [];
    collectLeafPointersFromSchema(
      rootProps.passiveActivity!,
      '/passiveActivity',
      expectedPalPointers
    );

    expect(expectedRentalPointers).toHaveLength(28);
    expect(expectedPalPointers).toHaveLength(2);
    expect(SCHEDULE_E_BOX_CATALOG).toHaveLength(30);

    const expectedAll = [...expectedRentalPointers, ...expectedPalPointers];
    expect(SCHEDULE_E_BOX_CATALOG.map((b) => b.pointerPattern).sort()).toEqual(expectedAll.sort());

    const sample = TaxIRReturnInputSchema.parse({
      header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleERentals: [
          {
            rental_ref: rentalRef('rental_1'),
            owner: 'TAXPAYER',
            propertyType: 'VACATION_SHORT_TERM',
            fairRentalDays: 180,
            personalUseDays: 10,
            activeParticipationInd: true,
            realEstateProfessionalInd: false,
            rentsReceivedCents: cents(2_400_000),
            advertisingCents: cents(10_000),
            autoAndTravelCents: cents(15_000),
            cleaningAndMaintenanceCents: cents(25_000),
            commissionsCents: cents(30_000),
            insuranceCents: cents(80_000),
            insuranceCoverageStartDate: '2026-01-01',
            insuranceCoverageEndDate: '2026-12-31',
            insuranceCoveragePeriodUnverifiedInd: false,
            legalAndProfessionalCents: cents(20_000),
            managementFeesCents: cents(120_000),
            mortgageInterestPaidBanksCents: cents(900_000),
            otherInterestCents: cents(5_000),
            repairsCents: cents(60_000),
            suppliesCents: cents(12_000),
            taxesCents: cents(240_000),
            utilitiesCents: cents(95_000),
            priorYearContinuingDepreciationCents: cents(350_000),
            newCurrentYearDepreciableAssetInd: false,
            otherExpensesCents: cents(40_000),
            priorYearUnallowedLossCents: cents(100_000),
          },
        ],
      },
      passiveActivity: {
        mfsLivedApartAllYearInd: true,
        priorYearUnallowedPassiveLossCents: cents(100_000),
      },
    });

    for (const entry of SCHEDULE_E_BOX_CATALOG) {
      const concrete = entry.pointerPattern.replace('{i}', '0');
      const resolved = resolveJsonPointer(sample, concrete);
      expect(resolved.ok, `Expected ${concrete} to resolve`).toBe(true);
      if (resolved.ok) {
        expect(resolved.isLeaf).toBe(true);
      }
    }

    const personalDaysBox = getScheduleEBoxByPointer('/income/scheduleERentals/{i}/personalUseDays');
    expect(
      personalDaysBox?.guardrails.some(
        (g) => g.lintCode === 'WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT'
      )
    ).toBe(true);

    const reProBox = getScheduleEBoxByPointer(
      '/income/scheduleERentals/{i}/realEstateProfessionalInd'
    );
    expect(
      reProBox?.guardrails.some((g) => g.lintCode === 'WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED')
    ).toBe(true);

    const newAssetBox = getScheduleEBoxByPointer(
      '/income/scheduleERentals/{i}/newCurrentYearDepreciableAssetInd'
    );
    expect(newAssetBox?.guardrails).toEqual([]);
  });

  it('validates AuthorityRefs against sources/{2025,2026}/manifest.json across box catalog, triggers, and all 4 rule-fact topics', () => {
    for (const year of SUPPORTED_TAX_YEARS) {
      const manifest = loadManifest(year);
      const ids = new Set<string>();

      for (const box of getScheduleEBoxCatalog(year)) {
        expect(ids.has(box.id)).toBe(false);
        ids.add(box.id);
        expect(box.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[box.authorityRef.sourceId]).toBeDefined();
      }

      const triggers = buildTier2RentalsPalFormTriggers(year);
      expect(triggers.length).toBeGreaterThanOrEqual(7);
      for (const trigger of triggers) {
        expect(trigger.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[trigger.authorityRef.sourceId]).toBeDefined();
      }

      const cards = getTier2RentalsPalRuleFacts({}, year);
      expect(new Set(cards.map((c) => c.topic))).toEqual(
        new Set(TIER2_RENTALS_PAL_RULE_FACT_TOPICS)
      );
      for (const card of cards) {
        expect(card.taxYear).toBe(year);
        expect(card.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[card.authorityRef.sourceId]).toBeDefined();
      }

      const mfsPal = getTier2RentalsPalRuleFacts(
        { topic: 'passive_activity', filingStatus: 'MFS' },
        year
      );
      expect(mfsPal).toHaveLength(1);
      expect(mfsPal[0]?.parameters.specialAllowanceDollars).toBe(12_500);
      expect(mfsPal[0]?.parameters.magiPhaseoutStartDollars).toBe(50_000);
      expect(mfsPal[0]?.parameters.magiPhaseoutEndDollars).toBe(75_000);
      expect(mfsPal[0]?.parameters.mfsLivedTogetherAllowanceDollars).toBe(0);
    }
  });

  it('assesses intake forms, overflow PDF threshold (> 3), warnings, and F4562 requirement', () => {
    const underLimit = assessTier2RentalsPalIntake({
      hasRentalRealEstate: true,
      rentalPropertyCount: 3,
      hasPassiveRentalLosses: true,
      hasActiveParticipationInRental: true,
      approximateMagiUsd: 90_000,
    });
    expect(underLimit.requiresOverflowStatementPdf).toBe(false);
    expect(underLimit.requiredForms.map((f) => f.formId)).toEqual(['SCH_E', 'SCH_1', 'F8582']);
    expect(underLimit.warnings).toEqual([]);

    const overflowAndFlags = assessTier2RentalsPalIntake({
      filingStatus: 'MFS',
      mfsLivedApartAllYear: false,
      hasRentalRealEstate: true,
      rentalPropertyCount: 4,
      hasPassiveRentalLosses: true,
      claimsRealEstateProfessional: false,
      hasVacationHomePersonalUse: true,
      hasNewDepreciableRentalAsset: true,
    });
    expect(overflowAndFlags.requiresOverflowStatementPdf).toBe(true);
    expect(overflowAndFlags.blockedForms).toEqual([]);
    expect(overflowAndFlags.requiredForms.map((f) => f.formId)).toContain('F4562');
    expect(overflowAndFlags.warnings.map((w) => w.code)).toEqual([
      'WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT',
      'INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD',
    ]);
    expect(new Set(overflowAndFlags.activeTopics)).toEqual(
      new Set(['rental_real_estate', 'passive_activity', 'vacation_home_personal_use'])
    );

    const rePro = assessTier2RentalsPalIntake({
      hasRentalRealEstate: true,
      rentalPropertyCount: 1,
      claimsRealEstateProfessional: true,
    });
    expect(rePro.warnings.map((w) => w.code)).toEqual(['WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED']);
    expect(rePro.activeTopics).toContain('real_estate_professional');
  });

  it('performs branch-pruned missing-input resolution for MFS lived-apart, ROYALTIES, § 280A, and Form 4562', () => {
    const inactive = getTier2RentalsPalMissingInputs({ taxYear: 2026, income: {} });
    expect(inactive.isCompleteForCalculation).toBe(true);
    expect(inactive.prunedBranches[0]?.branchId).toBe('tier2_schedule_e_and_pal');

    const mfsIncomplete = getTier2RentalsPalMissingInputs(
      {
        taxYear: 2026,
        header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
        income: {
          scheduleERentals: [
            {
              rental_ref: 'vac_1',
              propertyType: 'VACATION_SHORT_TERM',
              fairRentalDays: 100,
              personalUseDays: 20,
              realEstateProfessionalInd: true,
              newCurrentYearDepreciableAssetInd: true,
            },
          ],
        },
      },
      { hasPriorYearPassiveLossCarryforward: true }
    );
    expect(mfsIncomplete.isCompleteForCalculation).toBe(false);
    expect(mfsIncomplete.missingInputs.map((m) => m.pointer)).toEqual([
      '/passiveActivity/mfsLivedApartAllYearInd',
      '/income/scheduleERentals/0/rentsReceivedCents',
      '/depreciation4562/assets',
      '/passiveActivity/priorYearUnallowedPassiveLossCents',
    ]);
    expect(mfsIncomplete.activeBlockedCodes).toEqual([]);
    expect(mfsIncomplete.resolvedForms).toContain('F4562');
    expect(mfsIncomplete.activeLintCodes).toEqual([
      'WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT',
      'WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED',
    ]);

    const royaltySingle = getTier2RentalsPalMissingInputs({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleERentals: [
          {
            rental_ref: 'roy_1',
            propertyType: 'ROYALTIES',
            rentsReceivedCents: 250_000,
          },
        ],
      },
    });
    expect(royaltySingle.isCompleteForCalculation).toBe(true);
    expect(royaltySingle.prunedBranches.map((b) => b.branchId)).toContain(
      'passive_activity_mfs_lived_apart'
    );
    expect(royaltySingle.prunedBranches.map((b) => b.branchId)).toContain(
      'sch_e_0_vacation_home_days'
    );
  });

  it('requires coverage start/end dates when rental insurance is unverified, half-specified, or invalid while preserving legacy inputs', () => {
    const unverified = getTier2RentalsPalMissingInputs({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleERentals: [
          {
            rental_ref: 'prop_a',
            rentsReceivedCents: 2_000_000,
            insuranceCents: 120_000,
            insuranceCoveragePeriodUnverifiedInd: true,
          },
        ],
      },
    });
    expect(unverified.isCompleteForCalculation).toBe(false);
    expect(unverified.activeLintCodes).toEqual(['WARN_SCH_E_INSURANCE_COVERAGE_PERIOD_UNVERIFIED']);
    expect(unverified.missingInputs.filter((m) => m.required).map((m) => m.pointer)).toEqual([
      '/income/scheduleERentals/0/insuranceCoverageStartDate',
      '/income/scheduleERentals/0/insuranceCoverageEndDate',
    ]);

    const halfSpecified = getTier2RentalsPalMissingInputs({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleERentals: [
          {
            rental_ref: 'prop_a',
            rentsReceivedCents: 2_000_000,
            insuranceCents: 120_000,
            insuranceCoverageStartDate: '2025-01-01',
          },
        ],
      },
    });
    expect(halfSpecified.isCompleteForCalculation).toBe(false);
    expect(halfSpecified.missingInputs.filter((m) => m.required).map((m) => m.pointer)).toEqual([
      '/income/scheduleERentals/0/insuranceCoverageEndDate',
    ]);

    const invalidDates = getTier2RentalsPalMissingInputs({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleERentals: [
          {
            rental_ref: 'prop_a',
            rentsReceivedCents: 2_000_000,
            insuranceCents: 120_000,
            insuranceCoverageStartDate: '2025-12-31',
            insuranceCoverageEndDate: '2025-01-01',
          },
        ],
      },
    });
    expect(invalidDates.isCompleteForCalculation).toBe(false);
    expect(invalidDates.activeLintCodes).toEqual(['ERR_SCH_E_INVALID_INSURANCE_COVERAGE_DATES']);
    expect(invalidDates.missingInputs.filter((m) => m.required).map((m) => m.pointer)).toEqual([
      '/income/scheduleERentals/0/insuranceCoverageStartDate',
      '/income/scheduleERentals/0/insuranceCoverageEndDate',
    ]);

    const verifiedDates = getTier2RentalsPalMissingInputs({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleERentals: [
          {
            rental_ref: 'prop_a',
            rentsReceivedCents: 2_000_000,
            insuranceCents: 120_000,
            insuranceCoverageStartDate: '2025-01-01',
            insuranceCoverageEndDate: '2025-12-31',
          },
        ],
      },
    });
    expect(verifiedDates.isCompleteForCalculation).toBe(true);
    expect(verifiedDates.activeLintCodes).toEqual([]);

    const legacy = getTier2RentalsPalMissingInputs({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        scheduleERentals: [
          {
            rental_ref: 'prop_a',
            rentsReceivedCents: 2_000_000,
            insuranceCents: 120_000,
          },
        ],
      },
    });
    expect(legacy.isCompleteForCalculation).toBe(true);
    expect(legacy.activeLintCodes).toEqual([]);
  });
});
