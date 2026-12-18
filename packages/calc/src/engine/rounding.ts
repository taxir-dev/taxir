import type { Cents, RoundingMode, WholeDollars } from '@taxir/core';
import {
  cents,
  centsFromBigInt,
  roundCentsToDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';

/** Normative IRS aggregate-first whole-dollar rounding mode. */
export const DEFAULT_ROUNDING_MODE: RoundingMode = 'irs_whole_dollar';

/** Result of aggregating exact `Cents` slips and rounding to `WholeDollars`. */
export interface LineRoundingResult {
  readonly rawValueCents: Cents;
  readonly outputDollars: WholeDollars;
  readonly mode: RoundingMode;
}

/**
 * Sums any number of `Cents` values in exact `BigInt` precision.
 */
export function sumCentsArray(amounts: readonly Cents[]): Cents {
  let total = 0n;
  for (const amount of amounts) {
    const valid = cents(amount);
    total += BigInt(valid);
  }
  return centsFromBigInt(total);
}

/**
 * Aggregates multi-document `Cents` values onto a single return line under the selected
 * rounding policy:
 * - `'irs_whole_dollar'` (default): sum exact cents across all slips first, then apply
 *   IRS `HALF_UP` rounding once at the line boundary.
 * - `'per_document_rounding'` (diagnostic): round each slip via `roundCentsToDollars`
 *   first, then sum whole dollars.
 */
export function aggregateCentsForLine(
  amounts: readonly Cents[],
  mode: RoundingMode = DEFAULT_ROUNDING_MODE
): LineRoundingResult {
  const rawValueCents = sumCentsArray(amounts);

  if (mode === 'irs_whole_dollar') {
    return Object.freeze({
      rawValueCents,
      outputDollars: roundCentsToDollars(rawValueCents),
      mode,
    });
  }

  if (mode === 'per_document_rounding') {
    let totalDollars = 0n;
    for (const amount of amounts) {
      totalDollars += BigInt(roundCentsToDollars(amount));
    }
    return Object.freeze({
      rawValueCents,
      outputDollars: wholeDollarsFromBigInt(totalDollars),
      mode,
    });
  }

  throw new RangeError(`Unsupported rounding mode: ${String(mode)}`);
}
