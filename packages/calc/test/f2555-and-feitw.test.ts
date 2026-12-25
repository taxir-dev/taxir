import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  HOUSING_LOCALITY_CODES,
  SUPPORTED_TAX_YEARS,
  TaxIRReturnInputSchema,
  cents,
  getRuleset,
  roundRationalHalfUp,
  wholeDollars,
  type AuditTraceEntry,
  type AuthorityManifest,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
} from '@taxir/core';
import { computeRegularTax } from '../src/engine/tax-table.js';
import {
  computeFeitwTaxTier3,
  computeForm2555NiitMagiAddBackDollars,
  computeForm2555Tier3,
  computeForm2555TravelLogForeignDays,
  computeQualifyingForm2555ForeignEarnedIncomeDollars,
  inclusiveDaysBetweenIsoDates,
  isTotalizationSeExempt,
  parseIsoDateToEpochDayBigInt,
} from '../src/forms/f2555.js';
import { computeQdcgtw } from '../src/forms/qdcgtw.js';
import { computeScheduleDTaxWorksheet } from '../src/forms/sch-d-worksheet.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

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

function roundProrate(amount: number, num: number, den: number): number {
  return Number(roundRationalHalfUp(BigInt(amount) * BigInt(num), BigInt(den)));
}

describe('@taxir/calc Tier 3: Form 2555 (FEIE & Housing), FEITW, and Totalization helper', () => {
  it('contains zero floating-point literals in packages/calc/src/forms/f2555.ts', () => {
    const src = readFileSync(resolve(__dirname, '../src/forms/f2555.ts'), 'utf8');
    const stripped = src
      .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
      .replace(/\/\/[^\n]*/g, '');
    const floatMatches = stripped.match(/\b\d+\.\d+\b/g) ?? [];
    expect(floatMatches).toEqual([]);
  });

  it('returns unattached zero output when form2555 is absent or empty', () => {
    const no2555 = makeInput();
    const res = computeForm2555Tier3(no2555);
    expect(res.isAttached).toBe(false);
    expect(res.filings).toEqual([]);
    expect(res.schedule1Line8dExclusionDollars).toBe(0);
    expect(res.schedule1Line24jHousingDeductionDollars).toBe(0);
    expect(res.totalNetExcludedForMagiAndFeitwDollars).toBe(0);
    expect(res.barsRefundableActc).toBe(false);

    const empty2555 = makeInput({ form2555: [] });
    expect(computeForm2555Tier3(empty2555).isAttached).toBe(false);
  });

  it.each(SUPPORTED_TAX_YEARS)(
    'computes full-year BFR employer wages + housing exclusion across TY %d',
    (taxYear) => {
      const ruleset = getRuleset(taxYear);
      const manifest = loadManifest(taxYear);
      const expectedMax = taxYear === 2026 ? 132_900 : 130_000;
      const expectedBase = taxYear === 2026 ? 21_264 : 20_800;
      const londonCap = taxYear === 2026 ? 68_600 : 67_000;

      const input = makeInput({
        taxYear,
        form2555: [
          {
            owner: 'TAXPAYER',
            employerTypeCd: 'FOREIGN_ENTITY',
            taxHomeCountryCd: 'GB',
            taxHomeEstablishedDt: '2023-01-01',
            qualificationTest: 'BONA_FIDE_RESIDENCE',
            bonaFideResidenceStartDt: '2023-01-01',
            qualifyingDaysInTaxYear: 365,
            foreignEmployerWagesCents: cents(18_000_000), // $180,000
            employerProvidedHousingCents: cents(7_500_000), // $75,000
            qualifiedHousingExpensesCents: cents(7_500_000), // capped to London cap
            housingLocalityCd: 'GB_LONDON',
          },
        ],
      });

      const trace: AuditTraceEntry[] = [];
      const res = computeForm2555Tier3(input, ruleset, 'irs_whole_dollar', (e) => trace.push(e));
      const expectedHousingExcl = londonCap - expectedBase;
      const expectedTotalExcl = expectedMax + expectedHousingExcl;

      expect(res.isAttached).toBe(true);
      expect(res.barsRefundableActc).toBe(true);
      expect(res.filings).toHaveLength(1);
      expect(res.filings[0]).toMatchObject({
        owner: 'TAXPAYER',
        qualifies: true,
        disqualificationReason: 'NONE',
        housingLocalityCd: 'GB_LONDON',
        qualifyingDaysInTaxYear: 365,
        proratedMaxExclusionDollars: expectedMax,
        foreignEarnedIncomeExclusionDollars: expectedMax,
        proratedHousingBaseDollars: expectedBase,
        proratedHousingLimitDollars: londonCap,
        housingExclusionDollars: expectedHousingExcl,
        housingDeductionDollars: 0,
        disallowedAllocableDeductionsDollars: 0,
        netExcludedForeignIncomeDollars: expectedTotalExcl,
      });
      expect(res.schedule1Line8dExclusionDollars).toBe(-expectedTotalExcl);
      expect(res.schedule1Line24jHousingDeductionDollars).toBe(0);
      expect(res.totalNetExcludedForMagiAndFeitwDollars).toBe(expectedTotalExcl);

      expect(trace.map((t) => t.lineId)).toContain('f2555.sch1Line8d');
      expect(trace.map((t) => t.lineId)).toContain('f2555.totalNetExcluded');
      for (const entry of trace) {
        expect(entry.authorityRef.effectiveTaxYear).toBe(taxYear);
        expect(manifest.sources[entry.authorityRef.sourceId]).toBeDefined();
      }
    }
  );

  it.each(SUPPORTED_TAX_YEARS)(
    'supports all 8 housing locality caps, custom override, and partial-year proration in TY %d',
    (taxYear) => {
      const ruleset = getRuleset(taxYear);
      const expectedMaxFull = taxYear === 2026 ? 132_900 : 130_000;
      const expectedBaseFull = taxYear === 2026 ? 21_264 : 20_800;

      for (const loc of HOUSING_LOCALITY_CODES) {
        const annualLimit = ruleset.foreignEarnedIncome.housingLimitByLocalityDollars[loc].value;
        const input = makeInput({
          taxYear,
          form2555: [
            {
              owner: 'TAXPAYER',
              employerTypeCd: 'US_COMPANY',
              taxHomeCountryCd: 'CH',
              taxHomeEstablishedDt: `${taxYear}-01-01`,
              qualificationTest: 'BONA_FIDE_RESIDENCE',
              bonaFideResidenceStartDt: `${taxYear}-01-01`,
              qualifyingDaysInTaxYear: 183,
              foreignEmployerWagesCents: cents(20_000_000),
              employerProvidedHousingCents: cents(15_000_000),
              qualifiedHousingExpensesCents: cents(15_000_000),
              housingLocalityCd: loc,
            },
          ],
        });

        const res = computeForm2555Tier3(input, ruleset);
        const f = res.filings[0]!;
        const proratedLimit = roundProrate(annualLimit, 183, 365);
        const proratedBase = roundProrate(expectedBaseFull, 183, 365);
        const proratedMax = roundProrate(expectedMaxFull, 183, 365);

        expect(f.qualifies).toBe(true);
        expect(f.proratedMaxExclusionDollars).toBe(proratedMax);
        expect(f.proratedHousingBaseDollars).toBe(proratedBase);
        expect(f.proratedHousingLimitDollars).toBe(proratedLimit);
        expect(f.housingExclusionDollars).toBe(Math.max(0, proratedLimit - proratedBase));
      }

      // Custom annual housing limit override & housing opt-out
      const customInput = makeInput({
        taxYear,
        form2555: [
          {
            owner: 'TAXPAYER',
            employerTypeCd: 'FOREIGN_ENTITY',
            taxHomeCountryCd: 'DE',
            taxHomeEstablishedDt: '2022-01-01',
            qualificationTest: 'BONA_FIDE_RESIDENCE',
            bonaFideResidenceStartDt: '2022-01-01',
            qualifyingDaysInTaxYear: 365,
            foreignEmployerWagesCents: cents(15_000_000),
            employerProvidedHousingCents: cents(5_000_000),
            qualifiedHousingExpensesCents: cents(5_000_000),
            housingLocalityCd: 'DEFAULT',
            customAnnualHousingLimitDollars: wholeDollars(45_000),
          },
        ],
      });
      const customRes = computeForm2555Tier3(customInput, ruleset);
      expect(customRes.filings[0]!.proratedHousingLimitDollars).toBe(45_000);
      expect(customRes.filings[0]!.housingExclusionDollars).toBe(45_000 - expectedBaseFull);

      const noHousingInput = makeInput({
        taxYear,
        form2555: [
          {
            owner: 'TAXPAYER',
            employerTypeCd: 'FOREIGN_ENTITY',
            taxHomeCountryCd: 'GB',
            taxHomeEstablishedDt: '2022-01-01',
            qualificationTest: 'BONA_FIDE_RESIDENCE',
            bonaFideResidenceStartDt: '2022-01-01',
            qualifyingDaysInTaxYear: 365,
            foreignEmployerWagesCents: cents(15_000_000),
            employerProvidedHousingCents: cents(5_000_000),
            qualifiedHousingExpensesCents: cents(5_000_000),
            housingLocalityCd: 'GB_LONDON',
            claimsHousingExclusionOrDeductionInd: false,
          },
        ],
      });
      const noHousingRes = computeForm2555Tier3(noHousingInput, ruleset);
      expect(noHousingRes.filings[0]!.housingExclusionDollars).toBe(0);
      expect(noHousingRes.filings[0]!.housingDeductionDollars).toBe(0);
      expect(noHousingRes.filings[0]!.foreignEarnedIncomeExclusionDollars).toBe(expectedMaxFull);
    }
  );

  it('computes self-employed housing deduction (Schedule 1 Line 24j), mixed W-2/SE split, and Line 44 disallowed deductions', () => {
    // 1. Pure self-employed in Singapore (TY 2026: max $132,900, base $21,264, cap $86,700)
    const seOnly = makeInput({
      taxYear: 2026,
      form2555: [
        {
          owner: 'TAXPAYER',
          employerTypeCd: 'SELF_EMPLOYED',
          taxHomeCountryCd: 'SG',
          taxHomeEstablishedDt: '2024-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2024-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignSelfEmploymentIncomeCents: cents(20_000_000), // $200,000
          qualifiedHousingExpensesCents: cents(6_000_000), // $60,000
          housingLocalityCd: 'SG_SINGAPORE',
          allocableDeductionsCents: cents(1_000_000), // $10,000
        },
      ],
    });
    const seRes = computeForm2555Tier3(seOnly);
    const sf = seRes.filings[0]!;
    // housingAmount = 60,000 - 21,264 = 38,736; housingExclusion = 0 (no employer-provided)
    // feie = min(132,900, 200,000) = 132,900
    // Line 44 disallowed = 10,000 * 132,900 / 200,000 = 6,645
    // Line 45 net = 132,900 - 6,645 = 126,255
    // Line 50 housing deduction = min(38,736, 200,000 - 132,900 = 67,100) = 38,736
    expect(sf.housingExclusionDollars).toBe(0);
    expect(sf.foreignEarnedIncomeExclusionDollars).toBe(132_900);
    expect(sf.disallowedAllocableDeductionsDollars).toBe(6_645);
    expect(sf.housingDeductionDollars).toBe(38_736);
    expect(sf.netExcludedForeignIncomeDollars).toBe(126_255 + 38_736);
    expect(seRes.schedule1Line8dExclusionDollars).toBe(-126_255);
    expect(seRes.schedule1Line24jHousingDeductionDollars).toBe(38_736);
    expect(seRes.totalNetExcludedForMagiAndFeitwDollars).toBe(164_991);

    // 2. Self-employed where remaining FEI caps housing deduction
    const seCapped = makeInput({
      taxYear: 2026,
      form2555: [
        {
          owner: 'TAXPAYER',
          employerTypeCd: 'SELF_EMPLOYED',
          taxHomeCountryCd: 'FR',
          taxHomeEstablishedDt: '2024-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2024-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignSelfEmploymentIncomeCents: cents(14_000_000), // $140,000
          qualifiedHousingExpensesCents: cents(5_000_000), // $50,000 -> housingAmt = $28,736
          housingLocalityCd: 'FR_PARIS',
        },
      ],
    });
    const seCappedRes = computeForm2555Tier3(seCapped);
    // Remaining FEI after $132,900 exclusion = $7,100
    expect(seCappedRes.filings[0]!.housingDeductionDollars).toBe(7_100);

    // 3. Mixed W-2 ($100k) + SE ($100k) = $200k total (50% employer-provided)
    const mixed = makeInput({
      taxYear: 2026,
      form2555: [
        {
          owner: 'TAXPAYER',
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'JP',
          taxHomeEstablishedDt: '2024-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2024-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(8_000_000),
          employerProvidedHousingCents: cents(2_000_000), // employerProvided = $100,000
          foreignSelfEmploymentIncomeCents: cents(10_000_000), // SE = $100,000
          qualifiedHousingExpensesCents: cents(5_126_400), // $51,264 -> housingAmt = $30,000
          housingLocalityCd: 'JP_TOKYO',
        },
      ],
    });
    const mixedRes = computeForm2555Tier3(mixed);
    expect(mixedRes.filings[0]!.housingExclusionDollars).toBe(15_000); // 50% of $30,000
    expect(mixedRes.filings[0]!.housingDeductionDollars).toBe(15_000); // remaining 50%
    expect(mixedRes.filings[0]!.foreignEarnedIncomeExclusionDollars).toBe(132_900);
  });

  it('supports MFJ 2-spouse independent caps, strict order-invariance, and mixed disqualification', () => {
    const tpFiling = {
      owner: 'TAXPAYER' as const,
      employerTypeCd: 'FOREIGN_ENTITY' as const,
      taxHomeCountryCd: 'GB',
      taxHomeEstablishedDt: '2023-01-01',
      qualificationTest: 'BONA_FIDE_RESIDENCE' as const,
      bonaFideResidenceStartDt: '2023-01-01',
      qualifyingDaysInTaxYear: 365,
      foreignEmployerWagesCents: cents(15_000_000),
      housingLocalityCd: 'GB_LONDON' as const,
    };
    const spFiling = {
      owner: 'SPOUSE' as const,
      employerTypeCd: 'US_COMPANY' as const,
      taxHomeCountryCd: 'GB',
      taxHomeEstablishedDt: '2023-01-01',
      qualificationTest: 'BONA_FIDE_RESIDENCE' as const,
      bonaFideResidenceStartDt: '2023-01-01',
      qualifyingDaysInTaxYear: 365,
      foreignEmployerWagesCents: cents(14_000_000),
      housingLocalityCd: 'GB_LONDON' as const,
    };

    const a = computeForm2555Tier3(
      makeInput({
        taxYear: 2026,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        form2555: [tpFiling, spFiling],
      })
    );
    const b = computeForm2555Tier3(
      makeInput({
        taxYear: 2026,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        form2555: [spFiling, tpFiling],
      })
    );

    expect(a).toEqual(b);
    expect(a.filings[0]!.owner).toBe('TAXPAYER');
    expect(a.filings[1]!.owner).toBe('SPOUSE');
    expect(a.schedule1Line8dExclusionDollars).toBe(-(132_900 * 2));
    expect(a.totalNetExcludedForMagiAndFeitwDollars).toBe(132_900 * 2);

    // One spouse US_GOVT (disqualified), one spouse qualifying
    const mixedMfj = computeForm2555Tier3(
      makeInput({
        taxYear: 2026,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        form2555: [
          { ...tpFiling, employerTypeCd: 'US_GOVT' },
          spFiling,
        ],
      })
    );
    expect(mixedMfj.isAttached).toBe(true);
    expect(mixedMfj.barsRefundableActc).toBe(true);
    expect(mixedMfj.filings[0]!.qualifies).toBe(false);
    expect(mixedMfj.filings[0]!.disqualificationReason).toBe('US_GOVT_EMPLOYER');
    expect(mixedMfj.filings[1]!.qualifies).toBe(true);
    expect(mixedMfj.schedule1Line8dExclusionDollars).toBe(-132_900);
  });

  it('enforces US_GOVT, revocation within 5 years, 0 days, and PPT travelLog day counting', () => {
    expect(parseIsoDateToEpochDayBigInt('2024-02-29')).not.toBeNull();
    expect(parseIsoDateToEpochDayBigInt('2025-02-29')).toBeNull();
    expect(inclusiveDaysBetweenIsoDates('2024-01-01', '2024-12-31')).toBe(366);
    expect(inclusiveDaysBetweenIsoDates('2026-01-01', '2026-12-31')).toBe(365);
    expect(inclusiveDaysBetweenIsoDates('2026-05-10', '2026-05-01')).toBe(0);

    // US_GOVT
    const usGovt = computeForm2555Tier3(
      makeInput({
        form2555: [
          {
            owner: 'TAXPAYER',
            employerTypeCd: 'US_GOVT',
            taxHomeCountryCd: 'DE',
            taxHomeEstablishedDt: '2023-01-01',
            qualificationTest: 'BONA_FIDE_RESIDENCE',
            qualifyingDaysInTaxYear: 365,
            foreignEmployerWagesCents: cents(12_000_000),
          },
        ],
      })
    );
    expect(usGovt.isAttached).toBe(false);
    expect(usGovt.barsRefundableActc).toBe(false);
    expect(usGovt.filings[0]!.disqualificationReason).toBe('US_GOVT_EMPLOYER');

    // Revoked within 5 years
    const revoked = computeForm2555Tier3(
      makeInput({
        form2555: [
          {
            owner: 'TAXPAYER',
            employerTypeCd: 'FOREIGN_ENTITY',
            taxHomeCountryCd: 'DE',
            taxHomeEstablishedDt: '2023-01-01',
            qualificationTest: 'BONA_FIDE_RESIDENCE',
            qualifyingDaysInTaxYear: 365,
            foreignEmployerWagesCents: cents(12_000_000),
            revokedPriorFeieWithin5YearsInd: true,
          },
        ],
      })
    );
    expect(revoked.isAttached).toBe(false);
    expect(revoked.filings[0]!.disqualificationReason).toBe('REVOKED_WITHIN_5_YEARS');

    // 0 qualifying days
    const zeroDays = computeForm2555Tier3(
      makeInput({
        form2555: [
          {
            owner: 'TAXPAYER',
            employerTypeCd: 'FOREIGN_ENTITY',
            taxHomeCountryCd: 'DE',
            taxHomeEstablishedDt: '2026-01-01',
            qualificationTest: 'BONA_FIDE_RESIDENCE',
            qualifyingDaysInTaxYear: 0,
            foreignEmployerWagesCents: cents(12_000_000),
          },
        ],
      })
    );
    expect(zeroDays.isAttached).toBe(false);
    expect(zeroDays.filings[0]!.disqualificationReason).toBe('INSUFFICIENT_QUALIFYING_DAYS');

    // PPT travelLog with 329 foreign days (overlapping segments must not double count!)
    const pptFailOverlap = makeInput({
      form2555: [
        {
          owner: 'TAXPAYER',
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2025-01-01',
          qualificationTest: 'PHYSICAL_PRESENCE',
          pptPeriodStartDt: '2026-01-01',
          pptPeriodEndDt: '2026-12-31',
          qualifyingDaysInTaxYear: 335,
          travelLog: [
            { countryCd: 'GB', arrivalDt: '2026-01-01', departureDt: '2026-10-31', daysInUs: 0 }, // 304 days
            { countryCd: 'FR', arrivalDt: '2026-10-15', departureDt: '2026-11-25', daysInUs: 0 }, // union = Jan 1..Nov 25 = 329 days
          ],
          foreignEmployerWagesCents: cents(12_000_000),
        },
      ],
    });
    expect(computeForm2555TravelLogForeignDays(pptFailOverlap.form2555![0]!, 365)).toBe(329);
    const pptFailRes = computeForm2555Tier3(pptFailOverlap);
    expect(pptFailRes.isAttached).toBe(false);
    expect(pptFailRes.filings[0]!.disqualificationReason).toBe('INSUFFICIENT_QUALIFYING_DAYS');

    // PPT travelLog with 330 foreign days passes (US-only entry subtracts from 365-day period)
    const pptUsOnlyPass = makeInput({
      form2555: [
        {
          owner: 'TAXPAYER',
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2025-01-01',
          qualificationTest: 'PHYSICAL_PRESENCE',
          pptPeriodStartDt: '2026-01-01',
          pptPeriodEndDt: '2026-12-31',
          qualifyingDaysInTaxYear: 330,
          travelLog: [
            { countryCd: 'US', arrivalDt: '2026-07-01', departureDt: '2026-08-04', daysInUs: 35 },
          ],
          foreignEmployerWagesCents: cents(12_000_000),
        },
      ],
    });
    expect(computeForm2555TravelLogForeignDays(pptUsOnlyPass.form2555![0]!, 365)).toBe(330);
    expect(computeForm2555Tier3(pptUsOnlyPass).isAttached).toBe(true);

    // Straddling 12-month PPT period with 200 qualifyingDaysInTaxYear and empty travelLog qualifies
    const pptStraddle = makeInput({
      taxYear: 2026,
      form2555: [
        {
          owner: 'TAXPAYER',
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2025-07-01',
          qualificationTest: 'PHYSICAL_PRESENCE',
          pptPeriodStartDt: '2025-07-01',
          pptPeriodEndDt: '2026-06-30',
          qualifyingDaysInTaxYear: 181,
          foreignEmployerWagesCents: cents(12_000_000),
        },
      ],
    });
    const pptStraddleRes = computeForm2555Tier3(pptStraddle);
    expect(pptStraddleRes.isAttached).toBe(true);
    expect(pptStraddleRes.filings[0]!.proratedMaxExclusionDollars).toBe(
      roundProrate(132_900, 181, 365)
    );
  });

  it.each(SUPPORTED_TAX_YEARS)(
    'computes FEITW stacking across Tax Table, boundary straddle, TCW, QDCGTW, and Schedule D WS in TY %d',
    (taxYear) => {
      const ruleset = getRuleset(taxYear);
      const manifest = loadManifest(taxYear);

      // 1. Taxable income = 0 -> tax = 0
      const zeroTi = computeFeitwTaxTier3({
        taxableIncomeDollars: wholeDollars(0),
        netExcludedForeignIncomeDollars: wholeDollars(100_000),
        filingStatus: 'SINGLE',
        ruleset,
      });
      expect(zeroTi.line6FinalTaxDollars).toBe(0);

      // 2. Both line2c and line3 < $100,000 (Tax Table)
      const tableRes = computeFeitwTaxTier3({
        taxableIncomeDollars: wholeDollars(20_000),
        netExcludedForeignIncomeDollars: wholeDollars(50_000),
        filingStatus: 'SINGLE',
        ruleset,
      });
      expect(tableRes.line4Method).toBe('TAX_TABLE');
      expect(tableRes.line5Method).toBe('TAX_TABLE');
      expect(tableRes.line6FinalTaxDollars).toBe(
        computeRegularTax(wholeDollars(70_000), 'SINGLE', ruleset).taxDollars -
          computeRegularTax(wholeDollars(50_000), 'SINGLE', ruleset).taxDollars
      );

      // 3. Straddles $100k (line2c < 100k Tax Table, line3 >= 100k TCW)
      const straddleRes = computeFeitwTaxTier3({
        taxableIncomeDollars: wholeDollars(40_000),
        netExcludedForeignIncomeDollars: wholeDollars(80_000),
        filingStatus: 'SINGLE',
        ruleset,
      });
      expect(straddleRes.line4Method).toBe('TAX_COMPUTATION_WORKSHEET');
      expect(straddleRes.line5Method).toBe('TAX_TABLE');
      expect(straddleRes.line6FinalTaxDollars).toBe(
        computeRegularTax(wholeDollars(120_000), 'SINGLE', ruleset).taxDollars -
          computeRegularTax(wholeDollars(80_000), 'SINGLE', ruleset).taxDollars
      );

      // 4. Both >= $100k (TCW) with line2b related disallowed deductions
      const tcwTrace: AuditTraceEntry[] = [];
      const tcwRes = computeFeitwTaxTier3({
        taxableIncomeDollars: wholeDollars(50_000),
        netExcludedForeignIncomeDollars: wholeDollars(130_000),
        relatedDisallowedDeductionsDollars: wholeDollars(5_000),
        filingStatus: 'SINGLE',
        ruleset,
        record: (e) => tcwTrace.push(e),
      });
      expect(tcwRes.line2cNetExcludedAddBackDollars).toBe(125_000);
      expect(tcwRes.line3CombinedIncomeDollars).toBe(175_000);
      expect(tcwRes.line4Method).toBe('TAX_COMPUTATION_WORKSHEET');
      expect(tcwRes.line5Method).toBe('TAX_COMPUTATION_WORKSHEET');
      expect(tcwRes.line6FinalTaxDollars).toBe(
        computeRegularTax(wholeDollars(175_000), 'SINGLE', ruleset).taxDollars -
          computeRegularTax(wholeDollars(125_000), 'SINGLE', ruleset).taxDollars
      );
      expect(tcwTrace.map((t) => t.lineId)).toContain('feitw.line6');
      for (const entry of tcwTrace) {
        expect(entry.authorityRef.effectiveTaxYear).toBe(taxYear);
        expect(manifest.sources[entry.authorityRef.sourceId]).toBeDefined();
      }

      // 5. QDCGTW (no excess)
      const qdNoExcess = computeFeitwTaxTier3({
        taxableIncomeDollars: wholeDollars(50_000),
        netExcludedForeignIncomeDollars: wholeDollars(120_000),
        qualifiedDividendsDollars: wholeDollars(20_000),
        capitalGainDistributionsDollars: wholeDollars(10_000),
        filingStatus: 'SINGLE',
        ruleset,
      });
      expect(qdNoExcess.line4Method).toBe('QDCGTW');
      expect(qdNoExcess.capitalGainExcessApplied).toBe(false);
      expect(qdNoExcess.line4CombinedTaxDollars).toBe(
        computeQdcgtw({
          taxableIncomeDollars: wholeDollars(170_000),
          qualifiedDividendsDollars: wholeDollars(20_000),
          capitalGainDistributionsDollars: wholeDollars(10_000),
          filingStatus: 'SINGLE',
          ruleset,
        }).line25FinalTaxDollars
      );

      // 6. QDCGTW with IRC § 911(f)(2) capital-gain excess (spilling into qualified dividends)
      // taxableIncome = $10,000, QDIV = $8,000, capGain = $12,000 -> total pref = $20,000 -> excess = $10,000
      // adjusted capGain = 12,000 - 10,000 = 2,000; adjusted QDIV = 8,000
      const qdExcess = computeFeitwTaxTier3({
        taxableIncomeDollars: wholeDollars(10_000),
        netExcludedForeignIncomeDollars: wholeDollars(120_000),
        qualifiedDividendsDollars: wholeDollars(8_000),
        capitalGainDistributionsDollars: wholeDollars(12_000),
        filingStatus: 'SINGLE',
        ruleset,
      });
      expect(qdExcess.line4Method).toBe('QDCGTW');
      expect(qdExcess.capitalGainExcessApplied).toBe(true);
      expect(qdExcess.capitalGainExcessDollars).toBe(10_000);
      expect(qdExcess.line4CombinedTaxDollars).toBe(
        computeQdcgtw({
          taxableIncomeDollars: wholeDollars(130_000),
          qualifiedDividendsDollars: wholeDollars(8_000),
          capitalGainDistributionsDollars: wholeDollars(2_000),
          filingStatus: 'SINGLE',
          ruleset,
        }).line25FinalTaxDollars
      );

      // Excess spilling past capGain into QDIV: TI = $10,000, QDIV = $15,000, capGain = $5,000 -> excess = $10,000
      // adjusted capGain = 0; adjusted QDIV = 15,000 - 5,000 = 10,000
      const qdSpill = computeFeitwTaxTier3({
        taxableIncomeDollars: wholeDollars(10_000),
        netExcludedForeignIncomeDollars: wholeDollars(120_000),
        qualifiedDividendsDollars: wholeDollars(15_000),
        capitalGainDistributionsDollars: wholeDollars(5_000),
        filingStatus: 'SINGLE',
        ruleset,
      });
      expect(qdSpill.capitalGainExcessApplied).toBe(true);
      expect(qdSpill.capitalGainExcessDollars).toBe(10_000);
      expect(qdSpill.line4CombinedTaxDollars).toBe(
        computeQdcgtw({
          taxableIncomeDollars: wholeDollars(130_000),
          qualifiedDividendsDollars: wholeDollars(10_000),
          capitalGainDistributionsDollars: wholeDollars(0),
          filingStatus: 'SINGLE',
          ruleset,
        }).line25FinalTaxDollars
      );

      // 7. Schedule D Tax Worksheet (25% § 1250 + 28% collectibles, no excess)
      const schDNoExcess = computeFeitwTaxTier3({
        taxableIncomeDollars: wholeDollars(60_000),
        netExcludedForeignIncomeDollars: wholeDollars(120_000),
        qualifiedDividendsDollars: wholeDollars(10_000),
        scheduleDLine15Dollars: wholeDollars(30_000),
        scheduleDLine16Dollars: wholeDollars(30_000),
        scheduleDLine18Dollars: wholeDollars(5_000),
        scheduleDLine19Dollars: wholeDollars(10_000),
        requiresScheduleDTaxWorksheet: true,
        filingStatus: 'SINGLE',
        ruleset,
      });
      expect(schDNoExcess.line4Method).toBe('SCHEDULE_D_TAX_WORKSHEET');
      expect(schDNoExcess.capitalGainExcessApplied).toBe(false);
      expect(schDNoExcess.line4CombinedTaxDollars).toBe(
        computeScheduleDTaxWorksheet({
          taxableIncomeDollars: wholeDollars(180_000),
          qualifiedDividendsDollars: wholeDollars(10_000),
          scheduleDLine15Dollars: wholeDollars(30_000),
          scheduleDLine16Dollars: wholeDollars(30_000),
          scheduleDLine18Dollars: wholeDollars(5_000),
          scheduleDLine19Dollars: wholeDollars(10_000),
          filingStatus: 'SINGLE',
          ruleset,
        }).line47FinalTaxDollars
      );

      // 8. Schedule D Tax Worksheet with IRC § 911(f)(2) capital-gain excess (4-step 28%/25% reduction)
      // TI = $20,000, QDIV = $10,000, SchD 15/16 = $30,000, SchD 18 = $5,000, SchD 19 = $10,000
      // -> Line 10 = $40,000 -> excess = $20,000
      // -> Step 1: adj Line 9 = $10,000; Step 2: QDIV = $10,000;
      //    Step 3: adj SchD 18 = max(0, $5k - $20k) = $0 (used $5k);
      //    Step 4: remaining excess $15k reduces SchD 19 max(0, $10k - $15k) = $0.
      const schDExcess = computeFeitwTaxTier3({
        taxableIncomeDollars: wholeDollars(20_000),
        netExcludedForeignIncomeDollars: wholeDollars(120_000),
        qualifiedDividendsDollars: wholeDollars(10_000),
        scheduleDLine15Dollars: wholeDollars(30_000),
        scheduleDLine16Dollars: wholeDollars(30_000),
        scheduleDLine18Dollars: wholeDollars(5_000),
        scheduleDLine19Dollars: wholeDollars(10_000),
        requiresScheduleDTaxWorksheet: true,
        filingStatus: 'SINGLE',
        ruleset,
      });
      expect(schDExcess.line4Method).toBe('SCHEDULE_D_TAX_WORKSHEET');
      expect(schDExcess.capitalGainExcessApplied).toBe(true);
      expect(schDExcess.capitalGainExcessDollars).toBe(20_000);
      expect(schDExcess.line4CombinedTaxDollars).toBe(
        computeScheduleDTaxWorksheet({
          taxableIncomeDollars: wholeDollars(140_000),
          qualifiedDividendsDollars: wholeDollars(10_000),
          scheduleDLine15Dollars: wholeDollars(10_000),
          scheduleDLine16Dollars: wholeDollars(10_000),
          scheduleDLine18Dollars: wholeDollars(0),
          scheduleDLine19Dollars: wholeDollars(0),
          filingStatus: 'SINGLE',
          ruleset,
        }).line47FinalTaxDollars
      );
      // 9. Partial 28% + 25% conservation under IRC § 911(f)(2) capital-gain excess:
      // TI = $25k, QDIV = $10k, LTCG = $30k ($12k 28% collectibles + $10k 25% § 1250 + $8k regular LTCG)
      // -> Line 10 = $40k -> excess = $15k
      // -> Step 1: adj LTCG = $15k; Step 2: adj QDIV = $10k;
      //    Step 3: adj 28% = max(0, $12k - $15k) = $0 (used $12k);
      //    Step 4: remaining $3k reduces § 1250 -> adj 25% = min($15k, $10k - $3k) = $7k
      // -> 0/15/20% pool stays conserved at $10k QDIV + $8k regular LTCG = $18k!
      const schDPartialExcess = computeFeitwTaxTier3({
        taxableIncomeDollars: wholeDollars(25_000),
        netExcludedForeignIncomeDollars: wholeDollars(120_000),
        qualifiedDividendsDollars: wholeDollars(10_000),
        scheduleDLine15Dollars: wholeDollars(30_000),
        scheduleDLine16Dollars: wholeDollars(30_000),
        scheduleDLine18Dollars: wholeDollars(12_000),
        scheduleDLine19Dollars: wholeDollars(10_000),
        requiresScheduleDTaxWorksheet: true,
        filingStatus: 'SINGLE',
        ruleset,
      });
      expect(schDPartialExcess.capitalGainExcessApplied).toBe(true);
      expect(schDPartialExcess.capitalGainExcessDollars).toBe(15_000);
      expect(schDPartialExcess.line4CombinedTaxDollars).toBe(
        computeScheduleDTaxWorksheet({
          taxableIncomeDollars: wholeDollars(145_000),
          qualifiedDividendsDollars: wholeDollars(10_000),
          scheduleDLine15Dollars: wholeDollars(15_000),
          scheduleDLine16Dollars: wholeDollars(15_000),
          scheduleDLine18Dollars: wholeDollars(0),
          scheduleDLine19Dollars: wholeDollars(7_000),
          filingStatus: 'SINGLE',
          ruleset,
        }).line47FinalTaxDollars
      );
    }
  );

  it('computes IRC § 1411(d)(1)–(2) Form 8960 Line 13 Form 2555 add-back strictly from Line 42 minus allocable Line 44 per filing', () => {
    const r25 = getRuleset(2025);

    // 1. Pure FEIE (no housing, no Line 44) -> exact Line 42
    const pureFeie = computeForm2555Tier3(
      makeInput({
        taxYear: 2025,
        form2555: [
          {
            owner: 'TAXPAYER',
            employerTypeCd: 'FOREIGN_ENTITY',
            taxHomeCountryCd: 'GB',
            taxHomeEstablishedDt: '2022-01-01',
            qualificationTest: 'BONA_FIDE_RESIDENCE',
            bonaFideResidenceStartDt: '2022-01-01',
            qualifyingDaysInTaxYear: 365,
            foreignEmployerWagesCents: cents(15_000_000),
            claimsHousingExclusionOrDeductionInd: false,
          },
        ],
      }),
      r25
    );
    expect(computeForm2555NiitMagiAddBackDollars(pureFeie)).toBe(130_000);

    // 2. Employer housing exclusion (London) + FEIE, Line 44 = $0 -> strictly Line 42 (excludes Line 36!)
    const withHousingExcl = computeForm2555Tier3(
      makeInput({
        taxYear: 2025,
        form2555: [
          {
            owner: 'TAXPAYER',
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
            qualifiedHousingExpensesCents: cents(6_000_000), // $60k - $20.8k base = $39.2k Line 36
          },
        ],
      }),
      r25
    );
    expect(withHousingExcl.filings[0]?.housingExclusionDollars).toBe(39_200);
    expect(withHousingExcl.totalNetExcludedForMagiAndFeitwDollars).toBe(169_200);
    expect(computeForm2555NiitMagiAddBackDollars(withHousingExcl)).toBe(130_000);

    // 3. Self-employed FEIE + Line 50 housing deduction + Line 44 disallowed deductions (Line 36 = $0) -> Line 42 - Line 44
    const seWithLine50And44 = computeForm2555Tier3(
      makeInput({
        taxYear: 2025,
        form2555: [
          {
            owner: 'TAXPAYER',
            employerTypeCd: 'SELF_EMPLOYED',
            taxHomeCountryCd: 'GB',
            taxHomeEstablishedDt: '2022-01-01',
            qualificationTest: 'BONA_FIDE_RESIDENCE',
            bonaFideResidenceStartDt: '2022-01-01',
            qualifyingDaysInTaxYear: 365,
            foreignSelfEmploymentIncomeCents: cents(16_000_000),
            allocableDeductionsCents: cents(800_000), // $8,000
            claimsHousingExclusionOrDeductionInd: true,
            housingLocalityCd: 'GB_LONDON',
            qualifiedHousingExpensesCents: cents(4_080_000), // $40.8k - $20.8k = $20k Line 50
          },
        ],
      }),
      r25
    );
    // Line 42 = $130,000, Line 36 = $0, Line 44 = roundHalfUp($8k * $130k / $160k) = $6,500, Line 50 = $20,000
    expect(seWithLine50And44.filings[0]?.housingExclusionDollars).toBe(0);
    expect(seWithLine50And44.filings[0]?.housingDeductionDollars).toBe(20_000);
    expect(seWithLine50And44.filings[0]?.disallowedAllocableDeductionsDollars).toBe(6_500);
    expect(computeForm2555NiitMagiAddBackDollars(seWithLine50And44)).toBe(123_500); // $130,000 - $6,500 (excludes Line 50!)

    // 4. MFJ dual Form 2555 (Taxpayer: Lines 42+36+44+50; Spouse: Line 42 only) -> independent per-filing proration!
    // Taxpayer: $100k wages + $30k emp housing + $40k SE = $170k FEI; $65k housing ($44.2k housing amt); $10k allocable ded
    // -> Line 36 = $33,800, Line 42 = $130,000, Line 43 = $163,800, Line 44 = $9,635, Line 50 = $6,200
    // -> allocable Line 44 = roundHalfUp($9,635 * $130,000 / $163,800) = $7,647 -> Taxpayer add-back = $122,353
    // Spouse: $100k wages -> Line 42 = $100,000, Line 36 = $0, Line 44 = $0 -> Spouse add-back = $100,000
    // Total = $222,353 (NOT pooled $221,600 and NOT totalNetExcluded $260,365!)
    const mfjDual = computeForm2555Tier3(
      makeInput({
        taxYear: 2025,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        form2555: [
          {
            owner: 'TAXPAYER',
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
      }),
      r25
    );
    expect(mfjDual.totalNetExcludedForMagiAndFeitwDollars).toBe(260_365);
    expect(computeForm2555NiitMagiAddBackDollars(mfjDual)).toBe(222_353);

    // 5. Disqualified filing & housing-only (Line 42 === 0) -> $0 (no division by zero)
    const disqualified = computeForm2555Tier3(
      makeInput({
        taxYear: 2025,
        form2555: [
          {
            owner: 'TAXPAYER',
            employerTypeCd: 'US_GOVT',
            taxHomeCountryCd: 'GB',
            taxHomeEstablishedDt: '2022-01-01',
            qualificationTest: 'BONA_FIDE_RESIDENCE',
            bonaFideResidenceStartDt: '2022-01-01',
            qualifyingDaysInTaxYear: 365,
            foreignEmployerWagesCents: cents(15_000_000),
            claimsHousingExclusionOrDeductionInd: false,
          },
        ],
      }),
      r25
    );
    expect(computeForm2555NiitMagiAddBackDollars(disqualified)).toBe(0);

    const housingOnlySynthetic = Object.freeze({
      isAttached: true,
      filings: Object.freeze([
        Object.freeze({
          owner: 'TAXPAYER' as const,
          qualifies: true,
          disqualificationReason: 'NONE' as const,
          housingLocalityCd: 'GB_LONDON' as const,
          qualifyingDaysInTaxYear: 365,
          proratedMaxExclusionDollars: wholeDollars(130_000),
          foreignEarnedIncomeExclusionDollars: wholeDollars(0),
          proratedHousingBaseDollars: wholeDollars(20_800),
          proratedHousingLimitDollars: wholeDollars(67_000),
          housingExclusionDollars: wholeDollars(25_000),
          housingDeductionDollars: wholeDollars(0),
          disallowedAllocableDeductionsDollars: wholeDollars(2_000),
          netExcludedForeignIncomeDollars: wholeDollars(23_000),
        }),
      ]),
      schedule1Line8dExclusionDollars: wholeDollars(-23_000),
      schedule1Line24jHousingDeductionDollars: wholeDollars(0),
      totalNetExcludedForMagiAndFeitwDollars: wholeDollars(23_000),
      barsRefundableActc: true,
    });
    expect(computeForm2555NiitMagiAddBackDollars(housingOnlySynthetic)).toBe(0);
  });

  it('matches qualifying Form 2555 filings by owner even when caller-supplied resolvedForm2555.filings is unsorted (R3-FIX-2)', () => {
    const r25 = getRuleset(2025);
    const mfjInput = makeInput({
      taxYear: 2025,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        residesAbroadInd: true,
      },
      form2555: [
        {
          owner: 'TAXPAYER',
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
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'PHYSICAL_PRESENCE',
          qualifyingDaysInTaxYear: 200,
          foreignEmployerWagesCents: cents(5_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    });

    const computed = computeForm2555Tier3(mfjInput, r25);
    expect(computed.filings).toHaveLength(2);
    expect(computed.filings[0]?.owner).toBe('TAXPAYER');
    expect(computed.filings[0]?.qualifies).toBe(true);
    expect(computed.filings[1]?.owner).toBe('SPOUSE');
    expect(computed.filings[1]?.qualifies).toBe(false);

    // Canonical [TAXPAYER, SPOUSE] order
    expect(computeQualifyingForm2555ForeignEarnedIncomeDollars(mfjInput, computed, r25)).toBe(
      200_000
    );

    // Unsorted caller-supplied [SPOUSE, TAXPAYER] filings must still resolve strictly by owner
    const unsortedResolved = Object.freeze({
      ...computed,
      filings: Object.freeze([computed.filings[1]!, computed.filings[0]!]),
    });
    expect(
      computeQualifyingForm2555ForeignEarnedIncomeDollars(mfjInput, unsortedResolved, r25)
    ).toBe(200_000);

    // Reverse raw input order [SPOUSE, TAXPAYER] with unsorted resolved filings
    const reversedRawInput = makeInput({
      taxYear: 2025,
      header: mfjInput.header,
      form2555: [mfjInput.form2555![1]!, mfjInput.form2555![0]!],
    });
    expect(
      computeQualifyingForm2555ForeignEarnedIncomeDollars(reversedRawInput, unsortedResolved, r25)
    ).toBe(200_000);
  });

  it('evaluates isTotalizationSeExempt cleanly', () => {
    expect(isTotalizationSeExempt(makeInput())).toBe(false);
    expect(
      isTotalizationSeExempt(makeInput({ selfEmployment: { exemptTotalizationInd: false } }))
    ).toBe(false);
    expect(
      isTotalizationSeExempt(
        makeInput({ selfEmployment: { exemptTotalizationInd: true, totalizationCountryCd: 'GB' } })
      )
    ).toBe(true);
  });
});
