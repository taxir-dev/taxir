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
  lotRef,
  payerRef,
  w2Ref,
  wholeDollars,
  type AuditTraceEntry,
  type ComputedForm2555Tier3,
  type FilingStatus,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { calculateReturn } from '../src/forms/f1040.js';
import {
  computeAmtForeignTaxCreditDollars,
  computeForm1116Tier3,
  isSec901jSanctionedCountry,
} from '../src/forms/f1116.js';
import {
  computeForm2555Tier3,
  computeQualifyingForm2555ForeignEarnedIncomeDollars,
} from '../src/forms/f2555.js';
import { computeForm6251Tier2 } from '../src/forms/f6251.js';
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

  it('enforces IRC § 904(j) de minimis direct credit bypass boundaries ($300 Single/HOH/MFS + TY 2025 QSS, $600 MFJ) and opt-out rules', () => {
    for (const taxYear of [2025, 2026] as const) {
      const ruleset = getRuleset(taxYear);
      const cap300Statuses: readonly FilingStatus[] =
        taxYear === 2025 ? ['SINGLE', 'HOH', 'MFS', 'QSS'] : ['SINGLE', 'HOH', 'MFS'];
      const cap600Statuses: readonly FilingStatus[] =
        taxYear === 2025 ? ['MFJ'] : ['MFJ', 'QSS'];

      for (const filingStatus of cap300Statuses) {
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

      for (const filingStatus of cap600Statuses) {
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

  it('computes Option A1 IRC § 59(a)(1)(B) AMT Foreign Tax Credit cleanly (Standard Deduction disallowed, SALT removed, § 904(j) pass-through, and 28% Part III rate differential)', () => {
    const r25 = getRuleset(2025);

    // 1. 100% foreign wages ($200k), Standard Deduction ($15,750), $60k foreign tax -> AMT Line 3a = $0 -> 100% ratio -> AMTFTC = Line 7 ($29,094) -> $0 phantom AMT!
    const allForeignStdInput = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_f'),
            employer_ref: employerRef('emp_f'),
            box1WagesCents: cents(20_000_000),
          },
        ],
      },
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(20_000_000),
                foreignTaxesPaidOrAccruedCents: cents(6_000_000),
              },
            ],
          },
        ],
      },
    });
    const fullAllForeign = calculateReturn(allForeignStdInput);
    expect(fullAllForeign.forms.f1040.line16Tax).toBe(37_067);
    expect(fullAllForeign.forms.form1116?.schedule3Line1ForeignTaxCreditDollars).toBe(37_067);
    expect(fullAllForeign.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBe(29_094);
    expect(fullAllForeign.forms.form6251?.tentativeMinimumTaxDollars).toBe(0);
    expect(fullAllForeign.forms.form6251?.regularTaxForAmtComparisonDollars).toBe(0);
    expect(fullAllForeign.forms.form6251?.amtTaxLine11Dollars).toBe(0);

    // 2. Itemized SALT removed on AMT Line 3a: $100k US + $100k foreign wages, $40k SALT + $20k mortgage
    // AMTI = $180,000; AMT Line 3a = $20,000 (mortgage only); apportioned 50% = $10,000 -> amtForeignTi = $90,000 -> exact 50% ratio!
    const itemizedSaltFtcInput = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(20_000_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(4_000_000),
          mortgageInterestLine8aCents: cents(2_000_000),
        },
      },
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(10_000_000),
                foreignTaxesPaidOrAccruedCents: cents(2_000_000),
              },
            ],
          },
        ],
      },
    });
    const fullItemizedSalt = calculateReturn(itemizedSaltFtcInput);
    // Line 7 = 26% * ($180,000 - $88,100) = $23,894; 50% AMTFTC = $11,947 -> Line 9 = $11,947 < Line 10 ($13,223) -> $0 AMT!
    expect(fullItemizedSalt.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBe(11_947);
    expect(fullItemizedSalt.forms.form6251?.tentativeMinimumTaxDollars).toBe(11_947);
    expect(fullItemizedSalt.forms.form6251?.amtTaxLine11Dollars).toBe(0);

    // 3. Direct § 904(j) pass-through capped by Line 7
    const bypassInput = makeInput({
      taxYear: 2025,
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(10_000_000),
          },
        ],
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
    const bypassF1116 = computeForm1116Tier3({ input: bypassInput, ruleset: r25 });
    expect(bypassF1116.usedSec904jDirectCreditBypass).toBe(true);
    const bypassPass3 = calculateReturn(bypassInput).forms.pass3!;
    expect(
      computeAmtForeignTaxCreditDollars({
        input: bypassInput,
        ruleset: r25,
        form1116: bypassF1116,
        pass3: bypassPass3,
        amtiDollars: wholeDollars(102_000),
        line7AmtTaxBeforeFtcDollars: wholeDollars(3_614),
        worldwideGrossIncomeDollars: wholeDollars(102_000),
      })
    ).toBe(250);
    // When Line 7 < Sch 3 Line 1, Line 8 caps at Line 7
    expect(
      computeAmtForeignTaxCreditDollars({
        input: bypassInput,
        ruleset: r25,
        form1116: bypassF1116,
        pass3: bypassPass3,
        amtiDollars: wholeDollars(88_500),
        line7AmtTaxBeforeFtcDollars: wholeDollars(104),
        worldwideGrossIncomeDollars: wholeDollars(102_000),
      })
    ).toBe(104);

    // 4. AMT 28% Part III rate-differential adjustment (scales foreign QD/LTCG by rate / 28%, NOT rate / 37%!)
    // High-income Single TY 2025: $600k LTCG (hits 20% bracket) + $40k foreign QD (> $20k exempt cap) + $100k PAB
    const rateDiffInput = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        dividends1099: [
          {
            payer_ref: payerRef('div_f'),
            box1aOrdinaryDividendsCents: cents(4_000_000),
            box1bQualifiedDividendsCents: cents(4_000_000),
            box7ForeignTaxPaidCents: cents(1_000_000),
            foreignCountryCd: 'GB',
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('pab_1'),
            box1InterestIncomeCents: cents(0),
            box8TaxExemptInterestCents: cents(10_000_000),
            box9SpecifiedPrivateActivityBondInterestCents: cents(10_000_000),
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_lt'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(70_000_000),
              costBasisCents: cents(10_000_000), // $600k LTCG
            },
          ],
        },
      },
    });
    const fullRateDiff = calculateReturn(rateDiffInput);
    const f1116RateDiff = fullRateDiff.forms.form1116!;
    const f6251RateDiff = fullRateDiff.forms.form6251!;
    expect(f6251RateDiff.usedPartIIIPreferentialRates).toBe(true);
    expect(f6251RateDiff.amtForeignTaxCreditLine8Dollars).toBeGreaterThan(0);
    // Verify 28%-rate scaling produces strictly higher AMTFTC ratio than unadjusted AMTI on 20% foreign QD
    // (because foreign QD is scaled by 20/28 = 0.714 while worldwide 0/15/20% pref reduces denominator heavily!)
    const unadjustedRatioLimit = Math.round(
      ((f6251RateDiff.tentativeMinimumTaxDollars + (f6251RateDiff.amtForeignTaxCreditLine8Dollars ?? 0)) *
        40_000) /
        f6251RateDiff.amtiDollars
    );
    expect(f6251RateDiff.amtForeignTaxCreditLine8Dollars).not.toBe(unadjustedRatioLimit);
    expect(f1116RateDiff.schedule3Line1ForeignTaxCreditDollars).toBeLessThanOrEqual(
      fullRateDiff.forms.f1040.line16Tax
    );
  });

  it('maintains standalone computeForm1116Tier3 parity with calculateReturn when Form 2555 FEITW and Form 8606/ESPP are present', () => {
    const expatFtcInput = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(20_000_000), // $200k foreign wages
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(1_000_000), // $10k foreign passive div
            box7ForeignTaxPaidCents: cents(250_000), // $2,500 tax
            foreignCountryCd: 'GB',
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
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    });
    const standalone = computeForm1116Tier3({ input: expatFtcInput });
    const full = calculateReturn(expatFtcInput);
    expect(full.forms.f1040.taxComputationMethod).toBe('FEITW');
    expect(standalone).toEqual(full.forms.form1116);
  });

  it('uses FEITW-stacked QDCGTW and Schedule D Tax Worksheet rate-differential buckets when Form 2555 is active (FIX-1)', () => {
    // 1. Counterexample 1A: Single TY 2025, $130k foreign W-2 (100% FEIE), $40k foreign QD ($10k tax), $500k domestic LTCG
    // FEITW Line 3 = $654,250, regCapGainExcess = $15,750 -> 0% = $0, 15% = $403,400, 20% = $120,850
    // Line 1a = $21,622, Line 18 = $228,865, Line 3g = $508, Foreign TI = $21,114 -> Regular FTC = $7,812, Line 10/22 = $76,868
    const ce1a = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1a'),
            employer_ref: employerRef('emp_1a'),
            box1WagesCents: cents(13_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1a'),
            box1aOrdinaryDividendsCents: cents(4_000_000),
            box1bQualifiedDividendsCents: cents(4_000_000),
            box7ForeignTaxPaidCents: cents(1_000_000),
            foreignCountryCd: 'GB',
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_1a'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(60_000_000),
              costBasisCents: cents(10_000_000), // $500k LTCG
            },
          ],
        },
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_1a'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(13_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    });
    const full1a = calculateReturn(ce1a);
    const standalone1a = computeForm1116Tier3({ input: ce1a });
    expect(full1a.forms.f1040.line15TaxableIncome).toBe(524_250);
    expect(full1a.forms.f1040.line16Tax).toBe(84_680);
    expect(full1a.forms.form1116?.baskets[0]?.grossForeignIncomeDollars).toBe(21_622);
    expect(full1a.forms.form1116?.baskets[0]?.worldwideDenominatorLine18Dollars).toBe(228_865);
    expect(full1a.forms.form1116?.schedule3Line1ForeignTaxCreditDollars).toBe(7_812);
    expect(full1a.forms.form6251?.regularTaxForAmtComparisonDollars).toBe(76_868);
    expect(full1a.forms.f1040.line22TaxAfterCredits).toBe(76_868);
    expect(standalone1a).toEqual(full1a.forms.form1116);

    // 2. Counterexample 1C (exemption bypass under FEITW stacking):
    // $130k foreign wages (100% FEIE), $15k foreign QD (<= $20k cap, $5k tax), $450k domestic LTCG
    // FEITW Line 3 = $579,250 > $533,400 -> $45,850 taxed at 20% -> NOT exempt!
    // Line 1a = $8,108, Line 18 = $188,324, Line 3g = $215, Foreign TI = $7,893 -> Regular FTC = $2,920
    const ce1c = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: ce1a.income.w2,
        dividends1099: [
          {
            payer_ref: payerRef('div_1c'),
            box1aOrdinaryDividendsCents: cents(1_500_000),
            box1bQualifiedDividendsCents: cents(1_500_000),
            box7ForeignTaxPaidCents: cents(500_000),
            foreignCountryCd: 'GB',
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_1c'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(55_000_000),
              costBasisCents: cents(10_000_000), // $450k LTCG
            },
          ],
        },
      },
      form2555: ce1a.form2555,
    });
    const full1c = calculateReturn(ce1c);
    const standalone1c = computeForm1116Tier3({ input: ce1c });
    expect(full1c.forms.form1116?.baskets[0]?.grossForeignIncomeDollars).toBe(8_108);
    expect(full1c.forms.form1116?.baskets[0]?.worldwideDenominatorLine18Dollars).toBe(188_324);
    expect(full1c.forms.form1116?.schedule3Line1ForeignTaxCreditDollars).toBe(2_920);
    expect(standalone1c).toEqual(full1c.forms.form1116);

    // 3. Schedule D Tax Worksheet (28% collectibles + 25% § 1250) under FEITW stacking + regCapGainExcess
    const schDFeitw = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: ce1a.income.w2,
        dividends1099: [
          {
            payer_ref: payerRef('div_sd'),
            box1aOrdinaryDividendsCents: cents(4_000_000),
            box1bQualifiedDividendsCents: cents(4_000_000),
            box7ForeignTaxPaidCents: cents(1_000_000),
            foreignCountryCd: 'GB',
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_coll'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(10_000_000),
              costBasisCents: cents(5_000_000), // $50k collectibles
              assetClass: 'collectible',
              collectibles28PctGainCents: cents(5_000_000),
            },
            {
              lot_ref: lotRef('lot_1250'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(50_000_000),
              costBasisCents: cents(5_000_000), // $450k total LTCG incl. $50k § 1250
              unrecapturedSec1250GainCents: cents(5_000_000),
            },
          ],
        },
      },
      form2555: ce1a.form2555,
    });
    const fullSchDFeitw = calculateReturn(schDFeitw);
    expect(computeForm1116Tier3({ input: schDFeitw })).toEqual(fullSchDFeitw.forms.form1116);
    expect(computeForm6251Tier2({ input: schDFeitw })).toEqual(fullSchDFeitw.forms.form6251);
  });

  it('resolves Form 2555 via computeForm2555Tier3 for cross-year PPT, employerProvidedHousingCents, and MFJ disqualified spouses (FIX-2)', () => {
    const r25 = getRuleset(2025);

    // 1. Cross-year PPT + London housing ($55k, employerProvidedHousingCents = $0):
    // Direct computeAmtForeignTaxCreditDollars & computeForm1116Tier3 omitting optional `form2555` must match calculateReturn to $0!
    const crossYearPptInput = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_ppt'),
            employer_ref: employerRef('emp_ppt'),
            box1WagesCents: cents(25_000_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          mortgageInterestLine8aCents: cents(4_000_000),
        },
      },
      amt: {
        otherAmtAdjustmentsCents: cents(10_000_000),
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_ppt'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2025-03-26',
          qualificationTest: 'PHYSICAL_PRESENCE',
          pptPeriodStartDt: '2025-03-26',
          pptPeriodEndDt: '2026-03-25',
          qualifyingDaysInTaxYear: 280,
          foreignEmployerWagesCents: cents(25_000_000),
          employerProvidedHousingCents: cents(0),
          claimsHousingExclusionOrDeductionInd: true,
          housingLocalityCd: 'GB_LONDON',
          qualifiedHousingExpensesCents: cents(5_500_000),
        },
      ],
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(10_000_000),
                foreignTaxesPaidOrAccruedCents: cents(3_000_000),
                isForeignEarnedIncomeSubjectTo2555Ind: true,
              },
            ],
          },
        ],
      },
    });
    const fullPpt = calculateReturn(crossYearPptInput);
    expect(fullPpt.forms.form2555?.totalNetExcludedForMagiAndFeitwDollars).toBe(135_167);
    expect(fullPpt.forms.form1116?.schedule3Line1ForeignTaxCreditDollars).toBe(13_780);
    expect(fullPpt.forms.form1116?.baskets[0]?.form2555DisallowedTaxesDollars).toBe(16_220);
    expect(fullPpt.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBe(9_432);

    // Direct computeForm1116Tier3 with Pass 1-4 params omitting optional `form2555`
    const directF1116No2555 = computeForm1116Tier3({
      input: crossYearPptInput,
      ruleset: r25,
      agiDollars: fullPpt.forms.f1040.line11AdjustedGrossIncome,
      taxableIncomeLine15Dollars: fullPpt.forms.f1040.line15TaxableIncome,
      regularTaxBeforeCreditsDollars: fullPpt.forms.f1040.line16Tax,
      pass3: fullPpt.forms.pass3!,
      scheduleD: fullPpt.forms.scheduleD!,
      worldwideQualifiedDividendsDollars: fullPpt.forms.f1040.line3aQualifiedDividends,
      worldwideGrossIncomeDollars: wholeDollars(250_000),
    });
    expect(directF1116No2555).toEqual(fullPpt.forms.form1116);

    // Direct computeAmtForeignTaxCreditDollars with vs. without optional `form2555`
    const line7Ppt = wholeDollars(
      fullPpt.forms.form6251!.tentativeMinimumTaxDollars +
        (fullPpt.forms.form6251!.amtForeignTaxCreditLine8Dollars ?? 0)
    );
    const amtFtcWith2555 = computeAmtForeignTaxCreditDollars({
      input: crossYearPptInput,
      ruleset: r25,
      form1116: fullPpt.forms.form1116!,
      pass3: fullPpt.forms.pass3!,
      amtiDollars: fullPpt.forms.form6251!.amtiDollars,
      line7AmtTaxBeforeFtcDollars: line7Ppt,
      worldwideGrossIncomeDollars: wholeDollars(250_000),
      otherAmtAdjustmentsDollars: fullPpt.forms.form6251!.otherAmtAdjustmentsDollars,
      form2555: fullPpt.forms.form2555!,
    });
    const amtFtcWithout2555 = computeAmtForeignTaxCreditDollars({
      input: crossYearPptInput,
      ruleset: r25,
      form1116: fullPpt.forms.form1116!,
      pass3: fullPpt.forms.pass3!,
      amtiDollars: fullPpt.forms.form6251!.amtiDollars,
      line7AmtTaxBeforeFtcDollars: line7Ppt,
      worldwideGrossIncomeDollars: wholeDollars(250_000),
      otherAmtAdjustmentsDollars: fullPpt.forms.form6251!.otherAmtAdjustmentsDollars,
    });
    expect(amtFtcWith2555).toBe(9_432);
    expect(amtFtcWithout2555).toBe(9_432);

    // 2. Counterexample 2A: employerProvidedHousingCents ($40k) MUST be included in Form 1116 Line 12 denominator ($200k)
    const ce2a = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_2a'),
            employer_ref: employerRef('emp_2a'),
            box1WagesCents: cents(20_000_000),
          },
        ],
      },
      amt: { otherAmtAdjustmentsCents: cents(10_000_000) },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_2a'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(16_000_000),
          employerProvidedHousingCents: cents(4_000_000),
          claimsHousingExclusionOrDeductionInd: true,
          housingLocalityCd: 'GB_LONDON',
          qualifiedHousingExpensesCents: cents(6_000_000),
        },
      ],
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(3_080_000),
                foreignTaxesPaidOrAccruedCents: cents(5_000_000),
                isForeignEarnedIncomeSubjectTo2555Ind: true,
              },
            ],
          },
        ],
      },
    });
    const full2a = calculateReturn(ce2a);
    expect(full2a.forms.form1116?.baskets[0]?.form2555DisallowedTaxesDollars).toBe(42_300);
    expect(full2a.forms.form1116?.baskets[0]?.creditableCurrentTaxesDollars).toBe(7_700);
    expect(full2a.forms.form1116?.schedule3Line1ForeignTaxCreditDollars).toBe(3_612);
    expect(full2a.forms.form1116?.baskets[0]?.carryforwardOutDollars).toBe(4_088);
    expect(full2a.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBe(2_614);
    expect(full2a.forms.form6251?.amtTaxLine11Dollars).toBe(8_488);
    expect(full2a.forms.f1040.line22TaxAfterCredits).toBe(8_488);

    // 3. Counterexample 2B: MFJ with 1 qualifying spouse ($200k) + 1 disqualified spouse (PPT=200, $200k)
    // Line 12 denominator MUST include ONLY qualifying spouse ($200k), so disallowed = $39,000, creditable = $21,000
    const ce2b = makeInput({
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
            w2_ref: w2Ref('w2_tp'),
            employer_ref: employerRef('emp_tp'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(20_000_000),
          },
          {
            w2_ref: w2Ref('w2_sp'),
            employer_ref: employerRef('emp_sp'),
            owner: 'SPOUSE',
            box1WagesCents: cents(20_000_000),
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
          qualificationTest: 'PHYSICAL_PRESENCE',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(20_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
        {
          owner: 'SPOUSE',
          employer_ref: employerRef('emp_sp'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'PHYSICAL_PRESENCE',
          qualifyingDaysInTaxYear: 200, // Disqualified (< 330 days)
          foreignEmployerWagesCents: cents(20_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(7_000_000),
                foreignTaxesPaidOrAccruedCents: cents(6_000_000),
                isForeignEarnedIncomeSubjectTo2555Ind: true,
              },
            ],
          },
        ],
      },
    });
    const full2b = calculateReturn(ce2b);
    expect(full2b.forms.form1116?.baskets[0]?.form2555DisallowedTaxesDollars).toBe(39_000);
    expect(full2b.forms.form1116?.baskets[0]?.creditableCurrentTaxesDollars).toBe(21_000);
    expect(computeForm1116Tier3({ input: ce2b })).toEqual(full2b.forms.form1116);
  });

  it('preserves negative otherAmtAdjustmentsDollars (Form 6251 Line 2b state tax refund) in AMT Form 1116 Line 3e (FIX-3)', () => {
    // Single TY 2025: $250k gross ($150k US incl. $50k taxable state tax refund + $100k foreign wages, $30k tax),
    // $100k PAB, $40k mortgage interest, priorYearTaxRefundIncludedInIncomeCents = $50k
    // AMT Line 3e = $300k (NOT $350k!), AMT Line 3g = $13,333, AMT Foreign TI = $86,667
    // -> Form 6251 Line 8 (AMTFTC) = $14,898, Line 9 (TMT) = $29,796, Line 11 (AMT) = $3,238, Line 22 = $29,796
    const refundAmtInput = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_us'),
            employer_ref: employerRef('emp_us'),
            box1WagesCents: cents(15_000_000),
          },
          {
            w2_ref: w2Ref('w2_fr'),
            employer_ref: employerRef('emp_fr'),
            box1WagesCents: cents(10_000_000),
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('pab_1'),
            box1InterestIncomeCents: cents(0),
            box8TaxExemptInterestCents: cents(10_000_000),
            box9SpecifiedPrivateActivityBondInterestCents: cents(10_000_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          mortgageInterestLine8aCents: cents(4_000_000),
        },
      },
      amt: {
        priorYearTaxRefundIncludedInIncomeCents: cents(5_000_000),
      },
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(10_000_000),
                foreignTaxesPaidOrAccruedCents: cents(3_000_000),
              },
            ],
          },
        ],
      },
    });
    const fullRefund = calculateReturn(refundAmtInput);
    const standaloneRefund = computeForm6251Tier2({ input: refundAmtInput });
    expect(fullRefund.forms.form6251?.amtiDollars).toBe(260_000);
    expect(fullRefund.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBe(14_898);
    expect(fullRefund.forms.form6251?.tentativeMinimumTaxDollars).toBe(29_796);
    expect(fullRefund.forms.form6251?.regularTaxForAmtComparisonDollars).toBe(26_558);
    expect(fullRefund.forms.form6251?.amtTaxLine11Dollars).toBe(3_238);
    expect(fullRefund.forms.f1040.line22TaxAfterCredits).toBe(29_796);
    expect(standaloneRefund).toEqual(fullRefund.forms.form6251);
  });

  it('never leaks legacy input.niit.form2555ExcludedForeignIncomeCents into direct Form 1116, AMTFTC, or partial Form 6251 when input.form2555 is absent/empty (R3-FIX-1)', () => {
    // Counterexample 1A: GENERAL + AMT + legacy input.niit ($130k), both form2555: undefined and form2555: []
    for (const form2555Val of [undefined, []] as const) {
      const ce1a = makeInput({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1a'),
              employer_ref: employerRef('emp_1a'),
              box1WagesCents: cents(25_000_000),
            },
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            mortgageInterestLine8aCents: cents(4_000_000),
          },
        },
        amt: {
          otherAmtAdjustmentsCents: cents(15_000_000),
        },
        niit: {
          form2555ExcludedForeignIncomeCents: cents(13_000_000),
        },
        ...(form2555Val !== undefined ? { form2555: [...form2555Val] } : {}),
        form1116: {
          baskets: [
            {
              incomeCategoryCd: 'GENERAL',
              items: [
                {
                  foreignCountryCd: 'GB',
                  grossForeignIncomeCents: cents(10_000_000),
                  foreignTaxesPaidOrAccruedCents: cents(3_000_000),
                  isForeignEarnedIncomeSubjectTo2555Ind: true,
                },
              ],
            },
          ],
        },
      });

      const full1a = calculateReturn(ce1a);
      expect(full1a.forms.form1116?.baskets[0]?.form2555DisallowedTaxesDollars).toBe(0);
      expect(full1a.forms.form1116?.schedule3Line1ForeignTaxCreditDollars).toBe(17_705);
      expect(full1a.forms.form1116?.baskets[0]?.carryforwardOutDollars).toBe(12_295);
      expect(full1a.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBe(17_838);
      expect(full1a.forms.form6251?.amtTaxLine11Dollars).toBe(26_954);

      // Direct Pass 1-4 computeForm1116Tier3 omitting optional form2555
      const directF1116 = computeForm1116Tier3({
        input: ce1a,
        agiDollars: full1a.forms.f1040.line11AdjustedGrossIncome,
        taxableIncomeLine15Dollars: full1a.forms.f1040.line15TaxableIncome,
        regularTaxBeforeCreditsDollars: full1a.forms.f1040.line16Tax,
        pass3: full1a.forms.pass3!,
        scheduleD: full1a.forms.scheduleD!,
        worldwideQualifiedDividendsDollars: full1a.forms.f1040.line3aQualifiedDividends,
        worldwideGrossIncomeDollars: full1a.forms.f1040.line9TotalIncome,
        apportionableDeductionsLine3aDollars: full1a.forms.pass3!.line12eDeductionDollars,
      });
      expect(directF1116).toEqual(full1a.forms.form1116);

      // Direct computeAmtForeignTaxCreditDollars omitting optional form2555
      const directAmtFtc = computeAmtForeignTaxCreditDollars({
        input: ce1a,
        form1116: full1a.forms.form1116!,
        pass3: full1a.forms.pass3!,
        amtiDollars: full1a.forms.form6251!.amtiDollars,
        line7AmtTaxBeforeFtcDollars: wholeDollars(
          full1a.forms.form6251!.tentativeMinimumTaxDollars +
            (full1a.forms.form6251!.amtForeignTaxCreditLine8Dollars ?? 0)
        ),
        worldwideGrossIncomeDollars: full1a.forms.f1040.line9TotalIncome,
        otherAmtAdjustmentsDollars: wholeDollars(150_000),
      });
      expect(directAmtFtc).toBe(17_838);

      // Partial-param computeForm6251Tier2 omitting optional form2555 (both with & without form1116)
      const partialF6251With1116 = computeForm6251Tier2({
        input: ce1a,
        agiDollars: full1a.forms.f1040.line11AdjustedGrossIncome,
        pass3: full1a.forms.pass3!,
        scheduleD: full1a.forms.scheduleD!,
        line3aQualifiedDividendsDollars: full1a.forms.f1040.line3aQualifiedDividends,
        line7aCapitalGainDistributionsDollars: full1a.forms.f1040.line7aCapitalGainDistributions,
        regularTaxLine16Dollars: full1a.forms.f1040.line16Tax,
        form1116: full1a.forms.form1116!,
        worldwideGrossIncomeDollars: full1a.forms.f1040.line9TotalIncome,
      });
      expect(partialF6251With1116).toEqual(full1a.forms.form6251);

      const partialF6251No1116 = computeForm6251Tier2({
        input: ce1a,
        agiDollars: full1a.forms.f1040.line11AdjustedGrossIncome,
        pass3: full1a.forms.pass3!,
        scheduleD: full1a.forms.scheduleD!,
        line3aQualifiedDividendsDollars: full1a.forms.f1040.line3aQualifiedDividends,
        line7aCapitalGainDistributionsDollars: full1a.forms.f1040.line7aCapitalGainDistributions,
        regularTaxLine16Dollars: full1a.forms.f1040.line16Tax,
        worldwideGrossIncomeDollars: full1a.forms.f1040.line9TotalIncome,
      });
      expect(partialF6251No1116).toEqual(full1a.forms.form6251);
    }

    // Counterexample 1B: PASSIVE-only + legacy input.niit ($130k) -> must stay unstacked QDCGTW ($5,825 FTC)
    const ce1b = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        dividends1099: [
          {
            payer_ref: payerRef('div_1b'),
            box1aOrdinaryDividendsCents: cents(4_000_000),
            box1bQualifiedDividendsCents: cents(4_000_000),
            box7ForeignTaxPaidCents: cents(1_000_000),
            foreignCountryCd: 'GB',
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_1b'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(60_000_000),
              costBasisCents: cents(10_000_000),
            },
          ],
        },
      },
      niit: {
        form2555ExcludedForeignIncomeCents: cents(13_000_000),
      },
    });
    const full1b = calculateReturn(ce1b);
    expect(full1b.forms.f1040.taxComputationMethod).toBe('QDCGTW');
    expect(full1b.forms.form1116?.baskets[0]?.grossForeignIncomeDollars).toBe(16_216);
    expect(full1b.forms.form1116?.schedule3Line1ForeignTaxCreditDollars).toBe(5_825);
    const direct1b = computeForm1116Tier3({
      input: ce1b,
      agiDollars: full1b.forms.f1040.line11AdjustedGrossIncome,
      taxableIncomeLine15Dollars: full1b.forms.f1040.line15TaxableIncome,
      regularTaxBeforeCreditsDollars: full1b.forms.f1040.line16Tax,
      pass3: full1b.forms.pass3!,
      scheduleD: full1b.forms.scheduleD!,
      worldwideQualifiedDividendsDollars: full1b.forms.f1040.line3aQualifiedDividends,
      worldwideGrossIncomeDollars: full1b.forms.f1040.line9TotalIncome,
      apportionableDeductionsLine3aDollars: full1b.forms.pass3!.line12eDeductionDollars,
    });
    expect(direct1b).toEqual(full1b.forms.form1116);

    // Challenger 2 Counterexample 2A: W-2 $250k + $40k foreign QD ($10k tax) + $350k LTCG + $150k ISO + legacy niit $130k
    const ce2a = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_2a'),
            employer_ref: employerRef('emp_2a'),
            box1WagesCents: cents(25_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_2a'),
            box1aOrdinaryDividendsCents: cents(4_000_000),
            box1bQualifiedDividendsCents: cents(4_000_000),
            box7ForeignTaxPaidCents: cents(1_000_000),
            foreignCountryCd: 'GB',
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_2a'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(40_000_000),
              costBasisCents: cents(5_000_000),
            },
          ],
        },
      },
      amt: { otherAmtAdjustmentsCents: cents(15_000_000) },
      niit: { form2555ExcludedForeignIncomeCents: cents(13_000_000) },
    });
    const full2a = calculateReturn(ce2a);
    expect(full2a.forms.form1116?.schedule3Line1ForeignTaxCreditDollars).toBe(5_997);
    expect(full2a.forms.form1116?.baskets[0]?.carryforwardOutDollars).toBe(4_003);
    expect(computeForm1116Tier3({ input: ce2a })).toEqual(full2a.forms.form1116);
    const direct2a = computeForm1116Tier3({
      input: ce2a,
      agiDollars: full2a.forms.f1040.line11AdjustedGrossIncome,
      taxableIncomeLine15Dollars: full2a.forms.f1040.line15TaxableIncome,
      regularTaxBeforeCreditsDollars: full2a.forms.f1040.line16Tax,
      pass3: full2a.forms.pass3!,
      scheduleD: full2a.forms.scheduleD!,
      worldwideQualifiedDividendsDollars: full2a.forms.f1040.line3aQualifiedDividends,
      worldwideGrossIncomeDollars: full2a.forms.f1040.line9TotalIncome,
      apportionableDeductionsLine3aDollars: full2a.forms.pass3!.line12eDeductionDollars,
    });
    expect(direct2a).toEqual(full2a.forms.form1116);

    // Challenger 2 Counterexample 2B: computeAmtForeignTaxCreditDollars omitting optional form2555 -> $15,592
    const ce2b = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_2b'),
            employer_ref: employerRef('emp_2b'),
            box1WagesCents: cents(20_000_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: { mortgageInterestLine8aCents: cents(4_000_000) },
      },
      amt: { otherAmtAdjustmentsCents: cents(12_000_000) },
      niit: { form2555ExcludedForeignIncomeCents: cents(13_000_000) },
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(10_000_000),
                foreignTaxesPaidOrAccruedCents: cents(3_000_000),
                isForeignEarnedIncomeSubjectTo2555Ind: true,
              },
            ],
          },
        ],
      },
    });
    const full2b = calculateReturn(ce2b);
    expect(full2b.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBe(15_592);
    const line7Ce2b = wholeDollars(
      full2b.forms.form6251!.tentativeMinimumTaxDollars +
        (full2b.forms.form6251!.amtForeignTaxCreditLine8Dollars ?? 0)
    );
    expect(
      computeAmtForeignTaxCreditDollars({
        input: ce2b,
        form1116: full2b.forms.form1116!,
        pass3: full2b.forms.pass3!,
        amtiDollars: full2b.forms.form6251!.amtiDollars,
        line7AmtTaxBeforeFtcDollars: line7Ce2b,
        worldwideGrossIncomeDollars: full2b.forms.f1040.line9TotalIncome,
        otherAmtAdjustmentsDollars: wholeDollars(120_000),
      })
    ).toBe(15_592);
  });

  it('preserves exact Form 1116 Line 12 disallowance and FTC when caller passes unsorted [SPOUSE, TAXPAYER] form2555.filings (R3-FIX-2)', () => {
    const mfjUnsortedInput = makeInput({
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
            w2_ref: w2Ref('w2_tp_u'),
            employer_ref: employerRef('emp_tp_u'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(20_000_000),
          },
          {
            w2_ref: w2Ref('w2_sp_u'),
            employer_ref: employerRef('emp_sp_u'),
            owner: 'SPOUSE',
            box1WagesCents: cents(5_000_000),
          },
        ],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_tp_u'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'PHYSICAL_PRESENCE',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(20_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
        {
          owner: 'SPOUSE',
          employer_ref: employerRef('emp_sp_u'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'PHYSICAL_PRESENCE',
          qualifyingDaysInTaxYear: 200,
          foreignEmployerWagesCents: cents(5_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(7_000_000),
                foreignTaxesPaidOrAccruedCents: cents(6_000_000),
                isForeignEarnedIncomeSubjectTo2555Ind: true,
              },
            ],
          },
        ],
      },
    });

    const computed2555 = computeForm2555Tier3(mfjUnsortedInput);
    const unsortedF2555: ComputedForm2555Tier3 = Object.freeze({
      ...computed2555,
      filings: Object.freeze([computed2555.filings[1]!, computed2555.filings[0]!]),
    });

    expect(
      computeQualifyingForm2555ForeignEarnedIncomeDollars(mfjUnsortedInput, unsortedF2555)
    ).toBe(200_000);

    const ftcWithUnsorted = computeForm1116Tier3({
      input: mfjUnsortedInput,
      form2555: unsortedF2555,
    });
    expect(ftcWithUnsorted.baskets[0]?.form2555DisallowedTaxesDollars).toBe(39_000);
    expect(ftcWithUnsorted.baskets[0]?.creditableCurrentTaxesDollars).toBe(21_000);
    expect(ftcWithUnsorted.schedule3Line1ForeignTaxCreditDollars).toBe(9_975);
    expect(ftcWithUnsorted).toEqual(calculateReturn(mfjUnsortedInput).forms.form1116);
  });

  it('honors synthetic agiDollars and form2555ExcludedForeignEarnedIncomeDollars without double-counting snapshot Line 9 in computeForm1116Tier3 (R3-FIX-3)', () => {
    // Counterexample 1A: W-2 $300k + $20k foreign div ($5k tax), $50k itemized, no input.form2555,
    // synthetic agiDollars = $190k + form2555ExcludedForeignEarnedIncomeDollars = $130k -> WWG = $320k
    const no2555Input = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_r3_1a'),
            employer_ref: employerRef('emp_r3_1a'),
            box1WagesCents: cents(30_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_r3_1a'),
            box1aOrdinaryDividendsCents: cents(2_000_000),
            box7ForeignTaxPaidCents: cents(500_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
          mortgageInterestLine8aCents: cents(3_000_000),
        },
      },
    });
    const baseFull = calculateReturn(no2555Input);
    const synthetic1a = computeForm1116Tier3({
      input: no2555Input,
      agiDollars: wholeDollars(190_000),
      pass3: baseFull.forms.pass3!,
      scheduleD: baseFull.forms.scheduleD!,
      worldwideQualifiedDividendsDollars: wholeDollars(0),
      form2555ExcludedForeignEarnedIncomeDollars: wholeDollars(130_000),
    });
    expect(synthetic1a.baskets[0]?.allocableDeductionsDollars).toBe(3_125);
    expect(synthetic1a.schedule3Line1ForeignTaxCreditDollars).toBe(4_821);
    expect(synthetic1a.baskets[0]?.carryforwardOutDollars).toBe(179);

    // Without agiDollars (snapshot branch 3), synthetic form2555Excluded must NOT double-count onto snapshot Line 9
    const noAgiSynthetic = computeForm1116Tier3({
      input: no2555Input,
      taxableIncomeLine15Dollars: wholeDollars(140_000),
      pass3: baseFull.forms.pass3!,
      scheduleD: baseFull.forms.scheduleD!,
      worldwideQualifiedDividendsDollars: wholeDollars(0),
      form2555ExcludedForeignEarnedIncomeDollars: wholeDollars(130_000),
    });
    expect(noAgiSynthetic.baskets[0]?.allocableDeductionsDollars).toBe(3_125);
    expect(noAgiSynthetic.schedule3Line1ForeignTaxCreditDollars).toBe(4_821);

    // Counterexample 1B: minimal div-only input ($20k div) + synthetic agiDollars = $220k -> WWG = $220k, FTC = $3,059
    const minDivOnly = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        dividends1099: [
          {
            payer_ref: payerRef('div_r3_1b'),
            box1aOrdinaryDividendsCents: cents(2_000_000),
            box7ForeignTaxPaidCents: cents(500_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
          mortgageInterestLine8aCents: cents(3_000_000),
        },
      },
    });
    const minDivBase = calculateReturn(minDivOnly);
    const synthetic1b = computeForm1116Tier3({
      input: minDivOnly,
      agiDollars: wholeDollars(220_000),
      pass3: minDivBase.forms.pass3!,
      scheduleD: minDivBase.forms.scheduleD!,
      worldwideQualifiedDividendsDollars: wholeDollars(0),
    });
    expect(synthetic1b.baskets[0]?.allocableDeductionsDollars).toBe(4_545);
    expect(synthetic1b.schedule3Line1ForeignTaxCreditDollars).toBe(3_059);
  });

  it('uses FEITW Line 2c (excluded2555 minus form2555RelatedDisallowedDeductionsDollars) for FEITW stacking and standalone regular tax while preserving Line 12 scale-down and Lines 3d–3e (R4-FIX-1)', () => {
    // Shared Counterexample 1A/1B base: TY 2025 Single, $250k W-2 + $40k foreign QD ($10k tax)
    // + $350k LTCG + real Form 2555 ($250k foreign wages -> $130k FEIE), Standard Deduction $15,750.
    // TI = $494,250 (< $533,400 20% ceiling).
    const ce1Base = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_r4_1a'),
            employer_ref: employerRef('emp_r4_1a'),
            box1WagesCents: cents(25_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_r4_1a'),
            box1aOrdinaryDividendsCents: cents(4_000_000),
            box1bQualifiedDividendsCents: cents(4_000_000),
            box7ForeignTaxPaidCents: cents(1_000_000),
            foreignCountryCd: 'GB',
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_r4_1a'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(40_000_000),
              costBasisCents: cents(5_000_000),
            },
          ],
        },
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_r4_1a'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(25_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    });

    // 1. Counterexample 1A: wsLine2b = $130,000 -> wsLine2c = $0 (FEITW skipped -> unstacked QDCGTW)
    // Omits regularTaxBeforeCreditsDollars to also exercise standaloneRegularTaxDollars fallback.
    const ce1aF1116 = computeForm1116Tier3({
      input: ce1Base,
      form2555RelatedDisallowedDeductionsDollars: wholeDollars(130_000),
    });
    expect(ce1aF1116.baskets[0]?.grossForeignIncomeDollars).toBe(16_216);
    expect(ce1aF1116.baskets[0]?.allocableDeductionsDollars).toBe(399);
    expect(ce1aF1116.baskets[0]?.worldwideDenominatorLine18Dollars).toBe(262_358);
    expect(ce1aF1116.schedule3Line1ForeignTaxCreditDollars).toBe(4_604);

    // wsLine2b > excluded2555Dollars ($180k > $130k) floors wsLine2c cleanly at $0 (identical to $130k)
    const ce1aOverflow = computeForm1116Tier3({
      input: ce1Base,
      form2555RelatedDisallowedDeductionsDollars: wholeDollars(180_000),
    });
    expect(ce1aOverflow).toEqual(ce1aF1116);

    // 2. Counterexample 1B: partial wsLine2b = $100,000 -> wsLine2c = $30,000
    // Stacked TI = $524,250 < $533,400 -> still $0 at 20%; standalone FEITW Line 16 = $80,202 -> FTC = $4,835
    const ce1bF1116 = computeForm1116Tier3({
      input: ce1Base,
      form2555RelatedDisallowedDeductionsDollars: wholeDollars(100_000),
    });
    expect(ce1bF1116.baskets[0]?.grossForeignIncomeDollars).toBe(16_216);
    expect(ce1bF1116.baskets[0]?.allocableDeductionsDollars).toBe(399);
    expect(ce1bF1116.baskets[0]?.worldwideDenominatorLine18Dollars).toBe(262_358);
    expect(ce1bF1116.schedule3Line1ForeignTaxCreditDollars).toBe(4_835);

    // 3. Counterexample 1C: Schedule D 25%/28% ($310k LTCG incl. $30k §1250 + $40k 28% collectibles), wsLine2b = $130k
    const ce1cInput = makeInput({
      ...ce1Base,
      income: {
        ...ce1Base.income,
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_r4_1250'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(36_000_000),
              costBasisCents: cents(5_000_000), // $310k LTCG incl. $30k unrecaptured § 1250
              unrecapturedSec1250GainCents: cents(3_000_000),
            },
            {
              lot_ref: lotRef('lot_r4_coll'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-01',
              dateSold: '2025-07-01',
              proceedsCents: cents(5_000_000),
              costBasisCents: cents(1_000_000), // $40k 28% collectibles
              assetClass: 'collectible',
              collectibles28PctGainCents: cents(4_000_000),
            },
          ],
        },
      },
    });
    const ce1cF1116 = computeForm1116Tier3({
      input: ce1cInput,
      form2555RelatedDisallowedDeductionsDollars: wholeDollars(130_000),
    });
    expect(ce1cF1116.baskets[0]?.grossForeignIncomeDollars).toBe(16_216);
    expect(ce1cF1116.baskets[0]?.worldwideDenominatorLine18Dollars).toBe(303_980);
    expect(ce1cF1116.schedule3Line1ForeignTaxCreditDollars).toBe(4_301);

    // 4. noWorldwidePrefProvided path (no 1099-DIV / capitalAssets / worldwidePref params):
    // TI = $494,250, foreign QD = $40k, excluded2555 = $130k:
    // - wsLine2b = $0 -> stacked TI = $624,250 (> $533,400, $90,850 at 20%) -> foreign QD in 20% bucket ($21,622)
    // - wsLine2b = $100k -> wsLine2c = $30k, stacked TI = $524,250 (<= $533,400) -> foreign QD in 15% bucket ($16,216)
    // - wsLine2b = $130k -> wsLine2c = $0 -> unstacked QDCGTW ($16,216) & unstacked regular tax (no FEITW)
    const noWorldwidePrefInput = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'PASSIVE',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(4_000_000),
                grossForeignQualifiedDividendsAndLtcgCents: cents(4_000_000),
                foreignTaxesPaidOrAccruedCents: cents(1_000_000),
              },
            ],
          },
        ],
      },
    });
    const noWwStacked = computeForm1116Tier3({
      input: noWorldwidePrefInput,
      taxableIncomeLine15Dollars: wholeDollars(494_250),
      form2555ExcludedForeignEarnedIncomeDollars: wholeDollars(130_000),
      apportionableDeductionsLine3aDollars: wholeDollars(0),
      worldwideGrossIncomeDollars: wholeDollars(640_000),
    });
    const noWwPartial = computeForm1116Tier3({
      input: noWorldwidePrefInput,
      taxableIncomeLine15Dollars: wholeDollars(494_250),
      form2555ExcludedForeignEarnedIncomeDollars: wholeDollars(130_000),
      form2555RelatedDisallowedDeductionsDollars: wholeDollars(100_000),
      apportionableDeductionsLine3aDollars: wholeDollars(0),
      worldwideGrossIncomeDollars: wholeDollars(640_000),
    });
    const noWwZeroLine2c = computeForm1116Tier3({
      input: noWorldwidePrefInput,
      taxableIncomeLine15Dollars: wholeDollars(494_250),
      form2555ExcludedForeignEarnedIncomeDollars: wholeDollars(130_000),
      form2555RelatedDisallowedDeductionsDollars: wholeDollars(130_000),
      apportionableDeductionsLine3aDollars: wholeDollars(0),
      worldwideGrossIncomeDollars: wholeDollars(640_000),
    });
    const noWwNo2555 = computeForm1116Tier3({
      input: noWorldwidePrefInput,
      taxableIncomeLine15Dollars: wholeDollars(494_250),
      apportionableDeductionsLine3aDollars: wholeDollars(0),
      worldwideGrossIncomeDollars: wholeDollars(640_000),
    });
    expect(noWwStacked.baskets[0]?.grossForeignIncomeDollars).toBe(21_622);
    expect(noWwPartial.baskets[0]?.grossForeignIncomeDollars).toBe(16_216);
    expect(noWwZeroLine2c.baskets[0]?.grossForeignIncomeDollars).toBe(16_216);
    expect(noWwZeroLine2c).toEqual(noWwNo2555);

    // 5. Invariance of Line 12 foreign-tax scale-down (IRC § 911(d)(6)), Lines 3d–3e gross income,
    //    and baseWorldwideGrossDollars (when agiDollars is passed) across all wsLine2b values.
    const line12Input = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_r4_l12'),
            employer_ref: employerRef('emp_r4_l12'),
            box1WagesCents: cents(25_000_000),
          },
        ],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_r4_l12'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(25_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'GENERAL',
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(12_000_000), // $120k non-excluded foreign wages
                foreignTaxesPaidOrAccruedCents: cents(3_000_000), // $30k foreign tax -> 130/250 = $15,600 disallowed
                isForeignEarnedIncomeSubjectTo2555Ind: true,
              },
            ],
          },
        ],
      },
    });
    const l12Baseline = computeForm1116Tier3({
      input: line12Input,
      agiDollars: wholeDollars(120_000),
      regularTaxBeforeCreditsDollars: wholeDollars(25_000),
    });
    for (const disallowed of [100_000, 130_000, 180_000] as const) {
      const l12With2b = computeForm1116Tier3({
        input: line12Input,
        agiDollars: wholeDollars(120_000),
        regularTaxBeforeCreditsDollars: wholeDollars(25_000),
        form2555RelatedDisallowedDeductionsDollars: wholeDollars(disallowed),
      });
      // Line 12 scale-down = round(30,000 * 130,000 / 250,000) = $15,600; Lines 3d/3e = (120k+130k)/250k = 100% of $15,750 std ded
      expect(l12With2b.baskets[0]?.form2555DisallowedTaxesDollars).toBe(15_600);
      expect(l12With2b.baskets[0]?.creditableCurrentTaxesDollars).toBe(14_400);
      expect(l12With2b.baskets[0]?.allocableDeductionsDollars).toBe(15_750);
      expect(l12With2b).toEqual(l12Baseline);
    }
  });

  it('allocates IRC § 170 charitable deductions solely to U.S.-source income on regular and AMT Form 1116 Line 3a (Treas. Reg. § 1.861-8(e)(12)(i))', () => {
    const baseItemized = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_char_1'),
            employer_ref: employerRef('emp_char_1'),
            box1WagesCents: cents(15_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_char_1'),
            box1aOrdinaryDividendsCents: cents(2_500_000),
            box1bQualifiedDividendsCents: cents(0),
            box7ForeignTaxPaidCents: cents(300_000),
            foreignCountryCd: 'CA',
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalRealEstateTaxCents: cents(3_500_000),
        },
      },
    });

    const withCharity = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: baseItemized.income,
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalRealEstateTaxCents: cents(3_500_000),
          charitableCashCurrentYearCents: cents(3_000_000),
        },
      },
    });

    const baseRes = calculateReturn(baseItemized);
    const charRes = calculateReturn(withCharity);

    expect(baseRes.forms.f1040.line12eDeductionMethod).toBe('ITEMIZED');
    expect(charRes.forms.f1040.line12eDeductionMethod).toBe('ITEMIZED');
    expect(charRes.forms.scheduleA?.deductibleCharitableDollars).toBe(30_000);
    // Charitable contributions MUST NOT increase Form 1116 Line 3g ratably apportioned deductions.
    expect(charRes.forms.form1116?.baskets[0]?.allocableDeductionsDollars).toBe(
      baseRes.forms.form1116?.baskets[0]?.allocableDeductionsDollars
    );
    expect(charRes.forms.form1116?.baskets[0]?.foreignTaxableIncomeDollars).toBe(
      baseRes.forms.form1116?.baskets[0]?.foreignTaxableIncomeDollars
    );
    expect(charRes.forms.form1116?.baskets[0]?.allocableDeductionsDollars).toBe(5_000);
  });
});
