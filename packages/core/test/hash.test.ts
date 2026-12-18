import { createHash } from 'node:crypto';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  canonicalizeRefArrays,
  canonicalizeTaxIR,
  compareUtf16CodeUnits,
  computeAllDraftHashes,
  computeInputHash,
  computeOutputHash,
  DRAFT_HASH_DOMAIN_PREFIX,
  INPUT_HASH_DOMAIN_PREFIX,
  OUTPUT_HASH_DOMAIN_PREFIX,
  serializeRfc8785,
} from '../src/index.js';

describe('RFC 8785 (JCS) canonical serialization', () => {
  it('sorts keys by UTF-16 code units (BMP U+E000 sorts after astral U+1F600 surrogate D83D)', () => {
    const obj = {
      '\uE000': 1,
      '\u{1F600}': 2,
      b: 3,
      a: 4,
    };
    expect(compareUtf16CodeUnits('\u{1F600}', '\uE000')).toBeLessThan(0);
    expect(serializeRfc8785(obj)).toBe('{"a":4,"b":3,"\u{1F600}":2,"\uE000":1}');
  });

  it('normalizes Unicode strings and keys to NFC, strips undefined, converts -0 to 0, and rejects NaN/Infinity', () => {
    const nfd = 'Cafe\u0301'; // NFD
    const nfc = 'Caf\u00E9'; // NFC
    expect(serializeRfc8785({ [nfd]: nfd, omitted: undefined, zero: -0 })).toBe(
      `{"${nfc}":"${nfc}","zero":0}`
    );

    expect(() => serializeRfc8785({ [nfd]: 1, [nfc]: 2 })).toThrow();
    expect(() => serializeRfc8785(Number.NaN)).toThrow(RangeError);
    expect(() => serializeRfc8785(Infinity)).toThrow(RangeError);
    expect(() => serializeRfc8785(-Infinity)).toThrow(RangeError);
    expect(() => serializeRfc8785([undefined])).toThrow(TypeError);
  });

  it('canonicalizes *_ref arrays including f1099r_ref and tie-breaks shared payer_ref entries', () => {
    const input = {
      retirement1099R: [
        { f1099r_ref: 'f1099r_2', payer_ref: 'payer_1', box1GrossCents: 200 },
        { f1099r_ref: 'f1099r_1', payer_ref: 'payer_2', box1GrossCents: 100 },
      ],
      interest1099: [
        { payer_ref: 'payer_1', box1InterestIncomeCents: 500 },
        { payer_ref: 'payer_1', box1InterestIncomeCents: 100 },
      ],
    };

    const canonical = canonicalizeRefArrays(input);
    expect(canonical.retirement1099R.map((r) => r.f1099r_ref)).toEqual([
      'f1099r_1',
      'f1099r_2',
    ]);
    expect(canonical.interest1099.map((i) => i.box1InterestIncomeCents)).toEqual([100, 500]);
  });
});

describe('Three-tier draft_hash & invariance guarantees', () => {
  const baseInput = {
    schemaVersion: '2026.0',
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: {
      w2: [
        { w2_ref: 'w2_2', employer_ref: 'emp_1', box1WagesCents: 2_000_000 },
        { w2_ref: 'w2_1', employer_ref: 'emp_2', box1WagesCents: 5_000_000 },
      ],
      interest1099: [
        { payer_ref: 'payer_2', box1InterestIncomeCents: 3_000 },
        { payer_ref: 'payer_1', box1InterestIncomeCents: 1_500 },
      ],
      dividends1099: [
        { payer_ref: 'payer_2', box1aOrdinaryDividendsCents: 4_000 },
        { payer_ref: 'payer_1', box1aOrdinaryDividendsCents: 2_000 },
      ],
    },
    provenance: {
      '/income/w2/0/box1WagesCents': {
        source_doc_id: 'doc_1',
        box_ref: 'W-2 Box 1',
        confidence: 0.72,
        verification_status: 'extracted',
      },
    },
  };

  const baseForms = {
    f1040: { line1aWagesDollars: 70_000, line15TaxableIncomeDollars: 53_900 },
  };

  it('uses exact domain separation prefixes for input_hash, output_hash, and draft_hash', () => {
    const hashes = computeAllDraftHashes({
      input: baseInput,
      forms: baseForms,
      schemaVersion: '2026.0',
      calcVersion: '2026.0.0-alpha.1',
    });

    const expectedInputHash = createHash('sha256')
      .update(`${INPUT_HASH_DOMAIN_PREFIX}${serializeRfc8785(canonicalizeRefArrays({ ...baseInput, provenance: undefined }))}`)
      .digest('hex');
    const expectedOutputHash = createHash('sha256')
      .update(`${OUTPUT_HASH_DOMAIN_PREFIX}${serializeRfc8785(canonicalizeRefArrays(baseForms))}`)
      .digest('hex');
    const expectedDraftHash = createHash('sha256')
      .update(
        `${DRAFT_HASH_DOMAIN_PREFIX}${serializeRfc8785({
          schemaVersion: '2026.0',
          calcVersion: '2026.0.0-alpha.1',
          input_hash: expectedInputHash,
          output_hash: expectedOutputHash,
        })}`
      )
      .digest('hex');

    expect(hashes.input_hash).toBe(expectedInputHash);
    expect(hashes.output_hash).toBe(expectedOutputHash);
    expect(hashes.draft_hash).toBe(expectedDraftHash);
  });

  it('is invariant to mutable provenance upgrades and sensitive to any financial change', () => {
    const h1 = computeAllDraftHashes({
      input: baseInput,
      forms: baseForms,
      schemaVersion: '2026.0',
      calcVersion: '2026.0.0-alpha.1',
    });

    const verifiedInput = {
      ...baseInput,
      provenance: {
        '/income/w2/0/box1WagesCents': {
          source_doc_id: 'doc_1',
          box_ref: 'W-2 Box 1',
          confidence: 1.0,
          verification_status: 'reviewer_verified',
        },
      },
    };

    const h2 = computeAllDraftHashes({
      input: verifiedInput,
      forms: baseForms,
      schemaVersion: '2026.0',
      calcVersion: '2026.0.0-alpha.1',
    });

    expect(h2).toEqual(h1);

    const changedInput = {
      ...baseInput,
      income: {
        ...baseInput.income,
        w2: [
          { w2_ref: 'w2_2', employer_ref: 'emp_1', box1WagesCents: 2_000_001 },
          { w2_ref: 'w2_1', employer_ref: 'emp_2', box1WagesCents: 5_000_000 },
        ],
      },
    };

    expect(computeInputHash(changedInput)).not.toBe(h1.input_hash);
    expect(
      computeOutputHash({ f1040: { line1aWagesDollars: 70_001, line15TaxableIncomeDollars: 53_901 } })
    ).not.toBe(h1.output_hash);
  });

  it('property: shuffling w2, interest1099 (including duplicate payer_refs), and dividends1099 arrays yields bit-identical hashes', () => {
    const w2Item = fc.record({
      w2_ref: fc.constantFrom('w2_a', 'w2_b', 'w2_c', 'w2_d'),
      employer_ref: fc.constantFrom('emp_1', 'emp_2'),
      box1WagesCents: fc.integer({ min: 0, max: 50_000_000 }),
    });
    const intItem = fc.record({
      payer_ref: fc.constantFrom('payer_1', 'payer_2'),
      box1InterestIncomeCents: fc.integer({ min: 0, max: 1_000_000 }),
    });
    const divItem = fc.record({
      payer_ref: fc.constantFrom('payer_1', 'payer_2'),
      box1aOrdinaryDividendsCents: fc.integer({ min: 0, max: 1_000_000 }),
    });

    fc.assert(
      fc.property(
        fc.array(w2Item, { minLength: 1, maxLength: 6 }),
        fc.array(intItem, { minLength: 0, maxLength: 6 }),
        fc.array(divItem, { minLength: 0, maxLength: 6 }),
        (w2s, ints, divs) => {
          const payloadA = {
            schemaVersion: '2026.0',
            taxYear: 2026,
            income: { w2: w2s, interest1099: ints, dividends1099: divs },
          };
          const payloadB = {
            taxYear: 2026,
            income: {
              dividends1099: [...divs].reverse(),
              w2: [...w2s].reverse(),
              interest1099: [...ints].reverse(),
            },
            schemaVersion: '2026.0',
          };

          expect(computeInputHash(payloadA)).toBe(computeInputHash(payloadB));
        }
      )
    );
  });

  it('sorts arrays keyed by multi-underscore *_ref identifiers such as line8b_lender_ref', () => {
    const a = [
      { line8b_lender_ref: 'lender_2', interestCents: 200 },
      { line8b_lender_ref: 'lender_1', interestCents: 100 },
    ];
    const b = [...a].reverse();
    expect(canonicalizeTaxIR(a)).toBe(canonicalizeTaxIR(b));
    expect(canonicalizeRefArrays(a).map((x) => x.line8b_lender_ref)).toEqual(['lender_1', 'lender_2']);
  });
});
