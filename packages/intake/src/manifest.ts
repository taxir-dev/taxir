import { getRuleset, TAX_YEAR, type TaxYear } from '@taxir/core';
import { getBoxCatalog } from './boxes/index.js';
import { getRuleFacts } from './fact-graph/index.js';
import { buildTier0FormTriggers } from './triggers/index.js';
import type { StaticIntakeManifest } from './types.js';

/**
 * Builds the deterministic static intake manifest serialized to
 * `manifests/taxir-intake-2026.0.json` via RFC 8785 (JCS).
 */
export function buildStaticIntakeManifest(taxYear: TaxYear = TAX_YEAR): StaticIntakeManifest {
  const ruleset = getRuleset(taxYear);

  return {
    schemaVersion: ruleset.schemaVersion,
    taxYear,
    capabilityManifest: ruleset.capabilityManifest,
    formTriggers: buildTier0FormTriggers(taxYear),
    boxCatalog: getBoxCatalog(taxYear),
    ruleFacts: getRuleFacts({}, taxYear),
  };
}
