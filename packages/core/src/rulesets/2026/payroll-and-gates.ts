import { cents, rateBps, wholeDollars } from '../../types/index.js';
import type { PayrollRules, ScopeGateThresholds } from '../types.js';
import { auth2026 } from './authorities.js';

const ssa2026Authority = auth2026({
  citation: 'SSA Contribution and Benefit Base (2026); IRC § 3121(a)(1)',
  sourceId: 'ssa-2026-oasdi',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Schedule 3 Line 11',
});

export const PAYROLL_2026: PayrollRules = {
  oasdiWageBaseDollars: {
    value: wholeDollars(184_500),
    authority: ssa2026Authority,
  },
  oasdiEmployeeRateBps: {
    value: rateBps(620),
    authority: auth2026({
      citation: 'IRC § 3101(a); SSA Contribution and Benefit Base (2026)',
      sourceId: 'ssa-2026-oasdi',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Schedule 3 Line 11',
    }),
  },
  oasdiMaxEmployeeWithholdingCents: {
    value: cents(1_143_900),
    authority: ssa2026Authority,
  },
  medicareEmployeeRateBps: {
    value: rateBps(145),
    authority: auth2026({
      citation: 'IRC § 3101(b)(1); SSA Contribution and Benefit Base (2026)',
      sourceId: 'ssa-2026-oasdi',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Form W-2 Box 6 / Form 8959',
    }),
  },
};

const eitc2026Authority = auth2026({
  citation: 'Rev. Proc. 2025-32 § 4.06; IRC § 32(b), § 32(i)',
  sourceId: 'rev-proc-2025-32',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 1040 Line 27 / Schedule EIC',
});

export const SCOPE_GATES_2026: ScopeGateThresholds = {
  taxTableCeilingDollars: {
    value: wholeDollars(100_000),
    authority: auth2026({
      citation: 'IRC § 3(a); Form 1040 (2026 Draft) Line 16 Tax Table',
      sourceId: 'irs-f1040-2026-draft',
      status: 'IRS_DRAFT',
      irsFormLine: 'Form 1040 (2026 Draft) Line 16',
    }),
  },
  scheduleBInterestOrDividendsThresholdDollars: {
    value: wholeDollars(1_500),
    authority: auth2026({
      citation: 'Form 1040 (2026 Draft) Schedule B Instructions',
      sourceId: 'irs-f1040-2026-draft',
      status: 'IRS_DRAFT',
      irsFormLine: 'Schedule B Part I / Part II',
    }),
  },
  kiddieTaxUnearnedIncomeThresholdDollars: {
    value: wholeDollars(2_700),
    authority: auth2026({
      citation: 'Rev. Proc. 2025-32 § 4.02; IRC § 1(g)(4)(A)',
      sourceId: 'rev-proc-2025-32',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Form 8615',
    }),
  },
  eitc: {
    investmentIncomeLimitDollars: {
      value: wholeDollars(12_200),
      authority: eitc2026Authority,
    },
    maxAgiSingleOrHohOrQssDollars: {
      value: {
        0: wholeDollars(19_540),
        1: wholeDollars(51_593),
        2: wholeDollars(58_629),
        3: wholeDollars(62_974),
      },
      authority: eitc2026Authority,
    },
    maxAgiMfjDollars: {
      value: {
        0: wholeDollars(26_820),
        1: wholeDollars(58_863),
        2: wholeDollars(65_899),
        3: wholeDollars(70_244),
      },
      authority: eitc2026Authority,
    },
  },
};
