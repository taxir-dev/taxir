import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  dollarsToCents,
  getRuleset,
  isAgeBandAtLeast55,
  maxDollars,
  minDollars,
  multiplyDollarsByRationalToDollars,
  roundCentsToDollars,
  subDollars,
  type AgeBand,
  type Cents,
  type ComputedForm8889Tier1,
  type ComputedSchedule8812Tier1,
  type LintFinding,
  type OwnerRole,
  type TaxIRReturnInput,
  type TaxYearRuleset,
  type WholeDollars,
} from '@taxir/core';
import { isForm1099RIraExemptFromForm8606 } from '@taxir/calc';
import { form1040Authority } from '../authorities.js';

/** Optional precomputed Tier 1 outputs passed into `evaluateTier1SeQbiCreditsLint`. */
export interface Tier1SeQbiCreditsLintContext {
  readonly form8889?: ComputedForm8889Tier1;
  readonly schedule8812?: ComputedSchedule8812Tier1;
}

const PENALTY_1099R_CODE_PATTERN = /[1JS8P]/;
const CONTRACTOR_1099_THRESHOLD_CENTS = 60_000;

function isAge55Plus(band: AgeBand | undefined): boolean {
  return isAgeBandAtLeast55(band);
}

function collectW2Box12WByOwner(input: TaxIRReturnInput): {
  readonly amounts: Record<OwnerRole, Cents>;
  readonly pointers: Record<OwnerRole, string[]>;
} {
  const amounts: Record<OwnerRole, Cents> = {
    TAXPAYER: ZERO_CENTS,
    SPOUSE: ZERO_CENTS,
  };
  const pointers: Record<OwnerRole, string[]> = {
    TAXPAYER: [],
    SPOUSE: [],
  };

  input.income.w2.forEach((slip, w2Idx) => {
    slip.box12.forEach((entry, boxIdx) => {
      if (entry.code === 'W') {
        amounts[slip.owner] = addCents(amounts[slip.owner], entry.amountCents);
        pointers[slip.owner].push(`/income/w2/${w2Idx}/box12/${boxIdx}/amountCents`);
      }
    });
  });

  return { amounts, pointers };
}

/**
 * Evaluates `ERR_HSA_BOX12W_DOUBLE_COUNT` when W-2 Box 12 code `W` employer HSA contributions
 * conflict with `employerContributionsOverrideCents` or appear re-entered in `directContributionsCents`.
 */
export function checkHsaBox12WDoubleCount(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): LintFinding[] {
  const findings: LintFinding[] = [];
  const hsaRecords = input.adjustments?.hsa ?? [];
  if (hsaRecords.length === 0) {
    return findings;
  }

  const w2Box12W = collectW2Box12WByOwner(input);
  hsaRecords.forEach((rec, idx) => {
    const ownerW2Cents = w2Box12W.amounts[rec.owner];
    if (ownerW2Cents <= 0) {
      return;
    }

    const pointers = [...w2Box12W.pointers[rec.owner]];
    if (
      rec.employerContributionsOverrideCents !== undefined &&
      rec.employerContributionsOverrideCents !== ownerW2Cents
    ) {
      pointers.push(`/adjustments/hsa/${idx}/employerContributionsOverrideCents`);
      findings.push({
        code: 'ERR_HSA_BOX12W_DOUBLE_COUNT',
        severity: 'ERROR',
        message: `Form 8889 (${rec.owner}) employerContributionsOverrideCents (${rec.employerContributionsOverrideCents} cents) conflicts with W-2 Box 12 code W (${ownerW2Cents} cents); verify to prevent employer HSA double-counting or omission.`,
        pointers,
        blockedFormIds: ['F8889'],
        authorityRef: ruleset.hsa.selfLimitDollars.authority,
      });
      return;
    }

    if (
      rec.employerContributionsOverrideCents === undefined &&
      rec.directContributionsCents > 0 &&
      rec.directContributionsCents === ownerW2Cents
    ) {
      pointers.push(`/adjustments/hsa/${idx}/directContributionsCents`);
      findings.push({
        code: 'ERR_HSA_BOX12W_DOUBLE_COUNT',
        severity: 'ERROR',
        message: `Form 8889 (${rec.owner}) directContributionsCents (${rec.directContributionsCents} cents) equals W-2 Box 12 code W (${ownerW2Cents} cents); do not re-enter employer Box 12 W contributions on Form 8889 Line 2.`,
        pointers,
        blockedFormIds: ['F8889'],
        authorityRef: ruleset.hsa.selfLimitDollars.authority,
      });
    }
  });

  return findings;
}

function computeStandaloneHsaExcessDollars(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): WholeDollars {
  const hsaRules = ruleset.hsa;
  const hsaRecords = input.adjustments?.hsa ?? [];
  const w2Box12W = collectW2Box12WByOwner(input);
  const remainingW2: Record<OwnerRole, Cents> = {
    TAXPAYER: w2Box12W.amounts.TAXPAYER,
    SPOUSE: w2Box12W.amounts.SPOUSE,
  };

  if (hsaRecords.length === 0) {
    return roundCentsToDollars(addCents(remainingW2.TAXPAYER, remainingW2.SPOUSE));
  }

  let rawBaseSum = ZERO_DOLLARS;
  let eligibleFamilyCount = 0;
  let totalCatchUp = ZERO_DOLLARS;
  let totalEmployer = ZERO_DOLLARS;
  let totalDirect = ZERO_DOLLARS;

  for (const rec of hsaRecords) {
    const ownerAgeBand =
      rec.owner === 'SPOUSE' ? input.header.spouseAgeBand : input.header.taxpayerAgeBand;
    const acaDisqualified =
      rec.acaBronzeOrCatastrophicHdhpInd && !hsaRules.acaBronzeCatastrophicEligible.value;
    const dpcCapDollars =
      rec.coverageType === 'FAMILY'
        ? hsaRules.dpcFamilyMonthlyCapDollars.value
        : hsaRules.dpcSelfMonthlyCapDollars.value;
    const dpcDisqualified =
      rec.dpcArrangementMonthlyFeeCents > 0 &&
      rec.dpcArrangementMonthlyFeeCents > dollarsToCents(dpcCapDollars);

    const effectiveMonths =
      acaDisqualified || dpcDisqualified
        ? 0
        : rec.lastMonthRuleTestingPeriodAppliedInd
          ? 12
          : rec.monthsEligible;

    const baseCap =
      rec.coverageType === 'FAMILY'
        ? hsaRules.familyLimitDollars.value
        : hsaRules.selfLimitDollars.value;
    const proratedBase = multiplyDollarsByRationalToDollars(baseCap, BigInt(effectiveMonths), 12n);
    if (rec.coverageType === 'FAMILY' && proratedBase > 0) {
      eligibleFamilyCount += 1;
    }
    rawBaseSum = addDollars(rawBaseSum, proratedBase);

    if (isAge55Plus(ownerAgeBand)) {
      const catchUp = multiplyDollarsByRationalToDollars(
        hsaRules.catchUpAge55Dollars.value,
        BigInt(effectiveMonths),
        12n
      );
      totalCatchUp = addDollars(totalCatchUp, catchUp);
    }

    const empCents =
      rec.employerContributionsOverrideCents !== undefined
        ? rec.employerContributionsOverrideCents
        : remainingW2[rec.owner];
    remainingW2[rec.owner] = ZERO_CENTS;

    totalEmployer = addDollars(totalEmployer, roundCentsToDollars(empCents));
    totalDirect = addDollars(totalDirect, roundCentsToDollars(rec.directContributionsCents));
  }

  const combinedBase =
    eligibleFamilyCount > 1 ? minDollars(rawBaseSum, hsaRules.familyLimitDollars.value) : rawBaseSum;
  const totalLimit = addDollars(combinedBase, totalCatchUp);
  const leftoverEmployer = roundCentsToDollars(addCents(remainingW2.TAXPAYER, remainingW2.SPOUSE));
  const totalContributions = addDollars(totalEmployer, leftoverEmployer, totalDirect);

  return maxDollars(ZERO_DOLLARS, subDollars(totalContributions, totalLimit));
}

/**
 * Evaluates `ERR_HSA_EXCESS_CONTRIBUTION` when Form 8889 HSA contributions exceed the
 * statutory prorated annual limit (triggering 6% excise tax on Form 5329 Part VII).
 */
export function checkHsaExcessContribution(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  precomputed?: ComputedForm8889Tier1
): LintFinding | null {
  if (input.form5329?.partVIIExcessHsa !== undefined) {
    return null;
  }
  const excessDollars =
    precomputed !== undefined
      ? precomputed.excessContributionDollars
      : computeStandaloneHsaExcessDollars(input, ruleset);

  if (excessDollars <= 0) {
    return null;
  }

  const pointers: string[] = [];
  (input.adjustments?.hsa ?? []).forEach((_, idx) => {
    pointers.push(`/adjustments/hsa/${idx}/directContributionsCents`);
  });
  const w2Box12W = collectW2Box12WByOwner(input);
  pointers.push(...w2Box12W.pointers.TAXPAYER, ...w2Box12W.pointers.SPOUSE);

  return {
    code: 'ERR_HSA_EXCESS_CONTRIBUTION',
    severity: 'ERROR',
    message: `Form 8889 HSA contributions exceed the statutory annual limit by $${excessDollars.toLocaleString('en-US')}, requiring excess removal or Form 5329 Part VII 6% excise tax.`,
    pointers: pointers.length > 0 ? pointers : ['/adjustments/hsa'],
    blockedFormIds: ['F8889', 'F5329'],
    authorityRef: ruleset.hsa.selfLimitDollars.authority,
  };
}

/** Evaluates `ERR_QBI_AGGREGATION_UNSUPPORTED` for Form 8995-A Schedule B aggregation elections. */
export function checkQbiAggregationUnsupported(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): LintFinding | null {
  if (
    input.selfEmployment?.electsAggregationScheduleBInd !== true ||
    (input.qbiAggregations?.length ?? 0) > 0
  ) {
    return null;
  }

  return {
    code: 'ERR_QBI_AGGREGATION_UNSUPPORTED',
    severity: 'ERROR',
    message:
      'Form 8995-A Schedule B trade/business aggregation election (`electsAggregationScheduleBInd`) is outside Tier 1 single-trade QBI scope.',
    pointers: ['/selfEmployment/electsAggregationScheduleBInd'],
    blockedFormIds: ['F8995A'],
    authorityRef: ruleset.capabilityManifest.forms.F8995A.authority,
  };
}

/** Evaluates `ERR_QBI_AG_COOP_UNSUPPORTED` for Form 8995-A Schedule D agricultural/horticultural co-ops. */
export function checkQbiAgCoopUnsupported(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): LintFinding | null {
  if (input.selfEmployment?.hasAgCoopScheduleDInd !== true) {
    return null;
  }

  return {
    code: 'ERR_QBI_AG_COOP_UNSUPPORTED',
    severity: 'ERROR',
    message:
      'Form 8995-A Schedule D agricultural or horticultural cooperative QBI reduction (`hasAgCoopScheduleDInd`) is unsupported in Tier 1.',
    pointers: ['/selfEmployment/hasAgCoopScheduleDInd'],
    blockedFormIds: ['F8995A'],
    authorityRef: ruleset.capabilityManifest.forms.F8995A.authority,
  };
}

/**
 * Evaluates `ERR_1099R_PENALTY_FORM5329_REQUIRED` for non-rollover Form 1099-R
 * Box 7 distribution codes requiring Form 5329 additional tax checks (`1`, `J`, `S`, `8`, `P`).
 */
export function check1099RPenaltyForm5329(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): LintFinding[] {
  const findings: LintFinding[] = [];

  input.income.retirement1099R.forEach((slip, idx) => {
    if (slip.isRolloverInd) {
      return;
    }
    const normalizedCode = slip.box7DistributionCodeTxt.trim().toUpperCase();
    if (!PENALTY_1099R_CODE_PATTERN.test(normalizedCode)) {
      return;
    }
    const handledExplicitly =
      input.form5329?.partIEarlyDistributions.some((item) => item.f1099r_ref === slip.f1099r_ref) ??
      false;
    const handledByDerivation =
      input.form5329?.computeEarlyDistributionTaxFrom1099RInd === true &&
      (normalizedCode.includes('1') || normalizedCode.includes('S'));
    if (handledExplicitly || handledByDerivation) {
      return;
    }
    findings.push({
      code: 'ERR_1099R_PENALTY_FORM5329_REQUIRED',
      severity: 'ERROR',
      message: `Form 1099-R (${slip.f1099r_ref}) reports Box 7 distribution code "${normalizedCode}", which requires Form 5329 additional tax / penalty evaluation.`,
      pointers: [`/income/retirement1099R/${idx}/box7DistributionCodeTxt`],
      blockedFormIds: ['F5329'],
      authorityRef: form1040Authority(
        input.taxYear,
        'IRC § 72(t); Form 1099-R Box 7 Instructions; Form 5329',
        'Form 5329 / Schedule 2 Line 8'
      ),
    });
  });

  return findings;
}

/**
 * Evaluates `ERR_1099R_TAXABLE_NOT_DETERMINED` when a non-rollover Form 1099-R
 * has `taxableAmountNotDeterminedInd === true`, suppressing the error for non-exempt
 * Traditional/SEP/SIMPLE IRA slips only when the same owner's Form 8606 Parts I–II
 * distributions/conversions (rounding Lines 7 and 8 individually per Form 8606)
 * fully cover the owner's total non-exempt Traditional/SEP/SIMPLE IRA gross distributions.
 */
export function check1099RTaxableNotDetermined(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): LintFinding[] {
  const findings: LintFinding[] = [];

  const f8606DistAndConvDollarsByOwner: Record<OwnerRole, WholeDollars> = {
    TAXPAYER: ZERO_DOLLARS,
    SPOUSE: ZERO_DOLLARS,
  };
  for (const filing of input.form8606 ?? []) {
    f8606DistAndConvDollarsByOwner[filing.owner] = addDollars(
      f8606DistAndConvDollarsByOwner[filing.owner],
      roundCentsToDollars(filing.totalNonConversionDistributionsCents),
      roundCentsToDollars(filing.totalRothConversionsCents)
    );
  }

  const totalNonExemptTradIraGrossCentsByOwner: Record<OwnerRole, Cents> = {
    TAXPAYER: ZERO_CENTS,
    SPOUSE: ZERO_CENTS,
  };
  for (const slip of input.income.retirement1099R) {
    if (slip.iraSepSimpleInd && !isForm1099RIraExemptFromForm8606(slip)) {
      totalNonExemptTradIraGrossCentsByOwner[slip.owner] = addCents(
        totalNonExemptTradIraGrossCentsByOwner[slip.owner],
        slip.box1GrossDistributionCents
      );
    }
  }

  const totalNonExemptTradIraGrossDollarsByOwner: Record<OwnerRole, WholeDollars> = {
    TAXPAYER: roundCentsToDollars(totalNonExemptTradIraGrossCentsByOwner.TAXPAYER),
    SPOUSE: roundCentsToDollars(totalNonExemptTradIraGrossCentsByOwner.SPOUSE),
  };

  input.income.retirement1099R.forEach((slip, idx) => {
    const ownerF8606Covered =
      slip.iraSepSimpleInd &&
      !isForm1099RIraExemptFromForm8606(slip) &&
      f8606DistAndConvDollarsByOwner[slip.owner] > 0 &&
      f8606DistAndConvDollarsByOwner[slip.owner] >=
        totalNonExemptTradIraGrossDollarsByOwner[slip.owner];

    if (!slip.isRolloverInd && slip.taxableAmountNotDeterminedInd && !ownerF8606Covered) {
      findings.push({
        code: 'ERR_1099R_TAXABLE_NOT_DETERMINED',
        severity: 'ERROR',
        message: `Form 1099-R (${slip.f1099r_ref}) marks Box 2b "Taxable amount not determined" without rollover exclusion; basis recovery must be resolved before computing Form 1040 Lines 4b/5b.`,
        pointers: [`/income/retirement1099R/${idx}/taxableAmountNotDeterminedInd`],
        authorityRef: form1040Authority(
          input.taxYear,
          'IRC § 72; Form 1099-R Box 2b Instructions; Form 1040 Lines 4b/5b',
          'Form 1040 Lines 4b / 5b'
        ),
      });
    }
  });

  return findings;
}

/**
 * Evaluates `WARN_FORM_8867_DUE_DILIGENCE_REQUIRED` whenever Head of Household filing status
 * or Schedule 8812 Child Tax Credit / ODC dependents trigger IRC § 6695(g) Form 8867 due diligence.
 */
export function checkForm8867DueDiligence(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  precomputed8812?: ComputedSchedule8812Tier1
): LintFinding | null {
  const pointers: string[] = [];

  if (input.header.filingStatus === 'HOH') {
    pointers.push('/header/filingStatus');
  }
  if (input.header.qualifyingChildrenCount > 0) {
    pointers.push('/header/qualifyingChildrenCount');
  }

  const hasEligibleDependent =
    precomputed8812?.isAttached === true ||
    input.dependents.some((dep) => dep.usCitizenOrResidentInd);
  if (hasEligibleDependent && input.dependents.length > 0) {
    pointers.push('/dependents');
  }

  if (pointers.length === 0) {
    return null;
  }

  return {
    code: 'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED',
    severity: 'WARNING',
    message:
      'Head of Household filing status or Schedule 8812 Child Tax Credit / ODC claims require Paid Preparer Due Diligence (Form 8867 / IRC § 6695(g)) when prepared professionally.',
    pointers,
    authorityRef: ruleset.childTaxCredit.ctcPerChildDollars.authority,
  };
}

/**
 * Evaluates `WARN_SCH_C_1099_FILING_COMPLIANCE` when a Schedule C trade/business
 * indicates required Forms 1099 were not filed (`required1099FiledInd === false`).
 */
export function checkScheduleC1099Compliance(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): LintFinding[] {
  const findings: LintFinding[] = [];

  input.income.scheduleC.forEach((biz, idx) => {
    if (!biz.required1099FiledInd) {
      const pointers = [`/income/scheduleC/${idx}/required1099FiledInd`];
      if (biz.contractLaborExpensesCents >= CONTRACTOR_1099_THRESHOLD_CENTS) {
        pointers.push(`/income/scheduleC/${idx}/contractLaborExpensesCents`);
      }
      findings.push({
        code: 'WARN_SCH_C_1099_FILING_COMPLIANCE',
        severity: 'WARNING',
        message: `Schedule C business (${biz.biz_ref}) indicates required Form 1099 information returns were not filed (Lines I/J compliance risk under IRC § 6041 / § 6041A).`,
        pointers,
        authorityRef: form1040Authority(
          input.taxYear,
          'IRC § 6041, § 6041A; Schedule C Lines I–J Instructions',
          'Schedule C Lines I–J'
        ),
      });
    }
  });

  return findings;
}

/**
 * Evaluates `WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED` when any Form 1099-R
 * reports Federal income tax withheld (Box 4 > $0).
 */
export function check1099RWithholdingPayerHydration(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): LintFinding | null {
  const pointers: string[] = [];

  input.income.retirement1099R.forEach((slip, idx) => {
    if (slip.box4FedTaxWithheldCents > 0) {
      pointers.push(`/income/retirement1099R/${idx}/box4FedTaxWithheldCents`);
    }
  });

  if (pointers.length === 0) {
    return null;
  }

  return {
    code: 'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED',
    severity: 'WARNING',
    message:
      'One or more Form 1099-R slips report Federal income tax withheld (Box 4 > $0); downstream Payer TIN and Name Control hydration is required before MeF transmission (Rule 1099R-502-02).',
    pointers,
    authorityRef: form1040Authority(
      input.taxYear,
      'IRS Pub 1436 / MeF Rule 1099R-502-02; Form 1040 Line 25b',
      'Form 1040 Line 25b'
    ),
  };
}

/**
 * Evaluates all 9 Wave 2A Tier 1 lint rules for Schedule C, Schedule SE, Form 8995/8995-A,
 * Schedule 8812, Form 8889, and Form 1099-R.
 */
export function evaluateTier1SeQbiCreditsLint(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  context?: Tier1SeQbiCreditsLintContext
): LintFinding[] {
  const findings: LintFinding[] = [];

  findings.push(...checkHsaBox12WDoubleCount(input, ruleset));

  const hsaExcess = checkHsaExcessContribution(input, ruleset, context?.form8889);
  if (hsaExcess !== null) {
    findings.push(hsaExcess);
  }

  const qbiAgg = checkQbiAggregationUnsupported(input, ruleset);
  if (qbiAgg !== null) {
    findings.push(qbiAgg);
  }

  const qbiCoop = checkQbiAgCoopUnsupported(input, ruleset);
  if (qbiCoop !== null) {
    findings.push(qbiCoop);
  }

  findings.push(...check1099RPenaltyForm5329(input, ruleset));
  findings.push(...check1099RTaxableNotDetermined(input, ruleset));

  const form8867 = checkForm8867DueDiligence(input, ruleset, context?.schedule8812);
  if (form8867 !== null) {
    findings.push(form8867);
  }

  findings.push(...checkScheduleC1099Compliance(input, ruleset));

  const rWithholding = check1099RWithholdingPayerHydration(input, ruleset);
  if (rWithholding !== null) {
    findings.push(rWithholding);
  }

  return findings;
}
