import type {
  AuditTraceEntry,
  AuthorityRef,
  Cents,
  FilingStatus,
  Rational,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_DOLLARS,
  addDollars,
  addRational,
  centsFromBigInt,
  maxDollars,
  minDollars,
  rational,
  roundRationalHalfUp,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import {
  createDollarLineTrace,
  createRoundedLineTrace,
  withAuthorityLine,
} from '../engine/audit-trace.js';
import { type RegularTaxResult, computeRegularTax } from '../engine/tax-table.js';

/** Inputs for the official 47-line IRS Schedule D Tax Worksheet. */
export interface ScheduleDTaxWorksheetInput {
  readonly taxableIncomeDollars: WholeDollars;
  readonly qualifiedDividendsDollars: WholeDollars;
  readonly scheduleDLine15Dollars: WholeDollars;
  readonly scheduleDLine16Dollars: WholeDollars;
  readonly scheduleDLine18Dollars: WholeDollars;
  readonly scheduleDLine19Dollars: WholeDollars;
  readonly form4952Line4gDollars?: WholeDollars;
  readonly form4952Line4eDollars?: WholeDollars;
  readonly filingStatus: FilingStatus;
  readonly ruleset: TaxYearRuleset;
}

/** Complete line-by-line output of the official IRS Schedule D Tax Worksheet (Lines 1–47). */
export interface ScheduleDTaxWorksheetResult {
  readonly line1TaxableIncome: WholeDollars;
  readonly line2QualifiedDividends: WholeDollars;
  readonly line3Form4952Line4g: WholeDollars;
  readonly line4Form4952Line4e: WholeDollars;
  readonly line5Net4952Excess: WholeDollars;
  readonly line6EligibleQualifiedDividends: WholeDollars;
  readonly line7MinSchD15And16: WholeDollars;
  readonly line8Min4952Lines3And4: WholeDollars;
  readonly line9EligibleNetCapitalGain: WholeDollars;
  readonly line10TotalPreferentialIncome: WholeDollars;
  readonly line11Total25And28PctGains: WholeDollars;
  readonly line12MinLine9Line11: WholeDollars;
  readonly line13Zero15Or20PctPool: WholeDollars;
  readonly line14TaxableMinusPool: WholeDollars;
  readonly line15ZeroRateCeiling: WholeDollars;
  readonly line16MinLine1Line15: WholeDollars;
  readonly line17MinLine14Line16: WholeDollars;
  readonly line18TaxableMinusAllPref: WholeDollars;
  readonly line19Below25PctThreshold: WholeDollars;
  readonly line20MinLine14Line19: WholeDollars;
  readonly line21OrdinaryIncomeTaxBase: WholeDollars;
  readonly line22TaxedAt0Pct: WholeDollars;
  readonly line23MinLine1Line13: WholeDollars;
  readonly line24Line22Copy: WholeDollars;
  readonly line25RemainingAbove0Pct: WholeDollars;
  readonly line26FifteenRateCeiling: WholeDollars;
  readonly line27MinLine1Line26: WholeDollars;
  readonly line28Line21PlusLine22: WholeDollars;
  readonly line29RoomAt15Pct: WholeDollars;
  readonly line30TaxedAt15Pct: WholeDollars;
  readonly line31TaxAt15PctExact: Rational;
  readonly line32Line24PlusLine30: WholeDollars;
  readonly line33TaxedAt20Pct: WholeDollars;
  readonly line34TaxAt20PctExact: Rational;
  readonly line35MinLine9SchD19: WholeDollars;
  readonly line36Line10PlusLine21: WholeDollars;
  readonly line37Line1Copy: WholeDollars;
  readonly line38ExcessLine36Over37: WholeDollars;
  readonly line39TaxedAt25PctSec1250: WholeDollars;
  readonly line40TaxAt25PctExact: Rational;
  readonly line41StackedBefore28Pct: WholeDollars;
  readonly line42TaxedAt28PctCollectibles: WholeDollars;
  readonly line43TaxAt28PctExact: Rational;
  readonly line44OrdinaryTaxResult: RegularTaxResult;
  readonly line45WorksheetTaxExact: Rational;
  readonly line45WorksheetTaxDollars: WholeDollars;
  readonly line46RegularTaxAllIncomeResult: RegularTaxResult;
  readonly line47FinalTaxDollars: WholeDollars;
  readonly finalTaxRawCents: Cents;
  readonly authorityRef: AuthorityRef;
  readonly auditTrace: readonly AuditTraceEntry[];
}

/**
 * Resolves the IRS Schedule D Tax Worksheet Line 19 threshold (the top of the highest ordinary
 * tax bracket strictly below the 25% unrecaptured § 1250 rate, i.e., the 24% bracket ceiling)
 * directly from `ruleset.ordinaryBrackets[filingStatus]`.
 */
export function getScheduleDWorksheetLine19Threshold(
  filingStatus: FilingStatus,
  ruleset: TaxYearRuleset
): WholeDollars {
  const sec1250RateBps = ruleset.capitalGains.unrecapturedSec1250RateBps.value;
  let threshold = ZERO_DOLLARS;
  for (const step of ruleset.ordinaryBrackets[filingStatus]) {
    if (step.rateBps < sec1250RateBps && step.maxDollars !== null && step.maxDollars > threshold) {
      threshold = step.maxDollars;
    }
  }
  return threshold;
}

/**
 * Evaluates the official 47-line IRS Schedule D Tax Worksheet in exact `BigInt` rationals,
 * supporting `0% / 15% / 20%` qualified dividends & regular LTCG, `25%` unrecaptured § 1250
 * gain, and `28%` collectibles / § 1202 gain, invoking `computeRegularTax` (`< $100k` Tax Table
 * vs `>= $100k` Tax Computation Worksheet) on Line 44 and Line 46.
 */
export function computeScheduleDTaxWorksheet(
  input: ScheduleDTaxWorksheetInput
): ScheduleDTaxWorksheetResult {
  const { filingStatus, ruleset } = input;
  const qdcgtwThresholds = ruleset.qdcgtw[filingStatus];
  const schDAuth = ruleset.capitalGains.unrecapturedSec1250RateBps.authority;

  const line1TaxableIncome = maxDollars(ZERO_DOLLARS, input.taxableIncomeDollars);
  const line2QualifiedDividends = maxDollars(ZERO_DOLLARS, input.qualifiedDividendsDollars);
  const line3Form4952Line4g = maxDollars(ZERO_DOLLARS, input.form4952Line4gDollars ?? ZERO_DOLLARS);
  const line4Form4952Line4e = maxDollars(ZERO_DOLLARS, input.form4952Line4eDollars ?? ZERO_DOLLARS);

  // Lines 5-13: isolate eligible qualified dividends, net capital gain, and 0%/15%/20% pool
  const line5Net4952Excess = maxDollars(
    ZERO_DOLLARS,
    subDollars(line3Form4952Line4g, line4Form4952Line4e)
  );
  const line6EligibleQualifiedDividends = maxDollars(
    ZERO_DOLLARS,
    subDollars(line2QualifiedDividends, line5Net4952Excess)
  );

  const posSchD15 = maxDollars(ZERO_DOLLARS, input.scheduleDLine15Dollars);
  const posSchD16 = maxDollars(ZERO_DOLLARS, input.scheduleDLine16Dollars);
  const line7MinSchD15And16 = minDollars(posSchD15, posSchD16);
  const line8Min4952Lines3And4 = minDollars(line3Form4952Line4g, line4Form4952Line4e);
  const line9EligibleNetCapitalGain = maxDollars(
    ZERO_DOLLARS,
    subDollars(line7MinSchD15And16, line8Min4952Lines3And4)
  );

  const line10TotalPreferentialIncome = addDollars(
    line6EligibleQualifiedDividends,
    line9EligibleNetCapitalGain
  );

  const posSchD18 = maxDollars(ZERO_DOLLARS, input.scheduleDLine18Dollars);
  const posSchD19 = maxDollars(ZERO_DOLLARS, input.scheduleDLine19Dollars);
  const line11Total25And28PctGains = addDollars(posSchD18, posSchD19);
  const line12MinLine9Line11 = minDollars(line9EligibleNetCapitalGain, line11Total25And28PctGains);
  const line13Zero15Or20PctPool = maxDollars(
    ZERO_DOLLARS,
    subDollars(line10TotalPreferentialIncome, line12MinLine9Line11)
  );

  // Lines 14-21: ordinary income tax base
  const line14TaxableMinusPool = maxDollars(
    ZERO_DOLLARS,
    subDollars(line1TaxableIncome, line13Zero15Or20PctPool)
  );
  const line15ZeroRateCeiling = qdcgtwThresholds.zeroRateCeilingDollars;
  const line16MinLine1Line15 = minDollars(line1TaxableIncome, line15ZeroRateCeiling);
  const line17MinLine14Line16 = minDollars(line14TaxableMinusPool, line16MinLine1Line15);
  const line18TaxableMinusAllPref = maxDollars(
    ZERO_DOLLARS,
    subDollars(line1TaxableIncome, line10TotalPreferentialIncome)
  );
  const line19Below25PctThreshold = getScheduleDWorksheetLine19Threshold(filingStatus, ruleset);
  const line19Capped = minDollars(line1TaxableIncome, line19Below25PctThreshold);
  const line20MinLine14Line19 = minDollars(line14TaxableMinusPool, line19Capped);
  const line21OrdinaryIncomeTaxBase = maxDollars(line18TaxableMinusAllPref, line20MinLine14Line19);

  // Lines 22-34: 0%, 15%, and 20% slices
  const line22TaxedAt0Pct = maxDollars(
    ZERO_DOLLARS,
    subDollars(line16MinLine1Line15, line17MinLine14Line16)
  );
  const line23MinLine1Line13 = minDollars(line1TaxableIncome, line13Zero15Or20PctPool);
  const line24Line22Copy = line22TaxedAt0Pct;
  const line25RemainingAbove0Pct = maxDollars(
    ZERO_DOLLARS,
    subDollars(line23MinLine1Line13, line24Line22Copy)
  );
  const line26FifteenRateCeiling = qdcgtwThresholds.fifteenRateCeilingDollars;
  const line27MinLine1Line26 = minDollars(line1TaxableIncome, line26FifteenRateCeiling);
  const line28Line21PlusLine22 = addDollars(line21OrdinaryIncomeTaxBase, line22TaxedAt0Pct);
  const line29RoomAt15Pct = maxDollars(
    ZERO_DOLLARS,
    subDollars(line27MinLine1Line26, line28Line21PlusLine22)
  );
  const line30TaxedAt15Pct = minDollars(line25RemainingAbove0Pct, line29RoomAt15Pct);
  const line31TaxAt15PctExact = rational(BigInt(line30TaxedAt15Pct) * 15n, 100n);
  const line32Line24PlusLine30 = addDollars(line24Line22Copy, line30TaxedAt15Pct);

  const skip33Through43 = line1TaxableIncome === line32Line24PlusLine30;

  let line33TaxedAt20Pct = ZERO_DOLLARS;
  let line34TaxAt20PctExact = rational(0n, 1n);
  if (!skip33Through43) {
    line33TaxedAt20Pct = maxDollars(
      ZERO_DOLLARS,
      subDollars(line23MinLine1Line13, line32Line24PlusLine30)
    );
    line34TaxAt20PctExact = rational(BigInt(line33TaxedAt20Pct) * 20n, 100n);
  }

  // Lines 35-40: 25% Unrecaptured Section 1250 Gain
  let line35MinLine9SchD19 = ZERO_DOLLARS;
  let line36Line10PlusLine21 = ZERO_DOLLARS;
  const line37Line1Copy = line1TaxableIncome;
  let line38ExcessLine36Over37 = ZERO_DOLLARS;
  let line39TaxedAt25PctSec1250 = ZERO_DOLLARS;
  let line40TaxAt25PctExact = rational(0n, 1n);

  if (!skip33Through43 && posSchD19 > 0) {
    line35MinLine9SchD19 = minDollars(line9EligibleNetCapitalGain, posSchD19);
    line36Line10PlusLine21 = addDollars(line10TotalPreferentialIncome, line21OrdinaryIncomeTaxBase);
    line38ExcessLine36Over37 = maxDollars(
      ZERO_DOLLARS,
      subDollars(line36Line10PlusLine21, line37Line1Copy)
    );
    line39TaxedAt25PctSec1250 = maxDollars(
      ZERO_DOLLARS,
      subDollars(line35MinLine9SchD19, line38ExcessLine36Over37)
    );
    const sec1250RateBps = BigInt(ruleset.capitalGains.unrecapturedSec1250RateBps.value);
    line40TaxAt25PctExact = rational(
      BigInt(line39TaxedAt25PctSec1250) * sec1250RateBps,
      10_000n
    );
  }

  // Lines 41-43: 28% Collectibles / Section 1202 Gain
  let line41StackedBefore28Pct = ZERO_DOLLARS;
  let line42TaxedAt28PctCollectibles = ZERO_DOLLARS;
  let line43TaxAt28PctExact = rational(0n, 1n);

  if (!skip33Through43 && posSchD18 > 0) {
    line41StackedBefore28Pct = addDollars(
      line21OrdinaryIncomeTaxBase,
      line22TaxedAt0Pct,
      line30TaxedAt15Pct,
      line33TaxedAt20Pct,
      line39TaxedAt25PctSec1250
    );
    line42TaxedAt28PctCollectibles = maxDollars(
      ZERO_DOLLARS,
      subDollars(line1TaxableIncome, line41StackedBefore28Pct)
    );
    const rate28Bps = BigInt(ruleset.capitalGains.collectibles28PctRateBps.value);
    line43TaxAt28PctExact = rational(
      BigInt(line42TaxedAt28PctCollectibles) * rate28Bps,
      10_000n
    );
  }

  // Line 44: Regular tax on ordinary income portion (Tax Table < $100k vs Worksheet >= $100k)
  const line44OrdinaryTaxResult = computeRegularTax(
    line21OrdinaryIncomeTaxBase,
    filingStatus,
    ruleset
  );

  // Line 45: Total worksheet tax in exact BigInt rationals rounded HALF_UP once
  const line45WorksheetTaxExact = addRational(
    addRational(
      addRational(rational(BigInt(line44OrdinaryTaxResult.taxDollars), 1n), line31TaxAt15PctExact),
      addRational(line34TaxAt20PctExact, line40TaxAt25PctExact)
    ),
    line43TaxAt28PctExact
  );
  const line45WorksheetTaxDollars = wholeDollarsFromBigInt(
    roundRationalHalfUp(line45WorksheetTaxExact.num, line45WorksheetTaxExact.den)
  );

  // Line 46: Regular tax on total taxable income (Tax Table < $100k vs Worksheet >= $100k)
  const line46RegularTaxAllIncomeResult = computeRegularTax(
    line1TaxableIncome,
    filingStatus,
    ruleset
  );

  // Line 47: Smaller of Line 45 or Line 46
  const line47FinalTaxDollars = minDollars(
    line45WorksheetTaxDollars,
    line46RegularTaxAllIncomeResult.taxDollars
  );

  const finalTaxRawCents =
    line45WorksheetTaxDollars <= line46RegularTaxAllIncomeResult.taxDollars
      ? centsFromBigInt(
          roundRationalHalfUp(
            line45WorksheetTaxExact.num * 100n,
            line45WorksheetTaxExact.den
          )
        )
      : line46RegularTaxAllIncomeResult.rawValueCents;

  const auditTrace: AuditTraceEntry[] = [
    createDollarLineTrace({
      lineId: 'schDWorksheet.line21',
      outputDollars: line21OrdinaryIncomeTaxBase,
      inputs: ['f1040.line15', 'schD.line15', 'schD.line16', 'schD.line18', 'schD.line19'],
      formulaId: 'sch_d_worksheet_ordinary_base',
      authorityRef: withAuthorityLine(schDAuth, 'Schedule D Tax Worksheet Line 21'),
    }),
    createDollarLineTrace({
      lineId: 'schDWorksheet.line22',
      outputDollars: line22TaxedAt0Pct,
      inputs: ['f1040.line15', 'schDWorksheet.line13'],
      formulaId: 'sch_d_worksheet_0pct_slice',
      authorityRef: withAuthorityLine(schDAuth, 'Schedule D Tax Worksheet Line 22'),
    }),
    createDollarLineTrace({
      lineId: 'schDWorksheet.line30',
      outputDollars: line30TaxedAt15Pct,
      inputs: ['f1040.line15', 'schDWorksheet.line21', 'schDWorksheet.line22'],
      formulaId: 'sch_d_worksheet_15pct_slice',
      authorityRef: withAuthorityLine(schDAuth, 'Schedule D Tax Worksheet Line 30'),
    }),
    createDollarLineTrace({
      lineId: 'schDWorksheet.line33',
      outputDollars: line33TaxedAt20Pct,
      inputs: ['schDWorksheet.line23', 'schDWorksheet.line32'],
      formulaId: 'sch_d_worksheet_20pct_slice',
      authorityRef: withAuthorityLine(schDAuth, 'Schedule D Tax Worksheet Line 33'),
    }),
    createDollarLineTrace({
      lineId: 'schDWorksheet.line39',
      outputDollars: line39TaxedAt25PctSec1250,
      inputs: ['schD.line19', 'schDWorksheet.line21'],
      formulaId: 'sch_d_worksheet_25pct_sec1250_slice',
      authorityRef: withAuthorityLine(schDAuth, 'Schedule D Tax Worksheet Line 39'),
    }),
    createDollarLineTrace({
      lineId: 'schDWorksheet.line42',
      outputDollars: line42TaxedAt28PctCollectibles,
      inputs: ['schD.line18', 'schDWorksheet.line41'],
      formulaId: 'sch_d_worksheet_28pct_collectibles_slice',
      authorityRef: withAuthorityLine(
        ruleset.capitalGains.collectibles28PctRateBps.authority,
        'Schedule D Tax Worksheet Line 42'
      ),
    }),
    createRoundedLineTrace({
      lineId: 'schDWorksheet.line44',
      rawValueCents: line44OrdinaryTaxResult.rawValueCents,
      outputDollars: line44OrdinaryTaxResult.taxDollars,
      inputs: ['schDWorksheet.line21'],
      formulaId: `sch_d_worksheet_ordinary_${line44OrdinaryTaxResult.method.toLowerCase()}`,
      authorityRef: withAuthorityLine(
        line44OrdinaryTaxResult.authorityRef,
        'Schedule D Tax Worksheet Line 44'
      ),
    }),
    createRoundedLineTrace({
      lineId: 'schDWorksheet.line45',
      rawValueCents: centsFromBigInt(
        roundRationalHalfUp(line45WorksheetTaxExact.num * 100n, line45WorksheetTaxExact.den)
      ),
      outputDollars: line45WorksheetTaxDollars,
      inputs: [
        'schDWorksheet.line44',
        'schDWorksheet.line30',
        'schDWorksheet.line33',
        'schDWorksheet.line39',
        'schDWorksheet.line42',
      ],
      formulaId: 'sch_d_worksheet_total_tax',
      authorityRef: withAuthorityLine(schDAuth, 'Schedule D Tax Worksheet Line 45'),
    }),
    createRoundedLineTrace({
      lineId: 'schDWorksheet.line47',
      rawValueCents: finalTaxRawCents,
      outputDollars: line47FinalTaxDollars,
      inputs: ['schDWorksheet.line45', 'f1040.line15'],
      formulaId: 'sch_d_worksheet_min_line45_line46',
      authorityRef: withAuthorityLine(schDAuth, 'Schedule D Tax Worksheet Line 47'),
    }),
  ];

  return Object.freeze({
    line1TaxableIncome,
    line2QualifiedDividends,
    line3Form4952Line4g,
    line4Form4952Line4e,
    line5Net4952Excess,
    line6EligibleQualifiedDividends,
    line7MinSchD15And16,
    line8Min4952Lines3And4,
    line9EligibleNetCapitalGain,
    line10TotalPreferentialIncome,
    line11Total25And28PctGains,
    line12MinLine9Line11,
    line13Zero15Or20PctPool,
    line14TaxableMinusPool,
    line15ZeroRateCeiling,
    line16MinLine1Line15,
    line17MinLine14Line16,
    line18TaxableMinusAllPref,
    line19Below25PctThreshold: line19Capped,
    line20MinLine14Line19,
    line21OrdinaryIncomeTaxBase,
    line22TaxedAt0Pct,
    line23MinLine1Line13,
    line24Line22Copy,
    line25RemainingAbove0Pct,
    line26FifteenRateCeiling,
    line27MinLine1Line26,
    line28Line21PlusLine22,
    line29RoomAt15Pct,
    line30TaxedAt15Pct,
    line31TaxAt15PctExact,
    line32Line24PlusLine30,
    line33TaxedAt20Pct,
    line34TaxAt20PctExact,
    line35MinLine9SchD19,
    line36Line10PlusLine21,
    line37Line1Copy,
    line38ExcessLine36Over37,
    line39TaxedAt25PctSec1250,
    line40TaxAt25PctExact,
    line41StackedBefore28Pct,
    line42TaxedAt28PctCollectibles,
    line43TaxAt28PctExact,
    line44OrdinaryTaxResult,
    line45WorksheetTaxExact,
    line45WorksheetTaxDollars,
    line46RegularTaxAllIncomeResult,
    line47FinalTaxDollars,
    finalTaxRawCents,
    authorityRef: schDAuth,
    auditTrace: Object.freeze(auditTrace),
  });
}
