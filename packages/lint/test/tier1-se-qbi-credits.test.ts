import { describe, expect, it } from 'vitest';
import {
  bizRef,
  cents,
  depRef,
  employerRef,
  f1099rRef,
  getRuleset,
  payerRef,
  TaxIRReturnInputSchema,
  w2Ref,
} from '@taxir/core';
import { evaluateTier1SeQbiCreditsLint } from '../src/rules/tier1-se-qbi-credits.js';

describe('Wave 2A Tier 1 lint rules', () => {
  it('detects all 9 Wave 2A ERROR and WARNING codes deterministically', () => {
    const ruleset = getRuleset(2026);
    const input = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: {
        filingStatus: 'HOH',
        taxpayerAgeBand: '24_to_54',
        qualifyingChildrenCount: 1,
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
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(9_000_000),
            box12: [{ code: 'W', amountCents: cents(300_000) }],
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541511',
            required1099FiledInd: false,
            contractLaborExpensesCents: cents(250_000),
            grossReceiptsCents: cents(5_000_000),
          },
        ],
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_early'),
            payer_ref: payerRef('p_1'),
            box1GrossDistributionCents: cents(1_000_000),
            box2aTaxableAmountCents: cents(0),
            taxableAmountNotDeterminedInd: true,
            box4FedTaxWithheldCents: cents(100_000),
            box7DistributionCodeTxt: '1',
            iraSepSimpleInd: true,
            isRolloverInd: false,
          },
        ],
      },
      selfEmployment: {
        electsAggregationScheduleBInd: true,
        hasAgCoopScheduleDInd: true,
      },
      adjustments: {
        hsa: [
          {
            owner: 'TAXPAYER',
            coverageType: 'SELF',
            monthsEligible: 12,
            directContributionsCents: cents(300_000), // equals Box 12 W -> double-count + excess ($6,000 > $4,400)
          },
        ],
      },
    });

    const findings = evaluateTier1SeQbiCreditsLint(input, ruleset);
    const codes = findings.map((f) => f.code);

    expect(codes).toContain('ERR_HSA_BOX12W_DOUBLE_COUNT');
    expect(codes).toContain('ERR_HSA_EXCESS_CONTRIBUTION');
    expect(codes).toContain('ERR_QBI_AGGREGATION_UNSUPPORTED');
    expect(codes).toContain('ERR_QBI_AG_COOP_UNSUPPORTED');
    expect(codes).toContain('ERR_1099R_PENALTY_FORM5329_REQUIRED');
    expect(codes).toContain('ERR_1099R_TAXABLE_NOT_DETERMINED');
    expect(codes).toContain('WARN_FORM_8867_DUE_DILIGENCE_REQUIRED');
    expect(codes).toContain('WARN_SCH_C_1099_FILING_COMPLIANCE');
    expect(codes).toContain('WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED');
  });

  it('does NOT trigger 1099-R penalty/not-determined errors on qualified rollovers or override matching Box 12 W', () => {
    const ruleset = getRuleset(2026);
    const cleanInput = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(7_000_000),
            box12: [{ code: 'W', amountCents: cents(200_000) }],
          },
        ],
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_roll'),
            payer_ref: payerRef('p_1'),
            box1GrossDistributionCents: cents(2_000_000),
            box2aTaxableAmountCents: cents(0),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: '1',
            isRolloverInd: true,
          },
        ],
      },
      adjustments: {
        hsa: [
          {
            owner: 'TAXPAYER',
            coverageType: 'SELF',
            monthsEligible: 12,
            employerContributionsOverrideCents: cents(200_000),
            directContributionsCents: cents(240_000),
          },
        ],
      },
    });

    const findings = evaluateTier1SeQbiCreditsLint(cleanInput, ruleset);
    expect(findings).toHaveLength(0);
  });

  it('suppresses ERR_1099R_TAXABLE_NOT_DETERMINED only for non-exempt IRA slips fully covered by same-owner Form 8606', () => {
    const ruleset = getRuleset(2026);

    // 1. Backdoor Roth IRA slip covered by same-owner Form 8606 -> suppressed
    const coveredBackdoor = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_ira'),
            payer_ref: payerRef('p_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: cents(750_000),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    expect(
      evaluateTier1SeQbiCreditsLint(coveredBackdoor, ruleset).map((f) => f.code)
    ).not.toContain('ERR_1099R_TAXABLE_NOT_DETERMINED');

    // 2. Non-IRA pension slip with taxableAmountNotDeterminedInd alongside Form 8606 -> STILL fires ERROR
    const pensionAlongside8606 = TaxIRReturnInputSchema.parse({
      ...coveredBackdoor,
      income: {
        retirement1099R: [
          ...coveredBackdoor.income.retirement1099R,
          {
            f1099r_ref: f1099rRef('r_pension'),
            payer_ref: payerRef('p_2'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(1_000_000),
            box2aTaxableAmountCents: cents(0),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: false,
          },
        ],
      },
    });
    const pensionFindings = evaluateTier1SeQbiCreditsLint(pensionAlongside8606, ruleset);
    expect(pensionFindings.map((f) => f.code)).toEqual(['ERR_1099R_TAXABLE_NOT_DETERMINED']);
    expect(pensionFindings[0]?.pointers).toEqual([
      '/income/retirement1099R/1/taxableAmountNotDeterminedInd',
    ]);

    // 3. Spouse-only Form 8606 does NOT cover Taxpayer's not-determined IRA slip
    const wrongOwner = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: coveredBackdoor.income,
      form8606: [
        {
          owner: 'SPOUSE',
          nondeductibleContributionsCents: cents(750_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    expect(evaluateTier1SeQbiCreditsLint(wrongOwner, ruleset).map((f) => f.code)).toContain(
      'ERR_1099R_TAXABLE_NOT_DETERMINED'
    );

    // 4. Partially uncovered IRA gross ($10,000 1099-R vs $7,500 Form 8606) -> STILL fires ERROR
    const partialCoverage = TaxIRReturnInputSchema.parse({
      ...coveredBackdoor,
      income: {
        retirement1099R: [
          {
            ...coveredBackdoor.income.retirement1099R[0]!,
            box1GrossDistributionCents: cents(1_000_000),
          },
        ],
      },
    });
    expect(evaluateTier1SeQbiCreditsLint(partialCoverage, ruleset).map((f) => f.code)).toContain(
      'ERR_1099R_TAXABLE_NOT_DETERMINED'
    );

    // 5. BUG-F2-1: Roth IRA Code T with box2a > 0 and taxableAmountNotDeterminedInd = true STILL fires ERROR (Part III out of scope)
    const codeTNotDet = TaxIRReturnInputSchema.parse({
      ...coveredBackdoor,
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_roth_t'),
            payer_ref: payerRef('p_roth'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(500_000),
            box2aTaxableAmountCents: cents(100_000),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: 'T',
            iraSepSimpleInd: true,
          },
        ],
      },
    });
    expect(evaluateTier1SeQbiCreditsLint(codeTNotDet, ruleset).map((f) => f.code)).toEqual([
      'ERR_1099R_TAXABLE_NOT_DETERMINED',
    ]);

    // 6. BUG-F2-2 Repro A: Form 8606 Line 7 ($100.50 -> $101) + Line 8 ($100.50 -> $101) = $202 covers $202 1099-R -> suppressed
    const halfCentCovered = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_202'),
            payer_ref: payerRef('p_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(20_200),
            box2aTaxableAmountCents: cents(20_200),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(20_200),
          totalNonConversionDistributionsCents: cents(10_050),
          totalRothConversionsCents: cents(10_050),
        },
      ],
    });
    expect(
      evaluateTier1SeQbiCreditsLint(halfCentCovered, ruleset).map((f) => f.code)
    ).not.toContain('ERR_1099R_TAXABLE_NOT_DETERMINED');

    // 7. BUG-F2-2 Repro B: Form 8606 Line 7 ($100.40 -> $100) + Line 8 ($100.40 -> $100) = $200 < $201 1099-R -> NOT suppressed
    const halfCentUncovered = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_201'),
            payer_ref: payerRef('p_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(20_100),
            box2aTaxableAmountCents: cents(0),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(20_000),
          totalNonConversionDistributionsCents: cents(10_040),
          totalRothConversionsCents: cents(10_040),
        },
      ],
    });
    expect(evaluateTier1SeQbiCreditsLint(halfCentUncovered, ruleset).map((f) => f.code)).toEqual([
      'ERR_1099R_TAXABLE_NOT_DETERMINED',
    ]);

    // 8. BUG-F2-3: Mixed determined ($7,500) + uncovered not-determined ($5,000) Trad IRA slips with $7,500 Form 8606 -> MUST fire ERROR
    const mixedDetPlusUncoveredNotDet = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_det_conv'),
            payer_ref: payerRef('p_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(750_000),
            box2aTaxableAmountCents: cents(750_000),
            taxableAmountNotDeterminedInd: false,
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
          },
          {
            f1099r_ref: f1099rRef('r_uncov_not_det'),
            payer_ref: payerRef('p_2'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(500_000),
            box2aTaxableAmountCents: cents(0),
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: '7',
            iraSepSimpleInd: true,
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          nondeductibleContributionsCents: cents(750_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    });
    const mixedFindings = evaluateTier1SeQbiCreditsLint(mixedDetPlusUncoveredNotDet, ruleset);
    expect(mixedFindings.map((f) => f.code)).toEqual(['ERR_1099R_TAXABLE_NOT_DETERMINED']);
    expect(mixedFindings[0]?.pointers).toEqual([
      '/income/retirement1099R/1/taxableAmountNotDeterminedInd',
    ]);
  });
});
