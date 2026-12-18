import { SCHEMA_VERSION, type CapabilityStatus, type FormId } from '../../types/index.js';
import type { CapabilityManifest, FormCapabilityEntry } from '../types.js';
import { auth2026 } from './authorities.js';

function entry(
  formId: FormId,
  status: CapabilityStatus,
  tier: 0 | 1 | 2 | 3 | 4,
  note: string,
  lintCode?: string
): FormCapabilityEntry {
  return {
    formId,
    status,
    tier,
    ...(lintCode !== undefined ? { lintCode } : {}),
    note,
    authority: auth2026({
      citation:
        formId === 'SCH_1A'
          ? 'P.L. 119-21; Schedule 1-A (2026 Draft)'
          : 'Form 1040 (2026 Draft) & Closed-World Scope Specification',
      sourceId: formId === 'SCH_1A' ? 'irs-sch1a-2026-draft' : 'irs-f1040-2026-draft',
      status: 'IRS_DRAFT',
      irsFormLine: formId,
    }),
  };
}

export const CAPABILITY_MANIFEST_2026: CapabilityManifest = {
  taxYear: 2026,
  schemaVersion: SCHEMA_VERSION,
  forms: {
    F1040: entry('F1040', 'SUPPORTED', 0, 'Core Form 1040 (W-2, 1099-INT/DIV, Std Ded, Draft Line 12f)'),
    SCH_B: entry('SCH_B', 'SUPPORTED', 0, 'Interest & ordinary dividends > $1,500 and Part III flags'),
    SCH_1: entry('SCH_1', 'HARD_BLOCK', 1, 'Additional income and adjustments to income (Tier 1)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    SCH_1A: entry('SCH_1A', 'HARD_BLOCK', 1, 'OBBBA Senior / Tips / Overtime / Auto Interest (Tier 1 / 4)', 'ERR_OBBBA_SCH1A_UNSUPPORTED'),
    SCH_2: entry('SCH_2', 'HARD_BLOCK', 1, 'Additional taxes (SE, AMT, NIIT, Addl Medicare — Tier 1/2)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    SCH_3: entry(
      'SCH_3',
      'SUPPORTED',
      0,
      'Part II Line 10 (extension payment) & Line 11 (Excess SS withholding) supported in Tier 0; Part I credits gated by individual form'
    ),
    SCH_A: entry('SCH_A', 'HARD_BLOCK', 1, 'Itemized deductions (Tier 1)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    SCH_C: entry('SCH_C', 'HARD_BLOCK', 1, 'Profit or loss from business (Tier 1)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    SCH_D: entry('SCH_D', 'HARD_BLOCK', 1, 'Capital gains and losses (Tier 1)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    SCH_SE: entry('SCH_SE', 'HARD_BLOCK', 1, 'Self-employment tax (Tier 1)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    SCH_8812: entry('SCH_8812', 'HARD_BLOCK', 1, 'Credits for qualifying children and other dependents (Tier 1)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F8949: entry('F8949', 'HARD_BLOCK', 1, 'Sales and other dispositions of capital assets (Tier 1)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F8995: entry('F8995', 'HARD_BLOCK', 1, 'QBI deduction simplified computation (Tier 1)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F8995A: entry('F8995A', 'HARD_BLOCK', 1, 'QBI deduction complex computation (Tier 1)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F8889: entry('F8889', 'HARD_BLOCK', 1, 'Health Savings Accounts (Tier 1)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    SCH_E: entry('SCH_E', 'HARD_BLOCK', 2, 'Supplemental income and loss — rentals/royalties (Tier 2)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F8582: entry('F8582', 'HARD_BLOCK', 2, 'Passive activity loss limitations (Tier 2)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F8959: entry('F8959', 'HARD_BLOCK', 2, 'Additional Medicare Tax (Tier 2)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F8960: entry('F8960', 'HARD_BLOCK', 2, 'Net Investment Income Tax (Tier 2)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F6251: entry('F6251', 'HARD_BLOCK', 2, 'Alternative Minimum Tax (Tier 2)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F4868: entry('F4868', 'HARD_BLOCK', 2, 'Application for automatic extension of time to file (Tier 2)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F1116: entry('F1116', 'HARD_BLOCK', 3, 'Foreign Tax Credit (Tier 3)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F2555: entry('F2555', 'HARD_BLOCK', 3, 'Foreign Earned Income Exclusion (Tier 3)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F8938: entry('F8938', 'HARD_BLOCK', 3, 'Statement of Specified Foreign Financial Assets (Tier 3)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F8606: entry('F8606', 'HARD_BLOCK', 3, 'Nondeductible IRAs / Backdoor Roth (Tier 3)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F1040NR: entry('F1040NR', 'HARD_BLOCK', 4, 'Nonresident / dual-status alien return (out of scope)', 'ERR_1040NR_OR_DUAL_STATUS'),
    F8621: entry('F8621', 'HARD_BLOCK', 4, 'PFIC reporting (out of scope)', 'ERR_PFIC_8621_REQUIRED'),
    F5471: entry('F5471', 'HARD_BLOCK', 4, 'Foreign corporation reporting (out of scope)', 'ERR_INTL_ENTITY_OR_GIFT'),
    F8865: entry('F8865', 'HARD_BLOCK', 4, 'Foreign partnership reporting (out of scope)', 'ERR_INTL_ENTITY_OR_GIFT'),
    F3520: entry('F3520', 'HARD_BLOCK', 4, 'Foreign trust / large foreign gift reporting (out of scope)', 'ERR_INTL_ENTITY_OR_GIFT'),
    F8615: entry('F8615', 'HARD_BLOCK', 4, 'Tax for certain children who have unearned income (out of scope)', 'ERR_KIDDIE_TAX_UNSUPPORTED'),
    F8814: entry('F8814', 'HARD_BLOCK', 4, 'Parent election to report child interest and dividends (out of scope)', 'ERR_KIDDIE_TAX_UNSUPPORTED'),
    SCH_EIC: entry('SCH_EIC', 'HARD_BLOCK', 4, 'Earned Income Credit (out of scope)', 'ERR_EIC_ELIGIBLE_UNSUPPORTED'),
    F8962: entry('F8962', 'HARD_BLOCK', 4, 'Premium Tax Credit / Form 1095-A (out of scope)', 'ERR_ACA_8962_UNSUPPORTED'),
    F3921: entry('F3921', 'HARD_BLOCK', 4, 'Incentive Stock Option transfer / AMT (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F8801: entry('F8801', 'HARD_BLOCK', 4, 'Credit for prior year minimum tax (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F4562: entry('F4562', 'HARD_BLOCK', 4, 'Depreciation and amortization (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F8829: entry('F8829', 'HARD_BLOCK', 4, 'Expenses for business use of home (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F5329: entry('F5329', 'HARD_BLOCK', 4, 'Additional taxes on qualified plans / IRAs (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F8833: entry('F8833', 'HARD_BLOCK', 4, 'Treaty-based return position disclosure (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F8863: entry('F8863', 'HARD_BLOCK', 4, 'Education credits (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F2441: entry('F2441', 'HARD_BLOCK', 4, 'Child and dependent care expenses (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    SCH_F: entry('SCH_F', 'HARD_BLOCK', 4, 'Profit or loss from farming (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    SCH_H: entry('SCH_H', 'HARD_BLOCK', 4, 'Household employment taxes (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    SCH_K1: entry('SCH_K1', 'HARD_BLOCK', 4, 'Partner / S-Corp / Estate K-1 (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    FINCEN_114: entry('FINCEN_114', 'WARNING_ONLY', 0, 'FBAR advisory when foreign accounts exceed $10,000', 'WARN_FBAR_REQUIRED'),
  },
};
