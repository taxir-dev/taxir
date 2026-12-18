import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTaxIRInputJsonSchema } from '../src/schemas/json-schema.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const outPath = resolve(__dirname, '../schemas/taxir-input-2026.0.schema.json');

const jsonSchema = buildTaxIRInputJsonSchema();
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(jsonSchema, null, 2)}\n`, 'utf8');

console.log(`Exported Draft 2020-12 JSON Schema to ${outPath}`);
