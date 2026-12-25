import {
  AGE_BANDS,
  FILING_STATUSES,
  HARD_STOP_LINT_CODES,
  TAX_YEAR,
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  cents,
  getRuleset,
  isOpaqueRef,
  maxDollars,
  roundCentsToDollars,
  subDollars,
  type AgeBand,
  type AuthorityRef,
  type FilingStatus,
  type FormId,
  type HardStopLintCode,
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
  IntakeAssessment,
  IntakeSignals,
  IntakeWarning,
  MissingInputItem,
  MissingInputPlan,
  PrunedBranchNote,
  RuleFactCard,
  RuleFactQuery,
  SourceDocumentRequirement,
  SourceDocumentType,
} from '../types.js';

/** Extended intake signals covering Wave 2B Schedule A & Schedule 1-A Part V discovery. */
export interface ObbbaItemizedIntakeSignals extends IntakeSignals {
  readonly hasMortgageInterest1098?: boolean;
  readonly hasSellerFinancedMortgageLine8b?: boolean;
  readonly hasPropertyOrStateLocalTaxes?: boolean;
  readonly hasCharitableContributions?: boolean;
  readonly hasPre2026CharitableCarryover?: boolean;
  readonly hasMedicalExpenses?: boolean;
  readonly hasValidSsnForSeniorDeduction?: boolean;
  readonly spouseHasValidSsnForSeniorDeduction?: boolean;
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

function nonNegativeIntOrZero(val: unknown): number {
  return isNonNegativeInt(val) ? val : 0;
}

function isFilingStatus(val: unknown): val is FilingStatus {
  return typeof val === 'string' && (FILING_STATUSES as readonly string[]).includes(val);
}

function isAgeBand(val: unknown): val is AgeBand {
  return typeof val === 'string' && (AGE_BANDS as readonly string[]).includes(val);
}

function normalizeCodes(codes: readonly string[] | undefined): Set<string> {
  const result = new Set<string>();
  if (!codes) return result;
  for (const code of codes) {
    const trimmed = code.trim().toUpperCase();
    if (trimmed.length > 0) {
      result.add(trimmed);
    }
  }
  return result;
}

function getSeniorZeroOutCeilingUsd(
  filingStatus: FilingStatus | undefined,
  taxYear: TaxYear
): number | null {
  if (filingStatus === 'MFS') {
    return null;
  }
  const ruleset = getRuleset(taxYear);
  const effectiveStatus = filingStatus ?? 'SINGLE';
  const thresh = ruleset.seniorDeduction.magiThresholdByStatus[effectiveStatus].value;
  if (thresh === null) {
    return null;
  }
  const amountPerPerson = ruleset.seniorDeduction.amountPerQualifyingIndividualDollars.value;
  const phaseoutRate = ruleset.seniorDeduction.phaseoutRateBps.value / 10_000;
  return Math.round(thresh + amountPerPerson / phaseoutRate);
}

/**
 * Assesses Schedule A & Schedule 1-A Part V intake requirements, source documents,
 * informational advisories, and Schedule 1-A Parts II-IV hard-stops for TY 2025 & TY 2026.
 */
export function assessObbbaItemizedIntake(
  signals: ObbbaItemizedIntakeSignals,
  taxYear: TaxYear = TAX_YEAR
): IntakeAssessment {
  const ruleset = getRuleset(taxYear);
  const box12Codes = normalizeCodes(signals.hasW2Box12Codes);
  const box14Codes = normalizeCodes(signals.hasW2Box14Codes);

  const requiredForms: FormRequirement[] = [];
  const requiredFormIds = new Set<FormId>();
  const optionalForms: FormRequirement[] = [];
  const optionalFormIds = new Set<FormId>();
  const blockedForms: BlockedFormNotice[] = [];
  const blockedKeys = new Set<string>();
  const warnings: IntakeWarning[] = [];
  const requiredDocuments: SourceDocumentRequirement[] = [];
  const docTypesSeen = new Set<SourceDocumentType>();

  const addRequiredForm = (formId: FormId, reason: string, authorityRef: AuthorityRef): void => {
    if (requiredFormIds.has(formId)) return;
    requiredFormIds.add(formId);
    requiredForms.push({ formId, required: true, reason, authorityRef });
  };

  const addOptionalForm = (formId: FormId, reason: string, authorityRef: AuthorityRef): void => {
    if (requiredFormIds.has(formId) || optionalFormIds.has(formId)) return;
    optionalFormIds.add(formId);
    optionalForms.push({ formId, required: false, reason, authorityRef });
  };

  const addBlockedForm = (
    formId: FormId,
    lintCode: HardStopLintCode,
    reason: string,
    authorityRef: AuthorityRef
  ): void => {
    const key = `${formId}:${lintCode}`;
    if (blockedKeys.has(key)) return;
    blockedKeys.add(key);
    blockedForms.push({ formId, lintCode, reason, authorityRef });
  };

  const addDocument = (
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

  addRequiredForm(
    'F1040',
    'Primary U.S. Individual Income Tax Return.',
    getFormAuthority(taxYear, 'F1040')
  );

  const mfsSpouseItemizes = signals.filingStatus === 'MFS' && signals.spouseItemizes === true;
  const hasAnyItemizedSignal =
    signals.hasMortgageInterest1098 === true ||
    signals.hasSellerFinancedMortgageLine8b === true ||
    signals.hasPropertyOrStateLocalTaxes === true ||
    signals.hasCharitableContributions === true ||
    signals.hasPre2026CharitableCarryover === true ||
    signals.hasMedicalExpenses === true;

  if (signals.wantsToItemizeDeductions === true || mfsSpouseItemizes) {
    addRequiredForm(
      'SCH_A',
      mfsSpouseItemizes
        ? 'MFS spouse itemizes under IRC § 63(c)(6)(A), setting standard deduction to $0 and requiring Schedule A.'
        : 'Itemized deductions elected on Schedule A.',
      ruleset.scheduleA.saltBaseCapByStatus[signals.filingStatus ?? 'SINGLE'].authority
    );
  } else if (hasAnyItemizedSignal) {
    addOptionalForm(
      'SCH_A',
      'Schedule A is attached only when itemized deductions exceed the standard deduction (plus Line 12f in TY 2026).',
      ruleset.scheduleA.saltBaseCapByStatus[signals.filingStatus ?? 'SINGLE'].authority
    );
  }

  // Schedule 1-A Part V ($6,000 / $12,000 Senior Deduction)
  const seniorEnabled = ruleset.seniorDeduction.enabled.value;
  const isMfs = signals.filingStatus === 'MFS';
  const taxpayer65Plus =
    signals.ageBand === '65_or_older' && signals.hasValidSsnForSeniorDeduction !== false;
  const spouse65Plus =
    signals.filingStatus === 'MFJ' &&
    signals.spouseAgeBand === '65_or_older' &&
    signals.spouseHasValidSsnForSeniorDeduction !== false;
  const seniorCount = (taxpayer65Plus ? 1 : 0) + (spouse65Plus ? 1 : 0);
  const seniorZeroOutCeiling = getSeniorZeroOutCeilingUsd(signals.filingStatus, taxYear);
  const belowSeniorZeroCeiling =
    seniorZeroOutCeiling !== null &&
    (signals.approximateAgiUsd === undefined || signals.approximateAgiUsd < seniorZeroOutCeiling);

  if (seniorEnabled && !isMfs && seniorCount > 0 && belowSeniorZeroCeiling) {
    addRequiredForm(
      'SCH_1A',
      `Schedule 1-A Part V Additional Senior Deduction ($${(seniorCount * ruleset.seniorDeduction.amountPerQualifyingIndividualDollars.value).toLocaleString('en-US')} gross before 6% MAGI phaseout) stacks on top of standard or itemized deductions.`,
      ruleset.seniorDeduction.enabled.authority
    );
  }

  // Schedule 1-A Parts II-IV remain hard-stopped in Tier 1
  const hasObbbaWorkerCodes =
    box12Codes.has('TP') || box12Codes.has('TT') || box14Codes.has('TTOC');
  if (hasObbbaWorkerCodes || signals.claimsSelfEmployedTipsOrOvertimeOrAutoInterest === true) {
    addBlockedForm(
      'SCH_1A',
      'ERR_OBBBA_SCH1A_UNSUPPORTED',
      'Schedule 1-A Parts II-IV (Qualified Tips TP/TTOC, Overtime TT, and Passenger Vehicle Loan Interest) remain out of scope and hard-stopped.',
      makeFormLineAuthority(
        taxYear,
        'P.L. 119-21 §§ 70201-70203; IRC §§ 224, 225, 163(h)(4); Schedule 1-A Parts II-IV',
        'Schedule 1-A Parts II-IV',
        'sch1a'
      )
    );
  }

  if (mfsSpouseItemizes) {
    warnings.push({
      code: 'INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED',
      severity: 'INFO',
      formId: 'F1040',
      message:
        'Married Filing Separately with spouse itemizing sets standard deduction to $0 under IRC § 63(c)(6)(A) and requires Schedule A.',
      authorityRef: ruleset.standardDeduction.mfsSpouseItemizesZeroRule.authority,
    });
  }

  const saltMagiThresh =
    ruleset.scheduleA.saltMagiThresholdByStatus[signals.filingStatus ?? 'SINGLE'].value;
  if (
    (signals.approximateAgiUsd !== undefined && signals.approximateAgiUsd > saltMagiThresh) ||
    signals.approximateIncomeBand === 'over_500k'
  ) {
    if (
      signals.wantsToItemizeDeductions === true ||
      signals.hasPropertyOrStateLocalTaxes === true ||
      mfsSpouseItemizes
    ) {
      warnings.push({
        code: 'INFO_SALT_CAP_PHASEOUT_APPLIED',
        severity: 'INFO',
        formId: 'SCH_A',
        message: `Approximate income exceeds the $${saltMagiThresh.toLocaleString('en-US')} SALT phaseout threshold; 30% MAGI phaseout may reduce the Schedule A SALT cap.`,
        authorityRef: ruleset.scheduleA.saltPhaseoutRateBps.authority,
      });
    }
  }

  // Source documents
  if (
    signals.hasMortgageInterest1098 === true ||
    signals.wantsToItemizeDeductions === true ||
    signals.hasPropertyOrStateLocalTaxes === true
  ) {
    addDocument(
      '1098',
      signals.hasMortgageInterest1098 === true,
      ['SCH_A'],
      'Mortgage interest statement (Form 1098 Boxes 1, 6, and 10) for Schedule A Lines 5b, 8a, and 8c.',
      makeFormLineAuthority(taxYear, 'IRC § 163(h); Form 1098 / Schedule A', 'Schedule A Line 8a', 'form1040')
    );
  }

  if (
    signals.hasCharitableContributions === true ||
    signals.hasPre2026CharitableCarryover === true ||
    (signals.hasNonItemizerCashCharitableContributions === true &&
      ruleset.nonItemizerCharitableCap.enabled.value)
  ) {
    addDocument(
      'CHARITABLE_RECEIPT',
      true,
      signals.wantsToItemizeDeductions === true || mfsSpouseItemizes
        ? ['SCH_A']
        : ['SCH_A', 'F1040'],
      'Charitable contribution acknowledgments and prior-year carryover records (Schedule A Lines 11-14 or Draft Line 12f).',
      ruleset.scheduleA.charitableCashAgiCeilingBps.authority
    );
  }

  if (
    signals.hasMedicalExpenses === true ||
    signals.hasPropertyOrStateLocalTaxes === true ||
    signals.hasSellerFinancedMortgageLine8b === true
  ) {
    addDocument(
      'PAYMENT_RECORD',
      false,
      ['SCH_A'],
      'Receipts and tax bills for medical expenses, state/local/property taxes, and seller-financed mortgage interest.',
      ruleset.scheduleA.saltBaseCapByStatus[signals.filingStatus ?? 'SINGLE'].authority
    );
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
    supported: blockedForms.length === 0,
    requiredForms,
    optionalForms,
    blockedForms,
    warnings,
    requiredDocuments,
    authorityRefs,
  };
}

/**
 * Builds declarative Wave 2B triggers for Schedule A, Schedule 1-A Part V Senior Deduction,
 * and Schedule 1-A Parts II-IV closed-world hard-stops.
 */
export function buildTier1ObbbaItemizedFormTriggers(
  taxYear: TaxYear = TAX_YEAR
): readonly DeclarativeFormTrigger[] {
  const ruleset = getRuleset(taxYear);
  const singleSaltThresh = ruleset.scheduleA.saltMagiThresholdByStatus.SINGLE.value;

  return [
    {
      triggerId: 'tier1_sch_a_itemized',
      formId: 'SCH_A',
      disposition: 'REQUIRED',
      signalPredicates: [
        'wantsToItemizeDeductions === true',
        "filingStatus === 'MFS' && spouseItemizes === true",
      ],
      reason:
        'Schedule A is required when itemized deductions are elected or when MFS spouse itemizes under IRC § 63(c)(6)(A).',
      authorityRef: ruleset.scheduleA.saltBaseCapByStatus.SINGLE.authority,
    },
    {
      triggerId: 'tier1_sch_a_optional_expenses',
      formId: 'SCH_A',
      disposition: 'OPTIONAL',
      signalPredicates: [
        'hasMortgageInterest1098 === true',
        'hasPropertyOrStateLocalTaxes === true',
        'hasCharitableContributions === true',
        'hasMedicalExpenses === true',
      ],
      reason:
        'Schedule A is conditionally attached when allowable itemized deductions exceed the standard deduction.',
      authorityRef: ruleset.scheduleA.saltBaseCapByStatus.SINGLE.authority,
    },
    {
      triggerId: 'tier1_sch_a_salt_phaseout_info',
      formId: 'SCH_A',
      disposition: 'WARNING',
      lintCode: 'INFO_SALT_CAP_PHASEOUT_APPLIED',
      signalPredicates: [
        `approximateAgiUsd > ${singleSaltThresh}`,
        'hasPropertyOrStateLocalTaxes === true || wantsToItemizeDeductions === true',
      ],
      reason: 'OBBBA 30% MAGI phaseout reduces the SALT cap down to the $10,000 / $5,000 floor.',
      authorityRef: ruleset.scheduleA.saltPhaseoutRateBps.authority,
    },
    {
      triggerId: 'tier1_sch1a_part5_senior_deduction',
      formId: 'SCH_1A',
      disposition: 'REQUIRED',
      signalPredicates: [
        "filingStatus !== 'MFS'",
        "ageBand === '65_or_older' || (filingStatus === 'MFJ' && spouseAgeBand === '65_or_older')",
        'hasValidSsnForSeniorDeduction !== false',
      ],
      reason:
        'Schedule 1-A Part V provides $6,000 per qualifying individual age 65+ ($12,000 MFJ) subject to 6% MAGI phaseout above $75k / $150k.',
      authorityRef: ruleset.seniorDeduction.enabled.authority,
    },
    {
      triggerId: 'gate_obbba_sch1a_parts_2_to_4',
      formId: 'SCH_1A',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_OBBBA_SCH1A_UNSUPPORTED',
      signalPredicates: [
        "hasW2Box12Codes includes 'TP' | 'TT'",
        "hasW2Box14Codes includes 'TTOC'",
        'claimsSelfEmployedTipsOrOvertimeOrAutoInterest === true',
      ],
      reason:
        'Schedule 1-A Parts II-IV (Tips TP/TTOC, Overtime TT, and Vehicle Loan Interest) are hard-stopped in Tier 1.',
      authorityRef: makeFormLineAuthority(
        taxYear,
        'P.L. 119-21 §§ 70201-70203; Schedule 1-A Parts II-IV',
        'Schedule 1-A Parts II-IV',
        'sch1a'
      ),
    },
  ];
}

/**
 * Performs branch-pruned missing-input analysis for Schedule A, Schedule 1-A Part V,
 * Draft Line 12f, and Schedule 1-A Parts II-IV hard-stops.
 */
export function getObbbaItemizedMissingInputs(
  partialReturn: Record<string, unknown>,
  signals?: ObbbaItemizedIntakeSignals
): MissingInputPlan {
  const rawYear = partialReturn.taxYear;
  const taxYear: TaxYear =
    rawYear === undefined ? TAX_YEAR : getRuleset(rawYear as TaxYear).taxYear;
  const ruleset = getRuleset(taxYear);

  const header = asRecord(partialReturn.header);
  const income = asRecord(partialReturn.income);
  const deductions = asRecord(partialReturn.deductions);
  const itemized = asRecord(deductions?.itemized);
  const seniorDeduction = asRecord(deductions?.seniorDeduction);
  const scopeTriggers = asRecord(partialReturn.scopeTriggers);

  const missingInputs: MissingInputItem[] = [];
  const prunedBranches: PrunedBranchNote[] = [];
  const blockedSet = new Set<HardStopLintCode>();
  const resolvedForms: FormId[] = ['F1040'];

  const filingStatus: FilingStatus | undefined = isFilingStatus(header?.filingStatus)
    ? header.filingStatus
    : signals?.filingStatus;
  const taxpayerAgeBand: AgeBand | undefined = isAgeBand(header?.taxpayerAgeBand)
    ? header.taxpayerAgeBand
    : signals?.ageBand;
  const spouseAgeBand: AgeBand | undefined = isAgeBand(header?.spouseAgeBand)
    ? header.spouseAgeBand
    : signals?.spouseAgeBand;

  const mfsSpouseItemizes =
    filingStatus === 'MFS' &&
    (header?.spouseItemizes === true || signals?.spouseItemizes === true);
  const deductionMethod =
    typeof deductions?.method === 'string' ? deductions.method : undefined;
  const wantsItemized =
    deductionMethod === 'ITEMIZED' ||
    mfsSpouseItemizes ||
    signals?.wantsToItemizeDeductions === true ||
    itemized !== undefined;

  // 1. Schedule A Itemized branch pruning & Line 8b lender ref enforcement
  if (!wantsItemized) {
    prunedBranches.push({
      branchId: 'schedule_a_itemized',
      prunedPointers: [
        '/deductions/itemized/medicalAndDentalExpensesCents',
        '/deductions/itemized/stateAndLocalIncomeOrSalesTaxCents',
        '/deductions/itemized/stateAndLocalRealEstateTaxCents',
        '/deductions/itemized/stateAndLocalPersonalPropertyTaxCents',
        '/deductions/itemized/mortgageInterestLine8aCents',
        '/deductions/itemized/mortgageInterestLine8bCents',
        '/deductions/itemized/line8b_lender_ref',
        '/deductions/itemized/mortgagePointsCents',
        '/deductions/itemized/investmentInterestCents',
        '/deductions/itemized/charitableCashCurrentYearCents',
        '/deductions/itemized/charitableNonCashCurrentYearCents',
        '/deductions/itemized/charitableCashPre2026CarryoverCents',
        '/deductions/itemized/charitableNonCashPre2026CarryoverCents',
        '/deductions/itemized/otherItemizedDeductionsCents',
      ],
      reason:
        'Schedule A itemized expense fields pruned because deductions.method is STANDARD and no itemization signal or MFS spouseItemizes flag is active.',
      authorityRef: ruleset.scheduleA.saltBaseCapByStatus[filingStatus ?? 'SINGLE'].authority,
    });
  } else {
    resolvedForms.push('SCH_A');

    const line8bCents = nonNegativeIntOrZero(itemized?.mortgageInterestLine8bCents);
    if (line8bCents > 0 || signals?.hasSellerFinancedMortgageLine8b === true) {
      if (line8bCents === 0 && signals?.hasSellerFinancedMortgageLine8b === true) {
        missingInputs.push({
          pointer: '/deductions/itemized/mortgageInterestLine8bCents',
          formId: 'SCH_A',
          sourceDocType: 'PAYMENT_RECORD',
          boxRef: 'Schedule A Line 8b',
          required: true,
          reason:
            'Seller-financed mortgage interest in cents is required when hasSellerFinancedMortgageLine8b is true.',
          authorityRef: makeFormLineAuthority(
            taxYear,
            'IRC § 163(h); Schedule A Line 8b',
            'Schedule A Line 8b',
            'form1040'
          ),
        });
      }
      if (!isOpaqueRef(itemized?.line8b_lender_ref)) {
        missingInputs.push({
          pointer: '/deductions/itemized/line8b_lender_ref',
          formId: 'SCH_A',
          sourceDocType: 'PAYMENT_RECORD',
          boxRef: 'Schedule A Line 8b Lender Ref',
          required: true,
          reason:
            'Schedule A Line 8b seller-financed mortgage interest requires an opaque line8b_lender_ref for external lender TIN and address hydration.',
          dependsOnPointers: ['/deductions/itemized/mortgageInterestLine8bCents'],
          authorityRef: makeFormLineAuthority(
            taxYear,
            'IRC § 163(h); Schedule A Line 8b Instructions',
            'Schedule A Line 8b',
            'form1040'
          ),
        });
      }
    } else {
      prunedBranches.push({
        branchId: 'schedule_a_line8b_lender',
        prunedPointers: ['/deductions/itemized/line8b_lender_ref'],
        reason: 'Schedule A Line 8b lender ref pruned because seller-financed mortgage interest is $0.',
        authorityRef: makeFormLineAuthority(
          taxYear,
          'Schedule A Line 8b Instructions',
          'Schedule A Line 8b',
          'form1040'
        ),
      });
    }

    if (signals?.hasMortgageInterest1098 === true && itemized?.mortgageInterestLine8aCents === undefined) {
      missingInputs.push({
        pointer: '/deductions/itemized/mortgageInterestLine8aCents',
        formId: 'SCH_A',
        sourceDocType: '1098',
        boxRef: '1098 Box 1 / Sch A Line 8a',
        required: true,
        reason: 'Form 1098 Box 1 mortgage interest is required when Form 1098 interest is signaled.',
        authorityRef: makeFormLineAuthority(
          taxYear,
          'IRC § 163(h); Form 1098 Box 1',
          'Schedule A Line 8a',
          'form1040'
        ),
      });
    }

    if (
      signals?.hasPropertyOrStateLocalTaxes === true &&
      itemized?.stateAndLocalIncomeOrSalesTaxCents === undefined &&
      itemized?.stateAndLocalRealEstateTaxCents === undefined &&
      itemized?.stateAndLocalPersonalPropertyTaxCents === undefined
    ) {
      missingInputs.push({
        pointer: '/deductions/itemized/stateAndLocalRealEstateTaxCents',
        formId: 'SCH_A',
        sourceDocType: '1098',
        boxRef: '1098 Box 10 / Sch A Line 5b',
        required: true,
        reason:
          'At least one state/local income, sales, real estate, or personal property tax amount is required when SALT expenses are signaled.',
        authorityRef: ruleset.scheduleA.saltBaseCapByStatus[filingStatus ?? 'SINGLE'].authority,
      });
    }
  }

  // 2. Non-itemizer Line 12f branch pruning when itemizing or MFS spouse itemizes
  if (deductionMethod === 'ITEMIZED' || mfsSpouseItemizes || !ruleset.nonItemizerCharitableCap.enabled.value) {
    prunedBranches.push({
      branchId: 'deductions_line12f_charitable',
      prunedPointers: [
        '/deductions/nonItemizerCashCharitableContributionsCents',
        '/deductions/qualifyingPublicCharityCashOnlyAttested',
      ],
      reason: mfsSpouseItemizes
        ? 'Line 12f non-itemizer charitable deduction is unavailable when MFS spouse itemizes.'
        : !ruleset.nonItemizerCharitableCap.enabled.value
          ? `Line 12f non-itemizer charitable deduction is disabled in TY ${taxYear}.`
          : 'Line 12f non-itemizer charitable deduction is unavailable when itemizing.',
      authorityRef: ruleset.nonItemizerCharitableCap.enabled.authority,
    });
  }

  // 3. Schedule 1-A Part V Senior Deduction branch pruning
  const isMfs = filingStatus === 'MFS';
  const taxpayer65Plus = taxpayerAgeBand === '65_or_older';
  const spouse65Plus = filingStatus === 'MFJ' && spouseAgeBand === '65_or_older';
  const zeroOutCeiling = getSeniorZeroOutCeilingUsd(filingStatus, taxYear);
  const aboveZeroCeiling =
    zeroOutCeiling !== null &&
    signals?.approximateAgiUsd !== undefined &&
    signals.approximateAgiUsd >= zeroOutCeiling;

  if (!ruleset.seniorDeduction.enabled.value || isMfs || (!taxpayer65Plus && !spouse65Plus) || aboveZeroCeiling) {
    prunedBranches.push({
      branchId: 'schedule_1a_part5_senior_deduction',
      prunedPointers: [
        '/deductions/seniorDeduction/hasValidSsnForSeniorDeduction',
        '/deductions/seniorDeduction/spouseHasValidSsnForSeniorDeduction',
      ],
      reason: isMfs
        ? 'Schedule 1-A Part V Senior Deduction is strictly ineligible ($0) for MFS filers.'
        : aboveZeroCeiling
          ? `Schedule 1-A Part V Senior Deduction is fully phased out at or above $${String(zeroOutCeiling)} MAGI.`
          : 'Schedule 1-A Part V Senior Deduction pruned because no qualifying filer is age 65_or_older.',
      authorityRef: ruleset.seniorDeduction.enabled.authority,
    });
  } else {
    resolvedForms.push('SCH_1A');
    if (taxpayer65Plus && typeof seniorDeduction?.hasValidSsnForSeniorDeduction !== 'boolean') {
      missingInputs.push({
        pointer: '/deductions/seniorDeduction/hasValidSsnForSeniorDeduction',
        formId: 'SCH_1A',
        required: false,
        reason:
          'Confirm valid SSN eligibility for primary taxpayer $6,000 Schedule 1-A Part V Senior Deduction (defaults to true).',
        dependsOnPointers: ['/header/taxpayerAgeBand'],
        authorityRef: ruleset.seniorDeduction.enabled.authority,
      });
    }
    if (spouse65Plus && typeof seniorDeduction?.spouseHasValidSsnForSeniorDeduction !== 'boolean') {
      missingInputs.push({
        pointer: '/deductions/seniorDeduction/spouseHasValidSsnForSeniorDeduction',
        formId: 'SCH_1A',
        required: false,
        reason:
          'Confirm valid SSN eligibility for MFJ spouse $6,000 Schedule 1-A Part V Senior Deduction (defaults to true).',
        dependsOnPointers: ['/header/filingStatus', '/header/spouseAgeBand'],
        authorityRef: ruleset.seniorDeduction.enabled.authority,
      });
    } else if (!spouse65Plus) {
      prunedBranches.push({
        branchId: 'schedule_1a_part5_spouse_senior',
        prunedPointers: ['/deductions/seniorDeduction/spouseHasValidSsnForSeniorDeduction'],
        reason: 'Spouse senior deduction SSN flag pruned when filingStatus is not MFJ or spouse is under 65.',
        authorityRef: ruleset.seniorDeduction.enabled.authority,
      });
    }
  }

  // 4. Hard-stop detection for OBBBA Schedule 1-A Parts II-IV
  const box12SignalCodes = normalizeCodes(signals?.hasW2Box12Codes);
  const box14SignalCodes = normalizeCodes(signals?.hasW2Box14Codes);
  if (
    box12SignalCodes.has('TP') ||
    box12SignalCodes.has('TT') ||
    box14SignalCodes.has('TTOC') ||
    signals?.claimsSelfEmployedTipsOrOvertimeOrAutoInterest === true ||
    scopeTriggers?.claimsSelfEmployedTipsDeduction === true ||
    scopeTriggers?.claimsOvertimeDeduction === true ||
    scopeTriggers?.claimsVehicleLoanInterestDeduction === true
  ) {
    blockedSet.add('ERR_OBBBA_SCH1A_UNSUPPORTED');
  }

  for (const rawSlip of asArray(income?.w2)) {
    const slip = asRecord(rawSlip);
    for (const rawBox12 of asArray(slip?.box12)) {
      const code = typeof asRecord(rawBox12)?.code === 'string'
        ? (asRecord(rawBox12)!.code as string).trim().toUpperCase()
        : '';
      if (code === 'TP' || code === 'TT') {
        blockedSet.add('ERR_OBBBA_SCH1A_UNSUPPORTED');
      }
    }
    for (const rawBox14 of asArray(slip?.box14)) {
      const code = typeof asRecord(rawBox14)?.code === 'string'
        ? (asRecord(rawBox14)!.code as string).trim().toUpperCase()
        : '';
      if (code === 'TTOC' || /^TTOC(?:[\s:_-]|$)/.test(code)) {
        blockedSet.add('ERR_OBBBA_SCH1A_UNSUPPORTED');
      }
    }
  }

  // 5. Closed-world Form 4952 hard-block check when Schedule A Line 9 investment interest > $0
  const rawInvestmentInterestCents = nonNegativeIntOrZero(itemized?.investmentInterestCents);
  if (rawInvestmentInterestCents > 0) {
    const interestSlips = asArray(income?.interest1099).map(asRecord);
    const dividendSlips = asArray(income?.dividends1099).map(asRecord);
    const taxableInterestDollars = roundCentsToDollars(
      addCents(
        ZERO_CENTS,
        ...interestSlips.map((slip) =>
          addCents(
            cents(nonNegativeIntOrZero(slip?.box1InterestIncomeCents)),
            cents(nonNegativeIntOrZero(slip?.box3UsSavingsBondsTreasuryCents))
          )
        )
      )
    );
    const ordinaryDividendsDollars = roundCentsToDollars(
      addCents(
        ZERO_CENTS,
        ...dividendSlips.map((slip) =>
          cents(nonNegativeIntOrZero(slip?.box1aOrdinaryDividendsCents))
        )
      )
    );
    const qualifiedDividendsDollars = roundCentsToDollars(
      addCents(
        ZERO_CENTS,
        ...dividendSlips.map((slip) =>
          cents(nonNegativeIntOrZero(slip?.box1bQualifiedDividendsCents))
        )
      )
    );
    const basicNiiDollars = addDollars(
      taxableInterestDollars,
      maxDollars(ZERO_DOLLARS, subDollars(ordinaryDividendsDollars, qualifiedDividendsDollars))
    );
    const rawInvestmentInterestDollars = roundCentsToDollars(cents(rawInvestmentInterestCents));
    const niitRecord = asRecord(partialReturn.niit);
    const hasOtherInvestmentExpenses =
      nonNegativeIntOrZero(niitRecord?.investmentExpensesAllocableToNiiCents) > 0;
    const hasPrivateActivityBondInterest = interestSlips.some(
      (slip) => nonNegativeIntOrZero(slip?.box9SpecifiedPrivateActivityBondInterestCents) > 0
    );

    if (
      rawInvestmentInterestDollars >= basicNiiDollars ||
      hasOtherInvestmentExpenses ||
      hasPrivateActivityBondInterest
    ) {
      blockedSet.add('ERR_UNSUPPORTED_COMPLEX_FORM');
    }
  }

  const activeBlockedCodes = HARD_STOP_LINT_CODES.filter((code) => blockedSet.has(code));

  return {
    taxYear,
    isCompleteForCalculation:
      missingInputs.every((item) => !item.required) && activeBlockedCodes.length === 0,
    activeBlockedCodes,
    missingInputs,
    resolvedForms,
    prunedBranches,
  };
}

/**
 * Returns authoritative Wave 2B rule fact cards (`salt_cap`, `sec68`, `charitable`, `senior_deduction`)
 * derived directly from `getRuleset(taxYear)`.
 */
export function getObbbaItemizedRuleFacts(
  query: RuleFactQuery = {},
  taxYear: TaxYear = TAX_YEAR
): RuleFactCard[] {
  const ruleset = getRuleset(taxYear);
  const cards: RuleFactCard[] = [];

  for (const status of FILING_STATUSES) {
    const baseCap = ruleset.scheduleA.saltBaseCapByStatus[status];
    const saltFloor = ruleset.scheduleA.saltFloorByStatus[status].value;
    const saltThresh = ruleset.scheduleA.saltMagiThresholdByStatus[status].value;
    const rateBps = ruleset.scheduleA.saltPhaseoutRateBps.value;

    cards.push({
      factId: `salt_cap_${taxYear}_${status.toLowerCase()}`,
      taxYear,
      topic: 'salt_cap',
      formId: 'SCH_A',
      filingStatus: status,
      title: `TY ${taxYear} Schedule A SALT Cap & Phaseout (${status})`,
      parameters: {
        baseCapDollars: baseCap.value,
        floorDollars: saltFloor,
        magiThresholdDollars: saltThresh,
        phaseoutRateBps: rateBps,
      },
      summary: `Base SALT cap $${baseCap.value.toLocaleString('en-US')} reduced by 30% of MAGI_SALT over $${saltThresh.toLocaleString('en-US')} down to $${saltFloor.toLocaleString('en-US')} floor.`,
      authorityRef: baseCap.authority,
    });

    const sec68Thresh = ruleset.scheduleA.sec68Bracket37ThresholdByStatus[status];
    cards.push({
      factId: `sec68_${taxYear}_${status.toLowerCase()}`,
      taxYear,
      topic: 'sec68',
      formId: 'SCH_A',
      filingStatus: status,
      title: `TY ${taxYear} IRC § 68 Top-Bracket 35% Cap (${status})`,
      parameters: {
        enabled: ruleset.scheduleA.sec68Enabled.value,
        reductionNumerator: ruleset.scheduleA.sec68ReductionNumerator.value,
        reductionDenominator: ruleset.scheduleA.sec68ReductionDenominator.value,
        bracket37ThresholdDollars: sec68Thresh.value,
      },
      summary: ruleset.scheduleA.sec68Enabled.value
        ? `Reduces itemized deductions by 2/37 of min(otherwiseAllowable, taxableIncomeBeforeItemized - $${sec68Thresh.value.toLocaleString('en-US')}).`
        : `IRC § 68 itemized deduction cap is disabled in TY ${taxYear}.`,
      authorityRef: ruleset.scheduleA.sec68Enabled.authority,
    });

    const seniorThresh = ruleset.seniorDeduction.magiThresholdByStatus[status];
    cards.push({
      factId: `senior_deduction_${taxYear}_${status.toLowerCase()}`,
      taxYear,
      topic: 'senior_deduction',
      formId: 'SCH_1A',
      filingStatus: status,
      title: `TY ${taxYear} Schedule 1-A Part V Senior Deduction (${status})`,
      parameters: {
        enabled: ruleset.seniorDeduction.enabled.value,
        eligible: seniorThresh.value !== null,
        amountPerQualifyingIndividualDollars:
          ruleset.seniorDeduction.amountPerQualifyingIndividualDollars.value,
        phaseoutRateBps: ruleset.seniorDeduction.phaseoutRateBps.value,
        ...(seniorThresh.value !== null ? { magiThresholdDollars: seniorThresh.value } : {}),
      },
      summary:
        seniorThresh.value === null
          ? 'MFS filers are strictly ineligible ($0) for the Schedule 1-A Part V Senior Deduction.'
          : `$${ruleset.seniorDeduction.amountPerQualifyingIndividualDollars.value.toLocaleString('en-US')} per qualifying age 65+ individual with valid SSN, phased out at 6% per individual above $${seniorThresh.value.toLocaleString('en-US')} MAGI.`,
      authorityRef: seniorThresh.authority,
    });
  }

  cards.push({
    factId: `charitable_sch_a_${taxYear}`,
    taxYear,
    topic: 'charitable',
    formId: 'SCH_A',
    title: `TY ${taxYear} Schedule A Charitable AGI Floor & Ceilings`,
    parameters: {
      agiFloorBps: ruleset.scheduleA.charitableAgiFloorBps.value,
      cashAgiCeilingBps: ruleset.scheduleA.charitableCashAgiCeilingBps.value,
      nonCashAgiCeilingBps: ruleset.scheduleA.charitableNonCashAgiCeilingBps.value,
      pre2026CarryoverExemptFromFloor: true,
      carryoverAddBackOnCeilingExceedance: true,
    },
    summary:
      ruleset.scheduleA.charitableAgiFloorBps.value > 0
        ? '0.5% AGI floor applies to current-year contributions (pre-2026 carryovers exempt); disallowed 0.5% slice carries forward under IRC § 170(d)(1)(C) only if gifts exceed 60%/30% AGI ceilings.'
        : '0% AGI charitable floor in TY 2025; subject to 60% cash / 30% non-cash AGI ceilings.',
    authorityRef: ruleset.scheduleA.charitableAgiFloorBps.authority,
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
