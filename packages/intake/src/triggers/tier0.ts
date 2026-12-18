import {
  getRuleset,
  TAX_YEAR,
  type AgeBand,
  type AuthorityRef,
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
  SourceDocumentRequirement,
  SourceDocumentType,
} from '../types.js';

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

function isEitcChildlessAgeEligible(
  ageBand: AgeBand | undefined,
  spouseAgeBand: AgeBand | undefined,
  filingStatus: IntakeSignals['filingStatus']
): boolean {
  const isWithin25to64 = (band: AgeBand | undefined): boolean =>
    band === undefined || band === '24_to_54' || band === '55_to_64';

  if (filingStatus === 'MFJ') {
    return isWithin25to64(ageBand) || isWithin25to64(spouseAgeBand);
  }
  return isWithin25to64(ageBand);
}

/**
 * Performs deterministic Tier 0 form discovery, source-document triage,
 * and closed-world scope gating over zero-PII `IntakeSignals`.
 */
export function assessIntake(
  signals: IntakeSignals,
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

  // 1. Core Form 1040 vs. Form 1040-NR / Dual-Status hard stop
  const isNonresidentOrDual =
    signals.residencyStatus === 'NRA' ||
    signals.residencyStatus === 'DUAL_STATUS' ||
    signals.hasForm8840Or8843Or8854 === true;

  if (isNonresidentOrDual) {
    addBlockedForm(
      'F1040NR',
      'ERR_1040NR_OR_DUAL_STATUS',
      'Nonresident alien, dual-status year, or Form 8840/8843/8854 treaty/exempt filing requires Form 1040-NR or paper dual-status return.',
      getFormAuthority(taxYear, 'F1040NR')
    );
  } else {
    addRequiredForm(
      'F1040',
      'Primary U.S. Individual Income Tax Return for U.S. citizens and resident aliens.',
      getFormAuthority(taxYear, 'F1040')
    );
  }

  // 2. Schedule B & Schedule 3 Tier 0 triggers
  const hasForeignAccountSignal =
    signals.hasForeignFinancialAccounts === true ||
    (signals.maxForeignAccountAggregateUsd ?? 0) > 0;

  if (
    signals.aggregateInterestOrDividendsOver1500Usd === true ||
    hasForeignAccountSignal ||
    signals.hasForeignTrustOrLargeGift === true
  ) {
    addRequiredForm(
      'SCH_B',
      `Required when taxable interest or ordinary dividends exceed $${ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value} or foreign accounts/trusts are present (Part III).`,
      ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.authority
    );
  } else if (signals.hasInterestOrDividends === true) {
    addOptionalForm(
      'SCH_B',
      `Attached only if aggregate taxable interest or ordinary dividends exceed $${ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value}.`,
      ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.authority
    );
  }

  if (signals.hasExtensionPayment === true || signals.hasMultipleW2Employers === true) {
    addRequiredForm(
      'SCH_3',
      'Required for Form 4868 extension payments (Part II Line 10) or multi-employer excess Social Security withholding (Part II Line 11).',
      getFormAuthority(taxYear, 'SCH_3')
    );
  } else if (signals.hasW2Wages === true) {
    addOptionalForm(
      'SCH_3',
      'Required only if extension payments or multi-employer excess OASDI withholding apply.',
      ruleset.payroll.oasdiMaxEmployeeWithholdingCents.authority
    );
  }

  // 3. PFIC (Form 8621) -> ERR_PFIC_8621_REQUIRED
  const pficThresholdUsd = signals.filingStatus === 'MFJ' ? 50_000 : 25_000;
  const triggersPfic =
    signals.hasPficSaleOrDistribution === true ||
    signals.hasActivePficElection === true ||
    (signals.hasForeignPooledFundPfic === true &&
      (signals.aggregatePficValueUsd === undefined ||
        signals.aggregatePficValueUsd > pficThresholdUsd));

  if (triggersPfic) {
    addBlockedForm(
      'F8621',
      'ERR_PFIC_8621_REQUIRED',
      `PFIC reporting (Form 8621) is triggered above $${pficThresholdUsd.toLocaleString('en-US')} aggregate value or on sale/distribution/election and is out of V1 scope.`,
      getFormAuthority(taxYear, 'F8621')
    );
  }

  // 4. Foreign Entities / Trusts / Large Foreign Gifts -> ERR_INTL_ENTITY_OR_GIFT
  if (signals.hasScheduleK1OrForeignEntity === true) {
    addBlockedForm(
      'F5471',
      'ERR_INTL_ENTITY_OR_GIFT',
      'Foreign corporation ownership/control reporting (Form 5471) is out of scope.',
      getFormAuthority(taxYear, 'F5471')
    );
    addBlockedForm(
      'F8865',
      'ERR_INTL_ENTITY_OR_GIFT',
      'Foreign partnership reporting (Form 8865) is out of scope.',
      getFormAuthority(taxYear, 'F8865')
    );
    addBlockedForm(
      'F3520',
      'ERR_INTL_ENTITY_OR_GIFT',
      'Foreign trust or large foreign gift reporting (Form 3520) is out of scope.',
      getFormAuthority(taxYear, 'F3520')
    );
  }

  if (signals.ownsForeignCorporationOrPartnership === true) {
    addBlockedForm(
      'F5471',
      'ERR_INTL_ENTITY_OR_GIFT',
      'Foreign corporation ownership reporting (Form 5471) is out of scope.',
      getFormAuthority(taxYear, 'F5471')
    );
    addBlockedForm(
      'F8865',
      'ERR_INTL_ENTITY_OR_GIFT',
      'Foreign partnership reporting (Form 8865) is out of scope.',
      getFormAuthority(taxYear, 'F8865')
    );
  }

  if (signals.hasForeignTrustOrLargeGift === true) {
    addBlockedForm(
      'F3520',
      'ERR_INTL_ENTITY_OR_GIFT',
      'Foreign trust transactions or large foreign gifts (Form 3520) are out of scope.',
      getFormAuthority(taxYear, 'F3520')
    );
  }

  // 5. Kiddie Tax (Form 8615 / Form 8814) -> ERR_KIDDIE_TAX_UNSUPPORTED
  if (signals.electsForm8814 === true) {
    addBlockedForm(
      'F8814',
      'ERR_KIDDIE_TAX_UNSUPPORTED',
      'Parent election to report child interest and dividends (Form 8814) is out of scope.',
      getFormAuthority(taxYear, 'F8814')
    );
  }

  const kiddieThresholdUsd = ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.value;
  const isKiddieAge =
    signals.ageBand === 'under_19' ||
    (signals.ageBand === '19_to_23' &&
      signals.isFullTimeStudent === true &&
      signals.earnedIncomeExceedsHalfSupport !== true);
  const hasUnearnedOverKiddieThreshold =
    signals.hasUnearnedIncomeOverKiddieThreshold === true ||
    (signals.unearnedIncomeUsd !== undefined && signals.unearnedIncomeUsd > kiddieThresholdUsd);

  if (
    isKiddieAge &&
    signals.filingStatus !== 'MFJ' &&
    signals.hasLivingParent !== false &&
    hasUnearnedOverKiddieThreshold
  ) {
    addBlockedForm(
      'F8615',
      'ERR_KIDDIE_TAX_UNSUPPORTED',
      `Kiddie Tax (Form 8615) applies when unearned income exceeds $${kiddieThresholdUsd} for an under-19 filer or qualifying full-time student under 24.`,
      ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.authority
    );
  }

  // 6. Earned Income Credit (Schedule EIC) -> ERR_EIC_ELIGIBLE_UNSUPPORTED
  const canEvaluateEitc =
    signals.filingStatus !== 'MFS' &&
    signals.hasForeignEarnedIncomeOrPresence !== true &&
    signals.canBeClaimedAsDependent !== true;

  if (canEvaluateEitc) {
    let eitcTriggered = signals.potentiallyEitcEligible === true;

    if (!eitcTriggered && signals.earnedIncomeUsd !== undefined && signals.earnedIncomeUsd > 0) {
      const childCount =
        signals.qualifyingChildrenCount ??
        (signals.hasQualifyingChildrenOrDependents === true ? 1 : 0);
      const bucket = Math.min(3, Math.max(0, childCount)) as 0 | 1 | 2 | 3;
      const maxAgi =
        signals.filingStatus === 'MFJ'
          ? ruleset.scopeGates.eitc.maxAgiMfjDollars.value[bucket]
          : ruleset.scopeGates.eitc.maxAgiSingleOrHohOrQssDollars.value[bucket];
      const maxInv = ruleset.scopeGates.eitc.investmentIncomeLimitDollars.value;
      const agiUsd = signals.approximateAgiUsd ?? signals.earnedIncomeUsd;
      const invUsd = signals.investmentIncomeUsd ?? 0;
      const ageOk =
        bucket > 0 ||
        isEitcChildlessAgeEligible(signals.ageBand, signals.spouseAgeBand, signals.filingStatus);

      if (ageOk && invUsd <= maxInv && agiUsd <= maxAgi) {
        eitcTriggered = true;
      }
    }

    if (eitcTriggered) {
      addBlockedForm(
        'SCH_EIC',
        'ERR_EIC_ELIGIBLE_UNSUPPORTED',
        'Earned Income Credit (Form 1040 Line 27 / Schedule EIC) eligibility detected and is out of V1 scope.',
        ruleset.scopeGates.eitc.investmentIncomeLimitDollars.authority
      );
    }
  }

  // 7. ACA Marketplace Coverage (Form 8962 / 1095-A) -> ERR_ACA_8962_UNSUPPORTED
  if (signals.hasMarketplaceCoverage1095A === true || signals.hasForm1095A === true) {
    addBlockedForm(
      'F8962',
      'ERR_ACA_8962_UNSUPPORTED',
      'Health Insurance Marketplace coverage (Form 1095-A / Form 8962 Premium Tax Credit reconciliation) is hard-stopped in V1.',
      getFormAuthority(taxYear, 'F8962')
    );
  }

  // 8. OBBBA Schedule 1-A Worker / Auto / Senior Deductions -> ERR_OBBBA_SCH1A_UNSUPPORTED
  const hasObbbaW2Codes =
    box12Codes.has('TP') || box12Codes.has('TT') || box14Codes.has('TTOC');

  if (
    hasObbbaW2Codes ||
    signals.claimsSelfEmployedTipsOrOvertimeOrAutoInterest === true ||
    signals.claimsSeniorDeductionSchedule1A === true
  ) {
    addBlockedForm(
      'SCH_1A',
      'ERR_OBBBA_SCH1A_UNSUPPORTED',
      'Schedule 1-A OBBBA deductions (W-2 Box 12 TP/TT, Box 14 TTOC, auto loan interest, or Senior Deduction) are gated until Tier 1/4 implementation.',
      getFormAuthority(taxYear, 'SCH_1A')
    );
  }

  // 9. Complex Out-of-Scope Tier 1-4 Forms -> ERR_UNSUPPORTED_COMPLEX_FORM
  if (signals.hasSelfEmploymentIncome === true) {
    addBlockedForm(
      'SCH_C',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Self-employment trade or business income (Schedule C) requires Tier 1 support.',
      getFormAuthority(taxYear, 'SCH_C')
    );
    addBlockedForm(
      'SCH_SE',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Self-employment tax (Schedule SE) requires Tier 1 support.',
      getFormAuthority(taxYear, 'SCH_SE')
    );
    addBlockedForm(
      'F8995',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Qualified Business Income deduction (Form 8995 / 8995-A) requires Tier 1 support.',
      getFormAuthority(taxYear, 'F8995')
    );
  }

  if (signals.hasCapitalAssetSales === true) {
    addBlockedForm(
      'SCH_D',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Capital gains and losses (Schedule D) require Tier 1 support.',
      getFormAuthority(taxYear, 'SCH_D')
    );
    addBlockedForm(
      'F8949',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Sales and other dispositions of capital assets (Form 8949) require Tier 1 support.',
      getFormAuthority(taxYear, 'F8949')
    );
  }

  if (signals.hasRentalRealEstate === true) {
    addBlockedForm(
      'SCH_E',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Rental real estate and royalty income/loss (Schedule E) requires Tier 2 support.',
      getFormAuthority(taxYear, 'SCH_E')
    );
    addBlockedForm(
      'F8582',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Passive activity loss limitations (Form 8582) require Tier 2 support.',
      getFormAuthority(taxYear, 'F8582')
    );
  }

  if (signals.hasRetirementDistributions === true) {
    addBlockedForm(
      'F5329',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Form 1099-R retirement distributions and additional tax checks (Form 5329) require Tier 1/4 support.',
      getFormAuthority(taxYear, 'F5329')
    );
    addBlockedForm(
      'F8606',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Nondeductible IRA basis / Backdoor Roth pro-rata tracking (Form 8606) requires Tier 3 support.',
      getFormAuthority(taxYear, 'F8606')
    );
  }

  if (signals.hasHsaActivity === true || box12Codes.has('W')) {
    addBlockedForm(
      'F8889',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Health Savings Account activity or W-2 Box 12 code W employer contributions (Form 8889) require Tier 1 support.',
      getFormAuthority(taxYear, 'F8889')
    );
  }

  if (
    signals.hasQualifyingChildrenOrDependents === true ||
    (signals.qualifyingChildrenCount ?? 0) > 0
  ) {
    addBlockedForm(
      'SCH_8812',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Qualifying child and dependent credits (Schedule 8812) require Tier 1 support.',
      getFormAuthority(taxYear, 'SCH_8812')
    );
  }

  if (signals.hasForeignEarnedIncomeOrPresence === true) {
    addBlockedForm(
      'F2555',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Foreign Earned Income Exclusion and physical presence tracking (Form 2555) require Tier 3 support.',
      getFormAuthority(taxYear, 'F2555')
    );
  }

  if (signals.hasForeignTaxesPaid === true) {
    addBlockedForm(
      'F1116',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Foreign Tax Credit computation and § 904(j) checks (Form 1116) require Tier 3 support.',
      getFormAuthority(taxYear, 'F1116')
    );
  }

  if (signals.wantsToItemizeDeductions === true) {
    addBlockedForm(
      'SCH_A',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Itemized deductions (Schedule A) require Tier 1 support.',
      getFormAuthority(taxYear, 'SCH_A')
    );
  }

  if (signals.hasScheduleK1OrForeignEntity === true || signals.hasScheduleK1 === true) {
    addBlockedForm(
      'SCH_K1',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Partner, S-Corp, or Estate/Trust Schedule K-1 reporting is out of scope.',
      getFormAuthority(taxYear, 'SCH_K1')
    );
  }

  if (signals.hasForm8938SpecifiedForeignAssets === true) {
    addBlockedForm(
      'F8938',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Statement of Specified Foreign Financial Assets (Form 8938) requires Tier 3 support.',
      getFormAuthority(taxYear, 'F8938')
    );
  }

  // 10. Non-blocking Warnings & Informational Notices
  const fbarRequired =
    signals.hasForeignFinancialAccounts === true ||
    (signals.maxForeignAccountAggregateUsd ?? 0) > 10_000;

  if (fbarRequired) {
    warnings.push({
      code: 'WARN_FBAR_REQUIRED',
      severity: 'WARNING',
      formId: 'FINCEN_114',
      message:
        'Foreign financial account signals or aggregate balance > $10,000 require separate FinCEN Form 114 (FBAR) filing and Schedule B Part III disclosure.',
      authorityRef: getFormAuthority(taxYear, 'FINCEN_114'),
    });
  }

  if (signals.filingStatus === 'MFS' && signals.spouseItemizes === true) {
    warnings.push({
      code: 'INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED',
      severity: 'INFO',
      formId: 'F1040',
      message:
        'Married Filing Separately with spouse itemizing sets standard deduction to $0 under IRC § 63(c)(6)(A).',
      authorityRef: ruleset.standardDeduction.mfsSpouseItemizesZeroRule.authority,
    });
  }

  // 11. Source Document Requirements
  if (signals.hasW2Wages === true || box12Codes.size > 0 || box14Codes.size > 0) {
    addDocument(
      'W2',
      true,
      signals.hasMultipleW2Employers === true ? ['F1040', 'SCH_3'] : ['F1040'],
      'Wage and tax withholding statements anchored by w2_ref and employer_ref.',
      makeFormLineAuthority(taxYear, 'Form 1040 Line 1a / Form W-2', 'Form 1040 Line 1a', 'form1040')
    );
  }

  if (
    signals.hasInterestOrDividends === true ||
    signals.aggregateInterestOrDividendsOver1500Usd === true
  ) {
    addDocument(
      '1099_INT',
      false,
      requiredFormIds.has('SCH_B') ? ['F1040', 'SCH_B'] : ['F1040'],
      'Interest income statements (Form 1099-INT) anchored by payer_ref.',
      makeFormLineAuthority(taxYear, 'Form 1040 Line 2a/2b', 'Form 1040 Line 2b', 'form1040')
    );
    addDocument(
      '1099_DIV',
      false,
      requiredFormIds.has('SCH_B') ? ['F1040', 'SCH_B'] : ['F1040'],
      'Dividend and distribution statements (Form 1099-DIV) anchored by payer_ref.',
      makeFormLineAuthority(taxYear, 'Form 1040 Line 3a/3b', 'Form 1040 Line 3b', 'form1040')
    );
  }

  if (
    signals.hasNonItemizerCashCharitableContributions === true &&
    ruleset.nonItemizerCharitableCap.enabled.value
  ) {
    addDocument(
      'CHARITABLE_RECEIPT',
      true,
      ['F1040'],
      'Substantiation for qualifying § 170(b)(1)(A) public-charity cash contributions (Draft Line 12f).',
      ruleset.nonItemizerCharitableCap.enabled.authority
    );
  }

  if (signals.hasExtensionPayment === true) {
    addDocument(
      'PAYMENT_RECORD',
      true,
      ['SCH_3', 'F1040'],
      'Confirmation of Form 4868 extension or estimated tax payment amounts.',
      getFormAuthority(taxYear, 'SCH_3')
    );
  }

  if (fbarRequired || hasForeignAccountSignal) {
    addDocument(
      'FOREIGN_ACCOUNT_STATEMENT',
      true,
      ['SCH_B', 'FINCEN_114'],
      'Foreign account maximum aggregate value and country codes for Schedule B Part III and FBAR triage.',
      getFormAuthority(taxYear, 'FINCEN_114')
    );
  }

  if (signals.hasMarketplaceCoverage1095A === true || signals.hasForm1095A === true) {
    addDocument(
      '1095_A',
      true,
      ['F8962'],
      'Health Insurance Marketplace Statement (triggers ERR_ACA_8962_UNSUPPORTED hard stop in V1).',
      getFormAuthority(taxYear, 'F8962')
    );
  }

  if (signals.hasCapitalAssetSales === true) {
    addDocument(
      '1099_B',
      true,
      ['F8949', 'SCH_D'],
      'Brokerage proceeds and basis statements (triggers Tier 1 hard stop in V1).',
      getFormAuthority(taxYear, 'F8949')
    );
  }

  if (signals.hasSelfEmploymentIncome === true) {
    addDocument(
      '1099_NEC',
      false,
      ['SCH_C', 'SCH_SE'],
      'Nonemployee compensation statements for Schedule C (triggers Tier 1 hard stop in V1).',
      getFormAuthority(taxYear, 'SCH_C')
    );
  }

  if (signals.hasRetirementDistributions === true) {
    addDocument(
      '1099_R',
      true,
      ['F1040', 'F5329', 'F8606'],
      'Retirement plan distribution statements (triggers Tier 1/3/4 hard stop in V1).',
      getFormAuthority(taxYear, 'F5329')
    );
  }

  if (signals.hasHsaActivity === true || box12Codes.has('W')) {
    addDocument(
      '1098_SA',
      false,
      ['F8889'],
      'HSA distribution statements (Form 1098-SA) for Form 8889 triage.',
      getFormAuthority(taxYear, 'F8889')
    );
    addDocument(
      '5498_SA',
      false,
      ['F8889'],
      'HSA contribution statements (Form 5498-SA) for Form 8889 triage.',
      getFormAuthority(taxYear, 'F8889')
    );
  }

  if (signals.hasScheduleK1OrForeignEntity === true || signals.hasScheduleK1 === true) {
    addDocument(
      'SCHEDULE_K1',
      true,
      ['SCH_K1'],
      'Pass-through Schedule K-1 statements (out of V1 scope).',
      getFormAuthority(taxYear, 'SCH_K1')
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
 * Builds the declarative form-trigger table exported inside the static intake manifest.
 * Covers all Tier 0 supported forms, FBAR advisory warning, and all 8 `HARD_STOP_LINT_CODES`.
 */
export function buildTier0FormTriggers(
  taxYear: TaxYear = TAX_YEAR
): readonly DeclarativeFormTrigger[] {
  const ruleset = getRuleset(taxYear);

  return [
    {
      triggerId: 'tier0_f1040_resident',
      formId: 'F1040',
      disposition: 'REQUIRED',
      signalPredicates: [
        "residencyStatus !== 'NRA'",
        "residencyStatus !== 'DUAL_STATUS'",
        'hasForm8840Or8843Or8854 !== true',
      ],
      reason: 'Base Federal individual income tax return for U.S. citizens and resident aliens.',
      authorityRef: getFormAuthority(taxYear, 'F1040'),
    },
    {
      triggerId: 'tier0_sch_b_threshold_or_foreign',
      formId: 'SCH_B',
      disposition: 'REQUIRED',
      signalPredicates: [
        'aggregateInterestOrDividendsOver1500Usd === true',
        'hasForeignFinancialAccounts === true',
        'maxForeignAccountAggregateUsd > 0',
        'hasForeignTrustOrLargeGift === true',
      ],
      reason: `Attached when taxable interest or ordinary dividends exceed $${ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value} or foreign accounts/trusts exist.`,
      authorityRef: ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.authority,
    },
    {
      triggerId: 'tier0_sch_3_payments_or_excess_ss',
      formId: 'SCH_3',
      disposition: 'REQUIRED',
      signalPredicates: ['hasExtensionPayment === true', 'hasMultipleW2Employers === true'],
      reason: 'Attached for extension payments (Line 10) or multi-employer excess OASDI withholding (Line 11).',
      authorityRef: getFormAuthority(taxYear, 'SCH_3'),
    },
    {
      triggerId: 'tier0_fbar_advisory',
      formId: 'FINCEN_114',
      disposition: 'WARNING',
      lintCode: 'WARN_FBAR_REQUIRED',
      signalPredicates: [
        'hasForeignFinancialAccounts === true',
        'maxForeignAccountAggregateUsd > 10000',
      ],
      reason: 'Non-blocking FBAR advisory and Schedule B Part III disclosure flag.',
      authorityRef: getFormAuthority(taxYear, 'FINCEN_114'),
    },
    {
      triggerId: 'gate_1040nr_or_dual_status',
      formId: 'F1040NR',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_1040NR_OR_DUAL_STATUS',
      signalPredicates: [
        "residencyStatus === 'NRA'",
        "residencyStatus === 'DUAL_STATUS'",
        'hasForm8840Or8843Or8854 === true',
      ],
      reason: 'Nonresident and dual-status returns are out of Form 1040 e-file scope.',
      authorityRef: getFormAuthority(taxYear, 'F1040NR'),
    },
    {
      triggerId: 'gate_pfic_8621',
      formId: 'F8621',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_PFIC_8621_REQUIRED',
      signalPredicates: [
        'hasPficSaleOrDistribution === true',
        'hasActivePficElection === true',
        'hasForeignPooledFundPfic === true && aggregatePficValueUsd > (MFJ ? 50000 : 25000)',
      ],
      reason: 'Passive Foreign Investment Company reporting (Form 8621) is hard-stopped.',
      authorityRef: getFormAuthority(taxYear, 'F8621'),
    },
    {
      triggerId: 'gate_intl_entity_or_gift',
      formId: 'F5471',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_INTL_ENTITY_OR_GIFT',
      signalPredicates: [
        'hasScheduleK1OrForeignEntity === true',
        'ownsForeignCorporationOrPartnership === true',
        'hasForeignTrustOrLargeGift === true',
      ],
      reason: 'Foreign corporations, foreign partnerships, foreign trusts, and large foreign gifts (5471/8865/3520) are hard-stopped.',
      authorityRef: getFormAuthority(taxYear, 'F5471'),
    },
    {
      triggerId: 'gate_kiddie_tax',
      formId: 'F8615',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_KIDDIE_TAX_UNSUPPORTED',
      signalPredicates: [
        'electsForm8814 === true',
        `(ageBand === 'under_19' || (ageBand === '19_to_23' && isFullTimeStudent && !earnedIncomeExceedsHalfSupport)) && filingStatus !== 'MFJ' && unearnedIncomeUsd > ${ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.value}`,
      ],
      reason: 'Kiddie Tax (Form 8615 / Form 8814) is out of scope.',
      authorityRef: ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.authority,
    },
    {
      triggerId: 'gate_eitc_eligible',
      formId: 'SCH_EIC',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_EIC_ELIGIBLE_UNSUPPORTED',
      signalPredicates: [
        'potentiallyEitcEligible === true',
        `filingStatus !== 'MFS' && !hasForeignEarnedIncomeOrPresence && !canBeClaimedAsDependent && earnedIncomeUsd > 0 && investmentIncomeUsd <= ${ruleset.scopeGates.eitc.investmentIncomeLimitDollars.value} && agi <= eitcMaxAgi`,
      ],
      reason: 'Potentially EITC-eligible returns are hard-stopped so filers do not forfeit Schedule EIC.',
      authorityRef: ruleset.scopeGates.eitc.investmentIncomeLimitDollars.authority,
    },
    {
      triggerId: 'gate_aca_8962',
      formId: 'F8962',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_ACA_8962_UNSUPPORTED',
      signalPredicates: ['hasMarketplaceCoverage1095A === true', 'hasForm1095A === true'],
      reason: 'ACA Marketplace Form 1095-A / Form 8962 Premium Tax Credit reconciliation is hard-stopped in V1.',
      authorityRef: getFormAuthority(taxYear, 'F8962'),
    },
    {
      triggerId: 'gate_obbba_sch1a',
      formId: 'SCH_1A',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_OBBBA_SCH1A_UNSUPPORTED',
      signalPredicates: [
        "hasW2Box12Codes includes 'TP' | 'TT'",
        "hasW2Box14Codes includes 'TTOC'",
        'claimsSelfEmployedTipsOrOvertimeOrAutoInterest === true',
        'claimsSeniorDeductionSchedule1A === true',
      ],
      reason: 'Schedule 1-A OBBBA deductions (Tips, Overtime, Auto Loan Interest, Senior Deduction) are gated in Tier 0.',
      authorityRef: getFormAuthority(taxYear, 'SCH_1A'),
    },
    {
      triggerId: 'gate_complex_forms',
      formId: 'SCH_C',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
      signalPredicates: [
        'hasSelfEmploymentIncome === true',
        'hasCapitalAssetSales === true',
        'hasRentalRealEstate === true',
        'hasRetirementDistributions === true',
        "hasHsaActivity === true || hasW2Box12Codes includes 'W'",
        'hasQualifyingChildrenOrDependents === true',
        'hasForeignEarnedIncomeOrPresence === true',
        'hasForeignTaxesPaid === true',
        'wantsToItemizeDeductions === true',
        'hasScheduleK1 === true',
        'hasForm8938SpecifiedForeignAssets === true',
      ],
      reason: 'Tier 1–4 forms and schedules outside Tier 0 scope are deterministically blocked.',
      authorityRef: getFormAuthority(taxYear, 'SCH_C'),
    },
  ];
}
