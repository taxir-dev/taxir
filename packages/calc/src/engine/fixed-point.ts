import type { Cents, FixedPointConvergenceResult, WholeDollars } from '@taxir/core';
import { assertSafeInteger } from '@taxir/core';

/** Default maximum iteration bound for `@taxir/calc` fixed-point solvers. */
export const DEFAULT_MAX_FIXED_POINT_ITERATIONS = 10 as const;

/** Configuration accepted by `runBoundedFixedPoint`. */
export interface BoundedFixedPointOptions<TState> {
  readonly initialState: TState;
  readonly step: (current: TState, iteration: number) => TState;
  readonly isConverged: (previous: TState, next: TState) => boolean;
  readonly maxIterations?: number;
}

/** Result emitted by `runBoundedFixedPoint`. */
export interface BoundedFixedPointRun<TState> {
  readonly state: TState;
  readonly convergence: FixedPointConvergenceResult;
}

function absDiffSafeInt(a: number, b: number, label: string): number {
  assertSafeInteger(a, label);
  assertSafeInteger(b, label);
  const diff = BigInt(a) - BigInt(b);
  return Number(diff < 0n ? -diff : diff);
}

/**
 * Checks whether two `WholeDollars` vectors agree within `toleranceDollars`
 * (default `0` for exact whole-dollar fixed-point convergence).
 */
export function areWholeDollarVectorsConverged(
  previous: readonly WholeDollars[],
  next: readonly WholeDollars[],
  toleranceDollars = 0
): boolean {
  assertSafeInteger(toleranceDollars, 'toleranceDollars');
  if (toleranceDollars < 0) {
    throw new RangeError(`toleranceDollars must be >= 0, received ${toleranceDollars}`);
  }
  if (previous.length !== next.length) {
    return false;
  }
  for (let i = 0; i < previous.length; i += 1) {
    if (absDiffSafeInt(previous[i]!, next[i]!, 'WholeDollars') > toleranceDollars) {
      return false;
    }
  }
  return true;
}

/**
 * Checks whether two `Cents` vectors agree within `toleranceCents`
 * (default `1` for `$0.01` fixed-point convergence).
 */
export function areCentsVectorsConverged(
  previous: readonly Cents[],
  next: readonly Cents[],
  toleranceCents = 1
): boolean {
  assertSafeInteger(toleranceCents, 'toleranceCents');
  if (toleranceCents < 0) {
    throw new RangeError(`toleranceCents must be >= 0, received ${toleranceCents}`);
  }
  if (previous.length !== next.length) {
    return false;
  }
  for (let i = 0; i < previous.length; i += 1) {
    if (absDiffSafeInt(previous[i]!, next[i]!, 'Cents') > toleranceCents) {
      return false;
    }
  }
  return true;
}

/**
 * Runs a deterministic bounded fixed-point loop up to `maxIterations` (default 10),
 * returning the final state alongside `FixedPointConvergenceResult`.
 */
export function runBoundedFixedPoint<TState>(
  options: BoundedFixedPointOptions<TState>
): BoundedFixedPointRun<TState> {
  const maxIterations = options.maxIterations ?? DEFAULT_MAX_FIXED_POINT_ITERATIONS;
  assertSafeInteger(maxIterations, 'maxIterations');
  if (maxIterations < 1) {
    throw new RangeError(`maxIterations must be >= 1, received ${maxIterations}`);
  }

  let current = options.initialState;
  for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
    const next = options.step(current, iteration);
    if (options.isConverged(current, next)) {
      return Object.freeze({
        state: next,
        convergence: Object.freeze({
          iterations: iteration,
          converged: true,
          maxIterations,
        }),
      });
    }
    current = next;
  }

  return Object.freeze({
    state: current,
    convergence: Object.freeze({
      iterations: maxIterations,
      converged: false,
      maxIterations,
    }),
  });
}
