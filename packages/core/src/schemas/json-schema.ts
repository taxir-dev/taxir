import { z } from 'zod';
import { TaxIRReturnInputSchema } from './return-input.js';

/** Canonical `$id` for the exported Tier 0 Draft 2020-12 JSON Schema. */
export const TAXIR_INPUT_JSON_SCHEMA_ID =
  'https://taxir.dev/schemas/taxir-input-2026.0.schema.json' as const;

/**
 * Generates the Draft 2020-12 JSON Schema for `TaxIRReturnInputSchema`
 * using native Zod v4 `z.toJSONSchema`.
 */
export function buildTaxIRInputJsonSchema(): Record<string, unknown> {
  const generated = z.toJSONSchema(TaxIRReturnInputSchema, {
    target: 'draft-2020-12',
    io: 'input',
  }) as Record<string, unknown>;

  const { $schema, ...rest } = generated;
  return {
    $schema:
      typeof $schema === 'string' ? $schema : 'https://json-schema.org/draft/2020-12/schema',
    $id: TAXIR_INPUT_JSON_SCHEMA_ID,
    title: 'TaxIRReturnInput',
    description:
      'Canonical zero-PII U.S. Federal Form 1040 Tier 0 intermediate representation input schema (v2026.0).',
    ...rest,
  };
}
