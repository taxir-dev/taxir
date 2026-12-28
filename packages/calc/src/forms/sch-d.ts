import type {
  AuditTraceEntry,
  ComputedForm4797Tier5,
  ComputedForm8949Tier1,
  ComputedScheduleDTier1,
  Form8949BoxCategory,
  Form8949RoutingMode,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_DOLLARS,
  addDollars,
  centsFromBigInt,
  getRuleset,
  maxDollars,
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
import { computeForm8949Tier1 } from './f8949.js';

/** Optional taxable-income and Form 4797 context for Schedule D and Carryover Worksheet. */
export interface ScheduleDTier1Options {
  /**
   * Unfloored Form 1040 Line 15 taxable income (can be negative when deductions exceed AGI)
   * used on Line 1 of the IRS Capital Loss Carryover Worksheet.
   * When omitted, taxable income is assumed sufficient to absorb the full allowed deduction.
   */
  readonly unflooredTaxableIncomeDollars?: WholeDollars;
  /** Optional Form 4797 § 1231 LTCG (Line 9 -> Sch D Line 11) and Unrecaptured § 1250 (Line 19). */
  readonly form4797?: ComputedForm4797Tier5;
  /** Optional Schedule K-1 capital gain/loss & preferential-rate bucket fan-out. */
  readonly k1FanOut?: {
    readonly netShortTermCapitalGainDollars: WholeDollars;
    readonly netLongTermCapitalGainDollars: WholeDollars;
    readonly collectibles28PctGainDollars: WholeDollars;
    readonly unrecapturedSec1250GainDollars: WholeDollars;
  };
}

/** Complete Schedule D Tier 1 calculation output including line-level detail and carryover worksheet. */
export interface ScheduleDTier1Result extends ComputedScheduleDTier1 {
  readonly summary: ComputedScheduleDTier1;
  readonly line1aException1ShortTermDollars: WholeDollars;
  readonly line1bForm8949BoxADollars: WholeDollars;
  readonly line2Form8949BoxBDollars: WholeDollars;
  readonly line3Form8949BoxCDollars: WholeDollars;
  readonly line6PriorShortTermCarryoverDollars: WholeDollars;
  readonly line7NetShortTermDollars: WholeDollars;
  readonly line8aException1LongTermDollars: WholeDollars;
  readonly line8bForm8949BoxDDollars: WholeDollars;
  readonly line9Form8949BoxEDollars: WholeDollars;
  readonly line10Form8949BoxFDollars: WholeDollars;
  readonly line13CapitalGainDistributionsDollars: WholeDollars;
  readonly line14PriorLongTermCarryoverDollars: WholeDollars;
  readonly line15NetLongTermDollars: WholeDollars;
  readonly line16CombinedNetDollars: WholeDollars;
  readonly line18Collectibles28PctGainDollars: WholeDollars;
  readonly line19UnrecapturedSec1250GainDollars: WholeDollars;
  readonly line21CapitalLossDeductionDollars: WholeDollars;
  readonly capitalLossCapDollars: WholeDollars;
  readonly auditTrace: readonly AuditTraceEntry[];
}

function getBoxGainDollars(
  boxes: ComputedForm8949Tier1['boxes'],
  boxCategory: Form8949BoxCategory,
  routingFilter?: (mode: Form8949RoutingMode) => boolean
): WholeDollars {
  let total = 0n;
  for (const box of boxes) {
    if (box.boxCategory !== boxCategory) continue;
    if (routingFilter !== undefined && !routingFilter(box.routingMode)) continue;
    total += BigInt(box.gainOrLossDollars);
  }
  return wholeDollarsFromBigInt(total);
}

/**
 * Computes Schedule D (Form 1040) capital gains & losses, Form 1040 Line 7a loss limitation
 * (`$3,000` / `$1,500` MFS), IRS Capital Loss Carryover Worksheet outputs, and net 25%/28%
 * preferential-rate buckets (`unrecapturedSec1250GainDollars`, `collectibles28PctGainDollars`).
 */
export function computeScheduleDTier1(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  form8949?: ComputedForm8949Tier1,
  options?: ScheduleDTier1Options
): ScheduleDTier1Result {
  const f8949 = form8949 ?? computeForm8949Tier1(input, ruleset);
  const capitalAssets = input.income.capitalAssets;
  const lots = capitalAssets?.lots ?? [];

  let divCapGainDistSum = 0n;
  let divSec1250Sum = 0n;
  let divCollectibles28Sum = 0n;
  for (const slip of input.income.dividends1099) {
    divCapGainDistSum += BigInt(slip.box2aTotalCapitalGainDistributionsCents);
    divSec1250Sum += BigInt(slip.box2bUnrecapturedSec1250GainCents);
    divCollectibles28Sum += BigInt(slip.box2dCollectibles28PctGainCents);
  }

  const divCapGainDistCents = centsFromBigInt(divCapGainDistSum);
  const divSec1250Cents = centsFromBigInt(divSec1250Sum);
  const divCollectibles28Cents = centsFromBigInt(divCollectibles28Sum);

  const priorStCents = capitalAssets?.priorShortTermLossCarryoverCents ?? centsFromBigInt(0n);
  const priorLtCents = capitalAssets?.priorLongTermLossCarryoverCents ?? centsFromBigInt(0n);

  const f4797Line9Dollars =
    options?.form4797?.partINetLongTermCapitalGainLine9Dollars ?? ZERO_DOLLARS;
  const f4797Line19Dollars =
    options?.form4797?.unrecapturedSec1250GainToScheduleDLine19Dollars ?? ZERO_DOLLARS;
  const k1StDollars = options?.k1FanOut?.netShortTermCapitalGainDollars ?? ZERO_DOLLARS;
  const k1LtDollars = options?.k1FanOut?.netLongTermCapitalGainDollars ?? ZERO_DOLLARS;
  const k1Collectibles28Dollars = options?.k1FanOut?.collectibles28PctGainDollars ?? ZERO_DOLLARS;
  const k1Sec1250Dollars = options?.k1FanOut?.unrecapturedSec1250GainDollars ?? ZERO_DOLLARS;

  const isAttached =
    lots.length > 0 ||
    f8949.boxes.length > 0 ||
    priorStCents > 0 ||
    priorLtCents > 0 ||
    divSec1250Cents > 0 ||
    divCollectibles28Cents > 0 ||
    f4797Line9Dollars > 0 ||
    f4797Line19Dollars > 0 ||
    k1StDollars !== 0 ||
    k1LtDollars !== 0 ||
    k1Collectibles28Dollars > 0 ||
    k1Sec1250Dollars > 0;

  // Part I: Short-Term Capital Gains and Losses (Boxes A-C + K-1 ST)
  const line1aException1ShortTermDollars = getBoxGainDollars(
    f8949.boxes,
    'A',
    (mode) => mode === 'EXCEPTION_1_DIRECT_SCH_D'
  );
  const line1bForm8949BoxADollars = getBoxGainDollars(
    f8949.boxes,
    'A',
    (mode) => mode !== 'EXCEPTION_1_DIRECT_SCH_D'
  );
  const line2Form8949BoxBDollars = getBoxGainDollars(f8949.boxes, 'B');
  const line3Form8949BoxCDollars = getBoxGainDollars(f8949.boxes, 'C');
  const line6PriorShortTermCarryoverDollars = roundCentsToDollars(priorStCents);

  const netShortTermGainOrLossDollars = subDollars(
    addDollars(
      line1aException1ShortTermDollars,
      line1bForm8949BoxADollars,
      line2Form8949BoxBDollars,
      line3Form8949BoxCDollars,
      k1StDollars
    ),
    line6PriorShortTermCarryoverDollars
  );

  // Part II: Long-Term Capital Gains and Losses (Boxes D-F + Form 4797 Line 9 + 1099-DIV Box 2a + K-1 LT)
  const line8aException1LongTermDollars = getBoxGainDollars(
    f8949.boxes,
    'D',
    (mode) => mode === 'EXCEPTION_1_DIRECT_SCH_D'
  );
  const line8bForm8949BoxDDollars = getBoxGainDollars(
    f8949.boxes,
    'D',
    (mode) => mode !== 'EXCEPTION_1_DIRECT_SCH_D'
  );
  const line9Form8949BoxEDollars = getBoxGainDollars(f8949.boxes, 'E');
  const line10Form8949BoxFDollars = getBoxGainDollars(f8949.boxes, 'F');
  const line13CapitalGainDistributionsDollars = roundCentsToDollars(divCapGainDistCents);
  const line14PriorLongTermCarryoverDollars = roundCentsToDollars(priorLtCents);

  const netLongTermGainOrLossDollars = subDollars(
    addDollars(
      line8aException1LongTermDollars,
      line8bForm8949BoxDDollars,
      line9Form8949BoxEDollars,
      line10Form8949BoxFDollars,
      f4797Line9Dollars,
      line13CapitalGainDistributionsDollars,
      k1LtDollars
    ),
    line14PriorLongTermCarryoverDollars
  );

  // Part III: Summary
  const combinedNetGainOrLossDollars = addDollars(
    netShortTermGainOrLossDollars,
    netLongTermGainOrLossDollars
  );

  const lossCapEntry = ruleset.capitalGains.netLossDeductionCapByStatus[input.header.filingStatus];
  const capitalLossCapDollars = lossCapEntry.value;
  const schDAuth = lossCapEntry.authority;

  let line21CapitalLossDeductionDollars = ZERO_DOLLARS;
  let form1040Line7aCapitalGainOrLossDollars = combinedNetGainOrLossDollars;
  let shortTermCarryoverOutDollars = ZERO_DOLLARS;
  let longTermCarryoverOutDollars = ZERO_DOLLARS;

  if (combinedNetGainOrLossDollars < 0) {
    const absCombinedLoss = wholeDollarsFromBigInt(-BigInt(combinedNetGainOrLossDollars));
    const line21Abs = minDollars(capitalLossCapDollars, absCombinedLoss);
    line21CapitalLossDeductionDollars = wholeDollarsFromBigInt(-BigInt(line21Abs));
    form1040Line7aCapitalGainOrLossDollars = line21CapitalLossDeductionDollars;

    // IRS Capital Loss Carryover Worksheet (Schedule D Instructions)
    // Line 4 = smaller of Line 2 (|Line 21|) or Line 3 (max(0, unflooredTI + |Line 21|))
    const allowedLossUsed =
      options?.unflooredTaxableIncomeDollars !== undefined
        ? minDollars(
            line21Abs,
            maxDollars(ZERO_DOLLARS, addDollars(options.unflooredTaxableIncomeDollars, line21Abs))
          )
        : line21Abs;

    const stLossPos =
      netShortTermGainOrLossDollars < 0
        ? wholeDollarsFromBigInt(-BigInt(netShortTermGainOrLossDollars))
        : ZERO_DOLLARS;
    const stGainPos = maxDollars(ZERO_DOLLARS, netShortTermGainOrLossDollars);
    const ltLossPos =
      netLongTermGainOrLossDollars < 0
        ? wholeDollarsFromBigInt(-BigInt(netLongTermGainOrLossDollars))
        : ZERO_DOLLARS;
    const ltGainPos = maxDollars(ZERO_DOLLARS, netLongTermGainOrLossDollars);

    if (stLossPos > 0) {
      shortTermCarryoverOutDollars = maxDollars(
        ZERO_DOLLARS,
        subDollars(stLossPos, addDollars(allowedLossUsed, ltGainPos))
      );
    }

    if (ltLossPos > 0) {
      const remainingLine4 = maxDollars(ZERO_DOLLARS, subDollars(allowedLossUsed, stLossPos));
      longTermCarryoverOutDollars = maxDollars(
        ZERO_DOLLARS,
        subDollars(ltLossPos, addDollars(stGainPos, remainingLine4))
      );
    }
  }

  // Schedule D Lines 17-20: 28% Collectibles & 25% Unrecaptured § 1250 Gain
  let lotSec1250Sum = 0n;
  let lotCollectibles28Sum = 0n;
  for (const lot of lots) {
    if (lot.term !== 'LONG_TERM') continue;
    lotSec1250Sum += BigInt(lot.unrecapturedSec1250GainCents);
    lotCollectibles28Sum += BigInt(lot.collectibles28PctGainCents);
  }

  const raw28PctGainDollars = addDollars(
    roundCentsToDollars(centsFromBigInt(lotCollectibles28Sum + divCollectibles28Sum)),
    k1Collectibles28Dollars
  );
  const rawSec1250GainDollars = addDollars(
    roundCentsToDollars(centsFromBigInt(lotSec1250Sum + divSec1250Sum)),
    f4797Line19Dollars,
    k1Sec1250Dollars
  );

  let collectibles28PctGainDollars = ZERO_DOLLARS;
  let unrecapturedSec1250GainDollars = ZERO_DOLLARS;

  if (netLongTermGainOrLossDollars > 0 && combinedNetGainOrLossDollars > 0) {
    // IRC § 1(h)(4)/(6) & Schedule D Unrecaptured § 1250 / 28% Rate Gain Worksheets:
    // Net short-term loss (Schedule D Line 7 < 0) and prior-year LT capital loss carryover
    // (Schedule D Line 14) offset 28% rate gain first, then unrecaptured § 1250 gain.
    const netStLossOffset =
      netShortTermGainOrLossDollars < 0
        ? wholeDollarsFromBigInt(-BigInt(netShortTermGainOrLossDollars))
        : ZERO_DOLLARS;
    const totalLossOffsetPool = addDollars(netStLossOffset, line14PriorLongTermCarryoverDollars);

    collectibles28PctGainDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(raw28PctGainDollars, totalLossOffsetPool)
    );
    const remainingPoolAfter28Pct = maxDollars(
      ZERO_DOLLARS,
      subDollars(totalLossOffsetPool, raw28PctGainDollars)
    );
    unrecapturedSec1250GainDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(rawSec1250GainDollars, remainingPoolAfter28Pct)
    );
  }

  const requiresScheduleDTaxWorksheet =
    collectibles28PctGainDollars > 0 || unrecapturedSec1250GainDollars > 0;

  const auditTrace: AuditTraceEntry[] = [
    createRoundedLineTrace({
      lineId: 'schD.line6',
      rawValueCents: priorStCents,
      outputDollars: line6PriorShortTermCarryoverDollars,
      inputs: ['income.capitalAssets.priorShortTermLossCarryoverCents'],
      formulaId: 'sch_d_prior_st_carryover',
      authorityRef: withAuthorityLine(schDAuth, 'Schedule D Line 6'),
    }),
    createDollarLineTrace({
      lineId: 'schD.line7',
      outputDollars: netShortTermGainOrLossDollars,
      inputs: ['f8949.boxes[A-C]', 'schD.line6'],
      formulaId: 'sch_d_net_short_term',
      authorityRef: withAuthorityLine(schDAuth, 'Schedule D Line 7'),
    }),
    createRoundedLineTrace({
      lineId: 'schD.line13',
      rawValueCents: divCapGainDistCents,
      outputDollars: line13CapitalGainDistributionsDollars,
      inputs: ['income.dividends1099[*].box2aTotalCapitalGainDistributionsCents'],
      formulaId: 'sch_d_capital_gain_distributions',
      authorityRef: withAuthorityLine(schDAuth, 'Schedule D Line 13'),
    }),
    createRoundedLineTrace({
      lineId: 'schD.line14',
      rawValueCents: priorLtCents,
      outputDollars: line14PriorLongTermCarryoverDollars,
      inputs: ['income.capitalAssets.priorLongTermLossCarryoverCents'],
      formulaId: 'sch_d_prior_lt_carryover',
      authorityRef: withAuthorityLine(schDAuth, 'Schedule D Line 14'),
    }),
    createDollarLineTrace({
      lineId: 'schD.line15',
      outputDollars: netLongTermGainOrLossDollars,
      inputs: ['f8949.boxes[D-F]', 'schD.line13', 'schD.line14'],
      formulaId: 'sch_d_net_long_term',
      authorityRef: withAuthorityLine(schDAuth, 'Schedule D Line 15'),
    }),
    createDollarLineTrace({
      lineId: 'schD.line16',
      outputDollars: combinedNetGainOrLossDollars,
      inputs: ['schD.line7', 'schD.line15'],
      formulaId: 'sch_d_combined_net',
      authorityRef: withAuthorityLine(schDAuth, 'Schedule D Line 16'),
    }),
    createDollarLineTrace({
      lineId: 'schD.line18',
      outputDollars: collectibles28PctGainDollars,
      inputs: [
        'income.capitalAssets.lots[*].collectibles28PctGainCents',
        'income.dividends1099[*].box2dCollectibles28PctGainCents',
        'schD.line7',
        'schD.line14',
      ],
      formulaId: 'sch_d_28pct_collectibles_net',
      authorityRef: withAuthorityLine(
        ruleset.capitalGains.collectibles28PctRateBps.authority,
        'Schedule D Line 18'
      ),
    }),
    createDollarLineTrace({
      lineId: 'schD.line19',
      outputDollars: unrecapturedSec1250GainDollars,
      inputs: [
        'income.capitalAssets.lots[*].unrecapturedSec1250GainCents',
        'income.dividends1099[*].box2bUnrecapturedSec1250GainCents',
        'schD.line7',
        'schD.line14',
      ],
      formulaId: 'sch_d_unrecaptured_sec1250_net',
      authorityRef: withAuthorityLine(
        ruleset.capitalGains.unrecapturedSec1250RateBps.authority,
        'Schedule D Line 19'
      ),
    }),
    createDollarLineTrace({
      lineId: 'f1040.line7a.fromSchD',
      outputDollars: form1040Line7aCapitalGainOrLossDollars,
      inputs: ['schD.line16'],
      formulaId: 'irc_1211b_capital_loss_limit',
      authorityRef: withAuthorityLine(schDAuth, 'Schedule D Line 21 / Form 1040 Line 7a'),
    }),
    createDollarLineTrace({
      lineId: 'schD.carryoverOut.shortTerm',
      outputDollars: shortTermCarryoverOutDollars,
      inputs: ['schD.line7', 'schD.line15', 'f1040.line7a.fromSchD'],
      formulaId: 'irs_capital_loss_carryover_worksheet_st',
      authorityRef: withAuthorityLine(schDAuth, 'Capital Loss Carryover Worksheet Line 8'),
    }),
    createDollarLineTrace({
      lineId: 'schD.carryoverOut.longTerm',
      outputDollars: longTermCarryoverOutDollars,
      inputs: ['schD.line7', 'schD.line15', 'f1040.line7a.fromSchD'],
      formulaId: 'irs_capital_loss_carryover_worksheet_lt',
      authorityRef: withAuthorityLine(schDAuth, 'Capital Loss Carryover Worksheet Line 13'),
    }),
  ];

  const summary: ComputedScheduleDTier1 = Object.freeze({
    isAttached,
    netShortTermGainOrLossDollars,
    netLongTermGainOrLossDollars,
    combinedNetGainOrLossDollars,
    form1040Line7aCapitalGainOrLossDollars,
    unrecapturedSec1250GainDollars,
    collectibles28PctGainDollars,
    shortTermCarryoverOutDollars,
    longTermCarryoverOutDollars,
    requiresScheduleDTaxWorksheet,
  });

  return Object.freeze({
    isAttached: summary.isAttached,
    netShortTermGainOrLossDollars: summary.netShortTermGainOrLossDollars,
    netLongTermGainOrLossDollars: summary.netLongTermGainOrLossDollars,
    combinedNetGainOrLossDollars: summary.combinedNetGainOrLossDollars,
    form1040Line7aCapitalGainOrLossDollars: summary.form1040Line7aCapitalGainOrLossDollars,
    unrecapturedSec1250GainDollars: summary.unrecapturedSec1250GainDollars,
    collectibles28PctGainDollars: summary.collectibles28PctGainDollars,
    shortTermCarryoverOutDollars: summary.shortTermCarryoverOutDollars,
    longTermCarryoverOutDollars: summary.longTermCarryoverOutDollars,
    requiresScheduleDTaxWorksheet: summary.requiresScheduleDTaxWorksheet,
    summary,
    line1aException1ShortTermDollars,
    line1bForm8949BoxADollars,
    line2Form8949BoxBDollars,
    line3Form8949BoxCDollars,
    line6PriorShortTermCarryoverDollars,
    line7NetShortTermDollars: netShortTermGainOrLossDollars,
    line8aException1LongTermDollars,
    line8bForm8949BoxDDollars,
    line9Form8949BoxEDollars,
    line10Form8949BoxFDollars,
    line13CapitalGainDistributionsDollars,
    line14PriorLongTermCarryoverDollars,
    line15NetLongTermDollars: netLongTermGainOrLossDollars,
    line16CombinedNetDollars: combinedNetGainOrLossDollars,
    line18Collectibles28PctGainDollars: collectibles28PctGainDollars,
    line19UnrecapturedSec1250GainDollars: unrecapturedSec1250GainDollars,
    line21CapitalLossDeductionDollars,
    capitalLossCapDollars,
    auditTrace: Object.freeze(auditTrace),
  });
}
