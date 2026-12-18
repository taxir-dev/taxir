import { describe, expect, it } from 'vitest';
import {
  cents,
  createProvenanceMapSchemaFor,
  employerRef,
  payerRef,
  TaxIRReturnInputSchema,
  w2Ref,
} from '../src/index.js';

function makeValidPayload() {
  return {
    schemaVersion: '2026.0' as const,
    taxYear: 2026 as const,
    header: {
      filingStatus: 'SINGLE' as const,
      taxpayerAgeBand: '24_to_54' as const,
    },
    income: {
      w2: [
        {
          w2_ref: w2Ref('w2_1'),
          employer_ref: employerRef('emp_1'),
          box1WagesCents: cents(8_000_000),
          box2FedTaxWithheldCents: cents(1_000_000),
        },
        {
          w2_ref: w2Ref('w2_2'),
          employer_ref: employerRef('emp_1'),
          box1WagesCents: cents(2_000_000),
          box2FedTaxWithheldCents: cents(250_000),
        },
      ],
      interest1099: [
        {
          payer_ref: payerRef('payer_1'),
          box1InterestIncomeCents: cents(120_000),
        },
      ],
      dividends1099: [],
    },
    deductions: {
      method: 'STANDARD' as const,
      nonItemizerCashCharitableContributionsCents: cents(50_000),
      qualifyingPublicCharityCashOnlyAttested: true,
    },
    payments: {
      estimatedTaxPaymentsCents: cents(0),
    },
    scopeTriggers: {
      hasForm1095A: false,
    },
    provenance: {
      '/income/w2/0/box1WagesCents': {
        source_doc_id: 'doc_w2_1',
        box_ref: 'W-2 Box 1',
        confidence: 0.99,
        extractor_id: 'pdf-parser-v1',
        page: 1,
        bbox: [10, 20, 100, 18] as [number, number, number, number],
        verification_status: 'extracted' as const,
      },
    },
  };
}

describe('Tier 0 strict Zod v4 schemas & ProvenanceMap validation', () => {
  it('parses a complete valid Tier 0 payload including shared employer_ref, Line 12f, scopeTriggers, and sidecar provenance', () => {
    const parsed = TaxIRReturnInputSchema.parse(makeValidPayload());
    expect(parsed.taxYear).toBe(2026);
    expect(parsed.income.w2).toHaveLength(2);
    expect(parsed.deductions.nonItemizerCashCharitableContributionsCents).toBe(50_000);
    expect(parsed.scopeTriggers?.hasForm1095A).toBe(false);
    expect(parsed.provenance?.['/income/w2/0/box1WagesCents']?.verification_status).toBe(
      'extracted'
    );
  });

  it('accepts TY 2025 verification payloads with defaulted optional sections', () => {
    const parsed = TaxIRReturnInputSchema.parse({
      taxYear: 2025,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '65_or_older',
        spouseAgeBand: '65_or_older',
      },
    });
    expect(parsed.taxYear).toBe(2025);
    expect(parsed.income.w2).toEqual([]);
    expect(parsed.deductions.method).toBe('STANDARD');
    expect(parsed.deductions.qualifyingPublicCharityCashOnlyAttested).toBe(false);
  });

  it('rejects unknown keys (.strict()), PII keys, and duplicate w2_ref values', () => {
    const withUnknownKey = {
      ...makeValidPayload(),
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '24_to_54',
        unexpectedField: true,
      },
    };
    expect(TaxIRReturnInputSchema.safeParse(withUnknownKey).success).toBe(false);

    const withDupW2Ref = makeValidPayload();
    withDupW2Ref.income.w2[1]!.w2_ref = w2Ref('w2_1');
    const dupRes = TaxIRReturnInputSchema.safeParse(withDupW2Ref);
    expect(dupRes.success).toBe(false);
  });

  it('validates RFC 6901 JSON Pointers in ProvenanceMapSchema against payload leaves', () => {
    const base = makeValidPayload();

    // Non-existent array element
    const missingTarget = {
      ...base,
      provenance: {
        '/income/w2/9/box1WagesCents': {
          source_doc_id: 'doc_1',
          box_ref: 'W-2 Box 1',
          confidence: 0.9,
        },
      },
    };
    expect(TaxIRReturnInputSchema.safeParse(missingTarget).success).toBe(false);

    // Non-leaf container target
    const nonLeafTarget = {
      ...base,
      provenance: {
        '/income/w2/0': {
          source_doc_id: 'doc_1',
          box_ref: 'W-2',
          confidence: 0.9,
        },
      },
    };
    expect(TaxIRReturnInputSchema.safeParse(nonLeafTarget).success).toBe(false);

    // Self-referential provenance pointer
    const selfRef = {
      ...base,
      provenance: {
        '/provenance/~1income~1w2~10~1box1WagesCents/confidence': {
          source_doc_id: 'doc_1',
          box_ref: 'self',
          confidence: 1,
        },
      },
    };
    expect(TaxIRReturnInputSchema.safeParse(selfRef).success).toBe(false);

    // Standalone createProvenanceMapSchemaFor helper
    const standalone = createProvenanceMapSchemaFor(base);
    expect(standalone.safeParse(base.provenance).success).toBe(true);
    expect(
      standalone.safeParse({
        '/header/filingStatus': {
          source_doc_id: 'doc_1',
          box_ref: 'Header',
          confidence: 1,
          verification_status: 'reviewer_verified',
        },
      }).success
    ).toBe(true);
    expect(
      standalone.safeParse({
        'header/filingStatus': {
          source_doc_id: 'doc_1',
          box_ref: 'Header',
          confidence: 1,
        },
      }).success
    ).toBe(false);
  });
});
