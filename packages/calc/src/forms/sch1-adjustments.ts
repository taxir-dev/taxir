import type {
  AgeBand,
  ComputedSocialSecuritySummary,
  ComputedStudentLoanInterestTier4,
  ComputedTraditionalIraOwnerTier4,
  ComputedTraditionalIraTier4,
  OwnerRole,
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
  isAgeBandAtLeast50,
  maxDollars,
  minCents,
  minDollars,
  roundRationalHalfUp,
  subCents,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';
import { computeForm2555Line45ExclusionDollars } from './f2555.js';
import type { ComputedPass1Baseline } from './pass1-baseline.js';
import { computeSocialSecurityTier4 } from './social-security.js';

function isAge50OrOlderFromBand(ageBand: AgeBand | undefined): boolean {
  return isAgeBandAtLeast50(ageBand) === true;
}

function ownerSortOrder(owner: OwnerRole): number {
  return owner === 'TAXPAYER' ? 0 : 1;
}

/**
 * Computes Schedule 1 Line 11 Educator Expenses (IRC § 62(a)(2)(D)).
 * TY 2025 cap: $300 per eligible educator; TY 2026 cap: $350 per eligible educator.
 */
export function computeEducatorExpensesTier4(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  roundingMode: RoundingMode = DEFAULT_ROUNDING_MODE,
  record?: AuditTraceRecorder
): WholeDollars {
  const ed = input.adjustments?.educatorExpenses;
  if (ed === undefined) {
    return ZERO_DOLLARS;
  }

  const maxPerPerson = ruleset.schedule1Common.educatorExpenseMaxPerPersonDollars.value;
  const tpRaw = ed.taxpayerIsEligibleEducatorInd
    ? aggregateCentsForLine([ed.taxpayerEducatorExpensesCents], roundingMode).outputDollars
    : ZERO_DOLLARS;
  const tpAllowed = minDollars(tpRaw, maxPerPerson);

  const spRaw =
    input.header.filingStatus === 'MFJ' && ed.spouseIsEligibleEducatorInd
      ? aggregateCentsForLine([ed.spouseEducatorExpensesCents], roundingMode).outputDollars
      : ZERO_DOLLARS;
  const spAllowed = minDollars(spRaw, maxPerPerson);

  const total = addDollars(tpAllowed, spAllowed);
  if (record !== undefined && total > 0) {
    record(
      createDollarLineTrace({
        lineId: 'sch1.line11',
        outputDollars: total,
        inputs: [
          'adjustments.educatorExpenses.taxpayerEducatorExpensesCents',
          'adjustments.educatorExpenses.spouseEducatorExpensesCents',
        ],
        formulaId: 'irc_62a2d_educator_expenses',
        authorityRef: withAuthorityLine(
          ruleset.schedule1Common.educatorExpenseMaxPerPersonDollars.authority,
          'Schedule 1 Line 11'
        ),
      })
    );
  }
  return total;
}

function computePartialIraPhaseoutLimit(
  annualLimitDollars: WholeDollars,
  magiDollars: WholeDollars,
  startDollars: WholeDollars,
  endDollars: WholeDollars,
  stepDollars: WholeDollars,
  minDollarsFloor: WholeDollars
): WholeDollars {
  if (magiDollars <= startDollars) {
    return annualLimitDollars;
  }
  if (magiDollars >= endDollars) {
    return ZERO_DOLLARS;
  }
  const width = BigInt(endDollars) - BigInt(startDollars);
  const remaining = BigInt(endDollars) - BigInt(magiDollars);
  const step = BigInt(stepDollars);
  const denom = width * step;
  // Pub. 590-A Worksheet 1-2: round UP to the next higher multiple of $10, floor at $200 if > $0.
  const roundedSteps = (BigInt(annualLimitDollars) * remaining + denom - 1n) / denom;
  const roundedUp = roundedSteps * step;
  if (roundedUp <= 0n) {
    return ZERO_DOLLARS;
  }
  const floored = roundedUp < BigInt(minDollarsFloor) ? BigInt(minDollarsFloor) : roundedUp;
  const capped = floored > BigInt(annualLimitDollars) ? BigInt(annualLimitDollars) : floored;
  return wholeDollarsFromBigInt(capped);
}

/** Input parameters for `computeTraditionalIraTier4`. */
export interface TraditionalIraTier4Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly provisionalAgiBeforeIraAndSliDollars: WholeDollars;
  readonly pass1: ComputedPass1Baseline;
  readonly record?: AuditTraceRecorder;
}

/**
 * Computes Schedule 1 Line 20 Deductible Traditional IRA contributions (IRC § 219 / Pub. 590-A):
 * - Enforces active-participant MAGI phaseouts (Notice 2024-80 / Notice 2025-67)
 * - Uses exact BigInt Pub. 590-A Worksheet 1-2 rounding (up to $10, $200 floor)
 * - Supports MFJ Kay Bailey Hutchison Spousal IRA combined compensation pool (IRC § 219(c))
 * - Coordinates with Form 8606 nondeductible contributions so combined total <= annual limit.
 */
export function computeTraditionalIraTier4(
  params: TraditionalIraTier4Params
): ComputedTraditionalIraTier4 {
  const { input, pass1, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const rawEntries = input.adjustments?.traditionalIra ?? [];

  if (rawEntries.length === 0) {
    return Object.freeze({
      isActive: false,
      magiDollars: ZERO_DOLLARS,
      combinedTaxableCompensationDollars: ZERO_DOLLARS,
      owners: Object.freeze([]),
      totalDeductibleIraDollars: ZERO_DOLLARS,
    });
  }

  const iraRules = ruleset.schedule1Common.traditionalIra;
  const f8606Rules = ruleset.form8606;
  const filingStatus = input.header.filingStatus;
  const isMfj = filingStatus === 'MFJ';
  const mfsLivedApart = Boolean(
    input.header.mfsLivedApartAllYearInd ?? input.passiveActivity?.mfsLivedApartAllYearInd
  );

  const magiDollars = maxDollars(
    ZERO_DOLLARS,
    addDollars(
      params.provisionalAgiBeforeIraAndSliDollars,
      pass1.form2555.totalNetExcludedForMagiAndFeitwDollars
    )
  );

  // Per-owner taxable compensation calculation
  const schCByOwner: Record<OwnerRole, WholeDollars> = {
    TAXPAYER: ZERO_DOLLARS,
    SPOUSE: ZERO_DOLLARS,
  };
  let totalPositiveSchC = 0n;
  for (const biz of pass1.scheduleC.businesses) {
    schCByOwner[biz.owner] = addDollars(schCByOwner[biz.owner], biz.netProfitOrLossDollars);
    if (biz.netProfitOrLossDollars > 0) {
      totalPositiveSchC += BigInt(biz.netProfitOrLossDollars);
    }
  }

  const computeOwnerTaxableComp = (owner: OwnerRole): WholeDollars => {
    let w2CompCents = ZERO_CENTS;
    for (const w2 of input.income.w2) {
      if (w2.owner === owner) {
        const nonqual = minCents(w2.box1WagesCents, w2.box11NonqualifiedPlansCents);
        w2CompCents = addCents(w2CompCents, subCents(w2.box1WagesCents, nonqual));
      }
    }
    const w2CompDollars = aggregateCentsForLine([w2CompCents], roundingMode).outputDollars;
    const otherEarnedDollars =
      owner === 'TAXPAYER'
        ? addDollars(
            pass1.line1bHouseholdWagesDollars,
            pass1.line1cTipIncomeDollars,
            pass1.line1hOtherEarnedIncomeDollars,
            pass1.schedule1Line8kStockOptionsDollars
          )
        : ZERO_DOLLARS;

    const ownerSchC = schCByOwner[owner];
    let netSeCompDollars = ZERO_DOLLARS;
    if (ownerSchC > 0 && totalPositiveSchC > 0n) {
      const shareHalfSe = wholeDollarsFromBigInt(
        roundRationalHalfUp(
          BigInt(pass1.schedule1Line15HalfSeDeductionDollars) * BigInt(ownerSchC),
          totalPositiveSchC
        )
      );
      const shareSep = wholeDollarsFromBigInt(
        roundRationalHalfUp(
          BigInt(pass1.schedule1Line16SepDeductionDollars) * BigInt(ownerSchC),
          totalPositiveSchC
        )
      );
      netSeCompDollars = maxDollars(ZERO_DOLLARS, subDollars(ownerSchC, addDollars(shareHalfSe, shareSep)));
    }

    const owner2555Excluded =
      pass1.form2555.filings.find((f) => f.owner === owner)?.netExcludedForeignIncomeDollars ??
      ZERO_DOLLARS;

    return maxDollars(
      ZERO_DOLLARS,
      subDollars(addDollars(w2CompDollars, otherEarnedDollars, netSeCompDollars), owner2555Excluded)
    );
  };

  const compByOwner: Record<OwnerRole, WholeDollars> = {
    TAXPAYER: computeOwnerTaxableComp('TAXPAYER'),
    SPOUSE: isMfj ? computeOwnerTaxableComp('SPOUSE') : ZERO_DOLLARS,
  };
  const combinedTaxableCompensationDollars = isMfj
    ? addDollars(compByOwner.TAXPAYER, compByOwner.SPOUSE)
    : compByOwner.TAXPAYER;

  const entryByOwner = new Map(rawEntries.map((e) => [e.owner, e]));
  const determineCovered = (owner: OwnerRole): boolean => {
    const explicit = entryByOwner.get(owner)?.coveredByWorkplacePlanInd;
    if (explicit !== undefined) {
      return explicit;
    }
    const w2Covered = input.income.w2.some((w) => w.owner === owner && w.retirementPlanInd);
    const sepCovered =
      pass1.schedule1Line16SepDeductionDollars > 0 &&
      (owner === 'TAXPAYER' ? schCByOwner.TAXPAYER > 0 || schCByOwner.SPOUSE <= 0 : schCByOwner.SPOUSE > 0);
    return w2Covered || sepCovered;
  };

  const coveredByOwner: Record<OwnerRole, boolean> = {
    TAXPAYER: determineCovered('TAXPAYER'),
    SPOUSE: isMfj ? determineCovered('SPOUSE') : false,
  };

  const sortedEntries = [...rawEntries].sort((a, b) => ownerSortOrder(a.owner) - ownerSortOrder(b.owner));
  const f8606ByOwner = new Map(pass1.form8606.filings.map((f) => [f.owner, f]));

  let remainingCompPool = combinedTaxableCompensationDollars;
  const computedOwners: ComputedTraditionalIraOwnerTier4[] = [];
  let totalDeductibleIraDollars = ZERO_DOLLARS;

  for (const entry of sortedEntries) {
    const owner = entry.owner;
    const otherOwner: OwnerRole = owner === 'TAXPAYER' ? 'SPOUSE' : 'TAXPAYER';
    const ownerAgeBand = owner === 'SPOUSE' ? input.header.spouseAgeBand : input.header.taxpayerAgeBand;
    const isAge50Plus = entry.age50OrOlderInd ?? isAge50OrOlderFromBand(ownerAgeBand);
    const annualLimitDollars = isAge50Plus
      ? addDollars(
          f8606Rules.iraAnnualContributionLimitUnder50Dollars.value,
          f8606Rules.iraCatchUpAge50Dollars.value
        )
      : f8606Rules.iraAnnualContributionLimitUnder50Dollars.value;

    const contributionDollars = aggregateCentsForLine([entry.contributionCents], roundingMode).outputDollars;
    const nondeductibleDollars = f8606ByOwner.get(owner)?.nondeductibleContributionsDollars ?? ZERO_DOLLARS;
    const coveredByWorkplacePlan = coveredByOwner[owner];
    const spouseCovered = isMfj ? coveredByOwner[otherOwner] : false;

    let startDollars: WholeDollars | null = null;
    let endDollars: WholeDollars | null = null;
    if (filingStatus === 'MFJ') {
      if (coveredByWorkplacePlan) {
        startDollars = iraRules.mfjOrQssCoveredStartDollars.value;
        endDollars = iraRules.mfjOrQssCoveredEndDollars.value;
      } else if (spouseCovered) {
        startDollars = iraRules.mfjNonCoveredWithCoveredSpouseStartDollars.value;
        endDollars = iraRules.mfjNonCoveredWithCoveredSpouseEndDollars.value;
      }
    } else if (filingStatus === 'QSS') {
      if (coveredByWorkplacePlan) {
        startDollars = iraRules.mfjOrQssCoveredStartDollars.value;
        endDollars = iraRules.mfjOrQssCoveredEndDollars.value;
      }
    } else if (filingStatus === 'MFS' && !mfsLivedApart) {
      if (coveredByWorkplacePlan || spouseCovered) {
        startDollars = iraRules.mfsLivedTogetherStartDollars.value;
        endDollars = iraRules.mfsLivedTogetherEndDollars.value;
      }
    } else if (coveredByWorkplacePlan) {
      startDollars = iraRules.singleOrHohOrMfsApartStartDollars.value;
      endDollars = iraRules.singleOrHohOrMfsApartEndDollars.value;
    }

    let phaseoutApplied = false;
    let maxDeductibleAfterPhaseoutDollars = annualLimitDollars;
    if (startDollars !== null && endDollars !== null) {
      if (magiDollars > startDollars) {
        phaseoutApplied = true;
      }
      maxDeductibleAfterPhaseoutDollars = computePartialIraPhaseoutLimit(
        annualLimitDollars,
        magiDollars,
        startDollars,
        endDollars,
        iraRules.partialPhaseoutRoundingStepDollars.value,
        iraRules.partialPhaseoutMinimumDollars.value
      );
    }

    const compAvailableForOwner = isMfj
      ? maxDollars(ZERO_DOLLARS, subDollars(remainingCompPool, nondeductibleDollars))
      : maxDollars(ZERO_DOLLARS, subDollars(compByOwner.TAXPAYER, nondeductibleDollars));
    const annualRoomAfter8606 = maxDollars(ZERO_DOLLARS, subDollars(annualLimitDollars, nondeductibleDollars));

    const deductibleContributionDollars = minDollars(
      minDollars(contributionDollars, maxDeductibleAfterPhaseoutDollars),
      minDollars(annualRoomAfter8606, compAvailableForOwner)
    );

    const effectiveTotalAllowed = minDollars(
      annualLimitDollars,
      isMfj ? remainingCompPool : compByOwner.TAXPAYER
    );
    const excessContributionDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(addDollars(contributionDollars, nondeductibleDollars), effectiveTotalAllowed)
    );

    if (isMfj) {
      remainingCompPool = maxDollars(
        ZERO_DOLLARS,
        subDollars(remainingCompPool, addDollars(deductibleContributionDollars, nondeductibleDollars))
      );
    }

    totalDeductibleIraDollars = addDollars(totalDeductibleIraDollars, deductibleContributionDollars);
    computedOwners.push(
      Object.freeze({
        owner,
        contributionDollars,
        annualLimitDollars,
        taxableCompensationDollars: isMfj ? combinedTaxableCompensationDollars : compByOwner.TAXPAYER,
        coveredByWorkplacePlan,
        phaseoutApplied,
        maxDeductibleAfterPhaseoutDollars,
        deductibleContributionDollars,
        excessContributionDollars,
      })
    );
  }

  if (record !== undefined) {
    record(
      createDollarLineTrace({
        lineId: 'sch1.line20',
        outputDollars: totalDeductibleIraDollars,
        inputs: ['adjustments.traditionalIra[*].contributionCents'],
        formulaId: 'irc_219_deductible_traditional_ira',
        authorityRef: withAuthorityLine(
          iraRules.singleOrHohOrMfsApartStartDollars.authority,
          'Schedule 1 Line 20'
        ),
      })
    );
  }

  return Object.freeze({
    isActive: true,
    magiDollars,
    combinedTaxableCompensationDollars,
    owners: Object.freeze(computedOwners),
    totalDeductibleIraDollars,
  });
}

/** Input parameters for `computeStudentLoanInterestTier4`. */
export interface StudentLoanInterestTier4Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly agiBeforeSliDollars: WholeDollars;
  readonly form2555ExcludedDollars: WholeDollars;
  readonly record?: AuditTraceRecorder;
}

/**
 * Computes Schedule 1 Line 21 Student Loan Interest Deduction (IRC § 221 / Form 1098-E).
 * Runs strictly AFTER final Social Security Line 6b and final Traditional IRA Line 20.
 */
export function computeStudentLoanInterestTier4(
  params: StudentLoanInterestTier4Params
): ComputedStudentLoanInterestTier4 {
  const { input, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const slips = input.adjustments?.studentLoanInterest1098E ?? [];

  if (slips.length === 0) {
    return Object.freeze({
      isActive: false,
      rawInterestPaidDollars: ZERO_DOLLARS,
      cappedInterestDollars: ZERO_DOLLARS,
      magiDollars: ZERO_DOLLARS,
      phaseoutReductionDollars: ZERO_DOLLARS,
      deductibleInterestDollars: ZERO_DOLLARS,
      disqualifiedReason: 'NONE',
    });
  }

  const sliRules = ruleset.schedule1Common.studentLoanInterest;
  const rawInterestPaidDollars = aggregateCentsForLine(
    slips.map((s) => s.box1InterestPaidCents),
    roundingMode
  ).outputDollars;
  const cappedInterestDollars = minDollars(rawInterestPaidDollars, sliRules.maxDeductionDollars.value);
  const magiDollars = maxDollars(
    ZERO_DOLLARS,
    addDollars(params.agiBeforeSliDollars, params.form2555ExcludedDollars)
  );

  const { filingStatus } = input.header;
  if (filingStatus === 'MFS') {
    return Object.freeze({
      isActive: true,
      rawInterestPaidDollars,
      cappedInterestDollars,
      magiDollars,
      phaseoutReductionDollars: ZERO_DOLLARS,
      deductibleInterestDollars: ZERO_DOLLARS,
      disqualifiedReason: 'MFS',
    });
  }

  if (
    input.header.canBeClaimedAsDependent ||
    (filingStatus === 'MFJ' && input.header.spouseCanBeClaimedAsDependent)
  ) {
    return Object.freeze({
      isActive: true,
      rawInterestPaidDollars,
      cappedInterestDollars,
      magiDollars,
      phaseoutReductionDollars: ZERO_DOLLARS,
      deductibleInterestDollars: ZERO_DOLLARS,
      disqualifiedReason: 'DEPENDENT',
    });
  }

  const startDollars = sliRules.phaseoutStartByStatus[filingStatus].value;
  const widthDollars = sliRules.phaseoutWidthByStatus[filingStatus].value;
  let phaseoutReductionDollars = ZERO_DOLLARS;
  let deductibleInterestDollars = cappedInterestDollars;

  if (startDollars !== null && widthDollars !== null && magiDollars > startDollars) {
    const excess = subDollars(magiDollars, startDollars);
    if (excess >= widthDollars) {
      phaseoutReductionDollars = cappedInterestDollars;
      deductibleInterestDollars = ZERO_DOLLARS;
    } else {
      phaseoutReductionDollars = minDollars(
        cappedInterestDollars,
        wholeDollarsFromBigInt(
          roundRationalHalfUp(BigInt(cappedInterestDollars) * BigInt(excess), BigInt(widthDollars))
        )
      );
      deductibleInterestDollars = maxDollars(
        ZERO_DOLLARS,
        subDollars(cappedInterestDollars, phaseoutReductionDollars)
      );
    }
  }

  if (record !== undefined) {
    record(
      createDollarLineTrace({
        lineId: 'sch1.line21',
        outputDollars: deductibleInterestDollars,
        inputs: ['adjustments.studentLoanInterest1098E[*].box1InterestPaidCents'],
        formulaId: 'irc_221_student_loan_interest',
        authorityRef: withAuthorityLine(
          sliRules.maxDeductionDollars.authority,
          'Schedule 1 Line 21'
        ),
      })
    );
  }

  return Object.freeze({
    isActive: true,
    rawInterestPaidDollars,
    cappedInterestDollars,
    magiDollars,
    phaseoutReductionDollars,
    deductibleInterestDollars,
    disqualifiedReason: 'NONE',
  });
}

/** Input parameters for `computePass1PostScheduleESequence`. */
export interface Pass1PostScheduleESequenceParams {
  readonly input: TaxIRReturnInput;
  readonly ruleset: TaxYearRuleset;
  readonly roundingMode: RoundingMode;
  readonly pass1: ComputedPass1Baseline;
  readonly netScheduleELine5Dollars: WholeDollars;
  readonly excessBusinessLossLine8pDollars?: WholeDollars;
  readonly record?: AuditTraceRecorder;
}

/** Shared output of the Pub. 590-A Appendix B post-Schedule-E sequence (used by `f1040.ts` & `f8960.ts`). */
export interface Pass1PostScheduleESequenceResult {
  readonly socialSecurity: ComputedSocialSecuritySummary;
  readonly line6aSocialSecurityBenefitsDollars: WholeDollars;
  readonly line6bTaxableSocialSecurityDollars: WholeDollars;
  readonly traditionalIra: ComputedTraditionalIraTier4;
  readonly studentLoanInterest: ComputedStudentLoanInterestTier4;
  readonly schedule1Line10TotalAdditionalIncomeDollars: WholeDollars;
  readonly schedule1Line26TotalAdjustmentsDollars: WholeDollars;
  readonly line8AdditionalIncomeDollars: WholeDollars;
  readonly line9TotalIncomeDollars: WholeDollars;
  readonly line10AdjustmentsToIncomeDollars: WholeDollars;
  readonly agiDollars: WholeDollars;
}

/**
 * Executes the exact IRS Pub. 590-A Appendix B ordering after Schedule E / Form 8582:
 * 1. Provisional Social Security Line 6b (excluding Line 20 IRA & Line 21 SLI)
 * 2. Final Deductible Traditional IRA Line 20 (using provisional Line 6b + Form 2555 add-back)
 * 3. If Line 20 activity exists, recompute final Social Security Line 6b subtracting Line 20
 * 4. Final Student Loan Interest Line 21 (using final Line 6b and final Line 20)
 * 5. Final Schedule 1 Line 10/26 and Form 1040 Lines 8, 9, 10, 11 (AGI).
 */
export function computePass1PostScheduleESequence(
  params: Pass1PostScheduleESequenceParams
): Pass1PostScheduleESequenceResult {
  const {
    input,
    ruleset,
    roundingMode,
    pass1,
    netScheduleELine5Dollars,
    excessBusinessLossLine8pDollars = ZERO_DOLLARS,
    record,
  } = params;

  const schedule1Line10TotalAdditionalIncomeDollars = addDollars(
    pass1.schedule1Line1TaxableRefundsDollars,
    pass1.schedule1Line3BusinessIncomeDollars,
    pass1.schedule1Line4OtherGainsOrLossesDollars,
    netScheduleELine5Dollars,
    pass1.schedule1Line7UnemploymentDollars,
    pass1.schedule1Line8bGamblingIncomeDollars,
    pass1.schedule1Line8dForeignExclusionDollars,
    pass1.schedule1Line8fTaxableHsaDollars,
    pass1.schedule1Line8kStockOptionsDollars,
    excessBusinessLossLine8pDollars,
    pass1.schedule1Line8zOtherIncomeDollars
  );

  const eligibleSsAdjustmentsBeforeIra = addDollars(
    pass1.schedule1Line11EducatorExpensesDollars,
    pass1.schedule1Line13HsaDeductionDollars,
    pass1.schedule1Line15HalfSeDeductionDollars,
    pass1.schedule1Line16SepDeductionDollars,
    pass1.schedule1Line17SehiDeductionDollars,
    pass1.schedule1Line18EarlyWithdrawalPenaltyDollars
  );

  const hasTradIra = (input.adjustments?.traditionalIra.length ?? 0) > 0;
  const form2555Line45 = computeForm2555Line45ExclusionDollars(pass1.form2555);

  const provisionalSs = computeSocialSecurityTier4({
    input,
    ruleset,
    roundingMode,
    line1zTotalWagesDollars: pass1.line1zTotalWagesDollars,
    line2aTaxExemptInterestDollars: pass1.line2aTaxExemptInterestDollars,
    line2bTaxableInterestDollars: pass1.line2bTaxableInterestDollars,
    line3bOrdinaryDividendsDollars: pass1.line3bOrdinaryDividendsDollars,
    line4bTaxableIraDistributionsDollars: pass1.line4bTaxableIraDistributionsDollars,
    line5bTaxablePensionsAnnuitiesDollars: pass1.line5bTaxablePensionsAnnuitiesDollars,
    line7aCapitalGainDistributionsDollars: pass1.line7aCapitalGainOrLossDollars,
    line8AdditionalIncomeDollars: schedule1Line10TotalAdditionalIncomeDollars,
    form2555Line45ExclusionDollars: form2555Line45,
    eligibleAdjustmentsExcludingHousingDollars: eligibleSsAdjustmentsBeforeIra,
    record: hasTradIra ? undefined : record,
  });

  const provisionalAgiBeforeIraAndSli = addDollars(
    pass1.preScheduleEAgiDollars,
    netScheduleELine5Dollars,
    excessBusinessLossLine8pDollars,
    provisionalSs.line6bTaxableSocialSecurityDollars
  );

  const traditionalIra = computeTraditionalIraTier4({
    input,
    ruleset,
    roundingMode,
    provisionalAgiBeforeIraAndSliDollars: provisionalAgiBeforeIraAndSli,
    pass1,
    record,
  });

  const finalSs = hasTradIra
    ? computeSocialSecurityTier4({
        input,
        ruleset,
        roundingMode,
        line1zTotalWagesDollars: pass1.line1zTotalWagesDollars,
        line2aTaxExemptInterestDollars: pass1.line2aTaxExemptInterestDollars,
        line2bTaxableInterestDollars: pass1.line2bTaxableInterestDollars,
        line3bOrdinaryDividendsDollars: pass1.line3bOrdinaryDividendsDollars,
        line4bTaxableIraDistributionsDollars: pass1.line4bTaxableIraDistributionsDollars,
        line5bTaxablePensionsAnnuitiesDollars: pass1.line5bTaxablePensionsAnnuitiesDollars,
        line7aCapitalGainDistributionsDollars: pass1.line7aCapitalGainOrLossDollars,
        line8AdditionalIncomeDollars: schedule1Line10TotalAdditionalIncomeDollars,
        form2555Line45ExclusionDollars: form2555Line45,
        eligibleAdjustmentsExcludingHousingDollars: addDollars(
          eligibleSsAdjustmentsBeforeIra,
          traditionalIra.totalDeductibleIraDollars
        ),
        record,
      })
    : provisionalSs;

  const agiBeforeSliDollars = subDollars(
    addDollars(
      pass1.preScheduleEAgiDollars,
      netScheduleELine5Dollars,
      excessBusinessLossLine8pDollars,
      finalSs.line6bTaxableSocialSecurityDollars
    ),
    traditionalIra.totalDeductibleIraDollars
  );

  const studentLoanInterest = computeStudentLoanInterestTier4({
    input,
    ruleset,
    roundingMode,
    agiBeforeSliDollars,
    form2555ExcludedDollars: pass1.form2555.totalNetExcludedForMagiAndFeitwDollars,
    record,
  });

  const schedule1Line26TotalAdjustmentsDollars = addDollars(
    pass1.schedule1Line26TotalAdjustmentsDollars,
    traditionalIra.totalDeductibleIraDollars,
    studentLoanInterest.deductibleInterestDollars
  );

  const line9TotalIncomeDollars = addDollars(
    pass1.totalIncomeBeforeScheduleEDollars,
    netScheduleELine5Dollars,
    excessBusinessLossLine8pDollars,
    finalSs.line6bTaxableSocialSecurityDollars
  );
  const agiDollars = subDollars(line9TotalIncomeDollars, schedule1Line26TotalAdjustmentsDollars);

  return Object.freeze({
    socialSecurity: finalSs.summary,
    line6aSocialSecurityBenefitsDollars: finalSs.line6aSocialSecurityBenefitsDollars,
    line6bTaxableSocialSecurityDollars: finalSs.line6bTaxableSocialSecurityDollars,
    traditionalIra,
    studentLoanInterest,
    schedule1Line10TotalAdditionalIncomeDollars,
    schedule1Line26TotalAdjustmentsDollars,
    line8AdditionalIncomeDollars: schedule1Line10TotalAdditionalIncomeDollars,
    line9TotalIncomeDollars,
    line10AdjustmentsToIncomeDollars: schedule1Line26TotalAdjustmentsDollars,
    agiDollars,
  });
}
