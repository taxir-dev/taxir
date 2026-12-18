import { describe, expect, it } from 'vitest';
import { cents, wholeDollars } from '@taxir/core';
import {
  DEFAULT_MAX_FIXED_POINT_ITERATIONS,
  areCentsVectorsConverged,
  areWholeDollarVectorsConverged,
  runBoundedFixedPoint,
} from '../src/engine/fixed-point.js';

describe('Bounded fixed-point solver', () => {
  it('converges deterministically within max 10 iterations with exact whole-dollar check', () => {
    const result = runBoundedFixedPoint({
      initialState: { value: wholeDollars(0) },
      step: (current) => ({
        value: current.value < 100 ? wholeDollars(current.value + 50) : current.value,
      }),
      isConverged: (prev, next) =>
        areWholeDollarVectorsConverged([prev.value], [next.value], 0),
    });

    expect(result.state.value).toBe(100);
    expect(result.convergence).toEqual({
      iterations: 3,
      converged: true,
      maxIterations: DEFAULT_MAX_FIXED_POINT_ITERATIONS,
    });
  });

  it('supports $0.01 (1 cent) vector convergence checks', () => {
    expect(
      areCentsVectorsConverged([cents(10_000), cents(5_000)], [cents(10_001), cents(4_999)], 1)
    ).toBe(true);
    expect(
      areCentsVectorsConverged([cents(10_000)], [cents(10_002)], 1)
    ).toBe(false);
    expect(areCentsVectorsConverged([cents(1)], [cents(1), cents(2)], 1)).toBe(false);
  });

  it('stops cleanly at maxIterations with converged=false when non-convergent', () => {
    const result = runBoundedFixedPoint({
      initialState: { stepCount: 0 },
      maxIterations: 4,
      step: (current) => ({ stepCount: current.stepCount + 1 }),
      isConverged: () => false,
    });

    expect(result.state.stepCount).toBe(4);
    expect(result.convergence).toEqual({
      iterations: 4,
      converged: false,
      maxIterations: 4,
    });
  });

  it('rejects invalid maxIterations or negative tolerances', () => {
    expect(() =>
      runBoundedFixedPoint({
        initialState: 0,
        maxIterations: 0,
        step: (x) => x,
        isConverged: () => true,
      })
    ).toThrow(RangeError);
    expect(() => areWholeDollarVectorsConverged([], [], -1)).toThrow(RangeError);
    expect(() => areCentsVectorsConverged([], [], -1)).toThrow(RangeError);
  });
});
