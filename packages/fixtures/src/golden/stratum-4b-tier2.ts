import {
  addCents,
  addDollars,
  addRational,
  bizRef,
  cents,
  centsFromBigInt,
  compareUtf16CodeUnits,
  employerRef,
  getRuleset,
  lotRef,
  maxDollars,
  minCents,
  minDollars,
  multiplyCentsByRateBps,
  multiplyDollarsByRateBpsToDollars,
  payerRef,
  rateBps,
  rational,
  rentalRef,
  roundCentsToDollars,
  roundRationalHalfUp,
  ScheduleERentalPropertySchema,
  SCHEMA_VERSION,
  subDollars,
  TaxIRReturnInputSchema,
  w2Ref,
  wholeDollars,
  wholeDollarsFromBigInt,
  ZERO_CENTS,
  ZERO_DOLLARS,
  type Cents,
  type Computed1099RSummaryTier1,
  type ComputedForm1040Tier0,
  type ComputedForm4868Tier2,
  type ComputedForm6251Tier2,
  type ComputedForm8582Tier2,
  type ComputedForm8889Tier1,
  type ComputedForm8949Tier1,
  type ComputedForm8959Tier2,
  type ComputedForm8960Tier2,
  type ComputedForm8995Tier1,
  type ComputedPass3DeductionsTier1,
  type ComputedSchedule1APartVTier1,
  type ComputedSchedule1Tier1,
  type ComputedSchedule2Tier1,
  type ComputedSchedule3Tier0,
  type ComputedSchedule8812Tier1,
  type ComputedScheduleATier1,
  type ComputedScheduleBTier0,
  type ComputedScheduleCTier1,
  type ComputedScheduleDTier1,
  type ComputedScheduleEPropertyTier2,
  type ComputedScheduleETier2,
  type ComputedScheduleSETier1,
  type FilingStatus,
  type FormId,
  type LintCode,
  type OwnerRole,
  type Rational,
  type ScheduleERentalProperty,
  type TaxComputationMethod,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
  type TaxYearRuleset,
  type WholeDollars,
} from '@taxir/core';
import {
  compute1099RTier1,
  computeForm8889Tier1,
  computeForm8949Tier1,
  computeForm8995Tier1,
  computePass3DeductionsTier1,
  computeQdcgtw,
  computeRegularTax,
  computeSchedule3Tier0,
  computeSchedule8812Tier1,
  computeScheduleCTier1,
  computeScheduleDTaxWorksheet,
  computeScheduleDTier1,
  computeScheduleSETier1,
} from '@taxir/calc';

/** Expected `$0`-tolerance snapshot for a Stratum 4b Tier 2 golden return. */
export interface Stratum4bExpectedSnapshot {
  readonly f1040: ComputedForm1040Tier0;
  readonly schedule1: ComputedSchedule1Tier1;
  readonly schedule2: ComputedSchedule2Tier1;
  readonly schedule3: ComputedSchedule3Tier0;
  readonly scheduleE: ComputedScheduleETier2;
  readonly form8582: ComputedForm8582Tier2;
  readonly form8959: ComputedForm8959Tier2;
  readonly form8960: ComputedForm8960Tier2;
  readonly form6251: ComputedForm6251Tier2;
  readonly form4868: ComputedForm4868Tier2;
  readonly attachedForms: readonly FormId[];
  readonly expectedTier2LintCodes: readonly LintCode[];
}

/** Curated Stratum 4b Tier 2 golden synthetic return (`docs/authority-and-verification.md` §2.4). */
export interface Stratum4bGoldenCase {
  readonly id: string;
  readonly stratum: '4b';
  readonly isPrimary: boolean;
  readonly taxYear: TaxYear;
  readonly title: string;
  readonly description: string;
  readonly authorityCitation: string;
  readonly input: TaxIRReturnInput;
  readonly expected: Stratum4bExpectedSnapshot;
}

/** Complete Tier 2 standalone reference evaluation result compatible with `ComputedFederalReturn.forms`. */
export interface Tier2ReferenceReturnResult {
  readonly taxYear: TaxYear;
  readonly filingStatus: FilingStatus;
  readonly forms: {
    readonly f1040: ComputedForm1040Tier0;
    readonly scheduleB: ComputedScheduleBTier0;
    readonly schedule1: ComputedSchedule1Tier1;
    readonly schedule2: ComputedSchedule2Tier1;
    readonly schedule3: ComputedSchedule3Tier0;
    readonly scheduleA: ComputedScheduleATier1;
    readonly schedule1APartV: ComputedSchedule1APartVTier1;
    readonly pass3: ComputedPass3DeductionsTier1;
    readonly scheduleC: ComputedScheduleCTier1;
    readonly scheduleSE: ComputedScheduleSETier1;
    readonly form8995: ComputedForm8995Tier1;
    readonly schedule8812: ComputedSchedule8812Tier1;
    readonly form8889: ComputedForm8889Tier1;
    readonly form1099R: Computed1099RSummaryTier1;
    readonly form8949: ComputedForm8949Tier1;
    readonly scheduleD: ComputedScheduleDTier1;
    readonly scheduleE: ComputedScheduleETier2;
    readonly form8582: ComputedForm8582Tier2;
    readonly form8959: ComputedForm8959Tier2;
    readonly form8960: ComputedForm8960Tier2;
    readonly form6251: ComputedForm6251Tier2;
    readonly form4868: ComputedForm4868Tier2;
  };
  readonly attachedForms: readonly FormId[];
  readonly tier2LintCodes: readonly LintCode[];
}

interface InternalScheduleEPropertyDetail {
  readonly property: ScheduleERentalProperty;
  readonly computed: ComputedScheduleEPropertyTier2;
  readonly isNonPassive: boolean;
  readonly isRoyalty: boolean;
  readonly vacationHomeLimitTriggered: boolean;
}

export interface ScheduleEReferenceDetail {
  readonly summary: ComputedScheduleETier2;
  readonly details: readonly InternalScheduleEPropertyDetail[];
}

export interface Form8582ReferenceDetail {
  readonly summary: ComputedForm8582Tier2;
  readonly netPassiveRentalForNiitDollars: WholeDollars;
  readonly netRoyaltiesForNiitDollars: WholeDollars;
}

function sumCents(values: readonly Cents[]): Cents {
  return values.length === 0 ? ZERO_CENTS : addCents(...values);
}

function sumPropertyExpensesBigInt(prop: ScheduleERentalProperty): bigint {
  return (
    BigInt(prop.advertisingCents) +
    BigInt(prop.autoAndTravelCents) +
    BigInt(prop.cleaningAndMaintenanceCents) +
    BigInt(prop.commissionsCents) +
    BigInt(prop.insuranceCents) +
    BigInt(prop.legalAndProfessionalCents) +
    BigInt(prop.managementFeesCents) +
    BigInt(prop.mortgageInterestPaidBanksCents) +
    BigInt(prop.otherInterestCents) +
    BigInt(prop.repairsCents) +
    BigInt(prop.suppliesCents) +
    BigInt(prop.taxesCents) +
    BigInt(prop.utilitiesCents) +
    BigInt(prop.priorYearContinuingDepreciationCents) +
    BigInt(prop.otherExpensesCents)
  );
}

/**
 * Pure reference evaluator for Schedule E Part I (Tier 2), implementing:
 * - Deterministic `rental_ref` sorting
 * - IRC § 280A(e) rental/personal-use day allocation and § 280A(c)(5) / § 280A(g) caps
 * - `> 3` direct property overflow PDF requirement (`scheduleEDirectPropertyLimit`).
 */
export function computeScheduleEReference(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear)
): ScheduleEReferenceDetail {
  const sortedRentals = [...input.income.scheduleERentals].sort((a, b) =>
    compareUtf16CodeUnits(a.rental_ref, b.rental_ref)
  );

  if (sortedRentals.length === 0) {
    return Object.freeze({
      summary: Object.freeze({
        isAttached: false,
        requiresOverflowStatementPdf: false,
        properties: Object.freeze([]),
        totalRentalNetBeforePalDollars: ZERO_DOLLARS,
      }),
      details: Object.freeze([]),
    });
  }

  const details: InternalScheduleEPropertyDetail[] = [];

  for (const prop of sortedRentals) {
    const isRoyalty = prop.propertyType === 'ROYALTIES';
    const isNonPassive = prop.realEstateProfessionalInd || isRoyalty;
    const rawExpensesCentsBig = sumPropertyExpensesBigInt(prop);

    const personalDays = prop.personalUseDays;
    const fairDays = prop.fairRentalDays;
    const totalDays = fairDays + personalDays;
    const tenPctFairDays = BigInt(fairDays) / 10n;
    const residenceThresholdDays = tenPctFairDays > 14n ? tenPctFairDays : 14n;
    const isResidenceUse = !isRoyalty && BigInt(personalDays) > residenceThresholdDays;

    let rentsReceivedDollars: WholeDollars;
    let totalExpensesIncludingDepreciationDollars: WholeDollars;
    let vacationHomeLimitTriggered = false;

    if (!isRoyalty && isResidenceUse && fairDays < 15) {
      // IRC § 280A(g): dwelling used as residence and rented fewer than 15 days
      rentsReceivedDollars = ZERO_DOLLARS;
      totalExpensesIncludingDepreciationDollars = ZERO_DOLLARS;
      vacationHomeLimitTriggered = prop.rentsReceivedCents > 0 || rawExpensesCentsBig > 0n;
    } else if (!isRoyalty && personalDays > 0 && totalDays > 0) {
      // IRC § 280A(e): allocate expenses between fair rental days and total days used
      rentsReceivedDollars = roundCentsToDollars(prop.rentsReceivedCents);
      const allocatedExpensesCents = centsFromBigInt(
        roundRationalHalfUp(rawExpensesCentsBig * BigInt(fairDays), BigInt(totalDays))
      );
      const allocatedExpensesDollars = roundCentsToDollars(allocatedExpensesCents);

      if (isResidenceUse) {
        // IRC § 280A(c)(5): deductible rental expenses cannot exceed gross rental income
        totalExpensesIncludingDepreciationDollars = minDollars(
          allocatedExpensesDollars,
          rentsReceivedDollars
        );
        vacationHomeLimitTriggered = true;
      } else {
        totalExpensesIncludingDepreciationDollars = allocatedExpensesDollars;
        vacationHomeLimitTriggered = true;
      }
    } else {
      rentsReceivedDollars = roundCentsToDollars(prop.rentsReceivedCents);
      totalExpensesIncludingDepreciationDollars = roundCentsToDollars(
        centsFromBigInt(rawExpensesCentsBig)
      );
    }

    const netIncomeOrLossBeforePalDollars = subDollars(
      rentsReceivedDollars,
      totalExpensesIncludingDepreciationDollars
    );
    const priorYearUnallowedLossDollars = roundCentsToDollars(prop.priorYearUnallowedLossCents);

    const computed: ComputedScheduleEPropertyTier2 = Object.freeze({
      rental_ref: prop.rental_ref,
      owner: prop.owner,
      propertyType: prop.propertyType,
      rentsReceivedDollars,
      totalExpensesIncludingDepreciationDollars,
      netIncomeOrLossBeforePalDollars,
      priorYearUnallowedLossDollars,
    });

    details.push(
      Object.freeze({
        property: prop,
        computed,
        isNonPassive,
        isRoyalty,
        vacationHomeLimitTriggered,
      })
    );
  }

  const properties = Object.freeze(details.map((d) => d.computed));
  const totalRentalNetBeforePalDollars = addDollars(
    ...properties.map((p) => p.netIncomeOrLossBeforePalDollars)
  );
  const directLimit = ruleset.passiveRental.scheduleEDirectPropertyLimit.value;

  return Object.freeze({
    summary: Object.freeze({
      isAttached: true,
      requiresOverflowStatementPdf: properties.length > directLimit,
      properties,
      totalRentalNetBeforePalDollars,
    }),
    details: Object.freeze(details),
  });
}

/**
 * Pure reference evaluator for Form 8582 Passive Activity Loss Limitations (Tier 2):
 * - Separates Real Estate Professional / Royalty non-passive items from passive rentals
 * - Evaluates IRC § 469(i) `$25,000` special allowance (`$100k–$150k` MAGI 50% phaseout)
 * - Enforces IRC § 469(i)(5) MFS rules (`$0` when lived together; `$12,500` over `$50k–$75k` when lived apart)
 * - Preserves `allowablePassiveLossDollars + suspendedPassiveLossCarryforwardOutDollars === totalPassiveLossPool`.
 */
export function computeForm8582Reference(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  schE: ScheduleEReferenceDetail,
  nonRentalNonPassiveAgiDollars: WholeDollars
): Form8582ReferenceDetail {
  const passiveRules = ruleset.passiveRental;
  const status = input.header.filingStatus;
  const returnPriorUnallowedDollars = roundCentsToDollars(
    input.passiveActivity?.priorYearUnallowedPassiveLossCents ?? ZERO_CENTS
  );

  let passiveGainsSum = ZERO_DOLLARS;
  let passiveLossesSum = ZERO_DOLLARS;
  let activePassiveNet = ZERO_DOLLARS;
  let activePriorUnallowed = ZERO_DOLLARS;
  let passivePriorPropertyUnallowed = ZERO_DOLLARS;
  let hasActivePassiveRental = false;
  let nonPassiveRealEstateNet = ZERO_DOLLARS;
  let nonPassiveRoyaltiesNet = ZERO_DOLLARS;

  let priorAbsorbedByFormerPassive = ZERO_DOLLARS;
  for (const detail of schE.details) {
    const net = detail.computed.netIncomeOrLossBeforePalDollars;
    const prior = detail.computed.priorYearUnallowedLossDollars;

    if (detail.isRoyalty) {
      nonPassiveRoyaltiesNet = addDollars(nonPassiveRoyaltiesNet, net);
      passivePriorPropertyUnallowed = addDollars(passivePriorPropertyUnallowed, prior);
      continue;
    }

    if (detail.property.realEstateProfessionalInd) {
      // IRC § 469(c)(7): Real estate professional rental activity is non-passive.
      // Any prior-year suspended passive loss on that property can still offset its current positive income.
      if (prior > 0 && net > 0) {
        const priorUsed = minDollars(prior, net);
        priorAbsorbedByFormerPassive = addDollars(priorAbsorbedByFormerPassive, priorUsed);
        nonPassiveRealEstateNet = addDollars(nonPassiveRealEstateNet, subDollars(net, priorUsed));
        const remainingPrior = subDollars(prior, priorUsed);
        if (remainingPrior > 0) {
          passivePriorPropertyUnallowed = addDollars(passivePriorPropertyUnallowed, remainingPrior);
        }
      } else {
        nonPassiveRealEstateNet = addDollars(nonPassiveRealEstateNet, net);
        passivePriorPropertyUnallowed = addDollars(passivePriorPropertyUnallowed, prior);
      }
      continue;
    }

    if (net >= 0) {
      passiveGainsSum = addDollars(passiveGainsSum, net);
    } else {
      passiveLossesSum = addDollars(
        passiveLossesSum,
        wholeDollarsFromBigInt(-BigInt(net))
      );
    }
    passivePriorPropertyUnallowed = addDollars(passivePriorPropertyUnallowed, prior);

    if (detail.property.activeParticipationInd) {
      hasActivePassiveRental = true;
      activePassiveNet = addDollars(activePassiveNet, net);
      activePriorUnallowed = addDollars(activePriorUnallowed, prior);
    }
  }

  const totalPriorUnallowedDollars = addDollars(
    passivePriorPropertyUnallowed,
    returnPriorUnallowedDollars
  );
  const passiveRentalNetBeforePal = subDollars(passiveGainsSum, passiveLossesSum);
  const totalPassiveLossPool = addDollars(passiveLossesSum, totalPriorUnallowedDollars);
  const overallPassiveNetAfterPrior = subDollars(passiveGainsSum, totalPassiveLossPool);

  if (hasActivePassiveRental) {
    activePriorUnallowed = addDollars(activePriorUnallowed, returnPriorUnallowedDollars);
  }
  const activeNetAfterPrior = subDollars(activePassiveNet, activePriorUnallowed);

  // Form 8582 Line 7 MAGI: AGI figured without passive loss or IRC § 469(c)(7) RE Pro loss
  const netNonPassiveSchE = addDollars(nonPassiveRealEstateNet, nonPassiveRoyaltiesNet);
  const nonPassiveIncomeForMagi = addDollars(
    maxDollars(ZERO_DOLLARS, nonPassiveRealEstateNet),
    nonPassiveRoyaltiesNet
  );
  const positivePassiveNetForMagi = maxDollars(ZERO_DOLLARS, overallPassiveNetAfterPrior);
  const modifiedAgiForPalDollars = maxDollars(
    ZERO_DOLLARS,
    addDollars(nonRentalNonPassiveAgiDollars, nonPassiveIncomeForMagi, positivePassiveNetForMagi)
  );

  const mfsLivedTogether =
    status === 'MFS' && !(input.passiveActivity?.mfsLivedApartAllYearInd ?? false);
  const statutoryAllowanceCap = mfsLivedTogether
    ? ZERO_DOLLARS
    : passiveRules.specialAllowanceByStatus[status].value;

  let phasedOutAllowance = ZERO_DOLLARS;
  if (statutoryAllowanceCap > 0) {
    const phaseoutStart = passiveRules.magiPhaseoutStartByStatus[status].value;
    const excessMagi = maxDollars(ZERO_DOLLARS, subDollars(modifiedAgiForPalDollars, phaseoutStart));
    const phaseoutReduction = multiplyDollarsByRateBpsToDollars(
      excessMagi,
      passiveRules.phaseoutRateBps.value
    );
    phasedOutAllowance = maxDollars(
      ZERO_DOLLARS,
      subDollars(statutoryAllowanceCap, phaseoutReduction)
    );
  }

  const specialAllowanceEligible =
    hasActivePassiveRental && activeNetAfterPrior < 0 && overallPassiveNetAfterPrior < 0;
  const specialAllowanceMaxDollars = specialAllowanceEligible ? phasedOutAllowance : ZERO_DOLLARS;

  let specialAllowanceAllowedDollars = ZERO_DOLLARS;
  if (specialAllowanceMaxDollars > 0) {
    const activeLossMag = wholeDollarsFromBigInt(-BigInt(activeNetAfterPrior));
    const overallLossMag = wholeDollarsFromBigInt(-BigInt(overallPassiveNetAfterPrior));
    specialAllowanceAllowedDollars = minDollars(
      minDollars(activeLossMag, overallLossMag),
      specialAllowanceMaxDollars
    );
  }

  let allowablePassiveLossDollars = ZERO_DOLLARS;
  let suspendedPassiveLossCarryforwardOutDollars = ZERO_DOLLARS;
  let netPassiveAfterPal = passiveGainsSum;

  if (totalPassiveLossPool > 0) {
    if (passiveGainsSum >= totalPassiveLossPool) {
      allowablePassiveLossDollars = totalPassiveLossPool;
      suspendedPassiveLossCarryforwardOutDollars = ZERO_DOLLARS;
      netPassiveAfterPal = subDollars(passiveGainsSum, totalPassiveLossPool);
    } else {
      allowablePassiveLossDollars = addDollars(passiveGainsSum, specialAllowanceAllowedDollars);
      suspendedPassiveLossCarryforwardOutDollars = subDollars(
        totalPassiveLossPool,
        allowablePassiveLossDollars
      );
      netPassiveAfterPal = wholeDollarsFromBigInt(-BigInt(specialAllowanceAllowedDollars));
    }
  }

  const priorYearUnallowedPassiveLossAppliedDollars = addDollars(
    priorAbsorbedByFormerPassive,
    minDollars(totalPriorUnallowedDollars, allowablePassiveLossDollars)
  );
  const netScheduleEToSchedule1Line5Dollars = addDollars(netPassiveAfterPal, netNonPassiveSchE);
  const isAttached =
    passiveLossesSum > 0 || totalPriorUnallowedDollars > 0 || priorAbsorbedByFormerPassive > 0;

  return Object.freeze({
    summary: Object.freeze({
      isAttached,
      totalRentalNetBeforePalDollars: schE.summary.totalRentalNetBeforePalDollars,
      priorYearUnallowedPassiveLossAppliedDollars,
      modifiedAgiForPalDollars,
      specialAllowanceMaxDollars,
      specialAllowanceAllowedDollars,
      allowablePassiveLossDollars,
      suspendedPassiveLossCarryforwardOutDollars,
      netScheduleEToSchedule1Line5Dollars,
    }),
    netPassiveRentalForNiitDollars: netPassiveAfterPal,
    netRoyaltiesForNiitDollars: nonPassiveRoyaltiesNet,
  });
}

/**
 * Pure reference evaluator for Form 8959 Additional Medicare Tax (0.9%, IRC § 3101(b)(2) / § 1401(b)(2))
 * including Part V Line 24 Excess Box 6 Medicare Tax Withholding Credit -> Form 1040 Line 25c.
 */
export function computeForm8959Reference(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  scheduleSE: ComputedScheduleSETier1
): ComputedForm8959Tier2 {
  const medRules = ruleset.additionalMedicareTax;
  const status = input.header.filingStatus;
  const filingThresholdDollars = medRules.thresholdByStatus[status].value;
  const rateBpsVal = medRules.rateBps.value;
  const regMedicareRateBps = ruleset.payroll.medicareEmployeeRateBps.value;

  const w2MedicareWagesCents = sumCents(input.income.w2.map((w) => w.box5MedicareWagesCents));
  const w2MedicareWagesDollars = roundCentsToDollars(w2MedicareWagesCents);
  const excessW2WagesDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(w2MedicareWagesDollars, filingThresholdDollars)
  );
  const additionalMedicareTaxOnWagesDollars = multiplyDollarsByRateBpsToDollars(
    excessW2WagesDollars,
    rateBpsVal
  );

  const netSeEarningsDollars = scheduleSE.netSelfEmploymentEarningsDollars;
  const remainingThresholdForSeDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(filingThresholdDollars, w2MedicareWagesDollars)
  );
  const excessSeEarningsDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(netSeEarningsDollars, remainingThresholdForSeDollars)
  );
  const additionalMedicareTaxOnSeDollars = multiplyDollarsByRateBpsToDollars(
    excessSeEarningsDollars,
    rateBpsVal
  );

  const totalAdditionalMedicareTaxLine18Dollars = addDollars(
    additionalMedicareTaxOnWagesDollars,
    additionalMedicareTaxOnSeDollars
  );

  const box6WithheldDollars = roundCentsToDollars(
    sumCents(input.income.w2.map((w) => w.box6MedicareTaxWithheldCents))
  );
  const regularMedicareTaxDollars = multiplyDollarsByRateBpsToDollars(
    w2MedicareWagesDollars,
    regMedicareRateBps
  );
  const excessBox6MedicareWithholdingCreditLine24Dollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(box6WithheldDollars, regularMedicareTaxDollars)
  );

  const combinedMedicareBase = addDollars(w2MedicareWagesDollars, netSeEarningsDollars);
  const isAttached =
    w2MedicareWagesDollars > filingThresholdDollars ||
    (netSeEarningsDollars > 0 && combinedMedicareBase > filingThresholdDollars) ||
    totalAdditionalMedicareTaxLine18Dollars > 0 ||
    excessBox6MedicareWithholdingCreditLine24Dollars > 0;

  return Object.freeze({
    isAttached,
    filingThresholdDollars,
    w2MedicareWagesDollars,
    additionalMedicareTaxOnWagesDollars,
    netSeEarningsDollars,
    remainingThresholdForSeDollars,
    additionalMedicareTaxOnSeDollars,
    totalAdditionalMedicareTaxLine18Dollars,
    excessBox6MedicareWithholdingCreditLine24Dollars,
  });
}

/**
 * Pure reference evaluator for Form 8960 Net Investment Income Tax (3.8%, IRC § 1411).
 * Note: QSS threshold is `$250,000` (matching MFJ), distinct from Form 8959 QSS `$200,000`.
 */
export function computeForm8960Reference(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  agiDollars: WholeDollars,
  taxableInterestDollars: WholeDollars,
  ordinaryDividendsDollars: WholeDollars,
  line7aCapitalGainOrLossDollars: WholeDollars,
  netPassiveRentalAndRoyaltiesDollars: WholeDollars
): ComputedForm8960Tier2 {
  const niitRules = ruleset.niit;
  const filingThresholdDollars = niitRules.thresholdByStatus[input.header.filingStatus].value;

  const grossNiiDollars = addDollars(
    taxableInterestDollars,
    ordinaryDividendsDollars,
    line7aCapitalGainOrLossDollars,
    netPassiveRentalAndRoyaltiesDollars
  );
  const invExpensesDollars = roundCentsToDollars(
    input.niit?.investmentExpensesAllocableToNiiCents ?? ZERO_CENTS
  );
  const netInvestmentIncomeDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(grossNiiDollars, invExpensesDollars)
  );

  const form2555AddBackDollars = roundCentsToDollars(
    input.niit?.form2555ExcludedForeignIncomeCents ?? ZERO_CENTS
  );
  const magiWithForm2555AddBackDollars = maxDollars(
    ZERO_DOLLARS,
    addDollars(agiDollars, form2555AddBackDollars)
  );
  const excessMagiOverThresholdDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(magiWithForm2555AddBackDollars, filingThresholdDollars)
  );
  const taxableNiiBaseDollars = minDollars(
    netInvestmentIncomeDollars,
    excessMagiOverThresholdDollars
  );
  const netInvestmentIncomeTaxLine17Dollars = multiplyDollarsByRateBpsToDollars(
    taxableNiiBaseDollars,
    niitRules.rateBps.value
  );

  const isAttached =
    netInvestmentIncomeTaxLine17Dollars > 0 ||
    (magiWithForm2555AddBackDollars > filingThresholdDollars && netInvestmentIncomeDollars > 0);

  return Object.freeze({
    isAttached,
    filingThresholdDollars,
    netInvestmentIncomeDollars,
    magiWithForm2555AddBackDollars,
    excessMagiOverThresholdDollars,
    taxableNiiBaseDollars,
    netInvestmentIncomeTaxLine17Dollars,
  });
}

function computeAmtBracketsExact(
  amountDollars: WholeDollars,
  rate28ThresholdDollars: WholeDollars,
  rate26Bps: number,
  rate28Bps: number
): Rational {
  if (amountDollars <= 0) {
    return rational(0n, 1n);
  }
  const slice26 = minDollars(amountDollars, rate28ThresholdDollars);
  const slice28 = subDollars(amountDollars, slice26);
  const taxNum = BigInt(slice26) * BigInt(rate26Bps) + BigInt(slice28) * BigInt(rate28Bps);
  return rational(taxNum, 10_000n);
}

/**
 * Pure reference evaluator for Form 6251 Core Alternative Minimum Tax (AMT, IRC §§ 55–59),
 * implementing:
 * - SALT (Schedule A Line 5e) or Standard Deduction add-back (Line 2a)
 * - Private Activity Bond interest add-back (1099-INT Box 9, Line 2g)
 * - Core AMT adjustments (e.g. ISO Line 2i) and prior-year tax refund subtraction
 * - MFS AMTI add-back per IRC § 55(d)(2)
 * - OBBBA 50% exemption phaseout (`$500k` / `$1M`) vs TY 2025 25% (`$626,350` / `$1,252,700`)
 * - Form 6251 Part III preferential capital gains rate ceiling (Lines 12–40).
 */
export function computeForm6251Reference(params: {
  readonly input: TaxIRReturnInput;
  readonly ruleset: TaxYearRuleset;
  readonly agiDollars: WholeDollars;
  readonly pass3: ComputedPass3DeductionsTier1;
  readonly regularTaxLine16Dollars: WholeDollars;
  readonly qualifiedDividendsDollars: WholeDollars;
  readonly scheduleD: ComputedScheduleDTier1;
  readonly line7aCapGainDollars: WholeDollars;
}): ComputedForm6251Tier2 {
  const {
    input,
    ruleset,
    agiDollars,
    pass3,
    regularTaxLine16Dollars,
    qualifiedDividendsDollars,
    scheduleD,
    line7aCapGainDollars,
  } = params;

  const amtRules = ruleset.amt;
  const status = input.header.filingStatus;

  const regularTaxableIncomeUnflooredDollars = subDollars(
    agiDollars,
    pass3.line14TotalDeductionsDollars
  );

  // Form 6251 Line 2a: SALT from Schedule A if itemizing, or Standard Deduction (IRC § 56(b)(1)(E))
  const saltAddBackDollars =
    pass3.selectedMethod === 'ITEMIZED'
      ? pass3.scheduleA.deductibleSaltDollars
      : pass3.line12eDeductionDollars;

  // IRC § 56(b)(1)(F): IRC § 68 overall limitation does not apply for AMT purposes
  const sec68RestoreDollars =
    pass3.selectedMethod === 'ITEMIZED' ? pass3.scheduleA.sec68ReductionDollars : ZERO_DOLLARS;

  const privateActivityBondInterestDollars = roundCentsToDollars(
    sumCents(input.income.interest1099.map((i) => i.box9SpecifiedPrivateActivityBondInterestCents))
  );
  const otherAmtAdjustmentsDollars = roundCentsToDollars(
    input.amt?.otherAmtAdjustmentsCents ?? ZERO_CENTS
  );
  const priorRefundSubtractionDollars = roundCentsToDollars(
    input.amt?.priorYearTaxRefundIncludedInIncomeCents ?? ZERO_CENTS
  );

  const amtiBeforeMfsAddBackDollars = subDollars(
    addDollars(
      regularTaxableIncomeUnflooredDollars,
      saltAddBackDollars,
      privateActivityBondInterestDollars,
      otherAmtAdjustmentsDollars
    ),
    addDollars(priorRefundSubtractionDollars, sec68RestoreDollars)
  );

  const exemptionBeforePhaseoutDollars = amtRules.exemptionByStatus[status].value;
  const phaseoutThreshold = amtRules.phaseoutThresholdByStatus[status].value;
  const phaseoutRateBps = amtRules.phaseoutRateBps.value;

  let mfsAddBackDollars = ZERO_DOLLARS;
  if (status === 'MFS') {
    const mfsFullPhaseoutCutoff = wholeDollarsFromBigInt(
      BigInt(phaseoutThreshold) +
        roundRationalHalfUp(BigInt(exemptionBeforePhaseoutDollars) * 10_000n, BigInt(phaseoutRateBps))
    );
    const excessOverCutoff = maxDollars(
      ZERO_DOLLARS,
      subDollars(amtiBeforeMfsAddBackDollars, mfsFullPhaseoutCutoff)
    );
    if (excessOverCutoff > 0) {
      mfsAddBackDollars = minDollars(
        exemptionBeforePhaseoutDollars,
        multiplyDollarsByRateBpsToDollars(excessOverCutoff, phaseoutRateBps)
      );
    }
  }

  const amtiDollars = addDollars(amtiBeforeMfsAddBackDollars, mfsAddBackDollars);

  const excessOverPhaseout = maxDollars(ZERO_DOLLARS, subDollars(amtiDollars, phaseoutThreshold));
  const exemptionPhaseoutReductionDollars = minDollars(
    exemptionBeforePhaseoutDollars,
    multiplyDollarsByRateBpsToDollars(excessOverPhaseout, phaseoutRateBps)
  );
  const allowableExemptionDollars = subDollars(
    exemptionBeforePhaseoutDollars,
    exemptionPhaseoutReductionDollars
  );

  const amtTaxableExcessDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(amtiDollars, allowableExemptionDollars)
  );

  const rate28Thresh = amtRules.rate28ThresholdByStatus[status].value;
  const rate26Bps = amtRules.rate26Bps.value;
  const rate28Bps = amtRules.rate28Bps.value;

  const line39RegularAmtExact = computeAmtBracketsExact(
    amtTaxableExcessDollars,
    rate28Thresh,
    rate26Bps,
    rate28Bps
  );
  const line39RegularAmtDollars = wholeDollarsFromBigInt(
    roundRationalHalfUp(line39RegularAmtExact.num, line39RegularAmtExact.den)
  );

  const netCapGainDollars = scheduleD.isAttached
    ? minDollars(
        maxDollars(ZERO_DOLLARS, scheduleD.netLongTermGainOrLossDollars),
        maxDollars(ZERO_DOLLARS, scheduleD.combinedNetGainOrLossDollars)
      )
    : maxDollars(ZERO_DOLLARS, line7aCapGainDollars);
  const totalPrefDollars = addDollars(qualifiedDividendsDollars, netCapGainDollars);

  let tentativeMinimumTaxDollars = line39RegularAmtDollars;
  let usedPartIIIPreferentialRates = false;

  if (amtTaxableExcessDollars > 0 && totalPrefDollars > 0) {
    usedPartIIIPreferentialRates = true;
    const sec1250Dollars = scheduleD.isAttached
      ? minDollars(netCapGainDollars, scheduleD.unrecapturedSec1250GainDollars)
      : ZERO_DOLLARS;
    const collectibles28Dollars = scheduleD.isAttached
      ? minDollars(netCapGainDollars, scheduleD.collectibles28PctGainDollars)
      : ZERO_DOLLARS;
    const total25And28Dollars = minDollars(
      netCapGainDollars,
      addDollars(sec1250Dollars, collectibles28Dollars)
    );
    const pool01520Dollars = subDollars(totalPrefDollars, total25And28Dollars);

    const line15Dollars = totalPrefDollars;
    const line16Dollars = minDollars(amtTaxableExcessDollars, line15Dollars);
    const line17Dollars = subDollars(amtTaxableExcessDollars, line16Dollars);
    const line18Exact = computeAmtBracketsExact(line17Dollars, rate28Thresh, rate26Bps, rate28Bps);

    const qdcgtwThresh = ruleset.qdcgtw[status];
    const regularTiFloored = maxDollars(ZERO_DOLLARS, regularTaxableIncomeUnflooredDollars);
    const line20OrdinaryDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(regularTiFloored, pool01520Dollars)
    );
    const line21ZeroRoom = maxDollars(
      ZERO_DOLLARS,
      subDollars(qdcgtwThresh.zeroRateCeilingDollars, line20OrdinaryDollars)
    );
    const line22CapGainPool = minDollars(amtTaxableExcessDollars, pool01520Dollars);
    const line23TaxedAt0 = minDollars(line21ZeroRoom, line22CapGainPool);
    const line24RemAfter0 = subDollars(line22CapGainPool, line23TaxedAt0);

    const line27OrdBase = maxDollars(
      ZERO_DOLLARS,
      subDollars(regularTiFloored, totalPrefDollars)
    );
    const line28Sum = addDollars(line21ZeroRoom, line27OrdBase);
    const line29Room15 = maxDollars(
      ZERO_DOLLARS,
      subDollars(qdcgtwThresh.fifteenRateCeilingDollars, line28Sum)
    );
    const line30TaxedAt15 = minDollars(line24RemAfter0, line29Room15);
    const line31Tax15Exact = rational(BigInt(line30TaxedAt15) * 15n, 100n);

    const line32Sum = addDollars(line23TaxedAt0, line30TaxedAt15);
    const line33TaxedAt20 =
      line32Sum === amtTaxableExcessDollars
        ? ZERO_DOLLARS
        : maxDollars(ZERO_DOLLARS, subDollars(line22CapGainPool, line32Sum));
    const line34Tax20Exact = rational(BigInt(line33TaxedAt20) * 20n, 100n);

    let line37Tax25Exact = rational(0n, 1n);
    if (sec1250Dollars > 0 && line32Sum !== amtTaxableExcessDollars) {
      const line35Sum = addDollars(line17Dollars, line32Sum, line33TaxedAt20);
      const line36TaxedAt25 = minDollars(
        sec1250Dollars,
        maxDollars(ZERO_DOLLARS, subDollars(amtTaxableExcessDollars, line35Sum))
      );
      line37Tax25Exact = rational(
        BigInt(line36TaxedAt25) * BigInt(ruleset.capitalGains.unrecapturedSec1250RateBps.value),
        10_000n
      );
    }

    const line38Exact = addRational(
      addRational(line18Exact, line31Tax15Exact),
      addRational(line34Tax20Exact, line37Tax25Exact)
    );
    const line38Dollars = wholeDollarsFromBigInt(
      roundRationalHalfUp(line38Exact.num, line38Exact.den)
    );
    tentativeMinimumTaxDollars = minDollars(line38Dollars, line39RegularAmtDollars);
  }

  const regularTaxForAmtComparisonDollars = regularTaxLine16Dollars;
  const amtTaxLine11Dollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(tentativeMinimumTaxDollars, regularTaxForAmtComparisonDollars)
  );

  const isAttached =
    amtTaxLine11Dollars > 0 ||
    privateActivityBondInterestDollars > 0 ||
    otherAmtAdjustmentsDollars !== 0 ||
    priorRefundSubtractionDollars > 0 ||
    (pass3.selectedMethod === 'ITEMIZED' && saltAddBackDollars > 0);

  return Object.freeze({
    isAttached,
    regularTaxableIncomeUnflooredDollars,
    saltAddBackDollars,
    privateActivityBondInterestDollars,
    otherAmtAdjustmentsDollars,
    amtiBeforeMfsAddBackDollars,
    mfsAddBackDollars,
    amtiDollars,
    exemptionBeforePhaseoutDollars,
    exemptionPhaseoutReductionDollars,
    allowableExemptionDollars,
    amtTaxableExcessDollars,
    tentativeMinimumTaxDollars,
    regularTaxForAmtComparisonDollars,
    amtTaxLine11Dollars,
    usedPartIIIPreferentialRates,
  });
}

/**
 * Pure reference evaluator for Form 4868 Application for Automatic Extension of Time To File.
 */
export function computeForm4868Reference(
  input: TaxIRReturnInput,
  totalTaxLine24Dollars: WholeDollars,
  preExtensionPaymentsDollars: WholeDollars
): ComputedForm4868Tier2 {
  const ext = input.extension4868;
  const payingCents = ext?.amountPaidWithExtensionCents ?? input.payments.extensionPaymentCents;
  const outOfCountryOnDueDateInd = Boolean(ext?.outOfCountryOnDueDateInd);
  const isAttached =
    Boolean(ext?.requestingExtensionInd) ||
    outOfCountryOnDueDateInd ||
    payingCents > 0 ||
    ext?.estimatedTotalTaxLiabilityCents !== undefined;

  if (!isAttached) {
    return Object.freeze({
      isAttached: false,
      estimatedTotalTaxDollars: ZERO_DOLLARS,
      totalPaymentsDollars: ZERO_DOLLARS,
      balanceDueDollars: ZERO_DOLLARS,
      amountPayingWithExtensionDollars: ZERO_DOLLARS,
      outOfCountryOnDueDateInd: false,
    });
  }

  const estimatedTotalTaxDollars =
    ext?.estimatedTotalTaxLiabilityCents !== undefined
      ? roundCentsToDollars(ext.estimatedTotalTaxLiabilityCents)
      : totalTaxLine24Dollars;

  const balanceDueDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(estimatedTotalTaxDollars, preExtensionPaymentsDollars)
  );
  const amountPayingWithExtensionDollars = roundCentsToDollars(payingCents);

  return Object.freeze({
    isAttached,
    estimatedTotalTaxDollars,
    totalPaymentsDollars: preExtensionPaymentsDollars,
    balanceDueDollars,
    amountPayingWithExtensionDollars,
    outOfCountryOnDueDateInd,
  });
}

/**
 * Pure reference Tier 2 diagnostic lint evaluator matching the `OTHER_LINT_CODES`
 * Tier 2 codes in `packages/core/src/contracts/wave1.ts`.
 */
export function evaluateTier2LintReference(params: {
  readonly input: TaxIRReturnInput;
  readonly ruleset: TaxYearRuleset;
  readonly schE: ScheduleEReferenceDetail;
  readonly form8582: ComputedForm8582Tier2;
  readonly form8959: ComputedForm8959Tier2;
  readonly form8960: ComputedForm8960Tier2;
  readonly form6251: ComputedForm6251Tier2;
  readonly scheduleA: ComputedScheduleATier1;
}): readonly LintCode[] {
  const { input, ruleset, schE, form8582, form8959, form8960, form6251, scheduleA } = params;
  const codes: LintCode[] = [];

  if (form8582.suspendedPassiveLossCarryforwardOutDollars > 0) {
    codes.push('INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD');
  }
  if (schE.details.some((d) => d.vacationHomeLimitTriggered)) {
    codes.push('WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT');
  }
  if (schE.details.some((d) => d.property.realEstateProfessionalInd)) {
    codes.push('WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED');
  }
  if (
    input.header.filingStatus === 'QSS' &&
    form8959.isAttached &&
    form8959.totalAdditionalMedicareTaxLine18Dollars > 0
  ) {
    codes.push('INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED');
  }
  if (
    input.header.filingStatus === 'QSS' &&
    form8960.isAttached &&
    form8960.netInvestmentIncomeTaxLine17Dollars > 0
  ) {
    codes.push('INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED');
  }
  if (
    scheduleA.isAttached &&
    scheduleA.effectiveSaltCapDollars < ruleset.scheduleA.saltBaseCapByStatus[input.header.filingStatus].value &&
    scheduleA.totalSaltPaidDollars > scheduleA.effectiveSaltCapDollars
  ) {
    codes.push('INFO_SALT_CAP_PHASEOUT_APPLIED');
  }
  if (
    form6251.amtTaxLine11Dollars > 0 &&
    form6251.saltAddBackDollars > 0 &&
    scheduleA.isAttached
  ) {
    codes.push('INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED');
  }

  return Object.freeze(codes);
}

/**
 * End-to-end standalone Tier 0 + Tier 1 + Tier 2 pure reference evaluator composing
 * existing `@taxir/calc` Tier 0/1 form engines with the Tier 2 reference evaluators.
 */
export function evaluateTier2ReferenceReturn(
  rawInput: TaxIRReturnInputRaw | TaxIRReturnInput
): Tier2ReferenceReturnResult {
  const input = TaxIRReturnInputSchema.parse(rawInput);
  const ruleset = getRuleset(input.taxYear);
  const roundingMode = 'irs_whole_dollar' as const;

  const line1aWages = roundCentsToDollars(sumCents(input.income.w2.map((w) => w.box1WagesCents)));
  const line2aTaxExemptInterest = roundCentsToDollars(
    addCents(
      sumCents(input.income.interest1099.map((i) => i.box8TaxExemptInterestCents)),
      sumCents(input.income.dividends1099.map((d) => d.box12ExemptInterestDividendsCents))
    )
  );
  const line2bTaxableInterest = roundCentsToDollars(
    sumCents(
      input.income.interest1099.map((i) =>
        addCents(i.box1InterestIncomeCents, i.box3UsSavingsBondsTreasuryCents)
      )
    )
  );
  const earlyWithdrawalPenaltyDollars = roundCentsToDollars(
    sumCents(input.income.interest1099.map((i) => i.box2EarlyWithdrawalPenaltyCents))
  );
  const line3aQualifiedDividends = roundCentsToDollars(
    sumCents(input.income.dividends1099.map((d) => d.box1bQualifiedDividendsCents))
  );
  const line3bOrdinaryDividends = roundCentsToDollars(
    sumCents(input.income.dividends1099.map((d) => d.box1aOrdinaryDividendsCents))
  );
  const divCapGainDistOnly = roundCentsToDollars(
    sumCents(input.income.dividends1099.map((d) => d.box2aTotalCapitalGainDistributionsCents))
  );

  const form1099R = compute1099RTier1(input, roundingMode);
  const form8949Result = computeForm8949Tier1(input, ruleset);
  const initialSchD = computeScheduleDTier1(input, ruleset, form8949Result.summary);
  const line7aCapitalGainDistributions = initialSchD.isAttached
    ? initialSchD.form1040Line7aCapitalGainOrLossDollars
    : divCapGainDistOnly;

  const scheduleC = computeScheduleCTier1(input, ruleset);
  const scheduleSE = computeScheduleSETier1(input, ruleset, scheduleC);
  const form8889 = computeForm8889Tier1(input, ruleset);

  const nonRentalAdjustments = addDollars(
    form8889.deductibleHsaContributionDollars,
    scheduleSE.halfSeDeductionDollars,
    scheduleSE.sepContributionDeductionDollars,
    scheduleSE.seHealthInsuranceDeductionDollars,
    earlyWithdrawalPenaltyDollars
  );
  const nonRentalIncome = addDollars(
    line1aWages,
    line2bTaxableInterest,
    line3bOrdinaryDividends,
    form1099R.line4bTaxableIraDistributionsDollars,
    form1099R.line5bTaxablePensionsAnnuitiesDollars,
    line7aCapitalGainDistributions,
    scheduleC.totalNetProfitOrLossDollars,
    form8889.taxableDistributionsDollars
  );
  const nonRentalAgi = subDollars(nonRentalIncome, nonRentalAdjustments);

  const schEDetail = computeScheduleEReference(input, ruleset);
  const f8582Detail = computeForm8582Reference(input, ruleset, schEDetail, nonRentalAgi);

  const sch1Line5 = f8582Detail.summary.netScheduleEToSchedule1Line5Dollars;
  const sch1Line10 = addDollars(
    scheduleC.totalNetProfitOrLossDollars,
    sch1Line5,
    form8889.taxableDistributionsDollars
  );
  const sch1Attached =
    scheduleC.isAttached ||
    sch1Line5 !== 0 ||
    form8889.taxableDistributionsDollars > 0 ||
    nonRentalAdjustments > 0;

  const schedule1: ComputedSchedule1Tier1 = Object.freeze({
    isAttached: sch1Attached,
    line3BusinessIncomeOrLossDollars: scheduleC.totalNetProfitOrLossDollars,
    line5RentalRealEstateRoyaltiesDollars: sch1Line5,
    line8dForeignEarnedIncomeExclusionDollars: ZERO_DOLLARS,
    line8fTaxableHsaDistributionsDollars: form8889.taxableDistributionsDollars,
    line10TotalAdditionalIncomeDollars: sch1Line10,
    line13HsaDeductionDollars: form8889.deductibleHsaContributionDollars,
    line15DeductiblePartOfSeTaxDollars: scheduleSE.halfSeDeductionDollars,
    line16SepSimpleQualifiedPlansDollars: scheduleSE.sepContributionDeductionDollars,
    line17SelfEmployedHealthInsuranceDollars: scheduleSE.seHealthInsuranceDeductionDollars,
    line18EarlyWithdrawalPenaltyDollars: earlyWithdrawalPenaltyDollars,
    line24jForeignHousingDeductionDollars: ZERO_DOLLARS,
    line26TotalAdjustmentsDollars: nonRentalAdjustments,
  });

  const line9TotalIncome = addDollars(
    line1aWages,
    line2bTaxableInterest,
    line3bOrdinaryDividends,
    form1099R.line4bTaxableIraDistributionsDollars,
    form1099R.line5bTaxablePensionsAnnuitiesDollars,
    line7aCapitalGainDistributions,
    sch1Line10
  );
  const line10AdjustmentsToIncome = nonRentalAdjustments;
  const line11AdjustedGrossIncome = subDollars(line9TotalIncome, line10AdjustmentsToIncome);

  const dependentEarnedIncome = addDollars(
    line1aWages,
    maxDollars(
      ZERO_DOLLARS,
      subDollars(scheduleC.totalNetProfitOrLossDollars, scheduleSE.halfSeDeductionDollars)
    )
  );
  const qbiNetCapGain = addDollars(
    line3aQualifiedDividends,
    initialSchD.isAttached
      ? minDollars(
          maxDollars(ZERO_DOLLARS, initialSchD.netLongTermGainOrLossDollars),
          maxDollars(ZERO_DOLLARS, initialSchD.combinedNetGainOrLossDollars)
        )
      : maxDollars(ZERO_DOLLARS, line7aCapitalGainDistributions)
  );

  const pass3 = computePass3DeductionsTier1({
    input,
    ruleset,
    agiDollars: line11AdjustedGrossIncome,
    magiDollars: line11AdjustedGrossIncome,
    earnedIncomeDollars: dependentEarnedIncome,
    computeQbiDeduction: (tiBeforeQbi) =>
      computeForm8995Tier1(input, ruleset, scheduleC, scheduleSE, tiBeforeQbi, qbiNetCapGain)
        .qbiDeductionDollars,
  });

  const tiBeforeQbi = maxDollars(
    ZERO_DOLLARS,
    subDollars(
      line11AdjustedGrossIncome,
      addDollars(
        pass3.line12eDeductionDollars,
        pass3.line12fNonItemizerCharitableDollars,
        pass3.line13aSchedule1APartVDollars
      )
    )
  );
  const form8995 = computeForm8995Tier1(
    input,
    ruleset,
    scheduleC,
    scheduleSE,
    tiBeforeQbi,
    qbiNetCapGain
  );

  const unflooredTaxableIncome = subDollars(
    line11AdjustedGrossIncome,
    pass3.line14TotalDeductionsDollars
  );
  const line15TaxableIncome = maxDollars(ZERO_DOLLARS, unflooredTaxableIncome);

  const finalSchD = computeScheduleDTier1(input, ruleset, form8949Result.summary, {
    unflooredTaxableIncomeDollars: unflooredTaxableIncome,
  });

  const qdcgtwCapGain = finalSchD.isAttached
    ? minDollars(
        maxDollars(ZERO_DOLLARS, finalSchD.netLongTermGainOrLossDollars),
        maxDollars(ZERO_DOLLARS, finalSchD.combinedNetGainOrLossDollars)
      )
    : maxDollars(ZERO_DOLLARS, line7aCapitalGainDistributions);
  const hasPreferentialIncome =
    line15TaxableIncome > 0 && (line3aQualifiedDividends > 0 || qdcgtwCapGain > 0);

  let line16Tax = ZERO_DOLLARS;
  let taxComputationMethod: TaxComputationMethod = 'TAX_TABLE';

  if (line15TaxableIncome > 0 && finalSchD.requiresScheduleDTaxWorksheet) {
    const ws = computeScheduleDTaxWorksheet({
      taxableIncomeDollars: line15TaxableIncome,
      qualifiedDividendsDollars: line3aQualifiedDividends,
      scheduleDLine15Dollars: finalSchD.netLongTermGainOrLossDollars,
      scheduleDLine16Dollars: finalSchD.combinedNetGainOrLossDollars,
      scheduleDLine18Dollars: finalSchD.collectibles28PctGainDollars,
      scheduleDLine19Dollars: finalSchD.unrecapturedSec1250GainDollars,
      filingStatus: input.header.filingStatus,
      ruleset,
    });
    line16Tax = ws.line47FinalTaxDollars;
    taxComputationMethod = 'SCHEDULE_D_TAX_WORKSHEET';
  } else if (hasPreferentialIncome) {
    const qdcgtw = computeQdcgtw({
      taxableIncomeDollars: line15TaxableIncome,
      qualifiedDividendsDollars: line3aQualifiedDividends,
      capitalGainDistributionsDollars: qdcgtwCapGain,
      filingStatus: input.header.filingStatus,
      ruleset,
    });
    line16Tax = qdcgtw.line25FinalTaxDollars;
    taxComputationMethod = 'QDCGTW';
  } else {
    const reg = computeRegularTax(line15TaxableIncome, input.header.filingStatus, ruleset);
    line16Tax = reg.taxDollars;
    taxComputationMethod = reg.method;
  }

  // Pass 5 + Pass 6 Tier 2 Surtaxes & AMT
  const form6251 = computeForm6251Reference({
    input,
    ruleset,
    agiDollars: line11AdjustedGrossIncome,
    pass3,
    regularTaxLine16Dollars: line16Tax,
    qualifiedDividendsDollars: line3aQualifiedDividends,
    scheduleD: finalSchD.summary,
    line7aCapGainDollars: line7aCapitalGainDistributions,
  });

  const line17Schedule2PartITax = form6251.amtTaxLine11Dollars;
  const line18TaxPlusSchedule2 = addDollars(line16Tax, line17Schedule2PartITax);

  const schedule8812 = computeSchedule8812Tier1(
    input,
    ruleset,
    line11AdjustedGrossIncome,
    dependentEarnedIncome,
    line18TaxPlusSchedule2
  );
  const line19ChildTaxCredit = schedule8812.nonrefundableCreditLine19Dollars;
  const line21TotalCredits = line19ChildTaxCredit;
  const line22TaxAfterCredits = maxDollars(
    ZERO_DOLLARS,
    subDollars(line18TaxPlusSchedule2, line21TotalCredits)
  );

  const form8959 = computeForm8959Reference(input, ruleset, scheduleSE);
  const form8960 = computeForm8960Reference(
    input,
    ruleset,
    line11AdjustedGrossIncome,
    line2bTaxableInterest,
    line3bOrdinaryDividends,
    line7aCapitalGainDistributions,
    addDollars(f8582Detail.netPassiveRentalForNiitDollars, f8582Detail.netRoyaltiesForNiitDollars)
  );

  const sch2Line4 = scheduleSE.totalSelfEmploymentTaxDollars;
  const sch2Line11 = form8959.totalAdditionalMedicareTaxLine18Dollars;
  const sch2Line12 = form8960.netInvestmentIncomeTaxLine17Dollars;
  const sch2Line17c = form8889.additionalTaxLine17bDollars;
  const sch2Line21 = addDollars(sch2Line4, sch2Line11, sch2Line12, sch2Line17c);
  const sch2Attached = line17Schedule2PartITax > 0 || sch2Line21 > 0;

  const schedule2: ComputedSchedule2Tier1 = Object.freeze({
    isAttached: sch2Attached,
    line1AmtTaxDollars: line17Schedule2PartITax,
    line3PartITotalDollars: line17Schedule2PartITax,
    line4SelfEmploymentTaxDollars: sch2Line4,
    line11AdditionalMedicareTaxDollars: sch2Line11,
    line12NetInvestmentIncomeTaxDollars: sch2Line12,
    ...(sch2Line17c > 0 ? { line17cHsaAdditionalTaxDollars: sch2Line17c } : {}),
    line21TotalOtherTaxesDollars: sch2Line21,
  });

  const line23OtherTaxes = sch2Line21;
  const line24TotalTax = addDollars(line22TaxAfterCredits, line23OtherTaxes);

  // Pass 7 Payments
  const line25aWithheldW2 = roundCentsToDollars(
    sumCents(input.income.w2.map((w) => w.box2FedTaxWithheldCents))
  );
  const line25bWithheld1099 = roundCentsToDollars(
    addCents(
      sumCents(input.income.interest1099.map((i) => i.box4FedTaxWithheldCents)),
      sumCents(input.income.dividends1099.map((d) => d.box4FedTaxWithheldCents)),
      sumCents(input.income.retirement1099R.map((r) => r.box4FedTaxWithheldCents))
    )
  );
  const line25cWithheldOther = addDollars(
    roundCentsToDollars(input.payments.otherFederalWithholdingCents),
    form8959.excessBox6MedicareWithholdingCreditLine24Dollars
  );
  const line25dTotalWithheld = addDollars(
    line25aWithheldW2,
    line25bWithheld1099,
    line25cWithheldOther
  );
  const line26EstimatedTaxPayments = roundCentsToDollars(
    addCents(
      input.payments.estimatedTaxPaymentsCents,
      input.payments.appliedPriorYearOverpaymentCents
    )
  );

  const sch3Result = computeSchedule3Tier0({
    w2s: input.income.w2,
    extensionPaymentCents: input.payments.extensionPaymentCents,
    ruleset,
    roundingMode,
  });
  const schedule3: ComputedSchedule3Tier0 = Object.freeze({
    ...sch3Result.schedule3,
    line1ForeignTaxCreditDollars: ZERO_DOLLARS,
    line8TotalNonrefundableCreditsDollars: ZERO_DOLLARS,
  });

  const preExtensionPayments = addDollars(
    line25dTotalWithheld,
    line26EstimatedTaxPayments,
    schedule3.line11ExcessSocialSecurityWithheldDollars
  );
  const form4868 = computeForm4868Reference(input, line24TotalTax, preExtensionPayments);

  const line28AdditionalChildTaxCredit = schedule8812.additionalChildTaxCreditLine28Dollars;
  const line31Schedule3Line15Payments = schedule3.line15TotalOtherPaymentsDollars;
  const line32TotalOtherPayments = addDollars(
    line28AdditionalChildTaxCredit,
    line31Schedule3Line15Payments
  );
  const line33TotalPayments = addDollars(
    line25dTotalWithheld,
    line26EstimatedTaxPayments,
    line32TotalOtherPayments
  );

  const line34Overpaid =
    line33TotalPayments > line24TotalTax
      ? subDollars(line33TotalPayments, line24TotalTax)
      : ZERO_DOLLARS;
  const line35aRefunded = line34Overpaid;
  const line37AmountYouOwe =
    line24TotalTax > line33TotalPayments
      ? subDollars(line24TotalTax, line33TotalPayments)
      : ZERO_DOLLARS;

  const f1040: ComputedForm1040Tier0 = Object.freeze({
    line1aWages,
    line1zTotalWages: line1aWages,
    line2aTaxExemptInterest,
    line2bTaxableInterest,
    line3aQualifiedDividends,
    line3bOrdinaryDividends,
    line4aIraDistributions: form1099R.line4aIraDistributionsDollars,
    line4bTaxableIraDistributions: form1099R.line4bTaxableIraDistributionsDollars,
    line5aPensionsAnnuities: form1099R.line5aPensionsAnnuitiesDollars,
    line5bTaxablePensionsAnnuities: form1099R.line5bTaxablePensionsAnnuitiesDollars,
    line7aCapitalGainDistributions,
    line8AdditionalIncome: sch1Line10,
    line9TotalIncome,
    line10AdjustmentsToIncome,
    line11AdjustedGrossIncome,
    line12eStandardDeduction: pass3.line12eDeductionDollars,
    line12eDeductionMethod: pass3.selectedMethod,
    line12fNonItemizerCharitableDeduction: pass3.line12fNonItemizerCharitableDollars,
    line13aSchedule1APartV: pass3.line13aSchedule1APartVDollars,
    line13aSchedule1ATotal: pass3.line13aSchedule1APartVDollars,
    line13bQbiDeduction: pass3.line13bQbiDeductionDollars,
    line14TotalDeductions: pass3.line14TotalDeductionsDollars,
    line15TaxableIncome,
    line16Tax,
    line17Schedule2PartITax,
    line18TaxPlusSchedule2,
    line19ChildTaxCredit,
    line20Schedule3NonrefundableCredits: ZERO_DOLLARS,
    line21TotalCredits,
    line22TaxAfterCredits,
    line23OtherTaxes,
    line24TotalTax,
    line25aWithheldW2,
    line25bWithheld1099,
    line25cWithheldOther,
    line25dTotalWithheld,
    line26EstimatedTaxPayments,
    line28AdditionalChildTaxCredit,
    line31Schedule3Line15Payments,
    line32TotalOtherPayments,
    line33TotalPayments,
    line34Overpaid,
    line35aRefunded,
    line37AmountYouOwe,
    taxComputationMethod,
  });

  const schBThresh = ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value;
  const scheduleB: ComputedScheduleBTier0 = Object.freeze({
    isAttached:
      line2bTaxableInterest > schBThresh ||
      line3bOrdinaryDividends > schBThresh ||
      Boolean(input.scheduleB?.hasForeignAccounts) ||
      Boolean(input.scheduleB?.fbarFilingRequiredInd) ||
      Boolean(input.scheduleB?.hasForeignTrust),
    partITotalInterestDollars: line2bTaxableInterest,
    partIITotalDividendsDollars: line3bOrdinaryDividends,
    partIIIHasForeignAccounts: Boolean(input.scheduleB?.hasForeignAccounts),
    partIIIFbarRequired: Boolean(input.scheduleB?.fbarFilingRequiredInd),
    partIIIHasForeignTrust: Boolean(input.scheduleB?.hasForeignTrust),
  });

  const attachedForms: FormId[] = ['F1040'];
  if (scheduleB.isAttached) attachedForms.push('SCH_B');
  if (schedule3.isAttached) attachedForms.push('SCH_3');
  if (schedule1.isAttached) attachedForms.push('SCH_1');
  if (pass3.schedule1APartV.isAttached) attachedForms.push('SCH_1A');
  if (schedule2.isAttached) attachedForms.push('SCH_2');
  if (pass3.scheduleA.isAttached) attachedForms.push('SCH_A');
  if (scheduleC.isAttached) attachedForms.push('SCH_C');
  if (finalSchD.isAttached) attachedForms.push('SCH_D');
  if (schEDetail.summary.isAttached) attachedForms.push('SCH_E');
  if (scheduleSE.isAttached) attachedForms.push('SCH_SE');
  if (schedule8812.isAttached) attachedForms.push('SCH_8812');
  if (form8949Result.isAttached) attachedForms.push('F8949');
  if (form8995.isAttached) attachedForms.push(form8995.formUsed === 'F8995A' ? 'F8995A' : 'F8995');
  if (form8889.isAttached) attachedForms.push('F8889');
  if (f8582Detail.summary.isAttached) attachedForms.push('F8582');
  if (form8959.isAttached) attachedForms.push('F8959');
  if (form8960.isAttached) attachedForms.push('F8960');
  if (form6251.isAttached) attachedForms.push('F6251');
  if (form4868.isAttached) attachedForms.push('F4868');

  const tier2LintCodes = evaluateTier2LintReference({
    input,
    ruleset,
    schE: schEDetail,
    form8582: f8582Detail.summary,
    form8959,
    form8960,
    form6251,
    scheduleA: pass3.scheduleA,
  });

  return Object.freeze({
    taxYear: input.taxYear,
    filingStatus: input.header.filingStatus,
    forms: Object.freeze({
      f1040,
      scheduleB,
      schedule1,
      schedule2,
      schedule3,
      scheduleA: pass3.scheduleA,
      schedule1APartV: pass3.schedule1APartV,
      pass3,
      scheduleC,
      scheduleSE,
      form8995,
      schedule8812,
      form8889,
      form1099R,
      form8949: form8949Result.summary,
      scheduleD: finalSchD.summary,
      scheduleE: schEDetail.summary,
      form8582: f8582Detail.summary,
      form8959,
      form8960,
      form6251,
      form4868,
    }),
    attachedForms: Object.freeze(attachedForms),
    tier2LintCodes,
  });
}

function parseInput(raw: TaxIRReturnInputRaw): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    ...raw,
  });
}

function makeConsistentW2(params: {
  readonly taxYear?: TaxYear;
  readonly w2_ref?: string;
  readonly employer_ref?: string;
  readonly owner?: OwnerRole;
  readonly wagesCents: number;
  readonly fedWithheldCents: number;
  readonly box6MedicareTaxWithheldCents?: number;
}) {
  const ruleset = getRuleset(params.taxYear ?? 2026);
  const wages = cents(params.wagesCents);
  const oasdiCapCents = cents(ruleset.payroll.oasdiWageBaseDollars.value * 100);
  const ssWages = minCents(wages, oasdiCapCents);
  const ssTax = multiplyCentsByRateBps(ssWages, rateBps(620));
  const defaultMedTax = multiplyCentsByRateBps(wages, rateBps(145));
  return {
    w2_ref: w2Ref(params.w2_ref ?? 'w2_1'),
    employer_ref: employerRef(params.employer_ref ?? 'emp_1'),
    owner: params.owner ?? ('TAXPAYER' as const),
    box1WagesCents: wages,
    box2FedTaxWithheldCents: cents(params.fedWithheldCents),
    box3SsWagesCents: ssWages,
    box4SsTaxWithheldCents: ssTax,
    box5MedicareWagesCents: wages,
    box6MedicareTaxWithheldCents:
      params.box6MedicareTaxWithheldCents !== undefined
        ? cents(params.box6MedicareTaxWithheldCents)
        : defaultMedTax,
  };
}

function makeF1040Expected(fields: {
  readonly line1aWages: number;
  readonly line2aTaxExemptInterest?: number;
  readonly line2bTaxableInterest?: number;
  readonly line3aQualifiedDividends?: number;
  readonly line3bOrdinaryDividends?: number;
  readonly line7aCapitalGainDistributions?: number;
  readonly line8AdditionalIncome?: number;
  readonly line9TotalIncome: number;
  readonly line10AdjustmentsToIncome?: number;
  readonly line11AdjustedGrossIncome: number;
  readonly line12eStandardDeduction: number;
  readonly line12eDeductionMethod?: 'STANDARD' | 'ITEMIZED';
  readonly line13bQbiDeduction?: number;
  readonly line14TotalDeductions?: number;
  readonly line15TaxableIncome: number;
  readonly line16Tax: number;
  readonly line17Schedule2PartITax?: number;
  readonly line18TaxPlusSchedule2?: number;
  readonly line22TaxAfterCredits?: number;
  readonly line23OtherTaxes?: number;
  readonly line24TotalTax: number;
  readonly line25aWithheldW2: number;
  readonly line25cWithheldOther?: number;
  readonly line25dTotalWithheld?: number;
  readonly line31Schedule3Line15Payments?: number;
  readonly line32TotalOtherPayments?: number;
  readonly line33TotalPayments: number;
  readonly line34Overpaid: number;
  readonly line37AmountYouOwe: number;
  readonly taxComputationMethod: TaxComputationMethod;
}): ComputedForm1040Tier0 {
  const l17 = fields.line17Schedule2PartITax ?? 0;
  const l18 = fields.line18TaxPlusSchedule2 ?? fields.line16Tax + l17;
  const l31 = fields.line31Schedule3Line15Payments ?? 0;
  return {
    line1aWages: wholeDollars(fields.line1aWages),
    line1zTotalWages: wholeDollars(fields.line1aWages),
    line2aTaxExemptInterest: wholeDollars(fields.line2aTaxExemptInterest ?? 0),
    line2bTaxableInterest: wholeDollars(fields.line2bTaxableInterest ?? 0),
    line3aQualifiedDividends: wholeDollars(fields.line3aQualifiedDividends ?? 0),
    line3bOrdinaryDividends: wholeDollars(fields.line3bOrdinaryDividends ?? 0),
    line4aIraDistributions: wholeDollars(0),
    line4bTaxableIraDistributions: wholeDollars(0),
    line5aPensionsAnnuities: wholeDollars(0),
    line5bTaxablePensionsAnnuities: wholeDollars(0),
    line7aCapitalGainDistributions: wholeDollars(fields.line7aCapitalGainDistributions ?? 0),
    line8AdditionalIncome: wholeDollars(fields.line8AdditionalIncome ?? 0),
    line9TotalIncome: wholeDollars(fields.line9TotalIncome),
    line10AdjustmentsToIncome: wholeDollars(fields.line10AdjustmentsToIncome ?? 0),
    line11AdjustedGrossIncome: wholeDollars(fields.line11AdjustedGrossIncome),
    line12eStandardDeduction: wholeDollars(fields.line12eStandardDeduction),
    line12eDeductionMethod: fields.line12eDeductionMethod ?? 'STANDARD',
    line12fNonItemizerCharitableDeduction: wholeDollars(0),
    line13aSchedule1APartV: wholeDollars(0),
    line13aSchedule1ATotal: wholeDollars(0),
    line13bQbiDeduction: wholeDollars(fields.line13bQbiDeduction ?? 0),
    line14TotalDeductions: wholeDollars(
      fields.line14TotalDeductions ?? fields.line12eStandardDeduction + (fields.line13bQbiDeduction ?? 0)
    ),
    line15TaxableIncome: wholeDollars(fields.line15TaxableIncome),
    line16Tax: wholeDollars(fields.line16Tax),
    line17Schedule2PartITax: wholeDollars(l17),
    line18TaxPlusSchedule2: wholeDollars(l18),
    line19ChildTaxCredit: wholeDollars(0),
    line20Schedule3NonrefundableCredits: wholeDollars(0),
    line21TotalCredits: wholeDollars(0),
    line22TaxAfterCredits: wholeDollars(fields.line22TaxAfterCredits ?? l18),
    line23OtherTaxes: wholeDollars(fields.line23OtherTaxes ?? 0),
    line24TotalTax: wholeDollars(fields.line24TotalTax),
    line25aWithheldW2: wholeDollars(fields.line25aWithheldW2),
    line25bWithheld1099: wholeDollars(0),
    line25cWithheldOther: wholeDollars(fields.line25cWithheldOther ?? 0),
    line25dTotalWithheld: wholeDollars(fields.line25dTotalWithheld ?? fields.line25aWithheldW2),
    line26EstimatedTaxPayments: wholeDollars(0),
    line28AdditionalChildTaxCredit: wholeDollars(0),
    line31Schedule3Line15Payments: wholeDollars(l31),
    line32TotalOtherPayments: wholeDollars(fields.line32TotalOtherPayments ?? l31),
    line33TotalPayments: wholeDollars(fields.line33TotalPayments),
    line34Overpaid: wholeDollars(fields.line34Overpaid),
    line35aRefunded: wholeDollars(fields.line34Overpaid),
    line37AmountYouOwe: wholeDollars(fields.line37AmountYouOwe),
    taxComputationMethod: fields.taxComputationMethod,
  };
}

function makeSch1Expected(fields: {
  readonly isAttached: boolean;
  readonly line3?: number;
  readonly line5?: number;
  readonly line10?: number;
  readonly line15?: number;
}): ComputedSchedule1Tier1 {
  const l3 = fields.line3 ?? 0;
  const l5 = fields.line5 ?? 0;
  const l15 = fields.line15 ?? 0;
  return {
    isAttached: fields.isAttached,
    line3BusinessIncomeOrLossDollars: wholeDollars(l3),
    line5RentalRealEstateRoyaltiesDollars: wholeDollars(l5),
    line8dForeignEarnedIncomeExclusionDollars: wholeDollars(0),
    line8fTaxableHsaDistributionsDollars: wholeDollars(0),
    line10TotalAdditionalIncomeDollars: wholeDollars(fields.line10 ?? l3 + l5),
    line13HsaDeductionDollars: wholeDollars(0),
    line15DeductiblePartOfSeTaxDollars: wholeDollars(l15),
    line16SepSimpleQualifiedPlansDollars: wholeDollars(0),
    line17SelfEmployedHealthInsuranceDollars: wholeDollars(0),
    line18EarlyWithdrawalPenaltyDollars: wholeDollars(0),
    line24jForeignHousingDeductionDollars: wholeDollars(0),
    line26TotalAdjustmentsDollars: wholeDollars(l15),
  };
}

function makeSch2Expected(fields: {
  readonly line1Amt?: number;
  readonly line4Se?: number;
  readonly line11Med?: number;
  readonly line12Niit?: number;
}): ComputedSchedule2Tier1 {
  const l1 = fields.line1Amt ?? 0;
  const l4 = fields.line4Se ?? 0;
  const l11 = fields.line11Med ?? 0;
  const l12 = fields.line12Niit ?? 0;
  const l21 = l4 + l11 + l12;
  return {
    isAttached: l1 > 0 || l21 > 0,
    line1AmtTaxDollars: wholeDollars(l1),
    line3PartITotalDollars: wholeDollars(l1),
    line4SelfEmploymentTaxDollars: wholeDollars(l4),
    line11AdditionalMedicareTaxDollars: wholeDollars(l11),
    line12NetInvestmentIncomeTaxDollars: wholeDollars(l12),
    line21TotalOtherTaxesDollars: wholeDollars(l21),
  };
}

function makeZeroSchE(): ComputedScheduleETier2 {
  return {
    isAttached: false,
    requiresOverflowStatementPdf: false,
    properties: [],
    totalRentalNetBeforePalDollars: wholeDollars(0),
  };
}

function makeZeroForm8582(magi = 0, _maxAllow = 0): ComputedForm8582Tier2 {
  return {
    isAttached: false,
    totalRentalNetBeforePalDollars: wholeDollars(0),
    priorYearUnallowedPassiveLossAppliedDollars: wholeDollars(0),
    modifiedAgiForPalDollars: wholeDollars(magi),
    specialAllowanceMaxDollars: wholeDollars(0),
    specialAllowanceAllowedDollars: wholeDollars(0),
    allowablePassiveLossDollars: wholeDollars(0),
    suspendedPassiveLossCarryforwardOutDollars: wholeDollars(0),
    netScheduleEToSchedule1Line5Dollars: wholeDollars(0),
  };
}

function makeZeroForm8959(threshold: number, wages: number, netSe = 0): ComputedForm8959Tier2 {
  return {
    isAttached: false,
    filingThresholdDollars: wholeDollars(threshold),
    w2MedicareWagesDollars: wholeDollars(wages),
    additionalMedicareTaxOnWagesDollars: wholeDollars(0),
    netSeEarningsDollars: wholeDollars(netSe),
    remainingThresholdForSeDollars: wholeDollars(Math.max(0, threshold - wages)),
    additionalMedicareTaxOnSeDollars: wholeDollars(0),
    totalAdditionalMedicareTaxLine18Dollars: wholeDollars(0),
    excessBox6MedicareWithholdingCreditLine24Dollars: wholeDollars(0),
  };
}

function makeZeroForm8960(threshold: number, nii: number, magi: number): ComputedForm8960Tier2 {
  return {
    isAttached: false,
    filingThresholdDollars: wholeDollars(threshold),
    netInvestmentIncomeDollars: wholeDollars(nii),
    magiWithForm2555AddBackDollars: wholeDollars(magi),
    excessMagiOverThresholdDollars: wholeDollars(Math.max(0, magi - threshold)),
    taxableNiiBaseDollars: wholeDollars(0),
    netInvestmentIncomeTaxLine17Dollars: wholeDollars(0),
  };
}

function makeZeroForm4868(_estTax = 0, _totalPayments = 0): ComputedForm4868Tier2 {
  return {
    isAttached: false,
    estimatedTotalTaxDollars: wholeDollars(0),
    totalPaymentsDollars: wholeDollars(0),
    balanceDueDollars: wholeDollars(0),
    amountPayingWithExtensionDollars: wholeDollars(0),
    outOfCountryOnDueDateInd: false,
  };
}

function buildS4b02Input(
  filingStatus: 'MFJ' | 'MFS',
  wagesDollars: number,
  mfsLivedApartAllYearInd = false
): TaxIRReturnInput {
  return parseInput({
    taxYear: 2026,
    header: {
      filingStatus,
      taxpayerAgeBand: '24_to_54',
      ...(filingStatus === 'MFJ' ? { spouseAgeBand: '24_to_54' as const } : {}),
    },
    income: {
      w2: [
        makeConsistentW2({
          wagesCents: wagesDollars * 100,
          fedWithheldCents: Math.round(wagesDollars * 12),
        }),
      ],
      scheduleERentals: [
        {
          rental_ref: rentalRef('rental_mf_1'),
          propertyType: 'MULTI_FAMILY',
          activeParticipationInd: true,
          rentsReceivedCents: cents(3_000_000),
          mortgageInterestPaidBanksCents: cents(2_200_000),
          taxesCents: cents(600_000),
          insuranceCents: cents(240_000),
          repairsCents: cents(460_000),
          priorYearContinuingDepreciationCents: cents(1_500_000),
          priorYearUnallowedLossCents: cents(800_000),
        },
      ],
    },
    passiveActivity: {
      mfsLivedApartAllYearInd,
    },
  });
}

function buildS4b03Properties(count: 3 | 4): ScheduleERentalProperty[] {
  const base: ScheduleERentalProperty[] = [
    ScheduleERentalPropertySchema.parse({
      rental_ref: rentalRef('rental_1_vac'),
      propertyType: 'VACATION_SHORT_TERM',
      fairRentalDays: 120,
      personalUseDays: 30,
      activeParticipationInd: true,
      rentsReceivedCents: cents(1_800_000),
      mortgageInterestPaidBanksCents: cents(1_000_000),
      taxesCents: cents(500_000),
      cleaningAndMaintenanceCents: cents(300_000),
      utilitiesCents: cents(300_000),
      priorYearContinuingDepreciationCents: cents(650_000),
    }),
    ScheduleERentalPropertySchema.parse({
      rental_ref: rentalRef('rental_2_sfh'),
      propertyType: 'SINGLE_FAMILY',
      activeParticipationInd: true,
      rentsReceivedCents: cents(2_200_000),
      mortgageInterestPaidBanksCents: cents(1_600_000),
      taxesCents: cents(400_000),
      priorYearContinuingDepreciationCents: cents(800_000),
    }),
    ScheduleERentalPropertySchema.parse({
      rental_ref: rentalRef('rental_3_sfh'),
      propertyType: 'SINGLE_FAMILY',
      activeParticipationInd: true,
      rentsReceivedCents: cents(2_000_000),
      mortgageInterestPaidBanksCents: cents(1_500_000),
      taxesCents: cents(400_000),
      priorYearContinuingDepreciationCents: cents(800_000),
    }),
  ];
  if (count === 4) {
    base.push(
      ScheduleERentalPropertySchema.parse({
        rental_ref: rentalRef('rental_4_com'),
        propertyType: 'COMMERCIAL',
        activeParticipationInd: true,
        rentsReceivedCents: cents(1_800_000),
        mortgageInterestPaidBanksCents: cents(1_300_000),
        taxesCents: cents(400_000),
        priorYearContinuingDepreciationCents: cents(600_000),
      })
    );
  }
  return base;
}

function buildS4b07Input(taxYear: TaxYear): TaxIRReturnInput {
  const soldDate = taxYear === 2025 ? '2025-09-15' : '2026-09-15';
  const acqDate = '2020-03-01';
  return parseInput({
    taxYear,
    header: {
      filingStatus: 'MFJ',
      taxpayerAgeBand: '24_to_54',
      spouseAgeBand: '24_to_54',
    },
    income: {
      w2: [
        makeConsistentW2({
          taxYear,
          wagesCents: 45_000_000,
          fedWithheldCents: 11_000_000,
          // 1.45% * $450,000 + 0.9% * ($450,000 - $200,000) = $6,525 + $2,250 = $8,775
          box6MedicareTaxWithheldCents: 877_500,
        }),
      ],
      interest1099: [
        {
          payer_ref: payerRef('muni_1'),
          box1InterestIncomeCents: cents(0),
          box8TaxExemptInterestCents: cents(2_000_000),
          box9SpecifiedPrivateActivityBondInterestCents: cents(2_000_000),
        },
      ],
      capitalAssets: {
        lots: [
          {
            lot_ref: lotRef('lot_ltcg_1'),
            payer_ref: payerRef('brok_1'),
            boxCategory: 'D',
            term: 'LONG_TERM',
            assetClass: 'equity',
            securitySymbolOrDesc: 'LONG-TERM-IDX',
            dateAcquired: acqDate,
            dateSold: soldDate,
            proceedsCents: cents(50_000_000),
            costBasisCents: cents(20_000_000),
          },
        ],
      },
    },
    deductions: {
      method: 'ITEMIZED',
      itemized: {
        stateAndLocalIncomeOrSalesTaxCents: cents(1_500_000),
        mortgageInterestLine8aCents: cents(3_000_000),
      },
    },
    amt: {
      // ISO exercise spread (Form 6251 Line 2i) pushing AMTI to $1,270,000 (> $1,252,700)
      otherAmtAdjustmentsCents: cents(53_000_000),
    },
  });
}

/**
 * All 8 curated Primary Stratum 4b Tier 2 Golden Synthetic Returns (TY 2026),
 * advancing primary golden coverage from 50/80 to 58/80.
 */
export const STRATUM_4B_GOLDEN_RETURNS: readonly Stratum4bGoldenCase[] = [
  // S4B-01: Single landlord within $25k active participation allowance (MAGI < $100k)
  {
    id: 'S4B-01',
    stratum: '4b',
    isPrimary: true,
    taxYear: 2026,
    title: 'Single landlord with Schedule E Part I rental loss within active participation $25k allowance',
    description:
      'Single filer with $85,000 W-2 wages (< $100k MAGI) and -$12,000 Schedule E active rental loss deducts full $12,000 against ordinary income ($73,000 AGI, $56,900 TI, $7,236 Tax Table tax).',
    authorityCitation: 'IRC § 469(i)(1)–(2); Schedule E Part I; Form 8582 Part II',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeConsistentW2({ wagesCents: 8_500_000, fedWithheldCents: 1_000_000 })],
        scheduleERentals: [
          {
            rental_ref: rentalRef('rental_sfh_1'),
            propertyType: 'SINGLE_FAMILY',
            activeParticipationInd: true,
            rentsReceivedCents: cents(2_400_000),
            mortgageInterestPaidBanksCents: cents(1_400_000),
            taxesCents: cents(450_000),
            insuranceCents: cents(180_000),
            repairsCents: cents(220_000),
            managementFeesCents: cents(250_000),
            priorYearContinuingDepreciationCents: cents(1_100_000),
          },
        ],
      },
    }),
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 85_000,
        line8AdditionalIncome: -12_000,
        line9TotalIncome: 73_000,
        line11AdjustedGrossIncome: 73_000,
        line12eStandardDeduction: 16_100,
        line15TaxableIncome: 56_900,
        line16Tax: 7_236,
        line24TotalTax: 7_236,
        line25aWithheldW2: 10_000,
        line33TotalPayments: 10_000,
        line34Overpaid: 2_764,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      schedule1: makeSch1Expected({ isAttached: true, line5: -12_000 }),
      schedule2: makeSch2Expected({}),
      schedule3: {
        isAttached: false,
        line1ForeignTaxCreditDollars: wholeDollars(0),
        line8TotalNonrefundableCreditsDollars: wholeDollars(0),
        line10ExtensionPaymentDollars: wholeDollars(0),
        line11ExcessSocialSecurityWithheldDollars: wholeDollars(0),
        line15TotalOtherPaymentsDollars: wholeDollars(0),
      },
      scheduleE: {
        isAttached: true,
        requiresOverflowStatementPdf: false,
        properties: [
          {
            rental_ref: rentalRef('rental_sfh_1'),
            owner: 'TAXPAYER',
            propertyType: 'SINGLE_FAMILY',
            rentsReceivedDollars: wholeDollars(24_000),
            totalExpensesIncludingDepreciationDollars: wholeDollars(36_000),
            netIncomeOrLossBeforePalDollars: wholeDollars(-12_000),
            priorYearUnallowedLossDollars: wholeDollars(0),
          },
        ],
        totalRentalNetBeforePalDollars: wholeDollars(-12_000),
      },
      form8582: {
        isAttached: true,
        totalRentalNetBeforePalDollars: wholeDollars(-12_000),
        priorYearUnallowedPassiveLossAppliedDollars: wholeDollars(0),
        modifiedAgiForPalDollars: wholeDollars(85_000),
        specialAllowanceMaxDollars: wholeDollars(25_000),
        specialAllowanceAllowedDollars: wholeDollars(12_000),
        allowablePassiveLossDollars: wholeDollars(12_000),
        suspendedPassiveLossCarryforwardOutDollars: wholeDollars(0),
        netScheduleEToSchedule1Line5Dollars: wholeDollars(-12_000),
      },
      form8959: makeZeroForm8959(200_000, 85_000),
      form8960: makeZeroForm8960(200_000, 0, 73_000),
      form6251: {
        isAttached: false,
        regularTaxableIncomeUnflooredDollars: wholeDollars(56_900),
        saltAddBackDollars: wholeDollars(16_100),
        privateActivityBondInterestDollars: wholeDollars(0),
        otherAmtAdjustmentsDollars: wholeDollars(0),
        amtiBeforeMfsAddBackDollars: wholeDollars(73_000),
        mfsAddBackDollars: wholeDollars(0),
        amtiDollars: wholeDollars(73_000),
        exemptionBeforePhaseoutDollars: wholeDollars(90_100),
        exemptionPhaseoutReductionDollars: wholeDollars(0),
        allowableExemptionDollars: wholeDollars(90_100),
        amtTaxableExcessDollars: wholeDollars(0),
        tentativeMinimumTaxDollars: wholeDollars(0),
        regularTaxForAmtComparisonDollars: wholeDollars(7_236),
        amtTaxLine11Dollars: wholeDollars(0),
        usedPartIIIPreferentialRates: false,
      },
      form4868: makeZeroForm4868(7_236, 10_000),
      attachedForms: ['F1040', 'SCH_1', 'SCH_E', 'F8582'],
      expectedTier2LintCodes: [],
    },
  },

  // S4B-02: MFJ landlord inside $100k-$150k Form 8582 phaseout + prior-year suspended PAL carryforward
  {
    id: 'S4B-02',
    stratum: '4b',
    isPrimary: true,
    taxYear: 2026,
    title: 'MFJ landlord inside $100k–$150k Form 8582 phaseout with prior-year suspended PAL carryforward',
    description:
      'MFJ filer at $124,000 MAGI (50% phaseout reduces $25,000 allowance by $12,000 to $13,000) with -$20,000 current rental loss + $8,000 prior unallowed loss deducts $13,000 and suspends $15,000 forward.',
    authorityCitation: 'IRC § 469(b), § 469(i)(3)(A); Form 8582 Lines 5–11',
    input: buildS4b02Input('MFJ', 124_000, false),
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 124_000,
        line8AdditionalIncome: -13_000,
        line9TotalIncome: 111_000,
        line11AdjustedGrossIncome: 111_000,
        line12eStandardDeduction: 32_200,
        line15TaxableIncome: 78_800,
        line16Tax: 8_963,
        line24TotalTax: 8_963,
        line25aWithheldW2: 14_880,
        line33TotalPayments: 14_880,
        line34Overpaid: 5_917,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      schedule1: makeSch1Expected({ isAttached: true, line5: -13_000 }),
      schedule2: makeSch2Expected({}),
      schedule3: {
        isAttached: false,
        line1ForeignTaxCreditDollars: wholeDollars(0),
        line8TotalNonrefundableCreditsDollars: wholeDollars(0),
        line10ExtensionPaymentDollars: wholeDollars(0),
        line11ExcessSocialSecurityWithheldDollars: wholeDollars(0),
        line15TotalOtherPaymentsDollars: wholeDollars(0),
      },
      scheduleE: {
        isAttached: true,
        requiresOverflowStatementPdf: false,
        properties: [
          {
            rental_ref: rentalRef('rental_mf_1'),
            owner: 'TAXPAYER',
            propertyType: 'MULTI_FAMILY',
            rentsReceivedDollars: wholeDollars(30_000),
            totalExpensesIncludingDepreciationDollars: wholeDollars(50_000),
            netIncomeOrLossBeforePalDollars: wholeDollars(-20_000),
            priorYearUnallowedLossDollars: wholeDollars(8_000),
          },
        ],
        totalRentalNetBeforePalDollars: wholeDollars(-20_000),
      },
      form8582: {
        isAttached: true,
        totalRentalNetBeforePalDollars: wholeDollars(-20_000),
        priorYearUnallowedPassiveLossAppliedDollars: wholeDollars(8_000),
        modifiedAgiForPalDollars: wholeDollars(124_000),
        specialAllowanceMaxDollars: wholeDollars(13_000),
        specialAllowanceAllowedDollars: wholeDollars(13_000),
        allowablePassiveLossDollars: wholeDollars(13_000),
        suspendedPassiveLossCarryforwardOutDollars: wholeDollars(15_000),
        netScheduleEToSchedule1Line5Dollars: wholeDollars(-13_000),
      },
      form8959: makeZeroForm8959(250_000, 124_000),
      form8960: makeZeroForm8960(250_000, 0, 111_000),
      form6251: {
        isAttached: false,
        regularTaxableIncomeUnflooredDollars: wholeDollars(78_800),
        saltAddBackDollars: wholeDollars(32_200),
        privateActivityBondInterestDollars: wholeDollars(0),
        otherAmtAdjustmentsDollars: wholeDollars(0),
        amtiBeforeMfsAddBackDollars: wholeDollars(111_000),
        mfsAddBackDollars: wholeDollars(0),
        amtiDollars: wholeDollars(111_000),
        exemptionBeforePhaseoutDollars: wholeDollars(140_200),
        exemptionPhaseoutReductionDollars: wholeDollars(0),
        allowableExemptionDollars: wholeDollars(140_200),
        amtTaxableExcessDollars: wholeDollars(0),
        tentativeMinimumTaxDollars: wholeDollars(0),
        regularTaxForAmtComparisonDollars: wholeDollars(8_963),
        amtTaxLine11Dollars: wholeDollars(0),
        usedPartIIIPreferentialRates: false,
      },
      form4868: makeZeroForm4868(8_963, 14_880),
      attachedForms: ['F1040', 'SCH_1', 'SCH_E', 'F8582'],
      expectedTier2LintCodes: ['INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD'],
    },
  },

  // S4B-03: Vacation home / personal-use limit (IRC § 280A) + 4 rental properties (> 3 overflow)
  {
    id: 'S4B-03',
    stratum: '4b',
    isPrimary: true,
    taxYear: 2026,
    title: 'Vacation home IRC § 280A personal-use cap + 4 rental properties (> 3 Schedule E overflow)',
    description:
      'MFJ filer owns 4 Schedule E properties triggering overflow PDF (> 3 columns). Vacation home (120 rental / 30 personal days = 80% alloc) caps $22,000 allocated expenses at $18,000 rents ($0 net), while 3 residential/commercial rentals yield -$18,000 allowed under PAL.',
    authorityCitation:
      'IRC § 280A(c)(5), § 280A(d)(1), § 280A(e); Schedule E Part I Columns A–C Overflow Instructions',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        w2: [makeConsistentW2({ wagesCents: 9_500_000, fedWithheldCents: 900_000 })],
        scheduleERentals: buildS4b03Properties(4),
      },
    }),
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 95_000,
        line8AdditionalIncome: -18_000,
        line9TotalIncome: 77_000,
        line11AdjustedGrossIncome: 77_000,
        line12eStandardDeduction: 32_200,
        line15TaxableIncome: 44_800,
        line16Tax: 4_883,
        line24TotalTax: 4_883,
        line25aWithheldW2: 9_000,
        line33TotalPayments: 9_000,
        line34Overpaid: 4_117,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      schedule1: makeSch1Expected({ isAttached: true, line5: -18_000 }),
      schedule2: makeSch2Expected({}),
      schedule3: {
        isAttached: false,
        line1ForeignTaxCreditDollars: wholeDollars(0),
        line8TotalNonrefundableCreditsDollars: wholeDollars(0),
        line10ExtensionPaymentDollars: wholeDollars(0),
        line11ExcessSocialSecurityWithheldDollars: wholeDollars(0),
        line15TotalOtherPaymentsDollars: wholeDollars(0),
      },
      scheduleE: {
        isAttached: true,
        requiresOverflowStatementPdf: true,
        properties: [
          {
            rental_ref: rentalRef('rental_1_vac'),
            owner: 'TAXPAYER',
            propertyType: 'VACATION_SHORT_TERM',
            rentsReceivedDollars: wholeDollars(18_000),
            totalExpensesIncludingDepreciationDollars: wholeDollars(18_000),
            netIncomeOrLossBeforePalDollars: wholeDollars(0),
            priorYearUnallowedLossDollars: wholeDollars(0),
          },
          {
            rental_ref: rentalRef('rental_2_sfh'),
            owner: 'TAXPAYER',
            propertyType: 'SINGLE_FAMILY',
            rentsReceivedDollars: wholeDollars(22_000),
            totalExpensesIncludingDepreciationDollars: wholeDollars(28_000),
            netIncomeOrLossBeforePalDollars: wholeDollars(-6_000),
            priorYearUnallowedLossDollars: wholeDollars(0),
          },
          {
            rental_ref: rentalRef('rental_3_sfh'),
            owner: 'TAXPAYER',
            propertyType: 'SINGLE_FAMILY',
            rentsReceivedDollars: wholeDollars(20_000),
            totalExpensesIncludingDepreciationDollars: wholeDollars(27_000),
            netIncomeOrLossBeforePalDollars: wholeDollars(-7_000),
            priorYearUnallowedLossDollars: wholeDollars(0),
          },
          {
            rental_ref: rentalRef('rental_4_com'),
            owner: 'TAXPAYER',
            propertyType: 'COMMERCIAL',
            rentsReceivedDollars: wholeDollars(18_000),
            totalExpensesIncludingDepreciationDollars: wholeDollars(23_000),
            netIncomeOrLossBeforePalDollars: wholeDollars(-5_000),
            priorYearUnallowedLossDollars: wholeDollars(0),
          },
        ],
        totalRentalNetBeforePalDollars: wholeDollars(-18_000),
      },
      form8582: {
        isAttached: true,
        totalRentalNetBeforePalDollars: wholeDollars(-18_000),
        priorYearUnallowedPassiveLossAppliedDollars: wholeDollars(0),
        modifiedAgiForPalDollars: wholeDollars(95_000),
        specialAllowanceMaxDollars: wholeDollars(25_000),
        specialAllowanceAllowedDollars: wholeDollars(18_000),
        allowablePassiveLossDollars: wholeDollars(18_000),
        suspendedPassiveLossCarryforwardOutDollars: wholeDollars(0),
        netScheduleEToSchedule1Line5Dollars: wholeDollars(-18_000),
      },
      form8959: makeZeroForm8959(250_000, 95_000),
      form8960: makeZeroForm8960(250_000, 0, 77_000),
      form6251: {
        isAttached: false,
        regularTaxableIncomeUnflooredDollars: wholeDollars(44_800),
        saltAddBackDollars: wholeDollars(32_200),
        privateActivityBondInterestDollars: wholeDollars(0),
        otherAmtAdjustmentsDollars: wholeDollars(0),
        amtiBeforeMfsAddBackDollars: wholeDollars(77_000),
        mfsAddBackDollars: wholeDollars(0),
        amtiDollars: wholeDollars(77_000),
        exemptionBeforePhaseoutDollars: wholeDollars(140_200),
        exemptionPhaseoutReductionDollars: wholeDollars(0),
        allowableExemptionDollars: wholeDollars(140_200),
        amtTaxableExcessDollars: wholeDollars(0),
        tentativeMinimumTaxDollars: wholeDollars(0),
        regularTaxForAmtComparisonDollars: wholeDollars(4_883),
        amtTaxLine11Dollars: wholeDollars(0),
        usedPartIIIPreferentialRates: false,
      },
      form4868: makeZeroForm4868(4_883, 9_000),
      attachedForms: ['F1040', 'SCH_1', 'SCH_E', 'F8582'],
      expectedTier2LintCodes: ['WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT'],
    },
  },

  // S4B-04: High-earner W-2 + SE Form 8959 Additional Medicare Tax (0.9% + Line 24 credit -> Line 25c)
  {
    id: 'S4B-04',
    stratum: '4b',
    isPrimary: true,
    taxYear: 2026,
    title: 'High-earner W-2 + Schedule SE Form 8959 Additional Medicare Tax (0.9% + Box 6 credit -> Line 25c)',
    description:
      'Single filer with $260,000 W-2 wages ($4,310 Box 6 Medicare tax withheld including $540 employer 0.9%) and $100,000 Schedule C profit ($92,350 net SE) owes $1,371 Form 8959 tax ($540 W-2 + $831 SE) and claims $540 excess Box 6 credit on Form 1040 Line 25c.',
    authorityCitation: 'IRC § 3101(b)(2), § 1401(b)(2), § 3102(f)(1); Form 8959 Parts I, II & V',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            wagesCents: 26_000_000,
            fedWithheldCents: 5_500_000,
            // 1.45% * $260,000 ($3,770) + 0.9% * $60,000 ($540) = $4,310
            box6MedicareTaxWithheldCents: 431_000,
          }),
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_consult_1'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(11_000_000),
            officeExpensesCents: cents(1_000_000),
          },
        ],
      },
    }),
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 260_000,
        line8AdditionalIncome: 100_000,
        line9TotalIncome: 360_000,
        line10AdjustmentsToIncome: 1_339,
        line11AdjustedGrossIncome: 358_661,
        line12eStandardDeduction: 16_100,
        line13bQbiDeduction: 400,
        line14TotalDeductions: 16_500,
        line15TaxableIncome: 342_161,
        line16Tax: 88_526,
        line23OtherTaxes: 4_049,
        line24TotalTax: 92_575,
        line25aWithheldW2: 55_000,
        line25cWithheldOther: 540,
        line25dTotalWithheld: 55_540,
        line33TotalPayments: 55_540,
        line34Overpaid: 0,
        line37AmountYouOwe: 37_035,
        taxComputationMethod: 'TAX_COMPUTATION_WORKSHEET',
      }),
      schedule1: makeSch1Expected({
        isAttached: true,
        line3: 100_000,
        line10: 100_000,
        line15: 1_339,
      }),
      schedule2: makeSch2Expected({
        line4Se: 2_678,
        line11Med: 1_371,
      }),
      schedule3: {
        isAttached: false,
        line1ForeignTaxCreditDollars: wholeDollars(0),
        line8TotalNonrefundableCreditsDollars: wholeDollars(0),
        line10ExtensionPaymentDollars: wholeDollars(0),
        line11ExcessSocialSecurityWithheldDollars: wholeDollars(0),
        line15TotalOtherPaymentsDollars: wholeDollars(0),
      },
      scheduleE: makeZeroSchE(),
      form8582: makeZeroForm8582(358_661, 25_000),
      form8959: {
        isAttached: true,
        filingThresholdDollars: wholeDollars(200_000),
        w2MedicareWagesDollars: wholeDollars(260_000),
        additionalMedicareTaxOnWagesDollars: wholeDollars(540),
        netSeEarningsDollars: wholeDollars(92_350),
        remainingThresholdForSeDollars: wholeDollars(0),
        additionalMedicareTaxOnSeDollars: wholeDollars(831),
        totalAdditionalMedicareTaxLine18Dollars: wholeDollars(1_371),
        excessBox6MedicareWithholdingCreditLine24Dollars: wholeDollars(540),
      },
      form8960: makeZeroForm8960(200_000, 0, 358_661),
      form6251: {
        isAttached: false,
        regularTaxableIncomeUnflooredDollars: wholeDollars(342_161),
        saltAddBackDollars: wholeDollars(16_100),
        privateActivityBondInterestDollars: wholeDollars(0),
        otherAmtAdjustmentsDollars: wholeDollars(0),
        amtiBeforeMfsAddBackDollars: wholeDollars(358_261),
        mfsAddBackDollars: wholeDollars(0),
        amtiDollars: wholeDollars(358_261),
        exemptionBeforePhaseoutDollars: wholeDollars(90_100),
        exemptionPhaseoutReductionDollars: wholeDollars(0),
        allowableExemptionDollars: wholeDollars(90_100),
        amtTaxableExcessDollars: wholeDollars(268_161),
        tentativeMinimumTaxDollars: wholeDollars(70_195),
        regularTaxForAmtComparisonDollars: wholeDollars(88_526),
        amtTaxLine11Dollars: wholeDollars(0),
        usedPartIIIPreferentialRates: false,
      },
      form4868: makeZeroForm4868(92_575, 55_540),
      attachedForms: ['F1040', 'SCH_1', 'SCH_2', 'SCH_C', 'SCH_SE', 'F8995A', 'F8959'],
      expectedTier2LintCodes: [],
    },
  },

  // S4B-05: QSS high-income filer at $225k demonstrating Form 8959 ($200k) vs Form 8960 ($250k) asymmetry
  {
    id: 'S4B-05',
    stratum: '4b',
    isPrimary: true,
    taxYear: 2026,
    title: 'QSS $225k Form 8959 ($200k threshold -> $54 tax) vs Form 8960 NIIT ($250k threshold -> $0 NIIT) asymmetry',
    description:
      'Qualifying Surviving Spouse with $206,000 W-2 wages + $19,000 qualified dividends ($225,000 MAGI) exceeds the $200,000 IRC § 3101(b)(2) Form 8959 threshold ($54 Additional Medicare Tax) while remaining below the $250,000 IRC § 1411(b)(1) Form 8960 NIIT threshold ($0 NIIT).',
    authorityCitation: 'IRC § 3101(b)(2)(C) ($200k QSS) vs. IRC § 1411(b)(1) ($250k QSS)',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'QSS', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            wagesCents: 20_600_000,
            fedWithheldCents: 3_100_000,
            // 1.45% * $206,000 ($2,987) + 0.9% * $6,000 ($54) = $3,041
            box6MedicareTaxWithheldCents: 304_100,
          }),
        ],
        dividends1099: [
          {
            payer_ref: payerRef('brok_qss'),
            box1aOrdinaryDividendsCents: cents(1_900_000),
            box1bQualifiedDividendsCents: cents(1_900_000),
          },
        ],
      },
    }),
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 206_000,
        line3aQualifiedDividends: 19_000,
        line3bOrdinaryDividends: 19_000,
        line9TotalIncome: 225_000,
        line11AdjustedGrossIncome: 225_000,
        line12eStandardDeduction: 32_200,
        line15TaxableIncome: 192_800,
        line16Tax: 30_510,
        line23OtherTaxes: 54,
        line24TotalTax: 30_564,
        line25aWithheldW2: 31_000,
        line25cWithheldOther: 54,
        line25dTotalWithheld: 31_054,
        line33TotalPayments: 31_054,
        line34Overpaid: 490,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'QDCGTW',
      }),
      schedule1: makeSch1Expected({ isAttached: false }),
      schedule2: makeSch2Expected({ line11Med: 54 }),
      schedule3: {
        isAttached: false,
        line1ForeignTaxCreditDollars: wholeDollars(0),
        line8TotalNonrefundableCreditsDollars: wholeDollars(0),
        line10ExtensionPaymentDollars: wholeDollars(0),
        line11ExcessSocialSecurityWithheldDollars: wholeDollars(0),
        line15TotalOtherPaymentsDollars: wholeDollars(0),
      },
      scheduleE: makeZeroSchE(),
      form8582: makeZeroForm8582(225_000, 25_000),
      form8959: {
        isAttached: true,
        filingThresholdDollars: wholeDollars(200_000),
        w2MedicareWagesDollars: wholeDollars(206_000),
        additionalMedicareTaxOnWagesDollars: wholeDollars(54),
        netSeEarningsDollars: wholeDollars(0),
        remainingThresholdForSeDollars: wholeDollars(0),
        additionalMedicareTaxOnSeDollars: wholeDollars(0),
        totalAdditionalMedicareTaxLine18Dollars: wholeDollars(54),
        excessBox6MedicareWithholdingCreditLine24Dollars: wholeDollars(54),
      },
      form8960: makeZeroForm8960(250_000, 19_000, 225_000),
      form6251: {
        isAttached: false,
        regularTaxableIncomeUnflooredDollars: wholeDollars(192_800),
        saltAddBackDollars: wholeDollars(32_200),
        privateActivityBondInterestDollars: wholeDollars(0),
        otherAmtAdjustmentsDollars: wholeDollars(0),
        amtiBeforeMfsAddBackDollars: wholeDollars(225_000),
        mfsAddBackDollars: wholeDollars(0),
        amtiDollars: wholeDollars(225_000),
        exemptionBeforePhaseoutDollars: wholeDollars(140_200),
        exemptionPhaseoutReductionDollars: wholeDollars(0),
        allowableExemptionDollars: wholeDollars(140_200),
        amtTaxableExcessDollars: wholeDollars(84_800),
        tentativeMinimumTaxDollars: wholeDollars(19_958),
        regularTaxForAmtComparisonDollars: wholeDollars(30_510),
        amtTaxLine11Dollars: wholeDollars(0),
        usedPartIIIPreferentialRates: true,
      },
      form4868: makeZeroForm4868(30_564, 31_054),
      attachedForms: ['F1040', 'SCH_B', 'SCH_2', 'F8959'],
      expectedTier2LintCodes: ['INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED'],
    },
  },

  // S4B-06: High-SALT itemized Single return hitting OBBBA 50% AMT phaseout & SALT-driven AMT
  {
    id: 'S4B-06',
    stratum: '4b',
    isPrimary: true,
    taxYear: 2026,
    title: 'High-SALT itemized Single return hitting OBBBA 50% AMT phaseout ($500k) and SALT-driven AMT',
    description:
      'Single filer at $545,000 AGI ($225k W-2 + $320k LTCG) with $45,000 SALT paid gets $28,400 effective SALT cap (OBBBA $40,400 phased down by 30% above $505k). Adding back $28,400 SALT into $545,000 AMTI triggers $22,500 OBBBA 50% AMT exemption phaseout and $1,142 SALT-driven AMT.',
    authorityCitation: 'P.L. 119-21 § 70120 (SALT), OBBBA § 55(d)(2) (50% AMT phaseout); Form 6251',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            wagesCents: 22_500_000,
            fedWithheldCents: 6_000_000,
            // 1.45% * $225,000 ($3,262.50) + 0.9% * $25,000 ($225) = $3,487.50
            box6MedicareTaxWithheldCents: 348_750,
          }),
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_salt_amt'),
              payer_ref: payerRef('brok_amt'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'equity',
              securitySymbolOrDesc: 'EQ-CORE-LTCG',
              dateAcquired: '2021-01-10',
              dateSold: '2026-08-20',
              proceedsCents: cents(40_000_000),
              costBasisCents: cents(8_000_000),
            },
          ],
        },
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(4_500_000),
        },
      },
    }),
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 225_000,
        line7aCapitalGainDistributions: 320_000,
        line9TotalIncome: 545_000,
        line11AdjustedGrossIncome: 545_000,
        line12eStandardDeduction: 28_400,
        line12eDeductionMethod: 'ITEMIZED',
        line15TaxableIncome: 516_600,
        line16Tax: 87_782,
        line17Schedule2PartITax: 1_142,
        line18TaxPlusSchedule2: 88_924,
        line23OtherTaxes: 12_385,
        line24TotalTax: 101_309,
        line25aWithheldW2: 60_000,
        line25cWithheldOther: 225,
        line25dTotalWithheld: 60_225,
        line33TotalPayments: 60_225,
        line34Overpaid: 0,
        line37AmountYouOwe: 41_084,
        taxComputationMethod: 'QDCGTW',
      }),
      schedule1: makeSch1Expected({ isAttached: false }),
      schedule2: makeSch2Expected({
        line1Amt: 1_142,
        line11Med: 225,
        line12Niit: 12_160,
      }),
      schedule3: {
        isAttached: false,
        line1ForeignTaxCreditDollars: wholeDollars(0),
        line8TotalNonrefundableCreditsDollars: wholeDollars(0),
        line10ExtensionPaymentDollars: wholeDollars(0),
        line11ExcessSocialSecurityWithheldDollars: wholeDollars(0),
        line15TotalOtherPaymentsDollars: wholeDollars(0),
      },
      scheduleE: makeZeroSchE(),
      form8582: makeZeroForm8582(545_000, 25_000),
      form8959: {
        isAttached: true,
        filingThresholdDollars: wholeDollars(200_000),
        w2MedicareWagesDollars: wholeDollars(225_000),
        additionalMedicareTaxOnWagesDollars: wholeDollars(225),
        netSeEarningsDollars: wholeDollars(0),
        remainingThresholdForSeDollars: wholeDollars(0),
        additionalMedicareTaxOnSeDollars: wholeDollars(0),
        totalAdditionalMedicareTaxLine18Dollars: wholeDollars(225),
        excessBox6MedicareWithholdingCreditLine24Dollars: wholeDollars(225),
      },
      form8960: {
        isAttached: true,
        filingThresholdDollars: wholeDollars(200_000),
        netInvestmentIncomeDollars: wholeDollars(320_000),
        magiWithForm2555AddBackDollars: wholeDollars(545_000),
        excessMagiOverThresholdDollars: wholeDollars(345_000),
        taxableNiiBaseDollars: wholeDollars(320_000),
        netInvestmentIncomeTaxLine17Dollars: wholeDollars(12_160),
      },
      form6251: {
        isAttached: true,
        regularTaxableIncomeUnflooredDollars: wholeDollars(516_600),
        saltAddBackDollars: wholeDollars(28_400),
        privateActivityBondInterestDollars: wholeDollars(0),
        otherAmtAdjustmentsDollars: wholeDollars(0),
        amtiBeforeMfsAddBackDollars: wholeDollars(545_000),
        mfsAddBackDollars: wholeDollars(0),
        amtiDollars: wholeDollars(545_000),
        exemptionBeforePhaseoutDollars: wholeDollars(90_100),
        exemptionPhaseoutReductionDollars: wholeDollars(22_500),
        allowableExemptionDollars: wholeDollars(67_600),
        amtTaxableExcessDollars: wholeDollars(477_400),
        tentativeMinimumTaxDollars: wholeDollars(88_924),
        regularTaxForAmtComparisonDollars: wholeDollars(87_782),
        amtTaxLine11Dollars: wholeDollars(1_142),
        usedPartIIIPreferentialRates: true,
      },
      form4868: makeZeroForm4868(101_309, 60_225),
      attachedForms: ['F1040', 'SCH_2', 'SCH_A', 'SCH_D', 'F8959', 'F8960', 'F6251'],
      expectedTier2LintCodes: [
        'INFO_SALT_CAP_PHASEOUT_APPLIED',
        'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED',
      ],
    },
  },

  // S4B-07: ISO spread (Form 6251 Line 2i) + Private Activity Bond interest + LTCG preferential AMT ceiling
  {
    id: 'S4B-07',
    stratum: '4b',
    isPrimary: true,
    taxYear: 2026,
    title: 'ISO spread (Form 6251 Line 2i) + Private Activity Bond interest + LTCG preferential AMT rate ceiling',
    description:
      'MFJ filer with $710k regular taxable income ($450k W-2 + $300k LTCG - $40k itemized), $10k SALT, $20k PAB interest, and $530k ISO spread reaches $1,270,000 AMTI (> $1,252,700), triggering $135,000 OBBBA 50% exemption phaseout and Form 6251 Part III preferential LTCG rates ($181,142 AMT).',
    authorityCitation: 'IRC § 55(b)(3), § 55(d)(2), § 56(b)(3), § 57(a)(5); Form 6251 Parts I–III',
    input: buildS4b07Input(2026),
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 450_000,
        line2aTaxExemptInterest: 20_000,
        line7aCapitalGainDistributions: 300_000,
        line9TotalIncome: 750_000,
        line11AdjustedGrossIncome: 750_000,
        line12eStandardDeduction: 40_000,
        line12eDeductionMethod: 'ITEMIZED',
        line15TaxableIncome: 710_000,
        line16Tax: 133_927,
        line17Schedule2PartITax: 181_142,
        line18TaxPlusSchedule2: 315_069,
        line23OtherTaxes: 13_200,
        line24TotalTax: 328_269,
        line25aWithheldW2: 110_000,
        line25cWithheldOther: 2_250,
        line25dTotalWithheld: 112_250,
        line33TotalPayments: 112_250,
        line34Overpaid: 0,
        line37AmountYouOwe: 216_019,
        taxComputationMethod: 'QDCGTW',
      }),
      schedule1: makeSch1Expected({ isAttached: false }),
      schedule2: makeSch2Expected({
        line1Amt: 181_142,
        line11Med: 1_800,
        line12Niit: 11_400,
      }),
      schedule3: {
        isAttached: false,
        line1ForeignTaxCreditDollars: wholeDollars(0),
        line8TotalNonrefundableCreditsDollars: wholeDollars(0),
        line10ExtensionPaymentDollars: wholeDollars(0),
        line11ExcessSocialSecurityWithheldDollars: wholeDollars(0),
        line15TotalOtherPaymentsDollars: wholeDollars(0),
      },
      scheduleE: makeZeroSchE(),
      form8582: makeZeroForm8582(750_000, 25_000),
      form8959: {
        isAttached: true,
        filingThresholdDollars: wholeDollars(250_000),
        w2MedicareWagesDollars: wholeDollars(450_000),
        additionalMedicareTaxOnWagesDollars: wholeDollars(1_800),
        netSeEarningsDollars: wholeDollars(0),
        remainingThresholdForSeDollars: wholeDollars(0),
        additionalMedicareTaxOnSeDollars: wholeDollars(0),
        totalAdditionalMedicareTaxLine18Dollars: wholeDollars(1_800),
        excessBox6MedicareWithholdingCreditLine24Dollars: wholeDollars(2_250),
      },
      form8960: {
        isAttached: true,
        filingThresholdDollars: wholeDollars(250_000),
        netInvestmentIncomeDollars: wholeDollars(300_000),
        magiWithForm2555AddBackDollars: wholeDollars(750_000),
        excessMagiOverThresholdDollars: wholeDollars(500_000),
        taxableNiiBaseDollars: wholeDollars(300_000),
        netInvestmentIncomeTaxLine17Dollars: wholeDollars(11_400),
      },
      form6251: {
        isAttached: true,
        regularTaxableIncomeUnflooredDollars: wholeDollars(710_000),
        saltAddBackDollars: wholeDollars(10_000),
        privateActivityBondInterestDollars: wholeDollars(20_000),
        otherAmtAdjustmentsDollars: wholeDollars(530_000),
        amtiBeforeMfsAddBackDollars: wholeDollars(1_270_000),
        mfsAddBackDollars: wholeDollars(0),
        amtiDollars: wholeDollars(1_270_000),
        exemptionBeforePhaseoutDollars: wholeDollars(140_200),
        exemptionPhaseoutReductionDollars: wholeDollars(135_000),
        allowableExemptionDollars: wholeDollars(5_200),
        amtTaxableExcessDollars: wholeDollars(1_264_800),
        tentativeMinimumTaxDollars: wholeDollars(315_069),
        regularTaxForAmtComparisonDollars: wholeDollars(133_927),
        amtTaxLine11Dollars: wholeDollars(181_142),
        usedPartIIIPreferentialRates: true,
      },
      form4868: makeZeroForm4868(328_269, 112_250),
      attachedForms: ['F1040', 'SCH_2', 'SCH_A', 'SCH_D', 'F8959', 'F8960', 'F6251'],
      expectedTier2LintCodes: ['INFO_SALT_CAP_PHASEOUT_APPLIED', 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED'],
    },
  },

  // S4B-08: Form 4868 extension payment + Real Estate Professional non-passive rental election combined Tier 2 stress case
  {
    id: 'S4B-08',
    stratum: '4b',
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 4868 extension payment + Real Estate Professional non-passive rental election combined Tier 2 stress case',
    description:
      'MFJ filer ($266k W-2, $10k qualified dividends, -$30k Real Estate Professional Schedule E loss -> $246k AGI) bypasses Form 8582 ($0 suspended despite AGI > $150k), triggers Form 8959 ($144 tax, $594 Box 6 credit), keeps Form 8960 at $0, and pays $5,000 with Form 4868 out-of-country extension.',
    authorityCitation: 'IRC § 469(c)(7), § 6081; Schedule E; Form 4868; Form 8959; Schedule 3 Line 10',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            wagesCents: 26_600_000,
            fedWithheldCents: 3_000_000,
            // 1.45% * $266,000 ($3,857) + 0.9% * $66,000 ($594) = $4,451
            box6MedicareTaxWithheldCents: 445_100,
          }),
        ],
        dividends1099: [
          {
            payer_ref: payerRef('brok_repro'),
            box1aOrdinaryDividendsCents: cents(1_000_000),
            box1bQualifiedDividendsCents: cents(1_000_000),
          },
        ],
        scheduleERentals: [
          {
            rental_ref: rentalRef('rental_repro_1'),
            propertyType: 'MULTI_FAMILY',
            activeParticipationInd: true,
            realEstateProfessionalInd: true,
            rentsReceivedCents: cents(4_800_000),
            mortgageInterestPaidBanksCents: cents(3_600_000),
            taxesCents: cents(1_000_000),
            insuranceCents: cents(400_000),
            repairsCents: cents(800_000),
            priorYearContinuingDepreciationCents: cents(2_000_000),
          },
        ],
      },
      payments: {
        extensionPaymentCents: cents(500_000),
      },
      extension4868: {
        requestingExtensionInd: true,
        outOfCountryOnDueDateInd: true,
        estimatedTotalTaxLiabilityCents: cents(3_800_000),
        amountPaidWithExtensionCents: cents(500_000),
      },
    }),
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 266_000,
        line3aQualifiedDividends: 10_000,
        line3bOrdinaryDividends: 10_000,
        line8AdditionalIncome: -30_000,
        line9TotalIncome: 246_000,
        line11AdjustedGrossIncome: 246_000,
        line12eStandardDeduction: 32_200,
        line15TaxableIncome: 213_800,
        line16Tax: 35_760,
        line23OtherTaxes: 144,
        line24TotalTax: 35_904,
        line25aWithheldW2: 30_000,
        line25cWithheldOther: 594,
        line25dTotalWithheld: 30_594,
        line31Schedule3Line15Payments: 5_000,
        line32TotalOtherPayments: 5_000,
        line33TotalPayments: 35_594,
        line34Overpaid: 0,
        line37AmountYouOwe: 310,
        taxComputationMethod: 'QDCGTW',
      }),
      schedule1: makeSch1Expected({ isAttached: true, line5: -30_000 }),
      schedule2: makeSch2Expected({ line11Med: 144 }),
      schedule3: {
        isAttached: true,
        line1ForeignTaxCreditDollars: wholeDollars(0),
        line8TotalNonrefundableCreditsDollars: wholeDollars(0),
        line10ExtensionPaymentDollars: wholeDollars(5_000),
        line11ExcessSocialSecurityWithheldDollars: wholeDollars(0),
        line15TotalOtherPaymentsDollars: wholeDollars(5_000),
      },
      scheduleE: {
        isAttached: true,
        requiresOverflowStatementPdf: false,
        properties: [
          {
            rental_ref: rentalRef('rental_repro_1'),
            owner: 'TAXPAYER',
            propertyType: 'MULTI_FAMILY',
            rentsReceivedDollars: wholeDollars(48_000),
            totalExpensesIncludingDepreciationDollars: wholeDollars(78_000),
            netIncomeOrLossBeforePalDollars: wholeDollars(-30_000),
            priorYearUnallowedLossDollars: wholeDollars(0),
          },
        ],
        totalRentalNetBeforePalDollars: wholeDollars(-30_000),
      },
      form8582: {
        isAttached: false,
        totalRentalNetBeforePalDollars: wholeDollars(-30_000),
        priorYearUnallowedPassiveLossAppliedDollars: wholeDollars(0),
        modifiedAgiForPalDollars: wholeDollars(276_000),
        specialAllowanceMaxDollars: wholeDollars(0),
        specialAllowanceAllowedDollars: wholeDollars(0),
        allowablePassiveLossDollars: wholeDollars(0),
        suspendedPassiveLossCarryforwardOutDollars: wholeDollars(0),
        netScheduleEToSchedule1Line5Dollars: wholeDollars(-30_000),
      },
      form8959: {
        isAttached: true,
        filingThresholdDollars: wholeDollars(250_000),
        w2MedicareWagesDollars: wholeDollars(266_000),
        additionalMedicareTaxOnWagesDollars: wholeDollars(144),
        netSeEarningsDollars: wholeDollars(0),
        remainingThresholdForSeDollars: wholeDollars(0),
        additionalMedicareTaxOnSeDollars: wholeDollars(0),
        totalAdditionalMedicareTaxLine18Dollars: wholeDollars(144),
        excessBox6MedicareWithholdingCreditLine24Dollars: wholeDollars(594),
      },
      form8960: makeZeroForm8960(250_000, 10_000, 246_000),
      form6251: {
        isAttached: false,
        regularTaxableIncomeUnflooredDollars: wholeDollars(213_800),
        saltAddBackDollars: wholeDollars(32_200),
        privateActivityBondInterestDollars: wholeDollars(0),
        otherAmtAdjustmentsDollars: wholeDollars(0),
        amtiBeforeMfsAddBackDollars: wholeDollars(246_000),
        mfsAddBackDollars: wholeDollars(0),
        amtiDollars: wholeDollars(246_000),
        exemptionBeforePhaseoutDollars: wholeDollars(140_200),
        exemptionPhaseoutReductionDollars: wholeDollars(0),
        allowableExemptionDollars: wholeDollars(140_200),
        amtTaxableExcessDollars: wholeDollars(105_800),
        tentativeMinimumTaxDollars: wholeDollars(26_408),
        regularTaxForAmtComparisonDollars: wholeDollars(35_760),
        amtTaxLine11Dollars: wholeDollars(0),
        usedPartIIIPreferentialRates: true,
      },
      form4868: {
        isAttached: true,
        estimatedTotalTaxDollars: wholeDollars(38_000),
        totalPaymentsDollars: wholeDollars(30_594),
        balanceDueDollars: wholeDollars(7_406),
        amountPayingWithExtensionDollars: wholeDollars(5_000),
        outOfCountryOnDueDateInd: true,
      },
      attachedForms: ['F1040', 'SCH_B', 'SCH_3', 'SCH_1', 'SCH_2', 'SCH_E', 'F8959', 'F4868'],
      expectedTier2LintCodes: ['WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED'],
    },
  },
];

/**
 * Paired variant cases for Stratum 4b boundary & cross-year coverage:
 * - MFS lived-together ($0 allowance) vs MFS lived-apart ($12,500 over $50k-$75k)
 * - Exact 3-property Schedule E direct column boundary (no overflow PDF)
 * - MFJ $275k Form 8960 NIIT + Form 8959 employer withholding refund variant
 * - TY 2025 25% vs TY 2026 50% AMT phaseout paired comparison above $1,252,700
 */
export const STRATUM_4B_VARIANT_CASES: readonly Stratum4bGoldenCase[] = [
  // Variant 1: MFS lived together -> $0 Form 8582 allowance (IRC § 469(i)(5)(B))
  {
    id: 'S4B-02-MFS-TOGETHER',
    stratum: '4b',
    isPrimary: false,
    taxYear: 2026,
    title: 'MFS lived together at any time during year -> $0 Form 8582 active participation allowance',
    description:
      'Same rental property as S4B-02 filed MFS without living apart all year: IRC § 469(i)(5)(B) sets special allowance to $0 even at $60,000 MAGI, suspending all $28,000 passive losses.',
    authorityCitation: 'IRC § 469(i)(5)(B); Form 8582 Part II',
    input: buildS4b02Input('MFS', 60_000, false),
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 60_000,
        line8AdditionalIncome: 0,
        line9TotalIncome: 60_000,
        line11AdjustedGrossIncome: 60_000,
        line12eStandardDeduction: 16_100,
        line15TaxableIncome: 43_900,
        line16Tax: 5_023,
        line24TotalTax: 5_023,
        line25aWithheldW2: 7_200,
        line33TotalPayments: 7_200,
        line34Overpaid: 2_177,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      schedule1: makeSch1Expected({ isAttached: false }),
      schedule2: makeSch2Expected({}),
      schedule3: {
        isAttached: false,
        line1ForeignTaxCreditDollars: wholeDollars(0),
        line8TotalNonrefundableCreditsDollars: wholeDollars(0),
        line10ExtensionPaymentDollars: wholeDollars(0),
        line11ExcessSocialSecurityWithheldDollars: wholeDollars(0),
        line15TotalOtherPaymentsDollars: wholeDollars(0),
      },
      scheduleE: {
        isAttached: true,
        requiresOverflowStatementPdf: false,
        properties: [
          {
            rental_ref: rentalRef('rental_mf_1'),
            owner: 'TAXPAYER',
            propertyType: 'MULTI_FAMILY',
            rentsReceivedDollars: wholeDollars(30_000),
            totalExpensesIncludingDepreciationDollars: wholeDollars(50_000),
            netIncomeOrLossBeforePalDollars: wholeDollars(-20_000),
            priorYearUnallowedLossDollars: wholeDollars(8_000),
          },
        ],
        totalRentalNetBeforePalDollars: wholeDollars(-20_000),
      },
      form8582: {
        isAttached: true,
        totalRentalNetBeforePalDollars: wholeDollars(-20_000),
        priorYearUnallowedPassiveLossAppliedDollars: wholeDollars(0),
        modifiedAgiForPalDollars: wholeDollars(60_000),
        specialAllowanceMaxDollars: wholeDollars(0),
        specialAllowanceAllowedDollars: wholeDollars(0),
        allowablePassiveLossDollars: wholeDollars(0),
        suspendedPassiveLossCarryforwardOutDollars: wholeDollars(28_000),
        netScheduleEToSchedule1Line5Dollars: wholeDollars(0),
      },
      form8959: makeZeroForm8959(125_000, 60_000),
      form8960: makeZeroForm8960(125_000, 0, 60_000),
      form6251: {
        isAttached: false,
        regularTaxableIncomeUnflooredDollars: wholeDollars(43_900),
        saltAddBackDollars: wholeDollars(16_100),
        privateActivityBondInterestDollars: wholeDollars(0),
        otherAmtAdjustmentsDollars: wholeDollars(0),
        amtiBeforeMfsAddBackDollars: wholeDollars(60_000),
        mfsAddBackDollars: wholeDollars(0),
        amtiDollars: wholeDollars(60_000),
        exemptionBeforePhaseoutDollars: wholeDollars(70_100),
        exemptionPhaseoutReductionDollars: wholeDollars(0),
        allowableExemptionDollars: wholeDollars(70_100),
        amtTaxableExcessDollars: wholeDollars(0),
        tentativeMinimumTaxDollars: wholeDollars(0),
        regularTaxForAmtComparisonDollars: wholeDollars(5_023),
        amtTaxLine11Dollars: wholeDollars(0),
        usedPartIIIPreferentialRates: false,
      },
      form4868: makeZeroForm4868(5_023, 7_200),
      attachedForms: ['F1040', 'SCH_E', 'F8582'],
      expectedTier2LintCodes: ['INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD'],
    },
  },

  // Variant 2: MFS lived apart all year -> $12,500 allowance phased out above $50,000
  {
    id: 'S4B-02-MFS-APART',
    stratum: '4b',
    isPrimary: false,
    taxYear: 2026,
    title: 'MFS lived apart all year -> $12,500 Form 8582 allowance phased out above $50,000 MAGI',
    description:
      'Same rental property as S4B-02 filed MFS with mfsLivedApartAllYearInd=true at $60,000 MAGI ($10,000 over $50k threshold): $12,500 allowance reduces by $5,000 to $7,500 allowed, suspending $20,500 forward.',
    authorityCitation: 'IRC § 469(i)(5)(A); Form 8582 Part II',
    input: buildS4b02Input('MFS', 60_000, true),
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 60_000,
        line8AdditionalIncome: -7_500,
        line9TotalIncome: 52_500,
        line11AdjustedGrossIncome: 52_500,
        line12eStandardDeduction: 16_100,
        line15TaxableIncome: 36_400,
        line16Tax: 4_123,
        line24TotalTax: 4_123,
        line25aWithheldW2: 7_200,
        line33TotalPayments: 7_200,
        line34Overpaid: 3_077,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      schedule1: makeSch1Expected({ isAttached: true, line5: -7_500 }),
      schedule2: makeSch2Expected({}),
      schedule3: {
        isAttached: false,
        line1ForeignTaxCreditDollars: wholeDollars(0),
        line8TotalNonrefundableCreditsDollars: wholeDollars(0),
        line10ExtensionPaymentDollars: wholeDollars(0),
        line11ExcessSocialSecurityWithheldDollars: wholeDollars(0),
        line15TotalOtherPaymentsDollars: wholeDollars(0),
      },
      scheduleE: {
        isAttached: true,
        requiresOverflowStatementPdf: false,
        properties: [
          {
            rental_ref: rentalRef('rental_mf_1'),
            owner: 'TAXPAYER',
            propertyType: 'MULTI_FAMILY',
            rentsReceivedDollars: wholeDollars(30_000),
            totalExpensesIncludingDepreciationDollars: wholeDollars(50_000),
            netIncomeOrLossBeforePalDollars: wholeDollars(-20_000),
            priorYearUnallowedLossDollars: wholeDollars(8_000),
          },
        ],
        totalRentalNetBeforePalDollars: wholeDollars(-20_000),
      },
      form8582: {
        isAttached: true,
        totalRentalNetBeforePalDollars: wholeDollars(-20_000),
        priorYearUnallowedPassiveLossAppliedDollars: wholeDollars(7_500),
        modifiedAgiForPalDollars: wholeDollars(60_000),
        specialAllowanceMaxDollars: wholeDollars(7_500),
        specialAllowanceAllowedDollars: wholeDollars(7_500),
        allowablePassiveLossDollars: wholeDollars(7_500),
        suspendedPassiveLossCarryforwardOutDollars: wholeDollars(20_500),
        netScheduleEToSchedule1Line5Dollars: wholeDollars(-7_500),
      },
      form8959: makeZeroForm8959(125_000, 60_000),
      form8960: makeZeroForm8960(125_000, 0, 52_500),
      form6251: {
        isAttached: false,
        regularTaxableIncomeUnflooredDollars: wholeDollars(36_400),
        saltAddBackDollars: wholeDollars(16_100),
        privateActivityBondInterestDollars: wholeDollars(0),
        otherAmtAdjustmentsDollars: wholeDollars(0),
        amtiBeforeMfsAddBackDollars: wholeDollars(52_500),
        mfsAddBackDollars: wholeDollars(0),
        amtiDollars: wholeDollars(52_500),
        exemptionBeforePhaseoutDollars: wholeDollars(70_100),
        exemptionPhaseoutReductionDollars: wholeDollars(0),
        allowableExemptionDollars: wholeDollars(70_100),
        amtTaxableExcessDollars: wholeDollars(0),
        tentativeMinimumTaxDollars: wholeDollars(0),
        regularTaxForAmtComparisonDollars: wholeDollars(4_123),
        amtTaxLine11Dollars: wholeDollars(0),
        usedPartIIIPreferentialRates: false,
      },
      form4868: makeZeroForm4868(4_123, 7_200),
      attachedForms: ['F1040', 'SCH_1', 'SCH_E', 'F8582'],
      expectedTier2LintCodes: ['INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD'],
    },
  },

  // Variant 3: Exact 3-property Schedule E direct boundary (requiresOverflowStatementPdf = false)
  {
    id: 'S4B-03-EXACT-3',
    stratum: '4b',
    isPrimary: false,
    taxYear: 2026,
    title: 'Exact 3-property Schedule E Part I boundary (Columns A–C without overflow PDF)',
    description:
      'Same first 3 properties as S4B-03 stay at exact 3-column limit (requiresOverflowStatementPdf=false) with -$13,000 allowed rental loss.',
    authorityCitation: 'Schedule E Part I Instructions (3-property direct column limit)',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        w2: [makeConsistentW2({ wagesCents: 9_500_000, fedWithheldCents: 900_000 })],
        scheduleERentals: buildS4b03Properties(3),
      },
    }),
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 95_000,
        line8AdditionalIncome: -13_000,
        line9TotalIncome: 82_000,
        line11AdjustedGrossIncome: 82_000,
        line12eStandardDeduction: 32_200,
        line15TaxableIncome: 49_800,
        line16Tax: 5_483,
        line24TotalTax: 5_483,
        line25aWithheldW2: 9_000,
        line33TotalPayments: 9_000,
        line34Overpaid: 3_517,
        line37AmountYouOwe: 0,
        taxComputationMethod: 'TAX_TABLE',
      }),
      schedule1: makeSch1Expected({ isAttached: true, line5: -13_000 }),
      schedule2: makeSch2Expected({}),
      schedule3: {
        isAttached: false,
        line1ForeignTaxCreditDollars: wholeDollars(0),
        line8TotalNonrefundableCreditsDollars: wholeDollars(0),
        line10ExtensionPaymentDollars: wholeDollars(0),
        line11ExcessSocialSecurityWithheldDollars: wholeDollars(0),
        line15TotalOtherPaymentsDollars: wholeDollars(0),
      },
      scheduleE: {
        isAttached: true,
        requiresOverflowStatementPdf: false,
        properties: [
          {
            rental_ref: rentalRef('rental_1_vac'),
            owner: 'TAXPAYER',
            propertyType: 'VACATION_SHORT_TERM',
            rentsReceivedDollars: wholeDollars(18_000),
            totalExpensesIncludingDepreciationDollars: wholeDollars(18_000),
            netIncomeOrLossBeforePalDollars: wholeDollars(0),
            priorYearUnallowedLossDollars: wholeDollars(0),
          },
          {
            rental_ref: rentalRef('rental_2_sfh'),
            owner: 'TAXPAYER',
            propertyType: 'SINGLE_FAMILY',
            rentsReceivedDollars: wholeDollars(22_000),
            totalExpensesIncludingDepreciationDollars: wholeDollars(28_000),
            netIncomeOrLossBeforePalDollars: wholeDollars(-6_000),
            priorYearUnallowedLossDollars: wholeDollars(0),
          },
          {
            rental_ref: rentalRef('rental_3_sfh'),
            owner: 'TAXPAYER',
            propertyType: 'SINGLE_FAMILY',
            rentsReceivedDollars: wholeDollars(20_000),
            totalExpensesIncludingDepreciationDollars: wholeDollars(27_000),
            netIncomeOrLossBeforePalDollars: wholeDollars(-7_000),
            priorYearUnallowedLossDollars: wholeDollars(0),
          },
        ],
        totalRentalNetBeforePalDollars: wholeDollars(-13_000),
      },
      form8582: {
        isAttached: true,
        totalRentalNetBeforePalDollars: wholeDollars(-13_000),
        priorYearUnallowedPassiveLossAppliedDollars: wholeDollars(0),
        modifiedAgiForPalDollars: wholeDollars(95_000),
        specialAllowanceMaxDollars: wholeDollars(25_000),
        specialAllowanceAllowedDollars: wholeDollars(13_000),
        allowablePassiveLossDollars: wholeDollars(13_000),
        suspendedPassiveLossCarryforwardOutDollars: wholeDollars(0),
        netScheduleEToSchedule1Line5Dollars: wholeDollars(-13_000),
      },
      form8959: makeZeroForm8959(250_000, 95_000),
      form8960: makeZeroForm8960(250_000, 0, 82_000),
      form6251: {
        isAttached: false,
        regularTaxableIncomeUnflooredDollars: wholeDollars(49_800),
        saltAddBackDollars: wholeDollars(32_200),
        privateActivityBondInterestDollars: wholeDollars(0),
        otherAmtAdjustmentsDollars: wholeDollars(0),
        amtiBeforeMfsAddBackDollars: wholeDollars(82_000),
        mfsAddBackDollars: wholeDollars(0),
        amtiDollars: wholeDollars(82_000),
        exemptionBeforePhaseoutDollars: wholeDollars(140_200),
        exemptionPhaseoutReductionDollars: wholeDollars(0),
        allowableExemptionDollars: wholeDollars(140_200),
        amtTaxableExcessDollars: wholeDollars(0),
        tentativeMinimumTaxDollars: wholeDollars(0),
        regularTaxForAmtComparisonDollars: wholeDollars(5_483),
        amtTaxLine11Dollars: wholeDollars(0),
        usedPartIIIPreferentialRates: false,
      },
      form4868: makeZeroForm4868(5_483, 9_000),
      attachedForms: ['F1040', 'SCH_1', 'SCH_E', 'F8582'],
      expectedTier2LintCodes: ['WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT'],
    },
  },

  // Variant 4: MFJ $275k NIIT + Form 8959 employer $200k withholding refund variant
  {
    id: 'S4B-05-MFJ-275K',
    stratum: '4b',
    isPrimary: false,
    taxYear: 2026,
    title: 'MFJ $275k MAGI hitting Form 8960 NIIT ($950) with $0 Form 8959 tax + $396 Box 6 excess credit',
    description:
      'MFJ filer with $244,000 W-2 wages + $31,000 qualified dividends ($275,000 MAGI) owes $950 NIIT (3.8% on $25,000 excess over $250,000) while owing $0 Form 8959 tax and reclaiming $396 Additional Medicare Tax withheld by employer over $200,000.',
    authorityCitation: 'IRC § 1411(b)(1), § 3101(b)(2)(A), § 3102(f)(1); Form 8959 Part V & Form 8960',
    input: parseInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        w2: [
          makeConsistentW2({
            wagesCents: 24_400_000,
            fedWithheldCents: 4_000_000,
            // 1.45% * $244,000 ($3,538) + 0.9% * $44,000 ($396) = $3,934
            box6MedicareTaxWithheldCents: 393_400,
          }),
        ],
        dividends1099: [
          {
            payer_ref: payerRef('brok_mfj_275'),
            box1aOrdinaryDividendsCents: cents(3_100_000),
            box1bQualifiedDividendsCents: cents(3_100_000),
          },
        ],
      },
    }),
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 244_000,
        line3aQualifiedDividends: 31_000,
        line3bOrdinaryDividends: 31_000,
        line9TotalIncome: 275_000,
        line11AdjustedGrossIncome: 275_000,
        line12eStandardDeduction: 32_200,
        line15TaxableIncome: 242_800,
        line16Tax: 40_678,
        line23OtherTaxes: 950,
        line24TotalTax: 41_628,
        line25aWithheldW2: 40_000,
        line25cWithheldOther: 396,
        line25dTotalWithheld: 40_396,
        line33TotalPayments: 40_396,
        line34Overpaid: 0,
        line37AmountYouOwe: 1_232,
        taxComputationMethod: 'QDCGTW',
      }),
      schedule1: makeSch1Expected({ isAttached: false }),
      schedule2: makeSch2Expected({ line12Niit: 950 }),
      schedule3: {
        isAttached: false,
        line1ForeignTaxCreditDollars: wholeDollars(0),
        line8TotalNonrefundableCreditsDollars: wholeDollars(0),
        line10ExtensionPaymentDollars: wholeDollars(0),
        line11ExcessSocialSecurityWithheldDollars: wholeDollars(0),
        line15TotalOtherPaymentsDollars: wholeDollars(0),
      },
      scheduleE: makeZeroSchE(),
      form8582: makeZeroForm8582(275_000, 25_000),
      form8959: {
        isAttached: true,
        filingThresholdDollars: wholeDollars(250_000),
        w2MedicareWagesDollars: wholeDollars(244_000),
        additionalMedicareTaxOnWagesDollars: wholeDollars(0),
        netSeEarningsDollars: wholeDollars(0),
        remainingThresholdForSeDollars: wholeDollars(6_000),
        additionalMedicareTaxOnSeDollars: wholeDollars(0),
        totalAdditionalMedicareTaxLine18Dollars: wholeDollars(0),
        excessBox6MedicareWithholdingCreditLine24Dollars: wholeDollars(396),
      },
      form8960: {
        isAttached: true,
        filingThresholdDollars: wholeDollars(250_000),
        netInvestmentIncomeDollars: wholeDollars(31_000),
        magiWithForm2555AddBackDollars: wholeDollars(275_000),
        excessMagiOverThresholdDollars: wholeDollars(25_000),
        taxableNiiBaseDollars: wholeDollars(25_000),
        netInvestmentIncomeTaxLine17Dollars: wholeDollars(950),
      },
      form6251: {
        isAttached: false,
        regularTaxableIncomeUnflooredDollars: wholeDollars(242_800),
        saltAddBackDollars: wholeDollars(32_200),
        privateActivityBondInterestDollars: wholeDollars(0),
        otherAmtAdjustmentsDollars: wholeDollars(0),
        amtiBeforeMfsAddBackDollars: wholeDollars(275_000),
        mfsAddBackDollars: wholeDollars(0),
        amtiDollars: wholeDollars(275_000),
        exemptionBeforePhaseoutDollars: wholeDollars(140_200),
        exemptionPhaseoutReductionDollars: wholeDollars(0),
        allowableExemptionDollars: wholeDollars(140_200),
        amtTaxableExcessDollars: wholeDollars(134_800),
        tentativeMinimumTaxDollars: wholeDollars(31_638),
        regularTaxForAmtComparisonDollars: wholeDollars(40_678),
        amtTaxLine11Dollars: wholeDollars(0),
        usedPartIIIPreferentialRates: true,
      },
      form4868: makeZeroForm4868(41_628, 40_396),
      attachedForms: ['F1040', 'SCH_B', 'SCH_2', 'F8959', 'F8960'],
      expectedTier2LintCodes: [],
    },
  },

  // Variant 5: TY 2025 25% AMT phaseout ($1,252,700) vs TY 2026 OBBBA 50% ($1,000,000) comparison
  {
    id: 'S4B-07-2025',
    stratum: '4b',
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 25% AMT phaseout ($1,252,700) paired against S4B-07 TY 2026 OBBBA 50% phaseout ($1,000,000)',
    description:
      'Identical $1,270,000 AMTI as S4B-07 evaluated under TY 2025 ruleset: 25% phaseout above $1,252,700 reduces $137,000 exemption by only $4,325 (leaving $132,675 exemption and $144,343 AMT) vs TY 2026 $135,000 reduction ($5,200 exemption, $181,142 AMT).',
    authorityCitation: 'Rev. Proc. 2024-40 § 2.11 vs. P.L. 119-21 (OBBBA) IRC § 55(d)(2)',
    input: buildS4b07Input(2025),
    expected: {
      f1040: makeF1040Expected({
        line1aWages: 450_000,
        line2aTaxExemptInterest: 20_000,
        line7aCapitalGainDistributions: 300_000,
        line9TotalIncome: 750_000,
        line11AdjustedGrossIncome: 750_000,
        line12eStandardDeduction: 40_000,
        line12eDeductionMethod: 'ITEMIZED',
        line15TaxableIncome: 710_000,
        line16Tax: 135_824,
        line17Schedule2PartITax: 144_343,
        line18TaxPlusSchedule2: 280_167,
        line23OtherTaxes: 13_200,
        line24TotalTax: 293_367,
        line25aWithheldW2: 110_000,
        line25cWithheldOther: 2_250,
        line25dTotalWithheld: 112_250,
        line33TotalPayments: 112_250,
        line34Overpaid: 0,
        line37AmountYouOwe: 181_117,
        taxComputationMethod: 'QDCGTW',
      }),
      schedule1: makeSch1Expected({ isAttached: false }),
      schedule2: makeSch2Expected({
        line1Amt: 144_343,
        line11Med: 1_800,
        line12Niit: 11_400,
      }),
      schedule3: {
        isAttached: false,
        line1ForeignTaxCreditDollars: wholeDollars(0),
        line8TotalNonrefundableCreditsDollars: wholeDollars(0),
        line10ExtensionPaymentDollars: wholeDollars(0),
        line11ExcessSocialSecurityWithheldDollars: wholeDollars(0),
        line15TotalOtherPaymentsDollars: wholeDollars(0),
      },
      scheduleE: makeZeroSchE(),
      form8582: makeZeroForm8582(750_000, 25_000),
      form8959: {
        isAttached: true,
        filingThresholdDollars: wholeDollars(250_000),
        w2MedicareWagesDollars: wholeDollars(450_000),
        additionalMedicareTaxOnWagesDollars: wholeDollars(1_800),
        netSeEarningsDollars: wholeDollars(0),
        remainingThresholdForSeDollars: wholeDollars(0),
        additionalMedicareTaxOnSeDollars: wholeDollars(0),
        totalAdditionalMedicareTaxLine18Dollars: wholeDollars(1_800),
        excessBox6MedicareWithholdingCreditLine24Dollars: wholeDollars(2_250),
      },
      form8960: {
        isAttached: true,
        filingThresholdDollars: wholeDollars(250_000),
        netInvestmentIncomeDollars: wholeDollars(300_000),
        magiWithForm2555AddBackDollars: wholeDollars(750_000),
        excessMagiOverThresholdDollars: wholeDollars(500_000),
        taxableNiiBaseDollars: wholeDollars(300_000),
        netInvestmentIncomeTaxLine17Dollars: wholeDollars(11_400),
      },
      form6251: {
        isAttached: true,
        regularTaxableIncomeUnflooredDollars: wholeDollars(710_000),
        saltAddBackDollars: wholeDollars(10_000),
        privateActivityBondInterestDollars: wholeDollars(20_000),
        otherAmtAdjustmentsDollars: wholeDollars(530_000),
        amtiBeforeMfsAddBackDollars: wholeDollars(1_270_000),
        mfsAddBackDollars: wholeDollars(0),
        amtiDollars: wholeDollars(1_270_000),
        exemptionBeforePhaseoutDollars: wholeDollars(137_000),
        exemptionPhaseoutReductionDollars: wholeDollars(4_325),
        allowableExemptionDollars: wholeDollars(132_675),
        amtTaxableExcessDollars: wholeDollars(1_137_325),
        tentativeMinimumTaxDollars: wholeDollars(280_167),
        regularTaxForAmtComparisonDollars: wholeDollars(135_824),
        amtTaxLine11Dollars: wholeDollars(144_343),
        usedPartIIIPreferentialRates: true,
      },
      form4868: makeZeroForm4868(293_367, 112_250),
      attachedForms: ['F1040', 'SCH_2', 'SCH_A', 'SCH_D', 'F8959', 'F8960', 'F6251'],
      expectedTier2LintCodes: ['INFO_SALT_CAP_PHASEOUT_APPLIED', 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED'],
    },
  },
];

/** Complete Stratum 4b Tier 2 suite (8 primary TY 2026 + 5 variant/paired cases = 13 cases). */
export const ALL_STRATUM_4B_CASES: readonly Stratum4bGoldenCase[] = [
  ...STRATUM_4B_GOLDEN_RETURNS,
  ...STRATUM_4B_VARIANT_CASES,
];
