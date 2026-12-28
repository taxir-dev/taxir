import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  bizRef,
  cents,
  employerRef,
  getRuleset,
  payerRef,
  vehicleRef,
  w2Ref,
  wholeDollars,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { calculateReturn } from '../src/forms/f1040.js';
import { computeForm1116Tier3 } from '../src/forms/f1116.js';
import { computeTier2BaselineIncomeSnapshot } from '../src/forms/f8960.js';
import { computeSchedule1ATier4 } from '../src/forms/sch-1a.js';

function makeInput(raw: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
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
  });
}

describe('Schedule 1-A (Form 1040) Parts II–IV + Part VI Total (Wave 2)', () => {
  describe('Part II: Qualified Tips (IRC § 224)', () => {
    it('computes W-2 TP, Schedule C net-profit cap minus otherAllocableDeductions, $25k cap, and TY 2025/2026 authorities', () => {
      for (const year of [2025, 2026] as const) {
        const ruleset = getRuleset(year);
        const input = makeInput({
          taxYear: year,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(6_000_000),
                box12: [{ code: 'TP', amountCents: cents(1_800_000) }],
              },
            ],
            scheduleC: [
              {
                biz_ref: bizRef('biz_tips'),
                principalBusinessActivityCd: '722511',
                grossReceiptsCents: cents(2_000_000),
                otherExpensesCents: cents(800_000), // net profit = $12,000
              },
            ],
          },
          deductions: {
            schedule1A: {
              tips: {
                businessTips: [
                  {
                    biz_ref: bizRef('biz_tips'),
                    qualifiedTipsReportedCents: cents(1_500_000), // $15k reported
                    otherAllocableDeductionsCents: cents(200_000), // $12k - $2k = $10k cap
                  },
                ],
              },
            },
          },
        });

        const result = computeSchedule1ATier4({
          input,
          ruleset,
          magiDollars: wholeDollars(72_000),
        });
        expect(result.summary.partII.line5EmployeeTipsDollars).toBe(18_000);
        expect(result.summary.partII.line7BusinessTipsDollars).toBe(10_000);
        expect(result.summary.partII.line8TotalQualifiedTipsDollars).toBe(28_000);
        expect(result.summary.partII.line9CappedQualifiedTipsDollars).toBe(25_000);
        expect(result.summary.partII.line14PhaseoutReductionDollars).toBe(0);
        expect(result.summary.partII.line15QualifiedTipsDeductionDollars).toBe(25_000);

        const expectedSourceId = year === 2025 ? 'pl-119-21-obbba' : 'irs-sch1a-2026-final';
        expect(ruleset.schedule1A.tips.enabled.authority.sourceId).toBe(expectedSourceId);
      }
    });

    it('applies FLOOR $100 per $1,000 MAGI phaseout boundaries for Single ($150k) and MFJ ($300k)', () => {
      const ruleset = getRuleset(2026);
      const singleBase = makeInput({
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(10_000_000),
              box12: [{ code: 'TP', amountCents: cents(1_000_000) }],
            },
          ],
        },
      });
      for (const [magi, expectedReduction, expectedAllowable] of [
        [150_000, 0, 10_000],
        [150_999, 0, 10_000],
        [151_000, 100, 9_900],
        [151_500, 100, 9_900],
      ] as const) {
        const res = computeSchedule1ATier4({
          input: singleBase,
          ruleset,
          magiDollars: wholeDollars(magi),
        });
        expect(res.summary.partII.line14PhaseoutReductionDollars, `Single MAGI ${magi}`).toBe(
          expectedReduction
        );
        expect(res.summary.partII.line15QualifiedTipsDeductionDollars, `Single MAGI ${magi}`).toBe(
          expectedAllowable
        );
      }

      const mfjBase = makeInput({
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(10_000_000),
              box12: [{ code: 'TP', amountCents: cents(2_500_000) }],
            },
          ],
        },
      });
      expect(
        computeSchedule1ATier4({
          input: mfjBase,
          ruleset,
          magiDollars: wholeDollars(300_999),
        }).summary.partII.line14PhaseoutReductionDollars
      ).toBe(0);
      expect(
        computeSchedule1ATier4({
          input: mfjBase,
          ruleset,
          magiDollars: wholeDollars(301_000),
        }).summary.partII.line14PhaseoutReductionDollars
      ).toBe(100);
    });

    it('enforces SSTB disqualification, per-owner valid SSN flags, and MFS $0 disqualification', () => {
      const ruleset = getRuleset(2026);
      const sstbAndInvalidSsn = makeInput({
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              owner: 'TAXPAYER',
              box1WagesCents: cents(5_000_000),
              box12: [{ code: 'TP', amountCents: cents(400_000) }],
            },
          ],
          scheduleC: [
            {
              biz_ref: bizRef('biz_sstb'),
              principalBusinessActivityCd: '541110',
              owner: 'TAXPAYER',
              isSstbInd: true,
              grossReceiptsCents: cents(5_000_000),
            },
            {
              biz_ref: bizRef('biz_ok'),
              principalBusinessActivityCd: '722511',
              owner: 'SPOUSE',
              grossReceiptsCents: cents(3_000_000),
            },
          ],
        },
        deductions: {
          schedule1A: {
            tips: {
              taxpayerHasValidSsnForTipsInd: true,
              spouseHasValidSsnForTipsInd: false,
              w2EmployerIsSstbDisqualifiedInd: true,
              businessTips: [
                { biz_ref: bizRef('biz_sstb'), qualifiedTipsReportedCents: cents(500_000) },
                { biz_ref: bizRef('biz_ok'), qualifiedTipsReportedCents: cents(600_000) },
              ],
            },
          },
        },
      });
      const resSstb = computeSchedule1ATier4({
        input: sstbAndInvalidSsn,
        ruleset,
        magiDollars: wholeDollars(100_000),
      });
      expect(resSstb.summary.partII.sstbDisqualifiedCount).toBe(2);
      expect(resSstb.summary.partII.line5EmployeeTipsDollars).toBe(0);
      expect(resSstb.summary.partII.line7BusinessTipsDollars).toBe(0);

      // Per-owner check: spouse valid, taxpayer invalid -> only spouse tips survive
      const spouseOnly = makeInput({
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_tp'),
              employer_ref: employerRef('emp_1'),
              owner: 'TAXPAYER',
              box1WagesCents: cents(4_000_000),
              box12: [{ code: 'TP', amountCents: cents(500_000) }],
            },
            {
              w2_ref: w2Ref('w2_sp'),
              employer_ref: employerRef('emp_2'),
              owner: 'SPOUSE',
              box1WagesCents: cents(4_000_000),
              box12: [{ code: 'TP', amountCents: cents(700_000) }],
            },
          ],
        },
        deductions: {
          schedule1A: {
            tips: {
              taxpayerHasValidSsnForTipsInd: false,
              spouseHasValidSsnForTipsInd: true,
            },
          },
        },
      });
      expect(
        computeSchedule1ATier4({
          input: spouseOnly,
          ruleset,
          magiDollars: wholeDollars(80_000),
        }).summary.partII.line5EmployeeTipsDollars
      ).toBe(7_000);

      const mfsInput = makeInput({
        header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(5_000_000),
              box12: [{ code: 'TP', amountCents: cents(600_000) }],
            },
          ],
        },
      });
      const resMfs = computeSchedule1ATier4({
        input: mfsInput,
        ruleset,
        magiDollars: wholeDollars(50_000),
      });
      expect(resMfs.summary.partII.mfsDisqualified).toBe(true);
      expect(resMfs.summary.partII.line15QualifiedTipsDeductionDollars).toBe(0);
    });
  });

  describe('Part III: Qualified Overtime (IRC § 225)', () => {
    it('aggregates W-2 TT and non-employee overtime with $12.5k / $25k caps, FLOOR phaseout, owner SSN flags, and MFS $0', () => {
      for (const year of [2025, 2026] as const) {
        const ruleset = getRuleset(year);
        const single = makeInput({
          taxYear: year,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(10_000_000),
                box12: [{ code: 'TT', amountCents: cents(1_000_000) }],
              },
            ],
          },
          deductions: {
            schedule1A: {
              overtime: {
                nonEmployeeOvertime: [
                  { payer_ref: payerRef('p_1'), qualifiedOvertimeCents: cents(500_000) },
                ],
              },
            },
          },
        });
        const singleRes = computeSchedule1ATier4({
          input: single,
          ruleset,
          magiDollars: wholeDollars(151_500),
        });
        expect(singleRes.summary.partIII.line17EmployeeOvertimeDollars).toBe(10_000);
        expect(singleRes.summary.partIII.line19NonEmployeeOvertimeDollars).toBe(5_000);
        expect(singleRes.summary.partIII.line21CappedQualifiedOvertimeDollars).toBe(12_500);
        expect(singleRes.summary.partIII.line26PhaseoutReductionDollars).toBe(100);
        expect(singleRes.summary.partIII.line27QualifiedOvertimeDeductionDollars).toBe(12_400);

        const mfj = makeInput({
          taxYear: year,
          header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                owner: 'TAXPAYER',
                box1WagesCents: cents(12_000_000),
                box12: [{ code: 'TT', amountCents: cents(1_800_000) }],
              },
              {
                w2_ref: w2Ref('w2_2'),
                employer_ref: employerRef('emp_2'),
                owner: 'SPOUSE',
                box1WagesCents: cents(10_000_000),
                box12: [{ code: 'TT', amountCents: cents(1_200_000) }],
              },
            ],
          },
        });
        const mfjRes = computeSchedule1ATier4({
          input: mfj,
          ruleset,
          magiDollars: wholeDollars(220_000),
        });
        expect(mfjRes.summary.partIII.line21CappedQualifiedOvertimeDollars).toBe(25_000);
        expect(mfjRes.summary.partIII.line27QualifiedOvertimeDeductionDollars).toBe(25_000);

        // Invalid taxpayer SSN excludes taxpayer TT only
        const invalidTp = makeInput({
          taxYear: year,
          header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
          income: mfj.income,
          deductions: {
            schedule1A: {
              overtime: {
                taxpayerHasValidSsnForOvertimeInd: false,
                spouseHasValidSsnForOvertimeInd: true,
              },
            },
          },
        });
        expect(
          computeSchedule1ATier4({
            input: invalidTp,
            ruleset,
            magiDollars: wholeDollars(220_000),
          }).summary.partIII.line17EmployeeOvertimeDollars
        ).toBe(12_000);
      }

      const mfsOt = makeInput({
        header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(7_000_000),
              box12: [{ code: 'TT', amountCents: cents(500_000) }],
            },
          ],
        },
      });
      const resMfs = computeSchedule1ATier4({
        input: mfsOt,
        ruleset: getRuleset(2026),
        magiDollars: wholeDollars(70_000),
      });
      expect(resMfs.summary.partIII.mfsDisqualified).toBe(true);
      expect(resMfs.summary.partIII.line27QualifiedOvertimeDeductionDollars).toBe(0);
    });
  });

  describe('Part IV: Passenger Vehicle Loan Interest (IRC § 163(h)(4))', () => {
    it('aggregates multiple 1098-VLIs, subtracts business-deducted interest, caps at $10k, allows MFS, and disqualifies ineligible vehicles', () => {
      const ruleset = getRuleset(2026);
      const multiVehicle = makeInput({
        header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54' },
        deductions: {
          schedule1A: {
            vehicleLoanInterest: [
              {
                vehicle_ref: vehicleRef('veh_1'),
                lender_ref: payerRef('l_1'),
                box1InterestPaidCents: cents(800_000),
                businessDeductedInterestCents: cents(200_000), // $6,000 personal
              },
              {
                vehicle_ref: vehicleRef('veh_2'),
                lender_ref: payerRef('l_2'),
                box1InterestPaidCents: cents(700_000), // $7,000 personal -> total $13k -> capped at $10k
              },
              {
                vehicle_ref: vehicleRef('veh_used'),
                lender_ref: payerRef('l_3'),
                box1InterestPaidCents: cents(300_000),
                originalUseStartsWithTaxpayerInd: false,
              },
              {
                vehicle_ref: vehicleRef('veh_foreign'),
                lender_ref: payerRef('l_4'),
                box1InterestPaidCents: cents(300_000),
                finalAssemblyInUsInd: false,
              },
              {
                vehicle_ref: vehicleRef('veh_pre2025'),
                lender_ref: payerRef('l_5'),
                box1InterestPaidCents: cents(300_000),
                loanOriginatedAfter2024Ind: false,
              },
            ],
          },
        },
      });
      const res = computeSchedule1ATier4({
        input: multiVehicle,
        ruleset,
        magiDollars: wholeDollars(95_000),
      });
      expect(res.summary.partIV.disqualifiedVehicleCount).toBe(3);
      expect(res.summary.partIV.line29QualifiedInterestDollars).toBe(13_000);
      expect(res.summary.partIV.line30CappedInterestDollars).toBe(10_000);
      expect(res.summary.partIV.line35PhaseoutReductionDollars).toBe(0);
      expect(res.summary.partIV.line36QualifiedVehicleLoanInterestDeductionDollars).toBe(10_000);
    });

    it('applies CEIL $200 per $1,000 MAGI phaseout boundaries for Single/MFS ($100k) and MFJ ($200k)', () => {
      const ruleset = getRuleset(2026);
      const singleCar = makeInput({
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        deductions: {
          schedule1A: {
            vehicleLoanInterest: [
              {
                vehicle_ref: vehicleRef('veh_1'),
                lender_ref: payerRef('l_1'),
                box1InterestPaidCents: cents(500_000),
              },
            ],
          },
        },
      });
      for (const [magi, expectedReduction, expectedAllowable] of [
        [100_000, 0, 5_000],
        [100_001, 200, 4_800],
        [101_000, 200, 4_800],
        [101_001, 400, 4_600],
      ] as const) {
        const res = computeSchedule1ATier4({
          input: singleCar,
          ruleset,
          magiDollars: wholeDollars(magi),
        });
        expect(res.summary.partIV.line35PhaseoutReductionDollars, `MAGI ${magi}`).toBe(
          expectedReduction
        );
        expect(
          res.summary.partIV.line36QualifiedVehicleLoanInterestDeductionDollars,
          `MAGI ${magi}`
        ).toBe(expectedAllowable);
      }

      const mfjCar = makeInput({
        header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
        deductions: singleCar.deductions,
      });
      expect(
        computeSchedule1ATier4({
          input: mfjCar,
          ruleset,
          magiDollars: wholeDollars(200_001),
        }).summary.partIV.line35PhaseoutReductionDollars
      ).toBe(200);
    });
  });

  describe('Part VI Total & Cross-Form Integration', () => {
    it('combines Parts II–V onto Form 1040 Line 13a, isolates Part V on Form 6251 & Form 1116, and omits schedule1A when inactive', () => {
      // Zero-regression check: no Parts II–IV inputs -> forms.schedule1A is undefined
      const plainReturn = makeInput({
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(7_000_000),
            },
          ],
        },
      });
      const plainComputed = calculateReturn(plainReturn);
      expect(plainComputed.forms.schedule1A).toBeUndefined();
      expect(plainComputed.attachedForms).toContain('SCH_1A');

      // Combined Parts II + III + IV + V + AMT + Form 1116 FTC
      const combined = makeInput({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(12_000_000),
              box12: [
                { code: 'TP', amountCents: cents(1_000_000) }, // $10,000 tips (MAGI $120k <= $150k)
                { code: 'TT', amountCents: cents(500_000) }, // $5,000 overtime (MAGI $120k <= $150k)
              ],
            },
          ],
          interest1099: [
            {
              payer_ref: payerRef('pab_1'),
              box1InterestIncomeCents: cents(0),
              box8TaxExemptInterestCents: cents(10_000_000),
              box9SpecifiedPrivateActivityBondInterestCents: cents(10_000_000),
            },
          ],
          dividends1099: [
            {
              payer_ref: payerRef('div_f'),
              box1aOrdinaryDividendsCents: cents(2_000_000),
              box7ForeignTaxPaidCents: cents(300_000),
              foreignCountryCd: 'GB',
            },
          ],
        },
        deductions: {
          schedule1A: {
            vehicleLoanInterest: [
              {
                vehicle_ref: vehicleRef('veh_1'),
                lender_ref: payerRef('l_1'),
                box1InterestPaidCents: cents(600_000), // MAGI $140k -> full phaseout ($40k excess -> $8k reduction -> $0)
              },
            ],
          },
        },
      });
      const full = calculateReturn(combined);
      const sch1A = full.forms.schedule1A!;
      expect(sch1A).toBeDefined();
      expect(sch1A.isAttached).toBe(true);
      expect(sch1A.partII.line15QualifiedTipsDeductionDollars).toBe(10_000);
      expect(sch1A.partIII.line27QualifiedOvertimeDeductionDollars).toBe(5_000);
      expect(sch1A.partIV.line36QualifiedVehicleLoanInterestDeductionDollars).toBe(0);
      expect(sch1A.partVLine43SeniorDeductionDollars).toBe(2_100); // $6,000 - 6% * ($140k - $75k) = $2,100
      expect(sch1A.line44TotalAdditionalDeductionsDollars).toBe(17_100);
      expect(full.forms.f1040.line13aSchedule1APartV).toBe(17_100);
      expect(full.attachedForms).toContain('SCH_1A');

      // Form 6251 MUST add back ONLY Part V ($2,100), NOT Parts II–IV ($15,000)!
      expect(full.forms.form6251?.seniorDeductionAddBackDollars).toBe(2_100);
      expect(full.forms.form6251?.regularTaxableIncomeUnflooredDollars).toBe(
        full.forms.f1040.line11AdjustedGrossIncome -
          (full.forms.f1040.line14TotalDeductions - 2_100)
      );

      // Form 1116 Line 18 MUST add back ONLY Part V ($2,100) in both full DAG and standalone mode!
      const standalone1116 = computeForm1116Tier3({ input: combined });
      expect(full.forms.form1116?.seniorDeductionLine18AddBackDollars).toBe(2_100);
      expect(standalone1116.seniorDeductionLine18AddBackDollars).toBe(2_100);

      // Standalone snapshot parity
      const snapshot = computeTier2BaselineIncomeSnapshot(combined, getRuleset(2026));
      expect(snapshot.pass3.schedule1A).toEqual(full.forms.pass3?.schedule1A);
      expect(snapshot.pass3.line13aSchedule1APartVDollars).toBe(17_100);
    });

    it('adds back Form 2555 exclusion into Schedule 1-A Part I MAGI and reduces QBI taxable income ceiling', () => {
      const with2555AndQbi = makeInput({
        taxYear: 2026,
        header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(12_000_000),
              box12: [{ code: 'TP', amountCents: cents(1_000_000) }],
            },
          ],
          scheduleC: [
            {
              biz_ref: bizRef('biz_1'),
              principalBusinessActivityCd: '722511',
              grossReceiptsCents: cents(4_000_000),
              materialParticipationInd: true,
            },
          ],
        },
        form2555: [
          {
            owner: 'TAXPAYER',
            employerTypeCd: 'FOREIGN_ENTITY',
            taxHomeCountryCd: 'DE',
            taxHomeEstablishedDt: '2024-01-01',
            qualificationTest: 'PHYSICAL_PRESENCE',
            qualifyingDaysInTaxYear: 365,
            foreignEmployerWagesCents: cents(5_000_000),
          },
        ],
      });
      const full = calculateReturn(with2555AndQbi);
      // AGI = $120k + $40k - half SE ($2,826) - $50k FEIE = $107,174
      // MAGI for Sch 1-A Part I adds back $50k FEIE -> $157,174 -> floor(($157,174 - $150k) / 1000) * $100 = $700 phaseout!
      expect(full.forms.schedule1A?.line3MagiDollars).toBe(
        full.forms.f1040.line11AdjustedGrossIncome +
          full.forms.form2555!.totalNetExcludedForMagiAndFeitwDollars
      );
      expect(full.forms.schedule1A?.partII.line14PhaseoutReductionDollars).toBe(700);
      expect(full.forms.schedule1A?.partII.line15QualifiedTipsDeductionDollars).toBe(9_300);

      // QBI 20% taxable income limitation reflects Line 13a ($9,300)
      const expectedTiBeforeQbi =
        full.forms.f1040.line11AdjustedGrossIncome -
        full.forms.f1040.line12eStandardDeduction -
        full.forms.f1040.line12fNonItemizerCharitableDeduction -
        full.forms.f1040.line13aSchedule1APartV!;
      expect(full.forms.form8995?.taxableIncomeLimitationDollars).toBe(
        Math.floor((expectedTiBeforeQbi * 2_000 + 5_000) / 10_000)
      );
    });
  });
});
