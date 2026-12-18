import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  centsFromBigInt,
  dollarsToCents,
  getRuleset,
  maxDollars,
  minCents,
  minDollars,
  multiplyCentsByRateBps,
  multiplyDollarsByRateBpsToDollars,
  multiplyDollarsByRationalToDollars,
  rateBps,
  roundCentsToDollars,
  subCents,
  subDollars,
  wholeDollarsFromBigInt,
  type Cents,
  type ComputedForm8582Tier2,
  type ComputedScheduleETier2,
  type LintFinding,
  type OwnerRole,
  type RentalPropertyType,
  type ScheduleERentalProperty,
  type TaxIRReturnInput,
  type TaxYearRuleset,
  type WholeDollars,
} from '@taxir/core';
import { form1040Authority } from '../authorities.js';

/** Frozen Wave 3 Schedule E & Form 8582 PAL lint codes emitted by `evaluateTier2RentalsPalLint`. */
export const TIER2_RENTALS_PAL_LINT_CODES = [
  'INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD',
  'WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT',
  'WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED',
] as const;

export type Tier2RentalsPalLintCode = (typeof TIER2_RENTALS_PAL_LINT_CODES)[number];

/** Structured diagnostic emitted by Tier 2 Schedule E / Form 8582 PAL lint rules. */
export interface Tier2RentalsPalLintFinding extends Omit<LintFinding, 'code'> {
  readonly code: Tier2RentalsPalLintCode;
}

/** Optional precomputed Tier 2 outputs passed into `evaluateTier2RentalsPalLint`. */
export interface Tier2RentalsPalLintContext {
  readonly scheduleE?: ComputedScheduleETier2;
  readonly form8582?: ComputedForm8582Tier2;
}

const DE_MINIMIS_RENTAL_DAYS_EXCLUSIVE = 15;
const MIN_PERSONAL_USE_DAYS = 14;

function isDwellingPropertyType(propertyType: RentalPropertyType): boolean {
  return propertyType !== 'COMMERCIAL' && propertyType !== 'LAND' && propertyType !== 'ROYALTIES';
}

function getSec280APersonalUseThresholdDays(fairRentalDays: number): number {
  return Math.max(MIN_PERSONAL_USE_DAYS, Number(BigInt(fairRentalDays) / 10n));
}

function sumPropertyExpensesCents(prop: ScheduleERentalProperty): Cents {
  return centsFromBigInt(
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

function estimateBaselinePreScheduleEAgiDollars(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): WholeDollars {
  const wages = roundCentsToDollars(
    addCents(...input.income.w2.map((slip) => slip.box1WagesCents))
  );
  const interest = roundCentsToDollars(
    addCents(
      ...input.income.interest1099.map((slip) =>
        addCents(slip.box1InterestIncomeCents, slip.box3UsSavingsBondsTreasuryCents)
      )
    )
  );
  const dividends = roundCentsToDollars(
    addCents(...input.income.dividends1099.map((slip) => slip.box1aOrdinaryDividendsCents))
  );
  const earlyPenalty = roundCentsToDollars(
    addCents(...input.income.interest1099.map((slip) => slip.box2EarlyWithdrawalPenaltyCents))
  );
  const retirementTaxable = roundCentsToDollars(
    addCents(
      ...input.income.retirement1099R.map((slip) =>
        slip.isRolloverInd ? ZERO_CENTS : slip.box2aTaxableAmountCents
      )
    )
  );

  // Capital gains / Schedule D simplified estimate
  const divCapGainDist = roundCentsToDollars(
    addCents(
      ...input.income.dividends1099.map((slip) => slip.box2aTotalCapitalGainDistributionsCents)
    )
  );
  const capitalAssets = input.income.capitalAssets;
  let capitalLine7a = divCapGainDist;
  if (
    capitalAssets !== undefined &&
    (capitalAssets.lots.length > 0 ||
      capitalAssets.priorShortTermLossCarryoverCents > 0 ||
      capitalAssets.priorLongTermLossCarryoverCents > 0)
  ) {
    let lotGainBig = 0n;
    for (const lot of capitalAssets.lots) {
      lotGainBig +=
        BigInt(lot.proceedsCents) -
        BigInt(lot.costBasisCents) +
        BigInt(lot.adjustmentAmtCents);
    }
    const netLotDollars = roundCentsToDollars(centsFromBigInt(lotGainBig));
    const priorLossDollars = addDollars(
      roundCentsToDollars(capitalAssets.priorShortTermLossCarryoverCents),
      roundCentsToDollars(capitalAssets.priorLongTermLossCarryoverCents)
    );
    const combinedCap = subDollars(addDollars(netLotDollars, divCapGainDist), priorLossDollars);
    const capLossLimit =
      ruleset.capitalGains.netLossDeductionCapByStatus[input.header.filingStatus].value;
    capitalLine7a =
      combinedCap < 0
        ? wholeDollarsFromBigInt(
            -BigInt(minDollars(capLossLimit, wholeDollarsFromBigInt(-BigInt(combinedCap))))
          )
        : combinedCap;
  }

  // Schedule C & 1/2 SE deduction estimate
  const seRules = ruleset.selfEmployment;
  const homeRate = seRules.simplifiedHomeOfficeRatePerSqFtDollars.value;
  const homeMaxSqFt = seRules.simplifiedHomeOfficeMaxSqFt.value;
  const schCProfitByOwner: Record<OwnerRole, WholeDollars> = {
    TAXPAYER: ZERO_DOLLARS,
    SPOUSE: ZERO_DOLLARS,
  };
  let schCTotalProfit = ZERO_DOLLARS;

  for (const biz of input.income.scheduleC) {
    const grossDollars = roundCentsToDollars(
      centsFromBigInt(
        BigInt(biz.grossReceiptsCents) -
          BigInt(biz.returnsAndAllowancesCents) -
          BigInt(biz.costOfGoodsSoldCents) +
          BigInt(biz.otherIncomeCents)
      )
    );
    const expDollars = roundCentsToDollars(
      centsFromBigInt(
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
          BigInt(biz.otherExpensesCents)
      )
    );
    const tentative = subDollars(grossDollars, expDollars);
    const clampedSqFt = Math.min(Math.max(0, biz.simplifiedHomeOfficeSqFt), homeMaxSqFt);
    const homeOffice = minDollars(
      wholeDollarsFromBigInt(BigInt(clampedSqFt) * BigInt(homeRate)),
      maxDollars(ZERO_DOLLARS, tentative)
    );
    const netBiz = subDollars(tentative, homeOffice);
    schCTotalProfit = addDollars(schCTotalProfit, netBiz);
    if (!biz.statutoryEmployeeInd) {
      schCProfitByOwner[biz.owner] = addDollars(schCProfitByOwner[biz.owner], netBiz);
    }
  }

  let halfSeDeduction = ZERO_DOLLARS;
  const seExempt = Boolean(
    input.selfEmployment?.exemptTotalizationInd ||
      input.selfEmployment?.exemptForm4361Ind ||
      input.selfEmployment?.exemptForm4029Ind
  );
  if (!seExempt) {
    const oasdiCap = ruleset.payroll.oasdiWageBaseDollars.value;
    for (const owner of ['TAXPAYER', 'SPOUSE'] as const) {
      const ownerProfit = schCProfitByOwner[owner];
      if (ownerProfit <= 0) continue;
      const netSe = multiplyDollarsByRationalToDollars(
        ownerProfit,
        BigInt(seRules.netEarningsFactorBps.value),
        10_000n
      );
      if (netSe < seRules.seFilingThresholdDollars.value) continue;
      const w2Ss = roundCentsToDollars(
        addCents(
          ...input.income.w2
            .filter((w) => w.owner === owner)
            .map((w) => addCents(w.box3SsWagesCents, w.box7SsTipsCents))
        )
      );
      const ssTaxable = minDollars(netSe, maxDollars(ZERO_DOLLARS, subDollars(oasdiCap, w2Ss)));
      const seTax = addDollars(
        multiplyDollarsByRateBpsToDollars(ssTaxable, seRules.oasdiSeRateBps.value),
        multiplyDollarsByRateBpsToDollars(netSe, seRules.medicareSeRateBps.value)
      );
      halfSeDeduction = addDollars(
        halfSeDeduction,
        multiplyDollarsByRateBpsToDollars(seTax, seRules.halfSeDeductionBps.value)
      );
    }
  }

  const totalIncome = addDollars(
    wages,
    interest,
    dividends,
    retirementTaxable,
    capitalLine7a,
    schCTotalProfit
  );
  const adjustments = addDollars(halfSeDeduction, earlyPenalty);
  return subDollars(totalIncome, adjustments);
}

function estimateSuspendedPalCarryforwardDollars(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): WholeDollars {
  const properties = input.income.scheduleERentals;
  const returnPriorDollars = roundCentsToDollars(
    input.passiveActivity?.priorYearUnallowedPassiveLossCents ?? ZERO_CENTS
  );

  if (properties.length === 0 && returnPriorDollars === 0) {
    return ZERO_DOLLARS;
  }

  let line1aIncome = ZERO_DOLLARS;
  let line1bLossMag = ZERO_DOLLARS;
  let line1cPriorLossMag = ZERO_DOLLARS;
  let line3aIncome = ZERO_DOLLARS;
  let line3bLossMag = ZERO_DOLLARS;
  let line3cPriorLossMag = ZERO_DOLLARS;
  let hasActivePassiveRental = false;
  let nonPassivePortfolioOrSelfRentalNet = ZERO_DOLLARS;
  let reProNonPassiveNet = ZERO_DOLLARS;
  let sumPropertyPriorDollars = ZERO_DOLLARS;

  for (const prop of properties) {
    const rawRents = prop.rentsReceivedCents;
    const rawExpenses = sumPropertyExpensesCents(prop);
    const thresholdDays = getSec280APersonalUseThresholdDays(prop.fairRentalDays);
    const isPersonalUseResidence =
      isDwellingPropertyType(prop.propertyType) && prop.personalUseDays > thresholdDays;
    const isDeMinimisExcluded =
      isPersonalUseResidence && prop.fairRentalDays < DE_MINIMIS_RENTAL_DAYS_EXCLUSIVE;

    let netDollars: WholeDollars;
    if (isDeMinimisExcluded) {
      netDollars = ZERO_DOLLARS;
    } else if (isPersonalUseResidence) {
      const capExp = minCents(rawExpenses, rawRents);
      netDollars = subDollars(roundCentsToDollars(rawRents), roundCentsToDollars(capExp));
    } else {
      netDollars = subDollars(roundCentsToDollars(rawRents), roundCentsToDollars(rawExpenses));
    }

    const propPrior = roundCentsToDollars(prop.priorYearUnallowedLossCents);
    sumPropertyPriorDollars = addDollars(sumPropertyPriorDollars, propPrior);

    if (isDeMinimisExcluded) {
      if (propPrior > 0) {
        if (prop.activeParticipationInd) {
          line1cPriorLossMag = addDollars(line1cPriorLossMag, propPrior);
        } else {
          line3cPriorLossMag = addDollars(line3cPriorLossMag, propPrior);
        }
      }
      continue;
    }

    if (prop.propertyType === 'ROYALTIES') {
      nonPassivePortfolioOrSelfRentalNet = addDollars(nonPassivePortfolioOrSelfRentalNet, netDollars);
      if (propPrior > 0) {
        line3cPriorLossMag = addDollars(line3cPriorLossMag, propPrior);
      }
      continue;
    }

    if (prop.realEstateProfessionalInd) {
      let effectiveNet = netDollars;
      if (effectiveNet > 0 && propPrior > 0) {
        const absorbed = minDollars(effectiveNet, propPrior);
        effectiveNet = subDollars(effectiveNet, absorbed);
        const leftover = subDollars(propPrior, absorbed);
        if (leftover > 0) {
          line3cPriorLossMag = addDollars(line3cPriorLossMag, leftover);
        }
      } else if (propPrior > 0) {
        line3cPriorLossMag = addDollars(line3cPriorLossMag, propPrior);
      }
      reProNonPassiveNet = addDollars(reProNonPassiveNet, effectiveNet);
      continue;
    }

    if (prop.propertyType === 'SELF_RENTAL' && netDollars > 0) {
      const absorbed = minDollars(netDollars, propPrior);
      const effectiveNet = subDollars(netDollars, absorbed);
      const leftover = subDollars(propPrior, absorbed);
      nonPassivePortfolioOrSelfRentalNet = addDollars(
        nonPassivePortfolioOrSelfRentalNet,
        effectiveNet
      );
      if (leftover > 0) {
        line3cPriorLossMag = addDollars(line3cPriorLossMag, leftover);
      }
      continue;
    }

    if (prop.activeParticipationInd) {
      hasActivePassiveRental = true;
      if (netDollars >= 0) {
        line1aIncome = addDollars(line1aIncome, netDollars);
      } else {
        line1bLossMag = addDollars(line1bLossMag, wholeDollarsFromBigInt(-BigInt(netDollars)));
      }
      line1cPriorLossMag = addDollars(line1cPriorLossMag, propPrior);
    } else {
      if (netDollars >= 0) {
        line3aIncome = addDollars(line3aIncome, netDollars);
      } else {
        line3bLossMag = addDollars(line3bLossMag, wholeDollarsFromBigInt(-BigInt(netDollars)));
      }
      line3cPriorLossMag = addDollars(line3cPriorLossMag, propPrior);
    }
  }

  const extraReturnPrior = maxDollars(
    ZERO_DOLLARS,
    subDollars(returnPriorDollars, sumPropertyPriorDollars)
  );
  if (extraReturnPrior > 0) {
    let remainingExtra = extraReturnPrior;
    if (reProNonPassiveNet > 0 && !hasActivePassiveRental && line1aIncome === 0 && line3aIncome === 0) {
      const absorbed = minDollars(reProNonPassiveNet, remainingExtra);
      reProNonPassiveNet = subDollars(reProNonPassiveNet, absorbed);
      remainingExtra = subDollars(remainingExtra, absorbed);
    }
    if (remainingExtra > 0) {
      if (hasActivePassiveRental) {
        line1cPriorLossMag = addDollars(line1cPriorLossMag, remainingExtra);
      } else {
        line3cPriorLossMag = addDollars(line3cPriorLossMag, remainingExtra);
      }
    }
  }

  const line1d = subDollars(line1aIncome, addDollars(line1bLossMag, line1cPriorLossMag));
  const line3d = subDollars(line3aIncome, addDollars(line3bLossMag, line3cPriorLossMag));
  const line4 = addDollars(line1d, line3d);

  const totalPassiveIncome = addDollars(line1aIncome, line3aIncome);
  const totalPassiveLossPool = addDollars(
    line1bLossMag,
    line1cPriorLossMag,
    line3bLossMag,
    line3cPriorLossMag
  );

  if (totalPassiveLossPool <= 0) {
    return ZERO_DOLLARS;
  }

  const preSchEAgi = estimateBaselinePreScheduleEAgiDollars(input, ruleset);
  const magiForPalDollars = addDollars(
    preSchEAgi,
    nonPassivePortfolioOrSelfRentalNet,
    maxDollars(ZERO_DOLLARS, reProNonPassiveNet),
    maxDollars(ZERO_DOLLARS, line4)
  );
  const magiCents = dollarsToCents(magiForPalDollars);

  const filingStatus = input.header.filingStatus;
  const mfsLivedApart = Boolean(input.passiveActivity?.mfsLivedApartAllYearInd);
  const passiveRules = ruleset.passiveRental;

  let specialAllowanceAllowed = ZERO_DOLLARS;
  if (hasActivePassiveRental && line1d < 0 && line4 < 0) {
    const capDollars =
      filingStatus === 'MFS' && !mfsLivedApart
        ? ZERO_DOLLARS
        : passiveRules.specialAllowanceByStatus[filingStatus].value;
    const capCents = dollarsToCents(capDollars);
    const startCents = dollarsToCents(passiveRules.magiPhaseoutStartByStatus[filingStatus].value);
    const excessCents = magiCents > startCents ? subCents(magiCents, startCents) : ZERO_CENTS;
    const reductionCents = minCents(
      capCents,
      multiplyCentsByRateBps(excessCents, passiveRules.phaseoutRateBps.value)
    );
    const maxAllowanceDollars = roundCentsToDollars(subCents(capCents, reductionCents));
    const line5Loss = minDollars(
      wholeDollarsFromBigInt(-BigInt(line1d)),
      wholeDollarsFromBigInt(-BigInt(line4))
    );
    specialAllowanceAllowed = minDollars(line5Loss, maxAllowanceDollars);
  }

  const allowable = addDollars(
    minDollars(totalPassiveIncome, totalPassiveLossPool),
    specialAllowanceAllowed
  );
  return maxDollars(ZERO_DOLLARS, subDollars(totalPassiveLossPool, allowable));
}

/**
 * Emits `INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD` when Form 8582 passive activity loss
 * limitations suspend unallowed rental losses to carry forward to next tax year.
 */
export function checkPalLossSuspendedCarryforward(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  precomputed8582?: ComputedForm8582Tier2
): Tier2RentalsPalLintFinding | null {
  const suspendedDollars =
    precomputed8582 !== undefined
      ? precomputed8582.suspendedPassiveLossCarryforwardOutDollars
      : estimateSuspendedPalCarryforwardDollars(input, ruleset);

  if (suspendedDollars <= 0) {
    return null;
  }

  const pointers: string[] = [];
  input.income.scheduleERentals.forEach((prop, idx) => {
    if (prop.propertyType === 'ROYALTIES' || prop.realEstateProfessionalInd) {
      return;
    }
    pointers.push(`/income/scheduleERentals/${idx}`);
  });
  if ((input.passiveActivity?.priorYearUnallowedPassiveLossCents ?? 0) > 0) {
    pointers.push('/passiveActivity/priorYearUnallowedPassiveLossCents');
  }

  return {
    code: 'INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD',
    severity: 'INFO',
    message: `Form 8582 passive activity loss limitations suspended $${suspendedDollars.toLocaleString('en-US')} of unallowed rental/passive loss to carry forward to next tax year under IRC § 469(b).`,
    pointers: pointers.length > 0 ? pointers : ['/income/scheduleERentals'],
    authorityRef: ruleset.passiveRental.specialAllowanceByStatus[input.header.filingStatus].authority,
  };
}

/**
 * Emits `WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT` when any dwelling unit in
 * `income.scheduleERentals` exceeds the IRC § 280A(d)(1) personal-use threshold
 * `max(14, trunc(fairRentalDays * 10%))`.
 */
export function checkScheduleEPersonalUseVacationHomeLimit(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): Tier2RentalsPalLintFinding[] {
  const findings: Tier2RentalsPalLintFinding[] = [];

  input.income.scheduleERentals.forEach((prop, idx) => {
    if (!isDwellingPropertyType(prop.propertyType)) {
      return;
    }

    const thresholdDays = getSec280APersonalUseThresholdDays(prop.fairRentalDays);
    if (prop.personalUseDays <= thresholdDays) {
      return;
    }

    const isDeMinimis15Day = prop.fairRentalDays < DE_MINIMIS_RENTAL_DAYS_EXCLUSIVE;
    const detail = isDeMinimis15Day
      ? `fairRentalDays (${prop.fairRentalDays}) < 15 qualifies for the IRC § 280A(g) de minimis exclusion (rental income excluded and rental expenses disallowed).`
      : `IRC § 280A(c)(5) limits rental expense deductions to gross rental receipts (no deductible net rental loss; excess carries forward).`;

    findings.push({
      code: 'WARN_SCH_E_PERSONAL_USE_VACATION_HOME_LIMIT',
      severity: 'WARNING',
      message: `Schedule E property (${prop.rental_ref}) reports personalUseDays (${prop.personalUseDays}) exceeding the IRC § 280A(d)(1) threshold of ${thresholdDays} days (max(14, trunc(10% * ${prop.fairRentalDays}))); ${detail}`,
      pointers: [
        `/income/scheduleERentals/${idx}/personalUseDays`,
        `/income/scheduleERentals/${idx}/fairRentalDays`,
      ],
      authorityRef: form1040Authority(
        input.taxYear,
        'IRC § 280A(c)(5), § 280A(d)(1), § 280A(g); Schedule E Part I Line 2',
        'Schedule E Part I Line 2'
      ),
    });
  });

  return findings;
}

/**
 * Emits `WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED` whenever a Schedule E property asserts
 * `realEstateProfessionalInd === true`, alerting preparers to substantiate the IRC § 469(c)(7)
 * 750-hour / >50% personal-services and material-participation requirements.
 */
export function checkScheduleERealEstateProUnverified(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): Tier2RentalsPalLintFinding[] {
  const findings: Tier2RentalsPalLintFinding[] = [];

  input.income.scheduleERentals.forEach((prop, idx) => {
    if (!prop.realEstateProfessionalInd) {
      return;
    }

    findings.push({
      code: 'WARN_SCH_E_REAL_ESTATE_PRO_UNVERIFIED',
      severity: 'WARNING',
      message: `Schedule E property (${prop.rental_ref}) claims Real Estate Professional status (realEstateProfessionalInd === true), bypassing Form 8582 PAL limits; verify contemporaneously documented >750 hours, >50% personal services in real property trades/businesses, and material participation under IRC § 469(c)(7).`,
      pointers: [`/income/scheduleERentals/${idx}/realEstateProfessionalInd`],
      authorityRef: form1040Authority(
        input.taxYear,
        'IRC § 469(c)(7); Treas. Reg. § 1.469-9; Form 8582 & Schedule E Instructions',
        'Schedule E Part I / Form 8582'
      ),
    });
  });

  return findings;
}

/**
 * Evaluates all Wave 3 Session 3A Tier 2 Schedule E & Form 8582 Passive Activity Loss lint rules.
 */
export function evaluateTier2RentalsPalLint(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  context?: Tier2RentalsPalLintContext
): Tier2RentalsPalLintFinding[] {
  const findings: Tier2RentalsPalLintFinding[] = [];

  const palSuspended = checkPalLossSuspendedCarryforward(input, ruleset, context?.form8582);
  if (palSuspended !== null) {
    findings.push(palSuspended);
  }

  findings.push(...checkScheduleEPersonalUseVacationHomeLimit(input, ruleset));
  findings.push(...checkScheduleERealEstateProUnverified(input, ruleset));

  return findings;
}

export { rateBps };
