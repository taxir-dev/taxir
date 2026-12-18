import { wholeDollars } from '../../types/index.js';
import type { NonItemizerCharitableCap, StandardDeductionRules } from '../types.js';
import { auth2025 } from './authorities.js';

const stdBaseAuthority2025 = auth2025({
  citation: 'Rev. Proc. 2025-32 § 3 (modifying Rev. Proc. 2024-40 § 2.15(1)); P.L. 119-21 § 70102; IRC § 63(c)(7)',
  sourceId: 'rev-proc-2025-32',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 1040 Line 12',
});

const stdAdditionalAuthority2025 = auth2025({
  citation: 'Rev. Proc. 2024-40 § 2.15(3); IRC § 63(f)',
  sourceId: 'rev-proc-2024-40',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 1040 Standard Deduction Chart for People Age 65 or Older or Blind',
});

export const STANDARD_DEDUCTION_2025: StandardDeductionRules = {
  baseByStatus: {
    SINGLE: { value: wholeDollars(15_750), authority: stdBaseAuthority2025 },
    MFJ: { value: wholeDollars(31_500), authority: stdBaseAuthority2025 },
    QSS: { value: wholeDollars(31_500), authority: stdBaseAuthority2025 },
    MFS: { value: wholeDollars(15_750), authority: stdBaseAuthority2025 },
    HOH: { value: wholeDollars(23_625), authority: stdBaseAuthority2025 },
  },
  additionalAgedOrBlindByStatus: {
    SINGLE: { value: wholeDollars(2_000), authority: stdAdditionalAuthority2025 },
    HOH: { value: wholeDollars(2_000), authority: stdAdditionalAuthority2025 },
    MFJ: { value: wholeDollars(1_600), authority: stdAdditionalAuthority2025 },
    QSS: { value: wholeDollars(1_600), authority: stdAdditionalAuthority2025 },
    MFS: { value: wholeDollars(1_600), authority: stdAdditionalAuthority2025 },
  },
  dependentMinimumDollars: {
    value: wholeDollars(1_350),
    authority: auth2025({
      citation: 'Rev. Proc. 2024-40 § 2.15(2); IRC § 63(c)(5)(A)',
      sourceId: 'rev-proc-2024-40',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Form 1040 Standard Deduction Worksheet for Dependents',
    }),
  },
  dependentEarnedIncomeAddonDollars: {
    value: wholeDollars(450),
    authority: auth2025({
      citation: 'Rev. Proc. 2024-40 § 2.15(2); IRC § 63(c)(5)(B)',
      sourceId: 'rev-proc-2024-40',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Form 1040 Standard Deduction Worksheet for Dependents',
    }),
  },
  mfsSpouseItemizesZeroRule: {
    value: true,
    authority: auth2025({
      citation: 'IRC § 63(c)(6)(A); Form 1040 (2025) Instructions',
      sourceId: 'irs-f1040-2025-inst',
      status: 'IRS_FINAL',
      irsFormLine: 'Form 1040 Line 12',
    }),
  },
};

const nonItemizer2025Authority = auth2025({
  citation: 'P.L. 119-21 § 70424; IRC § 170(p) (effective for taxable years beginning after Dec. 31, 2025)',
  sourceId: 'pl-119-21-obbba',
  status: 'STATUTORY_FINAL',
});

export const NON_ITEMIZER_CHARITABLE_CAP_2025: NonItemizerCharitableCap = {
  enabled: {
    value: false,
    authority: nonItemizer2025Authority,
  },
  byFilingStatus: {
    SINGLE: { value: wholeDollars(0), authority: nonItemizer2025Authority },
    MFJ: { value: wholeDollars(0), authority: nonItemizer2025Authority },
    MFS: { value: wholeDollars(0), authority: nonItemizer2025Authority },
    HOH: { value: wholeDollars(0), authority: nonItemizer2025Authority },
    QSS: { value: wholeDollars(0), authority: nonItemizer2025Authority },
  },
};
