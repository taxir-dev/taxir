import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  cents,
  employerRef,
  payerRef,
  w2Ref,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { lintReturn } from '../src/index.js';

function makeBaseReturn(overrides: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    taxYear: 2026,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      ...overrides.header,
    },
    income: {
      w2: [
        {
          w2_ref: w2Ref('w2_1'),
          employer_ref: employerRef('emp_1'),
          box1WagesCents: cents(8_500_000),
          box2FedTaxWithheldCents: cents(1_100_000),
        },
      ],
      interest1099: [],
      dividends1099: [],
      ...overrides.income,
    },
    ...overrides,
  });
}

describe('@taxir/lint FBAR, Excess SS, Hydration, Box Consistency & Statutory Advisories', () => {
  it('emits non-blocking WARN_FBAR_REQUIRED on flags or max value > $10,000.00 boundary', () => {
    const atExactLimit = lintReturn(
      makeBaseReturn({
        scheduleB: { maxAggregateForeignAccountValueCents: cents(1_000_000) },
      })
    );
    expect(atExactLimit.findings).toEqual([]);
    expect(atExactLimit.passed).toBe(true);

    for (const scheduleB of [
      { maxAggregateForeignAccountValueCents: cents(1_000_001) },
      { hasForeignAccounts: true },
      { fbarFilingRequiredInd: true },
    ]) {
      const report = lintReturn(makeBaseReturn({ scheduleB }));
      expect(report.passed).toBe(true);
      expect(report.hardBlocked).toBe(false);
      expect(report.findings.map((f) => f.code)).toEqual(['WARN_FBAR_REQUIRED']);
      expect(report.findings[0]?.severity).toBe('WARNING');
    }
  });

  it('detects WARN_SINGLE_EMPLOYER_EXCESS_SS for 2025 & 2026 without computed and ignores multi-employer / cross-owner excess', () => {
    // 2025 boundary: 1,091,820 cents ok, 1,091,821 cents triggers warning
    const ok2025 = lintReturn(
      makeBaseReturn({
        taxYear: 2025,
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(18_000_000),
              box3SsWagesCents: cents(17_610_000),
              box4SsTaxWithheldCents: cents(1_091_820),
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      })
    );
    expect(ok2025.findings).toEqual([]);

    const excess2025 = lintReturn(
      makeBaseReturn({
        taxYear: 2025,
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(18_000_000),
              box3SsWagesCents: cents(17_610_000),
              box4SsTaxWithheldCents: cents(1_091_821),
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      })
    );
    expect(excess2025.passed).toBe(true);
    expect(excess2025.hardBlocked).toBe(false);
    expect(excess2025.findings.map((f) => f.code)).toEqual(['WARN_SINGLE_EMPLOYER_EXCESS_SS']);

    // 2026 boundary: 1,143,900 ok across two slips from same employer vs 1,143,901 triggers warning
    const ok2026 = lintReturn(
      makeBaseReturn({
        taxYear: 2026,
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(10_000_000),
              box3SsWagesCents: cents(10_000_000),
              box4SsTaxWithheldCents: cents(620_000),
            },
            {
              w2_ref: w2Ref('w2_2'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(8_450_000),
              box3SsWagesCents: cents(8_450_000),
              box4SsTaxWithheldCents: cents(523_900),
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      })
    );
    expect(ok2026.findings).toEqual([]);

    const excess2026SingleEmpMultiSlip = lintReturn(
      makeBaseReturn({
        taxYear: 2026,
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(10_000_000),
              box3SsWagesCents: cents(10_000_000),
              box4SsTaxWithheldCents: cents(620_000),
            },
            {
              w2_ref: w2Ref('w2_2'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(8_450_000),
              box3SsWagesCents: cents(8_450_000),
              box4SsTaxWithheldCents: cents(523_901),
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      })
    );
    expect(excess2026SingleEmpMultiSlip.passed).toBe(true);
    expect(excess2026SingleEmpMultiSlip.findings.map((f) => f.code)).toEqual([
      'WARN_SINGLE_EMPLOYER_EXCESS_SS',
    ]);
    expect(excess2026SingleEmpMultiSlip.findings[0]?.pointers).toEqual([
      '/income/w2/0/box4SsTaxWithheldCents',
      '/income/w2/1/box4SsTaxWithheldCents',
    ]);

    // Two distinct employer_refs each <= cap, combined > cap -> refundable on Sch 3 Line 11, no warning
    const multiEmployer = lintReturn(
      makeBaseReturn({
        taxYear: 2026,
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(15_000_000),
              box3SsWagesCents: cents(15_000_000),
              box4SsTaxWithheldCents: cents(930_000),
            },
            {
              w2_ref: w2Ref('w2_2'),
              employer_ref: employerRef('emp_2'),
              box1WagesCents: cents(15_000_000),
              box3SsWagesCents: cents(15_000_000),
              box4SsTaxWithheldCents: cents(930_000),
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      })
    );
    expect(multiEmployer.findings).toEqual([]);

    // MFJ taxpayer + spouse at same employer_ref each <= cap -> no warning
    const mfjSameEmployer = lintReturn(
      makeBaseReturn({
        taxYear: 2026,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              owner: 'TAXPAYER',
              box1WagesCents: cents(15_000_000),
              box3SsWagesCents: cents(15_000_000),
              box4SsTaxWithheldCents: cents(930_000),
            },
            {
              w2_ref: w2Ref('w2_2'),
              employer_ref: employerRef('emp_1'),
              owner: 'SPOUSE',
              box1WagesCents: cents(15_000_000),
              box3SsWagesCents: cents(15_000_000),
              box4SsTaxWithheldCents: cents(930_000),
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      })
    );
    expect(mfjSameEmployer.findings).toEqual([]);
  });

  it('emits WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED when 1099-INT or 1099-DIV Box 4 > 0', () => {
    const noWithholding = lintReturn(
      makeBaseReturn({
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(8_500_000) }],
          interest1099: [{ payer_ref: payerRef('p_1'), box1InterestIncomeCents: cents(100_000), box4FedTaxWithheldCents: cents(0) }],
          dividends1099: [{ payer_ref: payerRef('p_2'), box1aOrdinaryDividendsCents: cents(100_000), box4FedTaxWithheldCents: cents(0) }],
        },
      })
    );
    expect(noWithholding.findings).toEqual([]);

    const withWithholding = lintReturn(
      makeBaseReturn({
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(8_500_000) }],
          interest1099: [{ payer_ref: payerRef('p_1'), box1InterestIncomeCents: cents(100_000), box4FedTaxWithheldCents: cents(24_000) }],
          dividends1099: [{ payer_ref: payerRef('p_2'), box1aOrdinaryDividendsCents: cents(100_000), box4FedTaxWithheldCents: cents(15_000) }],
        },
      })
    );
    expect(withWithholding.passed).toBe(true);
    expect(withWithholding.findings.map((f) => f.code)).toEqual([
      'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED',
    ]);
    expect(withWithholding.findings[0]?.pointers).toEqual([
      '/income/interest1099/0/box4FedTaxWithheldCents',
      '/income/dividends1099/0/box4FedTaxWithheldCents',
    ]);
  });

  it('validates ERR_W2_BOX_CONSISTENCY including 100-cent tolerance, Box 7 tips, and $200k+ Additional Medicare Tax', () => {
    // Box 4 > 0 with Box 3 + Box 7 === 0
    const ssZeroBase = lintReturn(
      makeBaseReturn({
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(8_500_000),
              box4SsTaxWithheldCents: cents(100),
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      })
    );
    expect(ssZeroBase.passed).toBe(false);
    expect(ssZeroBase.hardBlocked).toBe(false);
    expect(ssZeroBase.findings.map((f) => f.code)).toEqual(['ERR_W2_BOX_CONSISTENCY']);

    // Box 6 > 0 with Box 5 === 0
    const medZeroBase = lintReturn(
      makeBaseReturn({
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(8_500_000),
              box6MedicareTaxWithheldCents: cents(100),
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      })
    );
    expect(medZeroBase.passed).toBe(false);
    expect(medZeroBase.findings.map((f) => f.code)).toEqual(['ERR_W2_BOX_CONSISTENCY']);

    // Box 7 SS tips combined with Box 3 wages + exact 100-cent tolerance boundary
    const ssToleranceOk = lintReturn(
      makeBaseReturn({
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(10_000_000),
              box3SsWagesCents: cents(8_000_000),
              box7SsTipsCents: cents(2_000_000),
              box4SsTaxWithheldCents: cents(620_100), // 620,000 + 100 tolerance
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      })
    );
    expect(ssToleranceOk.findings).toEqual([]);

    const ssOverTolerance = lintReturn(
      makeBaseReturn({
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(10_000_000),
              box3SsWagesCents: cents(8_000_000),
              box7SsTipsCents: cents(2_000_000),
              box4SsTaxWithheldCents: cents(620_101), // 101 cents over
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      })
    );
    expect(ssOverTolerance.passed).toBe(false);
    expect(ssOverTolerance.findings.map((f) => f.code)).toEqual(['ERR_W2_BOX_CONSISTENCY']);

    // High-earner $300k Box 5 Medicare wages: 1.45% * 300k + 0.9% * 100k = $5,250.00 (525,000 cents)
    const highEarnerMedicareOk = lintReturn(
      makeBaseReturn({
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(30_000_000),
              box5MedicareWagesCents: cents(30_000_000),
              box6MedicareTaxWithheldCents: cents(525_100), // 525,000 + 100 tolerance
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      })
    );
    expect(highEarnerMedicareOk.findings).toEqual([]);

    const highEarnerMedicareErr = lintReturn(
      makeBaseReturn({
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(30_000_000),
              box5MedicareWagesCents: cents(30_000_000),
              box6MedicareTaxWithheldCents: cents(525_101),
            },
          ],
          interest1099: [],
          dividends1099: [],
        },
      })
    );
    expect(highEarnerMedicareErr.passed).toBe(false);
    expect(highEarnerMedicareErr.findings.map((f) => f.code)).toEqual(['ERR_W2_BOX_CONSISTENCY']);
  });

  it('enforces ERR_DIV_QUALIFIED_EXCEEDS_ORDINARY when Box 1b > Box 1a', () => {
    const equalOk = lintReturn(
      makeBaseReturn({
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(8_500_000) }],
          interest1099: [],
          dividends1099: [
            {
              payer_ref: payerRef('p_1'),
              box1aOrdinaryDividendsCents: cents(100_000),
              box1bQualifiedDividendsCents: cents(100_000),
            },
          ],
        },
      })
    );
    expect(equalOk.findings).toEqual([]);

    const exceedsErr = lintReturn(
      makeBaseReturn({
        income: {
          w2: [{ w2_ref: w2Ref('w2_1'), employer_ref: employerRef('emp_1'), box1WagesCents: cents(8_500_000) }],
          interest1099: [],
          dividends1099: [
            {
              payer_ref: payerRef('p_1'),
              box1aOrdinaryDividendsCents: cents(100_000),
              box1bQualifiedDividendsCents: cents(100_001),
            },
          ],
        },
      })
    );
    expect(exceedsErr.passed).toBe(false);
    expect(exceedsErr.hardBlocked).toBe(false);
    expect(exceedsErr.findings.map((f) => f.code)).toEqual(['ERR_DIV_QUALIFIED_EXCEEDS_ORDINARY']);
  });

  it('enforces ERR_LINE12F_ATTESTATION_REQUIRED when Line 12f charity > $0 without attestation', () => {
    const zeroOk = lintReturn(
      makeBaseReturn({
        deductions: {
          method: 'STANDARD',
          nonItemizerCashCharitableContributionsCents: cents(0),
          qualifyingPublicCharityCashOnlyAttested: false,
        },
      })
    );
    expect(zeroOk.findings).toEqual([]);

    const unattestedErr = lintReturn(
      makeBaseReturn({
        deductions: {
          method: 'STANDARD',
          nonItemizerCashCharitableContributionsCents: cents(50_000),
          qualifyingPublicCharityCashOnlyAttested: false,
        },
      })
    );
    expect(unattestedErr.passed).toBe(false);
    expect(unattestedErr.hardBlocked).toBe(false);
    expect(unattestedErr.findings.map((f) => f.code)).toEqual(['ERR_LINE12F_ATTESTATION_REQUIRED']);

    const attestedOk = lintReturn(
      makeBaseReturn({
        deductions: {
          method: 'STANDARD',
          nonItemizerCashCharitableContributionsCents: cents(50_000),
          qualifyingPublicCharityCashOnlyAttested: true,
        },
      })
    );
    expect(attestedOk.passed).toBe(true);
    expect(attestedOk.findings).toEqual([]);
  });

  it('emits informational INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED without failing passed', () => {
    const mfsSpouseItemizes = lintReturn(
      makeBaseReturn({
        header: {
          filingStatus: 'MFS',
          taxpayerAgeBand: '24_to_54',
          spouseItemizes: true,
        },
      })
    );
    expect(mfsSpouseItemizes.passed).toBe(true);
    expect(mfsSpouseItemizes.hardBlocked).toBe(false);
    expect(mfsSpouseItemizes.findings.map((f) => f.code)).toEqual([
      'INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED',
    ]);
    expect(mfsSpouseItemizes.findings[0]?.severity).toBe('INFO');

    const mfsSpouseStd = lintReturn(
      makeBaseReturn({
        header: {
          filingStatus: 'MFS',
          taxpayerAgeBand: '24_to_54',
          spouseItemizes: false,
        },
      })
    );
    expect(mfsSpouseStd.findings).toEqual([]);

    const singleSpouseItemizesFlagIgnored = lintReturn(
      makeBaseReturn({
        header: {
          filingStatus: 'SINGLE',
          taxpayerAgeBand: '24_to_54',
          spouseItemizes: true,
        },
      })
    );
    expect(singleSpouseItemizesFlagIgnored.findings).toEqual([]);
  });
});
