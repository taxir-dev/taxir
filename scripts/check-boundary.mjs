#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();

const args = process.argv.slice(2);
const releaseTagIdx = args.indexOf('--release-tag');
const releaseTag = releaseTagIdx !== -1 ? args[releaseTagIdx + 1] ?? '' : '';
const isStableRelease = /^v\d{4}\.\d+\.\d+$/.test(releaseTag);

const FORBIDDEN_PII_IDENTIFIERS = [
  'ssn',
  'itin',
  'atin',
  'employer_ein',
  'employerEin',
  'payer_ein',
  'payerEin',
  'business_ein',
  'businessEin',
  'street_address',
  'streetAddress',
  'routing_number',
  'routingNumber',
  'bank_account',
  'bankAccount',
  'iban',
  'ip_pin',
  'ipPin',
  'prior_year_agi',
  'priorYearAgi',
  'self_select_pin',
  'selfSelectPin',
  'efin',
  'etin',
  'ptin',
  'form_8879',
  'form8879',
];

const FORBIDDEN_IMPORTS = [
  'node:http',
  'node:https',
  'node:net',
  'node:tls',
  'node:dgram',
  'http',
  'https',
  'pg',
  'redis',
  'ioredis',
  'drizzle-orm',
  'stripe',
  '@aws-sdk/',
  '@google-cloud/',
];

const SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bsk_(?:live|test)_[A-Za-z0-9]{16,}\b/,
  /\bghp_[A-Za-z0-9]{20,}\b/,
  /\bnpm_[A-Za-z0-9]{20,}\b/,
];

const SKIP_DIRS = new Set(['.git', 'node_modules', '.turbo', 'dist', 'coverage']);

function walk(dir, matcher) {
  const results = [];
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return results;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...walk(full, matcher));
    } else if (matcher(full)) {
      results.push(full);
    }
  }
  return results;
}

function stripCommentsPreserveLines(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '');
}

const violations = [];

// 1. Scan packages/*/src for forbidden PII/identity identifiers, side-effect imports, and stable draft gates
const packageSrcFiles = walk(join(ROOT, 'packages'), (file) => {
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  if (!/^packages\/[^/]+\/src\/.+\.(ts|tsx|js|mjs)$/.test(rel)) return false;
  if (rel === 'packages/core/src/boundary/forbidden-keys.ts') return false;
  return true;
});

const piiRegex = new RegExp(`\\b(${FORBIDDEN_PII_IDENTIFIERS.join('|')})\\b`);
const importRegex = /(?:from\s+['"]|import\s*\(\s*['"]|require\s*\(\s*['"])([^'"]+)['"]/;
const networkPrimitiveRegex = /\b(fetch\s*\(|XMLHttpRequest|WebSocket)\b/;

for (const file of packageSrcFiles) {
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  const raw = readFileSync(file, 'utf8');
  const stripped = stripCommentsPreserveLines(raw);
  const lines = stripped.split('\n');

  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    const piiMatch = line.match(piiRegex);
    if (piiMatch) {
      violations.push(`${rel}:${lineNo} forbidden zero-identity identifier "${piiMatch[1]}"`);
    }
    const impMatch = line.match(importRegex);
    if (impMatch) {
      const mod = impMatch[1];
      if (FORBIDDEN_IMPORTS.some((f) => mod === f || mod.startsWith(f))) {
        violations.push(`${rel}:${lineNo} forbidden side-effect/external import "${mod}"`);
      }
    }
    if (!rel.startsWith('packages/fixtures/')) {
      const netMatch = line.match(networkPrimitiveRegex);
      if (netMatch) {
        violations.push(`${rel}:${lineNo} forbidden runtime network primitive "${netMatch[1].trim()}"`);
      }
    }
    if (isStableRelease && /['"]IRS_DRAFT['"]/.test(line)) {
      violations.push(`${rel}:${lineNo} active IRS_DRAFT status blocked on stable release tag ${releaseTag}`);
    }
  });
}

// 2. Scan repo files for hardcoded private keys / API tokens
const repoTextFiles = walk(ROOT, (file) =>
  /\.(ts|tsx|js|mjs|cjs|json|md|yml|yaml)$/.test(file)
);

for (const file of repoTextFiles) {
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, idx) => {
    for (const pat of SECRET_PATTERNS) {
      if (pat.test(line)) {
        violations.push(`${rel}:${idx + 1} potential secret material matching ${pat}`);
      }
    }
  });
}

// 3. Optional caller-supplied forbidden terms (e.g., TAXIR_FORBIDDEN_TERMS=brand1,brand2)
const extraTerms = (process.env.TAXIR_FORBIDDEN_TERMS ?? '')
  .split(',')
  .map((t) => t.trim())
  .filter(Boolean);

if (extraTerms.length > 0) {
  const escaped = extraTerms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const termRegex = new RegExp(`\\b(${escaped.join('|')})\\b`, 'i');
  for (const file of repoTextFiles) {
    const rel = relative(ROOT, file).replace(/\\/g, '/');
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, idx) => {
      const m = line.match(termRegex);
      if (m) {
        violations.push(`${rel}:${idx + 1} forbidden term "${m[1]}"`);
      }
    });
  }
}

// 4. Stable release gate on sources/<year>/manifest.json
if (isStableRelease) {
  const manifestFiles = walk(join(ROOT, 'sources'), (file) => file.endsWith('manifest.json'));
  for (const file of manifestFiles) {
    const rel = relative(ROOT, file).replace(/\\/g, '/');
    const content = readFileSync(file, 'utf8');
    if (content.includes('"PENDING_PIN"')) {
      violations.push(`${rel} contains unpinned "PENDING_PIN" sha256 entries (blocked on stable tag ${releaseTag})`);
    }
  }
}

// 5. Archived-source seal: every sources/<year>/manifest.json entry must point at an
//    archived copy under sources/archive/sha256/ whose bytes re-hash to the pinned digest.
//    Fully offline, so pins stay verifiable even if the upstream document changes or disappears.
const ARCHIVE_PREFIX = 'sources/archive/sha256/';
let archivedSourceCount = 0;
const sourceManifestFiles = walk(join(ROOT, 'sources'), (file) => /[\\/]sources[\\/]\d{4}[\\/]manifest\.json$/.test(file));
for (const file of sourceManifestFiles) {
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  for (const [id, entry] of Object.entries(manifest.sources ?? {})) {
    const archivePath = entry.archivePath;
    if (typeof archivePath !== 'string' || archivePath.length === 0) {
      violations.push(`${rel} source "${id}" has no archivePath (run scripts/archive-sources.mjs)`);
      continue;
    }
    if (!archivePath.startsWith(ARCHIVE_PREFIX) || archivePath.includes('..')) {
      violations.push(`${rel} source "${id}" archivePath "${archivePath}" must live under ${ARCHIVE_PREFIX}`);
      continue;
    }
    const stem = archivePath.slice(ARCHIVE_PREFIX.length).replace(/\.[^.]+$/, '');
    if (stem !== entry.sha256) {
      violations.push(`${rel} source "${id}" archivePath "${archivePath}" is not named after its pinned sha256 ${entry.sha256}`);
      continue;
    }
    let bytes;
    try {
      bytes = readFileSync(join(ROOT, archivePath));
    } catch {
      violations.push(`${rel} source "${id}" archived file "${archivePath}" is missing`);
      continue;
    }
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== entry.sha256) {
      violations.push(`${rel} source "${id}" archived file "${archivePath}" hashes to ${actual}, expected ${entry.sha256}`);
      continue;
    }
    archivedSourceCount++;
  }
}

if (violations.length > 0) {
  console.error(`Boundary check failed with ${violations.length} violation(s):`);
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log(
  `Boundary check passed (${packageSrcFiles.length} package source file(s), ${repoTextFiles.length} repo file(s) scanned, ` +
    `${archivedSourceCount} archived source(s) verified` +
    (isStableRelease ? `, stable release gate active for ${releaseTag}` : '') +
    ').'
);
