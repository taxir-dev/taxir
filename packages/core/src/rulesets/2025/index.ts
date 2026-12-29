import { SCHEMA_VERSION } from '../../types/index.js';
import type { TaxYearRuleset } from '../types.js';
import { ORDINARY_BRACKETS_2025, QDCGTW_2025 } from './brackets.js';
import { CAPABILITY_MANIFEST_2025 } from './capabilities.js';
import { PAYROLL_2025, SCOPE_GATES_2025 } from './payroll-and-gates.js';
import { NON_ITEMIZER_CHARITABLE_CAP_2025, STANDARD_DEDUCTION_2025 } from './std-deduction.js';
import {
  CAPITAL_GAINS_2025,
  CHILD_TAX_CREDIT_2025,
  ESPP_2025,
  HSA_2025,
  QBI_2025,
  SCHEDULE_A_2025,
  SELF_EMPLOYMENT_2025,
  SENIOR_DEDUCTION_2025,
} from './tier1.js';
import {
  ADDITIONAL_MEDICARE_TAX_2025,
  AMT_2025,
  NIIT_2025,
  PASSIVE_RENTAL_2025,
} from './tier2.js';
import {
  FATCA_FORM_8938_2025,
  FOREIGN_EARNED_INCOME_2025,
  FOREIGN_TAX_CREDIT_2025,
  FORM_8606_2025,
} from './tier3.js';
import {
  ACA_PTC_8962_2025,
  ADDITIONAL_TAXES_5329_2025,
  CHILD_CARE_2441_2025,
  DEPRECIATION_4562_2025,
  EDUCATION_8863_2025,
  EITC_SCHEDULE_2025,
  PASS_THROUGH_LOSS_2025,
  SAVERS_CREDIT_8880_2025,
  SCHEDULE_1A_PARTS_2_TO_4_2025,
  SCHEDULE_1_COMMON_2025,
  SOCIAL_SECURITY_2025,
  WAVE7_POLISH_2025,
} from './tier4.js';

export const RULESET_2025: TaxYearRuleset = {
  taxYear: 2025,
  schemaVersion: SCHEMA_VERSION,
  ordinaryBrackets: ORDINARY_BRACKETS_2025,
  qdcgtw: QDCGTW_2025,
  standardDeduction: STANDARD_DEDUCTION_2025,
  nonItemizerCharitableCap: NON_ITEMIZER_CHARITABLE_CAP_2025,
  payroll: PAYROLL_2025,
  scopeGates: SCOPE_GATES_2025,
  scheduleA: SCHEDULE_A_2025,
  seniorDeduction: SENIOR_DEDUCTION_2025,
  schedule1A: SCHEDULE_1A_PARTS_2_TO_4_2025,
  schedule1Common: SCHEDULE_1_COMMON_2025,
  saversCredit8880: SAVERS_CREDIT_8880_2025,
  eitcSchedule: EITC_SCHEDULE_2025,
  childCare2441: CHILD_CARE_2441_2025,
  education8863: EDUCATION_8863_2025,
  acaPtc8962: ACA_PTC_8962_2025,
  additionalTaxes5329: ADDITIONAL_TAXES_5329_2025,
  depreciation4562: DEPRECIATION_4562_2025,
  passThroughLoss: PASS_THROUGH_LOSS_2025,
  wave7Polish: WAVE7_POLISH_2025,
  selfEmployment: SELF_EMPLOYMENT_2025,
  qbi: QBI_2025,
  childTaxCredit: CHILD_TAX_CREDIT_2025,
  hsa: HSA_2025,
  capitalGains: CAPITAL_GAINS_2025,
  espp: ESPP_2025,
  passiveRental: PASSIVE_RENTAL_2025,
  additionalMedicareTax: ADDITIONAL_MEDICARE_TAX_2025,
  niit: NIIT_2025,
  amt: AMT_2025,
  foreignEarnedIncome: FOREIGN_EARNED_INCOME_2025,
  foreignTaxCredit: FOREIGN_TAX_CREDIT_2025,
  fatcaForm8938: FATCA_FORM_8938_2025,
  form8606: FORM_8606_2025,
  socialSecurity: SOCIAL_SECURITY_2025,
  capabilityManifest: CAPABILITY_MANIFEST_2025,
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
