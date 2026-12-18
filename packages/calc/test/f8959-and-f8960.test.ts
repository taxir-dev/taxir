import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  bizRef,
  cents,
  employerRef,
  getRuleset,
  lotRef,
  payerRef,
  rentalRef,
  w2Ref,
  wholeDollars,
  type AuditTraceEntry,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { computeForm8959Tier2 } from '../src/forms/f8959.js';
import { computeForm8960Tier2 } from '../src/forms/f8960.js';

function makeInput(raw: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear: raw.taxYear ?? 2026,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      ...raw.header,
    },
    income: {
      w2: [],
      ...raw.income,
    },
    ...raw,
  });
}

describe('@taxir/calc Tier 2: Form 8959 Additional Medicare Tax & Form 8960 NIIT', () => {
  it('computes Form 8959 Part I (W-2 wages), Part II (SE income with 0.9235 factor), and Part V (excess Box 6 credit)', () => {
    // 1. Single with W-2 $150,000 + Schedule C $100,000 (net SE = $92,350; remaining threshold = $50,000; excess SE = $42,350 -> $381)
    const mixedInput = makeInput({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(15_000_000),
            box5MedicareWagesCents: cents(15_000_000),
            box6MedicareTaxWithheldCents: cents(217_500), // exact 1.45%
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(10_000_000),
          },
        ],
      },
    });

    const mixedTrace: AuditTraceEntry[] = [];
    const mixedRes = computeForm8959Tier2({
      input: mixedInput,
      record: (entry) => mixedTrace.push(entry),
    });

    expect(mixedRes.isAttached).toBe(true);
    expect(mixedRes.filingThresholdDollars).toBe(200_000);
    expect(mixedRes.w2MedicareWagesDollars).toBe(150_000);
    expect(mixedRes.additionalMedicareTaxOnWagesDollars).toBe(0);
    expect(mixedRes.netSeEarningsDollars).toBe(92_350);
    expect(mixedRes.remainingThresholdForSeDollars).toBe(50_000);
    expect(mixedRes.additionalMedicareTaxOnSeDollars).toBe(381); // 42,350 * 0.009 = 381.15 -> 381
    expect(mixedRes.totalAdditionalMedicareTaxLine18Dollars).toBe(381);
    expect(mixedRes.excessBox6MedicareWithholdingCreditLine24Dollars).toBe(0);
    expect(mixedTrace.map((t) => t.lineId)).toContain('f8959.line18');
    expect(mixedTrace.map((t) => t.lineId)).toContain('f8959.line24');

    // 2. Single with $300,000 Box 5 at one employer and $5,250 Box 6 withheld ($4,350 base + $900 addl)
    const highWageSingle = makeInput({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(30_000_000),
            box5MedicareWagesCents: cents(30_000_000),
            box6MedicareTaxWithheldCents: cents(525_000),
          },
        ],
      },
    });
    const highRes = computeForm8959Tier2({ input: highWageSingle });
    expect(highRes.isAttached).toBe(true);
    expect(highRes.additionalMedicareTaxOnWagesDollars).toBe(900);
    expect(highRes.totalAdditionalMedicareTaxLine18Dollars).toBe(900);
    expect(highRes.excessBox6MedicareWithholdingCreditLine24Dollars).toBe(900);

    // 3. MFJ Spouse A earns $220,000 (employer withheld 0.9% over $200k = $180), Spouse B earns $0 -> Line 18 = $0, Line 24 = $180 credit
    const mfjOverwithheld = makeInput({
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
      },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(22_000_000),
            box5MedicareWagesCents: cents(22_000_000),
            box6MedicareTaxWithheldCents: cents(337_000), // 1.45% * 220k ($3,190) + 0.9% * 20k ($180)
          },
        ],
      },
    });
    const mfjCreditRes = computeForm8959Tier2({ input: mfjOverwithheld });
    expect(mfjCreditRes.isAttached).toBe(true);
    expect(mfjCreditRes.filingThresholdDollars).toBe(250_000);
    expect(mfjCreditRes.totalAdditionalMedicareTaxLine18Dollars).toBe(0);
    expect(mfjCreditRes.excessBox6MedicareWithholdingCreditLine24Dollars).toBe(180);

    // 4. MFS $125,000 threshold & two-earner MFJ $250,000 threshold ($160k + $160k = $320k -> $630)
    const mfsInput = makeInput({
      header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(17_500_000),
            box5MedicareWagesCents: cents(17_500_000),
            box6MedicareTaxWithheldCents: cents(253_750),
          },
        ],
      },
    });
    const mfsRes = computeForm8959Tier2({ input: mfsInput });
    expect(mfsRes.filingThresholdDollars).toBe(125_000);
    expect(mfsRes.totalAdditionalMedicareTaxLine18Dollars).toBe(450);

    // 5. SE-exempt (Totalization) skips Part II SE Medicare tax; sub-threshold MFJ does not attach
    const subThresholdMfj = makeInput({
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(12_000_000),
            box5MedicareWagesCents: cents(12_000_000),
            box6MedicareTaxWithheldCents: cents(174_000),
          },
          {
            w2_ref: w2Ref('w2_2'),
            employer_ref: employerRef('emp_2'),
            owner: 'SPOUSE',
            box1WagesCents: cents(12_000_000),
            box5MedicareWagesCents: cents(12_000_000),
            box6MedicareTaxWithheldCents: cents(174_000),
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(5_000_000),
          },
        ],
      },
      selfEmployment: { exemptTotalizationInd: true },
    });
    const subRes = computeForm8959Tier2({ input: subThresholdMfj });
    expect(subRes.isAttached).toBe(false);
    expect(subRes.netSeEarningsDollars).toBe(0);
    expect(subRes.totalAdditionalMedicareTaxLine18Dollars).toBe(0);
    expect(subRes.excessBox6MedicareWithholdingCreditLine24Dollars).toBe(0);
  });

  it('enforces the critical QSS filing status asymmetry: Form 8959 uses $200,000 while Form 8960 uses $250,000', () => {
    for (const taxYear of [2025, 2026] as const) {
      // QSS with $225,000 W-2 Box 5 wages ($205,000 W-2 + $20,000 dividends -> $225,000 MAGI)
      const qss225kMagi = makeInput({
        taxYear,
        header: { filingStatus: 'QSS', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(20_500_000),
              box5MedicareWagesCents: cents(20_500_000),
              box6MedicareTaxWithheldCents: cents(297_250),
            },
          ],
          dividends1099: [
            {
              payer_ref: payerRef('div_1'),
              box1aOrdinaryDividendsCents: cents(2_000_000),
              box1bQualifiedDividendsCents: cents(2_000_000),
            },
          ],
        },
      });

      const f8959At225 = computeForm8959Tier2({ input: qss225kMagi });
      const f8960At225 = computeForm8960Tier2({ input: qss225kMagi });

      expect(f8959At225.isAttached).toBe(true);
      expect(f8959At225.filingThresholdDollars).toBe(200_000);
      expect(f8959At225.totalAdditionalMedicareTaxLine18Dollars).toBe(45); // ($205k - $200k) * 0.9%

      expect(f8960At225.isAttached).toBe(false);
      expect(f8960At225.filingThresholdDollars).toBe(250_000);
      expect(f8960At225.magiWithForm2555AddBackDollars).toBe(225_000);
      expect(f8960At225.excessMagiOverThresholdDollars).toBe(0);
      expect(f8960At225.netInvestmentIncomeTaxLine17Dollars).toBe(0);

      // QSS with $225,000 W-2 wages + $20,000 dividends ($245,000 MAGI): Form 8959 = $225, Form 8960 = $0
      const qss225kWages = makeInput({
        taxYear,
        header: { filingStatus: 'QSS', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(22_500_000),
              box5MedicareWagesCents: cents(22_500_000),
              box6MedicareTaxWithheldCents: cents(348_750), // 1.45%*225k + 0.9%*25k
            },
          ],
          dividends1099: [
            {
              payer_ref: payerRef('div_1'),
              box1aOrdinaryDividendsCents: cents(2_000_000),
            },
          ],
        },
      });

      const f8959Wages225 = computeForm8959Tier2({ input: qss225kWages });
      const f8960Wages225 = computeForm8960Tier2({ input: qss225kWages });

      expect(f8959Wages225.totalAdditionalMedicareTaxLine18Dollars).toBe(225);
      expect(f8959Wages225.excessBox6MedicareWithholdingCreditLine24Dollars).toBe(225);
      expect(f8960Wages225.isAttached).toBe(false);
      expect(f8960Wages225.netInvestmentIncomeTaxLine17Dollars).toBe(0);

      // Above $250,000 ($225,000 wages + $50,000 dividends = $275,000 MAGI): Form 8960 applies $250k threshold
      const qss275k = makeInput({
        taxYear,
        header: { filingStatus: 'QSS', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: qss225kWages.income.w2,
          dividends1099: [
            {
              payer_ref: payerRef('div_1'),
              box1aOrdinaryDividendsCents: cents(5_000_000),
            },
          ],
        },
      });
      const f8960At275 = computeForm8960Tier2({ input: qss275k });
      expect(f8960At275.isAttached).toBe(true);
      expect(f8960At275.excessMagiOverThresholdDollars).toBe(25_000);
      expect(f8960At275.taxableNiiBaseDollars).toBe(25_000);
      expect(f8960At275.netInvestmentIncomeTaxLine17Dollars).toBe(950); // 3.8% * $25,000
    }
  });

  it('computes Form 8960 NII across interest, dividends, Schedule D gains/losses, passive rentals, itemized investment interest, and Form 2555 add-back', () => {
    const ruleset2026 = getRuleset(2026);
    const trace: AuditTraceEntry[] = [];

    // Taxable interest $15k + tax-exempt interest $50k (excluded) + dividends $25k + exempt-interest div $10k (excluded)
    // + LTCG $40k + passive Schedule E rental net $20k ($30k rent - $10k expenses)
    // - itemized investment interest $8k - Form 8960 allocable expenses $2k = $90,000 NII
    // W-2 wages $180k + $90k NII + $10k investment interest doesn't reduce AGI -> AGI = $280,000
    // + Form 2555 add-back $20,000 -> MAGI = $300,000; MFJ threshold $250,000 -> excess MAGI = $50,000
    // min($90k NII, $50k excess) = $50,000 -> 3.8% = $1,900
    const complexInput = makeInput({
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(18_000_000),
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('int_1'),
            box1InterestIncomeCents: cents(1_500_000),
            box8TaxExemptInterestCents: cents(5_000_000), // excluded from NII & MAGI
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(2_500_000),
            box1bQualifiedDividendsCents: cents(2_000_000),
            box12ExemptInterestDividendsCents: cents(1_000_000), // excluded
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_1'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-10',
              dateSold: '2026-06-15',
              proceedsCents: cents(10_000_000),
              costBasisCents: cents(6_000_000),
            },
          ],
        },
        scheduleERentals: [
          {
            rental_ref: rentalRef('rent_1'),
            rentsReceivedCents: cents(3_000_000),
            taxesCents: cents(400_000),
            repairsCents: cents(600_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalRealEstateTaxCents: cents(3_000_000),
          investmentInterestCents: cents(800_000), // $8,000 Schedule A Line 9
        },
      },
      niit: {
        investmentExpensesAllocableToNiiCents: cents(200_000), // $2,000 Form 8960
        form2555ExcludedForeignIncomeCents: cents(2_000_000), // $20,000 IRC § 1411(d) add-back
      },
    });

    const niitRes = computeForm8960Tier2({
      input: complexInput,
      ruleset: ruleset2026,
      form2555ExcludedDollars: wholeDollars(2_000_000 / 100), // should not double-count
      record: (entry) => trace.push(entry),
    });

    expect(niitRes.isAttached).toBe(true);
    expect(niitRes.filingThresholdDollars).toBe(250_000);
    expect(niitRes.netInvestmentIncomeDollars).toBe(90_000);
    expect(niitRes.magiWithForm2555AddBackDollars).toBe(300_000);
    expect(niitRes.excessMagiOverThresholdDollars).toBe(50_000);
    expect(niitRes.taxableNiiBaseDollars).toBe(50_000);
    expect(niitRes.netInvestmentIncomeTaxLine17Dollars).toBe(1_900);
    expect(trace.map((t) => t.lineId)).toContain('f8960.line17');

    // Net capital loss (-$3,000 on Form 1040 Line 7a) reduces NII from $10,000 interest to $7,000;
    // MFS threshold $125,000 with $210,000 W-2 + $7,000 net NII -> MAGI = $217,000 -> NIIT on $7,000 = $266
    const capLossInput = makeInput({
      header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(21_000_000),
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('int_1'),
            box1InterestIncomeCents: cents(1_000_000),
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_loss'),
              boxCategory: 'A',
              term: 'SHORT_TERM',
              dateAcquired: '2026-01-10',
              dateSold: '2026-05-10',
              proceedsCents: cents(1_000_000),
              costBasisCents: cents(2_000_000), // -$10,000 loss -> -$3,000 (actually -$1,500 MFS!)
            },
          ],
        },
      },
    });
    const capLossRes = computeForm8960Tier2({ input: capLossInput });
    expect(capLossRes.filingThresholdDollars).toBe(125_000);
    expect(capLossRes.netInvestmentIncomeDollars).toBe(8_500); // $10,000 - $1,500 MFS loss cap
    expect(capLossRes.magiWithForm2555AddBackDollars).toBe(218_500);
    expect(capLossRes.taxableNiiBaseDollars).toBe(8_500);
    expect(capLossRes.netInvestmentIncomeTaxLine17Dollars).toBe(323); // 3.8% * 8,500 = $323
  });
});
