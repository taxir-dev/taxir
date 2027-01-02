import {
  FILING_STATUSES,
  RENTAL_PROPERTY_TYPES,
  TAX_YEAR,
  cents,
  evaluateRentalInsuranceCoverage,
  getRuleset,
  isOpaqueRef,
  type AuthorityRef,
  type FilingStatus,
  type FormId,
  type HardStopLintCode,
  type LintCode,
  type TaxYear,
} from '@taxir/core';
import {
  dedupeAuthorityRefs,
  getFormAuthority,
  makeFormLineAuthority,
} from '../authorities.js';
import type {
  BlockedFormNotice,
  DeclarativeFormTrigger,
  FormRequirement,
  IntakeSignals,
  IntakeWarning,
  MissingInputItem,
  PrunedBranchNote,
  RuleFactCard,
  RuleFactQuery,
  SourceDocumentRequirement,
  SourceDocumentType,
} from '../types.js';

/** Wave 3 Session 3A rule-fact topics for Schedule E Part I & Form 8582 PAL. */
export const TIER2_RENTALS_PAL_RULE_FACT_TOPICS = [
  'rental_real_estate',
  'passive_activity',
  'real_estate_professional',
  'vacation_home_personal_use',
] as const;

export type Tier2RentalsPalRuleFactTopic = (typeof TIER2_RENTALS_PAL_RULE_FACT_TOPICS)[number];

/** Rule-fact card tailored to Tier 2 Schedule E & Form 8582 topics. */
export interface Tier2RentalsPalRuleFactCard extends Omit<RuleFactCard, 'topic'> {
  readonly topic: Tier2RentalsPalRuleFactTopic;
}

/** Query filter accepted by `getTier2RentalsPalRuleFacts`. */
export interface Tier2RentalsPalRuleFactQuery extends Omit<RuleFactQuery, 'topic'> {
  readonly topic?: Tier2RentalsPalRuleFactTopic;
}

/** Extended intake signals for Schedule E Part I & Form 8582 discovery. */
export interface Tier2RentalsPalSignals extends IntakeSignals {
  readonly rentalPropertyCount?: number;
  readonly hasPassiveRentalLosses?: boolean;
  readonly hasPriorYearPassiveLossCarryforward?: boolean;
  readonly hasActiveParticipationInRental?: boolean;
  readonly claimsRealEstateProfessional?: boolean;
  readonly hasVacationHomePersonalUse?: boolean;
  readonly mfsLivedApartAllYear?: boolean;
  readonly hasNewDepreciableRentalAsset?: boolean;
  readonly approximateMagiUsd?: number;
}

/** Tier 2 rentals & PAL intake discovery assessment. */
export interface Tier2RentalsPalIntakeAssessment {
  readonly taxYear: TaxYear;
  readonly requiredForms: readonly FormRequirement[];
  readonly optionalForms: readonly FormRequirement[];
  readonly blockedForms: readonly BlockedFormNotice[];
  readonly warnings: readonly IntakeWarning[];
  readonly requiredDocuments: readonly SourceDocumentRequirement[];
  readonly requiresOverflowStatementPdf: boolean;
  readonly activeTopics: readonly Tier2RentalsPalRuleFactTopic[];
  readonly authorityRefs: readonly AuthorityRef[];
}

/** Branch-pruned completeness plan for `income.scheduleERentals` & `passiveActivity`. */
export interface Tier2RentalsPalMissingInputPlan {
  readonly taxYear: TaxYear;
  readonly isCompleteForCalculation: boolean;
  readonly activeBlockedCodes: readonly HardStopLintCode[];
  readonly activeLintCodes: readonly LintCode[];
  readonly missingInputs: readonly MissingInputItem[];
  readonly resolvedForms: readonly FormId[];
  readonly prunedBranches: readonly PrunedBranchNote[];
}

function asRecord(val: unknown): Record<string, unknown> | undefined {
  if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  return undefined;
}

function asArray(val: unknown): unknown[] {
  return Array.isArray(val) ? val : [];
}

function isNonNegativeInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isSafeInteger(val) && val >= 0;
}

function isFilingStatus(val: unknown): val is FilingStatus {
  return typeof val === 'string' && (FILING_STATUSES as readonly string[]).includes(val);
}

function isDwellingType(propertyType: unknown): boolean {
  return (
    propertyType === undefined ||
    (typeof propertyType === 'string' &&
      propertyType !== 'COMMERCIAL' &&
      propertyType !== 'LAND' &&
      propertyType !== 'ROYALTIES')
  );
}

/**
 * Builds declarative form triggers for Tier 2 Schedule E Part I & Form 8582 PAL
 * across `rental_real_estate`, `passive_activity`, `real_estate_professional`, and
 * `vacation_home_personal_use`.
 */
export function buildTier2RentalsPalFormTriggers(
  taxYear: TaxYear = TAX_YEAR
): readonly DeclarativeFormTrigger[] {
  const ruleset = getRuleset(taxYear);
  const directLimit = ruleset.passiveRental.scheduleEDirectPropertyLimit.value;
  const singleAllowance = ruleset.passiveRental.specialAllowanceByStatus.SINGLE.value;
  const singleStart = ruleset.passiveRental.magiPhaseoutStartByStatus.SINGLE.value;

  return [
    {
      triggerId: 'tier2_sch_e_rental_real_estate',
      formId: 'SCH_E',
      disposition: 'REQUIRED',
      signalPredicates: ['hasRentalRealEstate === true', 'rentalPropertyCount > 0'],
      reason: `Schedule E Part I reports rental real estate and royalty income/expenses (up to ${directLimit} direct columns A–C).`,
      authorityRef: ruleset.passiveRental.scheduleEDirectPropertyLimit.authority,
    },
    {
      triggerId: 'tier2_sch_1_line5_rental_flow',
      formId: 'SCH_1',
      disposition: 'REQUIRED',
      signalPredicates: ['hasRentalRealEstate === true'],
      reason:
        'Schedule 1 Line 5 carries net Schedule E rental real estate and royalty income/loss (after Form 8582 PAL) to Form 1040 Line 8.',
      authorityRef: getFormAuthority(taxYear, 'SCH_1'),
    },
    {
      triggerId: 'tier2_sch_e_overflow_statement',
      formId: 'SCH_E',
      disposition: 'OPTIONAL',
      signalPredicates: [`rentalPropertyCount > ${directLimit}`],
      reason: `When Schedule E rental properties exceed ${directLimit}, attach ScheduleEOverflowStatement.pdf for properties #4+ and combined totals.`,
      authorityRef: ruleset.passiveRental.scheduleEDirectPropertyLimit.authority,
    },
    {
      triggerId: 'tier2_f8582_passive_activity_loss',
      formId: 'F8582',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasPassiveRentalLosses === true',
        'hasPriorYearPassiveLossCarryforward === true',
      ],
      reason: `Form 8582 computes passive activity loss limits and the $${singleAllowance.toLocaleString('en-US')} active-participation allowance (50% phaseout above $${singleStart.toLocaleString('en-US')} MAGI; $12,500 / $50k–$75k MFS lived apart; $0 MFS lived together).`,
      authorityRef: ruleset.passiveRental.specialAllowanceByStatus.SINGLE.authority,
    },
    {
      triggerId: 'tier2_pal_suspended_carryforward_info',
      formId: 'F8582',
      disposition: 'WARNING',
      lintCode: 'INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD',
      signalPredicates: [
        'hasPassiveRentalLosses === true && (approximateMagiUsd >= 150000 || !hasActiveParticipationInRental || (filingStatus === "MFS" && !mfsLivedApartAllYear))',
      ],
      reason:
        'Unallowed passive rental losses suspended by Form 8582 carry forward to offset future passive income under IRC § 469(b).',
      authorityRef: ruleset.passiveRental.specialAllowanceByStatus.SINGLE.authority,
    },
    {
      triggerId: 'tier2_sch_e_vacation_home_limit_warn',
      formId: 'SCH_E',
      disposition: 'WARNING',
      lintCode: 'WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT',
      signalPredicates: [
        'hasVacationHomePersonalUse === true',
        'personalUseDays > max(14, trunc(fairRentalDays * 10%))',
      ],
      reason:
        'IRC § 280A(c)(5) caps rental deductions at gross rental receipts when personal-use days exceed max(14, trunc(10% * fairRentalDays)) (or § 280A(g) excludes < 15 rental days).',
      authorityRef: makeFormLineAuthority(
        taxYear,
        'IRC § 280A(c)(5), § 280A(d)(1), § 280A(g); Schedule E Line 2',
        'Schedule E Part I Line 2',
        'form1040'
      ),
    },
    {
      triggerId: 'tier2_sch_e_real_estate_pro_warn',
      formId: 'SCH_E',
      disposition: 'WARNING',
      lintCode: 'WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED',
      signalPredicates: ['claimsRealEstateProfessional === true'],
      reason:
        'IRC § 469(c)(7) real estate professional non-passive claim requires substantiating >750 hours and >50% of personal services plus material participation.',
      authorityRef: makeFormLineAuthority(
        taxYear,
        'IRC § 469(c)(7); Form 8582 & Schedule E Instructions',
        'Schedule E Part I / Form 8582',
        'form1040'
      ),
    },
    {
      triggerId: 'tier2_sch_e_new_depreciable_asset_f4562',
      formId: 'F4562',
      disposition: 'REQUIRED',
      signalPredicates: ['hasNewDepreciableRentalAsset === true'],
      reason:
        'Rental property placed in service during the tax year requires Form 4562 Depreciation and Amortization.',
      authorityRef: ruleset.capabilityManifest.forms.F4562.authority,
    },
    {
      triggerId: 'tier2_sch_e_insurance_coverage_period_warn',
      formId: 'SCH_E',
      disposition: 'WARNING',
      lintCode: 'WARN_SCH_E_INSURANCE_COVERAGE_PERIOD_UNVERIFIED',
      signalPredicates: [
        'insuranceCents > 0 && (insuranceCoveragePeriodUnverifiedInd === true || onlyOneCoverageDateSupplied)',
      ],
      reason:
        'IRS Pub. 527 p. 5 and Treas. Reg. § 1.263(a)-4 require allocating advance rental insurance premiums across coverage years; policy start and end dates are required when unverified.',
      authorityRef: makeFormLineAuthority(
        taxYear,
        'IRS Pub. 527 p. 5; Treas. Reg. § 1.263(a)-4; Schedule E Part I Line 9',
        'Schedule E Part I Line 9',
        'form1040'
      ),
    },
  ];
}

/**
 * Assesses Tier 2 Schedule E Part I & Form 8582 PAL intake requirements, source documents,
 * topic coverage (`rental_real_estate`, `passive_activity`, `real_estate_professional`,
 * `vacation_home_personal_use`), and overflow statement readiness from zero-PII signals.
 */
export function assessTier2RentalsPalIntake(
  signals: Tier2RentalsPalSignals,
  taxYear: TaxYear = TAX_YEAR
): Tier2RentalsPalIntakeAssessment {
  const ruleset = getRuleset(taxYear);
  const directLimit = ruleset.passiveRental.scheduleEDirectPropertyLimit.value;

  const requiredForms: FormRequirement[] = [];
  const optionalForms: FormRequirement[] = [];
  const blockedForms: BlockedFormNotice[] = [];
  const warnings: IntakeWarning[] = [];
  const requiredDocuments: SourceDocumentRequirement[] = [];
  const activeTopics = new Set<Tier2RentalsPalRuleFactTopic>();

  const hasRentals =
    signals.hasRentalRealEstate === true || (signals.rentalPropertyCount ?? 0) > 0;
  const requiresOverflowStatementPdf = (signals.rentalPropertyCount ?? 0) > directLimit;

  if (hasRentals) {
    activeTopics.add('rental_real_estate');
    requiredForms.push(
      {
        formId: 'SCH_E',
        required: true,
        reason: requiresOverflowStatementPdf
          ? `Schedule E Part I is required (${signals.rentalPropertyCount} properties exceed ${directLimit} direct columns; attach ScheduleEOverflowStatement.pdf).`
          : 'Schedule E Part I is required to report rental real estate or royalty income and expenses.',
        authorityRef: ruleset.passiveRental.scheduleEDirectPropertyLimit.authority,
      },
      {
        formId: 'SCH_1',
        required: true,
        reason: 'Schedule 1 Line 5 carries net Schedule E rental/royalty income or allowable loss.',
        authorityRef: getFormAuthority(taxYear, 'SCH_1'),
      }
    );

    requiredDocuments.push(
      {
        docType: '1098',
        required: false,
        targetForms: ['SCH_E'],
        reason: 'Mortgage interest (Box 1) and property tax statements (Box 10) for Schedule E Lines 12 & 16.',
        authorityRef: makeFormLineAuthority(
          taxYear,
          'IRC § 163, § 164; Schedule E Lines 12 & 16',
          'Schedule E Part I Lines 12 & 16',
          'form1040'
        ),
      },
      {
        docType: 'PAYMENT_RECORD',
        required: true,
        targetForms: ['SCH_E', 'F8582'],
        reason: 'Rent ledger, repairs, insurance, utilities, prior-year depreciation schedule, and prior-year Form 8582 carryforward.',
        authorityRef: ruleset.passiveRental.scheduleEDirectPropertyLimit.authority,
      }
    );
  }

  const needsForm8582 =
    signals.hasPassiveRentalLosses === true ||
    signals.hasPriorYearPassiveLossCarryforward === true;

  if (needsForm8582) {
    activeTopics.add('passive_activity');
    requiredForms.push({
      formId: 'F8582',
      required: true,
      reason:
        'Form 8582 is required to compute passive activity loss limits, $25,000 ($12,500 MFS lived apart) active allowance, and suspended carryforwards.',
      authorityRef: ruleset.passiveRental.specialAllowanceByStatus[signals.filingStatus ?? 'SINGLE'].authority,
    });
  } else if (hasRentals && signals.claimsRealEstateProfessional !== true) {
    activeTopics.add('passive_activity');
    optionalForms.push({
      formId: 'F8582',
      required: false,
      reason:
        'Form 8582 is required only if Schedule E rental properties produce a net passive loss or carry prior-year unallowed passive losses.',
      authorityRef: ruleset.passiveRental.specialAllowanceByStatus[signals.filingStatus ?? 'SINGLE'].authority,
    });
  }

  if (signals.claimsRealEstateProfessional === true) {
    activeTopics.add('real_estate_professional');
    warnings.push({
      code: 'WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED',
      severity: 'WARNING',
      formId: 'SCH_E',
      message:
        'Real estate professional election (IRC § 469(c)(7)) requires >750 hours and >50% personal services documentation.',
      authorityRef: makeFormLineAuthority(
        taxYear,
        'IRC § 469(c)(7); Form 8582 & Schedule E Instructions',
        'Schedule E Part I / Form 8582',
        'form1040'
      ),
    });
  }

  if (signals.hasVacationHomePersonalUse === true) {
    activeTopics.add('vacation_home_personal_use');
    warnings.push({
      code: 'WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT',
      severity: 'WARNING',
      formId: 'SCH_E',
      message:
        'Personal use of a rental dwelling unit may trigger IRC § 280A(c)(5) deduction cap or § 280A(g) < 15-day exclusion.',
      authorityRef: makeFormLineAuthority(
        taxYear,
        'IRC § 280A(c)(5), § 280A(d)(1), § 280A(g); Schedule E Line 2',
        'Schedule E Part I Line 2',
        'form1040'
      ),
    });
  }

  const filingStatus = signals.filingStatus ?? 'SINGLE';
  const mfsBlocked = filingStatus === 'MFS' && signals.mfsLivedApartAllYear !== true;
  const magiExceedsEnd =
    signals.approximateMagiUsd !== undefined &&
    signals.approximateMagiUsd >= (filingStatus === 'MFS' ? 75_000 : 150_000);
  if (
    needsForm8582 &&
    signals.claimsRealEstateProfessional !== true &&
    (signals.hasActiveParticipationInRental === false || mfsBlocked || magiExceedsEnd)
  ) {
    warnings.push({
      code: 'INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD',
      severity: 'INFO',
      formId: 'F8582',
      message:
        'Passive rental losses are expected to be suspended on Form 8582 and carried forward under IRC § 469(b).',
      authorityRef: ruleset.passiveRental.specialAllowanceByStatus[filingStatus].authority,
    });
  }

  if (signals.hasNewDepreciableRentalAsset === true) {
    requiredForms.push({
      formId: 'F4562',
      required: true,
      reason:
        'New depreciable rental property placed in service during the tax year requires Form 4562.',
      authorityRef: ruleset.capabilityManifest.forms.F4562.authority,
    });
  }

  const authorityRefs = dedupeAuthorityRefs([
    ...requiredForms.map((f) => f.authorityRef),
    ...optionalForms.map((f) => f.authorityRef),
    ...blockedForms.map((b) => b.authorityRef),
    ...warnings.map((w) => w.authorityRef),
    ...requiredDocuments.map((d) => d.authorityRef),
  ]);

  return {
    taxYear,
    requiredForms,
    optionalForms,
    blockedForms,
    warnings,
    requiredDocuments,
    requiresOverflowStatementPdf,
    activeTopics: Array.from(activeTopics),
    authorityRefs,
  };
}

/**
 * Performs deterministic branch-pruned missing-input resolution over `income.scheduleERentals`
 * and `passiveActivity`.
 */
export function getTier2RentalsPalMissingInputs(
  partialReturn: Record<string, unknown>,
  signals?: Tier2RentalsPalSignals
): Tier2RentalsPalMissingInputPlan {
  const rawYear = partialReturn.taxYear;
  const taxYear: TaxYear =
    rawYear === undefined ? TAX_YEAR : getRuleset(rawYear as TaxYear).taxYear;
  const ruleset = getRuleset(taxYear);

  const header = asRecord(partialReturn.header);
  const income = asRecord(partialReturn.income);
  const passiveActivity = asRecord(partialReturn.passiveActivity);
  const rentals = asArray(income?.scheduleERentals);

  const filingStatus: FilingStatus | undefined = isFilingStatus(header?.filingStatus)
    ? header.filingStatus
    : signals?.filingStatus;

  const missingInputs: MissingInputItem[] = [];
  const prunedBranches: PrunedBranchNote[] = [];
  const resolvedFormSet = new Set<FormId>();
  const blockedSet = new Set<HardStopLintCode>();
  const activeLintSet = new Set<LintCode>();

  const schEAuth = ruleset.passiveRental.scheduleEDirectPropertyLimit.authority;
  const palAuth = ruleset.passiveRental.specialAllowanceByStatus[filingStatus ?? 'SINGLE'].authority;

  const hasPriorCarry =
    (isNonNegativeInt(passiveActivity?.priorYearUnallowedPassiveLossCents) &&
      passiveActivity.priorYearUnallowedPassiveLossCents > 0) ||
    signals?.hasPriorYearPassiveLossCarryforward === true;

  if (rentals.length === 0 && signals?.hasRentalRealEstate !== true && !hasPriorCarry) {
    prunedBranches.push({
      branchId: 'tier2_schedule_e_and_pal',
      prunedPointers: ['/income/scheduleERentals', '/passiveActivity'],
      reason: 'Schedule E and Form 8582 PAL pruned because no rental properties or prior PAL carryforwards exist.',
      authorityRef: schEAuth,
    });
    return {
      taxYear,
      isCompleteForCalculation: true,
      activeBlockedCodes: [],
      activeLintCodes: [],
      missingInputs,
      resolvedForms: [],
      prunedBranches,
    };
  }

  if (rentals.length > 0 || signals?.hasRentalRealEstate === true) {
    resolvedFormSet.add('SCH_E');
    resolvedFormSet.add('SCH_1');
  }
  if (hasPriorCarry || signals?.hasPassiveRentalLosses === true) {
    resolvedFormSet.add('F8582');
  }

  if (filingStatus === 'MFS') {
    if (typeof passiveActivity?.mfsLivedApartAllYearInd !== 'boolean') {
      missingInputs.push({
        pointer: '/passiveActivity/mfsLivedApartAllYearInd',
        formId: 'F8582',
        sourceDocType: 'PAYMENT_RECORD',
        boxRef: 'Form 8582 Part II (MFS Lived Apart)',
        required: false,
        reason:
          'Confirm whether MFS spouses lived apart at all times during the tax year ($12,500 allowance vs $0).',
        dependsOnPointers: ['/header/filingStatus'],
        authorityRef: ruleset.passiveRental.specialAllowanceByStatus.MFS.authority,
      });
    }
  } else {
    prunedBranches.push({
      branchId: 'passive_activity_mfs_lived_apart',
      prunedPointers: ['/passiveActivity/mfsLivedApartAllYearInd'],
      reason: 'MFS lived-apart PAL election pruned when filingStatus is not MFS.',
      authorityRef: ruleset.passiveRental.specialAllowanceByStatus.MFS.authority,
    });
  }

  if (rentals.length > 0) {
    rentals.forEach((rawProp, i) => {
      const prop = asRecord(rawProp);

      if (!isOpaqueRef(prop?.rental_ref)) {
        missingInputs.push({
          pointer: `/income/scheduleERentals/${i}/rental_ref`,
          formId: 'SCH_E',
          sourceDocType: 'PAYMENT_RECORD',
          boxRef: 'Schedule E Property Ref',
          required: true,
          reason: 'Opaque rental_ref is required to identify each Schedule E property.',
          authorityRef: schEAuth,
        });
      }

      if (!isNonNegativeInt(prop?.rentsReceivedCents)) {
        missingInputs.push({
          pointer: `/income/scheduleERentals/${i}/rentsReceivedCents`,
          formId: 'SCH_E',
          sourceDocType: 'PAYMENT_RECORD',
          boxRef: 'Schedule E Line 3 / Line 4',
          required: true,
          reason: 'Gross rents or royalties received in integer cents are required.',
          authorityRef: schEAuth,
        });
      }

      if (!isDwellingType(prop?.propertyType)) {
        prunedBranches.push({
          branchId: `sch_e_${i}_vacation_home_days`,
          prunedPointers: [
            `/income/scheduleERentals/${i}/personalUseDays`,
            `/income/scheduleERentals/${i}/fairRentalDays`,
          ],
          reason: `IRC § 280A vacation-home personal-use rules do not apply to ${String(prop?.propertyType)} properties.`,
          authorityRef: schEAuth,
        });
      } else if (
        isNonNegativeInt(prop?.fairRentalDays) &&
        isNonNegativeInt(prop?.personalUseDays)
      ) {
        const threshold = Math.max(14, Number(BigInt(prop.fairRentalDays) / 10n));
        if (prop.personalUseDays > threshold) {
          activeLintSet.add('WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT');
        }
      }

      if (prop?.realEstateProfessionalInd === true) {
        activeLintSet.add('WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED');
      }

      if (isNonNegativeInt(prop?.insuranceCents) && prop.insuranceCents > 0) {
        const insuranceAuth = makeFormLineAuthority(
          taxYear,
          'IRS Pub. 527 p. 5; Treas. Reg. § 1.263(a)-4; Schedule E Part I Line 9',
          'Schedule E Part I Line 9',
          'form1040'
        );
        const evalResult = evaluateRentalInsuranceCoverage({
          insuranceCents: cents(prop.insuranceCents),
          taxYear,
          ...(typeof prop?.insuranceCoverageStartDate === 'string'
            ? { coverageStartDate: prop.insuranceCoverageStartDate }
            : {}),
          ...(typeof prop?.insuranceCoverageEndDate === 'string'
            ? { coverageEndDate: prop.insuranceCoverageEndDate }
            : {}),
          ...(typeof prop?.insuranceCoveragePeriodUnverifiedInd === 'boolean'
            ? { coveragePeriodUnverifiedInd: prop.insuranceCoveragePeriodUnverifiedInd }
            : {}),
        });

        if (evalResult.status === 'UNVERIFIED_PERIOD') {
          activeLintSet.add('WARN_SCH_E_INSURANCE_COVERAGE_PERIOD_UNVERIFIED');
          const needStart =
            evalResult.missingStartDate ||
            typeof prop?.insuranceCoverageStartDate !== 'string' ||
            prop?.insuranceCoveragePeriodUnverifiedInd === true;
          const needEnd =
            evalResult.missingEndDate ||
            typeof prop?.insuranceCoverageEndDate !== 'string' ||
            prop?.insuranceCoveragePeriodUnverifiedInd === true;
          if (needStart) {
            missingInputs.push({
              pointer: `/income/scheduleERentals/${i}/insuranceCoverageStartDate`,
              formId: 'SCH_E',
              sourceDocType: 'PAYMENT_RECORD',
              boxRef: 'Schedule E Line 9 (Insurance Policy Coverage Period)',
              required: true,
              reason:
                'Verified policy coverage start date (YYYY-MM-DD) is required to determine deductible rental insurance expense for the tax year (IRS Pub. 527 p. 5; Treas. Reg. § 1.263(a)-4).',
              authorityRef: insuranceAuth,
            });
          }
          if (needEnd) {
            missingInputs.push({
              pointer: `/income/scheduleERentals/${i}/insuranceCoverageEndDate`,
              formId: 'SCH_E',
              sourceDocType: 'PAYMENT_RECORD',
              boxRef: 'Schedule E Line 9 (Insurance Policy Coverage Period)',
              required: true,
              reason:
                'Verified policy coverage end date (YYYY-MM-DD) is required to determine deductible rental insurance expense for the tax year (IRS Pub. 527 p. 5; Treas. Reg. § 1.263(a)-4).',
              authorityRef: insuranceAuth,
            });
          }
        } else if (evalResult.status === 'INVALID_DATES') {
          activeLintSet.add('ERR_SCH_E_INVALID_INSURANCE_COVERAGE_DATES');
          missingInputs.push(
            {
              pointer: `/income/scheduleERentals/${i}/insuranceCoverageStartDate`,
              formId: 'SCH_E',
              sourceDocType: 'PAYMENT_RECORD',
              boxRef: 'Schedule E Line 9 (Insurance Policy Coverage Period)',
              required: true,
              reason:
                'Valid calendar YYYY-MM-DD policy coverage start date on or before end date is required (IRS Pub. 527 p. 5; Treas. Reg. § 1.263(a)-4).',
              authorityRef: insuranceAuth,
            },
            {
              pointer: `/income/scheduleERentals/${i}/insuranceCoverageEndDate`,
              formId: 'SCH_E',
              sourceDocType: 'PAYMENT_RECORD',
              boxRef: 'Schedule E Line 9 (Insurance Policy Coverage Period)',
              required: true,
              reason:
                'Valid calendar YYYY-MM-DD policy coverage end date on or after start date is required (IRS Pub. 527 p. 5; Treas. Reg. § 1.263(a)-4).',
              authorityRef: insuranceAuth,
            }
          );
        }
      }

      if (prop?.newCurrentYearDepreciableAssetInd === true) {
        resolvedFormSet.add('F4562');
        const dep4562Assets = asArray(asRecord(partialReturn.depreciation4562)?.assets);
        const hasMatchingAsset = dep4562Assets.some((rawAsset) => {
          const asset = asRecord(rawAsset);
          return asset?.rental_ref === prop?.rental_ref;
        });
        if (!hasMatchingAsset && !missingInputs.some((m) => m.pointer === '/depreciation4562/assets')) {
          missingInputs.push({
            pointer: '/depreciation4562/assets',
            formId: 'F4562',
            sourceDocType: 'PAYMENT_RECORD',
            boxRef: 'Form 4562 Part III (Rental Asset)',
            required: true,
            reason: `Rental property "${String(prop?.rental_ref ?? i)}" placed a new depreciable asset in service; add matching Form 4562 asset record.`,
            authorityRef: ruleset.capabilityManifest.forms.F4562.authority,
          });
        }
      }
    });
  } else if (signals?.hasRentalRealEstate === true) {
    missingInputs.push(
      {
        pointer: '/income/scheduleERentals/0/rental_ref',
        formId: 'SCH_E',
        sourceDocType: 'PAYMENT_RECORD',
        boxRef: 'Schedule E Property Ref',
        required: true,
        reason: 'At least one Schedule E rental property record is expected when hasRentalRealEstate is true.',
        authorityRef: schEAuth,
      },
      {
        pointer: '/income/scheduleERentals/0/rentsReceivedCents',
        formId: 'SCH_E',
        sourceDocType: 'PAYMENT_RECORD',
        boxRef: 'Schedule E Line 3 / Line 4',
        required: true,
        reason: 'Rents or royalties received in integer cents are required.',
        authorityRef: schEAuth,
      }
    );
  }

  if (signals?.hasPriorYearPassiveLossCarryforward === true && !isNonNegativeInt(passiveActivity?.priorYearUnallowedPassiveLossCents)) {
    const anyPropPrior = rentals.some((r) => isNonNegativeInt(asRecord(r)?.priorYearUnallowedLossCents));
    if (!anyPropPrior) {
      missingInputs.push({
        pointer: '/passiveActivity/priorYearUnallowedPassiveLossCents',
        formId: 'F8582',
        sourceDocType: 'PAYMENT_RECORD',
        boxRef: 'Form 8582 Line 1c / Line 3c',
        required: true,
        reason: 'Prior-year unallowed passive loss carryforward in integer cents is expected.',
        authorityRef: palAuth,
      });
    }
  }

  const activeBlockedCodes = Array.from(blockedSet);
  const activeLintCodes = Array.from(activeLintSet);

  return {
    taxYear,
    isCompleteForCalculation:
      missingInputs.every((item) => !item.required) && activeBlockedCodes.length === 0,
    activeBlockedCodes,
    activeLintCodes,
    missingInputs,
    resolvedForms: Array.from(resolvedFormSet),
    prunedBranches,
  };
}

/**
 * Returns authoritative rule fact cards for `rental_real_estate`, `passive_activity`,
 * `real_estate_professional`, and `vacation_home_personal_use` derived from `getRuleset(taxYear)`.
 */
export function getTier2RentalsPalRuleFacts(
  query: Tier2RentalsPalRuleFactQuery = {},
  taxYear: TaxYear = TAX_YEAR
): Tier2RentalsPalRuleFactCard[] {
  const ruleset = getRuleset(taxYear);
  const passiveRules = ruleset.passiveRental;
  const directLimit = passiveRules.scheduleEDirectPropertyLimit.value;
  const cards: Tier2RentalsPalRuleFactCard[] = [];

  cards.push({
    factId: `rental_real_estate_${taxYear}_schedule_e`,
    taxYear,
    topic: 'rental_real_estate',
    formId: 'SCH_E',
    title: `TY ${taxYear} Schedule E Part I Direct Property Limit & Property Types`,
    parameters: {
      directPropertyLimit: directLimit,
      overflowStatementRequiredAbove: directLimit,
      propertyTypesCount: RENTAL_PROPERTY_TYPES.length,
      flowsToSchedule1Line5: true,
    },
    summary: `Schedule E Part I accommodates up to ${directLimit} direct properties (Columns A–C); > ${directLimit} properties require an overflow statement PDF. Net rental income/loss after Form 8582 flows to Schedule 1 Line 5.`,
    authorityRef: passiveRules.scheduleEDirectPropertyLimit.authority,
  });

  for (const status of FILING_STATUSES) {
    const allowance = passiveRules.specialAllowanceByStatus[status];
    const phaseoutStart = passiveRules.magiPhaseoutStartByStatus[status];
    const phaseoutEndDollars =
      phaseoutStart.value +
      Math.round((allowance.value * 10_000) / passiveRules.phaseoutRateBps.value);

    cards.push({
      factId: `passive_activity_${taxYear}_${status.toLowerCase()}`,
      taxYear,
      topic: 'passive_activity',
      formId: 'F8582',
      filingStatus: status,
      title: `TY ${taxYear} Form 8582 Active-Participation Allowance (${status})`,
      parameters: {
        specialAllowanceDollars: allowance.value,
        magiPhaseoutStartDollars: phaseoutStart.value,
        magiPhaseoutEndDollars: phaseoutEndDollars,
        phaseoutRateBps: passiveRules.phaseoutRateBps.value,
        ...(status === 'MFS' ? { mfsLivedTogetherAllowanceDollars: 0 } : {}),
      },
      summary:
        status === 'MFS'
          ? `MFS lived apart all year: $${allowance.value.toLocaleString('en-US')} allowance phasing out 50% from $${phaseoutStart.value.toLocaleString('en-US')} to $${phaseoutEndDollars.toLocaleString('en-US')} MAGI; MFS lived together: $0 allowance (IRC § 469(i)(5)(B)).`
          : `Up to $${allowance.value.toLocaleString('en-US')} special allowance for active-participation rental real estate, phased out by 50% of Form 8582 MAGI between $${phaseoutStart.value.toLocaleString('en-US')} and $${phaseoutEndDollars.toLocaleString('en-US')}.`,
      authorityRef: allowance.authority,
    });
  }

  cards.push({
    factId: `real_estate_professional_${taxYear}_sec469c7`,
    taxYear,
    topic: 'real_estate_professional',
    formId: 'SCH_E',
    title: `TY ${taxYear} IRC § 469(c)(7) Real Estate Professional Exception`,
    parameters: {
      minHoursPerYear: 750,
      minPersonalServicesPctBps: 5_000,
      materialParticipationRequired: true,
      unverifiedLintCode: 'WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED',
    },
    summary:
      'Taxpayers satisfying >750 hours and >50% of personal services in real property trades/businesses with material participation treat rental losses as non-passive (bypassing Form 8582), subject to WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED audit substantiation.',
    authorityRef: makeFormLineAuthority(
      taxYear,
      'IRC § 469(c)(7); Treas. Reg. § 1.469-9; Form 8582 Instructions',
      'Schedule E Part I / Form 8582',
      'form1040'
    ),
  });

  cards.push({
    factId: `vacation_home_personal_use_${taxYear}_sec280a`,
    taxYear,
    topic: 'vacation_home_personal_use',
    formId: 'SCH_E',
    title: `TY ${taxYear} IRC § 280A Vacation-Home & Personal-Use Limitation`,
    parameters: {
      minPersonalUseDaysFloor: 14,
      fairRentalDaysPctBps: 1_000,
      deMinimisRentalDaysExclusive: 15,
      warningLintCode: 'WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT',
    },
    summary:
      'When personalUseDays > max(14, trunc(10% * fairRentalDays)): if fairRentalDays < 15, IRC § 280A(g) excludes rental income & expenses; if >= 15, IRC § 280A(c)(5) caps deductions at gross rental receipts (excess carries forward).',
    authorityRef: makeFormLineAuthority(
      taxYear,
      'IRC § 280A(c)(5), § 280A(d)(1), § 280A(g); Schedule E Line 2',
      'Schedule E Part I Line 2',
      'form1040'
    ),
  });

  return cards.filter((card) => {
    if (query.topic !== undefined && card.topic !== query.topic) {
      return false;
    }
    if (query.formId !== undefined && card.formId !== query.formId) {
      return false;
    }
    if (
      query.filingStatus !== undefined &&
      card.filingStatus !== undefined &&
      card.filingStatus !== query.filingStatus
    ) {
      return false;
    }
    return true;
  });
}
