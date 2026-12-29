import { SCHEMA_VERSION } from '../../types/index.js';
import type { TaxYearRuleset } from '../types.js';
import { ORDINARY_BRACKETS_2026, QDCGTW_2026 } from './brackets.js';
import { CAPABILITY_MANIFEST_2026 } from './capabilities.js';
import { PAYROLL_2026, SCOPE_GATES_2026 } from './payroll-and-gates.js';
import { NON_ITEMIZER_CHARITABLE_CAP_2026, STANDARD_DEDUCTION_2026 } from './std-deduction.js';
import {
  CAPITAL_GAINS_2026,
  CHILD_TAX_CREDIT_2026,
  ESPP_2026,
  HSA_2026,
  QBI_2026,
  SCHEDULE_A_2026,
  SELF_EMPLOYMENT_2026,
  SENIOR_DEDUCTION_2026,
} from './tier1.js';
import {
  ADDITIONAL_MEDICARE_TAX_2026,
  AMT_2026,
  NIIT_2026,
  PASSIVE_RENTAL_2026,
} from './tier2.js';
import {
  FATCA_FORM_8938_2026,
  FOREIGN_EARNED_INCOME_2026,
  FOREIGN_TAX_CREDIT_2026,
  FORM_8606_2026,
} from './tier3.js';
import {
  ACA_PTC_8962_2026,
  ADDITIONAL_TAXES_5329_2026,
  CHILD_CARE_2441_2026,
  DEPRECIATION_4562_2026,
  EDUCATION_8863_2026,
  EITC_SCHEDULE_2026,
  PASS_THROUGH_LOSS_2026,
  SAVERS_CREDIT_8880_2026,
  SCHEDULE_1A_PARTS_2_TO_4_2026,
  SCHEDULE_1_COMMON_2026,
  SOCIAL_SECURITY_2026,
  WAVE7_POLISH_2026,
} from './tier4.js';

export const RULESET_2026: TaxYearRuleset = {
  taxYear: 2026,
  schemaVersion: SCHEMA_VERSION,
  ordinaryBrackets: ORDINARY_BRACKETS_2026,
  qdcgtw: QDCGTW_2026,
  standardDeduction: STANDARD_DEDUCTION_2026,
  nonItemizerCharitableCap: NON_ITEMIZER_CHARITABLE_CAP_2026,
  payroll: PAYROLL_2026,
  scopeGates: SCOPE_GATES_2026,
  scheduleA: SCHEDULE_A_2026,
  seniorDeduction: SENIOR_DEDUCTION_2026,
  schedule1A: SCHEDULE_1A_PARTS_2_TO_4_2026,
  schedule1Common: SCHEDULE_1_COMMON_2026,
  saversCredit8880: SAVERS_CREDIT_8880_2026,
  eitcSchedule: EITC_SCHEDULE_2026,
  childCare2441: CHILD_CARE_2441_2026,
  education8863: EDUCATION_8863_2026,
  acaPtc8962: ACA_PTC_8962_2026,
  additionalTaxes5329: ADDITIONAL_TAXES_5329_2026,
  depreciation4562: DEPRECIATION_4562_2026,
  passThroughLoss: PASS_THROUGH_LOSS_2026,
  wave7Polish: WAVE7_POLISH_2026,
  selfEmployment: SELF_EMPLOYMENT_2026,
  qbi: QBI_2026,
  childTaxCredit: CHILD_TAX_CREDIT_2026,
  hsa: HSA_2026,
  capitalGains: CAPITAL_GAINS_2026,
  espp: ESPP_2026,
  passiveRental: PASSIVE_RENTAL_2026,
  additionalMedicareTax: ADDITIONAL_MEDICARE_TAX_2026,
  niit: NIIT_2026,
  amt: AMT_2026,
  foreignEarnedIncome: FOREIGN_EARNED_INCOME_2026,
  foreignTaxCredit: FOREIGN_TAX_CREDIT_2026,
  fatcaForm8938: FATCA_FORM_8938_2026,
  form8606: FORM_8606_2026,
  socialSecurity: SOCIAL_SECURITY_2026,
  capabilityManifest: CAPABILITY_MANIFEST_2026,
};

export * from './authorities.js';
export * from './brackets.js';
export * from './std-deduction.js';
export * from './payroll-and-gates.js';
export * from './tier1.js';
export * from './tier2.js';
export * from './tier3.js';
export * from './tier4.js';
export * from './capabilities.js';
