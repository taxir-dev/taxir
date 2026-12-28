import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  cents,
  getRuleset,
  isOpaqueRef,
  roundCentsToDollars,
  TAX_YEAR,
  type AuthorityRef,
  type Cents,
  type FormId,
  type LintCode,
  type OwnerRole,
  type TaxYear,
  type WholeDollars,
} from '@taxir/core';
import {
  dedupeAuthorityRefs,
  getFormAuthority,
  makeFormLineAuthority,
} from '../authorities.js';
import type {
  DeclarativeFormTrigger,
  FormRequirement,
  IntakeSignals,
  IntakeWarning,
  MissingInputItem,
  PrunedBranchNote,
  SourceDocumentRequirement,
  SourceDocumentType,
} from '../types.js';

/** Wave 2A Tier 1 signals for Schedule C, Schedule SE, QBI, Schedule 8812, Form 8889, and 1099-R. */
export interface Tier1SeQbiCreditsSignals extends IntakeSignals {
  readonly hasSec199AReitDividends?: boolean;
  readonly approximateTaxableIncomeBeforeQbiUsd?: number;
  readonly electsQbiAggregationScheduleB?: boolean;
  readonly hasAgCoopQbiScheduleD?: boolean;
  readonly hasSelfEmployedHealthInsurance?: boolean;
  readonly hasSepOrSolo401kContribution?: boolean;
  readonly has1099RWithholding?: boolean;
  readonly hasNonRollover1099RPenaltyCode?: boolean;
  readonly has1099RTaxableNotDetermined?: boolean;
  readonly hasUnfiledSchC1099?: boolean;
}

/** Discovery assessment delta emitted for Wave 2A Tier 1 forms & documents. */
export interface Tier1SeQbiCreditsIntakeDelta {
  readonly taxYear: TaxYear;
  readonly requiredForms: readonly FormRequirement[];
  readonly optionalForms: readonly FormRequirement[];
  readonly warnings: readonly IntakeWarning[];
  readonly requiredDocuments: readonly SourceDocumentRequirement[];
  readonly blockedLintCodes: readonly LintCode[];
  readonly authorityRefs: readonly AuthorityRef[];
}

/** Missing-input & branch-pruning result for Wave 2A Tier 1 fields. */
export interface Tier1SeQbiCreditsMissingInputResult {
  readonly taxYear: TaxYear;
  readonly missingInputs: readonly MissingInputItem[];
  readonly prunedBranches: readonly PrunedBranchNote[];
  readonly activeLintCodes: readonly LintCode[];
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

function normalizeCodes(codes: readonly string[] | undefined): Set<string> {
  const out = new Set<string>();
  if (!codes) return out;
  for (const c of codes) {
    const trimmed = c.trim().toUpperCase();
    if (trimmed.length > 0) out.add(trimmed);
  }
  return out;
}

/**
 * Builds declarative form-discovery triggers for Wave 2A Tier 1 forms
 * (`SCH_C`, `SCH_SE`, `F8995`, `F8995A`, `SCH_8812`, `F8889`, `SCH_1`, `SCH_2`, and `1099-R`).
 */
export function buildTier1SeQbiCreditsFormTriggers(
  taxYear: TaxYear = TAX_YEAR
): readonly DeclarativeFormTrigger[] {
  const ruleset = getRuleset(taxYear);
  const singleQbiThresh = ruleset.qbi.thresholdByStatus.SINGLE.value;
  const mfjQbiThresh = ruleset.qbi.thresholdByStatus.MFJ.value;

  return [
    {
      triggerId: 'tier1_sch_c_business',
      formId: 'SCH_C',
      disposition: 'REQUIRED',
      signalPredicates: ['hasSelfEmploymentIncome === true'],
      reason: 'Required when taxpayer or spouse operates a sole proprietorship or receives 1099-NEC/statutory employee income.',
      authorityRef: getFormAuthority(taxYear, 'SCH_C'),
    },
    {
      triggerId: 'tier1_sch_se_tax',
      formId: 'SCH_SE',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasSelfEmploymentIncome === true',
        `netSelfEmploymentEarnings >= $${ruleset.selfEmployment.seFilingThresholdDollars.value}`,
      ],
      reason: `Required when net self-employment earnings are at least $${ruleset.selfEmployment.seFilingThresholdDollars.value}.`,
      authorityRef: ruleset.selfEmployment.netEarningsFactorBps.authority,
    },
    {
      triggerId: 'tier1_f8995_qbi_simplified',
      formId: 'F8995',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasSelfEmploymentIncome === true || hasSec199AReitDividends === true',
        `taxableIncomeBeforeQbi <= $${singleQbiThresh} (SINGLE/HOH) / $${mfjQbiThresh} (MFJ/QSS)`,
      ],
      reason: 'Simplified § 199A QBI deduction computation at or below the statutory taxable income threshold.',
      authorityRef: ruleset.qbi.thresholdByStatus.SINGLE.authority,
    },
    {
      triggerId: 'tier1_f8995a_qbi_complex',
      formId: 'F8995A',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasSelfEmploymentIncome === true || hasSec199AReitDividends === true',
        `taxableIncomeBeforeQbi > $${singleQbiThresh} (SINGLE/HOH) / $${mfjQbiThresh} (MFJ/QSS)`,
      ],
      reason: 'Form 8995-A required above the statutory QBI threshold for SSTB phase-out and W-2/UBIA wage limitations.',
      authorityRef: ruleset.qbi.phaseInRangeByStatus.SINGLE.authority,
    },
    {
      triggerId: 'tier1_sch_8812_ctc_odc',
      formId: 'SCH_8812',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasQualifyingChildrenOrDependents === true',
        'qualifyingChildrenCount > 0',
      ],
      reason: `Required to claim the $${ruleset.childTaxCredit.ctcPerChildDollars.value} Child Tax Credit, $${ruleset.childTaxCredit.actcMaxPerChildDollars.value} ACTC, or $${ruleset.childTaxCredit.odcPerDependentDollars.value} ODC.`,
      authorityRef: ruleset.childTaxCredit.ctcPerChildDollars.authority,
    },
    {
      triggerId: 'tier1_f8889_hsa',
      formId: 'F8889',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasHsaActivity === true',
        "hasW2Box12Codes includes 'W'",
      ],
      reason: 'Required when taxpayer/spouse has HSA contributions, W-2 Box 12 code W employer contributions, or HSA distributions.',
      authorityRef: ruleset.hsa.selfLimitDollars.authority,
    },
    {
      triggerId: 'tier1_sch_1_se_and_hsa',
      formId: 'SCH_1',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasSelfEmploymentIncome === true',
        'hasHsaActivity === true',
        'hasSelfEmployedHealthInsurance === true',
        'hasSepOrSolo401kContribution === true',
      ],
      reason: 'Schedule 1 reports Schedule C net profit/loss (Line 3), HSA deduction (Line 13), 1/2 SE tax (Line 15), SEP (Line 16), and SEHI (Line 17).',
      authorityRef: getFormAuthority(taxYear, 'SCH_1'),
    },
    {
      triggerId: 'tier1_sch_2_se_tax',
      formId: 'SCH_2',
      disposition: 'REQUIRED',
      signalPredicates: ['hasSelfEmploymentIncome === true'],
      reason: 'Schedule 2 Line 4 reports self-employment tax from Schedule SE.',
      authorityRef: getFormAuthority(taxYear, 'SCH_2'),
    },
    {
      triggerId: 'tier1_warn_form_8867_due_diligence',
      formId: 'SCH_8812',
      disposition: 'WARNING',
      lintCode: 'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED',
      signalPredicates: [
        "filingStatus === 'HOH'",
        'hasQualifyingChildrenOrDependents === true',
      ],
      reason: 'Head of Household status or CTC/ODC claims require Form 8867 due diligence for paid preparers.',
      authorityRef: ruleset.childTaxCredit.ctcPerChildDollars.authority,
    },
  ];
}

/**
 * Evaluates Wave 2A Tier 1 intake signals for Schedule C, Schedule SE, Form 8995/8995-A,
 * Schedule 8812, Form 8889, and Form 1099-R across TY 2025 and TY 2026.
 */
export function assessTier1SeQbiCreditsIntake(
  signals: Tier1SeQbiCreditsSignals,
  taxYear: TaxYear = TAX_YEAR
): Tier1SeQbiCreditsIntakeDelta {
  const ruleset = getRuleset(taxYear);
  const box12Codes = normalizeCodes(signals.hasW2Box12Codes);

  const requiredForms: FormRequirement[] = [];
  const requiredFormIds = new Set<FormId>();
  const optionalForms: FormRequirement[] = [];
  const optionalFormIds = new Set<FormId>();
  const warnings: IntakeWarning[] = [];
  const requiredDocuments: SourceDocumentRequirement[] = [];
  const docTypesSeen = new Set<SourceDocumentType>();
  const blockedLintCodes = new Set<LintCode>();

  const addRequired = (formId: FormId, reason: string, authorityRef: AuthorityRef): void => {
    if (requiredFormIds.has(formId)) return;
    requiredFormIds.add(formId);
    requiredForms.push({ formId, required: true, reason, authorityRef });
  };

  const addOptional = (formId: FormId, reason: string, authorityRef: AuthorityRef): void => {
    if (requiredFormIds.has(formId) || optionalFormIds.has(formId)) return;
    optionalFormIds.add(formId);
    optionalForms.push({ formId, required: false, reason, authorityRef });
  };

  const addDoc = (
    docType: SourceDocumentType,
    required: boolean,
    targetForms: readonly FormId[],
    reason: string,
    authorityRef: AuthorityRef
  ): void => {
    if (docTypesSeen.has(docType)) return;
    docTypesSeen.add(docType);
    requiredDocuments.push({ docType, required, targetForms, reason, authorityRef });
  };

  if (signals.hasSelfEmploymentIncome === true) {
    addRequired(
      'SCH_C',
      'Sole proprietorship / freelance / 1099-NEC trade or business activity requires Schedule C.',
      getFormAuthority(taxYear, 'SCH_C')
    );
    addRequired(
      'SCH_SE',
      'Self-employment earnings >= $400 require Schedule SE.',
      ruleset.selfEmployment.netEarningsFactorBps.authority
    );
    addRequired(
      'SCH_1',
      'Schedule 1 reports Schedule C net income (Line 3) and 1/2 SE / SEHI / SEP deductions.',
      getFormAuthority(taxYear, 'SCH_1')
    );
    addRequired(
      'SCH_2',
      'Schedule 2 reports self-employment tax (Line 4).',
      getFormAuthority(taxYear, 'SCH_2')
    );
    addDoc(
      '1099_NEC',
      false,
      ['SCH_C', 'SCH_SE'],
      'Nonemployee compensation statements (Form 1099-NEC) for Schedule C gross receipts.',
      getFormAuthority(taxYear, 'SCH_C')
    );
  }

  if (signals.hasSelfEmploymentIncome === true || signals.hasSec199AReitDividends === true) {
    const filingStatus = signals.filingStatus ?? 'SINGLE';
    const qbiThresh = ruleset.qbi.thresholdByStatus[filingStatus].value;
    const approxTaxable = signals.approximateTaxableIncomeBeforeQbiUsd;

    if (approxTaxable !== undefined && approxTaxable > qbiThresh) {
      addRequired(
        'F8995A',
        `Taxable income before QBI ($${approxTaxable.toLocaleString('en-US')}) exceeds $${qbiThresh.toLocaleString('en-US')} ${filingStatus} threshold; Form 8995-A is required.`,
        ruleset.qbi.phaseInRangeByStatus[filingStatus].authority
      );
    } else if (approxTaxable !== undefined) {
      addRequired(
        'F8995',
        `Taxable income before QBI ($${approxTaxable.toLocaleString('en-US')}) is at or below $${qbiThresh.toLocaleString('en-US')} ${filingStatus} threshold; simplified Form 8995 applies.`,
        ruleset.qbi.thresholdByStatus[filingStatus].authority
      );
    } else {
      addOptional(
        'F8995',
        'Form 8995 (or Form 8995-A above threshold) computes the IRC § 199A QBI deduction.',
        ruleset.qbi.thresholdByStatus[filingStatus].authority
      );
    }
  }

  if (signals.electsQbiAggregationScheduleB === true) {
    addRequired(
      'F8995A',
      'Form 8995-A Schedule B trade/business aggregation election requires Form 8995-A and structured qbiAggregations.',
      ruleset.capabilityManifest.forms.F8995A.authority
    );
  }
  if (signals.hasAgCoopQbiScheduleD === true) {
    blockedLintCodes.add('ERR_QBI_AG_COOP_UNSUPPORTED');
  }
  if (signals.hasUnfiledSchC1099 === true) {
    warnings.push({
      code: 'WARN_SCH_C_1099_FILING_COMPLIANCE',
      severity: 'WARNING',
      formId: 'SCH_C',
      message: 'Schedule C contractor payments without required Form 1099 filing trigger Schedule C Lines I/J compliance warning.',
      authorityRef: makeFormLineAuthority(taxYear, 'IRC § 6041; Schedule C Lines I–J', 'Schedule C Lines I–J', 'form1040'),
    });
  }

  if (
    signals.hasQualifyingChildrenOrDependents === true ||
    (signals.qualifyingChildrenCount ?? 0) > 0
  ) {
    addRequired(
      'SCH_8812',
      'Qualifying children under 17 or other dependents require Schedule 8812 (CTC / ACTC / ODC).',
      ruleset.childTaxCredit.ctcPerChildDollars.authority
    );
  }

  if (
    signals.filingStatus === 'HOH' ||
    signals.hasQualifyingChildrenOrDependents === true ||
    (signals.qualifyingChildrenCount ?? 0) > 0
  ) {
    warnings.push({
      code: 'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED',
      severity: 'WARNING',
      formId: 'SCH_8812',
      message: 'HOH filing status or Schedule 8812 CTC/ODC claims require Form 8867 paid-preparer due diligence.',
      authorityRef: ruleset.childTaxCredit.ctcPerChildDollars.authority,
    });
  }

  if (signals.hasHsaActivity === true || box12Codes.has('W')) {
    addRequired(
      'F8889',
      'HSA contributions, distributions, or W-2 Box 12 code W employer contributions require Form 8889.',
      ruleset.hsa.selfLimitDollars.authority
    );
    addRequired(
      'SCH_1',
      'Schedule 1 Line 13 carries the deductible HSA contribution from Form 8889.',
      getFormAuthority(taxYear, 'SCH_1')
    );
    addDoc(
      '1098_SA',
      false,
      ['F8889'],
      'Form 1099-SA / 1098-SA HSA distribution statement for Form 8889 Part II.',
      ruleset.hsa.selfLimitDollars.authority
    );
    addDoc(
      '5498_SA',
      false,
      ['F8889'],
      'Form 5498-SA HSA contribution summary for Form 8889 Part I.',
      ruleset.hsa.selfLimitDollars.authority
    );
    if (box12Codes.has('W')) {
      addDoc(
        'W2',
        true,
        ['F1040', 'F8889'],
        'Form W-2 reporting Box 12 code W employer HSA contributions.',
        ruleset.hsa.selfLimitDollars.authority
      );
    }
  }

  if (signals.hasRetirementDistributions === true) {
    addDoc(
      '1099_R',
      true,
      ['F1040'],
      'Form 1099-R retirement distribution statement(s) for Form 1040 Lines 4a/4b & 5a/5b.',
      makeFormLineAuthority(taxYear, 'IRC § 402, § 408(d); Form 1040 Lines 4a–5b', 'Form 1040 Lines 4a–5b', 'form1040')
    );
    if (signals.has1099RWithholding === true) {
      warnings.push({
        code: 'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED',
        severity: 'WARNING',
        formId: 'F1040',
        message: 'Form 1099-R Box 4 withholding > $0 requires Payer TIN and Name Control hydration before MeF transmission.',
        authorityRef: makeFormLineAuthority(taxYear, 'IRS Pub 1436 / MeF Rule 1099R-502-02', 'Form 1040 Line 25b', 'form1040'),
      });
    }
    if (signals.hasNonRollover1099RPenaltyCode === true) {
      blockedLintCodes.add('ERR_1099R_PENALTY_FORM5329_REQUIRED');
    }
    if (signals.has1099RTaxableNotDetermined === true) {
      blockedLintCodes.add('ERR_1099R_TAXABLE_NOT_DETERMINED');
    }
  }

  const authorityRefs = dedupeAuthorityRefs([
    ...requiredForms.map((f) => f.authorityRef),
    ...optionalForms.map((f) => f.authorityRef),
    ...warnings.map((w) => w.authorityRef),
    ...requiredDocuments.map((d) => d.authorityRef),
  ]);

  return {
    taxYear,
    requiredForms,
    optionalForms,
    warnings,
    requiredDocuments,
    blockedLintCodes: [...blockedLintCodes],
    authorityRefs,
  };
}

/**
 * Evaluates branch-pruned missing inputs and active Tier 1 validation codes across
 * `income.scheduleC`, `selfEmployment`, `dependents`, `adjustments.hsa`, and `income.retirement1099R`.
 */
export function getTier1SeQbiCreditsMissingInputs(
  partialReturn: Record<string, unknown>,
  signals?: Tier1SeQbiCreditsSignals
): Tier1SeQbiCreditsMissingInputResult {
  const rawYear = partialReturn.taxYear;
  const taxYear: TaxYear = rawYear === undefined ? TAX_YEAR : getRuleset(rawYear as TaxYear).taxYear;
  const ruleset = getRuleset(taxYear);

  const header = asRecord(partialReturn.header);
  const income = asRecord(partialReturn.income);
  const adjustments = asRecord(partialReturn.adjustments);
  const selfEmployment = asRecord(partialReturn.selfEmployment);
  const dependentsList = asArray(partialReturn.dependents);

  const missingInputs: MissingInputItem[] = [];
  const prunedBranches: PrunedBranchNote[] = [];
  const activeLintCodes = new Set<LintCode>();

  const f1040Auth = getFormAuthority(taxYear, 'F1040');
  const schCAuth = getFormAuthority(taxYear, 'SCH_C');
  const sch8812Auth = ruleset.childTaxCredit.ctcPerChildDollars.authority;
  const hsaAuth = ruleset.hsa.selfLimitDollars.authority;

  // 1. Schedule C & Schedule SE / QBI
  const schCList = asArray(income?.scheduleC);
  if (schCList.length > 0) {
    schCList.forEach((rawBiz, i) => {
      const biz = asRecord(rawBiz);
      if (!isOpaqueRef(biz?.biz_ref)) {
        missingInputs.push({
          pointer: `/income/scheduleC/${i}/biz_ref`,
          formId: 'SCH_C',
          required: true,
          reason: 'Opaque biz_ref is required to identify each Schedule C business.',
          authorityRef: schCAuth,
        });
      }
      if (typeof biz?.principalBusinessActivityCd !== 'string' || !/^\d{6}$/.test(biz.principalBusinessActivityCd)) {
        missingInputs.push({
          pointer: `/income/scheduleC/${i}/principalBusinessActivityCd`,
          formId: 'SCH_C',
          required: true,
          reason: '6-digit NAICS principalBusinessActivityCd is required for Schedule C Line B.',
          authorityRef: schCAuth,
        });
      }
      if (!isNonNegativeInt(biz?.grossReceiptsCents)) {
        missingInputs.push({
          pointer: `/income/scheduleC/${i}/grossReceiptsCents`,
          formId: 'SCH_C',
          sourceDocType: '1099_NEC',
          required: true,
          reason: 'Schedule C Line 1 gross receipts in integer cents are required.',
          authorityRef: schCAuth,
        });
      }
    });
  } else if (signals?.hasSelfEmploymentIncome === true) {
    missingInputs.push(
      {
        pointer: '/income/scheduleC/0/biz_ref',
        formId: 'SCH_C',
        required: true,
        reason: 'At least one Schedule C business record is expected when hasSelfEmploymentIncome is true.',
        authorityRef: schCAuth,
      },
      {
        pointer: '/income/scheduleC/0/principalBusinessActivityCd',
        formId: 'SCH_C',
        required: true,
        reason: '6-digit NAICS activity code is required for Schedule C.',
        authorityRef: schCAuth,
      },
      {
        pointer: '/income/scheduleC/0/grossReceiptsCents',
        formId: 'SCH_C',
        sourceDocType: '1099_NEC',
        required: true,
        reason: 'Gross receipts in cents are required for Schedule C.',
        authorityRef: schCAuth,
      }
    );
  } else {
    prunedBranches.push({
      branchId: 'tier1_schedule_c_and_se',
      prunedPointers: ['/income/scheduleC', '/selfEmployment'],
      reason: 'Schedule C, Schedule SE, and business QBI pruned because no self-employment businesses exist.',
      authorityRef: schCAuth,
    });
  }

  if (
    selfEmployment?.electsAggregationScheduleBInd === true &&
    asArray(partialReturn.qbiAggregations).length === 0
  ) {
    missingInputs.push({
      pointer: '/qbiAggregations',
      formId: 'F8995A',
      required: true,
      boxRef: 'Form 8995-A Schedule B',
      reason:
        'Structured qbiAggregations groups are required when electsAggregationScheduleBInd is true.',
      authorityRef: ruleset.capabilityManifest.forms.F8995A.authority,
    });
  }
  if (selfEmployment?.hasAgCoopScheduleDInd === true) {
    activeLintCodes.add('ERR_QBI_AG_COOP_UNSUPPORTED');
  }

  // 2. Dependents & Schedule 8812
  if (dependentsList.length > 0) {
    dependentsList.forEach((rawDep, i) => {
      const dep = asRecord(rawDep);
      if (!isOpaqueRef(dep?.dep_ref)) {
        missingInputs.push({
          pointer: `/dependents/${i}/dep_ref`,
          formId: 'SCH_8812',
          required: true,
          reason: 'Opaque dep_ref is required to identify each dependent.',
          authorityRef: sch8812Auth,
        });
      }
      if (typeof dep?.relationshipCd !== 'string') {
        missingInputs.push({
          pointer: `/dependents/${i}/relationshipCd`,
          formId: 'SCH_8812',
          required: true,
          reason: 'Dependent relationshipCd is required for CTC vs. ODC classification.',
          authorityRef: sch8812Auth,
        });
      }
      if (typeof dep?.ageTierTaxYearEnd !== 'string') {
        missingInputs.push({
          pointer: `/dependents/${i}/ageTierTaxYearEnd`,
          formId: 'SCH_8812',
          required: true,
          reason: 'Dependent ageTierTaxYearEnd is required to evaluate under-17 CTC eligibility.',
          authorityRef: sch8812Auth,
        });
      }
      if (typeof dep?.hasValidWorkSsnInd !== 'boolean') {
        missingInputs.push({
          pointer: `/dependents/${i}/hasValidWorkSsnInd`,
          formId: 'SCH_8812',
          required: false,
          reason: 'Confirm whether dependent holds a work-eligible SSN required for OBBBA $2,200 CTC.',
          authorityRef: sch8812Auth,
        });
      }
    });

    if (typeof header?.taxpayerHasValidWorkSsnInd !== 'boolean') {
      missingInputs.push({
        pointer: '/header/taxpayerHasValidWorkSsnInd',
        formId: 'SCH_8812',
        required: false,
        reason: 'OBBBA requires confirming whether taxpayer holds a work-eligible SSN for Schedule 8812 CTC/ACTC.',
        authorityRef: sch8812Auth,
      });
    }
  } else if (
    signals?.hasQualifyingChildrenOrDependents === true ||
    (signals?.qualifyingChildrenCount ?? 0) > 0
  ) {
    missingInputs.push(
      {
        pointer: '/dependents/0/dep_ref',
        formId: 'SCH_8812',
        required: true,
        reason: 'At least one dependent record is expected when qualifying children/dependents are signaled.',
        authorityRef: sch8812Auth,
      },
      {
        pointer: '/dependents/0/relationshipCd',
        formId: 'SCH_8812',
        required: true,
        reason: 'Dependent relationship code is required for Schedule 8812.',
        authorityRef: sch8812Auth,
      },
      {
        pointer: '/dependents/0/ageTierTaxYearEnd',
        formId: 'SCH_8812',
        required: true,
        reason: 'Dependent age tier is required for Schedule 8812.',
        authorityRef: sch8812Auth,
      }
    );
  } else {
    prunedBranches.push({
      branchId: 'tier1_schedule_8812',
      prunedPointers: ['/dependents'],
      reason: 'Schedule 8812 CTC/ODC branch pruned because no dependents are present or signaled.',
      authorityRef: sch8812Auth,
    });
  }

  // 3. Form 8889 HSA
  const hsaList = asArray(adjustments?.hsa);
  const w2List = asArray(income?.w2);
  let hasW2Box12W = false;
  for (const rawW2 of w2List) {
    const w2 = asRecord(rawW2);
    for (const rawBox12 of asArray(w2?.box12)) {
      const box12 = asRecord(rawBox12);
      if (box12?.code === 'W') {
        hasW2Box12W = true;
      }
    }
  }

  if (hsaList.length > 0) {
    hsaList.forEach((rawHsa, i) => {
      const hsa = asRecord(rawHsa);
      if (hsa?.coverageType !== 'SELF' && hsa?.coverageType !== 'FAMILY') {
        missingInputs.push({
          pointer: `/adjustments/hsa/${i}/coverageType`,
          formId: 'F8889',
          sourceDocType: '5498_SA',
          required: true,
          reason: 'HSA HDHP coverageType (SELF or FAMILY) is required for Form 8889 Line 3 limit.',
          authorityRef: hsaAuth,
        });
      }
    });
  } else if (signals?.hasHsaActivity === true || hasW2Box12W) {
    missingInputs.push({
      pointer: '/adjustments/hsa/0/coverageType',
      formId: 'F8889',
      sourceDocType: '5498_SA',
      required: true,
      reason: 'Form 8889 HDHP coverageType (SELF or FAMILY) is required when HSA activity or W-2 Box 12 W is present.',
      authorityRef: hsaAuth,
    });
  } else {
    prunedBranches.push({
      branchId: 'tier1_form_8889_hsa',
      prunedPointers: ['/adjustments/hsa'],
      reason: 'Form 8889 HSA branch pruned because no HSA activity or W-2 Box 12 W exists.',
      authorityRef: hsaAuth,
    });
  }

  // 4. Form 1099-R
  const rList = asArray(income?.retirement1099R);
  if (rList.length > 0) {
    const f8606DistAndConvDollarsByOwner: Record<OwnerRole, WholeDollars> = {
      TAXPAYER: ZERO_DOLLARS,
      SPOUSE: ZERO_DOLLARS,
    };
    for (const rawFiling of asArray(partialReturn.form8606)) {
      const filing = asRecord(rawFiling);
      const owner: OwnerRole = filing?.owner === 'SPOUSE' ? 'SPOUSE' : 'TAXPAYER';
      const nonConv = isNonNegativeInt(filing?.totalNonConversionDistributionsCents)
        ? cents(filing.totalNonConversionDistributionsCents)
        : ZERO_CENTS;
      const conv = isNonNegativeInt(filing?.totalRothConversionsCents)
        ? cents(filing.totalRothConversionsCents)
        : ZERO_CENTS;
      f8606DistAndConvDollarsByOwner[owner] = addDollars(
        f8606DistAndConvDollarsByOwner[owner],
        roundCentsToDollars(nonConv),
        roundCentsToDollars(conv)
      );
    }

    const isExemptIraSlip = (slip: Record<string, unknown> | undefined): boolean => {
      if (slip?.isRolloverInd === true) {
        return true;
      }
      const code =
        typeof slip?.box7DistributionCodeTxt === 'string'
          ? slip.box7DistributionCodeTxt.trim().toUpperCase()
          : '';
      return code === 'Q' || code === 'T';
    };

    const totalNonExemptTradIraGrossCentsByOwner: Record<OwnerRole, Cents> = {
      TAXPAYER: ZERO_CENTS,
      SPOUSE: ZERO_CENTS,
    };
    for (const rawSlip of rList) {
      const slip = asRecord(rawSlip);
      if (slip?.iraSepSimpleInd === true && !isExemptIraSlip(slip)) {
        const owner: OwnerRole = slip?.owner === 'SPOUSE' ? 'SPOUSE' : 'TAXPAYER';
        const gross = isNonNegativeInt(slip?.box1GrossDistributionCents)
          ? cents(slip.box1GrossDistributionCents)
          : ZERO_CENTS;
        totalNonExemptTradIraGrossCentsByOwner[owner] = addCents(
          totalNonExemptTradIraGrossCentsByOwner[owner],
          gross
        );
      }
    }

    const totalNonExemptTradIraGrossDollarsByOwner: Record<OwnerRole, WholeDollars> = {
      TAXPAYER: roundCentsToDollars(totalNonExemptTradIraGrossCentsByOwner.TAXPAYER),
      SPOUSE: roundCentsToDollars(totalNonExemptTradIraGrossCentsByOwner.SPOUSE),
    };

    rList.forEach((rawSlip, i) => {
      const slip = asRecord(rawSlip);
      if (!isOpaqueRef(slip?.f1099r_ref)) {
        missingInputs.push({
          pointer: `/income/retirement1099R/${i}/f1099r_ref`,
          formId: 'F1040',
          sourceDocType: '1099_R',
          boxRef: '1099-R Slip Ref',
          required: true,
          reason: 'Opaque f1099r_ref is required for each Form 1099-R slip.',
          authorityRef: f1040Auth,
        });
      }
      if (!isOpaqueRef(slip?.payer_ref)) {
        missingInputs.push({
          pointer: `/income/retirement1099R/${i}/payer_ref`,
          formId: 'F1040',
          sourceDocType: '1099_R',
          boxRef: '1099-R Payer Ref',
          required: true,
          reason: 'Opaque payer_ref is required for each Form 1099-R slip.',
          authorityRef: f1040Auth,
        });
      }
      if (!isNonNegativeInt(slip?.box1GrossDistributionCents)) {
        missingInputs.push({
          pointer: `/income/retirement1099R/${i}/box1GrossDistributionCents`,
          formId: 'F1040',
          sourceDocType: '1099_R',
          boxRef: '1099-R Box 1',
          required: true,
          reason: 'Form 1099-R Box 1 gross distribution in integer cents is required.',
          authorityRef: f1040Auth,
        });
      }
      const owner: OwnerRole = slip?.owner === 'SPOUSE' ? 'SPOUSE' : 'TAXPAYER';
      const ownerF8606Covered =
        slip?.iraSepSimpleInd === true &&
        !isExemptIraSlip(slip) &&
        f8606DistAndConvDollarsByOwner[owner] > 0 &&
        f8606DistAndConvDollarsByOwner[owner] >= totalNonExemptTradIraGrossDollarsByOwner[owner];
      if (
        slip?.taxableAmountNotDeterminedInd === true &&
        slip?.isRolloverInd !== true &&
        !ownerF8606Covered
      ) {
        activeLintCodes.add('ERR_1099R_TAXABLE_NOT_DETERMINED');
      }
    });
  } else if (signals?.hasRetirementDistributions === true) {
    missingInputs.push(
      {
        pointer: '/income/retirement1099R/0/f1099r_ref',
        formId: 'F1040',
        sourceDocType: '1099_R',
        boxRef: '1099-R Slip Ref',
        required: true,
        reason: 'At least one Form 1099-R record is expected when hasRetirementDistributions is true.',
        authorityRef: f1040Auth,
      },
      {
        pointer: '/income/retirement1099R/0/payer_ref',
        formId: 'F1040',
        sourceDocType: '1099_R',
        boxRef: '1099-R Payer Ref',
        required: true,
        reason: 'Opaque payer_ref is required for Form 1099-R.',
        authorityRef: f1040Auth,
      },
      {
        pointer: '/income/retirement1099R/0/box1GrossDistributionCents',
        formId: 'F1040',
        sourceDocType: '1099_R',
        boxRef: '1099-R Box 1',
        required: true,
        reason: 'Form 1099-R Box 1 gross distribution is required.',
        authorityRef: f1040Auth,
      }
    );
  } else {
    prunedBranches.push({
      branchId: 'tier1_income_1099r',
      prunedPointers: ['/income/retirement1099R'],
      reason: 'Form 1099-R retirement distribution branch pruned because no 1099-R slips exist.',
      authorityRef: f1040Auth,
    });
  }

  return {
    taxYear,
    missingInputs,
    prunedBranches,
    activeLintCodes: [...activeLintCodes],
  };
}
