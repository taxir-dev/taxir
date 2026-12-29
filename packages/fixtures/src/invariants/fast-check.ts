import * as fc from 'fast-check';
import {
  addCents,
  AGE_BANDS,
  assertNoForbiddenIdentityKeys,
  canonicalizeTaxIR,
  cents,
  employerRef,
  FILING_STATUSES,
  getRuleset,
  multiplyCentsByRateBps,
  payerRef,
  rateBps,
  roundCentsToDollars,
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  w2Ref,
  wholeDollars,
  type Cents,
  type ComputedFederalReturn,
  type FilingStatus,
  type TaxIRReturnInput,
  type TaxYear,
} from '@taxir/core';
import type { CalculateReturnFn } from '../contracts.js';

/** Configuration options for `arbitraryTier0ReturnInput`. */
export interface Tier0ArbitraryOptions {
  readonly taxYears?: readonly TaxYear[];
  readonly filingStatuses?: readonly FilingStatus[];
  readonly maxW2Count?: number;
  readonly includeBoundaryProbes?: boolean;
  readonly includeProvenance?: boolean;
}

const OPAQUE_ALNUM = 'abcdefghijklmnopqrstuvwxyz0123456789_';

function sumCents(values: readonly Cents[]): Cents {
  if (values.length === 0) {
    return cents(0);
  }
  return addCents(...values);
}

/** Arbitrary generating valid opaque `*_ref` identifiers matching `^[a-z][a-z0-9_]{1,23}$`. */
export function arbitraryOpaqueRef(prefix = 'ref'): fc.Arbitrary<string> {
  const safePrefix = /^[a-z][a-z0-9_]*$/.test(prefix) ? prefix : 'ref';
  const suffixArb = fc
    .array(fc.integer({ min: 0, max: OPAQUE_ALNUM.length - 1 }), { minLength: 2, maxLength: 10 })
    .map((indices) => indices.map((i) => OPAQUE_ALNUM[i]!).join(''));
  return suffixArb.map((suffix) => `${safePrefix}_${suffix}`.slice(0, 24));
}

function buildConsistentW2Arb(index: number, allowSpouse: boolean, maxWagesCents: number) {
  return fc
    .record({
      empSuffix: fc.integer({ min: 1, max: 3 }),
      owner: allowSpouse ? fc.constantFrom('TAXPAYER' as const, 'SPOUSE' as const) : fc.constant('TAXPAYER' as const),
      wagesCents: fc.oneof(
        fc.constantFrom(
          0,
          49,
          50,
          51,
          400_000,
          4_000_040,
          4_000_050,
          9_997_500,
          9_999_900,
          10_000_000,
          11_609_900,
          11_610_000,
          18_450_000
        ),
        fc.integer({ min: 0, max: maxWagesCents })
      ),
      withheldPctBps: fc.integer({ min: 0, max: 2_500 }),
      fractionalCents: fc.constantFrom(0, 40, 49, 50, 51, 99),
    })
    .map((raw) => {
      const wages = cents(Math.max(0, raw.wagesCents + raw.fractionalCents));
      const ssWages = cents(Math.min(wages, 18_450_000));
      const fedWithheld = multiplyCentsByRateBps(wages, rateBps(raw.withheldPctBps));
      return {
        w2_ref: w2Ref(`w2_${index + 1}`),
        employer_ref: employerRef(`emp_${raw.empSuffix}`),
        owner: raw.owner,
        box1WagesCents: wages,
        box2FedTaxWithheldCents: fedWithheld,
        box3SsWagesCents: ssWages,
        box4SsTaxWithheldCents: multiplyCentsByRateBps(ssWages, rateBps(620)),
        box5MedicareWagesCents: wages,
        box6MedicareTaxWithheldCents: multiplyCentsByRateBps(wages, rateBps(145)),
      };
    });
}

function buildInterestArb(index: number) {
  return fc
    .record({
      box1: fc.oneof(
        fc.constantFrom(0, 50_049, 50_050, 50_051, 150_000, 150_051),
        fc.integer({ min: 0, max: 1_000_000 })
      ),
      box4Bps: fc.constantFrom(0, 0, 0, 1_000),
      box8: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 200_000 })),
    })
    .map((raw) => ({
      payer_ref: payerRef(`pint_${index + 1}`),
      box1InterestIncomeCents: cents(raw.box1),
      box4FedTaxWithheldCents: multiplyCentsByRateBps(cents(raw.box1), rateBps(raw.box4Bps)),
      box8TaxExemptInterestCents: cents(raw.box8),
    }));
}

function buildDividendArb(index: number) {
  return fc
    .record({
      ord: fc.oneof(
        fc.constantFrom(0, 20_049, 20_050, 150_000, 150_100, 5_000_000, 55_000_000),
        fc.integer({ min: 0, max: 5_000_000 })
      ),
      qualShareBps: fc.integer({ min: 0, max: 10_000 }),
      capGainDist: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 2_000_000 })),
      box4Bps: fc.constantFrom(0, 0, 0, 1_500),
    })
    .map((raw) => {
      const ordCents = cents(raw.ord);
      const qualCents = cents(
        Math.min(ordCents, multiplyCentsByRateBps(ordCents, rateBps(raw.qualShareBps)))
      );
      return {
        payer_ref: payerRef(`pdiv_${index + 1}`),
        box1aOrdinaryDividendsCents: ordCents,
        box1bQualifiedDividendsCents: qualCents,
        box2aTotalCapitalGainDistributionsCents: cents(raw.capGainDist),
        box4FedTaxWithheldCents: multiplyCentsByRateBps(ordCents, rateBps(raw.box4Bps)),
      };
    });
}

/**
 * Generates 100% schema-valid zero-PII Tier 0 `TaxIRReturnInput` payloads
 * covering all filing statuses, HALF_UP rounding edges, QDCGTW, Draft Line 12f,
 * multi-employer Excess SS, and optional RFC 6901 sidecar provenance.
 */
export function arbitraryTier0ReturnInput(
  options: Tier0ArbitraryOptions = {}
): fc.Arbitrary<TaxIRReturnInput> {
  const taxYears = options.taxYears ?? ([2025, 2026] as const);
  const filingStatuses = options.filingStatuses ?? FILING_STATUSES;
  const maxW2Count = options.maxW2Count ?? 3;
  const includeBoundaryProbes = options.includeBoundaryProbes ?? true;
  const includeProvenance = options.includeProvenance ?? true;

  const baseArb = fc
    .record({
      taxYear: fc.constantFrom(...taxYears),
      filingStatus: fc.constantFrom(...filingStatuses),
      taxpayerAgeBand: fc.constantFrom(...AGE_BANDS),
      spouseAgeBand: fc.constantFrom(...AGE_BANDS),
      isBlind: fc.boolean(),
      spouseIsBlind: fc.boolean(),
      canBeClaimedAsDependent: fc.boolean(),
      spouseItemizes: fc.boolean(),
      w2Count: fc.integer({ min: 0, max: maxW2Count }),
      intCount: fc.integer({ min: 0, max: 2 }),
      divCount: fc.integer({ min: 0, max: 2 }),
      charityCents: fc.oneof(
        fc.constantFrom(0, 50_000, 100_000, 150_000, 200_000, 250_000),
        fc.integer({ min: 0, max: 300_000 })
      ),
      charityAttested: fc.boolean(),
      estimatedTaxPaymentsCents: fc.oneof(
        fc.constantFrom(0, 10_050),
        fc.integer({ min: 0, max: 2_000_000 })
      ),
      appliedPriorYearOverpaymentCents: fc.oneof(
        fc.constant(0),
        fc.integer({ min: 0, max: 500_000 })
      ),
      extensionPaymentCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 500_000 })),
      otherFederalWithholdingCents: fc.oneof(
        fc.constant(0),
        fc.integer({ min: 0, max: 100_000 })
      ),
      attachProvenance: includeProvenance ? fc.boolean() : fc.constant(false),
    })
    .chain((cfg) => {
      const isJoint = cfg.filingStatus === 'MFJ';
      const w2Arbs = Array.from({ length: cfg.w2Count }, (_, i) =>
        buildConsistentW2Arb(i, isJoint, 25_000_000)
      );
      const intArbs = Array.from({ length: cfg.intCount }, (_, i) => buildInterestArb(i));
      const divArbs = Array.from({ length: cfg.divCount }, (_, i) => buildDividendArb(i));

      return fc
        .tuple(
          w2Arbs.length > 0 ? fc.tuple(...w2Arbs) : fc.constant([]),
          intArbs.length > 0 ? fc.tuple(...intArbs) : fc.constant([]),
          divArbs.length > 0 ? fc.tuple(...divArbs) : fc.constant([])
        )
        .map(([w2, interest1099, dividends1099]) => {
          const provenance: TaxIRReturnInput['provenance'] = cfg.attachProvenance
            ? {
                '/header/filingStatus': {
                  source_doc_id: 'doc_intake_1',
                  box_ref: 'Header',
                  confidence: 1,
                  verification_status: 'user_confirmed',
                },
                ...(w2.length > 0
                  ? {
                      '/income/w2/0/box1WagesCents': {
                        source_doc_id: 'doc_w2_1',
                        box_ref: 'W-2 Box 1',
                        confidence: 0.99,
                        verification_status: 'extracted' as const,
                      },
                    }
                  : {}),
              }
            : undefined;

          return TaxIRReturnInputSchema.parse({
            schemaVersion: SCHEMA_VERSION,
            taxYear: cfg.taxYear,
            header: {
              filingStatus: cfg.filingStatus,
              taxpayerAgeBand: cfg.taxpayerAgeBand,
              ...(isJoint ? { spouseAgeBand: cfg.spouseAgeBand } : {}),
              isBlind: cfg.isBlind,
              spouseIsBlind: isJoint ? cfg.spouseIsBlind : false,
              canBeClaimedAsDependent: cfg.canBeClaimedAsDependent,
              spouseItemizes: cfg.filingStatus === 'MFS' ? cfg.spouseItemizes : false,
            },
            income: {
              w2,
              interest1099,
              dividends1099,
            },
            deductions: {
              method: 'STANDARD',
              nonItemizerCashCharitableContributionsCents: cents(cfg.charityCents),
              qualifyingPublicCharityCashOnlyAttested: cfg.charityAttested,
            },
            payments: {
              estimatedTaxPaymentsCents: cents(cfg.estimatedTaxPaymentsCents),
              appliedPriorYearOverpaymentCents: cents(cfg.appliedPriorYearOverpaymentCents),
              extensionPaymentCents: cents(cfg.extensionPaymentCents),
              otherFederalWithholdingCents: cents(cfg.otherFederalWithholdingCents),
            },
            ...(provenance !== undefined ? { provenance } : {}),
          });
        });
    });

  if (!includeBoundaryProbes) {
    return baseArb;
  }

  return fc.oneof(
    { weight: 4, arbitrary: baseArb },
    { weight: 1, arbitrary: arbitraryBoundaryProbeReturnInput(taxYears[0] ?? 2026) }
  );
}

/**
 * Generates targeted statutory boundary probes (`threshold - $1`, `threshold`, `threshold + $1`)
 * around the `$99,975 / $99,999 / $100,000` Tax Table cliff, QDCGTW 0%/15%/20% brackets,
 * OASDI `$184,500` / `$176,100` caps, and Schedule B `$1,500` threshold.
 */
export function arbitraryBoundaryProbeReturnInput(
  taxYear: TaxYear = 2026
): fc.Arbitrary<TaxIRReturnInput> {
  const ruleset = getRuleset(taxYear);
  const oasdiBaseDollars = ruleset.payroll.oasdiWageBaseDollars.value;

  return fc
    .record({
      filingStatus: fc.constantFrom(...FILING_STATUSES),
      probeKind: fc.constantFrom(
        'TAX_TABLE_CLIFF',
        'QDCGTW_0_PCT',
        'QDCGTW_15_PCT',
        'OASDI_TWO_EMP',
        'OASDI_ONE_EMP',
        'SCH_B_1500'
      ),
      delta: fc.constantFrom(-1, 0, 1),
    })
    .map(({ filingStatus, probeKind, delta }) => {
      const stdBase = ruleset.standardDeduction.baseByStatus[filingStatus].value;
      const qdcgtw = ruleset.qdcgtw[filingStatus];

      if (probeKind === 'TAX_TABLE_CLIFF') {
        const targetTi = 100_000 + delta;
        const wagesCents = (targetTi + stdBase) * 100;
        return TaxIRReturnInputSchema.parse({
          schemaVersion: SCHEMA_VERSION,
          taxYear,
          header: {
            filingStatus,
            taxpayerAgeBand: '24_to_54',
            ...(filingStatus === 'MFJ' ? { spouseAgeBand: '24_to_54' as const } : {}),
          },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(wagesCents),
                box2FedTaxWithheldCents: cents(Math.floor(wagesCents * 0.15)),
                box3SsWagesCents: cents(Math.min(wagesCents, oasdiBaseDollars * 100)),
                box4SsTaxWithheldCents: multiplyCentsByRateBps(
                  cents(Math.min(wagesCents, oasdiBaseDollars * 100)),
                  rateBps(620)
                ),
                box5MedicareWagesCents: cents(wagesCents),
                box6MedicareTaxWithheldCents: multiplyCentsByRateBps(
                  cents(wagesCents),
                  rateBps(145)
                ),
              },
            ],
          },
        });
      }

      if (probeKind === 'QDCGTW_0_PCT' || probeKind === 'QDCGTW_15_PCT') {
        const ceiling =
          probeKind === 'QDCGTW_0_PCT'
            ? qdcgtw.zeroRateCeilingDollars
            : qdcgtw.fifteenRateCeilingDollars;
        const wagesDollars = stdBase + 20_000;
        const divDollars = Math.max(1_000, ceiling + delta - 20_000);
        return TaxIRReturnInputSchema.parse({
          schemaVersion: SCHEMA_VERSION,
          taxYear,
          header: {
            filingStatus,
            taxpayerAgeBand: '24_to_54',
            ...(filingStatus === 'MFJ' ? { spouseAgeBand: '24_to_54' as const } : {}),
          },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(wagesDollars * 100),
                box2FedTaxWithheldCents: cents(wagesDollars * 10),
                box3SsWagesCents: cents(wagesDollars * 100),
                box4SsTaxWithheldCents: multiplyCentsByRateBps(
                  cents(wagesDollars * 100),
                  rateBps(620)
                ),
                box5MedicareWagesCents: cents(wagesDollars * 100),
                box6MedicareTaxWithheldCents: multiplyCentsByRateBps(
                  cents(wagesDollars * 100),
                  rateBps(145)
                ),
              },
            ],
            dividends1099: [
              {
                payer_ref: payerRef('pdiv_1'),
                box1aOrdinaryDividendsCents: cents(divDollars * 100),
                box1bQualifiedDividendsCents: cents(divDollars * 100),
              },
            ],
          },
        });
      }

      if (probeKind === 'OASDI_TWO_EMP' || probeKind === 'OASDI_ONE_EMP') {
        const w1Dollars = 100_000;
        const w2Dollars = oasdiBaseDollars - w1Dollars + delta * 1_000;
        const emp2 = probeKind === 'OASDI_TWO_EMP' ? 'emp_2' : 'emp_1';
        return TaxIRReturnInputSchema.parse({
          schemaVersion: SCHEMA_VERSION,
          taxYear,
          header: {
            filingStatus,
            taxpayerAgeBand: '24_to_54',
            ...(filingStatus === 'MFJ' ? { spouseAgeBand: '24_to_54' as const } : {}),
          },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(w1Dollars * 100),
                box2FedTaxWithheldCents: cents(w1Dollars * 15),
                box3SsWagesCents: cents(w1Dollars * 100),
                box4SsTaxWithheldCents: multiplyCentsByRateBps(
                  cents(w1Dollars * 100),
                  rateBps(620)
                ),
                box5MedicareWagesCents: cents(w1Dollars * 100),
                box6MedicareTaxWithheldCents: multiplyCentsByRateBps(
                  cents(w1Dollars * 100),
                  rateBps(145)
                ),
              },
              {
                w2_ref: w2Ref('w2_2'),
                employer_ref: employerRef(emp2),
                box1WagesCents: cents(w2Dollars * 100),
                box2FedTaxWithheldCents: cents(w2Dollars * 15),
                box3SsWagesCents: cents(w2Dollars * 100),
                box4SsTaxWithheldCents: multiplyCentsByRateBps(
                  cents(w2Dollars * 100),
                  rateBps(620)
                ),
                box5MedicareWagesCents: cents(w2Dollars * 100),
                box6MedicareTaxWithheldCents: multiplyCentsByRateBps(
                  cents(w2Dollars * 100),
                  rateBps(145)
                ),
              },
            ],
          },
        });
      }

      // SCH_B_1500 probe
      const intCents = 150_000 + delta * 100;
      return TaxIRReturnInputSchema.parse({
        schemaVersion: SCHEMA_VERSION,
        taxYear,
        header: {
          filingStatus,
          taxpayerAgeBand: '24_to_54',
          ...(filingStatus === 'MFJ' ? { spouseAgeBand: '24_to_54' as const } : {}),
        },
        income: {
          interest1099: [
            {
              payer_ref: payerRef('pint_1'),
              box1InterestIncomeCents: cents(intCents),
            },
          ],
        },
      });
    });
}

function fail(message: string): never {
  throw new Error(`Invariant violation: ${message}`);
}

/**
 * Layer 3 Accounting Conservation assertions (`docs/authority-and-verification.md` §2.1(1)):
 * - Income conservation (`1a`, `2b`, `3b`, `7a` -> `9`)
 * - `totalIncome - adjustments === agi` (`9 - 10 === 11`)
 * - `max(0, agi - totalDeductions) === taxableIncome` (`max(0, 11 - 14) === 15`)
 * - Aggregate-first withholding conservation (`25a + 25b + 25c === 25d`)
 * - Schedule 3 + payments conservation (`31 + 32` & `25d + 26 + 32 === 33`)
 * - Mutual exclusivity of refund & amount owed (`34 === 0 || 37 === 0`)
 */
export function assertAccountingConservation(
  input: TaxIRReturnInput,
  computed: ComputedFederalReturn
): void {
  assertNoForbiddenIdentityKeys(input);
  const f = computed.forms.f1040;
  const s3 = computed.forms.schedule3;

  const expected1a = roundCentsToDollars(sumCents(input.income.w2.map((w) => w.box1WagesCents)));
  const expected2a = roundCentsToDollars(
    addCents(
      sumCents(input.income.interest1099.map((i) => i.box8TaxExemptInterestCents)),
      sumCents(input.income.dividends1099.map((d) => d.box12ExemptInterestDividendsCents)),
      sumCents((input.income.scheduleK1 ?? []).map((k) => k.taxExemptInterestCents))
    )
  );
  const expected2b = roundCentsToDollars(
    addCents(
      sumCents(input.income.interest1099.map((i) => i.box1InterestIncomeCents)),
      sumCents((input.income.scheduleK1 ?? []).map((k) => k.interestIncomeCents))
    )
  );
  const expected3a = roundCentsToDollars(
    addCents(
      sumCents(input.income.dividends1099.map((d) => d.box1bQualifiedDividendsCents)),
      sumCents((input.income.scheduleK1 ?? []).map((k) => k.qualifiedDividendsCents))
    )
  );
  const expected3b = roundCentsToDollars(
    addCents(
      sumCents(input.income.dividends1099.map((d) => d.box1aOrdinaryDividendsCents)),
      sumCents((input.income.scheduleK1 ?? []).map((k) => k.ordinaryDividendsCents))
    )
  );
  const expected7a = roundCentsToDollars(
    sumCents(input.income.dividends1099.map((d) => d.box2aTotalCapitalGainDistributionsCents))
  );

  const expected1z =
    f.line1aWages +
    (f.line1bHouseholdWages ?? 0) +
    (f.line1cTipIncome ?? 0) +
    (f.line1eDependentCareBenefits ?? 0) +
    (f.line1hOtherEarnedIncome ?? 0);
  if (f.line1aWages !== expected1a || f.line1zTotalWages !== expected1z) {
    fail(`line1a=${f.line1aWages} / line1z=${f.line1zTotalWages} mismatch expected ${expected1a} / ${expected1z}`);
  }
  if (f.line2aTaxExemptInterest !== expected2a) {
    fail(`line2a=${f.line2aTaxExemptInterest} mismatch expected ${expected2a}`);
  }
  if (f.line2bTaxableInterest !== expected2b) {
    fail(`line2b=${f.line2bTaxableInterest} mismatch expected ${expected2b}`);
  }
  if (f.line3aQualifiedDividends !== expected3a) {
    fail(`line3a=${f.line3aQualifiedDividends} mismatch expected ${expected3a}`);
  }
  if (f.line3bOrdinaryDividends !== expected3b) {
    fail(`line3b=${f.line3bOrdinaryDividends} mismatch expected ${expected3b}`);
  }
  if (f.line7aCapitalGainDistributions !== expected7a && !(computed.forms.scheduleD?.isAttached)) {
    fail(`line7a=${f.line7aCapitalGainDistributions} mismatch expected ${expected7a}`);
  }

  const expected9 =
    f.line1zTotalWages +
    f.line2bTaxableInterest +
    f.line3bOrdinaryDividends +
    (f.line4bTaxableIraDistributions ?? 0) +
    (f.line5bTaxablePensionsAnnuities ?? 0) +
    (f.line6bTaxableSocialSecurity ?? 0) +
    f.line7aCapitalGainDistributions +
    (f.line8AdditionalIncome ?? 0);
  if (f.line9TotalIncome !== expected9) {
    fail(`line9TotalIncome=${f.line9TotalIncome} !== expected ${expected9}`);
  }

  if (f.line9TotalIncome - f.line10AdjustmentsToIncome !== f.line11AdjustedGrossIncome) {
    fail(
      `AGI conservation failed: ${f.line9TotalIncome} - ${f.line10AdjustmentsToIncome} !== ${f.line11AdjustedGrossIncome}`
    );
  }

  const expected14 =
    f.line12eStandardDeduction +
    f.line12fNonItemizerCharitableDeduction +
    (f.line13aSchedule1APartV ?? 0) +
    (f.line13bQbiDeduction ?? 0);
  if (expected14 !== f.line14TotalDeductions) {
    fail(
      `Total deductions mismatch: ${f.line12eStandardDeduction} + ${f.line12fNonItemizerCharitableDeduction} + ${f.line13aSchedule1APartV ?? 0} + ${f.line13bQbiDeduction ?? 0} !== ${f.line14TotalDeductions}`
    );
  }

  const expectedTi = Math.max(0, f.line11AdjustedGrossIncome - f.line14TotalDeductions);
  if (f.line15TaxableIncome !== expectedTi) {
    fail(`Taxable income mismatch: ${f.line15TaxableIncome} !== ${expectedTi}`);
  }

  if (f.line18TaxPlusSchedule2 !== undefined) {
    const expected18 = f.line16Tax + (f.line17Schedule2PartITax ?? 0);
    if (f.line18TaxPlusSchedule2 !== expected18) {
      fail(`line18=${f.line18TaxPlusSchedule2} !== line16 (${f.line16Tax}) + line17 (${f.line17Schedule2PartITax ?? 0})`);
    }
    const expected22 = Math.max(0, f.line18TaxPlusSchedule2 - (f.line21TotalCredits ?? 0));
    if ((f.line22TaxAfterCredits ?? f.line18TaxPlusSchedule2) !== expected22) {
      fail(`line22=${f.line22TaxAfterCredits} !== max(0, line18 - line21)`);
    }
    const expected24 = expected22 + (f.line23OtherTaxes ?? 0);
    if (f.line24TotalTax !== expected24) {
      fail(`line24=${f.line24TotalTax} !== line22 (${expected22}) + line23 (${f.line23OtherTaxes ?? 0})`);
    }
  }

  const expected25a = roundCentsToDollars(
    sumCents(input.income.w2.map((w) => w.box2FedTaxWithheldCents))
  );
  const expected25b = roundCentsToDollars(
    addCents(
      sumCents(input.income.interest1099.map((i) => i.box4FedTaxWithheldCents)),
      sumCents(input.income.dividends1099.map((d) => d.box4FedTaxWithheldCents)),
      sumCents(input.income.retirement1099R.map((r) => r.box4FedTaxWithheldCents)),
      sumCents(input.income.ssa1099.map((s) => s.box6FedTaxWithheldCents)),
      sumCents(input.income.form1099G.map((g) => g.box4FedTaxWithheldCents)),
      sumCents(input.income.gamblingW2G.map((g) => g.box4FedTaxWithheldCents))
    )
  );
  const expected25c =
    roundCentsToDollars(input.payments.otherFederalWithholdingCents) +
    (computed.forms.form8959?.excessBox6MedicareWithholdingCreditLine24Dollars ?? 0);
  if (f.line25aWithheldW2 !== expected25a) {
    fail(`line25a=${f.line25aWithheldW2} !== expected ${expected25a}`);
  }
  if (f.line25bWithheld1099 !== expected25b) {
    fail(`line25b=${f.line25bWithheld1099} !== expected ${expected25b}`);
  }
  if (f.line25cWithheldOther !== expected25c) {
    fail(`line25c=${f.line25cWithheldOther} !== expected ${expected25c}`);
  }
  if (f.line25aWithheldW2 + f.line25bWithheld1099 + f.line25cWithheldOther !== f.line25dTotalWithheld) {
    fail(`line25d=${f.line25dTotalWithheld} does not equal sum of 25a+25b+25c`);
  }

  const expected26 = roundCentsToDollars(
    addCents(
      input.payments.estimatedTaxPaymentsCents,
      input.payments.appliedPriorYearOverpaymentCents
    )
  );
  if (f.line26EstimatedTaxPayments !== expected26) {
    fail(`line26=${f.line26EstimatedTaxPayments} !== expected ${expected26}`);
  }

  if (
    (s3.line9NetPremiumTaxCreditDollars ?? 0) +
      s3.line10ExtensionPaymentDollars +
      s3.line11ExcessSocialSecurityWithheldDollars !==
    s3.line15TotalOtherPaymentsDollars
  ) {
    fail(`Schedule 3 line15 mismatch`);
  }
  const expected32 =
    f.line31Schedule3Line15Payments +
    (f.line27EarnedIncomeCredit ?? 0) +
    (f.line28AdditionalChildTaxCredit ?? 0) +
    (f.line29AmericanOpportunityCredit ?? 0);
  if (
    f.line31Schedule3Line15Payments !== s3.line15TotalOtherPaymentsDollars ||
    f.line32TotalOtherPayments !== expected32
  ) {
    fail(`line31/line32 mismatch Schedule 3 line15 + line27 EIC + line28 ACTC + line29 AOTC`);
  }

  const expected33 = f.line25dTotalWithheld + f.line26EstimatedTaxPayments + f.line32TotalOtherPayments;
  if (f.line33TotalPayments !== expected33) {
    fail(`line33=${f.line33TotalPayments} !== expected ${expected33}`);
  }

  if (f.line34Overpaid !== 0 && f.line37AmountYouOwe !== 0) {
    fail(`Refund (${f.line34Overpaid}) and AmountYouOwe (${f.line37AmountYouOwe}) cannot both be > 0`);
  }
  const expected34 = Math.max(0, f.line33TotalPayments - f.line24TotalTax);
  const expected37 = Math.max(0, f.line24TotalTax - f.line33TotalPayments);
  if (f.line34Overpaid !== expected34 || f.line35aRefunded !== f.line34Overpaid) {
    fail(`line34/line35a mismatch expected ${expected34}`);
  }
  if (f.line37AmountYouOwe !== expected37) {
    fail(`line37=${f.line37AmountYouOwe} !== expected ${expected37}`);
  }
}

/**
 * Layer 3 Statutory Bounds & Cross-Form Trigger Completeness assertions
 * (`docs/authority-and-verification.md` §2.1(2),(4)).
 */
export function assertStatutoryBounds(
  input: TaxIRReturnInput,
  computed: ComputedFederalReturn
): void {
  const ruleset = getRuleset(input.taxYear);
  const f = computed.forms.f1040;
  const sb = computed.forms.scheduleB;
  const s3 = computed.forms.schedule3;
  const status = input.header.filingStatus;

  if (f.line15TaxableIncome < 0 || f.line16Tax < 0 || f.line24TotalTax < 0) {
    fail('Negative taxable income or tax');
  }
  if ((f.taxComputationMethod !== 'FEITW' || f.line15TaxableIncome >= 50) && f.line16Tax > f.line15TaxableIncome) {
    fail(`Tax (${f.line16Tax}) exceeds taxable income (${f.line15TaxableIncome})`);
  }

  if (f.line12eDeductionMethod !== 'ITEMIZED') {
    const maxStdDed =
      ruleset.standardDeduction.baseByStatus[status].value +
      4 * ruleset.standardDeduction.additionalAgedOrBlindByStatus[status].value;
    if (f.line12eStandardDeduction < 0 || f.line12eStandardDeduction > maxStdDed) {
      fail(`line12e=${f.line12eStandardDeduction} out of bounds [0, ${maxStdDed}]`);
    }
    if (status === 'MFS' && input.header.spouseItemizes && f.line12eStandardDeduction !== 0) {
      fail(`MFS with spouseItemizes=true must have $0 standard deduction`);
    }
  }

  const cap12f = ruleset.nonItemizerCharitableCap.byFilingStatus[status].value;
  if (!ruleset.nonItemizerCharitableCap.enabled.value || !input.deductions.qualifyingPublicCharityCashOnlyAttested) {
    if (f.line12fNonItemizerCharitableDeduction !== 0) {
      fail(`line12f must be $0 when disabled or unattested`);
    }
  } else if (f.line12fNonItemizerCharitableDeduction < 0 || f.line12fNonItemizerCharitableDeduction > cap12f) {
    fail(`line12f=${f.line12fNonItemizerCharitableDeduction} out of bounds [0, ${cap12f}]`);
  }

  // Schedule B trigger completeness
  const schBThreshold = ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value;
  const expectedSchBAttached =
    f.line2bTaxableInterest > schBThreshold ||
    f.line3bOrdinaryDividends > schBThreshold ||
    Boolean(input.scheduleB?.hasForeignAccounts) ||
    Boolean(input.scheduleB?.fbarFilingRequiredInd) ||
    (input.scheduleB?.foreignAccountCountryCds.length ?? 0) > 0 ||
    (input.scheduleB?.maxAggregateForeignAccountValueCents ?? 0) > 0 ||
    Boolean(input.scheduleB?.hasForeignTrust) ||
    Boolean(computed.forms.form8938?.isAttached) ||
    Boolean(computed.forms.form8938?.requiresFbarWarning);
  if (sb.isAttached !== expectedSchBAttached) {
    fail(`Schedule B isAttached=${sb.isAttached} expected ${expectedSchBAttached}`);
  }
  if (sb.isAttached !== computed.attachedForms.includes('SCH_B')) {
    fail(`attachedForms SCH_B disagrees with scheduleB.isAttached`);
  }

  // Schedule 3 & Excess SS bounds
  const expectedSch3Attached =
    s3.line15TotalOtherPaymentsDollars > 0 ||
    (s3.line8TotalNonrefundableCreditsDollars ?? 0) > 0;
  if (s3.isAttached !== expectedSch3Attached) {
    fail(`Schedule 3 isAttached=${s3.isAttached} expected ${expectedSch3Attached}`);
  }
  if (s3.isAttached !== computed.attachedForms.includes('SCH_3')) {
    fail(`attachedForms SCH_3 disagrees with schedule3.isAttached`);
  }

  const distinctTaxpayerEmps = new Set(
    input.income.w2.filter((w) => w.owner === 'TAXPAYER').map((w) => w.employer_ref)
  );
  const distinctSpouseEmps = new Set(
    input.income.w2.filter((w) => w.owner === 'SPOUSE').map((w) => w.employer_ref)
  );
  if (distinctTaxpayerEmps.size < 2 && distinctSpouseEmps.size < 2) {
    if (s3.line11ExcessSocialSecurityWithheldDollars !== 0) {
      fail(`Single-employer excess SS must NOT be claimed on Schedule 3 Line 11`);
    }
  }

  // Method selection bounds
  const schD = computed.forms.scheduleD;
  const qdcgtwCapGain = schD?.isAttached
    ? Math.min(
        Math.max(0, schD.netLongTermGainOrLossDollars),
        Math.max(0, schD.combinedNetGainOrLossDollars)
      )
    : Math.max(0, f.line7aCapitalGainDistributions);
  if (
    f.line15TaxableIncome > 0 &&
    computed.forms.form2555?.isAttached === true &&
    computed.forms.form2555.totalNetExcludedForMagiAndFeitwDollars > 0
  ) {
    if (f.taxComputationMethod !== 'FEITW') {
      fail(`taxComputationMethod=${f.taxComputationMethod} expected FEITW`);
    }
  } else if (
    f.line15TaxableIncome > 0 &&
    (schD?.requiresScheduleDTaxWorksheet === true ||
      (computed.forms.form4952?.isAttached === true &&
        computed.forms.form4952.line4gElectedQualifiedDividendsAndLtcgDollars > 0))
  ) {
    if (f.taxComputationMethod !== 'SCHEDULE_D_TAX_WORKSHEET') {
      fail(`taxComputationMethod=${f.taxComputationMethod} expected SCHEDULE_D_TAX_WORKSHEET`);
    }
  } else if (f.line3aQualifiedDividends === 0 && qdcgtwCapGain === 0) {
    const expectedMethod =
      f.line15TaxableIncome >= ruleset.scopeGates.taxTableCeilingDollars.value
        ? 'TAX_COMPUTATION_WORKSHEET'
        : 'TAX_TABLE';
    if (f.taxComputationMethod !== expectedMethod) {
      fail(`taxComputationMethod=${f.taxComputationMethod} expected ${expectedMethod}`);
    }
  } else if (f.line15TaxableIncome > 0 && f.taxComputationMethod !== 'QDCGTW') {
    fail(`taxComputationMethod=${f.taxComputationMethod} expected QDCGTW`);
  }
}

/**
 * Layer 3 Piecewise Monotonicity assertion (`docs/authority-and-verification.md` §2.1(3)):
 * Adding `+$1` (or `+deltaDollars`) ordinary W-2 wages never decreases gross tax (`line16Tax`)
 * and never causes an undocumented `>100%` marginal tax spike outside the `$50` Tax Table row step.
 */
export function assertPiecewiseMonotonicity(
  input: TaxIRReturnInput,
  calculateReturn: CalculateReturnFn,
  deltaDollars = 1
): void {
  if (deltaDollars <= 0 || !Number.isInteger(deltaDollars)) {
    throw new RangeError('deltaDollars must be a positive integer');
  }

  const base = calculateReturn(input);
  const deltaCents = cents(deltaDollars * 100);
  const bumpedW2 =
    input.income.w2.length > 0
      ? [
          {
            ...input.income.w2[0]!,
            box1WagesCents: cents(input.income.w2[0]!.box1WagesCents + deltaCents),
          },
          ...input.income.w2.slice(1),
        ]
      : [
          {
            w2_ref: w2Ref('w2_probe_1'),
            employer_ref: employerRef('emp_probe_1'),
            owner: 'TAXPAYER' as const,
            box1WagesCents: deltaCents,
            box2FedTaxWithheldCents: cents(0),
            box3SsWagesCents: cents(0),
            box4SsTaxWithheldCents: cents(0),
            box5MedicareWagesCents: cents(0),
            box6MedicareTaxWithheldCents: cents(0),
            box7SsTipsCents: cents(0),
            box8AllocatedTipsCents: cents(0),
            box10DependentCareBenefitsCents: cents(0),
            box11NonqualifiedPlansCents: cents(0),
            statutoryEmployeeInd: false,
            retirementPlanInd: false,
            thirdPartySickPayInd: false,
            box12: [],
            box14: [],
            stateTaxes: [],
          },
        ];

  const bumpedInput: TaxIRReturnInput = TaxIRReturnInputSchema.parse({
    ...input,
    provenance: undefined,
    income: {
      ...input.income,
      w2: bumpedW2,
    },
  });

  const bumped = calculateReturn(bumpedInput);
  const taxDiff = bumped.forms.f1040.line16Tax - base.forms.f1040.line16Tax;
  if (taxDiff < 0) {
    fail(
      `Monotonicity violated: adding $${deltaDollars} wages lowered line16Tax from $${base.forms.f1040.line16Tax} to $${bumped.forms.f1040.line16Tax}`
    );
  }

  const ceiling = getRuleset(input.taxYear).scopeGates.taxTableCeilingDollars.value;
  const inTaxTable =
    base.forms.f1040.line15TaxableIncome < ceiling ||
    bumped.forms.f1040.line15TaxableIncome < ceiling;
  const maxAllowedIncrease = inTaxTable
    ? Math.ceil((deltaDollars + 50) * 0.37) + 2
    : Math.ceil(deltaDollars * 0.37) + 1;

  if (taxDiff > maxAllowedIncrease) {
    fail(
      `Excessive marginal tax spike: +$${deltaDollars} wages increased line16Tax by $${taxDiff} (max allowed $${maxAllowedIncrease})`
    );
  }
}

/**
 * Layer 3 Order-Invariance & Determinism assertion (`docs/authority-and-verification.md` §2.1(5)):
 * - Repeated runs yield identical `forms` and `draft_hash`.
 * - Reversing/shuffling unordered arrays (`w2`, `interest1099`, `dividends1099`) yields
 *   bit-identical `forms` and identical `input_hash`, `output_hash`, and `draft_hash`.
 * - Updating sidecar `provenance.verification_status` preserves `input_hash` and `draft_hash`.
 */
export function assertOrderInvarianceAndDeterminism(
  input: TaxIRReturnInput,
  calculateReturn: CalculateReturnFn
): void {
  const { provenance: _p, ...withoutProvenance } = input;
  const cleanInput = TaxIRReturnInputSchema.parse(withoutProvenance);

  const run1 = calculateReturn(cleanInput);
  const run2 = calculateReturn(cleanInput);

  if (canonicalizeTaxIR(run1.forms) !== canonicalizeTaxIR(run2.forms)) {
    fail('Determinism violated: repeated calculateReturn calls emitted different forms');
  }
  if (run1.hashes.draft_hash !== run2.hashes.draft_hash) {
    fail('Determinism violated: repeated calculateReturn calls emitted different draft_hash');
  }

  const reversedInput = TaxIRReturnInputSchema.parse({
    ...cleanInput,
    income: {
      w2: [...cleanInput.income.w2].reverse(),
      interest1099: [...cleanInput.income.interest1099].reverse(),
      dividends1099: [...cleanInput.income.dividends1099].reverse(),
    },
  });
  const runReversed = calculateReturn(reversedInput);

  if (canonicalizeTaxIR(run1.forms) !== canonicalizeTaxIR(runReversed.forms)) {
    fail('Order invariance violated: reversing slip arrays altered computed forms');
  }
  if (
    run1.hashes.input_hash !== runReversed.hashes.input_hash ||
    run1.hashes.output_hash !== runReversed.hashes.output_hash ||
    run1.hashes.draft_hash !== runReversed.hashes.draft_hash
  ) {
    fail('Order invariance violated: reversing slip arrays altered canonical hashes');
  }

  const withProvenance = TaxIRReturnInputSchema.parse({
    ...cleanInput,
    provenance: {
      '/header/filingStatus': {
        source_doc_id: 'doc_provenance_test',
        box_ref: 'Header',
        confidence: 1,
        verification_status: 'reviewer_verified',
      },
    },
  });
  const runProvenance = calculateReturn(withProvenance);
  if (
    run1.hashes.input_hash !== runProvenance.hashes.input_hash ||
    run1.hashes.draft_hash !== runProvenance.hashes.draft_hash
  ) {
    fail('Provenance decoupling violated: sidecar provenance mutated input_hash or draft_hash');
  }
}

export function expectedPreferentialDollars(input: TaxIRReturnInput): number {
  const qual = roundCentsToDollars(
    sumCents(input.income.dividends1099.map((d) => d.box1bQualifiedDividendsCents))
  );
  const cap = roundCentsToDollars(
    sumCents(input.income.dividends1099.map((d) => d.box2aTotalCapitalGainDistributionsCents))
  );
  return wholeDollars(qual + Math.max(0, cap));
}
