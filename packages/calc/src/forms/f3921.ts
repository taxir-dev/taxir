import type {
  CapitalAssetLot,
  CapitalGainTerm,
  Cents,
  ComputedForm3921LotTier7,
  ComputedForm3921Tier7,
  Form8949BoxCategory,
  Iso3921DispositionType,
  IsoExercise3921,
  LotRef,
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
  centsFromBigInt,
  compareUtf16CodeUnits,
  getRuleset,
  maxCents,
  minCents,
  roundCentsToDollars,
  subCents,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE } from '../engine/rounding.js';
import { addCalendarYearsIso, multiplyPerShareCentsByMicroShares } from './espp.js';

/** Detailed per-lot Form 3921 ISO computation including optional synthesized Form 8949 lot. */
export interface Form3921LotComputation {
  readonly iso: IsoExercise3921;
  readonly computed: ComputedForm3921LotTier7;
  readonly syntheticLot?: CapitalAssetLot;
  readonly amtPreferenceLine2iCents: Cents;
  readonly amtDispositionAdjustmentLine2kCents: Cents;
  readonly schedule1Line8kAdditionCents: Cents;
}

/** Full Form 3921 Wave 7 computation result including Form 8949 synthetic lots and AMT cents. */
export interface Form3921Tier7Result extends ComputedForm3921Tier7 {
  readonly summary: ComputedForm3921Tier7;
  readonly details: readonly Form3921LotComputation[];
  readonly syntheticForm8949Lots: readonly CapitalAssetLot[];
  readonly totalAmtPreferenceLine2iCents: Cents;
  readonly totalAmtDispositionAdjustmentLine2kCents: Cents;
  readonly schedule1Line8kAdditionCents: Cents;
}

/** Computes IRC § 422 / § 56(b)(3) Form 3921 ISO AMT & disposition outcome for a single lot. */
export function computeForm3921Lot(
  iso: IsoExercise3921,
  taxYear: number
): Form3921LotComputation {
  const purchaseCostCents = multiplyPerShareCentsByMicroShares(
    iso.exercisePricePerShareCents,
    iso.sharesTransferredMicros
  );
  const spreadPerShareCents = maxCents(
    ZERO_CENTS,
    subCents(iso.exerciseDateFmvPerShareCents, iso.exercisePricePerShareCents)
  );
  const exerciseSpreadCents = multiplyPerShareCentsByMicroShares(
    spreadPerShareCents,
    iso.sharesTransferredMicros
  );

  // Held past year-end -> positive Form 6251 Line 2i AMT preference spread (`IRC § 56(b)(3)`)
  if (!iso.isDisposedInTaxYearInd || iso.dateSold === undefined || iso.proceedsCents === undefined) {
    const amtPreferenceLine2iCents = exerciseSpreadCents;
    const computed: ComputedForm3921LotTier7 = Object.freeze({
      iso_ref: iso.iso_ref,
      owner: iso.owner,
      dispositionType: 'HELD_AT_YEAR_END' as Iso3921DispositionType,
      purchaseCostCents,
      exerciseSpreadCents,
      amtPreferenceLine2iDollars: roundCentsToDollars(amtPreferenceLine2iCents),
      amtDispositionAdjustmentLine2kDollars: ZERO_DOLLARS,
      ordinaryIncomeDollars: ZERO_DOLLARS,
      schedule1Line8kAdditionDollars: ZERO_DOLLARS,
      w2ReportedOrdinaryIncomeDollars: ZERO_DOLLARS,
      adjustedBasisCents: purchaseCostCents,
      capitalGainOrLossDollars: ZERO_DOLLARS,
      form8949AdjustmentCodes: Object.freeze([]),
    });

    return {
      iso,
      computed,
      amtPreferenceLine2iCents,
      amtDispositionAdjustmentLine2kCents: ZERO_CENTS,
      schedule1Line8kAdditionCents: ZERO_CENTS,
    };
  }

  const exerciseYear = Number.parseInt(iso.dateOptionExercised.slice(0, 4), 10);
  const sameYearExerciseAndSale = exerciseYear === taxYear;
  const grantCutoff = addCalendarYearsIso(iso.dateOptionGranted, 2);
  const exerciseCutoff = addCalendarYearsIso(iso.dateOptionExercised, 1);

  // Same-year exercise + sale is always disqualifying with $0 Line 2i AMT preference (`IRC § 56(b)(3)`).
  const isQualifying =
    !sameYearExerciseAndSale && iso.dateSold > grantCutoff && iso.dateSold > exerciseCutoff;
  const dispositionType: Iso3921DispositionType = isQualifying ? 'QUALIFYING' : 'DISQUALIFYING';
  const term: CapitalGainTerm =
    isQualifying || iso.dateSold > exerciseCutoff ? 'LONG_TERM' : 'SHORT_TERM';

  const actualGainCents = maxCents(ZERO_CENTS, subCents(iso.proceedsCents, purchaseCostCents));
  const ordinaryIncomeCents = isQualifying
    ? ZERO_CENTS
    : minCents(actualGainCents, exerciseSpreadCents);

  const adjustedBasisCents = addCents(purchaseCostCents, ordinaryIncomeCents);
  const w2ReportedOrdinaryIncomeCents = iso.ordinaryIncomeIncludedInW2Box1Ind
    ? ordinaryIncomeCents
    : ZERO_CENTS;
  const schedule1Line8kAdditionCents = iso.ordinaryIncomeIncludedInW2Box1Ind
    ? ZERO_CENTS
    : ordinaryIncomeCents;

  // Prior-year AMT basis reversal on Form 6251 Line 2k (negative adjustment).
  const amtDispositionAdjustmentLine2kCents =
    !sameYearExerciseAndSale && iso.exercisedInPriorYearAmtBasisAlreadyRecognizedInd
      ? centsFromBigInt(-BigInt(exerciseSpreadCents))
      : ZERO_CENTS;

  let form8949BoxCategory: Form8949BoxCategory;
  if (!iso.receivedForm1099BInd) {
    form8949BoxCategory = term === 'SHORT_TERM' ? 'C' : 'F';
  } else if (iso.basisReportedToIrsInd) {
    form8949BoxCategory = term === 'SHORT_TERM' ? 'A' : 'D';
  } else {
    form8949BoxCategory = term === 'SHORT_TERM' ? 'B' : 'E';
  }

  const codeSet = new Set<string>();
  let adjustmentSum = 0n;
  let form8949ReportedBasisCents: Cents;

  if (form8949BoxCategory === 'A' || form8949BoxCategory === 'D') {
    form8949ReportedBasisCents = iso.reported1099BCostBasisCents ?? purchaseCostCents;
    const basisDiff = BigInt(form8949ReportedBasisCents) - BigInt(adjustedBasisCents);
    if (basisDiff !== 0n) {
      codeSet.add('B');
      adjustmentSum += basisDiff;
    }
  } else if (form8949BoxCategory === 'B' || form8949BoxCategory === 'E') {
    form8949ReportedBasisCents = adjustedBasisCents;
    if (
      iso.reported1099BCostBasisCents !== undefined &&
      iso.reported1099BCostBasisCents !== adjustedBasisCents
    ) {
      codeSet.add('B');
    }
  } else {
    form8949ReportedBasisCents = adjustedBasisCents;
  }

  if (iso.washSaleDisallowedCents > 0) {
    codeSet.add('W');
    adjustmentSum += BigInt(iso.washSaleDisallowedCents);
  }

  const form8949AdjustmentCodes = Object.freeze(
    Array.from(codeSet).sort(compareUtf16CodeUnits)
  );
  const form8949AdjustmentAmtCents = centsFromBigInt(adjustmentSum);
  const capitalGainOrLossCents = centsFromBigInt(
    BigInt(iso.proceedsCents) - BigInt(form8949ReportedBasisCents) + adjustmentSum
  );

  const syntheticLot: CapitalAssetLot = Object.freeze({
    lot_ref: iso.iso_ref as unknown as LotRef,
    ...(iso.payer_ref !== undefined ? { payer_ref: iso.payer_ref } : {}),
    owner: iso.owner,
    boxCategory: form8949BoxCategory,
    term,
    assetClass: 'equity' as const,
    securitySymbolOrDesc:
      iso.securitySymbolOrDesc !== undefined
        ? `${iso.securitySymbolOrDesc} (ISO)`
        : `ISO (${iso.iso_ref})`,
    dateAcquired: iso.dateOptionExercised,
    dateSold: iso.dateSold,
    isVariousAcquiredDtInd: false,
    proceedsCents: iso.proceedsCents,
    costBasisCents: form8949ReportedBasisCents,
    adjustmentCodes: [...form8949AdjustmentCodes],
    adjustmentAmtCents: form8949AdjustmentAmtCents,
    unrecapturedSec1250GainCents: ZERO_CENTS,
    collectibles28PctGainCents: ZERO_CENTS,
  });

  const computed: ComputedForm3921LotTier7 = Object.freeze({
    iso_ref: iso.iso_ref,
    owner: iso.owner,
    dispositionType,
    purchaseCostCents,
    exerciseSpreadCents,
    amtPreferenceLine2iDollars: ZERO_DOLLARS,
    amtDispositionAdjustmentLine2kDollars: roundCentsToDollars(amtDispositionAdjustmentLine2kCents),
    ordinaryIncomeDollars: roundCentsToDollars(ordinaryIncomeCents),
    schedule1Line8kAdditionDollars: roundCentsToDollars(schedule1Line8kAdditionCents),
    w2ReportedOrdinaryIncomeDollars: roundCentsToDollars(w2ReportedOrdinaryIncomeCents),
    adjustedBasisCents,
    capitalGainOrLossDollars: roundCentsToDollars(capitalGainOrLossCents),
    form8949BoxCategory,
    form8949AdjustmentCodes,
  });

  return {
    iso,
    computed,
    syntheticLot,
    amtPreferenceLine2iCents: ZERO_CENTS,
    amtDispositionAdjustmentLine2kCents,
    schedule1Line8kAdditionCents,
  };
}

/**
 * Computes Form 3921 / `IRC § 422` Incentive Stock Option exercises & dispositions across
 * all `income.isoExercises[]`, emitting Form 6251 Line 2i/2k AMT adjustments, unreported
 * Schedule 1 Line 8k ordinary income, and synthetic Form 8949 lots.
 */
export function computeForm3921IsoTier7(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  _roundingMode: RoundingMode = DEFAULT_ROUNDING_MODE,
  record?: AuditTraceRecorder
): Form3921Tier7Result {
  const rawList = input.income.isoExercises ?? [];
  if (rawList.length === 0) {
    const emptySummary: ComputedForm3921Tier7 = Object.freeze({
      isAttached: false,
      lots: Object.freeze([]),
      totalAmtPreferenceLine2iDollars: ZERO_DOLLARS,
      totalAmtDispositionAdjustmentLine2kDollars: ZERO_DOLLARS,
      totalOrdinaryIncomeDollars: ZERO_DOLLARS,
      schedule1Line8kAdditionDollars: ZERO_DOLLARS,
      totalCapitalGainOrLossDollars: ZERO_DOLLARS,
    });
    return Object.freeze({
      ...emptySummary,
      summary: emptySummary,
      details: Object.freeze([]),
      syntheticForm8949Lots: Object.freeze([]),
      totalAmtPreferenceLine2iCents: ZERO_CENTS,
      totalAmtDispositionAdjustmentLine2kCents: ZERO_CENTS,
      schedule1Line8kAdditionCents: ZERO_CENTS,
    });
  }

  const sorted = [...rawList].sort((a, b) => compareUtf16CodeUnits(a.iso_ref, b.iso_ref));
  const details: Form3921LotComputation[] = [];
  const syntheticForm8949Lots: CapitalAssetLot[] = [];

  let line2iBig = 0n;
  let line2kBig = 0n;
  let ordIncBig = 0n;
  let line8kBig = 0n;
  let totalCapGainDollars: WholeDollars = ZERO_DOLLARS;

  for (const iso of sorted) {
    const d = computeForm3921Lot(iso, input.taxYear);
    details.push(d);
    if (d.syntheticLot !== undefined) {
      syntheticForm8949Lots.push(d.syntheticLot);
    }
    line2iBig += BigInt(d.amtPreferenceLine2iCents);
    line2kBig += BigInt(d.amtDispositionAdjustmentLine2kCents);
    ordIncBig += BigInt(d.computed.ordinaryIncomeDollars);
    line8kBig += BigInt(d.schedule1Line8kAdditionCents);
    totalCapGainDollars = addDollars(totalCapGainDollars, d.computed.capitalGainOrLossDollars);
  }

  const totalAmtPreferenceLine2iCents = centsFromBigInt(line2iBig);
  const totalAmtDispositionAdjustmentLine2kCents = centsFromBigInt(line2kBig);
  const schedule1Line8kAdditionCents = centsFromBigInt(line8kBig);

  const totalAmtPreferenceLine2iDollars = roundCentsToDollars(totalAmtPreferenceLine2iCents);
  const totalAmtDispositionAdjustmentLine2kDollars = roundCentsToDollars(
    totalAmtDispositionAdjustmentLine2kCents
  );
  const totalOrdinaryIncomeDollars = wholeDollarsFromBigInt(ordIncBig);
  const schedule1Line8kAdditionDollars = roundCentsToDollars(schedule1Line8kAdditionCents);

  const summary: ComputedForm3921Tier7 = Object.freeze({
    isAttached: true,
    lots: Object.freeze(details.map((d) => d.computed)),
    totalAmtPreferenceLine2iDollars,
    totalAmtDispositionAdjustmentLine2kDollars,
    totalOrdinaryIncomeDollars,
    schedule1Line8kAdditionDollars,
    totalCapitalGainOrLossDollars: totalCapGainDollars,
  });

  if (record !== undefined) {
    const auth = ruleset.capabilityManifest.forms.F3921.authority;
    if (totalAmtPreferenceLine2iDollars > 0) {
      record(
        createDollarLineTrace({
          lineId: 'f3921.line2iAmtSpread',
          outputDollars: totalAmtPreferenceLine2iDollars,
          inputs: ['income.isoExercises[*]'],
          formulaId: 'irc_56b3_iso_amt_spread',
          authorityRef: withAuthorityLine(auth, 'Form 6251 Line 2i'),
        })
      );
    }
    if (totalAmtDispositionAdjustmentLine2kDollars !== 0) {
      record(
        createDollarLineTrace({
          lineId: 'f3921.line2kAmtBasisAdj',
          outputDollars: totalAmtDispositionAdjustmentLine2kDollars,
          inputs: ['income.isoExercises[*]'],
          formulaId: 'irc_56b3_iso_amt_disposition_basis_reversal',
          authorityRef: withAuthorityLine(auth, 'Form 6251 Line 2k'),
        })
      );
    }
    if (schedule1Line8kAdditionDollars > 0) {
      record(
        createDollarLineTrace({
          lineId: 'f3921.sch1Line8k',
          outputDollars: schedule1Line8kAdditionDollars,
          inputs: ['income.isoExercises[*]'],
          formulaId: 'irc_422_disqualifying_unreported_ordinary_income',
          authorityRef: withAuthorityLine(auth, 'Schedule 1 Line 8k'),
        })
      );
    }
  }

  return Object.freeze({
    ...summary,
    summary,
    details: Object.freeze(details),
    syntheticForm8949Lots: Object.freeze(syntheticForm8949Lots),
    totalAmtPreferenceLine2iCents,
    totalAmtDispositionAdjustmentLine2kCents,
    schedule1Line8kAdditionCents,
  });
}
