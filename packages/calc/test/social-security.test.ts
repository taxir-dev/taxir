import {
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  bizRef,
  cents,
  employerRef,
  f1099rRef,
  lotRef,
  payerRef,
  rentalRef,
  ssa1099Ref,
  w2Ref,
  type TaxYear,
} from '@taxir/core';
import { describe, expect, it } from 'vitest';
import {
  calculateReturn,
  computeForm4868Tier2,
  computeTier2BaselineIncomeSnapshot,
} from '../src/index.js';

describe('Wave 1 Social Security benefits (Form 1040 Lines 6a/6b — IRC § 86)', () => {
  it('omits line6a/line6b and forms.socialSecurity when no SSA-1099/RRB-1099 slips are present', () => {
    const res = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(5_000_000),
          },
        ],
      },
    });
    expect('line6aSocialSecurityBenefits' in res.forms.f1040).toBe(false);
    expect('line6bTaxableSocialSecurity' in res.forms.f1040).toBe(false);
    expect(res.forms.socialSecurity).toBeUndefined();
    const line9Trace = res.auditTrace.find((t) => t.lineId === 'f1040.line9');
    expect(line9Trace?.inputs).not.toContain('f1040.line6b');
  });

  it.each([2025, 2026] as const)(
    'computes exact IRC § 86 0%% / 50%% / 85%% tiers, cliffs, and 85%% cap in TY %d',
    (taxYear: TaxYear) => {
      const runSingle = (wagesDollars: number, ssaDollars = 20_000) =>
        calculateReturn({
          schemaVersion: SCHEMA_VERSION,
          taxYear,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
          income: {
            w2:
              wagesDollars > 0
                ? [
                    {
                      w2_ref: w2Ref('w2_1'),
                      employer_ref: employerRef('emp_1'),
                      box1WagesCents: cents(wagesDollars * 100),
                    },
                  ]
                : [],
            ssa1099: [
              {
                ssa1099_ref: ssa1099Ref('ssa_1'),
                benefitSource: 'SSA_1099',
                box5NetBenefitsCents: cents(ssaDollars * 100),
              },
            ],
          },
        });

      // Exact $25,000 cliff -> $0 taxable
      const at25k = runSingle(15_000);
      expect(at25k.forms.f1040.line6aSocialSecurityBenefits).toBe(20_000);
      expect(at25k.forms.f1040.line6bTaxableSocialSecurity).toBe(0);
      expect(at25k.forms.socialSecurity?.provisionalIncomeDollars).toBe(25_000);
      expect(at25k.auditTrace.find((t) => t.lineId === 'f1040.line9')?.inputs).toContain(
        'f1040.line6b'
      );

      // $2 over $25,000 cliff -> $1 taxable (50% tier)
      const over25k = runSingle(15_002);
      expect(over25k.forms.f1040.line6bTaxableSocialSecurity).toBe(1);

      // Exact $34,000 tier-2 cliff -> $4,500 taxable
      const at34k = runSingle(24_000);
      expect(at34k.forms.f1040.line6bTaxableSocialSecurity).toBe(4_500);

      // $2 over $34,000 cliff -> $4,502 taxable (85% tier: Round(2 * 0.85) = 2)
      const over34k = runSingle(24_002);
      expect(over34k.forms.f1040.line6bTaxableSocialSecurity).toBe(4_502);

      // High income -> capped at 85% of net benefits ($17,000)
      const capped = runSingle(100_000);
      expect(capped.forms.f1040.line6bTaxableSocialSecurity).toBe(17_000);
      expect(capped.forms.f1040.line9TotalIncome).toBe(117_000);

      // MFJ $32,000 / $44,000 cliffs with $30,000 combined benefits (half = $15,000)
      const runMfj = (wagesDollars: number) =>
        calculateReturn({
          schemaVersion: SCHEMA_VERSION,
          taxYear,
          header: {
            filingStatus: 'MFJ',
            taxpayerAgeBand: '65_or_older',
            spouseAgeBand: '65_or_older',
          },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(wagesDollars * 100),
              },
            ],
            ssa1099: [
              {
                ssa1099_ref: ssa1099Ref('ssa_tp'),
                owner: 'TAXPAYER',
                benefitSource: 'SSA_1099',
                box5NetBenefitsCents: cents(1_800_000),
              },
              {
                ssa1099_ref: ssa1099Ref('ssa_sp'),
                owner: 'SPOUSE',
                benefitSource: 'RRB_1099',
                box5NetBenefitsCents: cents(1_200_000),
              },
            ],
          },
        });

      expect(runMfj(17_000).forms.f1040.line6bTaxableSocialSecurity).toBe(0);
      expect(runMfj(29_000).forms.f1040.line6bTaxableSocialSecurity).toBe(6_000);
      expect(runMfj(29_002).forms.f1040.line6bTaxableSocialSecurity).toBe(6_002);
      expect(runMfj(120_000).forms.f1040.line6bTaxableSocialSecurity).toBe(25_500);
    }
  );

  it('distinguishes MFS lived together ($0 base, immediate 85%) vs. MFS lived apart all year ($25k/$34k)', () => {
    const together = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'MFS', taxpayerAgeBand: '65_or_older' },
      income: {
        ssa1099: [
          {
            ssa1099_ref: ssa1099Ref('ssa_1'),
            box5NetBenefitsCents: cents(2_000_000), // $20,000 -> half = $10,000
          },
        ],
      },
    });
    expect(together.forms.socialSecurity?.mfsLivedWithSpouseApplied).toBe(true);
    expect(together.forms.socialSecurity?.baseAmountDollars).toBe(0);
    // min(85% of $10,000, 85% of $20,000) = $8,500
    expect(together.forms.f1040.line6bTaxableSocialSecurity).toBe(8_500);

    const apart = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: {
        filingStatus: 'MFS',
        taxpayerAgeBand: '65_or_older',
        mfsLivedApartAllYearInd: true,
      },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(1_500_000),
          },
        ],
        ssa1099: [
          {
            ssa1099_ref: ssa1099Ref('ssa_1'),
            box5NetBenefitsCents: cents(2_000_000),
          },
        ],
      },
    });
    expect(apart.forms.socialSecurity?.mfsLivedWithSpouseApplied).toBe(false);
    expect(apart.forms.socialSecurity?.baseAmountDollars).toBe(25_000);
    expect(apart.forms.f1040.line6bTaxableSocialSecurity).toBe(0);
  });

  it('clamps negative net Box 5 repayments (single slip or netted) to $0 on Lines 6a and 6b', () => {
    const singleRepayment = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        ssa1099: [
          {
            ssa1099_ref: ssa1099Ref('ssa_neg'),
            box5NetBenefitsCents: cents(-500_000),
          },
        ],
      },
    });
    expect(singleRepayment.forms.socialSecurity?.hasBenefits).toBe(true);
    expect(singleRepayment.forms.f1040.line6aSocialSecurityBenefits).toBe(0);
    expect(singleRepayment.forms.f1040.line6bTaxableSocialSecurity).toBe(0);

    const nettedNegative = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        ssa1099: [
          {
            ssa1099_ref: ssa1099Ref('ssa_pos'),
            box5NetBenefitsCents: cents(400_000),
          },
          {
            ssa1099_ref: ssa1099Ref('ssa_neg'),
            box5NetBenefitsCents: cents(-500_000),
          },
        ],
      },
    });
    expect(nettedNegative.forms.f1040.line6aSocialSecurityBenefits).toBe(0);
    expect(nettedNegative.forms.f1040.line6bTaxableSocialSecurity).toBe(0);
  });

  it('aggregates Box 6 withholding into Line 25b and standalone Form 4868 payments', () => {
    const input = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        interest1099: [
          {
            payer_ref: payerRef('bank_1'),
            box1InterestIncomeCents: cents(2_000_000),
            box4FedTaxWithheldCents: cents(30_020), // $300.20
          },
        ],
        ssa1099: [
          {
            ssa1099_ref: ssa1099Ref('ssa_1'),
            box5NetBenefitsCents: cents(2_000_000),
            box6FedTaxWithheldCents: cents(120_040), // $1,200.40 -> sum $1,500.60 -> $1,501
          },
        ],
      },
      extension4868: {
        requestingExtensionInd: true,
      },
    });

    const computed = calculateReturn(input);
    expect(computed.forms.f1040.line25bWithheld1099).toBe(1_501);
    expect(computed.forms.f1040.line25dTotalWithheld).toBe(1_501);
    expect(computed.forms.socialSecurity?.withholdingBox6Dollars).toBe(1_200);

    const standalone4868 = computeForm4868Tier2({ input });
    expect(standalone4868.totalPaymentsDollars).toBe(1_501);
    expect(standalone4868.estimatedTotalTaxDollars).toBe(computed.forms.f1040.line24TotalTax);
  });

  it('adds tax-exempt interest (Line 2a) into provisional income', () => {
    const res = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(1_500_000),
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('muni_1'),
            box1InterestIncomeCents: cents(0),
            box8TaxExemptInterestCents: cents(200_000), // $2,000 -> pushes prov $25k -> $27k
          },
        ],
        ssa1099: [
          {
            ssa1099_ref: ssa1099Ref('ssa_1'),
            box5NetBenefitsCents: cents(2_000_000),
          },
        ],
      },
    });
    expect(res.forms.socialSecurity?.provisionalIncomeDollars).toBe(27_000);
    expect(res.forms.f1040.line6bTaxableSocialSecurity).toBe(1_000);
  });

  it('applies Pub. 915 Worksheet 1 (adds back Form 2555 Line 45 and excludes Line 24j housing deduction)', () => {
    const res = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(20_000_000), // $200,000
          },
        ],
        ssa1099: [
          {
            ssa1099_ref: ssa1099Ref('ssa_1'),
            box5NetBenefitsCents: cents(2_000_000), // $20,000 -> half = $10,000
          },
        ],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'SG',
          taxHomeEstablishedDt: '2024-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2024-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignSelfEmploymentIncomeCents: cents(20_000_000),
          qualifiedHousingExpensesCents: cents(6_000_000),
          housingLocalityCd: 'SG_SINGAPORE',
          allocableDeductionsCents: cents(1_000_000),
        },
      ],
    });

    const f2555 = res.forms.form2555!;
    const schSE = res.forms.scheduleSE!;
    const sch1 = res.forms.schedule1!;
    expect(f2555.schedule1Line24jHousingDeductionDollars).toBeGreaterThan(0);

    // Line 45 is added back (negates Line 8d exclusion), and Line 24j is NOT subtracted.
    const expectedProvisionalIncome =
      10_000 + 200_000 - schSE.halfSeDeductionDollars;
    expect(sch1.line8dForeignEarnedIncomeExclusionDollars).toBe(-126_255);
    expect(res.forms.socialSecurity?.provisionalIncomeDollars).toBe(expectedProvisionalIncome);
    expect(res.forms.f1040.line6bTaxableSocialSecurity).toBe(17_000);
  });

  it('excludes Line 6b from Form 8582 PAL MAGI while feeding final Schedule E Line 5 into SS Worksheet Line 3', () => {
    // Case 1: Wages $90k + SS Line 6b $17k -> AGI $87k after $20k rental loss,
    // MAGI ignoring SS Line 6b is $90k (<= $100k), so FULL $20k loss is allowed!
    const palExclusion = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(9_000_000),
          },
        ],
        scheduleERentals: [
          {
            rental_ref: rentalRef('r_1'),
            propertyType: 'SINGLE_FAMILY',
            activeParticipationInd: true,
            rentsReceivedCents: cents(1_000_000),
            taxesCents: cents(3_000_000), // -$20,000 loss
          },
        ],
        ssa1099: [
          {
            ssa1099_ref: ssa1099Ref('ssa_1'),
            box5NetBenefitsCents: cents(2_000_000),
          },
        ],
      },
    });
    expect(palExclusion.forms.form8582?.modifiedAgiForPalDollars).toBe(90_000);
    expect(palExclusion.forms.form8582?.specialAllowanceAllowedDollars).toBe(20_000);
    expect(palExclusion.forms.f1040.line6bTaxableSocialSecurity).toBe(17_000);

    // Case 2: Wages $30k + -$20k Schedule E loss -> Line 3 net = $10k + half SS $10k = $20k <= $25k -> $0 taxable SS!
    const schEReducesSs = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(3_000_000),
          },
        ],
        scheduleERentals: [
          {
            rental_ref: rentalRef('r_1'),
            propertyType: 'SINGLE_FAMILY',
            activeParticipationInd: true,
            rentsReceivedCents: cents(1_000_000),
            taxesCents: cents(3_000_000), // -$20,000 loss
          },
        ],
        ssa1099: [
          {
            ssa1099_ref: ssa1099Ref('ssa_1'),
            box5NetBenefitsCents: cents(2_000_000),
          },
        ],
      },
    });
    expect(schEReducesSs.forms.socialSecurity?.provisionalIncomeDollars).toBe(20_000);
    expect(schEReducesSs.forms.f1040.line6bTaxableSocialSecurity).toBe(0);
  });

  it('maintains exact parity between standalone computeTier2BaselineIncomeSnapshot and calculateReturn', () => {
    const input = TaxIRReturnInputSchema.parse({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(1_200_000),
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_1'),
              boxCategory: 'A',
              term: 'SHORT_TERM',
              dateAcquired: '2026-01-10',
              dateSold: '2026-06-10',
              proceedsCents: cents(2_000_000),
              costBasisCents: cents(1_000_000), // +$10,000 ST gain
            },
          ],
        },
        scheduleERentals: [
          {
            rental_ref: rentalRef('r_1'),
            propertyType: 'SINGLE_FAMILY',
            activeParticipationInd: true,
            rentsReceivedCents: cents(1_500_000),
            repairsCents: cents(500_000), // +$10,000 net rental income
          },
        ],
        ssa1099: [
          {
            ssa1099_ref: ssa1099Ref('ssa_1'),
            box5NetBenefitsCents: cents(2_000_000),
          },
        ],
      },
    });

    const computed = calculateReturn(input);
    const snapshot = computeTier2BaselineIncomeSnapshot(input);
    expect(snapshot.line6aSocialSecurityBenefitsDollars).toBe(
      computed.forms.f1040.line6aSocialSecurityBenefits
    );
    expect(snapshot.line6bTaxableSocialSecurityDollars).toBe(
      computed.forms.f1040.line6bTaxableSocialSecurity
    );
    expect(snapshot.line9TotalIncomeDollars).toBe(computed.forms.f1040.line9TotalIncome);
    expect(snapshot.agiDollars).toBe(computed.forms.f1040.line11AdjustedGrossIncome);
  });

  it.each([2025, 2026] as const)(
    'integrates 65+ retiree SSA-1099 + 1099-R with Schedule 1-A Part V Senior Deduction phase-out in TY %d',
    (taxYear: TaxYear) => {
      const res = calculateReturn({
        schemaVersion: SCHEMA_VERSION,
        taxYear,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
        income: {
          retirement1099R: [
            {
              f1099r_ref: f1099rRef('r_1'),
              payer_ref: payerRef('p_1'),
              box1GrossDistributionCents: cents(6_500_000),
              box2aTaxableAmountCents: cents(6_500_000),
              iraSepSimpleInd: true,
            },
          ],
          ssa1099: [
            {
              ssa1099_ref: ssa1099Ref('ssa_1'),
              box5NetBenefitsCents: cents(4_000_000), // $40k -> 85% taxable = $34k
            },
          ],
        },
      });

      // AGI = $65,000 + $34,000 = $99,000 -> exceeds $75,000 by $24,000
      // Phase-out = 6% * $24,000 = $1,440 -> Senior Deduction = $6,000 - $1,440 = $4,560
      expect(res.forms.f1040.line4bTaxableIraDistributions).toBe(65_000);
      expect(res.forms.f1040.line6aSocialSecurityBenefits).toBe(40_000);
      expect(res.forms.f1040.line6bTaxableSocialSecurity).toBe(34_000);
      expect(res.forms.f1040.line11AdjustedGrossIncome).toBe(99_000);
      expect(res.forms.schedule1APartV.isAttached).toBe(true);
      expect(res.forms.schedule1APartV.allowableSeniorDeductionDollars).toBe(4_560);
      expect(res.forms.f1040.line13aSchedule1APartV).toBe(4_560);
    }
  );
});
