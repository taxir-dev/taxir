import * as fc from 'fast-check';
import {
  AGE_BANDS,
  assetRef,
  cents,
  depRef,
  employerRef,
  FILING_STATUSES,
  FORM8938_ASSET_CLASSES,
  FORM1116_INCOME_CATEGORIES,
  getRuleset,
  HOUSING_LOCALITY_CODES,
  payerRef,
  roundCentsToDollars,
  roundRationalHalfUp,
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  w2Ref,
  ZERO_CENTS,
  type ComputedForm1040Tier0,
  type ComputedForm1116Tier3,
  type ComputedForm2555Tier3,
  type ComputedForm8606Tier3,
  type ComputedForm8938Tier3,
  type ComputedForm8960Tier2,
  type ComputedSchedule2Tier1,
  type ComputedSchedule3Tier0,
  type ComputedSchedule8812Tier1,
  type FilingStatus,
  type TaxIRReturnInput,
  type TaxYear,
} from '@taxir/core';

/**
 * Structural Tier 3 evaluation result satisfied by `evaluateTier3ReferenceReturn`
 * and future converged `@taxir/calc` `calculateReturn`.
 */
export interface Tier3EvaluationResult {
  readonly taxYear: TaxYear;
  readonly filingStatus: FilingStatus;
  readonly forms: {
    readonly f1040: ComputedForm1040Tier0;
    readonly schedule2?: ComputedSchedule2Tier1;
    readonly schedule3: ComputedSchedule3Tier0;
    readonly schedule8812?: ComputedSchedule8812Tier1;
    readonly form8960?: ComputedForm8960Tier2;
    readonly form2555?: ComputedForm2555Tier3;
    readonly form1116?: ComputedForm1116Tier3;
    readonly form8938?: ComputedForm8938Tier3;
    readonly form8606?: ComputedForm8606Tier3;
  };
}

/** Injectable Tier 3 calculation function signature for property-based verification. */
export type Tier3EvaluateFn = (input: TaxIRReturnInput) => Tier3EvaluationResult;

/** Configuration options for `arbitraryTier3ReturnInput`. */
export interface Tier3ArbitraryOptions {
  readonly taxYears?: readonly TaxYear[];
  readonly filingStatuses?: readonly FilingStatus[];
  readonly includeBoundaryProbes?: boolean;
}

function fail(message: string): never {
  throw new Error(`Tier 3 invariant violation: ${message}`);
}

function buildForm2555Arb(owner: 'TAXPAYER' | 'SPOUSE') {
  return fc
    .record({
      employerTypeCd: fc.constantFrom('FOREIGN_ENTITY' as const, 'US_COMPANY' as const, 'US_GOVT' as const),
      qualificationTest: fc.constantFrom('BONA_FIDE_RESIDENCE' as const, 'PHYSICAL_PRESENCE' as const),
      qualifyingDays: fc.oneof(fc.constantFrom(200, 280, 329, 330, 365), fc.integer({ min: 1, max: 365 })),
      foreignWagesCents: fc.integer({ min: 0, max: 25_000_000 }),
      qualifiedHousingCents: fc.integer({ min: 0, max: 8_000_000 }),
      housingLocalityCd: fc.constantFrom(...HOUSING_LOCALITY_CODES),
      revoked: fc.boolean(),
      claimsHousing: fc.boolean(),
      allocableDeductionsCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 1_000_000 })),
    })
    .map((f) => ({
      owner,
      employer_ref: employerRef(owner === 'TAXPAYER' ? 'emp_t3_tp' : 'emp_t3_sp'),
      employerTypeCd: f.employerTypeCd,
      taxHomeCountryCd: 'GB',
      taxHomeEstablishedDt: '2022-01-01',
      qualificationTest: f.qualificationTest,
      qualifyingDaysInTaxYear: f.qualifyingDays,
      foreignEmployerWagesCents: cents(f.foreignWagesCents),
      qualifiedHousingExpensesCents: cents(f.qualifiedHousingCents),
      housingLocalityCd: f.housingLocalityCd,
      revokedPriorFeieWithin5YearsInd: f.revoked,
      claimsHousingExclusionOrDeductionInd: f.claimsHousing,
      allocableDeductionsCents: cents(f.allocableDeductionsCents),
    }));
}

function buildForm8938AssetArb(index: number) {
  return fc
    .record({
      assetClass: fc.constantFrom(...FORM8938_ASSET_CLASSES),
      country: fc.constantFrom('GB', 'CH', 'DE', 'CA', 'FR', 'JP'),
      maxValueCents: fc.oneof(
        fc.constantFrom(0, 1_000_000, 1_000_001, 5_000_000, 7_500_000, 10_000_000, 15_000_000, 30_000_000),
        fc.integer({ min: 0, max: 40_000_000 })
      ),
      yearEndValueCents: fc.integer({ min: 0, max: 40_000_000 }),
      interestCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 500_000 })),
      dividendsCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 500_000 })),
      gainsCents: fc.oneof(fc.constant(0), fc.integer({ min: -250_000, max: 500_000 })),
    })
    .map((a) => ({
      asset_ref: assetRef(`ast_t3_${index + 1}`),
      assetClass: a.assetClass,
      institutionCountryCd: a.country,
      maxValueCents: cents(Math.max(a.maxValueCents, a.yearEndValueCents)),
      yearEndValueCents: cents(a.yearEndValueCents),
      taxItemInterestCents: cents(a.interestCents),
      taxItemDividendsCents: cents(a.dividendsCents),
      taxItemGainsOrLossesCents: cents(a.gainsCents),
    }));
}

function buildForm8606Arb(owner: 'TAXPAYER' | 'SPOUSE') {
  return fc
    .record({
      age50OrOlderInd: fc.option(fc.boolean(), { nil: undefined }),
      nondeductibleCents: fc.oneof(
        fc.constantFrom(0, 100, 700_000, 750_000, 800_000, 860_000, 950_000),
        fc.integer({ min: 0, max: 1_200_000 })
      ),
      priorBasisCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 2_000_000 })),
      postYearEndCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 750_000 })),
      yearEndIraCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 20_000_000 })),
      nonConvDistCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 1_000_000 })),
      rothConvCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 1_500_000 })),
    })
    .map((f) => ({
      owner,
      ...(f.age50OrOlderInd !== undefined ? { age50OrOlderInd: f.age50OrOlderInd } : {}),
      nondeductibleContributionsCents: cents(f.nondeductibleCents),
      priorYearTotalBasisCents: cents(f.priorBasisCents),
      contributionsMadeBetweenJan1AndFilingDeadlineCents: cents(f.postYearEndCents),
      yearEndTradSepSimpleIraValueCents: cents(f.yearEndIraCents),
      totalNonConversionDistributionsCents: cents(f.nonConvDistCents),
      totalRothConversionsCents: cents(f.rothConvCents),
    }));
}

/**
 * Generates targeted Tier 3 statutory boundary probes around:
 * - Form 8938 domestic/abroad thresholds & FBAR $10k boundary
 * - Form 8606 contribution caps & rounding-cap basis conservation
 * - Form 2555 PPT 329/330 days & IRC § 911(f)(2) capital gain excess
 * - Form 1116 § 904(j) $300/$600 bypass & 10-year FIFO 2015/2016 expiration
 * - Form 1116 -> Schedule 8812 Worksheet A & Form 2555 -> Form 8960 Line 13.
 */
export function arbitraryTier3BoundaryProbeInput(): fc.Arbitrary<TaxIRReturnInput> {
  return fc
    .record({
      taxYear: fc.constantFrom<TaxYear>(2025, 2026),
      probeKind: fc.constantFrom(
        'F8938_THRESHOLD_CLIFF',
        'F8606_ROUNDING_CAP_EDGE',
        'F2555_PPT_DAYS_CLIFF',
        'F2555_CAP_GAIN_EXCESS',
        'F1116_904J_AND_FIFO',
        'F1116_BEFORE_8812_AND_NIIT'
      ),
      delta: fc.constantFrom(-1, 0, 1),
    })
    .map(({ taxYear, probeKind, delta }) => {
      if (probeKind === 'F8938_THRESHOLD_CLIFF') {
        const abroad = delta < 0;
        const val = abroad ? 20_000_000 + delta * 100 : 5_000_000 + delta * 100;
        return TaxIRReturnInputSchema.parse({
          schemaVersion: SCHEMA_VERSION,
          taxYear,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: abroad },
          form8938: {
            qualifiesAbroadThresholdInd: abroad,
            assets: [
              {
                asset_ref: assetRef('ast_probe_1'),
                assetClass: 'DEPOSIT_ACCOUNT',
                institutionCountryCd: 'CH',
                maxValueCents: cents(val),
                yearEndValueCents: cents(val),
              },
            ],
          },
        });
      }
      if (probeKind === 'F8606_ROUNDING_CAP_EDGE') {
        const basis = delta <= 0 ? 100 : 750_000;
        return TaxIRReturnInputSchema.parse({
          schemaVersion: SCHEMA_VERSION,
          taxYear,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          form8606: [
            {
              owner: 'TAXPAYER',
              nondeductibleContributionsCents: cents(basis),
              totalNonConversionDistributionsCents: cents(100),
              totalRothConversionsCents: cents(basis),
            },
          ],
        });
      }
      if (probeKind === 'F2555_PPT_DAYS_CLIFF') {
        return TaxIRReturnInputSchema.parse({
          schemaVersion: SCHEMA_VERSION,
          taxYear,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_p_2555'),
                employer_ref: employerRef('emp_p_2555'),
                box1WagesCents: cents(15_000_000),
              },
            ],
          },
          form2555: [
            {
              owner: 'TAXPAYER',
              employer_ref: employerRef('emp_p_2555'),
              employerTypeCd: 'FOREIGN_ENTITY',
              taxHomeCountryCd: 'GB',
              taxHomeEstablishedDt: '2024-01-01',
              qualificationTest: 'PHYSICAL_PRESENCE',
              pptPeriodStartDt: `${taxYear}-01-01`,
              pptPeriodEndDt: `${taxYear}-12-31`,
              qualifyingDaysInTaxYear: 330 + delta,
              foreignEmployerWagesCents: cents(15_000_000),
            },
          ],
        });
      }
      if (probeKind === 'F2555_CAP_GAIN_EXCESS') {
        const gain = 2_500_000 + delta * 1_500_000;
        return TaxIRReturnInputSchema.parse({
          schemaVersion: SCHEMA_VERSION,
          taxYear,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_p_cg'),
                employer_ref: employerRef('emp_p_cg'),
                box1WagesCents: cents(13_290_000),
              },
            ],
            dividends1099: [
              {
                payer_ref: payerRef('div_p_cg'),
                box1aOrdinaryDividendsCents: ZERO_CENTS,
                box2aTotalCapitalGainDistributionsCents: cents(gain),
              },
            ],
          },
          form2555: [
            {
              owner: 'TAXPAYER',
              employer_ref: employerRef('emp_p_cg'),
              employerTypeCd: 'FOREIGN_ENTITY',
              taxHomeCountryCd: 'GB',
              taxHomeEstablishedDt: '2023-01-01',
              qualificationTest: 'BONA_FIDE_RESIDENCE',
              qualifyingDaysInTaxYear: 365,
              foreignEmployerWagesCents: cents(13_290_000),
              claimsHousingExclusionOrDeductionInd: false,
            },
          ],
        });
      }
      if (probeKind === 'F1116_904J_AND_FIFO') {
        const tax = 30_000 + delta * 100;
        return TaxIRReturnInputSchema.parse({
          schemaVersion: SCHEMA_VERSION,
          taxYear,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_p_1116'),
                employer_ref: employerRef('emp_p_1116'),
                box1WagesCents: cents(10_000_000),
              },
            ],
          },
          form1116: {
            electDirectCreditSec904jInd: true,
            baskets: [
              {
                incomeCategoryCd: 'PASSIVE',
                items: [
                  {
                    foreignCountryCd: 'CA',
                    grossForeignIncomeCents: cents(500_000),
                    foreignTaxesPaidOrAccruedCents: cents(tax),
                  },
                ],
                ...(delta > 0
                  ? {
                      priorCarryforwards: [
                        { originTaxYear: 2015, remainingCarryforwardCents: cents(100_000) },
                        { originTaxYear: 2016, remainingCarryforwardCents: cents(100_000) },
                      ],
                    }
                  : {}),
              },
            ],
          },
        });
      }
      return TaxIRReturnInputSchema.parse({
        schemaVersion: SCHEMA_VERSION,
        taxYear,
        header: {
          filingStatus: 'MFJ',
          taxpayerAgeBand: '24_to_54',
          spouseAgeBand: '24_to_54',
          residesAbroadInd: true,
          qualifyingChildrenCount: 1,
        },
        dependents: [
          {
            dep_ref: depRef('dep_p_1'),
            relationshipCd: 'CHILD',
            ageTierTaxYearEnd: 'under_17',
            monthsLivedInHome: 12,
            usCitizenOrResidentInd: true,
            hasValidWorkSsnInd: true,
          },
        ],
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_p_ord'),
              employer_ref: employerRef('emp_p_ord'),
              box1WagesCents: cents(25_000_000),
            },
          ],
          interest1099: [
            { payer_ref: payerRef('int_p_ord'), box1InterestIncomeCents: cents(3_000_000) },
          ],
        },
        form2555: [
          {
            owner: 'TAXPAYER',
            employer_ref: employerRef('emp_p_ord'),
            employerTypeCd: 'FOREIGN_ENTITY',
            taxHomeCountryCd: 'GB',
            taxHomeEstablishedDt: '2023-01-01',
            qualificationTest: 'BONA_FIDE_RESIDENCE',
            qualifyingDaysInTaxYear: 365,
            foreignEmployerWagesCents: cents(15_000_000),
          },
        ],
        form1116: {
          baskets: [
            {
              incomeCategoryCd: 'PASSIVE',
              items: [
                {
                  foreignCountryCd: 'GB',
                  grossForeignIncomeCents: cents(3_000_000),
                  foreignTaxesPaidOrAccruedCents: cents(1_000_000),
                },
              ],
            },
          ],
        },
      });
    });
}

/**
 * Generates 100% schema-valid zero-PII Tier 3 `TaxIRReturnInput` payloads spanning
 * Form 2555, Form 1116, Form 8938, Form 8606, Schedule 8812, and Form 8960 across
 * TY 2025 & TY 2026 and all 5 filing statuses.
 */
export function arbitraryTier3ReturnInput(
  options: Tier3ArbitraryOptions = {}
): fc.Arbitrary<TaxIRReturnInput> {
  const taxYears = options.taxYears ?? ([2025, 2026] as const);
  const filingStatuses = options.filingStatuses ?? FILING_STATUSES;
  const includeBoundaryProbes = options.includeBoundaryProbes ?? true;

  const baseArb = fc
    .record({
      taxYear: fc.constantFrom(...taxYears),
      filingStatus: fc.constantFrom(...filingStatuses),
      taxpayerAgeBand: fc.constantFrom(...AGE_BANDS),
      spouseAgeBand: fc.constantFrom(...AGE_BANDS),
      residesAbroadInd: fc.boolean(),
      wagesCents: fc.integer({ min: 0, max: 35_000_000 }),
      interestCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 4_000_000 })),
      divOrdCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 4_000_000 })),
      capGainDistCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 5_000_000 })),
      hasChild: fc.boolean(),
      hasTp2555: fc.boolean(),
      hasSp2555: fc.boolean(),
      basketCount: fc.integer({ min: 0, max: 3 }),
      elect904j: fc.boolean(),
      assetCount: fc.integer({ min: 0, max: 4 }),
      explicitAbroad: fc.option(fc.boolean(), { nil: undefined }),
      hasTp8606: fc.boolean(),
      hasSp8606: fc.boolean(),
    })
    .chain((cfg) => {
      const isMfj = cfg.filingStatus === 'MFJ';
      const tp2555Arb = cfg.hasTp2555 ? buildForm2555Arb('TAXPAYER') : fc.constant(undefined);
      const sp2555Arb = isMfj && cfg.hasSp2555 ? buildForm2555Arb('SPOUSE') : fc.constant(undefined);
      const tp8606Arb = cfg.hasTp8606 ? buildForm8606Arb('TAXPAYER') : fc.constant(undefined);
      const sp8606Arb = isMfj && cfg.hasSp8606 ? buildForm8606Arb('SPOUSE') : fc.constant(undefined);
      const assetArbs = Array.from({ length: cfg.assetCount }, (_, i) => buildForm8938AssetArb(i));

      const basketCats = FORM1116_INCOME_CATEGORIES.slice(0, cfg.basketCount);
      const basketArb =
        basketCats.length > 0
          ? fc.tuple(
              ...basketCats.map((cat) =>
                fc.record({
                  incomeCategoryCd: fc.constant(cat),
                  grossCents: fc.integer({ min: 0, max: 10_000_000 }),
                  dedCents: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 2_000_000 })),
                  taxCents: fc.integer({ min: 0, max: 3_000_000 }),
                  sub2555: fc.boolean(),
                  hasCarryover: fc.boolean(),
                  coYear: fc.integer({ min: 2015, max: 2025 }),
                  coCents: fc.integer({ min: 0, max: 500_000 }),
                })
              )
            )
          : fc.constant([]);

      return fc
        .tuple(
          tp2555Arb,
          sp2555Arb,
          tp8606Arb,
          sp8606Arb,
          assetArbs.length > 0 ? fc.tuple(...assetArbs) : fc.constant([]),
          basketArb
        )
        .map(([tp2555, sp2555, tp8606, sp8606, assets, basketsRaw]) => {
          const form2555 = [tp2555, sp2555].filter((x) => x !== undefined);
          const form8606 = [tp8606, sp8606].filter((x) => x !== undefined);
          const baskets = basketsRaw.map((b) => ({
            incomeCategoryCd: b.incomeCategoryCd,
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(b.grossCents),
                definitelyRelatedDeductionsCents: cents(b.dedCents),
                foreignTaxesPaidOrAccruedCents: cents(b.taxCents),
                isForeignEarnedIncomeSubjectTo2555Ind: b.sub2555,
              },
            ],
            priorCarryforwards: b.hasCarryover
              ? [{ originTaxYear: b.coYear, remainingCarryforwardCents: cents(b.coCents) }]
              : [],
          }));

          return TaxIRReturnInputSchema.parse({
            schemaVersion: SCHEMA_VERSION,
            taxYear: cfg.taxYear,
            header: {
              filingStatus: cfg.filingStatus,
              taxpayerAgeBand: cfg.taxpayerAgeBand,
              ...(isMfj ? { spouseAgeBand: cfg.spouseAgeBand } : {}),
              residesAbroadInd: cfg.residesAbroadInd,
              qualifyingChildrenCount: cfg.hasChild ? 1 : 0,
            },
            dependents: cfg.hasChild
              ? [
                  {
                    dep_ref: depRef('dep_t3_1'),
                    relationshipCd: 'CHILD' as const,
                    ageTierTaxYearEnd: 'under_17' as const,
                    monthsLivedInHome: 12,
                    usCitizenOrResidentInd: true,
                    hasValidWorkSsnInd: true,
                  },
                ]
              : [],
            income: {
              w2:
                cfg.wagesCents > 0
                  ? [
                      {
                        w2_ref: w2Ref('w2_t3_1'),
                        employer_ref: employerRef('emp_t3_tp'),
                        box1WagesCents: cents(cfg.wagesCents),
                      },
                    ]
                  : [],
              interest1099:
                cfg.interestCents > 0
                  ? [{ payer_ref: payerRef('int_t3_1'), box1InterestIncomeCents: cents(cfg.interestCents) }]
                  : [],
              dividends1099:
                cfg.divOrdCents > 0 || cfg.capGainDistCents > 0
                  ? [
                      {
                        payer_ref: payerRef('div_t3_1'),
                        box1aOrdinaryDividendsCents: cents(cfg.divOrdCents),
                        box1bQualifiedDividendsCents: cents(cfg.divOrdCents),
                        box2aTotalCapitalGainDistributionsCents: cents(cfg.capGainDistCents),
                      },
                    ]
                  : [],
            },
            ...(form2555.length > 0 ? { form2555 } : {}),
            ...(baskets.length > 0
              ? { form1116: { electDirectCreditSec904jInd: cfg.elect904j, baskets } }
              : {}),
            ...(assets.length > 0
              ? {
                  form8938: {
                    ...(cfg.explicitAbroad !== undefined
                      ? { qualifiesAbroadThresholdInd: cfg.explicitAbroad }
                      : {}),
                    assets,
                  },
                }
              : {}),
            ...(form8606.length > 0 ? { form8606 } : {}),
          });
        });
    });

  if (!includeBoundaryProbes) {
    return baseArb;
  }

  return fc.oneof(
    { weight: 4, arbitrary: baseArb },
    { weight: 1, arbitrary: arbitraryTier3BoundaryProbeInput() }
  );
}

/**
 * Asserts mandatory Wave 4 Tier 3 statutory invariants on every evaluated return:
 * 1. Form 2555 FEIE cap (`<= maxExclusion * qualifyingSpouses`) & refundable ACTC bar (`line28 === 0`)
 * 2. Form 1116 FTC `<= Form 1040 Line 16` regular tax (excluding AMT) and NEVER offsets NIIT (Form 8960) or Form 8959
 * 3. Form 8960 Line 13 MAGI equals exact `IRC § 1411(d)(1)–(2)` add-back (`Line 42 - allocable Line 44`, excluding housing)
 * 4. Form 8606 basis conservation, distribution conservation, and integer `line10` in `[0, 100_000]`
 * 5. Form 8938 Part I + Part II asset count conservation & `isAttached => requiresFbarWarning`
 * 6. Form 1040 refund/owed mutual exclusivity.
 */
export function assertTier3StatutoryInvariants(
  input: TaxIRReturnInput,
  result: Tier3EvaluationResult
): void {
  const ruleset = getRuleset(input.taxYear);
  const { f1040, schedule2, schedule3, schedule8812, form8960, form2555, form1116, form8938, form8606 } =
    result.forms;

  // 1. Form 2555 FEIE cap & ACTC bar
  if (form2555 !== undefined) {
    const qualifyingCount = form2555.filings.filter((f) => f.qualifies).length;
    const feieSum = form2555.filings.reduce(
      (acc, f) => acc + f.foreignEarnedIncomeExclusionDollars,
      0
    );
    const maxCap = ruleset.foreignEarnedIncome.maxExclusionDollars.value * qualifyingCount;
    if (feieSum > maxCap) {
      fail(`FEIE sum (${feieSum}) exceeds statutory max (${maxCap}) for ${qualifyingCount} qualifying spouse(s)`);
    }
    if (form2555.schedule1Line8dExclusionDollars > 0) {
      fail(`Schedule 1 Line 8d exclusion must be <= 0, got ${form2555.schedule1Line8dExclusionDollars}`);
    }
    if (form2555.barsRefundableActc) {
      if ((schedule8812?.additionalChildTaxCreditLine28Dollars ?? 0) !== 0) {
        fail('Form 2555 claimed must bar refundable ACTC (Schedule 8812 Line 28 === 0)');
      }
      if ((f1040.line28AdditionalChildTaxCredit ?? 0) !== 0) {
        fail('Form 2555 claimed must bar refundable ACTC (Form 1040 Line 28 === 0)');
      }
    }
    if (form8960 !== undefined) {
      let independentNiit2555AddBack = 0;
      if (form2555.isAttached) {
        for (const f of form2555.filings) {
          if (!f.qualifies || f.foreignEarnedIncomeExclusionDollars <= 0) {
            continue;
          }
          const line42 = Math.max(0, f.foreignEarnedIncomeExclusionDollars);
          const line36 = Math.max(0, f.housingExclusionDollars);
          const line44 = Math.max(0, f.disallowedAllocableDeductionsDollars);
          const line43 = line42 + line36;
          const allocableLine44 =
            line44 > 0 && line43 > 0
              ? line36 === 0
                ? line44
                : Math.min(
                    line44,
                    Number(roundRationalHalfUp(BigInt(line44) * BigInt(line42), BigInt(line43)))
                  )
              : 0;
          independentNiit2555AddBack += Math.max(0, line42 - allocableLine44);
        }
      }
      const hasStructuredForm2555 = (input.form2555?.length ?? 0) > 0;
      const manualNiit2555AddBack = roundCentsToDollars(
        input.niit?.form2555ExcludedForeignIncomeCents ?? ZERO_CENTS
      );
      const expectedMagi =
        f1040.line11AdjustedGrossIncome +
        (hasStructuredForm2555 ? independentNiit2555AddBack : manualNiit2555AddBack);
      if (form8960.magiWithForm2555AddBackDollars !== expectedMagi) {
        fail(
          `Form 8960 Line 13 MAGI (${form8960.magiWithForm2555AddBackDollars}) does not match IRC § 1411(d)(1) expected MAGI (${expectedMagi})`
        );
      }
    }
  }

  // 2. Form 1116 FTC ceiling <= Form 1040 Line 16 regular tax (excluding AMT), never reducing NIIT / 8959 / SE tax
  const ftcDollars = schedule3.line1ForeignTaxCreditDollars ?? 0;
  if (ftcDollars < 0) {
    fail(`FTC cannot be negative: ${ftcDollars}`);
  }
  if (ftcDollars > f1040.line16Tax) {
    fail(`FTC (${ftcDollars}) exceeds Form 1040 Line 16 regular tax (${f1040.line16Tax})`);
  }
  if (form1116 !== undefined) {
    if (form1116.schedule3Line1ForeignTaxCreditDollars !== ftcDollars) {
      fail('Schedule 3 Line 1 FTC must match Form 1116 output');
    }
    if (form1116.totalExcessCreditCarryforwardOutDollars < 0) {
      fail('Form 1116 carryforward cannot be negative');
    }
  }
  if (schedule2 !== undefined && f1040.line24TotalTax < schedule2.line21TotalOtherTaxesDollars) {
    fail(
      `Total tax (${f1040.line24TotalTax}) fell below Schedule 2 other taxes (${schedule2.line21TotalOtherTaxesDollars}); FTC must never offset NIIT/8959/SE`
    );
  }

  // 3. Form 8606 basis conservation, distribution conservation, and integer ratio bounds
  if (form8606 !== undefined) {
    for (const f of form8606.filings) {
      if (
        !Number.isSafeInteger(f.line10NontaxableRatioScaled100k) ||
        f.line10NontaxableRatioScaled100k < 0 ||
        f.line10NontaxableRatioScaled100k > 100_000
      ) {
        fail(
          `Form 8606 Line 10 scaled ratio must be integer in [0, 100_000], got ${String(f.line10NontaxableRatioScaled100k)}`
        );
      }
      if (
        f.nontaxablePortionOfDistributionsAndConversionsDollars + f.endingBasisCarryforwardDollars !==
        f.totalBasisAvailableDollars
      ) {
        fail(
          `Form 8606 basis conservation failed: ${f.nontaxablePortionOfDistributionsAndConversionsDollars} + ${f.endingBasisCarryforwardDollars} !== ${f.totalBasisAvailableDollars}`
        );
      }
      if (
        f.nontaxablePortionOfDistributionsAndConversionsDollars +
          f.taxableIraDistributionsAdditionDollars !==
        f.totalDistributionsAndConversionsDollars
      ) {
        fail(
          `Form 8606 distribution conservation failed: ${f.nontaxablePortionOfDistributionsAndConversionsDollars} + ${f.taxableIraDistributionsAdditionDollars} !== ${f.totalDistributionsAndConversionsDollars}`
        );
      }
    }
  }

  // 4. Form 8938 asset counts & attachment -> FBAR warning
  if (form8938 !== undefined) {
    const inputAssetCount = input.form8938?.assets.length ?? 0;
    if (form8938.partIDepositAndCustodialCount + form8938.partIIOtherAssetsCount !== inputAssetCount) {
      fail('Form 8938 Part I + Part II asset counts must equal total input asset count');
    }
    if (form8938.isAttached && !form8938.requiresFbarWarning) {
      fail('Form 8938 attached must always set requiresFbarWarning === true');
    }
  }

  // 5. Form 1040 refund/owed exclusivity
  if (f1040.line34Overpaid !== 0 && f1040.line37AmountYouOwe !== 0) {
    fail('Form 1040 refund and amountOwed cannot both be non-zero');
  }
}

/**
 * Asserts Form 8938 threshold monotonicity:
 * - Increasing asset value never clears `isAttached` or `requiresFbarWarning`.
 * - Switching from abroad threshold down to domestic threshold never clears `isAttached`.
 */
export function assertForm8938ThresholdMonotonicity(
  input: TaxIRReturnInput,
  evaluateFn: Tier3EvaluateFn,
  bumpCents = 100_000
): void {
  const assets = input.form8938?.assets ?? [];
  if (assets.length === 0) return;

  const base = evaluateFn(input);
  const base8938 = base.forms.form8938;
  if (base8938 === undefined) return;

  const bumpedInput = TaxIRReturnInputSchema.parse({
    ...input,
    form8938: {
      ...input.form8938!,
      assets: [
        {
          ...assets[0]!,
          maxValueCents: cents(assets[0]!.maxValueCents + bumpCents),
          yearEndValueCents: cents(assets[0]!.yearEndValueCents + bumpCents),
        },
        ...assets.slice(1),
      ],
    },
  });
  const bumped8938 = evaluateFn(bumpedInput).forms.form8938!;
  if (base8938.isAttached && !bumped8938.isAttached) {
    fail('Increasing Form 8938 asset value cleared isAttached');
  }
  if (base8938.requiresFbarWarning && !bumped8938.requiresFbarWarning) {
    fail('Increasing Form 8938 asset value cleared requiresFbarWarning');
  }

  if (base8938.abroadThresholdApplied) {
    const domesticInput = TaxIRReturnInputSchema.parse({
      ...input,
      form8938: {
        ...input.form8938!,
        qualifiesAbroadThresholdInd: false,
      },
    });
    const domestic8938 = evaluateFn(domesticInput).forms.form8938!;
    if (base8938.isAttached && !domestic8938.isAttached) {
      fail('Tightening Form 8938 from abroad to domestic threshold cleared isAttached');
    }
  }
}

/**
 * Asserts array-shuffle order invariance & determinism across all Tier 3 arrays.
 */
export function assertTier3OrderInvariance(
  input: TaxIRReturnInput,
  evaluateFn: Tier3EvaluateFn
): void {
  const baseline = evaluateFn(input);
  const reversed = TaxIRReturnInputSchema.parse({
    ...input,
    dependents: [...input.dependents].reverse(),
    income: {
      ...input.income,
      w2: [...input.income.w2].reverse(),
      interest1099: [...input.income.interest1099].reverse(),
      dividends1099: [...input.income.dividends1099].reverse(),
    },
    ...(input.form2555 !== undefined ? { form2555: [...input.form2555].reverse() } : {}),
    ...(input.form1116 !== undefined
      ? {
          form1116: {
            ...input.form1116,
            baskets: [...input.form1116.baskets].reverse().map((b) => ({
              ...b,
              items: [...b.items].reverse(),
              priorCarryforwards: [...b.priorCarryforwards].reverse(),
            })),
          },
        }
      : {}),
    ...(input.form8938 !== undefined
      ? {
          form8938: {
            ...input.form8938,
            assets: [...input.form8938.assets].reverse(),
          },
        }
      : {}),
    ...(input.form8606 !== undefined ? { form8606: [...input.form8606].reverse() } : {}),
  });
  const shuffled = evaluateFn(reversed);

  if (JSON.stringify(baseline.forms) !== JSON.stringify(shuffled.forms)) {
    fail('Tier 3 output changed when unordered input arrays were reversed');
  }
}
