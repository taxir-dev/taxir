import {
  FILING_STATUSES,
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

/** Extended intake signals covering Wave 3 Tier 2 Forms 8959, 8960, 6251, and 4868. */
export interface Tier2SurtaxesAmtSignals extends IntakeSignals {
  readonly hasAdditionalMedicareTax8959?: boolean;
  readonly approximateMedicareWagesUsd?: number;
  readonly approximateNetSeEarningsUsd?: number;
  readonly hasNiit8960?: boolean;
  readonly approximateNetInvestmentIncomeUsd?: number;
  readonly hasAmtPreferenceItems6251?: boolean;
  readonly hasPrivateActivityBondInterest?: boolean;
  readonly hasHighSaltItemizedDeductions?: boolean;
  readonly hasIsoExercise3921?: boolean;
  readonly requestingExtension4868?: boolean;
  readonly outOfCountryOnDueDateInd?: boolean;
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

function isSafeInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isSafeInteger(val);
}

function isFilingStatus(val: unknown): val is FilingStatus {
  return typeof val === 'string' && (FILING_STATUSES as readonly string[]).includes(val);
}

function computeAmtCompletePhaseoutDollars(
  exemptionDollars: number,
  phaseoutThresholdDollars: number,
  phaseoutRateBps: number
): number {
  const span = wholeDollarsFromBigInt(
    roundRationalHalfUp(BigInt(exemptionDollars) * 10_000n, BigInt(phaseoutRateBps))
  );
  return phaseoutThresholdDollars + span;
}

/**
 * Assesses Tier 2 surtaxes (Form 8959 Additional Medicare Tax, Form 8960 NIIT),
 * Core AMT (Form 6251), and Form 4868 extension discovery from zero-PII signals.
 */
export function assessTier2SurtaxesAmtIntake(
  signals: Tier2SurtaxesAmtSignals,
  taxYear: TaxYear = TAX_YEAR
): IntakeAssessment {
  const ruleset = getRuleset(taxYear);
  const status: FilingStatus = signals.filingStatus ?? 'SINGLE';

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

  // 1. Form 8959 Additional Medicare Tax (QSS threshold = $200,000!)
  const f8959Thresh = ruleset.additionalMedicareTax.thresholdByStatus[status].value;
  const approxMedicareWages =
    signals.approximateMedicareWagesUsd ?? (signals.hasW2Wages === true ? signals.earnedIncomeUsd : undefined);
  const approxNetSe = signals.approximateNetSeEarningsUsd ?? 0;
  const combinedEarnedMedicareUsd =
    approxMedicareWages !== undefined ? approxMedicareWages + approxNetSe : undefined;
  const f8959Required =
    signals.hasAdditionalMedicareTax8959 === true ||
    (combinedEarnedMedicareUsd !== undefined && combinedEarnedMedicareUsd > f8959Thresh);
  const f8959Optional =
    !f8959Required &&
    (signals.hasW2Wages === true || signals.hasSelfEmploymentIncome === true) &&
    (signals.approximateIncomeBand === '100k_to_250k' ||
      signals.approximateIncomeBand === '250k_to_500k' ||
      signals.approximateIncomeBand === 'over_500k' ||
      (signals.approximateAgiUsd !== undefined && signals.approximateAgiUsd > f8959Thresh));

  if (f8959Required) {
    addRequiredForm(
      'F8959',
      `Form 8959 Additional Medicare Tax (0.9%) applies when W-2 Medicare wages and net SE earnings exceed $${f8959Thresh.toLocaleString('en-US')} (${status}).`,
      ruleset.additionalMedicareTax.thresholdByStatus[status].authority
    );
    if (status === 'QSS') {
      warnings.push({
        code: 'INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED',
        severity: 'INFO',
        formId: 'F8959',
        message: `Form 8959 applies the $${f8959Thresh.toLocaleString('en-US')} QSS threshold (unlike Form 8960 NIIT's $250,000 QSS threshold).`,
        authorityRef: ruleset.additionalMedicareTax.thresholdByStatus.QSS.authority,
      });
    }
    addDocument(
      'W2',
      true,
      ['F1040', 'F8959'],
      'Form W-2 Boxes 5 & 6 for Additional Medicare Tax and Part V excess Medicare withholding credit.',
      ruleset.additionalMedicareTax.employerWithholdingThresholdDollars.authority
    );
  } else if (f8959Optional) {
    addOptionalForm(
      'F8959',
      `Form 8959 is required if W-2 Box 5 wages + net SE exceed $${f8959Thresh.toLocaleString('en-US')} or any single W-2 Box 5 exceeds $200,000.`,
      ruleset.additionalMedicareTax.thresholdByStatus[status].authority
    );
  }

  // 2. Form 8960 Net Investment Income Tax (QSS threshold = $250,000!)
  const f8960Thresh = ruleset.niit.thresholdByStatus[status].value;
  const hasInvestmentSignal =
    signals.hasInterestOrDividends === true ||
    signals.hasCapitalAssetSales === true ||
    signals.hasRentalRealEstate === true ||
    signals.has1099DivCapGainDistributions === true ||
    (signals.investmentIncomeUsd ?? 0) > 0 ||
    (signals.approximateNetInvestmentIncomeUsd ?? 0) > 0;
  const approxMagiUsd = signals.approximateAgiUsd;
  const f8960Required =
    signals.hasNiit8960 === true ||
    (hasInvestmentSignal && approxMagiUsd !== undefined && approxMagiUsd > f8960Thresh);
  const f8960Optional =
    !f8960Required &&
    hasInvestmentSignal &&
    (signals.approximateIncomeBand === '250k_to_500k' ||
      signals.approximateIncomeBand === 'over_500k' ||
      (status === 'MFS' && signals.approximateIncomeBand === '100k_to_250k'));

  if (f8960Required) {
    addRequiredForm(
      'F8960',
      `Form 8960 Net Investment Income Tax (3.8%) applies when MAGI (with Form 2555 add-back) exceeds $${f8960Thresh.toLocaleString('en-US')} (${status}) with positive NII.`,
      ruleset.niit.thresholdByStatus[status].authority
    );
    if (status === 'QSS') {
      warnings.push({
        code: 'INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED',
        severity: 'INFO',
        formId: 'F8960',
        message: `Form 8960 applies the $${f8960Thresh.toLocaleString('en-US')} QSS threshold (higher than Form 8959's $200,000 QSS threshold).`,
        authorityRef: ruleset.niit.thresholdByStatus.QSS.authority,
      });
    }
    if (signals.hasInterestOrDividends === true) {
      addDocument(
        '1099_INT',
        false,
        ['F1040', 'F8960'],
        'Form 1099-INT taxable interest for Form 8960 Line 1 NII.',
        ruleset.niit.rateBps.authority
      );
      addDocument(
        '1099_DIV',
        false,
        ['F1040', 'F8960'],
        'Form 1099-DIV ordinary dividends & capital gain distributions for Form 8960 Line 2 / 5a NII.',
        ruleset.niit.rateBps.authority
      );
    }
  } else if (f8960Optional) {
    addOptionalForm(
      'F8960',
      `Form 8960 applies if MAGI exceeds $${f8960Thresh.toLocaleString('en-US')} (${status}) and net investment income is positive.`,
      ruleset.niit.thresholdByStatus[status].authority
    );
  }

  // 3. Form 6251 Core AMT & promoted Wave 7 Form 3921 / Form 8801
  if (signals.hasIsoExercise3921 === true) {
    addRequiredForm(
      'F3921',
      'Form 3921 Incentive Stock Option exercise/disposition feeds Form 6251 Lines 2i/2k, Schedule 1 Line 8k, and Form 8949.',
      getFormAuthority(taxYear, 'F3921')
    );
    addRequiredForm(
      'F6251',
      'Form 6251 evaluates ISO AMT spread (Line 2i) and prior-year AMT basis reversal (Line 2k).',
      getFormAuthority(taxYear, 'F6251')
    );
    addDocument(
      'FORM_3921',
      true,
      ['F3921', 'F6251', 'F8949'],
      'Form 3921 Exercise of an Incentive Stock Option Under Section 422(b).',
      getFormAuthority(taxYear, 'F3921')
    );
  }

  if (signals.hasForm8801PriorYearAmtCredit === true) {
    addRequiredForm(
      'F8801',
      'Form 8801 computes the Prior Year Minimum Tax Credit (IRC § 53) flowing to Schedule 3 Line 6b.',
      getFormAuthority(taxYear, 'F8801')
    );
    addRequiredForm(
      'SCH_3',
      'Schedule 3 Line 6b carries the nonrefundable Minimum Tax Credit from Form 8801 Line 25.',
      getFormAuthority(taxYear, 'SCH_3')
    );
  }

  const amtPhaseoutThresh = ruleset.amt.phaseoutThresholdByStatus[status].value;
  const f6251Required =
    signals.hasAmtPreferenceItems6251 === true ||
    signals.hasPrivateActivityBondInterest === true ||
    signals.hasIsoExercise3921 === true;
  const f6251Optional =
    !f6251Required &&
    (signals.hasHighSaltItemizedDeductions === true ||
      signals.approximateIncomeBand === 'over_500k' ||
      (approxMagiUsd !== undefined && approxMagiUsd >= amtPhaseoutThresh));

  if (f6251Required) {
    addRequiredForm(
      'F6251',
      'Form 6251 Alternative Minimum Tax (Core AMT) evaluation required due to AMT preference/adjustment items or PAB interest.',
      ruleset.amt.exemptionByStatus[status].authority
    );
    if (signals.hasPrivateActivityBondInterest === true) {
      addDocument(
        '1099_INT',
        true,
        ['F1040', 'F6251'],
        'Form 1099-INT Box 9 specified private activity bond interest for Form 6251 Line 2g.',
        makeFormLineAuthority(taxYear, 'IRC § 57(a)(5); Form 6251 Line 2g', 'Form 6251 Line 2g', 'form1040')
      );
    }
  } else if (f6251Optional) {
    addOptionalForm(
      'F6251',
      `High itemized SALT deductions or income near/above the $${amtPhaseoutThresh.toLocaleString('en-US')} (${status}) AMT phaseout threshold may trigger Form 6251 AMT.`,
      ruleset.amt.phaseoutRateBps.authority
    );
  }

  if (
    signals.hasHighSaltItemizedDeductions === true &&
    ((approxMagiUsd !== undefined && approxMagiUsd >= amtPhaseoutThresh) ||
      signals.approximateIncomeBand === 'over_500k')
  ) {
    warnings.push({
      code: 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED',
      severity: 'INFO',
      formId: 'F6251',
      message: `High itemized Schedule A SALT combined with the $${amtPhaseoutThresh.toLocaleString('en-US')} AMT exemption phaseout threshold (${ruleset.amt.phaseoutRateBps.value / 100}% phaseout rate) may trigger SALT-driven AMT on Form 6251.`,
      authorityRef: ruleset.amt.phaseoutRateBps.authority,
    });
  }

  // Schedule 2 coordination
  if (f8959Required || f8960Required || f6251Required) {
    addRequiredForm(
      'SCH_2',
      'Schedule 2 carries Form 6251 AMT (Part I Line 1), Form 8959 Additional Medicare Tax (Part II Line 11), and Form 8960 NIIT (Part II Line 12).',
      getFormAuthority(taxYear, 'SCH_2')
    );
  } else if (f8959Optional || f8960Optional || f6251Optional) {
    addOptionalForm(
      'SCH_2',
      'Schedule 2 is attached if Form 6251 AMT, Form 8959 Additional Medicare Tax, or Form 8960 NIIT applies.',
      getFormAuthority(taxYear, 'SCH_2')
    );
  }

  // 4. Form 4868 Automatic Extension of Time To File
  if (
    signals.requestingExtension4868 === true ||
    signals.outOfCountryOnDueDateInd === true ||
    signals.hasExtensionPayment === true
  ) {
    addRequiredForm(
      'F4868',
      'Form 4868 requests an automatic 6-month extension of time to file (or reports out-of-country status / extension payment).',
      getFormAuthority(taxYear, 'F4868')
    );
    addDocument(
      'PAYMENT_RECORD',
      true,
      ['F4868', 'SCH_3', 'F1040'],
      'Confirmation of Form 4868 extension payment and estimated total tax liability.',
      getFormAuthority(taxYear, 'F4868')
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
 * Builds declarative form-discovery triggers for Wave 3 Tier 2 surtaxes, Core AMT,
 * QSS/SALT advisories, ISO Form 3921 hard-stop, and Form 4868 extension.
 */
export function buildTier2SurtaxesAmtFormTriggers(
  taxYear: TaxYear = TAX_YEAR
): readonly DeclarativeFormTrigger[] {
  const ruleset = getRuleset(taxYear);
  const f8959Single = ruleset.additionalMedicareTax.thresholdByStatus.SINGLE.value;
  const f8959Qss = ruleset.additionalMedicareTax.thresholdByStatus.QSS.value;
  const f8960Single = ruleset.niit.thresholdByStatus.SINGLE.value;
  const f8960Qss = ruleset.niit.thresholdByStatus.QSS.value;
  const amtPhaseoutSingle = ruleset.amt.phaseoutThresholdByStatus.SINGLE.value;
  const amtPhaseoutRatePct = ruleset.amt.phaseoutRateBps.value / 100;

  return [
    {
      triggerId: 'tier2_f8959_additional_medicare',
      formId: 'F8959',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasAdditionalMedicareTax8959 === true',
        `(approximateMedicareWagesUsd + approximateNetSeEarningsUsd) > thresholdByStatus[filingStatus] (Single/HOH/QSS $${f8959Single}, MFJ $250k, MFS $125k)`,
        'any W-2 box5MedicareWagesCents > $200,000',
      ],
      reason:
        'Form 8959 computes 0.9% Additional Medicare Tax on wages and net SE earnings above threshold and Part V excess Box 6 withholding credit.',
      authorityRef: ruleset.additionalMedicareTax.rateBps.authority,
    },
    {
      triggerId: 'tier2_f8959_qss_200k_info',
      formId: 'F8959',
      disposition: 'WARNING',
      lintCode: 'INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED',
      signalPredicates: [
        "filingStatus === 'QSS'",
        `(w2MedicareWages + netSeEarnings) > ${f8959Qss}`,
      ],
      reason: `Form 8959 applies the $${f8959Qss.toLocaleString('en-US')} threshold for QSS filers (unlike Form 8960's $${f8960Qss.toLocaleString('en-US')} QSS threshold).`,
      authorityRef: ruleset.additionalMedicareTax.thresholdByStatus.QSS.authority,
    },
    {
      triggerId: 'tier2_f8960_niit',
      formId: 'F8960',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasNiit8960 === true',
        `approximateNetInvestmentIncomeUsd > 0 && magiWithForm2555AddBack > thresholdByStatus[filingStatus] (Single/HOH $${f8960Single}, MFJ/QSS $${f8960Qss}, MFS $125k)`,
      ],
      reason:
        'Form 8960 computes 3.8% Net Investment Income Tax on min(NII, MAGI - threshold) with IRC § 1411(d) Form 2555 add-back.',
      authorityRef: ruleset.niit.rateBps.authority,
    },
    {
      triggerId: 'tier2_f8960_qss_250k_info',
      formId: 'F8960',
      disposition: 'WARNING',
      lintCode: 'INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED',
      signalPredicates: [
        "filingStatus === 'QSS'",
        `netInvestmentIncome > 0 && magiWithForm2555AddBack > ${f8960Qss}`,
      ],
      reason: `Form 8960 applies the $${f8960Qss.toLocaleString('en-US')} threshold for QSS filers (higher than Form 8959's $${f8959Qss.toLocaleString('en-US')} QSS threshold).`,
      authorityRef: ruleset.niit.thresholdByStatus.QSS.authority,
    },
    {
      triggerId: 'tier2_f6251_core_amt',
      formId: 'F6251',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasAmtPreferenceItems6251 === true',
        'hasPrivateActivityBondInterest === true',
        `approximateAgiUsd >= ${amtPhaseoutSingle} && hasHighSaltItemizedDeductions === true`,
      ],
      reason: `Form 6251 evaluates Core AMT with SALT/standard-deduction add-back, Line 2g PAB interest, ${amtPhaseoutRatePct}% exemption phaseout, and Part III preferential LTCG/QDIV rates.`,
      authorityRef: ruleset.amt.phaseoutRateBps.authority,
    },
    {
      triggerId: 'tier2_f6251_salt_driven_amt_info',
      formId: 'F6251',
      disposition: 'WARNING',
      lintCode: 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED',
      signalPredicates: [
        "deductionMethod === 'ITEMIZED'",
        'scheduleA.deductibleSaltDollars > 0',
        'amtTaxLine11Dollars > amtTaxWithoutSaltAddBackDollars',
      ],
      reason:
        'Schedule A SALT deduction add-back on Form 6251 Line 2a triggers or increases Alternative Minimum Tax.',
      authorityRef: ruleset.amt.phaseoutRateBps.authority,
    },
    {
      triggerId: 'tier2_f3921_iso_exercise',
      formId: 'F3921',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasIsoExercise3921 === true',
        'scopeTriggers.hasForm3921IsoExercise === true',
      ],
      reason:
        'Form 3921 Incentive Stock Option exercises and dispositions feed Form 6251 Lines 2i/2k, Schedule 1 Line 8k, and Form 8949.',
      authorityRef: getFormAuthority(taxYear, 'F3921'),
    },
    {
      triggerId: 'tier2_f4868_extension',
      formId: 'F4868',
      disposition: 'REQUIRED',
      signalPredicates: [
        'requestingExtension4868 === true',
        'outOfCountryOnDueDateInd === true',
        'extension4868.requestingExtensionInd === true',
        'extension4868.amountPaidWithExtensionCents > 0',
      ],
      reason:
        'Form 4868 computes estimated tax liability, total prior payments, extension balance due, and payment/out-of-country indicators.',
      authorityRef: getFormAuthority(taxYear, 'F4868'),
    },
    {
      triggerId: 'tier2_sch_2_surtaxes_amt',
      formId: 'SCH_2',
      disposition: 'REQUIRED',
      signalPredicates: [
        'form6251.amtTaxLine11Dollars > 0',
        'form8959.totalAdditionalMedicareTaxLine18Dollars > 0',
        'form8960.netInvestmentIncomeTaxLine17Dollars > 0',
      ],
      reason:
        'Schedule 2 aggregates Form 6251 AMT (Part I Line 1), Form 8959 Additional Medicare Tax (Part II Line 11), and Form 8960 NIIT (Part II Line 12).',
      authorityRef: getFormAuthority(taxYear, 'SCH_2'),
    },
  ];
}

/**
 * Performs deterministic branch-pruned missing-input resolution over `amt`, `niit`,
 * `extension4868`, W-2 Medicare boxes, and 1099-INT Box 9 PAB interest.
 */
export function getTier2SurtaxesAmtMissingInputs(
  partialReturn: Record<string, unknown>,
  signals?: Tier2SurtaxesAmtSignals
): MissingInputPlan {
  const rawYear = partialReturn.taxYear;
  const taxYear: TaxYear =
    rawYear === undefined ? TAX_YEAR : getRuleset(rawYear as TaxYear).taxYear;
  const ruleset = getRuleset(taxYear);

  const header = asRecord(partialReturn.header);
  const income = asRecord(partialReturn.income);
  const amt = asRecord(partialReturn.amt);
  const niit = asRecord(partialReturn.niit);
  const ext = asRecord(partialReturn.extension4868);
  const scopeTriggers = asRecord(partialReturn.scopeTriggers);

  const filingStatus: FilingStatus = isFilingStatus(header?.filingStatus)
    ? header.filingStatus
    : (signals?.filingStatus ?? 'SINGLE');

  const missingInputs: MissingInputItem[] = [];
  const prunedBranches: PrunedBranchNote[] = [];
  const blockedSet = new Set<HardStopLintCode>();
  const resolvedFormSet = new Set<FormId>(['F1040']);

  const f8959Auth = ruleset.additionalMedicareTax.thresholdByStatus[filingStatus].authority;
  const f8960Auth = ruleset.niit.thresholdByStatus[filingStatus].authority;
  const f6251Auth = ruleset.amt.exemptionByStatus[filingStatus].authority;
  const f4868Auth = getFormAuthority(taxYear, 'F4868');

  if (scopeTriggers?.hasForm3921IsoExercise === true || signals?.hasIsoExercise3921 === true) {
    resolvedFormSet.add('F3921');
    resolvedFormSet.add('F6251');
  }
  if (
    scopeTriggers?.hasForm8801PriorYearAmtCredit === true ||
    signals?.hasForm8801PriorYearAmtCredit === true ||
    partialReturn.form8801 !== undefined
  ) {
    resolvedFormSet.add('F8801');
    resolvedFormSet.add('SCH_3');
  }

  // 1. Form 8959 W-2 Medicare Boxes
  const w2List = asArray(income?.w2);
  const f8959Signaled =
    signals?.hasAdditionalMedicareTax8959 === true ||
    scopeTriggers?.hasAdditionalMedicareTax8959 === true;

  if (w2List.length > 0 && f8959Signaled) {
    resolvedFormSet.add('F8959');
    resolvedFormSet.add('SCH_2');
    w2List.forEach((rawSlip, idx) => {
      const slip = asRecord(rawSlip);
      if (!isNonNegativeInt(slip?.box5MedicareWagesCents)) {
        missingInputs.push({
          pointer: `/income/w2/${idx}/box5MedicareWagesCents`,
          formId: 'F8959',
          sourceDocType: 'W2',
          boxRef: 'W-2 Box 5',
          required: true,
          reason:
            'W-2 Box 5 Medicare wages and tips are required to compute Form 8959 Part I & Part V.',
          authorityRef: f8959Auth,
        });
      }
      if (!isNonNegativeInt(slip?.box6MedicareTaxWithheldCents)) {
        missingInputs.push({
          pointer: `/income/w2/${idx}/box6MedicareTaxWithheldCents`,
          formId: 'F8959',
          sourceDocType: 'W2',
          boxRef: 'W-2 Box 6',
          required: false,
          reason:
            'W-2 Box 6 Medicare tax withheld is needed for Form 8959 Part V excess withholding credit.',
          authorityRef: ruleset.payroll.medicareEmployeeRateBps.authority,
        });
      }
    });
  } else if (!f8959Signaled && w2List.length === 0) {
    prunedBranches.push({
      branchId: 'tier2_form_8959_medicare_surtax',
      prunedPointers: ['/income/w2/*/box5MedicareWagesCents', '/income/w2/*/box6MedicareTaxWithheldCents'],
      reason: 'Form 8959 Additional Medicare Tax branch pruned when no W-2 wages or Medicare surtax signal exists.',
      authorityRef: f8959Auth,
    });
  }

  // 2. Form 8960 NIIT options branch
  const niitActive =
    niit !== undefined ||
    signals?.hasNiit8960 === true ||
    scopeTriggers?.hasNiit8960 === true ||
    (signals?.approximateAgiUsd !== undefined &&
      signals.approximateAgiUsd > ruleset.niit.thresholdByStatus[filingStatus].value &&
      (signals?.hasInterestOrDividends === true ||
        signals?.hasCapitalAssetSales === true ||
        signals?.hasRentalRealEstate === true));

  if (niitActive) {
    resolvedFormSet.add('F8960');
    resolvedFormSet.add('SCH_2');
    if (!isNonNegativeInt(niit?.investmentExpensesAllocableToNiiCents)) {
      missingInputs.push({
        pointer: '/niit/investmentExpensesAllocableToNiiCents',
        formId: 'F8960',
        required: false,
        reason:
          'Allocable Form 8960 investment expenses (state taxes / advisory fees, defaults to 0 cents).',
        authorityRef: f8960Auth,
      });
    }
    if (
      (signals?.hasForeignEarnedIncomeOrPresence === true ||
        scopeTriggers?.claimsForm2555Feie === true) &&
      !isNonNegativeInt(niit?.form2555ExcludedForeignIncomeCents)
    ) {
      missingInputs.push({
        pointer: '/niit/form2555ExcludedForeignIncomeCents',
        formId: 'F8960',
        required: true,
        reason:
          'IRC § 1411(d) requires adding back Form 2555 excluded foreign earned income and housing to Form 8960 Line 13 MAGI.',
        authorityRef: f8960Auth,
      });
    }
  } else {
    prunedBranches.push({
      branchId: 'tier2_form_8960_niit',
      prunedPointers: [
        '/niit/investmentExpensesAllocableToNiiCents',
        '/niit/form2555ExcludedForeignIncomeCents',
      ],
      reason: `Form 8960 NIIT options pruned when NIIT is inactive or MAGI is below $${ruleset.niit.thresholdByStatus[filingStatus].value.toLocaleString('en-US')}.`,
      authorityRef: f8960Auth,
    });
  }

  // 3. Form 6251 Core AMT options branch
  const intList = asArray(income?.interest1099);
  const hasPabInReturn = intList.some((rawSlip) => {
    const val = asRecord(rawSlip)?.box9SpecifiedPrivateActivityBondInterestCents;
    return isNonNegativeInt(val) && val > 0;
  });
  const amtActive =
    amt !== undefined ||
    hasPabInReturn ||
    signals?.hasAmtPreferenceItems6251 === true ||
    signals?.hasPrivateActivityBondInterest === true ||
    scopeTriggers?.hasAmtPreferenceItems6251 === true ||
    (signals?.hasHighSaltItemizedDeductions === true &&
      signals?.approximateAgiUsd !== undefined &&
      signals.approximateAgiUsd >= ruleset.amt.phaseoutThresholdByStatus[filingStatus].value);

  if (amtActive) {
    resolvedFormSet.add('F6251');
    resolvedFormSet.add('SCH_2');
    if (!isSafeInt(amt?.otherAmtAdjustmentsCents)) {
      missingInputs.push({
        pointer: '/amt/otherAmtAdjustmentsCents',
        formId: 'F6251',
        required: false,
        reason: 'Optional Core AMT adjustments in signed cents (defaults to 0 cents).',
        authorityRef: f6251Auth,
      });
    }
    if (!isNonNegativeInt(amt?.priorYearTaxRefundIncludedInIncomeCents)) {
      missingInputs.push({
        pointer: '/amt/priorYearTaxRefundIncludedInIncomeCents',
        formId: 'F6251',
        required: false,
        reason:
          'Prior-year state/local tax refund included in Schedule 1 income to subtract from AMTI (defaults to 0 cents).',
        authorityRef: f6251Auth,
      });
    }
  } else {
    prunedBranches.push({
      branchId: 'tier2_form_6251_amt',
      prunedPointers: [
        '/amt/otherAmtAdjustmentsCents',
        '/amt/priorYearTaxRefundIncludedInIncomeCents',
      ],
      reason: 'Form 6251 Core AMT options pruned when no AMT adjustments, PAB interest, or high-SALT phaseout trigger is active.',
      authorityRef: f6251Auth,
    });
  }

  // 4. Form 4868 Extension branch
  const extActive =
    ext?.requestingExtensionInd === true ||
    ext?.outOfCountryOnDueDateInd === true ||
    (isNonNegativeInt(ext?.amountPaidWithExtensionCents) && ext.amountPaidWithExtensionCents > 0) ||
    ext?.estimatedTotalTaxLiabilityCents !== undefined ||
    signals?.requestingExtension4868 === true ||
    signals?.outOfCountryOnDueDateInd === true ||
    signals?.hasExtensionPayment === true;

  if (extActive) {
    resolvedFormSet.add('F4868');
    if (!isNonNegativeInt(ext?.amountPaidWithExtensionCents)) {
      missingInputs.push({
        pointer: '/extension4868/amountPaidWithExtensionCents',
        formId: 'F4868',
        sourceDocType: 'PAYMENT_RECORD',
        boxRef: 'Form 4868 Line 7',
        required: true,
        reason:
          'Amount paying with Form 4868 extension (in cents; use 0 if requesting extension with no remittance).',
        authorityRef: f4868Auth,
      });
    }
    if (!isNonNegativeInt(ext?.estimatedTotalTaxLiabilityCents)) {
      missingInputs.push({
        pointer: '/extension4868/estimatedTotalTaxLiabilityCents',
        formId: 'F4868',
        boxRef: 'Form 4868 Line 4',
        required: false,
        reason:
          'Optional taxpayer estimate of total tax liability for Form 4868 Line 4 (defaults to computed Form 1040 Line 24).',
        authorityRef: f4868Auth,
      });
    }
    if (typeof ext?.outOfCountryOnDueDateInd !== 'boolean') {
      missingInputs.push({
        pointer: '/extension4868/outOfCountryOnDueDateInd',
        formId: 'F4868',
        boxRef: 'Form 4868 Line 8',
        required: false,
        reason:
          'Confirm whether taxpayer is out of the country on the regular due date (defaults to false).',
        authorityRef: f4868Auth,
      });
    }
  } else {
    prunedBranches.push({
      branchId: 'tier2_form_4868_extension',
      prunedPointers: [
        '/extension4868/requestingExtensionInd',
        '/extension4868/outOfCountryOnDueDateInd',
        '/extension4868/estimatedTotalTaxLiabilityCents',
        '/extension4868/amountPaidWithExtensionCents',
      ],
      reason: 'Form 4868 automatic extension fields pruned when no extension or extension payment is signaled.',
      authorityRef: f4868Auth,
    });
  }

  const activeBlockedCodes = Array.from(blockedSet);
  return {
    taxYear,
    isCompleteForCalculation:
      missingInputs.every((item) => !item.required) && activeBlockedCodes.length === 0,
    activeBlockedCodes,
    missingInputs,
    resolvedForms: Array.from(resolvedFormSet),
    prunedBranches,
  };
}

/**
 * Returns authoritative Wave 3 Tier 2 rule fact cards for topics `'medicare_surtax'`,
 * `'niit'`, and `'amt'` derived directly from `getRuleset(taxYear)`.
 */
export function getTier2SurtaxesAmtRuleFacts(
  query: RuleFactQuery = {},
  taxYear: TaxYear = TAX_YEAR
): RuleFactCard[] {
  const ruleset = getRuleset(taxYear);
  const cards: RuleFactCard[] = [];

  for (const status of FILING_STATUSES) {
    // 1. medicare_surtax (Form 8959)
    const medThresh = ruleset.additionalMedicareTax.thresholdByStatus[status];
    cards.push({
      factId: `medicare_surtax_${taxYear}_${status.toLowerCase()}`,
      taxYear,
      topic: 'medicare_surtax',
      formId: 'F8959',
      filingStatus: status,
      title: `TY ${taxYear} Form 8959 Additional Medicare Tax (${status})`,
      parameters: {
        rateBps: ruleset.additionalMedicareTax.rateBps.value,
        filingThresholdDollars: medThresh.value,
        employerWithholdingThresholdDollars:
          ruleset.additionalMedicareTax.employerWithholdingThresholdDollars.value,
        regularMedicareRateBps: ruleset.payroll.medicareEmployeeRateBps.value,
        qssAsymmetryVsForm8960: status === 'QSS',
      },
      summary:
        status === 'QSS'
          ? `0.9% Additional Medicare Tax above $${medThresh.value.toLocaleString('en-US')} for QSS (CRITICAL: $200,000 on Form 8959 vs. $250,000 on Form 8960 NIIT); flows to Schedule 2 Line 11 with Part V credit to Form 1040 Line 25c.`
          : `0.9% Additional Medicare Tax on W-2 Medicare wages and net SE earnings above $${medThresh.value.toLocaleString('en-US')} (${status}); Part V excess Box 6 withholding above 1.45% credits to Form 1040 Line 25c.`,
      authorityRef: medThresh.authority,
    });

    // 2. niit (Form 8960)
    const niitThresh = ruleset.niit.thresholdByStatus[status];
    cards.push({
      factId: `niit_${taxYear}_${status.toLowerCase()}`,
      taxYear,
      topic: 'niit',
      formId: 'F8960',
      filingStatus: status,
      title: `TY ${taxYear} Form 8960 Net Investment Income Tax (${status})`,
      parameters: {
        rateBps: ruleset.niit.rateBps.value,
        filingThresholdDollars: niitThresh.value,
        form2555MagiAddBackRequired: true,
        qssAsymmetryVsForm8959: status === 'QSS',
      },
      summary:
        status === 'QSS'
          ? `3.8% NIIT on min(NII, MAGI - $${niitThresh.value.toLocaleString('en-US')}) for QSS (CRITICAL: $250,000 on Form 8960 vs. $200,000 on Form 8959); includes IRC § 1411(d) Form 2555 MAGI add-back.`
          : `3.8% NIIT on min(NII, MAGI - $${niitThresh.value.toLocaleString('en-US')}) (${status}), including IRC § 1411(d) Form 2555 MAGI add-back; flows to Schedule 2 Line 12.`,
      authorityRef: niitThresh.authority,
    });

    // 3. amt (Form 6251)
    const exemption = ruleset.amt.exemptionByStatus[status];
    const phaseoutThresh = ruleset.amt.phaseoutThresholdByStatus[status];
    const phaseoutRateBps = ruleset.amt.phaseoutRateBps.value;
    const completePhaseout = computeAmtCompletePhaseoutDollars(
      exemption.value,
      phaseoutThresh.value,
      phaseoutRateBps
    );
    const rate28Thresh = ruleset.amt.rate28ThresholdByStatus[status].value;

    cards.push({
      factId: `amt_${taxYear}_${status.toLowerCase()}`,
      taxYear,
      topic: 'amt',
      formId: 'F6251',
      filingStatus: status,
      title: `TY ${taxYear} Form 6251 Core AMT Parameters (${status})`,
      parameters: {
        exemptionDollars: exemption.value,
        phaseoutThresholdDollars: phaseoutThresh.value,
        phaseoutRateBps,
        completePhaseoutDollars: completePhaseout,
        rate26Bps: ruleset.amt.rate26Bps.value,
        rate28Bps: ruleset.amt.rate28Bps.value,
        rate28ThresholdDollars: rate28Thresh,
        saltAddBackSupported: true,
        preferentialLtcgQdivPreserved: true,
        isoForm3921HardStopped: false,
      },
      summary: `AMT exemption $${exemption.value.toLocaleString('en-US')} phases out at ${phaseoutRateBps / 100}% above $${phaseoutThresh.value.toLocaleString('en-US')} (zero at $${completePhaseout.toLocaleString('en-US')}); 26% up to $${rate28Thresh.toLocaleString('en-US')} / 28% above with Part III preferential LTCG/QDIV preservation.`,
      authorityRef: phaseoutThresh.authority,
    });
  }

  cards.push({
    factId: `medicare_surtax_${taxYear}_withholding`,
    taxYear,
    topic: 'medicare_surtax',
    formId: 'F8959',
    title: `TY ${taxYear} Form 8959 Employer Withholding & Part V Credit`,
    parameters: {
      employerWithholdingThresholdDollars:
        ruleset.additionalMedicareTax.employerWithholdingThresholdDollars.value,
      regularMedicareRateBps: ruleset.payroll.medicareEmployeeRateBps.value,
      additionalMedicareRateBps: ruleset.additionalMedicareTax.rateBps.value,
      creditFlowsToForm1040Line: '25c',
      taxFlowsToSchedule2Line: '11',
    },
    summary: `Employers withhold 0.9% Additional Medicare Tax above $${ruleset.additionalMedicareTax.employerWithholdingThresholdDollars.value.toLocaleString('en-US')} per employer; Part V credits Box 6 excess over 1.45% of Box 5 to Form 1040 Line 25c.`,
    authorityRef: ruleset.additionalMedicareTax.employerWithholdingThresholdDollars.authority,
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
