import type {
  Cents,
  Computed1099RSummaryTier1,
  ComputedForm8606Tier3,
  OwnerRole,
  RoundingMode,
  StateTaxSummary,
  TaxIRReturnInput,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addDollars,
  centsFromBigInt,
  compareUtf16CodeUnits,
  getRuleset,
  maxDollars,
  minDollars,
  subDollars,
} from '@taxir/core';
import {
  createDollarLineTrace,
  createRoundedLineTrace,
  withAuthorityLine,
} from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';

/** Options controlling optional trace suppression in `compute1099RTier1`. */
export interface Compute1099RTier1Options {
  readonly omitLine4Traces?: boolean;
}

/** Reconciled Form 1040 Lines 4a/4b output after coordinating Form 1099-R with Form 8606 per owner. */
export interface ReconciledIraLine4Result {
  readonly line4aIraDistributionsDollars: WholeDollars;
  readonly line4bTaxableIraDistributionsDollars: WholeDollars;
  readonly usedForm8606Reconciliation: boolean;
  readonly supersededOwners: readonly OwnerRole[];
}

/**
 * Identifies IRA/SEP/SIMPLE Form 1099-R slips outside Form 8606 Parts I–II pro-rata
 * reconciliation per Form 1040 Instructions Lines 4a–4b Exceptions 1 & 2 and Form 8606 Part III:
 * qualified rollovers (`isRolloverInd`), qualified Roth distributions (`Box 7 === 'Q'`),
 * and Roth distributions where an exception applies (`Box 7 === 'T'`, governed by Form 8606 Part III).
 */
export function isForm1099RIraExemptFromForm8606(slip: {
  readonly isRolloverInd: boolean;
  readonly box7DistributionCodeTxt: string;
  readonly box2aTaxableAmountCents?: Cents;
}): boolean {
  if (slip.isRolloverInd) {
    return true;
  }
  const normalizedCode = slip.box7DistributionCodeTxt.trim().toUpperCase();
  return normalizedCode === 'Q' || normalizedCode === 'T';
}

/**
 * Computes effective taxable cents for a single Form 1099-R slip prior to Form 8606
 * reconciliation: qualified rollovers (`isRolloverInd`) and qualified Roth IRA distributions
 * (`iraSepSimpleInd` with Box 7 Code `'Q'`, IRC § 408A(d)(1)) are statutorily `$0`.
 */
function get1099RSlipTaxableCents(slip: {
  readonly isRolloverInd: boolean;
  readonly iraSepSimpleInd: boolean;
  readonly box7DistributionCodeTxt: string;
  readonly box2aTaxableAmountCents: Cents;
}): Cents {
  if (slip.isRolloverInd) {
    return ZERO_CENTS;
  }
  if (slip.iraSepSimpleInd && slip.box7DistributionCodeTxt.trim().toUpperCase() === 'Q') {
    return ZERO_CENTS;
  }
  return slip.box2aTaxableAmountCents;
}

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
 * and qualified Roth IRA distributions (`Box 7 === 'Q'`, IRC § 408A(d)(1)) from taxable
 * Lines 4b/5b and aggregating Box 4 Federal withholding.
 */
export function compute1099RTier1(
  input: TaxIRReturnInput,
  roundingMode: RoundingMode = DEFAULT_ROUNDING_MODE,
  record?: AuditTraceRecorder,
  options?: Compute1099RTier1Options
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
    const taxableCents = get1099RSlipTaxableCents(slip);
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
    if (!options?.omitLine4Traces) {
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
    }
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

/**
 * Reconciles Form 1040 Lines 4a and 4b across Form 1099-R IRA slips and Form 8606 Parts I–II
 * per owner (`TAXPAYER` and `SPOUSE`) per IRC § 408(d)(2) and Form 1040 Instructions Lines 4a–4b
 * Exceptions 1 & 2, preventing double-counting of custodian Box 2a alongside Form 8606 Lines 15c/18.
 */
export function reconcileIraLine4WithForm8606(
  input: TaxIRReturnInput,
  r1099Summary: Computed1099RSummaryTier1,
  form8606: ComputedForm8606Tier3,
  roundingMode: RoundingMode = DEFAULT_ROUNDING_MODE,
  record?: AuditTraceRecorder
): ReconciledIraLine4Result {
  const sortedSlips = [...input.income.retirement1099R].sort((a, b) =>
    compareUtf16CodeUnits(a.f1099r_ref, b.f1099r_ref)
  );
  const hasForm8606DistributionActivity =
    form8606.isAttached &&
    form8606.filings.some((filing) => filing.totalDistributionsAndConversionsDollars > 0);

  if (!hasForm8606DistributionActivity) {
    if (record !== undefined && sortedSlips.length > 0) {
      const iraGrossCents: Cents[] = [];
      const iraTaxableCents: Cents[] = [];
      for (const slip of sortedSlips) {
        if (slip.iraSepSimpleInd) {
          iraGrossCents.push(slip.box1GrossDistributionCents);
          iraTaxableCents.push(get1099RSlipTaxableCents(slip));
        }
      }
      const line4aAgg = aggregateCentsForLine(iraGrossCents, roundingMode);
      const line4bAgg = aggregateCentsForLine(iraTaxableCents, roundingMode);
      const f1040Auth = getRuleset(input.taxYear).capabilityManifest.forms.F1040.authority;
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line4a',
          rawValueCents: line4aAgg.rawValueCents,
          outputDollars: line4aAgg.outputDollars,
          inputs: ['income.retirement1099R[*].box1GrossDistributionCents'],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 4a'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line4b',
          rawValueCents: line4bAgg.rawValueCents,
          outputDollars: line4bAgg.outputDollars,
          inputs: [
            'income.retirement1099R[*].box2aTaxableAmountCents',
            'income.retirement1099R[*].isRolloverInd',
          ],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 4b'),
        })
      );
    }

    return Object.freeze({
      line4aIraDistributionsDollars: r1099Summary.line4aIraDistributionsDollars,
      line4bTaxableIraDistributionsDollars: r1099Summary.line4bTaxableIraDistributionsDollars,
      usedForm8606Reconciliation: false,
      supersededOwners: Object.freeze([]),
    });
  }

  let reconciledLine4a = ZERO_DOLLARS;
  let reconciledLine4b = ZERO_DOLLARS;
  const nonReconciledGrossCents: Cents[] = [];
  const nonReconciledTaxableCents: Cents[] = [];
  const supersededOwners: OwnerRole[] = [];

  for (const owner of ['TAXPAYER', 'SPOUSE'] as const) {
    const exemptGrossCents: Cents[] = [];
    const exemptTaxableCents: Cents[] = [];
    const tradGrossCents: Cents[] = [];
    const tradTaxableCents: Cents[] = [];

    for (const slip of sortedSlips) {
      if (!slip.iraSepSimpleInd || slip.owner !== owner) {
        continue;
      }
      if (isForm1099RIraExemptFromForm8606(slip)) {
        exemptGrossCents.push(slip.box1GrossDistributionCents);
        exemptTaxableCents.push(get1099RSlipTaxableCents(slip));
      } else {
        tradGrossCents.push(slip.box1GrossDistributionCents);
        tradTaxableCents.push(get1099RSlipTaxableCents(slip));
      }
    }

    const ownerFiling = form8606.filings.find((f) => f.owner === owner);
    const f8606DistAndConv = ownerFiling?.totalDistributionsAndConversionsDollars ?? ZERO_DOLLARS;
    const f8606Taxable = ownerFiling?.taxableIraDistributionsAdditionDollars ?? ZERO_DOLLARS;

    if (f8606DistAndConv > 0) {
      nonReconciledGrossCents.push(...exemptGrossCents);
      nonReconciledTaxableCents.push(...exemptTaxableCents);

      const tradGross = aggregateCentsForLine(tradGrossCents, roundingMode).outputDollars;
      const tradTaxable = aggregateCentsForLine(tradTaxableCents, roundingMode).outputDollars;
      const uncoveredGross = maxDollars(ZERO_DOLLARS, subDollars(tradGross, f8606DistAndConv));
      const uncoveredTaxable = minDollars(tradTaxable, uncoveredGross);

      reconciledLine4a = addDollars(reconciledLine4a, maxDollars(tradGross, f8606DistAndConv));
      reconciledLine4b = addDollars(reconciledLine4b, addDollars(f8606Taxable, uncoveredTaxable));
      if (tradTaxable > uncoveredTaxable) {
        supersededOwners.push(owner);
      }
    } else {
      nonReconciledGrossCents.push(...exemptGrossCents, ...tradGrossCents);
      nonReconciledTaxableCents.push(...exemptTaxableCents, ...tradTaxableCents);
    }
  }

  const totalLine4a = addDollars(
    reconciledLine4a,
    aggregateCentsForLine(nonReconciledGrossCents, roundingMode).outputDollars
  );
  const totalLine4b = addDollars(
    reconciledLine4b,
    aggregateCentsForLine(nonReconciledTaxableCents, roundingMode).outputDollars
  );

  if (record !== undefined) {
    const f1040Auth = getRuleset(input.taxYear).capabilityManifest.forms.F1040.authority;
    record(
      createDollarLineTrace({
        lineId: 'f1040.line4a',
        outputDollars: totalLine4a,
        inputs: [
          'income.retirement1099R[*].box1GrossDistributionCents',
          'form8606[*].totalNonConversionDistributionsCents',
          'form8606[*].totalRothConversionsCents',
        ],
        formulaId: 'f1040_line4a_reconciled_with_f8606',
        authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 4a'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f1040.line4b',
        outputDollars: totalLine4b,
        inputs: [
          'income.retirement1099R[*].box2aTaxableAmountCents',
          'income.retirement1099R[*].isRolloverInd',
          'form8606[*].taxableIraDistributionsAdditionDollars',
        ],
        formulaId: 'f1040_line4b_reconciled_with_f8606',
        authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 4b'),
      })
    );
  }

  return Object.freeze({
    line4aIraDistributionsDollars: totalLine4a,
    line4bTaxableIraDistributionsDollars: totalLine4b,
    usedForm8606Reconciliation: true,
    supersededOwners: Object.freeze(supersededOwners),
  });
}
