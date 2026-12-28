/**
 * Canonical `FORBIDDEN_IDENTITY_KEYS` blocklist from `docs/zero-identity-boundary.md` §5.
 * Note: `scripts/check-boundary.mjs` explicitly exempts this file from identifier scanning.
 */
export const FORBIDDEN_IDENTITY_KEYS = [
  'ssn',
  'itin',
  'atin',
  'ein',
  'tin',
  'dob',
  'birth_date',
  'birthdate',
  'first_name',
  'middle_name',
  'last_name',
  'full_name',
  'legal_name',
  'taxpayer_name',
  'spouse_name',
  'dependent_name',
  'employer_name',
  'payer_name',
  'business_name',
  'entity_name',
  'institution_name',
  'street',
  'address',
  'address_line',
  'zip',
  'postal_code',
  'phone',
  'email',
  'routing',
  'aba',
  'iban',
  'swift',
  'account_number',
  'bank_account',
  'ip_pin',
  'prior_year_agi',
  'prior_year_pin',
  'self_select_pin',
  'efin',
  'etin',
  'ptin',
  'form_8879',
] as const;

/** Union of canonical forbidden identity key rules. */
export type ForbiddenIdentityKey = (typeof FORBIDDEN_IDENTITY_KEYS)[number];

/**
 * Tier 3 non-PII boolean eligibility indicators that contain the token `ssn`
 * solely as a statutory compliance flag (never storing a TIN value).
 */
export const ALLOWED_NON_IDENTITY_INDICATOR_KEYS: ReadonlySet<string> = new Set([
  'hasvalidworkssnind',
  'hasvalidssnforseniordeduction',
  'spousehasvalidssnforseniordeduction',
  'taxpayerhasvalidworkssnind',
  'spousehasvalidworkssnind',
  'taxpayerhasvalidssnfortipsind',
  'spousehasvalidssnfortipsind',
  'taxpayerhasvalidssnforovertimeind',
  'spousehasvalidssnforovertimeind',
]);

/** Single forbidden identity-key violation discovered during payload inspection. */
export interface IdentityKeyViolation {
  readonly path: string;
  readonly key: string;
  readonly matchedRule: ForbiddenIdentityKey;
}

/** Error thrown when a payload violates the `@taxir/core` zero-identity boundary. */
export class ZeroIdentityBoundaryError extends Error {
  readonly violations: readonly IdentityKeyViolation[];

  constructor(violations: readonly IdentityKeyViolation[]) {
    const summary = violations
      .slice(0, 5)
      .map((v) => `${v.path} (${v.key} -> ${v.matchedRule})`)
      .join(', ');
    const suffix = violations.length > 5 ? ` (+${violations.length - 5} more)` : '';
    super(`Zero-identity boundary violation: ${summary}${suffix}`);
    this.name = 'ZeroIdentityBoundaryError';
    this.violations = violations;
  }
}

const EXACT_FORBIDDEN_SET = new Set<string>(FORBIDDEN_IDENTITY_KEYS);
const NORMALIZED_FORBIDDEN_MAP = new Map<string, ForbiddenIdentityKey>();
const FORBIDDEN_TOKEN_SEQUENCES: Array<{
  readonly rule: ForbiddenIdentityKey;
  readonly tokens: readonly string[];
}> = [];

/** Normalizes an object key for case- and separator-insensitive comparison. */
export function normalizeIdentityKey(key: string): string {
  return key
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

/** Splits camelCase, PascalCase, digit boundaries, and separators into lowercase tokens. */
export function tokenizeIdentityKey(key: string): string[] {
  return key
    .normalize('NFC')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-zA-Z])([0-9])/g, '$1 $2')
    .replace(/([0-9])([a-zA-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0);
}

for (const rule of FORBIDDEN_IDENTITY_KEYS) {
  const norm = normalizeIdentityKey(rule);
  if (!NORMALIZED_FORBIDDEN_MAP.has(norm)) {
    NORMALIZED_FORBIDDEN_MAP.set(norm, rule);
  }
  FORBIDDEN_TOKEN_SEQUENCES.push({
    rule,
    tokens: tokenizeIdentityKey(rule),
  });
}

function unescapePointerSegment(segment: string): string {
  return segment.replace(/~1/g, '/').replace(/~0/g, '~');
}

function escapePointerSegment(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

/**
 * Checks whether a single key (or RFC 6901 pointer key) matches any rule in
 * `FORBIDDEN_IDENTITY_KEYS` (case- and separator-insensitive).
 */
export function matchForbiddenIdentityKey(key: string): ForbiddenIdentityKey | null {
  if (key.startsWith('/')) {
    const segments = key.slice(1).split('/').map(unescapePointerSegment);
    for (const segment of segments) {
      const matched = matchForbiddenIdentityKey(segment);
      if (matched !== null) {
        return matched;
      }
    }
    return null;
  }

  const normalized = normalizeIdentityKey(key);
  if (normalized.length === 0 || ALLOWED_NON_IDENTITY_INDICATOR_KEYS.has(normalized)) {
    return null;
  }

  if (EXACT_FORBIDDEN_SET.has(key)) {
    return key as ForbiddenIdentityKey;
  }

  const exact = NORMALIZED_FORBIDDEN_MAP.get(normalized);
  if (exact !== undefined) {
    return exact;
  }

  const tokens = tokenizeIdentityKey(key);
  if (tokens.length === 0) {
    return null;
  }

  for (const entry of FORBIDDEN_TOKEN_SEQUENCES) {
    const seq = entry.tokens;
    if (seq.length === 0 || seq.length > tokens.length) {
      continue;
    }
    for (let i = 0; i <= tokens.length - seq.length; i++) {
      let allMatch = true;
      for (let j = 0; j < seq.length; j++) {
        if (tokens[i + j] !== seq[j]) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        return entry.rule;
      }
    }
  }

  return null;
}

/** Returns `true` if `key` violates `FORBIDDEN_IDENTITY_KEYS`. */
export function isForbiddenIdentityKey(key: string): boolean {
  return matchForbiddenIdentityKey(key) !== null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

function walkPayload(
  node: unknown,
  path: string,
  seen: WeakSet<object>,
  violations: IdentityKeyViolation[]
): void {
  if (typeof node !== 'object' || node === null) {
    return;
  }
  if (seen.has(node)) {
    return;
  }
  seen.add(node);

  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      walkPayload(node[i], `${path}/${i}`, seen, violations);
    }
    return;
  }

  if (!isPlainRecord(node)) {
    return;
  }

  for (const [key, value] of Object.entries(node)) {
    const childPath = `${path}/${escapePointerSegment(key)}`;
    const matchedRule = matchForbiddenIdentityKey(key);
    if (matchedRule !== null) {
      violations.push({
        path: childPath,
        key,
        matchedRule,
      });
    }
    walkPayload(value, childPath, seen, violations);
  }
}

/**
 * Recursively inspects an arbitrary payload and returns all `IdentityKeyViolation`s
 * where any object key (or pointer key) matches `FORBIDDEN_IDENTITY_KEYS`.
 */
export function findForbiddenIdentityKeys(payload: unknown): IdentityKeyViolation[] {
  const violations: IdentityKeyViolation[] = [];
  walkPayload(payload, '', new WeakSet<object>(), violations);
  return violations;
}

/**
 * Asserts that `payload` contains zero keys matching `FORBIDDEN_IDENTITY_KEYS`,
 * throwing `ZeroIdentityBoundaryError` otherwise.
 */
export function assertNoForbiddenIdentityKeys(payload: unknown): void {
  const violations = findForbiddenIdentityKeys(payload);
  if (violations.length > 0) {
    throw new ZeroIdentityBoundaryError(violations);
  }
}
