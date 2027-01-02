import {
  buildTaxIRInputJsonSchema,
  HARD_STOP_LINT_CODES,
  type HardStopLintCode,
} from '@taxir/core';
import type {
  AssessIntakeFn,
  GetMissingInputsFn,
  IntakeSignalsInput,
  LintReturnFn,
} from '../contracts.js';
import { ALL_STRATUM_1_CASES, type Stratum1GoldenCase } from '../golden/stratum-1-tier0.js';
import {
  ALL_STRATUM_6_CASES,
  STRATUM_6_GUARDRAIL_RETURNS,
  type Stratum6GuardrailCase,
} from '../golden/stratum-6-guardrails.js';

/** Layer 5 exhaustive classification of every leaf field in `TaxIRReturnInputSchema`. */
export type SchemaFieldCategory = 'CALCULATED' | 'METADATA' | 'LINT_GUARDRAIL';

/** Registry entry explaining how a schema leaf is consumed downstream. */
export interface SchemaFieldClassificationEntry {
  readonly category: SchemaFieldCategory;
  readonly consumer: '@taxir/calc' | '@taxir/lint' | '@taxir/core' | '@taxir/pdf' | 'state-handoff';
  readonly rationale: string;
}

/** Result of verifying 100% leaf coverage against `buildTaxIRInputJsonSchema()`. */
export interface SchemaFieldClassificationReport {
  readonly totalSchemaLeaves: number;
  readonly classifiedCount: number;
  readonly missingLeaves: readonly string[];
  readonly extraRegistryEntries: readonly string[];
  readonly passed: boolean;
}

/** Result of Layer 5 hard-stop reachability verification. */
export interface HardStopReachabilityReport {
  readonly coveredHardStopCodes: readonly HardStopLintCode[];
  readonly missingHardStopCodes: readonly HardStopLintCode[];
  readonly failures: readonly string[];
  readonly passed: boolean;
}

/** Result of Layer 5 Stratum 1 intake completeness & required-pointer verification. */
export interface IntakeCompletenessReport {
  readonly checkedCaseIds: readonly string[];
  readonly failures: readonly string[];
  readonly passed: boolean;
}

/**
 * Deterministically extracts every scalar/tuple leaf path from a Draft 2020-12
 * JSON Schema (representing array elements and record values with `/*`).
 */
export function extractJsonSchemaLeafPaths(
  schema: Record<string, unknown> = buildTaxIRInputJsonSchema(),
  prefix = ''
): string[] {
  const leaves: string[] = [];

  const visit = (node: unknown, path: string): void => {
    if (typeof node !== 'object' || node === null) {
      return;
    }
    const rec = node as Record<string, unknown>;
    if (rec.type === 'object') {
      if (typeof rec.properties === 'object' && rec.properties !== null) {
        for (const [propKey, propSchema] of Object.entries(
          rec.properties as Record<string, unknown>
        )) {
          visit(propSchema, `${path}/${propKey}`);
        }
        return;
      }
      if (typeof rec.additionalProperties === 'object' && rec.additionalProperties !== null) {
        visit(rec.additionalProperties, `${path}/*`);
        return;
      }
    }

    if (rec.type === 'array') {
      if (typeof rec.items === 'object' && rec.items !== null) {
        visit(rec.items, `${path}/*`);
        return;
      }
      // Tuple schema (e.g., bbox: prefixItems + items: false) is a scalar/tuple leaf.
      leaves.push(path);
      return;
    }

    leaves.push(path);
  };

  visit(schema, prefix);
  return leaves;
}

function calcEntry(rationale: string): SchemaFieldClassificationEntry {
  return { category: 'CALCULATED', consumer: '@taxir/calc', rationale };
}

function stateEntry(rationale: string): SchemaFieldClassificationEntry {
  return { category: 'CALCULATED', consumer: 'state-handoff', rationale };
}

function lintEntry(rationale: string): SchemaFieldClassificationEntry {
  return { category: 'LINT_GUARDRAIL', consumer: '@taxir/lint', rationale };
}

function metaEntry(rationale: string): SchemaFieldClassificationEntry {
  return { category: 'METADATA', consumer: '@taxir/core', rationale };
}

/**
 * Exhaustive Layer 5 classification of every leaf field in `TaxIRReturnInputSchema`
 * (`docs/authority-and-verification.md` §2 Layer 5: zero silently ignored fields).
 */
export const TAXIR_TIER0_FIELD_CLASSIFICATION: Readonly<
  Record<string, SchemaFieldClassificationEntry>
> = {
  '/schemaVersion': metaEntry('Wire contract version stamped into ComputedFederalReturn and draft_hash'),
  '/taxYear': calcEntry('Selects TaxYearRuleset (2025 or 2026) for brackets, std ded, Line 12f, and OASDI'),

  // Header
  '/header/filingStatus': calcEntry('Selects brackets, QDCGTW thresholds, std deduction, and Line 12f cap'),
  '/header/taxpayerAgeBand': calcEntry('Determines age 65+ additional standard deduction and Kiddie Tax age gate'),
  '/header/spouseAgeBand': calcEntry('Determines spouse age 65+ additional standard deduction on MFJ'),
  '/header/isFullTimeStudent': lintEntry('Evaluates Form 8615 Kiddie Tax full-time student < 24 gate'),
  '/header/spouseIsFullTimeStudent': lintEntry('Reserved spouse student gate for Kiddie Tax / education credits'),
  '/header/isBlind': calcEntry('Adds taxpayer blind additional standard deduction'),
  '/header/spouseIsBlind': calcEntry('Adds spouse blind additional standard deduction on MFJ'),
  '/header/canBeClaimedAsDependent': calcEntry('Triggers IRC § 63(c)(5) dependent std deduction & EIC gate'),
  '/header/spouseCanBeClaimedAsDependent': lintEntry('Evaluates MFJ dependency / EIC / credit eligibility'),
  '/header/spouseItemizes': calcEntry('Forces $0 standard deduction when MFS and spouse itemizes'),
  '/header/hasLivingParent': lintEntry('Evaluates Form 8615 Kiddie Tax living-parent predicate'),
  '/header/earnedIncomeExceedsHalfSupport': lintEntry('Evaluates Form 8615 Kiddie Tax support predicate'),
  '/header/qualifyingChildrenCount': lintEntry('Evaluates EIC ceiling bucket and Schedule 8812 scope gate'),
  '/header/taxpayerHasValidWorkSsnInd': calcEntry('Gates OBBBA Schedule 8812 CTC/ACTC taxpayer work-SSN eligibility'),
  '/header/spouseHasValidWorkSsnInd': calcEntry('Gates OBBBA Schedule 8812 CTC/ACTC MFJ spouse work-SSN eligibility'),
  '/header/residencyStatus': lintEntry('Triggers ERR_1040NR_OR_DUAL_STATUS for NRA / DUAL_STATUS'),
  '/header/residesAbroadInd': lintEntry('Flags foreign residence scope checks (Form 2555 / Form 8938)'),
  '/header/mfsLivedApartAllYearInd': calcEntry('Determines IRC § 86 Social Security base amount ($25k vs $0) and MFS Form 8582 special allowance'),

  // Income -> W-2
  '/income/w2/*/w2_ref': metaEntry('Opaque canonicalization and RFC 6901 provenance anchor'),
  '/income/w2/*/employer_ref': calcEntry('Groups W-2 slips by employer for Schedule 3 Line 11 Excess SS'),
  '/income/w2/*/owner': calcEntry('Applies OASDI cap separately to TAXPAYER and SPOUSE on MFJ'),
  '/income/w2/*/box1WagesCents': calcEntry('Aggregated and rounded HALF_UP onto Form 1040 Line 1a'),
  '/income/w2/*/box2FedTaxWithheldCents': calcEntry('Aggregated and rounded HALF_UP onto Form 1040 Line 25a'),
  '/income/w2/*/box3SsWagesCents': calcEntry('Tracked in ExcessSsDiagnostic and W-2 consistency lint'),
  '/income/w2/*/box4SsTaxWithheldCents': calcEntry('Aggregated per owner/employer for Schedule 3 Line 11 Excess SS'),
  '/income/w2/*/box5MedicareWagesCents': calcEntry('Aggregated for Form 8959 Part I Additional Medicare Tax and W-2 consistency lint'),
  '/income/w2/*/box6MedicareTaxWithheldCents': calcEntry('Aggregated for Form 8959 Part V Line 24 excess Medicare withholding credit'),
  '/income/w2/*/box7SsTipsCents': lintEntry('Evaluates W-2 tip consistency and OBBBA tips scope gate'),
  '/income/w2/*/box8AllocatedTipsCents': lintEntry('Evaluates uncollected/allocated tips scope gate'),
  '/income/w2/*/box10DependentCareBenefitsCents': calcEntry('Feeds Form 2441 Part III DCAP exclusion and Form 1040 Line 1e excess benefits'),
  '/income/w2/*/box11NonqualifiedPlansCents': metaEntry('Informational W-2 Box 11 nonqualified plan record'),
  '/income/w2/*/statutoryEmployeeInd': lintEntry('Flags Schedule C statutory employee scope gate'),
  '/income/w2/*/retirementPlanInd': metaEntry('IRA deductibility / retirement plan participant indicator'),
  '/income/w2/*/thirdPartySickPayInd': metaEntry('W-2 Box 13 third-party sick pay indicator'),
  '/income/w2/*/box12/*/code': calcEntry('Routes TP/TT (Schedule 1-A Parts II–III) and W (HSA Form 8889)'),
  '/income/w2/*/box12/*/amountCents': calcEntry('Provides dollar amounts for Box 12 TP/TT (Schedule 1-A) and W (Form 8889)'),
  '/income/w2/*/box14/*/code': metaEntry('Records Box 14 code including TTOC (Schedule 1-A qualified tips occupation)'),
  '/income/w2/*/box14/*/amountCents': metaEntry('Records Box 14 supplemental amount'),
  '/income/w2/*/stateTaxes/*/stateCode': stateEntry('Partition key for stateHandoff.byState'),
  '/income/w2/*/stateTaxes/*/stateWagesCents': stateEntry('Aggregated into stateHandoff.byState[code].stateWagesCents'),
  '/income/w2/*/stateTaxes/*/stateTaxWithheldCents': stateEntry('Aggregated into stateHandoff.byState[code].stateTaxWithheldCents'),
  '/income/w2/*/stateTaxes/*/localWagesCents': stateEntry('Aggregated into stateHandoff.byState[code].localWagesCents'),
  '/income/w2/*/stateTaxes/*/localTaxWithheldCents': stateEntry('Aggregated into stateHandoff.byState[code].localTaxWithheldCents'),

  // Income -> 1099-INT
  '/income/interest1099/*/payer_ref': metaEntry('Opaque payer grouping ref for canonicalization & hydration'),
  '/income/interest1099/*/owner': metaEntry('Slip owner role for joint-return breakdown'),
  '/income/interest1099/*/box1InterestIncomeCents': calcEntry('Aggregated onto Form 1040 Line 2b and Schedule B Part I'),
  '/income/interest1099/*/box2EarlyWithdrawalPenaltyCents': lintEntry('Flags Schedule 1 Line 18 early withdrawal penalty scope gate'),
  '/income/interest1099/*/box3UsSavingsBondsTreasuryCents': calcEntry('Included in U.S. Treasury interest state-handoff tracking'),
  '/income/interest1099/*/box4FedTaxWithheldCents': calcEntry('Aggregated onto Form 1040 Line 25b'),
  '/income/interest1099/*/box6ForeignTaxPaidCents': lintEntry('Flags Form 1116 / § 904(j) Foreign Tax Credit scope gate'),
  '/income/interest1099/*/foreignCountryCd': metaEntry('ISO-2 country code for foreign interest reporting'),
  '/income/interest1099/*/box8TaxExemptInterestCents': calcEntry('Aggregated onto Form 1040 Line 2a'),
  '/income/interest1099/*/box9SpecifiedPrivateActivityBondInterestCents': calcEntry('Included on Form 6251 Line 2g specified private activity bond interest AMT preference'),

  // Income -> 1099-DIV
  '/income/dividends1099/*/payer_ref': metaEntry('Opaque payer grouping ref for canonicalization & hydration'),
  '/income/dividends1099/*/owner': metaEntry('Slip owner role for joint-return breakdown'),
  '/income/dividends1099/*/box1aOrdinaryDividendsCents': calcEntry('Aggregated onto Form 1040 Line 3b and Schedule B Part II'),
  '/income/dividends1099/*/box1bQualifiedDividendsCents': calcEntry('Aggregated onto Form 1040 Line 3a and QDCGTW'),
  '/income/dividends1099/*/box2aTotalCapitalGainDistributionsCents': calcEntry('Aggregated onto Form 1040 Line 7a and QDCGTW'),
  '/income/dividends1099/*/box2bUnrecapturedSec1250GainCents': lintEntry('Flags Schedule D Tax Worksheet 25% gain scope gate'),
  '/income/dividends1099/*/box2dCollectibles28PctGainCents': lintEntry('Flags Schedule D Tax Worksheet 28% gain scope gate'),
  '/income/dividends1099/*/box4FedTaxWithheldCents': calcEntry('Aggregated onto Form 1040 Line 25b'),
  '/income/dividends1099/*/box5Sec199ADividendsCents': lintEntry('Flags Form 8995 QBI § 199A REIT dividend scope gate'),
  '/income/dividends1099/*/box7ForeignTaxPaidCents': lintEntry('Flags Form 1116 / § 904(j) Foreign Tax Credit scope gate'),
  '/income/dividends1099/*/foreignCountryCd': metaEntry('ISO-2 country code for foreign dividend reporting'),
  '/income/dividends1099/*/box12ExemptInterestDividendsCents': calcEntry('Aggregated onto Form 1040 Line 2a'),

  // Deductions
  '/deductions/method': calcEntry('Selects STANDARD vs ITEMIZED (ITEMIZED blocked by Tier 0 lint gate)'),
  '/deductions/nonItemizerCashCharitableContributionsCents': calcEntry('Computes Draft Form 1040 Line 12f capped at $1k/$2k in TY 2026'),
  '/deductions/qualifyingPublicCharityCashOnlyAttested': calcEntry('Gates Line 12f allowance and ERR_LINE12F_ATTESTATION_REQUIRED'),

  // Payments
  '/payments/estimatedTaxPaymentsCents': calcEntry('Summed onto Form 1040 Line 26'),
  '/payments/appliedPriorYearOverpaymentCents': calcEntry('Summed onto Form 1040 Line 26'),
  '/payments/extensionPaymentCents': calcEntry('Populates Schedule 3 Line 10 -> Form 1040 Line 31'),
  '/payments/otherFederalWithholdingCents': calcEntry('Populates Form 1040 Line 25c'),

  // Schedule B Part III
  '/scheduleB/hasForeignAccounts': calcEntry('Sets Schedule B attachment and partIIIHasForeignAccounts'),
  '/scheduleB/fbarFilingRequiredInd': calcEntry('Sets Schedule B Part III partIIIFbarRequired'),
  '/scheduleB/foreignAccountCountryCds/*': metaEntry('ISO-2 country codes for Schedule B Line 7b'),
  '/scheduleB/hasForeignTrust': calcEntry('Sets Schedule B Part III partIIIHasForeignTrust and Form 3520 gate'),
  '/scheduleB/maxAggregateForeignAccountValueCents': lintEntry('Triggers WARN_FBAR_REQUIRED when > $10,000'),

  // Scope Triggers (42 closed-world guardrail predicates)
  '/scopeTriggers/hasScheduleC': lintEntry('Closed-world gate for Schedule C'),
  '/scopeTriggers/hasCapitalAssetSales': lintEntry('Closed-world gate for Form 8949 / Schedule D'),
  '/scopeTriggers/hasRetirementDistributions1099R': lintEntry('Closed-world gate for Form 1099-R'),
  '/scopeTriggers/hasHsaActivity8889': lintEntry('Closed-world gate for Form 8889 HSA'),
  '/scopeTriggers/hasItemizedDeductionsScheduleA': lintEntry('Closed-world gate for Schedule A'),
  '/scopeTriggers/claimsSeniorDeductionSchedule1A': lintEntry('Closed-world gate for Schedule 1-A Part V'),
  '/scopeTriggers/claimsChildOrDependentCredits8812': lintEntry('Closed-world gate for Schedule 8812'),
  '/scopeTriggers/hasQbiDeduction8995': lintEntry('Closed-world gate for Form 8995 / 8995-A'),
  '/scopeTriggers/hasRentalOrRoyaltyScheduleE': lintEntry('Closed-world gate for Schedule E'),
  '/scopeTriggers/hasAdditionalMedicareTax8959': lintEntry('Closed-world gate for Form 8959'),
  '/scopeTriggers/hasNiit8960': lintEntry('Closed-world gate for Form 8960'),
  '/scopeTriggers/hasAmtPreferenceItems6251': lintEntry('Closed-world gate for Form 6251'),
  '/scopeTriggers/claimsForm2555Feie': lintEntry('Closed-world gate for Form 2555'),
  '/scopeTriggers/claimsForm1116Ftc': lintEntry('Closed-world gate for Form 1116'),
  '/scopeTriggers/hasForm8938SpecifiedForeignAssets': lintEntry('Closed-world gate for Form 8938'),
  '/scopeTriggers/hasForm8606NondeductibleIra': lintEntry('Closed-world gate for Form 8606'),
  '/scopeTriggers/isDualStatusYear': lintEntry('Triggers ERR_1040NR_OR_DUAL_STATUS'),
  '/scopeTriggers/hasForm8840Or8843Or8854': lintEntry('Triggers ERR_1040NR_OR_DUAL_STATUS'),
  '/scopeTriggers/ownsForeignPooledFundPfic': lintEntry('Triggers ERR_PFIC_8621_REQUIRED with threshold/election'),
  '/scopeTriggers/aggregatePficValueCents': lintEntry('Evaluates PFIC $25k / $50k Form 8621 threshold'),
  '/scopeTriggers/hasPficSaleOrDistribution': lintEntry('Triggers ERR_PFIC_8621_REQUIRED'),
  '/scopeTriggers/hasActivePficQefOrMtmElection': lintEntry('Triggers ERR_PFIC_8621_REQUIRED'),
  '/scopeTriggers/ownsForeignCorp10PctPlus': lintEntry('Triggers ERR_INTL_ENTITY_OR_GIFT (Form 5471)'),
  '/scopeTriggers/ownsForeignPartnership10PctOr100k': lintEntry('Triggers ERR_INTL_ENTITY_OR_GIFT (Form 8865)'),
  '/scopeTriggers/foreignGiftExceedsThreshold': lintEntry('Triggers ERR_INTL_ENTITY_OR_GIFT (Form 3520)'),
  '/scopeTriggers/electsForm8814': lintEntry('Triggers ERR_KIDDIE_TAX_UNSUPPORTED'),
  '/scopeTriggers/hasForm1095A': metaEntry('Signals Form 8962 / 1095-A ACA PTC intake & missing-input checks'),
  '/scopeTriggers/receivedMarketplaceAptc': metaEntry('Signals Form 8962 / 1095-A APTC reconciliation intake & missing-input checks'),
  '/scopeTriggers/claimsPremiumTaxCredit': metaEntry('Signals Form 8962 Premium Tax Credit intake & missing-input checks'),
  '/scopeTriggers/hasForm8962SharedPolicyAllocation': lintEntry('Triggers ERR_ACA_8962_UNSUPPORTED (Form 8962 Part IV shared policy allocation)'),
  '/scopeTriggers/electsForm8962MarriageAltCalc': lintEntry('Triggers ERR_ACA_8962_UNSUPPORTED (Form 8962 Part V year-of-marriage alt calc)'),
  '/scopeTriggers/claimsSelfEmployedTipsDeduction': metaEntry('Signals Schedule 1-A Part II self-employed Qualified Tips intake & missing-input checks'),
  '/scopeTriggers/claimsOvertimeDeduction': metaEntry('Signals Schedule 1-A Part III Qualified Overtime intake & missing-input checks'),
  '/scopeTriggers/claimsVehicleLoanInterestDeduction': metaEntry('Signals Schedule 1-A Part IV Form 1098-VLI intake & missing-input checks'),
  '/scopeTriggers/hasForm4137UnreportedTips': lintEntry('Triggers ERR_OBBBA_SCH1A_UNSUPPORTED (Form 4137 unreported tips)'),
  '/scopeTriggers/hasSchedule1APossessionExclusion': lintEntry('Triggers ERR_OBBBA_SCH1A_UNSUPPORTED (IRC §§ 931/933/937 possession exclusion)'),
  '/scopeTriggers/hasScheduleK1': metaEntry('Signals Schedule K-1 (1065/1120-S/1041) & Schedule E Parts II-III intake & form requirement'),
  '/scopeTriggers/hasForm3921IsoExercise': metaEntry('Signals Form 3921 ISO exercise/disposition intake & form requirement'),
  '/scopeTriggers/hasForm8801PriorYearAmtCredit': metaEntry('Signals Form 8801 prior-year minimum tax credit intake & form requirement'),
  '/scopeTriggers/hasForm4562Depreciation': metaEntry('Signals Form 4562 depreciation & § 179 intake & form requirement'),
  '/scopeTriggers/hasForm8829HomeOffice': metaEntry('Signals Form 8829 home office intake & form requirement'),
  '/scopeTriggers/hasForm5329AdditionalTax': metaEntry('Signals Form 5329 additional tax intake & form requirement'),
  '/scopeTriggers/hasForm8833TreatyPosition': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Form 8833)'),
  '/scopeTriggers/hasForm8863EducationCredits': metaEntry('Signals Form 8863 education credits intake & form requirement'),
  '/scopeTriggers/hasForm2441ChildCareCredit': metaEntry('Signals Form 2441 child & dependent care credit intake & form requirement'),
  '/scopeTriggers/hasScheduleFOrH': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Schedule F / H)'),
  '/scopeTriggers/hasStudentLoanInterest1098E': metaEntry('Signals Schedule 1 Line 21 Student Loan Interest intake & form requirement'),
  '/scopeTriggers/hasUnemployment1099G': metaEntry('Signals Schedule 1 Line 7 Unemployment 1099-G intake & document requirement'),
  '/scopeTriggers/hasEducatorExpenses': metaEntry('Signals Schedule 1 Line 11 Educator Expenses intake & form requirement'),
  '/scopeTriggers/hasDeductibleTraditionalIra': metaEntry('Signals Schedule 1 Line 20 Deductible Traditional IRA intake & form requirement'),
  '/scopeTriggers/hasStateTaxRefund1099G': metaEntry('Signals Schedule 1 Line 1 State/Local Tax Refund 1099-G intake & document requirement'),
  '/scopeTriggers/hasGamblingW2G': metaEntry('Signals Schedule 1 Line 8b Gambling W-2G intake & document requirement'),
  '/scopeTriggers/hasOtherIncomeSch1Line8z': metaEntry('Signals Schedule 1 Line 8z Other Income intake & form requirement'),
  '/scopeTriggers/claimsSaversCredit8880': metaEntry("Signals Form 8880 Saver's Credit intake & form requirement"),
  '/scopeTriggers/hasPriorEitcDisallowanceForm8862': lintEntry('Triggers ERR_EIC_ELIGIBLE_UNSUPPORTED (prior disallowance requiring Form 8862)'),
  '/scopeTriggers/electsCombatPayForEitc': lintEntry('Triggers ERR_EIC_ELIGIBLE_UNSUPPORTED (nontaxable combat-pay EITC election)'),
  '/scopeTriggers/hasForm4797BusinessPropertySale': metaEntry('Signals Form 4797 sales of business property intake & form requirement'),
  '/scopeTriggers/hasNoncashCharityOver500Form8283': lintEntry('Triggers ERR_FORM_8283_SCHEDULE_REQUIRED when noncashCharity8283[] is omitted; signals Form 8283 intake'),
  '/scopeTriggers/hasForm3800GeneralBusinessCredit': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Form 3800 General Business Credit)'),
  '/scopeTriggers/hasSocialSecurityLumpSumElection': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Pub. 915 Social Security Lump-Sum Election)'),
  '/scopeTriggers/hasForm6781Sec1256Contracts': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Form 6781 Section 1256 Contracts and Straddles)'),
  '/scopeTriggers/hasForm6252InstallmentSale': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Form 6252 Installment Sale Income)'),
  '/scopeTriggers/hasPriorYearNolCarryover': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Prior-year NOL carryover, Schedule 1 Line 8a)'),
  '/scopeTriggers/hasForm8839AdoptionCredit': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Form 8839 Qualified Adoption Expenses Credit)'),
  '/scopeTriggers/hasForm2210UnderpaymentPenalty': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Form 2210 Underpayment of Estimated Tax Penalty)'),
  '/scopeTriggers/hasOtherUnsupportedTaxFormOrCredit': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Other unsupported specialized tax form or credit)'),

  // Wave 4: Form 2441, Form 8863 (1098-T), Form 8962 (1095-A), and Form 5329
  '/credits/childCare2441/providers/*/care_provider_ref': metaEntry('Opaque Form 2441 care provider anchor for canonicalization & provenance'),
  '/credits/childCare2441/providers/*/amountPaidCents': calcEntry('Feeds Form 2441 Part I provider payment totals and expense validation'),
  '/credits/childCare2441/providers/*/providerIdFurnishedInd': lintEntry('Evaluates WARN_FORM_2441_PROVIDER_ID_MISSING guardrail'),
  '/credits/childCare2441/providers/*/isHouseholdEmployeeInd': calcEntry('Identifies household employee care provider payments on Form 2441 Part I'),
  '/credits/childCare2441/qualifyingPersons/*/dep_ref': calcEntry('Links Form 2441 qualifying person expense record to dependent record'),
  '/credits/childCare2441/qualifyingPersons/*/isSpouseOrDisabledDependentInd': calcEntry('Qualifies disabled spouse/dependent for Form 2441 expenses'),
  '/credits/childCare2441/qualifyingPersons/*/expensesPaidCents': calcEntry('Feeds Form 2441 Part II/III qualified dependent care expenses'),
  '/credits/childCare2441/taxpayerStudentOrDisabledMonths': calcEntry('Feeds Form 2441 deemed monthly earned income for student/disabled taxpayer'),
  '/credits/childCare2441/spouseStudentOrDisabledMonths': calcEntry('Feeds Form 2441 deemed monthly earned income for student/disabled spouse'),
  '/credits/childCare2441/carryoverPriorYearDcapCents': calcEntry('Feeds Form 2441 Part III Line 13 carryover DCAP benefits'),
  '/credits/childCare2441/forfeitedDcapBenefitsCents': calcEntry('Reduces Form 2441 Part III Line 14 forfeited DCAP benefits'),
  '/credits/childCare2441/mfsLivedApartQualifiesInd': calcEntry('Enables MFS lived-apart exception under IRC § 21(e)(4) on Form 2441'),

  '/credits/education8863/form1098T/*/f1098t_ref': metaEntry('Opaque Form 1098-T statement anchor for canonicalization & provenance'),
  '/credits/education8863/form1098T/*/school_ref': metaEntry('Opaque educational institution anchor for Form 1098-T / Form 8863'),
  '/credits/education8863/form1098T/*/studentRole': calcEntry('Assigns Form 1098-T amounts to taxpayer, spouse, or dependent student'),
  '/credits/education8863/form1098T/*/dep_ref': calcEntry('Links dependent Form 1098-T to dependent student record'),
  '/credits/education8863/form1098T/*/box1PaymentsReceivedCents': calcEntry('Feeds Form 8863 Part III qualified tuition payments received'),
  '/credits/education8863/form1098T/*/box4PriorYearAdjustmentsCents': calcEntry('Reduces Form 8863 qualified expenses for prior-year tuition adjustments'),
  '/credits/education8863/form1098T/*/box5ScholarshipsOrGrantsCents': calcEntry('Reduces Form 8863 qualified expenses for tax-free scholarships/grants'),
  '/credits/education8863/form1098T/*/box6PriorYearScholarshipAdjustmentsCents': calcEntry('Adjusts Form 8863 qualified expenses for prior-year scholarship changes'),
  '/credits/education8863/form1098T/*/box7IncludesNextYearPeriodInd': calcEntry('Indicates Form 1098-T Box 1 includes Jan–Mar next-year academic period'),
  '/credits/education8863/form1098T/*/box8HalfTimeStudentInd': calcEntry('Feeds Form 8863 Line 25 half-time enrollment check for AOTC'),
  '/credits/education8863/form1098T/*/box9GraduateStudentInd': calcEntry('Feeds Form 8863 Line 24 graduate status check for AOTC'),
  '/credits/education8863/students/*/studentRole': calcEntry('Identifies student role for Form 8863 per-student credit calculation'),
  '/credits/education8863/students/*/dep_ref': calcEntry('Links dependent student claim to dependent record and SSN check'),
  '/credits/education8863/students/*/f1098t_ref': metaEntry('Links Form 8863 student entry to opaque Form 1098-T statement'),
  '/credits/education8863/students/*/school_ref': metaEntry('Links Form 8863 student entry to opaque institution identifier'),
  '/credits/education8863/students/*/creditType': calcEntry('Selects AOTC vs LLC computation path on Form 8863'),
  '/credits/education8863/students/*/additionalQualifiedExpensesCents': calcEntry('Adds required books/supplies expenses on Form 8863 Part III'),
  '/credits/education8863/students/*/additionalTaxFreeAssistanceCents': calcEntry('Subtracts other tax-free educational assistance on Form 8863 Part III'),
  '/credits/education8863/students/*/receivedForm1098TInd': calcEntry('Tracks Form 1098-T receipt requirement on Form 8863 Line 22'),
  '/credits/education8863/students/*/hasValidWorkSsnInd': calcEntry('Enforces TY 2026 valid work-SSN requirement for Form 8863 credits'),
  '/credits/education8863/students/*/enrolledHalfTimeInd': calcEntry('Overrides/supplies Form 8863 Line 25 half-time enrollment test for AOTC'),
  '/credits/education8863/students/*/pursuingDegreeInd': calcEntry('Feeds Form 8863 Line 23 degree/credential program test for AOTC'),
  '/credits/education8863/students/*/completedFirst4YearsBeforeTaxYearInd': calcEntry('Feeds Form 8863 Line 24 first-4-years check for AOTC'),
  '/credits/education8863/students/*/priorAotcYearsClaimed': calcEntry('Enforces 4-year lifetime AOTC cap on Form 8863 Line 23'),
  '/credits/education8863/students/*/hasFelonyDrugConvictionInd': calcEntry('Enforces felony drug conviction disqualification for AOTC'),
  '/credits/education8863/students/*/under24NonrefundableAppliesInd': calcEntry('Redirects refundable AOTC to nonrefundable credit for qualifying under-24 student'),

  '/credits/aca8962/form1095A/*/f1095a_ref': metaEntry('Opaque Form 1095-A statement anchor for canonicalization & provenance'),
  '/credits/aca8962/form1095A/*/annualEnrollmentPremiumCents': calcEntry('Feeds Form 8962 Line 11 Col (a) annual enrollment premiums'),
  '/credits/aca8962/form1095A/*/annualSlcspPremiumCents': calcEntry('Feeds Form 8962 Line 11 Col (b) annual SLCSP premium'),
  '/credits/aca8962/form1095A/*/annualAptcPaidCents': calcEntry('Feeds Form 8962 Line 11 Col (f) annual advance PTC paid'),
  '/credits/aca8962/form1095A/*/all12MonthsIdenticalInd': calcEntry('Selects Form 8962 annual Line 11 calculation method'),
  '/credits/aca8962/form1095A/*/monthlyRows/*/month': calcEntry('Identifies calendar month 1–12 on Form 8962 Lines 12–23'),
  '/credits/aca8962/form1095A/*/monthlyRows/*/enrollmentPremiumCents': calcEntry('Feeds Form 8962 Lines 12–23 Col (a) monthly enrollment premium'),
  '/credits/aca8962/form1095A/*/monthlyRows/*/slcspPremiumCents': calcEntry('Feeds Form 8962 Lines 12–23 Col (b) monthly SLCSP premium'),
  '/credits/aca8962/form1095A/*/monthlyRows/*/aptcPaidCents': calcEntry('Feeds Form 8962 Lines 12–23 Col (f) monthly APTC paid'),
  '/credits/aca8962/form1095A/*/monthlyRows/*/ineligibleForPtcMonthInd': calcEntry('Excludes ineligible month from Form 8962 PTC allowance while summing APTC'),
  '/credits/aca8962/form1095A/*/isCorrectedInd': calcEntry('Marks corrected Form 1095-A statement status'),
  '/credits/aca8962/form1095A/*/isVoidInd': calcEntry('Excludes voided Form 1095-A statements from Form 8962 aggregation'),
  '/credits/aca8962/povertyGuidelineRegion': calcEntry('Selects HHS FPL table (Contiguous 48/DC, Alaska, Hawaii) on Form 8962 Line 4'),
  '/credits/aca8962/dependentsModifiedAgiCents': calcEntry('Adds dependent MAGI to Form 8962 Line 2b household income'),
  '/credits/aca8962/mfsDomesticAbuseOrAbandonmentInd': calcEntry('Enables MFS exception to IRC § 36B joint-filing requirement'),
  '/credits/aca8962/receivedAptcUnder100FplSafeHarborInd': calcEntry('Applies <100% FPL APTC safe harbor on Form 8962 Line 6'),
  '/credits/aca8962/marketplacePremiumsEligibleForSehiInd': calcEntry('Activates Rev. Proc. 2014-41 SEHI <-> PTC bounded fixed-point iteration'),
  '/credits/aca8962/hasSharedPolicyAllocationPartIVInd': lintEntry('Triggers ERR_ACA_8962_UNSUPPORTED for Form 8962 Part IV'),
  '/credits/aca8962/electsYearOfMarriageAltCalcPartVInd': lintEntry('Triggers ERR_ACA_8962_UNSUPPORTED for Form 8962 Part V'),

  '/form5329/computeEarlyDistributionTaxFrom1099RInd': calcEntry('Derives Form 5329 Part I early distribution tax from 1099-R codes 1/S'),
  '/form5329/partIEarlyDistributions/*/owner': calcEntry('Assigns Form 5329 Part I early distribution to taxpayer or spouse'),
  '/form5329/partIEarlyDistributions/*/f1099r_ref': metaEntry('Links Form 5329 Part I entry to opaque Form 1099-R slip to avoid double counting'),
  '/form5329/partIEarlyDistributions/*/earlyDistributionCents': calcEntry('Feeds Form 5329 Part I Line 1 early distribution amount'),
  '/form5329/partIEarlyDistributions/*/exceptionCode': calcEntry('Applies IRS Form 5329 Part I Line 2 exception code (01–23, 99, NONE)'),
  '/form5329/partIEarlyDistributions/*/exceptionAmountCents': calcEntry('Feeds Form 5329 Part I Line 2 exception dollar reduction'),
  '/form5329/partIEarlyDistributions/*/isSimpleIraWithin2YearsInd': calcEntry('Selects 25% SIMPLE IRA early-distribution rate on Form 5329 Part I'),
  '/form5329/partIIIExcessTraditionalIra/priorYearExcessCents': calcEntry('Feeds Form 5329 Part III prior-year excess Traditional IRA carryforward'),
  '/form5329/partIIIExcessTraditionalIra/currentYearExcessOverrideCents': calcEntry('Overrides Form 5329 Part III current-year excess Traditional IRA contribution'),
  '/form5329/partIIIExcessTraditionalIra/withdrawnOrAbsorbedCents': calcEntry('Reduces Form 5329 Part III excess Traditional IRA contribution'),
  '/form5329/partIIIExcessTraditionalIra/yearEndAccountValueCents': calcEntry('Caps Form 5329 Part III 6% excise tax at year-end account value'),
  '/form5329/partIVExcessRothIra/priorYearExcessCents': calcEntry('Feeds Form 5329 Part IV prior-year excess Roth IRA carryforward'),
  '/form5329/partIVExcessRothIra/currentYearExcessOverrideCents': calcEntry('Overrides Form 5329 Part IV current-year excess Roth IRA contribution'),
  '/form5329/partIVExcessRothIra/withdrawnOrAbsorbedCents': calcEntry('Reduces Form 5329 Part IV excess Roth IRA contribution'),
  '/form5329/partIVExcessRothIra/yearEndAccountValueCents': calcEntry('Caps Form 5329 Part IV 6% excise tax at year-end account value'),
  '/form5329/partVIIExcessHsa/priorYearExcessCents': calcEntry('Feeds Form 5329 Part VII prior-year excess HSA carryforward'),
  '/form5329/partVIIExcessHsa/currentYearExcessOverrideCents': calcEntry('Overrides Form 5329 Part VII current-year excess HSA contribution'),
  '/form5329/partVIIExcessHsa/withdrawnOrAbsorbedCents': calcEntry('Reduces Form 5329 Part VII excess HSA contribution'),
  '/form5329/partVIIExcessHsa/yearEndAccountValueCents': calcEntry('Caps Form 5329 Part VII 6% excise tax at year-end account value'),
  '/form5329/partIXMissedRmd/requiredMinimumDistributionCents': calcEntry('Feeds Form 5329 Part IX Line 52 required minimum distribution'),
  '/form5329/partIXMissedRmd/actualDistributionCents': calcEntry('Feeds Form 5329 Part IX Line 53 actual distribution taken'),
  '/form5329/partIXMissedRmd/timelyCorrectedWithinWindowInd': calcEntry('Selects reduced 10% vs 25% SECURE 2.0 missed-RMD excise rate'),
  '/form5329/partIXMissedRmd/reasonableCauseWaiverRequestedInd': calcEntry('Applies Form 5329 Part IX reasonable-cause waiver request'),
  '/form5329/partIXMissedRmd/waiverAmountCents': calcEntry('Specifies waived shortfall amount on Form 5329 Part IX'),

  // Wave 5: Form 4562 (Depreciation / § 179), Form 8829 (Home Office), and Form 4797 (Business Property Sales)
  '/depreciation4562/assets/*/dep_asset_ref': metaEntry('Opaque Form 4562 asset anchor for canonicalization & provenance'),
  '/depreciation4562/assets/*/activityType': calcEntry('Routes Form 4562 depreciation to Schedule C, Schedule E rental, or Form 8829'),
  '/depreciation4562/assets/*/biz_ref': calcEntry('Associates Form 4562 asset with Schedule C or Form 8829 business reference'),
  '/depreciation4562/assets/*/rental_ref': calcEntry('Associates Form 4562 asset with Schedule E rental property reference'),
  '/depreciation4562/assets/*/recoveryClass': calcEntry('Selects MACRS recovery period (3–39 yr / QIP) on Form 4562'),
  '/depreciation4562/assets/*/method': calcEntry('Selects MACRS depreciation method (GDS 200DB/150DB/SL or ADS SL)'),
  '/depreciation4562/assets/*/computationMethod': calcEntry('Selects Pub. 946 percentage tables vs Form 4562 direct straight-line worksheet or exact formula'),
  '/depreciation4562/assets/*/convention': calcEntry('Selects MACRS placed-in-service convention (HY, MQ, MM, or AUTO)'),
  '/depreciation4562/assets/*/placedInServiceYear': calcEntry('Determines MACRS recovery year and OBBBA vs legacy bonus eligibility'),
  '/depreciation4562/assets/*/placedInServiceMonth': calcEntry('Determines mid-quarter Q4 test and mid-month MACRS column'),
  '/depreciation4562/assets/*/costBasisCents': calcEntry('Feeds Form 4562 depreciable basis before § 179, bonus, and business-use scaling'),
  '/depreciation4562/assets/*/businessUseBps': calcEntry('Scales Form 4562 basis/caps and enforces IRC § 280F(b) <=50% listed property rule'),
  '/depreciation4562/assets/*/listedPropertyType': calcEntry('Enforces IRC § 280F passenger auto and heavy SUV expensing limits'),
  '/depreciation4562/assets/*/electSection179Cents': calcEntry('Feeds Form 4562 Part I Line 6 § 179 election amount'),
  '/depreciation4562/assets/*/isSection179EligibleInd': calcEntry('Gates § 179 eligibility for Form 4562 asset'),
  '/depreciation4562/assets/*/acquiredBeforeJan202025Ind': calcEntry('Routes post-Jan 19 2025 OBBBA 100% vs legacy phase-down bonus rate'),
  '/depreciation4562/assets/*/electOutBonusInd': calcEntry('Opts individual asset out of Form 4562 Part II special bonus depreciation'),
  '/depreciation4562/assets/*/priorDepreciationAllowedCents': calcEntry('Caps remaining Form 4562 MACRS depreciation at unrecovered basis'),
  '/depreciation4562/assets/*/disposedInCurrentYearInd': calcEntry('Applies disposition-year proration and disables § 179/bonus for same-year dispositions'),
  '/depreciation4562/assets/*/disposedMonth': calcEntry('Determines disposition-year proration numerator for mid-month/MQ MACRS'),
  '/depreciation4562/priorYearSection179CarryoverCents': calcEntry('Feeds Form 4562 Line 10 prior-year § 179 carryover into Line 11 limit'),
  '/depreciation4562/electOutBonusClasses/*': calcEntry('Opts an entire MACRS recovery class out of special bonus depreciation'),
  '/depreciation4562/priorYearMacrsContinuingCents': calcEntry('Feeds Form 4562 Line 17 continuing MACRS depreciation from prior-year assets'),
  '/depreciation4562/forceMidQuarterConventionInd': calcEntry('Forces MACRS mid-quarter convention across personal property assets'),

  '/homeOffice8829/*/home_office_ref': metaEntry('Opaque Form 8829 home office anchor for canonicalization & provenance'),
  '/homeOffice8829/*/biz_ref': calcEntry('Links Form 8829 actual-expense home office deduction to Schedule C business'),
  '/homeOffice8829/*/officeSqFt': calcEntry('Numerator of Form 8829 Line 3 business-use percentage'),
  '/homeOffice8829/*/totalHomeSqFt': calcEntry('Denominator of Form 8829 Line 3 business-use percentage'),
  '/homeOffice8829/*/isDaycareFacilityInd': calcEntry('Enables Form 8829 Part I time-space daycare ratio'),
  '/homeOffice8829/*/daycareHoursUsedInYear': calcEntry('Numerator of Form 8829 daycare hours / 8,760 time percentage'),
  '/homeOffice8829/*/directMortgageInterestCents': calcEntry('Feeds Form 8829 Tier 1 Line 10(a) direct mortgage interest'),
  '/homeOffice8829/*/indirectMortgageInterestCents': calcEntry('Feeds Form 8829 Tier 1 Line 10(b) indirect mortgage interest'),
  '/homeOffice8829/*/directRealEstateTaxesCents': calcEntry('Feeds Form 8829 Tier 1 Line 11(a) direct real estate taxes'),
  '/homeOffice8829/*/indirectRealEstateTaxesCents': calcEntry('Feeds Form 8829 Tier 1 Line 11(b) indirect real estate taxes'),
  '/homeOffice8829/*/directCasualtyLossCents': calcEntry('Feeds Form 8829 Tier 1 Line 9(a) direct casualty loss'),
  '/homeOffice8829/*/indirectCasualtyLossCents': calcEntry('Feeds Form 8829 Tier 1 Line 9(b) indirect casualty loss'),
  '/homeOffice8829/*/directOperatingExpensesCents': calcEntry('Feeds Form 8829 Tier 2 direct operating expenses'),
  '/homeOffice8829/*/indirectInsuranceCents': calcEntry('Feeds Form 8829 Tier 2 indirect insurance expense'),
  '/homeOffice8829/*/indirectRentCents': calcEntry('Feeds Form 8829 Tier 2 indirect rent expense'),
  '/homeOffice8829/*/indirectRepairsAndMaintenanceCents': calcEntry('Feeds Form 8829 Tier 2 indirect repairs and maintenance'),
  '/homeOffice8829/*/indirectUtilitiesCents': calcEntry('Feeds Form 8829 Tier 2 indirect utilities expense'),
  '/homeOffice8829/*/indirectOtherExpensesCents': calcEntry('Feeds Form 8829 Tier 2 indirect other operating expenses'),
  '/homeOffice8829/*/priorYearCarryoverOperatingCents': calcEntry('Feeds Form 8829 Line 25 prior-year unallowed operating expense carryover'),
  '/homeOffice8829/*/priorYearCarryoverDepreciationCents': calcEntry('Feeds Form 8829 Line 31 prior-year unallowed depreciation carryover'),
  '/homeOffice8829/*/homeAdjustedBasisCents': calcEntry('Feeds Form 8829 Part III Line 37 adjusted basis of home'),
  '/homeOffice8829/*/homeFmvAtFirstBusinessUseCents': calcEntry('Caps Form 8829 Part III Line 37 basis at FMV at first business use'),
  '/homeOffice8829/*/landValueCents': calcEntry('Subtracted on Form 8829 Part III Line 38 to exclude non-depreciable land'),
  '/homeOffice8829/*/firstBusinessUseYear': calcEntry('Selects 39-yr nonresidential recovery year for Form 8829 Part III depreciation'),
  '/homeOffice8829/*/firstBusinessUseMonth': calcEntry('Selects mid-month column for Form 8829 Part III 39-yr depreciation'),
  '/homeOffice8829/*/scheduleAAlreadyNetOfHomeOfficeInd': calcEntry('Skips Schedule A mortgage/RE tax offset when Schedule A is already net'),

  '/businessPropertySales4797/dispositions/*/prop_disp_ref': metaEntry('Opaque Form 4797 disposition anchor for canonicalization & provenance'),
  '/businessPropertySales4797/dispositions/*/activityType': calcEntry('Classifies Form 4797 disposition origin (Schedule C, rental, or other)'),
  '/businessPropertySales4797/dispositions/*/biz_ref': metaEntry('Optional opaque business anchor linking Form 4797 sale to Schedule C'),
  '/businessPropertySales4797/dispositions/*/rental_ref': metaEntry('Optional opaque rental anchor linking Form 4797 sale to Schedule E property'),
  '/businessPropertySales4797/dispositions/*/dep_asset_ref': metaEntry('Optional opaque asset anchor linking Form 4797 sale to Form 4562 ledger'),
  '/businessPropertySales4797/dispositions/*/propertyClass': calcEntry('Routes Form 4797 disposition to § 1245, § 1250, § 1231, or Part II ordinary'),
  '/businessPropertySales4797/dispositions/*/heldMoreThanOneYearInd': calcEntry('Gates >1-yr § 1231/Part III vs <=1-yr Part II ordinary treatment'),
  '/businessPropertySales4797/dispositions/*/isPassiveActivityInd': calcEntry('Routes passive Form 4797 ordinary/recapture/loss items into Form 8960 NIIT'),
  '/businessPropertySales4797/dispositions/*/grossSalesPriceCents': calcEntry('Feeds Form 4797 gross sales price / amount realized'),
  '/businessPropertySales4797/dispositions/*/costOrOtherBasisCents': calcEntry('Feeds Form 4797 cost or other basis before depreciation'),
  '/businessPropertySales4797/dispositions/*/expenseOfSaleCents': calcEntry('Increases Form 4797 adjusted basis by expenses of sale'),
  '/businessPropertySales4797/dispositions/*/depreciationAllowedOrAllowableCents': calcEntry('Reduces Form 4797 basis and feeds § 1245 recapture / unrecaptured § 1250'),
  '/businessPropertySales4797/dispositions/*/sec1250AdditionalDepreciationOverSlCents': calcEntry('Feeds Form 4797 Part III § 1250 ordinary recapture excess over straight-line'),
  '/businessPropertySales4797/dispositions/*/isCompletePassiveDispositionInd': metaEntry('Flags complete passive activity disposition on Form 4797 record'),
  '/businessPropertySales4797/prior5YearNonrecapturedSec1231LossesCents': calcEntry('Recaptures net § 1231 gain as ordinary income on Form 4797 Line 8'),

  // Wave 3: Form 1099-G, Form W-2G, Other Income (Lines 1b/1c/1h/8b/8z), Schedule A gambling losses,
  // Educator Expenses, Traditional IRA, Form 1098-E, Form 8880 Saver's Credit, and Schedule EIC
  '/income/form1099G/*/f1099g_ref': metaEntry('Opaque Form 1099-G statement anchor for canonicalization & provenance'),
  '/income/form1099G/*/payer_ref': lintEntry('Opaque 1099-G payer anchor hydrated for WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED'),
  '/income/form1099G/*/owner': metaEntry('1099-G recipient owner role on joint returns'),
  '/income/form1099G/*/box1UnemploymentCompensationCents': calcEntry('Feeds Schedule 1 Part I Line 7 unemployment compensation'),
  '/income/form1099G/*/repaidUnemploymentCents': calcEntry('Reduces Schedule 1 Part I Line 7 same-year unemployment compensation'),
  '/income/form1099G/*/box2StateOrLocalTaxRefundCents': calcEntry('Feeds Schedule 1 Part I Line 1 state/local tax refund under IRC § 111'),
  '/income/form1099G/*/priorYearItemizedDeductionsInd': calcEntry('Gates Schedule 1 Part I Line 1 tax-benefit rule inclusion'),
  '/income/form1099G/*/taxableStateRefundOverrideCents': calcEntry('Clamped override for Schedule 1 Part I Line 1 taxable refund worksheet'),
  '/income/form1099G/*/box4FedTaxWithheldCents': calcEntry('Aggregated onto Form 1040 Line 25b federal tax withheld'),
  '/income/gamblingW2G/*/w2g_ref': metaEntry('Opaque Form W-2G statement anchor for canonicalization & provenance'),
  '/income/gamblingW2G/*/payer_ref': lintEntry('Opaque W-2G payer anchor hydrated for WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED'),
  '/income/gamblingW2G/*/owner': metaEntry('W-2G winner owner role on joint returns'),
  '/income/gamblingW2G/*/box1GrossWinningsCents': calcEntry('Aggregated onto Schedule 1 Part I Line 8b gambling income'),
  '/income/gamblingW2G/*/box4FedTaxWithheldCents': calcEntry('Aggregated onto Form 1040 Line 25b federal tax withheld'),
  '/income/otherIncome/householdEmployeeWagesLine1bCents': calcEntry('Feeds Form 1040 Line 1b household employee wages'),
  '/income/otherIncome/unreportedTipIncomeLine1cCents': calcEntry('Feeds Form 1040 Line 1c tip income not reported on Line 1a'),
  '/income/otherIncome/otherEarnedIncomeLine1hCents': calcEntry('Feeds Form 1040 Line 1h other earned income'),
  '/income/otherIncome/nonW2GGamblingWinningsCents': calcEntry('Added to Schedule 1 Part I Line 8b gambling income'),
  '/income/otherIncome/otherIncomeLine8zCents': calcEntry('Feeds Schedule 1 Part I Line 8z other income'),
  '/income/otherIncome/otherIncomeLine8zCategoryCd': metaEntry('Schedule 1 Line 8z other-income category label'),
  '/deductions/itemized/gamblingLossesCents': calcEntry('Schedule A Line 16 gambling losses capped at 100% TY 2025 / 90% TY 2026 OBBBA'),
  '/adjustments/educatorExpenses/taxpayerEducatorExpensesCents': calcEntry('Feeds Schedule 1 Part II Line 11 educator expense deduction'),
  '/adjustments/educatorExpenses/taxpayerIsEligibleEducatorInd': calcEntry('Gates taxpayer eligibility for Schedule 1 Line 11 educator expenses'),
  '/adjustments/educatorExpenses/spouseEducatorExpensesCents': calcEntry('Feeds MFJ spouse Schedule 1 Part II Line 11 educator expense deduction'),
  '/adjustments/educatorExpenses/spouseIsEligibleEducatorInd': calcEntry('Gates MFJ spouse eligibility for Schedule 1 Line 11 educator expenses'),
  '/adjustments/traditionalIra/*/owner': calcEntry('Identifies taxpayer vs spouse for IRC § 219 phaseout & spousal IRA pool'),
  '/adjustments/traditionalIra/*/contributionCents': calcEntry('Feeds Schedule 1 Part II Line 20 deductible Traditional IRA calculation'),
  '/adjustments/traditionalIra/*/coveredByWorkplacePlanInd': calcEntry('Overrides W-2 retirementPlanInd for IRC § 219(g) active-participant test'),
  '/adjustments/traditionalIra/*/age50OrOlderInd': calcEntry('Overrides age band for IRC § 219(b)(5)(B) catch-up contribution limit'),
  '/adjustments/studentLoanInterest1098E/*/f1098e_ref': metaEntry('Opaque Form 1098-E statement anchor for canonicalization & provenance'),
  '/adjustments/studentLoanInterest1098E/*/lender_ref': metaEntry('Opaque Form 1098-E lender anchor (zero lender PII)'),
  '/adjustments/studentLoanInterest1098E/*/box1InterestPaidCents': calcEntry('Feeds Schedule 1 Part II Line 21 student loan interest deduction'),
  '/credits/saversCredit8880/taxpayerAge18OrOlderInd': calcEntry('Controls taxpayer age-18+ eligibility for Form 8880 Saver Credit'),
  '/credits/saversCredit8880/spouseAge18OrOlderInd': calcEntry('Controls spouse age-18+ eligibility for Form 8880 Saver Credit'),
  '/credits/saversCredit8880/taxpayerElectiveDeferralsOverrideCents': calcEntry('Overrides taxpayer W-2 Box 12 elective deferrals for Form 8880'),
  '/credits/saversCredit8880/spouseElectiveDeferralsOverrideCents': calcEntry('Overrides spouse W-2 Box 12 elective deferrals for Form 8880'),
  '/credits/saversCredit8880/taxpayerRothIraAndAbleContributionsCents': calcEntry('Adds taxpayer Roth IRA and ABLE contributions to Form 8880 base'),
  '/credits/saversCredit8880/spouseRothIraAndAbleContributionsCents': calcEntry('Adds spouse Roth IRA and ABLE contributions to Form 8880 base'),
  '/credits/saversCredit8880/taxpayerTestingPeriodDistributionsCents': calcEntry('Reduces taxpayer Form 8880 eligible contributions for testing-period distributions'),
  '/credits/saversCredit8880/spouseTestingPeriodDistributionsCents': calcEntry('Reduces spouse Form 8880 eligible contributions for testing-period distributions'),
  '/credits/eitc/electsNotToClaimInd': calcEntry('Opt-out election suppressing Schedule EIC / Form 1040 Line 27'),
  '/credits/eitc/taxpayerAtLeast25Ind': calcEntry('Controls childless age-25+ eligibility for Schedule EIC'),
  '/credits/eitc/spouseAtLeast25Ind': calcEntry('Controls MFJ childless spouse age-25+ eligibility for Schedule EIC'),
  '/credits/eitc/mfsSeparatedSpouseQualifiesInd': calcEntry('Enables IRC § 32(d) separated-spouse MFS EITC relief with qualifying child'),
  '/credits/eitc/usMainHomeMoreThanHalfYearInd': calcEntry('Controls childless U.S. main-home residency requirement for Schedule EIC'),

  // Wave 1: Social Security Benefits (SSA-1099 / RRB-1099)
  '/income/ssa1099/*/ssa1099_ref': metaEntry('Opaque SSA-1099 / RRB-1099 statement anchor for canonicalization & provenance'),
  '/income/ssa1099/*/owner': metaEntry('Benefit recipient owner role on joint returns'),
  '/income/ssa1099/*/benefitSource': metaEntry('Social Security (SSA_1099) vs Tier 1 Railroad Retirement (RRB_1099) source tag'),
  '/income/ssa1099/*/box5NetBenefitsCents': calcEntry('Aggregated onto Form 1040 Line 6a and IRC § 86 worksheet for Line 6b'),
  '/income/ssa1099/*/box6FedTaxWithheldCents': calcEntry('Aggregated onto Form 1040 Line 25b federal tax withheld'),
  '/income/ssa1099/*/electsLumpSumPriorYearInd': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM for Pub. 915 lump-sum prior-year election'),

  // Dependents (Schedule 8812)
  '/dependents/*/dep_ref': metaEntry('Opaque dependent anchor for canonicalization & external hydration'),
  '/dependents/*/relationshipCd': calcEntry('Determines qualifying child vs qualifying relative status for HOH/8812'),
  '/dependents/*/ageTierTaxYearEnd': calcEntry('Determines $2,200 CTC (<17) vs $500 ODC eligibility'),
  '/dependents/*/monthsLivedInHome': calcEntry('Verifies >6 months residency test for CTC and HOH'),
  '/dependents/*/usCitizenOrResidentInd': calcEntry('Verifies IRC § 24(c)(2) U.S. citizen/national/resident requirement'),
  '/dependents/*/hasValidWorkSsnInd': calcEntry('Enforces OBBBA valid work-SSN requirement for CTC ($2,200 vs $500 ODC)'),
  '/dependents/*/providedOwnHalfSupportInd': calcEntry('Excludes dependents providing >50% of own support from CTC'),
  '/dependents/*/fullTimeStudentInd': metaEntry('Dependent full-time student status indicator'),
  '/dependents/*/permanentlyAndTotallyDisabledInd': metaEntry('Dependent permanent disability indicator'),

  // Income -> 1099-R
  '/income/retirement1099R/*/f1099r_ref': metaEntry('Opaque 1099-R slip anchor for canonicalization & provenance'),
  '/income/retirement1099R/*/payer_ref': metaEntry('Opaque 1099-R payer grouping ref for hydration & lint checks'),
  '/income/retirement1099R/*/owner': metaEntry('Slip owner role for joint-return breakdown'),
  '/income/retirement1099R/*/box1GrossDistributionCents': calcEntry('Aggregated onto Form 1040 Line 4a (IRA) or Line 5a (Pension)'),
  '/income/retirement1099R/*/box2aTaxableAmountCents': calcEntry('Aggregated onto Form 1040 Line 4b (IRA) or Line 5b (Pension)'),
  '/income/retirement1099R/*/taxableAmountNotDeterminedInd': lintEntry('Triggers ERR_1099R_TAXABLE_NOT_DETERMINED when taxable amount unknown'),
  '/income/retirement1099R/*/totalDistributionInd': metaEntry('Form 1099-R Box 2b total distribution indicator'),
  '/income/retirement1099R/*/box3CapitalGainCents': metaEntry('Form 1099-R Box 3 capital gain portion indicator'),
  '/income/retirement1099R/*/box4FedTaxWithheldCents': calcEntry('Aggregated onto Form 1040 Line 25b & triggers payer hydration warning'),
  '/income/retirement1099R/*/box5EmployeeContributionsCents': metaEntry('Form 1099-R Box 5 after-tax basis recovery informational amount'),
  '/income/retirement1099R/*/box7DistributionCodeTxt': lintEntry('Detects early-distribution penalty codes requiring Form 5329'),
  '/income/retirement1099R/*/iraSepSimpleInd': calcEntry('Routes 1099-R to Form 1040 Lines 4a/4b vs Lines 5a/5b'),
  '/income/retirement1099R/*/isRolloverInd': calcEntry('Excludes qualified rollovers from Form 1040 taxable Lines 4b/5b'),
  '/income/retirement1099R/*/stateTaxes/*/stateCode': stateEntry('Partition key for stateHandoff.byState 1099-R distributions'),
  '/income/retirement1099R/*/stateTaxes/*/stateDistributionCents': stateEntry('Tracks state-level retirement distribution total'),
  '/income/retirement1099R/*/stateTaxes/*/stateTaxWithheldCents': stateEntry('Aggregated into stateHandoff state withholding'),
  '/income/retirement1099R/*/stateTaxes/*/localDistributionCents': stateEntry('Tracks local retirement distribution total'),
  '/income/retirement1099R/*/stateTaxes/*/localTaxWithheldCents': stateEntry('Aggregated into stateHandoff local withholding'),

  // Income -> Schedule C
  '/income/scheduleC/*/biz_ref': metaEntry('Opaque Schedule C business anchor for canonicalization & hydration'),
  '/income/scheduleC/*/owner': calcEntry('Assigns Schedule C net earnings to TAXPAYER or SPOUSE for SE & OASDI'),
  '/income/scheduleC/*/principalBusinessActivityCd': metaEntry('6-digit NAICS code for Schedule C Line B'),
  '/income/scheduleC/*/accountingMethod': metaEntry('Schedule C Line F accounting method indicator'),
  '/income/scheduleC/*/isSstbInd': calcEntry('Classifies trade/business as Specified Service Trade or Business for Form 8995-A'),
  '/income/scheduleC/*/materialParticipationInd': calcEntry('Gates IRC § 199A(i) $400 active QBI minimum deduction'),
  '/income/scheduleC/*/required1099FiledInd': lintEntry('Triggers WARN_SCH_C_1099_FILING_COMPLIANCE when contractor payments >= $600'),
  '/income/scheduleC/*/statutoryEmployeeInd': calcEntry('Routes statutory employee Schedule C net profit without Schedule SE tax'),
  '/income/scheduleC/*/grossReceiptsCents': calcEntry('Schedule C Line 1 gross receipts'),
  '/income/scheduleC/*/returnsAndAllowancesCents': calcEntry('Schedule C Line 2 returns and allowances'),
  '/income/scheduleC/*/costOfGoodsSoldCents': calcEntry('Schedule C Line 4 cost of goods sold'),
  '/income/scheduleC/*/otherIncomeCents': calcEntry('Schedule C Line 6 other income'),
  '/income/scheduleC/*/advertisingExpensesCents': calcEntry('Schedule C Line 8 advertising expenses'),
  '/income/scheduleC/*/carAndTruckExpensesCents': calcEntry('Schedule C Line 9 car and truck expenses'),
  '/income/scheduleC/*/contractLaborExpensesCents': calcEntry('Schedule C Line 11 contract labor expenses'),
  '/income/scheduleC/*/insuranceExpensesCents': calcEntry('Schedule C Line 15 insurance expenses'),
  '/income/scheduleC/*/interestExpensesCents': calcEntry('Schedule C Line 16 interest expenses'),
  '/income/scheduleC/*/legalAndProfessionalExpensesCents': calcEntry('Schedule C Line 17 legal and professional expenses'),
  '/income/scheduleC/*/officeExpensesCents': calcEntry('Schedule C Line 18 office expenses'),
  '/income/scheduleC/*/rentOrLeaseExpensesCents': calcEntry('Schedule C Line 20 rent or lease expenses'),
  '/income/scheduleC/*/repairsAndMaintenanceCents': calcEntry('Schedule C Line 21 repairs and maintenance expenses'),
  '/income/scheduleC/*/suppliesExpensesCents': calcEntry('Schedule C Line 22 supplies expenses'),
  '/income/scheduleC/*/taxesAndLicensesExpensesCents': calcEntry('Schedule C Line 23 taxes and licenses expenses'),
  '/income/scheduleC/*/travelAndMealsDeductibleCents': calcEntry('Schedule C Line 24 deductible travel and meals'),
  '/income/scheduleC/*/utilitiesExpensesCents': calcEntry('Schedule C Line 25 utilities expenses'),
  '/income/scheduleC/*/wagesPaidExpenseCents': calcEntry('Schedule C Line 26 wages expense'),
  '/income/scheduleC/*/otherExpensesCents': calcEntry('Schedule C Line 27a other expenses'),
  '/income/scheduleC/*/simplifiedHomeOfficeSqFt': calcEntry('Schedule C Line 30 simplified home office ($5/sqft, max 300 sqft)'),
  '/income/scheduleC/*/w2WagesPaidForQbiCents': calcEntry('Form 8995-A 50%/25% W-2 wage limitation input'),
  '/income/scheduleC/*/ubiaQualifiedPropertyCents': calcEntry('Form 8995-A 2.5% UBIA qualified property limitation input'),

  // Income -> Capital Assets (Form 8949 / Schedule D)
  '/income/capitalAssets/lots/*/lot_ref': metaEntry('Opaque capital asset lot anchor for canonicalization & provenance'),
  '/income/capitalAssets/lots/*/payer_ref': metaEntry('Opaque brokerage payer ref for statement grouping'),
  '/income/capitalAssets/lots/*/owner': metaEntry('Lot owner role for joint-return breakdown'),
  '/income/capitalAssets/lots/*/boxCategory': calcEntry('Routes Form 8949 Box A-F and IRS Exception 1 vs Exception 2'),
  '/income/capitalAssets/lots/*/term': calcEntry('Partitions short-term vs long-term Schedule D netting'),
  '/income/capitalAssets/lots/*/assetClass': metaEntry('Non-PII asset class classification (equity, crypto, collectible, etc.)'),
  '/income/capitalAssets/lots/*/securitySymbolOrDesc': metaEntry('CUSIP/ticker/non-identifying lot description for Form 8949 PDF'),
  '/income/capitalAssets/lots/*/dateAcquired': metaEntry('Form 8949 column (b) acquisition date'),
  '/income/capitalAssets/lots/*/dateSold': metaEntry('Form 8949 column (c) disposition date'),
  '/income/capitalAssets/lots/*/isVariousAcquiredDtInd': metaEntry('Form 8949 VARIOUS acquisition date indicator'),
  '/income/capitalAssets/lots/*/proceedsCents': calcEntry('Aggregated onto Form 8949 / Schedule D proceeds'),
  '/income/capitalAssets/lots/*/costBasisCents': calcEntry('Aggregated onto Form 8949 / Schedule D cost basis'),
  '/income/capitalAssets/lots/*/adjustmentCodes/*': lintEntry('Form 8949 column (f) adjustment codes (W, M, etc.)'),
  '/income/capitalAssets/lots/*/adjustmentAmtCents': calcEntry('Aggregated onto Form 8949 column (g) gain/loss adjustment'),
  '/income/capitalAssets/lots/*/unrecapturedSec1250GainCents': calcEntry('Feeds 25% unrecaptured § 1250 rate bucket in Schedule D Tax Worksheet'),
  '/income/capitalAssets/lots/*/collectibles28PctGainCents': calcEntry('Feeds 28% collectibles rate bucket in Schedule D Tax Worksheet'),
  '/income/capitalAssets/priorShortTermLossCarryoverCents': calcEntry('Applied on Schedule D Line 6 short-term loss carryover'),
  '/income/capitalAssets/priorLongTermLossCarryoverCents': calcEntry('Applied on Schedule D Line 14 long-term loss carryover'),

  // Income -> ESPP Dispositions (Form 3922 / IRC § 423)
  '/income/esppDispositions/*/espp_ref': metaEntry('Opaque ESPP disposition anchor for canonicalization & reconciliation'),
  '/income/esppDispositions/*/employer_ref': lintEntry('Opaque employer ref used to reconcile W-2 Box 1 ordinary income'),
  '/income/esppDispositions/*/payer_ref': metaEntry('Opaque brokerage payer ref for paired Form 1099-B / Form 8949 lot'),
  '/income/esppDispositions/*/owner': lintEntry('Disposition owner role used for W-2 Box 1 reconciliation & joint returns'),
  '/income/esppDispositions/*/securitySymbolOrDesc': metaEntry('Ticker symbol or security description for Form 8949 column (a) PDF'),
  '/income/esppDispositions/*/dateOptionGranted': calcEntry('Form 3922 Box 1 grant date for 2-year IRC § 423(a)(1) holding period test'),
  '/income/esppDispositions/*/dateOptionExercised': calcEntry('Form 3922 Box 2 exercise date for ST/LT term & default transfer date'),
  '/income/esppDispositions/*/dateLegalTitleTransferred': calcEntry('Form 3922 Box 7 transfer date for 1-year IRC § 423(a)(1) holding period test'),
  '/income/esppDispositions/*/dateSold': calcEntry('Paired 1099-B Box 1c sale date for qualifying/disqualifying & ST/LT tests'),
  '/income/esppDispositions/*/grantDateFmvPerShareCents': calcEntry('Form 3922 Box 3 grant-date FMV used for qualifying § 423(c) ordinary income'),
  '/income/esppDispositions/*/exerciseDateFmvPerShareCents': calcEntry('Form 3922 Box 4 exercise-date FMV used for disqualifying § 421(b) ordinary income'),
  '/income/esppDispositions/*/exercisePricePerShareCents': calcEntry('Form 3922 Box 5 purchase price per share used for cost basis & discount cap'),
  '/income/esppDispositions/*/box8GrantDateExercisePricePerShareCents': calcEntry('Form 3922 Box 8 lookback option price for qualifying § 423(c) ordinary income'),
  '/income/esppDispositions/*/sharesSoldMicros': calcEntry('Fractional ESPP shares sold scaled by 1,000,000 micro-shares'),
  '/income/esppDispositions/*/proceedsCents': calcEntry('Paired 1099-B Box 1d proceeds for qualifying ordinary income cap & Form 8949'),
  '/income/esppDispositions/*/receivedForm1099BInd': calcEntry('Selects Form 8949 Boxes C/F when no Form 1099-B was issued'),
  '/income/esppDispositions/*/basisReportedToIrsInd': calcEntry('Selects covered Boxes A/D vs noncovered Boxes B/E for Code B handling'),
  '/income/esppDispositions/*/reported1099BCostBasisCents': calcEntry('Paired 1099-B Box 1e basis used to compute Form 8949 Code B adjustment'),
  '/income/esppDispositions/*/washSaleDisallowedCents': calcEntry('IRC § 1091 wash sale disallowed loss emitting Form 8949 Code W'),
  '/income/esppDispositions/*/ordinaryIncomeIncludedInW2Box1Ind': calcEntry('Routes unreported ESPP ordinary income to Schedule 1 Line 8k when false'),
  '/income/esppDispositions/*/w2Box1ReportedOrdinaryIncomeCents': lintEntry('Reconciles employer-reported W-2 Box 1 ESPP ordinary income against computed § 423 amount'),

  // Self-Employment Options & QBI Flags
  '/selfEmployment/exemptForm4361Ind': calcEntry('Exempts ministerial earnings from Schedule SE when Form 4361 approved'),
  '/selfEmployment/exemptForm4029Ind': calcEntry('Exempts approved Form 4029 filers from Schedule SE'),
  '/selfEmployment/exemptTotalizationInd': calcEntry('Applies Totalization Agreement Schedule SE exemption'),
  '/selfEmployment/totalizationCountryCd': metaEntry('Totalization partner ISO-2 country code for Certificate of Coverage metadata'),
  '/selfEmployment/optionalMethodInd': lintEntry('Flags optional SE tax method scope check'),
  '/selfEmployment/priorYearQbiLossCarryforwardCents': calcEntry('Reduces Form 8995/8995-A QBI per IRC § 199A(c)(2)'),
  '/selfEmployment/electsAggregationScheduleBInd': lintEntry('Enables Form 8995-A Schedule B aggregation intake & flags ERR_QBI_AGGREGATION_UNSUPPORTED when qbiAggregations is empty'),
  '/selfEmployment/hasAgCoopScheduleDInd': lintEntry('Triggers ERR_QBI_AG_COOP_UNSUPPORTED for Form 8995-A Schedule D'),

  // Adjustments (Form 8889 HSA, Form 7206 SEHI, Pub. 560 SEP)
  '/adjustments/hsa/*/owner': calcEntry('Applies Form 8889 catch-up & W-2 Box 12 W matching per owner'),
  '/adjustments/hsa/*/coverageType': calcEntry('Selects SELF ($4,400) vs FAMILY ($8,750) Form 8889 HSA limit'),
  '/adjustments/hsa/*/monthsEligible': calcEntry('Prorates annual HSA limit by monthsEligible / 12'),
  '/adjustments/hsa/*/directContributionsCents': calcEntry('Computes Form 8889 Line 2 & Schedule 1 Line 13 deduction'),
  '/adjustments/hsa/*/employerContributionsOverrideCents': lintEntry('Checks W-2 Box 12 W vs Form 8889 Line 9 double-count guard'),
  '/adjustments/hsa/*/distributionsCents': calcEntry('Evaluates Form 8889 Part II total HSA distributions'),
  '/adjustments/hsa/*/qualifiedMedicalExpensesCents': calcEntry('Computes taxable HSA distributions on Form 8889 Line 16'),
  '/adjustments/hsa/*/lastMonthRuleTestingPeriodAppliedInd': calcEntry('Applies full-year HSA limit under IRC § 223(b)(8) last-month rule'),
  '/adjustments/hsa/*/acaBronzeOrCatastrophicHdhpInd': calcEntry('Applies OBBBA TY 2026 Bronze/Catastrophic ACA HDHP HSA eligibility'),
  '/adjustments/hsa/*/dpcArrangementMonthlyFeeCents': lintEntry('Validates OBBBA TY 2026 DPC $150/$300 monthly cap'),
  '/adjustments/hsa/*/exceptionTo20PctAdditionalTaxInd': calcEntry('Waives Form 8889 Line 17b 20% additional tax for death or disability exception (IRC § 223(f)(4)(B))'),
  '/adjustments/seHealthInsurancePremiumsCents': calcEntry('Feeds Form 7206 SEHI fixed-point loop & Schedule 1 Line 17'),
  '/adjustments/sepSimpleQualifiedPlanContributionCents': calcEntry('Feeds Pub. 560 SEP/Solo 401k fixed-point loop & Schedule 1 Line 16'),
  '/adjustments/sepContributionRateBps': calcEntry('Computes percentage-based SEP contribution inside fixed-point loop'),

  // Deductions -> Schedule A Itemized & Schedule 1-A Part V Senior Deduction
  '/deductions/itemized/medicalAndDentalExpensesCents': calcEntry('Feeds Schedule A Line 1 subject to 7.5% AGI floor'),
  '/deductions/itemized/stateAndLocalIncomeOrSalesTaxCents': calcEntry('Feeds Schedule A Line 5a SALT total'),
  '/deductions/itemized/stateAndLocalRealEstateTaxCents': calcEntry('Feeds Schedule A Line 5b real estate tax'),
  '/deductions/itemized/stateAndLocalPersonalPropertyTaxCents': calcEntry('Feeds Schedule A Line 5c personal property tax'),
  '/deductions/itemized/mortgageInterestLine8aCents': calcEntry('Feeds Schedule A Line 8a Form 1098 mortgage interest'),
  '/deductions/itemized/mortgageInterestLine8bCents': calcEntry('Feeds Schedule A Line 8b seller-financed mortgage interest'),
  '/deductions/itemized/line8b_lender_ref': metaEntry('Opaque Schedule A Line 8b individual lender hydration anchor'),
  '/deductions/itemized/mortgagePointsCents': calcEntry('Feeds Schedule A Line 8c deductible points'),
  '/deductions/itemized/investmentInterestCents': calcEntry('Feeds Schedule A Line 9 investment interest'),
  '/deductions/itemized/charitableCashCurrentYearCents': calcEntry('Feeds Schedule A Line 11 subject to 0.5% AGI floor & 60% cap'),
  '/deductions/itemized/charitableNonCashCurrentYearCents': calcEntry('Feeds Schedule A Line 12 subject to 0.5% AGI floor & 30% cap'),
  '/deductions/itemized/charitableCashPre2026CarryoverCents': calcEntry('Exempt from TY 2026 0.5% AGI floor on Schedule A'),
  '/deductions/itemized/charitableNonCashPre2026CarryoverCents': calcEntry('Exempt from TY 2026 0.5% AGI floor on Schedule A'),
  '/deductions/itemized/otherItemizedDeductionsCents': calcEntry('Feeds Schedule A Line 16 other itemized deductions'),
  '/deductions/seniorDeduction/hasValidSsnForSeniorDeduction': calcEntry('Gates taxpayer $6,000 Schedule 1-A Part V Senior Deduction'),
  '/deductions/seniorDeduction/spouseHasValidSsnForSeniorDeduction': calcEntry('Gates MFJ spouse $6,000 Schedule 1-A Part V Senior Deduction'),
  '/deductions/schedule1A/tips/taxpayerHasValidSsnForTipsInd': calcEntry('Gates taxpayer Schedule 1-A Part II Qualified Tips eligibility (IRC § 224)'),
  '/deductions/schedule1A/tips/spouseHasValidSsnForTipsInd': calcEntry('Gates MFJ spouse Schedule 1-A Part II Qualified Tips eligibility (IRC § 224)'),
  '/deductions/schedule1A/tips/w2EmployerIsSstbDisqualifiedInd': calcEntry('Excludes W-2 Box 12 TP tips from disqualified SSTB employer (IRC § 224)'),
  '/deductions/schedule1A/tips/businessTips/*/biz_ref': calcEntry('Links Schedule 1-A Part II business tips to Schedule C net profit and SSTB flag'),
  '/deductions/schedule1A/tips/businessTips/*/qualifiedTipsReportedCents': calcEntry('Schedule 1-A Part II Line 5 non-employee qualified tips reported'),
  '/deductions/schedule1A/tips/businessTips/*/otherAllocableDeductionsCents': calcEntry('Reduces Schedule C net-profit cap for Schedule 1-A Part II business tips'),
  '/deductions/schedule1A/overtime/taxpayerHasValidSsnForOvertimeInd': calcEntry('Gates taxpayer Schedule 1-A Part III Qualified Overtime eligibility (IRC § 225)'),
  '/deductions/schedule1A/overtime/spouseHasValidSsnForOvertimeInd': calcEntry('Gates MFJ spouse Schedule 1-A Part III Qualified Overtime eligibility (IRC § 225)'),
  '/deductions/schedule1A/overtime/nonEmployeeOvertime/*/payer_ref': metaEntry('Opaque 1099-NEC/MISC payer anchor for Schedule 1-A Part III overtime'),
  '/deductions/schedule1A/overtime/nonEmployeeOvertime/*/owner': calcEntry('Assigns non-employee qualified overtime entry to TAXPAYER or SPOUSE (MFJ only)'),
  '/deductions/schedule1A/overtime/nonEmployeeOvertime/*/qualifiedOvertimeCents': calcEntry('Schedule 1-A Part III Line 17 non-employee qualified overtime reported'),
  '/deductions/schedule1A/vehicleLoanInterest/*/vehicle_ref': metaEntry('Opaque Form 1098-VLI vehicle anchor (zero raw VINs)'),
  '/deductions/schedule1A/vehicleLoanInterest/*/lender_ref': metaEntry('Opaque Form 1098-VLI lender anchor for canonicalization & provenance'),
  '/deductions/schedule1A/vehicleLoanInterest/*/owner': calcEntry('Assigns Form 1098-VLI loan interest entry to TAXPAYER or SPOUSE (MFJ only)'),
  '/deductions/schedule1A/vehicleLoanInterest/*/box1InterestPaidCents': calcEntry('Schedule 1-A Part IV Line 28 passenger vehicle loan interest paid (Form 1098-VLI Box 1)'),
  '/deductions/schedule1A/vehicleLoanInterest/*/businessDeductedInterestCents': calcEntry('Schedule 1-A Part IV Line 28 Col (ii) business-deducted interest excluded'),
  '/deductions/schedule1A/vehicleLoanInterest/*/originalUseStartsWithTaxpayerInd': calcEntry('Enforces IRC § 163(h)(4)(C)(i) original-use requirement for Part IV'),
  '/deductions/schedule1A/vehicleLoanInterest/*/finalAssemblyInUsInd': calcEntry('Enforces IRC § 163(h)(4)(C)(ii) U.S. final assembly requirement for Part IV'),
  '/deductions/schedule1A/vehicleLoanInterest/*/loanOriginatedAfter2024Ind': calcEntry('Enforces IRC § 163(h)(4)(A) post-2024 loan origination requirement for Part IV'),

  // Income -> Schedule E Rentals (Tier 2)
  '/income/scheduleERentals/*/rental_ref': metaEntry('Opaque Schedule E property identifier for canonicalization & PDF grouping'),
  '/income/scheduleERentals/*/owner': metaEntry('Rental property owner role'),
  '/income/scheduleERentals/*/propertyType': calcEntry('Schedule E property classification (single-family, vacation, commercial, etc.)'),
  '/income/scheduleERentals/*/fairRentalDays': calcEntry('Schedule E Line 2 fair rental days'),
  '/income/scheduleERentals/*/personalUseDays': lintEntry('Evaluates IRC § 280A vacation home personal-use limit'),
  '/income/scheduleERentals/*/activeParticipationInd': calcEntry('Gates Form 8582 $25,000 ($12,500 MFS) special allowance'),
  '/income/scheduleERentals/*/realEstateProfessionalInd': lintEntry('Real estate professional § 469(c)(7) flag + verification warning'),
  '/income/scheduleERentals/*/rentsReceivedCents': calcEntry('Feeds Schedule E Line 3 rents received'),
  '/income/scheduleERentals/*/advertisingCents': calcEntry('Feeds Schedule E Line 5 advertising expense'),
  '/income/scheduleERentals/*/autoAndTravelCents': calcEntry('Feeds Schedule E Line 6 auto and travel expense'),
  '/income/scheduleERentals/*/cleaningAndMaintenanceCents': calcEntry('Feeds Schedule E Line 7 cleaning and maintenance expense'),
  '/income/scheduleERentals/*/commissionsCents': calcEntry('Feeds Schedule E Line 8 commissions expense'),
  '/income/scheduleERentals/*/insuranceCents': calcEntry('Feeds Schedule E Line 9 insurance expense'),
  '/income/scheduleERentals/*/insuranceCoverageStartDate': calcEntry('Start date of rental insurance policy coverage period for IRS Pub. 527 proration'),
  '/income/scheduleERentals/*/insuranceCoverageEndDate': calcEntry('End date of rental insurance policy coverage period for IRS Pub. 527 proration'),
  '/income/scheduleERentals/*/insuranceCoveragePeriodUnverifiedInd': calcEntry('Marks rental insurance payment coverage period as unverified pending policy dates'),
  '/income/scheduleERentals/*/legalAndProfessionalCents': calcEntry('Feeds Schedule E Line 10 legal and professional fees'),
  '/income/scheduleERentals/*/managementFeesCents': calcEntry('Feeds Schedule E Line 11 management fees'),
  '/income/scheduleERentals/*/mortgageInterestPaidBanksCents': calcEntry('Feeds Schedule E Line 12 mortgage interest paid to banks'),
  '/income/scheduleERentals/*/otherInterestCents': calcEntry('Feeds Schedule E Line 13 other interest'),
  '/income/scheduleERentals/*/repairsCents': calcEntry('Feeds Schedule E Line 14 repairs expense'),
  '/income/scheduleERentals/*/suppliesCents': calcEntry('Feeds Schedule E Line 15 supplies expense'),
  '/income/scheduleERentals/*/taxesCents': calcEntry('Feeds Schedule E Line 16 taxes'),
  '/income/scheduleERentals/*/utilitiesCents': calcEntry('Feeds Schedule E Line 17 utilities'),
  '/income/scheduleERentals/*/priorYearContinuingDepreciationCents': calcEntry('Feeds Schedule E Line 18 continuing prior-asset depreciation'),
  '/income/scheduleERentals/*/newCurrentYearDepreciableAssetInd': metaEntry('Signals Schedule E new current-year depreciable asset requiring Form 4562 asset records'),
  '/income/scheduleERentals/*/otherExpensesCents': calcEntry('Feeds Schedule E Line 19 other expenses'),
  '/income/scheduleERentals/*/priorYearUnallowedLossCents': calcEntry('Per-property prior-year Form 8582 unallowed passive loss carryforward'),

  // Passive Activity, Core AMT, NIIT & Form 4868 Options (Tier 2)
  '/passiveActivity/mfsLivedApartAllYearInd': calcEntry('Gates MFS $12,500 Form 8582 special allowance under IRC § 469(i)(5)'),
  '/passiveActivity/priorYearUnallowedPassiveLossCents': calcEntry('Return-level Form 8582 prior-year unallowed passive loss carryforward'),
  '/amt/otherAmtAdjustmentsCents': calcEntry('Feeds Form 6251 Line 2/3 miscellaneous non-ISO AMT adjustments'),
  '/amt/priorYearTaxRefundIncludedInIncomeCents': calcEntry('Subtracted on Form 6251 Line 2b for taxable prior-year state/local refund'),
  '/niit/investmentExpensesAllocableToNiiCents': calcEntry('Reduces Form 8960 Part II Net Investment Income on Line 9a'),
  '/niit/form2555ExcludedForeignIncomeCents': calcEntry('Adds back Form 2555 foreign earned income to Form 8960 Line 13 MAGI (IRC § 1411(d))'),
  '/extension4868/requestingExtensionInd': calcEntry('Activates Form 4868 automatic extension summary computation'),
  '/extension4868/outOfCountryOnDueDateInd': calcEntry('Sets Form 4868 Line 8 out-of-country indicator'),
  '/extension4868/estimatedTotalTaxLiabilityCents': calcEntry('Overrides Form 4868 Line 4 estimated total tax liability'),
  '/extension4868/amountPaidWithExtensionCents': calcEntry('Feeds Form 4868 Line 7 / Schedule 3 Line 10 extension payment'),

  // Form 2555 Foreign Earned Income & Housing (Tier 3)
  '/form2555/*/owner': calcEntry('Identifies taxpayer vs spouse for per-spouse Form 2555 FEIE limit'),
  '/form2555/*/employer_ref': metaEntry('Opaque employer grouping ref for external Form 2555 Employer hydration'),
  '/form2555/*/employerTypeCd': lintEntry('Enforces IRC § 911(b)(1)(B)(ii) U.S. Government employee FEIE disqualification'),
  '/form2555/*/taxHomeCountryCd': metaEntry('Foreign tax home ISO-2 country code on Form 2555 Part I'),
  '/form2555/*/taxHomeEstablishedDt': metaEntry('Foreign tax home establishment date (YYYY-MM-DD)'),
  '/form2555/*/citizenshipCountryCds/*': metaEntry('Taxpayer/spouse citizenship ISO-2 codes for Form 2555 Part II BFR'),
  '/form2555/*/qualificationTest': calcEntry('Selects Bona Fide Residence vs Physical Presence Test qualification'),
  '/form2555/*/bonaFideResidenceStartDt': metaEntry('Form 2555 Part II Bona Fide Residence start date'),
  '/form2555/*/bonaFideResidenceEndDt': metaEntry('Form 2555 Part II Bona Fide Residence end date'),
  '/form2555/*/pptPeriodStartDt': metaEntry('Form 2555 Part III 12-month Physical Presence Test start date'),
  '/form2555/*/pptPeriodEndDt': metaEntry('Form 2555 Part III 12-month Physical Presence Test end date'),
  '/form2555/*/qualifyingDaysInTaxYear': calcEntry('Prorates Form 2555 FEIE, base housing, and housing cap by days / 365'),
  '/form2555/*/travelLog/*/countryCd': metaEntry('Travel log ISO-2 country code for Physical Presence Test audit'),
  '/form2555/*/travelLog/*/arrivalDt': metaEntry('Travel log arrival date (YYYY-MM-DD)'),
  '/form2555/*/travelLog/*/departureDt': metaEntry('Travel log departure date (YYYY-MM-DD)'),
  '/form2555/*/travelLog/*/daysInUs': lintEntry('Validates Physical Presence Test >= 330 full foreign days vs US days'),
  '/form2555/*/travelLog/*/usBusinessDays': metaEntry('Physical Presence Test business days worked inside US'),
  '/form2555/*/travelLog/*/usBusinessIncomeCents': metaEntry('Income attributable to US business days during PPT period'),
  '/form2555/*/foreignEmployerWagesCents': calcEntry('Feeds Form 2555 employer wages excluded via FEIE & Housing Exclusion'),
  '/form2555/*/foreignSelfEmploymentIncomeCents': calcEntry('Feeds Form 2555 self-employed income for FEIE & Schedule 1 Line 24j housing deduction'),
  '/form2555/*/employerProvidedHousingCents': calcEntry('Determines employer-provided vs self-employed housing exclusion/deduction split'),
  '/form2555/*/qualifiedHousingExpensesCents': calcEntry('Feeds Form 2555 Part VI qualified foreign housing expenses'),
  '/form2555/*/housingLocalityCd': calcEntry('Looks up IRS Notice 2026-25 / 2025-16 high-cost foreign housing expense cap'),
  '/form2555/*/customAnnualHousingLimitDollars': calcEntry('Explicit IRS Notice high-cost locality full-year housing cap override'),
  '/form2555/*/allocableDeductionsCents': calcEntry('Feeds Form 2555 Line 44 disallowed allocable deductions'),
  '/form2555/*/revokedPriorFeieWithin5YearsInd': lintEntry('Triggers IRC § 911(e)(2) 5-year FEIE revocation block'),
  '/form2555/*/claimsHousingExclusionOrDeductionInd': calcEntry('Controls whether Form 2555 Part VI housing exclusion/deduction is claimed'),

  // Form 1116 Multi-Basket Foreign Tax Credit (Tier 3)
  '/form1116/electDirectCreditSec904jInd': calcEntry('Elects IRC § 904(j) $300/$600 direct Schedule 3 Line 1 credit bypass when eligible'),
  '/form1116/electDeductionInsteadOfCreditInd': lintEntry('Elects itemized foreign tax deduction vs Form 1116 credit & enforces conflict rule'),
  '/form1116/baskets/*/incomeCategoryCd': calcEntry('Partitions Form 1116 baskets (GENERAL, PASSIVE, FOREIGN_BRANCH)'),
  '/form1116/baskets/*/paidOrAccruedInd': metaEntry('Records Form 1116 PAID vs ACCRUED accounting basis'),
  '/form1116/baskets/*/items/*/foreignCountryCd': metaEntry('Country ISO-2 code for Form 1116 Part I income & tax source'),
  '/form1116/baskets/*/items/*/grossForeignIncomeCents': calcEntry('Feeds Form 1116 Line 1a gross foreign-source income'),
  '/form1116/baskets/*/items/*/grossForeignQualifiedDividendsAndLtcgCents': calcEntry('Feeds Form 1116 Treas. Reg. § 1.904(b)-1 capital gain rate-differential adjustment'),
  '/form1116/baskets/*/items/*/definitelyRelatedDeductionsCents': calcEntry('Feeds Form 1116 Line 2 definitely related deductions reducing foreign taxable income'),
  '/form1116/baskets/*/items/*/foreignTaxesPaidOrAccruedCents': calcEntry('Feeds Form 1116 Part II creditable foreign income taxes'),
  '/form1116/baskets/*/items/*/foreignTaxPaidDt': metaEntry('Date foreign taxes were paid or accrued (YYYY-MM-DD)'),
  '/form1116/baskets/*/items/*/isForeignEarnedIncomeSubjectTo2555Ind': calcEntry('Triggers Form 1116 Line 12 proportional tax scale-down for Form 2555 excluded income'),
  '/form1116/baskets/*/items/*/isSanctionedSec901jCountryInd': lintEntry('Disallows & flags IRC § 901(j) sanctioned-country foreign taxes'),
  '/form1116/baskets/*/priorCarryforwards/*/originTaxYear': calcEntry('Evaluates 10-year FIFO carryover expiration on Form 1116 Schedule B'),
  '/form1116/baskets/*/priorCarryforwards/*/remainingCarryforwardCents': calcEntry('Applies prior-year foreign tax credit carryforwards inside basket limit'),
  '/form1116/baskets/*/carrybackToPriorYearCents': calcEntry('Tracks 1-year IRC § 904(c) carryback reducing available current excess carryforward'),

  // Form 8938 Specified Foreign Financial Assets / FATCA (Tier 3)
  '/form8938/qualifiesAbroadThresholdInd': calcEntry('Selects Form 8938 abroad ($200k/$400k) vs domestic ($50k/$100k) filing threshold'),
  '/form8938/assets/*/asset_ref': metaEntry('Opaque Form 8938 foreign asset anchor for external institution hydration'),
  '/form8938/assets/*/owner': metaEntry('Asset owner role on joint returns'),
  '/form8938/assets/*/assetClass': calcEntry('Routes Form 8938 Part I deposit/custodial accounts vs Part II other foreign assets'),
  '/form8938/assets/*/institutionCountryCd': metaEntry('Foreign financial institution ISO-2 country code'),
  '/form8938/assets/*/openedInYearInd': metaEntry('Form 8938 asset opened during tax year indicator'),
  '/form8938/assets/*/closedInYearInd': metaEntry('Form 8938 asset closed during tax year indicator'),
  '/form8938/assets/*/jointWithSpouseInd': metaEntry('Form 8938 jointly owned asset with spouse indicator'),
  '/form8938/assets/*/maxValueCents': calcEntry('Aggregated against Form 8938 any-day threshold & FBAR $10,000 advisory'),
  '/form8938/assets/*/yearEndValueCents': calcEntry('Aggregated against Form 8938 year-end reporting threshold'),
  '/form8938/assets/*/foreignCurrencyCd': metaEntry('ISO 4217 foreign currency code used for valuation metadata'),
  '/form8938/assets/*/fxRateMicros': metaEntry('Integer micro-unit Treasury FX conversion rate metadata'),
  '/form8938/assets/*/reportedOnOtherIntlFormInd': metaEntry('Form 8938 Part IV duplicate-reporting coordination flag'),
  '/form8938/assets/*/taxItemInterestCents': calcEntry('Summed in Form 8938 Part III attributable interest items'),
  '/form8938/assets/*/taxItemDividendsCents': calcEntry('Summed in Form 8938 Part III attributable dividend items'),
  '/form8938/assets/*/taxItemRoyaltiesOrOtherCents': calcEntry('Summed in Form 8938 Part III attributable royalties/other items'),
  '/form8938/assets/*/taxItemGainsOrLossesCents': calcEntry('Summed in Form 8938 Part III attributable gain/loss items'),

  // Form 8606 Nondeductible IRAs & Backdoor Roth Pro-Rata (Tier 3)
  '/form8606/*/owner': calcEntry('Separates Taxpayer vs Spouse Form 8606 pro-rata basis computation'),
  '/form8606/*/age50OrOlderInd': calcEntry('Determines age 50+ catch-up IRA contribution limit on Form 8606'),
  '/form8606/*/nondeductibleContributionsCents': calcEntry('Feeds Form 8606 Line 1 & Line 3 total traditional IRA basis'),
  '/form8606/*/priorYearTotalBasisCents': calcEntry('Feeds Form 8606 Line 2 prior-year unrecovered traditional IRA basis'),
  '/form8606/*/contributionsMadeBetweenJan1AndFilingDeadlineCents': calcEntry('Adjusts Form 8606 Line 4 / Line 15b basis allocation'),
  '/form8606/*/yearEndTradSepSimpleIraValueCents': calcEntry('Feeds Form 8606 Line 6 year-end Traditional/SEP/SIMPLE IRA balance pro-rata denominator'),
  '/form8606/*/totalNonConversionDistributionsCents': calcEntry('Feeds Form 8606 Line 7 non-conversion IRA distributions for Part I pro-rata ratio'),
  '/form8606/*/totalRothConversionsCents': calcEntry('Feeds Form 8606 Line 8 / Part II Line 16 Roth IRA conversion pro-rata allocation'),
  '/form8606/*/qualifiedCharitableDistributionsCents': metaEntry('Records IRA qualified charitable distributions (QCDs) excluded from Form 8606 taxable conversion pool'),

  // Wave 6: Schedule K-1 (1065 / 1120-S / 1041), Form 7203, Form 461, and QBI Schedule B Aggregations
  '/income/scheduleK1/*/k1_ref': metaEntry('Opaque Schedule K-1 anchor for canonicalization & provenance'),
  '/income/scheduleK1/*/owner': calcEntry('Separates Taxpayer vs Spouse K-1 SE earnings and basis tracking on joint returns'),
  '/income/scheduleK1/*/entityType': calcEntry('Routes 1065/1120-S to Schedule E Part II (with Form 7203 for 1120-S) and 1041 to Part III'),
  '/income/scheduleK1/*/isPassiveActivityInd': calcEntry('Routes K-1 income/loss through Form 8582 passive activity loss limitations and NIIT'),
  '/income/scheduleK1/*/isActiveParticipationRentalInd': calcEntry('Enables IRC § 469(i) special allowance on Form 8582 for active rental K-1 interests'),
  '/income/scheduleK1/*/isGeneralPartnerOrActiveLlcMemberInd': calcEntry('Tracks active general partner/LLC member status for SE earnings and passive/NIIT treatment'),
  '/income/scheduleK1/*/isPubliclyTradedPartnershipInd': calcEntry('Isolates publicly traded partnership losses into separate IRC § 469(k) PAL basket'),
  '/income/scheduleK1/*/isFinalK1Ind': calcEntry('Releases suspended passive/PTP losses upon complete disposition of K-1 interest'),
  '/income/scheduleK1/*/isSstbInd': calcEntry('Marks K-1 trade/business as Specified Service Trade or Business for QBI phaseout & Sch B lint'),
  '/income/scheduleK1/*/qbi_agg_ref': calcEntry('Links K-1 entity to Form 8995-A Schedule B QBI aggregation group'),
  '/income/scheduleK1/*/ordinaryBusinessIncomeCents': calcEntry('Feeds Schedule K-1 Part II/III net, basis/at-risk/PAL loss stack, QBI, and Form 461'),
  '/income/scheduleK1/*/netRentalRealEstateIncomeCents': calcEntry('Feeds Schedule K-1 rental net, basis/at-risk/PAL loss stack, and NIIT'),
  '/income/scheduleK1/*/otherNetRentalIncomeCents': calcEntry('Feeds Schedule K-1 other rental net, basis/at-risk/PAL loss stack, and NIIT'),
  '/income/scheduleK1/*/guaranteedPaymentsServicesCents': calcEntry('Adds partnership guaranteed payments for services to Schedule E Part II & non-passive ordinary income'),
  '/income/scheduleK1/*/guaranteedPaymentsCapitalCents': calcEntry('Adds partnership guaranteed payments for capital to Schedule E Part II & non-passive income'),
  '/income/scheduleK1/*/unreimbursedPartnershipExpensesCents': calcEntry('Reduces partnership Schedule E Part II net income via UPE deduction'),
  '/income/scheduleK1/*/otherPortfolioOrOrdinaryIncomeCents': calcEntry('Feeds Schedule K-1 ordinary/portfolio income (including 1041 Part III)'),
  '/income/scheduleK1/*/interestIncomeCents': calcEntry('Fans out K-1 interest income to Form 1040 Line 2b & NIIT'),
  '/income/scheduleK1/*/taxExemptInterestCents': calcEntry('Fans out K-1 tax-exempt interest to Form 1040 Line 2a'),
  '/income/scheduleK1/*/ordinaryDividendsCents': calcEntry('Fans out K-1 ordinary dividends to Form 1040 Line 3b & NIIT'),
  '/income/scheduleK1/*/qualifiedDividendsCents': calcEntry('Fans out K-1 qualified dividends to Form 1040 Line 3a & QDCGT worksheet'),
  '/income/scheduleK1/*/royaltiesCents': calcEntry('Fans out K-1 royalties to Schedule E Part II/III & NIIT (excluded from Form 461 trade/business net)'),
  '/income/scheduleK1/*/netShortTermCapitalGainCents': calcEntry('Fans out K-1 net short-term capital gain/loss to Schedule D Part I'),
  '/income/scheduleK1/*/netLongTermCapitalGainCents': calcEntry('Fans out K-1 net long-term capital gain/loss to Schedule D Part II'),
  '/income/scheduleK1/*/collectibles28PctGainCents': calcEntry('Fans out K-1 28% rate collectibles gain to Schedule D Line 18'),
  '/income/scheduleK1/*/unrecapturedSec1250GainCents': calcEntry('Fans out K-1 unrecaptured § 1250 gain to Schedule D Line 19'),
  '/income/scheduleK1/*/netSec1231GainCents': calcEntry('Fans out K-1 net § 1231 gain/loss to Form 4797 Line 7'),
  '/income/scheduleK1/*/section179DeductionCents': calcEntry('Feeds shared Form 4562 § 179 dollar & business-income cap allocation'),
  '/income/scheduleK1/*/cashCharitableContributionsCents': calcEntry('Fans out K-1 cash charitable contributions to Schedule A'),
  '/income/scheduleK1/*/nonCashCharitableContributionsCents': calcEntry('Fans out K-1 noncash charitable contributions to Schedule A'),
  '/income/scheduleK1/*/investmentInterestExpenseCents': calcEntry('Fans out K-1 investment interest expense to Schedule A Line 9, NIIT, & Form 4952 calculation'),
  '/income/scheduleK1/*/selfEmploymentEarningsBox14ACents': calcEntry('Feeds Schedule SE net earnings by owner & Form 7206 SEHI ceiling'),
  '/income/scheduleK1/*/amtAdjustmentCents': calcEntry('Fans out K-1 AMT adjustments/preferences into Form 6251'),
  '/income/scheduleK1/*/privateActivityBondInterestCents': calcEntry('Fans out K-1 private activity bond interest into Form 6251 Line 2g'),
  '/income/scheduleK1/*/foreignTaxesPaidCents': calcEntry('Synthesizes Form 1116 foreign tax basket entries & prevents § 904(j) bypass'),
  '/income/scheduleK1/*/foreignGrossIncomeCents': calcEntry('Feeds synthesized Form 1116 foreign-source gross income'),
  '/income/scheduleK1/*/foreignTaxBasket': calcEntry('Partitions K-1 foreign taxes into Form 1116 PASSIVE, GENERAL, or FOREIGN_BRANCH basket'),
  '/income/scheduleK1/*/foreignCountryCd': metaEntry('ISO-2 country code for K-1 foreign tax reporting metadata'),
  '/income/scheduleK1/*/qbiQualifiedIncomeCents': calcEntry('Overrides Statement A QBI qualified income for Form 8995/8995-A'),
  '/income/scheduleK1/*/qbiW2WagesCents': calcEntry('Feeds Statement A W-2 wage limit for Form 8995-A'),
  '/income/scheduleK1/*/qbiUbiaQualifiedPropertyCents': calcEntry('Feeds Statement A UBIA qualified property limit for Form 8995-A'),
  '/income/scheduleK1/*/qbiSec199AReitDividendsCents': calcEntry('Feeds separate Form 8995/8995-A qualified REIT dividend & PTP pool'),
  '/income/scheduleK1/*/qbiPtpIncomeCents': calcEntry('Feeds separate Form 8995/8995-A qualified REIT dividend & PTP pool'),
  '/income/scheduleK1/*/stockOrOutsideBasisBeforeLossCents': calcEntry('Applies Layer 1 Form 7203 stock / § 704(d) outside basis loss limitation'),
  '/income/scheduleK1/*/shareholderDebtBasisBeforeLossCents': calcEntry('Applies Form 7203 Part II S-Corp shareholder debt basis loss limitation after stock basis'),
  '/income/scheduleK1/*/priorYearBasisSuspendedLossCents': calcEntry('Carries in prior-year basis-suspended losses to Layer 1 Form 7203 / § 704(d)'),
  '/income/scheduleK1/*/atRiskAmountBeforeLossCents': calcEntry('Applies Layer 2 IRC § 465 at-risk loss limitation after basis limitation'),
  '/income/scheduleK1/*/priorYearAtRiskSuspendedLossCents': calcEntry('Carries in prior-year § 465 at-risk suspended losses to Layer 2'),
  '/income/scheduleK1/*/priorYearPassiveSuspendedLossCents': calcEntry('Carries in prior-year passive/PTP suspended losses to Layer 3 Form 8582 / § 469(k)'),
  '/income/scheduleK1/*/hasSec754ElectionInd': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM for exotic § 754 basis election K-1'),
  '/income/scheduleK1/*/hasComplexForm6198AtRiskInd': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM for complex Form 6198 at-risk K-1'),
  '/income/scheduleK1/*/hasScheduleK3GiltiOrSubpartFInd': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM for Schedule K-3 GILTI/Subpart F K-1'),
  '/income/scheduleK1/*/hasForm8865ForeignPartnershipInd': lintEntry('Triggers ERR_INTL_ENTITY_OR_GIFT for Form 8865 foreign partnership K-1'),
  '/income/scheduleK1/*/hasUnsupportedK1OtherCodesInd': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM for unsupported K-1 Box 13/15/17/20 other codes'),
  '/selfEmployment/priorYearReitPtpQbiLossCarryforwardCents': calcEntry('Reduces separate Form 8995/8995-A qualified REIT/PTP income pool'),
  '/qbiAggregations/*/qbi_agg_ref': metaEntry('Opaque Form 8995-A Schedule B aggregation group anchor'),
  '/qbiAggregations/*/bizRefs/*': calcEntry('Assigns Schedule C businesses to Form 8995-A Schedule B aggregation group'),
  '/qbiAggregations/*/k1Refs/*': calcEntry('Assigns Schedule K-1 entities to Form 8995-A Schedule B aggregation group'),
  '/qbiAggregations/*/samePersonOrGroup50PctOwnershipInd': lintEntry('Validates Treas. Reg. § 1.199A-4(b)(1)(i) 50% common ownership requirement'),
  '/qbiAggregations/*/meetsAtLeastTwoOperationalFactorsInd': lintEntry('Validates Treas. Reg. § 1.199A-4(b)(1)(v) operational integration factors requirement'),
  '/excessBusinessLoss461/otherBusinessIncomeOrLossCents': calcEntry('Feeds additional trade/business net income or loss into Form 461 IRC § 461(l) limit'),
  '/excessBusinessLoss461/businessNetCapitalGainCents': calcEntry('Feeds trade/business net capital gain offsetting losses on Form 461'),

  // Wave 7 — Form 3921 (ISO exercises & dispositions) (20 leaves)
  '/income/isoExercises/*/iso_ref': metaEntry('Opaque Form 3921 ISO exercise record anchor'),
  '/income/isoExercises/*/employer_ref': metaEntry('Opaque employer anchor linking Form 3921 to W-2'),
  '/income/isoExercises/*/payer_ref': metaEntry('Opaque broker/payer anchor for Form 3921 disposition 1099-B'),
  '/income/isoExercises/*/owner': metaEntry('Owner attribution for Form 3921 ISO exercise/disposition'),
  '/income/isoExercises/*/securitySymbolOrDesc': metaEntry('Optional security symbol/description for Form 3921 reporting statements'),
  '/income/isoExercises/*/dateOptionGranted': calcEntry('Determines 2-year ISO qualifying holding period from grant date'),
  '/income/isoExercises/*/dateOptionExercised': calcEntry('Determines 1-year ISO qualifying holding period and exercise tax year'),
  '/income/isoExercises/*/exercisePricePerShareCents': calcEntry('Computes ISO bargain element spread and regular cost basis'),
  '/income/isoExercises/*/exerciseDateFmvPerShareCents': calcEntry('Computes Form 6251 Line 2i ISO AMT preference and disqualifying ordinary income'),
  '/income/isoExercises/*/sharesTransferredMicros': calcEntry('Scales ISO exercise spread, AMT preference, and Form 8949 disposition basis'),
  '/income/isoExercises/*/isDisposedInTaxYearInd': calcEntry('Routes ISO record to same-year disqualifying/qualifying disposition calculation'),
  '/income/isoExercises/*/dateSold': calcEntry('Determines ISO holding period classification and Form 8949 sale date'),
  '/income/isoExercises/*/proceedsCents': calcEntry('Feeds Form 8949 proceeds and disqualifying ordinary-income ceiling'),
  '/income/isoExercises/*/receivedForm1099BInd': calcEntry('Selects Form 8949 box reporting when Form 1099-B is issued'),
  '/income/isoExercises/*/basisReportedToIrsInd': calcEntry('Selects Form 8949 Box A/D vs B/E reporting basis indicator'),
  '/income/isoExercises/*/reported1099BCostBasisCents': calcEntry('Computes Form 8949 Box 1e vs adjusted basis adjustment column (g)'),
  '/income/isoExercises/*/washSaleDisallowedCents': calcEntry('Applies IRC § 1091 wash-sale disallowance on synthesized ISO Form 8949 lot'),
  '/income/isoExercises/*/ordinaryIncomeIncludedInW2Box1Ind': calcEntry('Prevents double-counting disqualifying ISO spread between W-2 Box 1 and Schedule 1 Line 8k'),
  '/income/isoExercises/*/w2Box1ReportedOrdinaryIncomeCents': lintEntry('Reconciles reported W-2 Box 1 disqualifying ISO ordinary income against computed spread'),
  '/income/isoExercises/*/exercisedInPriorYearAmtBasisAlreadyRecognizedInd': calcEntry('Applies negative Form 6251 Line 2k AMT basis reversal on prior-year exercised ISO sale'),

  // Wave 7 — Form 8801 (Credit for Prior Year Minimum Tax) (9 leaves)
  '/form8801/priorYearMinimumTaxCreditCarryforwardCents': calcEntry('Feeds Form 8801 Line 19 prior-year minimum tax credit carryforward'),
  '/form8801/priorYearAmtPaidCents': calcEntry('Feeds Form 8801 Part I/II prior-year AMT paid'),
  '/form8801/priorYearExclusionItemsAmtCents': calcEntry('Directly sets Form 8801 prior-year exclusion-item AMT'),
  '/form8801/priorYearTaxableIncomeBeforeExemptionCents': calcEntry('Feeds Form 8801 Part I prior-year AMTI recomputation on exclusion items'),
  '/form8801/priorYearExclusionAdjustmentsCents': calcEntry('Feeds Form 8801 Part I prior-year exclusion adjustments'),
  '/form8801/priorYearRegularTaxAfterFtcCents': calcEntry('Feeds Form 8801 Part I regular tax ceiling for exclusion-item AMT'),
  '/form8801/priorYearAmtFtcOnExclusionItemsCents': calcEntry('Reduces Form 8801 Part I tentative minimum tax on exclusion items'),
  '/form8801/priorYearFilingStatus': calcEntry('Selects prior-year filing-status AMT brackets and exemption on Form 8801 Part I'),
  '/form8801/priorYearTaxYear': calcEntry('Selects TY 2024 or TY 2025 statutory rules for Form 8801 Part I recomputation'),

  // Wave 7 — Form 4952 (Investment Interest Expense Deduction) (5 leaves)
  '/investmentInterest4952/priorYearDisallowedInvestmentInterestCents': calcEntry('Feeds Form 4952 Line 2 prior-year disallowed investment interest carryforward'),
  '/investmentInterest4952/electQualifiedDividendsAndLtcgCents': calcEntry('Feeds Form 4952 Line 4g election reducing QDCG/LTCG on Schedule D Tax Worksheet'),
  '/investmentInterest4952/otherInvestmentIncomeCents': calcEntry('Feeds Form 4952 Line 4a other gross investment income'),
  '/investmentInterest4952/investmentExpensesLine5Cents': calcEntry('Reduces Form 4952 Line 6 net investment income by Line 5 expenses'),
  '/investmentInterest4952/amtInvestmentInterestCarryforwardInCents': calcEntry('Feeds AMT Form 4952 Line 2 carryforward for Form 6251 Line 2c'),

  // Wave 7 — Form 8283 (Noncash Charitable Contributions > $500) (16 leaves)
  '/noncashCharity8283/*/gift_8283_ref': metaEntry('Opaque Form 8283 noncash gift anchor'),
  '/noncashCharity8283/*/donee_ref': metaEntry('Opaque donee organization anchor for Form 8283'),
  '/noncashCharity8283/*/propertyCategory': calcEntry('Determines Form 8283 Section A vs B routing and IRC § 170(e) valuation rules'),
  '/noncashCharity8283/*/doneeType': calcEntry('Assigns Form 8283 gift to 50%/30%/20% AGI limit bucket'),
  '/noncashCharity8283/*/holdingPeriod': calcEntry('Applies ordinary-income basis cap vs FMV deduction under IRC § 170(e)(1)'),
  '/noncashCharity8283/*/dateContributed': metaEntry('Contribution date metadata for Form 8283 statement reporting'),
  '/noncashCharity8283/*/dateAcquired': metaEntry('Acquisition date metadata for Form 8283 statement reporting'),
  '/noncashCharity8283/*/howAcquired': metaEntry('Acquisition method metadata for Form 8283 statement reporting'),
  '/noncashCharity8283/*/donorCostOrAdjustedBasisCents': calcEntry('Caps deduction on short-term/ordinary-income or basis-step-down Form 8283 gifts'),
  '/noncashCharity8283/*/fairMarketValueCents': calcEntry('Determines Form 8283 valuation, Section B threshold, and deduction amount'),
  '/noncashCharity8283/*/bargainSaleAmountReceivedCents': calcEntry('Reduces deductible Form 8283 contribution for bargain-sale consideration'),
  '/noncashCharity8283/*/elects50PctBasisStepDownInd': calcEntry('Elects IRC § 170(b)(1)(C)(iii) basis reduction to move 30% gift into 50% bucket'),
  '/noncashCharity8283/*/hasQualifiedAppraisalInd': lintEntry('Validates Form 8283 Section B qualified appraisal requirement (> $5,000 non-public property)'),
  '/noncashCharity8283/*/hasDoneeAcknowledgmentInd': lintEntry('Validates Form 8283 Section B Part V donee acknowledgment requirement'),
  '/noncashCharity8283/*/hasForm1098CInd': lintEntry('Validates Form 1098-C contemporaneous acknowledgment for qualified vehicle donations'),
  '/noncashCharity8283/*/isGoodUsedConditionOrBetterInd': calcEntry('Enforces IRC § 170(f)(16) good-used-condition requirement on clothing/household items'),

  // Wave 7 — Form 4547 (Trump Accounts, P.L. 119-21 § 70204) (13 leaves)
  '/trumpAccounts4547/*/trump_account_ref': metaEntry('Opaque Form 4547 Trump Account record anchor'),
  '/trumpAccounts4547/*/dep_ref': metaEntry('Opaque dependent anchor linking Form 4547 to household dependent'),
  '/trumpAccounts4547/*/owner': metaEntry('Owner attribution for Form 4547 election metadata'),
  '/trumpAccounts4547/*/beneficiaryUnder18AtYearEndInd': calcEntry('Evaluates Form 4547 age-under-18 eligibility'),
  '/trumpAccounts4547/*/hasValidWorkSsnInd': calcEntry('Evaluates valid work-eligible SSN requirement for Form 4547 § 6434 pilot contribution'),
  '/trumpAccounts4547/*/bornInPilotWindow2025To2028Ind': calcEntry('Evaluates 2025–2028 birth window for $1,000 § 6434 pilot contribution'),
  '/trumpAccounts4547/*/isUsCitizenInd': calcEntry('Evaluates U.S. citizenship requirement for Form 4547 § 6434 pilot contribution'),
  '/trumpAccounts4547/*/electsInitialAccountEstablishmentInd': calcEntry('Records informational Form 4547 Part I initial account establishment election'),
  '/trumpAccounts4547/*/electsSection6434PilotContributionInd': calcEntry('Computes informational $1,000 § 6434 pilot deposit eligibility'),
  '/trumpAccounts4547/*/priorSection6434ElectionMadeInd': calcEntry('Prevents duplicate § 6434 $1,000 pilot contribution election'),
  '/trumpAccounts4547/*/annualPrivateContributionCents': calcEntry('Checks private contributions against $5,000 TY 2026 annual Form 4547 limit'),
  '/trumpAccounts4547/*/employerSection128ContributionCents': calcEntry('Checks employer § 128 contributions against $2,500 cap and shared $5,000 limit'),
  '/trumpAccounts4547/*/qualifiedGeneralContributionCents': calcEntry('Tracks non-counted qualified general contributions for Form 4547 informational totals'),

  // Provenance sidecar
  '/provenance/*/source_doc_id': metaEntry('Sidecar extraction provenance document ID'),
  '/provenance/*/box_ref': metaEntry('Sidecar extraction source form box label'),
  '/provenance/*/confidence': metaEntry('Sidecar extraction confidence score'),
  '/provenance/*/extractor_id': metaEntry('Sidecar extractor pipeline identifier'),
  '/provenance/*/page': metaEntry('Sidecar PDF page index'),
  '/provenance/*/bbox': metaEntry('Sidecar bounding box tuple [x, y, w, h]'),
  '/provenance/*/snippet_hash': metaEntry('Sidecar SHA-256 snippet commitment'),
  '/provenance/*/verification_status': metaEntry('Mutable reviewer workflow status excluded from draft_hash'),
};

/** Alias emphasizing that the registry covers all active Tier 0 + Tier 1 schema leaves. */
export const TAXIR_FIELD_CLASSIFICATION = TAXIR_TIER0_FIELD_CLASSIFICATION;

/**
 * Layer 5 Gate (a): verifies 100% of leaf paths in `buildTaxIRInputJsonSchema()`
 * are classified in `classificationMap` with zero missing or stale entries.
 */
export function verifySchemaFieldClassification(
  schema: Record<string, unknown> = buildTaxIRInputJsonSchema(),
  classificationMap: Readonly<
    Record<string, SchemaFieldClassificationEntry>
  > = TAXIR_TIER0_FIELD_CLASSIFICATION
): SchemaFieldClassificationReport {
  const leafPaths = extractJsonSchemaLeafPaths(schema);
  const leafSet = new Set(leafPaths);
  const registryKeys = Object.keys(classificationMap);
  const registrySet = new Set(registryKeys);

  const missingLeaves = leafPaths.filter((leaf) => !registrySet.has(leaf));
  const extraRegistryEntries = registryKeys.filter((key) => !leafSet.has(key));

  return {
    totalSchemaLeaves: leafPaths.length,
    classifiedCount: registryKeys.length,
    missingLeaves,
    extraRegistryEntries,
    passed: missingLeaves.length === 0 && extraRegistryEntries.length === 0,
  };
}

/**
 * Layer 5 Gate (b): verifies all 8 `HARD_STOP_LINT_CODES` are deterministically reachable
 * via Stratum 6 through `@taxir/lint` (and optionally `@taxir/intake`'s `assessIntake`
 * and `getMissingInputs`).
 */
export function verifyHardStopReachability(deps: {
  readonly lintReturn: LintReturnFn;
  readonly assessIntake?: AssessIntakeFn;
  readonly getMissingInputs?: GetMissingInputsFn;
  readonly mapToIntakeSignals?: (testCase: Stratum6GuardrailCase) => IntakeSignalsInput;
}): HardStopReachabilityReport {
  const coveredSet = new Set<HardStopLintCode>();
  const failures: string[] = [];

  for (const testCase of ALL_STRATUM_6_CASES) {
    const lintReport = deps.lintReturn(testCase.input);
    if (!lintReport.hardBlocked) {
      failures.push(`${testCase.id}: lintReturn returned hardBlocked=false`);
    }
    if (!lintReport.blockedCodes.includes(testCase.expectedHardStopCode)) {
      failures.push(
        `${testCase.id}: lintReturn blockedCodes [${lintReport.blockedCodes.join(', ')}] missing expected ${testCase.expectedHardStopCode}`
      );
    } else {
      coveredSet.add(testCase.expectedHardStopCode);
    }

    if (deps.assessIntake !== undefined) {
      const signals = deps.mapToIntakeSignals
        ? deps.mapToIntakeSignals(testCase)
        : testCase.intakeSignals;
      const assessment = deps.assessIntake(signals, testCase.taxYear);
      if (assessment.supported) {
        failures.push(`${testCase.id}: assessIntake returned supported=true`);
      }
      const blockedCodesFromIntake = assessment.blockedForms
        .flatMap((entry) => [entry.lintCode, entry.code])
        .filter((v): v is string => typeof v === 'string');
      const blockedFormIdsFromIntake = assessment.blockedForms
        .map((entry) => entry.formId)
        .filter((v): v is NonNullable<typeof v> => v !== undefined);

      const codeMatched = blockedCodesFromIntake.includes(testCase.expectedHardStopCode);
      const formMatched = testCase.expectedBlockedFormIds.some((fid) =>
        blockedFormIdsFromIntake.includes(fid)
      );
      if (!codeMatched && !formMatched) {
        failures.push(
          `${testCase.id}: assessIntake did not surface ${testCase.expectedHardStopCode} or forms [${testCase.expectedBlockedFormIds.join(', ')}]`
        );
      }
    }

    if (deps.getMissingInputs !== undefined) {
      const plan = deps.getMissingInputs(
        testCase.input as unknown as Record<string, unknown>,
        testCase.intakeSignals
      );
      if (!plan.activeBlockedCodes.includes(testCase.expectedHardStopCode)) {
        failures.push(
          `${testCase.id}: getMissingInputs activeBlockedCodes [${plan.activeBlockedCodes.join(', ')}] missing ${testCase.expectedHardStopCode}`
        );
      }
    }
  }

  const coveredHardStopCodes = HARD_STOP_LINT_CODES.filter((code) => coveredSet.has(code));
  const missingHardStopCodes = HARD_STOP_LINT_CODES.filter((code) => !coveredSet.has(code));
  for (const missing of missingHardStopCodes) {
    failures.push(`Unreachable HARD_STOP_LINT_CODE: ${missing}`);
  }

  return {
    coveredHardStopCodes,
    missingHardStopCodes,
    failures,
    passed: failures.length === 0 && missingHardStopCodes.length === 0,
  };
}

/**
 * Deletes the scalar or object property targeted by an RFC 6901 JSON Pointer on a
 * deep-cloned copy of `payload`.
 */
export function deleteAtJsonPointer<T>(payload: T, pointer: string): Record<string, unknown> {
  const clone = structuredClone(payload) as Record<string, unknown>;
  const tokens = pointer
    .slice(1)
    .split('/')
    .map((t) => t.replace(/~1/g, '/').replace(/~0/g, '~'));

  let current: unknown = clone;
  for (let i = 0; i < tokens.length - 1; i++) {
    const token = tokens[i]!;
    if (Array.isArray(current)) {
      current = current[Number(token)];
    } else if (typeof current === 'object' && current !== null) {
      current = (current as Record<string, unknown>)[token];
    } else {
      return clone;
    }
  }

  const lastToken = tokens[tokens.length - 1]!;
  if (typeof current === 'object' && current !== null && !Array.isArray(current)) {
    delete (current as Record<string, unknown>)[lastToken];
  }
  return clone;
}

function getRequiredPointersForCase(testCase: Stratum1GoldenCase): string[] {
  const pointers = ['/header/filingStatus', '/header/taxpayerAgeBand'];
  if (testCase.input.header.filingStatus === 'MFJ') {
    pointers.push('/header/spouseAgeBand');
  }
  if (testCase.input.income.w2.length > 0) {
    pointers.push('/income/w2/0/box1WagesCents');
  }
  if (testCase.input.income.interest1099.length > 0) {
    pointers.push('/income/interest1099/0/box1InterestIncomeCents');
  }
  if (testCase.input.income.dividends1099.length > 0) {
    pointers.push('/income/dividends1099/0/box1aOrdinaryDividendsCents');
  }
  return pointers;
}

/**
 * Layer 5 Gate (c) (`docs/intake-spec.md` §6): verifies every clean Stratum 1 golden return
 * resolves `{ isCompleteForCalculation: true, activeBlockedCodes: [] }` via `getMissingInputs`,
 * and removing any required leaf deterministically surfaces its exact RFC 6901 pointer.
 */
export function verifyStratum1IntakeCompleteness(deps: {
  readonly getMissingInputs: GetMissingInputsFn;
  readonly cases?: readonly Stratum1GoldenCase[];
}): IntakeCompletenessReport {
  const targetCases = (deps.cases ?? ALL_STRATUM_1_CASES).filter(
    (c) =>
      c.expected.expectedLint.expectedErrorCodes.length === 0 &&
      !c.expected.expectedLint.allowTier2NiitScopeGateInTier0
  );

  const checkedCaseIds: string[] = [];
  const failures: string[] = [];

  for (const testCase of targetCases) {
    checkedCaseIds.push(testCase.id);
    const fullPlan = deps.getMissingInputs(
      testCase.input as unknown as Record<string, unknown>
    );

    if (!fullPlan.isCompleteForCalculation) {
      failures.push(
        `${testCase.id}: complete Stratum 1 return resolved isCompleteForCalculation=false`
      );
    }
    if (fullPlan.activeBlockedCodes.length > 0) {
      failures.push(
        `${testCase.id}: complete Stratum 1 return had activeBlockedCodes [${fullPlan.activeBlockedCodes.join(', ')}]`
      );
    }

    for (const pointer of getRequiredPointersForCase(testCase)) {
      const partial = deleteAtJsonPointer(testCase.input, pointer);
      const partialPlan = deps.getMissingInputs(partial);
      if (partialPlan.isCompleteForCalculation) {
        failures.push(
          `${testCase.id}: removing required pointer "${pointer}" still returned isCompleteForCalculation=true`
        );
      }
      const surfaced = partialPlan.missingInputs.find((item) => item.pointer === pointer);
      if (surfaced === undefined) {
        failures.push(
          `${testCase.id}: removing "${pointer}" did not surface that exact RFC 6901 pointer in missingInputs`
        );
      } else if (!surfaced.required) {
        failures.push(
          `${testCase.id}: pointer "${pointer}" surfaced with required=false`
        );
      }
    }
  }

  return {
    checkedCaseIds,
    failures,
    passed: failures.length === 0,
  };
}

/** Ensures `STRATUM_6_GUARDRAIL_RETURNS` primary cases map 1:1 to `HARD_STOP_LINT_CODES`. */
export function verifyStratum6CatalogCoverage(): {
  readonly passed: boolean;
  readonly missingCodes: readonly HardStopLintCode[];
} {
  const present = new Set(STRATUM_6_GUARDRAIL_RETURNS.map((c) => c.expectedHardStopCode));
  const missingCodes = HARD_STOP_LINT_CODES.filter((code) => !present.has(code));
  return {
    passed: missingCodes.length === 0,
    missingCodes,
  };
}
