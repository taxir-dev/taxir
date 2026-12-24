import { describe, expect, it } from 'vitest';
import { calculateReturn } from '@taxir/calc';
import {
  TaxIRReturnInputSchema,
  cents,
  employerRef,
  esppRef,
  getRuleset,
  lotRef,
  payerRef,
  w2Ref,
  type EsppDisposition,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import {
  ESPP_LINT_CODES,
  checkZeroBasisEquityLot,
  evaluateCapitalAssetsLint,
  evaluateEsppLint,
  lintReturn,
} from '../src/index.js';

function makeReturn(overrides: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear: overrides.taxYear ?? 2026,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      ...overrides.header,
    },
    income: {
      w2: [],
      interest1099: [],
      dividends1099: [],
      esppDispositions: [],
      ...overrides.income,
    },
    ...overrides,
  });
}

function makeDisp(overrides: Partial<EsppDisposition> = {}): EsppDisposition {
  return {
    espp_ref: esppRef('espp_1'),
    owner: 'TAXPAYER',
    dateOptionGranted: '2023-01-01',
    dateOptionExercised: '2024-06-30',
    dateSold: '2025-07-01',
    grantDateFmvPerShareCents: cents(10_000),
    exerciseDateFmvPerShareCents: cents(12_000),
    exercisePricePerShareCents: cents(8_500),
    sharesSoldMicros: 10_000_000,
    proceedsCents: cents(150_000),
    receivedForm1099BInd: true,
    basisReportedToIrsInd: true,
    reported1099BCostBasisCents: cents(85_000),
    washSaleDisallowedCents: cents(0),
    ordinaryIncomeIncludedInW2Box1Ind: false,
    ...overrides,
  };
}

describe('@taxir/lint ESPP & zero-basis equity lot rules', () => {
  it('flags ERR_ESPP_INVALID_DATE_ORDER and fails lintReturn', () => {
    expect(ESPP_LINT_CODES).toContain('ERR_ESPP_INVALID_DATE_ORDER');

    const badDates = makeReturn({
      income: {
        w2: [],
        interest1099: [],
        dividends1099: [],
        esppDispositions: [
          makeDisp({
            dateOptionGranted: '2024-06-01',
            dateOptionExercised: '2024-05-01',
            dateLegalTitleTransferred: '2024-04-15',
            dateSold: '2024-04-01',
          }),
        ],
      },
    });
    const findings = evaluateEsppLint(badDates);
    expect(findings.some((f) => f.code === 'ERR_ESPP_INVALID_DATE_ORDER' && f.severity === 'ERROR')).toBe(true);

    const report = lintReturn(badDates, calculateReturn(badDates));
    expect(report.passed).toBe(false);
    expect(report.findings.some((f) => f.code === 'ERR_ESPP_INVALID_DATE_ORDER')).toBe(true);

    const clean = makeReturn({
      income: { w2: [], interest1099: [], dividends1099: [], esppDispositions: [makeDisp()] },
    });
    expect(
      evaluateEsppLint(clean).some((f) => f.code === 'ERR_ESPP_INVALID_DATE_ORDER')
    ).toBe(false);
  });

  it('warns WARN_ESPP_DISCOUNT_EXCEEDS_15_PCT for excessive exercise or Box 8 discount', () => {
    const deepExerciseDiscount = makeReturn({
      income: {
        w2: [],
        interest1099: [],
        dividends1099: [],
        esppDispositions: [makeDisp({ exercisePricePerShareCents: cents(8_000) })],
      },
    });
    expect(
      evaluateEsppLint(deepExerciseDiscount).some(
        (f) => f.code === 'WARN_ESPP_DISCOUNT_EXCEEDS_15_PCT' && f.severity === 'WARNING'
      )
    ).toBe(true);

    const deepBox8Discount = makeReturn({
      income: {
        w2: [],
        interest1099: [],
        dividends1099: [],
        esppDispositions: [
          makeDisp({
            box8GrantDateExercisePricePerShareCents: cents(7_500),
          }),
        ],
      },
    });
    expect(
      evaluateEsppLint(deepBox8Discount).some(
        (f) => f.code === 'WARN_ESPP_DISCOUNT_EXCEEDS_15_PCT'
      )
    ).toBe(true);

    // Exact 15% discount ($85 on $100 FMV) does not warn
    const compliant = makeReturn({
      income: { w2: [], interest1099: [], dividends1099: [], esppDispositions: [makeDisp()] },
    });
    expect(
      evaluateEsppLint(compliant).some((f) => f.code === 'WARN_ESPP_DISCOUNT_EXCEEDS_15_PCT')
    ).toBe(false);
  });

  it('warns WARN_ESPP_W2_ORDINARY_INCOME_MISMATCH on delta > $1 or insufficient matching W-2 wages', () => {
    const deltaMismatch = makeReturn({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(10_000_000),
          },
        ],
        interest1099: [],
        dividends1099: [],
        esppDispositions: [
          makeDisp({
            employer_ref: employerRef('emp_1'),
            ordinaryIncomeIncludedInW2Box1Ind: true,
            w2Box1ReportedOrdinaryIncomeCents: cents(10_000), // computed 15_000, delta $50
          }),
        ],
      },
    });
    expect(
      evaluateEsppLint(deltaMismatch).some(
        (f) => f.code === 'WARN_ESPP_W2_ORDINARY_INCOME_MISMATCH'
      )
    ).toBe(true);

    const lowW2Wages = makeReturn({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(5_000), // < 15_000 computed ordinary income
          },
        ],
        interest1099: [],
        dividends1099: [],
        esppDispositions: [
          makeDisp({
            employer_ref: employerRef('emp_1'),
            ordinaryIncomeIncludedInW2Box1Ind: true,
          }),
        ],
      },
    });
    expect(
      evaluateEsppLint(lowW2Wages).some(
        (f) => f.code === 'WARN_ESPP_W2_ORDINARY_INCOME_MISMATCH'
      )
    ).toBe(true);

    // Within $1.00 tolerance and sufficient wages -> no warning
    const okW2 = makeReturn({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(10_000_000),
          },
        ],
        interest1099: [],
        dividends1099: [],
        esppDispositions: [
          makeDisp({
            employer_ref: employerRef('emp_1'),
            ordinaryIncomeIncludedInW2Box1Ind: true,
            w2Box1ReportedOrdinaryIncomeCents: cents(15_050),
          }),
        ],
      },
    });
    expect(
      evaluateEsppLint(okW2).some((f) => f.code === 'WARN_ESPP_W2_ORDINARY_INCOME_MISMATCH')
    ).toBe(false);
  });

  it('warns WARN_ESPP_MISSING_1099B_REPORTED_BASIS and emits INFO_ESPP_SCHEDULE_1_LINE_8K_APPLIED', () => {
    const missingBasis = makeReturn({
      income: {
        w2: [],
        interest1099: [],
        dividends1099: [],
        esppDispositions: [
          makeDisp({
            receivedForm1099BInd: true,
            basisReportedToIrsInd: true,
            reported1099BCostBasisCents: undefined,
            ordinaryIncomeIncludedInW2Box1Ind: false,
          }),
        ],
      },
    });
    const findings = evaluateEsppLint(missingBasis);
    expect(
      findings.some(
        (f) => f.code === 'WARN_ESPP_MISSING_1099B_REPORTED_BASIS' && f.severity === 'WARNING'
      )
    ).toBe(true);
    expect(
      findings.some(
        (f) => f.code === 'INFO_ESPP_SCHEDULE_1_LINE_8K_APPLIED' && f.severity === 'INFO'
      )
    ).toBe(true);

    const noncovered = makeReturn({
      income: {
        w2: [],
        interest1099: [],
        dividends1099: [],
        esppDispositions: [
          makeDisp({
            basisReportedToIrsInd: false,
            reported1099BCostBasisCents: undefined,
            ordinaryIncomeIncludedInW2Box1Ind: true,
          }),
        ],
      },
    });
    const ncFindings = evaluateEsppLint(noncovered);
    expect(ncFindings.some((f) => f.code === 'WARN_ESPP_MISSING_1099B_REPORTED_BASIS')).toBe(false);
    expect(ncFindings.some((f) => f.code === 'INFO_ESPP_SCHEDULE_1_LINE_8K_APPLIED')).toBe(false);
  });

  it('warns WARN_F8949_ZERO_BASIS_EQUITY_LOT only for unadjusted $0-basis equity lots with positive proceeds', () => {
    const zeroBasisEquity = makeReturn({
      income: {
        w2: [],
        interest1099: [],
        dividends1099: [],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_zero'),
              payer_ref: payerRef('brok_1'),
              owner: 'TAXPAYER',
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'equity',
              dateAcquired: '2023-01-01',
              dateSold: '2026-05-01',
              isVariousAcquiredDtInd: false,
              proceedsCents: cents(500_000),
              costBasisCents: cents(0),
              adjustmentCodes: [],
              adjustmentAmtCents: cents(0),
              unrecapturedSec1250GainCents: cents(0),
              collectibles28PctGainCents: cents(0),
            },
          ],
        },
      },
    });
    expect(evaluateCapitalAssetsLint(zeroBasisEquity)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'WARN_F8949_ZERO_BASIS_EQUITY_LOT',
          severity: 'WARNING',
        }),
      ])
    );

    const safeLots = makeReturn({
      income: {
        w2: [],
        interest1099: [],
        dividends1099: [],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_adj'),
              owner: 'TAXPAYER',
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'equity',
              dateAcquired: '2023-01-01',
              dateSold: '2026-05-01',
              isVariousAcquiredDtInd: false,
              proceedsCents: cents(500_000),
              costBasisCents: cents(0),
              adjustmentCodes: ['B'],
              adjustmentAmtCents: cents(-400_000),
              unrecapturedSec1250GainCents: cents(0),
              collectibles28PctGainCents: cents(0),
            },
            {
              lot_ref: lotRef('lot_basis'),
              owner: 'TAXPAYER',
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'equity',
              dateAcquired: '2023-01-01',
              dateSold: '2026-05-01',
              isVariousAcquiredDtInd: false,
              proceedsCents: cents(500_000),
              costBasisCents: cents(300_000),
              adjustmentCodes: [],
              adjustmentAmtCents: cents(0),
              unrecapturedSec1250GainCents: cents(0),
              collectibles28PctGainCents: cents(0),
            },
            {
              lot_ref: lotRef('lot_crypto'),
              owner: 'TAXPAYER',
              boxCategory: 'E',
              term: 'LONG_TERM',
              assetClass: 'crypto',
              dateAcquired: '2023-01-01',
              dateSold: '2026-05-01',
              isVariousAcquiredDtInd: false,
              proceedsCents: cents(500_000),
              costBasisCents: cents(0),
              adjustmentCodes: [],
              adjustmentAmtCents: cents(0),
              unrecapturedSec1250GainCents: cents(0),
              collectibles28PctGainCents: cents(0),
            },
          ],
        },
      },
    });
    expect(checkZeroBasisEquityLot(safeLots, getRuleset(2026))).toHaveLength(0);
  });
});
