import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  OTHER_LINT_CODES,
  SUPPORTED_TAX_YEARS,
  TaxIRReturnInputSchema,
  bizRef,
  cents,
  employerRef,
  getRuleset,
  rentalRef,
  w2Ref,
  wholeDollars,
  type AuthorityManifest,
  type ComputedForm8582Tier2,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
} from '@taxir/core';
import {
  TIER2_RENTALS_PAL_LINT_CODES,
  checkPalLossSuspendedCarryforward,
  checkScheduleEInsuranceCoveragePeriod,
  checkScheduleEPersonalUseVacationHomeLimit,
  checkScheduleERealEstateProUnverified,
  evaluateTier2RentalsPalLint,
} from '../src/rules/tier2-rentals-pal.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

function makeReturn(
  overrides: Partial<TaxIRReturnInputRaw> = {},
  taxYear: TaxYear = 2026
): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      ...overrides.header,
    },
    income: {
      w2: [],
      interest1099: [],
      dividends1099: [],
      ...overrides.income,
    },
    ...overrides,
  });
}

describe('@taxir/lint Tier 2 Schedule E & Form 8582 PAL rules', () => {
  it('registers all 5 Tier 2 rentals/PAL codes in OTHER_LINT_CODES', () => {
    expect(TIER2_RENTALS_PAL_LINT_CODES).toHaveLength(5);
    for (const code of TIER2_RENTALS_PAL_LINT_CODES) {
      expect(OTHER_LINT_CODES).toContain(code);
    }
  });

  it('emits INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD when Form 8582 suspends loss (standalone and precomputed)', () => {
    const highMagiLoss = makeReturn({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(16_000_000), // $160,000 > $150k phaseout end
          },
        ],
        scheduleERentals: [
          {
            rental_ref: rentalRef('prop_pal'),
            rentsReceivedCents: cents(1_200_000),
            mortgageInterestPaidBanksCents: cents(2_200_000), // -$10,000 loss
          },
        ],
      },
    });

    const standalone = evaluateTier2RentalsPalLint(highMagiLoss);
    expect(standalone.map((f) => f.code)).toEqual(['INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD']);
    expect(standalone[0]?.severity).toBe('INFO');
    expect(standalone[0]?.pointers).toEqual(['/income/scheduleERentals/0']);

    // Low MAGI fully absorbed by $25k allowance -> NO suspended carryforward finding
    const lowMagiAllowed = makeReturn({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(7_500_000), // $75,000 <= $100k
          },
        ],
        scheduleERentals: [
          {
            rental_ref: rentalRef('prop_ok'),
            rentsReceivedCents: cents(1_200_000),
            mortgageInterestPaidBanksCents: cents(2_200_000), // -$10,000 loss <= $25k allowance
          },
        ],
      },
    });
    expect(evaluateTier2RentalsPalLint(lowMagiAllowed)).toEqual([]);

    // Precomputed Form 8582 context overrides standalone estimator cleanly
    const precomputed8582: ComputedForm8582Tier2 = {
      isAttached: true,
      totalRentalNetBeforePalDollars: wholeDollars(-30_000),
      priorYearUnallowedPassiveLossAppliedDollars: wholeDollars(0),
      modifiedAgiForPalDollars: wholeDollars(75_000),
      specialAllowanceMaxDollars: wholeDollars(25_000),
      specialAllowanceAllowedDollars: wholeDollars(25_000),
      allowablePassiveLossDollars: wholeDollars(25_000),
      suspendedPassiveLossCarryforwardOutDollars: wholeDollars(5_000),
      netScheduleEToSchedule1Line5Dollars: wholeDollars(-25_000),
    };
    const withContext = checkPalLossSuspendedCarryforward(
      lowMagiAllowed,
      getRuleset(2026),
      precomputed8582
    );
    expect(withContext?.code).toBe('INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD');
    expect(withContext?.message).toContain('$5,000');
  });

  it('emits WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT strictly when personalUseDays > max(14, trunc(10% * fairRentalDays))', () => {
    const atBoundary = makeReturn({
      income: {
        scheduleERentals: [
          {
            rental_ref: rentalRef('vac_ok'),
            propertyType: 'VACATION_SHORT_TERM',
            fairRentalDays: 200,
            personalUseDays: 20, // === max(14, 20) -> NOT triggered
            rentsReceivedCents: cents(2_000_000),
            repairsCents: cents(2_500_000),
          },
        ],
      },
    });
    expect(checkScheduleEPersonalUseVacationHomeLimit(atBoundary, getRuleset(2026))).toEqual([]);

    const overBoundary = makeReturn({
      income: {
        scheduleERentals: [
          {
            rental_ref: rentalRef('vac_limit'),
            propertyType: 'VACATION_SHORT_TERM',
            fairRentalDays: 200,
            personalUseDays: 21, // > 20 -> triggered
            rentsReceivedCents: cents(2_000_000),
            repairsCents: cents(2_500_000),
          },
          {
            rental_ref: rentalRef('vac_10d'),
            propertyType: 'VACATION_SHORT_TERM',
            fairRentalDays: 10,
            personalUseDays: 15, // > 14 -> § 280A(g) triggered
            rentsReceivedCents: cents(500_000),
          },
        ],
      },
    });
    const findings = evaluateTier2RentalsPalLint(overBoundary);
    expect(findings.map((f) => f.code)).toEqual([
      'WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT',
      'WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT',
    ]);
    expect(findings[0]?.severity).toBe('WARNING');
    expect(findings[0]?.pointers).toEqual([
      '/income/scheduleERentals/0/personalUseDays',
      '/income/scheduleERentals/0/fairRentalDays',
    ]);
    expect(findings[1]?.message).toContain('280A(g)');
  });

  it('emits WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED when realEstateProfessionalInd is true and validates manifests across TY 2025 & TY 2026', () => {
    for (const year of SUPPORTED_TAX_YEARS) {
      const ruleset = getRuleset(year);
      const manifest = loadManifest(year);

      const reProInput = makeReturn(
        {
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(22_000_000),
              },
            ],
            scheduleERentals: [
              {
                rental_ref: rentalRef('prop_repro'),
                realEstateProfessionalInd: true,
                rentsReceivedCents: cents(2_000_000),
                repairsCents: cents(4_500_000), // -$25k non-passive loss -> no PAL suspension
              },
              {
                rental_ref: rentalRef('prop_normal'),
                realEstateProfessionalInd: false,
                rentsReceivedCents: cents(1_500_000),
                repairsCents: cents(2_000_000), // -$5k passive loss suspended at $220k MAGI
              },
            ],
          },
        },
        year
      );

      const findings = evaluateTier2RentalsPalLint(reProInput, ruleset);
      expect(findings.map((f) => f.code)).toEqual([
        'INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD',
        'WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED',
      ]);

      const reProFindings = checkScheduleERealEstateProUnverified(reProInput, ruleset);
      expect(reProFindings).toHaveLength(1);
      expect(reProFindings[0]?.severity).toBe('WARNING');
      expect(reProFindings[0]?.pointers).toEqual([
        '/income/scheduleERentals/0/realEstateProfessionalInd',
      ]);

      for (const finding of findings) {
        expect(finding.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[finding.authorityRef.sourceId]).toBeDefined();
      }
    }
  });

  it('detects INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD standalone with Form 8606 conversion MAGI and TY 2025 vs TY 2026 half-SE-tax rule (F4)', () => {
    const r25 = getRuleset(2025);
    const r26 = getRuleset(2026);

    // 1. $90k W-2 + $30k Form 8606 taxable conversion -> MAGI $120k -> $10k of $25k rental loss suspended
    const f8606Rental = makeReturn(
      {
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(9_000_000),
            },
          ],
          scheduleERentals: [
            {
              rental_ref: rentalRef('rent_1'),
              activeParticipationInd: true,
              rentsReceivedCents: cents(1_000_000),
              repairsCents: cents(3_500_000),
            },
          ],
        },
        form8606: [
          {
            owner: 'TAXPAYER',
            totalRothConversionsCents: cents(3_000_000),
          },
        ],
      },
      2025
    );
    const f8606Finding = checkPalLossSuspendedCarryforward(f8606Rental, r25);
    expect(f8606Finding?.code).toBe('INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD');
    expect(f8606Finding?.message).toContain('$10,000');

    // 2. $105k Schedule C profit (half-SE = $7,418) + -$25k active rental loss:
    // TY 2025 MAGI = $105,000 (half-SE excluded) -> $2,500 suspended;
    // TY 2026 MAGI = $97,582 (half-SE deducted) <= $100,000 -> $0 suspended!
    const seRentalIncome = {
      scheduleC: [
        {
          biz_ref: bizRef('biz_1'),
          principalBusinessActivityCd: '541511',
          grossReceiptsCents: cents(10_500_000),
        },
      ],
      scheduleERentals: [
        {
          rental_ref: rentalRef('rent_se'),
          activeParticipationInd: true,
          rentsReceivedCents: cents(1_000_000),
          repairsCents: cents(3_500_000),
        },
      ],
    };
    const se2025Finding = checkPalLossSuspendedCarryforward(
      makeReturn({ income: seRentalIncome }, 2025),
      r25
    );
    const se2026Finding = checkPalLossSuspendedCarryforward(
      makeReturn({ income: seRentalIncome }, 2026),
      r26
    );
    expect(se2025Finding?.code).toBe('INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD');
    expect(se2025Finding?.message).toContain('$2,500');
    expect(se2026Finding).toBeNull();
  });

  it('validates rental insurance coverage periods via checkScheduleEInsuranceCoveragePeriod', () => {
    const r25 = getRuleset(2025);
    const unverified = makeReturn(
      {
        income: {
          scheduleERentals: [
            {
              rental_ref: rentalRef('prop_unv'),
              rentsReceivedCents: cents(2_000_000),
              insuranceCents: cents(120_000),
              insuranceCoveragePeriodUnverifiedInd: true,
            },
          ],
        },
      },
      2025
    );
    const unverifiedFindings = checkScheduleEInsuranceCoveragePeriod(unverified, r25);
    expect(unverifiedFindings).toHaveLength(1);
    expect(unverifiedFindings[0]?.code).toBe('WARN_SCH_E_INSURANCE_COVERAGE_PERIOD_UNVERIFIED');
    expect(unverifiedFindings[0]?.severity).toBe('WARNING');
    expect(unverifiedFindings[0]?.pointers).toEqual([
      '/income/scheduleERentals/0/insuranceCents',
      '/income/scheduleERentals/0/insuranceCoverageStartDate',
      '/income/scheduleERentals/0/insuranceCoverageEndDate',
    ]);

    const halfSpecified = makeReturn(
      {
        income: {
          scheduleERentals: [
            {
              rental_ref: rentalRef('prop_half'),
              rentsReceivedCents: cents(2_000_000),
              insuranceCents: cents(120_000),
              insuranceCoverageStartDate: '2025-01-01',
            },
          ],
        },
      },
      2025
    );
    const halfFindings = checkScheduleEInsuranceCoveragePeriod(halfSpecified, r25);
    expect(halfFindings.map((f) => f.code)).toEqual([
      'WARN_SCH_E_INSURANCE_COVERAGE_PERIOD_UNVERIFIED',
    ]);
    expect(halfFindings[0]?.pointers).toEqual([
      '/income/scheduleERentals/0/insuranceCents',
      '/income/scheduleERentals/0/insuranceCoverageEndDate',
    ]);

    const reversed = makeReturn(
      {
        income: {
          scheduleERentals: [
            {
              rental_ref: rentalRef('prop_rev'),
              rentsReceivedCents: cents(2_000_000),
              insuranceCents: cents(120_000),
              insuranceCoverageStartDate: '2025-12-31',
              insuranceCoverageEndDate: '2025-01-01',
            },
          ],
        },
      },
      2025
    );
    expect(checkScheduleEInsuranceCoveragePeriod(reversed, r25).map((f) => f.code)).toEqual([
      'ERR_SCH_E_INVALID_INSURANCE_COVERAGE_DATES',
    ]);

    const badCalendar = makeReturn(
      {
        income: {
          scheduleERentals: [
            {
              rental_ref: rentalRef('prop_feb30'),
              rentsReceivedCents: cents(2_000_000),
              insuranceCents: cents(120_000),
              insuranceCoverageStartDate: '2025-02-30',
              insuranceCoverageEndDate: '2025-12-31',
            },
          ],
        },
      },
      2025
    );
    const badCalFindings = checkScheduleEInsuranceCoveragePeriod(badCalendar, r25);
    expect(badCalFindings.map((f) => f.code)).toEqual([
      'ERR_SCH_E_INVALID_INSURANCE_COVERAGE_DATES',
    ]);
    expect(badCalFindings[0]?.severity).toBe('ERROR');

    const multiYearValid = makeReturn(
      {
        income: {
          scheduleERentals: [
            {
              rental_ref: rentalRef('prop_multi'),
              rentsReceivedCents: cents(2_000_000),
              insuranceCents: cents(240_000),
              insuranceCoverageStartDate: '2025-07-01',
              insuranceCoverageEndDate: '2026-06-30',
            },
          ],
        },
      },
      2025
    );
    expect(checkScheduleEInsuranceCoveragePeriod(multiYearValid, r25)).toEqual([]);

    const singleYearValid = makeReturn(
      {
        income: {
          scheduleERentals: [
            {
              rental_ref: rentalRef('prop_one'),
              rentsReceivedCents: cents(2_000_000),
              insuranceCents: cents(120_000),
              insuranceCoverageStartDate: '2025-01-01',
              insuranceCoverageEndDate: '2025-12-31',
            },
          ],
        },
      },
      2025
    );
    expect(checkScheduleEInsuranceCoveragePeriod(singleYearValid, r25)).toEqual([]);

    const legacy = makeReturn(
      {
        income: {
          scheduleERentals: [
            {
              rental_ref: rentalRef('prop_leg'),
              rentsReceivedCents: cents(2_000_000),
              insuranceCents: cents(120_000),
            },
          ],
        },
      },
      2025
    );
    expect(evaluateTier2RentalsPalLint(legacy, r25)).toEqual([]);

    for (const year of SUPPORTED_TAX_YEARS) {
      const manifest = loadManifest(year);
      const r = getRuleset(year);
      const sample = makeReturn(
        {
          income: {
            scheduleERentals: [
              {
                rental_ref: rentalRef('prop_auth'),
                rentsReceivedCents: cents(2_000_000),
                insuranceCents: cents(120_000),
                insuranceCoveragePeriodUnverifiedInd: true,
              },
            ],
          },
        },
        year
      );
      const [finding] = checkScheduleEInsuranceCoveragePeriod(sample, r);
      expect(finding?.authorityRef.effectiveTaxYear).toBe(year);
      expect(manifest.sources[finding!.authorityRef.sourceId]).toBeDefined();
    }
  });
});
