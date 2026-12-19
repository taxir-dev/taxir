import {
  HOUSING_LOCALITY_CODES,
  TAX_YEAR,
  getRuleset,
  type AuthorityRef,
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
} from '../types.js';

/** Wave 4 Form 2555 FEIE rule-fact topics. */
export const TIER3_FEIE_2555_RULE_FACT_TOPICS = ['feie'] as const;

export type Tier3Feie2555RuleFactTopic = (typeof TIER3_FEIE_2555_RULE_FACT_TOPICS)[number];

/** Rule-fact card tailored to Tier 3 Form 2555 FEIE & Foreign Housing rules. */
export interface Tier3Feie2555RuleFactCard extends Omit<RuleFactCard, 'topic'> {
  readonly topic: Tier3Feie2555RuleFactTopic;
}

/** Query filter accepted by `getTier3Feie2555RuleFacts`. */
export interface Tier3Feie2555RuleFactQuery extends Omit<RuleFactQuery, 'topic'> {
  readonly topic?: Tier3Feie2555RuleFactTopic;
}

/** Extended intake signals for Form 2555 FEIE, Foreign Housing, and Totalization SE discovery. */
export interface Tier3Feie2555Signals extends IntakeSignals {
  readonly claimsForm2555Feie?: boolean;
  readonly hasForeignHousingExpenses?: boolean;
  readonly hasUsGovtForeignEmployer?: boolean;
  readonly revokedPriorFeieWithin5Years?: boolean;
  readonly hasTotalizationSeExemption?: boolean;
  readonly hasForeignSelfEmploymentIncome?: boolean;
}

/** Tier 3 Form 2555 intake discovery assessment. */
export interface Tier3Feie2555IntakeAssessment {
  readonly taxYear: TaxYear;
  readonly requiredForms: readonly FormRequirement[];
  readonly optionalForms: readonly FormRequirement[];
  readonly blockedForms: readonly BlockedFormNotice[];
  readonly warnings: readonly IntakeWarning[];
  readonly requiredDocuments: readonly SourceDocumentRequirement[];
  readonly activeTopics: readonly Tier3Feie2555RuleFactTopic[];
  readonly authorityRefs: readonly AuthorityRef[];
}

/** Branch-pruned completeness plan for `form2555` and Totalization SE exemption inputs. */
export interface Tier3Feie2555MissingInputPlan {
  readonly taxYear: TaxYear;
  readonly isCompleteForCalculation: boolean;
  readonly activeBlockedCodes: readonly HardStopLintCode[];
  readonly activeLintCodes: readonly LintCode[];
  readonly missingInputs: readonly MissingInputItem[];
  readonly resolvedForms: readonly FormId[];
  readonly prunedBranches: readonly PrunedBranchNote[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_COUNTRY_RE = /^[A-Z]{2}$/;
const VALID_EMPLOYER_TYPES = new Set(['US_COMPANY', 'FOREIGN_ENTITY', 'US_GOVT', 'SELF_EMPLOYED']);
const VALID_QUALIFICATION_TESTS = new Set(['BONA_FIDE_RESIDENCE', 'PHYSICAL_PRESENCE']);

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

function isIsoDate(val: unknown): val is string {
  return typeof val === 'string' && ISO_DATE_RE.test(val);
}

function isIsoCountryCode(val: unknown): val is string {
  return typeof val === 'string' && ISO_COUNTRY_RE.test(val);
}

function isHousingLocalityCode(val: unknown): val is string {
  return typeof val === 'string' && (HOUSING_LOCALITY_CODES as readonly string[]).includes(val);
}

/**
 * Builds declarative form triggers for Tier 3 Form 2555 FEIE, Foreign Housing,
 * IRC § 911(f) FEITW stacking, IRC § 24(d)(3) ACTC bar, and Totalization SE exemption.
 */
export function buildTier3Feie2555FormTriggers(
  taxYear: TaxYear = TAX_YEAR
): readonly DeclarativeFormTrigger[] {
  const ruleset = getRuleset(taxYear);
  const feieRules = ruleset.foreignEarnedIncome;
  const maxExcl = feieRules.maxExclusionDollars.value;
  const housingBase = feieRules.housingBaseAnnualDollars.value;
  const housingStdCap = feieRules.housingStandardCapAnnualDollars.value;
  const pptDays = feieRules.pptRequiredForeignDays.value;

  return [
    {
      triggerId: 'tier3_f2555_feie',
      formId: 'F2555',
      disposition: 'REQUIRED',
      signalPredicates: [
        'claimsForm2555Feie === true',
        'hasForeignEarnedIncomeOrPresence === true',
      ],
      reason: `Form 2555 computes the TY ${taxYear} Foreign Earned Income Exclusion (up to $${maxExcl.toLocaleString('en-US')}) and Foreign Housing Exclusion/Deduction (base $${housingBase.toLocaleString('en-US')}, standard cap $${housingStdCap.toLocaleString('en-US')}).`,
      authorityRef: feieRules.maxExclusionDollars.authority,
    },
    {
      triggerId: 'tier3_sch_1_f2555_flow',
      formId: 'SCH_1',
      disposition: 'REQUIRED',
      signalPredicates: ['claimsForm2555Feie === true'],
      reason:
        'Schedule 1 Line 8d reports the negative Form 2555 exclusion and Line 24j reports any self-employed foreign housing deduction.',
      authorityRef: getFormAuthority(taxYear, 'SCH_1'),
    },
    {
      triggerId: 'tier3_f2555_us_govt_disqualified',
      formId: 'F2555',
      disposition: 'WARNING',
      lintCode: 'ERR_FORM_2555_US_GOVT_DISQUALIFIED',
      signalPredicates: ['hasUsGovtForeignEmployer === true'],
      reason:
        'U.S. government employees paid by the United States or its agencies are disqualified from claiming the FEIE under IRC § 911(b)(1)(B)(ii).',
      authorityRef: feieRules.maxExclusionDollars.authority,
    },
    {
      triggerId: 'tier3_f2555_ppt_days_below_330',
      formId: 'F2555',
      disposition: 'WARNING',
      lintCode: 'ERR_FORM_2555_PPT_DAYS_BELOW_330',
      signalPredicates: [`qualificationTest === "PHYSICAL_PRESENCE" && foreignDays < ${pptDays}`],
      reason: `Physical Presence Test requires at least ${pptDays} full foreign days in a consecutive 12-month period under IRC § 911(d)(1)(B).`,
      authorityRef: feieRules.pptRequiredForeignDays.authority,
    },
    {
      triggerId: 'tier3_f2555_revoked_within_5_years',
      formId: 'F2555',
      disposition: 'WARNING',
      lintCode: 'ERR_FORM_2555_REVOKED_WITHIN_5_YEARS',
      signalPredicates: ['revokedPriorFeieWithin5Years === true'],
      reason:
        'Prior revocation of Form 2555 bars re-election for 5 tax years without IRS consent under IRC § 911(e)(2).',
      authorityRef: feieRules.maxExclusionDollars.authority,
    },
    {
      triggerId: 'tier3_f2555_feitw_stacking',
      formId: 'F2555',
      disposition: 'WARNING',
      lintCode: 'INFO_FORM_2555_FEITW_STACKING_APPLIED',
      signalPredicates: ['claimsForm2555Feie === true && taxableIncomeDollars > 0'],
      reason:
        'IRC § 911(f) requires stacking net excluded foreign earned income beneath non-excluded taxable income via the Foreign Earned Income Tax Worksheet.',
      authorityRef: feieRules.maxExclusionDollars.authority,
    },
    {
      triggerId: 'tier3_f2555_actc_bar',
      formId: 'SCH_8812',
      disposition: 'WARNING',
      lintCode: 'INFO_FORM_2555_ACTC_BARRED',
      signalPredicates: [
        'claimsForm2555Feie === true && hasQualifyingChildrenOrDependents === true',
      ],
      reason:
        'IRC § 24(d)(3) bars the refundable Additional Child Tax Credit (Schedule 8812) when Form 2555 is attached.',
      authorityRef: ruleset.childTaxCredit.actcMaxPerChildDollars.authority,
    },
    {
      triggerId: 'tier3_totalization_se_exemption',
      formId: 'SCH_SE',
      disposition: 'WARNING',
      lintCode: 'INFO_TOTALIZATION_SE_EXEMPTION_APPLIED',
      signalPredicates: ['hasTotalizationSeExemption === true'],
      reason:
        'IRC § 1401(c) exempts self-employment income from Schedule SE tax when covered by a bilateral Social Security Totalization Agreement.',
      authorityRef: makeFormLineAuthority(
        taxYear,
        'IRC § 1401(c); Schedule SE Instructions (Totalization Agreement Exemption)',
        'Schedule SE Line 4a',
        'form1040'
      ),
    },
  ];
}

/**
 * Assesses Tier 3 Form 2555 FEIE, Foreign Housing, and Totalization SE intake requirements,
 * required source documents, advisories, and rule-fact topics from zero-PII signals.
 */
export function assessTier3Feie2555Intake(
  signals: Tier3Feie2555Signals,
  taxYear: TaxYear = TAX_YEAR
): Tier3Feie2555IntakeAssessment {
  const ruleset = getRuleset(taxYear);
  const feieRules = ruleset.foreignEarnedIncome;
  const maxExcl = feieRules.maxExclusionDollars.value;

  const requiredForms: FormRequirement[] = [];
  const optionalForms: FormRequirement[] = [];
  const blockedForms: BlockedFormNotice[] = [];
  const warnings: IntakeWarning[] = [];
  const requiredDocuments: SourceDocumentRequirement[] = [];
  const activeTopics = new Set<Tier3Feie2555RuleFactTopic>();

  const claimsFeie =
    signals.claimsForm2555Feie === true || signals.hasForeignEarnedIncomeOrPresence === true;

  if (claimsFeie) {
    activeTopics.add('feie');
    requiredForms.push(
      {
        formId: 'F2555',
        required: true,
        reason: `Form 2555 is required to evaluate the TY ${taxYear} Foreign Earned Income Exclusion (up to $${maxExcl.toLocaleString('en-US')}) and Foreign Housing Exclusion/Deduction.`,
        authorityRef: feieRules.maxExclusionDollars.authority,
      },
      {
        formId: 'SCH_1',
        required: true,
        reason:
          'Schedule 1 Line 8d carries the negative Form 2555 exclusion and Line 24j carries any self-employed foreign housing deduction.',
        authorityRef: getFormAuthority(taxYear, 'SCH_1'),
      }
    );

    if (signals.hasW2Wages === true || signals.hasW2Wages === undefined) {
      requiredDocuments.push({
        docType: 'W2',
        required: false,
        targetForms: ['F1040', 'F2555'],
        reason: 'Wage statements or foreign payroll summaries for foreign earned wages and employer-provided housing.',
        authorityRef: feieRules.maxExclusionDollars.authority,
      });
    }

    if (signals.hasSelfEmploymentIncome === true || signals.hasForeignSelfEmploymentIncome === true) {
      requiredDocuments.push({
        docType: '1099_NEC',
        required: false,
        targetForms: ['SCH_C', 'SCH_SE', 'F2555'],
        reason: 'Foreign or domestic self-employment income statements for Form 2555 and Schedule SE.',
        authorityRef: feieRules.maxExclusionDollars.authority,
      });
    }

    requiredDocuments.push({
      docType: 'PAYMENT_RECORD',
      required: true,
      targetForms: ['F2555'],
      reason:
        signals.hasForeignHousingExpenses === true
          ? 'Foreign travel calendar (BFR/PPT dates), lease/utility housing receipts, and allocable deduction records.'
          : 'Foreign travel calendar (BFR/PPT qualification dates), tax home documentation, and foreign income records.',
      authorityRef: feieRules.housingBaseAnnualDollars.authority,
    });

    if (signals.hasUsGovtForeignEmployer === true) {
      warnings.push({
        code: 'ERR_FORM_2555_US_GOVT_DISQUALIFIED',
        severity: 'WARNING',
        formId: 'F2555',
        message:
          'U.S. government employer compensation is disqualified from Form 2555 FEIE under IRC § 911(b)(1)(B)(ii).',
        authorityRef: feieRules.maxExclusionDollars.authority,
      });
    }

    if (signals.revokedPriorFeieWithin5Years === true) {
      warnings.push({
        code: 'ERR_FORM_2555_REVOKED_WITHIN_5_YEARS',
        severity: 'WARNING',
        formId: 'F2555',
        message:
          'A prior FEIE revocation within the last 5 tax years bars claiming Form 2555 without IRS approval (IRC § 911(e)(2)).',
        authorityRef: feieRules.maxExclusionDollars.authority,
      });
    }

    if (
      signals.hasQualifyingChildrenOrDependents === true ||
      (signals.qualifyingChildrenCount ?? 0) > 0
    ) {
      warnings.push({
        code: 'INFO_FORM_2555_ACTC_BARRED',
        severity: 'INFO',
        formId: 'SCH_8812',
        message:
          'Claiming Form 2555 bars the refundable Additional Child Tax Credit (Schedule 8812) under IRC § 24(d)(3).',
        authorityRef: ruleset.childTaxCredit.actcMaxPerChildDollars.authority,
      });
    }

    warnings.push({
      code: 'INFO_FORM_2555_FEITW_STACKING_APPLIED',
      severity: 'INFO',
      formId: 'F2555',
      message:
        'Non-excluded income is stacked above Form 2555 excluded income under IRC § 911(f) Foreign Earned Income Tax Worksheet.',
      authorityRef: feieRules.maxExclusionDollars.authority,
    });
  }

  if (signals.hasTotalizationSeExemption === true) {
    activeTopics.add('feie');
    optionalForms.push({
      formId: 'SCH_SE',
      required: false,
      reason:
        'Schedule SE tax is exempted under a Social Security Totalization Agreement (retain Certificate of Coverage).',
      authorityRef: makeFormLineAuthority(
        taxYear,
        'IRC § 1401(c); Schedule SE Instructions (Totalization Agreement Exemption)',
        'Schedule SE Line 4a',
        'form1040'
      ),
    });
    warnings.push({
      code: 'INFO_TOTALIZATION_SE_EXEMPTION_APPLIED',
      severity: 'INFO',
      formId: 'SCH_SE',
      message:
        'Bilateral Social Security Totalization Agreement exemption waives Schedule SE self-employment tax under IRC § 1401(c).',
      authorityRef: makeFormLineAuthority(
        taxYear,
        'IRC § 1401(c); Schedule SE Instructions (Totalization Agreement Exemption)',
        'Schedule SE Line 4a',
        'form1040'
      ),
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
    activeTopics: Array.from(activeTopics),
    authorityRefs,
  };
}

/**
 * Performs deterministic branch-pruned missing-input resolution over `form2555`
 * and `selfEmployment.totalizationCountryCd`.
 */
export function getTier3Feie2555MissingInputs(
  partialReturn: Record<string, unknown>,
  signals?: Tier3Feie2555Signals
): Tier3Feie2555MissingInputPlan {
  const rawYear = partialReturn.taxYear;
  const taxYear: TaxYear =
    rawYear === undefined ? TAX_YEAR : getRuleset(rawYear as TaxYear).taxYear;
  const ruleset = getRuleset(taxYear);
  const feieRules = ruleset.foreignEarnedIncome;

  const filings = asArray(partialReturn.form2555);
  const selfEmployment = asRecord(partialReturn.selfEmployment);
  const scopeTriggers = asRecord(partialReturn.scopeTriggers);

  const hasFeieSignal =
    signals?.claimsForm2555Feie === true ||
    signals?.hasForeignEarnedIncomeOrPresence === true ||
    scopeTriggers?.claimsForm2555Feie === true;
  const hasTotalization =
    selfEmployment?.exemptTotalizationInd === true ||
    signals?.hasTotalizationSeExemption === true;

  const missingInputs: MissingInputItem[] = [];
  const prunedBranches: PrunedBranchNote[] = [];
  const resolvedFormSet = new Set<FormId>();
  const blockedSet = new Set<HardStopLintCode>();
  const activeLintSet = new Set<LintCode>();

  const feieAuth = feieRules.maxExclusionDollars.authority;
  const housingAuth = feieRules.housingBaseAnnualDollars.authority;
  const pptAuth = feieRules.pptRequiredForeignDays.authority;
  const totalizationAuth = makeFormLineAuthority(
    taxYear,
    'IRC § 1401(c); Schedule SE Instructions (Totalization Agreement Exemption)',
    'Schedule SE Line 4a',
    'form1040'
  );

  if (filings.length === 0 && !hasFeieSignal) {
    prunedBranches.push({
      branchId: 'tier3_form_2555',
      prunedPointers: ['/form2555'],
      reason:
        'Form 2555 branch pruned because no foreign earned income exclusion filings or signals exist.',
      authorityRef: feieAuth,
    });
  } else {
    resolvedFormSet.add('F2555');
    resolvedFormSet.add('SCH_1');

    if (filings.length === 0) {
      missingInputs.push(
        {
          pointer: '/form2555/0/employerTypeCd',
          formId: 'F2555',
          sourceDocType: 'W2',
          boxRef: 'Form 2555 Part I Line 6',
          required: true,
          reason: 'Employer relationship classification is required to verify IRC § 911 eligibility.',
          authorityRef: feieAuth,
        },
        {
          pointer: '/form2555/0/taxHomeCountryCd',
          formId: 'F2555',
          sourceDocType: 'PAYMENT_RECORD',
          boxRef: 'Form 2555 Part I Line 1',
          required: true,
          reason: 'ISO-2 country code for the foreign tax home is required.',
          authorityRef: feieAuth,
        },
        {
          pointer: '/form2555/0/taxHomeEstablishedDt',
          formId: 'F2555',
          sourceDocType: 'PAYMENT_RECORD',
          boxRef: 'Form 2555 Part I Line 9',
          required: true,
          reason: 'Date the foreign tax home was established (YYYY-MM-DD) is required.',
          authorityRef: feieAuth,
        },
        {
          pointer: '/form2555/0/qualificationTest',
          formId: 'F2555',
          sourceDocType: 'PAYMENT_RECORD',
          boxRef: 'Form 2555 Part II / Part III',
          required: true,
          reason: 'Select either BONA_FIDE_RESIDENCE or PHYSICAL_PRESENCE qualification test.',
          authorityRef: pptAuth,
        },
        {
          pointer: '/form2555/0/qualifyingDaysInTaxYear',
          formId: 'F2555',
          sourceDocType: 'PAYMENT_RECORD',
          boxRef: 'Form 2555 Line 31 / Line 38',
          required: true,
          reason: 'Number of qualifying days in the tax year is required for FEIE and housing proration.',
          authorityRef: feieRules.daysInTaxYear.authority,
        }
      );
    } else {
      filings.forEach((rawFiling, i) => {
        const filing = asRecord(rawFiling);

        if (typeof filing?.employerTypeCd !== 'string' || !VALID_EMPLOYER_TYPES.has(filing.employerTypeCd)) {
          missingInputs.push({
            pointer: `/form2555/${i}/employerTypeCd`,
            formId: 'F2555',
            sourceDocType: 'W2',
            boxRef: 'Form 2555 Part I Line 6',
            required: true,
            reason: 'Employer type code is required (US_COMPANY, FOREIGN_ENTITY, US_GOVT, or SELF_EMPLOYED).',
            authorityRef: feieAuth,
          });
        } else if (filing.employerTypeCd === 'US_GOVT') {
          activeLintSet.add('ERR_FORM_2555_US_GOVT_DISQUALIFIED');
        }

        if (filing?.revokedPriorFeieWithin5YearsInd === true) {
          activeLintSet.add('ERR_FORM_2555_REVOKED_WITHIN_5_YEARS');
        }

        if (!isIsoCountryCode(filing?.taxHomeCountryCd)) {
          missingInputs.push({
            pointer: `/form2555/${i}/taxHomeCountryCd`,
            formId: 'F2555',
            sourceDocType: 'PAYMENT_RECORD',
            boxRef: 'Form 2555 Part I Line 1',
            required: true,
            reason: 'ISO-2 country code for the foreign tax home is required.',
            authorityRef: feieAuth,
          });
        }

        if (!isIsoDate(filing?.taxHomeEstablishedDt)) {
          missingInputs.push({
            pointer: `/form2555/${i}/taxHomeEstablishedDt`,
            formId: 'F2555',
            sourceDocType: 'PAYMENT_RECORD',
            boxRef: 'Form 2555 Part I Line 9',
            required: true,
            reason: 'Date the foreign tax home was established (YYYY-MM-DD) is required.',
            authorityRef: feieAuth,
          });
        }

        const qualTest = filing?.qualificationTest;
        if (typeof qualTest !== 'string' || !VALID_QUALIFICATION_TESTS.has(qualTest)) {
          missingInputs.push({
            pointer: `/form2555/${i}/qualificationTest`,
            formId: 'F2555',
            sourceDocType: 'PAYMENT_RECORD',
            boxRef: 'Form 2555 Part II / Part III',
            required: true,
            reason: 'Specify BONA_FIDE_RESIDENCE or PHYSICAL_PRESENCE.',
            authorityRef: pptAuth,
          });
        } else if (qualTest === 'BONA_FIDE_RESIDENCE') {
          prunedBranches.push({
            branchId: `form2555_${i}_ppt_dates`,
            prunedPointers: [
              `/form2555/${i}/pptPeriodStartDt`,
              `/form2555/${i}/pptPeriodEndDt`,
            ],
            reason: 'Physical Presence Test 12-month period dates pruned for Bona Fide Residence filing.',
            authorityRef: pptAuth,
          });

          if (!isIsoDate(filing?.bonaFideResidenceStartDt)) {
            missingInputs.push({
              pointer: `/form2555/${i}/bonaFideResidenceStartDt`,
              formId: 'F2555',
              sourceDocType: 'PAYMENT_RECORD',
              boxRef: 'Form 2555 Part II Line 10',
              required: true,
              reason: 'Bona Fide Residence start date (YYYY-MM-DD) is required.',
              dependsOnPointers: [`/form2555/${i}/qualificationTest`],
              authorityRef: feieAuth,
            });
          }
        } else if (qualTest === 'PHYSICAL_PRESENCE') {
          prunedBranches.push({
            branchId: `form2555_${i}_bfr_dates`,
            prunedPointers: [
              `/form2555/${i}/bonaFideResidenceStartDt`,
              `/form2555/${i}/bonaFideResidenceEndDt`,
            ],
            reason: 'Bona Fide Residence dates pruned for Physical Presence Test filing.',
            authorityRef: feieAuth,
          });

          if (!isIsoDate(filing?.pptPeriodStartDt)) {
            missingInputs.push({
              pointer: `/form2555/${i}/pptPeriodStartDt`,
              formId: 'F2555',
              sourceDocType: 'PAYMENT_RECORD',
              boxRef: 'Form 2555 Part III Line 16',
              required: true,
              reason: 'Physical Presence Test 12-month period start date (YYYY-MM-DD) is required.',
              dependsOnPointers: [`/form2555/${i}/qualificationTest`],
              authorityRef: pptAuth,
            });
          }
          if (!isIsoDate(filing?.pptPeriodEndDt)) {
            missingInputs.push({
              pointer: `/form2555/${i}/pptPeriodEndDt`,
              formId: 'F2555',
              sourceDocType: 'PAYMENT_RECORD',
              boxRef: 'Form 2555 Part III Line 16',
              required: true,
              reason: 'Physical Presence Test 12-month period end date (YYYY-MM-DD) is required.',
              dependsOnPointers: [`/form2555/${i}/qualificationTest`],
              authorityRef: pptAuth,
            });
          }
        }

        if (!isNonNegativeInt(filing?.qualifyingDaysInTaxYear)) {
          missingInputs.push({
            pointer: `/form2555/${i}/qualifyingDaysInTaxYear`,
            formId: 'F2555',
            sourceDocType: 'PAYMENT_RECORD',
            boxRef: 'Form 2555 Line 31 / Line 38',
            required: true,
            reason: 'Qualifying days inside the tax year are required for FEIE and housing proration.',
            authorityRef: feieRules.daysInTaxYear.authority,
          });
        } else if (
          qualTest === 'PHYSICAL_PRESENCE' &&
          asArray(filing?.travelLog).length === 0 &&
          filing.qualifyingDaysInTaxYear < feieRules.pptRequiredForeignDays.value
        ) {
          const taxYearPrefix = `${taxYear}-`;
          const straddles =
            (isIsoDate(filing?.pptPeriodStartDt) && !filing.pptPeriodStartDt.startsWith(taxYearPrefix)) ||
            (isIsoDate(filing?.pptPeriodEndDt) && !filing.pptPeriodEndDt.startsWith(taxYearPrefix));
          if (!straddles) {
            activeLintSet.add('ERR_FORM_2555_PPT_DAYS_BELOW_330');
          }
        }

        const hasWages = isNonNegativeInt(filing?.foreignEmployerWagesCents);
        const hasSe = isNonNegativeInt(filing?.foreignSelfEmploymentIncomeCents);
        const hasEmpHousing = isNonNegativeInt(filing?.employerProvidedHousingCents);
        if (!hasWages && !hasSe && !hasEmpHousing) {
          missingInputs.push({
            pointer: `/form2555/${i}/foreignEmployerWagesCents`,
            formId: 'F2555',
            sourceDocType: 'W2',
            boxRef: 'Form 2555 Part IV Line 19 / Line 22g',
            required: true,
            reason:
              'Provide foreign earned income (foreignEmployerWagesCents, employerProvidedHousingCents, or foreignSelfEmploymentIncomeCents).',
            authorityRef: feieAuth,
          });
        }

        const claimsHousing =
          filing?.claimsHousingExclusionOrDeductionInd !== false;
        if (claimsHousing) {
          if (!isHousingLocalityCode(filing?.housingLocalityCd)) {
            missingInputs.push({
              pointer: `/form2555/${i}/housingLocalityCd`,
              formId: 'F2555',
              sourceDocType: 'PAYMENT_RECORD',
              boxRef: 'Form 2555 Line 29b',
              required: true,
              reason:
                'Housing locality code (or DEFAULT) is required to determine the Notice foreign housing expense limit.',
              dependsOnPointers: [`/form2555/${i}/claimsHousingExclusionOrDeductionInd`],
              authorityRef: feieRules.housingLimitByLocalityDollars.DEFAULT.authority,
            });
          }

          if (
            !isNonNegativeInt(filing?.qualifiedHousingExpensesCents) &&
            !isNonNegativeInt(filing?.employerProvidedHousingCents)
          ) {
            missingInputs.push({
              pointer: `/form2555/${i}/qualifiedHousingExpensesCents`,
              formId: 'F2555',
              sourceDocType: 'PAYMENT_RECORD',
              boxRef: 'Form 2555 Line 28',
              required: true,
              reason:
                'Qualified foreign housing expenses in integer cents are required when claiming the housing exclusion or deduction.',
              dependsOnPointers: [`/form2555/${i}/claimsHousingExclusionOrDeductionInd`],
              authorityRef: housingAuth,
            });
          }
        } else {
          prunedBranches.push({
            branchId: `form2555_${i}_housing`,
            prunedPointers: [
              `/form2555/${i}/qualifiedHousingExpensesCents`,
              `/form2555/${i}/housingLocalityCd`,
              `/form2555/${i}/customAnnualHousingLimitDollars`,
            ],
            reason:
              'Foreign housing expense and locality pointers pruned because claimsHousingExclusionOrDeductionInd is false.',
            authorityRef: housingAuth,
          });
        }
      });
    }
  }

  if (hasTotalization) {
    activeLintSet.add('INFO_TOTALIZATION_SE_EXEMPTION_APPLIED');
    if (!isIsoCountryCode(selfEmployment?.totalizationCountryCd)) {
      missingInputs.push({
        pointer: '/selfEmployment/totalizationCountryCd',
        formId: 'SCH_SE',
        sourceDocType: 'PAYMENT_RECORD',
        boxRef: 'Schedule SE Totalization Certificate Country',
        required: false,
        reason:
          'Provide the ISO-2 partner country code for the bilateral Social Security Totalization Agreement Certificate of Coverage.',
        dependsOnPointers: ['/selfEmployment/exemptTotalizationInd'],
        authorityRef: totalizationAuth,
      });
    }
  } else {
    prunedBranches.push({
      branchId: 'self_employment_totalization',
      prunedPointers: ['/selfEmployment/totalizationCountryCd'],
      reason: 'Totalization partner country pruned because exemptTotalizationInd is not enabled.',
      authorityRef: totalizationAuth,
    });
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
 * Returns authoritative rule fact cards for `topic: 'feie'` derived directly from
 * `getRuleset(taxYear).foreignEarnedIncome` and related statutory provisions.
 */
export function getTier3Feie2555RuleFacts(
  query: Tier3Feie2555RuleFactQuery = {},
  taxYear: TaxYear = TAX_YEAR
): Tier3Feie2555RuleFactCard[] {
  const ruleset = getRuleset(taxYear);
  const feieRules = ruleset.foreignEarnedIncome;
  const maxExcl = feieRules.maxExclusionDollars.value;
  const housingBase = feieRules.housingBaseAnnualDollars.value;
  const housingStdCap = feieRules.housingStandardCapAnnualDollars.value;
  const daysInYear = feieRules.daysInTaxYear.value;
  const pptDays = feieRules.pptRequiredForeignDays.value;
  const londonCap = feieRules.housingLimitByLocalityDollars.GB_LONDON.value;
  const genevaCap = feieRules.housingLimitByLocalityDollars.CH_GENEVA.value;
  const hkCap = feieRules.housingLimitByLocalityDollars.HK_HONG_KONG.value;

  const cards: Tier3Feie2555RuleFactCard[] = [
    {
      factId: `feie_${taxYear}_max_exclusion_and_tests`,
      taxYear,
      topic: 'feie',
      formId: 'F2555',
      title: `TY ${taxYear} Form 2555 Max FEIE & Qualification Tests`,
      parameters: {
        maxExclusionDollars: maxExcl,
        daysInTaxYear: daysInYear,
        pptRequiredForeignDays: pptDays,
        usGovtDisqualified: true,
        revocationLockoutYears: 5,
      },
      summary: `TY ${taxYear} maximum FEIE is $${maxExcl.toLocaleString('en-US')} per qualifying spouse, prorated by qualifyingDaysInTaxYear / ${daysInYear}. Requires Bona Fide Residence or >= ${pptDays} full foreign days (Physical Presence Test); U.S. government wages and 5-year post-revocation claims are disqualified.`,
      authorityRef: feieRules.maxExclusionDollars.authority,
    },
    {
      factId: `feie_${taxYear}_foreign_housing_limits`,
      taxYear,
      topic: 'feie',
      formId: 'F2555',
      title: `TY ${taxYear} Form 2555 Foreign Housing Base & High-Cost Locality Caps`,
      parameters: {
        housingBaseRateBps: feieRules.housingBaseRateBps.value,
        housingBaseAnnualDollars: housingBase,
        housingStandardCapRateBps: feieRules.housingStandardCapRateBps.value,
        housingStandardCapAnnualDollars: housingStdCap,
        gbLondonLimitDollars: londonCap,
        chGenevaLimitDollars: genevaCap,
        hkHongKongLimitDollars: hkCap,
      },
      summary: `Annual housing base is $${housingBase.toLocaleString('en-US')} (16% of $${maxExcl.toLocaleString('en-US')}) and standard cap is $${housingStdCap.toLocaleString('en-US')} (30%), increased by IRS Notice high-cost locality caps (e.g., London $${londonCap.toLocaleString('en-US')}, Geneva $${genevaCap.toLocaleString('en-US')}, Hong Kong $${hkCap.toLocaleString('en-US')}). Employer-provided housing is excluded (Line 36); self-employed housing is deducted on Schedule 1 Line 24j.`,
      authorityRef: feieRules.housingBaseAnnualDollars.authority,
    },
    {
      factId: `feie_${taxYear}_feitw_and_actc_bar`,
      taxYear,
      topic: 'feie',
      formId: 'F2555',
      title: `TY ${taxYear} IRC § 911(f) FEITW Stacking & § 24(d)(3) ACTC Bar`,
      parameters: {
        feitwStackingRequired: true,
        sec911f2CapitalGainExcessAdjustment: true,
        barsRefundableActc: true,
        schedule1Line8dNegative: true,
        schedule1Line24jHousingDeduction: true,
      },
      summary:
        'Form 2555 net exclusion flows to Schedule 1 Line 8d as a negative adjustment and is added back for MAGI and IRC § 911(f) Foreign Earned Income Tax Worksheet stacking (with § 911(f)(2) capital-gain excess adjustment). Filing Form 2555 bars refundable ACTC (IRC § 24(d)(3)).',
      authorityRef: ruleset.childTaxCredit.actcMaxPerChildDollars.authority,
    },
    {
      factId: `feie_${taxYear}_totalization_se_exemption`,
      taxYear,
      topic: 'feie',
      formId: 'SCH_SE',
      title: `TY ${taxYear} Social Security Totalization Agreement SE Exemption`,
      parameters: {
        exemptsScheduleSeTax: true,
        requiresCertificateOfCoverage: true,
        lintCode: 'INFO_TOTALIZATION_SE_EXEMPTION_APPLIED',
      },
      summary:
        'Under IRC § 1401(c), foreign self-employment income covered by a bilateral U.S. Social Security Totalization Agreement is exempt from Schedule SE tax when exemptTotalizationInd is true.',
      authorityRef: makeFormLineAuthority(
        taxYear,
        'IRC § 1401(c); Schedule SE Instructions (Totalization Agreement Exemption)',
        'Schedule SE Line 4a',
        'form1040'
      ),
    },
  ];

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
