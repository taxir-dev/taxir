import {
  SCHEMA_VERSION,
  cents,
  getRuleset,
  wholeDollars,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { describe, expect, it } from 'vitest';
import {
  type DagPassNode,
  aggregateCentsForLine,
  calculateReturn,
  createDollarLineTrace,
  runDagPasses,
  sumCentsArray,
  topologicalSortPasses,
} from '../src/index.js';

describe('Rounding policies & multi-document aggregation', () => {
  it('applies IRS HALF_UP rounding on $0.49 / $0.50 / $0.51 and negative boundaries', () => {
    expect(aggregateCentsForLine([cents(49)]).outputDollars).toBe(0);
    expect(aggregateCentsForLine([cents(50)]).outputDollars).toBe(1);
    expect(aggregateCentsForLine([cents(51)]).outputDollars).toBe(1);

    expect(Object.is(aggregateCentsForLine([cents(-49)]).outputDollars, 0)).toBe(true);
    expect(aggregateCentsForLine([cents(-50)]).outputDollars).toBe(-1);
    expect(aggregateCentsForLine([cents(-51)]).outputDollars).toBe(-1);
  });

  it('aggregates multiple W-2s before rounding in default irs_whole_dollar mode ($40,000.40 + $40,000.40 = $80,001)', () => {
    const slips = [cents(4_000_040), cents(4_000_040)];
    expect(sumCentsArray(slips)).toBe(8_000_080);

    const irsMode = aggregateCentsForLine(slips, 'irs_whole_dollar');
    expect(irsMode.rawValueCents).toBe(8_000_080);
    expect(irsMode.outputDollars).toBe(80_001);

    const perDocMode = aggregateCentsForLine(slips, 'per_document_rounding');
    expect(perDocMode.rawValueCents).toBe(8_000_080);
    expect(perDocMode.outputDollars).toBe(80_000);

    const input: TaxIRReturnInputRaw = {
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          { w2_ref: 'w2_1', employer_ref: 'emp_a', box1WagesCents: cents(4_000_040) },
          { w2_ref: 'w2_2', employer_ref: 'emp_b', box1WagesCents: cents(4_000_040) },
        ],
      },
    };

    const computedDefault = calculateReturn(input);
    expect(computedDefault.roundingMode).toBe('irs_whole_dollar');
    expect(computedDefault.forms.f1040.line1aWages).toBe(80_001);

    const computedPerDoc = calculateReturn(input, { roundingMode: 'per_document_rounding' });
    expect(computedPerDoc.roundingMode).toBe('per_document_rounding');
    expect(computedPerDoc.forms.f1040.line1aWages).toBe(80_000);

    const line1aTrace = computedDefault.auditTrace.find((e) => e.lineId === 'f1040.line1a');
    expect(line1aTrace?.rawValueCents).toBe(8_000_080);
    expect(line1aTrace?.outputDollars).toBe(80_001);
  });
});

describe('Topological DAG runner & AuditTrace builder', () => {
  it('sorts passes deterministically regardless of declaration order and records immutable trace entries', () => {
    const auth = getRuleset(2026).capabilityManifest.forms.F1040.authority;
    const state = { a: 0, b: 0, c: 0 };

    const passes: readonly DagPassNode<null, typeof state>[] = [
      {
        id: 'step_c',
        dependsOn: ['step_a', 'step_b'],
        run: (_ctx, s, record) => {
          s.c = s.a + s.b;
          record(
            createDollarLineTrace({
              lineId: 'line.c',
              outputDollars: wholeDollars(s.c),
              inputs: ['line.a', 'line.b'],
              formulaId: 'add',
              authorityRef: auth,
            })
          );
        },
      },
      {
        id: 'step_b',
        dependsOn: ['step_a'],
        run: (_ctx, s, record) => {
          s.b = s.a * 2;
          record(
            createDollarLineTrace({
              lineId: 'line.b',
              outputDollars: wholeDollars(s.b),
              inputs: ['line.a'],
              formulaId: 'double',
              authorityRef: auth,
            })
          );
        },
      },
      {
        id: 'step_a',
        dependsOn: [],
        run: (_ctx, s, record) => {
          s.a = 10;
          record(
            createDollarLineTrace({
              lineId: 'line.a',
              outputDollars: wholeDollars(s.a),
              inputs: [],
              formulaId: 'const',
              authorityRef: auth,
            })
          );
        },
      },
    ];

    const result = runDagPasses(passes, null, state);
    expect(result.executionOrder).toEqual(['step_a', 'step_b', 'step_c']);
    expect(result.state.c).toBe(30);
    expect(result.auditTrace.map((e) => e.lineId)).toEqual(['line.a', 'line.b', 'line.c']);
    expect(Object.isFrozen(result.auditTrace[0])).toBe(true);
    expect(Object.isFrozen(result.auditTrace[0]!.inputs)).toBe(true);
  });

  it('rejects duplicate pass IDs, missing dependencies, cycles, and duplicate audit lineIds', () => {
    const auth = getRuleset(2026).capabilityManifest.forms.F1040.authority;

    expect(() =>
      topologicalSortPasses([
        { id: 'dup', dependsOn: [], run: () => {} },
        { id: 'dup', dependsOn: [], run: () => {} },
      ])
    ).toThrow(/Duplicate DAG pass/);

    expect(() =>
      topologicalSortPasses([{ id: 'p1', dependsOn: ['missing'], run: () => {} }])
    ).toThrow(/unknown pass/);

    expect(() =>
      topologicalSortPasses([
        { id: 'p1', dependsOn: ['p2'], run: () => {} },
        { id: 'p2', dependsOn: ['p1'], run: () => {} },
      ])
    ).toThrow(/Cycle detected/);

    expect(() =>
      runDagPasses(
        [
          {
            id: 'p1',
            dependsOn: [],
            run: (_ctx, _s, record) => {
              record(
                createDollarLineTrace({
                  lineId: 'dup.line',
                  outputDollars: wholeDollars(1),
                  inputs: [],
                  formulaId: 'x',
                  authorityRef: auth,
                })
              );
              record(
                createDollarLineTrace({
                  lineId: 'dup.line',
                  outputDollars: wholeDollars(2),
                  inputs: [],
                  formulaId: 'y',
                  authorityRef: auth,
                })
              );
            },
          },
        ],
        null,
        {}
      )
    ).toThrow(/Duplicate audit trace lineId/);
  });
});
