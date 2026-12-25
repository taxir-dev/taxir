import {
  cents,
  employerRef,
  lotRef,
  multiplyCentsByRateBps,
  payerRef,
  rateBps,
  TaxIRReturnInputSchema,
  w2Ref,
  wholeDollars,
  type CapitalAssetLot,
  type ComputedForm8949Tier1,
  type ComputedScheduleDTier1,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
  type WholeDollars,
} from '@taxir/core';

/** Expected `$0`-tolerance snapshot for a Stratum 4a investments golden case. */
export interface Stratum4aExpectedSnapshot {
  readonly form8949: ComputedForm8949Tier1;
  readonly scheduleD: ComputedScheduleDTier1;
  readonly taxableIncomeDollars: WholeDollars;
  readonly worksheetTaxDollars?: WholeDollars;
  readonly expectedCapitalAssetsLintCodes: readonly string[];
  readonly expectedRequiresException2Pdf: boolean;
}

/** Curated Stratum 4a Investments golden return (`docs/authority-and-verification.md` §2.4). */
export interface Stratum4aGoldenCase {
  readonly id: string;
  readonly stratum: '4a';
  readonly isPrimary: boolean;
  readonly taxYear: TaxYear;
  readonly title: string;
  readonly description: string;
  readonly authorityCitation: string;
  readonly input: TaxIRReturnInput;
  readonly expected: Stratum4aExpectedSnapshot;
}

function makeW2(wagesDollars: number, withheldDollars: number, oasdiWageBaseDollars = 184_500) {
  const wagesCents = cents(wagesDollars * 100);
  const ssWagesCents = cents(Math.min(wagesDollars, oasdiWageBaseDollars) * 100);
  return {
    w2_ref: w2Ref('w2_1'),
    employer_ref: employerRef('emp_1'),
    owner: 'TAXPAYER' as const,
    box1WagesCents: wagesCents,
    box2FedTaxWithheldCents: cents(withheldDollars * 100),
    box3SsWagesCents: ssWagesCents,
    box4SsTaxWithheldCents: multiplyCentsByRateBps(ssWagesCents, rateBps(620)),
    box5MedicareWagesCents: wagesCents,
    box6MedicareTaxWithheldCents: multiplyCentsByRateBps(wagesCents, rateBps(145)),
  };
}

function buildS4a01Input(taxYear: TaxYear): TaxIRReturnInput {
  const raw: TaxIRReturnInputRaw = {
    taxYear,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
    },
    income: {
      w2: [makeW2(80_000, 12_000)],
      capitalAssets: {
        lots: [
          {
            lot_ref: lotRef('lot_a1'),
            payer_ref: payerRef('brok_1'),
            boxCategory: 'A',
            term: 'SHORT_TERM',
            assetClass: 'equity',
            securitySymbolOrDesc: 'ETF-US-A',
            dateAcquired: '2026-01-10',
            dateSold: '2026-06-15',
            proceedsCents: cents(1_200_040),
            costBasisCents: cents(1_000_000),
          },
          {
            lot_ref: lotRef('lot_a2'),
            payer_ref: payerRef('brok_1'),
            boxCategory: 'A',
            term: 'SHORT_TERM',
            assetClass: 'equity',
            securitySymbolOrDesc: 'ETF-US-B',
            dateAcquired: '2026-02-12',
            dateSold: '2026-08-20',
            proceedsCents: cents(1_200_040),
            costBasisCents: cents(1_000_000),
          },
          {
            lot_ref: lotRef('lot_d1'),
            payer_ref: payerRef('brok_1'),
            boxCategory: 'D',
            term: 'LONG_TERM',
            assetClass: 'equity',
            securitySymbolOrDesc: 'INDEX-CORE',
            dateAcquired: '2023-03-01',
            dateSold: '2026-09-10',
            proceedsCents: cents(4_500_000),
            costBasisCents: cents(3_000_000),
          },
        ],
      },
    },
  };
  return TaxIRReturnInputSchema.parse(raw);
}

function buildS4a02Lots(): CapitalAssetLot[] {
  const lots: CapitalAssetLot[] = [];
  // 10 Box A wash-sale lots (code W): proceeds $4,500, basis $5,000, adj +$400 -> -$100 each (-$1,000 total)
  for (let i = 1; i <= 10; i += 1) {
    lots.push({
      lot_ref: lotRef(`lot_a_${String(i).padStart(2, '0')}`),
      payer_ref: payerRef('brok_1'),
      owner: 'TAXPAYER',
      boxCategory: 'A',
      term: 'SHORT_TERM',
      assetClass: 'equity',
      securitySymbolOrDesc: `WASH-STK-${i}`,
      dateAcquired: '2026-01-15',
      dateSold: '2026-04-10',
      isVariousAcquiredDtInd: false,
      proceedsCents: cents(450_000),
      costBasisCents: cents(500_000),
      adjustmentCodes: ['W'],
      adjustmentAmtCents: cents(40_000),
      unrecapturedSec1250GainCents: cents(0),
      collectibles28PctGainCents: cents(0),
    });
  }
  // 5 Box B short-term non-covered lots: proceeds $3,000, basis $2,000 -> +$1,000 each (+$5,000 total)
  for (let i = 1; i <= 5; i += 1) {
    lots.push({
      lot_ref: lotRef(`lot_b_${String(i).padStart(2, '0')}`),
      payer_ref: payerRef('brok_2'),
      owner: 'TAXPAYER',
      boxCategory: 'B',
      term: 'SHORT_TERM',
      assetClass: 'crypto',
      securitySymbolOrDesc: `DIGI-AST-${i}`,
      dateAcquired: '2026-03-01',
      dateSold: '2026-07-01',
      isVariousAcquiredDtInd: false,
      proceedsCents: cents(300_000),
      costBasisCents: cents(200_000),
      adjustmentCodes: [],
      adjustmentAmtCents: cents(0),
      unrecapturedSec1250GainCents: cents(0),
      collectibles28PctGainCents: cents(0),
    });
  }
  // 10 Box E long-term non-covered lots: proceeds $3,200, basis $2,000 -> +$1,200 each (+$12,000 total)
  for (let i = 1; i <= 10; i += 1) {
    lots.push({
      lot_ref: lotRef(`lot_e_${String(i).padStart(2, '0')}`),
      payer_ref: payerRef('brok_2'),
      owner: 'TAXPAYER',
      boxCategory: 'E',
      term: 'LONG_TERM',
      assetClass: 'crypto',
      securitySymbolOrDesc: `DIGI-LT-${i}`,
      dateAcquired: '2022-05-10',
      dateSold: '2026-09-15',
      isVariousAcquiredDtInd: false,
      proceedsCents: cents(320_000),
      costBasisCents: cents(200_000),
      adjustmentCodes: [],
      adjustmentAmtCents: cents(0),
      unrecapturedSec1250GainCents: cents(0),
      collectibles28PctGainCents: cents(0),
    });
  }
  return lots;
}

function buildS4a03Lots(): CapitalAssetLot[] {
  const lots: CapitalAssetLot[] = [];
  // 30 Box A adjusted (W): proceeds $1,800, basis $2,100, adj +$100 -> -$200 each (-$6,000 total)
  for (let i = 1; i <= 30; i += 1) {
    lots.push({
      lot_ref: lotRef(`ex2_a_${String(i).padStart(3, '0')}`),
      payer_ref: payerRef('brok_1'),
      owner: 'TAXPAYER',
      boxCategory: 'A',
      term: 'SHORT_TERM',
      assetClass: 'equity',
      securitySymbolOrDesc: `EX2-EQ-A-${i}`,
      dateAcquired: '2026-01-05',
      dateSold: '2026-05-10',
      isVariousAcquiredDtInd: false,
      proceedsCents: cents(180_000),
      costBasisCents: cents(210_000),
      adjustmentCodes: ['W'],
      adjustmentAmtCents: cents(10_000),
      unrecapturedSec1250GainCents: cents(0),
      collectibles28PctGainCents: cents(0),
    });
  }
  // 30 Box B non-covered ST: proceeds $2,500, basis $2,000 -> +$500 each (+$15,000 total)
  for (let i = 1; i <= 30; i += 1) {
    lots.push({
      lot_ref: lotRef(`ex2_b_${String(i).padStart(3, '0')}`),
      payer_ref: payerRef('brok_2'),
      owner: 'TAXPAYER',
      boxCategory: 'B',
      term: 'SHORT_TERM',
      assetClass: 'crypto',
      securitySymbolOrDesc: `EX2-CR-B-${i}`,
      dateAcquired: '2026-02-01',
      dateSold: '2026-08-01',
      isVariousAcquiredDtInd: false,
      proceedsCents: cents(250_000),
      costBasisCents: cents(200_000),
      adjustmentCodes: [],
      adjustmentAmtCents: cents(0),
      unrecapturedSec1250GainCents: cents(0),
      collectibles28PctGainCents: cents(0),
    });
  }
  // 30 Box D adjusted (B): proceeds $3,000, basis $2,500, adj -$100 -> +$400 each (+$12,000 total)
  for (let i = 1; i <= 30; i += 1) {
    lots.push({
      lot_ref: lotRef(`ex2_d_${String(i).padStart(3, '0')}`),
      payer_ref: payerRef('brok_1'),
      owner: 'TAXPAYER',
      boxCategory: 'D',
      term: 'LONG_TERM',
      assetClass: 'equity',
      securitySymbolOrDesc: `EX2-EQ-D-${i}`,
      dateAcquired: '2023-04-12',
      dateSold: '2026-10-01',
      isVariousAcquiredDtInd: false,
      proceedsCents: cents(300_000),
      costBasisCents: cents(250_000),
      adjustmentCodes: ['B'],
      adjustmentAmtCents: cents(-10_000),
      unrecapturedSec1250GainCents: cents(0),
      collectibles28PctGainCents: cents(0),
    });
  }
  // 30 Box E non-covered LT: proceeds $3,900, basis $3,000 -> +$900 each (+$27,000 total)
  for (let i = 1; i <= 30; i += 1) {
    lots.push({
      lot_ref: lotRef(`ex2_e_${String(i).padStart(3, '0')}`),
      payer_ref: payerRef('brok_2'),
      owner: 'TAXPAYER',
      boxCategory: 'E',
      term: 'LONG_TERM',
      assetClass: 'crypto',
      securitySymbolOrDesc: `EX2-CR-E-${i}`,
      dateAcquired: '2022-06-15',
      dateSold: '2026-11-15',
      isVariousAcquiredDtInd: false,
      proceedsCents: cents(390_000),
      costBasisCents: cents(300_000),
      adjustmentCodes: [],
      adjustmentAmtCents: cents(0),
      unrecapturedSec1250GainCents: cents(0),
      collectibles28PctGainCents: cents(0),
    });
  }
  return lots;
}

function buildS4a04Input(filingStatus: 'MFS' | 'SINGLE'): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear: 2026,
    header: {
      filingStatus,
      taxpayerAgeBand: '24_to_54',
    },
    income: {
      w2: [makeW2(80_000, 12_000)],
      capitalAssets: {
        priorShortTermLossCarryoverCents: cents(100_000),
        lots: [
          {
            lot_ref: lotRef('loss_st_1'),
            payer_ref: payerRef('brok_1'),
            boxCategory: 'A',
            term: 'SHORT_TERM',
            assetClass: 'equity',
            securitySymbolOrDesc: 'LOSS-ST',
            dateAcquired: '2026-01-20',
            dateSold: '2026-06-20',
            proceedsCents: cents(400_000),
            costBasisCents: cents(500_000),
          },
          {
            lot_ref: lotRef('loss_lt_1'),
            payer_ref: payerRef('brok_1'),
            boxCategory: 'D',
            term: 'LONG_TERM',
            assetClass: 'equity',
            securitySymbolOrDesc: 'LOSS-LT',
            dateAcquired: '2022-01-10',
            dateSold: '2026-07-15',
            proceedsCents: cents(1_200_000),
            costBasisCents: cents(2_000_000),
          },
        ],
      },
    },
  });
}

/** Six primary Stratum 4a Investments golden cases (TY 2026). */
export const STRATUM_4A_INVESTMENTS_GOLDEN_RETURNS: readonly Stratum4aGoldenCase[] = [
  {
    id: 'S4A-01',
    stratum: '4a',
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 8949 Exception 1 clean Boxes A & D with aggregate-first cents rounding',
    description:
      'Clean covered Box A ($2,000.40 + $2,000.40 = $4,001) and Box D ($15,000) lots bypass Form 8949 directly onto Schedule D Lines 1a/8a.',
    authorityCitation:
      'IRC § 1(h), § 1222; Form 8949 Instructions (Exception 1); Schedule D Lines 1a & 8a',
    input: buildS4a01Input(2026),
    expected: {
      form8949: {
        isAttached: false,
        requiresException2StatementPdf: false,
        boxes: [
          {
            boxCategory: 'A',
            routingMode: 'EXCEPTION_1_DIRECT_SCH_D',
            lotCount: 2,
            proceedsDollars: wholeDollars(24_001),
            costBasisDollars: wholeDollars(20_000),
            adjustmentDollars: wholeDollars(0),
            gainOrLossDollars: wholeDollars(4_001),
          },
          {
            boxCategory: 'D',
            routingMode: 'EXCEPTION_1_DIRECT_SCH_D',
            lotCount: 1,
            proceedsDollars: wholeDollars(45_000),
            costBasisDollars: wholeDollars(30_000),
            adjustmentDollars: wholeDollars(0),
            gainOrLossDollars: wholeDollars(15_000),
          },
        ],
      },
      scheduleD: {
        isAttached: true,
        netShortTermGainOrLossDollars: wholeDollars(4_001),
        netLongTermGainOrLossDollars: wholeDollars(15_000),
        combinedNetGainOrLossDollars: wholeDollars(19_001),
        form1040Line7aCapitalGainOrLossDollars: wholeDollars(19_001),
        unrecapturedSec1250GainDollars: wholeDollars(0),
        collectibles28PctGainDollars: wholeDollars(0),
        shortTermCarryoverOutDollars: wholeDollars(0),
        longTermCarryoverOutDollars: wholeDollars(0),
        requiresScheduleDTaxWorksheet: false,
      },
      taxableIncomeDollars: wholeDollars(82_901),
      worksheetTaxDollars: wholeDollars(11_906),
      expectedCapitalAssetsLintCodes: [],
      expectedRequiresException2Pdf: false,
    },
  },
  {
    id: 'S4A-02',
    stratum: '4a',
    isPrimary: true,
    taxYear: 2026,
    title: 'Exact 25-row Form 8949 direct boundary with wash-sale code W and non-covered B/E',
    description:
      '10 Box A wash-sale (code W, +$400 disallowed loss each), 5 Box B, and 10 Box E lots stay at exact 25-row limit without triggering Exception 2.',
    authorityCitation: 'IRC § 1091; Form 8949 Instructions (25-row boundary, Code W)',
    input: TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeW2(100_000, 15_000)],
        capitalAssets: { lots: buildS4a02Lots() },
      },
    }),
    expected: {
      form8949: {
        isAttached: true,
        requiresException2StatementPdf: false,
        boxes: [
          {
            boxCategory: 'A',
            routingMode: 'DIRECT_FORM_8949_ROWS',
            lotCount: 10,
            proceedsDollars: wholeDollars(45_000),
            costBasisDollars: wholeDollars(50_000),
            adjustmentDollars: wholeDollars(4_000),
            gainOrLossDollars: wholeDollars(-1_000),
          },
          {
            boxCategory: 'B',
            routingMode: 'DIRECT_FORM_8949_ROWS',
            lotCount: 5,
            proceedsDollars: wholeDollars(15_000),
            costBasisDollars: wholeDollars(10_000),
            adjustmentDollars: wholeDollars(0),
            gainOrLossDollars: wholeDollars(5_000),
          },
          {
            boxCategory: 'E',
            routingMode: 'DIRECT_FORM_8949_ROWS',
            lotCount: 10,
            proceedsDollars: wholeDollars(32_000),
            costBasisDollars: wholeDollars(20_000),
            adjustmentDollars: wholeDollars(0),
            gainOrLossDollars: wholeDollars(12_000),
          },
        ],
      },
      scheduleD: {
        isAttached: true,
        netShortTermGainOrLossDollars: wholeDollars(4_000),
        netLongTermGainOrLossDollars: wholeDollars(12_000),
        combinedNetGainOrLossDollars: wholeDollars(16_000),
        form1040Line7aCapitalGainOrLossDollars: wholeDollars(16_000),
        unrecapturedSec1250GainDollars: wholeDollars(0),
        collectibles28PctGainDollars: wholeDollars(0),
        shortTermCarryoverOutDollars: wholeDollars(0),
        longTermCarryoverOutDollars: wholeDollars(0),
        requiresScheduleDTaxWorksheet: false,
      },
      taxableIncomeDollars: wholeDollars(99_900),
      expectedCapitalAssetsLintCodes: [],
      expectedRequiresException2Pdf: false,
    },
  },
  {
    id: 'S4A-03',
    stratum: '4a',
    isPrimary: true,
    taxYear: 2026,
    title: 'Form 8949 Exception 2 (120 lots > 25) collapsed with Code M & PDF ledger',
    description:
      '120 non-Exception-1 lots across Boxes A, B, D, E collapse into 4 summary rows ("See Attached Statement", "VARIOUS", Code M) and emit PDF ledger.',
    authorityCitation:
      'Form 8949 Instructions (Exception 2 Code M & Attached Statement); Form8949ExceptionReportingStatement.pdf',
    input: TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        w2: [makeW2(140_000, 20_000)],
        capitalAssets: { lots: buildS4a03Lots() },
      },
    }),
    expected: {
      form8949: {
        isAttached: true,
        requiresException2StatementPdf: true,
        boxes: [
          {
            boxCategory: 'A',
            routingMode: 'EXCEPTION_2_SUMMARY_WITH_STATEMENT',
            lotCount: 30,
            proceedsDollars: wholeDollars(54_000),
            costBasisDollars: wholeDollars(63_000),
            adjustmentDollars: wholeDollars(3_000),
            gainOrLossDollars: wholeDollars(-6_000),
          },
          {
            boxCategory: 'B',
            routingMode: 'EXCEPTION_2_SUMMARY_WITH_STATEMENT',
            lotCount: 30,
            proceedsDollars: wholeDollars(75_000),
            costBasisDollars: wholeDollars(60_000),
            adjustmentDollars: wholeDollars(0),
            gainOrLossDollars: wholeDollars(15_000),
          },
          {
            boxCategory: 'D',
            routingMode: 'EXCEPTION_2_SUMMARY_WITH_STATEMENT',
            lotCount: 30,
            proceedsDollars: wholeDollars(90_000),
            costBasisDollars: wholeDollars(75_000),
            adjustmentDollars: wholeDollars(-3_000),
            gainOrLossDollars: wholeDollars(12_000),
          },
          {
            boxCategory: 'E',
            routingMode: 'EXCEPTION_2_SUMMARY_WITH_STATEMENT',
            lotCount: 30,
            proceedsDollars: wholeDollars(117_000),
            costBasisDollars: wholeDollars(90_000),
            adjustmentDollars: wholeDollars(0),
            gainOrLossDollars: wholeDollars(27_000),
          },
        ],
      },
      scheduleD: {
        isAttached: true,
        netShortTermGainOrLossDollars: wholeDollars(9_000),
        netLongTermGainOrLossDollars: wholeDollars(39_000),
        combinedNetGainOrLossDollars: wholeDollars(48_000),
        form1040Line7aCapitalGainOrLossDollars: wholeDollars(48_000),
        unrecapturedSec1250GainDollars: wholeDollars(0),
        collectibles28PctGainDollars: wholeDollars(0),
        shortTermCarryoverOutDollars: wholeDollars(0),
        longTermCarryoverOutDollars: wholeDollars(0),
        requiresScheduleDTaxWorksheet: false,
      },
      taxableIncomeDollars: wholeDollars(155_800),
      expectedCapitalAssetsLintCodes: ['INFO_F8949_EXCEPTION_2_STATEMENT_REQUIRED'],
      expectedRequiresException2Pdf: true,
    },
  },
  {
    id: 'S4A-04',
    stratum: '4a',
    isPrimary: true,
    taxYear: 2026,
    title: 'MFS $1,500 capital loss deduction cap and Capital Loss Carryover Worksheet',
    description:
      'MFS filer with $1,000 prior ST carryover, -$1,000 ST loss, and -$8,000 LT loss is capped at -$1,500 on Line 7a, carrying forward $500 ST and $8,000 LT.',
    authorityCitation: 'IRC § 1211(b)(1), § 1212(b); Schedule D Capital Loss Carryover Worksheet',
    input: buildS4a04Input('MFS'),
    expected: {
      form8949: {
        isAttached: false,
        requiresException2StatementPdf: false,
        boxes: [
          {
            boxCategory: 'A',
            routingMode: 'EXCEPTION_1_DIRECT_SCH_D',
            lotCount: 1,
            proceedsDollars: wholeDollars(4_000),
            costBasisDollars: wholeDollars(5_000),
            adjustmentDollars: wholeDollars(0),
            gainOrLossDollars: wholeDollars(-1_000),
          },
          {
            boxCategory: 'D',
            routingMode: 'EXCEPTION_1_DIRECT_SCH_D',
            lotCount: 1,
            proceedsDollars: wholeDollars(12_000),
            costBasisDollars: wholeDollars(20_000),
            adjustmentDollars: wholeDollars(0),
            gainOrLossDollars: wholeDollars(-8_000),
          },
        ],
      },
      scheduleD: {
        isAttached: true,
        netShortTermGainOrLossDollars: wholeDollars(-2_000),
        netLongTermGainOrLossDollars: wholeDollars(-8_000),
        combinedNetGainOrLossDollars: wholeDollars(-10_000),
        form1040Line7aCapitalGainOrLossDollars: wholeDollars(-1_500),
        unrecapturedSec1250GainDollars: wholeDollars(0),
        collectibles28PctGainDollars: wholeDollars(0),
        shortTermCarryoverOutDollars: wholeDollars(500),
        longTermCarryoverOutDollars: wholeDollars(8_000),
        requiresScheduleDTaxWorksheet: false,
      },
      taxableIncomeDollars: wholeDollars(62_400),
      expectedCapitalAssetsLintCodes: [],
      expectedRequiresException2Pdf: false,
    },
  },
  {
    id: 'S4A-05',
    stratum: '4a',
    isPrimary: true,
    taxYear: 2026,
    title: '25% Unrecaptured Section 1250 gain via Schedule D Tax Worksheet',
    description:
      'Single filer with $250,000 ordinary taxable income, $40,000 unrecaptured § 1250 gain (25%), and $20,000 regular LTCG (15%) -> $69,456 tax.',
    authorityCitation:
      'IRC § 1(h)(1), § 1(h)(6); Schedule D Line 19 & Schedule D Tax Worksheet Lines 35–40',
    input: TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [makeW2(266_100, 50_000)],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('sec1250_1'),
              payer_ref: payerRef('brok_1'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'real_estate',
              securitySymbolOrDesc: 'RENTAL-REALTY-1250',
              dateAcquired: '2018-04-01',
              dateSold: '2026-08-15',
              proceedsCents: cents(14_000_000),
              costBasisCents: cents(10_000_000),
              unrecapturedSec1250GainCents: cents(4_000_000),
            },
            {
              lot_ref: lotRef('ltcg_1'),
              payer_ref: payerRef('brok_1'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'equity',
              securitySymbolOrDesc: 'BROAD-MKT-ETF',
              dateAcquired: '2021-01-15',
              dateSold: '2026-09-20',
              proceedsCents: cents(5_000_000),
              costBasisCents: cents(3_000_000),
            },
          ],
        },
      },
    }),
    expected: {
      form8949: {
        isAttached: false,
        requiresException2StatementPdf: false,
        boxes: [
          {
            boxCategory: 'D',
            routingMode: 'EXCEPTION_1_DIRECT_SCH_D',
            lotCount: 2,
            proceedsDollars: wholeDollars(190_000),
            costBasisDollars: wholeDollars(130_000),
            adjustmentDollars: wholeDollars(0),
            gainOrLossDollars: wholeDollars(60_000),
          },
        ],
      },
      scheduleD: {
        isAttached: true,
        netShortTermGainOrLossDollars: wholeDollars(0),
        netLongTermGainOrLossDollars: wholeDollars(60_000),
        combinedNetGainOrLossDollars: wholeDollars(60_000),
        form1040Line7aCapitalGainOrLossDollars: wholeDollars(60_000),
        unrecapturedSec1250GainDollars: wholeDollars(40_000),
        collectibles28PctGainDollars: wholeDollars(0),
        shortTermCarryoverOutDollars: wholeDollars(0),
        longTermCarryoverOutDollars: wholeDollars(0),
        requiresScheduleDTaxWorksheet: true,
      },
      taxableIncomeDollars: wholeDollars(310_000),
      worksheetTaxDollars: wholeDollars(69_456),
      expectedCapitalAssetsLintCodes: ['INFO_SCH_D_TAX_WORKSHEET_REQUIRED'],
      expectedRequiresException2Pdf: false,
    },
  },
  {
    id: 'S4A-06',
    stratum: '4a',
    isPrimary: true,
    taxYear: 2026,
    title: '28% Collectibles gain + QD + LTCG straddling 15%/20% via Schedule D Tax Worksheet',
    description:
      'MFJ filer with $520,000 ordinary taxable income, $40,000 QD, $80,000 regular LTCG, and $30,000 collectibles gain (28%) -> $147,254 tax.',
    authorityCitation:
      'IRC § 1(h)(4), § 1(h)(11); Schedule D Line 18 & Schedule D Tax Worksheet Lines 41–43',
    input: TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        w2: [makeW2(552_200, 120_000)],
        dividends1099: [
          {
            payer_ref: payerRef('brok_1'),
            box1aOrdinaryDividendsCents: cents(4_000_000),
            box1bQualifiedDividendsCents: cents(4_000_000),
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('ltcg_eq'),
              payer_ref: payerRef('brok_1'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'equity',
              securitySymbolOrDesc: 'SP500-ETF',
              dateAcquired: '2020-02-01',
              dateSold: '2026-07-01',
              proceedsCents: cents(18_000_000),
              costBasisCents: cents(10_000_000),
            },
            {
              lot_ref: lotRef('coll_28'),
              payer_ref: payerRef('brok_1'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'collectible',
              securitySymbolOrDesc: 'GOLD-BULLION-TRUST',
              dateAcquired: '2019-06-01',
              dateSold: '2026-10-15',
              proceedsCents: cents(7_000_000),
              costBasisCents: cents(4_000_000),
              collectibles28PctGainCents: cents(3_000_000),
            },
          ],
        },
      },
    }),
    expected: {
      form8949: {
        isAttached: false,
        requiresException2StatementPdf: false,
        boxes: [
          {
            boxCategory: 'D',
            routingMode: 'EXCEPTION_1_DIRECT_SCH_D',
            lotCount: 2,
            proceedsDollars: wholeDollars(250_000),
            costBasisDollars: wholeDollars(140_000),
            adjustmentDollars: wholeDollars(0),
            gainOrLossDollars: wholeDollars(110_000),
          },
        ],
      },
      scheduleD: {
        isAttached: true,
        netShortTermGainOrLossDollars: wholeDollars(0),
        netLongTermGainOrLossDollars: wholeDollars(110_000),
        combinedNetGainOrLossDollars: wholeDollars(110_000),
        form1040Line7aCapitalGainOrLossDollars: wholeDollars(110_000),
        unrecapturedSec1250GainDollars: wholeDollars(0),
        collectibles28PctGainDollars: wholeDollars(30_000),
        shortTermCarryoverOutDollars: wholeDollars(0),
        longTermCarryoverOutDollars: wholeDollars(0),
        requiresScheduleDTaxWorksheet: true,
      },
      taxableIncomeDollars: wholeDollars(670_000),
      worksheetTaxDollars: wholeDollars(147_254),
      expectedCapitalAssetsLintCodes: ['INFO_SCH_D_TAX_WORKSHEET_REQUIRED'],
      expectedRequiresException2Pdf: false,
    },
  },
];

/** Paired boundary variants for Stratum 4a ($3,000 Single cap vs MFS $1,500 cap + TY 2025 check). */
export const STRATUM_4A_VARIANT_CASES: readonly Stratum4aGoldenCase[] = [
  {
    id: 'S4A-04-SINGLE',
    stratum: '4a',
    isPrimary: false,
    taxYear: 2026,
    title: 'Single $3,000 capital loss cap paired against S4A-04 MFS $1,500 cap',
    description:
      'Same -$2,000 ST and -$8,000 LT loss as S4A-04 filed Single: deducts -$3,000 on Line 7a, exhausts ST carryover ($0 out), and carries forward $7,000 LT.',
    authorityCitation: 'IRC § 1211(b)(1), § 1212(b); Schedule D Capital Loss Carryover Worksheet',
    input: buildS4a04Input('SINGLE'),
    expected: {
      form8949: {
        isAttached: false,
        requiresException2StatementPdf: false,
        boxes: [
          {
            boxCategory: 'A',
            routingMode: 'EXCEPTION_1_DIRECT_SCH_D',
            lotCount: 1,
            proceedsDollars: wholeDollars(4_000),
            costBasisDollars: wholeDollars(5_000),
            adjustmentDollars: wholeDollars(0),
            gainOrLossDollars: wholeDollars(-1_000),
          },
          {
            boxCategory: 'D',
            routingMode: 'EXCEPTION_1_DIRECT_SCH_D',
            lotCount: 1,
            proceedsDollars: wholeDollars(12_000),
            costBasisDollars: wholeDollars(20_000),
            adjustmentDollars: wholeDollars(0),
            gainOrLossDollars: wholeDollars(-8_000),
          },
        ],
      },
      scheduleD: {
        isAttached: true,
        netShortTermGainOrLossDollars: wholeDollars(-2_000),
        netLongTermGainOrLossDollars: wholeDollars(-8_000),
        combinedNetGainOrLossDollars: wholeDollars(-10_000),
        form1040Line7aCapitalGainOrLossDollars: wholeDollars(-3_000),
        unrecapturedSec1250GainDollars: wholeDollars(0),
        collectibles28PctGainDollars: wholeDollars(0),
        shortTermCarryoverOutDollars: wholeDollars(0),
        longTermCarryoverOutDollars: wholeDollars(7_000),
        requiresScheduleDTaxWorksheet: false,
      },
      taxableIncomeDollars: wholeDollars(60_900),
      expectedCapitalAssetsLintCodes: [],
      expectedRequiresException2Pdf: false,
    },
  },
  {
    id: 'S4A-01-2025',
    stratum: '4a',
    isPrimary: false,
    taxYear: 2025,
    title: 'TY 2025 paired Exception 1 Box A/D rounding check',
    description:
      'Verifies TY 2025 ruleset parameterization on Exception 1 direct Schedule D aggregation.',
    authorityCitation: 'IRC § 1(h), § 1222; Schedule D (2025) Instructions',
    input: buildS4a01Input(2025),
    expected: {
      form8949: {
        isAttached: false,
        requiresException2StatementPdf: false,
        boxes: [
          {
            boxCategory: 'A',
            routingMode: 'EXCEPTION_1_DIRECT_SCH_D',
            lotCount: 2,
            proceedsDollars: wholeDollars(24_001),
            costBasisDollars: wholeDollars(20_000),
            adjustmentDollars: wholeDollars(0),
            gainOrLossDollars: wholeDollars(4_001),
          },
          {
            boxCategory: 'D',
            routingMode: 'EXCEPTION_1_DIRECT_SCH_D',
            lotCount: 1,
            proceedsDollars: wholeDollars(45_000),
            costBasisDollars: wholeDollars(30_000),
            adjustmentDollars: wholeDollars(0),
            gainOrLossDollars: wholeDollars(15_000),
          },
        ],
      },
      scheduleD: {
        isAttached: true,
        netShortTermGainOrLossDollars: wholeDollars(4_001),
        netLongTermGainOrLossDollars: wholeDollars(15_000),
        combinedNetGainOrLossDollars: wholeDollars(19_001),
        form1040Line7aCapitalGainOrLossDollars: wholeDollars(19_001),
        unrecapturedSec1250GainDollars: wholeDollars(0),
        collectibles28PctGainDollars: wholeDollars(0),
        shortTermCarryoverOutDollars: wholeDollars(0),
        longTermCarryoverOutDollars: wholeDollars(0),
        requiresScheduleDTaxWorksheet: false,
      },
      taxableIncomeDollars: wholeDollars(83_251),
      expectedCapitalAssetsLintCodes: [],
      expectedRequiresException2Pdf: false,
    },
  },
  {
    id: 'S4A-06-LOSS-OFFSET-2025',
    stratum: '4a',
    isPrimary: false,
    taxYear: 2025,
    title:
      'TY 2025 Schedule D loss offset ordering (ST loss + prior LT carryover -> 28% collectibles first, then 25% § 1250)',
    description:
      'Single filer with -$20,000 ST loss and $5,000 prior LT carryover ($25,000 offset pool) against +$20,000 28% collectibles, +$20,000 25% § 1250, and +$20,000 regular 15% LTCG zeroes collectibles ($0), reduces § 1250 to $15,000, and preserves $20,000 at 15% ($51,013 Schedule D Tax Worksheet vs $53,463 un-offset).',
    authorityCitation:
      'IRC § 1(h)(4), § 1(h)(6); Schedule D (2025) 28% Rate Gain & Unrecaptured § 1250 Gain Worksheets',
    input: TaxIRReturnInputSchema.parse({
      taxYear: 2025,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '24_to_54',
      },
      income: {
        w2: [makeW2(225_750, 51_000, 176_100)],
        capitalAssets: {
          priorLongTermLossCarryoverCents: cents(500_000),
          lots: [
            {
              lot_ref: lotRef('lot_st_loss'),
              payer_ref: payerRef('brok_1'),
              boxCategory: 'A',
              term: 'SHORT_TERM',
              assetClass: 'equity',
              securitySymbolOrDesc: 'ETF-ST-LOSS',
              dateAcquired: '2025-02-10',
              dateSold: '2025-07-15',
              proceedsCents: cents(3_000_000),
              costBasisCents: cents(5_000_000),
            },
            {
              lot_ref: lotRef('lot_coll_28'),
              payer_ref: payerRef('brok_1'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'collectible',
              securitySymbolOrDesc: 'GOLD-COIN-LOT',
              dateAcquired: '2020-03-01',
              dateSold: '2025-08-20',
              proceedsCents: cents(6_000_000),
              costBasisCents: cents(4_000_000),
              collectibles28PctGainCents: cents(2_000_000),
            },
            {
              lot_ref: lotRef('lot_1250'),
              payer_ref: payerRef('brok_1'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'real_estate',
              securitySymbolOrDesc: 'RENTAL-1250-LOT',
              dateAcquired: '2018-05-01',
              dateSold: '2025-09-10',
              proceedsCents: cents(12_000_000),
              costBasisCents: cents(10_000_000),
              unrecapturedSec1250GainCents: cents(2_000_000),
            },
            {
              lot_ref: lotRef('lot_ltcg_15'),
              payer_ref: payerRef('brok_1'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              assetClass: 'equity',
              securitySymbolOrDesc: 'BROAD-MKT-ETF',
              dateAcquired: '2021-01-15',
              dateSold: '2025-10-05',
              proceedsCents: cents(5_000_000),
              costBasisCents: cents(3_000_000),
            },
          ],
        },
      },
    }),
    expected: {
      form8949: {
        isAttached: false,
        requiresException2StatementPdf: false,
        boxes: [
          {
            boxCategory: 'A',
            routingMode: 'EXCEPTION_1_DIRECT_SCH_D',
            lotCount: 1,
            proceedsDollars: wholeDollars(30_000),
            costBasisDollars: wholeDollars(50_000),
            adjustmentDollars: wholeDollars(0),
            gainOrLossDollars: wholeDollars(-20_000),
          },
          {
            boxCategory: 'D',
            routingMode: 'EXCEPTION_1_DIRECT_SCH_D',
            lotCount: 3,
            proceedsDollars: wholeDollars(230_000),
            costBasisDollars: wholeDollars(170_000),
            adjustmentDollars: wholeDollars(0),
            gainOrLossDollars: wholeDollars(60_000),
          },
        ],
      },
      scheduleD: {
        isAttached: true,
        netShortTermGainOrLossDollars: wholeDollars(-20_000),
        netLongTermGainOrLossDollars: wholeDollars(55_000),
        combinedNetGainOrLossDollars: wholeDollars(35_000),
        form1040Line7aCapitalGainOrLossDollars: wholeDollars(35_000),
        unrecapturedSec1250GainDollars: wholeDollars(15_000),
        collectibles28PctGainDollars: wholeDollars(0),
        shortTermCarryoverOutDollars: wholeDollars(0),
        longTermCarryoverOutDollars: wholeDollars(0),
        requiresScheduleDTaxWorksheet: true,
      },
      taxableIncomeDollars: wholeDollars(245_000),
      worksheetTaxDollars: wholeDollars(51_013),
      expectedCapitalAssetsLintCodes: ['INFO_SCH_D_TAX_WORKSHEET_REQUIRED'],
      expectedRequiresException2Pdf: false,
    },
  },
];
