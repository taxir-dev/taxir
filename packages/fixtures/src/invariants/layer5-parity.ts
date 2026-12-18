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
  '/header/residencyStatus': lintEntry('Triggers ERR_1040NR_OR_DUAL_STATUS for NRA / DUAL_STATUS'),
  '/header/residesAbroadInd': lintEntry('Flags foreign residence scope checks (Form 2555 / Form 8938)'),

  // Income -> W-2
  '/income/w2/*/w2_ref': metaEntry('Opaque canonicalization and RFC 6901 provenance anchor'),
  '/income/w2/*/employer_ref': calcEntry('Groups W-2 slips by employer for Schedule 3 Line 11 Excess SS'),
  '/income/w2/*/owner': calcEntry('Applies OASDI cap separately to TAXPAYER and SPOUSE on MFJ'),
  '/income/w2/*/box1WagesCents': calcEntry('Aggregated and rounded HALF_UP onto Form 1040 Line 1a'),
  '/income/w2/*/box2FedTaxWithheldCents': calcEntry('Aggregated and rounded HALF_UP onto Form 1040 Line 25a'),
  '/income/w2/*/box3SsWagesCents': calcEntry('Tracked in ExcessSsDiagnostic and W-2 consistency lint'),
  '/income/w2/*/box4SsTaxWithheldCents': calcEntry('Aggregated per owner/employer for Schedule 3 Line 11 Excess SS'),
  '/income/w2/*/box5MedicareWagesCents': lintEntry('Evaluates W-2 consistency & Form 8959 Additional Medicare Tax gate'),
  '/income/w2/*/box6MedicareTaxWithheldCents': lintEntry('Evaluates W-2 Box 5/6 consistency check'),
  '/income/w2/*/box7SsTipsCents': lintEntry('Evaluates W-2 tip consistency and OBBBA tips scope gate'),
  '/income/w2/*/box8AllocatedTipsCents': lintEntry('Evaluates uncollected/allocated tips scope gate'),
  '/income/w2/*/box10DependentCareBenefitsCents': lintEntry('Evaluates Form 2441 dependent care benefits scope gate'),
  '/income/w2/*/box11NonqualifiedPlansCents': metaEntry('Informational W-2 Box 11 nonqualified plan record'),
  '/income/w2/*/statutoryEmployeeInd': lintEntry('Flags Schedule C statutory employee scope gate'),
  '/income/w2/*/retirementPlanInd': metaEntry('IRA deductibility / retirement plan participant indicator'),
  '/income/w2/*/thirdPartySickPayInd': metaEntry('W-2 Box 13 third-party sick pay indicator'),
  '/income/w2/*/box12/*/code': lintEntry('Detects TP/TT (OBBBA Sch 1-A) and W (HSA Form 8889) hard-stops'),
  '/income/w2/*/box12/*/amountCents': lintEntry('Evaluates non-zero Box 12 code trigger amounts'),
  '/income/w2/*/box14/*/code': lintEntry('Detects TTOC (OBBBA qualified tips occupation) hard-stop'),
  '/income/w2/*/box14/*/amountCents': lintEntry('Evaluates Box 14 code trigger amounts'),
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
  '/income/interest1099/*/box9SpecifiedPrivateActivityBondInterestCents': lintEntry('Flags Form 6251 AMT preference scope gate'),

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
  '/scopeTriggers/hasForm1095A': lintEntry('Triggers ERR_ACA_8962_UNSUPPORTED'),
  '/scopeTriggers/receivedMarketplaceAptc': lintEntry('Triggers ERR_ACA_8962_UNSUPPORTED'),
  '/scopeTriggers/claimsPremiumTaxCredit': lintEntry('Triggers ERR_ACA_8962_UNSUPPORTED'),
  '/scopeTriggers/claimsSelfEmployedTipsDeduction': lintEntry('Triggers ERR_OBBBA_SCH1A_UNSUPPORTED'),
  '/scopeTriggers/claimsOvertimeDeduction': lintEntry('Triggers ERR_OBBBA_SCH1A_UNSUPPORTED'),
  '/scopeTriggers/claimsVehicleLoanInterestDeduction': lintEntry('Triggers ERR_OBBBA_SCH1A_UNSUPPORTED'),
  '/scopeTriggers/hasScheduleK1': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Schedule K-1)'),
  '/scopeTriggers/hasForm3921IsoExercise': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Form 3921)'),
  '/scopeTriggers/hasForm8801PriorYearAmtCredit': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Form 8801)'),
  '/scopeTriggers/hasForm4562Depreciation': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Form 4562)'),
  '/scopeTriggers/hasForm8829HomeOffice': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Form 8829)'),
  '/scopeTriggers/hasForm5329AdditionalTax': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Form 5329)'),
  '/scopeTriggers/hasForm8833TreatyPosition': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Form 8833)'),
  '/scopeTriggers/hasForm8863EducationCredits': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Form 8863)'),
  '/scopeTriggers/hasForm2441ChildCareCredit': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Form 2441)'),
  '/scopeTriggers/hasScheduleFOrH': lintEntry('Triggers ERR_UNSUPPORTED_COMPLEX_FORM (Schedule F / H)'),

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
