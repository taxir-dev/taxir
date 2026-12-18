import type { AuditTraceEntry } from '@taxir/core';
import { createAuditTraceEntry } from './audit-trace.js';

/** Callback provided to each DAG pass to append immutable `AuditTraceEntry` records. */
export type AuditTraceRecorder = (entry: AuditTraceEntry) => void;

/** Single topological pass node in the calculation DAG. */
export interface DagPassNode<TContext, TState> {
  readonly id: string;
  readonly dependsOn: readonly string[];
  readonly run: (ctx: TContext, state: TState, record: AuditTraceRecorder) => void;
}

/** Result of executing a topologically ordered DAG of calculation passes. */
export interface DagRunResult<TState> {
  readonly state: TState;
  readonly executionOrder: readonly string[];
  readonly auditTrace: readonly AuditTraceEntry[];
}

/**
 * Deterministically sorts DAG pass nodes in topological dependency order using Kahn's
 * algorithm, breaking ready-queue ties by original declaration index.
 * Rejects duplicate IDs, missing dependencies, and dependency cycles.
 */
export function topologicalSortPasses<TContext, TState>(
  nodes: readonly DagPassNode<TContext, TState>[]
): readonly DagPassNode<TContext, TState>[] {
  const indexById = new Map<string, number>();
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    if (indexById.has(node.id)) {
      throw new Error(`Duplicate DAG pass id "${node.id}"`);
    }
    indexById.set(node.id, i);
  }

  const inDegree = new Array<number>(nodes.length).fill(0);
  const dependents: number[][] = Array.from({ length: nodes.length }, () => []);

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    const seenDeps = new Set<string>();
    for (const depId of node.dependsOn) {
      const depIndex = indexById.get(depId);
      if (depIndex === undefined) {
        throw new Error(`DAG pass "${node.id}" depends on unknown pass "${depId}"`);
      }
      if (seenDeps.has(depId)) {
        continue;
      }
      seenDeps.add(depId);
      inDegree[i]! += 1;
      dependents[depIndex]!.push(i);
    }
  }

  const ready: number[] = [];
  for (let i = 0; i < nodes.length; i++) {
    if (inDegree[i] === 0) {
      ready.push(i);
    }
  }

  const sorted: DagPassNode<TContext, TState>[] = [];
  while (ready.length > 0) {
    ready.sort((a, b) => a - b);
    const currentIdx = ready.shift()!;
    sorted.push(nodes[currentIdx]!);

    for (const nextIdx of dependents[currentIdx]!) {
      inDegree[nextIdx]! -= 1;
      if (inDegree[nextIdx] === 0) {
        ready.push(nextIdx);
      }
    }
  }

  if (sorted.length !== nodes.length) {
    const cyclicIds = nodes
      .filter((_, idx) => inDegree[idx]! > 0)
      .map((node) => node.id);
    throw new Error(`Cycle detected in calculation DAG involving passes: ${cyclicIds.join(', ')}`);
  }

  return Object.freeze(sorted);
}

/**
 * Executes a DAG of calculation passes in topological order while validating and
 * recording unique line-by-line `AuditTraceEntry` items.
 */
export function runDagPasses<TContext, TState>(
  nodes: readonly DagPassNode<TContext, TState>[],
  ctx: TContext,
  initialState: TState
): DagRunResult<TState> {
  const orderedNodes = topologicalSortPasses(nodes);
  const auditTrace: AuditTraceEntry[] = [];
  const seenLineIds = new Set<string>();
  const executionOrder: string[] = [];

  const record: AuditTraceRecorder = (entry) => {
    const validated = createAuditTraceEntry(entry);
    if (seenLineIds.has(validated.lineId)) {
      throw new Error(`Duplicate audit trace lineId "${validated.lineId}"`);
    }
    seenLineIds.add(validated.lineId);
    auditTrace.push(validated);
  };

  for (const node of orderedNodes) {
    executionOrder.push(node.id);
    node.run(ctx, initialState, record);
  }

  return Object.freeze({
    state: initialState,
    executionOrder: Object.freeze(executionOrder),
    auditTrace: Object.freeze(auditTrace),
  });
}
