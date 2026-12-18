import {
  FORM_8949_BOX_CATEGORIES,
  getRuleset,
  isOpaqueRef,
  TAX_YEAR,
  type AuthorityRef,
  type FormId,
  type TaxYear,
} from '@taxir/core';
import {
  dedupeAuthorityRefs,
  getFormAuthority,
  makeFormLineAuthority,
} from '../authorities.js';
import type {
  MissingInputItem,
  PrunedBranchNote,
  SourceDocumentRequirement,
} from '../types.js';

/** Wave 2C capital-assets informational/validation code surfaced during investment intake. */
export type Tier1InvestmentLintCode =
  | 'INFO_F8949_EXCEPTION_2_STATEMENT_REQUIRED'
  | 'INFO_SCH_D_TAX_WORKSHEET_REQUIRED';

/** Declarative form-trigger record for Tier 1 investments. */
export interface Tier1InvestmentFormTrigger {
  readonly triggerId: string;
  readonly formId: FormId;
  readonly disposition: 'REQUIRED' | 'OPTIONAL' | 'HARD_BLOCK' | 'WARNING';
  readonly lintCode?: Tier1InvestmentLintCode;
  readonly signalPredicates: readonly string[];
  readonly reason: string;
  readonly authorityRef: AuthorityRef;
}

/** Federal form/schedule requirement discovered for Tier 1 investments. */
export interface Tier1InvestmentFormRequirement {
  readonly formId: FormId;
  readonly required: boolean;
  readonly reason: string;
  readonly authorityRef: AuthorityRef;
}

/** Non-blocking Tier 1 investment intake advisory. */
export interface Tier1InvestmentWarning {
  readonly code: Tier1InvestmentLintCode;
  readonly severity: 'WARNING' | 'INFO';
  readonly formId?: FormId;
  readonly message: string;
  readonly authorityRef: AuthorityRef;
}

/** Coarse zero-PII signals for Tier 1 investment discovery (Schedule D & Form 8949). */
export interface Tier1InvestmentSignals {
  readonly hasCapitalAssetSales?: boolean;
  readonly hasPriorYearCapitalLossCarryover?: boolean;
  readonly hasNonCoveredOrAdjustedTrades?: boolean;
  readonly nonException1LotCount?: number;
  readonly has1099DivCapGainDistributions?: boolean;
  readonly hasUnrecapturedSec1250OrCollectibles28PctGain?: boolean;
}

/** Tier 1 investments intake discovery & statement readiness summary. */
export interface Tier1InvestmentIntakeAssessment {
  readonly taxYear: TaxYear;
  readonly requiredForms: readonly Tier1InvestmentFormRequirement[];
  readonly optionalForms: readonly Tier1InvestmentFormRequirement[];
  readonly warnings: readonly Tier1InvestmentWarning[];
  readonly requiredDocuments: readonly SourceDocumentRequirement[];
  readonly requiresException2StatementPdf: boolean;
  readonly requiresScheduleDTaxWorksheet: boolean;
  readonly authorityRefs: readonly AuthorityRef[];
}

/** Branch-pruned completeness plan for `income.capitalAssets`. */
export interface InvestmentMissingInputPlan {
  readonly taxYear: TaxYear;
  readonly isCompleteForCalculation: boolean;
  readonly missingInputs: readonly MissingInputItem[];
  readonly resolvedForms: readonly FormId[];
  readonly prunedBranches: readonly PrunedBranchNote[];
}

function asRecord(val: unknown): Record<string, unknown> | undefined {
  if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  return undefined;
}

function asArray(val: unknown): unknown[] {
  return Array.isArray(val) ? val : [];
}

function isNonNegativeInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isSafeInteger(val) && val >= 0;
}

function isSafeInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isSafeInteger(val);
}

function isIsoDate(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val);
}

/**
 * Declarative form triggers for Tier 1 investments (Schedule D, Form 8949 Exception 1/2,
 * and Schedule D Tax Worksheet).
 */
export function buildTier1InvestmentFormTriggers(
  taxYear: TaxYear = TAX_YEAR
): readonly Tier1InvestmentFormTrigger[] {
  const ruleset = getRuleset(taxYear);
  const directLimit = ruleset.capitalGains.form8949DirectRowLimit.value;

  return [
    {
      triggerId: 'tier1_sch_d_capital_assets_or_carryover',
      formId: 'SCH_D',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasCapitalAssetSales === true',
        'hasPriorYearCapitalLossCarryover === true',
        'hasUnrecapturedSec1250OrCollectibles28PctGain === true',
      ],
      reason:
        'Schedule D is required when capital asset sales/exchanges occur, prior-year capital loss carryovers are claimed, or 25% § 1250 / 28% collectibles gains apply.',
      authorityRef: ruleset.capitalGains.netLossDeductionCapByStatus.SINGLE.authority,
    },
    {
      triggerId: 'tier1_f8949_non_exception_1_trades',
      formId: 'F8949',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasNonCoveredOrAdjustedTrades === true',
        'nonException1LotCount > 0',
      ],
      reason: `Form 8949 is required for non-Exception-1 lots (Boxes B/C/E/F or adjusted Box A/D); > ${directLimit} lots trigger Exception 2 code M summary + PDF statement.`,
      authorityRef: ruleset.capitalGains.form8949DirectRowLimit.authority,
    },
    {
      triggerId: 'tier1_f8949_exception_2_statement_advisory',
      formId: 'F8949',
      disposition: 'OPTIONAL',
      lintCode: 'INFO_F8949_EXCEPTION_2_STATEMENT_REQUIRED',
      signalPredicates: [`nonException1LotCount > ${directLimit}`],
      reason: `When non-Exception-1 Form 8949 transactions exceed ${directLimit}, attach Form8949ExceptionReportingStatement.pdf with code "M" summary rows.`,
      authorityRef: makeFormLineAuthority(
        taxYear,
        'Form 8949 Instructions (Exception 2)',
        'Form 8949 / Form8949ExceptionReportingStatement.pdf',
        'form1040'
      ),
    },
    {
      triggerId: 'tier1_sch_d_tax_worksheet_25_28_pct',
      formId: 'SCH_D',
      disposition: 'OPTIONAL',
      lintCode: 'INFO_SCH_D_TAX_WORKSHEET_REQUIRED',
      signalPredicates: ['hasUnrecapturedSec1250OrCollectibles28PctGain === true'],
      reason:
        'Unrecaptured § 1250 (25%) or collectibles (28%) capital gains require routing through the Schedule D Tax Worksheet.',
      authorityRef: ruleset.capitalGains.unrecapturedSec1250RateBps.authority,
    },
  ];
}

/**
 * Discovers Schedule D, Form 8949 (including Exception 1 bypass vs. Exception 2 PDF statement),
 * and Form 1099-B document requirements from zero-PII `Tier1InvestmentSignals`.
 */
export function assessTier1InvestmentsIntake(
  signals: Tier1InvestmentSignals,
  taxYear: TaxYear = TAX_YEAR
): Tier1InvestmentIntakeAssessment {
  const ruleset = getRuleset(taxYear);
  const directRowLimit = ruleset.capitalGains.form8949DirectRowLimit.value;

  const requiredForms: Tier1InvestmentFormRequirement[] = [];
  const optionalForms: Tier1InvestmentFormRequirement[] = [];
  const warnings: Tier1InvestmentWarning[] = [];
  const requiredDocuments: SourceDocumentRequirement[] = [];

  const nonEx1Count = signals.nonException1LotCount ?? 0;
  const requiresException2StatementPdf = nonEx1Count > directRowLimit;
  const requiresScheduleDTaxWorksheet =
    signals.hasUnrecapturedSec1250OrCollectibles28PctGain === true;

  const schDRequired =
    signals.hasCapitalAssetSales === true ||
    signals.hasPriorYearCapitalLossCarryover === true ||
    requiresScheduleDTaxWorksheet;

  if (schDRequired) {
    requiredForms.push({
      formId: 'SCH_D',
      required: true,
      reason:
        'Capital asset sales, prior-year loss carryovers, or 25%/28% rate gains require Schedule D.',
      authorityRef: ruleset.capitalGains.netLossDeductionCapByStatus.SINGLE.authority,
    });
  } else if (signals.has1099DivCapGainDistributions === true) {
    optionalForms.push({
      formId: 'SCH_D',
      required: false,
      reason:
        'Capital gain distributions on 1099-DIV Box 2a report directly on Form 1040 Line 7a without Schedule D when Box 2b/2d and capital asset sales are zero.',
      authorityRef: makeFormLineAuthority(
        taxYear,
        'Form 1040 Instructions Line 7a (Schedule D Exception)',
        'Form 1040 Line 7a',
        'form1040'
      ),
    });
  }

  const f8949Required =
    signals.hasNonCoveredOrAdjustedTrades === true || nonEx1Count > 0;

  if (f8949Required) {
    requiredForms.push({
      formId: 'F8949',
      required: true,
      reason: requiresException2StatementPdf
        ? `Non-Exception-1 lots (${nonEx1Count}) exceed ${directRowLimit}; Form 8949 uses Exception 2 code M summary rows with Form8949ExceptionReportingStatement.pdf.`
        : 'Non-covered or adjusted capital asset transactions require Form 8949.',
      authorityRef: ruleset.capitalGains.form8949DirectRowLimit.authority,
    });
  } else if (signals.hasCapitalAssetSales === true) {
    optionalForms.push({
      formId: 'F8949',
      required: false,
      reason:
        'Covered Box A/D transactions with zero adjustments qualify for IRS Exception 1 directly on Schedule D Lines 1a/8a without Form 8949.',
      authorityRef: makeFormLineAuthority(
        taxYear,
        'Form 8949 Instructions (Exception 1)',
        'Schedule D Lines 1a & 8a',
        'form1040'
      ),
    });
  }

  if (requiresException2StatementPdf) {
    warnings.push({
      code: 'INFO_F8949_EXCEPTION_2_STATEMENT_REQUIRED',
      severity: 'INFO',
      formId: 'F8949',
      message: `Non-Exception-1 Form 8949 transactions (${nonEx1Count}) exceed ${directRowLimit}; attach Form8949ExceptionReportingStatement.pdf.`,
      authorityRef: ruleset.capitalGains.form8949DirectRowLimit.authority,
    });
  }

  if (requiresScheduleDTaxWorksheet) {
    warnings.push({
      code: 'INFO_SCH_D_TAX_WORKSHEET_REQUIRED',
      severity: 'INFO',
      formId: 'SCH_D',
      message:
        'Unrecaptured § 1250 (25%) or collectibles (28%) capital gains require the Schedule D Tax Worksheet.',
      authorityRef: ruleset.capitalGains.unrecapturedSec1250RateBps.authority,
    });
  }

  if (signals.hasCapitalAssetSales === true || f8949Required) {
    requiredDocuments.push({
      docType: '1099_B',
      required: true,
      targetForms: f8949Required ? ['F8949', 'SCH_D'] : ['SCH_D'],
      reason:
        'Brokerage Form 1099-B proceeds, cost basis, holding period, and adjustment details anchored by lot_ref.',
      authorityRef: getFormAuthority(taxYear, 'F8949'),
    });
  }

  if (signals.has1099DivCapGainDistributions === true || requiresScheduleDTaxWorksheet) {
    requiredDocuments.push({
      docType: '1099_DIV',
      required: signals.has1099DivCapGainDistributions === true,
      targetForms: schDRequired ? ['F1040', 'SCH_D'] : ['F1040'],
      reason:
        'Form 1099-DIV Boxes 2a/2b/2d for capital gain distributions, § 1250 gain, and 28% collectibles gain.',
      authorityRef: makeFormLineAuthority(
        taxYear,
        'Form 1099-DIV Boxes 2a/2b/2d; Schedule D Lines 13, 18, 19',
        'Schedule D Line 13',
        'form1040'
      ),
    });
  }

  const authorityRefs = dedupeAuthorityRefs([
    ...requiredForms.map((f) => f.authorityRef),
    ...optionalForms.map((f) => f.authorityRef),
    ...warnings.map((w) => w.authorityRef),
    ...requiredDocuments.map((d) => d.authorityRef),
  ]);

  return {
    taxYear,
    requiredForms,
    optionalForms,
    warnings,
    requiredDocuments,
    requiresException2StatementPdf,
    requiresScheduleDTaxWorksheet,
    authorityRefs,
  };
}

/**
 * Performs deterministic branch-pruned missing-input resolution over `income.capitalAssets`
 * in a partial `TaxIRReturnInput`.
 */
export function getInvestmentMissingInputs(
  partialReturn: Record<string, unknown>,
  signals?: Tier1InvestmentSignals
): InvestmentMissingInputPlan {
  const rawYear = partialReturn.taxYear;
  const taxYear: TaxYear =
    rawYear === undefined ? TAX_YEAR : getRuleset(rawYear as TaxYear).taxYear;
  const ruleset = getRuleset(taxYear);

  const income = asRecord(partialReturn.income);
  const capitalAssets = asRecord(income?.capitalAssets);
  const lots = asArray(capitalAssets?.lots);

  const missingInputs: MissingInputItem[] = [];
  const prunedBranches: PrunedBranchNote[] = [];
  const resolvedFormSet = new Set<FormId>();

  const f8949Auth = ruleset.capitalGains.form8949DirectRowLimit.authority;
  const schDAuth = ruleset.capitalGains.netLossDeductionCapByStatus.SINGLE.authority;

  const hasCarryover =
    (isNonNegativeInt(capitalAssets?.priorShortTermLossCarryoverCents) &&
      capitalAssets.priorShortTermLossCarryoverCents > 0) ||
    (isNonNegativeInt(capitalAssets?.priorLongTermLossCarryoverCents) &&
      capitalAssets.priorLongTermLossCarryoverCents > 0) ||
    signals?.hasPriorYearCapitalLossCarryover === true;

  if (lots.length === 0 && signals?.hasCapitalAssetSales !== true && !hasCarryover) {
    prunedBranches.push({
      branchId: 'income_capital_assets',
      prunedPointers: ['/income/capitalAssets'],
      reason:
        'No capital asset lots, prior-year carryovers, or capital-sale signals are active.',
      authorityRef: schDAuth,
    });

    return {
      taxYear,
      isCompleteForCalculation: true,
      missingInputs,
      resolvedForms: [],
      prunedBranches,
    };
  }

  resolvedFormSet.add('SCH_D');

  if (lots.length > 0) {
    let requiresForm8949 = false;

    lots.forEach((rawLot, i) => {
      const lot = asRecord(rawLot);

      if (!isOpaqueRef(lot?.lot_ref)) {
        missingInputs.push({
          pointer: `/income/capitalAssets/lots/${i}/lot_ref`,
          formId: 'F8949',
          sourceDocType: '1099_B',
          boxRef: '1099-B Lot Ref',
          required: true,
          reason: 'Opaque lot_ref is required to uniquely identify each capital asset lot.',
          authorityRef: f8949Auth,
        });
      }

      const validBox =
        typeof lot?.boxCategory === 'string' &&
        (FORM_8949_BOX_CATEGORIES as readonly string[]).includes(lot.boxCategory);
      if (!validBox) {
        missingInputs.push({
          pointer: `/income/capitalAssets/lots/${i}/boxCategory`,
          formId: 'F8949',
          sourceDocType: '1099_B',
          boxRef: 'Form 8949 Box (A–F)',
          required: true,
          reason: 'Form 8949 boxCategory (A–F) is required for covered/basis routing.',
          authorityRef: f8949Auth,
        });
      }

      const validTerm = lot?.term === 'SHORT_TERM' || lot?.term === 'LONG_TERM';
      if (!validTerm) {
        missingInputs.push({
          pointer: `/income/capitalAssets/lots/${i}/term`,
          formId: 'SCH_D',
          sourceDocType: '1099_B',
          boxRef: '1099-B Box 2 Term',
          required: true,
          reason: 'Capital asset holding period (SHORT_TERM or LONG_TERM) is required.',
          authorityRef: schDAuth,
        });
      }

      if (!isIsoDate(lot?.dateSold)) {
        missingInputs.push({
          pointer: `/income/capitalAssets/lots/${i}/dateSold`,
          formId: 'F8949',
          sourceDocType: '1099_B',
          boxRef: '1099-B Box 1c',
          required: true,
          reason: 'Date sold (YYYY-MM-DD) is required for each capital asset disposition.',
          authorityRef: f8949Auth,
        });
      }

      if (lot?.isVariousAcquiredDtInd === true) {
        prunedBranches.push({
          branchId: `capital_lot_${i}_date_acquired`,
          prunedPointers: [`/income/capitalAssets/lots/${i}/dateAcquired`],
          reason: 'Exact dateAcquired pruned because isVariousAcquiredDtInd is true ("VARIOUS").',
          authorityRef: f8949Auth,
        });
      } else if (!isIsoDate(lot?.dateAcquired)) {
        missingInputs.push({
          pointer: `/income/capitalAssets/lots/${i}/dateAcquired`,
          formId: 'F8949',
          sourceDocType: '1099_B',
          boxRef: '1099-B Box 1b',
          required: true,
          reason:
            'Date acquired (YYYY-MM-DD) is required unless isVariousAcquiredDtInd is true.',
          dependsOnPointers: [`/income/capitalAssets/lots/${i}/isVariousAcquiredDtInd`],
          authorityRef: f8949Auth,
        });
      }

      if (!isNonNegativeInt(lot?.proceedsCents)) {
        missingInputs.push({
          pointer: `/income/capitalAssets/lots/${i}/proceedsCents`,
          formId: 'F8949',
          sourceDocType: '1099_B',
          boxRef: '1099-B Box 1d',
          required: true,
          reason: 'Gross proceeds in integer cents are required.',
          authorityRef: f8949Auth,
        });
      }

      if (!isNonNegativeInt(lot?.costBasisCents)) {
        missingInputs.push({
          pointer: `/income/capitalAssets/lots/${i}/costBasisCents`,
          formId: 'F8949',
          sourceDocType: '1099_B',
          boxRef: '1099-B Box 1e',
          required: true,
          reason: 'Cost or other basis in integer cents is required.',
          authorityRef: f8949Auth,
        });
      }

      const adjCodes = asArray(lot?.adjustmentCodes);
      if (adjCodes.length > 0 && !isSafeInt(lot?.adjustmentAmtCents)) {
        missingInputs.push({
          pointer: `/income/capitalAssets/lots/${i}/adjustmentAmtCents`,
          formId: 'F8949',
          sourceDocType: '1099_B',
          boxRef: '1099-B Box 1g / Col (g)',
          required: true,
          reason:
            'Adjustment amount in integer cents is required when Form 8949 adjustmentCodes are present.',
          dependsOnPointers: [`/income/capitalAssets/lots/${i}/adjustmentCodes`],
          authorityRef: f8949Auth,
        });
      }

      if (lot?.term === 'SHORT_TERM') {
        prunedBranches.push({
          branchId: `capital_lot_${i}_special_rates`,
          prunedPointers: [
            `/income/capitalAssets/lots/${i}/unrecapturedSec1250GainCents`,
            `/income/capitalAssets/lots/${i}/collectibles28PctGainCents`,
          ],
          reason:
            '25% § 1250 and 28% collectibles rate buckets apply only to LONG_TERM transactions.',
          authorityRef: ruleset.capitalGains.unrecapturedSec1250RateBps.authority,
        });
      }

      const isException1Candidate =
        (lot?.boxCategory === 'A' || lot?.boxCategory === 'D') &&
        adjCodes.length === 0 &&
        (lot?.adjustmentAmtCents === undefined || lot?.adjustmentAmtCents === 0);

      if (!isException1Candidate) {
        requiresForm8949 = true;
      }
    });

    if (requiresForm8949) {
      resolvedFormSet.add('F8949');
    } else {
      prunedBranches.push({
        branchId: 'form_8949_exception_1_bypass',
        prunedPointers: ['/income/capitalAssets/lots/*/adjustmentCodes'],
        reason:
          'All lots are clean covered Box A/D transactions qualifying for Form 8949 Exception 1 directly on Schedule D Lines 1a/8a.',
        authorityRef: f8949Auth,
      });
    }
  } else if (signals?.hasCapitalAssetSales === true) {
    missingInputs.push(
      {
        pointer: '/income/capitalAssets/lots/0/lot_ref',
        formId: 'F8949',
        sourceDocType: '1099_B',
        boxRef: '1099-B Lot Ref',
        required: true,
        reason: 'At least one capital asset lot is expected when hasCapitalAssetSales is true.',
        authorityRef: f8949Auth,
      },
      {
        pointer: '/income/capitalAssets/lots/0/boxCategory',
        formId: 'F8949',
        sourceDocType: '1099_B',
        boxRef: 'Form 8949 Box (A–F)',
        required: true,
        reason: 'Form 8949 box category (A–F) is required.',
        authorityRef: f8949Auth,
      },
      {
        pointer: '/income/capitalAssets/lots/0/term',
        formId: 'SCH_D',
        sourceDocType: '1099_B',
        boxRef: '1099-B Box 2 Term',
        required: true,
        reason: 'Holding period (SHORT_TERM or LONG_TERM) is required.',
        authorityRef: schDAuth,
      },
      {
        pointer: '/income/capitalAssets/lots/0/dateSold',
        formId: 'F8949',
        sourceDocType: '1099_B',
        boxRef: '1099-B Box 1c',
        required: true,
        reason: 'Date sold (YYYY-MM-DD) is required.',
        authorityRef: f8949Auth,
      },
      {
        pointer: '/income/capitalAssets/lots/0/proceedsCents',
        formId: 'F8949',
        sourceDocType: '1099_B',
        boxRef: '1099-B Box 1d',
        required: true,
        reason: 'Gross proceeds in integer cents are required.',
        authorityRef: f8949Auth,
      },
      {
        pointer: '/income/capitalAssets/lots/0/costBasisCents',
        formId: 'F8949',
        sourceDocType: '1099_B',
        boxRef: '1099-B Box 1e',
        required: true,
        reason: 'Cost or other basis in integer cents are required.',
        authorityRef: f8949Auth,
      }
    );
  }

  if (signals?.hasPriorYearCapitalLossCarryover === true) {
    if (!isNonNegativeInt(capitalAssets?.priorShortTermLossCarryoverCents)) {
      missingInputs.push({
        pointer: '/income/capitalAssets/priorShortTermLossCarryoverCents',
        formId: 'SCH_D',
        boxRef: 'Schedule D Line 6',
        required: true,
        reason:
          'Prior-year short-term capital loss carryover (in cents) is expected when carryover is signaled.',
        authorityRef: schDAuth,
      });
    }
    if (!isNonNegativeInt(capitalAssets?.priorLongTermLossCarryoverCents)) {
      missingInputs.push({
        pointer: '/income/capitalAssets/priorLongTermLossCarryoverCents',
        formId: 'SCH_D',
        boxRef: 'Schedule D Line 14',
        required: true,
        reason:
          'Prior-year long-term capital loss carryover (in cents) is expected when carryover is signaled.',
        authorityRef: schDAuth,
      });
    }
  }

  return {
    taxYear,
    isCompleteForCalculation: missingInputs.length === 0,
    missingInputs,
    resolvedForms: Array.from(resolvedFormSet),
    prunedBranches,
  };
}
