import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildTaxIRInputJsonSchema, isForbiddenIdentityKey } from '../src/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const EXPORTED_SCHEMA_PATH = resolve(__dirname, '../schemas/taxir-input-2026.0.schema.json');

function walkSchemaNodes(node: unknown, visitor: (obj: Record<string, unknown>) => void): void {
  if (Array.isArray(node)) {
    for (const item of node) {
      walkSchemaNodes(item, visitor);
    }
    return;
  }
  if (typeof node === 'object' && node !== null) {
    const rec = node as Record<string, unknown>;
    visitor(rec);
    for (const value of Object.values(rec)) {
      walkSchemaNodes(value, visitor);
    }
  }
}

describe('Draft 2020-12 JSON Schema export parity & strictness', () => {
  it('matches packages/core/schemas/taxir-input-2026.0.schema.json exactly', () => {
    const diskJson = JSON.parse(readFileSync(EXPORTED_SCHEMA_PATH, 'utf8')) as Record<
      string,
      unknown
    >;
    const generated = buildTaxIRInputJsonSchema();
    expect(diskJson).toEqual(generated);
    expect(diskJson.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
  });

  it('contains zero untagged anyOf/oneOf unions, sets additionalProperties: false on all object schemas, and contains zero forbidden PII keys', () => {
    const schema = buildTaxIRInputJsonSchema();

    walkSchemaNodes(schema, (obj) => {
      expect(obj).not.toHaveProperty('anyOf');
      expect(obj).not.toHaveProperty('oneOf');

      if (obj.type === 'object') {
        // Object schemas with fixed `properties` MUST enforce additionalProperties: false.
        if (obj.properties !== undefined) {
          expect(obj.additionalProperties).toBe(false);
          for (const propName of Object.keys(obj.properties as Record<string, unknown>)) {
            expect(isForbiddenIdentityKey(propName)).toBe(false);
          }
        }
      }
    });
  });
});
