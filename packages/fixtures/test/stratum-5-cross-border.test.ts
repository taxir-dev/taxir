import { describe, expect, it } from 'vitest';
import {
  assertNoForbiddenIdentityKeys,
  cents,
  getRuleset,
  TaxIRReturnInputSchema,
  wholeDollars,
} from '@taxir/core';
import { calculateReturn, computeForm8606Tier3, computeForm8938Tier3 } from '@taxir/calc';
import {
  evaluateTier3Form8938And8606Lint,
  lintReturn,
  TIER3_FEIE_2555_LINT_CODES,
  TIER3_FORM_8938_8606_LINT_CODES,
  TIER3_FTC_1116_LINT_CODES,
} from '@taxir/lint';
import {
  ALL_STRATUM_5_CASES,
  STRATUM_5_GOLDEN_RETURNS,
  STRATUM_5_VARIANT_CASES,
} from '../src/golden/stratum-5-cross-border.js';

describe('Stratum 5 Tier 3 Cross-Border & Backdoor Roth Golden Suite', () => {
  it('contains exact 14 curated primary TY 2026 cases + 6 TY 2025/boundary variants', () => {
    expect(STRATUM_5_GOLDEN_RETURNS).toHaveLength(14);
    expect(STRATUM_5_GOLDEN_RETURNS.map((c) => c.id)).toEqual([
      'S5-01',
      'S5-02',
      'S5-03',
      'S5-04',
      'S5-05',
      'S5-06',
      'S5-07',
      'S5-08',
      'S5-09',
      'S5-10',
      'S5-11',
      'S5-12',
      'S5-13',
      'S5-14',
    ]);
    expect(STRATUM_5_GOLDEN_RETURNS.every((c) => c.isPrimary && c.taxYear === 2026)).toBe(true);
    expect(STRATUM_5_VARIANT_CASES).toHaveLength(6);

    const uniqueIds = new Set(ALL_STRATUM_5_CASES.map((c) => c.id));
    expect(uniqueIds.size).toBe(20);
  });

  it('validates all 20 Stratum 5 payloads against TaxIRReturnInputSchema and zero-PII boundary', () => {
    for (const item of ALL_STRATUM_5_CASES) {
      expect(() => assertNoForbiddenIdentityKeys(item.input)).not.toThrow();
      const parsed = TaxIRReturnInputSchema.safeParse(item.input);
      expect(parsed.success, `${item.id} failed TaxIRReturnInputSchema`).toBe(true);
    }
  });

  it('achieves $0 exact parity across all 20 Stratum 5 cases via live calculateReturn, computeForm8938Tier3, computeForm8606Tier3, and lintReturn', () => {
    const tier3CodeSet = new Set<string>([
      ...TIER3_FEIE_2555_LINT_CODES,
      ...TIER3_FTC_1116_LINT_CODES,
      ...TIER3_FORM_8938_8606_LINT_CODES,
    ]);
    const expectedNonTier3WarningsById: Readonly<Record<string, readonly string[]>> = {
      'S5-11': ['WARN_FORM_8867_DUE_DILIGENCE_REQUIRED'],
      'S5-12': ['WARN_FORM_8867_DUE_DILIGENCE_REQUIRED'],
      'S5-14-2025': ['WARN_AMBIGUOUS_AGE_BAND_CONFIRMATION_REQUIRED'],
    };

    for (const item of ALL_STRATUM_5_CASES) {
      const ruleset = getRuleset(item.taxYear);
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

      // Cross-verify live @taxir/calc Form 8938 & Form 8606 engines directly
      const live8938 = computeForm8938Tier3({
        input: item.input,
        ruleset,
        form2555: liveCalc.forms.form2555,
      });
      const live8606 = computeForm8606Tier3({ input: item.input, ruleset });
      expect(live8938, `${item.id} live f8938 mismatch`).toEqual(item.expected.form8938);
      expect(live8606, `${item.id} live f8606 mismatch`).toEqual(item.expected.form8606);

      const liveFullLint = lintReturn(item.input, liveCalc);
      expect(liveFullLint.hardBlocked, `${item.id} live lint hardBlocked`).toBe(false);
      expect(liveFullLint.passed, `${item.id} live lint passed`).toBe(item.id !== 'S5-14-2025');
      const liveTier3LintCodes = [
        ...new Set(liveFullLint.findings.map((f) => f.code).filter((c) => tier3CodeSet.has(c))),
      ];
      expect(liveTier3LintCodes, `${item.id} live Tier 3 lint codes`).toEqual(
        item.expected.expectedTier3LintCodes
      );

      const nonTier3Findings = liveFullLint.findings.filter((f) => !tier3CodeSet.has(f.code));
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
      expect(nonTier3Infos, `${item.id} non-Tier-3 lint INFOs`).toEqual([]);

      // Cross-verify live @taxir/lint Tier 3 Form 8938/8606 rules
      const form2555Attached = Boolean(liveCalc.forms.form2555?.isAttached);
      const liveLintWithCtx = evaluateTier3Form8938And8606Lint(item.input, ruleset, {
        form8938: live8938,
        form8606: live8606,
        form2555Attached,
      });
      const liveLintStandalone = evaluateTier3Form8938And8606Lint(item.input, ruleset, {
        form2555Attached,
      });
      expect(liveLintWithCtx, `${item.id} lint ctx vs standalone`).toEqual(liveLintStandalone);
      for (const finding of liveLintWithCtx) {
        expect(item.expected.expectedTier3LintCodes, `${item.id} expected ${finding.code}`).toContain(
          finding.code
        );
      }
    }
  });

  it('verifies every key statutory cross-border & Backdoor Roth invariant across S5-01..S5-14 and TY 2025 pairs', () => {
    const byId = new Map(ALL_STRATUM_5_CASES.map((c) => [c.id, c]));

    // S5-01 vs S5-01-2025: FEIE $132,900 + $13,736 housing vs $130,000 + $14,200 housing
    const s501 = byId.get('S5-01')!;
    const s501_25 = byId.get('S5-01-2025')!;
    expect(s501.expected.form2555.filings[0]!.foreignEarnedIncomeExclusionDollars).toBe(132_900);
    expect(s501.expected.form2555.filings[0]!.housingExclusionDollars).toBe(13_736);
    expect(s501.expected.form2555.schedule1Line8dExclusionDollars).toBe(-146_636);
    expect(s501.expected.f1040.taxComputationMethod).toBe('FEITW');
    expect(s501_25.expected.form2555.filings[0]!.foreignEarnedIncomeExclusionDollars).toBe(130_000);
    expect(s501_25.expected.form2555.filings[0]!.housingExclusionDollars).toBe(14_200);

    // S5-02: Partial-year PPT 280/365 + London housing cap
    const s502 = byId.get('S5-02')!;
    expect(s502.expected.form2555.filings[0]!.qualifies).toBe(true);
    expect(s502.expected.form2555.filings[0]!.proratedMaxExclusionDollars).toBe(101_951);
    expect(s502.expected.form2555.filings[0]!.proratedHousingLimitDollars).toBe(52_625);

    // S5-03 vs S5-03-2025: Zurich $67,218 (TY26) vs $39,219 (TY25)
    const s503 = byId.get('S5-03')!;
    const s503_25 = byId.get('S5-03-2025')!;
    expect(s503.expected.form2555.filings[0]!.proratedHousingLimitDollars).toBe(67_218);
    expect(s503_25.expected.form2555.filings[0]!.proratedHousingLimitDollars).toBe(39_219);

    // S5-04: IRC § 911(f)(2) capital gain excess exact $3,585
    const s504 = byId.get('S5-04')!;
    expect(s504.expected.f1040.line15TaxableIncome).toBe(23_900);
    expect(s504.expected.f1040.line16Tax).toBe(3_585);
    expect(s504.expected.f1040.taxComputationMethod).toBe('FEITW');

    // S5-05 vs S5-05-NO-TOTALIZATION: SE exemption vs full SE tax
    const s505 = byId.get('S5-05')!;
    const s505NoTot = byId.get('S5-05-NO-TOTALIZATION')!;
    expect(s505.expected.schedule2.line4SelfEmploymentTaxDollars).toBe(0);
    expect(s505.expected.form2555.schedule1Line24jHousingDeductionDollars).toBe(18_606);
    expect(s505.expected.expectedTier3LintCodes).toContain('INFO_TOTALIZATION_SE_EXEMPTION_APPLIED');
    expect(s505NoTot.expected.schedule2.line4SelfEmploymentTaxDollars).toBeGreaterThan(20_000);

    // S5-06: § 904(j) direct passive credit bypass ($550 <= $600 MFJ)
    const s506 = byId.get('S5-06')!;
    expect(s506.expected.form1116.isAttached).toBe(false);
    expect(s506.expected.form1116.usedSec904jDirectCreditBypass).toBe(true);
    expect(s506.expected.schedule3.line1ForeignTaxCreditDollars).toBe(550);
    expect(s506.expected.expectedTier3LintCodes).toContain('INFO_FORM_1116_SEC904J_DIRECT_BYPASS');

    // S5-07: Multi-basket (3 baskets + carryforward)
    const s507 = byId.get('S5-07')!;
    expect(s507.expected.form1116.baskets).toHaveLength(3);
    expect(s507.expected.form1116.totalExcessCreditCarryforwardOutDollars).toBeGreaterThan(0);

    // S5-08: Form 2555 Line 12 scale-down
    const s508 = byId.get('S5-08')!;
    expect(s508.expected.form1116.baskets[0]!.form2555DisallowedTaxesDollars).toBe(33_225);
    expect(s508.expected.form1116.baskets[0]!.creditableCurrentTaxesDollars).toBe(16_775);

    // S5-09: Senior $6,000 add-back on Form 1116 Line 18
    const s509 = byId.get('S5-09')!;
    expect(s509.expected.form1116.seniorDeductionLine18AddBackDollars).toBe(6_000);
    expect(s509.expected.form1116.baskets[0]!.worldwideDenominatorLine18Dollars).toBe(
      s509.expected.f1040.line15TaxableIncome + 6_000
    );

    // S5-10: 10-year FIFO carryover (2015 expired)
    const s510 = byId.get('S5-10')!;
    expect(s510.expected.form1116.baskets[0]!.expiredCarryoverDollars).toBe(2_000);
    expect(s510.expected.form1116.baskets[0]!.priorCarryoverAvailableDollars).toBe(4_500);

    // S5-11: Form 1116 before Schedule 8812 shifts CTC into ACTC (Lines 3a–3g apportionment: $2,786 FTC, $214 carryforward)
    const s511 = byId.get('S5-11')!;
    expect(s511.expected.f1040.line20Schedule3NonrefundableCredits).toBe(2_786);
    expect(s511.expected.form1116.totalExcessCreditCarryforwardOutDollars).toBe(214);
    expect(s511.expected.schedule8812.nonrefundableCreditLine19Dollars).toBe(1_857);
    expect(s511.expected.schedule8812.additionalChildTaxCreditLine28Dollars).toBe(2_543);

    // S5-12: Form 2555 bars ACTC + adds back to Form 8960 Line 13 NIIT ($1,140)
    const s512 = byId.get('S5-12')!;
    expect(s512.expected.schedule8812.additionalChildTaxCreditLine28Dollars).toBe(0);
    expect(s512.expected.form8960.magiWithForm2555AddBackDollars).toBe(wholeDollars(295_800));
    expect(s512.expected.form8960.netInvestmentIncomeTaxLine17Dollars).toBe(1_140);
    expect(s512.expected.f1040.line24TotalTax).toBeGreaterThanOrEqual(1_140);

    // S5-13 domestic vs abroad variants
    const s513 = byId.get('S5-13')!;
    const s513Below = byId.get('S5-13-ABROAD-BELOW')!;
    const s513Above = byId.get('S5-13-ABROAD-ABOVE')!;
    expect(s513.expected.form8938.isAttached).toBe(true);
    expect(s513.expected.form8938.partIDepositAndCustodialCount).toBe(1);
    expect(s513.expected.form8938.partIIOtherAssetsCount).toBe(1);
    expect(s513.expected.form8938.partIIITotalTaxItemsDollars).toBe(4_200);
    expect(s513Below.expected.form8938.isAttached).toBe(false);
    expect(s513Below.expected.form8938.requiresFbarWarning).toBe(true);
    expect(s513Above.expected.form8938.isAttached).toBe(true);

    // S5-14 vs S5-14-2025: Clean vs Pro-Rata + TY 2025 excess check
    const s514 = byId.get('S5-14')!;
    const s514_25 = byId.get('S5-14-2025')!;
    expect(s514.expected.form8606.filings[0]!.line10NontaxableRatioScaled100k).toBe(100_000);
    expect(s514.expected.form8606.filings[0]!.taxableRothConversionDollars).toBe(0);
    expect(s514.expected.form8606.filings[1]!.line10NontaxableRatioScaled100k).toBe(8_600);
    expect(s514.expected.form8606.filings[1]!.nontaxablePortionOfDistributionsAndConversionsDollars).toBe(740);
    expect(s514.expected.form8606.filings[1]!.taxableRothConversionDollars).toBe(7_860);
    expect(s514.expected.form8606.filings[1]!.endingBasisCarryforwardDollars).toBe(7_860);
    expect(s514_25.expected.expectedTier3LintCodes).toContain('ERR_FORM_8606_EXCESS_IRA_CONTRIBUTION');
    expect(s514_25.expected.form8606.filings[0]!.excessNondeductibleContributionDollars).toBe(500);
    expect(s514_25.expected.form8606.filings[1]!.excessNondeductibleContributionDollars).toBe(600);
    // TY 2025 SSA OASDI wage base ($176,100 -> $10,918.20 max SS tax) respected on Taxpayer W-2
    expect(s514_25.input.income.w2[0]!.box3SsWagesCents).toBe(cents(17_610_000));
    expect(s514_25.input.income.w2[0]!.box4SsTaxWithheldCents).toBe(cents(1_091_820));
  });
});
