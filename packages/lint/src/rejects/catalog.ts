import type { RejectRemediation } from '@taxir/core';
import { mefRejectAuthority } from '../authorities.js';

/** Canonical IRS MeF reject codes covered by `explainIrsReject`. */
export const IRS_REJECT_CODES = [
  'IND-031-04',
  'IND-032-04',
  'IND-181-01',
  'IND-182-01',
  'IND-517-01',
  'IND-517-02',
  'IND-901-01',
  'F1040-035',
  'F1040-112',
  'F8962-070',
  '1099R-502-02',
  'R0000-904-03',
] as const;

/** Union of official IRS MeF reject codes in `IRS_REJECT_CATALOG`. */
export type IrsRejectCode = (typeof IRS_REJECT_CODES)[number];

/** Deterministic, zero-PII IRS MeF reject remediation catalog (`docs/ty2026-spec.md` §6.2). */
export const IRS_REJECT_CATALOG: Readonly<Record<IrsRejectCode, RejectRemediation>> = {
  'IND-031-04': {
    irsErrorCode: 'IND-031-04',
    category: 'Identity / Auth',
    rootCause:
      'Primary taxpayer prior-year AGI or Self-Select PIN does not match IRS Master File records.',
    remediationHint:
      'Verify Line 11 of the originally filed prior-year Form 1040 (not Form 1040-X); supply $0 if the primary taxpayer did not file or the prior-year return remains unprocessed.',
    retryableElectronically: true,
    relatedPointers: ['/header/filingStatus'],
    authorityRef: mefRejectAuthority(
      'IRS Pub 1436 / MeF Individual Business Rule IND-031-04; Pub 1345 Electronic Signature Auth',
      'Form 1040 Authentication Header'
    ),
  },
  'IND-032-04': {
    irsErrorCode: 'IND-032-04',
    category: 'Identity / Auth',
    rootCause:
      'Spouse prior-year AGI or Self-Select PIN on an MFJ return does not match IRS Master File records.',
    remediationHint:
      'Verify Line 11 of the spouse originally filed prior-year Form 1040 (not Form 1040-X); supply $0 if the spouse did not file or the prior-year return remains unprocessed.',
    retryableElectronically: true,
    relatedPointers: ['/header/filingStatus'],
    authorityRef: mefRejectAuthority(
      'IRS Pub 1436 / MeF Individual Business Rule IND-032-04; Pub 1345 Electronic Signature Auth',
      'Form 1040 Authentication Header'
    ),
  },
  'IND-181-01': {
    irsErrorCode: 'IND-181-01',
    category: 'Identity / IP PIN',
    rootCause:
      'Primary taxpayer IRS Identity Protection PIN (IP PIN) is missing or does not match the current calendar year assignment.',
    remediationHint:
      'Retrieve the current calendar year 6-digit IP PIN from IRS Letter CP01A or the IRS Online Account and supply it in the external signing gateway at transmission time.',
    retryableElectronically: true,
    relatedPointers: ['/header/filingStatus'],
    authorityRef: mefRejectAuthority(
      'IRS Pub 1436 / MeF Individual Business Rule IND-181-01; IRS Notice CP01A',
      'Form 1040 Identity Protection PIN'
    ),
  },
  'IND-182-01': {
    irsErrorCode: 'IND-182-01',
    category: 'Identity / IP PIN',
    rootCause:
      'Spouse IRS Identity Protection PIN (IP PIN) is missing or does not match the current calendar year assignment.',
    remediationHint:
      'Retrieve the spouse current calendar year 6-digit IP PIN from IRS Letter CP01A or the IRS Online Account and supply it in the external signing gateway at transmission time.',
    retryableElectronically: true,
    relatedPointers: ['/header/filingStatus'],
    authorityRef: mefRejectAuthority(
      'IRS Pub 1436 / MeF Individual Business Rule IND-182-01; IRS Notice CP01A',
      'Form 1040 Spouse Identity Protection PIN'
    ),
  },
  'IND-517-01': {
    irsErrorCode: 'IND-517-01',
    category: 'Dependent Conflict',
    rootCause:
      'A claimed dependent TIN was already filed as a primary taxpayer on another accepted return without the "Someone can claim you as a dependent" indicator checked.',
    remediationHint:
      'Confirm whether the dependent filed independently; remediation requires a dependent superseding/amended Form 1040-X, a valid dependent IP PIN duplicate-TIN override where eligible, or paper filing.',
    retryableElectronically: true,
    authorityRef: mefRejectAuthority(
      'IRS Pub 1436 / MeF Individual Business Rule IND-517-01; IRC § 152',
      'Form 1040 Dependents'
    ),
  },
  'IND-517-02': {
    irsErrorCode: 'IND-517-02',
    category: 'Dependent Conflict',
    rootCause:
      'A claimed dependent TIN was already filed as a spouse on a joint return without the dependent-claimable indicator checked.',
    remediationHint:
      'Verify whether the individual filed MFJ without checking the dependent-claimable box; remove the ineligible dependent claim, obtain a corrected Form 1040-X from the other filer, or file by paper if entitled under IRC § 152.',
    retryableElectronically: true,
    authorityRef: mefRejectAuthority(
      'IRS Pub 1436 / MeF Individual Business Rule IND-517-02; IRC § 152',
      'Form 1040 Dependents'
    ),
  },
  'IND-901-01': {
    irsErrorCode: 'IND-901-01',
    category: 'Identity Lock',
    rootCause:
      'Primary taxpayer TIN is locked or marked deceased in the IRS Master File, blocking electronic MeF acceptance.',
    remediationHint:
      'Electronic transmission is blocked; taxpayer or surviving representative must resolve the IRS Master File account lock directly with the IRS or submit a paper return with required documentation.',
    retryableElectronically: false,
    authorityRef: mefRejectAuthority(
      'IRS Pub 1436 / MeF Individual Business Rule IND-901-01',
      'Form 1040 Primary TIN'
    ),
  },
  'F1040-035': {
    irsErrorCode: 'F1040-035',
    category: 'Tax Computation',
    rootCause:
      'Form 1040 Line 16 regular tax mismatches the IRS Tax Table (< $100,000 taxable income) or Tax Computation Worksheet (>= $100,000 taxable income) within MeF tolerance.',
    remediationHint:
      'Clear any manual Line 16 overrides and recompute Form 1040 Line 16 deterministically through `@taxir/calc` using the applicable TaxYearRuleset.',
    retryableElectronically: true,
    relatedPointers: ['/income/w2', '/income/interest1099', '/income/dividends1099'],
    authorityRef: mefRejectAuthority(
      'IRS Pub 1436 / MeF Business Rule F1040-035; IRC § 3',
      'Form 1040 Line 16'
    ),
  },
  'F1040-112': {
    irsErrorCode: 'F1040-112',
    category: 'W-2 Reconciliation',
    rootCause:
      'Form 1040 Line 1a wages diverge from summed IRSW2 <WagesAmt> entries beyond MeF whole-dollar rounding tolerance.',
    remediationHint:
      'Verify that all W-2 slips are included once with no duplicate `w2_ref` or omitted W-2 records, and recompute Form 1040 Line 1a via aggregate-cents rounding.',
    retryableElectronically: true,
    relatedPointers: ['/income/w2'],
    authorityRef: mefRejectAuthority(
      'IRS Pub 1436 / MeF Business Rule F1040-112',
      'Form 1040 Line 1a'
    ),
  },
  'F8962-070': {
    irsErrorCode: 'F8962-070',
    category: 'Missing ACA Reconciliation',
    rootCause:
      'IRS records indicate Health Insurance Marketplace Form 1095-A / Advance PTC exists for a tax-family member, but Form 8962 was not attached.',
    remediationHint:
      'Attach Form 8962 using Form 1095-A under `/credits/aca8962/form1095A` — Parts I–III (annual & monthly PTC reconciliation, Table 5 caps, and TY 2026 400% cliff) are supported. Part IV shared-policy allocations and Part V year-of-marriage alternative calculations remain blocked via `ERR_ACA_8962_UNSUPPORTED`; if the IRS record is erroneous, attach the IRS ACA Explanation statement per MeF instructions.',
    retryableElectronically: true,
    relatedPointers: [
      '/credits/aca8962/form1095A',
      '/scopeTriggers/hasForm1095A',
      '/scopeTriggers/hasForm8962SharedPolicyAllocation',
      '/scopeTriggers/electsForm8962MarriageAltCalc',
    ],
    authorityRef: mefRejectAuthority(
      'IRS Pub 1436 / MeF Business Rule F8962-070; IRC § 36B',
      'Form 8962 / Form 1095-A'
    ),
  },
  '1099R-502-02': {
    irsErrorCode: '1099R-502-02',
    category: 'Info-Return Mismatch',
    rootCause:
      'IRS1099R Payer TIN or Payer Name Control does not match IRS records on an electronically transmitted slip with Federal withholding > $0.',
    remediationHint:
      'Re-verify the Payer EIN and legal Payer Name Control directly against the source Form 1099-R PDF inside the external hydration gateway before retransmitting.',
    retryableElectronically: true,
    relatedPointers: ['/scopeTriggers/hasRetirementDistributions1099R'],
    authorityRef: mefRejectAuthority(
      'IRS Pub 1436 / MeF Business Rule 1099R-502-02',
      'Form 1099-R Payer Header'
    ),
  },
  'R0000-904-03': {
    irsErrorCode: 'R0000-904-03',
    category: 'Software Certification',
    rootCause:
      'The transmitted return contains a form family or tax year not certified on the transmitting Software ID.',
    remediationHint:
      'Confirm the target tax year and attached form set are certified on the active IRS MeF Software ID before attempting retransmission.',
    retryableElectronically: false,
    authorityRef: mefRejectAuthority(
      'IRS Pub 1436 / MeF Transmission Rule R0000-904-03; Pub 4164',
      'MeF Transmission Manifest'
    ),
  },
};

const REJECT_LOOKUP_MAP = new Map<string, RejectRemediation>(
  Object.entries(IRS_REJECT_CATALOG).map(([code, remediation]) => [code.toUpperCase(), remediation])
);

/**
 * Pure, zero-PII lookup mapping official IRS MeF reject codes to structured
 * remediation guidance (`docs/ty2026-spec.md` §6.2). Case-insensitive and whitespace-trimmed.
 */
export function explainIrsReject(irsErrorCode: string): RejectRemediation | null {
  if (typeof irsErrorCode !== 'string') {
    return null;
  }
  const normalized = irsErrorCode.trim().toUpperCase();
  if (normalized.length === 0) {
    return null;
  }
  return REJECT_LOOKUP_MAP.get(normalized) ?? null;
}
