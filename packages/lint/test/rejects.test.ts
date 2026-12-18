import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AuthorityManifest } from '@taxir/core';
import {
  explainIrsReject,
  IRS_REJECT_CATALOG,
  IRS_REJECT_CODES,
} from '../src/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest2026(): AuthorityManifest {
  const raw = readFileSync(resolve(REPO_ROOT, 'sources/2026/manifest.json'), 'utf8');
  return JSON.parse(raw) as AuthorityManifest;
}

describe('@taxir/lint IRS MeF Reject Remediation Catalog', () => {
  it('contains all 12 official reject codes from docs/ty2026-spec.md §6.2 with valid AuthorityRefs', () => {
    const manifest = loadManifest2026();
    expect(IRS_REJECT_CODES).toEqual([
      'IND-031-04',
      'IND-032-04',
      'IND-181-01',
      'IND-182-01',
      'IND-517-01',
      'IND-517-02',
      'IND-901-01',
      'F1040-035',
      'F1040-112',
      'F8962-070',
      '1099R-502-02',
      'R0000-904-03',
    ]);

    for (const code of IRS_REJECT_CODES) {
      const entry = IRS_REJECT_CATALOG[code];
      expect(entry).toBeDefined();
      expect(entry.irsErrorCode).toBe(code);
      expect(entry.category.length).toBeGreaterThan(0);
      expect(entry.rootCause.length).toBeGreaterThan(0);
      expect(entry.remediationHint.length).toBeGreaterThan(0);
      expect(entry.authorityRef.effectiveTaxYear).toBe(2026);
      expect(manifest.sources[entry.authorityRef.sourceId]).toBeDefined();
      expect(explainIrsReject(code)).toEqual(entry);
    }
  });

  it('performs case-insensitive and whitespace-trimmed lookup', () => {
    expect(explainIrsReject('  ind-031-04  ')?.irsErrorCode).toBe('IND-031-04');
    expect(explainIrsReject('f8962-070')?.irsErrorCode).toBe('F8962-070');
    expect(explainIrsReject('1099r-502-02')?.irsErrorCode).toBe('1099R-502-02');
    expect(explainIrsReject('r0000-904-03')?.irsErrorCode).toBe('R0000-904-03');
  });

  it('marks non-retryable electronic locks accurately', () => {
    expect(explainIrsReject('IND-901-01')?.retryableElectronically).toBe(false);
    expect(explainIrsReject('R0000-904-03')?.retryableElectronically).toBe(false);

    for (const code of [
      'IND-031-04',
      'IND-032-04',
      'IND-181-01',
      'IND-182-01',
      'IND-517-01',
      'IND-517-02',
      'F1040-035',
      'F1040-112',
      'F8962-070',
      '1099R-502-02',
    ] as const) {
      expect(explainIrsReject(code)?.retryableElectronically).toBe(true);
    }
  });

  it('returns null for unknown, empty, or prototype property keys', () => {
    expect(explainIrsReject('UNKNOWN-999')).toBeNull();
    expect(explainIrsReject('')).toBeNull();
    expect(explainIrsReject('   ')).toBeNull();
    expect(explainIrsReject('toString')).toBeNull();
    expect(explainIrsReject('constructor')).toBeNull();
  });
});
