import { describe, expect, it } from 'vitest';
import {
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  bizRef,
  careProviderRef,
  cents,
  depRef,
  employerRef,
  f1095aRef,
  f1098tRef,
  f1099rRef,
  payerRef,
  schoolRef,
  w2Ref,
  type TaxIRReturnInputRaw,
  type TaxYear,
} from '@taxir/core';
import { calculateReturn } from '@taxir/calc';
import { lintReturn } from '@taxir/lint';
import { assessIntake, getMissingInputs } from '@taxir/intake';
import { assertAccountingConservation, assertStatutoryBounds } from '../src/index.js';

function makeRaw(raw: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInputRaw {
  return {
    schemaVersion: SCHEMA_VERSION,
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
  };
}

describe('Wave 4 cross-package E2E — Forms 2441, 8863, 8962, and 5329', () => {
  it('1. Working parents (MFJ, TY 2025 vs TY 2026): W-2 Box 10 DCAP + Form 2441 credit + Line 1e excess + anti-double-dip', () => {
    const runYear = (taxYear: TaxYear) => {
      const raw = makeRaw({
        taxYear,
        header: {
          filingStatus: 'MFJ',
          taxpayerAgeBand: '24_to_54',
          spouseAgeBand: '24_to_54',
        },
        dependents: [
          {
            dep_ref: depRef('dep_1'),
            relationshipCd: 'CHILD',
            ageTierTaxYearEnd: 'under_17',
          },
          {
            dep_ref: depRef('dep_2'),
            relationshipCd: 'CHILD',
            ageTierTaxYearEnd: 'under_17',
          },
        ],
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_tp'),
              employer_ref: employerRef('emp_1'),
              owner: 'TAXPAYER',
              box1WagesCents: cents(4_500_000),
              box2FedTaxWithheldCents: cents(400_000),
              box10DependentCareBenefitsCents: cents(800_000),
            },
            {
              w2_ref: w2Ref('w2_sp'),
              employer_ref: employerRef('emp_2'),
              owner: 'SPOUSE',
              box1WagesCents: cents(3_500_000),
              box2FedTaxWithheldCents: cents(300_000),
            },
          ],
        },
        credits: {
          childCare2441: {
            providers: [
              {
                care_provider_ref: careProviderRef('prov_1'),
                amountPaidCents: cents(950_000),
                providerIdFurnishedInd: true,
              },
            ],
            qualifyingPersons: [
              { dep_ref: depRef('dep_1'), expensesPaidCents: cents(500_000) },
              { dep_ref: depRef('dep_2'), expensesPaidCents: cents(450_000) },
            ],
          },
        },
      });

      const parsed = TaxIRReturnInputSchema.parse(raw);
      const computed = calculateReturn(parsed);
      assertAccountingConservation(parsed, computed);
      assertStatutoryBounds(parsed, computed);

      const lint = lintReturn(parsed, computed);
      expect(lint.passed).toBe(true);
      expect(lint.hardBlocked).toBe(false);

      const intake = assessIntake(
        {
          filingStatus: 'MFJ',
          ageBand: '24_to_54',
          spouseAgeBand: '24_to_54',
          hasW2Wages: true,
          hasW2Box10Dcap: true,
          hasForm2441ChildCare: true,
        },
        taxYear
      );
      expect(intake.supported).toBe(true);
      expect(intake.requiredForms.some((f) => f.formId === 'F2441')).toBe(true);
      expect(getMissingInputs(raw as unknown as Record<string, unknown>).isCompleteForCalculation).toBe(
        true
      );

      return computed;
    };

    const y2025 = runYear(2025);
    const y2026 = runYear(2026);

    // TY 2025 cap = $5,000 -> $3,000 taxable Line 1e; TY 2026 OBBBA cap = $7,500 -> $500 taxable Line 1e
    expect(y2025.forms.f1040.line1eDependentCareBenefits).toBe(3_000);
    expect(y2026.forms.f1040.line1eDependentCareBenefits).toBe(500);
    // Anti-double-dip: Part II expense limit ($6,000) reduced by excluded DCAP ($5,000 -> $1,000; $7,500 -> $0)
    expect(y2025.forms.form2441?.partIII.excludedDcapBenefitsLine25Dollars).toBe(5_000);
    expect(y2025.forms.form2441?.allowableCreditLine11Dollars).toBeGreaterThan(0);
    expect(y2026.forms.form2441?.partIII.excludedDcapBenefitsLine25Dollars).toBe(7_500);
    expect(y2026.forms.form2441?.allowableCreditLine11Dollars).toBe(0);
  });

  it('2. College family (TY 2025 vs TY 2026): Form 1098-T, AOTC (Line 29 + Sch 3 Line 3 + WARN_FORM_8867), LLC, and TY 2026 missing work-SSN disallowance', () => {
    const buildCollegeRaw = (taxYear: TaxYear, depHasValidWorkSsn: boolean): TaxIRReturnInputRaw =>
      makeRaw({
        taxYear,
        header: {
          filingStatus: 'MFJ',
          taxpayerAgeBand: '24_to_54',
          spouseAgeBand: '24_to_54',
          taxpayerHasValidWorkSsnInd: true,
          spouseHasValidWorkSsnInd: true,
        },
        dependents: [
          {
            dep_ref: depRef('dep_1'),
            relationshipCd: 'CHILD',
            ageTierTaxYearEnd: 'student_19_to_23',
            hasValidWorkSsnInd: depHasValidWorkSsn,
          },
        ],
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              owner: 'TAXPAYER',
              box1WagesCents: cents(8_000_000),
              box2FedTaxWithheldCents: cents(800_000),
            },
          ],
        },
        credits: {
          education8863: {
            form1098T: [
              {
                f1098t_ref: f1098tRef('t_1'),
                school_ref: schoolRef('sch_1'),
                studentRole: 'DEPENDENT',
                dep_ref: depRef('dep_1'),
                box1PaymentsReceivedCents: cents(400_000),
                box8HalfTimeStudentInd: true,
                box9GraduateStudentInd: false,
              },
              {
                f1098t_ref: f1098tRef('t_2'),
                school_ref: schoolRef('sch_2'),
                studentRole: 'SPOUSE',
                box1PaymentsReceivedCents: cents(500_000),
                box8HalfTimeStudentInd: false,
                box9GraduateStudentInd: true,
              },
            ],
            students: [
              {
                studentRole: 'DEPENDENT',
                dep_ref: depRef('dep_1'),
                f1098t_ref: f1098tRef('t_1'),
                school_ref: schoolRef('sch_1'),
                creditType: 'AOTC',
                hasValidWorkSsnInd: depHasValidWorkSsn,
              },
              {
                studentRole: 'SPOUSE',
                f1098t_ref: f1098tRef('t_2'),
                school_ref: schoolRef('sch_2'),
                creditType: 'LLC',
                hasValidWorkSsnInd: true,
              },
            ],
          },
        },
      });

    // TY 2025: AOTC ($1,500 nonref + $1,000 ref) + LLC ($1,000 nonref)
    const raw25 = buildCollegeRaw(2025, true);
    const parsed25 = TaxIRReturnInputSchema.parse(raw25);
    const comp25 = calculateReturn(parsed25);
    assertAccountingConservation(parsed25, comp25);
    assertStatutoryBounds(parsed25, comp25);
    expect(comp25.forms.f1040.line29AmericanOpportunityCredit).toBe(1_000);
    expect(comp25.forms.schedule3.line3EducationCreditsDollars).toBe(2_500);
    const lint25 = lintReturn(parsed25, comp25);
    expect(lint25.passed).toBe(true);
    expect(lint25.findings.some((f) => f.code === 'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED')).toBe(
      true
    );

    // TY 2026 with missing dependent work SSN -> AOTC disallowed, LLC for spouse remains
    const raw26NoSsn = buildCollegeRaw(2026, false);
    const parsed26 = TaxIRReturnInputSchema.parse(raw26NoSsn);
    const comp26 = calculateReturn(parsed26);
    assertAccountingConservation(parsed26, comp26);
    assertStatutoryBounds(parsed26, comp26);
    expect(comp26.forms.f1040.line29AmericanOpportunityCredit ?? 0).toBe(0);
    expect(comp26.forms.schedule3.line3EducationCreditsDollars).toBe(1_000);
    const lint26 = lintReturn(parsed26, comp26);
    expect(lint26.passed).toBe(true);
    expect(lint26.findings.some((f) => f.code === 'INFO_FORM_8863_STUDENT_DISQUALIFIED')).toBe(true);

    const intake = assessIntake(
      {
        filingStatus: 'MFJ',
        ageBand: '24_to_54',
        spouseAgeBand: '24_to_54',
        hasForm1098TEducation: true,
        claimsEducationCredits8863: true,
      },
      2026
    );
    expect(intake.supported).toBe(true);
    expect(intake.requiredForms.some((f) => f.formId === 'F8863')).toBe(true);
    expect(intake.requiredDocuments.some((d) => d.docType === '1098_T')).toBe(true);
  });

  it('3. ACA Marketplace: TY 2025 capped repayment vs TY 2026 >400% FPL cliff + Rev. Proc. 2014-41 SEHI <-> PTC loop', () => {
    const buildAcaRaw = (taxYear: TaxYear, wagesCents: number): TaxIRReturnInputRaw =>
      makeRaw({
        taxYear,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              owner: 'TAXPAYER',
              box1WagesCents: cents(wagesCents),
              box2FedTaxWithheldCents: cents(400_000),
            },
          ],
        },
        credits: {
          aca8962: {
            form1095A: [
              {
                f1095a_ref: f1095aRef('aca_1'),
                annualEnrollmentPremiumCents: cents(600_000),
                annualSlcspPremiumCents: cents(600_000),
                annualAptcPaidCents: cents(600_000),
                all12MonthsIdenticalInd: true,
              },
            ],
          },
        },
      });

    // TY 2025 at $28,000 (~185% FPL Single): PTC $5,608 vs APTC $6,000 -> $392 excess capped at $375
    const p25 = TaxIRReturnInputSchema.parse(buildAcaRaw(2025, 2_800_000));
    const c25 = calculateReturn(p25);
    assertAccountingConservation(p25, c25);
    assertStatutoryBounds(p25, c25);
    expect(c25.forms.form8962?.repaymentCapLine28Dollars).toBe(375);
    expect(c25.forms.schedule2.line1aExcessAptcRepaymentDollars).toBe(375);

    // TY 2026 at $70,000 (>400% FPL Single): cliff -> $0 PTC, uncapped full $6,000 repayment
    const p26 = TaxIRReturnInputSchema.parse(buildAcaRaw(2026, 7_000_000));
    const c26 = calculateReturn(p26);
    assertAccountingConservation(p26, c26);
    assertStatutoryBounds(p26, c26);
    expect(c26.forms.form8962?.repaymentCapLine28Dollars).toBeNull();
    expect(c26.forms.schedule2.line1aExcessAptcRepaymentDollars).toBe(6_000);
    const l26 = lintReturn(p26, c26);
    expect(l26.passed).toBe(true);
    expect(l26.findings.some((f) => f.code === 'INFO_FORM_8962_TY2026_CLIFF_FULL_REPAYMENT')).toBe(
      true
    );

    // Self-employed Rev. Proc. 2014-41 SEHI <-> PTC bounded fixed-point loop convergence
    const sehiRaw = makeRaw({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [],
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(5_000_000),
          },
        ],
      },
      credits: {
        aca8962: {
          marketplacePremiumsEligibleForSehiInd: true,
          form1095A: [
            {
              f1095a_ref: f1095aRef('aca_se'),
              annualEnrollmentPremiumCents: cents(840_000),
              annualSlcspPremiumCents: cents(840_000),
              annualAptcPaidCents: cents(400_000),
              all12MonthsIdenticalInd: true,
            },
          ],
        },
      },
    });
    const pSehi = TaxIRReturnInputSchema.parse(sehiRaw);
    const cSehi = calculateReturn(pSehi);
    assertAccountingConservation(pSehi, cSehi);
    assertStatutoryBounds(pSehi, cSehi);
    expect(cSehi.forms.form8962?.sehiPtcConvergence?.converged).toBe(true);
    expect(cSehi.forms.form8962?.sehiPtcConvergence?.iterations).toBeGreaterThanOrEqual(2);
    expect(cSehi.forms.form8962?.sehiPtcConvergence?.iterations).toBeLessThanOrEqual(10);
    expect(cSehi.forms.schedule1.line17SelfEmployedHealthInsuranceDollars).toBeGreaterThan(0);
    expect(lintReturn(pSehi, cSehi).passed).toBe(true);
  });

  it('4. Form 5329 Part I + Part VII (suppresses ERR_HSA_EXCESS_CONTRIBUTION) + Part IX waiver -> Sch 2 Line 8 -> Line 23', () => {
    const raw = makeRaw({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(6_000_000),
            box2FedTaxWithheldCents: cents(700_000),
          },
        ],
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_1'),
            payer_ref: payerRef('pay_1'),
            box1GrossDistributionCents: cents(1_000_000),
            box2aTaxableAmountCents: cents(1_000_000),
            box7DistributionCodeTxt: '1',
          },
        ],
      },
      adjustments: {
        hsa: [
          {
            owner: 'TAXPAYER',
            coverageType: 'SELF',
            monthsEligible: 12,
            directContributionsCents: cents(600_000),
          },
        ],
      },
      form5329: {
        computeEarlyDistributionTaxFrom1099RInd: true,
        partVIIExcessHsa: {
          priorYearExcessCents: cents(0),
        },
        partIXMissedRmd: {
          requiredMinimumDistributionCents: cents(500_000),
          actualDistributionCents: cents(300_000),
          timelyCorrectedWithinWindowInd: false,
          reasonableCauseWaiverRequestedInd: true,
          waiverAmountCents: cents(200_000),
        },
      },
    });

    const parsed = TaxIRReturnInputSchema.parse(raw);
    const computed = calculateReturn(parsed);
    assertAccountingConservation(parsed, computed);
    assertStatutoryBounds(parsed, computed);

    expect(computed.forms.form5329?.isAttached).toBe(true);
    expect(computed.forms.form5329?.partITaxLine4Dollars).toBe(1_000);
    expect(computed.forms.form5329?.partVIIExcessHsaTaxLine49Dollars).toBeGreaterThan(0);
    expect(computed.forms.form5329?.partIXMissedRmdTaxLine55Dollars).toBe(0);
    expect(computed.forms.schedule2.line8AdditionalTaxPlansDollars).toBe(
      computed.forms.form5329!.totalAdditionalTaxLine8Dollars
    );
    expect(computed.forms.f1040.line23OtherTaxes).toBe(
      computed.forms.form5329!.totalAdditionalTaxLine8Dollars
    );

    const lint = lintReturn(parsed, computed);
    expect(lint.hardBlocked).toBe(false);
    expect(lint.findings.some((f) => f.code === 'ERR_HSA_EXCESS_CONTRIBUTION')).toBe(false);
    expect(lint.findings.some((f) => f.code === 'ERR_1099R_PENALTY_FORM5329_REQUIRED')).toBe(
      false
    );
    expect(lint.findings.some((f) => f.code === 'INFO_FORM_5329_ADDITIONAL_TAX_APPLIED')).toBe(
      true
    );
    expect(
      lint.findings.some((f) => f.code === 'INFO_FORM_5329_RMD_WAIVER_STATEMENT_REQUIRED')
    ).toBe(true);

    const intake = assessIntake({ hasForm5329AdditionalTax: true, hasMissedRmd: true }, 2026);
    expect(intake.supported).toBe(true);
    expect(intake.requiredForms.some((f) => f.formId === 'F5329')).toBe(true);
  });

  it('5. Narrowed ERR_ACA_8962_UNSUPPORTED hard-block for Part IV and Part V across lint, intake, and missing-inputs', () => {
    const cases: Array<{
      name: string;
      rawPatch: Partial<TaxIRReturnInputRaw>;
      signals: Parameters<typeof assessIntake>[0];
    }> = [
      {
        name: 'Part IV scopeTrigger',
        rawPatch: { scopeTriggers: { hasForm8962SharedPolicyAllocation: true } },
        signals: { hasForm8962SharedPolicyAllocation: true },
      },
      {
        name: 'Part V scopeTrigger',
        rawPatch: { scopeTriggers: { electsForm8962MarriageAltCalc: true } },
        signals: { electsForm8962MarriageAltCalc: true },
      },
      {
        name: 'Part IV aca8962 flag',
        rawPatch: {
          credits: { aca8962: { hasSharedPolicyAllocationPartIVInd: true, form1095A: [] } },
        },
        signals: { hasForm8962SharedPolicyAllocation: true },
      },
      {
        name: 'Part V aca8962 flag',
        rawPatch: {
          credits: { aca8962: { electsYearOfMarriageAltCalcPartVInd: true, form1095A: [] } },
        },
        signals: { electsForm8962MarriageAltCalc: true },
      },
    ];

    for (const c of cases) {
      const raw = makeRaw(c.rawPatch);
      const parsed = TaxIRReturnInputSchema.parse(raw);
      const lint = lintReturn(parsed);
      expect(lint.hardBlocked, c.name).toBe(true);
      expect(lint.blockedCodes, c.name).toContain('ERR_ACA_8962_UNSUPPORTED');

      const intake = assessIntake(c.signals, 2026);
      expect(intake.supported, c.name).toBe(false);
      expect(intake.blockedForms.some((b) => b.lintCode === 'ERR_ACA_8962_UNSUPPORTED'), c.name).toBe(
        true
      );

      const missing = getMissingInputs(raw as unknown as Record<string, unknown>, c.signals);
      expect(missing.activeBlockedCodes, c.name).toContain('ERR_ACA_8962_UNSUPPORTED');
    }
  });
});
