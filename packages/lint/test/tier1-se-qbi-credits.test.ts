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
});
