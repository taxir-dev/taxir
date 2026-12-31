import {
  ZERO_DOLLARS,
  addCents,
  addDollars,
  cents,
  dollarsToCents,
  getRuleset,
  isAgeBandAtLeast50,
  maxDollars,
  minDollars,
  multiplyDollarsByRationalToDollars,
  roundCentsToDollars,
  roundRationalHalfUp,
  subDollars,
  type AgeBand,
  type Cents,
  type ComputedForm8606IndividualTier3,
  type ComputedForm8606Tier3,
  type ComputedForm8938Tier3,
  type LintFinding,
  type OwnerRole,
  type TaxIRReturnInput,
  type TaxYearRuleset,
} from '@taxir/core';
import { isForm1099RIraExemptFromForm8606 } from '@taxir/calc';
import { form1040Authority } from '../authorities.js';

/** Wave 4 Tier 3 Form 8938 & Form 8606 lint codes emitted by `evaluateTier3Form8938And8606Lint`. */
export const TIER3_FORM_8938_8606_LINT_CODES = [
  'INFO_FORM_8938_THRESHOLD_MET',
  'WARN_FBAR_REQUIRED',
  'WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION',
  'ERR_FORM_8606_EXCESS_IRA_CONTRIBUTION',
  'INFO_FORM_8606_1099R_RECONCILED',
  'WARN_FORM_8606_1099R_MISMATCH',
] as const;

export type Tier3Form8938And8606LintCode = (typeof TIER3_FORM_8938_8606_LINT_CODES)[number];

/** Optional precomputed Tier 3 calculation outputs passed into `evaluateTier3Form8938And8606Lint`. */
export interface Tier3Form8938And8606LintContext {
  readonly form8938?: ComputedForm8938Tier3;
  readonly form8606?: ComputedForm8606Tier3;
  readonly form2555Attached?: boolean;
}

const FBAR_THRESHOLD_CENTS: Cents = cents(1_000_000);
const FORM8606_RATIO_SCALE = 100_000n;

function isAge50OrOlderFromBand(ageBand: AgeBand | undefined): boolean {
  return isAgeBandAtLeast50(ageBand) === true;
}

function ownerSortOrder(owner: OwnerRole): number {
  return owner === 'TAXPAYER' ? 0 : 1;
}

function fallbackEvaluateForm8938(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  form2555Attached?: boolean
): ComputedForm8938Tier3 {
  const { filingStatus } = input.header;
  const abroadThresholdApplied =
    input.form8938?.qualifiesAbroadThresholdInd ??
    Boolean(input.header.residesAbroadInd || form2555Attached);

  const fatca = ruleset.fatcaForm8938;
  const thresholdYearEndDollars = (
    abroadThresholdApplied
      ? fatca.abroadYearEndThresholdByStatus[filingStatus]
      : fatca.domesticYearEndThresholdByStatus[filingStatus]
  ).value;
  const thresholdAnyDayDollars = (
    abroadThresholdApplied
      ? fatca.abroadAnyDayThresholdByStatus[filingStatus]
      : fatca.domesticAnyDayThresholdByStatus[filingStatus]
  ).value;

  const assets = input.form8938?.assets ?? [];
  if (assets.length === 0) {
    return {
      isAttached: false,
      abroadThresholdApplied,
      totalMaxValueDollars: ZERO_DOLLARS,
      totalYearEndValueDollars: ZERO_DOLLARS,
      thresholdYearEndDollars,
      thresholdAnyDayDollars,
      requiresFbarWarning: false,
      partIDepositAndCustodialCount: 0,
      partIIOtherAssetsCount: 0,
      partIIITotalTaxItemsDollars: ZERO_DOLLARS,
    };
  }

  const totalMaxCents = addCents(...assets.map((a) => a.maxValueCents));
  const totalYearEndCents = addCents(...assets.map((a) => a.yearEndValueCents));
  const totalTaxItemsCents = addCents(
    ...assets.map((a) =>
      addCents(
        a.taxItemInterestCents,
        a.taxItemDividendsCents,
        a.taxItemRoyaltiesOrOtherCents,
        a.taxItemGainsOrLossesCents
      )
    )
  );

  let partIDepositAndCustodialCount = 0;
  let partIIOtherAssetsCount = 0;
  for (const asset of assets) {
    if (asset.assetClass === 'DEPOSIT_ACCOUNT' || asset.assetClass === 'CUSTODIAL_ACCOUNT') {
      partIDepositAndCustodialCount += 1;
    } else {
      partIIOtherAssetsCount += 1;
    }
  }

  const isAttached =
    totalYearEndCents > dollarsToCents(thresholdYearEndDollars) ||
    totalMaxCents > dollarsToCents(thresholdAnyDayDollars);
  const requiresFbarWarning =
    isAttached || totalMaxCents > FBAR_THRESHOLD_CENTS || totalYearEndCents > FBAR_THRESHOLD_CENTS;

  return {
    isAttached,
    abroadThresholdApplied,
    totalMaxValueDollars: roundCentsToDollars(totalMaxCents),
    totalYearEndValueDollars: roundCentsToDollars(totalYearEndCents),
    thresholdYearEndDollars,
    thresholdAnyDayDollars,
    requiresFbarWarning,
    partIDepositAndCustodialCount,
    partIIOtherAssetsCount,
    partIIITotalTaxItemsDollars: roundCentsToDollars(totalTaxItemsCents),
  };
}

function fallbackEvaluateForm8606(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): ComputedForm8606Tier3 {
  const rawFilings = input.form8606;
  if (rawFilings === undefined || rawFilings.length === 0) {
    return {
      isAttached: false,
      filings: [],
      totalTaxableIraAdditionDollars: ZERO_DOLLARS,
      totalEndingBasisCarryforwardDollars: ZERO_DOLLARS,
    };
  }

  const f8606Rules = ruleset.form8606;
  const sorted = [...rawFilings].sort((a, b) => ownerSortOrder(a.owner) - ownerSortOrder(b.owner));
  const filings: ComputedForm8606IndividualTier3[] = [];

  for (const filing of sorted) {
    const ownerAgeBand =
      filing.owner === 'SPOUSE' ? input.header.spouseAgeBand : input.header.taxpayerAgeBand;
    const isAge50Plus = filing.age50OrOlderInd ?? isAge50OrOlderFromBand(ownerAgeBand);
    const annualIraContributionLimitDollars = isAge50Plus
      ? addDollars(
          f8606Rules.iraAnnualContributionLimitUnder50Dollars.value,
          f8606Rules.iraCatchUpAge50Dollars.value
        )
      : f8606Rules.iraAnnualContributionLimitUnder50Dollars.value;

    const nondeductibleContributionsDollars = roundCentsToDollars(
      filing.nondeductibleContributionsCents
    );
    const excessNondeductibleContributionDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(nondeductibleContributionsDollars, annualIraContributionLimitDollars)
    );
    const priorYearTotalBasisDollars = roundCentsToDollars(filing.priorYearTotalBasisCents);
    const totalBasisAvailableDollars = addDollars(
      nondeductibleContributionsDollars,
      priorYearTotalBasisDollars
    );
    const line4 = minDollars(
      roundCentsToDollars(filing.contributionsMadeBetweenJan1AndFilingDeadlineCents),
      nondeductibleContributionsDollars
    );
    const line5 = subDollars(totalBasisAvailableDollars, line4);
    const yearEndTradSepSimpleValueDollars = roundCentsToDollars(
      filing.yearEndTradSepSimpleIraValueCents
    );
    const nonConversionDistributionsDollars = roundCentsToDollars(
      filing.totalNonConversionDistributionsCents
    );
    const rothConversionsDollars = roundCentsToDollars(filing.totalRothConversionsCents);
    const totalDistributionsAndConversionsDollars = addDollars(
      nonConversionDistributionsDollars,
      rothConversionsDollars
    );
    const line9 = addDollars(yearEndTradSepSimpleValueDollars, totalDistributionsAndConversionsDollars);

    let line10NontaxableRatioScaled100k = 0;
    let nontaxablePortionOfDistributionsAndConversionsDollars = ZERO_DOLLARS;
    let taxableRothConversionDollars = ZERO_DOLLARS;
    let taxableIraDistributionsAdditionDollars = ZERO_DOLLARS;
    let endingBasisCarryforwardDollars = totalBasisAvailableDollars;

    if (totalDistributionsAndConversionsDollars > 0) {
      const rawRatio = roundRationalHalfUp(BigInt(line5) * FORM8606_RATIO_SCALE, BigInt(line9));
      const clampedRatio =
        rawRatio > FORM8606_RATIO_SCALE ? FORM8606_RATIO_SCALE : rawRatio < 0n ? 0n : rawRatio;
      line10NontaxableRatioScaled100k = Number(clampedRatio);

      const rawNontaxableConv = minDollars(
        rothConversionsDollars,
        multiplyDollarsByRationalToDollars(rothConversionsDollars, clampedRatio, FORM8606_RATIO_SCALE)
      );
      const rawNontaxableNonConv = minDollars(
        nonConversionDistributionsDollars,
        multiplyDollarsByRationalToDollars(
          nonConversionDistributionsDollars,
          clampedRatio,
          FORM8606_RATIO_SCALE
        )
      );
      const nontaxableConv = minDollars(rawNontaxableConv, line5);
      const nontaxableNonConv = minDollars(rawNontaxableNonConv, subDollars(line5, nontaxableConv));

      nontaxablePortionOfDistributionsAndConversionsDollars = addDollars(
        nontaxableConv,
        nontaxableNonConv
      );
      taxableRothConversionDollars = subDollars(rothConversionsDollars, nontaxableConv);
      taxableIraDistributionsAdditionDollars = addDollars(
        subDollars(nonConversionDistributionsDollars, nontaxableNonConv),
        taxableRothConversionDollars
      );
      endingBasisCarryforwardDollars = subDollars(
        totalBasisAvailableDollars,
        nontaxablePortionOfDistributionsAndConversionsDollars
      );
    }

    filings.push({
      owner: filing.owner,
      nondeductibleContributionsDollars,
      priorYearTotalBasisDollars,
      totalBasisAvailableDollars,
      yearEndTradSepSimpleValueDollars,
      totalDistributionsAndConversionsDollars,
      line10NontaxableRatioScaled100k,
      nontaxablePortionOfDistributionsAndConversionsDollars,
      taxableIraDistributionsAdditionDollars,
      taxableRothConversionDollars,
      endingBasisCarryforwardDollars,
      annualIraContributionLimitDollars,
      excessNondeductibleContributionDollars,
    });
  }

  return {
    isAttached: filings.some(
      (f) => f.nondeductibleContributionsDollars > 0 || f.totalDistributionsAndConversionsDollars > 0
    ),
    filings,
    totalTaxableIraAdditionDollars: addDollars(
      ...filings.map((f) => f.taxableIraDistributionsAdditionDollars)
    ),
    totalEndingBasisCarryforwardDollars: addDollars(
      ...filings.map((f) => f.endingBasisCarryforwardDollars)
    ),
  };
}

function getForm8938ThresholdAuthority(
  ruleset: TaxYearRuleset,
  input: TaxIRReturnInput,
  abroadThresholdApplied: boolean
) {
  const { filingStatus } = input.header;
  return (
    abroadThresholdApplied
      ? ruleset.fatcaForm8938.abroadYearEndThresholdByStatus[filingStatus]
      : ruleset.fatcaForm8938.domesticYearEndThresholdByStatus[filingStatus]
  ).authority;
}

/**
 * Evaluates `INFO_FORM_8938_THRESHOLD_MET` when specified foreign financial assets
 * exceed the applicable domestic or abroad FATCA reporting threshold.
 */
export function checkForm8938ThresholdMet(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  context?: Tier3Form8938And8606LintContext
): LintFinding | null {
  const f8938 =
    context?.form8938 ?? fallbackEvaluateForm8938(input, ruleset, context?.form2555Attached);
  if (!f8938.isAttached) {
    return null;
  }

  const regimeLabel = f8938.abroadThresholdApplied ? 'abroad' : 'domestic';
  return {
    code: 'INFO_FORM_8938_THRESHOLD_MET',
    severity: 'INFO',
    message: `Form 8938 (FATCA) filing threshold met under the ${regimeLabel} regime (year-end $${f8938.totalYearEndValueDollars.toLocaleString('en-US')} vs $${f8938.thresholdYearEndDollars.toLocaleString('en-US')}; any-day max $${f8938.totalMaxValueDollars.toLocaleString('en-US')} vs $${f8938.thresholdAnyDayDollars.toLocaleString('en-US')}). Attach Form 8938 to Form 1040.`,
    pointers: ['/form8938/assets'],
    authorityRef: getForm8938ThresholdAuthority(ruleset, input, f8938.abroadThresholdApplied),
  };
}

/**
 * Evaluates `WARN_FBAR_REQUIRED` when Form 8938 assets exceed the $10,000 aggregate
 * FinCEN Form 114 threshold or when Form 8938 is attached.
 */
export function checkForm8938FbarRequired(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  context?: Tier3Form8938And8606LintContext
): LintFinding | null {
  const f8938 =
    context?.form8938 ?? fallbackEvaluateForm8938(input, ruleset, context?.form2555Attached);
  if (!f8938.requiresFbarWarning && !f8938.isAttached) {
    return null;
  }

  return {
    code: 'WARN_FBAR_REQUIRED',
    severity: 'WARNING',
    message:
      'Form 8938 specified foreign financial assets exceed $10,000 aggregate value or trigger Form 8938 attachment; FinCEN Form 114 (FBAR) must be filed separately from Form 1040.',
    pointers: ['/form8938/assets'],
    authorityRef: form1040Authority(
      input.taxYear,
      '31 U.S.C. § 5314; 31 C.F.R. § 1010.350; FinCEN Form 114; Schedule B Part III Lines 7a–7b',
      'Schedule B Part III / FinCEN Form 114'
    ),
  };
}

/**
 * Evaluates `WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION` per spouse whenever a Roth IRA
 * conversion produces a taxable amount under the Form 8606 Parts I–II pro-rata rule.
 */
export function checkForm8606ProRataTaxableConversion(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  context?: Tier3Form8938And8606LintContext
): LintFinding[] {
  const f8606 = context?.form8606 ?? fallbackEvaluateForm8606(input, ruleset);
  const rawFilings = input.form8606 ?? [];
  const findings: LintFinding[] = [];

  for (const computed of f8606.filings) {
    if (computed.taxableRothConversionDollars <= 0) {
      continue;
    }

    const origIdx = rawFilings.findIndex((item) => item.owner === computed.owner);
    const pointers =
      origIdx >= 0
        ? [
            `/form8606/${origIdx}/totalRothConversionsCents`,
            `/form8606/${origIdx}/yearEndTradSepSimpleIraValueCents`,
          ]
        : ['/form8606'];

    findings.push({
      code: 'WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION',
      severity: 'WARNING',
      message: `Owner ${computed.owner} Form 8606 Backdoor Roth conversion triggers $${computed.taxableRothConversionDollars.toLocaleString('en-US')} of taxable IRA income (Line 10 nontaxable ratio ${computed.line10NontaxableRatioScaled100k}/100,000; ending basis $${computed.endingBasisCarryforwardDollars.toLocaleString('en-US')}).`,
      pointers,
      authorityRef: ruleset.form8606.line10RatioDecimalPlaces.authority,
    });
  }

  return findings;
}

/**
 * Evaluates `ERR_FORM_8606_EXCESS_IRA_CONTRIBUTION` per spouse whenever nondeductible
 * Traditional IRA contributions exceed the statutory annual limit (plus age 50+ catch-up).
 */
export function checkForm8606ExcessIraContribution(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  context?: Tier3Form8938And8606LintContext
): LintFinding[] {
  if (input.form5329?.partIIIExcessTraditionalIra !== undefined) {
    return [];
  }
  const f8606 = context?.form8606 ?? fallbackEvaluateForm8606(input, ruleset);
  const rawFilings = input.form8606 ?? [];
  const findings: LintFinding[] = [];

  for (const computed of f8606.filings) {
    if (computed.excessNondeductibleContributionDollars <= 0) {
      continue;
    }

    const origIdx = rawFilings.findIndex((item) => item.owner === computed.owner);
    const pointers =
      origIdx >= 0 ? [`/form8606/${origIdx}/nondeductibleContributionsCents`] : ['/form8606'];

    findings.push({
      code: 'ERR_FORM_8606_EXCESS_IRA_CONTRIBUTION',
      severity: 'ERROR',
      message: `Owner ${computed.owner} Form 8606 nondeductible IRA contribution ($${computed.nondeductibleContributionsDollars.toLocaleString('en-US')}) exceeds the TY ${input.taxYear} annual limit ($${computed.annualIraContributionLimitDollars.toLocaleString('en-US')}) by $${computed.excessNondeductibleContributionDollars.toLocaleString('en-US')}; excess contributions may trigger IRC § 4973 / Form 5329 excise tax.`,
      pointers,
      authorityRef: ruleset.form8606.iraAnnualContributionLimitUnder50Dollars.authority,
    });
  }

  return findings;
}

/**
 * Evaluates per-owner Form 8606 vs. Form 1099-R IRA reconciliation diagnostics:
 * - `INFO_FORM_8606_1099R_RECONCILED`: Form 8606 Parts I–II superseded >= $1 of custodian
 *   1099-R Box 2a on Form 1040 Line 4b (preventing double-counting).
 * - `WARN_FORM_8606_1099R_MISMATCH`: Form 8606 Lines 7+8 exceed matching non-rollover
 *   Traditional/SEP/SIMPLE IRA 1099-R Box 1 (including missing 1099-R), OR uncovered
 *   Traditional IRA 1099-R Box 1 exceeds Form 8606 Lines 7+8 when the owner has Form 8606
 *   basis or distribution activity under IRC § 408(d)(2).
 */
export function checkForm86061099RReconciliation(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  context?: Tier3Form8938And8606LintContext
): LintFinding[] {
  const f8606 = context?.form8606 ?? fallbackEvaluateForm8606(input, ruleset);
  const rawFilings = input.form8606 ?? [];
  const findings: LintFinding[] = [];

  for (const computed of f8606.filings) {
    const ownerTradSlips: Array<{
      readonly idx: number;
      readonly slip: TaxIRReturnInput['income']['retirement1099R'][number];
    }> = [];

    input.income.retirement1099R.forEach((slip, idx) => {
      if (
        slip.owner === computed.owner &&
        slip.iraSepSimpleInd &&
        !isForm1099RIraExemptFromForm8606(slip)
      ) {
        ownerTradSlips.push({ idx, slip });
      }
    });

    const tradGross =
      ownerTradSlips.length > 0
        ? roundCentsToDollars(
            addCents(...ownerTradSlips.map((entry) => entry.slip.box1GrossDistributionCents))
          )
        : ZERO_DOLLARS;
    const tradTaxable =
      ownerTradSlips.length > 0
        ? roundCentsToDollars(
            addCents(...ownerTradSlips.map((entry) => entry.slip.box2aTaxableAmountCents))
          )
        : ZERO_DOLLARS;

    const f8606DistAndConv = computed.totalDistributionsAndConversionsDollars;
    const uncoveredGross = maxDollars(ZERO_DOLLARS, subDollars(tradGross, f8606DistAndConv));
    const uncoveredTaxable = minDollars(tradTaxable, uncoveredGross);

    const origIdx = rawFilings.findIndex((item) => item.owner === computed.owner);
    const f8606Pointer = origIdx >= 0 ? `/form8606/${origIdx}` : '/form8606';

    if (f8606DistAndConv > 0 && tradTaxable > uncoveredTaxable) {
      const supersededBox2aDollars = subDollars(tradTaxable, uncoveredTaxable);
      const box2aPointers = ownerTradSlips
        .filter((entry) => entry.slip.box2aTaxableAmountCents > 0)
        .map((entry) => `/income/retirement1099R/${entry.idx}/box2aTaxableAmountCents`);

      findings.push({
        code: 'INFO_FORM_8606_1099R_RECONCILED',
        severity: 'INFO',
        message: `Owner ${computed.owner} Form 8606 Parts I–II ($${computed.taxableIraDistributionsAdditionDollars.toLocaleString('en-US')} taxable on Lines 15c/18) superseded $${supersededBox2aDollars.toLocaleString('en-US')} of Form 1099-R Box 2a on Form 1040 Line 4b to prevent double-counting under IRC § 408(d)(2).`,
        pointers: [...box2aPointers, f8606Pointer],
        authorityRef: form1040Authority(
          input.taxYear,
          'IRC § 408(d)(2); Form 1040 Instructions Lines 4a–4b Exception 2; Form 8606',
          'Form 1040 Lines 4a / 4b'
        ),
      });
    }

    const form8606Exceeds1099R = f8606DistAndConv > tradGross;
    const uncoveredTrad1099RWithBasisOrActivity =
      tradGross > f8606DistAndConv &&
      (computed.totalBasisAvailableDollars > 0 || f8606DistAndConv > 0);

    if (form8606Exceeds1099R || uncoveredTrad1099RWithBasisOrActivity) {
      const box1Pointers =
        ownerTradSlips.length > 0
          ? ownerTradSlips.map(
              (entry) => `/income/retirement1099R/${entry.idx}/box1GrossDistributionCents`
            )
          : ['/income/retirement1099R'];

      const detail = form8606Exceeds1099R
        ? `Form 8606 Lines 7–8 report $${f8606DistAndConv.toLocaleString('en-US')} of distributions/conversions, exceeding matching non-rollover Traditional/SEP/SIMPLE IRA Form 1099-R Box 1 total ($${tradGross.toLocaleString('en-US')}); verify custodian Form 1099-R Box 1 entries.`
        : `Non-rollover Traditional/SEP/SIMPLE IRA Form 1099-R Box 1 total ($${tradGross.toLocaleString('en-US')}) exceeds Form 8606 Lines 7–8 ($${f8606DistAndConv.toLocaleString('en-US')}) while owner has Form 8606 basis or distribution activity; under IRC § 408(d)(2), all Traditional/SEP/SIMPLE IRA non-rollover distributions must be reconciled on Form 8606.`;

      findings.push({
        code: 'WARN_FORM_8606_1099R_MISMATCH',
        severity: 'WARNING',
        message: `Owner ${computed.owner} Form 8606 and Form 1099-R gross IRA reconciliation mismatch: ${detail}`,
        pointers: [...box1Pointers, f8606Pointer],
        authorityRef: ruleset.form8606.line10RatioDecimalPlaces.authority,
      });
    }
  }

  return findings;
}

/**
 * Evaluates all Wave 4 Tier 3 Form 8938 & Form 8606 lint rules deterministically,
 * using optional precomputed calculation outputs or pure exact-integer fallbacks.
 */
export function evaluateTier3Form8938And8606Lint(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  context?: Tier3Form8938And8606LintContext
): LintFinding[] {
  const findings: LintFinding[] = [];

  const thresholdMet = checkForm8938ThresholdMet(input, ruleset, context);
  if (thresholdMet !== null) {
    findings.push(thresholdMet);
  }

  const fbar = checkForm8938FbarRequired(input, ruleset, context);
  if (fbar !== null) {
    findings.push(fbar);
  }

  findings.push(...checkForm8606ProRataTaxableConversion(input, ruleset, context));
  findings.push(...checkForm8606ExcessIraContribution(input, ruleset, context));
  findings.push(...checkForm86061099RReconciliation(input, ruleset, context));

  return findings;
}
