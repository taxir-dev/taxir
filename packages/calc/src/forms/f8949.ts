import type {
  AuditTraceEntry,
  CapitalAssetLot,
  Cents,
  ComputedForm8949BoxSummary,
  ComputedForm8949Tier1,
  Form8949BoxCategory,
  Form8949RoutingMode,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  FORM_8949_BOX_CATEGORIES,
  ZERO_CENTS,
  centsFromBigInt,
  compareUtf16CodeUnits,
  getRuleset,
  roundCentsToDollars,
} from '@taxir/core';
import { createRoundedLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import { computeEsppTier1 } from './espp.js';
import { computeForm3921IsoTier7 } from './f3921.js';

/** Individual transaction row emitted when non-Exception-1 lots <= `form8949DirectRowLimit` (25). */
export interface Form8949DirectRow {
  readonly lot_ref: CapitalAssetLot['lot_ref'];
  readonly boxCategory: Form8949BoxCategory;
  readonly description: string;
  readonly dateAcquired: string;
  readonly dateSold: string;
  readonly proceedsCents: Cents;
  readonly costBasisCents: Cents;
  readonly adjustmentCodes: readonly string[];
  readonly adjustmentAmtCents: Cents;
  readonly gainOrLossCents: Cents;
  readonly proceedsDollars: WholeDollars;
  readonly costBasisDollars: WholeDollars;
  readonly adjustmentDollars: WholeDollars;
  readonly gainOrLossDollars: WholeDollars;
}

/**
 * Single summary row per box emitted under IRS Exception 2 when non-Exception-1 lots
 * exceed `form8949DirectRowLimit` (25).
 */
export interface Form8949Exception2SummaryRow {
  readonly boxCategory: Form8949BoxCategory;
  readonly lotCount: number;
  readonly description: 'See Attached Statement';
  readonly dateAcquired: 'VARIOUS';
  readonly dateSold: 'VARIOUS';
  readonly adjustmentCodes: readonly string[];
  readonly proceedsCents: Cents;
  readonly costBasisCents: Cents;
  readonly adjustmentAmtCents: Cents;
  readonly gainOrLossCents: Cents;
  readonly proceedsDollars: WholeDollars;
  readonly costBasisDollars: WholeDollars;
  readonly adjustmentDollars: WholeDollars;
  readonly gainOrLossDollars: WholeDollars;
}

/** Box-level detail preserving exact aggregated cents alongside whole-dollar summary fields. */
export interface Form8949BoxDetail extends ComputedForm8949BoxSummary {
  readonly proceedsCents: Cents;
  readonly costBasisCents: Cents;
  readonly adjustmentAmtCents: Cents;
  readonly gainOrLossCents: Cents;
  readonly lots: readonly CapitalAssetLot[];
}

/** Full Form 8949 Tier 1 compilation output. */
export interface Form8949Tier1Result extends ComputedForm8949Tier1 {
  readonly summary: ComputedForm8949Tier1;
  readonly directRows: readonly Form8949DirectRow[];
  readonly exception2SummaryRows: readonly Form8949Exception2SummaryRow[];
  readonly exception1Lots: readonly CapitalAssetLot[];
  readonly exception2StatementLots: readonly CapitalAssetLot[];
  readonly boxDetails: readonly Form8949BoxDetail[];
  readonly auditTrace: readonly AuditTraceEntry[];
}

/**
 * Returns `true` iff a lot qualifies for IRS Form 8949 Exception 1 direct Schedule D reporting:
 * covered transaction in Box `A` (short-term) or `D` (long-term) with zero adjustment codes
 * and zero adjustment amount.
 */
export function isForm8949Exception1Lot(lot: CapitalAssetLot): boolean {
  return (
    (lot.boxCategory === 'A' || lot.boxCategory === 'D') &&
    lot.adjustmentCodes.length === 0 &&
    lot.adjustmentAmtCents === 0
  );
}

function computeLotGainOrLossCents(lot: CapitalAssetLot): Cents {
  return centsFromBigInt(
    BigInt(lot.proceedsCents) - BigInt(lot.costBasisCents) + BigInt(lot.adjustmentAmtCents)
  );
}

function aggregateBoxLots(
  boxCategory: Form8949BoxCategory,
  routingMode: Form8949RoutingMode,
  lots: readonly CapitalAssetLot[]
): Form8949BoxDetail {
  let proceedsSum = 0n;
  let costBasisSum = 0n;
  let adjustmentSum = 0n;

  for (const lot of lots) {
    proceedsSum += BigInt(lot.proceedsCents);
    costBasisSum += BigInt(lot.costBasisCents);
    adjustmentSum += BigInt(lot.adjustmentAmtCents);
  }

  const gainOrLossSum = proceedsSum - costBasisSum + adjustmentSum;
  const proceedsCents = centsFromBigInt(proceedsSum);
  const costBasisCents = centsFromBigInt(costBasisSum);
  const adjustmentAmtCents = centsFromBigInt(adjustmentSum);
  const gainOrLossCents = centsFromBigInt(gainOrLossSum);

  return Object.freeze({
    boxCategory,
    routingMode,
    lotCount: lots.length,
    proceedsDollars: roundCentsToDollars(proceedsCents),
    costBasisDollars: roundCentsToDollars(costBasisCents),
    adjustmentDollars: roundCentsToDollars(adjustmentAmtCents),
    gainOrLossDollars: roundCentsToDollars(gainOrLossCents),
    proceedsCents,
    costBasisCents,
    adjustmentAmtCents,
    gainOrLossCents,
    lots: Object.freeze([...lots]),
  });
}

function formatLotDescription(lot: CapitalAssetLot): string {
  return lot.securitySymbolOrDesc ?? `${lot.assetClass.toUpperCase()} (${lot.lot_ref})`;
}

function formatLotDateAcquired(lot: CapitalAssetLot): string {
  if (lot.isVariousAcquiredDtInd) {
    return 'VARIOUS';
  }
  return lot.dateAcquired ?? 'VARIOUS';
}

/**
 * Compiles `income.capitalAssets.lots` into Form 8949 / Schedule D routing buckets:
 * - **Exception 1 (`EXCEPTION_1_DIRECT_SCH_D`):** Clean Box `A` / `D` lots with no adjustments
 *   bypass Form 8949 directly onto Schedule D Lines 1a / 8a.
 * - **Direct Form 8949 Rows (`DIRECT_FORM_8949_ROWS`):** When non-Exception-1 lots count <= 25,
 *   emit individual Form 8949 rows.
 * - **Exception 2 (`EXCEPTION_2_SUMMARY_WITH_STATEMENT`):** When non-Exception-1 lots count > 25,
 *   collapse into one `"See Attached Statement"` / `"VARIOUS"` / code `"M"` summary row per box
 *   and set `requiresException2StatementPdf = true`.
 *
 * Exact cents are summed per box before IRS `HALF_UP` whole-dollar rounding.
 */
export function computeForm8949Tier1(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  precomputedEsppLots?: readonly CapitalAssetLot[],
  precomputedIsoLots?: readonly CapitalAssetLot[]
): Form8949Tier1Result {
  const esppLots = precomputedEsppLots ?? computeEsppTier1(input, ruleset).syntheticForm8949Lots;
  const isoLots = precomputedIsoLots ?? computeForm3921IsoTier7(input, ruleset).syntheticForm8949Lots;
  const rawLots = [...(input.income.capitalAssets?.lots ?? []), ...esppLots, ...isoLots];
  const sortedLots = [...rawLots].sort((a, b) =>
    compareUtf16CodeUnits(a.lot_ref, b.lot_ref)
  );

  const directRowLimit = ruleset.capitalGains.form8949DirectRowLimit.value;
  const f8949Auth = ruleset.capitalGains.form8949DirectRowLimit.authority;

  const exception1Lots: CapitalAssetLot[] = [];
  const nonException1Lots: CapitalAssetLot[] = [];

  for (const lot of sortedLots) {
    if (isForm8949Exception1Lot(lot)) {
      exception1Lots.push(lot);
    } else {
      nonException1Lots.push(lot);
    }
  }

  const isAttached = nonException1Lots.length > 0;
  const requiresException2StatementPdf = nonException1Lots.length > directRowLimit;
  const nonException1RoutingMode: Form8949RoutingMode = requiresException2StatementPdf
    ? 'EXCEPTION_2_SUMMARY_WITH_STATEMENT'
    : 'DIRECT_FORM_8949_ROWS';

  const exception1ByBox = new Map<Form8949BoxCategory, CapitalAssetLot[]>();
  const nonException1ByBox = new Map<Form8949BoxCategory, CapitalAssetLot[]>();

  for (const lot of exception1Lots) {
    const bucket = exception1ByBox.get(lot.boxCategory);
    if (bucket === undefined) {
      exception1ByBox.set(lot.boxCategory, [lot]);
    } else {
      bucket.push(lot);
    }
  }

  for (const lot of nonException1Lots) {
    const bucket = nonException1ByBox.get(lot.boxCategory);
    if (bucket === undefined) {
      nonException1ByBox.set(lot.boxCategory, [lot]);
    } else {
      bucket.push(lot);
    }
  }

  const boxDetails: Form8949BoxDetail[] = [];
  const boxes: ComputedForm8949BoxSummary[] = [];
  const directRows: Form8949DirectRow[] = [];
  const exception2SummaryRows: Form8949Exception2SummaryRow[] = [];
  const auditTrace: AuditTraceEntry[] = [];

  for (const boxCategory of FORM_8949_BOX_CATEGORIES) {
    const ex1Group = exception1ByBox.get(boxCategory);
    if (ex1Group !== undefined && ex1Group.length > 0) {
      const detail = aggregateBoxLots(boxCategory, 'EXCEPTION_1_DIRECT_SCH_D', ex1Group);
      boxDetails.push(detail);
      boxes.push(
        Object.freeze({
          boxCategory: detail.boxCategory,
          routingMode: detail.routingMode,
          lotCount: detail.lotCount,
          proceedsDollars: detail.proceedsDollars,
          costBasisDollars: detail.costBasisDollars,
          adjustmentDollars: detail.adjustmentDollars,
          gainOrLossDollars: detail.gainOrLossDollars,
        })
      );
      auditTrace.push(
        createRoundedLineTrace({
          lineId: `f8949.box${boxCategory}.exception1`,
          rawValueCents: detail.gainOrLossCents,
          outputDollars: detail.gainOrLossDollars,
          inputs: ['income.capitalAssets.lots[*]'],
          formulaId: 'f8949_exception_1_direct_sch_d',
          authorityRef: withAuthorityLine(
            f8949Auth,
            boxCategory === 'A' ? 'Schedule D Line 1a' : 'Schedule D Line 8a'
          ),
        })
      );
    }

    const nonEx1Group = nonException1ByBox.get(boxCategory);
    if (nonEx1Group !== undefined && nonEx1Group.length > 0) {
      const detail = aggregateBoxLots(boxCategory, nonException1RoutingMode, nonEx1Group);
      boxDetails.push(detail);
      boxes.push(
        Object.freeze({
          boxCategory: detail.boxCategory,
          routingMode: detail.routingMode,
          lotCount: detail.lotCount,
          proceedsDollars: detail.proceedsDollars,
          costBasisDollars: detail.costBasisDollars,
          adjustmentDollars: detail.adjustmentDollars,
          gainOrLossDollars: detail.gainOrLossDollars,
        })
      );

      if (requiresException2StatementPdf) {
        const distinctCodes = new Set<string>(['M']);
        for (const lot of nonEx1Group) {
          for (const code of lot.adjustmentCodes) {
            distinctCodes.add(code);
          }
        }
        const sortedCodes = Array.from(distinctCodes).sort(compareUtf16CodeUnits);

        exception2SummaryRows.push(
          Object.freeze({
            boxCategory,
            lotCount: nonEx1Group.length,
            description: 'See Attached Statement',
            dateAcquired: 'VARIOUS',
            dateSold: 'VARIOUS',
            adjustmentCodes: Object.freeze(sortedCodes),
            proceedsCents: detail.proceedsCents,
            costBasisCents: detail.costBasisCents,
            adjustmentAmtCents: detail.adjustmentAmtCents,
            gainOrLossCents: detail.gainOrLossCents,
            proceedsDollars: detail.proceedsDollars,
            costBasisDollars: detail.costBasisDollars,
            adjustmentDollars: detail.adjustmentDollars,
            gainOrLossDollars: detail.gainOrLossDollars,
          })
        );
      } else {
        for (const lot of nonEx1Group) {
          const gainOrLossCents = computeLotGainOrLossCents(lot);
          directRows.push(
            Object.freeze({
              lot_ref: lot.lot_ref,
              boxCategory: lot.boxCategory,
              description: formatLotDescription(lot),
              dateAcquired: formatLotDateAcquired(lot),
              dateSold: lot.dateSold,
              proceedsCents: lot.proceedsCents,
              costBasisCents: lot.costBasisCents,
              adjustmentCodes: Object.freeze([...lot.adjustmentCodes]),
              adjustmentAmtCents: lot.adjustmentAmtCents,
              gainOrLossCents,
              proceedsDollars: roundCentsToDollars(lot.proceedsCents),
              costBasisDollars: roundCentsToDollars(lot.costBasisCents),
              adjustmentDollars: roundCentsToDollars(lot.adjustmentAmtCents),
              gainOrLossDollars: roundCentsToDollars(gainOrLossCents),
            })
          );
        }
      }

      auditTrace.push(
        createRoundedLineTrace({
          lineId: `f8949.box${boxCategory}.form8949`,
          rawValueCents: detail.gainOrLossCents,
          outputDollars: detail.gainOrLossDollars,
          inputs: ['income.capitalAssets.lots[*]'],
          formulaId: requiresException2StatementPdf
            ? 'f8949_exception_2_summary_code_m'
            : 'f8949_direct_rows_sum',
          authorityRef: withAuthorityLine(f8949Auth, `Form 8949 Box ${boxCategory}`),
        })
      );
    }
  }

  const summary: ComputedForm8949Tier1 = Object.freeze({
    isAttached,
    requiresException2StatementPdf,
    boxes: Object.freeze(boxes),
  });

  return Object.freeze({
    isAttached: summary.isAttached,
    requiresException2StatementPdf: summary.requiresException2StatementPdf,
    boxes: summary.boxes,
    summary,
    directRows: Object.freeze(directRows),
    exception2SummaryRows: Object.freeze(exception2SummaryRows),
    exception1Lots: Object.freeze(exception1Lots),
    exception2StatementLots: Object.freeze(
      requiresException2StatementPdf ? nonException1Lots : []
    ),
    boxDetails: Object.freeze(boxDetails),
    auditTrace: Object.freeze(auditTrace),
  });
}

export { ZERO_CENTS };
