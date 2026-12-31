import type {
  AgeBand,
  ComputedForm8606IndividualTier3,
  ComputedForm8606Tier3,
  OwnerRole,
  TaxIRReturnInput,
  TaxYearRuleset,
} from '@taxir/core';
import {
  ZERO_DOLLARS,
  addDollars,
  getRuleset,
  isAgeBandAtLeast50,
  maxDollars,
  minDollars,
  multiplyDollarsByRationalToDollars,
  roundCentsToDollars,
  roundRationalHalfUp,
  subDollars,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';

/** Integer scale factor for IRS Form 8606 Line 10 5-decimal nontaxable ratio (`1.00000 -> 100_000`). */
export const FORM8606_RATIO_SCALE = 100_000n;

/** Input parameters for `computeForm8606Tier3`. */
export interface Form8606Tier3Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly record?: AuditTraceRecorder;
}

function isAge50OrOlderFromBand(ageBand: AgeBand | undefined): boolean {
  return isAgeBandAtLeast50(ageBand) === true;
}

function ownerSortOrder(owner: OwnerRole): number {
  return owner === 'TAXPAYER' ? 0 : 1;
}

/**
 * Computes Tier 3 Form 8606 Parts I–II (Nondeductible IRAs & Backdoor Roth pro-rata):
 * - Evaluates per-spouse filings independently (`TAXPAYER` sorted before `SPOUSE`)
 * - Computes exact 5-decimal Line 10 nontaxable ratio using pure `BigInt` rational rounding
 *   scaled as an integer in `[0, 100_000]` (zero floating-point operations)
 * - Enforces statutory basis recovery cap (`Line 13 <= Line 5`) so rounding cannot over-recover basis
 * - Checks annual IRA contribution limits (`$7,500` / `$8,600` TY 2026; `$7,000` / `$8,000` TY 2025).
 */
export function computeForm8606Tier3(params: Form8606Tier3Params): ComputedForm8606Tier3 {
  const { input } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const f8606Rules = ruleset.form8606;

  const rawFilings = input.form8606;
  if (rawFilings === undefined || rawFilings.length === 0) {
    return Object.freeze({
      isAttached: false,
      filings: Object.freeze([]),
      totalTaxableIraAdditionDollars: ZERO_DOLLARS,
      totalEndingBasisCarryforwardDollars: ZERO_DOLLARS,
    });
  }

  const sortedFilings = [...rawFilings].sort(
    (a, b) => ownerSortOrder(a.owner) - ownerSortOrder(b.owner)
  );

  const computedFilings: ComputedForm8606IndividualTier3[] = [];
  const ratioAuth = f8606Rules.line10RatioDecimalPlaces.authority;
  const limitAuth = f8606Rules.iraAnnualContributionLimitUnder50Dollars.authority;

  for (const filing of sortedFilings) {
    const ownerAgeBand =
      filing.owner === 'SPOUSE' ? input.header.spouseAgeBand : input.header.taxpayerAgeBand;
    const isAge50Plus = filing.age50OrOlderInd ?? isAge50OrOlderFromBand(ownerAgeBand);

    const annualIraContributionLimitDollars = isAge50Plus
      ? addDollars(
          f8606Rules.iraAnnualContributionLimitUnder50Dollars.value,
          f8606Rules.iraCatchUpAge50Dollars.value
        )
      : f8606Rules.iraAnnualContributionLimitUnder50Dollars.value;

    // Line 1: Nondeductible contributions for the tax year
    const nondeductibleContributionsDollars = roundCentsToDollars(
      filing.nondeductibleContributionsCents
    );
    const excessNondeductibleContributionDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(nondeductibleContributionsDollars, annualIraContributionLimitDollars)
    );

    // Line 2 & Line 3: Prior-year basis + total basis available
    const priorYearTotalBasisDollars = roundCentsToDollars(filing.priorYearTotalBasisCents);
    const totalBasisAvailableDollars = addDollars(
      nondeductibleContributionsDollars,
      priorYearTotalBasisDollars
    );

    // Line 4 & Line 5: Contributions made Jan 1 to filing deadline excluded from pro-rata numerator
    const line4PostYearEndContributions = minDollars(
      roundCentsToDollars(filing.contributionsMadeBetweenJan1AndFilingDeadlineCents),
      nondeductibleContributionsDollars
    );
    const line5BasisForProRata = subDollars(
      totalBasisAvailableDollars,
      line4PostYearEndContributions
    );

    // Line 6, Line 7, Line 8, Line 9: Year-end balances + distributions + Roth conversions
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
    const line9Denominator = addDollars(
      yearEndTradSepSimpleValueDollars,
      totalDistributionsAndConversionsDollars
    );

    let line10NontaxableRatioScaled100k = 0;
    let nontaxablePortionOfDistributionsAndConversionsDollars = ZERO_DOLLARS;
    let taxableRothConversionDollars = ZERO_DOLLARS;
    let taxableIraDistributionsAdditionDollars = ZERO_DOLLARS;
    let endingBasisCarryforwardDollars = totalBasisAvailableDollars;

    if (totalDistributionsAndConversionsDollars > 0) {
      const rawRatio = roundRationalHalfUp(
        BigInt(line5BasisForProRata) * FORM8606_RATIO_SCALE,
        BigInt(line9Denominator)
      );
      const clampedRatio =
        rawRatio > FORM8606_RATIO_SCALE
          ? FORM8606_RATIO_SCALE
          : rawRatio < 0n
            ? 0n
            : rawRatio;
      line10NontaxableRatioScaled100k = Number(clampedRatio);

      // Line 11 (Roth conversion nontaxable) & Line 12 (non-conversion distribution nontaxable)
      const rawNontaxableConversion = minDollars(
        rothConversionsDollars,
        multiplyDollarsByRationalToDollars(
          rothConversionsDollars,
          clampedRatio,
          FORM8606_RATIO_SCALE
        )
      );
      const rawNontaxableNonConversion = minDollars(
        nonConversionDistributionsDollars,
        multiplyDollarsByRationalToDollars(
          nonConversionDistributionsDollars,
          clampedRatio,
          FORM8606_RATIO_SCALE
        )
      );

      // Statutory cap: Line 13 total nontaxable basis recovered cannot exceed Line 5
      const nontaxableConversion = minDollars(rawNontaxableConversion, line5BasisForProRata);
      const remainingLine5 = subDollars(line5BasisForProRata, nontaxableConversion);
      const nontaxableNonConversion = minDollars(rawNontaxableNonConversion, remainingLine5);

      nontaxablePortionOfDistributionsAndConversionsDollars = addDollars(
        nontaxableConversion,
        nontaxableNonConversion
      );
      taxableRothConversionDollars = subDollars(rothConversionsDollars, nontaxableConversion);
      const taxableNonConversion = subDollars(
        nonConversionDistributionsDollars,
        nontaxableNonConversion
      );
      taxableIraDistributionsAdditionDollars = addDollars(
        taxableNonConversion,
        taxableRothConversionDollars
      );
      endingBasisCarryforwardDollars = subDollars(
        totalBasisAvailableDollars,
        nontaxablePortionOfDistributionsAndConversionsDollars
      );
    }

    computedFilings.push(
      Object.freeze({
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
      })
    );
  }

  const isAttached = computedFilings.some(
    (f) => f.nondeductibleContributionsDollars > 0 || f.totalDistributionsAndConversionsDollars > 0
  );
  const totalTaxableIraAdditionDollars = addDollars(
    ...computedFilings.map((f) => f.taxableIraDistributionsAdditionDollars)
  );
  const totalEndingBasisCarryforwardDollars = addDollars(
    ...computedFilings.map((f) => f.endingBasisCarryforwardDollars)
  );

  if (params.record !== undefined && isAttached) {
    for (const f of computedFilings) {
      const prefix = `f8606.${f.owner.toLowerCase()}`;
      params.record(
        createDollarLineTrace({
          lineId: `${prefix}.line3.totalBasis`,
          outputDollars: f.totalBasisAvailableDollars,
          inputs: [
            `form8606[${f.owner}].nondeductibleContributionsCents`,
            `form8606[${f.owner}].priorYearTotalBasisCents`,
          ],
          formulaId: 'f8606_line3_total_basis',
          authorityRef: withAuthorityLine(limitAuth, 'Form 8606 Line 3'),
        })
      );
      params.record(
        createDollarLineTrace({
          lineId: `${prefix}.line13.nontaxable`,
          outputDollars: f.nontaxablePortionOfDistributionsAndConversionsDollars,
          inputs: [
            `${prefix}.line3.totalBasis`,
            `form8606[${f.owner}].yearEndTradSepSimpleIraValueCents`,
            `form8606[${f.owner}].totalNonConversionDistributionsCents`,
            `form8606[${f.owner}].totalRothConversionsCents`,
          ],
          formulaId: `f8606_pro_rata_ratio_${f.line10NontaxableRatioScaled100k}`,
          authorityRef: withAuthorityLine(ratioAuth, 'Form 8606 Lines 10–13'),
        })
      );
      params.record(
        createDollarLineTrace({
          lineId: `${prefix}.line14.endingBasis`,
          outputDollars: f.endingBasisCarryforwardDollars,
          inputs: [`${prefix}.line3.totalBasis`, `${prefix}.line13.nontaxable`],
          formulaId: 'f8606_line14_ending_basis',
          authorityRef: withAuthorityLine(ratioAuth, 'Form 8606 Line 14'),
        })
      );
      params.record(
        createDollarLineTrace({
          lineId: `${prefix}.line18.taxableRothConversion`,
          outputDollars: f.taxableRothConversionDollars,
          inputs: [
            `form8606[${f.owner}].totalRothConversionsCents`,
            `${prefix}.line13.nontaxable`,
          ],
          formulaId: 'f8606_line18_taxable_roth_conversion',
          authorityRef: withAuthorityLine(ratioAuth, 'Form 8606 Part II Line 18'),
        })
      );
    }
  }

  return Object.freeze({
    isAttached,
    filings: Object.freeze(computedFilings),
    totalTaxableIraAdditionDollars,
    totalEndingBasisCarryforwardDollars,
  });
}
