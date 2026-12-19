import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assetRef,
  cents,
  getRuleset,
  TaxIRReturnInputSchema,
  type ComputedForm2555Tier3,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import {
  computeForm8938Tier3,
  FORM8938_FBAR_THRESHOLD_CENTS,
} from '../src/forms/f8938.js';
import {
  computeForm8606Tier3,
  FORM8606_RATIO_SCALE,
} from '../src/forms/f8606.js';
import type { AuditTraceEntry } from '@taxir/core';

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

  it('contains zero floating-point literals in f8938.ts and f8606.ts', () => {
    for (const name of ['f8938.ts', 'f8606.ts']) {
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
