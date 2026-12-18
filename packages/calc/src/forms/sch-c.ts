import type {
  BizRef,
  ComputedScheduleCBusinessTier1,
  ComputedScheduleCTier1,
  OwnerRole,
  ScheduleC,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  OWNER_ROLES,
  ZERO_DOLLARS,
  addDollars,
  centsFromBigInt,
  compareUtf16CodeUnits,
  maxDollars,
  minDollars,
  roundCentsToDollars,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, createRoundedLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';

function computeGrossIncomeCents(biz: ScheduleC): bigint {
  return (
    BigInt(biz.grossReceiptsCents) -
    BigInt(biz.returnsAndAllowancesCents) -
    BigInt(biz.costOfGoodsSoldCents) +
    BigInt(biz.otherIncomeCents)
  );
}

function computeTotalExpensesExcludingHomeOfficeCents(biz: ScheduleC): bigint {
  return (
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
  );
}

/** Returns `true` if the Schedule C business identified by `bizRef` is marked `statutoryEmployeeInd`. */
export function isStatutoryEmployeeBusiness(input: TaxIRReturnInput, bizRef: BizRef): boolean {
  const match = input.income.scheduleC.find((biz) => biz.biz_ref === bizRef);
  return match?.statutoryEmployeeInd === true;
}

/**
 * Sums Schedule C net profit/loss per `OwnerRole` excluding statutory-employee businesses,
 * which are exempt from Schedule SE under IRC § 3121(d)(3).
 */
export function getScheduleCSeEligibleProfitByOwner(
  input: TaxIRReturnInput,
  scheduleC: ComputedScheduleCTier1
): Readonly<Record<OwnerRole, WholeDollars>> {
  const statutoryByRef = new Map<BizRef, boolean>();
  for (const rawBiz of input.income.scheduleC) {
    statutoryByRef.set(rawBiz.biz_ref, rawBiz.statutoryEmployeeInd);
  }

  const totals: Record<OwnerRole, bigint> = {
    TAXPAYER: 0n,
    SPOUSE: 0n,
  };

  for (const biz of scheduleC.businesses) {
    if (statutoryByRef.get(biz.biz_ref) === true) {
      continue;
    }
    totals[biz.owner] += BigInt(biz.netProfitOrLossDollars);
  }

  return Object.freeze({
    TAXPAYER: wholeDollarsFromBigInt(totals.TAXPAYER),
    SPOUSE: wholeDollarsFromBigInt(totals.SPOUSE),
  });
}

/**
 * Computes Tier 1 Schedule C gross income, expenses, simplified home office deduction
 * (`$5/sqft`, max `300` sqft, capped at tentative profit per Rev. Proc. 2013-13 § 4.08(2)),
 * net profit/loss, and QBI metadata for each business and in aggregate.
 */
export function computeScheduleCTier1(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  record?: AuditTraceRecorder
): ComputedScheduleCTier1 {
  const sortedBusinesses = [...input.income.scheduleC].sort((a, b) =>
    compareUtf16CodeUnits(a.biz_ref, b.biz_ref)
  );

  const schCAuth = ruleset.capabilityManifest.forms.SCH_C.authority;
  const homeOfficeAuth = ruleset.selfEmployment.simplifiedHomeOfficeRatePerSqFtDollars.authority;
  const ratePerSqFt = ruleset.selfEmployment.simplifiedHomeOfficeRatePerSqFtDollars.value;
  const maxSqFt = ruleset.selfEmployment.simplifiedHomeOfficeMaxSqFt.value;

  const computedBusinesses: ComputedScheduleCBusinessTier1[] = [];
  const netProfits: WholeDollars[] = [];

  for (const biz of sortedBusinesses) {
    const grossCentsBig = computeGrossIncomeCents(biz);
    const grossCents = centsFromBigInt(grossCentsBig);
    const grossIncomeDollars = roundCentsToDollars(grossCents);

    const expensesCentsBig = computeTotalExpensesExcludingHomeOfficeCents(biz);
    const expensesCents = centsFromBigInt(expensesCentsBig);
    const totalExpensesExcludingHomeOfficeDollars = roundCentsToDollars(expensesCents);

    const tentativeProfitDollars = subDollars(
      grossIncomeDollars,
      totalExpensesExcludingHomeOfficeDollars
    );

    const clampedSqFt = Math.min(Math.max(0, biz.simplifiedHomeOfficeSqFt), maxSqFt);
    const rawHomeOfficeDollars = wholeDollarsFromBigInt(BigInt(clampedSqFt) * BigInt(ratePerSqFt));
    const simplifiedHomeOfficeDeductionDollars = minDollars(
      rawHomeOfficeDollars,
      maxDollars(ZERO_DOLLARS, tentativeProfitDollars)
    );

    const netProfitOrLossDollars = subDollars(
      tentativeProfitDollars,
      simplifiedHomeOfficeDeductionDollars
    );

    const w2WagesPaidForQbiDollars = roundCentsToDollars(biz.w2WagesPaidForQbiCents);
    const ubiaQualifiedPropertyDollars = roundCentsToDollars(biz.ubiaQualifiedPropertyCents);

    computedBusinesses.push(
      Object.freeze({
        biz_ref: biz.biz_ref,
        owner: biz.owner,
        grossIncomeDollars,
        totalExpensesExcludingHomeOfficeDollars,
        simplifiedHomeOfficeDeductionDollars,
        netProfitOrLossDollars,
        isSstbInd: biz.isSstbInd,
        materialParticipationInd: biz.materialParticipationInd,
        w2WagesPaidForQbiDollars,
        ubiaQualifiedPropertyDollars,
      })
    );
    netProfits.push(netProfitOrLossDollars);

    if (record !== undefined) {
      record(
        createRoundedLineTrace({
          lineId: `schC.${biz.biz_ref}.grossIncome`,
          rawValueCents: grossCents,
          outputDollars: grossIncomeDollars,
          inputs: [
            `income.scheduleC[${biz.biz_ref}].grossReceiptsCents`,
            `income.scheduleC[${biz.biz_ref}].returnsAndAllowancesCents`,
            `income.scheduleC[${biz.biz_ref}].costOfGoodsSoldCents`,
            `income.scheduleC[${biz.biz_ref}].otherIncomeCents`,
          ],
          formulaId: 'sch_c_gross_income',
          authorityRef: withAuthorityLine(schCAuth, 'Schedule C Line 7'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: `schC.${biz.biz_ref}.expenses`,
          rawValueCents: expensesCents,
          outputDollars: totalExpensesExcludingHomeOfficeDollars,
          inputs: [`income.scheduleC[${biz.biz_ref}].expenses`],
          formulaId: 'sch_c_total_expenses_excl_home_office',
          authorityRef: withAuthorityLine(schCAuth, 'Schedule C Line 28'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: `schC.${biz.biz_ref}.homeOffice`,
          outputDollars: simplifiedHomeOfficeDeductionDollars,
          inputs: [`income.scheduleC[${biz.biz_ref}].simplifiedHomeOfficeSqFt`],
          formulaId: 'rev_proc_2013_13_simplified_home_office',
          authorityRef: withAuthorityLine(homeOfficeAuth, 'Schedule C Line 30'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: `schC.${biz.biz_ref}.netProfit`,
          outputDollars: netProfitOrLossDollars,
          inputs: [
            `schC.${biz.biz_ref}.grossIncome`,
            `schC.${biz.biz_ref}.expenses`,
            `schC.${biz.biz_ref}.homeOffice`,
          ],
          formulaId: 'sch_c_net_profit_or_loss',
          authorityRef: withAuthorityLine(schCAuth, 'Schedule C Line 31'),
        })
      );
    }
  }

  const totalNetProfitOrLossDollars = addDollars(...netProfits);

  if (record !== undefined && computedBusinesses.length > 0) {
    record(
      createDollarLineTrace({
        lineId: 'schC.totalNetProfit',
        outputDollars: totalNetProfitOrLossDollars,
        inputs: computedBusinesses.map((b) => `schC.${b.biz_ref}.netProfit`),
        formulaId: 'sch_c_aggregate_net_profit',
        authorityRef: withAuthorityLine(schCAuth, 'Schedule 1 Line 3'),
      })
    );
  }

  return Object.freeze({
    isAttached: computedBusinesses.length > 0,
    businesses: Object.freeze(computedBusinesses),
    totalNetProfitOrLossDollars,
  });
}
