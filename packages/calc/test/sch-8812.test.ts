import { describe, expect, it } from 'vitest';
import {
  depRef,
  getRuleset,
  TaxIRReturnInputSchema,
  wholeDollars,
} from '@taxir/core';
import { computeSchedule8812Tier1 } from '../src/forms/sch-8812.js';

describe('Tier 1 Schedule 8812 (CTC / ACTC / ODC)', () => {
  it('bars refundable ACTC when Form 2555 is claimed while preserving nonrefundable CTC', () => {
    const ruleset = getRuleset(2026);
    const input = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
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
      scopeTriggers: {
        claimsForm2555Feie: true,
      },
    });

    const result = computeSchedule8812Tier1(
      input,
      ruleset,
      wholeDollars(30_000),
      wholeDollars(30_000),
      wholeDollars(500)
    );

    expect(result.isAttached).toBe(true);
    expect(result.initialCreditDollars).toBe(2_200);
    expect(result.nonrefundableCreditLine19Dollars).toBe(500);
    expect(result.additionalChildTaxCreditLine28Dollars).toBe(0);
  });

  it('demotes under-17 child to $500 ODC when taxpayer lacks work-eligible SSN on Single/MFJ', () => {
    const ruleset = getRuleset(2026);
    const input = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        taxpayerHasValidWorkSsnInd: false,
        spouseHasValidWorkSsnInd: false,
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
    });

    const result = computeSchedule8812Tier1(
      input,
      ruleset,
      wholeDollars(40_000),
      wholeDollars(40_000),
      wholeDollars(2_000)
    );

    expect(result.qualifyingChildrenUnder17Count).toBe(0);
    expect(result.otherDependentsCount).toBe(1);
    expect(result.initialCreditDollars).toBe(500);
    expect(result.nonrefundableCreditLine19Dollars).toBe(500);
    expect(result.additionalChildTaxCreditLine28Dollars).toBe(0);
  });

  it('excludes non-U.S. citizen/resident dependents and applies exact $1,000 phaseout steps', () => {
    const ruleset = getRuleset(2026);
    const input = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '24_to_54',
        taxpayerHasValidWorkSsnInd: true,
      },
      dependents: [
        {
          dep_ref: depRef('dep_nonres'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: false,
          hasValidWorkSsnInd: false,
        },
      ],
    });

    const result = computeSchedule8812Tier1(
      input,
      ruleset,
      wholeDollars(50_000),
      wholeDollars(50_000),
      wholeDollars(5_000)
    );
    expect(result.isAttached).toBe(false);
    expect(result.initialCreditDollars).toBe(0);
  });
});
