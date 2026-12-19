import {
  FILING_STATUSES,
  FORM1116_INCOME_CATEGORIES,
  TAX_YEAR,
  getRuleset,
  roundRationalHalfUp,
  wholeDollarsFromBigInt,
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

/** Extended intake signals covering Wave 4 Tier 3 Form 1116 Foreign Tax Credit discovery. */
export interface Tier3Ftc1116Signals extends IntakeSignals {
  readonly claimsForm1116Ftc?: boolean;
  readonly approximateForeignTaxesPaidUsd?: number;
  readonly allForeignIncomePassivePayeeStatements?: boolean;
  readonly hasPriorFtcCarryforwards?: boolean;
  readonly hasForeignGeneralOrBranchIncome?: boolean;
  readonly hasSanctionedSec901jCountryTax?: boolean;
  readonly electsForeignTaxDeductionInsteadOfCredit?: boolean;
  readonly electsDirectCreditSec904j?: boolean;
  readonly hasForeignQdOrLtcgOver20k?: boolean;
}

const SEC_901J_COUNTRY_SET: ReadonlySet<string> = new Set(['CU', 'IR', 'KP', 'SY']);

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

function isPositiveInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isSafeInteger(val) && val > 0;
}

function isFilingStatus(val: unknown): val is FilingStatus {
  return typeof val === 'string' && (FILING_STATUSES as readonly string[]).includes(val);
}

function isIncomeCategory(val: unknown): boolean {
  return (
    typeof val === 'string' && (FORM1116_INCOME_CATEGORIES as readonly string[]).includes(val)
  );
}

function isNonEmptyString(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

function isSanctionedCode(val: unknown): boolean {
  return typeof val === 'string' && SEC_901J_COUNTRY_SET.has(val.toUpperCase());
}

/**
 * Assesses Tier 3 Form 1116 Foreign Tax Credit discovery, IRC § 904(j) direct bypass
 * eligibility, Form 2555 scale-down, and deduction-vs-credit routing from zero-PII signals.
 */
export function assessTier3Ftc1116Intake(
  signals: Tier3Ftc1116Signals,
  taxYear: TaxYear = TAX_YEAR
): IntakeAssessment {
  const ruleset = getRuleset(taxYear);
  const status: FilingStatus = signals.filingStatus ?? 'SINGLE';
  const ftcRules = ruleset.foreignTaxCredit;
  const sec904jCap = ftcRules.sec904jDirectCreditCapByStatus[status].value;

  const requiredForms: FormRequirement[] = [];
  const requiredFormIds = new Set<FormId>();
  const optionalForms: FormRequirement[] = [];
  const optionalFormIds = new Set<FormId>();
  const blockedForms: BlockedFormNotice[] = [];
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

  const hasFtcSignal =
    signals.hasForeignTaxesPaid === true ||
    signals.claimsForm1116Ftc === true ||
    signals.hasPriorFtcCarryforwards === true ||
    signals.hasForeignGeneralOrBranchIncome === true ||
    (signals.approximateForeignTaxesPaidUsd ?? 0) > 0;

  if (!hasFtcSignal) {
    const authorityRefs = dedupeAuthorityRefs([
      ...requiredForms.map((f) => f.authorityRef),
      ...optionalForms.map((f) => f.authorityRef),
      ...warnings.map((w) => w.authorityRef),
      ...requiredDocuments.map((d) => d.authorityRef),
    ]);
    return {
      taxYear,
      supported: true,
      requiredForms,
      optionalForms,
      blockedForms,
      warnings,
      requiredDocuments,
      authorityRefs,
    };
  }

  // Foreign tax deduction elected instead of credit
  if (signals.electsForeignTaxDeductionInsteadOfCredit === true) {
    addRequiredForm(
      'SCH_A',
      'Foreign income taxes deducted under IRC § 164(a)(3) are reported as itemized deductions on Schedule A (instead of Form 1116 credit).',
      getFormAuthority(taxYear, 'SCH_A')
    );
    if (signals.claimsForm1116Ftc === true) {
      warnings.push({
        code: 'ERR_FORM_1116_DEDUCTION_AND_CREDIT_CONFLICT',
        severity: 'WARNING',
        formId: 'F1116',
        message:
          'Cannot simultaneously elect an itemized foreign tax deduction and claim the Foreign Tax Credit on Form 1116 for the same tax year.',
        authorityRef: makeFormLineAuthority(
          taxYear,
          'IRC §§ 275(a)(4), 901(a); Form 1116 Instructions',
          'Form 1116 / Schedule A',
          'form1040'
        ),
      });
    }
  } else {
    const approxTax = signals.approximateForeignTaxesPaidUsd;
    const electDirect = signals.electsDirectCreditSec904j ?? true;
    const canBypass904j =
      electDirect &&
      signals.allForeignIncomePassivePayeeStatements === true &&
      signals.hasPriorFtcCarryforwards !== true &&
      signals.hasForeignGeneralOrBranchIncome !== true &&
      signals.hasSanctionedSec901jCountryTax !== true &&
      signals.hasForeignEarnedIncomeOrPresence !== true &&
      approxTax !== undefined &&
      approxTax > 0 &&
      approxTax <= sec904jCap;

    if (canBypass904j) {
      addRequiredForm(
        'SCH_3',
        `IRC § 904(j) direct Foreign Tax Credit bypass (<= $${sec904jCap.toLocaleString('en-US')} for ${status}) flows directly to Schedule 3 Line 1 without Form 1116.`,
        ftcRules.sec904jDirectCreditCapByStatus[status].authority
      );
      warnings.push({
        code: 'INFO_FORM_1116_SEC904J_DIRECT_BYPASS',
        severity: 'INFO',
        formId: 'SCH_3',
        message: `Passive payee-statement foreign taxes <= $${sec904jCap.toLocaleString('en-US')} (${status}) qualify for IRC § 904(j) direct credit on Schedule 3 Line 1 without Form 1116.`,
        authorityRef: ftcRules.sec904jDirectCreditCapByStatus[status].authority,
      });
    } else {
      addRequiredForm(
        'F1116',
        'Form 1116 computes multi-basket Foreign Tax Credit limitations, Form 2555 Line 12 scale-downs, and 10-year FIFO carryovers.',
        makeFormLineAuthority(
          taxYear,
          'IRC §§ 901, 904; Form 1116 Instructions',
          'Form 1116',
          'form1040'
        )
      );
      addRequiredForm(
        'SCH_3',
        'Schedule 3 Line 1 carries allowable nonrefundable Foreign Tax Credit from Form 1116 before Schedule 8812 Credit Limit Worksheet A.',
        getFormAuthority(taxYear, 'SCH_3')
      );
    }

    if (signals.hasSanctionedSec901jCountryTax === true) {
      warnings.push({
        code: 'ERR_FORM_1116_SEC901J_SANCTIONED_COUNTRY',
        severity: 'WARNING',
        formId: 'F1116',
        message:
          'Foreign taxes paid or accrued to IRC § 901(j) sanctioned countries are disallowed for the Foreign Tax Credit.',
        authorityRef: makeFormLineAuthority(
          taxYear,
          'IRC § 901(j); Form 1116 Instructions',
          'Form 1116 Box e',
          'form1040'
        ),
      });
    }

    if (signals.hasForeignEarnedIncomeOrPresence === true) {
      warnings.push({
        code: 'INFO_FORM_1116_FORM2555_SCALEDOWN_APPLIED',
        severity: 'INFO',
        formId: 'F1116',
        message:
          'Foreign taxes attributable to Form 2555 excluded foreign earned income must be proportionally disallowed on Form 1116 Line 12 (IRC § 911(d)(6)).',
        authorityRef: makeFormLineAuthority(
          taxYear,
          'IRC § 911(d)(6); Form 1116 Line 12',
          'Form 1116 Line 12',
          'form1040'
        ),
      });
    }

    if (signals.hasPriorFtcCarryforwards === true) {
      warnings.push({
        code: 'INFO_FORM_1116_CARRYOVER_GENERATED',
        severity: 'INFO',
        formId: 'F1116',
        message: `Prior-year Form 1116 Schedule B carryforwards are tracked separately per basket using ${ftcRules.carryforwardYears.value}-year FIFO ordering.`,
        authorityRef: ftcRules.carryforwardYears.authority,
      });
    }

    if (signals.hasQualifyingChildrenOrDependents === true) {
      addOptionalForm(
        'SCH_8812',
        'Schedule 8812 Credit Limit Worksheet A runs AFTER Form 1116 / Schedule 3 Line 1 FTC.',
        getFormAuthority(taxYear, 'SCH_8812')
      );
    }
  }

  addDocument(
    '1099_INT',
    false,
    ['F1040', 'F1116', 'SCH_3'],
    'Form 1099-INT Box 6 foreign tax paid and Box 7 country code for passive-category FTC.',
    ftcRules.sec904jDirectCreditCapByStatus[status].authority
  );
  addDocument(
    '1099_DIV',
    false,
    ['F1040', 'F1116', 'SCH_3'],
    'Form 1099-DIV Box 7 foreign tax paid and Box 8 country code for passive-category FTC.',
    ftcRules.sec904jDirectCreditCapByStatus[status].authority
  );
  if (signals.hasForeignGeneralOrBranchIncome === true || signals.hasPriorFtcCarryforwards === true) {
    addDocument(
      'FOREIGN_ACCOUNT_STATEMENT',
      true,
      ['F1116'],
      'Foreign tax assessments, withholding statements, or prior-year Form 1116 Schedule B carryovers.',
      ftcRules.carryforwardYears.authority
    );
  }

  const authorityRefs = dedupeAuthorityRefs([
    ...requiredForms.map((f) => f.authorityRef),
    ...optionalForms.map((f) => f.authorityRef),
    ...warnings.map((w) => w.authorityRef),
    ...requiredDocuments.map((d) => d.authorityRef),
  ]);

  return {
    taxYear,
    supported: true,
    requiredForms,
    optionalForms,
    blockedForms,
    warnings,
    requiredDocuments,
    authorityRefs,
  };
}

/**
 * Builds declarative form-discovery and guardrail triggers for Wave 4 Tier 3 Form 1116
 * multi-basket Foreign Tax Credit, § 904(j) bypass, § 901(j), Form 2555 scale-down,
 * carryovers, and `Form 1116 -> Schedule 8812` ordering.
 */
export function buildTier3Ftc1116FormTriggers(
  taxYear: TaxYear = TAX_YEAR
): readonly DeclarativeFormTrigger[] {
  const ruleset = getRuleset(taxYear);
  const ftcRules = ruleset.foreignTaxCredit;
  const singleCap = ftcRules.sec904jDirectCreditCapByStatus.SINGLE.value;
  const mfjCap = ftcRules.sec904jDirectCreditCapByStatus.MFJ.value;
  const cfYears = ftcRules.carryforwardYears.value;
  const qdcgtwExempt = ftcRules.qdcgtwAdjustmentExemptForeignGainCapDollars.value;

  return [
    {
      triggerId: 'tier3_f1116_multi_basket',
      formId: 'F1116',
      disposition: 'REQUIRED',
      signalPredicates: [
        'claimsForm1116Ftc === true',
        'hasForeignGeneralOrBranchIncome === true',
        `approximateForeignTaxesPaidUsd > ${singleCap} (Single/HOH/MFS) or > ${mfjCap} (MFJ/QSS)`,
        'hasPriorFtcCarryforwards === true',
      ],
      reason: `Form 1116 isolates GENERAL, PASSIVE, and FOREIGN_BRANCH baskets, applies QDCGTW rate-differential adjustment when foreign QD/LTCG > $${qdcgtwExempt.toLocaleString('en-US')}, and limits FTC strictly against regular tax before NIIT and Form 8959.`,
      authorityRef: makeFormLineAuthority(
        taxYear,
        'IRC §§ 901, 904; Form 1116 Instructions',
        'Form 1116',
        'form1040'
      ),
    },
    {
      triggerId: 'tier3_f1116_sec904j_direct_bypass',
      formId: 'SCH_3',
      disposition: 'WARNING',
      lintCode: 'INFO_FORM_1116_SEC904J_DIRECT_BYPASS',
      signalPredicates: [
        'electsDirectCreditSec904j !== false',
        'allForeignIncomePassivePayeeStatements === true',
        'hasPriorFtcCarryforwards !== true',
        `approximateForeignTaxesPaidUsd <= ${singleCap} (Single/HOH/MFS) or <= ${mfjCap} (MFJ/QSS)`,
      ],
      reason: `Qualifying passive payee-statement foreign taxes up to $${singleCap} ($${mfjCap} MFJ/QSS) bypass Form 1116 and flow directly to Schedule 3 Line 1 under IRC § 904(j).`,
      authorityRef: ftcRules.sec904jDirectCreditCapByStatus.SINGLE.authority,
    },
    {
      triggerId: 'tier3_f1116_form2555_scaledown',
      formId: 'F1116',
      disposition: 'WARNING',
      lintCode: 'INFO_FORM_1116_FORM2555_SCALEDOWN_APPLIED',
      signalPredicates: [
        'hasForeignEarnedIncomeOrPresence === true',
        'form1116.baskets[*].items[*].isForeignEarnedIncomeSubjectTo2555Ind === true',
      ],
      reason:
        'IRC § 911(d)(6) scales down creditable foreign taxes on Form 1116 Line 12 in proportion to Form 2555 excluded foreign earned income.',
      authorityRef: makeFormLineAuthority(
        taxYear,
        'IRC § 911(d)(6); Form 1116 Instructions Line 12',
        'Form 1116 Line 12',
        'form1040'
      ),
    },
    {
      triggerId: 'tier3_f1116_sec901j_sanctioned',
      formId: 'F1116',
      disposition: 'WARNING',
      lintCode: 'ERR_FORM_1116_SEC901J_SANCTIONED_COUNTRY',
      signalPredicates: [
        'hasSanctionedSec901jCountryTax === true',
        'form1116.baskets[*].items[*].isSanctionedSec901jCountryInd === true',
        "foreignCountryCd in ['CU', 'IR', 'KP', 'SY']",
      ],
      reason:
        'Foreign taxes paid or accrued to IRC § 901(j) sanctioned countries are disallowed from Form 1116 Foreign Tax Credit.',
      authorityRef: makeFormLineAuthority(
        taxYear,
        'IRC § 901(j); Form 1116 Box e',
        'Form 1116 Box e',
        'form1040'
      ),
    },
    {
      triggerId: 'tier3_f1116_deduction_credit_conflict',
      formId: 'F1116',
      disposition: 'WARNING',
      lintCode: 'ERR_FORM_1116_DEDUCTION_AND_CREDIT_CONFLICT',
      signalPredicates: [
        'form1116.electDeductionInsteadOfCreditInd === true',
        'claimsForm1116Ftc === true || form1116.baskets.length > 0',
      ],
      reason:
        'IRC § 275(a)(4) prohibits claiming both an itemized foreign tax deduction and a Form 1116 Foreign Tax Credit in the same tax year.',
      authorityRef: makeFormLineAuthority(
        taxYear,
        'IRC §§ 275(a)(4), 901(a); Form 1116 Instructions',
        'Form 1116 / Schedule A',
        'form1040'
      ),
    },
    {
      triggerId: 'tier3_f1116_carryover_schedule_b',
      formId: 'F1116',
      disposition: 'WARNING',
      lintCode: 'INFO_FORM_1116_CARRYOVER_GENERATED',
      signalPredicates: [
        'hasPriorFtcCarryforwards === true',
        'form1116.totalExcessCreditCarryforwardOutDollars > 0',
      ],
      reason: `Unused Form 1116 foreign tax credits are tracked per basket with ${ftcRules.carrybackYears.value}-year carryback and ${cfYears}-year FIFO carryforward expiration rules.`,
      authorityRef: ftcRules.carryforwardYears.authority,
    },
    {
      triggerId: 'tier3_f1116_before_sch8812_ordering',
      formId: 'SCH_8812',
      disposition: 'OPTIONAL',
      signalPredicates: [
        'schedule3.line1ForeignTaxCreditDollars > 0',
        'hasQualifyingChildrenOrDependents === true',
      ],
      reason:
        'Form 1116 Foreign Tax Credit (Schedule 3 Line 1) reduces regular tax BEFORE Schedule 8812 Credit Limit Worksheet A computes allowable nonrefundable Child Tax Credit / ODC.',
      authorityRef: getFormAuthority(taxYear, 'SCH_8812'),
    },
  ];
}

/**
 * Performs deterministic branch-pruned missing-input resolution for `form1116`, emitting
 * exact RFC 6901 JSON Pointers for incomplete baskets, country items, and carryforwards.
 */
export function getTier3Ftc1116MissingInputs(
  partialReturn: Record<string, unknown>,
  signals?: Tier3Ftc1116Signals
): MissingInputPlan {
  const rawYear = partialReturn.taxYear;
  const taxYear: TaxYear =
    rawYear === undefined ? TAX_YEAR : getRuleset(rawYear as TaxYear).taxYear;
  const ruleset = getRuleset(taxYear);

  const header = asRecord(partialReturn.header);
  const income = asRecord(partialReturn.income);
  const form1116 = asRecord(partialReturn.form1116);
  const scopeTriggers = asRecord(partialReturn.scopeTriggers);

  const filingStatus: FilingStatus = isFilingStatus(header?.filingStatus)
    ? header.filingStatus
    : (signals?.filingStatus ?? 'SINGLE');

  const ftcRules = ruleset.foreignTaxCredit;
  const sec904jCap = ftcRules.sec904jDirectCreditCapByStatus[filingStatus].value;
  const f1116Auth = makeFormLineAuthority(
    taxYear,
    'IRC §§ 901, 904; Form 1116 Instructions',
    'Form 1116',
    'form1040'
  );

  const missingInputs: MissingInputItem[] = [];
  const prunedBranches: PrunedBranchNote[] = [];
  const activeBlockedCodes: HardStopLintCode[] = [];
  const resolvedFormSet = new Set<FormId>(['F1040']);

  // Inspect payee statements for § 904(j) auto-synthesis & direct bypass pruning.
  let payeeTaxCentsBig = 0n;
  let payeeHasSanctioned = false;
  for (const rawSlip of asArray(income?.interest1099)) {
    const slip = asRecord(rawSlip);
    const tax = slip?.box6ForeignTaxPaidCents;
    if (isPositiveInt(tax)) {
      payeeTaxCentsBig += BigInt(tax);
      if (isSanctionedCode(slip?.foreignCountryCd)) {
        payeeHasSanctioned = true;
      }
    }
  }
  for (const rawSlip of asArray(income?.dividends1099)) {
    const slip = asRecord(rawSlip);
    const tax = slip?.box7ForeignTaxPaidCents;
    if (isPositiveInt(tax)) {
      payeeTaxCentsBig += BigInt(tax);
      if (isSanctionedCode(slip?.foreignCountryCd)) {
        payeeHasSanctioned = true;
      }
    }
  }
  const payeeTaxDollars = wholeDollarsFromBigInt(roundRationalHalfUp(payeeTaxCentsBig, 100n));

  // Branch 1: Deduction elected instead of credit.
  if (
    form1116?.electDeductionInsteadOfCreditInd === true ||
    signals?.electsForeignTaxDeductionInsteadOfCredit === true
  ) {
    resolvedFormSet.add('SCH_A');
    prunedBranches.push({
      branchId: 'tier3_form_1116_deduction_elected',
      prunedPointers: ['/form1116/baskets'],
      reason:
        'Form 1116 credit basket inputs pruned because foreign tax deduction (IRC § 164(a)(3)) is elected instead of credit.',
      authorityRef: f1116Auth,
    });
    return {
      taxYear,
      isCompleteForCalculation: true,
      activeBlockedCodes,
      missingInputs,
      resolvedForms: Array.from(resolvedFormSet),
      prunedBranches,
    };
  }

  const baskets = asArray(form1116?.baskets);
  const explicitFtcActive =
    baskets.length > 0 ||
    signals?.claimsForm1116Ftc === true ||
    scopeTriggers?.claimsForm1116Ftc === true ||
    signals?.hasForeignGeneralOrBranchIncome === true ||
    signals?.hasPriorFtcCarryforwards === true;

  const hasAnyFtcSignal =
    explicitFtcActive ||
    payeeTaxCentsBig > 0n ||
    signals?.hasForeignTaxesPaid === true ||
    (signals?.approximateForeignTaxesPaidUsd ?? 0) > 0;

  // Branch 2: No FTC signal at all.
  if (!hasAnyFtcSignal) {
    prunedBranches.push({
      branchId: 'tier3_form_1116_ftc',
      prunedPointers: [
        '/form1116/electDirectCreditSec904jInd',
        '/form1116/electDeductionInsteadOfCreditInd',
        '/form1116/baskets',
      ],
      reason:
        'Form 1116 Foreign Tax Credit branch pruned when no foreign taxes paid, carryforwards, or Form 1116 triggers are present.',
      authorityRef: f1116Auth,
    });
    return {
      taxYear,
      isCompleteForCalculation: true,
      activeBlockedCodes,
      missingInputs,
      resolvedForms: Array.from(resolvedFormSet),
      prunedBranches,
    };
  }

  // Branch 3: § 904(j) direct credit bypass satisfied purely by payee statements.
  const electDirect =
    typeof form1116?.electDirectCreditSec904jInd === 'boolean'
      ? form1116.electDirectCreditSec904jInd
      : (signals?.electsDirectCreditSec904j ?? true);

  if (
    electDirect &&
    baskets.length === 0 &&
    !explicitFtcActive &&
    !payeeHasSanctioned &&
    payeeTaxDollars > 0 &&
    payeeTaxDollars <= sec904jCap
  ) {
    resolvedFormSet.add('SCH_3');
    prunedBranches.push({
      branchId: 'tier3_form_1116_sec904j_bypass',
      prunedPointers: ['/form1116/baskets'],
      reason: `Form 1116 baskets pruned because passive payee-statement foreign taxes ($${payeeTaxDollars}) qualify for IRC § 904(j) direct credit bypass (<= $${sec904jCap} for ${filingStatus}).`,
      authorityRef: ftcRules.sec904jDirectCreditCapByStatus[filingStatus].authority,
    });
    return {
      taxYear,
      isCompleteForCalculation: true,
      activeBlockedCodes,
      missingInputs,
      resolvedForms: Array.from(resolvedFormSet),
      prunedBranches,
    };
  }

  // Branch 4: Full Form 1116 basket validation.
  resolvedFormSet.add('F1116');
  resolvedFormSet.add('SCH_3');

  if (baskets.length === 0 && payeeTaxCentsBig === 0n) {
    missingInputs.push({
      pointer: '/form1116/baskets',
      formId: 'F1116',
      sourceDocType: 'FOREIGN_ACCOUNT_STATEMENT',
      boxRef: 'Form 1116 Part I–II',
      required: true,
      reason:
        'At least one Form 1116 category basket (GENERAL, PASSIVE, or FOREIGN_BRANCH) with country income and foreign tax items is required.',
      authorityRef: f1116Auth,
    });
  }

  baskets.forEach((rawBasket, bIdx) => {
    const basket = asRecord(rawBasket);
    const basketPtr = `/form1116/baskets/${bIdx}`;
    if (!isIncomeCategory(basket?.incomeCategoryCd)) {
      missingInputs.push({
        pointer: `${basketPtr}/incomeCategoryCd`,
        formId: 'F1116',
        boxRef: 'Form 1116 Category Checkboxes',
        required: true,
        reason:
          'Specify the Form 1116 income category basket (GENERAL, PASSIVE, or FOREIGN_BRANCH).',
        authorityRef: f1116Auth,
      });
    }

    const items = asArray(basket?.items);
    if (items.length === 0) {
      missingInputs.push({
        pointer: `${basketPtr}/items`,
        formId: 'F1116',
        sourceDocType: 'FOREIGN_ACCOUNT_STATEMENT',
        boxRef: 'Form 1116 Part I Column A',
        required: true,
        reason: 'At least one country-level foreign income and tax item is required per basket.',
        authorityRef: f1116Auth,
      });
    }

    items.forEach((rawItem, iIdx) => {
      const item = asRecord(rawItem);
      const itemPtr = `${basketPtr}/items/${iIdx}`;
      if (!isNonEmptyString(item?.foreignCountryCd)) {
        missingInputs.push({
          pointer: `${itemPtr}/foreignCountryCd`,
          formId: 'F1116',
          boxRef: 'Form 1116 Line i',
          required: true,
          reason: 'ISO-2 foreign country code is required for Form 1116 sourcing and § 901(j) check.',
          authorityRef: f1116Auth,
        });
      }
      if (!isNonNegativeInt(item?.grossForeignIncomeCents)) {
        missingInputs.push({
          pointer: `${itemPtr}/grossForeignIncomeCents`,
          formId: 'F1116',
          boxRef: 'Form 1116 Line 1a',
          required: true,
          reason: 'Gross foreign-source income in integer cents is required for Form 1116 Line 1a.',
          authorityRef: f1116Auth,
        });
      }
      if (!isNonNegativeInt(item?.foreignTaxesPaidOrAccruedCents)) {
        missingInputs.push({
          pointer: `${itemPtr}/foreignTaxesPaidOrAccruedCents`,
          formId: 'F1116',
          boxRef: 'Form 1116 Part II',
          required: true,
          reason:
            'Foreign taxes paid or accrued in integer cents are required for Form 1116 Part II.',
          authorityRef: f1116Auth,
        });
      }
      if (!isNonNegativeInt(item?.definitelyRelatedDeductionsCents)) {
        missingInputs.push({
          pointer: `${itemPtr}/definitelyRelatedDeductionsCents`,
          formId: 'F1116',
          boxRef: 'Form 1116 Line 2',
          required: false,
          reason:
            'Optional definitely related deductions in cents reducing basket foreign taxable income (defaults to 0).',
          authorityRef: f1116Auth,
        });
      }
      if (!isNonNegativeInt(item?.grossForeignQualifiedDividendsAndLtcgCents)) {
        missingInputs.push({
          pointer: `${itemPtr}/grossForeignQualifiedDividendsAndLtcgCents`,
          formId: 'F1116',
          boxRef: 'Form 1116 Line 1a (QDCGTW)',
          required: false,
          reason:
            'Optional foreign qualified dividends and LTCG in cents for Treas. Reg. § 1.904(b)-1 rate-differential adjustment (defaults to 0).',
          authorityRef: ftcRules.qdcgtwAdjustmentExemptForeignGainCapDollars.authority,
        });
      }
    });

    asArray(basket?.priorCarryforwards).forEach((rawCf, cfIdx) => {
      const cf = asRecord(rawCf);
      const cfPtr = `${basketPtr}/priorCarryforwards/${cfIdx}`;
      if (!isPositiveInt(cf?.originTaxYear)) {
        missingInputs.push({
          pointer: `${cfPtr}/originTaxYear`,
          formId: 'F1116',
          boxRef: 'Form 1116 Schedule B',
          required: true,
          reason: 'Origin tax year is required to evaluate 10-year FIFO carryover expiration.',
          authorityRef: ftcRules.carryforwardYears.authority,
        });
      }
      if (!isNonNegativeInt(cf?.remainingCarryforwardCents)) {
        missingInputs.push({
          pointer: `${cfPtr}/remainingCarryforwardCents`,
          formId: 'F1116',
          boxRef: 'Form 1116 Schedule B',
          required: true,
          reason: 'Remaining carryforward balance in integer cents is required per origin year.',
          authorityRef: ftcRules.carryforwardYears.authority,
        });
      }
    });
  });

  return {
    taxYear,
    isCompleteForCalculation: missingInputs.every((item) => !item.required),
    activeBlockedCodes,
    missingInputs,
    resolvedForms: Array.from(resolvedFormSet),
    prunedBranches,
  };
}

/**
 * Returns authoritative Wave 4 Tier 3 rule fact cards for topic `'ftc'` (`Form 1116`)
 * derived directly from `getRuleset(taxYear)`.
 */
export function getTier3Ftc1116RuleFacts(
  query: RuleFactQuery = {},
  taxYear: TaxYear = TAX_YEAR
): RuleFactCard[] {
  const ruleset = getRuleset(taxYear);
  const ftcRules = ruleset.foreignTaxCredit;
  const cards: RuleFactCard[] = [];

  for (const status of FILING_STATUSES) {
    const cap = ftcRules.sec904jDirectCreditCapByStatus[status];
    cards.push({
      factId: `ftc_${taxYear}_${status.toLowerCase()}`,
      taxYear,
      topic: 'ftc',
      formId: 'F1116',
      filingStatus: status,
      title: `TY ${taxYear} Form 1116 Foreign Tax Credit (${status})`,
      parameters: {
        sec904jDirectCreditCapDollars: cap.value,
        carrybackYears: ftcRules.carrybackYears.value,
        carryforwardYears: ftcRules.carryforwardYears.value,
        qdcgtwAdjustmentExemptForeignGainCapDollars:
          ftcRules.qdcgtwAdjustmentExemptForeignGainCapDollars.value,
        topOrdinaryRateBps: ftcRules.topOrdinaryRateBps.value,
      },
      summary: `IRC § 904(j) direct Schedule 3 Line 1 bypass up to $${cap.value.toLocaleString('en-US')} (${status}); ${ftcRules.carrybackYears.value}-year carryback and ${ftcRules.carryforwardYears.value}-year FIFO carryforward; $${ftcRules.qdcgtwAdjustmentExemptForeignGainCapDollars.value.toLocaleString('en-US')} foreign QD/LTCG adjustment exemption.`,
      authorityRef: cap.authority,
    });
  }

  cards.push({
    factId: `ftc_${taxYear}_cross_form_rules`,
    taxYear,
    topic: 'ftc',
    formId: 'F1116',
    title: `TY ${taxYear} Form 1116 Baskets, Ordering & Cross-Form Rules`,
    parameters: {
      isolatedBaskets: FORM1116_INCOME_CATEGORIES.join(','),
      seniorDeductionLine18AddBack: true,
      appliedBeforeSchedule8812: true,
      cannotOffsetNiitOrAddlMedicare: true,
      form2555Line12ScaleDown: true,
      sec901jSanctionedCountriesDisallowed: true,
    },
    summary:
      'Separate GENERAL, PASSIVE, and FOREIGN_BRANCH baskets (carryovers never cross baskets); adds back Schedule 1-A Part V Senior Deduction to Line 18; applies strictly against regular tax BEFORE Schedule 8812 Credit Limit Worksheet A and never against Form 8960 NIIT or Form 8959.',
    authorityRef: ftcRules.carryforwardYears.authority,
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
