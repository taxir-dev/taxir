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
import { calculateReturn } from '../src/forms/f1040.js';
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

  it('caps Form 8960 Line 9a investment interest at Schedule A Line 9 allowed deduction and zeroes it when taking the Standard Deduction (F3)', () => {
    // (a) Itemizer with $12k investment interest, $3k basic NII ($2k interest + $1k non-qualified div), $50k LTCG
    // Basic NII caps Sch A Line 9 at $3k -> Form 8960 Line 9a deducts $3k (NOT $12k) -> NII = $2k + $5k + $50k - $3k = $54k
    const cappedItemizer = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(25_000_000), // $250k
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('int_1'),
            box1InterestIncomeCents: cents(200_000), // $2k
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(500_000), // $5k ordinary
            box1bQualifiedDividendsCents: cents(400_000), // $4k qualified -> $1k non-qual
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_lt'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-10',
              dateSold: '2025-06-15',
              proceedsCents: cents(10_000_000),
              costBasisCents: cents(5_000_000), // $50k LTCG
            },
          ],
        },
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          mortgageInterestLine8aCents: cents(2_000_000), // $20k
          investmentInterestCents: cents(1_200_000), // $12k -> capped at $3k
        },
      },
    });
    const standaloneCapped = computeForm8960Tier2({ input: cappedItemizer });
    const fullCapped = calculateReturn(cappedItemizer);
    expect(standaloneCapped.netInvestmentIncomeDollars).toBe(54_000);
    expect(fullCapped.forms.form8960).toEqual(standaloneCapped);

    // (b) Standard deduction filer with $10k investment interest & $15k taxable interest -> Form 8960 Line 9a = $0
    const stdFiler = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(25_000_000),
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('int_1'),
            box1InterestIncomeCents: cents(1_500_000), // $15k
          },
        ],
      },
      deductions: {
        method: 'STANDARD', // $15,750 standard > $10,000 itemized -> selects STANDARD
        itemized: {
          investmentInterestCents: cents(1_000_000), // $10k
        },
      },
    });
    const standaloneStd = computeForm8960Tier2({ input: stdFiler });
    const fullStd = calculateReturn(stdFiler);
    expect(fullStd.forms.pass3?.selectedMethod).toBe('STANDARD');
    expect(standaloneStd.netInvestmentIncomeDollars).toBe(15_000);
    expect(fullStd.forms.form8960).toEqual(standaloneStd);
  });

  it('maintains standalone vs calculateReturn Form 8960 parity for Form 8606 MAGI (excluded from NII), Form 2555 add-back without double-count, and RE Pro NII exclusion (F4)', () => {
    // 1. Form 8606 taxable conversion included in Line 13 MAGI, excluded from Part I NII (IRC § 1411(c)(5))
    const f8606NiitInput = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(16_000_000), // $160k
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(3_000_000), // $30k
            box1bQualifiedDividendsCents: cents(3_000_000),
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          totalRothConversionsCents: cents(4_000_000), // $40k taxable conversion -> MAGI $230k, NII $30k
        },
      ],
    });
    const standalone8606 = computeForm8960Tier2({ input: f8606NiitInput });
    const full8606 = calculateReturn(f8606NiitInput);
    expect(standalone8606.netInvestmentIncomeDollars).toBe(30_000);
    expect(standalone8606.magiWithForm2555AddBackDollars).toBe(230_000);
    expect(standalone8606.netInvestmentIncomeTaxLine17Dollars).toBe(1_140);
    expect(full8606.forms.form8960).toEqual(standalone8606);

    // 2. Standalone Form 2555 add-back parity (no input.niit) AND anti-double-count (both input.form2555 & input.niit)
    const expatDualFeie = makeInput({
      taxYear: 2026,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        residesAbroadInd: true,
      },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_tp'),
            employer_ref: employerRef('emp_tp'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(13_290_000),
          },
          {
            w2_ref: w2Ref('w2_sp'),
            employer_ref: employerRef('emp_sp'),
            owner: 'SPOUSE',
            box1WagesCents: cents(13_290_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_f'),
            box1aOrdinaryDividendsCents: cents(3_000_000), // $30k
          },
        ],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_tp'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2023-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2023-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(13_290_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
        {
          owner: 'SPOUSE',
          employer_ref: employerRef('emp_sp'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2023-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2023-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(13_290_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    });
    const standaloneExpat = computeForm8960Tier2({ input: expatDualFeie });
    const fullExpat = calculateReturn(expatDualFeie);
    expect(standaloneExpat.magiWithForm2555AddBackDollars).toBe(295_800);
    expect(standaloneExpat.netInvestmentIncomeTaxLine17Dollars).toBe(1_140);
    expect(fullExpat.forms.form8960).toEqual(standaloneExpat);

    const expatWithNiitDuplicate = makeInput({
      ...expatDualFeie,
      niit: {
        form2555ExcludedForeignIncomeCents: cents(26_580_000),
      },
    });
    const standaloneNoDouble = computeForm8960Tier2({ input: expatWithNiitDuplicate });
    expect(standaloneNoDouble.magiWithForm2555AddBackDollars).toBe(295_800);
    expect(standaloneNoDouble.netInvestmentIncomeTaxLine17Dollars).toBe(1_140);
    expect(calculateReturn(expatWithNiitDuplicate).forms.form8960).toEqual(standaloneNoDouble);

    // 3. Standalone RE Pro non-passive rental loss must NOT reduce Form 8960 NII
    const reProNiit = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(26_000_000), // $260k
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(3_000_000), // $30k
          },
        ],
        scheduleERentals: [
          {
            rental_ref: rentalRef('repro_1'),
            realEstateProfessionalInd: true,
            rentsReceivedCents: cents(1_000_000),
            repairsCents: cents(4_000_000), // -$30k non-passive loss -> AGI = $260k, NII remains $30k
          },
        ],
      },
    });
    const standaloneRePro = computeForm8960Tier2({ input: reProNiit });
    const fullRePro = calculateReturn(reProNiit);
    expect(standaloneRePro.netInvestmentIncomeDollars).toBe(30_000);
    expect(standaloneRePro.magiWithForm2555AddBackDollars).toBe(260_000);
    expect(standaloneRePro.netInvestmentIncomeTaxLine17Dollars).toBe(1_140);
    expect(fullRePro.forms.form8960).toEqual(standaloneRePro);

    // 4. BUG-F4-2 Repro 2A: plain ComputedForm8582Tier2 with RE Pro loss (-$30k) must NOT wipe out $30k NII
    // Both needsSnapshot === true (partial params) and needsSnapshot === false (all full.forms.* params)
    const partialLossPlain8582 = computeForm8960Tier2({
      input: reProNiit,
      form8582: fullRePro.forms.form8582,
    });
    expect(partialLossPlain8582).toEqual(fullRePro.forms.form8960);

    const allParamsLossPlain8582 = computeForm8960Tier2({
      input: reProNiit,
      agiDollars: fullRePro.forms.f1040.line11AdjustedGrossIncome,
      taxableInterestDollars: fullRePro.forms.f1040.line2bTaxableInterest,
      ordinaryDividendsDollars: fullRePro.forms.f1040.line3bOrdinaryDividends,
      capitalGainDistributionsDollars: fullRePro.forms.f1040.line7aCapitalGainDistributions,
      scheduleD: fullRePro.forms.scheduleD,
      scheduleE: fullRePro.forms.scheduleE,
      form8582: fullRePro.forms.form8582,
      scheduleA: fullRePro.forms.scheduleA,
    });
    expect(allParamsLossPlain8582).toEqual(fullRePro.forms.form8960);

    // 5. BUG-F4-2 Repro 2B: plain ComputedForm8582Tier2 with RE Pro gain (+$50k) must NOT invent phantom NIIT
    const reProGain = makeInput({
      ...reProNiit,
      income: {
        ...reProNiit.income,
        scheduleERentals: [
          {
            rental_ref: rentalRef('repro_gain'),
            realEstateProfessionalInd: true,
            rentsReceivedCents: cents(6_000_000),
            taxesCents: cents(1_000_000), // +$50k RE Pro non-passive gain
          },
        ],
      },
    });
    const fullReProGain = calculateReturn(reProGain);
    expect(fullReProGain.forms.form8960?.netInvestmentIncomeDollars).toBe(30_000);
    expect(fullReProGain.forms.form8960?.netInvestmentIncomeTaxLine17Dollars).toBe(1_140);

    const partialGainPlain8582 = computeForm8960Tier2({
      input: reProGain,
      form8582: fullReProGain.forms.form8582,
    });
    expect(partialGainPlain8582).toEqual(fullReProGain.forms.form8960);

    const allParamsGainPlain8582 = computeForm8960Tier2({
      input: reProGain,
      agiDollars: fullReProGain.forms.f1040.line11AdjustedGrossIncome,
      taxableInterestDollars: fullReProGain.forms.f1040.line2bTaxableInterest,
      ordinaryDividendsDollars: fullReProGain.forms.f1040.line3bOrdinaryDividends,
      capitalGainDistributionsDollars: fullReProGain.forms.f1040.line7aCapitalGainDistributions,
      scheduleD: fullReProGain.forms.scheduleD,
      scheduleE: fullReProGain.forms.scheduleE,
      form8582: fullReProGain.forms.form8582,
      scheduleA: fullReProGain.forms.scheduleA,
    });
    expect(allParamsGainPlain8582).toEqual(fullReProGain.forms.form8960);

    // 6. BUG-F4-2 synthetic override: genuine synthetic form8582 differing from input's Schedule E is still honored
    const synthetic8582 = {
      ...fullReProGain.forms.form8582!,
      netScheduleEToSchedule1Line5Dollars: wholeDollars(10_000),
    };
    const syntheticPartialRes = computeForm8960Tier2({
      input: reProGain,
      form8582: synthetic8582,
    });
    expect(syntheticPartialRes.netInvestmentIncomeDollars).toBe(40_000);

    const syntheticAllParamsRes = computeForm8960Tier2({
      input: reProGain,
      agiDollars: fullReProGain.forms.f1040.line11AdjustedGrossIncome,
      taxableInterestDollars: fullReProGain.forms.f1040.line2bTaxableInterest,
      ordinaryDividendsDollars: fullReProGain.forms.f1040.line3bOrdinaryDividends,
      capitalGainDistributionsDollars: fullReProGain.forms.f1040.line7aCapitalGainDistributions,
      scheduleD: fullReProGain.forms.scheduleD,
      scheduleE: fullReProGain.forms.scheduleE,
      form8582: synthetic8582,
      scheduleA: fullReProGain.forms.scheduleA,
    });
    expect(syntheticAllParamsRes.netInvestmentIncomeDollars).toBe(40_000);
  });

  it('narrows Form 8960 Line 13 Form 2555 MAGI add-back strictly to IRC § 1411(d)(1) FEIE minus allocable Line 44 (excluding housing exclusion & deduction)', () => {
    // 1. Single TY 2025: $250k foreign wages + $20k interest; $130k FEIE + $25k housing exclusion (Line 45 = $155k)
    // AGI = $115,000; Form 8960 Line 13 MAGI = $115,000 + $130,000 = $245,000 (NOT $270,000!)
    // Excess = $45,000; NII = $20,000 -> NIIT = 3.8% * $20,000 = $760
    const singleHousing = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(25_000_000),
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('int_1'),
            box1InterestIncomeCents: cents(2_000_000),
          },
        ],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_1'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(22_500_000),
          employerProvidedHousingCents: cents(2_500_000),
          claimsHousingExclusionOrDeductionInd: true,
          housingLocalityCd: 'GB_LONDON',
          qualifiedHousingExpensesCents: cents(4_580_000), // $45,800 - $20,800 base = $25,000 Line 36
        },
      ],
    });
    const standaloneSingle = computeForm8960Tier2({ input: singleHousing });
    const fullSingle = calculateReturn(singleHousing);
    expect(fullSingle.forms.f1040.line11AdjustedGrossIncome).toBe(115_000);
    expect(standaloneSingle.magiWithForm2555AddBackDollars).toBe(245_000);
    expect(standaloneSingle.excessMagiOverThresholdDollars).toBe(45_000);
    expect(standaloneSingle.netInvestmentIncomeTaxLine17Dollars).toBe(760);
    expect(fullSingle.forms.form8960).toEqual(standaloneSingle);

    // 2. Threshold-crossing case (S7-07-2025 / 2025 i1040gi p. 113): MFJ TY 2025, $240k foreign wages + $15k div,
    // $130k FEIE + $39,200 London housing exclusion -> AGI = $85,800, Form 8960 Line 13 MAGI = $215,800 <= $250,000 -> $0 NIIT!
    const mfjThreshold = makeInput({
      taxYear: 2025,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        residesAbroadInd: true,
      },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(24_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(1_500_000),
          },
        ],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_1'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(20_000_000),
          employerProvidedHousingCents: cents(4_000_000),
          claimsHousingExclusionOrDeductionInd: true,
          housingLocalityCd: 'GB_LONDON',
          qualifiedHousingExpensesCents: cents(6_000_000), // $60k - $20.8k = $39.2k housing exclusion
        },
      ],
    });
    const standaloneThreshold = computeForm8960Tier2({ input: mfjThreshold });
    const fullThreshold = calculateReturn(mfjThreshold);
    expect(fullThreshold.forms.f1040.line11AdjustedGrossIncome).toBe(85_800);
    expect(standaloneThreshold.magiWithForm2555AddBackDollars).toBe(215_800);
    expect(standaloneThreshold.excessMagiOverThresholdDollars).toBe(0);
    expect(standaloneThreshold.netInvestmentIncomeTaxLine17Dollars).toBe(0);
    expect(standaloneThreshold.isAttached).toBe(false);
    expect(fullThreshold.forms.form8960).toEqual(standaloneThreshold);
    expect(fullThreshold.attachedForms).not.toContain('F8960');

    // 3. MFJ dual Form 2555 (Lines 42 + 36 + 44 + 50 on Taxpayer; Line 42 on Spouse; Totalization SE-exempt)
    // AGI = $49,635; per-filing add-back = $222,353 -> MAGI = $271,988 -> excess $21,988 -> NIIT = $836!
    const mfjDualExpat = makeInput({
      taxYear: 2025,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        residesAbroadInd: true,
      },
      selfEmployment: {
        exemptTotalizationInd: true,
        totalizationCountryCd: 'GB',
      },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_tp'),
            employer_ref: employerRef('emp_tp'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(13_000_000), // $100k wages + $30k emp housing
          },
          {
            w2_ref: w2Ref('w2_sp'),
            employer_ref: employerRef('emp_sp'),
            owner: 'SPOUSE',
            box1WagesCents: cents(10_000_000),
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_tp'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(4_000_000),
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('int_1'),
            box1InterestIncomeCents: cents(4_000_000), // $40k NII
          },
        ],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_tp'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(10_000_000),
          employerProvidedHousingCents: cents(3_000_000),
          foreignSelfEmploymentIncomeCents: cents(4_000_000),
          allocableDeductionsCents: cents(1_000_000),
          claimsHousingExclusionOrDeductionInd: true,
          housingLocalityCd: 'GB_LONDON',
          qualifiedHousingExpensesCents: cents(6_500_000),
        },
        {
          owner: 'SPOUSE',
          employer_ref: employerRef('emp_sp'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'JP',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(10_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    });
    const standaloneDual = computeForm8960Tier2({ input: mfjDualExpat });
    const fullDual = calculateReturn(mfjDualExpat);
    expect(fullDual.forms.f1040.line11AdjustedGrossIncome).toBe(49_635);
    expect(standaloneDual.magiWithForm2555AddBackDollars).toBe(271_988);
    expect(standaloneDual.excessMagiOverThresholdDollars).toBe(21_988);
    expect(standaloneDual.netInvestmentIncomeTaxLine17Dollars).toBe(836);
    expect(fullDual.forms.form8960).toEqual(standaloneDual);
  });

  it('gives authoritative structured input.form2555 precedence over legacy input.niit.form2555ExcludedForeignIncomeCents (FIX-6)', () => {
    // 1. Counterexample 5A: S7-07-2025 ($130k FEIE + $39.2k London housing exclusion) + legacy input.niit ($169.2k)
    // Structured Form 2555 IRC § 1411(d)(1) add-back is strictly $130,000 -> MAGI = $215,800 <= $250k -> $0 NIIT!
    const ce5a = makeInput({
      taxYear: 2025,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        residesAbroadInd: true,
      },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_5a'),
            employer_ref: employerRef('emp_5a'),
            box1WagesCents: cents(24_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_5a'),
            box1aOrdinaryDividendsCents: cents(1_500_000),
          },
        ],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_5a'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(20_000_000),
          employerProvidedHousingCents: cents(4_000_000),
          claimsHousingExclusionOrDeductionInd: true,
          housingLocalityCd: 'GB_LONDON',
          qualifiedHousingExpensesCents: cents(6_000_000),
        },
      ],
      niit: {
        form2555ExcludedForeignIncomeCents: cents(16_920_000), // Legacy total incl. housing exclusion
      },
    });
    const full5a = calculateReturn(ce5a);
    const standalone5a = computeForm8960Tier2({ input: ce5a });
    expect(full5a.forms.form8960?.magiWithForm2555AddBackDollars).toBe(215_800);
    expect(full5a.forms.form8960?.netInvestmentIncomeTaxLine17Dollars).toBe(0);
    expect(full5a.forms.form8960?.isAttached).toBe(false);
    expect(standalone5a).toEqual(full5a.forms.form8960);

    // 2. Counterexample 5B: Disqualified Form 2555 (PPT = 200 < 330 -> $0 excluded from AGI) + legacy input.niit ($130k)
    // Wages are already in AGI ($190k); legacy input.niit MUST NOT double-count them -> MAGI = $190,000, NIIT = $0!
    const ce5b = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_5b'),
            employer_ref: employerRef('emp_5b'),
            box1WagesCents: cents(18_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_5b'),
            box1aOrdinaryDividendsCents: cents(1_000_000),
          },
        ],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_5b'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2025-01-01',
          qualificationTest: 'PHYSICAL_PRESENCE',
          qualifyingDaysInTaxYear: 200, // Disqualified
          foreignEmployerWagesCents: cents(18_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
      niit: {
        form2555ExcludedForeignIncomeCents: cents(13_000_000),
      },
    });
    const full5b = calculateReturn(ce5b);
    const standalone5b = computeForm8960Tier2({ input: ce5b });
    expect(full5b.forms.f1040.line11AdjustedGrossIncome).toBe(190_000);
    expect(full5b.forms.form8960?.magiWithForm2555AddBackDollars).toBe(190_000);
    expect(full5b.forms.form8960?.netInvestmentIncomeTaxLine17Dollars).toBe(0);
    expect(full5b.forms.form8960?.isAttached).toBe(false);
    expect(standalone5b).toEqual(full5b.forms.form8960);
  });
});
