import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  findForbiddenIdentityKeys,
  FORM_IDS,
  getRuleset,
  HARD_STOP_LINT_CODES,
  serializeRfc8785,
  type AuthorityManifest,
} from '@taxir/core';
import { buildStaticIntakeManifest, type StaticIntakeManifest } from '../src/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const MANIFEST_PATH = resolve(__dirname, '../manifests/taxir-intake-2026.0.json');
const SOURCES_2026_PATH = resolve(__dirname, '../../../sources/2026/manifest.json');

describe('Static RFC 8785 intake manifest parity & integrity', () => {
  it('matches packages/intake/manifests/taxir-intake-2026.0.json byte-for-byte in RFC 8785 form', () => {
    const diskRaw = readFileSync(MANIFEST_PATH, 'utf8');
    const diskParsed = JSON.parse(diskRaw) as StaticIntakeManifest;
    const generated = buildStaticIntakeManifest(2026);
    const expectedRaw = `${serializeRfc8785(generated)}\n`;

    expect(diskRaw).toBe(expectedRaw);
    expect(diskParsed).toEqual(generated);
  });

  it('contains zero forbidden identity keys and covers all FORM_IDS and HARD_STOP_LINT_CODES', () => {
    const manifest = buildStaticIntakeManifest(2026);
    const sources2026 = JSON.parse(readFileSync(SOURCES_2026_PATH, 'utf8')) as AuthorityManifest;
    const ruleset2026 = getRuleset(2026);

    expect(findForbiddenIdentityKeys(manifest)).toEqual([]);
    expect(manifest.capabilityManifest).toEqual(ruleset2026.capabilityManifest);

    for (const formId of FORM_IDS) {
      expect(manifest.capabilityManifest.forms[formId]).toBeDefined();
    }

    const triggerLintCodes = new Set(
      manifest.formTriggers.map((t) => t.lintCode).filter((c): c is NonNullable<typeof c> => c !== undefined)
    );
    for (const hardStopCode of HARD_STOP_LINT_CODES) {
      expect(triggerLintCodes.has(hardStopCode)).toBe(true);
    }

    for (const trigger of manifest.formTriggers) {
      expect(sources2026.sources[trigger.authorityRef.sourceId]).toBeDefined();
    }
    for (const box of manifest.boxCatalog) {
      expect(sources2026.sources[box.authorityRef.sourceId]).toBeDefined();
    }
    for (const fact of manifest.ruleFacts) {
      expect(sources2026.sources[fact.authorityRef.sourceId]).toBeDefined();
    }
  });
});
