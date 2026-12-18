import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  assertNoForbiddenIdentityKeys,
  findForbiddenIdentityKeys,
  FORBIDDEN_IDENTITY_KEYS,
  isForbiddenIdentityKey,
  matchForbiddenIdentityKey,
  ZeroIdentityBoundaryError,
} from '../src/index.js';

describe('Zero-identity boundary validator', () => {
  it('contains all 42 canonical forbidden keys from docs/zero-identity-boundary.md §5', () => {
    expect(FORBIDDEN_IDENTITY_KEYS).toHaveLength(42);
    for (const key of FORBIDDEN_IDENTITY_KEYS) {
      expect(isForbiddenIdentityKey(key)).toBe(true);
      expect(matchForbiddenIdentityKey(key)).toBe(key);
    }
  });

  it('detects case-, separator-, camelCase-, and compound variants recursively', () => {
    const violations = findForbiddenIdentityKeys({
      header: {
        taxpayerFirstName: 'Redacted',
        'IP-PIN': '123456',
      },
      income: {
        w2: [
          {
            w2_ref: 'w2_1',
            employer_ref: 'emp_1',
            employerEin: '00-0000000',
            employerStreetAddress: '1 Main',
          },
        ],
      },
      provenance: {
        '/header/ssn': { source_doc_id: 'doc_1' },
      },
    });

    expect(violations.map((v) => v.path)).toEqual([
      '/header/taxpayerFirstName',
      '/header/IP-PIN',
      '/income/w2/0/employerEin',
      '/income/w2/0/employerStreetAddress',
      '/provenance/~1header~1ssn',
    ]);
    expect(() => assertNoForbiddenIdentityKeys({ bankAccountNumber: '000' })).toThrow(
      ZeroIdentityBoundaryError
    );
  });

  it('produces zero false positives on valid Tier 0 payloads and non-PII SSN eligibility flags', () => {
    const cleanPayload = {
      schemaVersion: '2026.0',
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '24_to_54',
        hasValidWorkSsnInd: true,
        hasValidSsnForSeniorDeduction: false,
      },
      income: {
        w2: [{ w2_ref: 'w2_1', employer_ref: 'emp_1', box1WagesCents: 5_000_000 }],
        interest1099: [{ payer_ref: 'payer_1', box1InterestIncomeCents: 25_000 }],
      },
      payments: {
        appliedPriorYearOverpaymentCents: 10_000,
      },
    };

    expect(findForbiddenIdentityKeys(cleanPayload)).toEqual([]);
    expect(() => assertNoForbiddenIdentityKeys(cleanPayload)).not.toThrow();
    expect(isForbiddenIdentityKey('appliedPriorYearOverpaymentCents')).toBe(false);
    expect(isForbiddenIdentityKey('existing')).toBe(false);
  });

  it('property: any separator or case permutation of a forbidden key is rejected at arbitrary depth', () => {
    const sepArb = fc.constantFrom('', '_', '-', '.', ' ');
    const ruleArb = fc.constantFrom(...FORBIDDEN_IDENTITY_KEYS);

    fc.assert(
      fc.property(ruleArb, sepArb, fc.boolean(), (rule, sep, upper) => {
        const parts = rule.split('_');
        const mutated = parts
          .map((p, idx) => {
            if (upper) return p.toUpperCase();
            if (sep === '' && idx > 0) return p.charAt(0).toUpperCase() + p.slice(1);
            return p;
          })
          .join(sep);

        const payload = { nested: [{ [mutated]: 'forbidden' }] };
        const found = findForbiddenIdentityKeys(payload);
        expect(found.length).toBeGreaterThanOrEqual(1);
      })
    );
  });
});
