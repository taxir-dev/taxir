import {
  SCHEMA_VERSION,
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
} from '@taxir/core';
import { describe, expect, it } from 'vitest';
import { calculateReturn } from '../src/index.js';

function baseInput(raw: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInputRaw {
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

describe('Wave 4 — Form 2441, Form 8863, Form 8962, Form 5329 & Pass 5 Ordering', () => {
  describe('Form 2441 (Child & Dependent Care Credit + Part III DCAP)', () => {
    it('TY 2025 vs TY 2026 rate schedule and DCAP cap ($5,000 vs $7,500) with Line 1e excess', () => {
      const makeCareReturn = (taxYear: 2025 | 2026, box10Cents: number, wagesCents: number) =>
        calculateReturn(
          baseInput({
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
                  box1WagesCents: cents(wagesCents),
                  box10DependentCareBenefitsCents: cents(box10Cents),
                },
                {
                  w2_ref: w2Ref('w2_sp'),
                  employer_ref: employerRef('emp_2'),
                  owner: 'SPOUSE',
                  box1WagesCents: cents(3_000_000),
                },
              ],
            },
            credits: {
              childCare2441: {
                providers: [
                  { care_provider_ref: careProviderRef('prov_1'), amountPaidCents: cents(900_000) },
                ],
                qualifyingPersons: [
                  { dep_ref: depRef('dep_1'), expensesPaidCents: cents(450_000) },
                  { dep_ref: depRef('dep_2'), expensesPaidCents: cents(450_000) },
                ],
              },
            },
          })
        );

      // MFJ AGI ~$81,000 ($50k + $30k + $1k taxable DCAP in 2025 vs $0 taxable DCAP in 2026)
      const r2025 = makeCareReturn(2025, 600_000, 5_000_000);
      expect(r2025.forms.form2441?.partIII.maxExclusionLimitDollars).toBe(5_000);
      expect(r2025.forms.form2441?.partIII.excludedDcapBenefitsLine25Dollars).toBe(5_000);
      expect(r2025.forms.form2441?.partIII.taxableDcapBenefitsLine26Dollars).toBe(1_000);
      expect(r2025.forms.f1040.line1eDependentCareBenefits).toBe(1_000);
      expect(r2025.forms.f1040.line1zTotalWages).toBe(81_000);
      // TY 2025 rate at $81k is 20% floor; 2 kids limit = $6,000 - $5,000 DCAP = $1,000 base
      expect(r2025.forms.form2441?.creditRateBps).toBe(2_000);
      expect(r2025.forms.form2441?.allowableBaseLine6Dollars).toBe(1_000);
      expect(r2025.forms.form2441?.allowableCreditLine11Dollars).toBe(200);
      expect(r2025.forms.schedule3.line2ChildDependentCareCreditDollars).toBe(200);

      // TY 2026: $7,500 DCAP cap -> $6,000 fully excluded, $0 taxable, 35% plateau (MFJ <= $150k)
      const r2026 = makeCareReturn(2026, 600_000, 5_000_000);
      expect(r2026.forms.form2441?.partIII.maxExclusionLimitDollars).toBe(7_500);
      expect(r2026.forms.form2441?.partIII.excludedDcapBenefitsLine25Dollars).toBe(6_000);
      expect(r2026.forms.f1040.line1eDependentCareBenefits).toBeUndefined();
      // Line 30: $6,000 limit - $6,000 excluded DCAP = $0 credit
      expect(r2026.forms.form2441?.limitAfterDcapLine30Dollars).toBe(0);
      expect(r2026.forms.form2441?.allowableCreditLine11Dollars).toBe(0);

      // TY 2026 credit plateau check with no DCAP at $100k MFJ (35%) and $154k MFJ (34%)
      const r2026Plateau = makeCareReturn(2026, 0, 7_000_000);
      expect(r2026Plateau.forms.form2441?.creditRateBps).toBe(3_500);
      expect(r2026Plateau.forms.form2441?.allowableBaseLine6Dollars).toBe(6_000);
      expect(r2026Plateau.forms.form2441?.allowableCreditLine11Dollars).toBe(2_100);

      const r2026Tier2 = makeCareReturn(2026, 0, 12_400_000);
      // MFJ AGI = $154,000 -> ($154k - $150k) / $4k = 1 step -> 34%
      expect(r2026Tier2.forms.form2441?.creditRateBps).toBe(3_400);
      expect(r2026Tier2.forms.form2441?.allowableCreditLine11Dollars).toBe(2_040);
    });

    it('enforces Part III Line 16/17 cap (Box 10 without expenses -> 100% taxable) and Line 30 anti-double-dip', () => {
      // Box 10 = $4,000 with NO qualifying expenses -> entire $4,000 taxable on Line 1e
      const noExpenses = calculateReturn(
        baseInput({
          taxYear: 2025,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(5_000_000),
                box10DependentCareBenefitsCents: cents(400_000),
              },
            ],
          },
        })
      );
      expect(noExpenses.forms.form2441?.partIII.excludedDcapBenefitsLine25Dollars).toBe(0);
      expect(noExpenses.forms.form2441?.partIII.taxableDcapBenefitsLine26Dollars).toBe(4_000);
      expect(noExpenses.forms.f1040.line1eDependentCareBenefits).toBe(4_000);
      expect(noExpenses.forms.f1040.line1zTotalWages).toBe(54_000);

      // Anti-double-dip: 2 kids, $5,000 DCAP, $5,000 total expenses -> $0 credit
      const doubleDipZero = calculateReturn(
        baseInput({
          taxYear: 2025,
          dependents: [
            { dep_ref: depRef('d1'), relationshipCd: 'CHILD', ageTierTaxYearEnd: 'under_17' },
            { dep_ref: depRef('d2'), relationshipCd: 'CHILD', ageTierTaxYearEnd: 'under_17' },
          ],
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(5_000_000),
                box10DependentCareBenefitsCents: cents(500_000),
              },
            ],
          },
          credits: {
            childCare2441: {
              providers: [{ care_provider_ref: careProviderRef('p1'), amountPaidCents: cents(500_000) }],
              qualifyingPersons: [
                { dep_ref: depRef('d1'), expensesPaidCents: cents(250_000) },
                { dep_ref: depRef('d2'), expensesPaidCents: cents(250_000) },
              ],
            },
          },
        })
      );
      expect(doubleDipZero.forms.form2441?.partIII.excludedDcapBenefitsLine25Dollars).toBe(5_000);
      expect(doubleDipZero.forms.form2441?.qualifiedExpensesDollars).toBe(0);
      expect(doubleDipZero.forms.form2441?.allowableCreditLine11Dollars).toBe(0);

      // 2 kids, $5,000 DCAP, $7,000 total expenses -> $2,000 out-of-pocket capped by $1,000 Line 30 limit
      const doubleDipCapped = calculateReturn(
        baseInput({
          taxYear: 2025,
          dependents: [
            { dep_ref: depRef('d1'), relationshipCd: 'CHILD', ageTierTaxYearEnd: 'under_17' },
            { dep_ref: depRef('d2'), relationshipCd: 'CHILD', ageTierTaxYearEnd: 'under_17' },
          ],
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(5_000_000),
                box10DependentCareBenefitsCents: cents(500_000),
              },
            ],
          },
          credits: {
            childCare2441: {
              providers: [{ care_provider_ref: careProviderRef('p1'), amountPaidCents: cents(700_000) }],
              qualifyingPersons: [
                { dep_ref: depRef('d1'), expensesPaidCents: cents(350_000) },
                { dep_ref: depRef('d2'), expensesPaidCents: cents(350_000) },
              ],
            },
          },
        })
      );
      expect(doubleDipCapped.forms.form2441?.limitAfterDcapLine30Dollars).toBe(1_000);
      expect(doubleDipCapped.forms.form2441?.qualifiedExpensesDollars).toBe(1_000);
      expect(doubleDipCapped.forms.form2441?.allowableCreditLine11Dollars).toBe(200);
    });

    it('applies deemed student/disabled income capped at 12 combined months assigned to lower-earning spouse first', () => {
      const res = calculateReturn(
        baseInput({
          taxYear: 2025,
          header: {
            filingStatus: 'MFJ',
            taxpayerAgeBand: '24_to_54',
            spouseAgeBand: '24_to_54',
          },
          dependents: [
            { dep_ref: depRef('d1'), relationshipCd: 'CHILD', ageTierTaxYearEnd: 'under_17' },
            { dep_ref: depRef('d2'), relationshipCd: 'CHILD', ageTierTaxYearEnd: 'under_17' },
          ],
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_tp'),
                employer_ref: employerRef('emp_1'),
                owner: 'TAXPAYER',
                box1WagesCents: cents(4_000_000),
              },
            ],
          },
          credits: {
            childCare2441: {
              providers: [{ care_provider_ref: careProviderRef('p1'), amountPaidCents: cents(600_000) }],
              qualifyingPersons: [
                { dep_ref: depRef('d1'), expensesPaidCents: cents(300_000) },
                { dep_ref: depRef('d2'), expensesPaidCents: cents(300_000) },
              ],
              taxpayerStudentOrDisabledMonths: 10,
              spouseStudentOrDisabledMonths: 12,
            },
          },
        })
      );
      // Lower-earning spouse gets all 12 months * $500 = $6,000; TP gets 0 deemed months
      expect(res.forms.form2441?.spouseEarnedIncomeDollars).toBe(6_000);
      expect(res.forms.form2441?.taxpayerEarnedIncomeDollars).toBe(40_000);
      expect(res.forms.form2441?.allowableBaseLine6Dollars).toBe(6_000);
    });
  });

  describe('Form 8863 (AOTC & LLC Education Credits)', () => {
    it('computes AOTC ($1,000 refundable Line 29 + $1,500 nonref Sch 3 Line 3), under-24 redirect, and LLC cap', () => {
      const aotcAndLlc = calculateReturn(
        baseInput({
          taxYear: 2025,
          header: {
            filingStatus: 'MFJ',
            taxpayerAgeBand: '24_to_54',
            spouseAgeBand: '24_to_54',
          },
          dependents: [
            {
              dep_ref: depRef('dep_stu'),
              relationshipCd: 'CHILD',
              ageTierTaxYearEnd: 'student_19_to_23',
              fullTimeStudentInd: true,
            },
          ],
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(10_000_000),
                box2FedTaxWithheldCents: cents(1_000_000),
              },
            ],
          },
          credits: {
            education8863: {
              form1098T: [
                {
                  f1098t_ref: f1098tRef('t1'),
                  school_ref: schoolRef('sch_1'),
                  studentRole: 'DEPENDENT',
                  dep_ref: depRef('dep_stu'),
                  box1PaymentsReceivedCents: cents(500_000),
                },
                {
                  f1098t_ref: f1098tRef('t2'),
                  school_ref: schoolRef('sch_2'),
                  studentRole: 'TAXPAYER',
                  box1PaymentsReceivedCents: cents(800_000),
                },
                {
                  f1098t_ref: f1098tRef('t3'),
                  school_ref: schoolRef('sch_2'),
                  studentRole: 'SPOUSE',
                  box1PaymentsReceivedCents: cents(700_000),
                },
              ],
              students: [
                {
                  studentRole: 'DEPENDENT',
                  dep_ref: depRef('dep_stu'),
                  f1098t_ref: f1098tRef('t1'),
                  creditType: 'AOTC',
                },
                {
                  studentRole: 'TAXPAYER',
                  f1098t_ref: f1098tRef('t2'),
                  creditType: 'LLC',
                },
                {
                  studentRole: 'SPOUSE',
                  f1098t_ref: f1098tRef('t3'),
                  creditType: 'LLC',
                },
              ],
            },
          },
        })
      );

      expect(aotcAndLlc.forms.form8863?.aotcClaimedCount).toBe(1);
      expect(aotcAndLlc.forms.form8863?.refundableAotcLine8Dollars).toBe(1_000);
      expect(aotcAndLlc.forms.f1040.line29AmericanOpportunityCredit).toBe(1_000);
      // LLC combined expenses $15,000 capped at $10,000 -> $2,000 credit
      expect(aotcAndLlc.forms.form8863?.llcQualifiedExpensesDollars).toBe(15_000);
      expect(aotcAndLlc.forms.form8863?.llcCreditAfterPhaseoutDollars).toBe(2_000);
      // Nonref total = $1,500 AOTC + $2,000 LLC = $3,500
      expect(aotcAndLlc.forms.form8863?.nonrefundableCreditLine19Dollars).toBe(3_500);
      expect(aotcAndLlc.forms.schedule3.line3EducationCreditsDollars).toBe(3_500);
      expect(aotcAndLlc.attachedForms).toContain('F8863');

      // Under-24 nonrefundable redirect puts full $2,500 in Sch 3 Line 3 and $0 in Line 29
      const under24 = calculateReturn(
        baseInput({
          taxYear: 2025,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '19_to_23' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(5_000_000),
              },
            ],
          },
          credits: {
            education8863: {
              form1098T: [
                {
                  f1098t_ref: f1098tRef('t1'),
                  school_ref: schoolRef('sch_1'),
                  studentRole: 'TAXPAYER',
                  box1PaymentsReceivedCents: cents(400_000),
                },
              ],
              students: [
                {
                  studentRole: 'TAXPAYER',
                  f1098t_ref: f1098tRef('t1'),
                  creditType: 'AOTC',
                  under24NonrefundableAppliesInd: true,
                },
              ],
            },
          },
        })
      );
      expect(under24.forms.form8863?.refundableAotcLine8Dollars).toBe(0);
      expect(under24.forms.form8863?.nonrefundableCreditLine19Dollars).toBe(2_500);
    });

    it('enforces MAGI phaseout, MFS disqualification, and TY 2026 OBBBA valid work-SSN rule', () => {
      // Single AGI $85,000 -> 50% phaseout ($80k-$90k) -> AOTC $1,250 ($500 ref / $750 nonref)
      const phased = calculateReturn(
        baseInput({
          taxYear: 2025,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(8_500_000),
              },
            ],
          },
          credits: {
            education8863: {
              form1098T: [
                {
                  f1098t_ref: f1098tRef('t1'),
                  school_ref: schoolRef('sch_1'),
                  studentRole: 'TAXPAYER',
                  box1PaymentsReceivedCents: cents(400_000),
                },
              ],
              students: [
                { studentRole: 'TAXPAYER', f1098t_ref: f1098tRef('t1'), creditType: 'AOTC' },
              ],
            },
          },
        })
      );
      expect(phased.forms.form8863?.refundableAotcLine8Dollars).toBe(500);
      expect(phased.forms.form8863?.nonrefundableCreditLine19Dollars).toBe(750);

      // MFS disallowed
      const mfs = calculateReturn(
        baseInput({
          taxYear: 2025,
          header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(5_000_000),
              },
            ],
          },
          credits: {
            education8863: {
              form1098T: [
                {
                  f1098t_ref: f1098tRef('t1'),
                  school_ref: schoolRef('sch_1'),
                  studentRole: 'TAXPAYER',
                  box1PaymentsReceivedCents: cents(400_000),
                },
              ],
              students: [
                { studentRole: 'TAXPAYER', f1098t_ref: f1098tRef('t1'), creditType: 'AOTC' },
              ],
            },
          },
        })
      );
      expect(mfs.forms.form8863?.students[0]?.disqualificationReason).toBe('MFS');
      expect(mfs.forms.form8863?.refundableAotcLine8Dollars).toBe(0);

      // Missing valid work SSN: allowed in TY 2025, disallowed in TY 2026 (OBBBA § 70606)
      const makeNoSsn = (taxYear: 2025 | 2026) =>
        calculateReturn(
          baseInput({
            taxYear,
            header: {
              filingStatus: 'SINGLE',
              taxpayerAgeBand: '24_to_54',
              taxpayerHasValidWorkSsnInd: false,
            },
            income: {
              w2: [
                {
                  w2_ref: w2Ref('w2_1'),
                  employer_ref: employerRef('emp_1'),
                  box1WagesCents: cents(5_000_000),
                },
              ],
            },
            credits: {
              education8863: {
                form1098T: [
                  {
                    f1098t_ref: f1098tRef('t1'),
                    school_ref: schoolRef('sch_1'),
                    studentRole: 'TAXPAYER',
                    box1PaymentsReceivedCents: cents(400_000),
                  },
                ],
                students: [
                  { studentRole: 'TAXPAYER', f1098t_ref: f1098tRef('t1'), creditType: 'AOTC' },
                ],
              },
            },
          })
        );
      expect(makeNoSsn(2025).forms.form8863?.refundableAotcLine8Dollars).toBe(1_000);
      expect(makeNoSsn(2026).forms.form8863?.students[0]?.disqualificationReason).toBe(
        'CLAIMANT_NO_VALID_WORK_SSN'
      );
      expect(makeNoSsn(2026).forms.form8863?.refundableAotcLine8Dollars).toBe(0);
    });
  });

  describe('Form 8962 (ACA PTC Reconciliation & Rev. Proc. 2014-41 SEHI <-> PTC Loop)', () => {
    it('computes TY 2025 net PTC -> Sch 3 Line 9 and Table 5 capped repayment -> Sch 2 Line 1a', () => {
      // TY 2025 Single, 48+DC FPL = $15,060. Income $30,104 -> 199.89% truncates to 199%
      const netPtc = calculateReturn(
        baseInput({
          taxYear: 2025,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(3_010_400),
              },
            ],
          },
          credits: {
            aca8962: {
              form1095A: [
                {
                  f1095a_ref: f1095aRef('a1'),
                  all12MonthsIdenticalInd: true,
                  annualEnrollmentPremiumCents: cents(720_000),
                  annualSlcspPremiumCents: cents(750_000),
                  annualAptcPaidCents: cents(500_000),
                },
              ],
            },
          },
        })
      );
      expect(netPtc.forms.form8962?.fplPercentageLine5).toBe(199);
      expect(netPtc.forms.form8962?.repaymentCapLine28Dollars).toBe(375);
      expect(netPtc.forms.form8962?.netPremiumTaxCreditLine26Dollars).toBeGreaterThan(0);
      expect(netPtc.forms.schedule3.line9NetPremiumTaxCreditDollars).toBe(
        netPtc.forms.form8962?.netPremiumTaxCreditLine26Dollars
      );
      expect(netPtc.forms.f1040.line31Schedule3Line15Payments).toBe(
        netPtc.forms.form8962?.netPremiumTaxCreditLine26Dollars
      );

      // TY 2025 excess APTC capped at $375 (Single, <200% FPL)
      const cappedRepay = calculateReturn(
        baseInput({
          taxYear: 2025,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(2_800_000),
              },
            ],
          },
          credits: {
            aca8962: {
              form1095A: [
                {
                  f1095a_ref: f1095aRef('a1'),
                  all12MonthsIdenticalInd: true,
                  annualEnrollmentPremiumCents: cents(200_000),
                  annualSlcspPremiumCents: cents(200_000),
                  annualAptcPaidCents: cents(500_000),
                },
              ],
            },
          },
        })
      );
      // $28,000 / $15,060 = 185% FPL -> Table 2 applicable figure 0.0140 -> $392 contrib -> $1,608 PTC -> $3,392 excess
      expect(cappedRepay.forms.form8962?.excessAptcLine27Dollars).toBe(3_392);
      expect(cappedRepay.forms.form8962?.repaymentCapLine28Dollars).toBe(375);
      expect(cappedRepay.forms.form8962?.excessAptcRepaymentLine29Dollars).toBe(375);
      expect(cappedRepay.forms.schedule2?.line1aExcessAptcRepaymentDollars).toBe(375);
      expect(cappedRepay.forms.f1040.line17Schedule2PartITax).toBe(375);

      // TY 2025 MFS at <200% FPL uses "Other" cap ($750)
      const mfsCap = calculateReturn(
        baseInput({
          taxYear: 2025,
          header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(2_800_000),
              },
            ],
          },
          credits: {
            aca8962: {
              form1095A: [
                {
                  f1095a_ref: f1095aRef('a1'),
                  all12MonthsIdenticalInd: true,
                  annualEnrollmentPremiumCents: cents(600_000),
                  annualSlcspPremiumCents: cents(600_000),
                  annualAptcPaidCents: cents(400_000),
                },
              ],
            },
          },
        })
      );
      expect(mfsCap.forms.form8962?.disqualificationReason).toBe('MFS_INELIGIBLE');
      expect(mfsCap.forms.form8962?.repaymentCapLine28Dollars).toBe(750);
      expect(mfsCap.forms.form8962?.excessAptcRepaymentLine29Dollars).toBe(750);
    });

    it('enforces TY 2026 400% FPL cliff with uncapped repayment and supports AK/HI FPL & monthly method', () => {
      // TY 2026 48+DC 1-person FPL = $15,650 -> 400% = $62,600; income $63,000 -> 402% cliff!
      const cliff = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(6_300_000),
              },
            ],
          },
          credits: {
            aca8962: {
              form1095A: [
                {
                  f1095a_ref: f1095aRef('a1'),
                  all12MonthsIdenticalInd: true,
                  annualEnrollmentPremiumCents: cents(900_000),
                  annualSlcspPremiumCents: cents(950_000),
                  annualAptcPaidCents: cents(420_000),
                },
              ],
            },
          },
        })
      );
      expect(cliff.forms.form8962?.fplPercentageLine5).toBe(401);
      expect(cliff.forms.form8962?.disqualificationReason).toBe('OVER_400_FPL_CLIFF');
      expect(cliff.forms.form8962?.repaymentCapLine28Dollars).toBeNull();
      expect(cliff.forms.form8962?.excessAptcRepaymentLine29Dollars).toBe(4_200);
      expect(cliff.forms.schedule2?.line1aExcessAptcRepaymentDollars).toBe(4_200);

      // Alaska FPL (2026 1-person = $19,550 -> 400% = $78,200) keeps $63,000 eligible!
      const alaska = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(6_300_000),
              },
            ],
          },
          credits: {
            aca8962: {
              povertyGuidelineRegion: 'ALASKA',
              form1095A: [
                {
                  f1095a_ref: f1095aRef('a1'),
                  all12MonthsIdenticalInd: true,
                  annualEnrollmentPremiumCents: cents(1_200_000),
                  annualSlcspPremiumCents: cents(1_250_000),
                  annualAptcPaidCents: cents(420_000),
                },
              ],
            },
          },
        })
      );
      expect(alaska.forms.form8962?.fplLine4Dollars).toBe(19_550);
      expect(alaska.forms.form8962?.eligible).toBe(true);
      expect(alaska.forms.form8962?.netPremiumTaxCreditLine26Dollars).toBeGreaterThan(0);

      // Monthly method skips ineligible rows cleanly
      const monthly = calculateReturn(
        baseInput({
          taxYear: 2025,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(3_012_000),
              },
            ],
          },
          credits: {
            aca8962: {
              form1095A: [
                {
                  f1095a_ref: f1095aRef('a1'),
                  monthlyRows: [
                    {
                      month: 1,
                      enrollmentPremiumCents: cents(60_000),
                      slcspPremiumCents: cents(60_000),
                      aptcPaidCents: cents(40_000),
                      ineligibleForPtcMonthInd: false,
                    },
                    {
                      month: 2,
                      enrollmentPremiumCents: cents(60_000),
                      slcspPremiumCents: cents(60_000),
                      aptcPaidCents: cents(40_000),
                      ineligibleForPtcMonthInd: true,
                    },
                  ],
                },
              ],
            },
          },
        })
      );
      expect(monthly.forms.form8962?.usedAnnualMethodLine11).toBe(false);
      // Month 2 ineligible -> only month 1 earns PTC
      expect(monthly.forms.form8962?.totalPtcLine24Dollars).toBeLessThan(600);
      expect(monthly.forms.form8962?.totalPtcLine24Dollars).toBeGreaterThan(0);
    });

    it('converges the Rev. Proc. 2014-41 SEHI <-> PTC bounded fixed-point loop within $1 in <= 10 iterations', () => {
      const res = calculateReturn(
        baseInput({
          taxYear: 2025,
          income: {
            scheduleC: [
              {
                biz_ref: bizRef('biz_1'),
                principalBusinessActivityCd: '541511',
                grossReceiptsCents: cents(4_500_000),
              },
            ],
          },
          credits: {
            aca8962: {
              marketplacePremiumsEligibleForSehiInd: true,
              form1095A: [
                {
                  f1095a_ref: f1095aRef('a1'),
                  all12MonthsIdenticalInd: true,
                  annualEnrollmentPremiumCents: cents(900_000),
                  annualSlcspPremiumCents: cents(950_000),
                  annualAptcPaidCents: cents(400_000),
                },
              ],
            },
          },
        })
      );
      const conv = res.forms.form8962?.sehiPtcConvergence;
      expect(conv).toBeDefined();
      expect(conv?.converged).toBe(true);
      expect(conv?.iterations).toBeLessThanOrEqual(10);
      expect(res.forms.schedule1?.line17SelfEmployedHealthInsuranceDollars).toBeGreaterThan(0);
      // SEHI + PTC should sum close to enrollment premium ($9,000) since net profit >> $9,000
      const sum =
        (res.forms.schedule1?.line17SelfEmployedHealthInsuranceDollars ?? 0) +
        (res.forms.form8962?.totalPtcLine24Dollars ?? 0);
      expect(Math.abs(sum - 9_000)).toBeLessThanOrEqual(2);
    });
  });

  describe('Form 5329 (Additional Taxes Parts I, III, IV, VII, IX)', () => {
    it('computes Parts I, III, IV, VII, IX and avoids double-counting explicit 1099-R slips', () => {
      const res = calculateReturn(
        baseInput({
          taxYear: 2025,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(6_000_000),
              },
            ],
            retirement1099R: [
              {
                f1099r_ref: f1099rRef('r1'),
                payer_ref: payerRef('p1'),
                box1GrossDistributionCents: cents(1_000_000),
                box2aTaxableAmountCents: cents(1_000_000),
                box7DistributionCodeTxt: '1',
                iraSepSimpleInd: true,
              },
              {
                f1099r_ref: f1099rRef('r2'),
                payer_ref: payerRef('p2'),
                box1GrossDistributionCents: cents(400_000),
                box2aTaxableAmountCents: cents(400_000),
                box7DistributionCodeTxt: 'S',
                iraSepSimpleInd: true,
              },
            ],
          },
          adjustments: {
            hsa: [
              {
                coverageType: 'SELF',
                monthsEligible: 12,
                directContributionsCents: cents(530_000), // $1,000 over TY 2025 $4,300 cap
              },
            ],
          },
          form5329: {
            computeEarlyDistributionTaxFrom1099RInd: true,
            partIEarlyDistributions: [
              {
                f1099r_ref: f1099rRef('r1'),
                earlyDistributionCents: cents(1_000_000),
                exceptionCode: '05',
                exceptionAmountCents: cents(400_000),
              },
            ],
            partIIIExcessTraditionalIra: {
              currentYearExcessOverrideCents: cents(50_000),
            },
            partIVExcessRothIra: {
              priorYearExcessCents: cents(100_000),
              withdrawnOrAbsorbedCents: cents(50_000),
            },
            partVIIExcessHsa: {},
            partIXMissedRmd: {
              requiredMinimumDistributionCents: cents(200_000),
              actualDistributionCents: cents(100_000),
              timelyCorrectedWithinWindowInd: true,
            },
          },
        })
      );

      const f5329 = res.forms.form5329!;
      // r1 explicit: ($10,000 - $4,000) * 10% = $600; r2 derived: $4,000 * 25% = $1,000 -> total $1,600
      expect(f5329.partITaxLine4Dollars).toBe(1_600);
      // Part III: $500 * 6% = $30
      expect(f5329.partIIIExcessTraditionalIraTaxLine17Dollars).toBe(30);
      // Part IV: ($1,000 - $500) * 6% = $30
      expect(f5329.partIVExcessRothIraTaxLine25Dollars).toBe(30);
      // Part VII: auto picks up Form 8889 excess $1,000 * 6% = $60
      expect(f5329.partVIIExcessHsaTaxLine49Dollars).toBe(60);
      // Part IX: $1,000 shortfall * 10% timely corrected = $100
      expect(f5329.partIXMissedRmdShortfallDollars).toBe(1_000);
      expect(f5329.partIXMissedRmdTaxLine55Dollars).toBe(100);
      expect(f5329.totalAdditionalTaxLine8Dollars).toBe(1_820);
      expect(res.forms.schedule2?.line8AdditionalTaxPlansDollars).toBe(1_820);
      expect(res.forms.f1040.line23OtherTaxes).toBe(1_820);
      expect(res.attachedForms).toContain('F5329');
    });

    it('supports Part IX reasonable-cause waiver reducing missed RMD tax to $0 while keeping Form 5329 attached', () => {
      const res = calculateReturn(
        baseInput({
          taxYear: 2026,
          form5329: {
            partIXMissedRmd: {
              requiredMinimumDistributionCents: cents(300_000),
              actualDistributionCents: cents(100_000),
              reasonableCauseWaiverRequestedInd: true,
            },
          },
        })
      );
      expect(res.forms.form5329?.isAttached).toBe(true);
      expect(res.forms.form5329?.reasonableCauseWaiverRequested).toBe(true);
      expect(res.forms.form5329?.partIXMissedRmdTaxLine55Dollars).toBe(0);
      expect(res.attachedForms).toContain('F5329');
    });
  });

  describe('Unified Pass 5 Credit Limit Ordering', () => {
    it('applies Form 1116 -> Form 2441 -> Form 8863 nonref -> Form 8880 -> Schedule 8812', () => {
      const res = calculateReturn(
        baseInput({
          taxYear: 2025,
          header: {
            filingStatus: 'SINGLE',
            taxpayerAgeBand: '24_to_54',
          },
          dependents: [
            {
              dep_ref: depRef('d1'),
              relationshipCd: 'CHILD',
              ageTierTaxYearEnd: 'under_17',
            },
          ],
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(2_600_000),
                box12: [{ code: 'D', amountCents: cents(200_000) }],
              },
            ],
          },
          credits: {
            childCare2441: {
              providers: [{ care_provider_ref: careProviderRef('p1'), amountPaidCents: cents(300_000) }],
              qualifyingPersons: [{ dep_ref: depRef('d1'), expensesPaidCents: cents(300_000) }],
            },
            education8863: {
              form1098T: [
                {
                  f1098t_ref: f1098tRef('t1'),
                  school_ref: schoolRef('sch_1'),
                  studentRole: 'TAXPAYER',
                  box1PaymentsReceivedCents: cents(400_000),
                },
              ],
              students: [
                {
                  studentRole: 'TAXPAYER',
                  f1098t_ref: f1098tRef('t1'),
                  creditType: 'AOTC',
                },
              ],
            },
          },
        })
      );

      // Single $26,000 - $15,750 std ded = $10,250 taxable -> ~$1,028 regular tax
      // Form 2441 takes priority first, then Form 8863 nonref consumes remaining tax, leaving $0 for Form 8880 and CTC (pushing CTC to ACTC!)
      const line18 = res.forms.f1040.line18TaxPlusSchedule2!;
      const c2441 = res.forms.form2441!.allowableCreditLine11Dollars;
      const c8863 = res.forms.form8863!.nonrefundableCreditLine19Dollars;
      const c8880 = res.forms.form8880?.allowableCreditLine12Dollars ?? 0;
      expect(c2441).toBeGreaterThan(0);
      expect(c2441).toBeLessThanOrEqual(line18);
      expect(c2441 + c8863 + c8880).toBe(line18);
      expect(res.forms.f1040.line22TaxAfterCredits).toBe(0);
      expect(res.forms.f1040.line19ChildTaxCredit).toBe(0);
      expect(res.forms.f1040.line28AdditionalChildTaxCredit).toBeGreaterThan(0);
    });
  });
});
