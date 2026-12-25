import { describe, expect, it } from 'vitest';
import { calculateReturn, computeForm8606Tier3, computeForm8938Tier3 } from '@taxir/calc';
import {
  assertNoForbiddenIdentityKeys,
  TaxIRReturnInputSchema,
} from '@taxir/core';
import {
  evaluateTier3Form8938And8606Lint,
  lintReturn,
  TIER3_FEIE_2555_LINT_CODES,
  TIER3_FORM_8938_8606_LINT_CODES,
  TIER3_FTC_1116_LINT_CODES,
} from '@taxir/lint';
import { WAVE3_PRIMARY_GOLDEN_RETURNS } from '../src/golden/index.js';
import { STRATUM_5_GOLDEN_RETURNS } from '../src/golden/stratum-5-cross-border.js';
import {
  ALL_STRATUM_7_CASES,
  STRATUM_7_ATS_RETURNS,
  STRATUM_7_VARIANT_CASES,
} from '../src/golden/stratum-7-ats.js';

describe('Stratum 7 Official-Style IRS Pub 1436 ATS Golden Suite (Completing 80/80 Matrix)', () => {
  it('completes the exact 80/80 primary golden matrix (58 Wave 3 + 14 Stratum 5 + 8 Stratum 7) plus 6 reconciled TY 2025 ATS variants', () => {
    expect(WAVE3_PRIMARY_GOLDEN_RETURNS).toHaveLength(58);
    expect(STRATUM_5_GOLDEN_RETURNS).toHaveLength(14);
    expect(STRATUM_7_ATS_RETURNS).toHaveLength(8);
    expect(STRATUM_7_VARIANT_CASES).toHaveLength(6);
    expect(STRATUM_7_ATS_RETURNS.map((c) => c.id)).toEqual([
      'S7-01',
      'S7-02',
      'S7-03',
      'S7-04',
      'S7-05',
      'S7-06',
      'S7-07',
      'S7-08',
    ]);
    expect(STRATUM_7_ATS_RETURNS.map((c) => c.atsScenarioCode)).toEqual([
      'ATS-2026-IND-01',
      'ATS-2026-IND-02',
      'ATS-2026-IND-03',
      'ATS-2026-IND-04',
      'ATS-2026-IND-05',
      'ATS-2026-IND-06',
      'ATS-2026-IND-07',
      'ATS-2026-IND-08',
    ]);
    expect(STRATUM_7_VARIANT_CASES.map((c) => c.atsScenarioCode)).toEqual([
      'ATS-2025-IND-01',
      'ATS-2025-IND-02',
      'ATS-2025-IND-03',
      'ATS-2025-IND-04',
      'ATS-2025-IND-05',
      'ATS-2025-IND-07',
    ]);

    const allPrimaryIds = new Set([
      ...WAVE3_PRIMARY_GOLDEN_RETURNS.map((c) => c.id),
      ...STRATUM_5_GOLDEN_RETURNS.map((c) => c.id),
      ...STRATUM_7_ATS_RETURNS.map((c) => c.id),
    ]);
    expect(allPrimaryIds.size).toBe(80);
  });

  it('validates all 14 Stratum 7 ATS payloads against TaxIRReturnInputSchema and zero-PII boundary', () => {
    for (const item of ALL_STRATUM_7_CASES) {
      expect(() => assertNoForbiddenIdentityKeys(item.input)).not.toThrow();
      const parsed = TaxIRReturnInputSchema.safeParse(item.input);
      expect(parsed.success, `${item.id} failed TaxIRReturnInputSchema`).toBe(true);
    }
  });

  it('achieves $0 exact parity on all 14 ATS scenarios (8 primary TY 2026 + 6 reconciled TY 2025) via live @taxir/calc and live @taxir/lint', () => {
    const tier3CodeSet = new Set<string>([
      ...TIER3_FEIE_2555_LINT_CODES,
      ...TIER3_FTC_1116_LINT_CODES,
      ...TIER3_FORM_8938_8606_LINT_CODES,
    ]);
    const expectedNonTier3WarningsById: Readonly<Record<string, readonly string[]>> = {
      'S7-02': ['WARN_FORM_8867_DUE_DILIGENCE_REQUIRED'],
      'S7-02-2025': ['WARN_FORM_8867_DUE_DILIGENCE_REQUIRED'],
      'S7-03': [
        'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED',
        'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED',
      ],
      'S7-03-2025': [
        'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED',
        'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED',
      ],
    };
    const expectedNonTier3InfosById: Readonly<Record<string, readonly string[]>> = {
      'S7-05': [
        'INFO_SALT_CAP_PHASEOUT_APPLIED',
        'INFO_SEC68_ITEMIZED_CAP_APPLIED',
        'INFO_SCH_D_TAX_WORKSHEET_REQUIRED',
      ],
      'S7-06': ['INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD'],
      'S7-04-2025': ['INFO_PAL_LOSS_SUSPENDED_CARRYFORWARD'],
      'S7-05-2025': [
        'INFO_SALT_CAP_PHASEOUT_APPLIED',
        'INFO_SCH_D_TAX_WORKSHEET_REQUIRED',
      ],
    };

    for (const item of ALL_STRATUM_7_CASES) {
      const liveCalc = calculateReturn(item.input);
      expect(liveCalc.forms.f1040, `${item.id} live f1040`).toEqual(item.expected.f1040);
      expect(liveCalc.forms.scheduleB, `${item.id} live scheduleB`).toEqual(item.expected.scheduleB);
      expect(liveCalc.forms.schedule1, `${item.id} live schedule1`).toEqual(item.expected.schedule1);
      expect(liveCalc.forms.schedule2, `${item.id} live schedule2`).toEqual(item.expected.schedule2);
      expect(liveCalc.forms.schedule3, `${item.id} live schedule3`).toEqual(item.expected.schedule3);
      expect(liveCalc.forms.schedule8812, `${item.id} live schedule8812`).toEqual(
        item.expected.schedule8812
      );
      expect(liveCalc.forms.form8960, `${item.id} live form8960`).toEqual(item.expected.form8960);
      expect(liveCalc.forms.form2555, `${item.id} live form2555`).toEqual(item.expected.form2555);
      expect(liveCalc.forms.form1116, `${item.id} live form1116`).toEqual(item.expected.form1116);
      expect(liveCalc.forms.form8938, `${item.id} live form8938`).toEqual(item.expected.form8938);
      expect(liveCalc.forms.form8606, `${item.id} live form8606`).toEqual(item.expected.form8606);
      expect(liveCalc.attachedForms, `${item.id} live attachedForms`).toEqual(
        item.expected.attachedForms
      );

      const liveLint = lintReturn(item.input, liveCalc);
      expect(liveLint.hardBlocked, `${item.id} live lint hardBlocked`).toBe(false);
      expect(liveLint.passed, `${item.id} live lint passed`).toBe(true);
      const liveTier3LintCodes = [
        ...new Set(liveLint.findings.map((f) => f.code).filter((c) => tier3CodeSet.has(c))),
      ];
      expect(liveTier3LintCodes, `${item.id} live Tier 3 lint codes`).toEqual(
        item.expected.expectedTier3LintCodes
      );

      const nonTier3Findings = liveLint.findings.filter((f) => !tier3CodeSet.has(f.code));
      const nonTier3Errors = nonTier3Findings
        .filter((f) => f.severity === 'ERROR')
        .map((f) => f.code);
      const nonTier3Warnings = nonTier3Findings
        .filter((f) => f.severity === 'WARNING')
        .map((f) => f.code);
      const nonTier3Infos = nonTier3Findings
        .filter((f) => f.severity === 'INFO')
        .map((f) => f.code);
      expect(nonTier3Errors, `${item.id} unexpected non-Tier-3 lint ERRORs`).toEqual([]);
      expect(nonTier3Warnings, `${item.id} unexpected WARN_SINGLE_EMPLOYER_EXCESS_SS`).not.toContain(
        'WARN_SINGLE_EMPLOYER_EXCESS_SS'
      );
      expect(nonTier3Warnings, `${item.id} non-Tier-3 lint WARNINGs`).toEqual(
        expectedNonTier3WarningsById[item.id] ?? []
      );
      expect(nonTier3Infos, `${item.id} non-Tier-3 lint INFOs`).toEqual(
        expectedNonTier3InfosById[item.id] ?? []
      );

      if (!item.isDomesticLiveCalcVerified) {
        const live8938 = computeForm8938Tier3({
          input: item.input,
          form2555: liveCalc.forms.form2555,
        });
        const live8606 = computeForm8606Tier3({ input: item.input });
        expect(live8938, `${item.id} standalone f8938`).toEqual(item.expected.form8938);
        expect(live8606, `${item.id} standalone f8606`).toEqual(item.expected.form8606);

        const standaloneTier3Lint = evaluateTier3Form8938And8606Lint(item.input, undefined, {
          form8938: live8938,
          form8606: live8606,
          form2555Attached: liveCalc.forms.form2555!.isAttached,
        });
        for (const finding of standaloneTier3Lint) {
          expect(item.expected.expectedTier3LintCodes, `${item.id} ${finding.code}`).toContain(
            finding.code
          );
        }
      }
    }
  });

  it('verifies TY 2026 vs TY 2025 statutory ATS contrasts across Scenarios 1, 2, 3, 4, 5, and 7', () => {
    const byId = new Map(ALL_STRATUM_7_CASES.map((c) => [c.id, c]));

    // S7-01 vs S7-01-2025: Line 12f charity, std ded, and verbatim TY 2025 Tax Table + QDCGTW
    const s701 = byId.get('S7-01')!;
    const s701_25 = byId.get('S7-01-2025')!;
    expect(s701.expected.f1040.line12fNonItemizerCharitableDeduction).toBe(1_000);
    expect(s701_25.expected.f1040.line12fNonItemizerCharitableDeduction).toBe(0);
    expect(s701.expected.f1040.line12eStandardDeduction).toBe(16_100);
    expect(s701_25.expected.f1040.line12eStandardDeduction).toBe(15_750);
    expect(s701.expected.f1040.line16Tax).toBe(8_780);
    expect(s701_25.expected.f1040.line16Tax).toBe(9_279);

    // S7-02 vs S7-02-2025: Dual-W-2 excess SS ($184.5k cap vs $176.1k cap)
    const s702 = byId.get('S7-02')!;
    const s702_25 = byId.get('S7-02-2025')!;
    expect(s702.expected.schedule3.line11ExcessSocialSecurityWithheldDollars).toBe(1_271);
    expect(s702_25.expected.schedule3.line11ExcessSocialSecurityWithheldDollars).toBe(1_792);

    // S7-03 vs S7-03-2025: HOH 65+ std ded ($26,200 vs $25,625) + both $6,000 Senior Deduction
    const s703 = byId.get('S7-03')!;
    const s703_25 = byId.get('S7-03-2025')!;
    expect(s703.expected.f1040.line12eStandardDeduction).toBe(26_200);
    expect(s703_25.expected.f1040.line12eStandardDeduction).toBe(25_625);
    expect(s703.expected.f1040.line13aSchedule1APartV).toBe(6_000);
    expect(s703_25.expected.f1040.line13aSchedule1APartV).toBe(6_000);

    // S7-04-2025: TY 2025 excludeHalfSeTaxFromPalMagi=true ($101k PAL MAGI -> -$24,500 rental loss)
    const s704_25 = byId.get('S7-04-2025')!;
    expect(s704_25.expected.schedule1.line5RentalRealEstateRoyaltiesDollars).toBe(-24_500);

    // S7-05 vs S7-05-2025: Both 28% collectibles SCHEDULE_D_TAX_WORKSHEET; TY26 $65,081 vs TY25 $73,000 itemized
    const s705 = byId.get('S7-05')!;
    const s705_25 = byId.get('S7-05-2025')!;
    expect(s705.expected.f1040.taxComputationMethod).toBe('SCHEDULE_D_TAX_WORKSHEET');
    expect(s705_25.expected.f1040.taxComputationMethod).toBe('SCHEDULE_D_TAX_WORKSHEET');
    expect(s705.expected.f1040.line12eStandardDeduction).toBe(65_081);
    expect(s705_25.expected.f1040.line12eStandardDeduction).toBe(73_000);
    expect(s705.expected.f1040.line16Tax).toBe(200_760);
    expect(s705_25.expected.f1040.line16Tax).toBe(199_545);

    // S7-07 vs S7-07-2025: FEIE, London housing cap, reconciled GENERAL gross, Form 8960 FEIE-only MAGI
    const s707 = byId.get('S7-07')!;
    const s707_25 = byId.get('S7-07-2025')!;
    expect(s707.expected.form2555.filings[0]!.proratedMaxExclusionDollars).toBe(132_900);
    expect(s707.expected.form2555.filings[0]!.proratedHousingLimitDollars).toBe(68_600);
    expect(s707_25.expected.form2555.filings[0]!.proratedMaxExclusionDollars).toBe(130_000);
    expect(s707_25.expected.form2555.filings[0]!.proratedHousingLimitDollars).toBe(67_000);
    expect(s707.expected.form1116.baskets[0]!.grossForeignIncomeDollars).toBe(68_364);
    expect(s707_25.expected.form1116.baskets[0]!.grossForeignIncomeDollars).toBe(70_800);
    expect(s707.expected.form8960.magiWithForm2555AddBackDollars).toBe(216_264);
    expect(s707_25.expected.form8960.magiWithForm2555AddBackDollars).toBe(215_800);
    expect(s707.expected.form8960.netInvestmentIncomeTaxLine17Dollars).toBe(0);
    expect(s707_25.expected.form8960.netInvestmentIncomeTaxLine17Dollars).toBe(0);
  });
});
