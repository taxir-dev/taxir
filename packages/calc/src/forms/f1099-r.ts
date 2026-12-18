import type {
  Cents,
  Computed1099RSummaryTier1,
  RoundingMode,
  StateTaxSummary,
  TaxIRReturnInput,
} from '@taxir/core';
import {
  ZERO_CENTS,
  centsFromBigInt,
  compareUtf16CodeUnits,
  getRuleset,
} from '@taxir/core';
import { createRoundedLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';

/** State/local retirement distribution and withholding summary per state code. */
export interface Retirement1099RStateSummary {
  readonly stateDistributionCents: Cents;
  readonly stateTaxWithheldCents: Cents;
  readonly localDistributionCents: Cents;
  readonly localTaxWithheldCents: Cents;
}

/**
 * Extracts deterministic per-state 1099-R distribution and state/local withholding totals
 * keyed by two-letter USPS `stateCode`.
 */
export function extract1099RStateHandoff(
  input: TaxIRReturnInput
): Readonly<Record<string, Retirement1099RStateSummary>> {
  const accumulators = new Map<
    string,
    { stateDist: bigint; stateWithheld: bigint; localDist: bigint; localWithheld: bigint }
  >();

  for (const slip of input.income.retirement1099R) {
    for (const st of slip.stateTaxes) {
      let acc = accumulators.get(st.stateCode);
      if (acc === undefined) {
        acc = { stateDist: 0n, stateWithheld: 0n, localDist: 0n, localWithheld: 0n };
        accumulators.set(st.stateCode, acc);
      }
      acc.stateDist += BigInt(st.stateDistributionCents);
      acc.stateWithheld += BigInt(st.stateTaxWithheldCents);
      acc.localDist += BigInt(st.localDistributionCents);
      acc.localWithheld += BigInt(st.localTaxWithheldCents);
    }
  }

  const byState: Record<string, Retirement1099RStateSummary> = {};
  for (const stateCode of Array.from(accumulators.keys()).sort(compareUtf16CodeUnits)) {
    const acc = accumulators.get(stateCode)!;
    byState[stateCode] = Object.freeze({
      stateDistributionCents: centsFromBigInt(acc.stateDist),
      stateTaxWithheldCents: centsFromBigInt(acc.stateWithheld),
      localDistributionCents: centsFromBigInt(acc.localDist),
      localTaxWithheldCents: centsFromBigInt(acc.localWithheld),
    });
  }

  return Object.freeze(byState);
}

/**
 * Merges Form 1099-R state/local tax withholding into an existing `stateHandoff.byState` map
 * using exact `BigInt` accumulation.
 */
export function merge1099RIntoStateHandoff(
  baseByState: Readonly<Record<string, StateTaxSummary>>,
  input: TaxIRReturnInput
): Readonly<Record<string, StateTaxSummary>> {
  const merged = new Map<
    string,
    { stateWages: bigint; stateWithheld: bigint; localWages: bigint; localWithheld: bigint }
  >();

  for (const [code, summary] of Object.entries(baseByState)) {
    merged.set(code, {
      stateWages: BigInt(summary.stateWagesCents),
      stateWithheld: BigInt(summary.stateTaxWithheldCents),
      localWages: BigInt(summary.localWagesCents),
      localWithheld: BigInt(summary.localTaxWithheldCents),
    });
  }

  const rState = extract1099RStateHandoff(input);
  for (const [code, summary] of Object.entries(rState)) {
    const acc = merged.get(code) ?? {
      stateWages: 0n,
      stateWithheld: 0n,
      localWages: 0n,
      localWithheld: 0n,
    };
    acc.stateWithheld += BigInt(summary.stateTaxWithheldCents);
    acc.localWithheld += BigInt(summary.localTaxWithheldCents);
    merged.set(code, acc);
  }

  const out: Record<string, StateTaxSummary> = {};
  for (const code of Array.from(merged.keys()).sort(compareUtf16CodeUnits)) {
    const acc = merged.get(code)!;
    out[code] = Object.freeze({
      stateWagesCents: centsFromBigInt(acc.stateWages),
      stateTaxWithheldCents: centsFromBigInt(acc.stateWithheld),
      localWagesCents: centsFromBigInt(acc.localWages),
      localTaxWithheldCents: centsFromBigInt(acc.localWithheld),
    });
  }

  return Object.freeze(out);
}

/**
 * Computes Tier 1 Form 1099-R aggregation into Form 1040 Lines 4a/4b (IRA/SEP/SIMPLE)
 * and Lines 5a/5b (pensions/annuities), excluding qualified rollovers (`isRolloverInd`)
 * from taxable Lines 4b/5b and aggregating Box 4 Federal withholding.
 */
export function compute1099RTier1(
  input: TaxIRReturnInput,
  roundingMode: RoundingMode = DEFAULT_ROUNDING_MODE,
  record?: AuditTraceRecorder
): Computed1099RSummaryTier1 {
  const sortedSlips = [...input.income.retirement1099R].sort((a, b) =>
    compareUtf16CodeUnits(a.f1099r_ref, b.f1099r_ref)
  );

  const iraGrossCents: Cents[] = [];
  const iraTaxableCents: Cents[] = [];
  const pensionGrossCents: Cents[] = [];
  const pensionTaxableCents: Cents[] = [];
  const fedWithheldCents: Cents[] = [];

  for (const slip of sortedSlips) {
    const taxableCents = slip.isRolloverInd ? ZERO_CENTS : slip.box2aTaxableAmountCents;
    if (slip.iraSepSimpleInd) {
      iraGrossCents.push(slip.box1GrossDistributionCents);
      iraTaxableCents.push(taxableCents);
    } else {
      pensionGrossCents.push(slip.box1GrossDistributionCents);
      pensionTaxableCents.push(taxableCents);
    }
    fedWithheldCents.push(slip.box4FedTaxWithheldCents);
  }

  const line4a = aggregateCentsForLine(iraGrossCents, roundingMode);
  const line4b = aggregateCentsForLine(iraTaxableCents, roundingMode);
  const line5a = aggregateCentsForLine(pensionGrossCents, roundingMode);
  const line5b = aggregateCentsForLine(pensionTaxableCents, roundingMode);
  const line25bPart = aggregateCentsForLine(fedWithheldCents, roundingMode);

  if (record !== undefined && sortedSlips.length > 0) {
    const f1040Auth = getRuleset(input.taxYear).capabilityManifest.forms.F1040.authority;
    record(
      createRoundedLineTrace({
        lineId: 'f1040.line4a',
        rawValueCents: line4a.rawValueCents,
        outputDollars: line4a.outputDollars,
        inputs: ['income.retirement1099R[*].box1GrossDistributionCents'],
        formulaId: `aggregate(${roundingMode})`,
        authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 4a'),
      })
    );
    record(
      createRoundedLineTrace({
        lineId: 'f1040.line4b',
        rawValueCents: line4b.rawValueCents,
        outputDollars: line4b.outputDollars,
        inputs: ['income.retirement1099R[*].box2aTaxableAmountCents', 'income.retirement1099R[*].isRolloverInd'],
        formulaId: `aggregate(${roundingMode})`,
        authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 4b'),
      })
    );
    record(
      createRoundedLineTrace({
        lineId: 'f1040.line5a',
        rawValueCents: line5a.rawValueCents,
        outputDollars: line5a.outputDollars,
        inputs: ['income.retirement1099R[*].box1GrossDistributionCents'],
        formulaId: `aggregate(${roundingMode})`,
        authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 5a'),
      })
    );
    record(
      createRoundedLineTrace({
        lineId: 'f1040.line5b',
        rawValueCents: line5b.rawValueCents,
        outputDollars: line5b.outputDollars,
        inputs: ['income.retirement1099R[*].box2aTaxableAmountCents', 'income.retirement1099R[*].isRolloverInd'],
        formulaId: `aggregate(${roundingMode})`,
        authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 5b'),
      })
    );
    record(
      createRoundedLineTrace({
        lineId: 'f1099r.federalWithheld',
        rawValueCents: line25bPart.rawValueCents,
        outputDollars: line25bPart.outputDollars,
        inputs: ['income.retirement1099R[*].box4FedTaxWithheldCents'],
        formulaId: `aggregate(${roundingMode})`,
        authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 25b'),
      })
    );
  }

  return Object.freeze({
    line4aIraDistributionsDollars: line4a.outputDollars,
    line4bTaxableIraDistributionsDollars: line4b.outputDollars,
    line5aPensionsAnnuitiesDollars: line5a.outputDollars,
    line5bTaxablePensionsAnnuitiesDollars: line5b.outputDollars,
    federalWithheld1099RDollars: line25bPart.outputDollars,
  });
}
