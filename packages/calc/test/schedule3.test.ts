import { cents, employerRef, getRuleset, w2Ref, type W2 } from '@taxir/core';
import { describe, expect, it } from 'vitest';
import { computeSchedule3Tier0 } from '../src/index.js';

function makeW2(params: {
  w2_ref: string;
  employer_ref: string;
  owner?: 'TAXPAYER' | 'SPOUSE';
  ssWagesCents: number;
  ssTaxWithheldCents: number;
}): W2 {
  return {
    w2_ref: w2Ref(params.w2_ref),
    employer_ref: employerRef(params.employer_ref),
    owner: params.owner ?? 'TAXPAYER',
    box1WagesCents: cents(params.ssWagesCents),
    box2FedTaxWithheldCents: cents(0),
    box3SsWagesCents: cents(params.ssWagesCents),
    box4SsTaxWithheldCents: cents(params.ssTaxWithheldCents),
    box5MedicareWagesCents: cents(params.ssWagesCents),
    box6MedicareTaxWithheldCents: cents(0),
    box7SsTipsCents: cents(0),
    box8AllocatedTipsCents: cents(0),
    box10DependentCareBenefitsCents: cents(0),
    box11NonqualifiedPlansCents: cents(0),
    statutoryEmployeeInd: false,
    retirementPlanInd: false,
    thirdPartySickPayInd: false,
    box12: [],
    box14: [],
    stateTaxes: [],
  };
}

describe('Schedule 3 Tier 0 (Extension Payment & Excess Social Security Withholding)', () => {
  const r2026 = getRuleset(2026); // max $11,439.00 = 1_143_900 cents
  const r2025 = getRuleset(2025); // max $10,918.20 = 1_091_820 cents

  it('allows refundable Excess SS on Schedule 3 Line 11 across 2+ distinct employer_refs (TY 2026 & TY 2025)', () => {
    const w2s = [
      makeW2({
        w2_ref: 'w2_1',
        employer_ref: 'emp_alpha',
        ssWagesCents: 12_000_000,
        ssTaxWithheldCents: 744_000, // $7,440.00
      }),
      makeW2({
        w2_ref: 'w2_2',
        employer_ref: 'emp_beta',
        ssWagesCents: 10_000_000,
        ssTaxWithheldCents: 620_000, // $6,200.00
      }),
    ];

    const res2026 = computeSchedule3Tier0({
      w2s,
      extensionPaymentCents: cents(25_000),
      ruleset: r2026,
      roundingMode: 'irs_whole_dollar',
    });

    // Total withheld = 1,364,000; TY 2026 max = 1,143,900 -> excess = 220,100 cents = $2,201
    expect(res2026.excessSsDiagnostics.TAXPAYER?.distinctEmployerCount).toBe(2);
    expect(res2026.excessSsDiagnostics.TAXPAYER?.excessWithheldCents).toBe(220_100);
    expect(res2026.excessSsDiagnostics.TAXPAYER?.singleEmployerOverwithheldCents).toBe(0);
    expect(res2026.excessSsDiagnostics.TAXPAYER?.refundableExcessDollars).toBe(2_201);
    expect(res2026.schedule3.line10ExtensionPaymentDollars).toBe(250);
    expect(res2026.schedule3.line11ExcessSocialSecurityWithheldDollars).toBe(2_201);
    expect(res2026.schedule3.line15TotalOtherPaymentsDollars).toBe(2_451);
    expect(res2026.schedule3.isAttached).toBe(true);

    const res2025 = computeSchedule3Tier0({
      w2s,
      extensionPaymentCents: cents(0),
      ruleset: r2025,
      roundingMode: 'irs_whole_dollar',
    });
    // 1,364,000 - 1,091,820 = 272,180 cents -> $2,722 HALF_UP
    expect(res2025.excessSsDiagnostics.TAXPAYER?.excessWithheldCents).toBe(272_180);
    expect(res2025.schedule3.line11ExcessSocialSecurityWithheldDollars).toBe(2_722);
    expect(res2025.schedule3.isAttached).toBe(true);
  });

  it('denies Schedule 3 Line 11 refundability and reports singleEmployerOverwithheldCents when 1 employer_ref over-withholds', () => {
    const twoSlipsSameEmployer = [
      makeW2({
        w2_ref: 'w2_1',
        employer_ref: 'emp_same',
        ssWagesCents: 10_000_000,
        ssTaxWithheldCents: 620_000,
      }),
      makeW2({
        w2_ref: 'w2_2',
        employer_ref: 'emp_same',
        ssWagesCents: 10_000_000,
        ssTaxWithheldCents: 620_000,
      }),
    ];

    const res = computeSchedule3Tier0({
      w2s: twoSlipsSameEmployer,
      extensionPaymentCents: cents(0),
      ruleset: r2026,
      roundingMode: 'irs_whole_dollar',
    });

    expect(res.excessSsDiagnostics.TAXPAYER?.distinctEmployerCount).toBe(1);
    expect(res.excessSsDiagnostics.TAXPAYER?.totalSsTaxWithheldCents).toBe(1_240_000);
    expect(res.excessSsDiagnostics.TAXPAYER?.excessWithheldCents).toBe(96_100);
    expect(res.excessSsDiagnostics.TAXPAYER?.singleEmployerOverwithheldCents).toBe(96_100);
    expect(res.excessSsDiagnostics.TAXPAYER?.refundableExcessDollars).toBe(0);
    expect(res.schedule3.line11ExcessSocialSecurityWithheldDollars).toBe(0);
    expect(res.schedule3.isAttached).toBe(false);
  });

  it('isolates single-employer over-withholding from multi-employer refundable excess and tracks TAXPAYER & SPOUSE separately', () => {
    const w2s = [
      makeW2({
        w2_ref: 'w2_tp1',
        employer_ref: 'emp_1',
        owner: 'TAXPAYER',
        ssWagesCents: 20_000_000,
        ssTaxWithheldCents: 1_240_000, // $961 over statutory max from emp_1 alone
      }),
      makeW2({
        w2_ref: 'w2_tp2',
        employer_ref: 'emp_2',
        owner: 'TAXPAYER',
        ssWagesCents: 5_000_000,
        ssTaxWithheldCents: 310_000,
      }),
      makeW2({
        w2_ref: 'w2_sp1',
        employer_ref: 'emp_3',
        owner: 'SPOUSE',
        ssWagesCents: 10_000_000,
        ssTaxWithheldCents: 620_000,
      }),
      makeW2({
        w2_ref: 'w2_sp2',
        employer_ref: 'emp_4',
        owner: 'SPOUSE',
        ssWagesCents: 10_000_000,
        ssTaxWithheldCents: 620_000, // total $12,400 -> $961 refundable excess
      }),
    ];

    const res = computeSchedule3Tier0({
      w2s,
      extensionPaymentCents: cents(0),
      ruleset: r2026,
      roundingMode: 'irs_whole_dollar',
    });

    expect(res.excessSsDiagnostics.TAXPAYER?.singleEmployerOverwithheldCents).toBe(96_100);
    expect(res.excessSsDiagnostics.TAXPAYER?.refundableExcessDollars).toBe(3_100);
    expect(res.excessSsDiagnostics.SPOUSE?.singleEmployerOverwithheldCents).toBe(0);
    expect(res.excessSsDiagnostics.SPOUSE?.refundableExcessDollars).toBe(961);
    expect(res.schedule3.line11ExcessSocialSecurityWithheldDollars).toBe(4_061);
  });
});
