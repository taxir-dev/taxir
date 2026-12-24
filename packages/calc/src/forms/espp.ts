import type {
  CapitalAssetLot,
  CapitalGainTerm,
  Cents,
  ComputedEsppDispositionLot,
  ComputedEsppSummaryTier1,
  EsppDisposition,
  EsppDispositionType,
  Form8949BoxCategory,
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
  centsFromBigInt,
  compareUtf16CodeUnits,
  getRuleset,
  maxCents,
  minCents,
  roundCentsToDollars,
  subCents,
} from '@taxir/core';
import { createRoundedLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';

const SHARES_MICROS_DEN = 1_000_000n;
const SHARES_MICROS_HALF = 500_000n;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Adds a whole number of calendar years to an ISO `YYYY-MM-DD` date string.
 * Clamps Feb 29 to Feb 28 when the target year is not a leap year so strict
 * `dateSold > cutoff` holding-period comparisons match IRS Rev. Rul. 66-7.
 */
export function addCalendarYearsIso(isoDate: string, years: number): string {
  const match = ISO_DATE_RE.exec(isoDate);
  if (match === null) {
    throw new RangeError(`Expected ISO YYYY-MM-DD date, received ${JSON.stringify(isoDate)}`);
  }
  const targetYear = Number.parseInt(match[1]!, 10) + years;
  const month = Number.parseInt(match[2]!, 10);
  let day = Number.parseInt(match[3]!, 10);
  if (month === 2 && day === 29 && !isLeapYear(targetYear)) {
    day = 28;
  }
  const yyyy = String(targetYear).padStart(4, '0');
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Multiplies a per-share amount in integer `Cents` by a micro-share quantity
 * (`1_000_000` = `1.000000` share) using exact `BigInt` arithmetic and symmetric
 * `HALF_UP` rounding to whole cents.
 */
export function multiplyPerShareCentsByMicroShares(
  perShareCents: Cents,
  sharesMicros: number
): Cents {
  const prod = BigInt(perShareCents) * BigInt(sharesMicros);
  const absProd = prod < 0n ? -prod : prod;
  const absRounded = (absProd + SHARES_MICROS_HALF) / SHARES_MICROS_DEN;
  return centsFromBigInt(prod < 0n ? -absRounded : absRounded);
}

/** Detailed per-lot ESPP computation including synthesized Form 8949 reconciliation lot. */
export interface EsppDispositionComputation {
  readonly disposition: EsppDisposition;
  readonly computed: ComputedEsppDispositionLot;
  readonly syntheticLot: CapitalAssetLot;
}

/** Full ESPP Tier 1 calculation output including synthesized Form 8949 lots. */
export interface EsppTier1Result extends ComputedEsppSummaryTier1 {
  readonly summary: ComputedEsppSummaryTier1;
  readonly details: readonly EsppDispositionComputation[];
  readonly syntheticForm8949Lots: readonly CapitalAssetLot[];
}

/**
 * Computes IRC § 423(c) / § 421(b) ordinary income, adjusted basis, holding-period
 * classification, and Form 8949 Code `B` / `W` reconciliation for a single Form 3922 lot.
 */
export function computeEsppDispositionLot(
  disp: EsppDisposition,
  ruleset: TaxYearRuleset
): EsppDispositionComputation {
  const esppRules = ruleset.espp;
  const transferDate = disp.dateLegalTitleTransferred ?? disp.dateOptionExercised;
  const grantCutoff = addCalendarYearsIso(
    disp.dateOptionGranted,
    esppRules.qualifyingGrantHoldingYears.value
  );
  const transferCutoff = addCalendarYearsIso(
    transferDate,
    esppRules.qualifyingTransferHoldingYears.value
  );

  // Strictly greater than: selling ON the 2-yr or 1-yr anniversary is disqualifying.
  const isQualifying = disp.dateSold > grantCutoff && disp.dateSold > transferCutoff;
  const dispositionType: EsppDispositionType = isQualifying ? 'QUALIFYING' : 'DISQUALIFYING';

  const exerciseCutoff = addCalendarYearsIso(
    disp.dateOptionExercised,
    esppRules.qualifyingTransferHoldingYears.value
  );
  const term: CapitalGainTerm =
    isQualifying || disp.dateSold > exerciseCutoff ? 'LONG_TERM' : 'SHORT_TERM';

  const purchaseCostCents = multiplyPerShareCentsByMicroShares(
    disp.exercisePricePerShareCents,
    disp.sharesSoldMicros
  );

  let ordinaryIncomeCents: Cents;
  if (isQualifying) {
    const grantOptionPrice =
      disp.box8GrantDateExercisePricePerShareCents ?? disp.exercisePricePerShareCents;
    const grantDiscountPerShare = maxCents(
      ZERO_CENTS,
      subCents(disp.grantDateFmvPerShareCents, grantOptionPrice)
    );
    const grantDiscountTotalCents = multiplyPerShareCentsByMicroShares(
      grantDiscountPerShare,
      disp.sharesSoldMicros
    );
    const actualGainCents = maxCents(ZERO_CENTS, subCents(disp.proceedsCents, purchaseCostCents));
    ordinaryIncomeCents = minCents(actualGainCents, grantDiscountTotalCents);
  } else {
    const exerciseSpreadPerShare = maxCents(
      ZERO_CENTS,
      subCents(disp.exerciseDateFmvPerShareCents, disp.exercisePricePerShareCents)
    );
    ordinaryIncomeCents = multiplyPerShareCentsByMicroShares(
      exerciseSpreadPerShare,
      disp.sharesSoldMicros
    );
  }

  const adjustedBasisCents = addCents(purchaseCostCents, ordinaryIncomeCents);
  const w2ReportedOrdinaryIncomeCents = disp.ordinaryIncomeIncludedInW2Box1Ind
    ? ordinaryIncomeCents
    : ZERO_CENTS;
  const schedule1Line8kAdditionCents = disp.ordinaryIncomeIncludedInW2Box1Ind
    ? ZERO_CENTS
    : ordinaryIncomeCents;

  let form8949BoxCategory: Form8949BoxCategory;
  if (!disp.receivedForm1099BInd) {
    form8949BoxCategory = term === 'SHORT_TERM' ? 'C' : 'F';
  } else if (disp.basisReportedToIrsInd) {
    form8949BoxCategory = term === 'SHORT_TERM' ? 'A' : 'D';
  } else {
    form8949BoxCategory = term === 'SHORT_TERM' ? 'B' : 'E';
  }

  const codeSet = new Set<string>();
  let adjustmentSum = 0n;
  let form8949ReportedBasisCents: Cents;

  if (form8949BoxCategory === 'A' || form8949BoxCategory === 'D') {
    form8949ReportedBasisCents = disp.reported1099BCostBasisCents ?? purchaseCostCents;
    const basisDiff = BigInt(form8949ReportedBasisCents) - BigInt(adjustedBasisCents);
    if (basisDiff !== 0n) {
      codeSet.add('B');
      adjustmentSum += basisDiff;
    }
  } else if (form8949BoxCategory === 'B' || form8949BoxCategory === 'E') {
    form8949ReportedBasisCents = adjustedBasisCents;
    if (
      disp.reported1099BCostBasisCents !== undefined &&
      disp.reported1099BCostBasisCents !== adjustedBasisCents
    ) {
      codeSet.add('B');
    }
  } else {
    form8949ReportedBasisCents = adjustedBasisCents;
  }

  if (disp.washSaleDisallowedCents > 0) {
    codeSet.add('W');
    adjustmentSum += BigInt(disp.washSaleDisallowedCents);
  }

  const form8949AdjustmentCodes = Object.freeze(
    Array.from(codeSet).sort(compareUtf16CodeUnits)
  );
  const form8949AdjustmentAmtCents = centsFromBigInt(adjustmentSum);
  const capitalGainOrLossCents = centsFromBigInt(
    BigInt(disp.proceedsCents) - BigInt(form8949ReportedBasisCents) + adjustmentSum
  );

  const computed: ComputedEsppDispositionLot = Object.freeze({
    espp_ref: disp.espp_ref,
    dispositionType,
    term,
    form8949BoxCategory,
    purchaseCostCents,
    ordinaryIncomeCents,
    w2ReportedOrdinaryIncomeCents,
    schedule1Line8kAdditionCents,
    adjustedBasisCents,
    form8949ReportedBasisCents,
    form8949AdjustmentCodes,
    form8949AdjustmentAmtCents,
    capitalGainOrLossCents,
    ordinaryIncomeDollars: roundCentsToDollars(ordinaryIncomeCents),
    capitalGainOrLossDollars: roundCentsToDollars(capitalGainOrLossCents),
  });

  const syntheticLot: CapitalAssetLot = Object.freeze({
    lot_ref: disp.espp_ref as unknown as LotRef,
    ...(disp.payer_ref !== undefined ? { payer_ref: disp.payer_ref } : {}),
    owner: disp.owner,
    boxCategory: form8949BoxCategory,
    term,
    assetClass: 'equity' as const,
    securitySymbolOrDesc:
      disp.securitySymbolOrDesc !== undefined
        ? `${disp.securitySymbolOrDesc} (ESPP)`
        : `ESPP (${disp.espp_ref})`,
    dateAcquired: disp.dateOptionExercised,
    dateSold: disp.dateSold,
    isVariousAcquiredDtInd: false,
    proceedsCents: disp.proceedsCents,
    costBasisCents: form8949ReportedBasisCents,
    adjustmentCodes: [...form8949AdjustmentCodes],
    adjustmentAmtCents: form8949AdjustmentAmtCents,
    unrecapturedSec1250GainCents: ZERO_CENTS,
    collectibles28PctGainCents: ZERO_CENTS,
  });

  return Object.freeze({
    disposition: disp,
    computed,
    syntheticLot,
  });
}

/**
 * Compiles `income.esppDispositions` into exact IRC § 423 ordinary-income totals,
 * Schedule 1 Line 8k unreported stock-option income, and synthesized Form 8949 lots.
 */
export function computeEsppTier1(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear),
  roundingMode: RoundingMode = DEFAULT_ROUNDING_MODE,
  record?: AuditTraceRecorder
): EsppTier1Result {
  const rawDispositions = input.income.esppDispositions ?? [];
  const sorted = [...rawDispositions].sort((a, b) =>
    compareUtf16CodeUnits(a.espp_ref, b.espp_ref)
  );

  const details: EsppDispositionComputation[] = [];
  const dispositions: ComputedEsppDispositionLot[] = [];
  const syntheticForm8949Lots: CapitalAssetLot[] = [];

  for (const disp of sorted) {
    const result = computeEsppDispositionLot(disp, ruleset);
    details.push(result);
    dispositions.push(result.computed);
    syntheticForm8949Lots.push(result.syntheticLot);

    if (record !== undefined) {
      record(
        createRoundedLineTrace({
          lineId: `espp.${disp.espp_ref}.ordinaryIncome`,
          rawValueCents: result.computed.ordinaryIncomeCents,
          outputDollars: result.computed.ordinaryIncomeDollars,
          inputs: [
            `income.esppDispositions[${disp.espp_ref}].grantDateFmvPerShareCents`,
            `income.esppDispositions[${disp.espp_ref}].exerciseDateFmvPerShareCents`,
            `income.esppDispositions[${disp.espp_ref}].exercisePricePerShareCents`,
            `income.esppDispositions[${disp.espp_ref}].sharesSoldMicros`,
            `income.esppDispositions[${disp.espp_ref}].proceedsCents`,
          ],
          formulaId:
            result.computed.dispositionType === 'QUALIFYING'
              ? 'irc_423c_espp_qualifying_ordinary_income'
              : 'irc_421b_espp_disqualifying_ordinary_income',
          authorityRef: ruleset.espp.qualifyingGrantHoldingYears.authority,
        })
      );
      record(
        createRoundedLineTrace({
          lineId: `espp.${disp.espp_ref}.adjustedBasis`,
          rawValueCents: result.computed.adjustedBasisCents,
          outputDollars: roundCentsToDollars(result.computed.adjustedBasisCents),
          inputs: [
            `income.esppDispositions[${disp.espp_ref}].exercisePricePerShareCents`,
            `espp.${disp.espp_ref}.ordinaryIncome`,
          ],
          formulaId: 'espp_adjusted_basis_purchase_plus_ordinary_income',
          authorityRef: ruleset.espp.form8949CodeBAuthority,
        })
      );
    }
  }

  const totalOrdinary = aggregateCentsForLine(
    dispositions.map((d) => d.ordinaryIncomeCents),
    roundingMode
  );
  const w2Ordinary = aggregateCentsForLine(
    dispositions.map((d) => d.w2ReportedOrdinaryIncomeCents),
    roundingMode
  );
  const line8k = aggregateCentsForLine(
    dispositions.map((d) => d.schedule1Line8kAdditionCents),
    roundingMode
  );
  const totalCapGain = aggregateCentsForLine(
    dispositions.map((d) => d.capitalGainOrLossCents),
    roundingMode
  );

  const schedule1Line8kStockOptionsDollars: WholeDollars =
    dispositions.length > 0 ? line8k.outputDollars : ZERO_DOLLARS;

  if (record !== undefined && schedule1Line8kStockOptionsDollars > 0) {
    record(
      createRoundedLineTrace({
        lineId: 'sch1.line8k',
        rawValueCents: line8k.rawValueCents,
        outputDollars: schedule1Line8kStockOptionsDollars,
        inputs: ['income.esppDispositions[*].ordinaryIncomeIncludedInW2Box1Ind'],
        formulaId: `aggregate(${roundingMode})`,
        authorityRef: withAuthorityLine(
          ruleset.espp.schedule1Line8kAuthority,
          'Schedule 1 Line 8k'
        ),
      })
    );
  }

  const summary: ComputedEsppSummaryTier1 = Object.freeze({
    isAttached: dispositions.length > 0,
    dispositions: Object.freeze(dispositions),
    totalOrdinaryIncomeDollars: dispositions.length > 0 ? totalOrdinary.outputDollars : ZERO_DOLLARS,
    w2ReportedOrdinaryIncomeDollars: dispositions.length > 0 ? w2Ordinary.outputDollars : ZERO_DOLLARS,
    schedule1Line8kStockOptionsDollars,
    totalCapitalGainOrLossDollars:
      dispositions.length > 0 ? totalCapGain.outputDollars : ZERO_DOLLARS,
  });

  return Object.freeze({
    isAttached: summary.isAttached,
    dispositions: summary.dispositions,
    totalOrdinaryIncomeDollars: summary.totalOrdinaryIncomeDollars,
    w2ReportedOrdinaryIncomeDollars: summary.w2ReportedOrdinaryIncomeDollars,
    schedule1Line8kStockOptionsDollars: summary.schedule1Line8kStockOptionsDollars,
    totalCapitalGainOrLossDollars: summary.totalCapitalGainOrLossDollars,
    summary,
    details: Object.freeze(details),
    syntheticForm8949Lots: Object.freeze(syntheticForm8949Lots),
  });
}
