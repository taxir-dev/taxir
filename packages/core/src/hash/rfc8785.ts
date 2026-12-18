import { CANONICAL_REF_KEYS } from '../types/index.js';

const ANY_REF_KEY_PATTERN = /^[a-z][a-z0-9_]*_ref$/;

/**
 * Compares two strings strictly by UTF-16 code unit order per RFC 8785 §3.2.3.
 */
export function compareUtf16CodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

/**
 * Serializes any JSON-compatible value into canonical RFC 8785 (JCS) form:
 * - Normalizes all strings and object keys to Unicode NFC
 * - Strips object properties whose value is `undefined`
 * - Sorts object keys lexicographically by UTF-16 code units
 * - Normalizes `-0` to `0` and rejects `NaN` / `Infinity` / `-Infinity`
 */
export function serializeRfc8785(value: unknown): string {
  if (value === null) {
    return 'null';
  }

  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';

    case 'number': {
      if (!Number.isFinite(value)) {
        throw new RangeError(`RFC 8785 serialization rejects non-finite number: ${String(value)}`);
      }
      const normalized = value === 0 ? 0 : value;
      return JSON.stringify(normalized);
    }

    case 'string':
      return JSON.stringify(value.normalize('NFC'));

    case 'undefined':
    case 'function':
    case 'symbol':
    case 'bigint':
      throw new TypeError(`RFC 8785 serialization cannot encode type "${typeof value}"`);

    case 'object': {
      if (Array.isArray(value)) {
        const parts: string[] = new Array<string>(value.length);
        for (let i = 0; i < value.length; i++) {
          if (value[i] === undefined) {
            throw new TypeError(`RFC 8785 array element at index ${i} cannot be undefined`);
          }
          parts[i] = serializeRfc8785(value[i]);
        }
        return `[${parts.join(',')}]`;
      }

      if (!isPlainObject(value)) {
        throw new TypeError('RFC 8785 serialization only supports plain objects and arrays');
      }

      const normalizedEntries = new Map<string, unknown>();
      for (const [rawKey, rawVal] of Object.entries(value)) {
        if (rawVal === undefined) {
          continue;
        }
        const nfcKey = rawKey.normalize('NFC');
        if (normalizedEntries.has(nfcKey)) {
          throw new Error(`RFC 8785 key collision after NFC normalization: ${JSON.stringify(nfcKey)}`);
        }
        normalizedEntries.set(nfcKey, rawVal);
      }

      const sortedKeys = Array.from(normalizedEntries.keys()).sort(compareUtf16CodeUnits);
      const serializedFields = sortedKeys.map(
        (key) => `${JSON.stringify(key)}:${serializeRfc8785(normalizedEntries.get(key))}`
      );
      return `{${serializedFields.join(',')}}`;
    }

    default:
      throw new TypeError(`RFC 8785 serialization cannot encode type "${typeof value}"`);
  }
}

function findPrimaryRefKey(items: readonly Record<string, unknown>[]): string | null {
  for (const candidate of CANONICAL_REF_KEYS) {
    if (items.every((item) => typeof item[candidate] === 'string')) {
      return candidate;
    }
  }

  const firstKeys = Object.keys(items[0]!)
    .filter((key) => ANY_REF_KEY_PATTERN.test(key) && typeof items[0]![key] === 'string')
    .sort(compareUtf16CodeUnits);

  for (const candidate of firstKeys) {
    if (items.every((item) => typeof item[candidate] === 'string')) {
      return candidate;
    }
  }

  return null;
}

/**
 * Recursively clones plain objects and arrays, deterministically sorting any array of
 * `*_ref`-keyed objects by its primary opaque `*_ref` identifier (with JCS tie-breaking
 * when slips share a grouping key such as `payer_ref`).
 */
export function canonicalizeRefArrays<T>(value: T): T {
  if (Array.isArray(value)) {
    const clonedItems = value.map((item) => canonicalizeRefArrays(item));
    if (clonedItems.length > 1 && clonedItems.every((item) => isPlainObject(item))) {
      const refKey = findPrimaryRefKey(clonedItems);
      if (refKey !== null) {
        clonedItems.sort((a, b) => {
          const refA = (a[refKey] as string).normalize('NFC');
          const refB = (b[refKey] as string).normalize('NFC');
          const primaryCmp = compareUtf16CodeUnits(refA, refB);
          if (primaryCmp !== 0) {
            return primaryCmp;
          }
          return compareUtf16CodeUnits(serializeRfc8785(a), serializeRfc8785(b));
        });
      }
    }
    return clonedItems as unknown as T;
  }

  if (isPlainObject(value)) {
    const clonedObj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        clonedObj[k] = canonicalizeRefArrays(v);
      }
    }
    return clonedObj as T;
  }

  return value;
}

/**
 * Runs Pass 0 `*_ref` array canonicalization followed by RFC 8785 (JCS) serialization.
 */
export function canonicalizeTaxIR(value: unknown): string {
  return serializeRfc8785(canonicalizeRefArrays(value));
}
