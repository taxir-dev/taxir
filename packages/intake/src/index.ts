// @taxir/intake — Deterministic IRS form discovery, source-doc box catalog & missing-input resolution
import { TAX_YEAR } from '@taxir/core';

export const INTAKE_TAX_YEAR = TAX_YEAR;

export * from './types.js';
export * from './triggers/index.js';
export * from './boxes/index.js';
export * from './fact-graph/index.js';
export * from './manifest.js';
