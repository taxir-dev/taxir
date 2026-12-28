import type {
  AcaApplicableFigureBand,
  Cents,
  ComputedForm8962Tier4,
  Form8962ConvergenceMetadata,
  RoundingMode,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  getRuleset,
  maxDollars,
  minDollars,
  roundCentsToDollars,
  roundRationalHalfUp,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';

/** Input parameters for `computeForm8962Tier4`. */
export interface Form8962Tier4Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly agiDollars: WholeDollars;
  readonly line2aTaxExemptInterestDollars: WholeDollars;
  readonly untaxedSocialSecurityDollars: WholeDollars;
  readonly form2555ExcludedDollars: WholeDollars;
  readonly sehiPtcConvergence?: Form8962ConvergenceMetadata;
  readonly record?: AuditTraceRecorder;
}

/**
 * Exact integer Form 8962 Table 2 applicable figure lookup & linear interpolation
 * (returned in ten-thousandths, e.g. `850` = `0.0850` = `8.50%`).
 */
export function lookupAcaApplicableFigureTenThousandths(
  fplPercentageLine5: number,
  bands: readonly AcaApplicableFigureBand[]
): number {
  for (const band of bands) {
    const inLower = fplPercentageLine5 >= band.minFplPctInclusive;
    const inUpper =
      band.maxFplPctInclusive === null || fplPercentageLine5 <= band.maxFplPctInclusive;
    if (inLower && inUpper) {
      if (
        band.maxFplPctInclusive === null ||
        band.maxFplPctInclusive === band.minFplPctInclusive ||
        band.initialRateTenThousandths === band.finalRateTenThousandths
      ) {
        return band.initialRateTenThousandths;
      }
      const span = BigInt(band.maxFplPctInclusive - band.minFplPctInclusive);
      const num =
        BigInt(band.initialRateTenThousandths) * BigInt(band.maxFplPctInclusive - fplPercentageLine5) +
        BigInt(band.finalRateTenThousandths) * BigInt(fplPercentageLine5 - band.minFplPctInclusive);
      return Number(roundRationalHalfUp(num, span));
    }
  }
  const last = bands[bands.length - 1];
  return last?.finalRateTenThousandths ?? 0;
}

/**
 * Computes Form 8962 ACA Premium Tax Credit reconciliation (IRC § 36B):
 * - Exact integer truncation for Line 5 FPL% (never rounds up; `> 400%` enters `401`)
 * - TY 2025 enhanced IRA/ARPA Table 2 & Table 5 repayment caps (`Rev. Proc. 2024-40`)
 * - TY 2026 statutory Table 2, 400% FPL cliff, and uncapped repayment (`P.L. 119-21 § 71305`)
 * - Annual method (Line 11) vs monthly method (Lines 12–23)
 */
export function computeForm8962Tier4(params: Form8962Tier4Params): ComputedForm8962Tier4 {
  const { input, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const rules = ruleset.acaPtc8962;
  const aca = input.credits?.aca8962;

  const activeSlips = (aca?.form1095A ?? []).filter((slip) => !slip.isVoidInd);
  if (aca === undefined || activeSlips.length === 0) {
    return Object.freeze({
      isAttached: false,
      eligible: false,
      disqualificationReason: 'NO_ACTIVE_1095A',
      taxFamilySize: 0,
      povertyGuidelineRegion: aca?.povertyGuidelineRegion ?? 'CONTIGUOUS_48_DC',
      householdIncomeLine3Dollars: ZERO_DOLLARS,
      fplLine4Dollars: ZERO_DOLLARS,
      fplPercentageLine5: 0,
      applicableFigureTenThousandths: 0,
      annualContributionLine8aDollars: ZERO_DOLLARS,
      usedAnnualMethodLine11: true,
      totalEnrollmentPremiumsDollars: ZERO_DOLLARS,
      totalSlcspPremiumsDollars: ZERO_DOLLARS,
      totalPtcLine24Dollars: ZERO_DOLLARS,
      totalAptcLine25Dollars: ZERO_DOLLARS,
      netPremiumTaxCreditLine26Dollars: ZERO_DOLLARS,
      excessAptcLine27Dollars: ZERO_DOLLARS,
      repaymentCapLine28Dollars: null,
      excessAptcRepaymentLine29Dollars: ZERO_DOLLARS,
    });
  }

  const { header } = input;
  const { filingStatus } = header;
  const taxFamilySize = 1 + (filingStatus === 'MFJ' ? 1 : 0) + input.dependents.length;
  const fplEntry = rules.fplByRegion[aca.povertyGuidelineRegion].value;
  const fplLine4Dollars = addDollars(
    fplEntry.onePersonDollars,
    wholeDollarsFromBigInt(BigInt(Math.max(0, taxFamilySize - 1)) * BigInt(fplEntry.additionalPersonDollars))
  );

  // Form 8962 Worksheet 1-1 MAGI = AGI + tax-exempt interest + untaxed SS + Form 2555 excluded income.
  const taxpayerMagiDollars = maxDollars(
    ZERO_DOLLARS,
    addDollars(
      params.agiDollars,
      params.line2aTaxExemptInterestDollars,
      params.untaxedSocialSecurityDollars,
      params.form2555ExcludedDollars
    )
  );
  const dependentsMagiDollars = roundCentsToDollars(aca.dependentsModifiedAgiCents);
  const householdIncomeLine3Dollars = addDollars(taxpayerMagiDollars, dependentsMagiDollars);

  // Exact integer truncation per IRS Form 8962 Line 5 instructions (enter 401 if > 400%).
  let fplPercentageLine5 = 0;
  if (fplLine4Dollars > 0) {
    if (BigInt(householdIncomeLine3Dollars) > BigInt(fplLine4Dollars) * 4n) {
      fplPercentageLine5 = 401;
    } else {
      fplPercentageLine5 = Number(
        (BigInt(householdIncomeLine3Dollars) * 100n) / BigInt(fplLine4Dollars)
      );
    }
  }

  const isDependent =
    header.canBeClaimedAsDependent ||
    (filingStatus === 'MFJ' && header.spouseCanBeClaimedAsDependent);
  const isMfsIneligible = filingStatus === 'MFS' && !aca.mfsDomesticAbuseOrAbandonmentInd;
  const isUnder100Fpl = fplPercentageLine5 < 100 && !aca.receivedAptcUnder100FplSafeHarborInd;
  const isOver400Cliff = rules.enforce400FplCliff.value && fplPercentageLine5 >= 401;

  let disqualificationReason: ComputedForm8962Tier4['disqualificationReason'] = 'NONE';
  if (isDependent) {
    disqualificationReason = 'DEPENDENT';
  } else if (isMfsIneligible) {
    disqualificationReason = 'MFS_INELIGIBLE';
  } else if (isUnder100Fpl) {
    disqualificationReason = 'UNDER_100_FPL';
  } else if (isOver400Cliff) {
    disqualificationReason = 'OVER_400_FPL_CLIFF';
  }

  const eligible = disqualificationReason === 'NONE';
  const applicableFigureTenThousandths =
    fplPercentageLine5 >= 401 && rules.enforce400FplCliff.value
      ? 0
      : lookupAcaApplicableFigureTenThousandths(
          fplPercentageLine5,
          rules.applicableFigureBands.value
        );
  const annualContributionLine8aDollars = wholeDollarsFromBigInt(
    roundRationalHalfUp(
      BigInt(householdIncomeLine3Dollars) * BigInt(applicableFigureTenThousandths),
      10_000n
    )
  );

  // Annual method (Line 11) if all active slips declare all12MonthsIdenticalInd or have no monthlyRows.
  const usedAnnualMethodLine11 = activeSlips.every(
    (slip) => slip.all12MonthsIdenticalInd || slip.monthlyRows.length === 0
  );

  let totalEnrollmentPremiumsDollars = ZERO_DOLLARS;
  let totalSlcspPremiumsDollars = ZERO_DOLLARS;
  let totalAptcLine25Dollars = ZERO_DOLLARS;
  let totalPtcLine24Dollars = ZERO_DOLLARS;

  if (usedAnnualMethodLine11) {
    const enrollCents: Cents[] = [];
    const slcspCents: Cents[] = [];
    const aptcCents: Cents[] = [];

    for (const slip of activeSlips) {
      if (
        slip.annualEnrollmentPremiumCents > 0 ||
        slip.annualSlcspPremiumCents > 0 ||
        slip.annualAptcPaidCents > 0 ||
        slip.monthlyRows.length === 0
      ) {
        enrollCents.push(slip.annualEnrollmentPremiumCents);
        slcspCents.push(slip.annualSlcspPremiumCents);
        aptcCents.push(slip.annualAptcPaidCents);
      } else {
        for (const row of slip.monthlyRows) {
          enrollCents.push(row.enrollmentPremiumCents);
          slcspCents.push(row.slcspPremiumCents);
          aptcCents.push(row.aptcPaidCents);
        }
      }
    }

    totalEnrollmentPremiumsDollars = aggregateCentsForLine(enrollCents, roundingMode).outputDollars;
    totalSlcspPremiumsDollars = aggregateCentsForLine(slcspCents, roundingMode).outputDollars;
    totalAptcLine25Dollars = aggregateCentsForLine(aptcCents, roundingMode).outputDollars;

    if (eligible) {
      totalPtcLine24Dollars = minDollars(
        totalEnrollmentPremiumsDollars,
        maxDollars(ZERO_DOLLARS, subDollars(totalSlcspPremiumsDollars, annualContributionLine8aDollars))
      );
    }
  } else {
    const monthlyContribution = wholeDollarsFromBigInt(
      roundRationalHalfUp(BigInt(annualContributionLine8aDollars), 12n)
    );
    const enrollTotals: Cents[] = [];
    const slcspTotals: Cents[] = [];
    const aptcTotals: Cents[] = [];

    for (let month = 1; month <= 12; month += 1) {
      let monthEnroll = ZERO_CENTS;
      let monthSlcsp = ZERO_CENTS;
      let monthAptc = ZERO_CENTS;
      let eligibleMonthEnroll = ZERO_CENTS;
      let eligibleMonthSlcsp = ZERO_CENTS;
      let hasRow = false;

      for (const slip of activeSlips) {
        const row = slip.monthlyRows.find((r) => r.month === month);
        if (row !== undefined) {
          hasRow = true;
          monthEnroll = addCents(monthEnroll, row.enrollmentPremiumCents);
          monthSlcsp = addCents(monthSlcsp, row.slcspPremiumCents);
          monthAptc = addCents(monthAptc, row.aptcPaidCents);
          if (!row.ineligibleForPtcMonthInd) {
            eligibleMonthEnroll = addCents(eligibleMonthEnroll, row.enrollmentPremiumCents);
            eligibleMonthSlcsp = addCents(eligibleMonthSlcsp, row.slcspPremiumCents);
          }
        }
      }

      if (!hasRow) {
        continue;
      }
      enrollTotals.push(monthEnroll);
      slcspTotals.push(monthSlcsp);
      aptcTotals.push(monthAptc);

      if (eligible && eligibleMonthEnroll > 0) {
        const mEnrollDollars = roundCentsToDollars(eligibleMonthEnroll);
        const mSlcspDollars = roundCentsToDollars(eligibleMonthSlcsp);
        const monthPtc = minDollars(
          mEnrollDollars,
          maxDollars(ZERO_DOLLARS, subDollars(mSlcspDollars, monthlyContribution))
        );
        totalPtcLine24Dollars = addDollars(totalPtcLine24Dollars, monthPtc);
      }
    }

    totalEnrollmentPremiumsDollars = aggregateCentsForLine(enrollTotals, roundingMode).outputDollars;
    totalSlcspPremiumsDollars = aggregateCentsForLine(slcspTotals, roundingMode).outputDollars;
    totalAptcLine25Dollars = aggregateCentsForLine(aptcTotals, roundingMode).outputDollars;
  }

  let netPremiumTaxCreditLine26Dollars = ZERO_DOLLARS;
  let excessAptcLine27Dollars = ZERO_DOLLARS;
  let repaymentCapLine28Dollars: WholeDollars | null = null;
  let excessAptcRepaymentLine29Dollars = ZERO_DOLLARS;

  const caps = rules.repaymentCaps.value;
  if (caps.enabled && fplPercentageLine5 < 400) {
    const isSingle = filingStatus === 'SINGLE';
    if (fplPercentageLine5 < 200) {
      repaymentCapLine28Dollars = isSingle ? caps.under200SingleDollars : caps.under200OtherDollars;
    } else if (fplPercentageLine5 < 300) {
      repaymentCapLine28Dollars = isSingle
        ? caps.band200To299SingleDollars
        : caps.band200To299OtherDollars;
    } else {
      repaymentCapLine28Dollars = isSingle
        ? caps.band300To399SingleDollars
        : caps.band300To399OtherDollars;
    }
  }

  if (totalPtcLine24Dollars >= totalAptcLine25Dollars) {
    netPremiumTaxCreditLine26Dollars = subDollars(totalPtcLine24Dollars, totalAptcLine25Dollars);
  } else {
    excessAptcLine27Dollars = subDollars(totalAptcLine25Dollars, totalPtcLine24Dollars);
    excessAptcRepaymentLine29Dollars =
      repaymentCapLine28Dollars === null
        ? excessAptcLine27Dollars
        : minDollars(excessAptcLine27Dollars, repaymentCapLine28Dollars);
  }

  if (record !== undefined) {
    record(
      createDollarLineTrace({
        lineId: 'f8962.line26',
        outputDollars: netPremiumTaxCreditLine26Dollars,
        inputs: ['credits.aca8962.form1095A[*]', 'f1040.line11'],
        formulaId: 'irc_36b_net_ptc',
        authorityRef: withAuthorityLine(
          rules.enforce400FplCliff.authority,
          'Form 8962 Line 26 / Schedule 3 Line 9'
        ),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f8962.line29',
        outputDollars: excessAptcRepaymentLine29Dollars,
        inputs: ['credits.aca8962.form1095A[*]', 'f1040.line11'],
        formulaId: 'irc_36b_excess_aptc_repayment',
        authorityRef: withAuthorityLine(
          rules.repaymentCaps.authority,
          'Form 8962 Line 29 / Schedule 2 Line 1a'
        ),
      })
    );
  }

  return Object.freeze({
    isAttached: true,
    eligible,
    disqualificationReason,
    taxFamilySize,
    povertyGuidelineRegion: aca.povertyGuidelineRegion,
    householdIncomeLine3Dollars,
    fplLine4Dollars,
    fplPercentageLine5,
    applicableFigureTenThousandths,
    annualContributionLine8aDollars,
    usedAnnualMethodLine11,
    totalEnrollmentPremiumsDollars,
    totalSlcspPremiumsDollars,
    totalPtcLine24Dollars,
    totalAptcLine25Dollars,
    netPremiumTaxCreditLine26Dollars,
    excessAptcLine27Dollars,
    repaymentCapLine28Dollars,
    excessAptcRepaymentLine29Dollars,
    ...(params.sehiPtcConvergence !== undefined
      ? { sehiPtcConvergence: params.sehiPtcConvergence }
      : {}),
  });
}
