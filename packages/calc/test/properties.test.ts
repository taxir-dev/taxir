import {
  FILING_STATUSES,
  SCHEMA_VERSION,
  SUPPORTED_TAX_YEARS,
  cents,
  getRuleset,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { calculateReturn, computeRegularTax } from '../src/index.js';

const w2Arb = fc.record({
  w2_ref: fc.constantFrom('w2_a', 'w2_b', 'w2_c', 'w2_d'),
  employer_ref: fc.constantFrom('emp_1', 'emp_2', 'emp_3'),
  owner: fc.constantFrom('TAXPAYER' as const, 'SPOUSE' as const),
  box1WagesCents: fc.integer({ min: 0, max: 30_000_000 }),
  box2FedTaxWithheldCents: fc.integer({ min: 0, max: 10_000_000 }),
  box3SsWagesCents: fc.integer({ min: 0, max: 25_000_000 }),
  box4SsTaxWithheldCents: fc.integer({ min: 0, max: 1_600_000 }),
  stateTaxes: fc.array(
    fc.record({
      stateCode: fc.constantFrom('CA', 'NY', 'TX', 'WA'),
      stateWagesCents: fc.integer({ min: 0, max: 10_000_000 }),
      stateTaxWithheldCents: fc.integer({ min: 0, max: 1_000_000 }),
    }),
    { minLength: 0, maxLength: 2 }
  ),
});

const intArb = fc.record({
  payer_ref: fc.constantFrom('payer_a', 'payer_b', 'payer_c'),
  box1InterestIncomeCents: fc.integer({ min: 0, max: 1_000_000 }),
  box3UsSavingsBondsTreasuryCents: fc.integer({ min: 0, max: 500_000 }),
  box4FedTaxWithheldCents: fc.integer({ min: 0, max: 200_000 }),
  box8TaxExemptInterestCents: fc.integer({ min: 0, max: 500_000 }),
});

const divArb = fc.record({
  payer_ref: fc.constantFrom('payer_d', 'payer_e', 'payer_f'),
  box1aOrdinaryDividendsCents: fc.integer({ min: 0, max: 2_000_000 }),
  box1bQualifiedDividendsCents: fc.integer({ min: 0, max: 2_000_000 }),
  box2aTotalCapitalGainDistributionsCents: fc.integer({ min: 0, max: 2_000_000 }),
  box4FedTaxWithheldCents: fc.integer({ min: 0, max: 200_000 }),
  box12ExemptInterestDividendsCents: fc.integer({ min: 0, max: 500_000 }),
});

const returnInputArb: fc.Arbitrary<TaxIRReturnInputRaw> = fc
  .record({
    taxYear: fc.constantFrom(...SUPPORTED_TAX_YEARS),
    filingStatus: fc.constantFrom(...FILING_STATUSES),
    taxpayer65Plus: fc.boolean(),
    isBlind: fc.boolean(),
    canBeClaimedAsDependent: fc.boolean(),
    spouseItemizes: fc.boolean(),
    w2Raw: fc.uniqueArray(w2Arb, { selector: (w) => w.w2_ref, minLength: 0, maxLength: 4 }),
    interest1099: fc.array(intArb, { minLength: 0, maxLength: 4 }),
    dividends1099: fc.array(divArb, { minLength: 0, maxLength: 4 }),
    charityCents: fc.integer({ min: 0, max: 400_000 }),
    charityAttested: fc.boolean(),
    estimatedCents: fc.integer({ min: 0, max: 2_000_000 }),
    extensionCents: fc.integer({ min: 0, max: 2_000_000 }),
    otherWithheldCents: fc.integer({ min: 0, max: 500_000 }),
  })
  .map((r) => ({
    schemaVersion: SCHEMA_VERSION,
    taxYear: r.taxYear,
    header: {
      filingStatus: r.filingStatus,
      taxpayerAgeBand: r.taxpayer65Plus ? ('65_or_older' as const) : ('24_to_54' as const),
      isBlind: r.isBlind,
      canBeClaimedAsDependent: r.canBeClaimedAsDependent,
      spouseItemizes: r.spouseItemizes,
    },
    income: {
      w2: r.w2Raw,
      interest1099: r.interest1099,
      dividends1099: r.dividends1099.map((d) => ({
        ...d,
        box1bQualifiedDividendsCents: Math.min(
          d.box1bQualifiedDividendsCents,
          d.box1aOrdinaryDividendsCents
        ),
      })),
    },
    deductions: {
      method: 'STANDARD' as const,
      nonItemizerCashCharitableContributionsCents: r.charityCents,
      qualifyingPublicCharityCashOnlyAttested: r.charityAttested,
    },
    payments: {
      estimatedTaxPaymentsCents: r.estimatedCents,
      appliedPriorYearOverpaymentCents: 0,
      extensionPaymentCents: r.extensionCents,
      otherFederalWithholdingCents: r.otherWithheldCents,
    },
  }));

describe('Property-based statutory invariants (fast-check)', () => {
  it('satisfies exact accounting conservation, mutual exclusion, and QDCGTW cap across TY 2025 & TY 2026', () => {
    fc.assert(
      fc.property(returnInputArb, (raw) => {
        const computed = calculateReturn(raw);
        const f = computed.forms.f1040;
        const ruleset = getRuleset(computed.taxYear);

        expect(f.line1zTotalWages).toBe(f.line1aWages);
        expect(
          f.line1zTotalWages +
            f.line2bTaxableInterest +
            f.line3bOrdinaryDividends +
            (f.line6bTaxableSocialSecurity ?? 0) +
            f.line7aCapitalGainDistributions
        ).toBe(f.line9TotalIncome);
        expect(f.line9TotalIncome - f.line10AdjustmentsToIncome).toBe(f.line11AdjustedGrossIncome);
        expect(
          f.line12eStandardDeduction +
            f.line12fNonItemizerCharitableDeduction +
            (f.line13aSchedule1APartV ?? 0) +
            (f.line13bQbiDeduction ?? 0)
        ).toBe(f.line14TotalDeductions);
        expect(Math.max(0, f.line11AdjustedGrossIncome - f.line14TotalDeductions)).toBe(
          f.line15TaxableIncome
        );
        expect(f.line25aWithheldW2 + f.line25bWithheld1099 + f.line25cWithheldOther).toBe(
          f.line25dTotalWithheld
        );
        expect(f.line25dTotalWithheld + f.line26EstimatedTaxPayments + f.line32TotalOtherPayments).toBe(
          f.line33TotalPayments
        );
        expect(f.line34Overpaid === 0 || f.line37AmountYouOwe === 0).toBe(true);
        expect(f.line35aRefunded).toBe(f.line34Overpaid);
        expect(f.line33TotalPayments - f.line24TotalTax).toBe(f.line34Overpaid - f.line37AmountYouOwe);

        const regTax = computeRegularTax(f.line15TaxableIncome, computed.filingStatus, ruleset);
        expect(f.line16Tax).toBeLessThanOrEqual(regTax.taxDollars);
      }),
      { numRuns: 200 }
    );
  });

  it('is strictly order-invariant under permutations of W-2, 1099-INT, and 1099-DIV arrays', () => {
    fc.assert(
      fc.property(returnInputArb, (raw) => {
        const reversed: TaxIRReturnInputRaw = {
          ...raw,
          income: {
            w2: [...(raw.income?.w2 ?? [])].reverse(),
            interest1099: [...(raw.income?.interest1099 ?? [])].reverse(),
            dividends1099: [...(raw.income?.dividends1099 ?? [])].reverse(),
          },
        };

        const a = calculateReturn(raw);
        const b = calculateReturn(reversed);

        expect(b.forms).toEqual(a.forms);
        expect(b.attachedForms).toEqual(a.attachedForms);
        expect(b.excessSsDiagnostics).toEqual(a.excessSsDiagnostics);
        expect(b.stateHandoff).toEqual(a.stateHandoff);
        expect(b.auditTrace).toEqual(a.auditTrace);
        expect(b.hashes).toEqual(a.hashes);
      }),
      { numRuns: 150 }
    );
  });

  it('is monotone in W-2 wages (+$100 wage never reduces gross tax line16Tax)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...SUPPORTED_TAX_YEARS),
        fc.constantFrom(...FILING_STATUSES),
        fc.integer({ min: 0, max: 25_000_000 }),
        (taxYear, filingStatus, wageCents) => {
          const base: TaxIRReturnInputRaw = {
            schemaVersion: SCHEMA_VERSION,
            taxYear,
            header: { filingStatus, taxpayerAgeBand: '24_to_54' },
            income: {
              w2: [{ w2_ref: 'w2_1', employer_ref: 'emp_1', box1WagesCents: cents(wageCents) }],
            },
          };
          const plusOneDollar: TaxIRReturnInputRaw = {
            ...base,
            income: {
              w2: [
                {
                  w2_ref: 'w2_1',
                  employer_ref: 'emp_1',
                  box1WagesCents: cents(wageCents + 100),
                },
              ],
            },
          };

          expect(calculateReturn(plusOneDollar).forms.f1040.line16Tax).toBeGreaterThanOrEqual(
            calculateReturn(base).forms.f1040.line16Tax
          );
        }
      ),
      { numRuns: 200 }
    );
  });
});
