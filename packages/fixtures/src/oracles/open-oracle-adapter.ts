import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  addCents,
  getRuleset,
  roundCentsToDollars,
  roundRationalHalfUp,
  wholeDollars,
  wholeDollarsFromBigInt,
  type AgeBand,
  type Cents,
  type ComputedFederalReturn,
  type Dependent,
  type FilingStatus,
  type OwnerRole,
  type ScheduleC,
  type TaxIRReturnInput,
  type TaxYear,
  type WholeDollars,
} from '@taxir/core';
import {
  computeContinuousBracketTaxDollars,
  computeQdcgtwTaxDollars,
  qdcgtwMidpointDelta,
  reconcileOracleDelta,
  taxTableMidpointDelta,
  type OracleReconciliationLineId,
  type OracleReconciliationResult,
  type RegisteredUpstreamProvisionGap,
} from './explainable-deltas.js';

/**
 * Default absolute path to the single-process Python batch runner (`scripts/oracle-runner.py`).
 * Resolves identically from both TypeScript source (`packages/fixtures/src/oracles/`) and
 * compiled ESM output (`packages/fixtures/dist/oracles/`).
 */
export const DEFAULT_ORACLE_RUNNER_SCRIPT = fileURLToPath(
  new URL('../../../../scripts/oracle-runner.py', import.meta.url)
);

/** Supported Layer 1 open differential oracle identifiers. */
export type OpenOracleEngineId =
  | 'policyengine-us'
  | 'policyengine-taxsim'
  | 'reference-continuous';

/** Availability check result for an open oracle driver. */
export interface OracleAvailability {
  readonly available: boolean;
  readonly engineId: OpenOracleEngineId;
  readonly version?: string;
  readonly pythonVersion?: string;
  readonly taxsimBinaryBuild?: string;
  readonly reason?: string;
}

/** Normalized whole-dollar tax calculation output emitted by an open oracle driver. */
export interface OracleEvaluationOutput {
  readonly engineId: OpenOracleEngineId;
  readonly taxYear: TaxYear;
  readonly agiDollars: WholeDollars;
  readonly standardDeductionDollars: WholeDollars;
  readonly taxableIncomeDollars: WholeDollars;
  readonly regularTaxDollars: WholeDollars;
  readonly totalTaxDollars: WholeDollars;
  readonly qbiDeductionDollars?: WholeDollars;
  readonly amtDollars?: WholeDollars;
  readonly childTaxCreditDollars?: WholeDollars;
  readonly refundableActcDollars?: WholeDollars;
  readonly selfEmploymentTaxDollars?: WholeDollars;
  readonly additionalMedicareTaxDollars?: WholeDollars;
  readonly niitDollars?: WholeDollars;
  readonly taxableSocialSecurityDollars?: WholeDollars;
  readonly schedule1ADeductionDollars?: WholeDollars;
  readonly eitcDollars?: WholeDollars;
  readonly cdccDollars?: WholeDollars;
  readonly saversCreditDollars?: WholeDollars;
  readonly educationCreditsNonrefDollars?: WholeDollars;
  readonly aotcRefundableDollars?: WholeDollars;
  readonly acaPtcDollars?: WholeDollars;
  readonly rawMetadata?: Readonly<Record<string, number | string | boolean>>;
}

/** Optional opt-in flags for `buildPolicyEngineSituation` (disabled by default to preserve Tier 0-3 baselines). */
export interface PolicyEngineSituationOptions {
  /** When true, omits `eitc_eligible: false` and enables `takes_up_eitc` & child/separated flags for EITC tests. */
  readonly enableEitc?: boolean;
  /** When true, enables Marketplace enrollment and SLCSP benchmark inputs for Form 8962 ACA PTC tests. */
  readonly enableAcaPtc?: boolean;
}

/** Pluggable differential oracle driver contract. */
export interface OpenOracleDriver {
  readonly engineId: OpenOracleEngineId;
  readonly supportedTaxYears: readonly TaxYear[];
  checkAvailability(): Promise<OracleAvailability>;
  evaluateReturn(input: TaxIRReturnInput): Promise<OracleEvaluationOutput>;
  evaluateBatch?(inputs: readonly TaxIRReturnInput[]): Promise<readonly OracleEvaluationOutput[]>;
}

/** Options for Python-backed local oracle runners (`policyengine-us` / `policyengine-taxsim`). */
export interface PythonOracleOptions {
  readonly pythonBin?: string;
  readonly timeoutMs?: number;
  readonly runnerScriptPath?: string;
  readonly taxsimBackend?: 'taxsim' | 'policyengine';
  readonly situationOptions?: PolicyEngineSituationOptions;
}

/** Thrown when an unavailable Python oracle is invoked directly without pre-checking availability. */
export class OracleUnavailableError extends Error {
  readonly engineId: OpenOracleEngineId;

  constructor(engineId: OpenOracleEngineId, message: string) {
    super(`Oracle "${engineId}" is unavailable: ${message}`);
    this.name = 'OracleUnavailableError';
    this.engineId = engineId;
  }
}

/** Result of comparing `@taxir/calc` against an open oracle via the Explainable Delta Registry. */
export interface DifferentialComparisonResult {
  readonly engineId: OpenOracleEngineId;
  readonly skipped: boolean;
  readonly skipReason?: string;
  readonly oracleOutput?: OracleEvaluationOutput;
  readonly reconciliations: readonly OracleReconciliationResult[];
  readonly allReconciled: boolean;
}

/** Input case for `runDifferentialOracleBatchComparison`. */
export interface DifferentialBatchCaseInput {
  readonly id: string;
  readonly input: TaxIRReturnInput;
  readonly computed: ComputedFederalReturn;
  readonly registeredGaps?: Readonly<
    Partial<Record<OracleReconciliationLineId, RegisteredUpstreamProvisionGap>>
  >;
}

/** Per-case result emitted by `runDifferentialOracleBatchComparison`. */
export interface DifferentialBatchCaseResult extends DifferentialComparisonResult {
  readonly id: string;
}

/** Aggregate batch differential reconciliation result. */
export interface DifferentialBatchComparisonResult {
  readonly engineId: OpenOracleEngineId;
  readonly availability: OracleAvailability;
  readonly skipped: boolean;
  readonly skipReason?: string;
  readonly results: readonly DifferentialBatchCaseResult[];
  readonly allReconciled: boolean;
}

/**
 * Resolves the Python executable for external oracle invocations strictly from:
 * 1. explicit `options.pythonBin` (non-empty),
 * 2. `process.env.TAXIR_ORACLE_PYTHON` (non-empty), or
 * 3. `'python3'` fallback.
 *
 * Intentionally NEVER auto-probes external venv paths when `TAXIR_ORACLE_PYTHON` is unset
 * so default offline workspace tests remain fast and deterministic.
 */
export function resolveOraclePythonBin(
  options: PythonOracleOptions = {},
  env: NodeJS.ProcessEnv = process.env
): string {
  if (options.pythonBin !== undefined && options.pythonBin.trim().length > 0) {
    return options.pythonBin.trim();
  }
  const fromEnv = env.TAXIR_ORACLE_PYTHON?.trim();
  if (fromEnv !== undefined && fromEnv.length > 0) {
    return fromEnv;
  }
  return 'python3';
}

/**
 * Returns `true` when strict external oracle enforcement is enabled via
 * `TAXIR_REQUIRE_ORACLES=1|true|yes` (used in CI & live differential verification
 * so missing Python oracles fail loudly instead of silently skipping).
 */
export function isOracleRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.TAXIR_REQUIRE_ORACLES?.trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes';
}

function sumCentsList(values: readonly Cents[]): Cents {
  if (values.length === 0) {
    return 0 as Cents;
  }
  return addCents(...values);
}

function ageFromBand(band: AgeBand | undefined): number {
  switch (band) {
    case 'under_19':
      return 17;
    case '19_to_23':
      return 21;
    case '24':
      return 24;
    case '25_to_49':
    case '24_to_54':
      return 35;
    case '50_to_54':
      return 52;
    case '55_to_64':
      return 60;
    case '65_or_older':
      return 70;
    default:
      return 35;
  }
}

function ageFromDependent(dep: Dependent): number {
  switch (dep.ageTierTaxYearEnd) {
    case 'under_17':
      return 10;
    case '17_to_18':
      return 17;
    case 'student_19_to_23':
      return 20;
    case 'other':
    default:
      return dep.relationshipCd === 'PARENT' ? 70 : 30;
  }
}

function computeScheduleCNetProfitDollars(biz: ScheduleC): WholeDollars {
  const grossCents =
    biz.grossReceiptsCents -
    biz.returnsAndAllowancesCents -
    biz.costOfGoodsSoldCents +
    biz.otherIncomeCents;
  const expensesCents =
    biz.advertisingExpensesCents +
    biz.carAndTruckExpensesCents +
    biz.contractLaborExpensesCents +
    biz.insuranceExpensesCents +
    biz.interestExpensesCents +
    biz.legalAndProfessionalExpensesCents +
    biz.officeExpensesCents +
    biz.rentOrLeaseExpensesCents +
    biz.repairsAndMaintenanceCents +
    biz.suppliesExpensesCents +
    biz.taxesAndLicensesExpensesCents +
    biz.travelAndMealsDeductibleCents +
    biz.utilitiesExpensesCents +
    biz.wagesPaidExpenseCents +
    biz.otherExpensesCents;
  const homeOfficeCents = biz.simplifiedHomeOfficeSqFt * 500; // $5/sq ft (max 300 sq ft)
  const netCents = (grossCents - expensesCents - homeOfficeCents) as Cents;
  return roundCentsToDollars(netCents);
}

function computeAllowableHsaDeductionDollars(input: TaxIRReturnInput): WholeDollars {
  const hsaAccounts = input.adjustments?.hsa ?? [];
  if (hsaAccounts.length === 0) {
    return wholeDollars(0);
  }
  const ruleset = getRuleset(input.taxYear);
  const hsaRules = ruleset.hsa;
  let totalDeductible = 0;

  for (const acct of hsaAccounts) {
    if (acct.monthsEligible <= 0) continue;
    const baseAnnual =
      acct.coverageType === 'FAMILY'
        ? hsaRules.familyLimitDollars.value
        : hsaRules.selfLimitDollars.value;
    const ownerAgeBand =
      acct.owner === 'SPOUSE' ? input.header.spouseAgeBand : input.header.taxpayerAgeBand;
    const isAge55Plus = ownerAgeBand === '55_to_64' || ownerAgeBand === '65_or_older';
    const catchUp = isAge55Plus ? hsaRules.catchUpAge55Dollars.value : 0;
    const proratedLimit = Number(
      roundRationalHalfUp(BigInt(baseAnnual + catchUp) * BigInt(acct.monthsEligible), 12n)
    );

    const w2Box12WCents = sumCentsList(
      input.income.w2
        .filter((w) => w.owner === acct.owner)
        .flatMap((w) => w.box12.filter((b) => b.code === 'W').map((b) => b.amountCents))
    );
    const employerDollars = roundCentsToDollars(
      acct.employerContributionsOverrideCents ?? w2Box12WCents
    );
    const directDollars = roundCentsToDollars(acct.directContributionsCents);
    const remainingRoom = Math.max(0, proratedLimit - employerDollars);
    totalDeductible += Math.min(directDollars, remainingRoom);
  }

  return wholeDollars(totalDeductible);
}

interface AggregatedOwnerIncome {
  wages: number;
  taxableInterest: number;
  taxExemptInterest: number;
  earlyWithdrawalPenalty: number;
  qualDividends: number;
  nonQualDividends: number;
  capGainDist: number;
  stCapGains: number;
  ltCapGains: number;
  priorLtLossCarryover: number;
  nonSstbSeIncome: number;
  nonSstbQbiW2Wages: number;
  nonSstbQbiUbia: number;
  sstbSeIncome: number;
  sstbQbiW2Wages: number;
  sstbQbiUbia: number;
  taxableIra: number;
  taxablePension: number;
  netRentalIncome: number;
  rentalRealEstatePro: boolean;
}

function emptyOwnerIncome(): AggregatedOwnerIncome {
  return {
    wages: 0,
    taxableInterest: 0,
    taxExemptInterest: 0,
    earlyWithdrawalPenalty: 0,
    qualDividends: 0,
    nonQualDividends: 0,
    capGainDist: 0,
    stCapGains: 0,
    ltCapGains: 0,
    priorLtLossCarryover: 0,
    nonSstbSeIncome: 0,
    nonSstbQbiW2Wages: 0,
    nonSstbQbiUbia: 0,
    sstbSeIncome: 0,
    sstbQbiW2Wages: 0,
    sstbQbiUbia: 0,
    taxableIra: 0,
    taxablePension: 0,
    netRentalIncome: 0,
    rentalRealEstatePro: false,
  };
}

function aggregateIncomeByOwner(input: TaxIRReturnInput): {
  readonly taxpayer: AggregatedOwnerIncome;
  readonly spouse: AggregatedOwnerIncome;
} {
  const hasSpouse = input.header.filingStatus === 'MFJ';
  const tp = emptyOwnerIncome();
  const sp = emptyOwnerIncome();
  const pick = (owner: OwnerRole | undefined): AggregatedOwnerIncome =>
    hasSpouse && owner === 'SPOUSE' ? sp : tp;

  // W-2 wages
  for (const w of input.income.w2) {
    pick(w.owner).wages += roundCentsToDollars(w.box1WagesCents);
  }

  // 1099-INT (Box 1 taxable, Box 2 early withdrawal penalty, Box 8 tax-exempt)
  for (const i of input.income.interest1099) {
    const bucket = pick(i.owner);
    bucket.taxableInterest += roundCentsToDollars(i.box1InterestIncomeCents);
    bucket.taxExemptInterest += roundCentsToDollars(i.box8TaxExemptInterestCents);
    bucket.earlyWithdrawalPenalty += roundCentsToDollars(i.box2EarlyWithdrawalPenaltyCents);
  }

  // 1099-DIV (Box 1a ordinary, Box 1b qualified, Box 2a capital gain dist)
  for (const d of input.income.dividends1099) {
    const bucket = pick(d.owner);
    const ord = roundCentsToDollars(d.box1aOrdinaryDividendsCents);
    const qual = roundCentsToDollars(d.box1bQualifiedDividendsCents);
    bucket.qualDividends += qual;
    bucket.nonQualDividends += Math.max(0, ord - qual);
    bucket.capGainDist += roundCentsToDollars(d.box2aTotalCapitalGainDistributionsCents);
  }

  // Capital assets (Schedule D / Form 8949 lots + carryovers)
  const capAssets = input.income.capitalAssets;
  if (capAssets !== undefined) {
    for (const lot of capAssets.lots) {
      const bucket = pick(lot.owner);
      const gainLoss = roundCentsToDollars(
        (lot.proceedsCents - lot.costBasisCents + lot.adjustmentAmtCents) as Cents
      );
      if (lot.term === 'SHORT_TERM') {
        bucket.stCapGains += gainLoss;
      } else {
        bucket.ltCapGains += gainLoss;
      }
    }
    const stCarry = roundCentsToDollars(capAssets.priorShortTermLossCarryoverCents);
    if (stCarry > 0) {
      tp.stCapGains -= stCarry;
    }
    tp.priorLtLossCarryover = roundCentsToDollars(capAssets.priorLongTermLossCarryoverCents);
  }

  // Schedule C businesses (non-SSTB vs SSTB + QBI W-2 wages & UBIA)
  for (const biz of input.income.scheduleC) {
    const bucket = pick(biz.owner);
    const netProfit = computeScheduleCNetProfitDollars(biz);
    const qbiWages = roundCentsToDollars(biz.w2WagesPaidForQbiCents);
    const qbiUbia = roundCentsToDollars(biz.ubiaQualifiedPropertyCents);
    if (biz.isSstbInd) {
      bucket.sstbSeIncome += netProfit;
      bucket.sstbQbiW2Wages += qbiWages;
      bucket.sstbQbiUbia += qbiUbia;
    } else {
      bucket.nonSstbSeIncome += netProfit;
      bucket.nonSstbQbiW2Wages += qbiWages;
      bucket.nonSstbQbiUbia += qbiUbia;
    }
  }

  // Form 1099-R retirement distributions (skip rollovers & Roth Code Q)
  for (const r of input.income.retirement1099R) {
    if (r.isRolloverInd || r.box7DistributionCodeTxt.toUpperCase() === 'Q') {
      continue;
    }
    const bucket = pick(r.owner);
    const taxable = roundCentsToDollars(r.box2aTaxableAmountCents ?? r.box1GrossDistributionCents);
    if (r.iraSepSimpleInd) {
      bucket.taxableIra += taxable;
    } else {
      bucket.taxablePension += taxable;
    }
  }

  // Schedule E rental properties (positive net rental income)
  for (const prop of input.income.scheduleERentals) {
    const personalThreshold = Math.max(14, Math.floor(prop.fairRentalDays * 0.1));
    if (prop.fairRentalDays < 15 && prop.personalUseDays > personalThreshold) {
      continue; // IRC § 280A(g) Masters Rule exclusion
    }
    const totalExpCents =
      prop.advertisingCents +
      prop.autoAndTravelCents +
      prop.cleaningAndMaintenanceCents +
      prop.commissionsCents +
      prop.insuranceCents +
      prop.legalAndProfessionalCents +
      prop.managementFeesCents +
      prop.mortgageInterestPaidBanksCents +
      prop.otherInterestCents +
      prop.repairsCents +
      prop.suppliesCents +
      prop.taxesCents +
      prop.utilitiesCents +
      prop.priorYearContinuingDepreciationCents +
      prop.otherExpensesCents;
    const netDollars = roundCentsToDollars((prop.rentsReceivedCents - totalExpCents) as Cents);
    const bucket = pick(prop.owner);
    bucket.netRentalIncome += netDollars;
    if (prop.realEstateProfessionalInd) {
      bucket.rentalRealEstatePro = true;
    }
  }

  return { taxpayer: tp, spouse: sp };
}

function computeTier0ReferenceDeductionsDollars(
  input: TaxIRReturnInput,
  agiDollars: WholeDollars
): WholeDollars {
  const ruleset = getRuleset(input.taxYear);
  const { header, deductions } = input;
  const status = header.filingStatus;

  const isMfsSpouseItemizing = status === 'MFS' && header.spouseItemizes;

  let standardDed = 0;
  if (!isMfsSpouseItemizing) {
    const base = ruleset.standardDeduction.baseByStatus[status].value;
    const perCondition = ruleset.standardDeduction.additionalAgedOrBlindByStatus[status].value;

    let conditionCount = 0;
    if (header.taxpayerAgeBand === '65_or_older') conditionCount += 1;
    if (header.isBlind) conditionCount += 1;
    if (status === 'MFJ') {
      if (header.spouseAgeBand === '65_or_older') conditionCount += 1;
      if (header.spouseIsBlind) conditionCount += 1;
    }

    const w2Wages = roundCentsToDollars(sumCentsList(input.income.w2.map((w) => w.box1WagesCents)));

    if (header.canBeClaimedAsDependent) {
      const depMin = ruleset.standardDeduction.dependentMinimumDollars.value;
      const depAddon = ruleset.standardDeduction.dependentEarnedIncomeAddonDollars.value;
      const depBase = Math.min(base, Math.max(depMin, w2Wages + depAddon));
      standardDed = depBase + conditionCount * perCondition;
    } else {
      standardDed = base + conditionCount * perCondition;
    }
  }

  let line12f = 0;
  if (
    ruleset.nonItemizerCharitableCap.enabled.value &&
    deductions.method === 'STANDARD' &&
    deductions.qualifyingPublicCharityCashOnlyAttested &&
    !isMfsSpouseItemizing
  ) {
    const rawCharity = roundCentsToDollars(deductions.nonItemizerCashCharitableContributionsCents);
    const cap = ruleset.nonItemizerCharitableCap.byFilingStatus[status].value;
    line12f = Math.min(rawCharity, cap);
  }

  let seniorDeduction = 0;
  const seniorRules = ruleset.seniorDeduction;
  const seniorThresh = seniorRules.magiThresholdByStatus[status].value;
  if (seniorRules.enabled.value && seniorThresh !== null) {
    const tpValid = deductions.seniorDeduction?.hasValidSsnForSeniorDeduction ?? true;
    const spValid = deductions.seniorDeduction?.spouseHasValidSsnForSeniorDeduction ?? true;
    const tpQual = header.taxpayerAgeBand === '65_or_older' && tpValid;
    const spQual = status === 'MFJ' && header.spouseAgeBand === '65_or_older' && spValid;
    const count = (tpQual ? 1 : 0) + (spQual ? 1 : 0);
    if (count > 0) {
      const gross = count * seniorRules.amountPerQualifyingIndividualDollars.value;
      const excessMagi = Math.max(0, agiDollars - seniorThresh);
      let phaseout = 0;
      if (excessMagi > 0) {
        const rawPhaseoutNum =
          BigInt(excessMagi) *
          BigInt(seniorRules.phaseoutRateBps.value) *
          BigInt(count);
        phaseout = Math.min(
          gross,
          wholeDollarsFromBigInt(roundRationalHalfUp(rawPhaseoutNum, 10_000n))
        );
      }
      seniorDeduction = Math.max(0, gross - phaseout);
    }
  }

  return wholeDollars(standardDed + line12f + seniorDeduction);
}

function computeTier0OnlyStandardDeductionDollars(input: TaxIRReturnInput): WholeDollars {
  const ruleset = getRuleset(input.taxYear);
  const { header } = input;
  const status = header.filingStatus;
  if (status === 'MFS' && header.spouseItemizes) {
    return wholeDollars(0);
  }
  const base = ruleset.standardDeduction.baseByStatus[status].value;
  const perCondition = ruleset.standardDeduction.additionalAgedOrBlindByStatus[status].value;
  let conditionCount = 0;
  if (header.taxpayerAgeBand === '65_or_older') conditionCount += 1;
  if (header.isBlind) conditionCount += 1;
  if (status === 'MFJ') {
    if (header.spouseAgeBand === '65_or_older') conditionCount += 1;
    if (header.spouseIsBlind) conditionCount += 1;
  }
  const w2Wages = roundCentsToDollars(sumCentsList(input.income.w2.map((w) => w.box1WagesCents)));
  if (header.canBeClaimedAsDependent) {
    const depMin = ruleset.standardDeduction.dependentMinimumDollars.value;
    const depAddon = ruleset.standardDeduction.dependentEarnedIncomeAddonDollars.value;
    return wholeDollars(
      Math.min(base, Math.max(depMin, w2Wages + depAddon)) + conditionCount * perCondition
    );
  }
  return wholeDollars(base + conditionCount * perCondition);
}

function computeReferenceTier2SurtaxAndAmt(params: {
  readonly input: TaxIRReturnInput;
  readonly agiDollars: WholeDollars;
  readonly stdDedLine12eDollars: WholeDollars;
  readonly totalDeductionsDollars: WholeDollars;
  readonly regularTaxDollars: WholeDollars;
  readonly niiGrossDollars: number;
  readonly prefDollars: WholeDollars;
}): { readonly amtTaxDollars: WholeDollars; readonly niitTaxDollars: WholeDollars } {
  const {
    input,
    agiDollars,
    stdDedLine12eDollars,
    totalDeductionsDollars,
    regularTaxDollars,
    niiGrossDollars,
    prefDollars,
  } = params;
  const ruleset = getRuleset(input.taxYear);
  const status = input.header.filingStatus;

  const niitThresh = ruleset.niit.thresholdByStatus[status].value;
  const taxableNiiBase = Math.min(Math.max(0, niiGrossDollars), Math.max(0, agiDollars - niitThresh));
  const niitTaxDollars = wholeDollarsFromBigInt(
    roundRationalHalfUp(BigInt(taxableNiiBase) * BigInt(ruleset.niit.rateBps.value), 10_000n)
  );

  const amtRules = ruleset.amt;
  const unflooredRegTi = agiDollars - totalDeductionsDollars;
  const regularTiFloored = Math.max(0, unflooredRegTi);
  let amti = unflooredRegTi + stdDedLine12eDollars;
  const baseExemption = amtRules.exemptionByStatus[status].value;
  const phaseoutStart = amtRules.phaseoutThresholdByStatus[status].value;
  const phaseoutBps = amtRules.phaseoutRateBps.value;

  if (status === 'MFS') {
    const span = wholeDollarsFromBigInt(
      roundRationalHalfUp(BigInt(baseExemption) * 10_000n, BigInt(phaseoutBps))
    );
    const cutoff = phaseoutStart + span;
    if (amti > cutoff) {
      const rawAdd = wholeDollarsFromBigInt(
        roundRationalHalfUp(BigInt(amti - cutoff) * BigInt(phaseoutBps), 10_000n)
      );
      amti += Math.min(baseExemption, rawAdd);
    }
  }

  const phaseoutRed = Math.min(
    baseExemption,
    wholeDollarsFromBigInt(
      roundRationalHalfUp(BigInt(Math.max(0, amti - phaseoutStart)) * BigInt(phaseoutBps), 10_000n)
    )
  );
  const amtExcess = Math.max(0, amti - (baseExemption - phaseoutRed));

  let tmtDollars = 0;
  if (amtExcess > 0) {
    const split = amtRules.rate28ThresholdByStatus[status].value;
    const rate26 = BigInt(amtRules.rate26Bps.value);
    const rate28 = BigInt(amtRules.rate28Bps.value);
    const bracketNum = (amt: number): bigint =>
      BigInt(Math.min(amt, split)) * rate26 + BigInt(Math.max(0, amt - split)) * rate28;
    const flatTmt = wholeDollarsFromBigInt(roundRationalHalfUp(bracketNum(amtExcess), 10_000n));

    if (prefDollars <= 0) {
      tmtDollars = flatTmt;
    } else {
      const qdcgtw = ruleset.qdcgtw[status];
      const line16 = Math.min(amtExcess, prefDollars);
      const line17 = Math.max(0, amtExcess - line16);
      const line18Num = bracketNum(line17);
      const regOrd = regularTiFloored <= 0 ? 0 : Math.max(0, regularTiFloored - prefDollars);
      const room0 = Math.max(0, qdcgtw.zeroRateCeilingDollars - regOrd);
      const at0 = Math.min(line16, room0);
      const remAfter0 = line16 - at0;
      const room15 = Math.max(0, qdcgtw.fifteenRateCeilingDollars - (regOrd + room0));
      const at15 = Math.min(remAfter0, room15);
      const at20 = Math.max(0, remAfter0 - at15);
      const partIIITmt = wholeDollarsFromBigInt(
        roundRationalHalfUp(line18Num + BigInt(at15) * 1500n + BigInt(at20) * 2000n, 10_000n)
      );
      tmtDollars = Math.min(flatTmt, partIIITmt);
    }
  }

  return {
    amtTaxDollars: wholeDollars(Math.max(0, tmtDollars - regularTaxDollars)),
    niitTaxDollars,
  };
}

/**
 * Pure TypeScript reference continuous-bracket oracle driver (always available offline).
 * Models academic microsimulation semantics: continuous ordinary bracket algebra
 * below `$100,000` instead of IRC § 3 IRS Tax Table midpoints.
 */
export function createReferenceContinuousOracleDriver(): OpenOracleDriver {
  const evaluateOne = (input: TaxIRReturnInput): OracleEvaluationOutput => {
    const ruleset = getRuleset(input.taxYear);
    const wages = roundCentsToDollars(sumCentsList(input.income.w2.map((w) => w.box1WagesCents)));
    const taxableInt = roundCentsToDollars(
      sumCentsList(input.income.interest1099.map((i) => i.box1InterestIncomeCents))
    );
    const ordDiv = roundCentsToDollars(
      sumCentsList(input.income.dividends1099.map((d) => d.box1aOrdinaryDividendsCents))
    );
    const qualDiv = roundCentsToDollars(
      sumCentsList(input.income.dividends1099.map((d) => d.box1bQualifiedDividendsCents))
    );
    const capGainDist = roundCentsToDollars(
      sumCentsList(input.income.dividends1099.map((d) => d.box2aTotalCapitalGainDistributionsCents))
    );

    const agiDollars = wholeDollars(wages + taxableInt + ordDiv + capGainDist);
    const stdDedLine12e = computeTier0OnlyStandardDeductionDollars(input);
    const standardDeductionDollars = computeTier0ReferenceDeductionsDollars(input, agiDollars);
    const taxableIncomeDollars = wholeDollars(Math.max(0, agiDollars - standardDeductionDollars));
    const prefDollars = wholeDollars(qualDiv + Math.max(0, capGainDist));

    const regularTaxDollars =
      prefDollars > 0
        ? computeQdcgtwTaxDollars({
            taxableIncomeDollars,
            preferentialIncomeDollars: prefDollars,
            filingStatus: input.header.filingStatus,
            ruleset,
            useTaxTableBelowCeiling: false,
          })
        : computeContinuousBracketTaxDollars(
            taxableIncomeDollars,
            input.header.filingStatus,
            ruleset
          );

    const { amtTaxDollars, niitTaxDollars } = computeReferenceTier2SurtaxAndAmt({
      input,
      agiDollars,
      stdDedLine12eDollars: stdDedLine12e,
      totalDeductionsDollars: standardDeductionDollars,
      regularTaxDollars,
      niiGrossDollars: taxableInt + ordDiv + capGainDist,
      prefDollars,
    });

    return {
      engineId: 'reference-continuous',
      taxYear: input.taxYear,
      agiDollars,
      standardDeductionDollars,
      taxableIncomeDollars,
      regularTaxDollars,
      amtDollars: amtTaxDollars,
      niitDollars: niitTaxDollars,
      totalTaxDollars: wholeDollars(regularTaxDollars + amtTaxDollars + niitTaxDollars),
    };
  };

  return {
    engineId: 'reference-continuous',
    supportedTaxYears: [2025, 2026],
    async checkAvailability(): Promise<OracleAvailability> {
      return {
        available: true,
        engineId: 'reference-continuous',
        version: '1.0.0',
      };
    },
    async evaluateReturn(input: TaxIRReturnInput): Promise<OracleEvaluationOutput> {
      return evaluateOne(input);
    },
    async evaluateBatch(
      inputs: readonly TaxIRReturnInput[]
    ): Promise<readonly OracleEvaluationOutput[]> {
      return inputs.map((input) => evaluateOne(input));
    },
  };
}

async function runOracleRunnerScript(
  pythonBin: string,
  runnerScriptPath: string,
  payload: unknown,
  timeoutMs: number
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonBin, [runnerScriptPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Python oracle runner timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer | string) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const trimmed = stdout.trim();
      if (trimmed.length > 0) {
        try {
          const parsed = JSON.parse(trimmed) as Record<string, unknown>;
          if (code === 0 || parsed.mode === 'probe') {
            resolve(parsed);
            return;
          }
          const errDetail =
            typeof parsed.error === 'string' ? parsed.error : stderr.trim() || trimmed;
          reject(new Error(`Python oracle runner exited with code ${code}: ${errDetail}`));
          return;
        } catch (parseErr) {
          if (code === 0) {
            reject(
              new Error(
                `Failed to parse Python oracle runner JSON output: ${(parseErr as Error).message}; raw=${trimmed}`
              )
            );
            return;
          }
        }
      }
      reject(
        new Error(
          `Python oracle runner exited with code ${code}: ${stderr.trim() || trimmed || 'no output'}`
        )
      );
    });

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

function toPolicyEngineFilingStatus(status: FilingStatus): string {
  switch (status) {
    case 'MFJ':
      return 'JOINT';
    case 'MFS':
      return 'SEPARATE';
    case 'HOH':
      return 'HEAD_OF_HOUSEHOLD';
    case 'QSS':
      return 'SURVIVING_SPOUSE';
    case 'SINGLE':
    default:
      return 'SINGLE';
  }
}

/**
 * Builds a complete, hygiene-pinned `policyengine-us` situation payload (Tier 0–2)
 * covering all 5 filing statuses, per-dependent singleton `marital_units`,
 * `separate_filer_itemizes`, `claimed_as_dependent_on_another_return`, Schedules A/C/D/E/SE,
 * Form 8889 HSA, Form 1099-R, and Dependents (CTC/ACTC/ODC).
 */
export function buildPolicyEngineSituation(
  input: TaxIRReturnInput,
  situationOptions: PolicyEngineSituationOptions = {}
): Record<string, unknown> {
  const year = String(input.taxYear);
  const status = input.header.filingStatus;
  const hasSpouse = status === 'MFJ';
  const { taxpayer: tpInc, spouse: spInc } = aggregateIncomeByOwner(input);

  const attachPersonIncome = (
    target: Record<string, unknown>,
    inc: AggregatedOwnerIncome,
    isPrimary: boolean
  ): void => {
    target.employment_income = { [year]: inc.wages };
    target.taxable_interest_income = { [year]: inc.taxableInterest };
    target.qualified_dividend_income = { [year]: inc.qualDividends };
    target.non_qualified_dividend_income = { [year]: inc.nonQualDividends };
    if (inc.taxExemptInterest > 0) {
      target.tax_exempt_interest_income = { [year]: inc.taxExemptInterest };
    }
    if (inc.earlyWithdrawalPenalty > 0) {
      target.early_withdrawal_penalty = { [year]: inc.earlyWithdrawalPenalty };
    }
    if (inc.stCapGains !== 0) {
      target.short_term_capital_gains = { [year]: inc.stCapGains };
    }
    const ltTotal = inc.ltCapGains + inc.capGainDist;
    if (ltTotal !== 0) {
      target.long_term_capital_gains = { [year]: ltTotal };
    }
    if (inc.priorLtLossCarryover > 0) {
      target.long_term_capital_loss_carryover = { [year]: inc.priorLtLossCarryover };
    }
    if (inc.nonSstbSeIncome !== 0) {
      target.self_employment_income = { [year]: inc.nonSstbSeIncome };
      target.w2_wages_from_qualified_business = { [year]: inc.nonSstbQbiW2Wages };
      target.unadjusted_basis_qualified_property = { [year]: inc.nonSstbQbiUbia };
    }
    if (inc.sstbSeIncome !== 0) {
      target.sstb_self_employment_income = { [year]: inc.sstbSeIncome };
      target.sstb_w2_wages_from_qualified_business = { [year]: inc.sstbQbiW2Wages };
      target.sstb_unadjusted_basis_qualified_property = { [year]: inc.sstbQbiUbia };
    }
    if (inc.taxableIra > 0) {
      target.taxable_ira_distributions = { [year]: inc.taxableIra };
    }
    if (inc.taxablePension > 0) {
      target.taxable_private_pension_income = { [year]: inc.taxablePension };
    }
    if (inc.netRentalIncome !== 0) {
      target.rental_income = { [year]: inc.netRentalIncome };
      target.rental_income_would_be_qualified = { [year]: inc.rentalRealEstatePro };
    }

    if (isPrimary && input.adjustments !== undefined) {
      const seHi = roundCentsToDollars(input.adjustments.seHealthInsurancePremiumsCents);
      if (seHi > 0) {
        target.self_employed_health_insurance_premiums = { [year]: seHi };
      }
      const sep = roundCentsToDollars(input.adjustments.sepSimpleQualifiedPlanContributionCents);
      if (sep > 0) {
        target.self_employed_pension_contributions = { [year]: sep };
      }
    }
  };

  const taxpayerObj: Record<string, unknown> = {
    age: { [year]: ageFromBand(input.header.taxpayerAgeBand) },
    is_blind: { [year]: input.header.isBlind },
    is_tax_unit_head: { [year]: true },
    is_tax_unit_spouse: { [year]: false },
    is_tax_unit_dependent: { [year]: false },
    is_full_time_student: { [year]: input.header.isFullTimeStudent },
    medical_expense_health_insurance_premiums: { [year]: 0 },
  };
  if (input.header.canBeClaimedAsDependent) {
    taxpayerObj.claimed_as_dependent_on_another_return = { [year]: true };
  }
  if (status === 'MFS') {
    taxpayerObj.is_separated = { [year]: true };
  }
  if (status === 'QSS') {
    taxpayerObj.is_surviving_spouse = { [year]: true };
  }
  attachPersonIncome(taxpayerObj, tpInc, true);

  // Schedule A person-level inputs (assigned on primary taxpayer)
  const item = input.deductions.itemized;
  const realEstateTaxDollars = item ? roundCentsToDollars(item.stateAndLocalRealEstateTaxCents) : 0;
  const saltIncomeSalesDollars = item
    ? roundCentsToDollars(item.stateAndLocalIncomeOrSalesTaxCents)
    : 0;
  const personalPropTaxDollars = item
    ? roundCentsToDollars(item.stateAndLocalPersonalPropertyTaxCents)
    : 0;
  const mortgageInterestDollars = item
    ? roundCentsToDollars(
        addCents(
          item.mortgageInterestLine8aCents,
          item.mortgageInterestLine8bCents,
          item.mortgagePointsCents
        )
      )
    : 0;
  const investmentInterestDollars = item ? roundCentsToDollars(item.investmentInterestCents) : 0;
  const charityCashDollars = item ? roundCentsToDollars(item.charitableCashCurrentYearCents) : 0;
  const charityNonCashDollars = item
    ? roundCentsToDollars(item.charitableNonCashCurrentYearCents)
    : 0;
  const medicalExpensesDollars = item ? roundCentsToDollars(item.medicalAndDentalExpensesCents) : 0;

  if (realEstateTaxDollars > 0) {
    taxpayerObj.real_estate_taxes = { [year]: realEstateTaxDollars };
  }
  if (mortgageInterestDollars > 0) {
    taxpayerObj.deductible_mortgage_interest = { [year]: mortgageInterestDollars };
  }
  if (investmentInterestDollars > 0) {
    taxpayerObj.investment_interest_expense = { [year]: investmentInterestDollars };
  }
  if (charityCashDollars > 0) {
    taxpayerObj.charitable_cash_donations = { [year]: charityCashDollars };
  }
  if (charityNonCashDollars > 0) {
    taxpayerObj.charitable_non_cash_donations = { [year]: charityNonCashDollars };
  }
  if (medicalExpensesDollars > 0) {
    taxpayerObj.other_medical_expenses = { [year]: medicalExpensesDollars };
  }

  const people: Record<string, unknown> = { taxpayer: taxpayerObj };
  const members: string[] = ['taxpayer'];
  const maritalUnits: Record<string, { readonly members: readonly string[] }> = {};

  let spouseObj: Record<string, unknown> | undefined;
  if (hasSpouse) {
    spouseObj = {
      age: { [year]: ageFromBand(input.header.spouseAgeBand) },
      is_blind: { [year]: input.header.spouseIsBlind },
      is_tax_unit_head: { [year]: false },
      is_tax_unit_spouse: { [year]: true },
      is_tax_unit_dependent: { [year]: false },
      is_full_time_student: { [year]: input.header.spouseIsFullTimeStudent },
      medical_expense_health_insurance_premiums: { [year]: 0 },
    };
    if (input.header.spouseCanBeClaimedAsDependent) {
      spouseObj.claimed_as_dependent_on_another_return = { [year]: true };
    }
    attachPersonIncome(spouseObj, spInc, false);
    people.spouse = spouseObj;
    members.push('spouse');
    maritalUnits.mu_couple = { members: ['taxpayer', 'spouse'] };
  } else {
    maritalUnits.mu_taxpayer = { members: ['taxpayer'] };
  }

  const pickPersonObj = (owner: OwnerRole | undefined): Record<string, unknown> =>
    hasSpouse && owner === 'SPOUSE' && spouseObj !== undefined ? spouseObj : taxpayerObj;

  // Dependents (each in its own singleton marital_unit so marital status is never corrupted!)
  const depIdByRef = new Map<string, string>();
  input.dependents.forEach((dep, idx) => {
    const depId = `dep_${idx}`;
    depIdByRef.set(dep.dep_ref, depId);
    const isCollegeStudent = dep.ageTierTaxYearEnd === 'student_19_to_23';
    const depObj: Record<string, unknown> = {
      age: { [year]: ageFromDependent(dep) },
      is_tax_unit_head: { [year]: false },
      is_tax_unit_spouse: { [year]: false },
      is_tax_unit_dependent: { [year]: true },
      is_full_time_student: { [year]: Boolean(dep.fullTimeStudentInd || isCollegeStudent) },
      is_full_time_college_student: { [year]: isCollegeStudent },
      medical_expense_health_insurance_premiums: { [year]: 0 },
    };
    if (situationOptions.enableEitc === true) {
      depObj.eitc_child_lived_with_taxpayer_more_than_half_year = { [year]: true };
    }
    people[depId] = depObj;
    members.push(depId);
    maritalUnits[`mu_${depId}`] = { members: [depId] };
  });

  // --- Strictly additive Wave 1–4 mappings ---
  const addPersonDollars = (target: Record<string, unknown>, key: string, dollars: number): void => {
    if (dollars === 0) return;
    const prev = (target[key] as Record<string, number> | undefined)?.[year] ?? 0;
    target[key] = { [year]: prev + dollars };
  };

  // Wave 1: Social Security benefits (SSA-1099 / RRB-1099 Box 5 net benefits)
  for (const ssa of input.income.ssa1099) {
    const dollars = roundCentsToDollars(ssa.box5NetBenefitsCents);
    if (dollars !== 0) {
      addPersonDollars(pickPersonObj(ssa.owner), 'social_security', dollars);
    }
  }

  // Wave 2: Schedule 1-A Parts II–IV (Qualified Tips, Overtime, Vehicle Loan Interest)
  const sch1A = input.deductions.schedule1A;
  let hasTipsOrOt = false;
  let hasTpTipsOrOt = false;
  let hasSpTipsOrOt = false;
  for (const w of input.income.w2) {
    const pObj = pickPersonObj(w.owner);
    const isSp = hasSpouse && w.owner === 'SPOUSE';
    for (const b12 of w.box12) {
      const code = b12.code.toUpperCase();
      const amt = roundCentsToDollars(b12.amountCents);
      if (amt <= 0) continue;
      if (code === 'TP' && !sch1A?.tips?.w2EmployerIsSstbDisqualifiedInd) {
        addPersonDollars(pObj, 'tip_income', amt);
        pObj.treasury_tipped_occupation_code = { [year]: 101 };
        hasTipsOrOt = true;
        if (isSp) hasSpTipsOrOt = true;
        else hasTpTipsOrOt = true;
      } else if (code === 'TT') {
        addPersonDollars(pObj, 'fsla_overtime_premium', amt);
        hasTipsOrOt = true;
        if (isSp) hasSpTipsOrOt = true;
        else hasTpTipsOrOt = true;
      }
    }
    const dcap = roundCentsToDollars(w.box10DependentCareBenefitsCents);
    if (dcap > 0) {
      addPersonDollars(pObj, 'dependent_care_employer_benefits', dcap);
    }
  }
  if (sch1A?.tips?.businessTips.length) {
    for (const bt of sch1A.tips.businessTips) {
      const biz = input.income.scheduleC.find((c) => c.biz_ref === bt.biz_ref);
      const pObj = pickPersonObj(biz?.owner);
      const isSp = hasSpouse && biz?.owner === 'SPOUSE';
      const amt = roundCentsToDollars(bt.qualifiedTipsReportedCents);
      if (amt > 0 && !biz?.isSstbInd) {
        addPersonDollars(pObj, 'tip_income', amt);
        pObj.treasury_tipped_occupation_code = { [year]: 101 };
        hasTipsOrOt = true;
        if (isSp) hasSpTipsOrOt = true;
        else hasTpTipsOrOt = true;
      }
    }
  }
  if (sch1A?.overtime?.nonEmployeeOvertime.length) {
    for (const ne of sch1A.overtime.nonEmployeeOvertime) {
      const pObj = pickPersonObj(ne.owner);
      const isSp = hasSpouse && ne.owner === 'SPOUSE';
      const amt = roundCentsToDollars(ne.qualifiedOvertimeCents);
      if (amt > 0) {
        addPersonDollars(pObj, 'fsla_overtime_premium', amt);
        hasTipsOrOt = true;
        if (isSp) hasSpTipsOrOt = true;
        else hasTpTipsOrOt = true;
      }
    }
  }
  if (sch1A?.vehicleLoanInterest.length) {
    for (const vli of sch1A.vehicleLoanInterest) {
      if (
        !vli.originalUseStartsWithTaxpayerInd ||
        !vli.finalAssemblyInUsInd ||
        !vli.loanOriginatedAfter2024Ind
      ) {
        continue;
      }
      const netVliCents = Math.max(
        0,
        vli.box1InterestPaidCents - vli.businessDeductedInterestCents
      ) as Cents;
      const amt = roundCentsToDollars(netVliCents);
      if (amt > 0) {
        addPersonDollars(
          pickPersonObj(vli.owner),
          'qualified_passenger_vehicle_loan_interest_person',
          amt
        );
      }
    }
  }

  // Wave 3: Form 1099-G unemployment, W-2G gambling, Educator, SLI, Traditional IRA, Saver's Credit
  for (const g of input.income.form1099G) {
    const netUnempCents = Math.max(
      0,
      g.box1UnemploymentCompensationCents -
        Math.min(g.repaidUnemploymentCents, g.box1UnemploymentCompensationCents)
    ) as Cents;
    const amt = roundCentsToDollars(netUnempCents);
    if (amt > 0) {
      addPersonDollars(pickPersonObj(g.owner), 'unemployment_compensation', amt);
    }
  }
  for (const w2g of input.income.gamblingW2G) {
    const amt = roundCentsToDollars(w2g.box1GrossWinningsCents);
    if (amt > 0) {
      addPersonDollars(pickPersonObj(w2g.owner), 'gambling_winnings', amt);
    }
  }
  if ((input.income.otherIncome?.nonW2GGamblingWinningsCents ?? 0) > 0) {
    addPersonDollars(
      taxpayerObj,
      'gambling_winnings',
      roundCentsToDollars(input.income.otherIncome!.nonW2GGamblingWinningsCents)
    );
  }
  if ((item?.gamblingLossesCents ?? 0) > 0) {
    addPersonDollars(taxpayerObj, 'gambling_losses', roundCentsToDollars(item!.gamblingLossesCents));
  }
  const edExp = input.adjustments?.educatorExpenses;
  if (edExp !== undefined) {
    if (edExp.taxpayerIsEligibleEducatorInd && edExp.taxpayerEducatorExpensesCents > 0) {
      addPersonDollars(
        taxpayerObj,
        'educator_expense',
        roundCentsToDollars(edExp.taxpayerEducatorExpensesCents)
      );
    }
    if (
      hasSpouse &&
      spouseObj !== undefined &&
      edExp.spouseIsEligibleEducatorInd &&
      edExp.spouseEducatorExpensesCents > 0
    ) {
      addPersonDollars(
        spouseObj,
        'educator_expense',
        roundCentsToDollars(edExp.spouseEducatorExpensesCents)
      );
    }
  }
  if ((input.adjustments?.studentLoanInterest1098E.length ?? 0) > 0) {
    const sliCents = sumCentsList(
      input.adjustments!.studentLoanInterest1098E.map((s) => s.box1InterestPaidCents)
    );
    if (sliCents > 0) {
      addPersonDollars(taxpayerObj, 'student_loan_interest', roundCentsToDollars(sliCents));
    }
  }
  if ((input.adjustments?.traditionalIra.length ?? 0) > 0) {
    for (const ira of input.adjustments!.traditionalIra) {
      const pObj = pickPersonObj(ira.owner);
      const amt = roundCentsToDollars(ira.contributionCents);
      if (amt > 0) {
        addPersonDollars(pObj, 'traditional_ira_contributions', amt);
      }
      if (ira.coveredByWorkplacePlanInd !== undefined) {
        pObj.ira_active_participant = { [year]: ira.coveredByWorkplacePlanInd };
      }
    }
  }
  const savers = input.credits?.saversCredit8880;
  if (savers !== undefined) {
    if (savers.taxpayerRothIraAndAbleContributionsCents > 0) {
      addPersonDollars(
        taxpayerObj,
        'roth_ira_contributions',
        roundCentsToDollars(savers.taxpayerRothIraAndAbleContributionsCents)
      );
    }
    if ((savers.taxpayerElectiveDeferralsOverrideCents ?? 0) > 0) {
      const deferralsDollars = roundCentsToDollars(savers.taxpayerElectiveDeferralsOverrideCents!);
      addPersonDollars(taxpayerObj, 'traditional_401k_contributions', deferralsDollars);
      addPersonDollars(taxpayerObj, 'employment_income', deferralsDollars);
    }
    if (hasSpouse && spouseObj !== undefined) {
      if (savers.spouseRothIraAndAbleContributionsCents > 0) {
        addPersonDollars(
          spouseObj,
          'roth_ira_contributions',
          roundCentsToDollars(savers.spouseRothIraAndAbleContributionsCents)
        );
      }
      if ((savers.spouseElectiveDeferralsOverrideCents ?? 0) > 0) {
        const deferralsDollars = roundCentsToDollars(savers.spouseElectiveDeferralsOverrideCents!);
        addPersonDollars(spouseObj, 'traditional_401k_contributions', deferralsDollars);
        addPersonDollars(spouseObj, 'employment_income', deferralsDollars);
      }
    }
  }

  // Wave 4: Form 2441 CDCC & Form 8863 AOTC/LLC
  let hasEduCredits = false;
  const edu = input.credits?.education8863;
  if (edu !== undefined && edu.students.length > 0) {
    hasEduCredits = true;
    for (const st of edu.students) {
      const targetId =
        st.studentRole === 'TAXPAYER'
          ? 'taxpayer'
          : st.studentRole === 'SPOUSE' && hasSpouse
            ? 'spouse'
            : (st.dep_ref !== undefined ? depIdByRef.get(st.dep_ref) : undefined) ?? 'taxpayer';
      const stObj = people[targetId] as Record<string, unknown>;
      const t1098 =
        st.f1098t_ref !== undefined
          ? edu.form1098T.find((f) => f.f1098t_ref === st.f1098t_ref)
          : st.dep_ref !== undefined
            ? edu.form1098T.find((f) => f.dep_ref === st.dep_ref)
            : edu.form1098T.find((f) => f.studentRole === st.studentRole);
      const grossCents =
        (t1098?.box1PaymentsReceivedCents ?? 0) +
        st.additionalQualifiedExpensesCents -
        (t1098?.box4PriorYearAdjustmentsCents ?? 0);
      const freeCents =
        (t1098?.box5ScholarshipsOrGrantsCents ?? 0) +
        st.additionalTaxFreeAssistanceCents -
        (t1098?.box6PriorYearScholarshipAdjustmentsCents ?? 0);
      const netTuitionDollars = roundCentsToDollars(Math.max(0, grossCents - Math.max(0, freeCents)) as Cents);
      if (netTuitionDollars > 0) {
        addPersonDollars(stObj, 'qualified_tuition_expenses', netTuitionDollars);
      }
      const has1098T = st.receivedForm1098TInd ?? t1098 !== undefined;
      if (st.creditType === 'AOTC') {
        stObj.attends_eligible_educational_institution_for_american_opportunity_credit = { [year]: true };
        stObj.is_pursuing_credential_for_american_opportunity_credit = { [year]: st.pursuingDegreeInd };
        stObj.is_enrolled_at_least_half_time_for_american_opportunity_credit = {
          [year]: st.enrolledHalfTimeInd ?? t1098?.box8HalfTimeStudentInd ?? true,
        };
        stObj.has_completed_first_four_years_of_postsecondary_education = {
          [year]: st.completedFirst4YearsBeforeTaxYearInd ?? t1098?.box9GraduateStudentInd ?? false,
        };
        stObj.american_opportunity_credit_claimed_prior_years = { [year]: st.priorAotcYearsClaimed };
        stObj.has_felony_drug_conviction = { [year]: st.hasFelonyDrugConvictionInd };
        stObj.has_american_opportunity_credit_1098_t_or_exception = { [year]: has1098T };
        stObj.has_american_opportunity_credit_institution_ein = { [year]: has1098T };
        stObj.ssn_card_type = { [year]: st.hasValidWorkSsnInd === false ? 'NONE' : 'CITIZEN' };
      } else {
        stObj.attends_eligible_educational_institution_for_lifetime_learning_credit = { [year]: true };
        stObj.has_lifetime_learning_credit_1098_t_or_exception = { [year]: has1098T };
        stObj.ssn_card_type = { [year]: st.hasValidWorkSsnInd === false ? 'NONE' : 'CITIZEN' };
      }
    }
  }

  // Assign work-eligible SSN card type strictly when Wave 2/3/4 SSN-checked features are active
  const enableSsnFlags =
    hasTipsOrOt || hasEduCredits || situationOptions.enableEitc === true;
  if (enableSsnFlags) {
    const tpValidSsn =
      input.header.taxpayerHasValidWorkSsnInd &&
      (!hasTpTipsOrOt ||
        ((sch1A?.tips?.taxpayerHasValidSsnForTipsInd ?? true) &&
          (sch1A?.overtime?.taxpayerHasValidSsnForOvertimeInd ?? true)));
    taxpayerObj.ssn_card_type = { [year]: tpValidSsn ? 'CITIZEN' : 'NONE' };
    if (spouseObj !== undefined) {
      const spValidSsn =
        input.header.spouseHasValidWorkSsnInd &&
        (!hasSpTipsOrOt ||
          ((sch1A?.tips?.spouseHasValidSsnForTipsInd ?? true) &&
            (sch1A?.overtime?.spouseHasValidSsnForOvertimeInd ?? true)));
      spouseObj.ssn_card_type = { [year]: spValidSsn ? 'CITIZEN' : 'NONE' };
    }
  }

  // TaxUnit-level attributes & auto-imputation suppressions
  const taxUnit: Record<string, unknown> = {
    members,
    filing_status: { [year]: toPolicyEngineFilingStatus(status) },
    // ALWAYS pin state_and_local_sales_or_income_tax to prevent TX sales-tax auto-imputation
    state_and_local_sales_or_income_tax: { [year]: saltIncomeSalesDollars },
    takes_up_aca_if_eligible: { [year]: situationOptions.enableAcaPtc === true },
  };
  if (situationOptions.enableEitc === true) {
    taxUnit.takes_up_eitc = { [year]: true };
    if (status === 'MFS' && input.credits?.eitc?.mfsSeparatedSpouseQualifiesInd) {
      taxUnit.eitc_legal_separation_and_apart_at_year_end = { [year]: true };
    }
  } else {
    taxUnit.eitc_eligible = { [year]: false };
  }
  if (personalPropTaxDollars > 0) {
    taxUnit.personal_property_taxes = { [year]: personalPropTaxDollars };
  }
  if (status === 'MFS') {
    taxUnit.cohabitating_spouses = {
      [year]: !(
        input.header.mfsLivedApartAllYearInd ??
        input.passiveActivity?.mfsLivedApartAllYearInd ??
        false
      ),
    };
    if (input.header.spouseItemizes) {
      taxUnit.separate_filer_itemizes = { [year]: true };
    }
  }
  const isItemizing =
    input.deductions.method === 'ITEMIZED' || (status === 'MFS' && input.header.spouseItemizes);
  taxUnit.tax_unit_itemizes = { [year]: isItemizing };

  const hsaAldDollars = computeAllowableHsaDeductionDollars(input);
  if (hsaAldDollars > 0) {
    taxUnit.health_savings_account_ald = { [year]: hsaAldDollars };
  }

  const spmUnit: Record<string, unknown> = { members };
  const childCare = input.credits?.childCare2441;
  if (childCare !== undefined && childCare.qualifyingPersons.length > 0) {
    const totalCareDollars = roundCentsToDollars(
      sumCentsList(childCare.qualifyingPersons.map((p) => p.expensesPaidCents))
    );
    if (totalCareDollars > 0) {
      spmUnit.childcare_expenses = { [year]: totalCareDollars };
      taxUnit.dependent_care_assistance_qualified_expenses = { [year]: totalCareDollars };
    }
  }

  if (situationOptions.enableAcaPtc === true && input.credits?.aca8962?.form1095A.length) {
    const activeSlips = input.credits.aca8962.form1095A.filter((f) => !f.isVoidInd);
    const monthlySlcsp: Record<string, number> = {};
    for (let m = 1; m <= 12; m += 1) {
      monthlySlcsp[`${year}-${String(m).padStart(2, '0')}`] = 0;
    }
    for (const slip of activeSlips) {
      if (slip.monthlyRows.length > 0) {
        for (const row of slip.monthlyRows) {
          if (row.ineligibleForPtcMonthInd) continue;
          const key = `${year}-${String(row.month).padStart(2, '0')}`;
          monthlySlcsp[key] = (monthlySlcsp[key] ?? 0) + roundCentsToDollars(row.slcspPremiumCents);
        }
      } else {
        const monthlyAvg = roundCentsToDollars(slip.annualSlcspPremiumCents) / 12;
        for (let m = 1; m <= 12; m += 1) {
          const key = `${year}-${String(m).padStart(2, '0')}`;
          monthlySlcsp[key] = (monthlySlcsp[key] ?? 0) + monthlyAvg;
        }
      }
    }
    taxUnit.slcsp = monthlySlcsp;
    for (const memberId of members) {
      const mObj = people[memberId] as Record<string, unknown>;
      mObj.pays_aca_premium = { [year]: true };
      mObj.aca_advance_ptc_paid_on_eligible_estimate = { [year]: true };
    }
  }

  return {
    people,
    tax_units: { tax_unit: taxUnit },
    spm_units: { spm_unit: spmUnit },
    households: { household: { members, state_code: { [year]: 'TX' } } },
    marital_units: maritalUnits,
    families: { family: { members } },
  };
}

function parseRunnerOracleResult(
  engineId: OpenOracleEngineId,
  item: Record<string, unknown>,
  fallbackTaxYear: TaxYear
): OracleEvaluationOutput {
  if (item.ok === false) {
    throw new Error(
      `Oracle "${engineId}" failed on case "${String(item.id ?? '')}": ${String(item.error ?? 'unknown error')}`
    );
  }

  const optDollars = (key: string): WholeDollars | undefined => {
    const val = item[key];
    return typeof val === 'number' && Number.isFinite(val) ? wholeDollars(Math.round(val)) : undefined;
  };

  const rawMetadata =
    item.rawMetadata !== null && typeof item.rawMetadata === 'object'
      ? (item.rawMetadata as Readonly<Record<string, number | string | boolean>>)
      : undefined;

  return {
    engineId,
    taxYear: (typeof item.taxYear === 'number' ? item.taxYear : fallbackTaxYear) as TaxYear,
    agiDollars: wholeDollars(Math.round(Number(item.agiDollars ?? 0))),
    standardDeductionDollars: wholeDollars(Math.round(Number(item.standardDeductionDollars ?? 0))),
    taxableIncomeDollars: wholeDollars(Math.round(Number(item.taxableIncomeDollars ?? 0))),
    regularTaxDollars: wholeDollars(Math.round(Number(item.regularTaxDollars ?? 0))),
    totalTaxDollars: wholeDollars(Math.round(Number(item.totalTaxDollars ?? 0))),
    qbiDeductionDollars: optDollars('qbiDeductionDollars'),
    amtDollars: optDollars('amtDollars'),
    childTaxCreditDollars: optDollars('childTaxCreditDollars'),
    refundableActcDollars: optDollars('refundableActcDollars'),
    selfEmploymentTaxDollars: optDollars('selfEmploymentTaxDollars'),
    additionalMedicareTaxDollars: optDollars('additionalMedicareTaxDollars'),
    niitDollars: optDollars('niitDollars'),
    taxableSocialSecurityDollars: optDollars('taxableSocialSecurityDollars'),
    schedule1ADeductionDollars: optDollars('schedule1ADeductionDollars'),
    eitcDollars: optDollars('eitcDollars'),
    cdccDollars: optDollars('cdccDollars'),
    saversCreditDollars: optDollars('saversCreditDollars'),
    educationCreditsNonrefDollars: optDollars('educationCreditsNonrefDollars'),
    aotcRefundableDollars: optDollars('aotcRefundableDollars'),
    acaPtcDollars: optDollars('acaPtcDollars'),
    rawMetadata,
  };
}

/**
 * Local `policyengine-us` Python oracle adapter backed by the single-process batch runner
 * (`scripts/oracle-runner.py`). Resolves Python via `resolveOraclePythonBin(options)` and
 * auto-detects availability cleanly via `checkAvailability()`.
 */
export function createPolicyEngineUsDriver(options: PythonOracleOptions = {}): OpenOracleDriver {
  const pythonBin = resolveOraclePythonBin(options);
  const timeoutMs = options.timeoutMs ?? 180_000;
  const runnerScriptPath = options.runnerScriptPath ?? DEFAULT_ORACLE_RUNNER_SCRIPT;
  let cachedAvailability: OracleAvailability | undefined;

  const checkAvailability = async (): Promise<OracleAvailability> => {
    if (cachedAvailability !== undefined) {
      return cachedAvailability;
    }
    try {
      const resp = await runOracleRunnerScript(
        pythonBin,
        runnerScriptPath,
        { mode: 'probe', engine: 'policyengine_us' },
        Math.min(timeoutMs, 15_000)
      );
      cachedAvailability = {
        available: resp.available === true,
        engineId: 'policyengine-us',
        version: typeof resp.version === 'string' ? resp.version : undefined,
        pythonVersion: typeof resp.pythonVersion === 'string' ? resp.pythonVersion : undefined,
        reason: typeof resp.reason === 'string' ? resp.reason : undefined,
      };
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      cachedAvailability = {
        available: false,
        engineId: 'policyengine-us',
        reason:
          err.code === 'ENOENT'
            ? `Python binary "${pythonBin}" not found`
            : `Failed to probe policyengine-us with "${pythonBin}": ${err.message}`,
      };
    }
    return cachedAvailability;
  };

  const evaluateBatch = async (
    inputs: readonly TaxIRReturnInput[]
  ): Promise<readonly OracleEvaluationOutput[]> => {
    const avail = await checkAvailability();
    if (!avail.available) {
      throw new OracleUnavailableError('policyengine-us', avail.reason ?? 'module missing');
    }
    if (inputs.length === 0) {
      return [];
    }

    const cases = inputs.map((input, idx) => ({
      id: `case_${idx + 1}`,
      taxYear: input.taxYear,
      situation: buildPolicyEngineSituation(input, options.situationOptions),
    }));

    const out = await runOracleRunnerScript(
      pythonBin,
      runnerScriptPath,
      { mode: 'policyengine_us', cases },
      timeoutMs
    );
    const rawResults = Array.isArray(out.results)
      ? (out.results as Record<string, unknown>[])
      : [];
    if (rawResults.length !== inputs.length) {
      throw new Error(
        `policyengine-us batch runner returned ${rawResults.length} results for ${inputs.length} inputs`
      );
    }
    return rawResults.map((item, idx) =>
      parseRunnerOracleResult('policyengine-us', item, inputs[idx]!.taxYear)
    );
  };

  return {
    engineId: 'policyengine-us',
    supportedTaxYears: [2025, 2026],
    checkAvailability,
    evaluateBatch,
    async evaluateReturn(input: TaxIRReturnInput): Promise<OracleEvaluationOutput> {
      const [first] = await evaluateBatch([input]);
      if (!first) {
        throw new Error('policyengine-us batch runner returned empty output');
      }
      return first;
    },
  };
}

function toTaxsimMstat(input: TaxIRReturnInput): number {
  const status = input.header.filingStatus;
  switch (status) {
    case 'MFJ':
    case 'QSS':
      return 2;
    case 'MFS':
      return 6;
    case 'HOH':
      return 1; // TAXSIM-35 grants HOH automatically when mstat=1 and depx >= 1
    case 'SINGLE':
    default:
      return input.header.canBeClaimedAsDependent ? 8 : 1;
  }
}

/**
 * Builds an NBER TAXSIM-35 input row (`idtl=2`, `state=0`, `mstat` 1/2/6/8) from a
 * Tier 0–2 `TaxIRReturnInput`. Maps qualified dividends exclusively to `dividends` and
 * ordinary non-qualified dividends + taxable interest to `intrec`.
 */
export function buildTaxsimRow(
  input: TaxIRReturnInput,
  taxsimId = 1
): Record<string, number> {
  const status = input.header.filingStatus;
  const hasSpouse = status === 'MFJ';
  const { taxpayer: tpInc, spouse: spInc } = aggregateIncomeByOwner(input);

  const row: Record<string, number> = {
    taxsimid: taxsimId,
    year: input.taxYear,
    state: 0,
    idtl: 2,
    mstat: toTaxsimMstat(input),
    page: ageFromBand(input.header.taxpayerAgeBand),
    sage: hasSpouse ? ageFromBand(input.header.spouseAgeBand) : 0,
    pwages: tpInc.wages,
    swages: hasSpouse ? spInc.wages : 0,
    dividends: tpInc.qualDividends + spInc.qualDividends,
    intrec:
      tpInc.taxableInterest +
      spInc.taxableInterest +
      tpInc.nonQualDividends +
      spInc.nonQualDividends,
    stcg: tpInc.stCapGains + spInc.stCapGains,
    ltcg:
      tpInc.ltCapGains +
      spInc.ltCapGains +
      tpInc.capGainDist +
      spInc.capGainDist -
      tpInc.priorLtLossCarryover,
  };

  if (tpInc.nonSstbSeIncome !== 0) row.psemp = tpInc.nonSstbSeIncome;
  if (hasSpouse && spInc.nonSstbSeIncome !== 0) row.ssemp = spInc.nonSstbSeIncome;
  if (tpInc.sstbSeIncome !== 0) row.pprofinc = tpInc.sstbSeIncome;
  if (hasSpouse && spInc.sstbSeIncome !== 0) row.sprofinc = spInc.sstbSeIncome;

  const totalPensions =
    tpInc.taxableIra + spInc.taxableIra + tpInc.taxablePension + spInc.taxablePension;
  if (totalPensions > 0) {
    row.pensions = totalPensions;
  }

  const totalRental = tpInc.netRentalIncome + spInc.netRentalIncome;
  if (totalRental !== 0) {
    row.otherprop = totalRental;
  }

  // Dependents (TAXSIM-35 supports up to age1..age10)
  const deps = input.dependents.slice(0, 10);
  if (deps.length > 0) {
    row.depx = deps.length;
    deps.forEach((dep, idx) => {
      row[`age${idx + 1}`] = ageFromDependent(dep);
    });
  } else if (status === 'HOH') {
    row.depx = Math.max(1, input.header.qualifyingChildrenCount);
    row.age1 = 10;
  } else {
    row.depx = 0;
  }

  // Schedule A itemized deductions (SALT -> proptax, mortgage -> mortgage, charity -> otheritem)
  const item = input.deductions.itemized;
  if (item !== undefined) {
    const saltTotal = roundCentsToDollars(
      addCents(
        item.stateAndLocalIncomeOrSalesTaxCents,
        item.stateAndLocalRealEstateTaxCents,
        item.stateAndLocalPersonalPropertyTaxCents
      )
    );
    const mortgageTotal = roundCentsToDollars(
      addCents(
        item.mortgageInterestLine8aCents,
        item.mortgageInterestLine8bCents,
        item.mortgagePointsCents
      )
    );
    const charityTotal = roundCentsToDollars(
      addCents(item.charitableCashCurrentYearCents, item.charitableNonCashCurrentYearCents)
    );
    if (saltTotal > 0) row.proptax = saltTotal;
    if (mortgageTotal > 0) row.mortgage = mortgageTotal;
    if (charityTotal > 0) row.otheritem = charityTotal;
  }

  // Strictly additive Wave 1, 3 & 4 mappings
  const gssiDollars = roundCentsToDollars(
    sumCentsList(input.income.ssa1099.map((s) => s.box5NetBenefitsCents))
  );
  if (gssiDollars > 0) row.gssi = gssiDollars;

  let puiCents = 0;
  let suiCents = 0;
  for (const g of input.income.form1099G) {
    const netUnempCents = Math.max(
      0,
      g.box1UnemploymentCompensationCents -
        Math.min(g.repaidUnemploymentCents, g.box1UnemploymentCompensationCents)
    );
    if (hasSpouse && g.owner === 'SPOUSE') {
      suiCents += netUnempCents;
    } else {
      puiCents += netUnempCents;
    }
  }
  const puiDollars = roundCentsToDollars(puiCents as Cents);
  const suiDollars = roundCentsToDollars(suiCents as Cents);
  if (puiDollars > 0) row.pui = puiDollars;
  if (suiDollars > 0) row.sui = suiDollars;

  const childcare = input.credits?.childCare2441;
  if (childcare !== undefined && childcare.qualifyingPersons.length > 0) {
    const careDollars = roundCentsToDollars(
      sumCentsList(childcare.qualifyingPersons.map((p) => p.expensesPaidCents))
    );
    if (careDollars > 0) row.childcare = careDollars;
  }

  return row;
}

/**
 * Local `policyengine-taxsim` Python oracle adapter backed by the bundled NBER TAXSIM-35
 * native Fortran executable (`TaxsimRunner`, default) or optional `PolicyEngineRunner`
 * via the single-process batch runner (`scripts/oracle-runner.py`).
 */
export function createPolicyEngineTaxsimDriver(options: PythonOracleOptions = {}): OpenOracleDriver {
  const pythonBin = resolveOraclePythonBin(options);
  const timeoutMs = options.timeoutMs ?? 60_000;
  const runnerScriptPath = options.runnerScriptPath ?? DEFAULT_ORACLE_RUNNER_SCRIPT;
  const taxsimBackend = options.taxsimBackend ?? 'taxsim';
  let cachedAvailability: OracleAvailability | undefined;

  const checkAvailability = async (): Promise<OracleAvailability> => {
    if (cachedAvailability !== undefined) {
      return cachedAvailability;
    }
    try {
      const resp = await runOracleRunnerScript(
        pythonBin,
        runnerScriptPath,
        { mode: 'probe', engine: 'policyengine_taxsim', taxsimBackend },
        Math.min(timeoutMs, 15_000)
      );
      cachedAvailability = {
        available: resp.available === true,
        engineId: 'policyengine-taxsim',
        version: typeof resp.version === 'string' ? resp.version : undefined,
        pythonVersion: typeof resp.pythonVersion === 'string' ? resp.pythonVersion : undefined,
        taxsimBinaryBuild:
          typeof resp.taxsimBinaryBuild === 'string' ? resp.taxsimBinaryBuild : undefined,
        reason: typeof resp.reason === 'string' ? resp.reason : undefined,
      };
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      cachedAvailability = {
        available: false,
        engineId: 'policyengine-taxsim',
        reason:
          err.code === 'ENOENT'
            ? `Python binary "${pythonBin}" not found`
            : `Failed to probe policyengine-taxsim with "${pythonBin}": ${err.message}`,
      };
    }
    return cachedAvailability;
  };

  const evaluateBatch = async (
    inputs: readonly TaxIRReturnInput[]
  ): Promise<readonly OracleEvaluationOutput[]> => {
    const avail = await checkAvailability();
    if (!avail.available) {
      throw new OracleUnavailableError('policyengine-taxsim', avail.reason ?? 'module missing');
    }
    if (inputs.length === 0) {
      return [];
    }

    const cases = inputs.map((input, idx) => ({
      id: `case_${idx + 1}`,
      taxYear: input.taxYear,
      row: buildTaxsimRow(input, idx + 1),
    }));

    const out = await runOracleRunnerScript(
      pythonBin,
      runnerScriptPath,
      { mode: 'policyengine_taxsim', taxsimBackend, cases },
      timeoutMs
    );
    const rawResults = Array.isArray(out.results)
      ? (out.results as Record<string, unknown>[])
      : [];
    if (rawResults.length !== inputs.length) {
      throw new Error(
        `policyengine-taxsim batch runner returned ${rawResults.length} results for ${inputs.length} inputs`
      );
    }
    return rawResults.map((item, idx) =>
      parseRunnerOracleResult('policyengine-taxsim', item, inputs[idx]!.taxYear)
    );
  };

  return {
    engineId: 'policyengine-taxsim',
    supportedTaxYears: [2025],
    checkAvailability,
    evaluateBatch,
    async evaluateReturn(input: TaxIRReturnInput): Promise<OracleEvaluationOutput> {
      const [first] = await evaluateBatch([input]);
      if (!first) {
        throw new Error('policyengine-taxsim batch runner returned empty output');
      }
      return first;
    },
  };
}

/** Checks local availability for all registered open oracle drivers. */
export async function detectAvailableOpenOracles(
  drivers: readonly OpenOracleDriver[] = [
    createReferenceContinuousOracleDriver(),
    createPolicyEngineUsDriver(),
    createPolicyEngineTaxsimDriver(),
  ]
): Promise<readonly OracleAvailability[]> {
  return Promise.all(drivers.map((driver) => driver.checkAvailability()));
}

function reconcileComputedAgainstOracleOutput(params: {
  readonly input: TaxIRReturnInput;
  readonly computed: ComputedFederalReturn;
  readonly oracleOutput: OracleEvaluationOutput;
  readonly registeredGaps?: Readonly<
    Partial<Record<OracleReconciliationLineId, RegisteredUpstreamProvisionGap>>
  >;
}): DifferentialComparisonResult {
  const { input, computed, oracleOutput, registeredGaps } = params;
  const ruleset = getRuleset(input.taxYear);
  const f1040 = computed.forms.f1040;
  const status = input.header.filingStatus;

  // Match `packages/calc/src/forms/f1040.ts` QDCGTW preferential-income derivation:
  // when Schedule D is attached, ONLY net long-term capital gain (bounded by combined net)
  // is preferential — short-term capital gains are taxed at ordinary rates!
  const schD = computed.forms.scheduleD;
  const qdcgtwCapGain = schD?.isAttached
    ? Math.min(
        Math.max(0, schD.netLongTermGainOrLossDollars),
        Math.max(0, schD.combinedNetGainOrLossDollars)
      )
    : Math.max(0, f1040.line7aCapitalGainDistributions);
  const prefIncome = wholeDollars(f1040.line3aQualifiedDividends + qdcgtwCapGain);

  // Exact closed-form midpoint delta on Form 1040 Line 16 and exact propagation through
  // BOTH Form 6251 AMT (Line 17) AND Schedule 8812 nonrefundable CTC/ODC (Line 19) to Line 24.
  const regularMidpointDelta =
    prefIncome > 0
      ? qdcgtwMidpointDelta(f1040.line15TaxableIncome, prefIncome, status, ruleset)
      : taxTableMidpointDelta(f1040.line15TaxableIncome, status, ruleset);

  let amtMidpointDelta = 0;
  const form6251 = computed.forms.form6251;
  const ftc = f1040.line20Schedule3NonrefundableCredits ?? 0;
  if (regularMidpointDelta !== 0) {
    if (form6251 !== undefined) {
      const tmt = form6251.tentativeMinimumTaxDollars;
      const taxirAmt = Math.max(0, tmt - Math.max(0, f1040.line16Tax - ftc));
      const contAmt = Math.max(0, tmt - Math.max(0, f1040.line16Tax - regularMidpointDelta - ftc));
      amtMidpointDelta = taxirAmt - contAmt;
    } else if ((f1040.line17Schedule2PartITax ?? 0) > 0) {
      amtMidpointDelta = -regularMidpointDelta;
    }
  }

  let ctcMidpointDelta = 0;
  const sch8812 = computed.forms.schedule8812;
  if (regularMidpointDelta !== 0 && sch8812 !== undefined) {
    const creditAfterPhaseout = sch8812.creditAfterPhaseoutDollars;
    const line18 =
      f1040.line18TaxPlusSchedule2 ?? f1040.line16Tax + (f1040.line17Schedule2PartITax ?? 0);
    const taxirCap = Math.max(0, line18 - ftc);
    const contCap = Math.max(0, line18 - regularMidpointDelta - amtMidpointDelta - ftc);
    ctcMidpointDelta =
      Math.min(creditAfterPhaseout, taxirCap) - Math.min(creditAfterPhaseout, contCap);
  }

  const totalTaxMidpointDelta = wholeDollars(
    regularMidpointDelta + amtMidpointDelta - ctcMidpointDelta
  );

  const pairs: ReadonlyArray<
    readonly [OracleReconciliationLineId, WholeDollars, WholeDollars, WholeDollars | undefined]
  > = [
    ['agi', f1040.line11AdjustedGrossIncome, oracleOutput.agiDollars, undefined],
    [
      'standardDeduction',
      f1040.line14TotalDeductions,
      oracleOutput.standardDeductionDollars,
      undefined,
    ],
    ['taxableIncome', f1040.line15TaxableIncome, oracleOutput.taxableIncomeDollars, undefined],
    ['regularTax', f1040.line16Tax, oracleOutput.regularTaxDollars, regularMidpointDelta],
    ['totalTax', f1040.line24TotalTax, oracleOutput.totalTaxDollars, totalTaxMidpointDelta],
  ];

  const reconciliations = pairs.map(([lineId, actualDollars, oracleDollars, midpointOverride]) =>
    reconcileOracleDelta({
      lineId,
      actualDollars,
      oracleDollars,
      taxableIncomeDollars: f1040.line15TaxableIncome,
      filingStatus: status,
      ruleset,
      preferentialIncomeDollars: prefIncome,
      midpointDeltaOverride: midpointOverride,
      registeredGap: registeredGaps?.[lineId],
    })
  );

  return {
    engineId: oracleOutput.engineId,
    skipped: false,
    oracleOutput,
    reconciliations,
    allReconciled: reconciliations.every((r) => r.reconciled),
  };
}

/**
 * Compares a `@taxir/calc` output against an `OpenOracleDriver` and runs
 * `reconcileOracleDelta` across AGI, Deductions (Line 14), Taxable Income (Line 15),
 * Regular Tax (Line 16), and Total Tax (Line 24).
 * Skips cleanly when the driver is unavailable or does not support `input.taxYear`.
 */
export async function runDifferentialOracleComparison(params: {
  readonly input: TaxIRReturnInput;
  readonly computed: ComputedFederalReturn;
  readonly driver: OpenOracleDriver;
  readonly registeredGaps?: Readonly<
    Partial<Record<OracleReconciliationLineId, RegisteredUpstreamProvisionGap>>
  >;
}): Promise<DifferentialComparisonResult> {
  const { input, computed, driver, registeredGaps } = params;

  if (!driver.supportedTaxYears.includes(input.taxYear)) {
    return {
      engineId: driver.engineId,
      skipped: true,
      skipReason: `Driver "${driver.engineId}" supports [${driver.supportedTaxYears.join(', ')}], skipping TY ${input.taxYear}`,
      reconciliations: [],
      allReconciled: true,
    };
  }

  const availability = await driver.checkAvailability();
  if (!availability.available) {
    return {
      engineId: driver.engineId,
      skipped: true,
      skipReason: availability.reason ?? 'Driver unavailable',
      reconciliations: [],
      allReconciled: true,
    };
  }

  const oracleOutput = await driver.evaluateReturn(input);
  return reconcileComputedAgainstOracleOutput({
    input,
    computed,
    oracleOutput,
    registeredGaps,
  });
}

/**
 * Evaluates a batch of returns against an `OpenOracleDriver` in a SINGLE subprocess
 * invocation (when `driver.evaluateBatch` is implemented) and reconciles every case
 * via the Explainable Delta Registry.
 */
export async function runDifferentialOracleBatchComparison(params: {
  readonly cases: readonly DifferentialBatchCaseInput[];
  readonly driver: OpenOracleDriver;
}): Promise<DifferentialBatchComparisonResult> {
  const { cases, driver } = params;
  const availability = await driver.checkAvailability();

  if (!availability.available) {
    return {
      engineId: driver.engineId,
      availability,
      skipped: true,
      skipReason: availability.reason ?? 'Driver unavailable',
      results: cases.map((c) => ({
        id: c.id,
        engineId: driver.engineId,
        skipped: true,
        skipReason: availability.reason ?? 'Driver unavailable',
        reconciliations: [],
        allReconciled: true,
      })),
      allReconciled: true,
    };
  }

  const eligibleIndices: number[] = [];
  const eligibleInputs: TaxIRReturnInput[] = [];
  cases.forEach((c, idx) => {
    if (driver.supportedTaxYears.includes(c.input.taxYear)) {
      eligibleIndices.push(idx);
      eligibleInputs.push(c.input);
    }
  });

  const batchOutputs: readonly OracleEvaluationOutput[] =
    eligibleInputs.length === 0
      ? []
      : driver.evaluateBatch !== undefined
        ? await driver.evaluateBatch(eligibleInputs)
        : await Promise.all(eligibleInputs.map((inp) => driver.evaluateReturn(inp)));

  const outputByIndex = new Map<number, OracleEvaluationOutput>();
  eligibleIndices.forEach((caseIdx, batchIdx) => {
    const out = batchOutputs[batchIdx];
    if (out !== undefined) {
      outputByIndex.set(caseIdx, out);
    }
  });

  const results: DifferentialBatchCaseResult[] = cases.map((c, idx) => {
    if (!driver.supportedTaxYears.includes(c.input.taxYear)) {
      return {
        id: c.id,
        engineId: driver.engineId,
        skipped: true,
        skipReason: `Driver "${driver.engineId}" supports [${driver.supportedTaxYears.join(', ')}], skipping TY ${c.input.taxYear}`,
        reconciliations: [],
        allReconciled: true,
      };
    }

    const oracleOutput = outputByIndex.get(idx);
    if (!oracleOutput) {
      throw new Error(`Missing batch oracle output for case "${c.id}"`);
    }

    return {
      id: c.id,
      ...reconcileComputedAgainstOracleOutput({
        input: c.input,
        computed: c.computed,
        oracleOutput,
        registeredGaps: c.registeredGaps,
      }),
    };
  });

  return {
    engineId: driver.engineId,
    availability,
    skipped: false,
    results,
    allReconciled: results.every((r) => r.allReconciled),
  };
}
