import { cents, rateBps, wholeDollars } from '../../types/index.js';
import type { PayrollRules, ScopeGateThresholds } from '../types.js';
import { auth2025 } from './authorities.js';

const ssa2025Authority = auth2025({
  citation: 'SSA Contribution and Benefit Base (2025); IRC § 3121(a)(1)',
  sourceId: 'ssa-2025-oasdi',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule 3 Line 11',
});

export const PAYROLL_2025: PayrollRules = {
  oasdiWageBaseDollars: {
    value: wholeDollars(176_100),
    authority: ssa2025Authority,
  },
  oasdiEmployeeRateBps: {
    value: rateBps(620),
    authority: auth2025({
      citation: 'IRC § 3101(a); SSA Contribution and Benefit Base (2025)',
      sourceId: 'ssa-2025-oasdi',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Schedule 3 Line 11',
    }),
  },
  oasdiMaxEmployeeWithholdingCents: {
    value: cents(1_091_820),
    authority: ssa2025Authority,
  },
  medicareEmployeeRateBps: {
    value: rateBps(145),
    authority: auth2025({
      citation: 'IRC § 3101(b)(1); SSA Contribution and Benefit Base (2025)',
      sourceId: 'ssa-2025-oasdi',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Form W-2 Box 6 / Form 8959',
    }),
  },
};

const eitc2025Authority = auth2025({
  citation: 'Rev. Proc. 2024-40 § 2.06; IRC § 32(b), § 32(i)',
  sourceId: 'rev-proc-2024-40',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 1040 Line 27 / Schedule EIC',
});

export const SCOPE_GATES_2025: ScopeGateThresholds = {
  taxTableCeilingDollars: {
    value: wholeDollars(100_000),
    authority: auth2025({
      citation: 'IRC § 3(a); Form 1040 (2025) Line 16 Tax Table',
      sourceId: 'irs-f1040-2025-inst',
      status: 'IRS_FINAL',
      irsFormLine: 'Form 1040 Line 16',
    }),
  },
  scheduleBInterestOrDividendsThresholdDollars: {
    value: wholeDollars(1_500),
    authority: auth2025({
      citation: 'Form 1040 (2025) Schedule B Instructions',
      sourceId: 'irs-f1040-2025-inst',
      status: 'IRS_FINAL',
      irsFormLine: 'Schedule B Part I / Part II',
    }),
  },
  kiddieTaxUnearnedIncomeThresholdDollars: {
    value: wholeDollars(2_700),
    authority: auth2025({
      citation: 'Rev. Proc. 2024-40 § 2.02; IRC § 1(g)(4)(A)',
      sourceId: 'rev-proc-2024-40',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Form 8615',
    }),
  },
  eitc: {
    investmentIncomeLimitDollars: {
      value: wholeDollars(11_950),
      authority: eitc2025Authority,
    },
    maxAgiSingleOrHohOrQssDollars: {
      value: {
        0: wholeDollars(19_104),
        1: wholeDollars(50_434),
        2: wholeDollars(57_310),
        3: wholeDollars(61_555),
      },
      authority: eitc2025Authority,
    },
    maxAgiMfjDollars: {
      value: {
        0: wholeDollars(26_214),
        1: wholeDollars(57_554),
        2: wholeDollars(64_430),
        3: wholeDollars(68_675),
      },
      authority: eitc2025Authority,
    },
  },
};
