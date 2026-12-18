import type {
  Cents,
  ComputedForm8959Tier2,
  ComputedScheduleSETier1,
  RoundingMode,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addDollars,
  dollarsToCents,
  getRuleset,
  maxCents,
  maxDollars,
  multiplyCentsByRateBps,
  multiplyDollarsByRateBpsToDollars,
  roundCentsToDollars,
  subCents,
  subDollars,
} from '@taxir/core';
import {
  createDollarLineTrace,
  createRoundedLineTrace,
  withAuthorityLine,
} from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';
import { computeScheduleCTier1 } from './sch-c.js';
import { computeScheduleSETier1 } from './sch-se.js';

/** Input parameters for `computeForm8959Tier2`. */
export interface Form8959Tier2Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly scheduleSE?: ComputedScheduleSETier1;
  readonly record?: AuditTraceRecorder;
}

/**
 * Computes Tier 2 Form 8959 Additional Medicare Tax (`0.9%` = `90` bps) and Part V
 * excess Medicare withholding credit:
 * - Filing-status thresholds (`IRC § 3101(b)(2)`): Single/HOH/**QSS** `$200,000`,
 *   MFJ `$250,000`, MFS `$125,000` (note QSS `$200k` asymmetry vs. Form 8960 `$250k`)
 * - Part I: `0.9%` on W-2 Box 5 Medicare wages & tips above filing-status threshold
 * - Part II: `0.9%` on Schedule SE net self-employment earnings above
 *   `max(0, threshold - w2MedicareWages)`
 * - Part IV: Total Additional Medicare Tax (`Line 18`) flowing to Schedule 2 Line 11
 * - Part V: Excess Box 6 Medicare tax withholding credit (`Line 24` =
 *   `max(0, totalBox6 - 1.45% * totalBox5)`) flowing to Form 1040 Line 25c.
 */
export function computeForm8959Tier2(params: Form8959Tier2Params): ComputedForm8959Tier2 {
  const { input } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const { filingStatus } = input.header;

  const medRules = ruleset.additionalMedicareTax;
  const rateBps = medRules.rateBps.value;
  const filingThresholdEntry = medRules.thresholdByStatus[filingStatus];
  const filingThresholdDollars = filingThresholdEntry.value;
  const employerThresholdCents = dollarsToCents(medRules.employerWithholdingThresholdDollars.value);
  const medicareBaseRateBps = ruleset.payroll.medicareEmployeeRateBps.value;

  const box5Aggregate = aggregateCentsForLine(
    input.income.w2.map((slip) => slip.box5MedicareWagesCents),
    roundingMode
  );
  const box6Aggregate = aggregateCentsForLine(
    input.income.w2.map((slip) => slip.box6MedicareTaxWithheldCents),
    roundingMode
  );

  const w2MedicareWagesDollars = box5Aggregate.outputDollars;
  const excessWagesDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(w2MedicareWagesDollars, filingThresholdDollars)
  );
  const additionalMedicareTaxOnWagesDollars = multiplyDollarsByRateBpsToDollars(
    excessWagesDollars,
    rateBps
  );

  const resolvedScheduleSE =
    params.scheduleSE ??
    computeScheduleSETier1(input, ruleset, computeScheduleCTier1(input, ruleset));
  const netSeEarningsDollars: WholeDollars = maxDollars(
    ZERO_DOLLARS,
    resolvedScheduleSE.netSelfEmploymentEarningsDollars
  );

  const remainingThresholdForSeDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(filingThresholdDollars, w2MedicareWagesDollars)
  );
  const excessSeDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(netSeEarningsDollars, remainingThresholdForSeDollars)
  );
  const additionalMedicareTaxOnSeDollars = multiplyDollarsByRateBpsToDollars(
    excessSeDollars,
    rateBps
  );

  const totalAdditionalMedicareTaxLine18Dollars = addDollars(
    additionalMedicareTaxOnWagesDollars,
    additionalMedicareTaxOnSeDollars
  );

  let excessWithholdingRawCents: Cents = ZERO_CENTS;
  let excessBox6MedicareWithholdingCreditLine24Dollars: WholeDollars = ZERO_DOLLARS;

  if (roundingMode === 'per_document_rounding') {
    const expectedRegularDollars = multiplyDollarsByRateBpsToDollars(
      w2MedicareWagesDollars,
      medicareBaseRateBps
    );
    excessBox6MedicareWithholdingCreditLine24Dollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(box6Aggregate.outputDollars, expectedRegularDollars)
    );
    excessWithholdingRawCents = dollarsToCents(excessBox6MedicareWithholdingCreditLine24Dollars);
  } else {
    const expectedRegularMedicareCents = multiplyCentsByRateBps(
      box5Aggregate.rawValueCents,
      medicareBaseRateBps
    );
    excessWithholdingRawCents = maxCents(
      ZERO_CENTS,
      subCents(box6Aggregate.rawValueCents, expectedRegularMedicareCents)
    );
    excessBox6MedicareWithholdingCreditLine24Dollars =
      roundCentsToDollars(excessWithholdingRawCents);
  }

  const anySingleW2ExceedsEmployerThreshold = input.income.w2.some(
    (slip) => slip.box5MedicareWagesCents > employerThresholdCents
  );

  const isAttached =
    totalAdditionalMedicareTaxLine18Dollars > 0 ||
    excessBox6MedicareWithholdingCreditLine24Dollars > 0 ||
    excessWagesDollars > 0 ||
    excessSeDollars > 0 ||
    anySingleW2ExceedsEmployerThreshold;

  const result: ComputedForm8959Tier2 = Object.freeze({
    isAttached,
    filingThresholdDollars,
    w2MedicareWagesDollars,
    additionalMedicareTaxOnWagesDollars,
    netSeEarningsDollars,
    remainingThresholdForSeDollars,
    additionalMedicareTaxOnSeDollars,
    totalAdditionalMedicareTaxLine18Dollars,
    excessBox6MedicareWithholdingCreditLine24Dollars,
  });

  if (params.record !== undefined && isAttached) {
    const rateAuth = medRules.rateBps.authority;
    const threshAuth = filingThresholdEntry.authority;
    const withholdAuth = ruleset.payroll.medicareEmployeeRateBps.authority;

    params.record(
      createRoundedLineTrace({
        lineId: 'f8959.line1',
        rawValueCents: box5Aggregate.rawValueCents,
        outputDollars: w2MedicareWagesDollars,
        inputs: ['income.w2[*].box5MedicareWagesCents'],
        formulaId: `aggregate(${roundingMode})`,
        authorityRef: withAuthorityLine(threshAuth, 'Form 8959 Line 1'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f8959.line5',
        outputDollars: filingThresholdDollars,
        inputs: ['header.filingStatus'],
        formulaId: 'f8959_filing_status_threshold',
        authorityRef: withAuthorityLine(threshAuth, 'Form 8959 Lines 5 & 11'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f8959.line7',
        outputDollars: additionalMedicareTaxOnWagesDollars,
        inputs: ['f8959.line1', 'f8959.line5'],
        formulaId: 'f8959_part_i_wages_90bps',
        authorityRef: withAuthorityLine(rateAuth, 'Form 8959 Line 7'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f8959.line8',
        outputDollars: netSeEarningsDollars,
        inputs: ['schSE.netEarnings'],
        formulaId: 'f8959_se_net_earnings',
        authorityRef: withAuthorityLine(rateAuth, 'Form 8959 Line 8'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f8959.line11',
        outputDollars: remainingThresholdForSeDollars,
        inputs: ['f8959.line5', 'f8959.line1'],
        formulaId: 'f8959_remaining_se_threshold',
        authorityRef: withAuthorityLine(threshAuth, 'Form 8959 Line 11'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f8959.line13',
        outputDollars: additionalMedicareTaxOnSeDollars,
        inputs: ['f8959.line8', 'f8959.line11'],
        formulaId: 'f8959_part_ii_se_90bps',
        authorityRef: withAuthorityLine(rateAuth, 'Form 8959 Line 13'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f8959.line18',
        outputDollars: totalAdditionalMedicareTaxLine18Dollars,
        inputs: ['f8959.line7', 'f8959.line13'],
        formulaId: 'f8959_total_additional_medicare_tax',
        authorityRef: withAuthorityLine(rateAuth, 'Form 8959 Line 18 / Schedule 2 Line 11'),
      })
    );
    params.record(
      createRoundedLineTrace({
        lineId: 'f8959.line24',
        rawValueCents: excessWithholdingRawCents,
        outputDollars: excessBox6MedicareWithholdingCreditLine24Dollars,
        inputs: ['income.w2[*].box6MedicareTaxWithheldCents', 'income.w2[*].box5MedicareWagesCents'],
        formulaId: 'f8959_part_v_excess_medicare_withholding_credit',
        authorityRef: withAuthorityLine(withholdAuth, 'Form 8959 Line 24 / Form 1040 Line 25c'),
      })
    );
  }

  return result;
}
