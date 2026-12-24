#!/usr/bin/env node
/**
 * Maintainer tool: archive the exact bytes of every Tier-1 authority listed in
 * `sources/<year>/manifest.json` into the content-addressed store
 * `sources/archive/sha256/<hex>.<ext>`, and record `archivePath` in the manifest.
 *
 * The archive seals each pinned digest so it stays verifiable offline even after
 * the upstream document is revised in place, moved, or removed (e.g. IRS drafts
 * under `irs.gov/pub/irs-dft` disappear once finals are published).
 * `pnpm check:boundary` re-hashes every archived file on each CI run.
 *
 * This script performs network requests and is NOT part of any published package.
 *
 * Usage:
 *   node scripts/archive-sources.mjs [--year 2025|2026] [--id <sourceId>] [--repin <sourceId> ...]
 *
 * By default a downloaded document must match its already-pinned `sha256`; a
 * mismatch is reported and the entry is left untouched. Pass `--repin <sourceId>`
 * to deliberately accept new upstream bytes (new source, URL change, or a
 * reviewed upstream revision).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const ROOT = process.cwd();
const SOURCES_DIR = join(ROOT, 'sources');
const ARCHIVE_DIR = join(SOURCES_DIR, 'archive', 'sha256');
const USER_AGENT = 'Mozilla/5.0 (compatible; taxir-source-archiver; +https://github.com/taxir-dev/taxir)';

function parseArgs(argv) {
  const opts = { years: [], ids: [], repin: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === '--year' && value) {
      opts.years.push(value);
      i++;
    } else if (flag === '--id' && value) {
      opts.ids.push(value);
      i++;
    } else if (flag === '--repin' && value) {
      opts.repin.add(value);
      i++;
    } else {
      throw new Error(`Unknown or incomplete argument: ${flag}`);
    }
  }
  return opts;
}

function extensionFor(contentType, url) {
  const ct = (contentType ?? '').toLowerCase();
  if (ct.includes('application/pdf')) return '.pdf';
  if (ct.includes('text/html')) return '.html';
  if (ct.includes('application/xml') || ct.includes('text/xml')) return '.xml';
  if (ct.includes('text/plain')) return '.txt';
  const fromUrl = extname(new URL(url).pathname).toLowerCase();
  return fromUrl || '.bin';
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

async function download(url) {
  const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText} for ${url}`);
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  return { bytes, contentType: res.headers.get('content-type') };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const years =
    opts.years.length > 0
      ? opts.years
      : readdirSync(SOURCES_DIR).filter((d) => /^\d{4}$/.test(d) && existsSync(join(SOURCES_DIR, d, 'manifest.json')));

  mkdirSync(ARCHIVE_DIR, { recursive: true });
  const failures = [];
  let archived = 0;

  for (const year of years) {
    const manifestPath = join(SOURCES_DIR, year, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    let changed = false;

    for (const [id, entry] of Object.entries(manifest.sources)) {
      if (opts.ids.length > 0 && !opts.ids.includes(id) && !opts.repin.has(id)) continue;

      let result;
      try {
        result = await download(entry.canonicalUrl);
      } catch (err) {
        failures.push(`${year}/${id}: ${err.message}`);
        continue;
      }

      const digest = createHash('sha256').update(result.bytes).digest('hex');
      const repin = opts.repin.has(id);
      if (digest !== entry.sha256 && !repin) {
        failures.push(
          `${year}/${id}: upstream sha256 ${digest} != pinned ${entry.sha256} (review the change, then rerun with --repin ${id})`
        );
        continue;
      }

      const file = join(ARCHIVE_DIR, `${digest}${extensionFor(result.contentType, entry.canonicalUrl)}`);
      if (!existsSync(file)) writeFileSync(file, result.bytes);

      // Rebuild the entry so `archivePath` sits directly after `sha256`.
      const next = {};
      for (const [key, value] of Object.entries(entry)) {
        if (key === 'archivePath') continue;
        next[key] = key === 'sha256' ? digest : key === 'lastCheckedAt' ? today() : value;
        if (key === 'sha256') next.archivePath = relative(ROOT, file).replace(/\\/g, '/');
      }
      if (!('lastCheckedAt' in next)) next.lastCheckedAt = today();
      manifest.sources[id] = next;
      changed = true;
      archived++;
      console.log(`${repin && digest !== entry.sha256 ? 'repinned' : 'archived'}  ${year}/${id} -> ${next.archivePath}`);
    }

    if (changed) writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }

  console.log(`\n${archived} source(s) archived.`);
  if (failures.length > 0) {
    console.error(`${failures.length} source(s) not archived:`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
