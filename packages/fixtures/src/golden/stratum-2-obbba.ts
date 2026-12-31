import {
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  cents,
  employerRef,
  getRuleset,
  minCents,
  multiplyCentsByRateBps,
  rateBps,
  w2Ref,
  wholeDollars,
  type ComputedPass3DeductionsTier1,
  type ComputedSchedule1APartVTier1,
  type ComputedScheduleATier1,
  type OwnerRole,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
  type TaxYear,
  type WholeDollars,
} from '@taxir/core';

/** Expected `$0`-tolerance snapshot for a Stratum 2 OBBBA deduction golden return. */
export interface Stratum2ExpectedSnapshot {
  readonly scheduleA: ComputedScheduleATier1;
  readonly schedule1APartV: ComputedSchedule1APartVTier1;
  readonly pass3: ComputedPass3DeductionsTier1;
  readonly expectedLintCodes: readonly string[];
}

/** Curated Stratum 2 OBBBA golden return (Schedule A, Schedule 1-A Part V, Pass 3). */
export interface Stratum2GoldenCase {
  readonly id: string;
  readonly stratum: 2;
  readonly isPrimary: boolean;
  readonly taxYear: TaxYear;
  readonly title: string;
  readonly description: string;
  readonly authorityCitation: string;
  readonly input: TaxIRReturnInput;
  readonly agiDollars: WholeDollars;
  readonly magiDollars: WholeDollars;
  readonly form2555ExcludedDollars?: WholeDollars;
  readonly expected: Stratum2ExpectedSnapshot;
}

function parseInput(raw: TaxIRReturnInputRaw): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    ...raw,
  });
}

function makeConsistentW2(params: {
  readonly taxYear: TaxYear;
  readonly w2_ref: string;
  readonly employer_ref: string;
  readonly owner?: OwnerRole;
  readonly wagesCents: number;
  readonly fedWithheldCents: number;
}) {
  const ruleset = getRuleset(params.taxYear);
  const wages = cents(params.wagesCents);
  const oasdiCapCents = cents(ruleset.payroll.oasdiWageBaseDollars.value * 100);
  const ssWages = minCents(wages, oasdiCapCents);
  const ssTax = multiplyCentsByRateBps(ssWages, rateBps(620));
  const medTax = multiplyCentsByRateBps(wages, rateBps(145));

  return {
    w2_ref: w2Ref(params.w2_ref),
    employer_ref: employerRef(params.employer_ref),
    owner: params.owner ?? ('TAXPAYER' as const),
    box1WagesCents: wages,
    box2FedTaxWithheldCents: cents(params.fedWithheldCents),
    box3SsWagesCents: ssWages,
    box4SsTaxWithheldCents: ssTax,
    box5MedicareWagesCents: wages,
    box6MedicareTaxWithheldCents: medTax,
  };
}

function makeScheduleAExpected(fields: {
  readonly isAttached: boolean;
  readonly deductibleMedicalDollars?: number;
  readonly totalSaltPaidDollars?: number;
  readonly effectiveSaltCapDollars: number;
  readonly deductibleSaltDollars?: number;
  readonly deductibleInterestDollars?: number;
  readonly charitableFloorDollars?: number;
  readonly charitableCurrentYearAllowedDollars?: number;
  readonly charitableCarryoverPre2026UsedDollars?: number;
  readonly deductibleCharitableDollars?: number;
  readonly charitableCarryforwardDollars?: number;
  readonly otherItemizedDollars?: number;
  readonly otherwiseAllowableItemizedDollars: number;
  readonly sec68ReductionDollars?: number;
  readonly finalItemizedDeductionsDollars: number;
}): ComputedScheduleATier1 {
  return {
    isAttached: fields.isAttached,
    deductibleMedicalDollars: wholeDollars(fields.deductibleMedicalDollars ?? 0),
    totalSaltPaidDollars: wholeDollars(fields.totalSaltPaidDollars ?? 0),
    effectiveSaltCapDollars: wholeDollars(fields.effectiveSaltCapDollars),
    deductibleSaltDollars: wholeDollars(fields.deductibleSaltDollars ?? 0),
    deductibleInterestDollars: wholeDollars(fields.deductibleInterestDollars ?? 0),
    charitableFloorDollars: wholeDollars(fields.charitableFloorDollars ?? 0),
    charitableCurrentYearAllowedDollars: wholeDollars(
      fields.charitableCurrentYearAllowedDollars ?? 0
    ),
    charitableCarryoverPre2026UsedDollars: wholeDollars(
      fields.charitableCarryoverPre2026UsedDollars ?? 0
    ),
    deductibleCharitableDollars: wholeDollars(fields.deductibleCharitableDollars ?? 0),
    charitableCarryforwardDollars: wholeDollars(fields.charitableCarryforwardDollars ?? 0),
    otherItemizedDollars: wholeDollars(fields.otherItemizedDollars ?? 0),
    otherwiseAllowableItemizedDollars: wholeDollars(fields.otherwiseAllowableItemizedDollars),
    sec68ReductionDollars: wholeDollars(fields.sec68ReductionDollars ?? 0),
    finalItemizedDeductionsDollars: wholeDollars(fields.finalItemizedDeductionsDollars),
  };
}

function makeSeniorExpected(fields: {
  readonly isAttached: boolean;
  readonly qualifyingIndividualsCount: number;
  readonly grossSeniorDeductionDollars: number;
  readonly magiUsedDollars: number;
  readonly phaseoutReductionDollars?: number;
  readonly allowableSeniorDeductionDollars: number;
}): ComputedSchedule1APartVTier1 {
  return {
    isAttached: fields.isAttached,
    qualifyingIndividualsCount: fields.qualifyingIndividualsCount,
    grossSeniorDeductionDollars: wholeDollars(fields.grossSeniorDeductionDollars),
    magiUsedDollars: wholeDollars(fields.magiUsedDollars),
    phaseoutReductionDollars: wholeDollars(fields.phaseoutReductionDollars ?? 0),
    allowableSeniorDeductionDollars: wholeDollars(fields.allowableSeniorDeductionDollars),
  };
}

function makePass3Expected(fields: {
  readonly selectedMethod: 'STANDARD' | 'ITEMIZED';
  readonly standardDeductionDollars: number;
  readonly line12eDeductionDollars: number;
  readonly line12fNonItemizerCharitableDollars?: number;
  readonly line13aSchedule1APartVDollars: number;
  readonly line13bQbiDeductionDollars?: number;
  readonly line14TotalDeductionsDollars: number;
  readonly scheduleA: ComputedScheduleATier1;
  readonly schedule1APartV: ComputedSchedule1APartVTier1;
  readonly iterations?: number;
  readonly converged?: boolean;
}): ComputedPass3DeductionsTier1 {
  return {
    selectedMethod: fields.selectedMethod,
    standardDeductionDollars: wholeDollars(fields.standardDeductionDollars),
    line12eDeductionDollars: wholeDollars(fields.line12eDeductionDollars),
    line12fNonItemizerCharitableDollars: wholeDollars(
      fields.line12fNonItemizerCharitableDollars ?? 0
    ),
    line13aSchedule1APartVDollars: wholeDollars(fields.line13aSchedule1APartVDollars),
    line13aSchedule1ATotalDollars: wholeDollars(fields.line13aSchedule1APartVDollars),
    line13bQbiDeductionDollars: wholeDollars(fields.line13bQbiDeductionDollars ?? 0),
    line14TotalDeductionsDollars: wholeDollars(fields.line14TotalDeductionsDollars),
    scheduleA: fields.scheduleA,
    schedule1APartV: fields.schedule1APartV,
    convergence: {
      iterations: fields.iterations ?? 1,
      converged: fields.converged ?? true,
      maxIterations: 10,
    },
  };
}

/**
 * All 12 curated Primary Stratum 2 OBBBA TY 2026 Golden Synthetic Returns
 * (`docs/authority-and-verification.md` §2.4).
 */
export const STRATUM_2_GOLDEN_RETURNS: readonly Stratum2GoldenCase[] = [
  // 1. Senior $6,000 Single at $74,999 MAGI (stacks on Standard + Line 12f)
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: false,
      effectiveSaltCapDollars: 40_400,
      otherwiseAllowableItemizedDollars: 0,
      finalItemizedDeductionsDollars: 0,
    });
    const senior = makeSeniorExpected({
      isAttached: true,
      qualifyingIndividualsCount: 1,
      grossSeniorDeductionDollars: 6_000,
      magiUsedDollars: 74_999,
      allowableSeniorDeductionDollars: 6_000,
    });
    return {
      id: 'S2-01',
      stratum: 2,
      isPrimary: true,
      taxYear: 2026,
      title: 'Senior $6,000 Single at $74,999 MAGI stacking on Standard + Line 12f',
      description:
        'Single age 65+ filer at $74,999 MAGI ($1 below $75,000 threshold) receives full $6,000 Schedule 1-A Part V deduction stacked onto $18,150 standard deduction + $1,000 Line 12f = $25,150.',
      authorityCitation: 'P.L. 119-21 § 70103, § 70424; Schedule 1-A Part V',
      input: parseInput({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 7_499_900,
              fedWithheldCents: 750_000,
            }),
          ],
        },
        deductions: {
          method: 'STANDARD',
          nonItemizerCashCharitableContributionsCents: cents(120_000),
          qualifyingPublicCharityCashOnlyAttested: true,
          seniorDeduction: { hasValidSsnForSeniorDeduction: true },
        },
      }),
      agiDollars: wholeDollars(74_999),
      magiDollars: wholeDollars(74_999),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'STANDARD',
          standardDeductionDollars: 18_150,
          line12eDeductionDollars: 18_150,
          line12fNonItemizerCharitableDollars: 1_000,
          line13aSchedule1APartVDollars: 6_000,
          line14TotalDeductionsDollars: 25_150,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: [],
      },
    };
  })(),

  // 2. Senior $6,000 Single at exact $75,000 MAGI stacking on Schedule A (incl. 7.5% medical)
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      deductibleMedicalDollars: 2_375,
      totalSaltPaidDollars: 12_000,
      effectiveSaltCapDollars: 40_400,
      deductibleSaltDollars: 12_000,
      deductibleInterestDollars: 14_000,
      otherwiseAllowableItemizedDollars: 28_375,
      finalItemizedDeductionsDollars: 28_375,
    });
    const senior = makeSeniorExpected({
      isAttached: true,
      qualifyingIndividualsCount: 1,
      grossSeniorDeductionDollars: 6_000,
      magiUsedDollars: 75_000,
      allowableSeniorDeductionDollars: 6_000,
    });
    return {
      id: 'S2-02',
      stratum: 2,
      isPrimary: true,
      taxYear: 2026,
      title: 'Senior $6,000 Single at $75,000 threshold stacking on Schedule A (7.5% medical)',
      description:
        'Single age 65+ filer at exact $75,000 threshold auto-selects Schedule A ($2,375 medical after 7.5% floor + $12,000 SALT + $14,000 mortgage = $28,375) and stacks $6,000 Senior Deduction = $34,375.',
      authorityCitation: 'P.L. 119-21 § 70103; IRC § 213(a); Schedule A & Schedule 1-A Part V',
      input: parseInput({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 7_500_000,
              fedWithheldCents: 700_000,
            }),
          ],
        },
        deductions: {
          method: 'STANDARD',
          itemized: {
            medicalAndDentalExpensesCents: cents(800_000),
            stateAndLocalRealEstateTaxCents: cents(1_200_000),
            mortgageInterestLine8aCents: cents(1_400_000),
          },
          seniorDeduction: { hasValidSsnForSeniorDeduction: true },
        },
      }),
      agiDollars: wholeDollars(75_000),
      magiDollars: wholeDollars(75_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 18_150,
          line12eDeductionDollars: 28_375,
          line13aSchedule1APartVDollars: 6_000,
          line14TotalDeductionsDollars: 34_375,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: [],
      },
    };
  })(),

  // 3. Senior $6,000 Single zero-point at $175,000 MAGI
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: false,
      effectiveSaltCapDollars: 40_400,
      otherwiseAllowableItemizedDollars: 0,
      finalItemizedDeductionsDollars: 0,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 1,
      grossSeniorDeductionDollars: 6_000,
      magiUsedDollars: 175_000,
      phaseoutReductionDollars: 6_000,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-03',
      stratum: 2,
      isPrimary: true,
      taxYear: 2026,
      title: 'Senior $6,000 Single exact zero-point at $175,000 MAGI',
      description:
        'Single age 65+ filer at $175,000 MAGI ($100,000 excess * 6% = $6,000 reduction) completely phases out Schedule 1-A Part V to $0.',
      authorityCitation: 'P.L. 119-21 § 70103; Schedule 1-A Part V',
      input: parseInput({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 17_500_000,
              fedWithheldCents: 3_000_000,
            }),
          ],
        },
        deductions: {
          method: 'STANDARD',
          seniorDeduction: { hasValidSsnForSeniorDeduction: true },
        },
      }),
      agiDollars: wholeDollars(175_000),
      magiDollars: wholeDollars(175_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'STANDARD',
          standardDeductionDollars: 18_150,
          line12eDeductionDollars: 18_150,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 18_150,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: [],
      },
    };
  })(),

  // 4. Senior $12,000 MFJ both-65+ at exact $150,000 MAGI threshold
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: false,
      effectiveSaltCapDollars: 40_400,
      otherwiseAllowableItemizedDollars: 0,
      finalItemizedDeductionsDollars: 0,
    });
    const senior = makeSeniorExpected({
      isAttached: true,
      qualifyingIndividualsCount: 2,
      grossSeniorDeductionDollars: 12_000,
      magiUsedDollars: 150_000,
      allowableSeniorDeductionDollars: 12_000,
    });
    return {
      id: 'S2-04',
      stratum: 2,
      isPrimary: true,
      taxYear: 2026,
      title: 'Senior $12,000 MFJ both-65+ at exact $150,000 MAGI threshold',
      description:
        'MFJ with both spouses age 65+ at $150,000 MAGI gets full $12,000 Senior Deduction stacked onto $35,500 standard deduction = $47,500.',
      authorityCitation: 'P.L. 119-21 § 70103; Schedule 1-A Part V',
      input: parseInput({
        taxYear: 2026,
        header: {
          filingStatus: 'MFJ',
          taxpayerAgeBand: '65_or_older',
          spouseAgeBand: '65_or_older',
        },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 15_000_000,
              fedWithheldCents: 1_800_000,
            }),
          ],
        },
        deductions: {
          method: 'STANDARD',
          seniorDeduction: {
            hasValidSsnForSeniorDeduction: true,
            spouseHasValidSsnForSeniorDeduction: true,
          },
        },
      }),
      agiDollars: wholeDollars(150_000),
      magiDollars: wholeDollars(150_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'STANDARD',
          standardDeductionDollars: 35_500,
          line12eDeductionDollars: 35_500,
          line13aSchedule1APartVDollars: 12_000,
          line14TotalDeductionsDollars: 47_500,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: [],
      },
    };
  })(),

  // 5. Senior $12,000 MFJ both-65+ zero-point at $250,000 MAGI
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: false,
      effectiveSaltCapDollars: 40_400,
      otherwiseAllowableItemizedDollars: 0,
      finalItemizedDeductionsDollars: 0,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 2,
      grossSeniorDeductionDollars: 12_000,
      magiUsedDollars: 250_000,
      phaseoutReductionDollars: 12_000,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-05',
      stratum: 2,
      isPrimary: true,
      taxYear: 2026,
      title: 'Senior $12,000 MFJ both-65+ exact zero-point at $250,000 MAGI',
      description:
        'MFJ both-65+ at $250,000 MAGI ($100,000 excess * 6% * 2 = $12,000 reduction) phases out to $0.',
      authorityCitation: 'P.L. 119-21 § 70103; Schedule 1-A Part V',
      input: parseInput({
        taxYear: 2026,
        header: {
          filingStatus: 'MFJ',
          taxpayerAgeBand: '65_or_older',
          spouseAgeBand: '65_or_older',
        },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 25_000_000,
              fedWithheldCents: 4_000_000,
            }),
          ],
        },
        deductions: {
          method: 'STANDARD',
          seniorDeduction: {
            hasValidSsnForSeniorDeduction: true,
            spouseHasValidSsnForSeniorDeduction: true,
          },
        },
      }),
      agiDollars: wholeDollars(250_000),
      magiDollars: wholeDollars(250_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'STANDARD',
          standardDeductionDollars: 35_500,
          line12eDeductionDollars: 35_500,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 35_500,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: [],
      },
    };
  })(),

  // 6. MFS 65+ Senior Ineligibility ($0) + MFS $20,200 SALT Cap + spouseItemizes forced Schedule A
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 26_000,
      effectiveSaltCapDollars: 20_200,
      deductibleSaltDollars: 20_200,
      deductibleInterestDollars: 6_000,
      otherwiseAllowableItemizedDollars: 26_200,
      finalItemizedDeductionsDollars: 26_200,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 120_000,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-06',
      stratum: 2,
      isPrimary: true,
      taxYear: 2026,
      title: 'MFS 65+ Senior Ineligibility ($0) + $20,200 SALT Cap + spouseItemizes',
      description:
        'MFS age 65+ filer with spouseItemizes: true receives $0 Senior Deduction, $0 standard deduction, forced Schedule A itemization, and $20,200 MFS SALT cap.',
      authorityCitation: 'P.L. 119-21 §§ 70103, 70120; IRC § 63(c)(6)(A), § 164(b)(6)',
      input: parseInput({
        taxYear: 2026,
        header: {
          filingStatus: 'MFS',
          taxpayerAgeBand: '65_or_older',
          spouseItemizes: true,
        },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 12_000_000,
              fedWithheldCents: 1_800_000,
            }),
          ],
        },
        deductions: {
          method: 'STANDARD',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(1_800_000),
            stateAndLocalRealEstateTaxCents: cents(800_000),
            mortgageInterestLine8aCents: cents(600_000),
          },
          seniorDeduction: { hasValidSsnForSeniorDeduction: true },
        },
      }),
      agiDollars: wholeDollars(120_000),
      magiDollars: wholeDollars(120_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 0,
          line12eDeductionDollars: 26_200,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 26_200,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: ['INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED'],
      },
    };
  })(),

  // 7. SALT $40,400 full cap at exact $505,000 MAGI (MFJ)
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 45_000,
      effectiveSaltCapDollars: 40_400,
      deductibleSaltDollars: 40_400,
      deductibleInterestDollars: 15_000,
      otherwiseAllowableItemizedDollars: 55_400,
      finalItemizedDeductionsDollars: 55_400,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 505_000,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-07',
      stratum: 2,
      isPrimary: true,
      taxYear: 2026,
      title: 'OBBBA SALT $40,400 full cap at exact $505,000 MAGI threshold',
      description:
        'MFJ filer at exact $505,000 MAGI receives full $40,400 SALT cap on $45,000 SALT paid with zero MAGI phaseout.',
      authorityCitation: 'P.L. 119-21 § 70120; IRC § 164(b)(6)',
      input: parseInput({
        taxYear: 2026,
        header: {
          filingStatus: 'MFJ',
          taxpayerAgeBand: '24_to_54',
          spouseAgeBand: '24_to_54',
        },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 50_500_000,
              fedWithheldCents: 11_000_000,
            }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(3_000_000),
            stateAndLocalRealEstateTaxCents: cents(1_500_000),
            mortgageInterestLine8aCents: cents(1_500_000),
          },
        },
      }),
      agiDollars: wholeDollars(505_000),
      magiDollars: wholeDollars(505_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 32_200,
          line12eDeductionDollars: 55_400,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 55_400,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: [],
      },
    };
  })(),

  // 8. SALT 30% MAGI phaseout at $545,000 -> $28,400 cap
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 42_000,
      effectiveSaltCapDollars: 28_400,
      deductibleSaltDollars: 28_400,
      deductibleInterestDollars: 18_000,
      otherwiseAllowableItemizedDollars: 46_400,
      finalItemizedDeductionsDollars: 46_400,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 545_000,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-08',
      stratum: 2,
      isPrimary: true,
      taxYear: 2026,
      title: 'OBBBA SALT 30% MAGI phaseout ($545,000 MAGI -> $28,400 cap)',
      description:
        'MFJ filer at $545,000 MAGI ($40,000 excess * 30% = $12,000 reduction) reduces SALT cap from $40,400 to $28,400.',
      authorityCitation: 'P.L. 119-21 § 70120; IRC § 164(b)(6)',
      input: parseInput({
        taxYear: 2026,
        header: {
          filingStatus: 'MFJ',
          taxpayerAgeBand: '24_to_54',
          spouseAgeBand: '24_to_54',
        },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 54_500_000,
              fedWithheldCents: 12_000_000,
            }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(2_700_000),
            stateAndLocalRealEstateTaxCents: cents(1_500_000),
            mortgageInterestLine8aCents: cents(1_800_000),
          },
        },
      }),
      agiDollars: wholeDollars(545_000),
      magiDollars: wholeDollars(545_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 32_200,
          line12eDeductionDollars: 46_400,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 46_400,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: ['INFO_SALT_CAP_PHASEOUT_APPLIED'],
      },
    };
  })(),

  // 9. SALT phaseout floor at $606,334 -> $10,000 floor
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 45_000,
      effectiveSaltCapDollars: 10_000,
      deductibleSaltDollars: 10_000,
      deductibleInterestDollars: 20_000,
      otherwiseAllowableItemizedDollars: 30_000,
      finalItemizedDeductionsDollars: 30_000,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 606_334,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-09',
      stratum: 2,
      isPrimary: true,
      taxYear: 2026,
      title: 'OBBBA SALT phaseout floor at $606,334 MAGI ($10,000 floor)',
      description:
        'Single filer at $606,334 MAGI hits the statutory $10,000 SALT floor while remaining below the $640,600 IRC § 68 threshold.',
      authorityCitation: 'P.L. 119-21 § 70120; IRC § 164(b)(6)',
      input: parseInput({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 60_633_400,
              fedWithheldCents: 18_000_000,
            }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(3_000_000),
            stateAndLocalRealEstateTaxCents: cents(1_500_000),
            mortgageInterestLine8aCents: cents(2_000_000),
          },
        },
      }),
      agiDollars: wholeDollars(606_334),
      magiDollars: wholeDollars(606_334),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 16_100,
          line12eDeductionDollars: 30_000,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 30_000,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: ['INFO_SALT_CAP_PHASEOUT_APPLIED'],
      },
    };
  })(),

  // 10. Charitable 0.5% AGI floor permanently lost + Pre-2026 carryover exempt
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 25_000,
      effectiveSaltCapDollars: 40_400,
      deductibleSaltDollars: 25_000,
      charitableFloorDollars: 1_000,
      charitableCurrentYearAllowedDollars: 9_000,
      charitableCarryoverPre2026UsedDollars: 15_000,
      deductibleCharitableDollars: 24_000,
      charitableCarryforwardDollars: 0,
      otherwiseAllowableItemizedDollars: 49_000,
      finalItemizedDeductionsDollars: 49_000,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 200_000,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-10',
      stratum: 2,
      isPrimary: true,
      taxYear: 2026,
      title: 'Charitable 0.5% AGI floor permanently lost + Pre-2026 exempt carryover',
      description:
        'MFJ $200,000 AGI: $10,000 current-year cash loses $1,000 (0.5% floor) permanently because 60% ceiling ($120,000) is not exceeded; $15,000 pre-2026 carryover is 100% exempt from the floor ($24,000 total charity, $0 carryforward).',
      authorityCitation: 'P.L. 119-21 § 70425; IRC § 170(b)(1)(I)',
      input: parseInput({
        taxYear: 2026,
        header: {
          filingStatus: 'MFJ',
          taxpayerAgeBand: '24_to_54',
          spouseAgeBand: '24_to_54',
        },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 20_000_000,
              fedWithheldCents: 3_500_000,
            }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalRealEstateTaxCents: cents(2_500_000),
            charitableCashCurrentYearCents: cents(1_000_000),
            charitableCashPre2026CarryoverCents: cents(1_500_000),
          },
        },
      }),
      agiDollars: wholeDollars(200_000),
      magiDollars: wholeDollars(200_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 32_200,
          line12eDeductionDollars: 49_000,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 49_000,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: [],
      },
    };
  })(),

  // 11. Charitable IRC § 170(d)(1)(C) carryover add-back (> 60% cash AGI ceiling)
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 10_000,
      effectiveSaltCapDollars: 40_400,
      deductibleSaltDollars: 10_000,
      charitableFloorDollars: 500,
      charitableCurrentYearAllowedDollars: 60_000,
      deductibleCharitableDollars: 60_000,
      charitableCarryforwardDollars: 10_000,
      otherwiseAllowableItemizedDollars: 70_000,
      finalItemizedDeductionsDollars: 70_000,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 100_000,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-11',
      stratum: 2,
      isPrimary: true,
      taxYear: 2026,
      title: 'Charitable IRC § 170(d)(1)(C) 0.5% floor carryover add-back (> 60% AGI)',
      description:
        'Single $100,000 AGI with $70,000 current-year cash gift deducts $60,000 (60% ceiling) and adds the $500 floor slice back into $10,000 carryforward ($9,500 excess + $500 add-back).',
      authorityCitation: 'P.L. 119-21 § 70425; IRC § 170(b)(1)(I), § 170(d)(1)(C)',
      input: parseInput({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 10_000_000,
              fedWithheldCents: 1_000_000,
            }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalRealEstateTaxCents: cents(1_000_000),
            charitableCashCurrentYearCents: cents(7_000_000),
          },
        },
      }),
      agiDollars: wholeDollars(100_000),
      magiDollars: wholeDollars(100_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 16_100,
          line12eDeductionDollars: 70_000,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 70_000,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: ['INFO_CHARITABLE_FLOOR_CARRYOVER_ADDBACK'],
      },
    };
  })(),

  // 12. IRC § 68 2/37 Top-Bracket 35% Cap (Single > $640,600)
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 30_000,
      effectiveSaltCapDollars: 10_000,
      deductibleSaltDollars: 10_000,
      deductibleInterestDollars: 40_000,
      otherwiseAllowableItemizedDollars: 50_000,
      sec68ReductionDollars: 2_703,
      finalItemizedDeductionsDollars: 47_297,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 700_000,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-12',
      stratum: 2,
      isPrimary: true,
      taxYear: 2026,
      title: 'IRC § 68 2/37 itemized deduction cap (Single $700,000 > $640,600)',
      description:
        'Single filer at $700,000 AGI ($59,400 over $640,600 37% threshold) with $50,000 otherwise allowable itemized deductions ($10,000 SALT floor + $40,000 mortgage) incurs roundHalfUp(50,000 * 2 / 37) = $2,703 IRC § 68 reduction -> $47,297.',
      authorityCitation: 'P.L. 119-21 § 70111; IRC § 68; Rev. Proc. 2025-32 § 4.01',
      input: parseInput({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 70_000_000,
              fedWithheldCents: 20_000_000,
            }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
            stateAndLocalRealEstateTaxCents: cents(1_000_000),
            mortgageInterestLine8aCents: cents(4_000_000),
          },
        },
      }),
      agiDollars: wholeDollars(700_000),
      magiDollars: wholeDollars(700_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 16_100,
          line12eDeductionDollars: 47_297,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 47_297,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: ['INFO_SALT_CAP_PHASEOUT_APPLIED', 'INFO_SEC68_ITEMIZED_CAP_APPLIED'],
      },
    };
  })(),
];

/**
 * Additional Stratum 2 boundary probes (IRC § 68 MFJ $768,700 & MFS $384,350, straddle & exact
 * threshold, Senior mid-phaseout & invalid SSN, MFS mid-phaseout SALT, non-cash 30% charity, Line 8b).
 */
export const STRATUM_2_BOUNDARY_VARIANTS: readonly Stratum2GoldenCase[] = [
  // V1. IRC § 68 MFJ > $768,700 ($850,000 AGI, $74,000 itemized -> $4,000 reduction -> $70,000)
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 50_000,
      effectiveSaltCapDollars: 10_000,
      deductibleSaltDollars: 10_000,
      deductibleInterestDollars: 64_000,
      otherwiseAllowableItemizedDollars: 74_000,
      sec68ReductionDollars: 4_000,
      finalItemizedDeductionsDollars: 70_000,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 850_000,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-V01',
      stratum: 2,
      isPrimary: false,
      taxYear: 2026,
      title: 'IRC § 68 2/37 itemized deduction cap (MFJ $850,000 > $768,700)',
      description: 'MFJ with $74,000 itemized and $81,300 excess over $768,700 reduces by 74,000 * 2/37 = $4,000 -> $70,000.',
      authorityCitation: 'P.L. 119-21 § 70111; IRC § 68',
      input: parseInput({
        taxYear: 2026,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 85_000_000,
              fedWithheldCents: 24_000_000,
            }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(5_000_000),
            mortgageInterestLine8aCents: cents(6_400_000),
          },
        },
      }),
      agiDollars: wholeDollars(850_000),
      magiDollars: wholeDollars(850_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 32_200,
          line12eDeductionDollars: 70_000,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 70_000,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: ['INFO_SALT_CAP_PHASEOUT_APPLIED', 'INFO_SEC68_ITEMIZED_CAP_APPLIED'],
      },
    };
  })(),

  // V2. IRC § 68 MFS > $384,350 + MFS $5,000 SALT floor ($421,350 AGI -> $2,000 reduction -> $35,000)
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 25_000,
      effectiveSaltCapDollars: 5_000,
      deductibleSaltDollars: 5_000,
      deductibleInterestDollars: 32_000,
      otherwiseAllowableItemizedDollars: 37_000,
      sec68ReductionDollars: 2_000,
      finalItemizedDeductionsDollars: 35_000,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 421_350,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-V02',
      stratum: 2,
      isPrimary: false,
      taxYear: 2026,
      title: 'IRC § 68 2/37 cap + $5,000 SALT floor (MFS $421,350 > $384,350)',
      description: 'MFS with $37,000 excess over $384,350 reduces $37,000 itemized by 37,000 * 2/37 = $2,000 -> $35,000.',
      authorityCitation: 'P.L. 119-21 §§ 70111, 70120; IRC §§ 68, 164(b)(6)',
      input: parseInput({
        taxYear: 2026,
        header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54', spouseItemizes: true },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 42_135_000,
              fedWithheldCents: 12_000_000,
            }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(2_500_000),
            mortgageInterestLine8aCents: cents(3_200_000),
          },
        },
      }),
      agiDollars: wholeDollars(421_350),
      magiDollars: wholeDollars(421_350),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 0,
          line12eDeductionDollars: 35_000,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 35_000,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: [
          'INFO_SALT_CAP_PHASEOUT_APPLIED',
          'INFO_SEC68_ITEMIZED_CAP_APPLIED',
          'INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED',
        ],
      },
    };
  })(),

  // V3. IRC § 68 Single straddling threshold ($660,600 -> excess $20,000 < $50,000 itemized -> $1,081)
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 20_000,
      effectiveSaltCapDollars: 10_000,
      deductibleSaltDollars: 10_000,
      deductibleInterestDollars: 40_000,
      otherwiseAllowableItemizedDollars: 50_000,
      sec68ReductionDollars: 1_081,
      finalItemizedDeductionsDollars: 48_919,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 660_600,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-V03',
      stratum: 2,
      isPrimary: false,
      taxYear: 2026,
      title: 'IRC § 68 straddle cap (excessOver37 $20,000 < itemized $50,000 -> $1,081)',
      description: 'Caps reduction base at min(50,000, 20,000) = 20,000 -> roundHalfUp(40,000 / 37) = $1,081.',
      authorityCitation: 'P.L. 119-21 § 70111; IRC § 68',
      input: parseInput({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 66_060_000,
              fedWithheldCents: 19_000_000,
            }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
            mortgageInterestLine8aCents: cents(4_000_000),
          },
        },
      }),
      agiDollars: wholeDollars(660_600),
      magiDollars: wholeDollars(660_600),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 16_100,
          line12eDeductionDollars: 48_919,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 48_919,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: ['INFO_SALT_CAP_PHASEOUT_APPLIED', 'INFO_SEC68_ITEMIZED_CAP_APPLIED'],
      },
    };
  })(),

  // V4. IRC § 68 exact $640,600 boundary -> $0 reduction
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 20_000,
      effectiveSaltCapDollars: 10_000,
      deductibleSaltDollars: 10_000,
      deductibleInterestDollars: 40_000,
      otherwiseAllowableItemizedDollars: 50_000,
      sec68ReductionDollars: 0,
      finalItemizedDeductionsDollars: 50_000,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 640_600,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-V04',
      stratum: 2,
      isPrimary: false,
      taxYear: 2026,
      title: 'IRC § 68 exact $640,600 boundary ($0 reduction)',
      description: 'Single filer at exact $640,600 37% bracket threshold incurs $0 IRC § 68 reduction.',
      authorityCitation: 'P.L. 119-21 § 70111; IRC § 68',
      input: parseInput({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 64_060_000,
              fedWithheldCents: 18_000_000,
            }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
            mortgageInterestLine8aCents: cents(4_000_000),
          },
        },
      }),
      agiDollars: wholeDollars(640_600),
      magiDollars: wholeDollars(640_600),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 16_100,
          line12eDeductionDollars: 50_000,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 50_000,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: ['INFO_SALT_CAP_PHASEOUT_APPLIED'],
      },
    };
  })(),

  // V5. Senior Single mid-phaseout at $125,000 ($3,000 allowable)
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: false,
      effectiveSaltCapDollars: 40_400,
      otherwiseAllowableItemizedDollars: 0,
      finalItemizedDeductionsDollars: 0,
    });
    const senior = makeSeniorExpected({
      isAttached: true,
      qualifyingIndividualsCount: 1,
      grossSeniorDeductionDollars: 6_000,
      magiUsedDollars: 125_000,
      phaseoutReductionDollars: 3_000,
      allowableSeniorDeductionDollars: 3_000,
    });
    return {
      id: 'S2-V05',
      stratum: 2,
      isPrimary: false,
      taxYear: 2026,
      title: 'Senior Single mid-phaseout ($125,000 MAGI -> $3,000)',
      description: 'Single 65+ at $125,000 MAGI ($50,000 excess * 6% = $3,000 phaseout) allows $3,000.',
      authorityCitation: 'P.L. 119-21 § 70103; Schedule 1-A Part V',
      input: parseInput({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 12_500_000,
              fedWithheldCents: 2_000_000,
            }),
          ],
        },
        deductions: {
          method: 'STANDARD',
          seniorDeduction: { hasValidSsnForSeniorDeduction: true },
        },
      }),
      agiDollars: wholeDollars(125_000),
      magiDollars: wholeDollars(125_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'STANDARD',
          standardDeductionDollars: 18_150,
          line12eDeductionDollars: 18_150,
          line13aSchedule1APartVDollars: 3_000,
          line14TotalDeductionsDollars: 21_150,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: [],
      },
    };
  })(),

  // V6. Senior Single invalid SSN flag -> $0 Senior Deduction
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: false,
      effectiveSaltCapDollars: 40_400,
      otherwiseAllowableItemizedDollars: 0,
      finalItemizedDeductionsDollars: 0,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 70_000,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-V06',
      stratum: 2,
      isPrimary: false,
      taxYear: 2026,
      title: 'Senior Single without valid senior SSN ($0 Schedule 1-A Part V)',
      description: 'hasValidSsnForSeniorDeduction: false disqualifies Schedule 1-A Part V while preserving regular age 65+ standard deduction ($18,150).',
      authorityCitation: 'P.L. 119-21 § 70103; Schedule 1-A Part V',
      input: parseInput({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 7_000_000,
              fedWithheldCents: 700_000,
            }),
          ],
        },
        deductions: {
          method: 'STANDARD',
          seniorDeduction: { hasValidSsnForSeniorDeduction: false },
        },
      }),
      agiDollars: wholeDollars(70_000),
      magiDollars: wholeDollars(70_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'STANDARD',
          standardDeductionDollars: 18_150,
          line12eDeductionDollars: 18_150,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 18_150,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: [],
      },
    };
  })(),

  // V7. MFS SALT mid-phaseout $272,500 -> $14,200 cap
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 20_000,
      effectiveSaltCapDollars: 14_200,
      deductibleSaltDollars: 14_200,
      deductibleInterestDollars: 10_000,
      otherwiseAllowableItemizedDollars: 24_200,
      finalItemizedDeductionsDollars: 24_200,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 272_500,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-V07',
      stratum: 2,
      isPrimary: false,
      taxYear: 2026,
      title: 'MFS SALT mid-phaseout ($272,500 MAGI -> $14,200 cap)',
      description: 'MFS at $272,500 MAGI ($20,000 over $252,500 threshold * 30% = $6,000) reduces $20,200 cap to $14,200.',
      authorityCitation: 'P.L. 119-21 § 70120; IRC § 164(b)(6)',
      input: parseInput({
        taxYear: 2026,
        header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54', spouseItemizes: false },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 27_250_000,
              fedWithheldCents: 5_000_000,
            }),
          ],
        },
        deductions: {
          method: 'STANDARD',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
            mortgageInterestLine8aCents: cents(1_000_000),
          },
        },
      }),
      agiDollars: wholeDollars(272_500),
      magiDollars: wholeDollars(272_500),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 16_100,
          line12eDeductionDollars: 24_200,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 24_200,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: ['INFO_SALT_CAP_PHASEOUT_APPLIED'],
      },
    };
  })(),

  // V8. Non-cash charitable 30% AGI ceiling + § 170(d)(1)(C) add-back
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 10_000,
      effectiveSaltCapDollars: 40_400,
      deductibleSaltDollars: 10_000,
      charitableFloorDollars: 500,
      charitableCurrentYearAllowedDollars: 30_000,
      deductibleCharitableDollars: 30_000,
      charitableCarryforwardDollars: 10_000,
      otherwiseAllowableItemizedDollars: 40_000,
      finalItemizedDeductionsDollars: 40_000,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 100_000,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-V08',
      stratum: 2,
      isPrimary: false,
      taxYear: 2026,
      title: 'Non-cash charitable 30% AGI ceiling + IRC § 170(d)(1)(C) carryover add-back',
      description: 'Single $100,000 AGI with $40,000 non-cash gift deducts $30,000 (30% ceiling) and adds back $500 floor into $10,000 carryforward.',
      authorityCitation: 'P.L. 119-21 § 70425; IRC § 170(b)(1)(I), § 170(d)(1)(C)',
      input: parseInput({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 10_000_000,
              fedWithheldCents: 1_200_000,
            }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalRealEstateTaxCents: cents(1_000_000),
            charitableNonCashCurrentYearCents: cents(4_000_000),
          },
        },
      }),
      agiDollars: wholeDollars(100_000),
      magiDollars: wholeDollars(100_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 16_100,
          line12eDeductionDollars: 40_000,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 40_000,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: ['INFO_CHARITABLE_FLOOR_CARRYOVER_ADDBACK'],
      },
    };
  })(),

  // V9. Schedule A Line 8b missing line8b_lender_ref -> ERR_SCH_A_LINE8B_LENDER_REF_REQUIRED
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 10_000,
      effectiveSaltCapDollars: 40_400,
      deductibleSaltDollars: 10_000,
      deductibleInterestDollars: 12_000,
      otherwiseAllowableItemizedDollars: 22_000,
      finalItemizedDeductionsDollars: 22_000,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 100_000,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-V09',
      stratum: 2,
      isPrimary: false,
      taxYear: 2026,
      title: 'Schedule A Line 8b seller-financed interest without line8b_lender_ref',
      description: 'Positive mortgageInterestLine8bCents without opaque line8b_lender_ref emits ERR_SCH_A_LINE8B_LENDER_REF_REQUIRED.',
      authorityCitation: 'IRC § 163(h); Schedule A Line 8b Instructions',
      input: parseInput({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2026,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 10_000_000,
              fedWithheldCents: 1_400_000,
            }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalRealEstateTaxCents: cents(1_000_000),
            mortgageInterestLine8bCents: cents(1_200_000),
          },
        },
      }),
      agiDollars: wholeDollars(100_000),
      magiDollars: wholeDollars(100_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 16_100,
          line12eDeductionDollars: 22_000,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 22_000,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: ['ERR_SCH_A_LINE8B_LENDER_REF_REQUIRED'],
      },
    };
  })(),
];

/**
 * Paired TY 2025 comparison fixtures verifying year-parameterized `getRuleset(2025)`
 * ($40,000 SALT cap / $500,000 threshold, 0% charitable floor, IRC § 68 disabled, Line 12f disabled,
 * and Schedule 1-A Part V Senior Deduction active).
 */
export const STRATUM_2_TY2025_PAIRED_RETURNS: readonly Stratum2GoldenCase[] = [
  // TY2025-01: SALT $40,000 cap / $500k threshold / $540k -> $28,000 cap
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 42_000,
      effectiveSaltCapDollars: 28_000,
      deductibleSaltDollars: 28_000,
      deductibleInterestDollars: 18_000,
      otherwiseAllowableItemizedDollars: 46_000,
      finalItemizedDeductionsDollars: 46_000,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 540_000,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-2025-01',
      stratum: 2,
      isPrimary: false,
      taxYear: 2025,
      title: 'TY 2025 SALT $40,000 cap & $500,000 phaseout ($540k -> $28,000)',
      description: 'TY 2025 uses $40,000 base SALT cap and $500,000 threshold ($40,000 excess * 30% = $12,000 -> $28,000).',
      authorityCitation: 'P.L. 119-21 § 70120; IRC § 164(b)(6) (TY 2025)',
      input: parseInput({
        taxYear: 2025,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2025,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 54_000_000,
              fedWithheldCents: 12_000_000,
            }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(2_700_000),
            stateAndLocalRealEstateTaxCents: cents(1_500_000),
            mortgageInterestLine8aCents: cents(1_800_000),
          },
        },
      }),
      agiDollars: wholeDollars(540_000),
      magiDollars: wholeDollars(540_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 31_500,
          line12eDeductionDollars: 46_000,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 46_000,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: ['INFO_SALT_CAP_PHASEOUT_APPLIED'],
      },
    };
  })(),

  // TY2025-02: Charitable 0% AGI floor in TY 2025
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 25_000,
      effectiveSaltCapDollars: 40_000,
      deductibleSaltDollars: 25_000,
      charitableFloorDollars: 0,
      charitableCurrentYearAllowedDollars: 10_000,
      charitableCarryoverPre2026UsedDollars: 15_000,
      deductibleCharitableDollars: 25_000,
      charitableCarryforwardDollars: 0,
      otherwiseAllowableItemizedDollars: 50_000,
      finalItemizedDeductionsDollars: 50_000,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 200_000,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-2025-02',
      stratum: 2,
      isPrimary: false,
      taxYear: 2025,
      title: 'TY 2025 charitable 0% AGI floor (full $10,000 current-year gift allowed)',
      description: 'In TY 2025, charitableAgiFloorBps is 0 so $10,000 current-year cash gift is allowed in full alongside $15,000 carryover ($25,000 total).',
      authorityCitation: 'IRC § 170(b); Form 1040 (2025) Schedule A',
      input: parseInput({
        taxYear: 2025,
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2025,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 20_000_000,
              fedWithheldCents: 3_500_000,
            }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalRealEstateTaxCents: cents(2_500_000),
            charitableCashCurrentYearCents: cents(1_000_000),
            charitableCashPre2026CarryoverCents: cents(1_500_000),
          },
        },
      }),
      agiDollars: wholeDollars(200_000),
      magiDollars: wholeDollars(200_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 31_500,
          line12eDeductionDollars: 50_000,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 50_000,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: [],
      },
    };
  })(),

  // TY2025-03: IRC § 68 disabled in TY 2025 ($0 reduction at $700k Single)
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: true,
      totalSaltPaidDollars: 30_000,
      effectiveSaltCapDollars: 10_000,
      deductibleSaltDollars: 10_000,
      deductibleInterestDollars: 40_000,
      otherwiseAllowableItemizedDollars: 50_000,
      sec68ReductionDollars: 0,
      finalItemizedDeductionsDollars: 50_000,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 700_000,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-2025-03',
      stratum: 2,
      isPrimary: false,
      taxYear: 2025,
      title: 'TY 2025 IRC § 68 disabled ($0 reduction at $700,000 Single)',
      description: 'In TY 2025, IRC § 68 cap is disabled (sec68Enabled: false) so $50,000 itemized suffers $0 reduction.',
      authorityCitation: 'IRC § 68(f); P.L. 119-21 § 70111 (effective TY 2026+)',
      input: parseInput({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2025,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 70_000_000,
              fedWithheldCents: 20_000_000,
            }),
          ],
        },
        deductions: {
          method: 'ITEMIZED',
          itemized: {
            stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
            stateAndLocalRealEstateTaxCents: cents(1_000_000),
            mortgageInterestLine8aCents: cents(4_000_000),
          },
        },
      }),
      agiDollars: wholeDollars(700_000),
      magiDollars: wholeDollars(700_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'ITEMIZED',
          standardDeductionDollars: 15_750,
          line12eDeductionDollars: 50_000,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 50_000,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: ['INFO_SALT_CAP_PHASEOUT_APPLIED'],
      },
    };
  })(),

  // TY2025-04: TY 2025 Senior $6,000 active while Line 12f disabled ($0)
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: false,
      effectiveSaltCapDollars: 40_000,
      otherwiseAllowableItemizedDollars: 0,
      finalItemizedDeductionsDollars: 0,
    });
    const senior = makeSeniorExpected({
      isAttached: true,
      qualifyingIndividualsCount: 1,
      grossSeniorDeductionDollars: 6_000,
      magiUsedDollars: 70_000,
      allowableSeniorDeductionDollars: 6_000,
    });
    return {
      id: 'S2-2025-04',
      stratum: 2,
      isPrimary: false,
      taxYear: 2025,
      title: 'TY 2025 Senior $6,000 active while Line 12f disabled ($0)',
      description: 'In TY 2025, Schedule 1-A Part V Senior Deduction ($6,000) is active on top of $17,750 standard deduction while Line 12f is $0.',
      authorityCitation: 'P.L. 119-21 §§ 70103, 70424; Rev. Proc. 2025-32 § 3',
      input: parseInput({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2025,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 7_000_000,
              fedWithheldCents: 700_000,
            }),
          ],
        },
        deductions: {
          method: 'STANDARD',
          nonItemizerCashCharitableContributionsCents: cents(100_000),
          qualifyingPublicCharityCashOnlyAttested: true,
          seniorDeduction: { hasValidSsnForSeniorDeduction: true },
        },
      }),
      agiDollars: wholeDollars(70_000),
      magiDollars: wholeDollars(70_000),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'STANDARD',
          standardDeductionDollars: 17_750,
          line12eDeductionDollars: 17_750,
          line12fNonItemizerCharitableDollars: 0,
          line13aSchedule1APartVDollars: 6_000,
          line14TotalDeductionsDollars: 23_750,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: [],
      },
    };
  })(),
  (() => {
    const schA = makeScheduleAExpected({
      isAttached: false,
      totalSaltPaidDollars: 5_750,
      effectiveSaltCapDollars: 40_000,
      deductibleSaltDollars: 5_750,
      deductibleInterestDollars: 10_000,
      otherwiseAllowableItemizedDollars: 15_750,
      finalItemizedDeductionsDollars: 15_750,
    });
    const senior = makeSeniorExpected({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: 0,
      magiUsedDollars: 100_000,
      allowableSeniorDeductionDollars: 0,
    });
    return {
      id: 'S2-2025-05',
      stratum: 2,
      isPrimary: false,
      taxYear: 2025,
      title: 'TY 2025 Pass 3 exact tie (itemized $15,750 === standard $15,750 -> selects STANDARD)',
      description:
        'Single filer with $100,000 AGI and $15,750 Schedule A itemized ($5,750 real estate tax + $10,000 mortgage interest) exactly tying the $15,750 TY 2025 Single standard deduction retains STANDARD (strict > tie-breaker).',
      authorityCitation: 'IRC § 63(b), § 63(c)(7); Rev. Proc. 2025-32 § 3; Form 1040 (2025) Line 12',
      input: parseInput({
        taxYear: 2025,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            makeConsistentW2({
              taxYear: 2025,
              w2_ref: 'w2_1',
              employer_ref: 'emp_1',
              wagesCents: 10_000_000,
              fedWithheldCents: 1_400_000,
            }),
          ],
        },
        deductions: {
          method: 'STANDARD',
          itemized: {
            stateAndLocalRealEstateTaxCents: cents(575_000),
            mortgageInterestLine8aCents: cents(1_000_000),
          },
        },
      }),
      agiDollars: wholeDollars(100_000),
      magiDollars: wholeDollars(100_000),
      form2555ExcludedDollars: wholeDollars(0),
      expected: {
        scheduleA: schA,
        schedule1APartV: senior,
        pass3: makePass3Expected({
          selectedMethod: 'STANDARD',
          standardDeductionDollars: 15_750,
          line12eDeductionDollars: 15_750,
          line12fNonItemizerCharitableDollars: 0,
          line13aSchedule1APartVDollars: 0,
          line14TotalDeductionsDollars: 15_750,
          scheduleA: schA,
          schedule1APartV: senior,
        }),
        expectedLintCodes: [],
      },
    };
  })(),
];

/** Complete Stratum 2 corpus (12 primary TY 2026 + 9 boundary variants + 5 paired TY 2025). */
export const ALL_STRATUM_2_CASES: readonly Stratum2GoldenCase[] = [
  ...STRATUM_2_GOLDEN_RETURNS,
  ...STRATUM_2_BOUNDARY_VARIANTS,
  ...STRATUM_2_TY2025_PAIRED_RETURNS,
];
