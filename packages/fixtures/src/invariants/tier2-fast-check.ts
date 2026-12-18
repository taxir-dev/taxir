import * as fc from 'fast-check';
import {
  AGE_BANDS,
  assertNoForbiddenIdentityKeys,
  cents,
  employerRef,
  FILING_STATUSES,
  getRuleset,
  lotRef,
  multiplyCentsByRateBps,
  payerRef,
  rateBps,
  rentalRef,
  roundCentsToDollars,
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  w2Ref,
  ZERO_CENTS,
  type Cents,
  type ComputedForm1040Tier0,
  type ComputedForm4868Tier2,
  type ComputedForm6251Tier2,
  type ComputedForm8582Tier2,
  type ComputedForm8959Tier2,
  type ComputedForm8960Tier2,
  type ComputedSchedule1Tier1,
  type ComputedSchedule2Tier1,
  type ComputedSchedule3Tier0,
  type ComputedScheduleATier1,
  type ComputedScheduleETier2,
  type FilingStatus,
  type TaxIRReturnInput,
  type TaxYear,
} from '@taxir/core';

/**
 * Structural Tier 2 evaluation result interface satisfied by both
 * `evaluateTier2ReferenceReturn` and live `@taxir/calc` `calculateReturn`.
 */
export interface Tier2EvaluationResult {
  readonly taxYear: TaxYear;
  readonly filingStatus: FilingStatus;
  readonly forms: {
    readonly f1040: ComputedForm1040Tier0;
    readonly schedule1?: ComputedSchedule1Tier1;
    readonly schedule2?: ComputedSchedule2Tier1;
    readonly schedule3: ComputedSchedule3Tier0;
    readonly scheduleA?: ComputedScheduleATier1;
    readonly scheduleE?: ComputedScheduleETier2;
    readonly form8582?: ComputedForm8582Tier2;
    readonly form8959?: ComputedForm8959Tier2;
    readonly form8960?: ComputedForm8960Tier2;
    readonly form6251?: ComputedForm6251Tier2;
    readonly form4868?: ComputedForm4868Tier2;
  };
}

/** Injectable Tier 2 calculation function signature for property-based verification. */
export type Tier2EvaluateFn = (input: TaxIRReturnInput) => Tier2EvaluationResult;

/** Configuration options for `arbitraryTier2ReturnInput`. */
export interface Tier2ArbitraryOptions {
  readonly taxYears?: readonly TaxYear[];
  readonly filingStatuses?: readonly FilingStatus[];
  readonly maxRentals?: number;
  readonly includeBoundaryProbes?: boolean;
}

function sumCents(values: readonly Cents[]): Cents {
  let total = 0n;
  for (const v of values) {
    total += BigInt(v);
  }
  return cents(Number(total));
}

function fail(message: string): never {
  throw new Error(`Tier 2 invariant violation: ${message}`);
}

function buildTier2W2Arb(index: number, allowSpouse: boolean) {
  return fc
    .record({
      empSuffix: fc.integer({ min: 1, max: 2 }),
      owner: allowSpouse
        ? fc.constantFrom('TAXPAYER' as const, 'SPOUSE' as const)
        : fc.constant('TAXPAYER' as const),
      wagesCents: fc.oneof(
        fc.constantFrom(
          0,
          5_000_000,
          9_500_000,
          12_400_000,
          20_000_000,
          20_600_000,
          24_400_000,
          26_000_000,
          45_000_000
        ),
        fc.integer({ min: 0, max: 55_000_000 })
      ),
      fedRateBps: fc.integer({ min: 500, max: 2_800 }),
      employerWithholdsAddlMed: fc.boolean(),
    })
    .map((raw) => {
      const wages = cents(raw.wagesCents);
      const ssWages = cents(Math.min(wages, 18_450_000));
      const regMed = multiplyCentsByRateBps(wages, rateBps(145));
      const addlMedOver200k =
        raw.employerWithholdsAddlMed && wages > 20_000_000
          ? multiplyCentsByRateBps(cents(wages - 20_000_000), rateBps(90))
          : ZERO_CENTS;
      return {
        w2_ref: w2Ref(`w2_t2_${index + 1}`),
        employer_ref: employerRef(`emp_t2_${raw.empSuffix}`),
        owner: raw.owner,
        box1WagesCents: wages,
        box2FedTaxWithheldCents: multiplyCentsByRateBps(wages, rateBps(raw.fedRateBps)),
        box3SsWagesCents: ssWages,
        box4SsTaxWithheldCents: multiplyCentsByRateBps(ssWages, rateBps(620)),
        box5MedicareWagesCents: wages,
        box6MedicareTaxWithheldCents: cents(regMed + addlMedOver200k),
      };
    });
}

function buildTier2RentalArb(index: number) {
  return fc
    .record({
      propertyType: fc.constantFrom(
        'SINGLE_FAMILY' as const,
        'MULTI_FAMILY' as const,
        'VACATION_SHORT_TERM' as const,
        'COMMERCIAL' as const,
        'ROYALTIES' as const
      ),
      fairRentalDays: fc.oneof(fc.constantFrom(0, 10, 14, 15, 120, 200, 365), fc.integer({ min: 0, max: 365 })),
      personalUseDays: fc.oneof(fc.constantFrom(0, 10, 14, 15, 30, 60), fc.integer({ min: 0, max: 90 })),
      activeParticipationInd: fc.boolean(),
      realEstateProfessionalInd: fc.boolean(),
      rentsCents: fc.integer({ min: 0, max: 6_000_000 }),
      mortgageInterestCents: fc.integer({ min: 0, max: 4_000_000 }),
      taxesCents: fc.integer({ min: 0, max: 1_500_000 }),
      repairsCents: fc.integer({ min: 0, max: 1_200_000 }),
      depreciationCents: fc.integer({ min: 0, max: 2_500_000 }),
      priorUnallowedCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 2_000_000 })),
    })
    .map((r) => ({
      rental_ref: rentalRef(`rent_${index + 1}`),
      owner: 'TAXPAYER' as const,
      propertyType: r.propertyType,
      fairRentalDays: r.propertyType === 'ROYALTIES' ? 365 : r.fairRentalDays,
      personalUseDays: r.propertyType === 'ROYALTIES' ? 0 : r.personalUseDays,
      activeParticipationInd: r.activeParticipationInd,
      realEstateProfessionalInd: r.propertyType === 'ROYALTIES' ? false : r.realEstateProfessionalInd,
      rentsReceivedCents: cents(r.rentsCents),
      mortgageInterestPaidBanksCents: cents(r.mortgageInterestCents),
      taxesCents: cents(r.taxesCents),
      repairsCents: cents(r.repairsCents),
      priorYearContinuingDepreciationCents: cents(r.depreciationCents),
      priorYearUnallowedLossCents: cents(r.priorUnallowedCents),
    }));
}

/**
 * Generates 100% schema-valid zero-PII Tier 2 `TaxIRReturnInput` payloads spanning
 * Schedule E rentals (0–5 properties, vacation homes, RE Pro), Form 8582 PAL,
 * Form 8959 Additional Medicare, Form 8960 NIIT, Form 6251 Core AMT, and Form 4868.
 */
export function arbitraryTier2ReturnInput(
  options: Tier2ArbitraryOptions = {}
): fc.Arbitrary<TaxIRReturnInput> {
  const taxYears = options.taxYears ?? ([2025, 2026] as const);
  const filingStatuses = options.filingStatuses ?? FILING_STATUSES;
  const maxRentals = options.maxRentals ?? 5;
  const includeBoundaryProbes = options.includeBoundaryProbes ?? true;

  const baseArb = fc
    .record({
      taxYear: fc.constantFrom(...taxYears),
      filingStatus: fc.constantFrom(...filingStatuses),
      taxpayerAgeBand: fc.constantFrom(...AGE_BANDS),
      spouseAgeBand: fc.constantFrom(...AGE_BANDS),
      w2Count: fc.integer({ min: 0, max: 2 }),
      rentalCount: fc.integer({ min: 0, max: maxRentals }),
      interestCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 3_000_000 })),
      pabInterestCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 3_000_000 })),
      divOrdCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 5_000_000 })),
      divQualRatioBps: fc.integer({ min: 0, max: 10_000 }),
      ltcgGainCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 35_000_000 })),
      hasLtcgLot: fc.boolean(),
      mfsLivedApartAllYearInd: fc.boolean(),
      returnPriorPalCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 1_500_000 })),
      useItemized: fc.boolean(),
      saltPaidCents: fc.integer({ min: 0, max: 6_000_000 }),
      mortIntItemizedCents: fc.integer({ min: 0, max: 3_500_000 }),
      otherAmtAdjCents: fc.oneof(fc.constant(0), fc.integer({ min: -500_000, max: 60_000_000 })),
      priorTaxRefundCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 500_000 })),
      niitInvExpCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 500_000 })),
      niit2555AddBackCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 10_000_000 })),
      requestExtension: fc.boolean(),
      outOfCountry: fc.boolean(),
      estTaxOverrideCents: fc.option(fc.integer({ min: 0, max: 30_000_000 }), { nil: undefined }),
      extPaymentCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 2_000_000 })),
    })
    .chain((cfg) => {
      const isMfj = cfg.filingStatus === 'MFJ';
      const w2Arbs = Array.from({ length: cfg.w2Count }, (_, i) => buildTier2W2Arb(i, isMfj));
      const rentalArbs = Array.from({ length: cfg.rentalCount }, (_, i) => buildTier2RentalArb(i));
      return fc
        .tuple(
          w2Arbs.length > 0 ? fc.tuple(...w2Arbs) : fc.constant([]),
          rentalArbs.length > 0 ? fc.tuple(...rentalArbs) : fc.constant([])
        )
        .map(([w2, scheduleERentals]) => {
          const qualCents = multiplyCentsByRateBps(
            cents(cfg.divOrdCents),
            rateBps(cfg.divQualRatioBps)
          );
          const dateSold = cfg.taxYear === 2025 ? '2025-08-15' : '2026-08-15';
          const extPay = cfg.requestExtension ? cents(cfg.extPaymentCents) : ZERO_CENTS;

          return TaxIRReturnInputSchema.parse({
            schemaVersion: SCHEMA_VERSION,
            taxYear: cfg.taxYear,
            header: {
              filingStatus: cfg.filingStatus,
              taxpayerAgeBand: cfg.taxpayerAgeBand,
              ...(isMfj ? { spouseAgeBand: cfg.spouseAgeBand } : {}),
            },
            income: {
              w2,
              interest1099:
                cfg.interestCents > 0 || cfg.pabInterestCents > 0
                  ? [
                      {
                        payer_ref: payerRef('int_t2_1'),
                        box1InterestIncomeCents: cents(cfg.interestCents),
                        box8TaxExemptInterestCents: cents(cfg.pabInterestCents),
                        box9SpecifiedPrivateActivityBondInterestCents: cents(cfg.pabInterestCents),
                      },
                    ]
                  : [],
              dividends1099:
                cfg.divOrdCents > 0
                  ? [
                      {
                        payer_ref: payerRef('div_t2_1'),
                        box1aOrdinaryDividendsCents: cents(cfg.divOrdCents),
                        box1bQualifiedDividendsCents: cents(Math.min(cfg.divOrdCents, qualCents)),
                      },
                    ]
                  : [],
              scheduleERentals,
              ...(cfg.hasLtcgLot && cfg.ltcgGainCents > 0
                ? {
                    capitalAssets: {
                      lots: [
                        {
                          lot_ref: lotRef('lot_t2_1'),
                          payer_ref: payerRef('brok_t2_1'),
                          boxCategory: 'D' as const,
                          term: 'LONG_TERM' as const,
                          assetClass: 'equity' as const,
                          dateAcquired: '2020-01-10',
                          dateSold,
                          proceedsCents: cents(cfg.ltcgGainCents + 1_000_000),
                          costBasisCents: cents(1_000_000),
                        },
                      ],
                    },
                  }
                : {}),
            },
            passiveActivity: {
              mfsLivedApartAllYearInd: cfg.mfsLivedApartAllYearInd,
              priorYearUnallowedPassiveLossCents: cents(cfg.returnPriorPalCents),
            },
            deductions: cfg.useItemized
              ? {
                  method: 'ITEMIZED' as const,
                  itemized: {
                    stateAndLocalIncomeOrSalesTaxCents: cents(cfg.saltPaidCents),
                    mortgageInterestLine8aCents: cents(cfg.mortIntItemizedCents),
                  },
                }
              : {
                  method: 'STANDARD' as const,
                },
            amt: {
              otherAmtAdjustmentsCents: cents(cfg.otherAmtAdjCents),
              priorYearTaxRefundIncludedInIncomeCents: cents(cfg.priorTaxRefundCents),
            },
            niit: {
              investmentExpensesAllocableToNiiCents: cents(cfg.niitInvExpCents),
              form2555ExcludedForeignIncomeCents: cents(cfg.niit2555AddBackCents),
            },
            payments: {
              extensionPaymentCents: extPay,
            },
            extension4868: {
              requestingExtensionInd: cfg.requestExtension,
              outOfCountryOnDueDateInd: cfg.outOfCountry,
              ...(cfg.estTaxOverrideCents !== undefined
                ? { estimatedTotalTaxLiabilityCents: cents(cfg.estTaxOverrideCents) }
                : {}),
              amountPaidWithExtensionCents: extPay,
            },
          });
        });
    });

  if (!includeBoundaryProbes) {
    return baseArb;
  }

  return fc.oneof(
    { weight: 4, arbitrary: baseArb },
    { weight: 1, arbitrary: arbitraryTier2BoundaryProbeInput() }
  );
}

/**
 * Generates targeted Tier 2 statutory boundary probes around:
 * - Form 8582 `$100k` / `$150k` & MFS `$50k` / `$75k` / `$0` lived-together cliffs
 * - Schedule E `3` vs `4` property overflow & § 280A `14` days / `10%` boundaries
 * - QSS `$200k` Form 8959 vs `$250k` Form 8960 asymmetry
 * - Form 6251 `$500k` / `$1,000k` / `$1,252,700` AMT phaseout boundaries.
 */
export function arbitraryTier2BoundaryProbeInput(): fc.Arbitrary<TaxIRReturnInput> {
  return fc
    .record({
      taxYear: fc.constantFrom<TaxYear>(2025, 2026),
      probeKind: fc.constantFrom(
        'PAL_MFS_BOUNDARY',
        'PAL_100K_150K',
        'VACATION_280A_14_DAYS',
        'SCH_E_3_VS_4_PROPS',
        'QSS_200K_VS_250K',
        'AMT_1252700_PHASEOUT'
      ),
      delta: fc.constantFrom(-1, 0, 1),
    })
    .map(({ taxYear, probeKind, delta }) => {
      if (probeKind === 'PAL_MFS_BOUNDARY') {
        const livedApart = delta >= 0;
        const wagesCents = cents((50_000 + delta * 5_000) * 100);
        return TaxIRReturnInputSchema.parse({
          taxYear,
          header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_p1'),
                employer_ref: employerRef('emp_p1'),
                box1WagesCents: wagesCents,
                box5MedicareWagesCents: wagesCents,
              },
            ],
            scheduleERentals: [
              {
                rental_ref: rentalRef('rent_p1'),
                propertyType: 'SINGLE_FAMILY',
                rentsReceivedCents: cents(2_000_000),
                mortgageInterestPaidBanksCents: cents(3_500_000),
                priorYearUnallowedLossCents: cents(500_000),
              },
            ],
          },
          passiveActivity: { mfsLivedApartAllYearInd: livedApart },
        });
      }

      if (probeKind === 'PAL_100K_150K') {
        const wagesCents = cents((125_000 + delta * 25_000) * 100);
        return TaxIRReturnInputSchema.parse({
          taxYear,
          header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_p1'),
                employer_ref: employerRef('emp_p1'),
                box1WagesCents: wagesCents,
                box5MedicareWagesCents: wagesCents,
              },
            ],
            scheduleERentals: [
              {
                rental_ref: rentalRef('rent_p1'),
                propertyType: 'MULTI_FAMILY',
                rentsReceivedCents: cents(2_500_000),
                mortgageInterestPaidBanksCents: cents(4_500_000),
              },
            ],
          },
        });
      }

      if (probeKind === 'VACATION_280A_14_DAYS') {
        const fairDays = 100;
        const personalDays = 14 + Math.max(0, delta);
        return TaxIRReturnInputSchema.parse({
          taxYear,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_p1'),
                employer_ref: employerRef('emp_p1'),
                box1WagesCents: cents(7_000_000),
                box5MedicareWagesCents: cents(7_000_000),
              },
            ],
            scheduleERentals: [
              {
                rental_ref: rentalRef('rent_vac'),
                propertyType: 'VACATION_SHORT_TERM',
                fairRentalDays: fairDays,
                personalUseDays: personalDays,
                rentsReceivedCents: cents(1_200_000),
                mortgageInterestPaidBanksCents: cents(1_500_000),
                taxesCents: cents(500_000),
              },
            ],
          },
        });
      }

      if (probeKind === 'SCH_E_3_VS_4_PROPS') {
        const count = delta <= 0 ? 3 : 4;
        return TaxIRReturnInputSchema.parse({
          taxYear,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_p1'),
                employer_ref: employerRef('emp_p1'),
                box1WagesCents: cents(8_000_000),
                box5MedicareWagesCents: cents(8_000_000),
              },
            ],
            scheduleERentals: Array.from({ length: count }, (_, idx) => ({
              rental_ref: rentalRef(`rent_col_${idx + 1}`),
              propertyType: 'SINGLE_FAMILY' as const,
              rentsReceivedCents: cents(1_800_000),
              taxesCents: cents(2_200_000),
            })),
          },
        });
      }

      if (probeKind === 'QSS_200K_VS_250K') {
        const wagesCents = cents((210_000 + delta * 15_000) * 100);
        return TaxIRReturnInputSchema.parse({
          taxYear,
          header: { filingStatus: 'QSS', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_qss'),
                employer_ref: employerRef('emp_qss'),
                box1WagesCents: wagesCents,
                box5MedicareWagesCents: wagesCents,
              },
            ],
            dividends1099: [
              {
                payer_ref: payerRef('div_qss'),
                box1aOrdinaryDividendsCents: cents(2_000_000),
                box1bQualifiedDividendsCents: cents(2_000_000),
              },
            ],
          },
        });
      }

      // AMT_1252700_PHASEOUT
      const isoCents = cents((600_000 + delta * 50_000) * 100);
      return TaxIRReturnInputSchema.parse({
        taxYear,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_amt'),
              employer_ref: employerRef('emp_amt'),
              box1WagesCents: cents(70_000_000),
              box5MedicareWagesCents: cents(70_000_000),
            },
          ],
        },
        amt: {
          otherAmtAdjustmentsCents: isoCents,
        },
      });
    });
}

/**
 * Asserts Tier 2 statutory invariants across Schedule E, Form 8582, Form 8959, Form 8960,
 * Form 6251, Form 4868, and Form 1040 balance conservation:
 * - Form 8582 allowable rental loss + newly suspended carryforward preservation & MFS $0 cap
 * - Schedule E § 280A personal-use vacation home cap never allows a deductible loss
 * - Form 8959 QSS ($200k) <= Form 8960 QSS ($250k) parity asymmetry
 * - Form 6251 AMT non-negativity & exemption bounds
 * - Form 4868 extension balance conservation & Form 1040 refund/owed exclusivity.
 */
export function assertTier2StatutoryInvariants(
  input: TaxIRReturnInput,
  result: Tier2EvaluationResult
): void {
  assertNoForbiddenIdentityKeys(input);
  const ruleset = getRuleset(input.taxYear);
  const { f1040, schedule3, scheduleE, form8582, form8959, form8960, form6251, form4868 } =
    result.forms;

  // 1. Form 8959 QSS ($200k) <= Form 8960 QSS ($250k) ruleset & runtime asymmetry
  const qss8959Thresh = ruleset.additionalMedicareTax.thresholdByStatus.QSS.value;
  const qss8960Thresh = ruleset.niit.thresholdByStatus.QSS.value;
  if (qss8959Thresh !== 200_000) {
    fail(`Form 8959 QSS threshold must be $200,000, got ${qss8959Thresh}`);
  }
  if (qss8960Thresh !== 250_000) {
    fail(`Form 8960 QSS threshold must be $250,000, got ${qss8960Thresh}`);
  }
  if (qss8959Thresh > qss8960Thresh) {
    fail(`Form 8959 QSS threshold (${qss8959Thresh}) exceeds Form 8960 QSS (${qss8960Thresh})`);
  }

  // 2. Schedule E personal-use vacation home cap & overflow statement boundary
  if (scheduleE !== undefined) {
    const expectedOverflow =
      input.income.scheduleERentals.length > ruleset.passiveRental.scheduleEDirectPropertyLimit.value;
    if (scheduleE.requiresOverflowStatementPdf !== expectedOverflow) {
      fail(
        `Schedule E requiresOverflowStatementPdf=${scheduleE.requiresOverflowStatementPdf}, expected ${expectedOverflow}`
      );
    }

    const inputByRef = new Map(input.income.scheduleERentals.map((r) => [r.rental_ref, r]));
    for (const propOut of scheduleE.properties) {
      const propIn = inputByRef.get(propOut.rental_ref);
      if (!propIn) {
        fail(`Missing Schedule E input for rental_ref=${propOut.rental_ref}`);
      }
      if (
        propIn.propertyType !== 'ROYALTIES' &&
        propIn.propertyType !== 'COMMERCIAL' &&
        propIn.propertyType !== 'LAND'
      ) {
        const threshold = Math.max(14, Math.floor(propIn.fairRentalDays / 10));
        if (propIn.personalUseDays > threshold) {
          if (propOut.totalExpensesIncludingDepreciationDollars > propOut.rentsReceivedDollars) {
            fail(
              `IRC § 280A violation on ${propOut.rental_ref}: expenses (${propOut.totalExpensesIncludingDepreciationDollars}) > gross rents (${propOut.rentsReceivedDollars})`
            );
          }
          if (propOut.netIncomeOrLossBeforePalDollars < 0) {
            fail(
              `IRC § 280A violation on ${propOut.rental_ref}: vacation home created deductible loss ${propOut.netIncomeOrLossBeforePalDollars}`
            );
          }
        }
      }
    }
  }

  // 3. Form 8582 allowable + suspended carryforward preservation & MFS lived-together $0 cap
  if (form8582 !== undefined) {
    if (form8582.allowablePassiveLossDollars < 0 || form8582.suspendedPassiveLossCarryforwardOutDollars < 0) {
      fail('Form 8582 allowable or suspended passive loss cannot be negative');
    }
    if (
      form8582.specialAllowanceAllowedDollars < 0 ||
      form8582.specialAllowanceAllowedDollars > form8582.specialAllowanceMaxDollars
    ) {
      fail(
        `Form 8582 specialAllowanceAllowed (${form8582.specialAllowanceAllowedDollars}) exceeds max (${form8582.specialAllowanceMaxDollars})`
      );
    }

    if (
      input.header.filingStatus === 'MFS' &&
      !(input.passiveActivity?.mfsLivedApartAllYearInd ?? false)
    ) {
      if (
        form8582.specialAllowanceMaxDollars !== 0 ||
        form8582.specialAllowanceAllowedDollars !== 0
      ) {
        fail(
          `MFS lived-together must cap Form 8582 special allowance at $0 (got max=${form8582.specialAllowanceMaxDollars}, allowed=${form8582.specialAllowanceAllowedDollars})`
        );
      }
    }

    if (scheduleE !== undefined) {
      const inputByRef = new Map(input.income.scheduleERentals.map((r) => [r.rental_ref, r]));
      let passiveLossesSum = 0;
      let passivePriorPropSum = 0;
      let hasPassiveActivity = false;

      for (const propOut of scheduleE.properties) {
        const propIn = inputByRef.get(propOut.rental_ref)!;
        if (propIn.propertyType === 'ROYALTIES') {
          passivePriorPropSum += propOut.priorYearUnallowedLossDollars;
          continue;
        }
        if (propIn.realEstateProfessionalInd) {
          // Non-passive RE Pro; if prior unallowed existed and exceeded current positive income, remainder stays passive
          if (propOut.priorYearUnallowedLossDollars > 0) {
            const absorbed =
              propOut.netIncomeOrLossBeforePalDollars > 0
                ? Math.min(propOut.priorYearUnallowedLossDollars, propOut.netIncomeOrLossBeforePalDollars)
                : 0;
            passivePriorPropSum += propOut.priorYearUnallowedLossDollars - absorbed;
          }
          continue;
        }
        hasPassiveActivity = true;
        if (propOut.netIncomeOrLossBeforePalDollars < 0) {
          passiveLossesSum += -propOut.netIncomeOrLossBeforePalDollars;
        }
        passivePriorPropSum += propOut.priorYearUnallowedLossDollars;
      }

      const returnPriorDollars = roundCentsToDollars(
        input.passiveActivity?.priorYearUnallowedPassiveLossCents ?? ZERO_CENTS
      );
      const sumAllPropPrior = scheduleE.properties.reduce(
        (acc, prop) => acc + prop.priorYearUnallowedLossDollars,
        0
      );
      const coordinatedTotalPool =
        passiveLossesSum + passivePriorPropSum + Math.max(0, returnPriorDollars - sumAllPropPrior);
      const additiveTotalPool = passiveLossesSum + passivePriorPropSum + returnPriorDollars;
      const totalForm8582Handled =
        form8582.allowablePassiveLossDollars + form8582.suspendedPassiveLossCarryforwardOutDollars;

      if (
        totalForm8582Handled !== additiveTotalPool &&
        !(sumAllPropPrior > 0 && returnPriorDollars > 0 && totalForm8582Handled === coordinatedTotalPool)
      ) {
        fail(
          `Form 8582 PAL conservation violated: allowable (${form8582.allowablePassiveLossDollars}) + suspended (${form8582.suspendedPassiveLossCarryforwardOutDollars}) !== pool (${additiveTotalPool} or ${coordinatedTotalPool})`
        );
      }
      if (
        !hasPassiveActivity &&
        returnPriorDollars === 0 &&
        passivePriorPropSum === 0 &&
        form8582.priorYearUnallowedPassiveLossAppliedDollars === 0
      ) {
        if (form8582.isAttached || form8582.suspendedPassiveLossCarryforwardOutDollars !== 0) {
          fail('Pure RE Pro / royalty return must not attach Form 8582 or suspend losses');
        }
      }
    }
  }

  // 4. Form 8959 & Form 8960 bounds and QSS asymmetry check
  if (form8959 !== undefined) {
    if (
      form8959.additionalMedicareTaxOnWagesDollars < 0 ||
      form8959.additionalMedicareTaxOnSeDollars < 0 ||
      form8959.excessBox6MedicareWithholdingCreditLine24Dollars < 0
    ) {
      fail('Form 8959 values cannot be negative');
    }
    if (
      form8959.totalAdditionalMedicareTaxLine18Dollars !==
      form8959.additionalMedicareTaxOnWagesDollars + form8959.additionalMedicareTaxOnSeDollars
    ) {
      fail('Form 8959 Line 18 must equal wages tax + SE tax');
    }
  }
  if (form8960 !== undefined) {
    if (
      form8960.netInvestmentIncomeDollars < 0 ||
      form8960.taxableNiiBaseDollars < 0 ||
      form8960.netInvestmentIncomeTaxLine17Dollars < 0 ||
      form8960.taxableNiiBaseDollars > form8960.netInvestmentIncomeDollars
    ) {
      fail('Form 8960 NIIT bounds violated');
    }
  }
  if (
    input.header.filingStatus === 'QSS' &&
    form8959 !== undefined &&
    form8960 !== undefined &&
    form8959.w2MedicareWagesDollars > 200_000 &&
    f1040.line11AdjustedGrossIncome <= 250_000 &&
    form8960.magiWithForm2555AddBackDollars <= 250_000
  ) {
    if (
      form8959.totalAdditionalMedicareTaxLine18Dollars <= 0 ||
      form8960.netInvestmentIncomeTaxLine17Dollars !== 0
    ) {
      fail(
        `QSS $200k–$250k asymmetry violated: 8959=${form8959.totalAdditionalMedicareTaxLine18Dollars}, 8960=${form8960.netInvestmentIncomeTaxLine17Dollars}`
      );
    }
  }

  // 5. Form 6251 AMT non-negativity & algebraic conservation
  if (form6251 !== undefined) {
    if (
      form6251.amtTaxLine11Dollars < 0 ||
      form6251.tentativeMinimumTaxDollars < 0 ||
      form6251.allowableExemptionDollars < 0 ||
      form6251.exemptionPhaseoutReductionDollars < 0
    ) {
      fail('Form 6251 AMT values cannot be negative');
    }
    if (
      form6251.allowableExemptionDollars !==
      form6251.exemptionBeforePhaseoutDollars - form6251.exemptionPhaseoutReductionDollars
    ) {
      fail('Form 6251 allowableExemption mismatch');
    }
    if (
      form6251.amtTaxableExcessDollars !==
      Math.max(0, form6251.amtiDollars - form6251.allowableExemptionDollars)
    ) {
      fail('Form 6251 amtTaxableExcess mismatch');
    }
    if (
      form6251.amtTaxLine11Dollars !==
      Math.max(0, form6251.tentativeMinimumTaxDollars - form6251.regularTaxForAmtComparisonDollars)
    ) {
      fail('Form 6251 Line 11 AMT must equal max(0, TMT - regularTax)');
    }
  }

  // 6. Form 4868 balance conservation & Form 1040 payment/refund conservation
  if (form4868 !== undefined) {
    if (
      form4868.estimatedTotalTaxDollars < 0 ||
      form4868.totalPaymentsDollars < 0 ||
      form4868.amountPayingWithExtensionDollars < 0
    ) {
      fail('Form 4868 amounts cannot be negative');
    }
    if (
      form4868.balanceDueDollars !==
      Math.max(0, form4868.estimatedTotalTaxDollars - form4868.totalPaymentsDollars)
    ) {
      fail(
        `Form 4868 balanceDue=${form4868.balanceDueDollars} !== max(0, ${form4868.estimatedTotalTaxDollars} - ${form4868.totalPaymentsDollars})`
      );
    }
  }

  if (f1040.line34Overpaid !== 0 && f1040.line37AmountYouOwe !== 0) {
    fail('Refund and AmountYouOwe cannot both be non-zero');
  }
  const expectedExtPay = roundCentsToDollars(
    input.payments.extensionPaymentCents > 0
      ? input.payments.extensionPaymentCents
      : (input.extension4868?.amountPaidWithExtensionCents ?? ZERO_CENTS)
  );
  if (schedule3.line10ExtensionPaymentDollars !== expectedExtPay) {
    fail(
      `Schedule 3 Line 10 (${schedule3.line10ExtensionPaymentDollars}) !== payments.extensionPaymentCents (${expectedExtPay})`
    );
  }
  if (
    f1040.line33TotalPayments !==
    f1040.line25dTotalWithheld + f1040.line26EstimatedTaxPayments + f1040.line32TotalOtherPayments
  ) {
    fail('Form 1040 Line 33 total payments conservation failed');
  }
}

/**
 * Asserts Form 8582 monotonicity with respect to MAGI: increasing non-passive W-2 income
 * never increases `specialAllowanceAllowedDollars` or `allowablePassiveLossDollars`
 * and never decreases `suspendedPassiveLossCarryforwardOutDollars`.
 */
export function assertForm8582MagiMonotonicity(
  input: TaxIRReturnInput,
  evaluateFn: Tier2EvaluateFn,
  bumpDollars = 10_000
): void {
  const base = evaluateFn(input);
  const bumpCents = cents(bumpDollars * 100);

  const bumpedW2 =
    input.income.w2.length > 0
      ? [
          {
            ...input.income.w2[0]!,
            box1WagesCents: cents(input.income.w2[0]!.box1WagesCents + bumpCents),
          },
          ...input.income.w2.slice(1),
        ]
      : [
          {
            w2_ref: w2Ref('w2_pal_bump'),
            employer_ref: employerRef('emp_pal_bump'),
            owner: 'TAXPAYER' as const,
            box1WagesCents: bumpCents,
            box2FedTaxWithheldCents: ZERO_CENTS,
            box3SsWagesCents: ZERO_CENTS,
            box4SsTaxWithheldCents: ZERO_CENTS,
            box5MedicareWagesCents: ZERO_CENTS,
            box6MedicareTaxWithheldCents: ZERO_CENTS,
            box7SsTipsCents: ZERO_CENTS,
            box8AllocatedTipsCents: ZERO_CENTS,
            box10DependentCareBenefitsCents: ZERO_CENTS,
            box11NonqualifiedPlansCents: ZERO_CENTS,
            statutoryEmployeeInd: false,
            retirementPlanInd: false,
            thirdPartySickPayInd: false,
            box12: [],
            box14: [],
            stateTaxes: [],
          },
        ];

  const bumpedInput = TaxIRReturnInputSchema.parse({
    ...input,
    income: {
      ...input.income,
      w2: bumpedW2,
    },
  });
  const bumped = evaluateFn(bumpedInput);

  const base8582 = base.forms.form8582;
  const bumped8582 = bumped.forms.form8582;
  if (!base8582 || !bumped8582) {
    return;
  }

  if (bumped8582.modifiedAgiForPalDollars < base8582.modifiedAgiForPalDollars) {
    fail(
      `PAL MAGI decreased when wages increased: ${base8582.modifiedAgiForPalDollars} -> ${bumped8582.modifiedAgiForPalDollars}`
    );
  }
  if (bumped8582.specialAllowanceAllowedDollars > base8582.specialAllowanceAllowedDollars) {
    fail(
      `PAL specialAllowanceAllowed increased with higher MAGI: ${base8582.specialAllowanceAllowedDollars} -> ${bumped8582.specialAllowanceAllowedDollars}`
    );
  }
  if (bumped8582.allowablePassiveLossDollars > base8582.allowablePassiveLossDollars) {
    fail(
      `PAL allowablePassiveLoss increased with higher MAGI: ${base8582.allowablePassiveLossDollars} -> ${bumped8582.allowablePassiveLossDollars}`
    );
  }
  if (
    bumped8582.suspendedPassiveLossCarryforwardOutDollars <
    base8582.suspendedPassiveLossCarryforwardOutDollars
  ) {
    fail(
      `PAL suspended carryforward decreased with higher MAGI: ${base8582.suspendedPassiveLossCarryforwardOutDollars} -> ${bumped8582.suspendedPassiveLossCarryforwardOutDollars}`
    );
  }
}

/**
 * Asserts that for identical AMTI strictly above `$1,252,700`, the TY 2026 OBBBA 50%
 * AMT exemption phaseout reduces the exemption by at least as much as TY 2025's 25% phaseout
 * (`exemptionPhaseoutReduction2026 >= exemptionPhaseoutReduction2025` and
 * `allowableExemption2026 <= allowableExemption2025`).
 */
export function assertAmt2026PhaseoutExceeds2025Above1252700(
  input: TaxIRReturnInput,
  evaluateFn: Tier2EvaluateFn,
  targetPreMfsAmtiDollars = 1_300_000
): void {
  const effectiveTarget = Math.max(1_252_701, targetPreMfsAmtiDollars);
  const w2WagesCents = sumCents(input.income.w2.map((w) => w.box1WagesCents));
  const w2MedCents = sumCents(input.income.w2.map((w) => w.box5MedicareWagesCents));

  const buildYearInput = (year: TaxYear) => {
    const baseProbe = TaxIRReturnInputSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      taxYear: year,
      header: {
        filingStatus: input.header.filingStatus,
        taxpayerAgeBand: '24_to_54',
        ...(input.header.filingStatus === 'MFJ' ? { spouseAgeBand: '24_to_54' as const } : {}),
      },
      income: {
        w2:
          w2WagesCents > 0
            ? [
                {
                  w2_ref: w2Ref('w2_amt_cmp'),
                  employer_ref: employerRef('emp_amt_cmp'),
                  box1WagesCents: w2WagesCents,
                  box5MedicareWagesCents: w2MedCents,
                },
              ]
            : [],
      },
      deductions: { method: 'STANDARD' },
    });
    const baseEval = evaluateFn(baseProbe);
    const currentAmti = baseEval.forms.form6251?.amtiBeforeMfsAddBackDollars ?? 0;
    const neededAdjCents = cents((effectiveTarget - currentAmti) * 100);
    return TaxIRReturnInputSchema.parse({
      ...baseProbe,
      amt: { otherAmtAdjustmentsCents: neededAdjCents },
    });
  };

  const res2026 = evaluateFn(buildYearInput(2026));
  const res2025 = evaluateFn(buildYearInput(2025));
  const amt26 = res2026.forms.form6251!;
  const amt25 = res2025.forms.form6251!;

  if (amt26.amtiDollars <= 1_252_700 || amt25.amtiDollars <= 1_252_700) {
    fail(`Expected AMTI > $1,252,700, got 2026=${amt26.amtiDollars}, 2025=${amt25.amtiDollars}`);
  }
  if (input.header.filingStatus !== 'MFS' && amt26.amtiDollars !== amt25.amtiDollars) {
    fail(`Expected identical AMTI for 2026 (${amt26.amtiDollars}) vs 2025 (${amt25.amtiDollars})`);
  }
  if (amt26.exemptionPhaseoutReductionDollars < amt25.exemptionPhaseoutReductionDollars) {
    fail(
      `OBBBA 50% AMT phaseout (${amt26.exemptionPhaseoutReductionDollars}) < TY 2025 25% phaseout (${amt25.exemptionPhaseoutReductionDollars}) at AMTI ${amt26.amtiDollars}`
    );
  }
  if (amt26.allowableExemptionDollars > amt25.allowableExemptionDollars) {
    fail(
      `TY 2026 allowable AMT exemption (${amt26.allowableExemptionDollars}) > TY 2025 (${amt25.allowableExemptionDollars}) at AMTI ${amt26.amtiDollars}`
    );
  }
}

/**
 * Asserts array-shuffle order invariance & determinism across Tier 2 outputs.
 */
export function assertTier2OrderInvariance(
  input: TaxIRReturnInput,
  evaluateFn: Tier2EvaluateFn
): void {
  const baseline = evaluateFn(input);
  const reversed = TaxIRReturnInputSchema.parse({
    ...input,
    income: {
      ...input.income,
      w2: [...input.income.w2].reverse(),
      interest1099: [...input.income.interest1099].reverse(),
      dividends1099: [...input.income.dividends1099].reverse(),
      scheduleERentals: [...input.income.scheduleERentals].reverse(),
    },
  });
  const shuffled = evaluateFn(reversed);

  if (JSON.stringify(baseline.forms) !== JSON.stringify(shuffled.forms)) {
    fail('Tier 2 output changed when unordered slip/rental arrays were reversed');
  }
}
