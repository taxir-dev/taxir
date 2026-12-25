import { wholeDollars } from '../../types/index.js';
import type { NonItemizerCharitableCap, StandardDeductionRules } from '../types.js';
import { auth2026 } from './authorities.js';

const stdBaseAuthority = auth2026({
  citation: 'Rev. Proc. 2025-32 § 4.14(1); IRC § 63(c)(2), § 63(c)(7)',
  sourceId: 'rev-proc-2025-32',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 1040 Line 12e',
});

const stdAdditionalAuthority = auth2026({
  citation: 'Rev. Proc. 2025-32 § 4.14(3); IRC § 63(f)',
  sourceId: 'rev-proc-2025-32',
  status: 'STATUTORY_FINAL',
  irsFormLine: 'Form 1040 Standard Deduction Chart for People Age 65 or Older or Blind',
});

export const STANDARD_DEDUCTION_2026: StandardDeductionRules = {
  baseByStatus: {
    SINGLE: { value: wholeDollars(16_100), authority: stdBaseAuthority },
    MFJ: { value: wholeDollars(32_200), authority: stdBaseAuthority },
    QSS: { value: wholeDollars(32_200), authority: stdBaseAuthority },
    MFS: { value: wholeDollars(16_100), authority: stdBaseAuthority },
    HOH: { value: wholeDollars(24_150), authority: stdBaseAuthority },
  },
  additionalAgedOrBlindByStatus: {
    SINGLE: { value: wholeDollars(2_050), authority: stdAdditionalAuthority },
    HOH: { value: wholeDollars(2_050), authority: stdAdditionalAuthority },
    MFJ: { value: wholeDollars(1_650), authority: stdAdditionalAuthority },
    QSS: { value: wholeDollars(1_650), authority: stdAdditionalAuthority },
    MFS: { value: wholeDollars(1_650), authority: stdAdditionalAuthority },
  },
  dependentMinimumDollars: {
    value: wholeDollars(1_350),
    authority: auth2026({
      citation: 'Rev. Proc. 2025-32 § 4.14(2); IRC § 63(c)(5)(A)',
      sourceId: 'rev-proc-2025-32',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Form 1040 Standard Deduction Worksheet for Dependents',
    }),
  },
  dependentEarnedIncomeAddonDollars: {
    value: wholeDollars(450),
    authority: auth2026({
      citation: 'Rev. Proc. 2025-32 § 4.14(2); IRC § 63(c)(5)(B)',
      sourceId: 'rev-proc-2025-32',
      status: 'STATUTORY_FINAL',
      irsFormLine: 'Form 1040 Standard Deduction Worksheet for Dependents',
    }),
  },
  mfsSpouseItemizesZeroRule: {
    value: true,
    authority: auth2026({
      citation: 'IRC § 63(c)(6)(A); Form 1040 (2026 Draft) Instructions',
      sourceId: 'irs-f1040-2026-draft',
      status: 'IRS_DRAFT',
      irsFormLine: 'Form 1040 (2026 Draft) Line 12e',
    }),
  },
};

const draftLine12fCapAuthority = auth2026({
  citation: 'P.L. 119-21 § 70424; IRC § 170(p); Form 1040 (2026 Draft) Line 12f',
  sourceId: 'irs-f1040-2026-draft',
  status: 'IRS_DRAFT',
  irsFormLine: 'Form 1040 (2026 Draft) Line 12f',
});

export const NON_ITEMIZER_CHARITABLE_CAP_2026: NonItemizerCharitableCap = {
  enabled: {
    value: true,
    authority: draftLine12fCapAuthority,
  },
  byFilingStatus: {
    SINGLE: { value: wholeDollars(1_000), authority: draftLine12fCapAuthority },
    MFJ: { value: wholeDollars(2_000), authority: draftLine12fCapAuthority },
    MFS: { value: wholeDollars(1_000), authority: draftLine12fCapAuthority },
    HOH: { value: wholeDollars(1_000), authority: draftLine12fCapAuthority },
    QSS: { value: wholeDollars(1_000), authority: draftLine12fCapAuthority },
  },
};
