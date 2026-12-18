import { SCHEMA_VERSION } from '../../types/index.js';
import type { TaxYearRuleset } from '../types.js';
import { ORDINARY_BRACKETS_2026, QDCGTW_2026 } from './brackets.js';
import { CAPABILITY_MANIFEST_2026 } from './capabilities.js';
import { PAYROLL_2026, SCOPE_GATES_2026 } from './payroll-and-gates.js';
import { NON_ITEMIZER_CHARITABLE_CAP_2026, STANDARD_DEDUCTION_2026 } from './std-deduction.js';

export const RULESET_2026: TaxYearRuleset = {
  taxYear: 2026,
  schemaVersion: SCHEMA_VERSION,
  ordinaryBrackets: ORDINARY_BRACKETS_2026,
  qdcgtw: QDCGTW_2026,
  standardDeduction: STANDARD_DEDUCTION_2026,
  nonItemizerCharitableCap: NON_ITEMIZER_CHARITABLE_CAP_2026,
  payroll: PAYROLL_2026,
  scopeGates: SCOPE_GATES_2026,
  capabilityManifest: CAPABILITY_MANIFEST_2026,
};

export * from './authorities.js';
export * from './brackets.js';
export * from './std-deduction.js';
export * from './payroll-and-gates.js';
export * from './capabilities.js';
