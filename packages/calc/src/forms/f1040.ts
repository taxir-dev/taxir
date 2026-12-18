import type {
  CalcOptions,
  Cents,
  ComputedFederalReturn,
  ComputedForm1040Tier0,
  ComputedScheduleBTier0,
  ComputedSchedule3Tier0,
  ExcessSsDiagnostic,
  FilingStatus,
  FormId,
  Header,
  OwnerRole,
  RoundingMode,
  StateHandoffSummary,
  StateTaxSummary,
  TaxComputationMethod,
  TaxIRReturnInput,
  TaxIRReturnInputRaw,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  TaxIRReturnInputSchema,
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  canonicalizeRefArrays,
  cents,
  centsFromBigInt,
  compareUtf16CodeUnits,
  computeAllDraftHashes,
  dollarsToCents,
  getRuleset,
  maxDollars,
  minCents,
  minDollars,
  roundCentsToDollars,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import {
  createDollarLineTrace,
  createRoundedLineTrace,
  withAuthorityLine,
} from '../engine/audit-trace.js';
import { type DagPassNode, runDagPasses } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';
import { computeRegularTax } from '../engine/tax-table.js';
import { computeQdcgtw } from './qdcgtw.js';
import { computeSchedule3Tier0 } from './schedule3.js';

/** Version stamp emitted in `ComputedFederalReturn.calcVersion` and `draft_hash`. */
export const CALC_VERSION = '2026.0.0-alpha.1' as const;

const FBAR_THRESHOLD_CENTS: Cents = cents(1_000_000);

interface CalcContext {
  readonly input: TaxIRReturnInput;
  readonly ruleset: TaxYearRuleset;
  readonly roundingMode: RoundingMode;
}

interface CalcWorkingState {
  // Pass 1: Income & Schedule B
  line1aWages: WholeDollars;
  line1zTotalWages: WholeDollars;
  line2aTaxExemptInterest: WholeDollars;
  line2bTaxableInterest: WholeDollars;
  line3aQualifiedDividends: WholeDollars;
  line3bOrdinaryDividends: WholeDollars;
  line7aCapitalGainDistributions: WholeDollars;
  line9TotalIncome: WholeDollars;
  line10AdjustmentsToIncome: WholeDollars;
  line11AdjustedGrossIncome: WholeDollars;
  scheduleB?: ComputedScheduleBTier0;

  // Pass 3: Standard Deduction & Draft Line 12f
  line12eStandardDeduction: WholeDollars;
  line12fNonItemizerCharitableDeduction: WholeDollars;
  line14TotalDeductions: WholeDollars;
  line15TaxableIncome: WholeDollars;

  // Pass 4: Tax
  line16Tax: WholeDollars;
  line24TotalTax: WholeDollars;
  taxComputationMethod: TaxComputationMethod;

  // Pass 7: Payments, Schedule 3 & Refund / Owed
  line25aWithheldW2: WholeDollars;
  line25bWithheld1099: WholeDollars;
  line25cWithheldOther: WholeDollars;
  line25dTotalWithheld: WholeDollars;
  line26EstimatedTaxPayments: WholeDollars;
  line31Schedule3Line15Payments: WholeDollars;
  line32TotalOtherPayments: WholeDollars;
  line33TotalPayments: WholeDollars;
  line34Overpaid: WholeDollars;
  line35aRefunded: WholeDollars;
  line37AmountYouOwe: WholeDollars;
  schedule3?: ComputedSchedule3Tier0;
  excessSsDiagnostics: Readonly<Partial<Record<OwnerRole, ExcessSsDiagnostic>>>;
}

/**
 * Pure structural mirror of `@taxir/pdf`'s `Form1040Tier0PdfInput` so `@taxir/calc`
 * carries zero build or runtime dependency on `@taxir/pdf`.
 */
export interface Form1040Tier0PdfMappedInput {
  readonly filingStatus: FilingStatus;
  readonly scheduleDNotRequired?: boolean;
  readonly taxpayerCanBeClaimedAsDependent?: boolean;
  readonly spouseCanBeClaimedAsDependent?: boolean;
  readonly spouseItemizesSeparately?: boolean;
  readonly dualStatusAlien?: boolean;
  readonly taxpayerAge65OrOlder?: boolean;
  readonly taxpayerIsBlind?: boolean;
  readonly spouseAge65OrOlder?: boolean;
  readonly spouseIsBlind?: boolean;
  readonly line1aWages: number;
  readonly line1zTotalWages: number;
  readonly line2aTaxExemptInterest: number;
  readonly line2bTaxableInterest: number;
  readonly line3aQualifiedDividends: number;
  readonly line3bOrdinaryDividends: number;
  readonly line7aCapitalGainOrLoss: number;
  readonly line8AdditionalIncome: number;
  readonly line9TotalIncome: number;
  readonly line10AdjustmentsToIncome: number;
  readonly line11aAdjustedGrossIncome: number;
  readonly line11bAdjustedGrossIncome: number;
  readonly line12eDeductions: number;
  readonly line13aQbiDeduction: number;
  readonly line13bAdditionalDeductions: number;
  readonly line14TotalDeductions: number;
  readonly line15TaxableIncome: number;
  readonly line16Tax: number;
  readonly line17Schedule2Line3Tax: number;
  readonly line18TaxPlusSchedule2: number;
  readonly line19ChildTaxCredit: number;
  readonly line20Schedule3Line8Credits: number;
  readonly line21TotalCredits: number;
  readonly line22TaxAfterCredits: number;
  readonly line23OtherTaxes: number;
  readonly line24TotalTax: number;
  readonly line25aWithheldW2: number;
  readonly line25bWithheld1099: number;
  readonly line25cWithheldOther: number;
  readonly line25dTotalWithheld: number;
  readonly line26EstimatedTaxPayments: number;
  readonly line31Schedule3Line15Payments: number;
  readonly line32TotalOtherPayments: number;
  readonly line33TotalPayments: number;
  readonly line34Overpaid: number;
  readonly line35aRefunded: number;
  readonly line36AppliedToNextYearEstimatedTax: number;
  readonly line37AmountYouOwe: number;
  readonly line38EstimatedTaxPenalty: number;
}

function buildStateHandoff(
  input: TaxIRReturnInput,
  federalAgiDollars: WholeDollars,
  federalTaxableIncomeDollars: WholeDollars
): StateHandoffSummary {
  const accumulators = new Map<
    string,
    { stateWages: bigint; stateWithheld: bigint; localWages: bigint; localWithheld: bigint }
  >();

  for (const w2 of input.income.w2) {
    for (const st of w2.stateTaxes) {
      let acc = accumulators.get(st.stateCode);
      if (acc === undefined) {
        acc = { stateWages: 0n, stateWithheld: 0n, localWages: 0n, localWithheld: 0n };
        accumulators.set(st.stateCode, acc);
      }
      acc.stateWages += BigInt(st.stateWagesCents);
      acc.stateWithheld += BigInt(st.stateTaxWithheldCents);
      acc.localWages += BigInt(st.localWagesCents);
      acc.localWithheld += BigInt(st.localTaxWithheldCents);
    }
  }

  const byState: Record<string, StateTaxSummary> = {};
  const sortedStateCodes = Array.from(accumulators.keys()).sort(compareUtf16CodeUnits);
  for (const code of sortedStateCodes) {
    const acc = accumulators.get(code)!;
    byState[code] = Object.freeze({
      stateWagesCents: centsFromBigInt(acc.stateWages),
      stateTaxWithheldCents: centsFromBigInt(acc.stateWithheld),
      localWagesCents: centsFromBigInt(acc.localWages),
      localTaxWithheldCents: centsFromBigInt(acc.localWithheld),
    });
  }

  return Object.freeze({
    federalAgiDollars,
    federalTaxableIncomeDollars,
    byState: Object.freeze(byState),
  });
}

const TIER0_DAG_PASSES: readonly DagPassNode<CalcContext, CalcWorkingState>[] = [
  {
    id: 'pass1_income',
    dependsOn: [],
    run: ({ input, ruleset, roundingMode }, state, record) => {
      const f1040Auth = ruleset.capabilityManifest.forms.F1040.authority;
      const schBThreshAuth = ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.authority;

      const line1a = aggregateCentsForLine(
        input.income.w2.map((slip) => slip.box1WagesCents),
        roundingMode
      );
      state.line1aWages = line1a.outputDollars;
      state.line1zTotalWages = line1a.outputDollars;

      const line2a = aggregateCentsForLine(
        [
          ...input.income.interest1099.map((slip) => slip.box8TaxExemptInterestCents),
          ...input.income.dividends1099.map((slip) => slip.box12ExemptInterestDividendsCents),
        ],
        roundingMode
      );
      state.line2aTaxExemptInterest = line2a.outputDollars;

      const line2b = aggregateCentsForLine(
        input.income.interest1099.map((slip) =>
          addCents(slip.box1InterestIncomeCents, slip.box3UsSavingsBondsTreasuryCents)
        ),
        roundingMode
      );
      state.line2bTaxableInterest = line2b.outputDollars;

      const line3a = aggregateCentsForLine(
        input.income.dividends1099.map((slip) => slip.box1bQualifiedDividendsCents),
        roundingMode
      );
      state.line3aQualifiedDividends = line3a.outputDollars;

      const line3b = aggregateCentsForLine(
        input.income.dividends1099.map((slip) => slip.box1aOrdinaryDividendsCents),
        roundingMode
      );
      state.line3bOrdinaryDividends = line3b.outputDollars;

      const line7a = aggregateCentsForLine(
        input.income.dividends1099.map((slip) => slip.box2aTotalCapitalGainDistributionsCents),
        roundingMode
      );
      state.line7aCapitalGainDistributions = line7a.outputDollars;

      const partIIIFbarRequired =
        Boolean(input.scheduleB?.fbarFilingRequiredInd) ||
        (input.scheduleB?.maxAggregateForeignAccountValueCents ?? ZERO_CENTS) > FBAR_THRESHOLD_CENTS;
      const partIIIHasForeignAccounts =
        Boolean(input.scheduleB?.hasForeignAccounts) ||
        partIIIFbarRequired ||
        (input.scheduleB?.foreignAccountCountryCds.length ?? 0) > 0 ||
        (input.scheduleB?.maxAggregateForeignAccountValueCents ?? ZERO_CENTS) > 0;
      const partIIIHasForeignTrust = Boolean(input.scheduleB?.hasForeignTrust);

      const schBThresholdDollars =
        ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value;
      const schBAttached =
        state.line2bTaxableInterest > schBThresholdDollars ||
        state.line3bOrdinaryDividends > schBThresholdDollars ||
        partIIIHasForeignAccounts ||
        partIIIFbarRequired ||
        partIIIHasForeignTrust;

      state.scheduleB = Object.freeze({
        isAttached: schBAttached,
        partITotalInterestDollars: state.line2bTaxableInterest,
        partIITotalDividendsDollars: state.line3bOrdinaryDividends,
        partIIIHasForeignAccounts,
        partIIIFbarRequired,
        partIIIHasForeignTrust,
      });

      state.line9TotalIncome = addDollars(
        state.line1zTotalWages,
        state.line2bTaxableInterest,
        state.line3bOrdinaryDividends,
        state.line7aCapitalGainDistributions
      );
      state.line10AdjustmentsToIncome = ZERO_DOLLARS;
      state.line11AdjustedGrossIncome = subDollars(
        state.line9TotalIncome,
        state.line10AdjustmentsToIncome
      );

      record(
        createRoundedLineTrace({
          lineId: 'f1040.line1a',
          rawValueCents: line1a.rawValueCents,
          outputDollars: state.line1aWages,
          inputs: ['income.w2[*].box1WagesCents'],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 1a'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line1z',
          outputDollars: state.line1zTotalWages,
          inputs: ['f1040.line1a'],
          formulaId: 'identity',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 1z'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line2a',
          rawValueCents: line2a.rawValueCents,
          outputDollars: state.line2aTaxExemptInterest,
          inputs: [
            'income.interest1099[*].box8TaxExemptInterestCents',
            'income.dividends1099[*].box12ExemptInterestDividendsCents',
          ],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 2a'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line2b',
          rawValueCents: line2b.rawValueCents,
          outputDollars: state.line2bTaxableInterest,
          inputs: [
            'income.interest1099[*].box1InterestIncomeCents',
            'income.interest1099[*].box3UsSavingsBondsTreasuryCents',
          ],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 2b'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line3a',
          rawValueCents: line3a.rawValueCents,
          outputDollars: state.line3aQualifiedDividends,
          inputs: ['income.dividends1099[*].box1bQualifiedDividendsCents'],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 3a'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line3b',
          rawValueCents: line3b.rawValueCents,
          outputDollars: state.line3bOrdinaryDividends,
          inputs: ['income.dividends1099[*].box1aOrdinaryDividendsCents'],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 3b'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line7a',
          rawValueCents: line7a.rawValueCents,
          outputDollars: state.line7aCapitalGainDistributions,
          inputs: ['income.dividends1099[*].box2aTotalCapitalGainDistributionsCents'],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 7a'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'schB.partI.totalInterest',
          rawValueCents: line2b.rawValueCents,
          outputDollars: state.scheduleB.partITotalInterestDollars,
          inputs: ['f1040.line2b'],
          formulaId: 'schedule_b_part_i_sum',
          authorityRef: withAuthorityLine(schBThreshAuth, 'Schedule B Part I Line 4'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'schB.partII.totalDividends',
          rawValueCents: line3b.rawValueCents,
          outputDollars: state.scheduleB.partIITotalDividendsDollars,
          inputs: ['f1040.line3b'],
          formulaId: 'schedule_b_part_ii_sum',
          authorityRef: withAuthorityLine(schBThreshAuth, 'Schedule B Part II Line 6'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line9',
          outputDollars: state.line9TotalIncome,
          inputs: ['f1040.line1z', 'f1040.line2b', 'f1040.line3b', 'f1040.line7a'],
          formulaId: 'sum_total_income',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 9'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line10',
          outputDollars: state.line10AdjustmentsToIncome,
          inputs: [],
          formulaId: 'tier0_zero_adjustments',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 10'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line11',
          outputDollars: state.line11AdjustedGrossIncome,
          inputs: ['f1040.line9', 'f1040.line10'],
          formulaId: 'sub_agi',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 11'),
        })
      );
    },
  },
  {
    id: 'pass3_deductions',
    dependsOn: ['pass1_income'],
    run: ({ input, ruleset }, state, record) => {
      const { header, deductions } = input;
      const { filingStatus } = header;
      const stdRules = ruleset.standardDeduction;
      const baseEntry = stdRules.baseByStatus[filingStatus];
      const addEntry = stdRules.additionalAgedOrBlindByStatus[filingStatus];
      const f1040Auth = ruleset.capabilityManifest.forms.F1040.authority;

      let line12eAuthority = baseEntry.authority;
      let line12eFormulaId = 'standard_deduction_base';

      if (
        filingStatus === 'MFS' &&
        header.spouseItemizes &&
        stdRules.mfsSpouseItemizesZeroRule.value
      ) {
        state.line12eStandardDeduction = ZERO_DOLLARS;
        line12eAuthority = stdRules.mfsSpouseItemizesZeroRule.authority;
        line12eFormulaId = 'mfs_spouse_itemizes_zero';
      } else {
        const isDependentLimited =
          filingStatus === 'MFJ'
            ? header.canBeClaimedAsDependent || header.spouseCanBeClaimedAsDependent
            : header.canBeClaimedAsDependent;

        const baseAmount = isDependentLimited
          ? minDollars(
              baseEntry.value,
              maxDollars(
                stdRules.dependentMinimumDollars.value,
                addDollars(
                  state.line1zTotalWages,
                  stdRules.dependentEarnedIncomeAddonDollars.value
                )
              )
            )
          : baseEntry.value;

        const taxpayerConditions =
          (header.taxpayerAgeBand === '65_or_older' ? 1 : 0) + (header.isBlind ? 1 : 0);
        const spouseConditions =
          filingStatus === 'MFJ'
            ? (header.spouseAgeBand === '65_or_older' ? 1 : 0) + (header.spouseIsBlind ? 1 : 0)
            : 0;
        const additionalCount = taxpayerConditions + spouseConditions;
        const additionalDollars = wholeDollarsFromBigInt(
          BigInt(additionalCount) * BigInt(addEntry.value)
        );

        state.line12eStandardDeduction = addDollars(baseAmount, additionalDollars);
        if (isDependentLimited && additionalCount > 0) {
          line12eFormulaId = 'standard_deduction_dependent_plus_aged_or_blind';
          line12eAuthority = stdRules.dependentMinimumDollars.authority;
        } else if (isDependentLimited) {
          line12eFormulaId = 'standard_deduction_dependent';
          line12eAuthority = stdRules.dependentMinimumDollars.authority;
        } else if (additionalCount > 0) {
          line12eFormulaId = 'standard_deduction_base_plus_aged_or_blind';
          line12eAuthority = addEntry.authority;
        }
      }

      const charCapRules = ruleset.nonItemizerCharitableCap;
      const charCapEntry = charCapRules.byFilingStatus[filingStatus];
      const charEligible =
        charCapRules.enabled.value &&
        deductions.method === 'STANDARD' &&
        deductions.qualifyingPublicCharityCashOnlyAttested;

      let line12fRawCents = ZERO_CENTS;
      let line12fFormulaId = 'non_itemizer_charitable_ineligible_or_disabled';
      if (charEligible) {
        const capCents = dollarsToCents(charCapEntry.value);
        line12fRawCents = minCents(
          deductions.nonItemizerCashCharitableContributionsCents,
          capCents
        );
        state.line12fNonItemizerCharitableDeduction = roundCentsToDollars(line12fRawCents);
        line12fFormulaId = 'irc_170p_non_itemizer_cash_cap';
      } else {
        state.line12fNonItemizerCharitableDeduction = ZERO_DOLLARS;
      }

      state.line14TotalDeductions = addDollars(
        state.line12eStandardDeduction,
        state.line12fNonItemizerCharitableDeduction
      );
      state.line15TaxableIncome = maxDollars(
        ZERO_DOLLARS,
        subDollars(state.line11AdjustedGrossIncome, state.line14TotalDeductions)
      );

      record(
        createDollarLineTrace({
          lineId: 'f1040.line12e',
          outputDollars: state.line12eStandardDeduction,
          inputs: ['header.filingStatus', 'header.taxpayerAgeBand', 'f1040.line1z'],
          formulaId: line12eFormulaId,
          authorityRef: line12eAuthority,
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line12f',
          rawValueCents: line12fRawCents,
          outputDollars: state.line12fNonItemizerCharitableDeduction,
          inputs: [
            'deductions.nonItemizerCashCharitableContributionsCents',
            'deductions.qualifyingPublicCharityCashOnlyAttested',
          ],
          formulaId: line12fFormulaId,
          authorityRef: charCapEntry.authority,
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line14',
          outputDollars: state.line14TotalDeductions,
          inputs: ['f1040.line12e', 'f1040.line12f'],
          formulaId: 'sum_total_deductions',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 14'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line15',
          outputDollars: state.line15TaxableIncome,
          inputs: ['f1040.line11', 'f1040.line14'],
          formulaId: 'max_zero_agi_minus_deductions',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 15'),
        })
      );
    },
  },
  {
    id: 'pass4_tax',
    dependsOn: ['pass3_deductions'],
    run: ({ input, ruleset }, state, record) => {
      const { filingStatus } = input.header;
      const f1040Auth = ruleset.capabilityManifest.forms.F1040.authority;
      const hasPreferentialIncome =
        state.line15TaxableIncome > 0 &&
        (state.line3aQualifiedDividends > 0 || state.line7aCapitalGainDistributions > 0);

      if (hasPreferentialIncome) {
        const qdcgtw = computeQdcgtw({
          taxableIncomeDollars: state.line15TaxableIncome,
          qualifiedDividendsDollars: state.line3aQualifiedDividends,
          capitalGainDistributionsDollars: state.line7aCapitalGainDistributions,
          filingStatus,
          ruleset,
        });

        state.taxComputationMethod = 'QDCGTW';
        state.line16Tax = qdcgtw.line25FinalTaxDollars;
        state.line24TotalTax = qdcgtw.line25FinalTaxDollars;

        record(
          createDollarLineTrace({
            lineId: 'qdcgtw.line5',
            outputDollars: qdcgtw.line5OrdinaryIncome,
            inputs: ['f1040.line15', 'f1040.line3a', 'f1040.line7a'],
            formulaId: 'qdcgtw_ordinary_income',
            authorityRef: withAuthorityLine(qdcgtw.authorityRef, 'QDCGTW Line 5'),
          })
        );
        record(
          createDollarLineTrace({
            lineId: 'qdcgtw.line9',
            outputDollars: qdcgtw.line9TaxedAt0Pct,
            inputs: ['f1040.line15', 'qdcgtw.line5'],
            formulaId: 'qdcgtw_zero_pct_slice',
            authorityRef: withAuthorityLine(qdcgtw.authorityRef, 'QDCGTW Line 9'),
          })
        );
        record(
          createDollarLineTrace({
            lineId: 'qdcgtw.line17',
            outputDollars: qdcgtw.line17TaxedAt15Pct,
            inputs: ['f1040.line15', 'qdcgtw.line5', 'qdcgtw.line9'],
            formulaId: 'qdcgtw_fifteen_pct_slice',
            authorityRef: withAuthorityLine(qdcgtw.authorityRef, 'QDCGTW Line 17'),
          })
        );
        record(
          createDollarLineTrace({
            lineId: 'qdcgtw.line20',
            outputDollars: qdcgtw.line20TaxedAt20Pct,
            inputs: ['f1040.line15', 'qdcgtw.line9', 'qdcgtw.line17'],
            formulaId: 'qdcgtw_twenty_pct_slice',
            authorityRef: withAuthorityLine(qdcgtw.authorityRef, 'QDCGTW Line 20'),
          })
        );
        record(
          createRoundedLineTrace({
            lineId: 'qdcgtw.line22',
            rawValueCents: qdcgtw.line22OrdinaryTaxResult.rawValueCents,
            outputDollars: qdcgtw.line22OrdinaryTaxResult.taxDollars,
            inputs: ['qdcgtw.line5'],
            formulaId: `qdcgtw_ordinary_${qdcgtw.line22OrdinaryTaxResult.method.toLowerCase()}`,
            authorityRef: withAuthorityLine(
              qdcgtw.line22OrdinaryTaxResult.authorityRef,
              'QDCGTW Line 22'
            ),
          })
        );
        record(
          createRoundedLineTrace({
            lineId: 'qdcgtw.line24',
            rawValueCents: qdcgtw.line24RegularTaxAllIncomeResult.rawValueCents,
            outputDollars: qdcgtw.line24RegularTaxAllIncomeResult.taxDollars,
            inputs: ['f1040.line15'],
            formulaId: `qdcgtw_all_income_${qdcgtw.line24RegularTaxAllIncomeResult.method.toLowerCase()}`,
            authorityRef: withAuthorityLine(
              qdcgtw.line24RegularTaxAllIncomeResult.authorityRef,
              'QDCGTW Line 24'
            ),
          })
        );
        record(
          createRoundedLineTrace({
            lineId: 'qdcgtw.line25',
            rawValueCents: qdcgtw.finalTaxRawCents,
            outputDollars: qdcgtw.line25FinalTaxDollars,
            inputs: ['qdcgtw.line22', 'qdcgtw.line17', 'qdcgtw.line20', 'qdcgtw.line24'],
            formulaId: 'qdcgtw_min_worksheet_or_regular',
            authorityRef: withAuthorityLine(qdcgtw.authorityRef, 'QDCGTW Line 25'),
          })
        );
        record(
          createRoundedLineTrace({
            lineId: 'f1040.line16',
            rawValueCents: qdcgtw.finalTaxRawCents,
            outputDollars: state.line16Tax,
            inputs: ['qdcgtw.line25'],
            formulaId: 'qdcgtw',
            authorityRef: withAuthorityLine(qdcgtw.authorityRef, 'Form 1040 Line 16'),
          })
        );
      } else {
        const reg = computeRegularTax(state.line15TaxableIncome, filingStatus, ruleset);
        state.taxComputationMethod = reg.method;
        state.line16Tax = reg.taxDollars;
        state.line24TotalTax = reg.taxDollars;

        record(
          createRoundedLineTrace({
            lineId: 'f1040.line16',
            rawValueCents: reg.rawValueCents,
            outputDollars: state.line16Tax,
            inputs: ['f1040.line15'],
            formulaId:
              reg.method === 'TAX_TABLE'
                ? 'irc_3_tax_table_midpoint'
                : 'tax_computation_worksheet',
            authorityRef: withAuthorityLine(reg.authorityRef, 'Form 1040 Line 16'),
          })
        );
      }

      record(
        createDollarLineTrace({
          lineId: 'f1040.line24',
          outputDollars: state.line24TotalTax,
          inputs: ['f1040.line16'],
          formulaId: 'tier0_total_tax_equals_line16',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 24'),
        })
      );
    },
  },
  {
    id: 'pass7_payments',
    dependsOn: ['pass1_income', 'pass4_tax'],
    run: ({ input, ruleset, roundingMode }, state, record) => {
      const f1040Auth = ruleset.capabilityManifest.forms.F1040.authority;
      const sch3Auth = ruleset.capabilityManifest.forms.SCH_3.authority;
      const oasdiAuth = ruleset.payroll.oasdiMaxEmployeeWithholdingCents.authority;

      const line25a = aggregateCentsForLine(
        input.income.w2.map((slip) => slip.box2FedTaxWithheldCents),
        roundingMode
      );
      state.line25aWithheldW2 = line25a.outputDollars;

      const line25b = aggregateCentsForLine(
        [
          ...input.income.interest1099.map((slip) => slip.box4FedTaxWithheldCents),
          ...input.income.dividends1099.map((slip) => slip.box4FedTaxWithheldCents),
        ],
        roundingMode
      );
      state.line25bWithheld1099 = line25b.outputDollars;

      const line25c = aggregateCentsForLine(
        [input.payments.otherFederalWithholdingCents],
        roundingMode
      );
      state.line25cWithheldOther = line25c.outputDollars;

      state.line25dTotalWithheld = addDollars(
        state.line25aWithheldW2,
        state.line25bWithheld1099,
        state.line25cWithheldOther
      );

      const line26 = aggregateCentsForLine(
        [
          input.payments.estimatedTaxPaymentsCents,
          input.payments.appliedPriorYearOverpaymentCents,
        ],
        roundingMode
      );
      state.line26EstimatedTaxPayments = line26.outputDollars;

      const sch3Result = computeSchedule3Tier0({
        w2s: input.income.w2,
        extensionPaymentCents: input.payments.extensionPaymentCents,
        ruleset,
        roundingMode,
      });
      state.schedule3 = sch3Result.schedule3;
      state.excessSsDiagnostics = sch3Result.excessSsDiagnostics;

      state.line31Schedule3Line15Payments = sch3Result.schedule3.line15TotalOtherPaymentsDollars;
      state.line32TotalOtherPayments = state.line31Schedule3Line15Payments;
      state.line33TotalPayments = addDollars(
        state.line25dTotalWithheld,
        state.line26EstimatedTaxPayments,
        state.line32TotalOtherPayments
      );

      if (state.line33TotalPayments > state.line24TotalTax) {
        state.line34Overpaid = subDollars(state.line33TotalPayments, state.line24TotalTax);
        state.line35aRefunded = state.line34Overpaid;
        state.line37AmountYouOwe = ZERO_DOLLARS;
      } else {
        state.line34Overpaid = ZERO_DOLLARS;
        state.line35aRefunded = ZERO_DOLLARS;
        state.line37AmountYouOwe = subDollars(state.line24TotalTax, state.line33TotalPayments);
      }

      record(
        createRoundedLineTrace({
          lineId: 'f1040.line25a',
          rawValueCents: line25a.rawValueCents,
          outputDollars: state.line25aWithheldW2,
          inputs: ['income.w2[*].box2FedTaxWithheldCents'],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 25a'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line25b',
          rawValueCents: line25b.rawValueCents,
          outputDollars: state.line25bWithheld1099,
          inputs: [
            'income.interest1099[*].box4FedTaxWithheldCents',
            'income.dividends1099[*].box4FedTaxWithheldCents',
          ],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 25b'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line25c',
          rawValueCents: line25c.rawValueCents,
          outputDollars: state.line25cWithheldOther,
          inputs: ['payments.otherFederalWithholdingCents'],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 25c'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line25d',
          outputDollars: state.line25dTotalWithheld,
          inputs: ['f1040.line25a', 'f1040.line25b', 'f1040.line25c'],
          formulaId: 'sum_total_withheld',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 25d'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line26',
          rawValueCents: line26.rawValueCents,
          outputDollars: state.line26EstimatedTaxPayments,
          inputs: [
            'payments.estimatedTaxPaymentsCents',
            'payments.appliedPriorYearOverpaymentCents',
          ],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 26'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'sch3.line10',
          rawValueCents: sch3Result.line10RawValueCents,
          outputDollars: sch3Result.schedule3.line10ExtensionPaymentDollars,
          inputs: ['payments.extensionPaymentCents'],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(sch3Auth, 'Schedule 3 Line 10'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'sch3.line11',
          rawValueCents: sch3Result.line11RawValueCents,
          outputDollars: sch3Result.schedule3.line11ExcessSocialSecurityWithheldDollars,
          inputs: ['income.w2[*].employer_ref', 'income.w2[*].box4SsTaxWithheldCents'],
          formulaId: 'excess_ss_multi_employer_by_owner',
          authorityRef: withAuthorityLine(oasdiAuth, 'Schedule 3 Line 11'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'sch3.line15',
          outputDollars: sch3Result.schedule3.line15TotalOtherPaymentsDollars,
          inputs: ['sch3.line10', 'sch3.line11'],
          formulaId: 'sum_schedule_3_part_ii',
          authorityRef: withAuthorityLine(sch3Auth, 'Schedule 3 Line 15'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line31',
          outputDollars: state.line31Schedule3Line15Payments,
          inputs: ['sch3.line15'],
          formulaId: 'carry_schedule3_line15',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 31'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line32',
          outputDollars: state.line32TotalOtherPayments,
          inputs: ['f1040.line31'],
          formulaId: 'sum_other_payments',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 32'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line33',
          outputDollars: state.line33TotalPayments,
          inputs: ['f1040.line25d', 'f1040.line26', 'f1040.line32'],
          formulaId: 'sum_total_payments',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 33'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line34',
          outputDollars: state.line34Overpaid,
          inputs: ['f1040.line33', 'f1040.line24'],
          formulaId: 'max_zero_payments_minus_tax',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 34'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line35a',
          outputDollars: state.line35aRefunded,
          inputs: ['f1040.line34'],
          formulaId: 'refund_all_overpaid',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 35a'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line37',
          outputDollars: state.line37AmountYouOwe,
          inputs: ['f1040.line24', 'f1040.line33'],
          formulaId: 'max_zero_tax_minus_payments',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 37'),
        })
      );
    },
  },
];

/**
 * Compiles a raw or parsed zero-PII `TaxIRReturnInput` through the deterministic
 * Tier 0 calculation DAG (`Pass 0 -> Pass 1 -> Pass 3 -> Pass 4 -> Pass 7`),
 * producing an immutable `ComputedFederalReturn` with `AuditTrace` and three-tier `hashes`.
 */
export function calculateReturn(
  rawInput: TaxIRReturnInputRaw | TaxIRReturnInput,
  options?: CalcOptions
): ComputedFederalReturn {
  // Pass 0: Validate via @taxir/core schema and canonicalize *_ref arrays
  const parsed = TaxIRReturnInputSchema.parse(rawInput);
  const input = canonicalizeRefArrays(parsed);
  const ruleset = getRuleset(input.taxYear);
  const roundingMode = options?.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const calcVersion = options?.calcVersion ?? CALC_VERSION;

  const initialState: CalcWorkingState = {
    line1aWages: ZERO_DOLLARS,
    line1zTotalWages: ZERO_DOLLARS,
    line2aTaxExemptInterest: ZERO_DOLLARS,
    line2bTaxableInterest: ZERO_DOLLARS,
    line3aQualifiedDividends: ZERO_DOLLARS,
    line3bOrdinaryDividends: ZERO_DOLLARS,
    line7aCapitalGainDistributions: ZERO_DOLLARS,
    line9TotalIncome: ZERO_DOLLARS,
    line10AdjustmentsToIncome: ZERO_DOLLARS,
    line11AdjustedGrossIncome: ZERO_DOLLARS,
    line12eStandardDeduction: ZERO_DOLLARS,
    line12fNonItemizerCharitableDeduction: ZERO_DOLLARS,
    line14TotalDeductions: ZERO_DOLLARS,
    line15TaxableIncome: ZERO_DOLLARS,
    line16Tax: ZERO_DOLLARS,
    line24TotalTax: ZERO_DOLLARS,
    taxComputationMethod: 'TAX_TABLE',
    line25aWithheldW2: ZERO_DOLLARS,
    line25bWithheld1099: ZERO_DOLLARS,
    line25cWithheldOther: ZERO_DOLLARS,
    line25dTotalWithheld: ZERO_DOLLARS,
    line26EstimatedTaxPayments: ZERO_DOLLARS,
    line31Schedule3Line15Payments: ZERO_DOLLARS,
    line32TotalOtherPayments: ZERO_DOLLARS,
    line33TotalPayments: ZERO_DOLLARS,
    line34Overpaid: ZERO_DOLLARS,
    line35aRefunded: ZERO_DOLLARS,
    line37AmountYouOwe: ZERO_DOLLARS,
    excessSsDiagnostics: Object.freeze({}),
  };

  const dagResult = runDagPasses(
    TIER0_DAG_PASSES,
    { input, ruleset, roundingMode },
    initialState
  );

  const s = dagResult.state;
  const f1040: ComputedForm1040Tier0 = Object.freeze({
    line1aWages: s.line1aWages,
    line1zTotalWages: s.line1zTotalWages,
    line2aTaxExemptInterest: s.line2aTaxExemptInterest,
    line2bTaxableInterest: s.line2bTaxableInterest,
    line3aQualifiedDividends: s.line3aQualifiedDividends,
    line3bOrdinaryDividends: s.line3bOrdinaryDividends,
    line7aCapitalGainDistributions: s.line7aCapitalGainDistributions,
    line9TotalIncome: s.line9TotalIncome,
    line10AdjustmentsToIncome: s.line10AdjustmentsToIncome,
    line11AdjustedGrossIncome: s.line11AdjustedGrossIncome,
    line12eStandardDeduction: s.line12eStandardDeduction,
    line12fNonItemizerCharitableDeduction: s.line12fNonItemizerCharitableDeduction,
    line14TotalDeductions: s.line14TotalDeductions,
    line15TaxableIncome: s.line15TaxableIncome,
    line16Tax: s.line16Tax,
    line24TotalTax: s.line24TotalTax,
    line25aWithheldW2: s.line25aWithheldW2,
    line25bWithheld1099: s.line25bWithheld1099,
    line25cWithheldOther: s.line25cWithheldOther,
    line25dTotalWithheld: s.line25dTotalWithheld,
    line26EstimatedTaxPayments: s.line26EstimatedTaxPayments,
    line31Schedule3Line15Payments: s.line31Schedule3Line15Payments,
    line32TotalOtherPayments: s.line32TotalOtherPayments,
    line33TotalPayments: s.line33TotalPayments,
    line34Overpaid: s.line34Overpaid,
    line35aRefunded: s.line35aRefunded,
    line37AmountYouOwe: s.line37AmountYouOwe,
    taxComputationMethod: s.taxComputationMethod,
  });

  const scheduleB = s.scheduleB!;
  const schedule3 = s.schedule3!;
  const forms = Object.freeze({
    f1040,
    scheduleB,
    schedule3,
  });

  const attachedFormsList: FormId[] = ['F1040'];
  if (scheduleB.isAttached) {
    attachedFormsList.push('SCH_B');
  }
  if (schedule3.isAttached) {
    attachedFormsList.push('SCH_3');
  }

  const stateHandoff = buildStateHandoff(
    input,
    f1040.line11AdjustedGrossIncome,
    f1040.line15TaxableIncome
  );

  const hashes = computeAllDraftHashes({
    input: input as Record<string, unknown>,
    forms,
    schemaVersion: input.schemaVersion,
    calcVersion,
  });

  return Object.freeze({
    schemaVersion: input.schemaVersion,
    calcVersion,
    taxYear: input.taxYear,
    filingStatus: input.header.filingStatus,
    roundingMode,
    forms,
    attachedForms: Object.freeze(attachedFormsList),
    excessSsDiagnostics: s.excessSsDiagnostics,
    stateHandoff,
    auditTrace: dagResult.auditTrace,
    hashes: Object.freeze(hashes),
  });
}

/**
 * Pure data mapper converting a `ComputedFederalReturn` (and optional `Header` for
 * age/blind/dependent/MFS checkboxes) into a plain object structurally matching
 * `@taxir/pdf`'s `Form1040Tier0PdfInput` without coupling `@taxir/calc` to `@taxir/pdf`.
 */
export function toForm1040Tier0PdfInput(
  computed: ComputedFederalReturn,
  header?: Header
): Form1040Tier0PdfMappedInput {
  const { f1040 } = computed.forms;

  return Object.freeze({
    filingStatus: computed.filingStatus,
    scheduleDNotRequired: f1040.line7aCapitalGainDistributions > 0,
    ...(header !== undefined
      ? {
          taxpayerCanBeClaimedAsDependent: header.canBeClaimedAsDependent,
          spouseCanBeClaimedAsDependent: header.spouseCanBeClaimedAsDependent,
          spouseItemizesSeparately: header.spouseItemizes,
          dualStatusAlien: header.residencyStatus === 'DUAL_STATUS',
          taxpayerAge65OrOlder: header.taxpayerAgeBand === '65_or_older',
          taxpayerIsBlind: header.isBlind,
          spouseAge65OrOlder: header.spouseAgeBand === '65_or_older',
          spouseIsBlind: header.spouseIsBlind,
        }
      : {}),
    line1aWages: f1040.line1aWages,
    line1zTotalWages: f1040.line1zTotalWages,
    line2aTaxExemptInterest: f1040.line2aTaxExemptInterest,
    line2bTaxableInterest: f1040.line2bTaxableInterest,
    line3aQualifiedDividends: f1040.line3aQualifiedDividends,
    line3bOrdinaryDividends: f1040.line3bOrdinaryDividends,
    line7aCapitalGainOrLoss: f1040.line7aCapitalGainDistributions,
    line8AdditionalIncome: 0,
    line9TotalIncome: f1040.line9TotalIncome,
    line10AdjustmentsToIncome: f1040.line10AdjustmentsToIncome,
    line11aAdjustedGrossIncome: f1040.line11AdjustedGrossIncome,
    line11bAdjustedGrossIncome: f1040.line11AdjustedGrossIncome,
    line12eDeductions: f1040.line12eStandardDeduction,
    line13aQbiDeduction: 0,
    line13bAdditionalDeductions: f1040.line12fNonItemizerCharitableDeduction,
    line14TotalDeductions: f1040.line14TotalDeductions,
    line15TaxableIncome: f1040.line15TaxableIncome,
    line16Tax: f1040.line16Tax,
    line17Schedule2Line3Tax: 0,
    line18TaxPlusSchedule2: f1040.line16Tax,
    line19ChildTaxCredit: 0,
    line20Schedule3Line8Credits: 0,
    line21TotalCredits: 0,
    line22TaxAfterCredits: f1040.line16Tax,
    line23OtherTaxes: 0,
    line24TotalTax: f1040.line24TotalTax,
    line25aWithheldW2: f1040.line25aWithheldW2,
    line25bWithheld1099: f1040.line25bWithheld1099,
    line25cWithheldOther: f1040.line25cWithheldOther,
    line25dTotalWithheld: f1040.line25dTotalWithheld,
    line26EstimatedTaxPayments: f1040.line26EstimatedTaxPayments,
    line31Schedule3Line15Payments: f1040.line31Schedule3Line15Payments,
    line32TotalOtherPayments: f1040.line32TotalOtherPayments,
    line33TotalPayments: f1040.line33TotalPayments,
    line34Overpaid: f1040.line34Overpaid,
    line35aRefunded: f1040.line35aRefunded,
    line36AppliedToNextYearEstimatedTax: 0,
    line37AmountYouOwe: f1040.line37AmountYouOwe,
    line38EstimatedTaxPenalty: 0,
  });
}
