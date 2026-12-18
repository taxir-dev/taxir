import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCHEMA_VERSION, serializeRfc8785, TAX_YEAR } from '@taxir/core';
import { buildStaticIntakeManifest } from '../src/manifest.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const outPath = resolve(__dirname, `../manifests/taxir-intake-${SCHEMA_VERSION}.json`);

const manifest = buildStaticIntakeManifest(TAX_YEAR);
const canonicalJson = serializeRfc8785(manifest);

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${canonicalJson}\n`, 'utf8');

console.log(`Exported RFC 8785 static intake manifest to ${outPath}`);
