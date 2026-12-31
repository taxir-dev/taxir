import { describe, expect, it } from 'vitest';
import {
  cents,
  employerRef,
  f1099rRef,
  getRuleset,
  payerRef,
  TaxIRReturnInputSchema,
  w2Ref,
} from '@taxir/core';
import { calculateReturn } from '../src/forms/f1040.js';
import { computeForm8889Tier1 } from '../src/forms/f8889.js';
import {
  compute1099RTier1,
  extract1099RStateHandoff,
  merge1099RIntoStateHandoff,
} from '../src/forms/f1099-r.js';

describe('Tier 1 Form 8889 (HSA) & Form 1099-R', () => {
  it('supports last-month rule full-year limit and OBBBA DPC cap enforcement', () => {
    const ruleset2026 = getRuleset(2026);

    const lastMonthInput = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      adjustments: {
        hsa: [
          {
            owner: 'TAXPAYER',
            coverageType: 'SELF',
            monthsEligible: 2,
            lastMonthRuleTestingPeriodAppliedInd: true,
            directContributionsCents: cents(440_000),
            dpcArrangementMonthlyFeeCents: cents(15_000), // exact $150/mo cap in 2026
          },
        ],
      },
    });
    const resOk = computeForm8889Tier1(lastMonthInput, ruleset2026);
    expect(resOk.totalAnnualLimitDollars).toBe(4_400);
    expect(resOk.deductibleHsaContributionDollars).toBe(4_400);
    expect(resOk.excessContributionDollars).toBe(0);

    // DPC fee > $150/mo ($151) disqualifies SELF HSA eligibility
    const dpcOverCap = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      adjustments: {
        hsa: [
          {
            owner: 'TAXPAYER',
            coverageType: 'SELF',
            monthsEligible: 12,
            directContributionsCents: cents(100_000),
            dpcArrangementMonthlyFeeCents: cents(15_100),
          },
        ],
      },
    });
    const resDpcOver = computeForm8889Tier1(dpcOverCap, ruleset2026);
    expect(resDpcOver.totalAnnualLimitDollars).toBe(0);
    expect(resDpcOver.excessContributionDollars).toBe(1_000);
  });

  it('handles W-2 Box 12 W without an HSA record and caps MFJ dual FAMILY base limits', () => {
    const ruleset2026 = getRuleset(2026);
    const w2Only = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(5_000_000),
            box12: [{ code: 'W', amountCents: cents(200_000) }],
          },
        ],
      },
    });
    const resW2Only = computeForm8889Tier1(w2Only, ruleset2026);
    expect(resW2Only.isAttached).toBe(true);
    expect(resW2Only.employerBox12WContributionsDollars).toBe(2_000);
    expect(resW2Only.excessContributionDollars).toBe(2_000);

    const dualFamily = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '55_to_64', spouseAgeBand: '55_to_64' },
      adjustments: {
        hsa: [
          {
            owner: 'TAXPAYER',
            coverageType: 'FAMILY',
            monthsEligible: 12,
            directContributionsCents: cents(500_000),
          },
          {
            owner: 'SPOUSE',
            coverageType: 'FAMILY',
            monthsEligible: 12,
            directContributionsCents: cents(575_000),
          },
        ],
      },
    });
    const resDual = computeForm8889Tier1(dualFamily, ruleset2026);
    // $8,750 shared family base + $1,000 TP catch-up + $1,000 SP catch-up = $10,750
    expect(resDual.totalAnnualLimitDollars).toBe(10_750);
    expect(resDual.deductibleHsaContributionDollars).toBe(10_750);
    expect(resDual.excessContributionDollars).toBe(0);
  });

  it('aggregates Form 1099-R with IRS aggregate-first HALF_UP rounding and merges state withholding', () => {
    const input = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_1'),
            payer_ref: payerRef('p_1'),
            box1GrossDistributionCents: cents(100_040), // $1,000.40
            box2aTaxableAmountCents: cents(100_040),
            box4FedTaxWithheldCents: cents(10_030),
            iraSepSimpleInd: true,
            stateTaxes: [
              {
                stateCode: 'NY',
                stateDistributionCents: cents(100_040),
                stateTaxWithheldCents: cents(5_000),
                localDistributionCents: cents(100_040),
                localTaxWithheldCents: cents(2_000),
              },
            ],
          },
          {
            f1099r_ref: f1099rRef('r_2'),
            payer_ref: payerRef('p_2'),
            box1GrossDistributionCents: cents(100_040), // sum = $2,000.80 -> $2,001
            box2aTaxableAmountCents: cents(100_040),
            box4FedTaxWithheldCents: cents(10_030), // sum = $200.60 -> $201
            iraSepSimpleInd: true,
          },
        ],
      },
    });

    const rSummary = compute1099RTier1(input);
    expect(rSummary.line4aIraDistributionsDollars).toBe(2_001);
    expect(rSummary.line4bTaxableIraDistributionsDollars).toBe(2_001);
    expect(rSummary.line5aPensionsAnnuitiesDollars).toBe(0);
    expect(rSummary.federalWithheld1099RDollars).toBe(201);

    const perDoc = compute1099RTier1(input, 'per_document_rounding');
    expect(perDoc.line4aIraDistributionsDollars).toBe(2_000);

    const stateOnly = extract1099RStateHandoff(input);
    expect(stateOnly.NY?.stateTaxWithheldCents).toBe(5_000);
    expect(stateOnly.NY?.localTaxWithheldCents).toBe(2_000);

    const merged = merge1099RIntoStateHandoff(
      {
        NY: {
          stateWagesCents: cents(5_000_000),
          stateTaxWithheldCents: cents(300_000),
          localWagesCents: cents(5_000_000),
          localTaxWithheldCents: cents(100_000),
        },
      },
      input
    );
    expect(merged.NY?.stateTaxWithheldCents).toBe(305_000);
    expect(merged.NY?.localTaxWithheldCents).toBe(102_000);
  });

  it('computes Form 8889 Line 17b 20% additional tax (IRC § 223(f)(4)) and carries to Schedule 2 Line 17c / Form 1040 Line 23', () => {
    const baseHsa = (ageBand: '25_to_49' | '65_or_older', exceptionInd = false) => ({
      taxYear: 2025 as const,
      header: { filingStatus: 'SINGLE' as const, taxpayerAgeBand: ageBand },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(7_330_000),
            box2FedTaxWithheldCents: cents(1_000_000),
          },
        ],
      },
      adjustments: {
        hsa: [
          {
            owner: 'TAXPAYER' as const,
            coverageType: 'SELF' as const,
            monthsEligible: 12,
            directContributionsCents: cents(320_000),
            distributionsCents: cents(230_000),
            qualifiedMedicalExpensesCents: cents(178_000),
            exceptionTo20PctAdditionalTaxInd: exceptionInd,
          },
        ],
      },
    });

    // Under age 65, no exception -> $520 taxable * 20% = $104 additional tax on Schedule 2 Line 17c & Form 1040 Line 23
    const taxed = calculateReturn(baseHsa('25_to_49', false));
    expect(taxed.forms.form8889?.taxableDistributionsDollars).toBe(520);
    expect(taxed.forms.form8889?.additionalTaxLine17bDollars).toBe(104);
    expect(taxed.forms.schedule2?.line17cHsaAdditionalTaxDollars).toBe(104);
    expect(taxed.forms.schedule2?.line21TotalOtherTaxesDollars).toBe(104);
    expect(taxed.forms.f1040.line23OtherTaxes).toBe(104);
    expect(taxed.forms.f1040.line24TotalTax).toBe(7_091);
    expect(taxed.forms.f1040.line34Overpaid).toBe(2_909);
    expect(taxed.attachedForms).toContain('SCH_2');

    // Age 65+ -> exempt from 20% additional tax
    const senior = calculateReturn(baseHsa('65_or_older', false));
    expect(senior.forms.form8889?.taxableDistributionsDollars).toBe(520);
    expect(senior.forms.form8889?.additionalTaxLine17bDollars).toBe(0);
    expect(senior.forms.schedule2?.line17cHsaAdditionalTaxDollars).toBeUndefined();
    expect(senior.forms.f1040.line23OtherTaxes ?? 0).toBe(0);

    // Under 65 with death/disability exception -> exempt from 20% additional tax
    const exempt = calculateReturn(baseHsa('25_to_49', true));
    expect(exempt.forms.form8889?.taxableDistributionsDollars).toBe(520);
    expect(exempt.forms.form8889?.additionalTaxLine17bDollars).toBe(0);
    expect(exempt.forms.schedule2?.line17cHsaAdditionalTaxDollars).toBeUndefined();
    expect(exempt.forms.f1040.line23OtherTaxes ?? 0).toBe(0);
  });
});
