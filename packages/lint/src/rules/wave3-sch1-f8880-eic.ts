import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  isAgeBandAtLeast25Under65,
  isAgeBandAtLeast50,
  minDollars,
  multiplyDollarsByRateBpsToDollars,
  roundCentsToDollars,
  type ComputedFederalReturn,
  type LintCode,
  type LintFinding,
  type TaxIRReturnInput,
  type TaxYearRuleset,
} from '@taxir/core';
import { form1040Authority } from '../authorities.js';
import { deriveTier0IncomeDollars } from './scope-gate.js';

/** Wave 3 lint codes emitted by `evaluateWave3Lint`. */
export const WAVE3_LINT_CODES = [
  'ERR_TRADITIONAL_IRA_EXCESS_CONTRIBUTION',
  'INFO_TRADITIONAL_IRA_PHASEOUT_APPLIED',
  'INFO_STUDENT_LOAN_INTEREST_MFS_DISQUALIFIED',
  'INFO_SCH_A_GAMBLING_LOSS_CAPPED',
  'INFO_FORM_8880_DISQUALIFIED_STUDENT_OR_DEPENDENT',
  'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED',
  'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED',
  'WARN_AMBIGUOUS_AGE_BAND_CONFIRMATION_REQUIRED',
] as const satisfies readonly LintCode[];

export type Wave3LintCode = (typeof WAVE3_LINT_CODES)[number];

/** Checks for Traditional IRA contributions exceeding the statutory annual limit (IRC § 219 / § 4973). */
export function checkTraditionalIraExcessContribution(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  computed?: ComputedFederalReturn
): LintFinding | null {
  if (input.form5329?.partIIIExcessTraditionalIra !== undefined) {
    return null;
  }
  const entries = input.adjustments?.traditionalIra ?? [];
  if (entries.length === 0) {
    return null;
  }

  const iraResult = computed?.forms.traditionalIra;
  if (iraResult !== undefined) {
    const excessOwners = iraResult.owners.filter((o) => o.excessContributionDollars > 0);
    if (excessOwners.length === 0) {
      return null;
    }
    const totalExcess = excessOwners.reduce(
      (sum, o) => addDollars(sum, o.excessContributionDollars),
      ZERO_DOLLARS
    );
    return {
      code: 'ERR_TRADITIONAL_IRA_EXCESS_CONTRIBUTION',
      severity: 'ERROR',
      message: `Traditional IRA contribution exceeds the statutory limit by $${totalExcess.toLocaleString('en-US')}; excess contributions may incur a 6% excise tax (IRC § 4973) unless timely withdrawn.`,
      pointers: ['/adjustments/traditionalIra'],
      authorityRef: ruleset.schedule1Common.traditionalIra.singleOrHohOrMfsApartStartDollars.authority,
    };
  }

  // Fallback when `computed` is absent: check combined Traditional + Form 8606 vs statutory cap.
  let totalExcess = ZERO_DOLLARS;
  for (const entry of entries) {
    const ownerBand =
      entry.owner === 'SPOUSE' ? input.header.spouseAgeBand : input.header.taxpayerAgeBand;
    const isAge50Plus = entry.age50OrOlderInd ?? isAgeBandAtLeast50(ownerBand) === true;
    const limit = isAge50Plus
      ? addDollars(
          ruleset.form8606.iraAnnualContributionLimitUnder50Dollars.value,
          ruleset.form8606.iraCatchUpAge50Dollars.value
        )
      : ruleset.form8606.iraAnnualContributionLimitUnder50Dollars.value;
    const f8606Cents =
      input.form8606?.find((f) => f.owner === entry.owner)?.nondeductibleContributionsCents ??
      ZERO_CENTS;
    const combinedDollars = roundCentsToDollars(addCents(entry.contributionCents, f8606Cents));
    if (combinedDollars > limit) {
      totalExcess = addDollars(totalExcess, (combinedDollars - limit) as typeof totalExcess);
    }
  }
  if (totalExcess <= 0) {
    return null;
  }
  return {
    code: 'ERR_TRADITIONAL_IRA_EXCESS_CONTRIBUTION',
    severity: 'ERROR',
    message: `Traditional IRA contribution exceeds the statutory limit by $${totalExcess.toLocaleString('en-US')}; excess contributions may incur a 6% excise tax (IRC § 4973) unless timely withdrawn.`,
    pointers: ['/adjustments/traditionalIra'],
    authorityRef: ruleset.schedule1Common.traditionalIra.singleOrHohOrMfsApartStartDollars.authority,
  };
}

/** Emits `INFO_TRADITIONAL_IRA_PHASEOUT_APPLIED` when active-participant MAGI phaseout limits Line 20. */
export function checkTraditionalIraPhaseoutApplied(
  ruleset: TaxYearRuleset,
  computed?: ComputedFederalReturn
): LintFinding | null {
  const iraResult = computed?.forms.traditionalIra;
  if (iraResult === undefined || !iraResult.owners.some((o) => o.phaseoutApplied)) {
    return null;
  }
  return {
    code: 'INFO_TRADITIONAL_IRA_PHASEOUT_APPLIED',
    severity: 'INFO',
    message: `Traditional IRA deduction (Schedule 1 Line 20) was reduced or phased out based on active workplace plan participation and MAGI ($${iraResult.magiDollars.toLocaleString('en-US')}).`,
    pointers: ['/adjustments/traditionalIra'],
    authorityRef: ruleset.schedule1Common.traditionalIra.singleOrHohOrMfsApartStartDollars.authority,
  };
}

/** Emits `INFO_STUDENT_LOAN_INTEREST_MFS_DISQUALIFIED` when MFS taxpayer reports Form 1098-E interest. */
export function checkStudentLoanInterestMfsDisqualified(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): LintFinding | null {
  if (input.header.filingStatus !== 'MFS') {
    return null;
  }
  const slips = input.adjustments?.studentLoanInterest1098E ?? [];
  const hasPositiveInterest = slips.some((s) => s.box1InterestPaidCents > 0);
  if (!hasPositiveInterest) {
    return null;
  }
  return {
    code: 'INFO_STUDENT_LOAN_INTEREST_MFS_DISQUALIFIED',
    severity: 'INFO',
    message:
      'Student loan interest deduction (Form 1098-E / Schedule 1 Line 21) is disallowed for Married Filing Separately returns under IRC § 221(e)(2).',
    pointers: ['/header/filingStatus', '/adjustments/studentLoanInterest1098E'],
    authorityRef: ruleset.schedule1Common.studentLoanInterest.maxDeductionDollars.authority,
  };
}

/** Emits `INFO_SCH_A_GAMBLING_LOSS_CAPPED` when Schedule A Line 16 limits wagering losses (100% TY 2025 / 90% TY 2026 OBBBA). */
export function checkScheduleAGamblingLossCapped(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  computed?: ComputedFederalReturn
): LintFinding | null {
  const rawLossesCents = input.deductions.itemized?.gamblingLossesCents ?? ZERO_CENTS;
  if (rawLossesCents <= 0) {
    return null;
  }
  const rawLossesDollars = roundCentsToDollars(rawLossesCents);

  let deductibleDollars = computed?.forms.scheduleA?.deductibleGamblingLossesDollars;
  if (deductibleDollars === undefined) {
    const capRate = ruleset.scheduleA.gamblingLossCapRateBps.value;
    const scaledLosses = multiplyDollarsByRateBpsToDollars(rawLossesDollars, capRate);
    let winningsCents = input.income.otherIncome?.nonW2GGamblingWinningsCents ?? ZERO_CENTS;
    for (const slip of input.income.gamblingW2G) {
      winningsCents = addCents(winningsCents, slip.box1GrossWinningsCents);
    }
    const winningsDollars = roundCentsToDollars(winningsCents);
    deductibleDollars = minDollars(scaledLosses, winningsDollars);
  }

  if (deductibleDollars >= rawLossesDollars) {
    return null;
  }
  const capPct = ruleset.scheduleA.gamblingLossCapRateBps.value / 100;
  return {
    code: 'INFO_SCH_A_GAMBLING_LOSS_CAPPED',
    severity: 'INFO',
    message: `Schedule A gambling losses ($${rawLossesDollars.toLocaleString('en-US')}) were capped at $${deductibleDollars.toLocaleString('en-US')} under IRC § 165(d) (${capPct}% loss limit, not exceeding wagering winnings).`,
    pointers: ['/deductions/itemized/gamblingLossesCents'],
    authorityRef: ruleset.scheduleA.gamblingLossCapRateBps.authority,
  };
}

/** Emits `INFO_FORM_8880_DISQUALIFIED_STUDENT_OR_DEPENDENT` when an explicit Saver's Credit claim is disqualified. */
export function checkForm8880Disqualified(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  computed?: ComputedFederalReturn
): LintFinding | null {
  const explicitlyRequested =
    input.credits?.saversCredit8880 !== undefined ||
    input.scopeTriggers?.claimsSaversCredit8880 === true;
  if (!explicitlyRequested) {
    return null;
  }

  const f8880 = computed?.forms.form8880;
  const disqualified =
    f8880 !== undefined
      ? f8880.owners.filter(
          (o) =>
            o.disqualificationReason === 'UNDER_18' ||
            o.disqualificationReason === 'DEPENDENT' ||
            o.disqualificationReason === 'FULL_TIME_STUDENT'
        )
      : (() => {
          const out: Array<{ owner: 'TAXPAYER' | 'SPOUSE'; disqualificationReason: string }> = [];
          const checkOwner = (owner: 'TAXPAYER' | 'SPOUSE'): void => {
            const isSpouse = owner === 'SPOUSE';
            const band = isSpouse ? input.header.spouseAgeBand : input.header.taxpayerAgeBand;
            const ageOverride = isSpouse
              ? input.credits?.saversCredit8880?.spouseAge18OrOlderInd
              : input.credits?.saversCredit8880?.taxpayerAge18OrOlderInd;
            const age18Ok = band === 'under_19' ? ageOverride === true : ageOverride !== false;
            const isDep = isSpouse
              ? input.header.spouseCanBeClaimedAsDependent
              : input.header.canBeClaimedAsDependent;
            const isStudent = isSpouse
              ? input.header.spouseIsFullTimeStudent
              : input.header.isFullTimeStudent;
            if (!age18Ok) {
              out.push({ owner, disqualificationReason: 'UNDER_18' });
            } else if (isDep) {
              out.push({ owner, disqualificationReason: 'DEPENDENT' });
            } else if (isStudent) {
              out.push({ owner, disqualificationReason: 'FULL_TIME_STUDENT' });
            }
          };
          checkOwner('TAXPAYER');
          if (input.header.filingStatus === 'MFJ') {
            checkOwner('SPOUSE');
          }
          return out;
        })();

  if (disqualified.length === 0) {
    return null;
  }
  const reasons = disqualified
    .map((o) => `${o.owner}: ${o.disqualificationReason}`)
    .join(', ');
  return {
    code: 'INFO_FORM_8880_DISQUALIFIED_STUDENT_OR_DEPENDENT',
    severity: 'INFO',
    message: `Form 8880 Saver's Credit disqualified for ${reasons} under IRC § 25B(c).`,
    pointers: ['/credits/saversCredit8880'],
    authorityRef: ruleset.saversCredit8880.maxEligibleContributionPerPersonDollars.authority,
  };
}

/** Emits `WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED` for 1099-G / W-2G slips with Box 4 withholding. */
export function checkWave3WithholdingPayerHydration(
  input: TaxIRReturnInput,
  _ruleset?: TaxYearRuleset
): LintFinding | null {
  const pointers: string[] = [];
  input.income.form1099G.forEach((slip, idx) => {
    if (slip.box4FedTaxWithheldCents > 0) {
      pointers.push(`/income/form1099G/${idx}/payer_ref`);
    }
  });
  input.income.gamblingW2G.forEach((slip, idx) => {
    if (slip.box4FedTaxWithheldCents > 0) {
      pointers.push(`/income/gamblingW2G/${idx}/payer_ref`);
    }
  });
  if (pointers.length === 0) {
    return null;
  }
  return {
    code: 'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED',
    severity: 'WARNING',
    message:
      'Form 1099-G or W-2G contains federal tax withholding (Box 4); hydrate opaque payer_ref to payer TIN/name before MeF transmission.',
    pointers,
    authorityRef: form1040Authority(
      input.taxYear,
      'Form 1040 Instructions — Line 25b Federal Tax Withheld (Forms 1099-G / W-2G)',
      'Form 1040 Line 25b'
    ),
  };
}

/** Emits `WARN_FORM_8867_DUE_DILIGENCE_REQUIRED` when Schedule EIC / Form 1040 Line 27 credit > $0. */
export function checkEitcForm8867DueDiligence(
  ruleset: TaxYearRuleset,
  computed?: ComputedFederalReturn
): LintFinding | null {
  const creditDollars = computed?.forms.scheduleEic?.creditDollars ?? ZERO_DOLLARS;
  if (creditDollars <= 0) {
    return null;
  }
  return {
    code: 'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED',
    severity: 'WARNING',
    message: `Paid preparer Form 8867 due diligence checklist is required for Earned Income Credit ($${creditDollars.toLocaleString('en-US')}) under IRC § 6695(g).`,
    pointers: ['/header/qualifyingChildrenCount'],
    authorityRef: ruleset.eitcSchedule.investmentIncomeLimitDollars.authority,
  };
}

/**
 * Emits `WARN_AMBIGUOUS_AGE_BAND_CONFIRMATION_REQUIRED` when legacy `'24_to_54'` lacks
 * an explicit override needed for childless EIC (age 25+) or IRA catch-up (age 50–54).
 */
export function checkAmbiguousAgeBandConfirmation(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  computed?: ComputedFederalReturn
): LintFinding | null {
  const pointers: string[] = [];
  const reasons: string[] = [];
  const { header, scopeTriggers } = input;
  const eitcOpts = input.credits?.eitc;

  // Check childless EIC ambiguity: only warn when otherwise potentially eligible.
  const depCount =
    input.dependents.length > 0
      ? input.dependents.filter(
          (d) =>
            (d.relationshipCd === 'CHILD' ||
              d.relationshipCd === 'STEPCHILD' ||
              d.relationshipCd === 'FOSTER_CHILD' ||
              d.relationshipCd === 'SIBLING' ||
              d.relationshipCd === 'GRANDCHILD') &&
            (d.ageTierTaxYearEnd !== 'other' || d.permanentlyAndTotallyDisabledInd) &&
            d.monthsLivedInHome > 6 &&
            d.hasValidWorkSsnInd === true
        ).length
      : header.qualifyingChildrenCount;
  const poEnd =
    header.filingStatus === 'MFJ'
      ? ruleset.eitcSchedule.byQualifyingChildren[0].value.completedPhaseoutMfjDollars
      : ruleset.eitcSchedule.byQualifyingChildren[0].value.completedPhaseoutSingleOrHohOrQssDollars;
  const eicIncome =
    computed?.forms.scheduleEic !== undefined
      ? {
          earnedIncomeDollars: computed.forms.scheduleEic.earnedIncomeDollars,
          agiDollars: computed.forms.scheduleEic.agiDollars,
          investmentIncomeDollars: computed.forms.scheduleEic.investmentIncomeDollars,
        }
      : (() => {
          const derived = deriveTier0IncomeDollars(input, computed);
          return {
            earnedIncomeDollars: derived.earnedIncomeDollars,
            agiDollars: derived.agiDollars,
            investmentIncomeDollars: derived.eitcInvestmentIncomeDollars,
          };
        })();
  const childlessEicCandidate =
    depCount === 0 &&
    eitcOpts?.electsNotToClaimInd !== true &&
    eitcOpts?.usMainHomeMoreThanHalfYearInd !== false &&
    scopeTriggers?.hasPriorEitcDisallowanceForm8862 !== true &&
    scopeTriggers?.electsCombatPayForEitc !== true &&
    scopeTriggers?.claimsForm2555Feie !== true &&
    (input.form2555?.length ?? 0) === 0 &&
    header.residencyStatus === 'US_CITIZEN_OR_RESIDENT' &&
    scopeTriggers?.isDualStatusYear !== true &&
    header.taxpayerHasValidWorkSsnInd &&
    (header.filingStatus !== 'MFJ' || header.spouseHasValidWorkSsnInd) &&
    !header.canBeClaimedAsDependent &&
    (header.filingStatus !== 'MFJ' || !header.spouseCanBeClaimedAsDependent) &&
    header.filingStatus !== 'MFS' &&
    eicIncome.earnedIncomeDollars > 0 &&
    eicIncome.investmentIncomeDollars <= ruleset.eitcSchedule.investmentIncomeLimitDollars.value &&
    eicIncome.earnedIncomeDollars < poEnd &&
    eicIncome.agiDollars < poEnd;

  if (childlessEicCandidate) {
    if (header.filingStatus === 'MFJ') {
      const tpUnambig = isAgeBandAtLeast25Under65(header.taxpayerAgeBand);
      const spUnambig = isAgeBandAtLeast25Under65(header.spouseAgeBand);
      const tpConfirmed = tpUnambig === true || eitcOpts?.taxpayerAtLeast25Ind === true;
      const spConfirmed = spUnambig === true || eitcOpts?.spouseAtLeast25Ind === true;
      if (!tpConfirmed && !spConfirmed) {
        if (header.taxpayerAgeBand === '24_to_54' && typeof eitcOpts?.taxpayerAtLeast25Ind !== 'boolean') {
          pointers.push('/header/taxpayerAgeBand', '/credits/eitc/taxpayerAtLeast25Ind');
          reasons.push('childless EIC age 25+ (taxpayer)');
        }
        if (header.spouseAgeBand === '24_to_54' && typeof eitcOpts?.spouseAtLeast25Ind !== 'boolean') {
          pointers.push('/header/spouseAgeBand', '/credits/eitc/spouseAtLeast25Ind');
          reasons.push('childless EIC age 25+ (spouse)');
        }
      }
    } else if (
      header.taxpayerAgeBand === '24_to_54' &&
      typeof eitcOpts?.taxpayerAtLeast25Ind !== 'boolean'
    ) {
      pointers.push('/header/taxpayerAgeBand', '/credits/eitc/taxpayerAtLeast25Ind');
      reasons.push('childless EIC age 25+ (taxpayer)');
    }
  }

  // Check IRA catch-up window ambiguity (under-50 limit < combined <= age-50 limit).
  const under50Limit = ruleset.form8606.iraAnnualContributionLimitUnder50Dollars.value;
  const age50Limit = addDollars(under50Limit, ruleset.form8606.iraCatchUpAge50Dollars.value);
  (input.adjustments?.traditionalIra ?? []).forEach((entry, idx) => {
    const ownerBand = entry.owner === 'SPOUSE' ? header.spouseAgeBand : header.taxpayerAgeBand;
    if (ownerBand !== '24_to_54' || typeof entry.age50OrOlderInd === 'boolean') {
      return;
    }
    const f8606Entry = input.form8606?.find((f) => f.owner === entry.owner);
    if (typeof f8606Entry?.age50OrOlderInd === 'boolean') {
      return;
    }
    const combinedDollars = roundCentsToDollars(
      addCents(entry.contributionCents, f8606Entry?.nondeductibleContributionsCents ?? ZERO_CENTS)
    );
    if (combinedDollars > under50Limit && combinedDollars <= age50Limit) {
      pointers.push(`/adjustments/traditionalIra/${idx}/age50OrOlderInd`);
      reasons.push(`IRA catch-up age 50+ (${entry.owner.toLowerCase()})`);
    }
  });
  (input.form8606 ?? []).forEach((filing, idx) => {
    if ((input.adjustments?.traditionalIra ?? []).some((e) => e.owner === filing.owner)) {
      return;
    }
    const ownerBand = filing.owner === 'SPOUSE' ? header.spouseAgeBand : header.taxpayerAgeBand;
    if (ownerBand !== '24_to_54' || typeof filing.age50OrOlderInd === 'boolean') {
      return;
    }
    const contribDollars = roundCentsToDollars(filing.nondeductibleContributionsCents);
    if (contribDollars > under50Limit && contribDollars <= age50Limit) {
      pointers.push(`/form8606/${idx}/age50OrOlderInd`);
      reasons.push(`Form 8606 IRA catch-up age 50+ (${filing.owner.toLowerCase()})`);
    }
  });

  if (reasons.length === 0) {
    return null;
  }
  return {
    code: 'WARN_AMBIGUOUS_AGE_BAND_CONFIRMATION_REQUIRED',
    severity: 'WARNING',
    message: `Legacy age band '24_to_54' is ambiguous for ${reasons.join('; ')}. Use '24', '25_to_49', or '50_to_54', or provide the explicit age override flag.`,
    pointers: Array.from(new Set(pointers)),
    authorityRef: ruleset.eitcSchedule.investmentIncomeLimitDollars.authority,
  };
}

/** Evaluates all Wave 3 Schedule 1, Form 8880, and Schedule EIC lint rules. */
export function evaluateWave3Lint(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  computed?: ComputedFederalReturn
): LintFinding[] {
  const candidates: Array<LintFinding | null> = [
    checkTraditionalIraExcessContribution(input, ruleset, computed),
    checkTraditionalIraPhaseoutApplied(ruleset, computed),
    checkStudentLoanInterestMfsDisqualified(input, ruleset),
    checkScheduleAGamblingLossCapped(input, ruleset, computed),
    checkForm8880Disqualified(input, ruleset, computed),
    checkWave3WithholdingPayerHydration(input, ruleset),
    checkEitcForm8867DueDiligence(ruleset, computed),
    checkAmbiguousAgeBandConfirmation(input, ruleset, computed),
  ];
  return candidates.filter((finding): finding is LintFinding => finding !== null);
}
