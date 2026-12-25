import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assetRef,
  cents,
  f1099rRef,
  getRuleset,
  payerRef,
  TaxIRReturnInputSchema,
  type AuditTraceEntry,
  type ComputedForm2555Tier3,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import {
  compute1099RTier1,
  reconcileIraLine4WithForm8606,
} from '../src/forms/f1099-r.js';
import {
  computeForm8938Tier3,
  FORM8938_FBAR_THRESHOLD_CENTS,
} from '../src/forms/f8938.js';
import {
  computeForm8606Tier3,
  FORM8606_RATIO_SCALE,
} from '../src/forms/f8606.js';
import { calculateReturn } from '../src/forms/f1040.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function makeInput(raw: Partial<TaxIRReturnInputRaw>) {
  return TaxIRReturnInputSchema.parse({
    taxYear: raw.taxYear ?? 2026,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      ...raw.header,
    },
    ...raw,
  });
}

describe('Form 8938 (FATCA) Tier 3 Calculation', () => {
  it('returns unattached defaults when form8938 slice is absent or empty', () => {
    const empty = makeInput({});
    const res = computeForm8938Tier3({ input: empty });
    expect(res).toEqual({
      isAttached: false,
      abroadThresholdApplied: false,
      totalMaxValueDollars: 0,
      totalYearEndValueDollars: 0,
      thresholdYearEndDollars: 50_000,
      thresholdAnyDayDollars: 75_000,
      requiresFbarWarning: false,
      partIDepositAndCustodialCount: 0,
      partIIOtherAssetsCount: 0,
      partIIITotalTaxItemsDollars: 0,
    });

    const mfjEmpty = makeInput({
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      form8938: { qualifiesAbroadThresholdInd: true, assets: [] },
    });
    const mfjRes = computeForm8938Tier3({ input: mfjEmpty });
    expect(mfjRes.abroadThresholdApplied).toBe(true);
    expect(mfjRes.thresholdYearEndDollars).toBe(400_000);
    expect(mfjRes.thresholdAnyDayDollars).toBe(600_000);
  });

  it('enforces exact strict greater-than boundaries across domestic & abroad filing statuses', () => {
    const cases = [
      { status: 'SINGLE' as const, abroad: false, yearEnd: 50_000, anyDay: 75_000 },
      { status: 'HOH' as const, abroad: false, yearEnd: 50_000, anyDay: 75_000 },
      { status: 'MFS' as const, abroad: false, yearEnd: 50_000, anyDay: 75_000 },
      { status: 'QSS' as const, abroad: false, yearEnd: 50_000, anyDay: 75_000 },
      { status: 'MFJ' as const, abroad: false, yearEnd: 100_000, anyDay: 150_000 },
      { status: 'SINGLE' as const, abroad: true, yearEnd: 200_000, anyDay: 300_000 },
      { status: 'MFJ' as const, abroad: true, yearEnd: 400_000, anyDay: 600_000 },
    ];

    for (const tc of cases) {
      const header = {
        filingStatus: tc.status,
        taxpayerAgeBand: '24_to_54' as const,
        ...(tc.status === 'MFJ' ? { spouseAgeBand: '24_to_54' as const } : {}),
      };

      // At exact threshold -> NOT attached
      const atExact = makeInput({
        header,
        form8938: {
          qualifiesAbroadThresholdInd: tc.abroad,
          assets: [
            {
              asset_ref: assetRef('a_exact'),
              assetClass: 'DEPOSIT_ACCOUNT',
              institutionCountryCd: 'GB',
              maxValueCents: cents(tc.anyDay * 100),
              yearEndValueCents: cents(tc.yearEnd * 100),
            },
          ],
        },
      });
      const resExact = computeForm8938Tier3({ input: atExact });
      expect(resExact.isAttached, `${tc.status} abroad=${tc.abroad} exact`).toBe(false);
      expect(resExact.requiresFbarWarning).toBe(true);
      expect(resExact.thresholdYearEndDollars).toBe(tc.yearEnd);
      expect(resExact.thresholdAnyDayDollars).toBe(tc.anyDay);

      // Year-end + $0.01 -> attached
      const overYearEnd = makeInput({
        header,
        form8938: {
          qualifiesAbroadThresholdInd: tc.abroad,
          assets: [
            {
              asset_ref: assetRef('a_ye'),
              assetClass: 'DEPOSIT_ACCOUNT',
              institutionCountryCd: 'GB',
              maxValueCents: cents(tc.yearEnd * 100 + 1),
              yearEndValueCents: cents(tc.yearEnd * 100 + 1),
            },
          ],
        },
      });
      expect(computeForm8938Tier3({ input: overYearEnd }).isAttached).toBe(true);

      // Any-day + $0.01 -> attached even when year-end is $0
      const overAnyDay = makeInput({
        header,
        form8938: {
          qualifiesAbroadThresholdInd: tc.abroad,
          assets: [
            {
              asset_ref: assetRef('a_ad'),
              assetClass: 'CUSTODIAL_ACCOUNT',
              institutionCountryCd: 'CH',
              maxValueCents: cents(tc.anyDay * 100 + 1),
              yearEndValueCents: cents(0),
            },
          ],
        },
      });
      expect(computeForm8938Tier3({ input: overAnyDay }).isAttached).toBe(true);
    }
  });

  it('infers abroad threshold from header.residesAbroadInd or attached Form 2555, counts Part I vs Part II across all 7 classes, sums signed Part III tax items, and checks FBAR $10k cliff', () => {
    const mockForm2555: ComputedForm2555Tier3 = {
      isAttached: true,
      filings: [],
      schedule1Line8dExclusionDollars: 0 as never,
      schedule1Line24jHousingDeductionDollars: 0 as never,
      totalNetExcludedForMagiAndFeitwDollars: 0 as never,
      barsRefundableActc: true,
    };

    const inferredFrom2555 = makeInput({
      form8938: {
        assets: [
          {
            asset_ref: assetRef('a_1'),
            assetClass: 'DEPOSIT_ACCOUNT',
            institutionCountryCd: 'GB',
            maxValueCents: cents(12_000_000),
            yearEndValueCents: cents(10_000_000),
          },
        ],
      },
    });
    const resFrom2555 = computeForm8938Tier3({ input: inferredFrom2555, form2555: mockForm2555 });
    expect(resFrom2555.abroadThresholdApplied).toBe(true);
    expect(resFrom2555.isAttached).toBe(false);
    expect(resFrom2555.requiresFbarWarning).toBe(true);

    // Explicit false overrides residesAbroadInd & form2555
    const explicitDomestic = makeInput({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      form8938: {
        qualifiesAbroadThresholdInd: false,
        assets: [
          {
            asset_ref: assetRef('a_1'),
            assetClass: 'DEPOSIT_ACCOUNT',
            institutionCountryCd: 'GB',
            maxValueCents: cents(12_000_000),
            yearEndValueCents: cents(10_000_000),
          },
        ],
      },
    });
    const resExplicit = computeForm8938Tier3({ input: explicitDomestic, form2555: mockForm2555 });
    expect(resExplicit.abroadThresholdApplied).toBe(false);
    expect(resExplicit.isAttached).toBe(true);

    // Exact FBAR boundary: $10,000.00 -> false; $10,000.01 -> true
    expect(FORM8938_FBAR_THRESHOLD_CENTS).toBe(1_000_000);
    const fbarExact = makeInput({
      form8938: {
        assets: [
          {
            asset_ref: assetRef('a_fbar_eq'),
            assetClass: 'DEPOSIT_ACCOUNT',
            institutionCountryCd: 'CA',
            maxValueCents: cents(1_000_000),
            yearEndValueCents: cents(1_000_000),
          },
        ],
      },
    });
    expect(computeForm8938Tier3({ input: fbarExact }).requiresFbarWarning).toBe(false);

    const fbarOver = makeInput({
      form8938: {
        assets: [
          {
            asset_ref: assetRef('a_fbar_hi'),
            assetClass: 'DEPOSIT_ACCOUNT',
            institutionCountryCd: 'CA',
            maxValueCents: cents(1_000_001),
            yearEndValueCents: cents(500_000),
          },
        ],
      },
    });
    expect(computeForm8938Tier3({ input: fbarOver }).requiresFbarWarning).toBe(true);

    // All 7 asset classes: 2 Part I + 5 Part II + signed Part III items + audit trace + order invariance
    const allSevenClasses = [
      'DEPOSIT_ACCOUNT',
      'CUSTODIAL_ACCOUNT',
      'FOREIGN_STOCK_OR_SECURITY',
      'FOREIGN_PARTNERSHIP_OR_ENTITY',
      'FOREIGN_CONTRACT_OR_INSURANCE',
      'FOREIGN_TRUST_OR_ESTATE',
      'OTHER_FOREIGN_FINANCIAL_ASSET',
    ] as const;

    const assets = allSevenClasses.map((assetClass, idx) => ({
      asset_ref: assetRef(`asset_${idx + 1}`),
      assetClass,
      institutionCountryCd: 'GB',
      maxValueCents: cents(1_500_000),
      yearEndValueCents: cents(1_000_000),
      taxItemInterestCents: cents(idx === 0 ? 150_000 : 0),
      taxItemDividendsCents: cents(idx === 2 ? 250_000 : 0),
      taxItemRoyaltiesOrOtherCents: cents(idx === 4 ? 75_000 : 0),
      taxItemGainsOrLossesCents: cents(idx === 2 ? -50_000 : 0),
    }));

    const multiInput = makeInput({ form8938: { assets } });
    const reversedInput = makeInput({ form8938: { assets: [...assets].reverse() } });

    const traces: AuditTraceEntry[] = [];
    const resMulti = computeForm8938Tier3({
      input: multiInput,
      record: (entry) => traces.push(entry),
    });
    const resRev = computeForm8938Tier3({ input: reversedInput });

    expect(resMulti).toEqual(resRev);
    expect(resMulti.isAttached).toBe(true);
    expect(resMulti.partIDepositAndCustodialCount).toBe(2);
    expect(resMulti.partIIOtherAssetsCount).toBe(5);
    expect(resMulti.totalMaxValueDollars).toBe(105_000);
    expect(resMulti.totalYearEndValueDollars).toBe(70_000);
    expect(resMulti.partIIITotalTaxItemsDollars).toBe(4_250);
    expect(traces.map((t) => t.lineId)).toEqual([
      'f8938.totalMaxValue',
      'f8938.totalYearEndValue',
      'f8938.thresholdYearEnd',
      'f8938.thresholdAnyDay',
      'f8938.partIIITotalTaxItems',
    ]);
  });
});

describe('Form 8606 (Nondeductible IRAs & Backdoor Roth) Tier 3 Calculation', () => {
  it('returns unattached defaults when form8606 is omitted or empty', () => {
    expect(computeForm8606Tier3({ input: makeInput({}) })).toEqual({
      isAttached: false,
      filings: [],
      totalTaxableIraAdditionDollars: 0,
      totalEndingBasisCarryforwardDollars: 0,
    });
  });

  it('computes clean Backdoor Roth, pre-conversion interest growth, and pro-rata trap with exact 5-decimal integer ratios', () => {
    expect(FORM8606_RATIO_SCALE).toBe(100_000n);

    // 1. Clean Backdoor Roth: $7,500 contributed & converted, $0 year-end balance
    const clean = makeInput({
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    const cleanRes = computeForm8606Tier3({ input: clean });
    expect(cleanRes.isAttached).toBe(true);
    expect(cleanRes.filings[0]).toEqual({
      owner: 'TAXPAYER',
      nondeductibleContributionsDollars: 7_500,
      priorYearTotalBasisDollars: 0,
      totalBasisAvailableDollars: 7_500,
      yearEndTradSepSimpleValueDollars: 0,
      totalDistributionsAndConversionsDollars: 7_500,
      line10NontaxableRatioScaled100k: 100_000,
      nontaxablePortionOfDistributionsAndConversionsDollars: 7_500,
      taxableIraDistributionsAdditionDollars: 0,
      taxableRothConversionDollars: 0,
      endingBasisCarryforwardDollars: 0,
      annualIraContributionLimitDollars: 7_500,
      excessNondeductibleContributionDollars: 0,
    });

    // 2. Clean Backdoor Roth with $12 pre-conversion interest: 7500 / 7512 = 0.99840255... -> 99_840
    const withInterest = makeInput({
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          totalRothConversionsCents: cents(751_200),
        },
      ],
    });
    const intRes = computeForm8606Tier3({ input: withInterest });
    expect(intRes.filings[0]?.line10NontaxableRatioScaled100k).toBe(99_840);
    expect(intRes.filings[0]?.nontaxablePortionOfDistributionsAndConversionsDollars).toBe(7_500);
    expect(intRes.filings[0]?.taxableRothConversionDollars).toBe(12);
    expect(intRes.filings[0]?.endingBasisCarryforwardDollars).toBe(0);

    // 3. Pro-rata trap: $7,500 basis, $92,500 year-end IRA, $7,500 conversion -> ratio 7_500
    //    nontaxable = round(7500 * 7500 / 100000) = round(562.5) = 563
    //    taxable = 7500 - 563 = 6937; endingBasis = 7500 - 563 = 6937
    const proRata = makeInput({
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          yearEndTradSepSimpleIraValueCents: cents(9_250_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    const traces: AuditTraceEntry[] = [];
    const prRes = computeForm8606Tier3({
      input: proRata,
      record: (entry) => traces.push(entry),
    });
    expect(prRes.filings[0]).toEqual({
      owner: 'TAXPAYER',
      nondeductibleContributionsDollars: 7_500,
      priorYearTotalBasisDollars: 0,
      totalBasisAvailableDollars: 7_500,
      yearEndTradSepSimpleValueDollars: 92_500,
      totalDistributionsAndConversionsDollars: 7_500,
      line10NontaxableRatioScaled100k: 7_500,
      nontaxablePortionOfDistributionsAndConversionsDollars: 563,
      taxableIraDistributionsAdditionDollars: 6_937,
      taxableRothConversionDollars: 6_937,
      endingBasisCarryforwardDollars: 6_937,
      annualIraContributionLimitDollars: 7_500,
      excessNondeductibleContributionDollars: 0,
    });
    expect(traces).toHaveLength(4);
  });

  it('handles Line 4 post-year-end contributions, rounding-cap basis conservation, nondeductible-only carryforward, MFJ ordering, and TY 2026 vs TY 2025 contribution caps', () => {
    // Line 4 post-year-end contribution reduces pro-rata numerator (Line 5) but remains in Line 14 ending basis
    const line4Input = makeInput({
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          priorYearTotalBasisCents: cents(250_000),
          contributionsMadeBetweenJan1AndFilingDeadlineCents: cents(500_000),
          yearEndTradSepSimpleIraValueCents: cents(500_000),
          totalRothConversionsCents: cents(500_000),
        },
      ],
    });
    const line4Res = computeForm8606Tier3({ input: line4Input }).filings[0]!;
    // Line 3 = 10_000, Line 4 = 5_000 -> Line 5 = 5_000; Line 9 = 10_000 -> ratio 50_000
    expect(line4Res.line10NontaxableRatioScaled100k).toBe(50_000);
    expect(line4Res.nontaxablePortionOfDistributionsAndConversionsDollars).toBe(2_500);
    expect(line4Res.taxableRothConversionDollars).toBe(2_500);
    expect(line4Res.endingBasisCarryforwardDollars).toBe(7_500);

    // Rounding-cap basis conservation edge: basis=1, nonConv=1, conv=1 -> ratio 50_000
    // Without cap, both conv & nonConv round HALF_UP to 1 => 2 > basis 1!
    const capEdge = makeInput({
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(100),
          totalNonConversionDistributionsCents: cents(100),
          totalRothConversionsCents: cents(100),
        },
      ],
    });
    const capEdgeRes = computeForm8606Tier3({ input: capEdge }).filings[0]!;
    expect(capEdgeRes.line10NontaxableRatioScaled100k).toBe(50_000);
    expect(capEdgeRes.nontaxablePortionOfDistributionsAndConversionsDollars).toBe(1);
    expect(capEdgeRes.endingBasisCarryforwardDollars).toBe(0);
    expect(capEdgeRes.taxableIraDistributionsAdditionDollars).toBe(1);

    // Nondeductible-only (zero distributions/conversions) -> carries forward basis
    const onlyContrib = makeInput({
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          priorYearTotalBasisCents: cents(300_000),
          yearEndTradSepSimpleIraValueCents: cents(2_000_000),
        },
      ],
    });
    const onlyRes = computeForm8606Tier3({ input: onlyContrib });
    expect(onlyRes.isAttached).toBe(true);
    expect(onlyRes.totalTaxableIraAdditionDollars).toBe(0);
    expect(onlyRes.totalEndingBasisCarryforwardDollars).toBe(10_500);

    // MFJ dual-spouse ordering invariance + age 50+ TY 2026 ($7,500/$8,600) vs TY 2025 ($7,000/$8,000)
    const mfj2026 = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '55_to_64' },
      form8606: [
        { owner: 'SPOUSE', nondeductibleContributionsCents: cents(880_000) },
        { owner: 'TAXPAYER', nondeductibleContributionsCents: cents(760_000) },
      ],
    });
    const mfj2026Res = computeForm8606Tier3({ input: mfj2026, ruleset: getRuleset(2026) });
    expect(mfj2026Res.filings.map((f) => f.owner)).toEqual(['TAXPAYER', 'SPOUSE']);
    expect(mfj2026Res.filings[0]?.annualIraContributionLimitDollars).toBe(7_500);
    expect(mfj2026Res.filings[0]?.excessNondeductibleContributionDollars).toBe(100);
    expect(mfj2026Res.filings[1]?.annualIraContributionLimitDollars).toBe(8_600);
    expect(mfj2026Res.filings[1]?.excessNondeductibleContributionDollars).toBe(200);

    const mfj2026Reversed = makeInput({
      ...mfj2026,
      form8606: [...mfj2026.form8606!].reverse(),
    });
    expect(computeForm8606Tier3({ input: mfj2026Reversed })).toEqual(mfj2026Res);

    const mfj2025 = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '65_or_older' },
      form8606: [
        { owner: 'TAXPAYER', nondeductibleContributionsCents: cents(750_000) },
        { owner: 'SPOUSE', nondeductibleContributionsCents: cents(860_000) },
      ],
    });
    const mfj2025Res = computeForm8606Tier3({ input: mfj2025, ruleset: getRuleset(2025) });
    expect(mfj2025Res.filings[0]?.annualIraContributionLimitDollars).toBe(7_000);
    expect(mfj2025Res.filings[0]?.excessNondeductibleContributionDollars).toBe(500);
    expect(mfj2025Res.filings[1]?.annualIraContributionLimitDollars).toBe(8_000);
    expect(mfj2025Res.filings[1]?.excessNondeductibleContributionDollars).toBe(600);
  });

  it('reconciles Form 1099-R and Form 8606 per owner without double-counting Box 2a across Backdoor Roth, pro-rata, exempt Q/T/rollover, and MFJ mixed-spouse cases', () => {
    // 1. Clean Backdoor Roth with custodian Box 1 = Box 2a = $7,500 & taxableAmountNotDeterminedInd = true
    const cleanBackdoor = makeInput({
      taxYear: 2026,
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_conv'),
            payer_ref: payerRef('cust_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: cents(750_000),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          yearEndTradSepSimpleIraValueCents: cents(0),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    const cleanCalc = calculateReturn(cleanBackdoor);
    expect(cleanCalc.forms.f1040.line4aIraDistributions).toBe(7_500);
    expect(cleanCalc.forms.f1040.line4bTaxableIraDistributions).toBe(0);
    expect(cleanCalc.forms.form1099R?.line4bTaxableIraDistributionsDollars).toBe(7_500);
    expect(cleanCalc.auditTrace.filter((t) => t.lineId === 'f1040.line4a')).toHaveLength(1);
    expect(cleanCalc.auditTrace.filter((t) => t.lineId === 'f1040.line4b')).toHaveLength(1);

    // 2. Pro-rata Backdoor Roth ($7,500 basis + $92,500 year-end -> $6,937 taxable, NOT $14,437)
    const proRata = makeInput({
      taxYear: 2026,
      income: cleanBackdoor.income,
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          yearEndTradSepSimpleIraValueCents: cents(9_250_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    const proRataCalc = calculateReturn(proRata);
    expect(proRataCalc.forms.f1040.line4aIraDistributions).toBe(7_500);
    expect(proRataCalc.forms.f1040.line4bTaxableIraDistributions).toBe(6_937);

    // 3. Covered conversion slip with box2a=$0 + unrelated Trad IRA slip with box1=box2a=$10,000
    // Must keep full $10,000 uncovered taxable (NOT $2,500)!
    const box2aZeroPlusUnrelated = makeInput({
      taxYear: 2026,
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_conv_zero'),
            payer_ref: payerRef('cust_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: cents(0),
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
          {
            f1099r_ref: f1099rRef('r_unrelated'),
            payer_ref: payerRef('cust_2'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(1_000_000),
            box2aTaxableAmountCents: cents(1_000_000),
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
        ],
      },
      form8606: cleanBackdoor.form8606,
    });
    const rUnrelated = reconcileIraLine4WithForm8606(
      box2aZeroPlusUnrelated,
      compute1099RTier1(box2aZeroPlusUnrelated),
      computeForm8606Tier3({ input: box2aZeroPlusUnrelated })
    );
    expect(rUnrelated.line4aIraDistributionsDollars).toBe(17_500);
    expect(rUnrelated.line4bTaxableIraDistributionsDollars).toBe(10_000);
    expect(rUnrelated.supersededOwners).toEqual([]);

    // 4. Backdoor Roth ($7.5k) + Rollover ($50k) + Qualified Roth Code Q ($10k)
    const withExemptSlips = makeInput({
      taxYear: 2026,
      income: {
        retirement1099R: [
          ...cleanBackdoor.income.retirement1099R,
          {
            f1099r_ref: f1099rRef('r_roll'),
            payer_ref: payerRef('cust_2'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(5_000_000),
            box2aTaxableAmountCents: cents(5_000_000),
            box7DistributionCodeTxt: 'G',
            iraSepSimpleInd: true,
            isRolloverInd: true,
          },
          {
            f1099r_ref: f1099rRef('r_roth_q'),
            payer_ref: payerRef('cust_3'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(1_000_000),
            box2aTaxableAmountCents: cents(0),
            box7DistributionCodeTxt: 'Q',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
        ],
      },
      form8606: cleanBackdoor.form8606,
    });
    const exemptCalc = calculateReturn(withExemptSlips);
    expect(exemptCalc.forms.f1040.line4aIraDistributions).toBe(67_500);
    expect(exemptCalc.forms.f1040.line4bTaxableIraDistributions).toBe(0);

    // 5. MFJ Mixed-Spouse A (TP Backdoor Roth reconciled; SP normal IRA preserved) & B (SP Form 8606 without 1099-R preserved on Line 4a)
    const mfjMixedA = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '65_or_older' },
      income: {
        retirement1099R: [
          ...cleanBackdoor.income.retirement1099R,
          {
            f1099r_ref: f1099rRef('r_sp_ira'),
            payer_ref: payerRef('cust_sp'),
            owner: 'SPOUSE',
            box1GrossDistributionCents: cents(1_200_000),
            box2aTaxableAmountCents: cents(1_200_000),
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
        ],
      },
      form8606: cleanBackdoor.form8606,
    });
    const mfjMixedACalc = calculateReturn(mfjMixedA);
    expect(mfjMixedACalc.forms.f1040.line4aIraDistributions).toBe(19_500);
    expect(mfjMixedACalc.forms.f1040.line4bTaxableIraDistributions).toBe(12_000);

    // Order invariance when retirement1099R slips are reversed
    const mfjMixedAReversed = makeInput({
      ...mfjMixedA,
      income: {
        retirement1099R: [...mfjMixedA.income.retirement1099R].reverse(),
      },
    });
    expect(
      reconcileIraLine4WithForm8606(
        mfjMixedAReversed,
        compute1099RTier1(mfjMixedAReversed),
        computeForm8606Tier3({ input: mfjMixedAReversed })
      )
    ).toEqual(
      reconcileIraLine4WithForm8606(
        mfjMixedA,
        compute1099RTier1(mfjMixedA),
        computeForm8606Tier3({ input: mfjMixedA })
      )
    );

    const mfjMixedB = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '65_or_older', spouseAgeBand: '24_to_54' },
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_tp_ira'),
            payer_ref: payerRef('cust_tp'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(1_200_000),
            box2aTaxableAmountCents: cents(1_200_000),
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
        ],
      },
      form8606: [
        {
          owner: 'SPOUSE',
          nondeductibleContributionsCents: cents(750_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    const mfjMixedBCalc = calculateReturn(mfjMixedB);
    expect(mfjMixedBCalc.forms.f1040.line4aIraDistributions).toBe(19_500);
    expect(mfjMixedBCalc.forms.f1040.line4bTaxableIraDistributions).toBe(12_000);

    // 6. Fast-path fractional-cent return-level rounding ($100.40 + $100.40 -> $201) preserved when Form 8606 has no dist/conv
    const contribOnlyFractional = makeInput({
      taxYear: 2026,
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_1'),
            payer_ref: payerRef('cust_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(10_040),
            box2aTaxableAmountCents: cents(10_040),
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
          {
            f1099r_ref: f1099rRef('r_2'),
            payer_ref: payerRef('cust_2'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(10_040),
            box2aTaxableAmountCents: cents(10_040),
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
        },
      ],
    });
    const fracCalc = calculateReturn(contribOnlyFractional);
    expect(fracCalc.forms.f1040.line4aIraDistributions).toBe(201);
    expect(fracCalc.forms.f1040.line4bTaxableIraDistributions).toBe(201);

    // 7. BUG-F2-1 Repro A: Backdoor Roth ($7,500/$7,500 Code 2) + Roth IRA Code T ($10,000/$2,000) + Form 8606 ($7,500/$0)
    // Code T is governed by Form 8606 Part III (not Parts I–II), so its $2,000 taxable earnings are preserved without double-counting $7,500!
    const codeTWithBackdoor = makeInput({
      taxYear: 2026,
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_roth_t'),
            payer_ref: payerRef('cust_roth'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(1_000_000),
            box2aTaxableAmountCents: cents(200_000),
            box7DistributionCodeTxt: 'T',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
          {
            f1099r_ref: f1099rRef('r_conv'),
            payer_ref: payerRef('cust_trad'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: cents(750_000),
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
        ],
      },
      form8606: cleanBackdoor.form8606,
    });
    const codeTBackdoorCalc = calculateReturn(codeTWithBackdoor);
    expect(codeTBackdoorCalc.forms.f1040.line4aIraDistributions).toBe(17_500);
    expect(codeTBackdoorCalc.forms.f1040.line4bTaxableIraDistributions).toBe(2_000);

    // 8. BUG-F2-1 Repro B: Roth IRA Code T ($10,000/$2,000) + Form 8606 ($7,500/$0, conversion 1099-R omitted)
    const codeTNoConvSlip = makeInput({
      taxYear: 2026,
      income: {
        retirement1099R: [codeTWithBackdoor.income.retirement1099R[0]!],
      },
      form8606: cleanBackdoor.form8606,
    });
    const codeTNoConvCalc = calculateReturn(codeTNoConvSlip);
    expect(codeTNoConvCalc.forms.f1040.line4aIraDistributions).toBe(17_500);
    expect(codeTNoConvCalc.forms.f1040.line4bTaxableIraDistributions).toBe(2_000);

    // 9. BUG-F2-1 MFJ spouse else-branch: TAXPAYER has Form 8606 activity, SPOUSE has Roth Code T ($10,000/$2,000) without Form 8606
    const mfjSpouseCodeT = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: {
        retirement1099R: [
          ...cleanBackdoor.income.retirement1099R,
          {
            f1099r_ref: f1099rRef('r_sp_roth_t'),
            payer_ref: payerRef('cust_sp'),
            owner: 'SPOUSE',
            box1GrossDistributionCents: cents(1_000_000),
            box2aTaxableAmountCents: cents(200_000),
            box7DistributionCodeTxt: 'T',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
        ],
      },
      form8606: cleanBackdoor.form8606,
    });
    const mfjSpouseCodeTCalc = calculateReturn(mfjSpouseCodeT);
    expect(mfjSpouseCodeTCalc.forms.f1040.line4aIraDistributions).toBe(17_500);
    expect(mfjSpouseCodeTCalc.forms.f1040.line4bTaxableIraDistributions).toBe(2_000);
  });

  it('enforces IRC § 408A(d)(1) $0 taxable parity for qualified Roth Box 7 Code Q (box2a > 0) across compute1099RTier1, fast path, and reconciled path (REVIEW-F2-1 / BUG-F2-5)', () => {
    const spouseCodeQSlip = {
      f1099r_ref: f1099rRef('r_sp_roth_q_box2a'),
      payer_ref: payerRef('cust_sp_roth'),
      owner: 'SPOUSE' as const,
      box1GrossDistributionCents: cents(1_000_000),
      box2aTaxableAmountCents: cents(200_000),
      box7DistributionCodeTxt: 'Q',
      iraSepSimpleInd: true,
      isRolloverInd: false,
    };
    const taxpayerBackdoorSlip = {
      f1099r_ref: f1099rRef('r_tp_conv'),
      payer_ref: payerRef('cust_tp_trad'),
      owner: 'TAXPAYER' as const,
      box1GrossDistributionCents: cents(750_000),
      box2aTaxableAmountCents: cents(750_000),
      taxableAmountNotDeterminedInd: true,
      box7DistributionCodeTxt: '2',
      iraSepSimpleInd: true,
      isRolloverInd: false,
    };
    const mfjHeader = {
      filingStatus: 'MFJ' as const,
      taxpayerAgeBand: '24_to_54' as const,
      spouseAgeBand: '55_to_64' as const,
    };

    const fastPathInput = makeInput({
      taxYear: 2026,
      header: mfjHeader,
      income: { retirement1099R: [spouseCodeQSlip] },
    });
    const reconciledInput = makeInput({
      taxYear: 2026,
      header: mfjHeader,
      income: { retirement1099R: [taxpayerBackdoorSlip, spouseCodeQSlip] },
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          yearEndTradSepSimpleIraValueCents: cents(0),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    const reconciledReversed = makeInput({
      ...reconciledInput,
      income: {
        retirement1099R: [...reconciledInput.income.retirement1099R].reverse(),
      },
    });
    // Exercise defensive trim().toUpperCase() normalization for non-schema callers
    const whitespaceCodeQInput = {
      ...fastPathInput,
      income: {
        ...fastPathInput.income,
        retirement1099R: [
          {
            ...fastPathInput.income.retirement1099R[0]!,
            box7DistributionCodeTxt: ' q ',
          },
        ],
      },
    };

    for (const roundingMode of ['irs_whole_dollar', 'per_document_rounding'] as const) {
      // Standalone compute1099RTier1
      const standalone = compute1099RTier1(fastPathInput, roundingMode);
      expect(standalone.line4aIraDistributionsDollars).toBe(10_000);
      expect(standalone.line4bTaxableIraDistributionsDollars).toBe(0);

      // Fast path (no Form 8606): output AND f1040.line4b audit trace rawValueCents must be $0
      const fastCalc = calculateReturn(fastPathInput, { roundingMode });
      expect(fastCalc.forms.f1040.line4aIraDistributions).toBe(10_000);
      expect(fastCalc.forms.f1040.line4bTaxableIraDistributions).toBe(0);
      expect(fastCalc.forms.form1099R?.line4bTaxableIraDistributionsDollars).toBe(0);
      const fastLine4bTraces = fastCalc.auditTrace.filter((t) => t.lineId === 'f1040.line4b');
      expect(fastLine4bTraces).toHaveLength(1);
      expect(fastLine4bTraces[0]?.rawValueCents).toBe(0);
      expect(fastLine4bTraces[0]?.outputDollars).toBe(0);

      // Lowercase/whitespace ' q ' normalization on direct calc helpers (bypassing Zod schema parse)
      const ws1099R = compute1099RTier1(whitespaceCodeQInput, roundingMode);
      const wsTraces: AuditTraceEntry[] = [];
      const wsReconciled = reconcileIraLine4WithForm8606(
        whitespaceCodeQInput,
        ws1099R,
        computeForm8606Tier3({ input: whitespaceCodeQInput }),
        roundingMode,
        (entry) => wsTraces.push(entry)
      );
      expect(ws1099R.line4aIraDistributionsDollars).toBe(10_000);
      expect(ws1099R.line4bTaxableIraDistributionsDollars).toBe(0);
      expect(wsReconciled.line4aIraDistributionsDollars).toBe(10_000);
      expect(wsReconciled.line4bTaxableIraDistributionsDollars).toBe(0);
      const wsLine4bTrace = wsTraces.find((t) => t.lineId === 'f1040.line4b');
      expect(wsLine4bTrace?.rawValueCents).toBe(0);
      expect(wsLine4bTrace?.outputDollars).toBe(0);

      // Reconciled path (TAXPAYER Backdoor Roth active): exact $0 taxable parity + order invariance
      const recCalc = calculateReturn(reconciledInput, { roundingMode });
      const recRevCalc = calculateReturn(reconciledReversed, { roundingMode });
      expect(recCalc.forms.f1040.line4aIraDistributions).toBe(17_500);
      expect(recCalc.forms.f1040.line4bTaxableIraDistributions).toBe(0);
      expect(recCalc.forms.form1099R?.line4bTaxableIraDistributionsDollars).toBe(7_500);
      expect(recCalc.auditTrace.filter((t) => t.lineId === 'f1040.line4b')).toHaveLength(1);
      expect(recRevCalc.forms.f1040.line4aIraDistributions).toBe(17_500);
      expect(recRevCalc.forms.f1040.line4bTaxableIraDistributions).toBe(0);
      expect(
        reconcileIraLine4WithForm8606(
          reconciledReversed,
          compute1099RTier1(reconciledReversed, roundingMode),
          computeForm8606Tier3({ input: reconciledReversed }),
          roundingMode
        )
      ).toEqual(
        reconcileIraLine4WithForm8606(
          reconciledInput,
          compute1099RTier1(reconciledInput, roundingMode),
          computeForm8606Tier3({ input: reconciledInput }),
          roundingMode
        )
      );
    }
  });

  it('aggregates non-reconciled IRA slips at the return level for fractional-cent rounding parity across irs_whole_dollar and per_document_rounding (REVIEW-F2-2 / BUG-F2-4)', () => {
    const mfjHeader = {
      filingStatus: 'MFJ' as const,
      taxpayerAgeBand: '24_to_54' as const,
      spouseAgeBand: '24_to_54' as const,
    };
    const taxpayerBackdoorSlip = {
      f1099r_ref: f1099rRef('r_tp_conv'),
      payer_ref: payerRef('cust_tp_trad'),
      owner: 'TAXPAYER' as const,
      box1GrossDistributionCents: cents(750_000),
      box2aTaxableAmountCents: cents(750_000),
      taxableAmountNotDeterminedInd: true,
      box7DistributionCodeTxt: '2',
      iraSepSimpleInd: true,
      isRolloverInd: false,
    };
    const taxpayerForm8606 = [
      {
        owner: 'TAXPAYER' as const,
        nondeductibleContributionsCents: cents(750_000),
        yearEndTradSepSimpleIraValueCents: cents(0),
        totalRothConversionsCents: cents(750_000),
      },
    ];

    // Repro A (REVIEW-F2-2): MFJ TAXPAYER $7,500/$0 Backdoor Roth + SPOUSE Rollover $100.40/$0 + Code T $100.40/$50.40 + Trad 7 $100.40/$50.40
    const reproA = makeInput({
      taxYear: 2026,
      header: mfjHeader,
      income: {
        retirement1099R: [
          taxpayerBackdoorSlip,
          {
            f1099r_ref: f1099rRef('r_sp_roll'),
            payer_ref: payerRef('cust_sp_1'),
            owner: 'SPOUSE',
            box1GrossDistributionCents: cents(10_040),
            box2aTaxableAmountCents: cents(0),
            box7DistributionCodeTxt: 'G',
            iraSepSimpleInd: true,
            isRolloverInd: true,
          },
          {
            f1099r_ref: f1099rRef('r_sp_code_t'),
            payer_ref: payerRef('cust_sp_2'),
            owner: 'SPOUSE',
            box1GrossDistributionCents: cents(10_040),
            box2aTaxableAmountCents: cents(5_040),
            box7DistributionCodeTxt: 'T',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
          {
            f1099r_ref: f1099rRef('r_sp_trad_7'),
            payer_ref: payerRef('cust_sp_3'),
            owner: 'SPOUSE',
            box1GrossDistributionCents: cents(10_040),
            box2aTaxableAmountCents: cents(5_040),
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
        ],
      },
      form8606: taxpayerForm8606,
    });

    // Repro B1 (BUG-F2-4): MFJ TAXPAYER $7,500/$0 Backdoor Roth + SPOUSE Code T $100.40/$100.40 + Trad 7 $100.40/$100.40
    const reproB1 = makeInput({
      taxYear: 2026,
      header: mfjHeader,
      income: {
        retirement1099R: [
          taxpayerBackdoorSlip,
          {
            f1099r_ref: f1099rRef('r_sp_code_t_full'),
            payer_ref: payerRef('cust_sp_1'),
            owner: 'SPOUSE',
            box1GrossDistributionCents: cents(10_040),
            box2aTaxableAmountCents: cents(10_040),
            box7DistributionCodeTxt: 'T',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
          {
            f1099r_ref: f1099rRef('r_sp_trad_full'),
            payer_ref: payerRef('cust_sp_2'),
            owner: 'SPOUSE',
            box1GrossDistributionCents: cents(10_040),
            box2aTaxableAmountCents: cents(10_040),
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
        ],
      },
      form8606: taxpayerForm8606,
    });

    // Repro B2 (BUG-F2-4 Rollover variant): MFJ TAXPAYER $7,500/$0 Backdoor Roth + SPOUSE Rollover $100.40/$0 + Trad 7 $100.40/$100.40
    const reproB2 = makeInput({
      taxYear: 2026,
      header: mfjHeader,
      income: {
        retirement1099R: [
          taxpayerBackdoorSlip,
          {
            f1099r_ref: f1099rRef('r_sp_roll_only'),
            payer_ref: payerRef('cust_sp_1'),
            owner: 'SPOUSE',
            box1GrossDistributionCents: cents(10_040),
            box2aTaxableAmountCents: cents(0),
            box7DistributionCodeTxt: 'G',
            iraSepSimpleInd: true,
            isRolloverInd: true,
          },
          {
            f1099r_ref: f1099rRef('r_sp_trad_full'),
            payer_ref: payerRef('cust_sp_2'),
            owner: 'SPOUSE',
            box1GrossDistributionCents: cents(10_040),
            box2aTaxableAmountCents: cents(10_040),
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
        ],
      },
      form8606: taxpayerForm8606,
    });

    // Repro C (REVIEW-F2-2 Cross-Owner): MFJ TAXPAYER ($7,500/$0 Backdoor Roth + Code T $100.40/$50.40) + SPOUSE (no 8606, Trad 7 $100.40/$50.40)
    const reproC = makeInput({
      taxYear: 2026,
      header: mfjHeader,
      income: {
        retirement1099R: [
          taxpayerBackdoorSlip,
          {
            f1099r_ref: f1099rRef('r_tp_code_t'),
            payer_ref: payerRef('cust_tp_roth'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(10_040),
            box2aTaxableAmountCents: cents(5_040),
            box7DistributionCodeTxt: 'T',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
          {
            f1099r_ref: f1099rRef('r_sp_trad_7'),
            payer_ref: payerRef('cust_sp_trad'),
            owner: 'SPOUSE',
            box1GrossDistributionCents: cents(10_040),
            box2aTaxableAmountCents: cents(5_040),
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
        ],
      },
      form8606: taxpayerForm8606,
    });

    const cases = [
      {
        name: 'Repro A (SPOUSE Rollover + Code T + Trad 7)',
        input: reproA,
        wholeDollar: { line4a: 7_801, line4b: 101 },
        perDoc: { line4a: 7_800, line4b: 100 },
      },
      {
        name: 'Repro B1 (SPOUSE Code T + Trad 7)',
        input: reproB1,
        wholeDollar: { line4a: 7_701, line4b: 201 },
        perDoc: { line4a: 7_700, line4b: 200 },
      },
      {
        name: 'Repro B2 (SPOUSE Rollover + Trad 7)',
        input: reproB2,
        wholeDollar: { line4a: 7_701, line4b: 100 },
        perDoc: { line4a: 7_700, line4b: 100 },
      },
      {
        name: 'Repro C (Cross-Owner TP Code T + SP Trad 7)',
        input: reproC,
        wholeDollar: { line4a: 7_701, line4b: 101 },
        perDoc: { line4a: 7_700, line4b: 100 },
      },
    ];

    for (const tc of cases) {
      const reversedInput = makeInput({
        ...tc.input,
        income: {
          retirement1099R: [...tc.input.income.retirement1099R].reverse(),
        },
      });

      for (const roundingMode of ['irs_whole_dollar', 'per_document_rounding'] as const) {
        const expected = roundingMode === 'irs_whole_dollar' ? tc.wholeDollar : tc.perDoc;

        const calc = calculateReturn(tc.input, { roundingMode });
        expect(calc.forms.f1040.line4aIraDistributions, `${tc.name} [${roundingMode}] line4a`).toBe(
          expected.line4a
        );
        expect(
          calc.forms.f1040.line4bTaxableIraDistributions,
          `${tc.name} [${roundingMode}] line4b`
        ).toBe(expected.line4b);
        expect(calc.auditTrace.filter((t) => t.lineId === 'f1040.line4a')).toHaveLength(1);
        expect(calc.auditTrace.filter((t) => t.lineId === 'f1040.line4b')).toHaveLength(1);

        // Reverse-array order invariance
        const revCalc = calculateReturn(reversedInput, { roundingMode });
        expect(revCalc.forms.f1040.line4aIraDistributions).toBe(expected.line4a);
        expect(revCalc.forms.f1040.line4bTaxableIraDistributions).toBe(expected.line4b);
        expect(
          reconcileIraLine4WithForm8606(
            reversedInput,
            compute1099RTier1(reversedInput, roundingMode),
            computeForm8606Tier3({ input: reversedInput }),
            roundingMode
          )
        ).toEqual(
          reconcileIraLine4WithForm8606(
            tc.input,
            compute1099RTier1(tc.input, roundingMode),
            computeForm8606Tier3({ input: tc.input }),
            roundingMode
          )
        );
      }
    }
  });

  it('contains zero floating-point literals in f8938.ts, f8606.ts, and f1099-r.ts', () => {
    for (const name of ['f8938.ts', 'f8606.ts', 'f1099-r.ts']) {
      const src = readFileSync(resolve(__dirname, '../src/forms', name), 'utf8');
      const stripped = src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '')
        .replace(/'[^']*'/g, "''")
        .replace(/`[^`]*`/g, '``');
      expect(stripped, `${name} must contain zero float literals`).not.toMatch(/\b\d+\.\d+\b/);
    }
  });
});
