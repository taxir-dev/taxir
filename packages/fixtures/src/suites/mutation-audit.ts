import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  cents,
  getRuleset,
  maxDollars,
  rateBps,
  roundCentsToDollars,
  subDollars,
  TaxIRReturnInputSchema,
  wholeDollars,
  ZERO_CENTS,
  ZERO_DOLLARS,
  type TaxIRReturnInput,
  type TaxYearRuleset,
  type WholeDollars,
} from '@taxir/core';
import {
  computeForm8889Tier1,
  computeForm8949Tier1,
  computeForm8995Tier1,
  computePass3DeductionsTier1,
  computeQdcgtw,
  computeRegularTax,
  computeSchedule1APartVTier1,
  computeSchedule3Tier0,
  computeSchedule8812Tier1,
  computeScheduleATier1,
  computeScheduleCTier1,
  computeScheduleDTaxWorksheet,
  computeScheduleDTier1,
  computeScheduleSETier1,
} from '@taxir/calc';
import { ALL_STRATUM_1_CASES, type Stratum1GoldenCase } from '../golden/stratum-1-tier0.js';
import { ALL_STRATUM_2_CASES } from '../golden/stratum-2-obbba.js';
import { ALL_STRATUM_3_CASES } from '../golden/stratum-3-se-qbi-credits.js';
import {
  STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS,
  STRATUM_4A_VARIANT_CASES,
} from '../golden/stratum-4a-investments.js';
import { ALL_STRATUM_6_CASES } from '../golden/stratum-6-guardrails.js';

const ALL_STRATUM_4A_CASES = [
  ...STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS,
  ...STRATUM_4A_VARIANT_CASES,
] as const;

/** Classification of a targeted Tier 0–1 critical-boundary mutant. */
export type MutationCategory =
  | 'OPERATOR_CALC'
  | 'OPERATOR_LINT'
  | 'RULESET_TIER0'
  | 'RULESET_TIER1';

/** Result of evaluating a single programmatic mutant against the Tier 0–1 golden corpus. */
export interface MutantExecutionResult {
  readonly id: string;
  readonly category: MutationCategory;
  readonly target: string;
  readonly description: string;
  readonly killed: boolean;
  readonly killReason?: string;
}

/** Summary report emitted by `runTier01MutationAudit`. */
export interface MutationAuditReport {
  readonly totalMutants: number;
  readonly killedMutants: number;
  readonly survivedMutants: number;
  /** Fraction in `[0, 1]`. */
  readonly killScore: number;
  /** Percentage in `[0, 100]` rounded to 2 decimal places. */
  readonly killScorePct: number;
  readonly durationMs: number;
  readonly survivedIds: readonly string[];
  readonly results: readonly MutantExecutionResult[];
}

export interface MutationAuditOptions {
  /** Minimum required kill score in `[0, 1]` (default `0.90` per Wave 3 gate). */
  readonly minKillScore?: number;
  /** When true, throws an Error if `killScore < minKillScore`. */
  readonly throwOnBelowThreshold?: boolean;
}

function deepCloneRuleset(ruleset: TaxYearRuleset): TaxYearRuleset {
  return structuredClone(ruleset);
}

function rewriteImportsForDataEsm(source: string, moduleUrl: string): string {
  return source.replace(
    /(from\s+['"]|import\s*\(\s*['"])([^'"]+)(['"])/g,
    (_full, prefix: string, specifier: string, suffix: string) => {
      if (specifier.startsWith('.')) {
        return `${prefix}${new URL(specifier, moduleUrl).href}${suffix}`;
      }
      if (specifier.startsWith('@taxir/')) {
        return `${prefix}${import.meta.resolve(specifier)}${suffix}`;
      }
      return `${prefix}${specifier}${suffix}`;
    }
  );
}

async function importMutatedDistModule<T>(
  packageEntry: '@taxir/calc' | '@taxir/lint',
  relativeDistPath: string,
  searchText: string,
  replaceText: string
): Promise<T> {
  const pkgIndexUrl = import.meta.resolve(packageEntry);
  const targetUrl = new URL(relativeDistPath, pkgIndexUrl).href;
  const original = readFileSync(fileURLToPath(targetUrl), 'utf8');
  if (!original.includes(searchText)) {
    throw new Error(
      `Mutation target snippet not found in ${relativeDistPath}: ${JSON.stringify(searchText)}`
    );
  }
  const mutated = original.replace(searchText, replaceText);
  if (mutated === original) {
    throw new Error(`No-op mutation in ${relativeDistPath}`);
  }
  const rewritten = rewriteImportsForDataEsm(mutated, targetUrl);
  const dataUrl = `data:text/javascript;base64,${Buffer.from(rewritten, 'utf8').toString('base64')}`;
  return (await import(/* @vite-ignore */ dataUrl)) as T;
}

function sumInputW2WagesDollars(input: TaxIRReturnInput): WholeDollars {
  let total = 0n;
  for (const w of input.income.w2) {
    total += BigInt(w.box1WagesCents);
  }
  return roundCentsToDollars(cents(Number(total)));
}

function evaluateStratum1AgainstCalc(
  item: Stratum1GoldenCase,
  rulesetOverride?: TaxYearRuleset,
  regularTaxFn: typeof computeRegularTax = computeRegularTax,
  schedule3Fn: typeof computeSchedule3Tier0 = computeSchedule3Tier0
): string | null {
  const ruleset = rulesetOverride ?? getRuleset(item.taxYear);
  const f = item.expected.f1040;
  const status = item.input.header.filingStatus;

  const pass3 = computePass3DeductionsTier1({
    input: item.input,
    ruleset,
    agiDollars: f.line11AdjustedGrossIncome,
    magiDollars: f.line11AdjustedGrossIncome,
    earnedIncomeDollars: sumInputW2WagesDollars(item.input),
  });
  if (pass3.line12eDeductionDollars !== f.line12eStandardDeduction) {
    return `${item.id}: line12e ${pass3.line12eDeductionDollars} !== ${f.line12eStandardDeduction}`;
  }
  if (pass3.line12fNonItemizerCharitableDollars !== f.line12fNonItemizerCharitableDeduction) {
    return `${item.id}: line12f ${pass3.line12fNonItemizerCharitableDollars} !== ${f.line12fNonItemizerCharitableDeduction}`;
  }
  if (pass3.line13aSchedule1APartVDollars !== (f.line13aSchedule1APartV ?? 0)) {
    return `${item.id}: line13a ${pass3.line13aSchedule1APartVDollars} !== ${f.line13aSchedule1APartV ?? 0}`;
  }

  const ti = maxDollars(ZERO_DOLLARS, subDollars(f.line11AdjustedGrossIncome, pass3.line14TotalDeductionsDollars));
  if (ti !== f.line15TaxableIncome) {
    return `${item.id}: line15 ${ti} !== ${f.line15TaxableIncome}`;
  }

  const prefCapGain = maxDollars(ZERO_DOLLARS, f.line7aCapitalGainDistributions);
  if (ti > 0 && (f.line3aQualifiedDividends > 0 || prefCapGain > 0)) {
    const q = computeQdcgtw({
      taxableIncomeDollars: ti,
      qualifiedDividendsDollars: f.line3aQualifiedDividends,
      capitalGainDistributionsDollars: prefCapGain,
      filingStatus: status,
      ruleset,
    });
    if (q.line25FinalTaxDollars !== f.line16Tax) {
      return `${item.id}: qdcgtw tax ${q.line25FinalTaxDollars} !== ${f.line16Tax}`;
    }
  } else {
    const reg = regularTaxFn(ti, status, ruleset);
    if (reg.method !== f.taxComputationMethod) {
      return `${item.id}: taxMethod ${reg.method} !== ${f.taxComputationMethod}`;
    }
    if (reg.taxDollars !== f.line16Tax) {
      return `${item.id}: regular tax ${reg.taxDollars} !== ${f.line16Tax}`;
    }
  }

  const s3 = schedule3Fn({
    w2s: item.input.income.w2,
    extensionPaymentCents: item.input.payments.extensionPaymentCents,
    ruleset,
    roundingMode: 'irs_whole_dollar',
  });
  if (
    s3.schedule3.line11ExcessSocialSecurityWithheldDollars !==
    item.expected.schedule3.line11ExcessSocialSecurityWithheldDollars
  ) {
    return `${item.id}: sch3 line11 ${s3.schedule3.line11ExcessSocialSecurityWithheldDollars} !== ${item.expected.schedule3.line11ExcessSocialSecurityWithheldDollars}`;
  }

  return null;
}

function checkStratum1Corpus(
  taxYearFilter?: 2025 | 2026,
  rulesetOverride?: TaxYearRuleset,
  regularTaxFn?: typeof computeRegularTax,
  schedule3Fn?: typeof computeSchedule3Tier0
): string | null {
  for (const item of ALL_STRATUM_1_CASES) {
    if (taxYearFilter !== undefined && item.taxYear !== taxYearFilter) continue;
    const mismatch = evaluateStratum1AgainstCalc(item, rulesetOverride, regularTaxFn, schedule3Fn);
    if (mismatch !== null) return mismatch;
  }
  return null;
}

function checkStratum2Corpus(
  taxYearFilter?: 2025 | 2026,
  rulesetOverride?: TaxYearRuleset,
  pass3Fn: typeof computePass3DeductionsTier1 = computePass3DeductionsTier1,
  schAFn: typeof computeScheduleATier1 = computeScheduleATier1,
  seniorFn: typeof computeSchedule1APartVTier1 = computeSchedule1APartVTier1
): string | null {
  for (const item of ALL_STRATUM_2_CASES) {
    if (taxYearFilter !== undefined && item.taxYear !== taxYearFilter) continue;
    const ruleset = rulesetOverride ?? getRuleset(item.taxYear);
    const senior = seniorFn(item.input, ruleset, item.magiDollars);
    if (senior.allowableSeniorDeductionDollars !== item.expected.schedule1APartV.allowableSeniorDeductionDollars) {
      return `${item.id}: senior ${senior.allowableSeniorDeductionDollars} !== ${item.expected.schedule1APartV.allowableSeniorDeductionDollars}`;
    }
    const pass3 = pass3Fn({
      input: item.input,
      ruleset,
      agiDollars: item.agiDollars,
      magiDollars: item.magiDollars,
      form2555ExcludedDollars: item.form2555ExcludedDollars,
    });
    if (pass3.line14TotalDeductionsDollars !== item.expected.pass3.line14TotalDeductionsDollars) {
      return `${item.id}: pass3 line14 ${pass3.line14TotalDeductionsDollars} !== ${item.expected.pass3.line14TotalDeductionsDollars}`;
    }
    if (pass3.selectedMethod !== item.expected.pass3.selectedMethod) {
      return `${item.id}: pass3 method ${pass3.selectedMethod} !== ${item.expected.pass3.selectedMethod}`;
    }
    if (pass3.scheduleA.charitableCarryforwardDollars !== item.expected.scheduleA.charitableCarryforwardDollars) {
      return `${item.id}: schA charitableCarryforward ${pass3.scheduleA.charitableCarryforwardDollars} !== ${item.expected.scheduleA.charitableCarryforwardDollars}`;
    }
    if (senior.allowableSeniorDeductionDollars === 0) {
      const directA = schAFn(
        item.input,
        ruleset,
        item.agiDollars,
        item.magiDollars,
        item.agiDollars,
        item.form2555ExcludedDollars
      );
      if (directA.finalItemizedDeductionsDollars !== item.expected.scheduleA.finalItemizedDeductionsDollars) {
        return `${item.id}: direct schA final ${directA.finalItemizedDeductionsDollars} !== ${item.expected.scheduleA.finalItemizedDeductionsDollars}`;
      }
      if (directA.effectiveSaltCapDollars !== item.expected.scheduleA.effectiveSaltCapDollars) {
        return `${item.id}: direct schA saltCap ${directA.effectiveSaltCapDollars} !== ${item.expected.scheduleA.effectiveSaltCapDollars}`;
      }
      if (directA.charitableCarryforwardDollars !== item.expected.scheduleA.charitableCarryforwardDollars) {
        return `${item.id}: direct schA carryforward ${directA.charitableCarryforwardDollars} !== ${item.expected.scheduleA.charitableCarryforwardDollars}`;
      }
    }
  }
  return null;
}

function checkStratum3Corpus(
  taxYearFilter?: 2025 | 2026,
  rulesetOverride?: TaxYearRuleset,
  schCFn: typeof computeScheduleCTier1 = computeScheduleCTier1,
  schSeFn: typeof computeScheduleSETier1 = computeScheduleSETier1,
  f8995Fn: typeof computeForm8995Tier1 = computeForm8995Tier1,
  sch8812Fn: typeof computeSchedule8812Tier1 = computeSchedule8812Tier1,
  f8889Fn: typeof computeForm8889Tier1 = computeForm8889Tier1
): string | null {
  for (const item of ALL_STRATUM_3_CASES) {
    if (taxYearFilter !== undefined && item.taxYear !== taxYearFilter) continue;
    const ruleset = rulesetOverride ?? getRuleset(item.taxYear);
    const schC = schCFn(item.input, ruleset);
    if (item.expected.scheduleC && schC.totalNetProfitOrLossDollars !== item.expected.scheduleC.totalNetProfitOrLossDollars) {
      return `${item.id}: schC ${schC.totalNetProfitOrLossDollars} !== ${item.expected.scheduleC.totalNetProfitOrLossDollars}`;
    }
    const schSE = schSeFn(item.input, ruleset, schC);
    if (item.expected.scheduleSE) {
      if (schSE.totalSelfEmploymentTaxDollars !== item.expected.scheduleSE.totalSelfEmploymentTaxDollars) {
        return `${item.id}: schSE tax ${schSE.totalSelfEmploymentTaxDollars} !== ${item.expected.scheduleSE.totalSelfEmploymentTaxDollars}`;
      }
      if (schSE.sepContributionDeductionDollars !== item.expected.scheduleSE.sepContributionDeductionDollars) {
        return `${item.id}: schSE sep ${schSE.sepContributionDeductionDollars} !== ${item.expected.scheduleSE.sepContributionDeductionDollars}`;
      }
    }
    if (item.expected.form8995 && item.expected.form8995Input) {
      const qbi = f8995Fn(
        item.input,
        ruleset,
        schC,
        schSE,
        item.expected.form8995Input.taxableIncomeBeforeQbiDollars,
        item.expected.form8995Input.netCapitalGainDollars
      );
      if (
        qbi.formUsed !== item.expected.form8995.formUsed ||
        qbi.qbiDeductionDollars !== item.expected.form8995.qbiDeductionDollars ||
        qbi.activeMinimumApplied !== item.expected.form8995.activeMinimumApplied
      ) {
        return `${item.id}: form8995 mismatch (${qbi.formUsed}, ${qbi.qbiDeductionDollars}, ${qbi.activeMinimumApplied})`;
      }
    }
    if (item.expected.schedule8812 && item.expected.schedule8812Input) {
      const c = item.expected.schedule8812Input;
      const ctc = sch8812Fn(
        item.input,
        ruleset,
        c.agiDollars,
        c.earnedIncomeDollars,
        c.regularTaxAfterFtcDollars,
        c.claimsForm2555
      );
      if (
        ctc.nonrefundableCreditLine19Dollars !== item.expected.schedule8812.nonrefundableCreditLine19Dollars ||
        ctc.additionalChildTaxCreditLine28Dollars !== item.expected.schedule8812.additionalChildTaxCreditLine28Dollars
      ) {
        return `${item.id}: sch8812 mismatch (${ctc.nonrefundableCreditLine19Dollars}/${ctc.additionalChildTaxCreditLine28Dollars})`;
      }
    }
    if (item.expected.form8889) {
      const hsa = f8889Fn(item.input, ruleset);
      if (
        hsa.totalAnnualLimitDollars !== item.expected.form8889.totalAnnualLimitDollars ||
        hsa.deductibleHsaContributionDollars !== item.expected.form8889.deductibleHsaContributionDollars ||
        hsa.excessContributionDollars !== item.expected.form8889.excessContributionDollars
      ) {
        return `${item.id}: f8889 mismatch (${hsa.totalAnnualLimitDollars}/${hsa.deductibleHsaContributionDollars}/${hsa.excessContributionDollars})`;
      }
    }
  }
  return null;
}

function checkStratum4aCorpus(
  taxYearFilter?: 2025 | 2026,
  rulesetOverride?: TaxYearRuleset,
  f8949Fn: typeof computeForm8949Tier1 = computeForm8949Tier1,
  schDFn: typeof computeScheduleDTier1 = computeScheduleDTier1
): string | null {
  for (const item of ALL_STRATUM_4A_CASES) {
    if (taxYearFilter !== undefined && item.taxYear !== taxYearFilter) continue;
    const ruleset = rulesetOverride ?? getRuleset(item.taxYear);
    const f8949 = f8949Fn(item.input, ruleset);
    if (f8949.requiresException2StatementPdf !== item.expected.expectedRequiresException2Pdf) {
      return `${item.id}: f8949 ex2 ${f8949.requiresException2StatementPdf} !== ${item.expected.expectedRequiresException2Pdf}`;
    }
    if (f8949.isAttached !== item.expected.form8949.isAttached) {
      return `${item.id}: f8949 isAttached ${f8949.isAttached} !== ${item.expected.form8949.isAttached}`;
    }
    if (f8949.boxes.length !== item.expected.form8949.boxes.length) {
      return `${item.id}: f8949 boxes count ${f8949.boxes.length} !== ${item.expected.form8949.boxes.length}`;
    }
    for (let i = 0; i < f8949.boxes.length; i++) {
      if (f8949.boxes[i]?.routingMode !== item.expected.form8949.boxes[i]?.routingMode) {
        return `${item.id}: f8949 box[${i}] routingMode ${f8949.boxes[i]?.routingMode} !== ${item.expected.form8949.boxes[i]?.routingMode}`;
      }
    }
    const schD = schDFn(item.input, ruleset, f8949.summary);
    if (
      schD.form1040Line7aCapitalGainOrLossDollars !== item.expected.scheduleD.form1040Line7aCapitalGainOrLossDollars ||
      schD.shortTermCarryoverOutDollars !== item.expected.scheduleD.shortTermCarryoverOutDollars ||
      schD.longTermCarryoverOutDollars !== item.expected.scheduleD.longTermCarryoverOutDollars ||
      schD.unrecapturedSec1250GainDollars !== item.expected.scheduleD.unrecapturedSec1250GainDollars ||
      schD.collectibles28PctGainDollars !== item.expected.scheduleD.collectibles28PctGainDollars
    ) {
      return `${item.id}: schD mismatch`;
    }
    if (item.expected.worksheetTaxDollars !== undefined) {
      const qd = roundCentsToDollars(
        cents(item.input.income.dividends1099.reduce((acc, d) => acc + d.box1bQualifiedDividendsCents, 0))
      );
      const ws = computeScheduleDTaxWorksheet({
        taxableIncomeDollars: item.expected.taxableIncomeDollars,
        qualifiedDividendsDollars: qd,
        scheduleDLine15Dollars: schD.netLongTermGainOrLossDollars,
        scheduleDLine16Dollars: schD.combinedNetGainOrLossDollars,
        scheduleDLine18Dollars: schD.collectibles28PctGainDollars,
        scheduleDLine19Dollars: schD.unrecapturedSec1250GainDollars,
        filingStatus: item.input.header.filingStatus,
        ruleset,
      });
      if (ws.line47FinalTaxDollars !== item.expected.worksheetTaxDollars) {
        return `${item.id}: schD worksheet tax ${ws.line47FinalTaxDollars} !== ${item.expected.worksheetTaxDollars}`;
      }
    }
  }
  return null;
}

/**
 * Executes the Tier 0–1 critical-boundary mutation audit suite across:
 * 1. Compiled `@taxir/calc` & `@taxir/lint` boundary-operator mutants (`<` vs `<=`, `>` vs `>=`, ceil vs floor, ordering)
 * 2. TY 2026 Tier 0–1 `TaxYearRuleset` boundary-threshold and rate mutants
 *
 * Evaluated against the real `@taxir/calc` engine and existing Strata 1, 2, 3, 4a, and 6 golden suites.
 */
export async function runTier01MutationAudit(
  options: MutationAuditOptions = {}
): Promise<MutationAuditReport> {
  const minKillScore = options.minKillScore ?? 0.9;
  const throwOnBelowThreshold = options.throwOnBelowThreshold ?? false;
  const startMs = performance.now();

  const results: MutantExecutionResult[] = [];
  const base2026 = getRuleset(2026);

  const recordResult = (
    id: string,
    category: MutationCategory,
    target: string,
    description: string,
    checkFn: () => string | null
  ) => {
    let mismatch: string | null;
    try {
      mismatch = checkFn();
    } catch (err) {
      if (err instanceof TypeError || err instanceof ReferenceError || err instanceof SyntaxError) {
        throw err;
      }
      mismatch = `threw: ${err instanceof Error ? err.message : String(err)}`;
    }
    results.push({
      id,
      category,
      target,
      description,
      killed: mismatch !== null,
      ...(mismatch !== null ? { killReason: mismatch } : {}),
    });
  };

  // --- PART 1: Compiled Source Operator Mutants (@taxir/calc & @taxir/lint) ---
  // M01: Tax Table < $100,000 vs <= $100,000
  {
    const mod = await importMutatedDistModule<{ computeRegularTax: typeof computeRegularTax }>(
      '@taxir/calc',
      './engine/tax-table.js',
      'if (validTi < ceiling) {',
      'if (validTi <= ceiling) {'
    );
    recordResult(
      'M01-OP-TAXTABLE-CLIFF',
      'OPERATOR_CALC',
      'engine/tax-table.js',
      'Mutate validTi < ceiling to validTi <= ceiling ($100,000 Tax Table cliff)',
      () => checkStratum1Corpus(undefined, undefined, mod.computeRegularTax)
    );
  }

  // M02: Tax Table $3,000 $25-vs-$50 step boundary (< 3000n vs <= 3000n)
  {
    const mod = await importMutatedDistModule<{ computeRegularTax: typeof computeRegularTax }>(
      '@taxir/calc',
      './engine/tax-table.js',
      'if (ti < 3000n) {',
      'if (ti <= 3000n) {'
    );
    recordResult(
      'M02-OP-TAXTABLE-3000-STEP',
      'OPERATOR_CALC',
      'engine/tax-table.js',
      'Mutate ti < 3000n to ti <= 3000n ($25 vs $50 Tax Table bracket step)',
      () => checkStratum1Corpus(undefined, undefined, mod.computeRegularTax)
    );
  }

  // M03: Schedule 3 multi-employer Excess SS >= 2 vs > 2
  {
    const mod = await importMutatedDistModule<{ computeSchedule3Tier0: typeof computeSchedule3Tier0 }>(
      '@taxir/calc',
      './forms/schedule3.js',
      'distinctEmployerCount >= 2',
      'distinctEmployerCount > 2'
    );
    recordResult(
      'M03-OP-SCH3-MULTI-EMP',
      'OPERATOR_CALC',
      'forms/schedule3.js',
      'Mutate distinctEmployerCount >= 2 to > 2 (2-employer Excess SS credit)',
      () => checkStratum1Corpus(undefined, undefined, undefined, mod.computeSchedule3Tier0)
    );
  }

  // M04: Form 8949 direct row limit (> directRowLimit vs >= directRowLimit at 25 lots)
  {
    const mod = await importMutatedDistModule<{ computeForm8949Tier1: typeof computeForm8949Tier1 }>(
      '@taxir/calc',
      './forms/f8949.js',
      'nonException1Lots.length > directRowLimit',
      'nonException1Lots.length >= directRowLimit'
    );
    recordResult(
      'M04-OP-F8949-25-ROWS',
      'OPERATOR_CALC',
      'forms/f8949.js',
      'Mutate nonException1Lots.length > directRowLimit to >= directRowLimit (S4A-02 exact 25 rows)',
      () => checkStratum4aCorpus(undefined, undefined, mod.computeForm8949Tier1)
    );
  }

  // M05: Form 8949 Exception 1 Box D bypass
  {
    const mod = await importMutatedDistModule<{ computeForm8949Tier1: typeof computeForm8949Tier1 }>(
      '@taxir/calc',
      './forms/f8949.js',
      "lot.boxCategory === 'A' || lot.boxCategory === 'D'",
      "lot.boxCategory === 'A'"
    );
    recordResult(
      'M05-OP-F8949-EX1-BOX-D',
      'OPERATOR_CALC',
      'forms/f8949.js',
      'Drop Box D from isForm8949Exception1Lot',
      () => checkStratum4aCorpus(undefined, undefined, mod.computeForm8949Tier1)
    );
  }

  // M06: Form 8995 vs 8995-A threshold (> vs >=)
  {
    const mod = await importMutatedDistModule<{ computeForm8995Tier1: typeof computeForm8995Tier1 }>(
      '@taxir/calc',
      './forms/f8995.js',
      'taxableIncomeBeforeQbiDollars > thresholdDollars',
      'taxableIncomeBeforeQbiDollars >= thresholdDollars'
    );
    recordResult(
      'M06-OP-F8995-THRESHOLD',
      'OPERATOR_CALC',
      'forms/f8995.js',
      'Mutate taxableIncomeBeforeQbiDollars > thresholdDollars to >= ($201,750 boundary)',
      () => checkStratum3Corpus(undefined, undefined, undefined, undefined, mod.computeForm8995Tier1)
    );
  }

  // M07: Form 8995 OBBBA active minimum QBI inverted comparison
  {
    const mod = await importMutatedDistModule<{ computeForm8995Tier1: typeof computeForm8995Tier1 }>(
      '@taxir/calc',
      './forms/f8995.js',
      'const activeMinimumApplied = qualifiesForActiveMin && cappedActiveMin > standardQbiDeductionDollars;',
      'const activeMinimumApplied = qualifiesForActiveMin && cappedActiveMin < standardQbiDeductionDollars;'
    );
    recordResult(
      'M07-OP-QBI-ACTIVE-MIN',
      'OPERATOR_CALC',
      'forms/f8995.js',
      'Invert activeMinimumApplied comparison (> to < on $400 active QBI minimum)',
      () => checkStratum3Corpus(undefined, undefined, undefined, undefined, mod.computeForm8995Tier1)
    );
  }

  // M08: Schedule 8812 CTC $50 per $1,000 (or fraction thereof) ceil -> floor
  {
    const mod = await importMutatedDistModule<{ computeSchedule8812Tier1: typeof computeSchedule8812Tier1 }>(
      '@taxir/calc',
      './forms/sch-8812.js',
      '(BigInt(excessAgi) + 999n) / 1000n',
      'BigInt(excessAgi) / 1000n'
    );
    recordResult(
      'M08-OP-8812-PHASEOUT-CEIL',
      'OPERATOR_CALC',
      'forms/sch-8812.js',
      'Mutate Schedule 8812 $1,000 ceiling step rounding to floor division',
      () => checkStratum3Corpus(undefined, undefined, undefined, undefined, undefined, mod.computeSchedule8812Tier1)
    );
  }

  // M09: Schedule SE $400 filing threshold (< vs <=)
  {
    const mod = await importMutatedDistModule<{ computeScheduleSETier1: typeof computeScheduleSETier1 }>(
      '@taxir/calc',
      './forms/sch-se.js',
      'if (ownerNetSe < seRules.seFilingThresholdDollars.value) {',
      'if (ownerNetSe <= seRules.seFilingThresholdDollars.value) {'
    );
    recordResult(
      'M09-OP-SCHSE-400-THRESH',
      'OPERATOR_CALC',
      'forms/sch-se.js',
      'Mutate ownerNetSe < 400 to <= 400 on Schedule SE filing threshold',
      () => checkStratum3Corpus(undefined, undefined, undefined, mod.computeScheduleSETier1)
    );
  }

  // M10: Pass 3 Standard vs Itemized comparison (> vs >=)
  {
    const mod = await importMutatedDistModule<{ computePass3DeductionsTier1: typeof computePass3DeductionsTier1 }>(
      '@taxir/calc',
      './forms/pass3-deductions.js',
      'scheduleA.finalItemizedDeductionsDollars > standardTotal',
      'scheduleA.finalItemizedDeductionsDollars >= standardTotal'
    );
    recordResult(
      'M10-OP-PASS3-STD-TIE',
      'OPERATOR_CALC',
      'forms/pass3-deductions.js',
      'Mutate Schedule A > standardTotal tie-breaker to >=',
      () => checkStratum2Corpus(undefined, undefined, mod.computePass3DeductionsTier1)
    );
  }

  // M11: Schedule A IRC § 170(d)(1)(C) floor carryover add-back
  {
    const mod = await importMutatedDistModule<{ computeScheduleATier1: typeof computeScheduleATier1 }>(
      '@taxir/calc',
      './forms/sch-a.js',
      'const floorAddBack = currentYearExceededCeiling ? floorDisallowedTotal : ZERO_DOLLARS;',
      'const floorAddBack = ZERO_DOLLARS;'
    );
    recordResult(
      'M11-OP-SCHA-170D1C',
      'OPERATOR_CALC',
      'forms/sch-a.js',
      'Disable IRC § 170(d)(1)(C) charitable 0.5% floor carryover add-back',
      () => checkStratum2Corpus(undefined, undefined, undefined, mod.computeScheduleATier1)
    );
  }

  // M12: Schedule A SALT $10,000 floor clamp removal
  {
    const mod = await importMutatedDistModule<{ computeScheduleATier1: typeof computeScheduleATier1 }>(
      '@taxir/calc',
      './forms/sch-a.js',
      'const clampedCapNum = rawCapNum > floorScaled ? rawCapNum : floorScaled;',
      'const clampedCapNum = rawCapNum > 0n ? rawCapNum : 0n;'
    );
    recordResult(
      'M12-OP-SCHA-SALT-FLOOR',
      'OPERATOR_CALC',
      'forms/sch-a.js',
      'Remove Schedule A $10,000/$5,000 SALT floor clamp',
      () => checkStratum2Corpus(undefined, undefined, undefined, mod.computeScheduleATier1)
    );
  }

  // M13: Schedule D capital loss offset ordering (28% before 25% § 1250)
  {
    const mod = await importMutatedDistModule<{ computeScheduleDTier1: typeof computeScheduleDTier1 }>(
      '@taxir/calc',
      './forms/sch-d.js',
      'const totalLossOffsetPool = addDollars(netStLossOffset, line14PriorLongTermCarryoverDollars);',
      'const totalLossOffsetPool = ZERO_DOLLARS;'
    );
    recordResult(
      'M13-OP-SCHD-LOSS-OFFSET',
      'OPERATOR_CALC',
      'forms/sch-d.js',
      'Omit ST loss / prior LT carryover offset against 28%/25% preferential gains',
      () => checkStratum4aCorpus(undefined, undefined, undefined, mod.computeScheduleDTier1)
    );
  }

  // M14: Form 8889 Box 12 W employer contribution deduction-room subtraction
  {
    const mod = await importMutatedDistModule<{ computeForm8889Tier1: typeof computeForm8889Tier1 }>(
      '@taxir/calc',
      './forms/f8889.js',
      'const remainingRoomAfterEmployer = maxDollars(ZERO_DOLLARS, subDollars(totalAnnualLimitDollars, employerBox12WContributionsDollars));',
      'const remainingRoomAfterEmployer = maxDollars(ZERO_DOLLARS, totalAnnualLimitDollars);'
    );
    recordResult(
      'M14-OP-8889-BOX12W-ROOM',
      'OPERATOR_CALC',
      'forms/f8889.js',
      'Omit W-2 Box 12 W employer subtraction from Form 8889 deductible HSA room',
      () => checkStratum3Corpus(undefined, undefined, undefined, undefined, undefined, undefined, mod.computeForm8889Tier1)
    );
  }

  // M15: Schedule 1-A Part V MFJ both-65+ combined 12% (6% per individual) phaseout
  {
    const mod = await importMutatedDistModule<{ computeSchedule1APartVTier1: typeof computeSchedule1APartVTier1 }>(
      '@taxir/calc',
      './forms/sch-1a-part5.js',
      'BigInt(seniorRules.phaseoutRateBps.value) *\n                BigInt(qualifyingIndividualsCount);',
      'BigInt(seniorRules.phaseoutRateBps.value);'
    );
    recordResult(
      'M15-OP-SCH1A-SENIOR-COUNT',
      'OPERATOR_CALC',
      'forms/sch-1a-part5.js',
      'Drop qualifyingIndividualsCount multiplier in Schedule 1-A Part V phaseout',
      () => checkStratum2Corpus(undefined, undefined, undefined, undefined, mod.computeSchedule1APartVTier1)
    );
  }

  // M16: @taxir/lint PFIC Form 8621 gate (> vs >= thresholdCents)
  {
    const mod = await importMutatedDistModule<{
      evaluateScopeGates: (input: TaxIRReturnInput) => Array<{ code: string }>;
    }>(
      '@taxir/lint',
      './rules/scope-gate.js',
      'triggers.aggregatePficValueCents > thresholdCents',
      'triggers.aggregatePficValueCents >= thresholdCents'
    );
    let lintKill: string | null = null;
    for (const c of ALL_STRATUM_6_CASES) {
      const codes = mod.evaluateScopeGates(c.input).map((f) => f.code);
      if (!codes.includes(c.expectedHardStopCode)) {
        lintKill = `${c.id} missing ${c.expectedHardStopCode}`;
        break;
      }
    }
    if (lintKill === null) {
      const pficAtExact25k = TaxIRReturnInputSchema.parse({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        scopeTriggers: {
          ownsForeignPooledFundPfic: true,
          aggregatePficValueCents: cents(2_500_000),
        },
      });
      if (mod.evaluateScopeGates(pficAtExact25k).some((f) => f.code === 'ERR_PFIC_8621_REQUIRED')) {
        lintKill = 'PFIC at exact $25,000 falsely blocked';
      }
    }
    recordResult(
      'M16-OP-LINT-PFIC-25K',
      'OPERATOR_LINT',
      'rules/scope-gate.js',
      'Mutate PFIC aggregatePficValueCents > thresholdCents to >=',
      () => lintKill
    );
  }

  // M17: @taxir/lint EITC investment income ceiling (> vs >=)
  {
    const mod = await importMutatedDistModule<{
      evaluateScopeGates: (input: TaxIRReturnInput) => Array<{ code: string }>;
    }>(
      '@taxir/lint',
      './rules/scope-gate.js',
      'incomeSummary.eitcInvestmentIncomeDollars > eitc.investmentIncomeLimitDollars.value',
      'incomeSummary.eitcInvestmentIncomeDollars >= eitc.investmentIncomeLimitDollars.value'
    );
    let lintKill: string | null = null;
    for (const c of ALL_STRATUM_6_CASES) {
      const codes = mod.evaluateScopeGates(c.input).map((f) => f.code);
      if (!codes.includes(c.expectedHardStopCode)) {
        lintKill = `${c.id} missing ${c.expectedHardStopCode}`;
        break;
      }
    }
    if (lintKill === null) {
      const eitcAtExact12200 = TaxIRReturnInputSchema.parse({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: 'w2_eitc',
              employer_ref: 'emp_eitc',
              owner: 'TAXPAYER',
              box1WagesCents: cents(500_000),
              box2FedTaxWithheldCents: cents(0),
              box3SsWagesCents: cents(500_000),
              box4SsTaxWithheldCents: cents(31_000),
              box5MedicareWagesCents: cents(500_000),
              box6MedicareTaxWithheldCents: cents(7_250),
            },
          ],
          interest1099: [
            {
              payer_ref: 'bank_eitc',
              owner: 'TAXPAYER',
              box1InterestIncomeCents: cents(1_220_000),
            },
          ],
        },
      });
      if (!mod.evaluateScopeGates(eitcAtExact12200).some((f) => f.code === 'ERR_EIC_ELIGIBLE_UNSUPPORTED')) {
        lintKill = 'EITC at exact $12,200 investment income missed ERR_EIC_ELIGIBLE_UNSUPPORTED';
      }
    }
    recordResult(
      'M17-OP-LINT-EITC-INV',
      'OPERATOR_LINT',
      'rules/scope-gate.js',
      'Mutate EITC investmentIncomeDollars > limit to >=',
      () => lintKill
    );
  }

  // --- PART 2: Tier 0 Ruleset Critical-Boundary Mutants ---
  const mutate2026AndCheckS1 = (
    id: string,
    description: string,
    mutator: (r: TaxYearRuleset) => void
  ) => {
    const r = deepCloneRuleset(base2026);
    mutator(r);
    recordResult(id, 'RULESET_TIER0', 'rulesets/2026', description, () => checkStratum1Corpus(2026, r));
  };

  mutate2026AndCheckS1('M18-RS-STD-SINGLE', 'Shift Single base standard deduction $16,100 -> $16,099', (r) => {
    (r.standardDeduction.baseByStatus.SINGLE as { value: WholeDollars }).value = wholeDollars(16_099);
  });
  mutate2026AndCheckS1('M19-RS-STD-MFJ', 'Shift MFJ base standard deduction $32,200 -> $32,199', (r) => {
    (r.standardDeduction.baseByStatus.MFJ as { value: WholeDollars }).value = wholeDollars(32_199);
  });
  mutate2026AndCheckS1('M20-RS-STD-AGED-SINGLE', 'Shift Single aged/blind addon $2,050 -> $2,049', (r) => {
    (r.standardDeduction.additionalAgedOrBlindByStatus.SINGLE as { value: WholeDollars }).value = wholeDollars(2_049);
  });
  mutate2026AndCheckS1('M21-RS-LINE12F-SINGLE', 'Shift Line 12f Single cap $1,000 -> $999', (r) => {
    (r.nonItemizerCharitableCap.byFilingStatus.SINGLE as { value: WholeDollars }).value = wholeDollars(999);
  });
  mutate2026AndCheckS1('M22-RS-LINE12F-MFJ', 'Shift Line 12f MFJ cap $2,000 -> $1,999', (r) => {
    (r.nonItemizerCharitableCap.byFilingStatus.MFJ as { value: WholeDollars }).value = wholeDollars(1_999);
  });
  mutate2026AndCheckS1('M23-RS-TAXTABLE-CEILING', 'Shift Tax Table ceiling $100,000 -> $99,999', (r) => {
    (r.scopeGates.taxTableCeilingDollars as { value: WholeDollars }).value = wholeDollars(99_999);
  });
  mutate2026AndCheckS1('M24-RS-BRACKET-SINGLE-10', 'Shift Single 10% bracket ceiling $12,400 -> $12,399', (r) => {
    (r.ordinaryBrackets.SINGLE[0] as { maxDollars: WholeDollars | null }).maxDollars = wholeDollars(12_399);
  });
  mutate2026AndCheckS1('M25-RS-BRACKET-SINGLE-24-RATE', 'Shift Single 24% bracket rate 2400 bps -> 2410 bps', (r) => {
    (r.ordinaryBrackets.SINGLE[3] as { rateBps: ReturnType<typeof rateBps> }).rateBps = rateBps(2_410);
  });
  {
    const r = deepCloneRuleset(base2026);
    (r.qdcgtw.SINGLE as { zeroRateCeilingDollars: WholeDollars }).zeroRateCeilingDollars = wholeDollars(49_440);
    recordResult(
      'M26-RS-QDCGTW-SINGLE-0PCT',
      'RULESET_TIER0',
      'rulesets/2026',
      'Shift Single QDCGTW 0% ceiling $49,450 -> $49,440',
      () => checkStratum1Corpus(2026, r) ?? checkStratum4aCorpus(2026, r)
    );
  }
  mutate2026AndCheckS1('M27-RS-QDCGTW-MFJ-15PCT', 'Shift MFJ QDCGTW 15% ceiling $613,700 -> $613,680', (r) => {
    (r.qdcgtw.MFJ as { fifteenRateCeilingDollars: WholeDollars }).fifteenRateCeilingDollars = wholeDollars(613_680);
  });
  mutate2026AndCheckS1('M28-RS-OASDI-MAX-WITHHOLD', 'Shift OASDI max employee withholding $11,439 -> $11,438', (r) => {
    (r.payroll.oasdiMaxEmployeeWithholdingCents as { value: ReturnType<typeof cents> }).value = cents(1_143_800);
  });

  // --- PART 3: Tier 1 Ruleset Critical-Boundary Mutants ---
  const mutate2026AndCheckS2 = (
    id: string,
    description: string,
    mutator: (r: TaxYearRuleset) => void
  ) => {
    const r = deepCloneRuleset(base2026);
    mutator(r);
    recordResult(id, 'RULESET_TIER1', 'rulesets/2026/tier1 (Sch A / 1-A)', description, () => checkStratum2Corpus(2026, r));
  };

  mutate2026AndCheckS2('M29-RS-SALT-BASE-CAP', 'Shift Single SALT base cap $40,400 -> $40,399', (r) => {
    (r.scheduleA.saltBaseCapByStatus.SINGLE as { value: WholeDollars }).value = wholeDollars(40_399);
  });
  mutate2026AndCheckS2('M30-RS-SALT-FLOOR', 'Shift Single SALT floor $10,000 -> $9,999', (r) => {
    (r.scheduleA.saltFloorByStatus.SINGLE as { value: WholeDollars }).value = wholeDollars(9_999);
  });
  mutate2026AndCheckS2('M31-RS-SALT-MAGI-THRESH', 'Shift MFJ SALT MAGI phaseout start $505,000 -> $504,990', (r) => {
    (r.scheduleA.saltMagiThresholdByStatus.MFJ as { value: WholeDollars }).value = wholeDollars(504_990);
  });
  mutate2026AndCheckS2('M32-RS-SALT-PHASEOUT-RATE', 'Shift SALT phaseout rate 3000 bps -> 3050 bps', (r) => {
    (r.scheduleA.saltPhaseoutRateBps as { value: ReturnType<typeof rateBps> }).value = rateBps(3_050);
  });
  mutate2026AndCheckS2('M33-RS-CHARITY-05PCT-FLOOR', 'Disable 0.5% AGI charitable floor (50 bps -> 0 bps)', (r) => {
    (r.scheduleA.charitableAgiFloorBps as { value: ReturnType<typeof rateBps> }).value = rateBps(0);
  });
  mutate2026AndCheckS2('M34-RS-SEC68-NUMERATOR', 'Disable IRC § 68 2/37 cap (numerator 2 -> 0)', (r) => {
    (r.scheduleA.sec68ReductionNumerator as { value: number }).value = 0;
  });
  mutate2026AndCheckS2('M35-RS-SEC68-SINGLE-THRESH', 'Shift Single § 68 37% bracket threshold $640,600 -> $640,580', (r) => {
    (r.scheduleA.sec68Bracket37ThresholdByStatus.SINGLE as { value: WholeDollars }).value = wholeDollars(640_580);
  });
  mutate2026AndCheckS2('M36-RS-SENIOR-6000', 'Shift Senior Deduction per person $6,000 -> $5,999', (r) => {
    (r.seniorDeduction.amountPerQualifyingIndividualDollars as { value: WholeDollars }).value = wholeDollars(5_999);
  });
  mutate2026AndCheckS2('M37-RS-SENIOR-SINGLE-THRESH', 'Shift Single Senior MAGI threshold $75,000 -> $74,980', (r) => {
    (r.seniorDeduction.magiThresholdByStatus.SINGLE as { value: WholeDollars | null }).value = wholeDollars(74_980);
  });
  mutate2026AndCheckS2('M38-RS-SENIOR-PHASEOUT-RATE', 'Shift Senior phaseout rate 600 bps -> 550 bps', (r) => {
    (r.seniorDeduction.phaseoutRateBps as { value: ReturnType<typeof rateBps> }).value = rateBps(550);
  });

  const mutate2026AndCheckS3 = (
    id: string,
    description: string,
    mutator: (r: TaxYearRuleset) => void
  ) => {
    const r = deepCloneRuleset(base2026);
    mutator(r);
    recordResult(id, 'RULESET_TIER1', 'rulesets/2026/tier1 (SE/QBI/CTC/HSA)', description, () => checkStratum3Corpus(2026, r));
  };

  mutate2026AndCheckS3('M39-RS-OASDI-BASE-SE', 'Shift OASDI wage base $184,500 -> $184,490', (r) => {
    (r.payroll.oasdiWageBaseDollars as { value: WholeDollars }).value = wholeDollars(184_490);
  });
  mutate2026AndCheckS3('M40-RS-SE-9235-FACTOR', 'Shift Schedule SE net earnings factor 9235 bps -> 9234 bps', (r) => {
    (r.selfEmployment.netEarningsFactorBps as { value: ReturnType<typeof rateBps> }).value = rateBps(9_234);
  });
  mutate2026AndCheckS3('M41-RS-SEP-EFFECTIVE-RATE', 'Shift Pub 560 SEP effective rate 2000 bps -> 1990 bps', (r) => {
    (r.selfEmployment.sepEffectiveRateBps as { value: ReturnType<typeof rateBps> }).value = rateBps(1_990);
  });
  mutate2026AndCheckS3('M42-RS-QBI-SINGLE-THRESH', 'Shift Single QBI threshold $201,750 -> $201,749', (r) => {
    (r.qbi.thresholdByStatus.SINGLE as { value: WholeDollars }).value = wholeDollars(201_749);
  });
  mutate2026AndCheckS3('M43-RS-QBI-PHASEIN-RANGE', 'Shift MFS QBI OBBBA phase-in range $75,000 -> $74,000', (r) => {
    (r.qbi.phaseInRangeByStatus.MFS as { value: WholeDollars }).value = wholeDollars(74_000);
  });
  mutate2026AndCheckS3('M44-RS-QBI-ACTIVE-MIN-400', 'Shift OBBBA active QBI minimum $400 -> $399', (r) => {
    (r.qbi.activeMinimumDeductionDollars as { value: WholeDollars }).value = wholeDollars(399);
  });
  mutate2026AndCheckS3('M45-RS-CTC-2200', 'Shift CTC per child $2,200 -> $2,199', (r) => {
    (r.childTaxCredit.ctcPerChildDollars as { value: WholeDollars }).value = wholeDollars(2_199);
  });
  mutate2026AndCheckS3('M46-RS-ACTC-EI-THRESH', 'Shift ACTC earned income threshold $2,500 -> $2,510', (r) => {
    (r.childTaxCredit.actcEarnedIncomeThresholdDollars as { value: WholeDollars }).value = wholeDollars(2_510);
  });
  mutate2026AndCheckS3('M47-RS-ODC-500', 'Shift Credit for Other Dependents $500 -> $499', (r) => {
    (r.childTaxCredit.odcPerDependentDollars as { value: WholeDollars }).value = wholeDollars(499);
  });
  mutate2026AndCheckS3('M48-RS-CTC-PHASEOUT-THRESH', 'Shift HOH CTC phaseout threshold $200,000 -> $200,001', (r) => {
    (r.childTaxCredit.phaseoutThresholdByStatus.HOH as { value: WholeDollars }).value = wholeDollars(200_001);
  });
  mutate2026AndCheckS3('M49-RS-HSA-SELF-4400', 'Shift HSA self limit $4,400 -> $4,398 (6/12 proration)', (r) => {
    (r.hsa.selfLimitDollars as { value: WholeDollars }).value = wholeDollars(4_398);
  });
  mutate2026AndCheckS3('M50-RS-HSA-FAMILY-8750', 'Shift HSA family limit $8,750 -> $8,749', (r) => {
    (r.hsa.familyLimitDollars as { value: WholeDollars }).value = wholeDollars(8_749);
  });

  const mutate2026AndCheckS4a = (
    id: string,
    description: string,
    mutator: (r: TaxYearRuleset) => void
  ) => {
    const r = deepCloneRuleset(base2026);
    mutator(r);
    recordResult(id, 'RULESET_TIER1', 'rulesets/2026/tier1 (CapGains)', description, () => checkStratum4aCorpus(2026, r));
  };

  mutate2026AndCheckS4a('M51-RS-CAPLOSS-SINGLE-3000', 'Shift Single capital loss cap $3,000 -> $2,999', (r) => {
    (r.capitalGains.netLossDeductionCapByStatus.SINGLE as { value: WholeDollars }).value = wholeDollars(2_999);
  });
  mutate2026AndCheckS4a('M52-RS-CAPLOSS-MFS-1500', 'Shift MFS capital loss cap $1,500 -> $1,499', (r) => {
    (r.capitalGains.netLossDeductionCapByStatus.MFS as { value: WholeDollars }).value = wholeDollars(1_499);
  });
  mutate2026AndCheckS4a('M53-RS-SEC1250-25PCT', 'Shift unrecaptured § 1250 rate 2500 bps -> 2490 bps', (r) => {
    (r.capitalGains.unrecapturedSec1250RateBps as { value: ReturnType<typeof rateBps> }).value = rateBps(2_490);
  });
  mutate2026AndCheckS4a('M54-RS-COLLECTIBLES-28PCT', 'Shift collectibles 28% rate 2800 bps -> 2790 bps', (r) => {
    (r.capitalGains.collectibles28PctRateBps as { value: ReturnType<typeof rateBps> }).value = rateBps(2_790);
  });
  mutate2026AndCheckS4a('M55-RS-F8949-ROW-LIMIT-25', 'Shift Form 8949 direct row limit 25 -> 24', (r) => {
    (r.capitalGains.form8949DirectRowLimit as { value: number }).value = 24;
  });

  const totalMutants = results.length;
  const killedMutants = results.filter((r) => r.killed).length;
  const survivedMutants = totalMutants - killedMutants;
  const killScore = totalMutants > 0 ? killedMutants / totalMutants : 0;
  const killScorePct = Number((killScore * 100).toFixed(2));
  const durationMs = Number((performance.now() - startMs).toFixed(2));
  const survivedIds = results.filter((r) => !r.killed).map((r) => r.id);

  const report: MutationAuditReport = {
    totalMutants,
    killedMutants,
    survivedMutants,
    killScore,
    killScorePct,
    durationMs,
    survivedIds: Object.freeze(survivedIds),
    results: Object.freeze(results),
  };

  if (throwOnBelowThreshold && killScore < minKillScore) {
    throw new Error(
      `Mutation audit kill score ${killScorePct}% (${killedMutants}/${totalMutants}) is below required ${(minKillScore * 100).toFixed(1)}%; survived: ${survivedIds.join(', ')}`
    );
  }

  return Object.freeze(report);
}
