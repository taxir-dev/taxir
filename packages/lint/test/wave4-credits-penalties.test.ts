import {
  SCHEMA_VERSION,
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
  type TaxIRReturnInput,
} from '@taxir/core';
import { TaxIRReturnInputSchema } from '@taxir/core';
import { describe, expect, it } from 'vitest';
import { explainIrsReject, lintReturn } from '../src/index.js';

function parse(raw: Record<string, unknown>): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    taxYear: 2026,
    header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
    income: { w2: [] },
    ...raw,
  });
}

describe('Wave 4 lint rules (Forms 2441, 8863, 8962, 5329)', () => {
  it('allows Form 1095-A / Form 8962 Parts I–III and narrows ERR_ACA_8962_UNSUPPORTED to Part IV/V', () => {
    const allowed = parse({
      scopeTriggers: {
        hasForm1095A: true,
        receivedMarketplaceAptc: true,
        claimsPremiumTaxCredit: true,
      },
      credits: {
        aca8962: {
          form1095A: [
            {
              f1095a_ref: f1095aRef('a1'),
              all12MonthsIdenticalInd: true,
              annualEnrollmentPremiumCents: cents(600_000),
              annualSlcspPremiumCents: 0,
              annualAptcPaidCents: cents(300_000),
            },
          ],
        },
      },
    });
    const allowedReport = lintReturn(allowed);
    expect(allowedReport.hardBlocked).toBe(false);
    expect(allowedReport.blockedCodes).not.toContain('ERR_ACA_8962_UNSUPPORTED');
    expect(allowedReport.findings.map((f) => f.code)).toContain('WARN_FORM_8962_MISSING_SLCSP');
    expect(allowedReport.findings.map((f) => f.code)).toContain(
      'INFO_FORM_8962_TY2026_CLIFF_FULL_REPAYMENT'
    );

    const partIV = parse({
      credits: { aca8962: { hasSharedPolicyAllocationPartIVInd: true } },
    });
    expect(lintReturn(partIV).blockedCodes).toContain('ERR_ACA_8962_UNSUPPORTED');

    const partV = parse({
      scopeTriggers: { electsForm8962MarriageAltCalc: true },
    });
    expect(lintReturn(partV).blockedCodes).toContain('ERR_ACA_8962_UNSUPPORTED');
  });

  it('emits Form 2441 advisories and no longer blocks W-2 Box 10 or promoted triggers', () => {
    const input = parse({
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('e1'),
            box1WagesCents: cents(5_000_000),
            box10DependentCareBenefitsCents: cents(300_000),
          },
        ],
      },
      scopeTriggers: {
        hasForm2441ChildCareCredit: true,
        hasForm8863EducationCredits: true,
        hasForm5329AdditionalTax: true,
      },
      credits: {
        childCare2441: {
          providers: [
            {
              care_provider_ref: careProviderRef('p1'),
              amountPaidCents: cents(300_000),
              providerIdFurnishedInd: false,
            },
          ],
        },
      },
    });
    const report = lintReturn(input);
    expect(report.hardBlocked).toBe(false);
    const codes = report.findings.map((f) => f.code);
    expect(codes).toContain('WARN_FORM_2441_DCAP_WITHOUT_EXPENSES');
    expect(codes).toContain('WARN_FORM_2441_PROVIDER_ID_MISSING');
  });

  it('emits Form 8863 duplicate, disqualified (TY 2026 missing SSN), and deduplicated Form 8867 warning', () => {
    const input = parse({
      taxYear: 2026,
      header: {
        filingStatus: 'HOH',
        taxpayerAgeBand: '24_to_54',
        taxpayerHasValidWorkSsnInd: true,
      },
      dependents: [
        { dep_ref: depRef('d1'), relationshipCd: 'CHILD', ageTierTaxYearEnd: 'under_17' },
        {
          dep_ref: depRef('d2'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'student_19_to_23',
          hasValidWorkSsnInd: false,
        },
      ],
      credits: {
        education8863: {
          form1098T: [
            {
              f1098t_ref: f1098tRef('t1'),
              school_ref: schoolRef('s1'),
              studentRole: 'DEPENDENT',
              dep_ref: depRef('d1'),
              box1PaymentsReceivedCents: cents(400_000),
            },
          ],
          students: [
            {
              studentRole: 'DEPENDENT',
              dep_ref: depRef('d1'),
              f1098t_ref: f1098tRef('t1'),
              creditType: 'AOTC',
            },
            {
              studentRole: 'DEPENDENT',
              dep_ref: depRef('d1'),
              creditType: 'LLC',
            },
            {
              studentRole: 'DEPENDENT',
              dep_ref: depRef('d2'),
              school_ref: schoolRef('s1'),
              creditType: 'AOTC',
            },
          ],
        },
      },
    });
    const report = lintReturn(input);
    const codes = report.findings.map((f) => f.code);
    expect(codes).toContain('WARN_FORM_8863_DUPLICATE_STUDENT_CREDIT');
    expect(codes).toContain('INFO_FORM_8863_STUDENT_DISQUALIFIED');
    // WARN_FORM_8867_DUE_DILIGENCE_REQUIRED should appear ONCE even with HOH + dependents + AOTC
    expect(codes.filter((c) => c === 'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED')).toHaveLength(1);
  });

  it('coordinates Form 5329 with HSA excess and 1099-R penalty rules and emits RMD waiver info', () => {
    const input = parse({
      income: {
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r1'),
            payer_ref: payerRef('p1'),
            box1GrossDistributionCents: cents(500_000),
            box2aTaxableAmountCents: cents(500_000),
            box7DistributionCodeTxt: '1',
            iraSepSimpleInd: true,
          },
        ],
      },
      adjustments: {
        hsa: [
          {
            coverageType: 'SELF',
            monthsEligible: 12,
            directContributionsCents: cents(600_000),
          },
        ],
      },
      form5329: {
        computeEarlyDistributionTaxFrom1099RInd: true,
        partIEarlyDistributions: [
          {
            f1099r_ref: f1099rRef('r1'),
            earlyDistributionCents: cents(500_000),
          },
        ],
        partVIIExcessHsa: {},
        partIXMissedRmd: {
          requiredMinimumDistributionCents: cents(100_000),
          actualDistributionCents: 0,
          reasonableCauseWaiverRequestedInd: true,
        },
      },
    });
    const report = lintReturn(input);
    const codes = report.findings.map((f) => f.code);
    expect(codes).not.toContain('ERR_HSA_EXCESS_CONTRIBUTION');
    expect(codes).not.toContain('ERR_1099R_PENALTY_FORM5329_REQUIRED');
    expect(codes).toContain('INFO_FORM_5329_ADDITIONAL_TAX_APPLIED');
    expect(codes).toContain('INFO_FORM_5329_RMD_WAIVER_STATEMENT_REQUIRED');
  });

  it('updates F8962-070 reject remediation hint for Parts I–III support', () => {
    const info = explainIrsReject('F8962-070');
    expect(info?.remediationHint).toContain('Parts I–III');
    expect(info?.remediationHint).toContain('Part IV');
  });
});
