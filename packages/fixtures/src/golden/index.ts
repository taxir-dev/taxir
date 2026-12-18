import { STRATUM_1_GOLDEN_RETURNS, type Stratum1GoldenCase } from './stratum-1-tier0.js';
import { STRATUM_6_GUARDRAIL_RETURNS, type Stratum6GuardrailCase } from './stratum-6-guardrails.js';

export * from './stratum-1-tier0.js';
export * from './stratum-6-guardrails.js';

/** Union of all Wave 1 primary golden returns (12 Stratum 1 + 8 Stratum 6 = 20 returns). */
export type Wave1PrimaryGoldenCase = Stratum1GoldenCase | Stratum6GuardrailCase;

/** All 20 primary Wave 1 golden synthetic returns (Stratum 1 + Stratum 6). */
export const WAVE1_PRIMARY_GOLDEN_RETURNS: readonly Wave1PrimaryGoldenCase[] = [
  ...STRATUM_1_GOLDEN_RETURNS,
  ...STRATUM_6_GUARDRAIL_RETURNS,
];
