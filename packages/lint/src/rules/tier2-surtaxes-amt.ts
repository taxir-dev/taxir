import {
  OWNER_ROLES,
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  addRational,
  getRuleset,
  maxDollars,
  minDollars,
  multiplyDollarsByRateBpsToDollars,
  multiplyDollarsByRationalToDollars,
  rational,
  roundCentsToDollars,
  roundRationalHalfUp,
  subDollars,
  wholeDollarsFromBigInt,
  type Cents,
  type ComputedForm6251Tier2,
  type ComputedForm8959Tier2,
  type ComputedForm8960Tier2,
  type ComputedPass3DeductionsTier1,
  type FilingStatus,
  type LintFinding,
  type OwnerRole,
  type Rational,
  type TaxBracketStep,
  type TaxIRReturnInput,
  type TaxYearRuleset,
  type WholeDollars,
} from '@taxir/core';

/** Wave 3 Tier 2 surtax & AMT lint codes emitted by `evaluateTier2SurtaxesAmtLint`. */
export const TIER2_SURTAXES_AMT_LINT_CODES = [
  'INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED',
  'INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED',
  'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED',
] as const;

export type Tier2SurtaxesAmtLintCode = (typeof TIER2_SURTAXES_AMT_LINT_CODES)[number];

/** Optional precomputed Tier 1/Tier 2 outputs passed into `evaluateTier2SurtaxesAmtLint`. */
export interface Tier2SurtaxesAmtLintContext {
  readonly form8959?: ComputedForm8959Tier2;
  readonly form8960?: ComputedForm8960Tier2;
  readonly form6251?: ComputedForm6251Tier2;
  readonly pass3?: ComputedPass3DeductionsTier1;
  readonly regularTaxLine16Dollars?: WholeDollars;
  readonly agiDollars?: WholeDollars;
}

interface FallbackIncomeAndTaxEstimate {
  readonly agiDollars: WholeDollars;
  readonly taxableInterestDollars: WholeDollars;
  readonly ordinaryDividendsDollars: WholeDollars;
  readonly qualifiedDividendsDollars: WholeDollars;
  readonly netCapGainForPreferentialDollars: WholeDollars;
  readonly line7aCapGainOrLossDollars: WholeDollars;
  readonly rentalNetDollars: WholeDollars;
  readonly netSeEarningsDollars: WholeDollars;
  readonly halfSeDeductionDollars: WholeDollars;
  readonly selectedMethod: 'STANDARD' | 'ITEMIZED';
  readonly deductibleSaltDollars: WholeDollars;
  readonly totalDeductionsDollars: WholeDollars;
  readonly unflooredRegularTiDollars: WholeDollars;
  readonly regularTaxDollars: WholeDollars;
}

function computeScheduleCProfitByOwner(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): {
  readonly totalDollars: WholeDollars;
  readonly seEligibleByOwner: Record<OwnerRole, WholeDollars>;
} {
  const homeOfficeRateCents = BigInt(
    ruleset.selfEmployment.simplifiedHomeOfficeRatePerSqFtDollars.value * 100
  );
  const maxSqFt = ruleset.selfEmployment.simplifiedHomeOfficeMaxSqFt.value;

  let totalCentsBig = 0n;
  const seByOwnerBig: Record<OwnerRole, bigint> = {
    TAXPAYER: 0n,
    SPOUSE: 0n,
  };

  for (const biz of input.income.scheduleC) {
    const grossCents =
      BigInt(biz.grossReceiptsCents) -
      BigInt(biz.returnsAndAllowancesCents) -
      BigInt(biz.costOfGoodsSoldCents) +
      BigInt(biz.otherIncomeCents);
    const expensesCents =
      BigInt(biz.advertisingExpensesCents) +
      BigInt(biz.carAndTruckExpensesCents) +
      BigInt(biz.contractLaborExpensesCents) +
      BigInt(biz.insuranceExpensesCents) +
      BigInt(biz.interestExpensesCents) +
      BigInt(biz.legalAndProfessionalExpensesCents) +
      BigInt(biz.officeExpensesCents) +
      BigInt(biz.rentOrLeaseExpensesCents) +
      BigInt(biz.repairsAndMaintenanceCents) +
      BigInt(biz.suppliesExpensesCents) +
      BigInt(biz.taxesAndLicensesExpensesCents) +
      BigInt(biz.travelAndMealsDeductibleCents) +
      BigInt(biz.utilitiesExpensesCents) +
      BigInt(biz.wagesPaidExpenseCents) +
      BigInt(biz.otherExpensesCents);
    const tentativeCents = grossCents - expensesCents;
    const clampedSqFt = Math.min(Math.max(0, biz.simplifiedHomeOfficeSqFt), maxSqFt);
    const rawHoCents = BigInt(clampedSqFt) * homeOfficeRateCents;
    const hoCents = tentativeCents > 0n ? (rawHoCents < tentativeCents ? rawHoCents : tentativeCents) : 0n;
    const netCents = tentativeCents - hoCents;

    totalCentsBig += netCents;
    if (!biz.statutoryEmployeeInd) {
      seByOwnerBig[biz.owner] += netCents;
    }
  }

  return {
    totalDollars: wholeDollarsFromBigInt(roundRationalHalfUp(totalCentsBig, 100n)),
    seEligibleByOwner: {
      TAXPAYER: wholeDollarsFromBigInt(roundRationalHalfUp(seByOwnerBig.TAXPAYER, 100n)),
      SPOUSE: wholeDollarsFromBigInt(roundRationalHalfUp(seByOwnerBig.SPOUSE, 100n)),
    },
  };
}

function estimateNetSeAndHalfSe(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  seEligibleByOwner: Record<OwnerRole, WholeDollars>
): {
  readonly netSeEarningsDollars: WholeDollars;
  readonly halfSeDeductionDollars: WholeDollars;
} {
  const isSeExempt = Boolean(
    input.selfEmployment?.exemptTotalizationInd ||
      input.selfEmployment?.exemptForm4361Ind ||
      input.selfEmployment?.exemptForm4029Ind
  );
  if (isSeExempt) {
    return { netSeEarningsDollars: ZERO_DOLLARS, halfSeDeductionDollars: ZERO_DOLLARS };
  }

  const seRules = ruleset.selfEmployment;
  const oasdiCap = ruleset.payroll.oasdiWageBaseDollars.value;
  let netSeEarningsDollars = ZERO_DOLLARS;
  let halfSeDeductionDollars = ZERO_DOLLARS;

  for (const owner of OWNER_ROLES) {
    const profit = seEligibleByOwner[owner];
    if (profit <= 0) continue;

    const ownerNetSe = multiplyDollarsByRationalToDollars(
      profit,
      BigInt(seRules.netEarningsFactorBps.value),
      10_000n
    );
    if (ownerNetSe < seRules.seFilingThresholdDollars.value) continue;

    let ssWagesCents = ZERO_CENTS;
    for (const w2 of input.income.w2) {
      if (w2.owner === owner) {
        ssWagesCents = addCents(ssWagesCents, w2.box3SsWagesCents, w2.box7SsTipsCents);
      }
    }
    const remainingOasdi = maxDollars(ZERO_DOLLARS, subDollars(oasdiCap, roundCentsToDollars(ssWagesCents)));
    const ssTax = multiplyDollarsByRateBpsToDollars(
      minDollars(ownerNetSe, remainingOasdi),
      seRules.oasdiSeRateBps.value
    );
    const medTax = multiplyDollarsByRateBpsToDollars(ownerNetSe, seRules.medicareSeRateBps.value);
    const totalOwnerSe = addDollars(ssTax, medTax);
    const ownerHalfSe = multiplyDollarsByRateBpsToDollars(totalOwnerSe, seRules.halfSeDeductionBps.value);

    netSeEarningsDollars = addDollars(netSeEarningsDollars, ownerNetSe);
    halfSeDeductionDollars = addDollars(halfSeDeductionDollars, ownerHalfSe);
  }

  return { netSeEarningsDollars, halfSeDeductionDollars };
}

function computeBracketTaxRational(
  amountDollars: WholeDollars,
  brackets: readonly TaxBracketStep[]
): Rational {
  if (amountDollars <= 0) {
    return rational(0n, 1n);
  }
  const amountBig = BigInt(amountDollars);
  let taxNum = 0n;
  for (const step of brackets) {
    const minBig = BigInt(step.minDollars);
    if (amountBig <= minBig) break;
    const maxBig = step.maxDollars !== null && BigInt(step.maxDollars) < amountBig
      ? BigInt(step.maxDollars)
      : amountBig;
    if (maxBig > minBig) {
      taxNum += (maxBig - minBig) * BigInt(step.rateBps);
    }
  }
  return rational(taxNum, 10_000n);
}

function computeSimpleRegularTaxDollars(
  taxableIncomeDollars: WholeDollars,
  qualifiedDividendsDollars: WholeDollars,
  netCapGainDollars: WholeDollars,
  filingStatus: FilingStatus,
  ruleset: TaxYearRuleset
): WholeDollars {
  if (taxableIncomeDollars <= 0) {
    return ZERO_DOLLARS;
  }

  const brackets = ruleset.ordinaryBrackets[filingStatus];
  const regAllExact = computeBracketTaxRational(taxableIncomeDollars, brackets);
  const regAllDollars = wholeDollarsFromBigInt(roundRationalHalfUp(regAllExact.num, regAllExact.den));

  const totalPref = addDollars(qualifiedDividendsDollars, netCapGainDollars);
  if (totalPref <= 0) {
    return regAllDollars;
  }

  const qdcgtw = ruleset.qdcgtw[filingStatus];
  const ordPortion = maxDollars(ZERO_DOLLARS, subDollars(taxableIncomeDollars, totalPref));
  const cap0 = minDollars(taxableIncomeDollars, qdcgtw.zeroRateCeilingDollars);
  const taxed0 = maxDollars(ZERO_DOLLARS, subDollars(cap0, minDollars(ordPortion, cap0)));
  const effPref = minDollars(taxableIncomeDollars, totalPref);
  const remAfter0 = subDollars(effPref, taxed0);
  const cap15 = minDollars(taxableIncomeDollars, qdcgtw.fifteenRateCeilingDollars);
  const room15 = maxDollars(ZERO_DOLLARS, subDollars(cap15, addDollars(ordPortion, taxed0)));
  const taxed15 = minDollars(remAfter0, room15);
  const taxed20 = subDollars(effPref, addDollars(taxed0, taxed15));

  const ordExact = computeBracketTaxRational(ordPortion, brackets);
  const wsExact = addRational(
    ordExact,
    addRational(
      rational(BigInt(taxed15) * 15n, 100n),
      rational(BigInt(taxed20) * 20n, 100n)
    )
  );
  const wsDollars = wholeDollarsFromBigInt(roundRationalHalfUp(wsExact.num, wsExact.den));

  return minDollars(regAllDollars, wsDollars);
}

function estimateIncomeAndTax(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): FallbackIncomeAndTaxEstimate {
  const { filingStatus } = input.header;

  const wagesDollars = roundCentsToDollars(
    addCents(...input.income.w2.map((slip) => slip.box1WagesCents))
  );
  const taxableInterestDollars = roundCentsToDollars(
    addCents(
      ...input.income.interest1099.map((slip) =>
        addCents(slip.box1InterestIncomeCents, slip.box3UsSavingsBondsTreasuryCents)
      )
    )
  );
  const earlyWithdrawalPenaltyDollars = roundCentsToDollars(
    addCents(...input.income.interest1099.map((slip) => slip.box2EarlyWithdrawalPenaltyCents))
  );
  const qualifiedDividendsDollars = roundCentsToDollars(
    addCents(...input.income.dividends1099.map((slip) => slip.box1bQualifiedDividendsCents))
  );
  const ordinaryDividendsDollars = roundCentsToDollars(
    addCents(...input.income.dividends1099.map((slip) => slip.box1aOrdinaryDividendsCents))
  );
  const capGainDistDollars = roundCentsToDollars(
    addCents(
      ...input.income.dividends1099.map((slip) => slip.box2aTotalCapitalGainDistributionsCents)
    )
  );

  // Capital assets (Schedule D net short/long + prior-year carryovers)
  const capAssets = input.income.capitalAssets;
  const lots = capAssets?.lots ?? [];
  let stSumCents = 0n;
  let ltSumCents = 0n;
  for (const lot of lots) {
    const gainCents =
      BigInt(lot.proceedsCents) - BigInt(lot.costBasisCents) + BigInt(lot.adjustmentAmtCents);
    if (lot.term === 'SHORT_TERM') {
      stSumCents += gainCents;
    } else {
      ltSumCents += gainCents;
    }
  }
  const stCarryDollars = roundCentsToDollars(capAssets?.priorShortTermLossCarryoverCents ?? ZERO_CENTS);
  const ltCarryDollars = roundCentsToDollars(capAssets?.priorLongTermLossCarryoverCents ?? ZERO_CENTS);
  const netStDollars = subDollars(
    wholeDollarsFromBigInt(roundRationalHalfUp(stSumCents, 100n)),
    stCarryDollars
  );
  const netLtDollars = subDollars(
    addDollars(
      wholeDollarsFromBigInt(roundRationalHalfUp(ltSumCents, 100n)),
      capGainDistDollars
    ),
    ltCarryDollars
  );
  const combinedCapGainDollars = addDollars(netStDollars, netLtDollars);
  const hasSchD = lots.length > 0 || stCarryDollars > 0 || ltCarryDollars > 0;
  const capLossCap = ruleset.capitalGains.netLossDeductionCapByStatus[filingStatus].value;
  const line7aCapGainOrLossDollars = hasSchD
    ? combinedCapGainDollars < 0
      ? wholeDollarsFromBigInt(
          -BigInt(minDollars(capLossCap, wholeDollarsFromBigInt(-BigInt(combinedCapGainDollars))))
        )
      : combinedCapGainDollars
    : capGainDistDollars;
  const netCapGainForPreferentialDollars = hasSchD
    ? minDollars(maxDollars(ZERO_DOLLARS, netLtDollars), maxDollars(ZERO_DOLLARS, combinedCapGainDollars))
    : maxDollars(ZERO_DOLLARS, capGainDistDollars);

  // 1099-R & Schedule C & Schedule SE
  const retirementDollars = roundCentsToDollars(
    addCents(
      ...input.income.retirement1099R.map((slip) =>
        slip.isRolloverInd ? ZERO_CENTS : slip.box2aTaxableAmountCents
      )
    )
  );
  const schC = computeScheduleCProfitByOwner(input, ruleset);
  const se = estimateNetSeAndHalfSe(input, ruleset, schC.seEligibleByOwner);

  // Schedule E net (positive passive/royalty net)
  let rentalNetCentsBig = 0n;
  for (const prop of input.income.scheduleERentals) {
    const exp = addCents(
      prop.advertisingCents,
      prop.autoAndTravelCents,
      prop.cleaningAndMaintenanceCents,
      prop.commissionsCents,
      prop.insuranceCents,
      prop.legalAndProfessionalCents,
      prop.managementFeesCents,
      prop.mortgageInterestPaidBanksCents,
      prop.otherInterestCents,
      prop.repairsCents,
      prop.suppliesCents,
      prop.taxesCents,
      prop.utilitiesCents,
      prop.priorYearContinuingDepreciationCents,
      prop.otherExpensesCents
    );
    rentalNetCentsBig += BigInt(prop.rentsReceivedCents) - BigInt(exp) - BigInt(prop.priorYearUnallowedLossCents);
  }
  const rentalNetDollars = maxDollars(
    ZERO_DOLLARS,
    wholeDollarsFromBigInt(roundRationalHalfUp(rentalNetCentsBig, 100n))
  );

  const agiDollars = subDollars(
    addDollars(
      wagesDollars,
      taxableInterestDollars,
      ordinaryDividendsDollars,
      retirementDollars,
      line7aCapGainOrLossDollars,
      schC.totalDollars,
      rentalNetDollars
    ),
    addDollars(se.halfSeDeductionDollars, earlyWithdrawalPenaltyDollars)
  );

  // Standard vs Itemized (SALT cap/phaseout + interest + other itemized)
  const itemized = input.deductions.itemized;
  const schARules = ruleset.scheduleA;
  const totalSaltPaid = roundCentsToDollars(
    addCents(
      itemized?.stateAndLocalIncomeOrSalesTaxCents ?? ZERO_CENTS,
      itemized?.stateAndLocalRealEstateTaxCents ?? ZERO_CENTS,
      itemized?.stateAndLocalPersonalPropertyTaxCents ?? ZERO_CENTS
    )
  );
  const baseSaltCap = schARules.saltBaseCapByStatus[filingStatus].value;
  const saltFloor = schARules.saltFloorByStatus[filingStatus].value;
  const saltThresh = schARules.saltMagiThresholdByStatus[filingStatus].value;
  const saltMagiExcess = maxDollars(ZERO_DOLLARS, subDollars(maxDollars(ZERO_DOLLARS, agiDollars), saltThresh));
  const rawSaltCapNum =
    BigInt(baseSaltCap) * 10_000n - BigInt(saltMagiExcess) * BigInt(schARules.saltPhaseoutRateBps.value);
  const saltFloorScaled = BigInt(saltFloor) * 10_000n;
  const effectiveSaltCap = wholeDollarsFromBigInt(
    roundRationalHalfUp(rawSaltCapNum > saltFloorScaled ? rawSaltCapNum : saltFloorScaled, 10_000n)
  );
  const deductibleSaltDollars = minDollars(totalSaltPaid, effectiveSaltCap);

  const medicalPaid = roundCentsToDollars(itemized?.medicalAndDentalExpensesCents ?? ZERO_CENTS);
  const medicalFloor = multiplyDollarsByRateBpsToDollars(
    maxDollars(ZERO_DOLLARS, agiDollars),
    schARules.medicalFloorBps.value
  );
  const deductibleMedical = maxDollars(ZERO_DOLLARS, subDollars(medicalPaid, medicalFloor));
  const deductibleInterest = roundCentsToDollars(
    addCents(
      itemized?.mortgageInterestLine8aCents ?? ZERO_CENTS,
      itemized?.mortgageInterestLine8bCents ?? ZERO_CENTS,
      itemized?.mortgagePointsCents ?? ZERO_CENTS,
      itemized?.investmentInterestCents ?? ZERO_CENTS
    )
  );
  const deductibleCharity = addDollars(
    roundCentsToDollars(itemized?.charitableCashCurrentYearCents ?? ZERO_CENTS),
    roundCentsToDollars(itemized?.charitableNonCashCurrentYearCents ?? ZERO_CENTS),
    roundCentsToDollars(itemized?.charitableCashPre2026CarryoverCents ?? ZERO_CENTS),
    roundCentsToDollars(itemized?.charitableNonCashPre2026CarryoverCents ?? ZERO_CENTS)
  );
  const otherItemized = roundCentsToDollars(itemized?.otherItemizedDeductionsCents ?? ZERO_CENTS);
  const otherwiseItemized = addDollars(
    deductibleMedical,
    deductibleSaltDollars,
    deductibleInterest,
    deductibleCharity,
    otherItemized
  );

  let sec68Reduction = ZERO_DOLLARS;
  if (schARules.sec68Enabled.value && otherwiseItemized > 0) {
    const excess37 = maxDollars(
      ZERO_DOLLARS,
      subDollars(agiDollars, schARules.sec68Bracket37ThresholdByStatus[filingStatus].value)
    );
    const cappedBase = minDollars(otherwiseItemized, excess37);
    if (cappedBase > 0) {
      sec68Reduction = multiplyDollarsByRationalToDollars(
        cappedBase,
        BigInt(schARules.sec68ReductionNumerator.value),
        BigInt(schARules.sec68ReductionDenominator.value)
      );
    }
  }
  const finalItemized = maxDollars(ZERO_DOLLARS, subDollars(otherwiseItemized, sec68Reduction));

  const stdBase =
    filingStatus === 'MFS' && input.header.spouseItemizes && ruleset.standardDeduction.mfsSpouseItemizesZeroRule.value
      ? ZERO_DOLLARS
      : ruleset.standardDeduction.baseByStatus[filingStatus].value;
  const forcedItemized =
    input.deductions.method === 'ITEMIZED' ||
    (filingStatus === 'MFS' && input.header.spouseItemizes);
  const selectedMethod: 'STANDARD' | 'ITEMIZED' =
    forcedItemized || finalItemized > stdBase ? 'ITEMIZED' : 'STANDARD';

  const totalDeductionsDollars = selectedMethod === 'ITEMIZED' ? finalItemized : stdBase;
  const unflooredRegularTiDollars = subDollars(agiDollars, totalDeductionsDollars);
  const regularTaxDollars = computeSimpleRegularTaxDollars(
    maxDollars(ZERO_DOLLARS, unflooredRegularTiDollars),
    qualifiedDividendsDollars,
    netCapGainForPreferentialDollars,
    filingStatus,
    ruleset
  );

  return {
    agiDollars,
    taxableInterestDollars,
    ordinaryDividendsDollars,
    qualifiedDividendsDollars,
    netCapGainForPreferentialDollars,
    line7aCapGainOrLossDollars,
    rentalNetDollars,
    netSeEarningsDollars: se.netSeEarningsDollars,
    halfSeDeductionDollars: se.halfSeDeductionDollars,
    selectedMethod,
    deductibleSaltDollars,
    totalDeductionsDollars,
    unflooredRegularTiDollars,
    regularTaxDollars,
  };
}

function computeSimpleAmtTaxDollars(params: {
  readonly amtiBeforeMfsAddBackDollars: WholeDollars;
  readonly filingStatus: FilingStatus;
  readonly ruleset: TaxYearRuleset;
  readonly regularTaxableIncomeFlooredDollars: WholeDollars;
  readonly qualifiedDividendsDollars: WholeDollars;
  readonly netCapGainDollars: WholeDollars;
  readonly regularTaxDollars: WholeDollars;
}): WholeDollars {
  const { amtiBeforeMfsAddBackDollars, filingStatus, ruleset } = params;
  const amtRules = ruleset.amt;
  const exemptionBefore = amtRules.exemptionByStatus[filingStatus].value;
  const phaseoutThresh = amtRules.phaseoutThresholdByStatus[filingStatus].value;
  const phaseoutRateBps = amtRules.phaseoutRateBps.value;

  let mfsAddBack = ZERO_DOLLARS;
  if (filingStatus === 'MFS') {
    const span = wholeDollarsFromBigInt(
      roundRationalHalfUp(BigInt(exemptionBefore) * 10_000n, BigInt(phaseoutRateBps))
    );
    const mfsZeroThresh = addDollars(phaseoutThresh, span);
    if (amtiBeforeMfsAddBackDollars > mfsZeroThresh) {
      mfsAddBack = minDollars(
        exemptionBefore,
        multiplyDollarsByRateBpsToDollars(
          subDollars(amtiBeforeMfsAddBackDollars, mfsZeroThresh),
          phaseoutRateBps
        )
      );
    }
  }

  const amti = addDollars(amtiBeforeMfsAddBackDollars, mfsAddBack);
  const excess = maxDollars(ZERO_DOLLARS, subDollars(amti, phaseoutThresh));
  const reduction = minDollars(
    exemptionBefore,
    multiplyDollarsByRateBpsToDollars(excess, phaseoutRateBps)
  );
  const allowableExemption = subDollars(exemptionBefore, reduction);
  const taxableExcess = maxDollars(ZERO_DOLLARS, subDollars(amti, allowableExemption));

  if (taxableExcess <= 0) {
    return ZERO_DOLLARS;
  }

  const split = amtRules.rate28ThresholdByStatus[filingStatus].value;
  const computeFlatAmt = (amtBase: WholeDollars): Rational => {
    if (amtBase <= 0) return rational(0n, 1n);
    const at26 = minDollars(amtBase, split);
    const at28 = maxDollars(ZERO_DOLLARS, subDollars(amtBase, split));
    return rational(
      BigInt(at26) * BigInt(amtRules.rate26Bps.value) +
        BigInt(at28) * BigInt(amtRules.rate28Bps.value),
      10_000n
    );
  };

  const flatExact = computeFlatAmt(taxableExcess);
  const flatDollars = wholeDollarsFromBigInt(roundRationalHalfUp(flatExact.num, flatExact.den));

  const prefPool = addDollars(params.qualifiedDividendsDollars, params.netCapGainDollars);
  let tmtDollars = flatDollars;

  if (prefPool > 0) {
    const qdcgtw = ruleset.qdcgtw[filingStatus];
    const line16 = minDollars(taxableExcess, prefPool);
    const line17 = maxDollars(ZERO_DOLLARS, subDollars(taxableExcess, line16));
    const line18Exact = computeFlatAmt(line17);
    const regOrd =
      params.regularTaxableIncomeFlooredDollars > 0
        ? maxDollars(ZERO_DOLLARS, subDollars(params.regularTaxableIncomeFlooredDollars, prefPool))
        : ZERO_DOLLARS;
    const room0 = maxDollars(ZERO_DOLLARS, subDollars(qdcgtw.zeroRateCeilingDollars, regOrd));
    const line22 = minDollars(taxableExcess, prefPool);
    const taxed0 = minDollars(room0, line22);
    const remAfter0 = subDollars(line22, taxed0);
    const room15 = maxDollars(
      ZERO_DOLLARS,
      subDollars(qdcgtw.fifteenRateCeilingDollars, addDollars(room0, regOrd))
    );
    const taxed15 = minDollars(remAfter0, room15);
    const taxed20 = maxDollars(ZERO_DOLLARS, subDollars(line22, addDollars(taxed0, taxed15)));

    const wsExact = addRational(
      line18Exact,
      addRational(
        rational(BigInt(taxed15) * 15n, 100n),
        rational(BigInt(taxed20) * 20n, 100n)
      )
    );
    const wsDollars = wholeDollarsFromBigInt(roundRationalHalfUp(wsExact.num, wsExact.den));
    tmtDollars = minDollars(wsDollars, flatDollars);
  }

  return maxDollars(ZERO_DOLLARS, subDollars(tmtDollars, params.regularTaxDollars));
}

/**
 * Evaluates `INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED` when Qualifying Surviving Spouse (`QSS`)
 * exceeds the `$200,000` Form 8959 Additional Medicare Tax threshold (`IRC § 3101(b)(2)`).
 */
export function checkForm8959Qss200kThresholdApplied(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  context?: Tier2SurtaxesAmtLintContext
): LintFinding | null {
  if (input.header.filingStatus !== 'QSS') {
    return null;
  }

  const qssThreshold = ruleset.additionalMedicareTax.thresholdByStatus.QSS.value;
  let triggered = false;

  if (context?.form8959 !== undefined) {
    const combinedBase = addDollars(
      context.form8959.w2MedicareWagesDollars,
      context.form8959.netSeEarningsDollars
    );
    triggered =
      context.form8959.isAttached &&
      (context.form8959.totalAdditionalMedicareTaxLine18Dollars > 0 ||
        combinedBase > context.form8959.filingThresholdDollars);
  } else {
    const w2MedicareWages = roundCentsToDollars(
      addCents(...input.income.w2.map((slip) => slip.box5MedicareWagesCents))
    );
    const schC = computeScheduleCProfitByOwner(input, ruleset);
    const se = estimateNetSeAndHalfSe(input, ruleset, schC.seEligibleByOwner);
    triggered = addDollars(w2MedicareWages, se.netSeEarningsDollars) > qssThreshold;
  }

  if (!triggered) {
    return null;
  }

  const pointers = ['/header/filingStatus'];
  if (input.income.w2.length > 0) {
    pointers.push('/income/w2');
  }
  if (input.income.scheduleC.length > 0) {
    pointers.push('/income/scheduleC');
  }

  return {
    code: 'INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED',
    severity: 'INFO',
    message: `Form 8959 Additional Medicare Tax applies the $${qssThreshold.toLocaleString('en-US')} Qualifying Surviving Spouse (QSS) threshold under IRC § 3101(b)(2) (unlike Form 8960 NIIT's $250,000 QSS threshold).`,
    pointers,
    authorityRef: ruleset.additionalMedicareTax.thresholdByStatus.QSS.authority,
  };
}

/**
 * Evaluates `INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED` when Qualifying Surviving Spouse (`QSS`)
 * is subject to Form 8960 NIIT under the `$250,000` QSS threshold (`IRC § 1411(b)`).
 */
export function checkForm8960Qss250kThresholdApplied(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  context?: Tier2SurtaxesAmtLintContext
): LintFinding | null {
  if (input.header.filingStatus !== 'QSS') {
    return null;
  }

  const qssThreshold = ruleset.niit.thresholdByStatus.QSS.value;
  let triggered = false;

  if (context?.form8960 !== undefined) {
    triggered =
      context.form8960.isAttached &&
      (context.form8960.netInvestmentIncomeTaxLine17Dollars > 0 ||
        context.form8960.taxableNiiBaseDollars > 0);
  } else {
    const est = estimateIncomeAndTax(input, ruleset);
    const grossNii = addDollars(
      est.taxableInterestDollars,
      est.ordinaryDividendsDollars,
      est.rentalNetDollars,
      est.line7aCapGainOrLossDollars
    );
    const invInterest =
      est.selectedMethod === 'ITEMIZED'
        ? roundCentsToDollars(input.deductions.itemized?.investmentInterestCents ?? ZERO_CENTS)
        : ZERO_DOLLARS;
    const niiExpenses = roundCentsToDollars(
      input.niit?.investmentExpensesAllocableToNiiCents ?? ZERO_CENTS
    );
    const nii = maxDollars(ZERO_DOLLARS, subDollars(grossNii, addDollars(invInterest, niiExpenses)));
    const magiWith2555 = addDollars(
      context?.agiDollars ?? est.agiDollars,
      roundCentsToDollars(input.niit?.form2555ExcludedForeignIncomeCents ?? ZERO_CENTS)
    );
    triggered = nii > 0 && magiWith2555 > qssThreshold;
  }

  if (!triggered) {
    return null;
  }

  const pointers = ['/header/filingStatus'];
  if (input.income.interest1099.length > 0) {
    pointers.push('/income/interest1099');
  }
  if (input.income.dividends1099.length > 0) {
    pointers.push('/income/dividends1099');
  }
  if (input.income.capitalAssets !== undefined) {
    pointers.push('/income/capitalAssets');
  }
  if (input.income.scheduleERentals.length > 0) {
    pointers.push('/income/scheduleERentals');
  }

  return {
    code: 'INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED',
    severity: 'INFO',
    message: `Form 8960 Net Investment Income Tax (3.8%) applies the $${qssThreshold.toLocaleString('en-US')} Qualifying Surviving Spouse (QSS) threshold under IRC § 1411(b) (higher than Form 8959's $200,000 QSS threshold).`,
    pointers,
    authorityRef: ruleset.niit.thresholdByStatus.QSS.authority,
  };
}

/**
 * Evaluates `INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED` when Schedule A SALT deduction add-back
 * on Form 6251 Line 2a triggers or increases Alternative Minimum Tax (`IRC § 55` / `§ 56(b)(1)(A)(ii)`).
 */
export function checkForm6251SaltDrivenAmtApplied(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  context?: Tier2SurtaxesAmtLintContext
): LintFinding | null {
  const { filingStatus } = input.header;
  const est =
    context?.form6251 === undefined || context?.pass3 === undefined
      ? estimateIncomeAndTax(input, ruleset)
      : undefined;

  const isItemized =
    context?.pass3 !== undefined
      ? context.pass3.selectedMethod === 'ITEMIZED'
      : est!.selectedMethod === 'ITEMIZED';
  if (!isItemized) {
    return null;
  }

  const saltAddBackDollars =
    context?.form6251 !== undefined
      ? context.pass3 !== undefined
        ? context.pass3.scheduleA.deductibleSaltDollars
        : context.form6251.saltAddBackDollars
      : est!.deductibleSaltDollars;
  if (saltAddBackDollars <= 0) {
    return null;
  }

  let amtWithSalt = ZERO_DOLLARS;
  let amtiBeforeMfsWithSalt = ZERO_DOLLARS;
  let regularTiFloored = ZERO_DOLLARS;
  let regularTax = ZERO_DOLLARS;
  let qualifiedDividends = ZERO_DOLLARS;
  let netCapGain = ZERO_DOLLARS;

  if (context?.form6251 !== undefined) {
    amtWithSalt = context.form6251.amtTaxLine11Dollars;
    amtiBeforeMfsWithSalt = context.form6251.amtiBeforeMfsAddBackDollars;
    regularTiFloored = maxDollars(
      ZERO_DOLLARS,
      context.form6251.regularTaxableIncomeUnflooredDollars
    );
    regularTax = context.form6251.regularTaxForAmtComparisonDollars;
    const capEst = est ?? estimateIncomeAndTax(input, ruleset);
    qualifiedDividends = capEst.qualifiedDividendsDollars;
    netCapGain = capEst.netCapGainForPreferentialDollars;
  } else {
    const pabDollars = roundCentsToDollars(
      addCents(
        ...input.income.interest1099.map(
          (slip) => slip.box9SpecifiedPrivateActivityBondInterestCents
        )
      )
    );
    const otherAdjDollars = subDollars(
      roundCentsToDollars(input.amt?.otherAmtAdjustmentsCents ?? ZERO_CENTS),
      roundCentsToDollars(input.amt?.priorYearTaxRefundIncludedInIncomeCents ?? ZERO_CENTS)
    );
    amtiBeforeMfsWithSalt = addDollars(
      est!.unflooredRegularTiDollars,
      saltAddBackDollars,
      pabDollars,
      otherAdjDollars
    );
    regularTiFloored = maxDollars(ZERO_DOLLARS, est!.unflooredRegularTiDollars);
    regularTax = context?.regularTaxLine16Dollars ?? est!.regularTaxDollars;
    qualifiedDividends = est!.qualifiedDividendsDollars;
    netCapGain = est!.netCapGainForPreferentialDollars;

    amtWithSalt = computeSimpleAmtTaxDollars({
      amtiBeforeMfsAddBackDollars: amtiBeforeMfsWithSalt,
      filingStatus,
      ruleset,
      regularTaxableIncomeFlooredDollars: regularTiFloored,
      qualifiedDividendsDollars: qualifiedDividends,
      netCapGainDollars: netCapGain,
      regularTaxDollars: regularTax,
    });
  }

  if (amtWithSalt <= 0) {
    return null;
  }

  const amtiWithoutSalt = subDollars(amtiBeforeMfsWithSalt, saltAddBackDollars);
  const amtWithoutSalt = computeSimpleAmtTaxDollars({
    amtiBeforeMfsAddBackDollars: amtiWithoutSalt,
    filingStatus,
    ruleset,
    regularTaxableIncomeFlooredDollars: regularTiFloored,
    qualifiedDividendsDollars: qualifiedDividends,
    netCapGainDollars: netCapGain,
    regularTaxDollars: regularTax,
  });

  if (amtWithSalt <= amtWithoutSalt) {
    return null;
  }

  const pointers = ['/deductions/method'];
  const itemized = input.deductions.itemized;
  if ((itemized?.stateAndLocalIncomeOrSalesTaxCents ?? 0) > 0) {
    pointers.push('/deductions/itemized/stateAndLocalIncomeOrSalesTaxCents');
  }
  if ((itemized?.stateAndLocalRealEstateTaxCents ?? 0) > 0) {
    pointers.push('/deductions/itemized/stateAndLocalRealEstateTaxCents');
  }
  if ((itemized?.stateAndLocalPersonalPropertyTaxCents ?? 0) > 0) {
    pointers.push('/deductions/itemized/stateAndLocalPersonalPropertyTaxCents');
  }

  return {
    code: 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED',
    severity: 'INFO',
    message: `Schedule A SALT deduction add-back of $${saltAddBackDollars.toLocaleString('en-US')} on Form 6251 Line 2a triggers or increases Alternative Minimum Tax ($${amtWithSalt.toLocaleString('en-US')} AMT on Line 11 vs. $${amtWithoutSalt.toLocaleString('en-US')} without SALT add-back).`,
    pointers,
    authorityRef: ruleset.amt.phaseoutRateBps.authority,
  };
}

/**
 * Evaluates all Wave 3 Tier 2 surtax and Core AMT lint rules (`Form 8959` QSS `$200k`,
 * `Form 8960` QSS `$250k`, and `Form 6251` SALT-driven AMT).
 */
export function evaluateTier2SurtaxesAmtLint(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  context?: Tier2SurtaxesAmtLintContext
): LintFinding[] {
  const candidates: Array<LintFinding | null> = [
    checkForm8959Qss200kThresholdApplied(input, ruleset, context),
    checkForm8960Qss250kThresholdApplied(input, ruleset, context),
    checkForm6251SaltDrivenAmtApplied(input, ruleset, context),
  ];

  return candidates.filter((finding): finding is LintFinding => finding !== null);
}
