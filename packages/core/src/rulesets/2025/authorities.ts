import type { AuthorityRef, AuthorityStatus } from '../../types/index.js';

export const VERIFIED_BY_2025 = {
  engineer: 'taxir-core-wave1a',
  taxReviewer: 'taxir-tier1-primary-audit',
} as const;

export const VERIFIED_AT_2025 = '2026-12-18' as const;

export function auth2025(params: {
  citation: string;
  sourceId:
    | 'rev-proc-2024-40'
    | 'rev-proc-2025-32'
    | 'pl-119-21-obbba'
    | 'ssa-2025-oasdi'
    | 'irs-f1040-2025-inst'
    | 'rev-proc-2024-25'
    | 'irs-notice-2024-80'
    | 'irs-notice-2025-16'
    | 'irs-f3922'
    | 'irs-i3921-3922'
    | 'irs-i8949';
  status: AuthorityStatus;
  irsFormLine?: string;
}): AuthorityRef {
  return {
    citation: params.citation,
    sourceId: params.sourceId,
    effectiveTaxYear: 2025,
    ...(params.irsFormLine !== undefined ? { irsFormLine: params.irsFormLine } : {}),
    status: params.status,
    verifiedBy: VERIFIED_BY_2025,
    verifiedAt: VERIFIED_AT_2025,
  };
}
