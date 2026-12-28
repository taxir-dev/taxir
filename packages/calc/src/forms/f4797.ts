import type {
  Cents,
  ComputedForm4797DispositionTier5,
  ComputedForm4797Tier5,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addDollars,
  centsFromBigInt,
  compareUtf16CodeUnits,
  getRuleset,
  maxDollars,
  minDollars,
  roundCentsToDollars,
  roundRationalHalfUp,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';

/** Input parameters for `computeForm4797Tier5`. */
export interface Form4797Tier5Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  /** Optional Schedule K-1 IRC § 1231 gains/losses flowing directly to Form 4797 Part I Line 7. */
  readonly k1Sec1231Items?: readonly {
    readonly k1_ref: string;
    readonly isPassiveActivityInd: boolean;
    readonly netSec1231GainCents: Cents;
  }[];
  readonly record?: AuditTraceRecorder;
}

/**
 * Computes Form 4797 Sales of Business Property (`IRC §§ 1231, 1245, 1250, 1411`):
 * - Part III ordinary depreciation recapture (`§ 1245` up to gain, `§ 1250` excess over SL)
 * - Part I `§ 1231` netting and 5-year lookback recapture (`Line 8`), reducing Unrecaptured § 1250 first
 * - Part II ordinary gain/loss (`Line 18b` → `Schedule 1 Line 4`)
 * - Net `§ 1231` LTCG (`Line 9`) and Unrecaptured `§ 1250` (`Line 19`) flowing to `Schedule D`
 * - Exact `niitForm8960AdjustmentDollars` excluding active § 1231 LTCG and including passive Part II ordinary items.
 */
export function computeForm4797Tier5(params: Form4797Tier5Params): ComputedForm4797Tier5 {
  const { input, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const slice = input.businessPropertySales4797;
  const k1Sec1231Items = (params.k1Sec1231Items ?? []).filter((i) => i.netSec1231GainCents !== 0);

  if ((slice === undefined || slice.dispositions.length === 0) && k1Sec1231Items.length === 0) {
    return Object.freeze({
      isAttached: false,
      dispositions: Object.freeze([]),
      partIGrossSec1231GainOrLossLine7Dollars: ZERO_DOLLARS,
      partIPrior5YearLossRecaptureLine8Dollars: ZERO_DOLLARS,
      partINetLongTermCapitalGainLine9Dollars: ZERO_DOLLARS,
      partIIShortTermAndOrdinaryLine10Dollars: ZERO_DOLLARS,
      partIINetSec1231LossLine11Dollars: ZERO_DOLLARS,
      partIILookbackRecaptureLine12Dollars: ZERO_DOLLARS,
      partIIIRecaptureOrdinaryLine13Dollars: ZERO_DOLLARS,
      partIITotalOrdinaryGainOrLossLine18bDollars: ZERO_DOLLARS,
      unrecapturedSec1250GainToScheduleDLine19Dollars: ZERO_DOLLARS,
      niitForm8960AdjustmentDollars: ZERO_DOLLARS,
    });
  }

  const sortedDispositions = [...(slice?.dispositions ?? [])].sort((a, b) =>
    compareUtf16CodeUnits(a.prop_disp_ref, b.prop_disp_ref)
  );

  const computedDispositions: ComputedForm4797DispositionTier5[] = [];
  let partIGrossSec1231GainOrLossLine7Dollars = ZERO_DOLLARS;
  let partIIShortTermAndOrdinaryLine10Dollars = ZERO_DOLLARS;
  let partIIIRecaptureOrdinaryLine13Dollars = ZERO_DOLLARS;
  let totalRawUnrecapturedSec1250Dollars = ZERO_DOLLARS;

  let passivePartIIOrdinaryAndRecaptureDollars = ZERO_DOLLARS;
  let passiveSec1231NetBig = 0n;
  let passivePositiveSec1231Big = 0n;
  let totalPositiveSec1231Big = 0n;
  let activePositiveSec1231Big = 0n;

  for (const disp of sortedDispositions) {
    const depAllowedBig = BigInt(disp.depreciationAllowedOrAllowableCents);
    const costBig = BigInt(disp.costOrOtherBasisCents);
    const adjBasisBig = costBig > depAllowedBig ? costBig - depAllowedBig : 0n;
    const netProceedsBig = BigInt(disp.grossSalesPriceCents) - BigInt(disp.expenseOfSaleCents);
    const realizedBig = netProceedsBig - adjBasisBig;

    const adjustedBasisDollars = roundCentsToDollars(centsFromBigInt(adjBasisBig));
    const realizedGainOrLossDollars = roundCentsToDollars(centsFromBigInt(realizedBig));

    let ordinaryRecaptureCentsBig = 0n;
    let partIOrdinaryCentsBig = 0n;
    let sec1231CentsBig = 0n;
    let rawUnrecapturedSec1250CentsBig = 0n;

    if (disp.propertyClass === 'ORDINARY_BUSINESS' || !disp.heldMoreThanOneYearInd) {
      partIOrdinaryCentsBig = realizedBig;
    } else if (disp.propertyClass === 'SEC_1245_PERSONAL' && realizedBig > 0n) {
      ordinaryRecaptureCentsBig = realizedBig < depAllowedBig ? realizedBig : depAllowedBig;
      sec1231CentsBig = realizedBig - ordinaryRecaptureCentsBig;
    } else if (disp.propertyClass === 'SEC_1250_REAL' && realizedBig > 0n) {
      const excessOverSlBig = BigInt(disp.sec1250AdditionalDepreciationOverSlCents);
      const cappedExcess = excessOverSlBig < depAllowedBig ? excessOverSlBig : depAllowedBig;
      ordinaryRecaptureCentsBig = realizedBig < cappedExcess ? realizedBig : cappedExcess;
      sec1231CentsBig = realizedBig - ordinaryRecaptureCentsBig;
      const straightLineDepBig = depAllowedBig - cappedExcess;
      rawUnrecapturedSec1250CentsBig =
        sec1231CentsBig < straightLineDepBig ? sec1231CentsBig : straightLineDepBig;
    } else {
      sec1231CentsBig = realizedBig;
    }

    const ordinaryRecaptureLine13Dollars = roundCentsToDollars(
      centsFromBigInt(ordinaryRecaptureCentsBig)
    );
    const partIOrdinaryLine10Dollars = roundCentsToDollars(centsFromBigInt(partIOrdinaryCentsBig));
    const sec1231GainOrLossToPartIDollars = roundCentsToDollars(centsFromBigInt(sec1231CentsBig));
    const rawUnrecapturedSec1250Dollars = roundCentsToDollars(
      centsFromBigInt(rawUnrecapturedSec1250CentsBig)
    );

    partIGrossSec1231GainOrLossLine7Dollars = addDollars(
      partIGrossSec1231GainOrLossLine7Dollars,
      sec1231GainOrLossToPartIDollars
    );
    partIIShortTermAndOrdinaryLine10Dollars = addDollars(
      partIIShortTermAndOrdinaryLine10Dollars,
      partIOrdinaryLine10Dollars
    );
    partIIIRecaptureOrdinaryLine13Dollars = addDollars(
      partIIIRecaptureOrdinaryLine13Dollars,
      ordinaryRecaptureLine13Dollars
    );
    totalRawUnrecapturedSec1250Dollars = addDollars(
      totalRawUnrecapturedSec1250Dollars,
      rawUnrecapturedSec1250Dollars
    );

    if (disp.isPassiveActivityInd) {
      passivePartIIOrdinaryAndRecaptureDollars = addDollars(
        passivePartIIOrdinaryAndRecaptureDollars,
        partIOrdinaryLine10Dollars,
        ordinaryRecaptureLine13Dollars
      );
      passiveSec1231NetBig += BigInt(sec1231GainOrLossToPartIDollars);
    }
    if (sec1231GainOrLossToPartIDollars > 0) {
      totalPositiveSec1231Big += BigInt(sec1231GainOrLossToPartIDollars);
      if (disp.isPassiveActivityInd) {
        passivePositiveSec1231Big += BigInt(sec1231GainOrLossToPartIDollars);
      } else {
        activePositiveSec1231Big += BigInt(sec1231GainOrLossToPartIDollars);
      }
    }

    computedDispositions.push(
      Object.freeze({
        prop_disp_ref: disp.prop_disp_ref,
        propertyClass: disp.propertyClass,
        heldMoreThanOneYearInd: disp.heldMoreThanOneYearInd,
        isPassiveActivityInd: disp.isPassiveActivityInd,
        adjustedBasisDollars,
        realizedGainOrLossDollars,
        ordinaryRecaptureLine13Dollars,
        partIOrdinaryLine10Dollars,
        sec1231GainOrLossToPartIDollars,
        rawUnrecapturedSec1250Dollars,
      })
    );
  }

  const sortedK1Sec1231 = [...k1Sec1231Items].sort((a, b) =>
    compareUtf16CodeUnits(a.k1_ref, b.k1_ref)
  );
  for (const item of sortedK1Sec1231) {
    const sec1231Dollars = roundCentsToDollars(item.netSec1231GainCents);
    partIGrossSec1231GainOrLossLine7Dollars = addDollars(
      partIGrossSec1231GainOrLossLine7Dollars,
      sec1231Dollars
    );
    if (item.isPassiveActivityInd) {
      passiveSec1231NetBig += BigInt(sec1231Dollars);
    }
    if (sec1231Dollars > 0) {
      totalPositiveSec1231Big += BigInt(sec1231Dollars);
      if (item.isPassiveActivityInd) {
        passivePositiveSec1231Big += BigInt(sec1231Dollars);
      } else {
        activePositiveSec1231Big += BigInt(sec1231Dollars);
      }
    }
  }

  const prior5YearLossesDollars = roundCentsToDollars(
    slice?.prior5YearNonrecapturedSec1231LossesCents ?? ZERO_CENTS
  );

  let partIPrior5YearLossRecaptureLine8Dollars = ZERO_DOLLARS;
  let partINetLongTermCapitalGainLine9Dollars = ZERO_DOLLARS;
  let partIINetSec1231LossLine11Dollars = ZERO_DOLLARS;
  let partIILookbackRecaptureLine12Dollars = ZERO_DOLLARS;
  let unrecapturedSec1250GainToScheduleDLine19Dollars = ZERO_DOLLARS;

  if (partIGrossSec1231GainOrLossLine7Dollars < 0) {
    partIINetSec1231LossLine11Dollars = partIGrossSec1231GainOrLossLine7Dollars;
  } else if (partIGrossSec1231GainOrLossLine7Dollars > 0) {
    partIPrior5YearLossRecaptureLine8Dollars = minDollars(
      partIGrossSec1231GainOrLossLine7Dollars,
      prior5YearLossesDollars
    );
    partIILookbackRecaptureLine12Dollars = partIPrior5YearLossRecaptureLine8Dollars;
    partINetLongTermCapitalGainLine9Dollars = subDollars(
      partIGrossSec1231GainOrLossLine7Dollars,
      partIPrior5YearLossRecaptureLine8Dollars
    );
    // IRC § 1(h) / Pub. 544: 5-year § 1231(c) lookback recaptures Unrecaptured § 1250 gain FIRST.
    const remainingUnrecaptured1250 = maxDollars(
      ZERO_DOLLARS,
      subDollars(totalRawUnrecapturedSec1250Dollars, partIPrior5YearLossRecaptureLine8Dollars)
    );
    unrecapturedSec1250GainToScheduleDLine19Dollars = minDollars(
      partINetLongTermCapitalGainLine9Dollars,
      remainingUnrecaptured1250
    );
  }

  const partIITotalOrdinaryGainOrLossLine18bDollars = addDollars(
    partIIShortTermAndOrdinaryLine10Dollars,
    partIINetSec1231LossLine11Dollars,
    partIILookbackRecaptureLine12Dollars,
    partIIIRecaptureOrdinaryLine13Dollars
  );

  // Exclude active § 1231 LTCG (already carried into Schedule D / Line 7a) from Form 8960 NII,
  // and include passive Part II ordinary gains/losses, passive § 1231 net loss (Line 11),
  // passive share of 5-yr lookback recapture (Line 12), and recapture that bypassed Schedule D.
  const activeSec1231LtcgToExcludeDollars =
    partINetLongTermCapitalGainLine9Dollars > 0 &&
    totalPositiveSec1231Big > 0n &&
    activePositiveSec1231Big > 0n
      ? wholeDollarsFromBigInt(
          roundRationalHalfUp(
            BigInt(partINetLongTermCapitalGainLine9Dollars) * activePositiveSec1231Big,
            totalPositiveSec1231Big
          )
        )
      : ZERO_DOLLARS;

  const passiveSec1231LossLine11Dollars =
    partIINetSec1231LossLine11Dollars < 0 && passiveSec1231NetBig < 0n
      ? maxDollars(partIINetSec1231LossLine11Dollars, wholeDollarsFromBigInt(passiveSec1231NetBig))
      : ZERO_DOLLARS;

  const passiveLookbackRecaptureLine12Dollars =
    partIILookbackRecaptureLine12Dollars > 0 &&
    totalPositiveSec1231Big > 0n &&
    passivePositiveSec1231Big > 0n
      ? wholeDollarsFromBigInt(
          roundRationalHalfUp(
            BigInt(partIILookbackRecaptureLine12Dollars) * passivePositiveSec1231Big,
            totalPositiveSec1231Big
          )
        )
      : ZERO_DOLLARS;

  const niitForm8960AdjustmentDollars = subDollars(
    addDollars(
      passivePartIIOrdinaryAndRecaptureDollars,
      passiveSec1231LossLine11Dollars,
      passiveLookbackRecaptureLine12Dollars
    ),
    activeSec1231LtcgToExcludeDollars
  );

  if (record !== undefined) {
    const f4797Auth = ruleset.capabilityManifest.forms.F4797.authority;
    record(
      createDollarLineTrace({
        lineId: 'f4797.line18b',
        outputDollars: partIITotalOrdinaryGainOrLossLine18bDollars,
        inputs: ['businessPropertySales4797.dispositions[*]'],
        formulaId: 'f4797_part_ii_ordinary_gain_or_loss',
        authorityRef: withAuthorityLine(f4797Auth, 'Form 4797 Line 18b / Schedule 1 Line 4'),
      })
    );
    if (partINetLongTermCapitalGainLine9Dollars > 0) {
      record(
        createDollarLineTrace({
          lineId: 'f4797.line9',
          outputDollars: partINetLongTermCapitalGainLine9Dollars,
          inputs: ['businessPropertySales4797.dispositions[*]'],
          formulaId: 'f4797_sec1231_net_ltcg_to_schedule_d',
          authorityRef: withAuthorityLine(f4797Auth, 'Form 4797 Line 9 / Schedule D Line 11'),
        })
      );
    }
  }

  return Object.freeze({
    isAttached: true,
    dispositions: Object.freeze(computedDispositions),
    partIGrossSec1231GainOrLossLine7Dollars,
    partIPrior5YearLossRecaptureLine8Dollars,
    partINetLongTermCapitalGainLine9Dollars,
    partIIShortTermAndOrdinaryLine10Dollars,
    partIINetSec1231LossLine11Dollars,
    partIILookbackRecaptureLine12Dollars,
    partIIIRecaptureOrdinaryLine13Dollars,
    partIITotalOrdinaryGainOrLossLine18bDollars,
    unrecapturedSec1250GainToScheduleDLine19Dollars,
    niitForm8960AdjustmentDollars,
  });
}
