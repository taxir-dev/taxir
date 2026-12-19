import {
  FILING_STATUSES,
  FORM8938_ASSET_CLASSES,
  TAX_YEAR,
  getRuleset,
  isOpaqueRef,
  type AuthorityRef,
  type FilingStatus,
  type FormId,
  type TaxYear,
} from '@taxir/core';
import {
  dedupeAuthorityRefs,
  getFormAuthority,
  makeFormLineAuthority,
} from '../authorities.js';
import type {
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

/** Wave 4 Tier 3 rule-fact topics for Form 8938 (FATCA) and Form 8606 (Backdoor Roth). */
export const TIER3_8938_8606_RULE_FACT_TOPICS = ['fatca_8938', 'form_8606'] as const;

export type Tier3Form8938And8606RuleFactTopic = (typeof TIER3_8938_8606_RULE_FACT_TOPICS)[number];

/** Rule-fact card tailored to Tier 3 Form 8938, Form 8606, and FBAR coordination topics. */
export interface Tier3Form8938And8606RuleFactCard extends Omit<RuleFactCard, 'topic'> {
  readonly topic: Tier3Form8938And8606RuleFactTopic | 'fbar';
}

/** Query filter accepted by `getTier3Form8938And8606RuleFacts`. */
export interface Tier3Form8938And8606RuleFactQuery extends Omit<RuleFactQuery, 'topic'> {
  readonly topic?: Tier3Form8938And8606RuleFactTopic | 'fbar';
}

/** Extended intake signals covering Tier 3 Form 8938 (FATCA) and Form 8606 (Backdoor Roth). */
export interface Tier3Form8938And8606Signals extends IntakeSignals {
  readonly qualifiesAbroadThresholdInd?: boolean;
  readonly maxForeignAssetValueUsd?: number;
  readonly yearEndForeignAssetValueUsd?: number;
  readonly hasForm8606NondeductibleIra?: boolean;
  readonly hasBackdoorRothConversion?: boolean;
  readonly hasExistingPreTaxTradIraBalance?: boolean;
  readonly approximateIraContributionUsd?: number;
  readonly age50OrOlderInd?: boolean;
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

/**
 * Assesses Tier 3 Form 8938 (FATCA) and Form 8606 (Nondeductible IRAs & Backdoor Roth)
 * requirements, advisories, and source documents from zero-PII intake signals.
 */
export function assessTier3Form8938And8606Intake(
  signals: Tier3Form8938And8606Signals,
  taxYear: TaxYear = TAX_YEAR
): IntakeAssessment {
  const ruleset = getRuleset(taxYear);
  const status: FilingStatus = signals.filingStatus ?? 'SINGLE';
  const abroad = Boolean(
    signals.qualifiesAbroadThresholdInd ?? signals.hasForeignEarnedIncomeOrPresence
  );

  const requiredForms: FormRequirement[] = [];
  const requiredFormIds = new Set<FormId>();
  const optionalForms: FormRequirement[] = [];
  const optionalFormIds = new Set<FormId>();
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

  // 1. Form 8938 FATCA & FBAR coordination
  const yearEndThresh = (
    abroad
      ? ruleset.fatcaForm8938.abroadYearEndThresholdByStatus[status]
      : ruleset.fatcaForm8938.domesticYearEndThresholdByStatus[status]
  ).value;
  const anyDayThresh = (
    abroad
      ? ruleset.fatcaForm8938.abroadAnyDayThresholdByStatus[status]
      : ruleset.fatcaForm8938.domesticAnyDayThresholdByStatus[status]
  ).value;
  const fatcaAuth = (
    abroad
      ? ruleset.fatcaForm8938.abroadYearEndThresholdByStatus[status]
      : ruleset.fatcaForm8938.domesticYearEndThresholdByStatus[status]
  ).authority;

  const maxForeignUsd = Math.max(
    signals.maxForeignAssetValueUsd ?? 0,
    signals.maxForeignAccountAggregateUsd ?? 0
  );
  const yearEndForeignUsd = signals.yearEndForeignAssetValueUsd ?? 0;
  const hasForeignSignal =
    signals.hasForm8938SpecifiedForeignAssets === true ||
    signals.hasForeignFinancialAccounts === true ||
    maxForeignUsd > 0 ||
    yearEndForeignUsd > 0;
  const exceedsFatcaThreshold = yearEndForeignUsd > yearEndThresh || maxForeignUsd > anyDayThresh;

  if (exceedsFatcaThreshold) {
    addRequiredForm(
      'F8938',
      `Specified foreign financial assets exceed the ${abroad ? 'abroad' : 'domestic'} FATCA threshold ($${yearEndThresh.toLocaleString('en-US')} year-end / $${anyDayThresh.toLocaleString('en-US')} any-day for ${status}).`,
      fatcaAuth
    );
    warnings.push({
      code: 'INFO_FORM_8938_THRESHOLD_MET',
      severity: 'INFO',
      formId: 'F8938',
      message: `Form 8938 (${abroad ? 'abroad' : 'domestic'} ${status}) threshold exceeded; attach Form 8938 to Form 1040.`,
      authorityRef: fatcaAuth,
    });
    addRequiredForm(
      'SCH_B',
      'Schedule B Part III foreign-account questions coordinate with Form 8938 and FBAR.',
      getFormAuthority(taxYear, 'SCH_B')
    );
    addDocument(
      'FOREIGN_ACCOUNT_STATEMENT',
      true,
      ['F8938', 'SCH_B'],
      'Year-end and peak annual balances plus attributable Part III tax items for all specified foreign financial assets.',
      fatcaAuth
    );
  } else if (hasForeignSignal) {
    addOptionalForm(
      'F8938',
      `Form 8938 is required if aggregate foreign financial assets exceed $${yearEndThresh.toLocaleString('en-US')} year-end or $${anyDayThresh.toLocaleString('en-US')} any day (${abroad ? 'abroad' : 'domestic'} ${status}).`,
      fatcaAuth
    );
    addDocument(
      'FOREIGN_ACCOUNT_STATEMENT',
      false,
      ['F8938', 'SCH_B'],
      'Foreign account balances needed to confirm Form 8938 and FinCEN Form 114 (FBAR) thresholds.',
      fatcaAuth
    );
  }

  if (exceedsFatcaThreshold || maxForeignUsd > 10_000 || yearEndForeignUsd > 10_000) {
    addRequiredForm(
      'SCH_B',
      'Schedule B Part III Lines 7a–7b foreign account disclosure required when aggregate accounts exceed $10,000.',
      getFormAuthority(taxYear, 'SCH_B')
    );
    warnings.push({
      code: 'WARN_FBAR_REQUIRED',
      severity: 'WARNING',
      formId: 'FINCEN_114',
      message:
        'Foreign financial accounts exceed $10,000 aggregate value or trigger Form 8938; FinCEN Form 114 (FBAR) filing is required separately from Form 1040.',
      authorityRef: makeFormLineAuthority(
        taxYear,
        '31 U.S.C. § 5314; 31 C.F.R. § 1010.350; FinCEN Form 114; Schedule B Part III',
        'Schedule B Part III / FinCEN Form 114',
        'form1040'
      ),
    });
  }

  // 2. Form 8606 Nondeductible IRAs & Backdoor Roth Pro-Rata
  const f8606Active =
    signals.hasForm8606NondeductibleIra === true || signals.hasBackdoorRothConversion === true;
  if (f8606Active) {
    const f8606Auth = ruleset.form8606.line10RatioDecimalPlaces.authority;
    addRequiredForm(
      'F8606',
      'Form 8606 Parts I–II tracks nondeductible Traditional IRA basis and Backdoor Roth pro-rata conversions.',
      f8606Auth
    );
    addDocument(
      '1099_R',
      true,
      ['F1040', 'F8606'],
      'Form 1099-R reporting Roth IRA conversion or non-conversion Traditional IRA distributions (Box 1 / Box 2a / Box 7).',
      f8606Auth
    );
    if (signals.hasBackdoorRothConversion === true && signals.hasExistingPreTaxTradIraBalance === true) {
      warnings.push({
        code: 'WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION',
        severity: 'WARNING',
        formId: 'F8606',
        message:
          'Existing pre-tax Traditional/SEP/SIMPLE IRA balances trigger the Form 8606 pro-rata rule on Backdoor Roth conversions.',
        authorityRef: f8606Auth,
      });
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
    supported: true,
    requiredForms,
    optionalForms,
    blockedForms: [],
    warnings,
    requiredDocuments,
    authorityRefs,
  };
}

/**
 * Builds declarative form-discovery triggers for Wave 4 Tier 3 Form 8938 (FATCA),
 * FBAR coordination, and Form 8606 (Nondeductible IRAs & Backdoor Roth).
 */
export function buildTier3Form8938And8606FormTriggers(
  taxYear: TaxYear = TAX_YEAR
): readonly DeclarativeFormTrigger[] {
  const ruleset = getRuleset(taxYear);
  const f8938Dom = ruleset.fatcaForm8938.domesticYearEndThresholdByStatus.SINGLE;
  const f8938Abr = ruleset.fatcaForm8938.abroadYearEndThresholdByStatus.SINGLE;
  const f8606Limit = ruleset.form8606.iraAnnualContributionLimitUnder50Dollars;
  const f8606CatchUp = ruleset.form8606.iraCatchUpAge50Dollars;
  const f8606Ratio = ruleset.form8606.line10RatioDecimalPlaces;

  return [
    {
      triggerId: 'tier3_f8938_domestic_threshold',
      formId: 'F8938',
      disposition: 'REQUIRED',
      signalPredicates: [
        '!qualifiesAbroadThresholdInd',
        `yearEndForeignAssetValueUsd > ${f8938Dom.value} (MFJ $100k) || maxForeignAssetValueUsd > 75000 (MFJ $150k)`,
      ],
      reason: `Form 8938 (domestic) applies when specified foreign financial assets exceed $${f8938Dom.value.toLocaleString('en-US')}/$75,000 (MFJ $100,000/$150,000).`,
      authorityRef: f8938Dom.authority,
    },
    {
      triggerId: 'tier3_f8938_abroad_threshold',
      formId: 'F8938',
      disposition: 'REQUIRED',
      signalPredicates: [
        'qualifiesAbroadThresholdInd === true',
        `yearEndForeignAssetValueUsd > ${f8938Abr.value} (MFJ $400k) || maxForeignAssetValueUsd > 300000 (MFJ $600k)`,
      ],
      reason: `Form 8938 (abroad) applies when specified foreign financial assets exceed $${f8938Abr.value.toLocaleString('en-US')}/$300,000 (MFJ $400,000/$600,000).`,
      authorityRef: f8938Abr.authority,
    },
    {
      triggerId: 'tier3_f8938_threshold_met_info',
      formId: 'F8938',
      disposition: 'WARNING',
      lintCode: 'INFO_FORM_8938_THRESHOLD_MET',
      signalPredicates: ['form8938.isAttached === true'],
      reason: 'Form 8938 FATCA threshold met; attach Form 8938 to Form 1040.',
      authorityRef: f8938Dom.authority,
    },
    {
      triggerId: 'tier3_f8938_fbar_warning',
      formId: 'FINCEN_114',
      disposition: 'WARNING',
      lintCode: 'WARN_FBAR_REQUIRED',
      signalPredicates: ['form8938.maxValueUsd > 10000 || form8938.isAttached === true'],
      reason:
        'Separate FinCEN Form 114 (FBAR) advisory when foreign assets exceed $10,000 aggregate value or Form 8938 attaches.',
      authorityRef: makeFormLineAuthority(
        taxYear,
        '31 U.S.C. § 5314; 31 C.F.R. § 1010.350; FinCEN Form 114',
        'Schedule B Part III / FinCEN Form 114',
        'form1040'
      ),
    },
    {
      triggerId: 'tier3_f8606_backdoor_roth',
      formId: 'F8606',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasForm8606NondeductibleIra === true',
        'hasBackdoorRothConversion === true',
      ],
      reason: `Form 8606 Parts I–II computes 5-decimal pro-rata basis ratio and ending Traditional IRA basis carryforward (TY ${taxYear} limit $${f8606Limit.value.toLocaleString('en-US')} / +$${f8606CatchUp.value.toLocaleString('en-US')} age 50+).`,
      authorityRef: f8606Ratio.authority,
    },
    {
      triggerId: 'tier3_f8606_pro_rata_warning',
      formId: 'F8606',
      disposition: 'WARNING',
      lintCode: 'WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION',
      signalPredicates: ['form8606.taxableRothConversionDollars > 0'],
      reason:
        'Pre-tax Traditional/SEP/SIMPLE IRA balances cause part of a Backdoor Roth conversion to be taxable under Form 8606 pro-rata rules.',
      authorityRef: f8606Ratio.authority,
    },
    {
      triggerId: 'tier3_f8606_excess_contribution_guard',
      formId: 'F8606',
      disposition: 'WARNING',
      lintCode: 'ERR_FORM_8606_EXCESS_IRA_CONTRIBUTION',
      signalPredicates: [
        `nondeductibleContributionsDollars > ${f8606Limit.value} (or ${f8606Limit.value + f8606CatchUp.value} age 50+)`,
      ],
      reason: `Flags nondeductible Traditional IRA contributions exceeding the TY ${taxYear} annual statutory limit.`,
      authorityRef: f8606Limit.authority,
    },
  ];
}

/**
 * Performs deterministic branch-pruned missing-input resolution over `form8938` and `form8606`.
 */
export function getTier3Form8938And8606MissingInputs(
  partialReturn: Record<string, unknown>,
  signals?: Tier3Form8938And8606Signals
): MissingInputPlan {
  const rawYear = partialReturn.taxYear;
  const taxYear: TaxYear =
    rawYear === undefined ? TAX_YEAR : getRuleset(rawYear as TaxYear).taxYear;
  const ruleset = getRuleset(taxYear);

  const header = asRecord(partialReturn.header);
  const f8938 = asRecord(partialReturn.form8938);
  const f8606List = asArray(partialReturn.form8606);
  const scopeTriggers = asRecord(partialReturn.scopeTriggers);

  const filingStatus: FilingStatus = isFilingStatus(header?.filingStatus)
    ? header.filingStatus
    : (signals?.filingStatus ?? 'SINGLE');

  const missingInputs: MissingInputItem[] = [];
  const prunedBranches: PrunedBranchNote[] = [];
  const resolvedFormSet = new Set<FormId>(['F1040']);

  const fatcaAuth = ruleset.fatcaForm8938.domesticYearEndThresholdByStatus[filingStatus].authority;
  const f8606Auth = ruleset.form8606.line10RatioDecimalPlaces.authority;

  // 1. Form 8938 branch
  const f8938Active =
    f8938 !== undefined ||
    signals?.hasForm8938SpecifiedForeignAssets === true ||
    scopeTriggers?.hasForm8938SpecifiedForeignAssets === true;

  if (f8938Active) {
    resolvedFormSet.add('F8938');
    const assets = asArray(f8938?.assets);
    if (assets.length === 0) {
      missingInputs.push({
        pointer: '/form8938/assets',
        formId: 'F8938',
        sourceDocType: 'FOREIGN_ACCOUNT_STATEMENT',
        boxRef: 'Form 8938 Part I / II',
        required: true,
        reason: 'At least one specified foreign financial asset record is required when Form 8938 is active.',
        authorityRef: fatcaAuth,
      });
    } else {
      assets.forEach((rawAsset, idx) => {
        const asset = asRecord(rawAsset);
        if (!isOpaqueRef(asset?.asset_ref)) {
          missingInputs.push({
            pointer: `/form8938/assets/${idx}/asset_ref`,
            formId: 'F8938',
            required: true,
            reason: 'Opaque asset_ref identifier matching ^[a-z][a-z0-9_]{1,23}$ is required.',
            authorityRef: fatcaAuth,
          });
        }
        if (
          typeof asset?.assetClass !== 'string' ||
          !(FORM8938_ASSET_CLASSES as readonly string[]).includes(asset.assetClass)
        ) {
          missingInputs.push({
            pointer: `/form8938/assets/${idx}/assetClass`,
            formId: 'F8938',
            sourceDocType: 'FOREIGN_ACCOUNT_STATEMENT',
            required: true,
            reason: 'Asset class routes the record to Form 8938 Part I (deposit/custodial) vs Part II (other assets).',
            authorityRef: fatcaAuth,
          });
        }
        if (
          typeof asset?.institutionCountryCd !== 'string' ||
          !/^[A-Z]{2}$/.test(asset.institutionCountryCd)
        ) {
          missingInputs.push({
            pointer: `/form8938/assets/${idx}/institutionCountryCd`,
            formId: 'F8938',
            sourceDocType: 'FOREIGN_ACCOUNT_STATEMENT',
            required: true,
            reason: 'ISO-2 country code of the foreign financial institution or issuer is required.',
            authorityRef: fatcaAuth,
          });
        }
        if (!isNonNegativeInt(asset?.maxValueCents)) {
          missingInputs.push({
            pointer: `/form8938/assets/${idx}/maxValueCents`,
            formId: 'F8938',
            sourceDocType: 'FOREIGN_ACCOUNT_STATEMENT',
            boxRef: 'Form 8938 Maximum Value',
            required: true,
            reason: 'Peak annual USD value in cents is required for Form 8938 any-day threshold and FBAR checks.',
            authorityRef: fatcaAuth,
          });
        }
        if (!isNonNegativeInt(asset?.yearEndValueCents)) {
          missingInputs.push({
            pointer: `/form8938/assets/${idx}/yearEndValueCents`,
            formId: 'F8938',
            sourceDocType: 'FOREIGN_ACCOUNT_STATEMENT',
            boxRef: 'Form 8938 Year-End Value',
            required: true,
            reason: 'Dec 31 USD value in cents is required for Form 8938 year-end threshold evaluation.',
            authorityRef: fatcaAuth,
          });
        }
      });
    }
  } else {
    prunedBranches.push({
      branchId: 'tier3_form_8938_fatca',
      prunedPointers: [
        '/form8938/qualifiesAbroadThresholdInd',
        '/form8938/assets/*/maxValueCents',
        '/form8938/assets/*/yearEndValueCents',
      ],
      reason: 'Form 8938 FATCA branch pruned when no specified foreign financial assets are signaled.',
      authorityRef: fatcaAuth,
    });
  }

  // 2. Form 8606 branch
  const f8606Active =
    f8606List.length > 0 ||
    signals?.hasForm8606NondeductibleIra === true ||
    signals?.hasBackdoorRothConversion === true ||
    scopeTriggers?.hasForm8606NondeductibleIra === true;

  if (f8606Active) {
    resolvedFormSet.add('F8606');
    if (f8606List.length === 0) {
      missingInputs.push({
        pointer: '/form8606',
        formId: 'F8606',
        sourceDocType: '1099_R',
        boxRef: 'Form 8606 Parts I–II',
        required: true,
        reason: 'At least one per-spouse Form 8606 filing entry is required when nondeductible IRA or Backdoor Roth activity is signaled.',
        authorityRef: f8606Auth,
      });
    } else {
      f8606List.forEach((rawFiling, idx) => {
        const filing = asRecord(rawFiling);
        const owner = filing?.owner === 'SPOUSE' ? 'SPOUSE' : 'TAXPAYER';
        const ageBand = owner === 'SPOUSE' ? header?.spouseAgeBand : header?.taxpayerAgeBand;

        if (!isNonNegativeInt(filing?.nondeductibleContributionsCents)) {
          missingInputs.push({
            pointer: `/form8606/${idx}/nondeductibleContributionsCents`,
            formId: 'F8606',
            boxRef: 'Form 8606 Line 1',
            required: true,
            reason: 'Nondeductible Traditional IRA contributions for the tax year (in cents; use 0 if conversion only).',
            authorityRef: ruleset.form8606.iraAnnualContributionLimitUnder50Dollars.authority,
          });
        }
        if (!isNonNegativeInt(filing?.priorYearTotalBasisCents)) {
          missingInputs.push({
            pointer: `/form8606/${idx}/priorYearTotalBasisCents`,
            formId: 'F8606',
            boxRef: 'Form 8606 Line 2',
            required: true,
            reason: 'Prior-year unrecovered Traditional IRA basis carryforward (in cents; use 0 if none).',
            authorityRef: f8606Auth,
          });
        }
        if (!isNonNegativeInt(filing?.yearEndTradSepSimpleIraValueCents)) {
          missingInputs.push({
            pointer: `/form8606/${idx}/yearEndTradSepSimpleIraValueCents`,
            formId: 'F8606',
            boxRef: 'Form 8606 Line 6',
            required: true,
            reason: 'Dec 31 aggregate value of all Traditional, SEP, and SIMPLE IRAs (in cents; required for pro-rata Line 10 ratio).',
            authorityRef: f8606Auth,
          });
        }
        if (!isNonNegativeInt(filing?.totalRothConversionsCents)) {
          missingInputs.push({
            pointer: `/form8606/${idx}/totalRothConversionsCents`,
            formId: 'F8606',
            sourceDocType: '1099_R',
            boxRef: 'Form 8606 Line 8 / Line 16',
            required: true,
            reason: 'Total Roth IRA conversions for the tax year (in cents; use 0 if contribution only).',
            authorityRef: f8606Auth,
          });
        }
        if (ageBand === '24_to_54' && typeof filing?.age50OrOlderInd !== 'boolean') {
          missingInputs.push({
            pointer: `/form8606/${idx}/age50OrOlderInd`,
            formId: 'F8606',
            boxRef: 'Form 8606 Line 1',
            required: false,
            reason: 'Confirm age 50+ status within the 24_to_54 age band to apply the IRA catch-up contribution limit.',
            authorityRef: ruleset.form8606.iraCatchUpAge50Dollars.authority,
          });
        }
      });
    }
  } else {
    prunedBranches.push({
      branchId: 'tier3_form_8606_backdoor_roth',
      prunedPointers: [
        '/form8606/*/nondeductibleContributionsCents',
        '/form8606/*/priorYearTotalBasisCents',
        '/form8606/*/yearEndTradSepSimpleIraValueCents',
        '/form8606/*/totalRothConversionsCents',
      ],
      reason: 'Form 8606 branch pruned when no nondeductible Traditional IRA or Backdoor Roth activity is signaled.',
      authorityRef: f8606Auth,
    });
  }

  return {
    taxYear,
    isCompleteForCalculation: missingInputs.every((item) => !item.required),
    activeBlockedCodes: [],
    missingInputs,
    resolvedForms: Array.from(resolvedFormSet),
    prunedBranches,
  };
}

/**
 * Returns authoritative Wave 4 Tier 3 rule fact cards for topics `'fatca_8938'`, `'form_8606'`,
 * and `'fbar'` derived directly from `getRuleset(taxYear)`.
 */
export function getTier3Form8938And8606RuleFacts(
  query: Tier3Form8938And8606RuleFactQuery = {},
  taxYear: TaxYear = TAX_YEAR
): Tier3Form8938And8606RuleFactCard[] {
  const ruleset = getRuleset(taxYear);
  const cards: Tier3Form8938And8606RuleFactCard[] = [];

  for (const status of FILING_STATUSES) {
    const domYe = ruleset.fatcaForm8938.domesticYearEndThresholdByStatus[status];
    const domAd = ruleset.fatcaForm8938.domesticAnyDayThresholdByStatus[status];
    const abrYe = ruleset.fatcaForm8938.abroadYearEndThresholdByStatus[status];
    const abrAd = ruleset.fatcaForm8938.abroadAnyDayThresholdByStatus[status];

    cards.push({
      factId: `fatca_8938_${taxYear}_${status.toLowerCase()}`,
      taxYear,
      topic: 'fatca_8938',
      formId: 'F8938',
      filingStatus: status,
      title: `TY ${taxYear} Form 8938 FATCA Thresholds (${status})`,
      parameters: {
        domesticYearEndThresholdDollars: domYe.value,
        domesticAnyDayThresholdDollars: domAd.value,
        abroadYearEndThresholdDollars: abrYe.value,
        abroadAnyDayThresholdDollars: abrAd.value,
        fbarThresholdDollars: 10_000,
      },
      summary: `Form 8938 (${status}) attaches above $${domYe.value.toLocaleString('en-US')} year-end / $${domAd.value.toLocaleString('en-US')} any-day (domestic) or $${abrYe.value.toLocaleString('en-US')} year-end / $${abrAd.value.toLocaleString('en-US')} any-day (abroad). Separate FBAR applies above $10,000.`,
      authorityRef: domYe.authority,
    });
  }

  const under50 = ruleset.form8606.iraAnnualContributionLimitUnder50Dollars;
  const catchUp = ruleset.form8606.iraCatchUpAge50Dollars;
  const places = ruleset.form8606.line10RatioDecimalPlaces;

  cards.push({
    factId: `form_8606_${taxYear}_limits_and_pro_rata`,
    taxYear,
    topic: 'form_8606',
    formId: 'F8606',
    title: `TY ${taxYear} Form 8606 IRA Limits & Pro-Rata Ratio`,
    parameters: {
      iraAnnualContributionLimitUnder50Dollars: under50.value,
      iraCatchUpAge50Dollars: catchUp.value,
      iraTotalLimitAge50PlusDollars: under50.value + catchUp.value,
      line10RatioDecimalPlaces: places.value,
      line10RatioScale: 100_000,
    },
    summary: `TY ${taxYear} annual Traditional/Roth IRA limit is $${under50.value.toLocaleString('en-US')} (+$${catchUp.value.toLocaleString('en-US')} age 50+ = $${(under50.value + catchUp.value).toLocaleString('en-US')}); Form 8606 Line 10 rounds pro-rata basis ratio to ${places.value} decimal places (integer scale 100,000).`,
    authorityRef: under50.authority,
  });

  cards.push({
    factId: `fbar_coordination_${taxYear}`,
    taxYear,
    topic: 'fbar',
    formId: 'FINCEN_114',
    title: `TY ${taxYear} FinCEN Form 114 (FBAR) Coordination`,
    parameters: {
      aggregateThresholdDollars: 10_000,
      filedSeparatelyFromForm1040: true,
    },
    summary:
      'FinCEN Form 114 (FBAR) applies when aggregate foreign financial account balances exceed $10,000 on any day of the calendar year, even when below Form 8938 FATCA thresholds.',
    authorityRef: makeFormLineAuthority(
      taxYear,
      '31 U.S.C. § 5314; 31 C.F.R. § 1010.350; FinCEN Form 114',
      'Schedule B Part III / FinCEN Form 114',
      'form1040'
    ),
  });

  return cards.filter((card) => {
    if (query.topic !== undefined && card.topic !== query.topic) return false;
    if (query.formId !== undefined && card.formId !== query.formId) return false;
    if (query.filingStatus !== undefined && card.filingStatus !== query.filingStatus) return false;
    return true;
  });
}
