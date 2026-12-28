import type { AuthorityRef, AuthorityStatus } from '../../types/index.js';

export const VERIFIED_BY_2026 = {
  engineer: 'taxir-core-wave1a',
  taxReviewer: 'taxir-tier1-primary-audit',
} as const;

export const VERIFIED_AT_2026 = '2026-12-18' as const;

export function auth2026(params: {
  citation: string;
  sourceId:
    | 'rev-proc-2025-32'
    | 'pl-119-21-obbba'
    | 'ssa-2026-oasdi'
    | 'irs-f1040-2026-draft'
    | 'irs-sch1a-2026-draft'
    | 'irs-sch1a-2026-final'
    | 'irs-pub-1436-2026'
    | 'rev-proc-2025-19'
    | 'irs-notice-2025-67'
    | 'irs-notice-2026-25'
    | 'irs-f3922'
    | 'irs-i3921-3922'
    | 'irs-i8949';
  status: AuthorityStatus;
  irsFormLine?: string;
}): AuthorityRef {
  return {
    citation: params.citation,
    sourceId: params.sourceId,
    effectiveTaxYear: 2026,
    ...(params.irsFormLine !== undefined ? { irsFormLine: params.irsFormLine } : {}),
    status: params.status,
    verifiedBy: VERIFIED_BY_2026,
    verifiedAt: VERIFIED_AT_2026,
  };
}
