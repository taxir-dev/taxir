import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  cents,
  depRef,
  employerRef,
  getRuleset,
  payerRef,
  w2Ref,
  wholeDollars,
  type AuditTraceEntry,
  type ComputedForm2555Tier3,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { computeForm1116Tier3, isSec901jSanctionedCountry } from '../src/forms/f1116.js';
import { computeForm8959Tier2 } from '../src/forms/f8959.js';
import { computeForm8960Tier2 } from '../src/forms/f8960.js';
import { computeSchedule8812Tier1 } from '../src/forms/sch-8812.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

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

describe('@taxir/calc Tier 3: Form 1116 Multi-Basket Foreign Tax Credit', () => {
  it('auto-synthesizes PASSIVE taxes from 1099-INT Box 6 and 1099-DIV Box 7 and avoids double counting when explicit PASSIVE basket is provided', () => {
    for (const taxYear of [2025, 2026] as const) {
      const ruleset = getRuleset(taxYear);

      // Synthesized from 1099-INT Box 6 ($200) + 1099-DIV Box 7 ($300) = $500 > $300 Single cap -> Form 1116 attached
      const synthInput = makeInput({
        taxYear,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(10_000_000),
            },
          ],
          interest1099: [
            {
              payer_ref: payerRef('int_1'),
              box1InterestIncomeCents: cents(200_000),
              box6ForeignTaxPaidCents: cents(20_000),
              foreignCountryCd: 'CA',
            },
          ],
          dividends1099: [
            {
              payer_ref: payerRef('div_1'),
              box1aOrdinaryDividendsCents: cents(300_000),
              box1bQualifiedDividendsCents: cents(200_000),
              box7ForeignTaxPaidCents: cents(30_000),
              foreignCountryCd: 'GB',
            },
          ],
        },
      });

      const synth = computeForm1116Tier3({ input: synthInput, ruleset });
      expect(synth.isAttached).toBe(true);
      expect(synth.usedSec904jDirectCreditBypass).toBe(false);
      expect(synth.baskets).toHaveLength(1);
      expect(synth.baskets[0]?.incomeCategoryCd).toBe('PASSIVE');
      expect(synth.baskets[0]?.rawForeignTaxesPaidDollars).toBe(500);
      expect(synth.baskets[0]?.creditableCurrentTaxesDollars).toBe(500);

      // Explicit PASSIVE basket supplied alongside same 1099 slips -> MUST NOT double count ($500, not $1,000)
      const explicitInput = makeInput({
        taxYear,
        header: synthInput.header,
        income: synthInput.income,
        form1116: {
          baskets: [
            {
              incomeCategoryCd: 'PASSIVE',
              items: [
                {
                  foreignCountryCd: 'CA',
                  grossForeignIncomeCents: cents(200_000),
                  foreignTaxesPaidOrAccruedCents: cents(20_000),
                },
                {
                  foreignCountryCd: 'GB',
                  grossForeignIncomeCents: cents(300_000),
                  grossForeignQualifiedDividendsAndLtcgCents: cents(200_000),
                  foreignTaxesPaidOrAccruedCents: cents(30_000),
                },
              ],
            },
          ],
        },
      });

      const explicit = computeForm1116Tier3({ input: explicitInput, ruleset });
      expect(explicit).toEqual(synth);
    }
  });

  it('enforces IRC § 904(j) de minimis direct credit bypass boundaries ($300 Single/HOH/MFS, $600 MFJ/QSS) and opt-out rules', () => {
    for (const taxYear of [2025, 2026] as const) {
      const ruleset = getRuleset(taxYear);

      for (const filingStatus of ['SINGLE', 'HOH', 'MFS'] as const) {
        const at300 = makeInput({
          taxYear,
          header: { filingStatus, taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(8_000_000),
              },
            ],
            dividends1099: [
              {
                payer_ref: payerRef('div_1'),
                box1aOrdinaryDividendsCents: cents(200_000),
                box7ForeignTaxPaidCents: cents(30_000),
                foreignCountryCd: 'CA',
              },
            ],
          },
        });
        const res300 = computeForm1116Tier3({ input: at300, ruleset });
        expect(res300.isAttached).toBe(false);
        expect(res300.usedSec904jDirectCreditBypass).toBe(true);
        expect(res300.schedule3Line1ForeignTaxCreditDollars).toBe(300);
        expect(res300.totalExcessCreditCarryforwardOutDollars).toBe(0);

        const at301 = makeInput({
          taxYear,
          header: { filingStatus, taxpayerAgeBand: '24_to_54' },
          income: {
            w2: at300.income.w2,
            dividends1099: [
              {
                payer_ref: payerRef('div_1'),
                box1aOrdinaryDividendsCents: cents(200_000),
                box7ForeignTaxPaidCents: cents(30_100),
                foreignCountryCd: 'CA',
              },
            ],
          },
        });
        const res301 = computeForm1116Tier3({ input: at301, ruleset });
        expect(res301.isAttached).toBe(true);
        expect(res301.usedSec904jDirectCreditBypass).toBe(false);
      }

      for (const filingStatus of ['MFJ', 'QSS'] as const) {
        const at600 = makeInput({
          taxYear,
          header: {
            filingStatus,
            taxpayerAgeBand: '24_to_54',
            ...(filingStatus === 'MFJ' ? { spouseAgeBand: '24_to_54' } : {}),
          },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(12_000_000),
              },
            ],
            dividends1099: [
              {
                payer_ref: payerRef('div_1'),
                box1aOrdinaryDividendsCents: cents(400_000),
                box7ForeignTaxPaidCents: cents(60_000),
                foreignCountryCd: 'FR',
              },
            ],
          },
        });
        const res600 = computeForm1116Tier3({ input: at600, ruleset });
        expect(res600.isAttached).toBe(false);
        expect(res600.usedSec904jDirectCreditBypass).toBe(true);
        expect(res600.schedule3Line1ForeignTaxCreditDollars).toBe(600);

        const at601 = makeInput({
          taxYear,
          header: at600.header,
          income: {
            w2: at600.income.w2,
            dividends1099: [
              {
                payer_ref: payerRef('div_1'),
                box1aOrdinaryDividendsCents: cents(400_000),
                box7ForeignTaxPaidCents: cents(60_100),
                foreignCountryCd: 'FR',
              },
            ],
          },
        });
        const res601 = computeForm1116Tier3({ input: at601, ruleset });
        expect(res601.isAttached).toBe(true);
        expect(res601.usedSec904jDirectCreditBypass).toBe(false);
      }

      // Disabled when electDirectCreditSec904jInd is false
      const optedOut = makeInput({
        taxYear,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(8_000_000),
            },
          ],
          dividends1099: [
            {
              payer_ref: payerRef('div_1'),
              box1aOrdinaryDividendsCents: cents(200_000),
              box7ForeignTaxPaidCents: cents(20_000),
              foreignCountryCd: 'CA',
            },
          ],
        },
        form1116: {
          electDirectCreditSec904jInd: false,
          baskets: [],
        },
      });
      const resOptOut = computeForm1116Tier3({ input: optedOut, ruleset });
      expect(resOptOut.isAttached).toBe(true);
      expect(resOptOut.usedSec904jDirectCreditBypass).toBe(false);

      // Disabled when priorCarryforwards exist even though tax <= $300
      const withPriorCf = makeInput({
        taxYear,
        header: optedOut.header,
        income: optedOut.income,
        form1116: {
          electDirectCreditSec904jInd: true,
          baskets: [
            {
              incomeCategoryCd: 'PASSIVE',
              items: [
                {
                  foreignCountryCd: 'CA',
                  grossForeignIncomeCents: cents(200_000),
                  foreignTaxesPaidOrAccruedCents: cents(20_000),
                },
              ],
              priorCarryforwards: [
                {
                  originTaxYear: 2024,
                  remainingCarryforwardCents: cents(10_000),
                },
              ],
            },
          ],
        },
      });
      const resCf = computeForm1116Tier3({ input: withPriorCf, ruleset });
      expect(resCf.isAttached).toBe(true);
      expect(resCf.usedSec904jDirectCreditBypass).toBe(false);
      expect(resCf.baskets[0]?.priorCarryoverAvailableDollars).toBe(100);

      // Capped at regular tax with $0 carryforward on bypass
      const lowTax = makeInput({
        taxYear,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          dividends1099: [
            {
              payer_ref: payerRef('div_1'),
              box1aOrdinaryDividendsCents: cents(200_000),
              box7ForeignTaxPaidCents: cents(25_000),
              foreignCountryCd: 'CA',
            },
          ],
        },
      });
      const resLow = computeForm1116Tier3(
        {
          input: lowTax,
          ruleset,
          taxableIncomeLine15Dollars: wholeDollars(1_000),
          regularTaxBeforeCreditsDollars: wholeDollars(100),
        },
        undefined
      );
      expect(resLow.usedSec904jDirectCreditBypass).toBe(true);
      expect(resLow.schedule3Line1ForeignTaxCreditDollars).toBe(100);
      expect(resLow.totalExcessCreditCarryforwardOutDollars).toBe(0);

      // Disabled when passive tax exceeds payee-statement taxes (non-payee-statement passive income)
      const nonPayee = makeInput({
        taxYear,
        header: optedOut.header,
        income: optedOut.income,
        form1116: {
          electDirectCreditSec904jInd: true,
          baskets: [
            {
              incomeCategoryCd: 'PASSIVE',
              items: [
                {
                  foreignCountryCd: 'CA',
                  grossForeignIncomeCents: cents(250_000),
                  foreignTaxesPaidOrAccruedCents: cents(25_000),
                },
              ],
            },
          ],
        },
      });
      const resNonPayee = computeForm1116Tier3({ input: nonPayee, ruleset });
      expect(resNonPayee.isAttached).toBe(true);
      expect(resNonPayee.usedSec904jDirectCreditBypass).toBe(false);
    }
  });

  it('isolates GENERAL, PASSIVE, and FOREIGN_BRANCH baskets so carryovers never cross baskets and results are order-invariant', () => {
    const baseBaskets = [
      {
        incomeCategoryCd: 'FOREIGN_BRANCH' as const,
        items: [
          {
            foreignCountryCd: 'DE',
            grossForeignIncomeCents: cents(5_000_000),
            foreignTaxesPaidOrAccruedCents: cents(1_500_000),
          },
        ],
        priorCarryforwards: [
          {
            originTaxYear: 2023,
            remainingCarryforwardCents: cents(200_000),
          },
        ],
      },
      {
        incomeCategoryCd: 'PASSIVE' as const,
        items: [
          {
            foreignCountryCd: 'GB',
            grossForeignIncomeCents: cents(5_000_000),
            foreignTaxesPaidOrAccruedCents: cents(200_000),
          },
        ],
      },
      {
        incomeCategoryCd: 'GENERAL' as const,
        items: [
          {
            foreignCountryCd: 'JP',
            grossForeignIncomeCents: cents(5_000_000),
            foreignTaxesPaidOrAccruedCents: cents(1_200_000),
          },
        ],
      },
    ];

    const inputA = makeInput({
      taxYear: 2026,
      form1116: { baskets: baseBaskets },
    });
    const inputB = makeInput({
      taxYear: 2026,
      form1116: { baskets: [...baseBaskets].reverse() },
    });

    const resA = computeForm1116Tier3({
      input: inputA,
      taxableIncomeLine15Dollars: wholeDollars(200_000),
      regularTaxBeforeCreditsDollars: wholeDollars(40_000),
      apportionableDeductionsLine3aDollars: wholeDollars(0),
      worldwideGrossIncomeDollars: wholeDollars(200_000),
    });
    const resB = computeForm1116Tier3({
      input: inputB,
      taxableIncomeLine15Dollars: wholeDollars(200_000),
      regularTaxBeforeCreditsDollars: wholeDollars(40_000),
      apportionableDeductionsLine3aDollars: wholeDollars(0),
      worldwideGrossIncomeDollars: wholeDollars(200_000),
    });

    expect(resA).toEqual(resB);
    expect(resA.baskets.map((b) => b.incomeCategoryCd)).toEqual([
      'GENERAL',
      'PASSIVE',
      'FOREIGN_BRANCH',
    ]);

    const general = resA.baskets[0]!;
    const passive = resA.baskets[1]!;
    const branch = resA.baskets[2]!;

    // Each basket limitation = 40,000 * (50,000 / 200,000) = $10,000
    expect(general.ftcLimitationDollars).toBe(10_000);
    expect(general.allowableBasketCreditDollars).toBe(10_000);
    expect(general.carryforwardOutDollars).toBe(2_000);

    // Passive has $8,000 unused limitation, which MUST NOT absorb GENERAL or FOREIGN_BRANCH excess
    expect(passive.ftcLimitationDollars).toBe(10_000);
    expect(passive.allowableBasketCreditDollars).toBe(2_000);
    expect(passive.carryforwardOutDollars).toBe(0);

    // Foreign branch has $15,000 current + $2,000 prior cf vs $10,000 limit -> $7,000 carryforward out
    expect(branch.ftcLimitationDollars).toBe(10_000);
    expect(branch.allowableBasketCreditDollars).toBe(10_000);
    expect(branch.priorCarryoverAppliedDollars).toBe(0);
    expect(branch.carryforwardOutDollars).toBe(7_000);

    expect(resA.schedule3Line1ForeignTaxCreditDollars).toBe(22_000);
    expect(resA.totalExcessCreditCarryforwardOutDollars).toBe(9_000);
  });

  it('enforces Form 2555 Line 12 proportional tax scale-down in TY 2025 ($130k) and TY 2026 ($132.9k) with exact BigInt rounding', () => {
    for (const [taxYear, maxFeie] of [
      [2025, 130_000],
      [2026, 132_900],
    ] as const) {
      const ruleset = getRuleset(taxYear);
      const totalForeignEarned = 200_000;
      const foreignTaxPaid = 50_000;

      const input = makeInput({
        taxYear,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        form2555: [
          {
            owner: 'TAXPAYER',
            employerTypeCd: 'FOREIGN_ENTITY',
            taxHomeCountryCd: 'DE',
            taxHomeEstablishedDt: '2022-01-01',
            qualificationTest: 'PHYSICAL_PRESENCE',
            qualifyingDaysInTaxYear: 365,
            foreignEmployerWagesCents: cents(totalForeignEarned * 100),
          },
        ],
        form1116: {
          baskets: [
            {
              incomeCategoryCd: 'GENERAL',
              items: [
                {
                  foreignCountryCd: 'DE',
                  grossForeignIncomeCents: cents((totalForeignEarned - maxFeie) * 100),
                  foreignTaxesPaidOrAccruedCents: cents(foreignTaxPaid * 100),
                  isForeignEarnedIncomeSubjectTo2555Ind: true,
                },
              ],
            },
          ],
        },
      });

      // Standalone fallback via input.form2555
      const standalone = computeForm1116Tier3({
        input,
        ruleset,
        taxableIncomeLine15Dollars: wholeDollars(totalForeignEarned - maxFeie),
        regularTaxBeforeCreditsDollars: wholeDollars(25_000),
        apportionableDeductionsLine3aDollars: wholeDollars(0),
      });

      // Explicit params.form2555 matching contract
      const mock2555: ComputedForm2555Tier3 = {
        isAttached: true,
        filings: [],
        schedule1Line8dExclusionDollars: wholeDollars(-maxFeie),
        schedule1Line24jHousingDeductionDollars: wholeDollars(0),
        totalNetExcludedForMagiAndFeitwDollars: wholeDollars(maxFeie),
        barsRefundableActc: true,
      };
      const withForm2555Param = computeForm1116Tier3({
        input,
        ruleset,
        form2555: mock2555,
        taxableIncomeLine15Dollars: wholeDollars(totalForeignEarned - maxFeie),
        regularTaxBeforeCreditsDollars: wholeDollars(25_000),
        apportionableDeductionsLine3aDollars: wholeDollars(0),
      });

      const expectedDisallowed = Number(
        (BigInt(foreignTaxPaid) * BigInt(maxFeie) * 2n + BigInt(totalForeignEarned)) /
          (2n * BigInt(totalForeignEarned))
      );
      expect(standalone.baskets[0]?.form2555DisallowedTaxesDollars).toBe(expectedDisallowed);
      expect(standalone.baskets[0]?.creditableCurrentTaxesDollars).toBe(
        foreignTaxPaid - expectedDisallowed
      );
      expect(withForm2555Param).toEqual(standalone);

      // Verify exact year-specific numbers: TY 2025 = $32,500 disallowed, TY 2026 = $33,225 disallowed
      if (taxYear === 2025) {
        expect(expectedDisallowed).toBe(32_500);
        expect(standalone.baskets[0]?.creditableCurrentTaxesDollars).toBe(17_500);
      } else {
        expect(expectedDisallowed).toBe(33_225);
        expect(standalone.baskets[0]?.creditableCurrentTaxesDollars).toBe(16_775);
      }
    }
  });

  it('disallows IRC § 901(j) sanctioned-country taxes and excludes sanctioned income from basket limitation numerator', () => {
    expect(isSec901jSanctionedCountry('IR')).toBe(true);
    expect(isSec901jSanctionedCountry('kp')).toBe(true);
    expect(isSec901jSanctionedCountry('SY')).toBe(true);
    expect(isSec901jSanctionedCountry('CU')).toBe(true);
    expect(isSec901jSanctionedCountry('GB')).toBe(false);

    const input = makeInput({
      taxYear: 2026,
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'DE',
                grossForeignIncomeCents: cents(2_000_000),
                foreignTaxesPaidOrAccruedCents: cents(500_000),
              },
              {
                foreignCountryCd: 'IR',
                grossForeignIncomeCents: cents(8_000_000),
                foreignTaxesPaidOrAccruedCents: cents(1_000_000),
                isSanctionedSec901jCountryInd: true,
              },
            ],
          },
        ],
      },
    });

    const result = computeForm1116Tier3({
      input,
      taxableIncomeLine15Dollars: wholeDollars(100_000),
      regularTaxBeforeCreditsDollars: wholeDollars(20_000),
      apportionableDeductionsLine3aDollars: wholeDollars(0),
      worldwideGrossIncomeDollars: wholeDollars(100_000),
    });

    const b = result.baskets[0]!;
    // Only DE's $20,000 income enters numerator -> limit = 20,000 * (20,000 / 100,000) = $4,000
    expect(b.grossForeignIncomeDollars).toBe(20_000);
    expect(b.rawForeignTaxesPaidDollars).toBe(15_000);
    expect(b.sec901jSanctionedDisallowedTaxesDollars).toBe(10_000);
    expect(b.creditableCurrentTaxesDollars).toBe(5_000);
    expect(b.ftcLimitationDollars).toBe(4_000);
    expect(b.allowableBasketCreditDollars).toBe(4_000);
    expect(b.carryforwardOutDollars).toBe(1_000);
  });

  it('adds back Schedule 1-A Part V Senior Deduction to Line 18 and applies QDCGTW rate-differential adjustment only when non-exempt', () => {
    for (const taxYear of [2025, 2026] as const) {
      const ruleset = getRuleset(taxYear);

      // 1. Senior Deduction ($6,000) Line 18 add-back
      const seniorInput = makeInput({
        taxYear,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
        form1116: {
          baskets: [
            {
              incomeCategoryCd: 'GENERAL',
              items: [
                {
                  foreignCountryCd: 'DE',
                  grossForeignIncomeCents: cents(5_000_000),
                  foreignTaxesPaidOrAccruedCents: cents(1_500_000),
                },
              ],
            },
          ],
        },
      });

      const seniorRes = computeForm1116Tier3({
        input: seniorInput,
        ruleset,
        taxableIncomeLine15Dollars: wholeDollars(94_000),
        seniorDeductionLine13aDollars: wholeDollars(6_000),
        regularTaxBeforeCreditsDollars: wholeDollars(20_000),
        apportionableDeductionsLine3aDollars: wholeDollars(0),
        worldwideGrossIncomeDollars: wholeDollars(100_000),
      });

      expect(seniorRes.seniorDeductionLine18AddBackDollars).toBe(6_000);
      expect(seniorRes.baskets[0]?.worldwideDenominatorLine18Dollars).toBe(100_000);
      // 20,000 * (50,000 / 100,000) = 10,000 (without add-back would have been 20,000 * 50k/94k = 10,638)
      expect(seniorRes.baskets[0]?.ftcLimitationDollars).toBe(10_000);

      // 2. QDCGTW adjustment exempt when foreign QD/LTCG <= $20,000 and in 15% bracket
      const exemptQdInput = makeInput({
        taxYear,
        form1116: {
          baskets: [
            {
              incomeCategoryCd: 'PASSIVE',
              items: [
                {
                  foreignCountryCd: 'GB',
                  grossForeignIncomeCents: cents(1_800_000),
                  grossForeignQualifiedDividendsAndLtcgCents: cents(1_800_000),
                  foreignTaxesPaidOrAccruedCents: cents(270_000),
                },
              ],
            },
          ],
        },
      });
      const exemptRes = computeForm1116Tier3({
        input: exemptQdInput,
        ruleset,
        taxableIncomeLine15Dollars: wholeDollars(200_000),
        worldwideQualifiedDividendsDollars: wholeDollars(18_000),
        worldwideNetLtcgDollars: wholeDollars(0),
        regularTaxBeforeCreditsDollars: wholeDollars(38_000),
        apportionableDeductionsLine3aDollars: wholeDollars(0),
        worldwideGrossIncomeDollars: wholeDollars(200_000),
      });
      expect(exemptRes.baskets[0]?.grossForeignIncomeDollars).toBe(18_000);
      expect(exemptRes.baskets[0]?.worldwideDenominatorLine18Dollars).toBe(200_000);

      // 3. QDCGTW adjustment REQUIRED when foreign QD/LTCG > $20,000 ($40,000 in 15% bracket)
      const nonExemptQdInput = makeInput({
        taxYear,
        form1116: {
          baskets: [
            {
              incomeCategoryCd: 'PASSIVE',
              items: [
                {
                  foreignCountryCd: 'GB',
                  grossForeignIncomeCents: cents(4_000_000),
                  grossForeignQualifiedDividendsAndLtcgCents: cents(4_000_000),
                  foreignTaxesPaidOrAccruedCents: cents(600_000),
                },
              ],
            },
          ],
        },
      });
      const nonExemptRes = computeForm1116Tier3({
        input: nonExemptQdInput,
        ruleset,
        taxableIncomeLine15Dollars: wholeDollars(200_000),
        worldwideQualifiedDividendsDollars: wholeDollars(40_000),
        worldwideNetLtcgDollars: wholeDollars(0),
        regularTaxBeforeCreditsDollars: wholeDollars(38_000),
        apportionableDeductionsLine3aDollars: wholeDollars(0),
        worldwideGrossIncomeDollars: wholeDollars(200_000),
      });
      // 40,000 * 15 / 37 = 16,216; Line 18 = 200,000 - round(40,000 * 22 / 37) = 200,000 - 23,784 = 176,216
      expect(nonExemptRes.baskets[0]?.grossForeignIncomeDollars).toBe(16_216);
      expect(nonExemptRes.baskets[0]?.worldwideDenominatorLine18Dollars).toBe(176_216);

      // 4. QDCGTW adjustment REQUIRED when foreign QD/LTCG hits 20% bracket even if <= $20k
      const twentyPctInput = makeInput({
        taxYear,
        form1116: {
          baskets: [
            {
              incomeCategoryCd: 'PASSIVE',
              items: [
                {
                  foreignCountryCd: 'GB',
                  grossForeignIncomeCents: cents(1_500_000),
                  grossForeignQualifiedDividendsAndLtcgCents: cents(1_500_000),
                  foreignTaxesPaidOrAccruedCents: cents(300_000),
                },
              ],
            },
          ],
        },
      });
      const twentyPctRes = computeForm1116Tier3({
        input: twentyPctInput,
        ruleset,
        taxableIncomeLine15Dollars: wholeDollars(700_000),
        worldwideQualifiedDividendsDollars: wholeDollars(15_000),
        worldwideNetLtcgDollars: wholeDollars(0),
        regularTaxBeforeCreditsDollars: wholeDollars(200_000),
        apportionableDeductionsLine3aDollars: wholeDollars(0),
        worldwideGrossIncomeDollars: wholeDollars(700_000),
      });
      // 15,000 * 20 / 37 = 8,108; Line 18 = 700,000 - round(15,000 * 17 / 37) = 700,000 - 6,892 = 693,108
      expect(twentyPctRes.baskets[0]?.grossForeignIncomeDollars).toBe(8_108);
      expect(twentyPctRes.baskets[0]?.worldwideDenominatorLine18Dollars).toBe(693_108);
    }
  });

  it('caps FTC strictly against US regular tax BEFORE Form 8960 NIIT & Form 8959 Additional Medicare Tax and tracks sequential headroom', () => {
    const input = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(25_000_000),
            box5MedicareWagesCents: cents(25_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(5_000_000),
            box7ForeignTaxPaidCents: cents(1_500_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'DE',
                grossForeignIncomeCents: cents(20_000_000),
                foreignTaxesPaidOrAccruedCents: cents(6_000_000),
              },
            ],
          },
          {
            incomeCategoryCd: 'PASSIVE',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(15_000_000),
                foreignTaxesPaidOrAccruedCents: cents(3_000_000),
              },
            ],
          },
        ],
      },
    });

    const f8959 = computeForm8959Tier2({ input });
    const f8960 = computeForm8960Tier2({ input });
    expect(f8959.totalAdditionalMedicareTaxLine18Dollars).toBe(450);
    expect(f8960.netInvestmentIncomeTaxLine17Dollars).toBe(1_900);

    // Regular tax is $5,000 (while total tax incl. NIIT + 8959 would be $7,350)
    const result = computeForm1116Tier3({
      input,
      taxableIncomeLine15Dollars: wholeDollars(250_000),
      regularTaxBeforeCreditsDollars: wholeDollars(5_000),
      apportionableDeductionsLine3aDollars: wholeDollars(0),
      worldwideGrossIncomeDollars: wholeDollars(300_000),
    });

    // GENERAL consumes $4,000 of the $5,000 regular-tax headroom; PASSIVE is capped to remaining $1,000
    expect(result.baskets[0]?.ftcLimitationDollars).toBe(4_000);
    expect(result.baskets[0]?.allowableBasketCreditDollars).toBe(4_000);
    expect(result.baskets[1]?.ftcLimitationDollars).toBe(3_000);
    expect(result.baskets[1]?.allowableBasketCreditDollars).toBe(1_000);
    expect(result.schedule3Line1ForeignTaxCreditDollars).toBe(5_000);
    expect(result.schedule3Line1ForeignTaxCreditDollars).toBeLessThan(
      5_000 + f8959.totalAdditionalMedicareTaxLine18Dollars + f8960.netInvestmentIncomeTaxLine17Dollars
    );
  });

  it('tracks 1-year carryback subtraction, 10-year FIFO carryover consumption, and expiration of >10-year & unconsumed 10th-year carryovers', () => {
    // TY 2026: 2015 is age 11 (expired pre-use), 2016 is age 10 (final year), 2017 is age 9 (survives)
    const input2026 = makeInput({
      taxYear: 2026,
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'DE',
                grossForeignIncomeCents: cents(5_000_000),
                foreignTaxesPaidOrAccruedCents: cents(500_000), // $5,000 current
              },
            ],
            priorCarryforwards: [
              { originTaxYear: 2015, remainingCarryforwardCents: cents(100_000) }, // $1,000 expired (>10 yrs)
              { originTaxYear: 2016, remainingCarryforwardCents: cents(400_000) }, // $4,000 final eligible yr
              { originTaxYear: 2017, remainingCarryforwardCents: cents(300_000) }, // $3,000 survives
            ],
            carrybackToPriorYearCents: cents(0),
          },
        ],
      },
    });

    const res2026 = computeForm1116Tier3({
      input: input2026,
      taxableIncomeLine15Dollars: wholeDollars(100_000),
      regularTaxBeforeCreditsDollars: wholeDollars(15_000), // limit = 15,000 * 50% = $7,500
      apportionableDeductionsLine3aDollars: wholeDollars(0),
      worldwideGrossIncomeDollars: wholeDollars(100_000),
    });

    const b26 = res2026.baskets[0]!;
    expect(b26.ftcLimitationDollars).toBe(7_500);
    expect(b26.priorCarryoverAvailableDollars).toBe(7_000); // 2016 ($4k) + 2017 ($3k)
    expect(b26.priorCarryoverAppliedDollars).toBe(2_500); // FIFO takes $2,500 from 2016
    expect(b26.expiredCarryoverDollars).toBe(2_500); // 2015 ($1,000) + leftover 2016 ($1,500)
    expect(b26.allowableBasketCreditDollars).toBe(7_500);
    expect(b26.carryforwardOutDollars).toBe(3_000); // 2017 survives intact

    // 1-year carryback subtraction reduces new carryforward out
    const carrybackInput = makeInput({
      taxYear: 2026,
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'DE',
                grossForeignIncomeCents: cents(5_000_000),
                foreignTaxesPaidOrAccruedCents: cents(1_200_000), // $12,000 current vs $7,500 limit -> $4,500 unused
              },
            ],
            carrybackToPriorYearCents: cents(200_000), // $2,000 carried back
          },
        ],
      },
    });
    const cbRes = computeForm1116Tier3({
      input: carrybackInput,
      taxableIncomeLine15Dollars: wholeDollars(100_000),
      regularTaxBeforeCreditsDollars: wholeDollars(15_000),
      apportionableDeductionsLine3aDollars: wholeDollars(0),
      worldwideGrossIncomeDollars: wholeDollars(100_000),
    });
    expect(cbRes.baskets[0]?.allowableBasketCreditDollars).toBe(7_500);
    expect(cbRes.baskets[0]?.carryforwardOutDollars).toBe(2_500); // 4,500 - 2,000
  });

  it('returns $0 FTC cleanly when electDeductionInsteadOfCreditInd is true', () => {
    const input = makeInput({
      taxYear: 2026,
      income: {
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(500_000),
            box7ForeignTaxPaidCents: cents(50_000),
            foreignCountryCd: 'CA',
          },
        ],
      },
      form1116: {
        electDeductionInsteadOfCreditInd: true,
        baskets: [],
      },
    });

    const result = computeForm1116Tier3({ input });
    expect(result.isAttached).toBe(false);
    expect(result.deductionInsteadOfCreditApplied).toBe(true);
    expect(result.usedSec904jDirectCreditBypass).toBe(false);
    expect(result.schedule3Line1ForeignTaxCreditDollars).toBe(0);
    expect(result.totalCreditableForeignTaxDollars).toBe(0);
    expect(result.totalExcessCreditCarryforwardOutDollars).toBe(0);
    expect(result.baskets).toEqual([]);
  });

  it('orders Form 1116 BEFORE Schedule 8812 Credit Limit Worksheet A across TY 2025 & TY 2026 (including Form 2555 ACTC bar)', () => {
    for (const taxYear of [2025, 2026] as const) {
      const ruleset = getRuleset(taxYear);
      const baseInput = makeInput({
        taxYear,
        header: {
          filingStatus: 'SINGLE',
          taxpayerAgeBand: '24_to_54',
          qualifyingChildrenCount: 1,
          taxpayerHasValidWorkSsnInd: true,
        },
        dependents: [
          {
            dep_ref: depRef('dep_1'),
            relationshipCd: 'CHILD',
            ageTierTaxYearEnd: 'under_17',
            monthsLivedInHome: 12,
            usCitizenOrResidentInd: true,
            hasValidWorkSsnInd: true,
          },
        ],
        form1116: {
          baskets: [
            {
              incomeCategoryCd: 'GENERAL',
              items: [
                {
                  foreignCountryCd: 'GB',
                  grossForeignIncomeCents: cents(2_000_000),
                  foreignTaxesPaidOrAccruedCents: cents(250_000),
                },
              ],
            },
          ],
        },
      });

      const regularTaxDollars = wholeDollars(3_000);
      const ftc = computeForm1116Tier3({
        input: baseInput,
        ruleset,
        taxableIncomeLine15Dollars: wholeDollars(40_000),
        regularTaxBeforeCreditsDollars: regularTaxDollars,
        apportionableDeductionsLine3aDollars: wholeDollars(0),
        worldwideGrossIncomeDollars: wholeDollars(40_000),
      });

      // Limit = 3,000 * (20,000 / 40,000) = $1,500 FTC
      expect(ftc.schedule3Line1ForeignTaxCreditDollars).toBe(1_500);
      const regularTaxAfterFtc = wholeDollars(
        regularTaxDollars - ftc.schedule3Line1ForeignTaxCreditDollars
      );
      expect(regularTaxAfterFtc).toBe(1_500);

      // Schedule 8812 Credit Limit Worksheet A receives regularTaxAfterFtc ($1,500), NOT $3,000
      const sch8812AfterFtc = computeSchedule8812Tier1(
        baseInput,
        ruleset,
        wholeDollars(40_000),
        wholeDollars(40_000),
        regularTaxAfterFtc,
        false
      );
      expect(sch8812AfterFtc.initialCreditDollars).toBe(2_200);
      expect(sch8812AfterFtc.nonrefundableCreditLine19Dollars).toBe(1_500);
      expect(sch8812AfterFtc.additionalChildTaxCreditLine28Dollars).toBe(700); // remaining $700 spills to ACTC

      // If reversed (wrong order), Line 19 would have absorbed all $2,200 and ACTC would be $0
      const wrongOrder = computeSchedule8812Tier1(
        baseInput,
        ruleset,
        wholeDollars(40_000),
        wholeDollars(40_000),
        regularTaxDollars,
        false
      );
      expect(wrongOrder.nonrefundableCreditLine19Dollars).toBe(2_200);
      expect(wrongOrder.additionalChildTaxCreditLine28Dollars).toBe(0);

      // With Form 2555 claimed, refundable ACTC is barred ($0) even though FTC reduced Line 19 to $1,500
      const sch8812With2555 = computeSchedule8812Tier1(
        baseInput,
        ruleset,
        wholeDollars(40_000),
        wholeDollars(40_000),
        regularTaxAfterFtc,
        true
      );
      expect(sch8812With2555.nonrefundableCreditLine19Dollars).toBe(1_500);
      expect(sch8812With2555.additionalChildTaxCreditLine28Dollars).toBe(0);
    }
  });

  it('emits audit traces via both 2nd argument and params.record and contains zero floating-point literals or arithmetic', () => {
    const input = makeInput({
      taxYear: 2026,
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'PASSIVE',
            items: [
              {
                foreignCountryCd: 'CA',
                grossForeignIncomeCents: cents(1_000_000),
                foreignTaxesPaidOrAccruedCents: cents(150_000),
              },
            ],
          },
        ],
      },
    });

    const traceArg: AuditTraceEntry[] = [];
    const traceParam: AuditTraceEntry[] = [];

    computeForm1116Tier3(
      {
        input,
        taxableIncomeLine15Dollars: wholeDollars(50_000),
        regularTaxBeforeCreditsDollars: wholeDollars(6_000),
        apportionableDeductionsLine3aDollars: wholeDollars(0),
        worldwideGrossIncomeDollars: wholeDollars(50_000),
      },
      (e) => traceArg.push(e)
    );

    computeForm1116Tier3({
      input,
      taxableIncomeLine15Dollars: wholeDollars(50_000),
      regularTaxBeforeCreditsDollars: wholeDollars(6_000),
      apportionableDeductionsLine3aDollars: wholeDollars(0),
      worldwideGrossIncomeDollars: wholeDollars(50_000),
      record: (e) => traceParam.push(e),
    });

    expect(traceArg).toEqual(traceParam);
    expect(traceArg.map((e) => e.lineId)).toContain('sch3.line1');
    expect(traceArg.map((e) => e.lineId)).toContain('f1116.passive.line18');
    expect(traceArg.map((e) => e.lineId)).toContain('f1116.passive.line24');

    // Static check: zero floating-point literals in packages/calc/src/forms/f1116.ts
    const src = readFileSync(resolve(__dirname, '../src/forms/f1116.ts'), 'utf8');
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    expect(codeOnly).not.toMatch(/\b\d+\.\d+\b/);
  });
});
