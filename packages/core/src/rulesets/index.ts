import { FILING_STATUSES, FORM_IDS, type AuthorityRef, type TaxYear } from '../types/index.js';
import { CAPABILITY_MANIFEST_2025, RULESET_2025 } from './2025/index.js';
import { CAPABILITY_MANIFEST_2026, RULESET_2026 } from './2026/index.js';
import type { TaxYearRuleset } from './types.js';

/** Registry of all supported Federal tax-year rulesets. */
export const RULESETS: Readonly<Record<TaxYear, TaxYearRuleset>> = {
  2025: RULESET_2025,
  2026: RULESET_2026,
};

/**
 * Returns the typed `TaxYearRuleset` for `year`, throwing `RangeError` for unsupported tax years.
 */
export function getRuleset(year: TaxYear): TaxYearRuleset {
  const ruleset = (RULESETS as Partial<Record<number, TaxYearRuleset>>)[year];
  if (ruleset === undefined) {
    throw new RangeError(`Unsupported tax year ruleset: ${String(year)}`);
  }
  return ruleset;
}

/** Collects every `AuthorityRef` embedded in a `TaxYearRuleset` for manifest integrity verification. */
export function collectAuthorityRefs(ruleset: TaxYearRuleset): AuthorityRef[] {
  const refs: AuthorityRef[] = [];

  for (const status of FILING_STATUSES) {
    for (const bracket of ruleset.ordinaryBrackets[status]) {
      refs.push(bracket.authority);
    }
    refs.push(ruleset.qdcgtw[status].authority);
    refs.push(ruleset.standardDeduction.baseByStatus[status].authority);
    refs.push(ruleset.standardDeduction.additionalAgedOrBlindByStatus[status].authority);
    refs.push(ruleset.nonItemizerCharitableCap.byFilingStatus[status].authority);
  }

  refs.push(
    ruleset.standardDeduction.dependentMinimumDollars.authority,
    ruleset.standardDeduction.dependentEarnedIncomeAddonDollars.authority,
    ruleset.standardDeduction.mfsSpouseItemizesZeroRule.authority,
    ruleset.nonItemizerCharitableCap.enabled.authority,
    ruleset.payroll.oasdiWageBaseDollars.authority,
    ruleset.payroll.oasdiEmployeeRateBps.authority,
    ruleset.payroll.oasdiMaxEmployeeWithholdingCents.authority,
    ruleset.payroll.medicareEmployeeRateBps.authority,
    ruleset.scopeGates.taxTableCeilingDollars.authority,
    ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.authority,
    ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.authority,
    ruleset.scopeGates.eitc.investmentIncomeLimitDollars.authority,
    ruleset.scopeGates.eitc.maxAgiSingleOrHohOrQssDollars.authority,
    ruleset.scopeGates.eitc.maxAgiMfjDollars.authority
  );

  for (const formId of FORM_IDS) {
    refs.push(ruleset.capabilityManifest.forms[formId].authority);
  }

  return refs;
}

export * from './types.js';
export {
  RULESET_2025,
  CAPABILITY_MANIFEST_2025,
  ORDINARY_BRACKETS_2025,
  QDCGTW_2025,
  STANDARD_DEDUCTION_2025,
  NON_ITEMIZER_CHARITABLE_CAP_2025,
  PAYROLL_2025,
  SCOPE_GATES_2025,
} from './2025/index.js';
export {
  RULESET_2026,
  CAPABILITY_MANIFEST_2026,
  ORDINARY_BRACKETS_2026,
  QDCGTW_2026,
  STANDARD_DEDUCTION_2026,
  NON_ITEMIZER_CHARITABLE_CAP_2026,
  PAYROLL_2026,
  SCOPE_GATES_2026,
} from './2026/index.js';
