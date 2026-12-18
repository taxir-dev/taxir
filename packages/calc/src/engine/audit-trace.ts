import type { AuthorityRef, AuditTraceEntry, Cents, WholeDollars } from '@taxir/core';
import { cents, dollarsToCents, wholeDollars } from '@taxir/core';

/**
 * Clones a Tier-1 `AuthorityRef` from a ruleset and overrides `irsFormLine`
 * (and optionally `citation`) for a specific computed line's audit trace.
 */
export function withAuthorityLine(
  base: AuthorityRef,
  irsFormLine: string,
  citation?: string
): AuthorityRef {
  return Object.freeze({
    ...base,
    irsFormLine,
    ...(citation !== undefined ? { citation } : {}),
    verifiedBy: Object.freeze({ ...base.verifiedBy }),
  });
}

/**
 * Validates and constructs an immutable `AuditTraceEntry`.
 */
export function createAuditTraceEntry(params: AuditTraceEntry): AuditTraceEntry {
  const validatedRawCents: Cents = cents(params.rawValueCents);
  const validatedOutputDollars: WholeDollars = wholeDollars(params.outputDollars);

  return Object.freeze({
    lineId: params.lineId,
    rawValueCents: validatedRawCents,
    outputDollars: validatedOutputDollars,
    inputs: Object.freeze([...params.inputs]),
    formulaId: params.formulaId,
    authorityRef: Object.freeze({
      ...params.authorityRef,
      verifiedBy: Object.freeze({ ...params.authorityRef.verifiedBy }),
    }),
  });
}

/**
 * Constructs an `AuditTraceEntry` for a line computed directly in `WholeDollars`,
 * populating `rawValueCents` via `dollarsToCents(outputDollars)`.
 */
export function createDollarLineTrace(params: {
  readonly lineId: string;
  readonly outputDollars: WholeDollars;
  readonly inputs: readonly string[];
  readonly formulaId: string;
  readonly authorityRef: AuthorityRef;
}): AuditTraceEntry {
  return createAuditTraceEntry({
    lineId: params.lineId,
    rawValueCents: dollarsToCents(params.outputDollars),
    outputDollars: params.outputDollars,
    inputs: params.inputs,
    formulaId: params.formulaId,
    authorityRef: params.authorityRef,
  });
}

/**
 * Constructs an `AuditTraceEntry` for a line rounded from exact `Cents` to `WholeDollars`.
 */
export function createRoundedLineTrace(params: {
  readonly lineId: string;
  readonly rawValueCents: Cents;
  readonly outputDollars: WholeDollars;
  readonly inputs: readonly string[];
  readonly formulaId: string;
  readonly authorityRef: AuthorityRef;
}): AuditTraceEntry {
  return createAuditTraceEntry(params);
}
