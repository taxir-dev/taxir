import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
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
  type FilingStatus,
  type TaxIRReturnInput,
  type TaxYear,
  type WholeDollars,
} from '@taxir/core';
import {
  computeContinuousBracketTaxDollars,
  computeQdcgtwTaxDollars,
  reconcileOracleDelta,
  type OracleReconciliationLineId,
  type OracleReconciliationResult,
  type RegisteredUpstreamProvisionGap,
} from './explainable-deltas.js';

const execFileAsync = promisify(execFile);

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
  readonly rawMetadata?: Readonly<Record<string, number | string | boolean>>;
}

/** Pluggable differential oracle driver contract. */
export interface OpenOracleDriver {
  readonly engineId: OpenOracleEngineId;
  readonly supportedTaxYears: readonly TaxYear[];
  checkAvailability(): Promise<OracleAvailability>;
  evaluateReturn(input: TaxIRReturnInput): Promise<OracleEvaluationOutput>;
}

/** Options for Python-backed local oracle runners (`policyengine-us` / `policyengine-taxsim`). */
export interface PythonOracleOptions {
  readonly pythonBin?: string;
  readonly timeoutMs?: number;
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
    case '24_to_54':
      return 35;
    case '55_to_64':
      return 60;
    case '65_or_older':
      return 70;
    default:
      return 35;
  }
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

function computeTier0OnlyStandardDeductionDollars(
  input: TaxIRReturnInput
): WholeDollars {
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
    return wholeDollars(Math.min(base, Math.max(depMin, w2Wages + depAddon)) + conditionCount * perCondition);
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
    const span = wholeDollarsFromBigInt(roundRationalHalfUp(BigInt(baseExemption) * 10_000n, BigInt(phaseoutBps)));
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
        totalTaxDollars: wholeDollars(regularTaxDollars + amtTaxDollars + niitTaxDollars),
      };
    },
  };
}

async function probePythonModule(
  pythonBin: string,
  moduleName: string,
  timeoutMs: number
): Promise<{ ok: true; version: string } | { ok: false; reason: string }> {
  const probeScript = [
    'import importlib.util, importlib.metadata',
    `spec = importlib.util.find_spec(${JSON.stringify(moduleName)})`,
    'if spec is None:',
    '    raise SystemExit(3)',
    'try:',
    `    print(importlib.metadata.version(${JSON.stringify(moduleName.replace(/_/g, '-'))}))`,
    'except Exception:',
    '    print("installed")',
  ].join('\n');

  try {
    const { stdout } = await execFileAsync(pythonBin, ['-c', probeScript], {
      timeout: timeoutMs,
    });
    return { ok: true, version: stdout.trim() || 'installed' };
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stderr?: string };
    if (err.code === 'ENOENT') {
      return { ok: false, reason: `Python binary "${pythonBin}" not found` };
    }
    return {
      ok: false,
      reason: `Python module "${moduleName}" not installed (${err.message})`,
    };
  }
}

async function runPythonJsonScript(
  pythonBin: string,
  script: string,
  payload: unknown,
  timeoutMs: number
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonBin, ['-c', script], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Python oracle timed out after ${timeoutMs}ms`));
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
      if (code !== 0) {
        reject(new Error(`Python oracle exited with code ${code}: ${stderr.trim()}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout.trim()) as Record<string, unknown>);
      } catch (parseErr) {
        reject(
          new Error(
            `Failed to parse Python oracle JSON output: ${(parseErr as Error).message}; raw=${stdout}`
          )
        );
      }
    });

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

function buildPolicyEngineSituation(input: TaxIRReturnInput): Record<string, unknown> {
  const year = String(input.taxYear);
  const wagesDollars = roundCentsToDollars(
    sumCentsList(input.income.w2.map((w) => w.box1WagesCents))
  );
  const taxpayerWagesDollars = roundCentsToDollars(
    sumCentsList(
      input.income.w2.filter((w) => w.owner === 'TAXPAYER').map((w) => w.box1WagesCents)
    )
  );
  const spouseWagesDollars = roundCentsToDollars(
    sumCentsList(input.income.w2.filter((w) => w.owner === 'SPOUSE').map((w) => w.box1WagesCents))
  );
  const intDollars = roundCentsToDollars(
    sumCentsList(input.income.interest1099.map((i) => i.box1InterestIncomeCents))
  );
  const ordDivDollars = roundCentsToDollars(
    sumCentsList(input.income.dividends1099.map((d) => d.box1aOrdinaryDividendsCents))
  );
  const qualDivDollars = roundCentsToDollars(
    sumCentsList(input.income.dividends1099.map((d) => d.box1bQualifiedDividendsCents))
  );
  const capGainDistDollars = roundCentsToDollars(
    sumCentsList(input.income.dividends1099.map((d) => d.box2aTotalCapitalGainDistributionsCents))
  );
  const nonQualDivDollars = Math.max(0, ordDivDollars - qualDivDollars);

  const hasSpouse = input.header.filingStatus === 'MFJ';
  const people: Record<string, unknown> = {
    taxpayer: {
      age: { [year]: ageFromBand(input.header.taxpayerAgeBand) },
      is_blind: { [year]: input.header.isBlind },
      is_tax_unit_dependent: { [year]: input.header.canBeClaimedAsDependent },
      employment_income: { [year]: hasSpouse ? taxpayerWagesDollars : wagesDollars },
      taxable_interest_income: { [year]: intDollars },
      qualified_dividend_income: { [year]: qualDivDollars },
      non_qualified_dividend_income: { [year]: nonQualDivDollars },
      long_term_capital_gains: { [year]: capGainDistDollars },
    },
  };
  const members = ['taxpayer'];

  if (hasSpouse) {
    people.spouse = {
      age: { [year]: ageFromBand(input.header.spouseAgeBand) },
      is_blind: { [year]: input.header.spouseIsBlind },
      employment_income: { [year]: spouseWagesDollars },
    };
    members.push('spouse');
  }

  return {
    people,
    tax_units: {
      tax_unit: {
        members,
        filing_status: { [year]: input.header.filingStatus },
        ...(input.header.filingStatus === 'MFS' && input.header.spouseItemizes
          ? { spouse_itemizes: { [year]: true } }
          : {}),
      },
    },
    spm_units: { spm_unit: { members } },
    households: { household: { members, state_code: { [year]: 'TX' } } },
    marital_units: { marital_unit: { members } },
    families: { family: { members } },
  };
}

/**
 * Optional local `policyengine-us` Python oracle adapter.
 * Auto-detects availability cleanly via `checkAvailability()` so offline CI never breaks.
 */
export function createPolicyEngineUsDriver(options: PythonOracleOptions = {}): OpenOracleDriver {
  const pythonBin = options.pythonBin ?? 'python3';
  const timeoutMs = options.timeoutMs ?? 20_000;

  return {
    engineId: 'policyengine-us',
    supportedTaxYears: [2025],
    async checkAvailability(): Promise<OracleAvailability> {
      const probe = await probePythonModule(pythonBin, 'policyengine_us', Math.min(timeoutMs, 5_000));
      if (!probe.ok) {
        return {
          available: false,
          engineId: 'policyengine-us',
          reason: probe.reason,
        };
      }
      return {
        available: true,
        engineId: 'policyengine-us',
        version: probe.version,
      };
    },
    async evaluateReturn(input: TaxIRReturnInput): Promise<OracleEvaluationOutput> {
      const avail = await this.checkAvailability();
      if (!avail.available) {
        throw new OracleUnavailableError('policyengine-us', avail.reason ?? 'module missing');
      }
      const script = [
        'import json, sys',
        'from policyengine_us import Simulation',
        'req = json.load(sys.stdin)',
        'yr = str(req["taxYear"])',
        'sim = Simulation(situation=req["situation"])',
        'def val(var): return int(round(float(sim.calculate(var, yr)[0])))',
        'print(json.dumps({',
        '  "agiDollars": val("adjusted_gross_income"),',
        '  "standardDeductionDollars": val("standard_deduction"),',
        '  "taxableIncomeDollars": val("taxable_income"),',
        '  "regularTaxDollars": val("income_tax_before_credits"),',
        '  "totalTaxDollars": val("income_tax")',
        '}))',
      ].join('\n');

      const out = await runPythonJsonScript(
        pythonBin,
        script,
        { taxYear: input.taxYear, situation: buildPolicyEngineSituation(input) },
        timeoutMs
      );

      return {
        engineId: 'policyengine-us',
        taxYear: input.taxYear,
        agiDollars: wholeDollars(Number(out.agiDollars ?? 0)),
        standardDeductionDollars: wholeDollars(Number(out.standardDeductionDollars ?? 0)),
        taxableIncomeDollars: wholeDollars(Number(out.taxableIncomeDollars ?? 0)),
        regularTaxDollars: wholeDollars(Number(out.regularTaxDollars ?? 0)),
        totalTaxDollars: wholeDollars(Number(out.totalTaxDollars ?? 0)),
      };
    },
  };
}

function toTaxsimMstat(status: FilingStatus): number {
  switch (status) {
    case 'MFJ':
    case 'QSS':
      return 2;
    case 'MFS':
      return 3;
    case 'HOH':
      return 4;
    case 'SINGLE':
    default:
      return 1;
  }
}

/**
 * Optional local `policyengine-taxsim` Python oracle adapter.
 * Auto-detects availability cleanly via `checkAvailability()` so offline CI never breaks.
 */
export function createPolicyEngineTaxsimDriver(options: PythonOracleOptions = {}): OpenOracleDriver {
  const pythonBin = options.pythonBin ?? 'python3';
  const timeoutMs = options.timeoutMs ?? 20_000;

  return {
    engineId: 'policyengine-taxsim',
    supportedTaxYears: [2025],
    async checkAvailability(): Promise<OracleAvailability> {
      const probe = await probePythonModule(
        pythonBin,
        'policyengine_taxsim',
        Math.min(timeoutMs, 5_000)
      );
      if (!probe.ok) {
        return {
          available: false,
          engineId: 'policyengine-taxsim',
          reason: probe.reason,
        };
      }
      return {
        available: true,
        engineId: 'policyengine-taxsim',
        version: probe.version,
      };
    },
    async evaluateReturn(input: TaxIRReturnInput): Promise<OracleEvaluationOutput> {
      const avail = await this.checkAvailability();
      if (!avail.available) {
        throw new OracleUnavailableError('policyengine-taxsim', avail.reason ?? 'module missing');
      }

      const taxpayerWages = roundCentsToDollars(
        sumCentsList(
          input.income.w2.filter((w) => w.owner === 'TAXPAYER').map((w) => w.box1WagesCents)
        )
      );
      const spouseWages = roundCentsToDollars(
        sumCentsList(input.income.w2.filter((w) => w.owner === 'SPOUSE').map((w) => w.box1WagesCents))
      );
      const intDollars = roundCentsToDollars(
        sumCentsList(input.income.interest1099.map((i) => i.box1InterestIncomeCents))
      );
      const ordDivDollars = roundCentsToDollars(
        sumCentsList(input.income.dividends1099.map((d) => d.box1aOrdinaryDividendsCents))
      );
      const capGainDistDollars = roundCentsToDollars(
        sumCentsList(
          input.income.dividends1099.map((d) => d.box2aTotalCapitalGainDistributionsCents)
        )
      );

      const taxsimRow = {
        taxsimid: 1,
        year: input.taxYear,
        state: 0,
        mstat: toTaxsimMstat(input.header.filingStatus),
        page: ageFromBand(input.header.taxpayerAgeBand),
        sage: input.header.filingStatus === 'MFJ' ? ageFromBand(input.header.spouseAgeBand) : 0,
        pwages: taxpayerWages,
        swages: input.header.filingStatus === 'MFJ' ? spouseWages : 0,
        intrec: intDollars,
        dividends: ordDivDollars,
        ltcg: capGainDistDollars,
      };

      const script = [
        'import json, sys',
        'import pandas as pd',
        'from policyengine_taxsim import policyengine_taxsim',
        'row = json.load(sys.stdin)',
        'df = policyengine_taxsim(pd.DataFrame([row]))',
        'rec = df.iloc[0].to_dict()',
        'print(json.dumps({',
        '  "agiDollars": int(round(float(rec.get("v10", 0)))),',
        '  "standardDeductionDollars": int(round(float(rec.get("v13", 0)))),',
        '  "taxableIncomeDollars": int(round(float(rec.get("v18", 0)))),',
        '  "regularTaxDollars": int(round(float(rec.get("fiitax", 0)))),',
        '  "totalTaxDollars": int(round(float(rec.get("fiitax", 0))))',
        '}))',
      ].join('\n');

      const out = await runPythonJsonScript(pythonBin, script, taxsimRow, timeoutMs);

      return {
        engineId: 'policyengine-taxsim',
        taxYear: input.taxYear,
        agiDollars: wholeDollars(Number(out.agiDollars ?? 0)),
        standardDeductionDollars: wholeDollars(Number(out.standardDeductionDollars ?? 0)),
        taxableIncomeDollars: wholeDollars(Number(out.taxableIncomeDollars ?? 0)),
        regularTaxDollars: wholeDollars(Number(out.regularTaxDollars ?? 0)),
        totalTaxDollars: wholeDollars(Number(out.totalTaxDollars ?? 0)),
      };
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

/**
 * Compares a `@taxir/calc` output against an `OpenOracleDriver` and runs
 * `reconcileOracleDelta` across AGI, Deductions, Taxable Income, Regular Tax, and Total Tax.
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
  const ruleset = getRuleset(input.taxYear);
  const f1040 = computed.forms.f1040;
  const prefIncome = wholeDollars(
    f1040.line3aQualifiedDividends + Math.max(0, f1040.line7aCapitalGainDistributions)
  );

  const pairs: ReadonlyArray<
    readonly [OracleReconciliationLineId, WholeDollars, WholeDollars]
  > = [
    ['agi', f1040.line11AdjustedGrossIncome, oracleOutput.agiDollars],
    ['standardDeduction', f1040.line14TotalDeductions, oracleOutput.standardDeductionDollars],
    ['taxableIncome', f1040.line15TaxableIncome, oracleOutput.taxableIncomeDollars],
    ['regularTax', f1040.line16Tax, oracleOutput.regularTaxDollars],
    ['totalTax', f1040.line24TotalTax, oracleOutput.totalTaxDollars],
  ];

  const amtAbsorbsMidpointDelta = (f1040.line17Schedule2PartITax ?? 0) > 0;
  const reconciliations = pairs.map(([lineId, actualDollars, oracleDollars]) =>
    reconcileOracleDelta({
      lineId,
      actualDollars,
      oracleDollars,
      taxableIncomeDollars:
        lineId === 'totalTax' && amtAbsorbsMidpointDelta
          ? wholeDollars(0)
          : f1040.line15TaxableIncome,
      filingStatus: input.header.filingStatus,
      ruleset,
      preferentialIncomeDollars:
        lineId === 'totalTax' && amtAbsorbsMidpointDelta ? wholeDollars(0) : prefIncome,
      registeredGap: registeredGaps?.[lineId],
    })
  );

  return {
    engineId: driver.engineId,
    skipped: false,
    oracleOutput,
    reconciliations,
    allReconciled: reconciliations.every((r) => r.reconciled),
  };
}
