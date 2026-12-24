import {
  getRuleset,
  type AuthorityRef,
  type CapitalAssetLot,
  type Form8949BoxCategory,
  type FormId,
  type LintSeverity,
  type TaxIRReturnInput,
  type TaxYearRuleset,
} from '@taxir/core';
import { form1040Authority } from '../authorities.js';

/** Wave 2C capital-assets lint codes emitted by `evaluateCapitalAssetsLint`. */
export const CAPITAL_ASSETS_LINT_CODES = [
  'ERR_F8949_BOX_TERM_MISMATCH',
  'ERR_F8949_WASH_SALE_NEGATIVE_ADJUSTMENT',
  'ERR_F8949_SPECIAL_RATE_BUCKET_SHORT_TERM',
  'INFO_F8949_EXCEPTION_2_STATEMENT_REQUIRED',
  'INFO_SCH_D_TAX_WORKSHEET_REQUIRED',
  'WARN_F8949_ZERO_BASIS_EQUITY_LOT',
] as const;

export type CapitalAssetsLintCode = (typeof CAPITAL_ASSETS_LINT_CODES)[number];

/** Structured diagnostic emitted by `@taxir/lint` capital-assets validation rules. */
export interface CapitalAssetsLintFinding {
  readonly code: CapitalAssetsLintCode;
  readonly severity: LintSeverity;
  readonly message: string;
  readonly pointers: readonly string[];
  readonly blockedFormIds?: readonly FormId[];
  readonly authorityRef: AuthorityRef;
}

const SHORT_TERM_BOXES = new Set<Form8949BoxCategory>(['A', 'B', 'C']);

function isException1CleanLot(lot: CapitalAssetLot): boolean {
  return (
    (lot.boxCategory === 'A' || lot.boxCategory === 'D') &&
    lot.adjustmentCodes.length === 0 &&
    lot.adjustmentAmtCents === 0
  );
}

/**
 * Validates that Form 8949 Box `A`–`C` lots carry `term === 'SHORT_TERM'` and
 * Box `D`–`F` lots carry `term === 'LONG_TERM'`.
 */
export function checkBoxTermConsistency(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): CapitalAssetsLintFinding[] {
  const lots = input.income.capitalAssets?.lots ?? [];
  const findings: CapitalAssetsLintFinding[] = [];

  lots.forEach((lot, idx) => {
    const expectedTerm = SHORT_TERM_BOXES.has(lot.boxCategory) ? 'SHORT_TERM' : 'LONG_TERM';
    if (lot.term !== expectedTerm) {
      findings.push({
        code: 'ERR_F8949_BOX_TERM_MISMATCH',
        severity: 'ERROR',
        message: `Form 8949 lot (${lot.lot_ref}) specifies boxCategory "${lot.boxCategory}" (requires ${expectedTerm}) but has term "${lot.term}".`,
        pointers: [
          `/income/capitalAssets/lots/${idx}/boxCategory`,
          `/income/capitalAssets/lots/${idx}/term`,
        ],
        authorityRef: form1040Authority(
          input.taxYear,
          'IRC § 1222; Form 8949 Instructions (Boxes A–C Short-Term vs. Boxes D–F Long-Term)',
          'Form 8949 Part I / Part II'
        ),
      });
    }
  });

  return findings;
}

/**
 * Validates that wash-sale disallowed losses (Form 8949 adjustment code `"W"`)
 * carry a non-negative `adjustmentAmtCents` (`>= 0`).
 */
export function checkWashSaleAdjustmentSign(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): CapitalAssetsLintFinding[] {
  const lots = input.income.capitalAssets?.lots ?? [];
  const findings: CapitalAssetsLintFinding[] = [];

  lots.forEach((lot, idx) => {
    if (lot.adjustmentCodes.includes('W') && lot.adjustmentAmtCents < 0) {
      findings.push({
        code: 'ERR_F8949_WASH_SALE_NEGATIVE_ADJUSTMENT',
        severity: 'ERROR',
        message: `Form 8949 lot (${lot.lot_ref}) carries wash-sale code "W" with negative adjustmentAmtCents (${lot.adjustmentAmtCents}); IRC § 1091 disallowed wash-sale loss adjustments must be non-negative (>= 0).`,
        pointers: [
          `/income/capitalAssets/lots/${idx}/adjustmentCodes`,
          `/income/capitalAssets/lots/${idx}/adjustmentAmtCents`,
        ],
        authorityRef: form1040Authority(
          input.taxYear,
          'IRC § 1091; Form 8949 Instructions Column (f)-(g) Code W',
          'Form 8949 Columns (f)–(g)'
        ),
      });
    }
  });

  return findings;
}

/**
 * Validates that 25% `unrecapturedSec1250GainCents` and 28% `collectibles28PctGainCents`
 * appear only on `LONG_TERM` capital asset lots.
 */
export function checkSpecialRateBucketsLongTermOnly(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): CapitalAssetsLintFinding[] {
  const lots = input.income.capitalAssets?.lots ?? [];
  const findings: CapitalAssetsLintFinding[] = [];

  lots.forEach((lot, idx) => {
    if (lot.term === 'LONG_TERM') {
      return;
    }

    const bucketPointers: string[] = [];
    if (lot.unrecapturedSec1250GainCents > 0) {
      bucketPointers.push(`/income/capitalAssets/lots/${idx}/unrecapturedSec1250GainCents`);
    }
    if (lot.collectibles28PctGainCents > 0) {
      bucketPointers.push(`/income/capitalAssets/lots/${idx}/collectibles28PctGainCents`);
    }

    if (bucketPointers.length > 0) {
      findings.push({
        code: 'ERR_F8949_SPECIAL_RATE_BUCKET_SHORT_TERM',
        severity: 'ERROR',
        message: `Form 8949 lot (${lot.lot_ref}) has term "SHORT_TERM" with positive unrecaptured § 1250 or 28% collectibles gain; IRC § 1(h) special capital gain rates apply only to LONG_TERM transactions.`,
        pointers: [`/income/capitalAssets/lots/${idx}/term`, ...bucketPointers],
        authorityRef: ruleset.capitalGains.unrecapturedSec1250RateBps.authority,
      });
    }
  });

  return findings;
}

/**
 * Emits an informational advisory (`INFO_F8949_EXCEPTION_2_STATEMENT_REQUIRED`) when
 * non-Exception-1 Form 8949 lots exceed `ruleset.capitalGains.form8949DirectRowLimit.value` (25).
 */
export function checkForm8949Exception2StatementAdvisory(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): CapitalAssetsLintFinding | null {
  const lots = input.income.capitalAssets?.lots ?? [];
  const directRowLimit = ruleset.capitalGains.form8949DirectRowLimit.value;

  const nonException1Pointers: string[] = [];
  lots.forEach((lot, idx) => {
    if (!isException1CleanLot(lot)) {
      nonException1Pointers.push(`/income/capitalAssets/lots/${idx}`);
    }
  });

  if (nonException1Pointers.length <= directRowLimit) {
    return null;
  }

  return {
    code: 'INFO_F8949_EXCEPTION_2_STATEMENT_REQUIRED',
    severity: 'INFO',
    message: `Form 8949 has ${nonException1Pointers.length} non-Exception-1 transactions (> ${directRowLimit}); IRS Exception 2 summary reporting (code "M", "See Attached Statement", "VARIOUS") requires attaching Form8949ExceptionReportingStatement.pdf.`,
    pointers: nonException1Pointers,
    authorityRef: form1040Authority(
      input.taxYear,
      'Form 8949 Instructions (Exception 2 — Reporting on Attached Statement with Code M)',
      'Form 8949 / Form8949ExceptionReportingStatement.pdf'
    ),
  };
}

/**
 * Emits an informational advisory (`INFO_SCH_D_TAX_WORKSHEET_REQUIRED`) when
 * long-term unrecaptured § 1250 gain (25%) or collectibles gain (28%) triggers
 * the Schedule D Tax Worksheet.
 */
export function checkScheduleDTaxWorksheetAdvisory(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): CapitalAssetsLintFinding | null {
  const lots = input.income.capitalAssets?.lots ?? [];
  const pointers: string[] = [];

  lots.forEach((lot, idx) => {
    if (lot.term !== 'LONG_TERM') return;
    if (lot.unrecapturedSec1250GainCents > 0) {
      pointers.push(`/income/capitalAssets/lots/${idx}/unrecapturedSec1250GainCents`);
    }
    if (lot.collectibles28PctGainCents > 0) {
      pointers.push(`/income/capitalAssets/lots/${idx}/collectibles28PctGainCents`);
    }
  });

  input.income.dividends1099.forEach((slip, idx) => {
    if (slip.box2bUnrecapturedSec1250GainCents > 0) {
      pointers.push(`/income/dividends1099/${idx}/box2bUnrecapturedSec1250GainCents`);
    }
    if (slip.box2dCollectibles28PctGainCents > 0) {
      pointers.push(`/income/dividends1099/${idx}/box2dCollectibles28PctGainCents`);
    }
  });

  if (pointers.length === 0) {
    return null;
  }

  return {
    code: 'INFO_SCH_D_TAX_WORKSHEET_REQUIRED',
    severity: 'INFO',
    message:
      'Unrecaptured § 1250 (25%) or collectibles (28%) capital gain detected; Schedule D Line 18/19 routes tax calculation through the Schedule D Tax Worksheet instead of QDCGTW.',
    pointers,
    authorityRef: ruleset.capitalGains.unrecapturedSec1250RateBps.authority,
  };
}

/**
 * Warns (`WARN_F8949_ZERO_BASIS_EQUITY_LOT`) when an equity lot reports positive proceeds
 * with `$0` cost basis and `$0` adjustment amount—a common symptom of unadjusted ESPP/RSU
 * Form 1099-B basis that leads to double taxation.
 */
export function checkZeroBasisEquityLot(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset
): CapitalAssetsLintFinding[] {
  const lots = input.income.capitalAssets?.lots ?? [];
  const findings: CapitalAssetsLintFinding[] = [];

  lots.forEach((lot, idx) => {
    if (
      lot.assetClass === 'equity' &&
      lot.proceedsCents > 0 &&
      lot.costBasisCents === 0 &&
      lot.adjustmentAmtCents === 0
    ) {
      findings.push({
        code: 'WARN_F8949_ZERO_BASIS_EQUITY_LOT',
        severity: 'WARNING',
        message: `Form 8949 equity lot (${lot.lot_ref}) has positive proceeds (${lot.proceedsCents} cents) with $0 costBasisCents and $0 adjustmentAmtCents. Verify whether ESPP/RSU or equity compensation basis should be adjusted using Form 8949 code "B".`,
        pointers: [
          `/income/capitalAssets/lots/${idx}/costBasisCents`,
          `/income/capitalAssets/lots/${idx}/adjustmentAmtCents`,
        ],
        authorityRef: ruleset.espp.form8949CodeBAuthority,
      });
    }
  });

  return findings;
}

/**
 * Evaluates all Wave 2C capital-assets validation checks and advisories across Form 8949
 * lots and 1099-DIV special-rate capital gain distributions.
 */
export function evaluateCapitalAssetsLint(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset = getRuleset(input.taxYear)
): CapitalAssetsLintFinding[] {
  const findings: CapitalAssetsLintFinding[] = [
    ...checkBoxTermConsistency(input, ruleset),
    ...checkWashSaleAdjustmentSign(input, ruleset),
    ...checkSpecialRateBucketsLongTermOnly(input, ruleset),
    ...checkZeroBasisEquityLot(input, ruleset),
  ];

  const exception2Info = checkForm8949Exception2StatementAdvisory(input, ruleset);
  if (exception2Info !== null) {
    findings.push(exception2Info);
  }

  const worksheetInfo = checkScheduleDTaxWorksheetAdvisory(input, ruleset);
  if (worksheetInfo !== null) {
    findings.push(worksheetInfo);
  }

  return findings;
}
