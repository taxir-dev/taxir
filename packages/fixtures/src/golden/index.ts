import { STRATUM_1_GOLDEN_RETURNS, ALL_STRATUM_1_CASES, type Stratum1GoldenCase } from './stratum-1-tier0.js';
import { STRATUM_2_GOLDEN_RETURNS, ALL_STRATUM_2_CASES, type Stratum2GoldenCase } from './stratum-2-obbba.js';
import { STRATUM_3_GOLDEN_RETURNS, ALL_STRATUM_3_CASES, type Stratum3GoldenCase } from './stratum-3-se-qbi-credits.js';
import {
  STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS,
  STRATUM_4A_VARIANT_CASES,
  type Stratum4aGoldenCase,
} from './stratum-4a-investments.js';
import {
  STRATUM_4B_GOLDEN_RETURNS,
  STRATUM_4B_VARIANT_CASES,
  type Stratum4bGoldenCase,
} from './stratum-4b-tier2.js';
import {
  STRATUM_5_GOLDEN_RETURNS,
  STRATUM_5_VARIANT_CASES,
  type Stratum5GoldenCase,
} from './stratum-5-cross-border.js';
import { STRATUM_6_GUARDRAIL_RETURNS, ALL_STRATUM_6_CASES, type Stratum6GuardrailCase } from './stratum-6-guardrails.js';
import {
  STRATUM_7_ATS_RETURNS,
  STRATUM_7_VARIANT_CASES,
  type Stratum7AtsCase,
} from './stratum-7-ats.js';

export * from './stratum-1-tier0.js';
export * from './stratum-2-obbba.js';
export * from './stratum-3-se-qbi-credits.js';
export * from './stratum-4a-investments.js';
export * from './stratum-4b-tier2.js';
export * from './stratum-5-cross-border.js';
export * from './stratum-6-guardrails.js';
export * from './stratum-7-ats.js';
export * from './ty2025-irs-pub-examples.js';
export * from './ty2025-e2e-households.js';

/** Complete Stratum 4a case suite (6 primary returns + 2 boundary variants = 8 cases). */
export const ALL_STRATUM_4A_CASES: readonly Stratum4aGoldenCase[] = [
  ...STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS,
  ...STRATUM_4A_VARIANT_CASES,
];

/** Union of all Wave 1 primary golden returns (12 Stratum 1 + 8 Stratum 6 = 20 returns). */
export type Wave1PrimaryGoldenCase = Stratum1GoldenCase | Stratum6GuardrailCase;

/** All 20 primary Wave 1 golden synthetic returns (Stratum 1 + Stratum 6). */
export const WAVE1_PRIMARY_GOLDEN_RETURNS: readonly Wave1PrimaryGoldenCase[] = [
  ...STRATUM_1_GOLDEN_RETURNS,
  ...STRATUM_6_GUARDRAIL_RETURNS,
];

/** Union of all Wave 2 golden cases across Strata 1, 2, 3, 4a, and 6. */
export type Wave2GoldenCase =
  | Stratum1GoldenCase
  | Stratum2GoldenCase
  | Stratum3GoldenCase
  | Stratum4aGoldenCase
  | Stratum6GuardrailCase;

/** Union of all 50 Wave 2 primary golden returns (`12 S1 + 12 S2 + 12 S3 + 6 S4A + 8 S6 = 50`). */
export type Wave2PrimaryGoldenCase = Wave2GoldenCase;

/** All 50 Wave 2 primary golden returns (`50 / 80` target milestone). */
export const WAVE2_PRIMARY_GOLDEN_RETURNS: readonly Wave2PrimaryGoldenCase[] = [
  ...STRATUM_1_GOLDEN_RETURNS,
  ...STRATUM_2_GOLDEN_RETURNS,
  ...STRATUM_3_GOLDEN_RETURNS,
  ...STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS,
  ...STRATUM_6_GUARDRAIL_RETURNS,
];

/** Complete Wave 2 golden matrix (50 primary + 46 variants/paired TY2025 = 96 cases). */
export const ALL_WAVE2_GOLDEN_CASES: readonly Wave2GoldenCase[] = [
  ...ALL_STRATUM_1_CASES,
  ...ALL_STRATUM_2_CASES,
  ...ALL_STRATUM_3_CASES,
  ...ALL_STRATUM_4A_CASES,
  ...ALL_STRATUM_6_CASES,
];

/** Union of all Wave 3 golden cases across Strata 1, 2, 3, 4a, 4b, and 6. */
export type Wave3GoldenCase = Wave2GoldenCase | Stratum4bGoldenCase;

/** Union of all 58 Wave 3 primary golden returns (`50 Wave 2 + 8 Stratum 4b = 58 / 80`). */
export type Wave3PrimaryGoldenCase = Wave3GoldenCase;

/** All 58 Wave 3 primary golden returns (`58 / 80` Tier 2 target milestone). */
export const WAVE3_PRIMARY_GOLDEN_RETURNS: readonly Wave3PrimaryGoldenCase[] = [
  ...WAVE2_PRIMARY_GOLDEN_RETURNS,
  ...STRATUM_4B_GOLDEN_RETURNS,
];

/** Complete Wave 3 golden matrix (58 primary + 51 variants/paired TY2025 = 109 cases). */
export const ALL_WAVE3_GOLDEN_CASES: readonly Wave3GoldenCase[] = [
  ...ALL_WAVE2_GOLDEN_CASES,
  ...STRATUM_4B_GOLDEN_RETURNS,
  ...STRATUM_4B_VARIANT_CASES,
];

/** Union of all Wave 4 golden cases across all 7 strata (1, 2, 3, 4a, 4b, 5, 6, 7). */
export type Wave4GoldenCase = Wave3GoldenCase | Stratum5GoldenCase | Stratum7AtsCase;

/** Union of all 80 Wave 4 primary golden returns (`58 Wave 3 + 14 Stratum 5 + 8 Stratum 7 = 80 / 80`). */
export type Wave4PrimaryGoldenCase = Wave4GoldenCase;

/** All 80 primary golden returns (`80 / 80` full Tier 0–3 + ATS milestone). */
export const WAVE4_PRIMARY_GOLDEN_RETURNS: readonly Wave4PrimaryGoldenCase[] = [
  ...WAVE3_PRIMARY_GOLDEN_RETURNS,
  ...STRATUM_5_GOLDEN_RETURNS,
  ...STRATUM_7_ATS_RETURNS,
];

/** Complete Wave 4 golden matrix (80 primary + 59 variants/paired TY2025 = 139 cases). */
export const ALL_WAVE4_GOLDEN_CASES: readonly Wave4GoldenCase[] = [
  ...ALL_WAVE3_GOLDEN_CASES,
  ...STRATUM_5_GOLDEN_RETURNS,
  ...STRATUM_5_VARIANT_CASES,
  ...STRATUM_7_ATS_RETURNS,
  ...STRATUM_7_VARIANT_CASES,
];
