import { z } from 'zod';

/** Verification lifecycle status for extracted provenance metadata. */
export const VERIFICATION_STATUSES = [
  'extracted',
  'user_confirmed',
  'reviewer_verified',
] as const;

/** Verification status enum. */
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

/** Sidecar provenance record describing the source document & extraction confidence of one leaf field. */
export const FieldProvenanceSchema = z
  .object({
    source_doc_id: z.string().min(1).max(64),
    box_ref: z.string().min(1).max(64),
    confidence: z.number().min(0).max(1),
    extractor_id: z.string().min(1).max(64).optional(),
    page: z.int().positive().optional(),
    bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
    snippet_hash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    verification_status: z.enum(VERIFICATION_STATUSES).default('extracted'),
  })
  .strict();

export type FieldProvenance = z.infer<typeof FieldProvenanceSchema>;

/** RFC 6901 non-empty JSON Pointer syntax (all segments begin with `/`; valid escapes `~0` / `~1` only). */
export const RFC6901_POINTER_REGEX = /^\/(?:[^~/]|~[01])*(?:\/(?:[^~/]|~[01])*)*$/;

/** Zod schema validating an RFC 6901 JSON Pointer key. */
export const JsonPointerKeySchema = z
  .string()
  .regex(RFC6901_POINTER_REGEX, 'Must be a valid RFC 6901 JSON Pointer');

/** Sidecar map keyed by RFC 6901 JSON Pointer into `TaxIRReturnInput`. */
export const ProvenanceMapSchema = z.record(JsonPointerKeySchema, FieldProvenanceSchema);

export type ProvenanceMap = z.infer<typeof ProvenanceMapSchema>;

const FORBIDDEN_PROTO_TOKENS = new Set(['__proto__', 'constructor', 'prototype']);
const ARRAY_INDEX_REGEX = /^(?:0|[1-9][0-9]*)$/;

function unescapeJsonPointerToken(token: string): string {
  // RFC 6901 §4: MUST replace `~1` -> `/` before replacing `~0` -> `~`.
  return token.replace(/~1/g, '/').replace(/~0/g, '~');
}

/**
 * Parses a non-empty RFC 6901 JSON Pointer string into unescaped reference tokens,
 * returning `null` if the syntax is invalid.
 */
export function parseJsonPointerTokens(pointer: string): string[] | null {
  if (!RFC6901_POINTER_REGEX.test(pointer)) {
    return null;
  }
  return pointer.slice(1).split('/').map(unescapeJsonPointerToken);
}

/** Result of resolving an RFC 6901 JSON Pointer against a payload. */
export type JsonPointerResolution =
  | { readonly ok: true; readonly value: unknown; readonly isLeaf: boolean }
  | { readonly ok: false; readonly reason: string };

/**
 * Resolves an RFC 6901 JSON Pointer against `root`, enforcing strict array index
 * rules and leaf classification.
 */
export function resolveJsonPointer(root: unknown, pointer: string): JsonPointerResolution {
  const tokens = parseJsonPointerTokens(pointer);
  if (tokens === null) {
    return { ok: false, reason: `Invalid RFC 6901 JSON Pointer syntax: ${pointer}` };
  }

  let current: unknown = root;
  for (const token of tokens) {
    if (FORBIDDEN_PROTO_TOKENS.has(token)) {
      return { ok: false, reason: `Disallowed prototype token in pointer: ${pointer}` };
    }

    if (Array.isArray(current)) {
      if (!ARRAY_INDEX_REGEX.test(token)) {
        return { ok: false, reason: `Invalid array index "${token}" in pointer ${pointer}` };
      }
      const idx = Number(token);
      if (!Number.isSafeInteger(idx) || idx < 0 || idx >= current.length) {
        return { ok: false, reason: `Array index ${token} out of bounds in pointer ${pointer}` };
      }
      current = current[idx];
      continue;
    }

    if (typeof current === 'object' && current !== null) {
      const record = current as Record<string, unknown>;
      if (!Object.hasOwn(record, token) || record[token] === undefined) {
        return { ok: false, reason: `Missing property "${token}" in pointer ${pointer}` };
      }
      current = record[token];
      continue;
    }

    return { ok: false, reason: `Cannot traverse scalar value at token "${token}" in ${pointer}` };
  }

  const isLeaf = current === null || typeof current !== 'object';
  return { ok: true, value: current, isLeaf };
}

/**
 * Validates every entry in a `ProvenanceMap` against `payload` inside a Zod `.superRefine()` context,
 * rejecting self-referential `/provenance` paths, missing paths, and non-leaf container targets.
 */
export function validateProvenanceAgainstPayload(
  payload: unknown,
  provenance: ProvenanceMap,
  ctx: z.RefinementCtx,
  basePath: PropertyKey[] = []
): void {
  for (const pointer of Object.keys(provenance)) {
    const tokens = parseJsonPointerTokens(pointer);
    if (tokens === null) {
      ctx.addIssue({
        code: 'custom',
        path: [...basePath, pointer],
        message: `Invalid RFC 6901 JSON Pointer "${pointer}"`,
      });
      continue;
    }

    if (tokens[0] === 'provenance') {
      ctx.addIssue({
        code: 'custom',
        path: [...basePath, pointer],
        message: `Provenance pointer "${pointer}" cannot reference the provenance map itself`,
      });
      continue;
    }

    const resolution = resolveJsonPointer(payload, pointer);
    if (!resolution.ok) {
      ctx.addIssue({
        code: 'custom',
        path: [...basePath, pointer],
        message: resolution.reason,
      });
      continue;
    }

    if (!resolution.isLeaf) {
      ctx.addIssue({
        code: 'custom',
        path: [...basePath, pointer],
        message: `Provenance pointer "${pointer}" must target a scalar leaf field, not an object or array`,
      });
    }
  }
}

/**
 * Returns a `ProvenanceMapSchema` bound via `.superRefine()` to validate all RFC 6901
 * JSON Pointers against the supplied `payload`.
 */
export function createProvenanceMapSchemaFor(payload: unknown) {
  return ProvenanceMapSchema.superRefine((provenance, ctx) => {
    validateProvenanceAgainstPayload(payload, provenance, ctx, []);
  });
}
