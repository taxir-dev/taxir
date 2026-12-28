import type {
  ComputedScheduleCTier1,
  ComputedScheduleSETier1,
  OwnerRole,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  OWNER_ROLES,
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  maxDollars,
  minDollars,
  multiplyDollarsByRateBpsToDollars,
  multiplyDollarsByRationalToDollars,
  roundCentsToDollars,
  subDollars,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import {
  areWholeDollarVectorsConverged,
  runBoundedFixedPoint,
} from '../engine/fixed-point.js';
import { getScheduleCSeEligibleProfitByOwner } from './sch-c.js';

interface SeAdjustmentLoopState {
  readonly halfSeDeductionDollars: WholeDollars;
  readonly sepContributionDeductionDollars: WholeDollars;
  readonly seHealthInsuranceDeductionDollars: WholeDollars;
}

function sumW2SsWagesAndTipsByOwner(
  input: TaxIRReturnInput
): Readonly<Record<OwnerRole, WholeDollars>> {
  let tpCents = ZERO_CENTS;
  let spCents = ZERO_CENTS;

  for (const w2 of input.income.w2) {
    const ssBase = addCents(w2.box3SsWagesCents, w2.box7SsTipsCents);
    if (w2.owner === 'SPOUSE') {
      spCents = addCents(spCents, ssBase);
    } else {
      tpCents = addCents(tpCents, ssBase);
    }
  }

  return Object.freeze({
    TAXPAYER: roundCentsToDollars(tpCents),
    SPOUSE: roundCentsToDollars(spCents),
  });
}

/**
 * Computes Tier 1 Schedule SE self-employment tax (`9235n / 10000n`, `$400` threshold,
 * OASDI cap coordinated with W-2 Box 3 + Box 7 per owner, `12.4%` OASDI + `2.9%` Medicare,
 * `1/2 SE` deduction, and Totalization / Form 4361 / Form 4029 exemptions), plus bounded
 * fixed-point coordination with Form 7206 SEHI and Pub. 560 SEP/Solo 401(k).
 */
export function computeScheduleSETier1(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  scheduleC: ComputedScheduleCTier1,
  record?: AuditTraceRecorder,
  sehiPremiumsOverrideDollars?: WholeDollars,
  k1SeEarningsByOwner?: Readonly<Record<OwnerRole, WholeDollars>>
): ComputedScheduleSETier1 {
  const seRules = ruleset.selfEmployment;
  const oasdiWageBaseDollars = ruleset.payroll.oasdiWageBaseDollars.value;
  const seAuth = seRules.netEarningsFactorBps.authority;

  const isSeExempt = Boolean(
    input.selfEmployment?.exemptTotalizationInd ||
      input.selfEmployment?.exemptForm4361Ind ||
      input.selfEmployment?.exemptForm4029Ind
  );

  const baseProfitByOwner = getScheduleCSeEligibleProfitByOwner(input, scheduleC);
  const profitByOwner: Readonly<Record<OwnerRole, WholeDollars>> =
    k1SeEarningsByOwner !== undefined
      ? Object.freeze({
          TAXPAYER: addDollars(baseProfitByOwner.TAXPAYER, k1SeEarningsByOwner.TAXPAYER),
          SPOUSE: addDollars(baseProfitByOwner.SPOUSE, k1SeEarningsByOwner.SPOUSE),
        })
      : baseProfitByOwner;
  const w2SsByOwner = sumW2SsWagesAndTipsByOwner(input);

  let isAttached = false;
  let netSelfEmploymentEarningsDollars = ZERO_DOLLARS;
  let taxableSocialSecuritySelfEmploymentDollars = ZERO_DOLLARS;
  let socialSecurityTaxDollars = ZERO_DOLLARS;
  let medicareTaxDollars = ZERO_DOLLARS;
  let totalSelfEmploymentTaxDollars = ZERO_DOLLARS;
  let halfSeDeductionDollars = ZERO_DOLLARS;
  let seEligibleEarnedProfitBeforeHalfSeDollars = ZERO_DOLLARS;

  for (const owner of OWNER_ROLES) {
    const ownerProfit = profitByOwner[owner];
    if (ownerProfit > 0) {
      seEligibleEarnedProfitBeforeHalfSeDollars = addDollars(
        seEligibleEarnedProfitBeforeHalfSeDollars,
        ownerProfit
      );
    }

    if (isSeExempt || ownerProfit <= 0) {
      continue;
    }

    const ownerNetSe = multiplyDollarsByRationalToDollars(
      ownerProfit,
      BigInt(seRules.netEarningsFactorBps.value),
      10_000n
    );

    if (ownerNetSe < seRules.seFilingThresholdDollars.value) {
      continue;
    }

    isAttached = true;
    const remainingOasdi = maxDollars(
      ZERO_DOLLARS,
      subDollars(oasdiWageBaseDollars, w2SsByOwner[owner])
    );
    const ownerTaxableSsSe = minDollars(ownerNetSe, remainingOasdi);
    const ownerSsTax = multiplyDollarsByRateBpsToDollars(
      ownerTaxableSsSe,
      seRules.oasdiSeRateBps.value
    );
    const ownerMedicareTax = multiplyDollarsByRateBpsToDollars(
      ownerNetSe,
      seRules.medicareSeRateBps.value
    );
    const ownerTotalSeTax = addDollars(ownerSsTax, ownerMedicareTax);
    const ownerHalfSe = multiplyDollarsByRateBpsToDollars(
      ownerTotalSeTax,
      seRules.halfSeDeductionBps.value
    );

    netSelfEmploymentEarningsDollars = addDollars(netSelfEmploymentEarningsDollars, ownerNetSe);
    taxableSocialSecuritySelfEmploymentDollars = addDollars(
      taxableSocialSecuritySelfEmploymentDollars,
      ownerTaxableSsSe
    );
    socialSecurityTaxDollars = addDollars(socialSecurityTaxDollars, ownerSsTax);
    medicareTaxDollars = addDollars(medicareTaxDollars, ownerMedicareTax);
    totalSelfEmploymentTaxDollars = addDollars(totalSelfEmploymentTaxDollars, ownerTotalSeTax);
    halfSeDeductionDollars = addDollars(halfSeDeductionDollars, ownerHalfSe);
  }

  const sehiPremiumsDollars =
    sehiPremiumsOverrideDollars ??
    roundCentsToDollars(input.adjustments?.seHealthInsurancePremiumsCents ?? ZERO_CENTS);
  const sepExplicitDollars = roundCentsToDollars(
    input.adjustments?.sepSimpleQualifiedPlanContributionCents ?? ZERO_CENTS
  );
  const sepRateBps = input.adjustments?.sepContributionRateBps;

  const fixedPointRun = runBoundedFixedPoint<SeAdjustmentLoopState>({
    initialState: Object.freeze({
      halfSeDeductionDollars,
      sepContributionDeductionDollars: ZERO_DOLLARS,
      seHealthInsuranceDeductionDollars: ZERO_DOLLARS,
    }),
    step: (current) => {
      const baseAfterHalfSe = maxDollars(
        ZERO_DOLLARS,
        subDollars(seEligibleEarnedProfitBeforeHalfSeDollars, current.halfSeDeductionDollars)
      );

      let nextSep = ZERO_DOLLARS;
      if (baseAfterHalfSe > 0) {
        const statutoryPctCap = multiplyDollarsByRateBpsToDollars(
          baseAfterHalfSe,
          seRules.sepEffectiveRateBps.value
        );
        const maxStatutorySep = minDollars(seRules.sepMaxContributionDollars.value, statutoryPctCap);

        if (sepRateBps !== undefined) {
          const rateBig = BigInt(sepRateBps);
          const rateDerivedLimit = minDollars(
            maxStatutorySep,
            multiplyDollarsByRationalToDollars(baseAfterHalfSe, rateBig, 10_000n + rateBig)
          );
          nextSep =
            sepExplicitDollars > 0
              ? minDollars(sepExplicitDollars, rateDerivedLimit)
              : rateDerivedLimit;
        } else {
          nextSep = minDollars(sepExplicitDollars, maxStatutorySep);
        }
      }

      const earnedForSehi = maxDollars(ZERO_DOLLARS, subDollars(baseAfterHalfSe, nextSep));
      const nextSehi = minDollars(sehiPremiumsDollars, earnedForSehi);

      return Object.freeze({
        halfSeDeductionDollars: current.halfSeDeductionDollars,
        sepContributionDeductionDollars: nextSep,
        seHealthInsuranceDeductionDollars: nextSehi,
      });
    },
    isConverged: (prev, next) =>
      areWholeDollarVectorsConverged(
        [
          prev.halfSeDeductionDollars,
          prev.sepContributionDeductionDollars,
          prev.seHealthInsuranceDeductionDollars,
        ],
        [
          next.halfSeDeductionDollars,
          next.sepContributionDeductionDollars,
          next.seHealthInsuranceDeductionDollars,
        ],
        0
      ),
  });

  const result: ComputedScheduleSETier1 = Object.freeze({
    isAttached,
    netSelfEmploymentEarningsDollars,
    taxableSocialSecuritySelfEmploymentDollars,
    socialSecurityTaxDollars,
    medicareTaxDollars,
    totalSelfEmploymentTaxDollars,
    halfSeDeductionDollars: fixedPointRun.state.halfSeDeductionDollars,
    seHealthInsuranceDeductionDollars: fixedPointRun.state.seHealthInsuranceDeductionDollars,
    sepContributionDeductionDollars: fixedPointRun.state.sepContributionDeductionDollars,
    convergence: fixedPointRun.convergence,
  });

  if (record !== undefined && (isAttached || result.seHealthInsuranceDeductionDollars > 0 || result.sepContributionDeductionDollars > 0)) {
    record(
      createDollarLineTrace({
        lineId: 'schSE.netEarnings',
        outputDollars: result.netSelfEmploymentEarningsDollars,
        inputs: ['schC.totalNetProfit'],
        formulaId: 'sch_se_net_earnings_9235',
        authorityRef: withAuthorityLine(seAuth, 'Schedule SE Line 4a'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'schSE.ssTax',
        outputDollars: result.socialSecurityTaxDollars,
        inputs: ['schSE.netEarnings', 'income.w2[*].box3SsWagesCents'],
        formulaId: 'sch_se_oasdi_1240bps',
        authorityRef: withAuthorityLine(seAuth, 'Schedule SE Line 10'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'schSE.medicareTax',
        outputDollars: result.medicareTaxDollars,
        inputs: ['schSE.netEarnings'],
        formulaId: 'sch_se_medicare_290bps',
        authorityRef: withAuthorityLine(seAuth, 'Schedule SE Line 11'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'schSE.totalTax',
        outputDollars: result.totalSelfEmploymentTaxDollars,
        inputs: ['schSE.ssTax', 'schSE.medicareTax'],
        formulaId: 'sch_se_total_tax',
        authorityRef: withAuthorityLine(seAuth, 'Schedule SE Line 12 / Schedule 2 Line 4'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'schSE.halfSeDeduction',
        outputDollars: result.halfSeDeductionDollars,
        inputs: ['schSE.totalTax'],
        formulaId: 'sch_se_half_deduction',
        authorityRef: withAuthorityLine(seAuth, 'Schedule SE Line 13 / Schedule 1 Line 15'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f7206.sehiDeduction',
        outputDollars: result.seHealthInsuranceDeductionDollars,
        inputs: ['adjustments.seHealthInsurancePremiumsCents', 'schSE.halfSeDeduction', 'pub560.sepDeduction'],
        formulaId: 'form_7206_sehi_fixed_point',
        authorityRef: withAuthorityLine(seAuth, 'Form 7206 / Schedule 1 Line 17'),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'pub560.sepDeduction',
        outputDollars: result.sepContributionDeductionDollars,
        inputs: [
          'adjustments.sepSimpleQualifiedPlanContributionCents',
          'adjustments.sepContributionRateBps',
          'schSE.halfSeDeduction',
        ],
        formulaId: 'pub_560_sep_fixed_point',
        authorityRef: withAuthorityLine(seRules.sepMaxContributionDollars.authority, 'Schedule 1 Line 16'),
      })
    );
  }

  return result;
}
