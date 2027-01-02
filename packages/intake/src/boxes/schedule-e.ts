import { TAX_YEAR, getRuleset, type TaxYear } from '@taxir/core';
import { makeFormLineAuthority } from '../authorities.js';
import type {
  BoxCatalogEntry,
  BoxGuardrailTrigger,
  BoxUnitSemantic,
} from '../types.js';

/** Extended document types for Schedule E Part I & Form 8582 source records. */
export type ScheduleEBoxDocType = '1098' | 'PAYMENT_RECORD';

/** Extended unit semantics covering `RentalPropertyType` and day counts. */
export type ScheduleEBoxUnitSemantic = BoxUnitSemantic | 'RentalPropertyType' | 'Days';

/**
 * Authoritative box catalog entry mapping all 28 fields of `ScheduleERentalPropertySchema`
 * and both fields of `PassiveActivityOptionsSchema` to RFC 6901 pointers, units, guardrails,
 * and `AuthorityRef` provenance.
 */
export interface ScheduleEBoxCatalogEntry
  extends Omit<BoxCatalogEntry, 'docType' | 'unit' | 'guardrails'> {
  readonly docType: ScheduleEBoxDocType;
  readonly unit: ScheduleEBoxUnitSemantic;
  readonly guardrails: readonly BoxGuardrailTrigger[];
}

/**
 * Returns the authoritative Schedule E Part I & Form 8582 box catalog covering
 * 100% (`28/28`) of `ScheduleERentalPropertySchema` fields plus `100%` (`2/2`)
 * of `PassiveActivityOptionsSchema` fields for `taxYear`.
 */
export function getScheduleEBoxCatalog(
  taxYear: TaxYear = TAX_YEAR
): readonly ScheduleEBoxCatalogEntry[] {
  const ruleset = getRuleset(taxYear);
  const passiveRules = ruleset.passiveRental;
  const schEAuth = (line: string, citation: string) =>
    makeFormLineAuthority(taxYear, citation, line, 'form1040');

  const vacationHomeGuardrail: BoxGuardrailTrigger = {
    lintCode: 'WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT',
    severity: 'WARNING',
    condition:
      'personalUseDays > max(14, trunc(fairRentalDays * 10%)) triggers IRC § 280A(c)(5) gross-receipt deduction cap or § 280A(g) < 15 day exclusion',
  };

  const palSuspendedGuardrail: BoxGuardrailTrigger = {
    lintCode: 'INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD',
    severity: 'INFO',
    condition: 'Unallowed passive activity loss under Form 8582 carries forward under IRC § 469(b)',
  };

  const reProGuardrail: BoxGuardrailTrigger = {
    lintCode: 'WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED',
    severity: 'WARNING',
    condition:
      'realEstateProfessionalInd === true requires IRC § 469(c)(7) >750h & >50% personal services substantiation',
  };

  const insuranceCoverageGuardrail: BoxGuardrailTrigger = {
    lintCode: 'WARN_SCH_E_INSURANCE_COVERAGE_PERIOD_UNVERIFIED',
    severity: 'WARNING',
    condition:
      'insuranceCents > 0 with unverified or incomplete policy coverage dates requires policy start/end dates under IRS Pub. 527 p. 5 and Treas. Reg. § 1.263(a)-4',
  };

  return [
    {
      id: 'sche_rental_ref',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Property Ref',
      label: 'Opaque rental property identifier (replaces property street address)',
      pointerPattern: '/income/scheduleERentals/{i}/rental_ref',
      unit: 'OpaqueRef',
      required: true,
      targetForms: ['SCH_E', 'F8582'],
      targetFormLines: ['Schedule E Part I Line 1a (Cols A–C)'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Line 1a', 'Schedule E Part I Instructions; TaxIR Zero-Identity Property Ref'),
    },
    {
      id: 'sche_owner',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Owner Role',
      label: 'Rental property owner role (TAXPAYER or SPOUSE)',
      pointerPattern: '/income/scheduleERentals/{i}/owner',
      unit: 'OwnerRole',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Part I', 'Form 1040 Schedule E Instructions'),
    },
    {
      id: 'sche_property_type',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 1b',
      label: 'Schedule E property type classification (SINGLE_FAMILY, MULTI_FAMILY, VACATION_SHORT_TERM, COMMERCIAL, LAND, ROYALTIES, SELF_RENTAL, OTHER)',
      pointerPattern: '/income/scheduleERentals/{i}/propertyType',
      unit: 'RentalPropertyType',
      required: false,
      targetForms: ['SCH_E', 'F8582'],
      targetFormLines: ['Schedule E Part I Line 1b'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Line 1b', 'Schedule E Part I Line 1b Instructions'),
    },
    {
      id: 'sche_fair_rental_days',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 2 (Fair Rental Days)',
      label: 'Number of fair rental days during the tax year (0–366)',
      pointerPattern: '/income/scheduleERentals/{i}/fairRentalDays',
      unit: 'Days',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 2'],
      guardrails: [vacationHomeGuardrail],
      authorityRef: schEAuth('Schedule E Line 2', 'IRC § 280A(d)(1), § 280A(g); Schedule E Line 2'),
    },
    {
      id: 'sche_personal_use_days',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 2 (Personal Use Days)',
      label: 'Number of personal-use days during the tax year (0–366)',
      pointerPattern: '/income/scheduleERentals/{i}/personalUseDays',
      unit: 'Days',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 2'],
      guardrails: [vacationHomeGuardrail],
      authorityRef: schEAuth('Schedule E Line 2', 'IRC § 280A(c)(5), § 280A(d)(1); Schedule E Line 2'),
    },
    {
      id: 'sche_active_participation_ind',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Form 8582 Part II (Active Participation)',
      label: 'Indicates active participation in rental real estate activity (IRC § 469(i))',
      pointerPattern: '/income/scheduleERentals/{i}/activeParticipationInd',
      unit: 'boolean',
      required: false,
      targetForms: ['F8582', 'SCH_E'],
      targetFormLines: ['Form 8582 Part I Line 1 / Part II'],
      guardrails: [palSuspendedGuardrail],
      authorityRef: passiveRules.specialAllowanceByStatus.SINGLE.authority,
    },
    {
      id: 'sche_real_estate_professional_ind',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 43 / IRC § 469(c)(7)',
      label: 'Qualifying Real Estate Professional + material participation election (non-passive)',
      pointerPattern: '/income/scheduleERentals/{i}/realEstateProfessionalInd',
      unit: 'boolean',
      required: false,
      targetForms: ['SCH_E', 'F8582'],
      targetFormLines: ['Schedule E Part I / Form 8582'],
      guardrails: [reProGuardrail],
      authorityRef: schEAuth(
        'Schedule E Part I / Form 8582',
        'IRC § 469(c)(7); Treas. Reg. § 1.469-9'
      ),
    },
    {
      id: 'sche_rents_received',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 3 / Line 4',
      label: 'Rents or royalties received in integer cents',
      pointerPattern: '/income/scheduleERentals/{i}/rentsReceivedCents',
      unit: 'Cents',
      required: true,
      targetForms: ['SCH_E', 'F8582', 'SCH_1'],
      targetFormLines: ['Schedule E Part I Line 3', 'Schedule E Part I Line 4'],
      guardrails: [vacationHomeGuardrail],
      authorityRef: schEAuth('Schedule E Line 3', 'IRC § 61(a)(5); Schedule E Part I Lines 3–4'),
    },
    {
      id: 'sche_advertising',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 5',
      label: 'Advertising expenses',
      pointerPattern: '/income/scheduleERentals/{i}/advertisingCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 5', 'Schedule E Part I Line 20'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Line 5', 'IRC § 212; Schedule E Part I Line 5'),
    },
    {
      id: 'sche_auto_and_travel',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 6',
      label: 'Auto and travel expenses',
      pointerPattern: '/income/scheduleERentals/{i}/autoAndTravelCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 6', 'Schedule E Part I Line 20'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Line 6', 'IRC § 212; Schedule E Part I Line 6'),
    },
    {
      id: 'sche_cleaning_and_maintenance',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 7',
      label: 'Cleaning and maintenance expenses',
      pointerPattern: '/income/scheduleERentals/{i}/cleaningAndMaintenanceCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 7', 'Schedule E Part I Line 20'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Line 7', 'IRC § 212; Schedule E Part I Line 7'),
    },
    {
      id: 'sche_commissions',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 8',
      label: 'Leasing commissions paid',
      pointerPattern: '/income/scheduleERentals/{i}/commissionsCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 8', 'Schedule E Part I Line 20'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Line 8', 'IRC § 212; Schedule E Part I Line 8'),
    },
    {
      id: 'sche_insurance',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 9',
      label: 'Rental property insurance premiums',
      pointerPattern: '/income/scheduleERentals/{i}/insuranceCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 9', 'Schedule E Part I Line 20'],
      guardrails: [insuranceCoverageGuardrail],
      authorityRef: schEAuth('Schedule E Line 9', 'IRC § 212; Schedule E Part I Line 9'),
    },
    {
      id: 'sche_insurance_coverage_start_date',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 9 (Insurance Policy Coverage Start Date)',
      label: 'Start date (YYYY-MM-DD) of the rental insurance policy coverage period',
      pointerPattern: '/income/scheduleERentals/{i}/insuranceCoverageStartDate',
      unit: 'IsoDate',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 9', 'Schedule E Part I Line 20'],
      guardrails: [insuranceCoverageGuardrail],
      authorityRef: schEAuth(
        'Schedule E Line 9',
        'IRS Pub. 527 p. 5; Treas. Reg. § 1.263(a)-4; Schedule E Part I Line 9'
      ),
    },
    {
      id: 'sche_insurance_coverage_end_date',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 9 (Insurance Policy Coverage End Date)',
      label: 'End date (YYYY-MM-DD) of the rental insurance policy coverage period',
      pointerPattern: '/income/scheduleERentals/{i}/insuranceCoverageEndDate',
      unit: 'IsoDate',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 9', 'Schedule E Part I Line 20'],
      guardrails: [insuranceCoverageGuardrail],
      authorityRef: schEAuth(
        'Schedule E Line 9',
        'IRS Pub. 527 p. 5; Treas. Reg. § 1.263(a)-4; Schedule E Part I Line 9'
      ),
    },
    {
      id: 'sche_insurance_coverage_period_unverified_ind',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 9 (Insurance Coverage Period Unverified)',
      label: 'Indicates reported rental insurance payment lacks verified policy coverage dates',
      pointerPattern: '/income/scheduleERentals/{i}/insuranceCoveragePeriodUnverifiedInd',
      unit: 'boolean',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 9', 'Schedule E Part I Line 20'],
      guardrails: [insuranceCoverageGuardrail],
      authorityRef: schEAuth(
        'Schedule E Line 9',
        'IRS Pub. 527 p. 5; Treas. Reg. § 1.263(a)-4; Schedule E Part I Line 9'
      ),
    },
    {
      id: 'sche_legal_and_professional',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 10',
      label: 'Legal and other professional fees',
      pointerPattern: '/income/scheduleERentals/{i}/legalAndProfessionalCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 10', 'Schedule E Part I Line 20'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Line 10', 'IRC § 212; Schedule E Part I Line 10'),
    },
    {
      id: 'sche_management_fees',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 11',
      label: 'Property management fees',
      pointerPattern: '/income/scheduleERentals/{i}/managementFeesCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 11', 'Schedule E Part I Line 20'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Line 11', 'IRC § 212; Schedule E Part I Line 11'),
    },
    {
      id: 'sche_mortgage_interest_banks',
      docType: '1098',
      boxRef: '1098 Box 1 / Schedule E Line 12',
      label: 'Mortgage interest paid to banks, etc. (Form 1098)',
      pointerPattern: '/income/scheduleERentals/{i}/mortgageInterestPaidBanksCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 12', 'Schedule E Part I Line 20'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Line 12', 'IRC § 163, § 212; Form 1098 Box 1; Schedule E Line 12'),
    },
    {
      id: 'sche_other_interest',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 13',
      label: 'Other interest expense',
      pointerPattern: '/income/scheduleERentals/{i}/otherInterestCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 13', 'Schedule E Part I Line 20'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Line 13', 'IRC § 163, § 212; Schedule E Part I Line 13'),
    },
    {
      id: 'sche_repairs',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 14',
      label: 'Repairs and incidental maintenance expenses',
      pointerPattern: '/income/scheduleERentals/{i}/repairsCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 14', 'Schedule E Part I Line 20'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Line 14', 'IRC § 212; Treas. Reg. § 1.162-4; Schedule E Line 14'),
    },
    {
      id: 'sche_supplies',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 15',
      label: 'Supplies expenses',
      pointerPattern: '/income/scheduleERentals/{i}/suppliesCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 15', 'Schedule E Part I Line 20'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Line 15', 'IRC § 212; Schedule E Part I Line 15'),
    },
    {
      id: 'sche_taxes',
      docType: '1098',
      boxRef: '1098 Box 10 / Schedule E Line 16',
      label: 'Real estate and property taxes paid on rental property',
      pointerPattern: '/income/scheduleERentals/{i}/taxesCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 16', 'Schedule E Part I Line 20'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Line 16', 'IRC § 164, § 212; Schedule E Part I Line 16'),
    },
    {
      id: 'sche_utilities',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 17',
      label: 'Utilities paid by landlord',
      pointerPattern: '/income/scheduleERentals/{i}/utilitiesCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 17', 'Schedule E Part I Line 20'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Line 17', 'IRC § 212; Schedule E Part I Line 17'),
    },
    {
      id: 'sche_prior_year_continuing_depreciation',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 18',
      label: 'Prior-year continuing straight-line MACRS depreciation (no new Form 4562 required)',
      pointerPattern: '/income/scheduleERentals/{i}/priorYearContinuingDepreciationCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 18', 'Schedule E Part I Line 20'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Line 18', 'IRC § 167, § 168; Schedule E Part I Line 18'),
    },
    {
      id: 'sche_new_current_year_depreciable_asset_ind',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Form 4562 Trigger',
      label: 'Indicates new property placed in service during tax year requiring Form 4562',
      pointerPattern: '/income/scheduleERentals/{i}/newCurrentYearDepreciableAssetInd',
      unit: 'boolean',
      required: false,
      targetForms: ['SCH_E', 'F4562'],
      targetFormLines: ['Schedule E Part I Line 18 / Form 4562'],
      guardrails: [],
      authorityRef: ruleset.capabilityManifest.forms.F4562.authority,
    },
    {
      id: 'sche_other_expenses',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule E Line 19',
      label: 'Other rental expenses (HOA fees, pest control, etc.)',
      pointerPattern: '/income/scheduleERentals/{i}/otherExpensesCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_E'],
      targetFormLines: ['Schedule E Part I Line 19', 'Schedule E Part I Line 20'],
      guardrails: [],
      authorityRef: schEAuth('Schedule E Line 19', 'IRC § 212; Schedule E Part I Line 19'),
    },
    {
      id: 'sche_prior_year_unallowed_loss',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Form 8582 Line 1c / Sch E Line 22',
      label: 'Prior-year unallowed passive loss carryforward attributable to this property',
      pointerPattern: '/income/scheduleERentals/{i}/priorYearUnallowedLossCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F8582', 'SCH_E'],
      targetFormLines: ['Form 8582 Line 1c / Line 3c', 'Schedule E Line 22'],
      guardrails: [palSuspendedGuardrail],
      authorityRef: passiveRules.specialAllowanceByStatus.SINGLE.authority,
    },
    {
      id: 'pal_mfs_lived_apart_all_year_ind',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Form 8582 Part II (MFS Lived Apart)',
      label: 'Indicates MFS spouses lived apart at all times during the tax year (IRC § 469(i)(5)(A))',
      pointerPattern: '/passiveActivity/mfsLivedApartAllYearInd',
      unit: 'boolean',
      required: false,
      targetForms: ['F8582'],
      targetFormLines: ['Form 8582 Part II Lines 6–9'],
      guardrails: [palSuspendedGuardrail],
      authorityRef: passiveRules.specialAllowanceByStatus.MFS.authority,
    },
    {
      id: 'pal_prior_year_unallowed_passive_loss',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Form 8582 Line 1c / Line 3c',
      label: 'Return-level prior-year unallowed passive activity loss carryforward',
      pointerPattern: '/passiveActivity/priorYearUnallowedPassiveLossCents',
      unit: 'Cents',
      required: false,
      targetForms: ['F8582', 'SCH_E'],
      targetFormLines: ['Form 8582 Line 1c / Line 3c'],
      guardrails: [palSuspendedGuardrail],
      authorityRef: passiveRules.specialAllowanceByStatus.SINGLE.authority,
    },
  ];
}

/** Default TY 2026 Schedule E Part I & Form 8582 box catalog. */
export const SCHEDULE_E_BOX_CATALOG: readonly ScheduleEBoxCatalogEntry[] =
  getScheduleEBoxCatalog(TAX_YEAR);

/** Looks up a Schedule E / Form 8582 box entry by exact RFC 6901 pointer pattern. */
export function getScheduleEBoxByPointer(
  pointerPattern: string,
  taxYear: TaxYear = TAX_YEAR
): ScheduleEBoxCatalogEntry | undefined {
  return getScheduleEBoxCatalog(taxYear).find((entry) => entry.pointerPattern === pointerPattern);
}
