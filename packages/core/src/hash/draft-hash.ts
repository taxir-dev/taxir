import { createHash } from 'node:crypto';
import { canonicalizeTaxIR, serializeRfc8785 } from './rfc8785.js';

/** Domain separation prefix for canonical Tier 3 `input_hash`. */
export const INPUT_HASH_DOMAIN_PREFIX = 'taxir:input:2026.0:' as const;

/** Domain separation prefix for canonical `output_hash`. */
export const OUTPUT_HASH_DOMAIN_PREFIX = 'taxir:output:2026.0:' as const;

/** Domain separation prefix for immutable `draft_hash`. */
export const DRAFT_HASH_DOMAIN_PREFIX = 'taxir:draft:2026.0:' as const;

/** Inputs required to compute the composite `draft_hash` commitment. */
export interface DraftHashParams {
  readonly schemaVersion: string;
  readonly calcVersion: string;
  readonly input_hash: string;
  readonly output_hash: string;
}

/** Complete three-tier cryptographic hash bundle for a compiled TaxIR draft. */
export interface DraftHashes {
  readonly input_hash: string;
  readonly output_hash: string;
  readonly draft_hash: string;
}

function sha256Hex(payload: string): string {
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

/**
 * Returns a shallow copy of `input` omitting the mutable top-level `provenance`
 * sidecar map so verification-status upgrades preserve `input_hash` and `draft_hash`.
 */
export function stripMutableProvenance<T extends Record<string, unknown>>(
  input: T
): Omit<T, 'provenance'> {
  const { provenance: _omitted, ...taxAffecting } = input;
  return taxAffecting;
}

/**
 * Computes `sha256("taxir:input:2026.0:" + jcs(canonicalTaxAffectingInput))`,
 * excluding mutable `provenance` metadata and canonicalizing `*_ref` arrays.
 */
export function computeInputHash(
  input: Record<string, unknown>,
  domainPrefix: string = INPUT_HASH_DOMAIN_PREFIX
): string {
  const canonicalPayload = canonicalizeTaxIR(stripMutableProvenance(input));
  return sha256Hex(`${domainPrefix}${canonicalPayload}`);
}

/**
 * Computes `sha256("taxir:output:2026.0:" + jcs(computedReturn.forms))`.
 */
export function computeOutputHash(
  forms: unknown,
  domainPrefix: string = OUTPUT_HASH_DOMAIN_PREFIX
): string {
  const canonicalPayload = canonicalizeTaxIR(forms);
  return sha256Hex(`${domainPrefix}${canonicalPayload}`);
}

/**
 * Computes `sha256("taxir:draft:2026.0:" + jcs({ schemaVersion, calcVersion, input_hash, output_hash }))`.
 */
export function computeDraftHash(
  params: DraftHashParams,
  domainPrefix: string = DRAFT_HASH_DOMAIN_PREFIX
): string {
  const commitmentPayload = serializeRfc8785({
    schemaVersion: params.schemaVersion,
    calcVersion: params.calcVersion,
    input_hash: params.input_hash,
    output_hash: params.output_hash,
  });
  return sha256Hex(`${domainPrefix}${commitmentPayload}`);
}

/**
 * Computes `{ input_hash, output_hash, draft_hash }` in a single call.
 */
export function computeAllDraftHashes(params: {
  readonly input: Record<string, unknown>;
  readonly forms: unknown;
  readonly schemaVersion: string;
  readonly calcVersion: string;
}): DraftHashes {
  const input_hash = computeInputHash(params.input);
  const output_hash = computeOutputHash(params.forms);
  const draft_hash = computeDraftHash({
    schemaVersion: params.schemaVersion,
    calcVersion: params.calcVersion,
    input_hash,
    output_hash,
  });
  return { input_hash, output_hash, draft_hash };
}
