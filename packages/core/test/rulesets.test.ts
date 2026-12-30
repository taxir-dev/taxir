import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  collectAuthorityRefs,
  FILING_STATUSES,
  FORM_IDS,
  getRuleset,
  multiplyDollarsByRateBpsToCents,
  type AuthorityManifest,
} from '../src/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: 2025 | 2026): AuthorityManifest {
  const raw = readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8');
  return JSON.parse(raw) as AuthorityManifest;
}

describe('TaxYearRuleset (TY 2026 & TY 2025) and manifest integrity', () => {
  it('validates every AuthorityRef in rulesets/2026 and rulesets/2025 against sources/<year>/manifest.json', () => {
    for (const year of [2025, 2026] as const) {
      const ruleset = getRuleset(year);
      const manifest = loadManifest(year);
      const refs = collectAuthorityRefs(ruleset);

      expect(manifest.taxYear).toBe(year);
      expect(refs.length).toBeGreaterThan(0);

      for (const ref of refs) {
        expect(ref.effectiveTaxYear).toBe(year);
        expect(ref.citation.length).toBeGreaterThan(0);
        expect(ref.verifiedBy.engineer.length).toBeGreaterThan(0);
        expect(ref.verifiedBy.taxReviewer.length).toBeGreaterThan(0);
        expect(ref.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(manifest.sources[ref.sourceId]).toBeDefined();
      }
    }
  });

  it('enforces contiguous 7-bracket structure and increasing QDCGTW thresholds for all 5 filing statuses', () => {
    for (const year of [2025, 2026] as const) {
      const ruleset = getRuleset(year);
      for (const status of FILING_STATUSES) {
        const brackets = ruleset.ordinaryBrackets[status];
        expect(brackets).toHaveLength(7);
        expect(brackets[0]!.minDollars).toBe(0);
        expect(brackets[6]!.maxDollars).toBeNull();
        for (let i = 0; i < brackets.length - 1; i++) {
          expect(brackets[i]!.maxDollars).toBe(brackets[i + 1]!.minDollars);
          expect(brackets[i]!.rateBps).toBeLessThan(brackets[i + 1]!.rateBps);
        }

        const qdcgtw = ruleset.qdcgtw[status];
        expect(qdcgtw.zeroRateCeilingDollars).toBeLessThan(qdcgtw.fifteenRateCeilingDollars);
      }
    }
  });

  it('verifies TY 2026 Draft Line 12f, OASDI $184,500, and EITC $12,200 parameters', () => {
    const r2026 = getRuleset(2026);
    expect(r2026.standardDeduction.baseByStatus.SINGLE.value).toBe(16_100);
    expect(r2026.standardDeduction.baseByStatus.MFJ.value).toBe(32_200);
    expect(r2026.standardDeduction.baseByStatus.HOH.value).toBe(24_150);

    expect(r2026.nonItemizerCharitableCap.enabled.value).toBe(true);
    expect(r2026.nonItemizerCharitableCap.enabled.authority.status).toBe('IRS_DRAFT');
    expect(r2026.nonItemizerCharitableCap.byFilingStatus.SINGLE.value).toBe(1_000);
    expect(r2026.nonItemizerCharitableCap.byFilingStatus.MFJ.value).toBe(2_000);
    expect(r2026.nonItemizerCharitableCap.byFilingStatus.MFJ.authority.irsFormLine).toContain('12f');

    expect(r2026.payroll.oasdiWageBaseDollars.value).toBe(184_500);
    expect(
      multiplyDollarsByRateBpsToCents(
        r2026.payroll.oasdiWageBaseDollars.value,
        r2026.payroll.oasdiEmployeeRateBps.value
      )
    ).toBe(r2026.payroll.oasdiMaxEmployeeWithholdingCents.value);
    expect(r2026.payroll.oasdiMaxEmployeeWithholdingCents.value).toBe(1_143_900);

    expect(r2026.scopeGates.eitc.investmentIncomeLimitDollars.value).toBe(12_200);
    expect(r2026.scopeGates.eitc.maxAgiMfjDollars.value[3]).toBe(70_244);
  });

  it('verifies TY 2025 Rev. Proc. 2024-40 brackets, P.L. 119-21 std deduction, OASDI $176,100, and $0 Line 12f', () => {
    const r2025 = getRuleset(2025);
    expect(r2025.standardDeduction.baseByStatus.SINGLE.value).toBe(15_750);
    expect(r2025.standardDeduction.baseByStatus.MFJ.value).toBe(31_500);
    expect(r2025.standardDeduction.baseByStatus.HOH.value).toBe(23_625);
    expect(r2025.standardDeduction.additionalAgedOrBlindByStatus.SINGLE.value).toBe(2_000);
    expect(r2025.standardDeduction.additionalAgedOrBlindByStatus.MFJ.value).toBe(1_600);

    expect(r2025.ordinaryBrackets.HOH[4]!.maxDollars).toBe(250_500);
    expect(r2025.qdcgtw.MFS.fifteenRateCeilingDollars).toBe(300_000);

    expect(r2025.nonItemizerCharitableCap.enabled.value).toBe(false);
    for (const status of FILING_STATUSES) {
      expect(r2025.nonItemizerCharitableCap.byFilingStatus[status].value).toBe(0);
    }

    expect(r2025.payroll.oasdiWageBaseDollars.value).toBe(176_100);
    expect(
      multiplyDollarsByRateBpsToCents(
        r2025.payroll.oasdiWageBaseDollars.value,
        r2025.payroll.oasdiEmployeeRateBps.value
      )
    ).toBe(r2025.payroll.oasdiMaxEmployeeWithholdingCents.value);
    expect(r2025.payroll.oasdiMaxEmployeeWithholdingCents.value).toBe(1_091_820);

    expect(r2025.scopeGates.eitc.investmentIncomeLimitDollars.value).toBe(11_950);
    expect(r2025.scopeGates.eitc.maxAgiSingleOrHohOrQssDollars.value[3]).toBe(61_555);
    expect(r2025.scopeGates.eitc.maxAgiMfjDollars.value[3]).toBe(68_675);
  });

  it('verifies TY 2026 and TY 2025 Tier 1 ruleset parameters (OBBBA SALT, Sec 68, Senior, SE/SEP, QBI, CTC, HSA, CapGains)', () => {
    const r2026 = getRuleset(2026);
    expect(r2026.scheduleA.saltBaseCapByStatus.SINGLE.value).toBe(40_400);
    expect(r2026.scheduleA.saltBaseCapByStatus.MFS.value).toBe(20_200);
    expect(r2026.scheduleA.saltMagiThresholdByStatus.SINGLE.value).toBe(505_000);
    expect(r2026.scheduleA.charitableAgiFloorBps.value).toBe(50);
    expect(r2026.scheduleA.sec68Enabled.value).toBe(true);
    expect(r2026.scheduleA.sec68Enabled.authority.status).toBe('IRS_DRAFT');
    expect(r2026.scheduleA.sec68ReductionNumerator.value).toBe(2);
    expect(r2026.scheduleA.sec68ReductionDenominator.value).toBe(37);

    expect(r2026.seniorDeduction.amountPerQualifyingIndividualDollars.value).toBe(6_000);
    expect(r2026.seniorDeduction.magiThresholdByStatus.MFS.value).toBeNull();
    expect(r2026.selfEmployment.sepMaxContributionDollars.value).toBe(72_000);
    expect(r2026.qbi.thresholdByStatus.SINGLE.value).toBe(201_750);
    expect(r2026.qbi.thresholdByStatus.MFS.value).toBe(201_775);
    expect(r2026.qbi.thresholdByStatus.MFJ.value).toBe(403_500);
    expect(r2026.qbi.activeMinimumDeductionDollars.value).toBe(400);
    expect(r2026.childTaxCredit.ctcPerChildDollars.value).toBe(2_200);
    expect(r2026.childTaxCredit.actcMaxPerChildDollars.value).toBe(1_700);
    expect(r2026.hsa.selfLimitDollars.value).toBe(4_400);
    expect(r2026.hsa.familyLimitDollars.value).toBe(8_750);
    expect(r2026.capitalGains.netLossDeductionCapByStatus.MFS.value).toBe(1_500);

    const r2025 = getRuleset(2025);
    expect(r2025.scheduleA.saltBaseCapByStatus.SINGLE.value).toBe(40_000);
    expect(r2025.scheduleA.charitableAgiFloorBps.value).toBe(0);
    expect(r2025.scheduleA.sec68Enabled.value).toBe(false);
    expect(r2025.selfEmployment.sepMaxContributionDollars.value).toBe(70_000);
    expect(r2025.seniorDeduction.magiThresholdByStatus.QSS.value).toBe(75_000);
    expect(r2025.qbi.thresholdByStatus.SINGLE.value).toBe(197_300);
    expect(r2025.qbi.thresholdByStatus.MFJ.value).toBe(394_600);
    expect(r2025.qbi.thresholdByStatus.QSS.value).toBe(197_300);
    expect(r2025.qbi.phaseInRangeByStatus.QSS.value).toBe(50_000);
    expect(r2025.foreignTaxCredit.sec904jDirectCreditCapByStatus.QSS.value).toBe(300);
    expect(r2025.hsa.selfLimitDollars.value).toBe(4_300);
    expect(r2025.hsa.familyLimitDollars.value).toBe(8_550);
    expect(r2025.hsa.acaBronzeCatastrophicEligible.value).toBe(false);

    // Tier 2: QSS Parity Asymmetry ($200k Form 8959 vs $250k Form 8960) & TY 2026 OBBBA AMT vs TY 2025
    expect(r2026.additionalMedicareTax.thresholdByStatus.QSS.value).toBe(200_000);
    expect(r2026.niit.thresholdByStatus.QSS.value).toBe(250_000);
    expect(r2026.amt.exemptionByStatus.SINGLE.value).toBe(90_100);
    expect(r2026.amt.exemptionByStatus.MFJ.value).toBe(140_200);
    expect(r2026.amt.phaseoutThresholdByStatus.SINGLE.value).toBe(500_000);
    expect(r2026.amt.phaseoutThresholdByStatus.MFJ.value).toBe(1_000_000);
    expect(r2026.amt.phaseoutRateBps.value).toBe(5_000);
    expect(r2026.passiveRental.specialAllowanceByStatus.SINGLE.value).toBe(25_000);
    expect(r2026.passiveRental.specialAllowanceByStatus.MFS.value).toBe(12_500);
    expect(r2026.passiveRental.excludeHalfSeTaxFromPalMagi.value).toBe(false);

    expect(r2025.passiveRental.excludeHalfSeTaxFromPalMagi.value).toBe(true);
    expect(r2025.amt.exemptionByStatus.SINGLE.value).toBe(88_100);
    expect(r2025.amt.exemptionByStatus.MFJ.value).toBe(137_000);
    expect(r2025.amt.phaseoutThresholdByStatus.SINGLE.value).toBe(626_350);
    expect(r2025.amt.phaseoutThresholdByStatus.MFJ.value).toBe(1_252_700);
    expect(r2025.amt.phaseoutRateBps.value).toBe(2_500);

    // Verified Rev. Proc. citations (F1)
    expect(r2026.standardDeduction.baseByStatus.SINGLE.authority.citation).toContain('Rev. Proc. 2025-32 § 4.14(1)');
    expect(r2026.qbi.thresholdByStatus.SINGLE.authority.citation).toContain('Rev. Proc. 2025-32 § 4.26');
    expect(r2026.hsa.selfLimitDollars.authority.citation).toContain('Rev. Proc. 2025-19 § 2.01(1)');
    expect(r2026.amt.rate28ThresholdByStatus.SINGLE.authority.citation).toContain('Rev. Proc. 2025-32 § 4.10;');
    expect(r2026.foreignEarnedIncome.maxExclusionDollars.authority.citation).toContain('Rev. Proc. 2025-32 § 4.39');
    expect(r2026.foreignTaxCredit.topOrdinaryRateBps.authority.citation).toContain('Rev. Proc. 2025-32 § 4.01');
    expect(r2025.qbi.thresholdByStatus.SINGLE.authority.citation).toContain('Rev. Proc. 2024-40 § 2.27');
    expect(r2025.hsa.selfLimitDollars.authority.citation).toContain('Rev. Proc. 2024-25 § 2.01(1)');
    expect(r2025.amt.exemptionByStatus.SINGLE.authority.citation).toContain('Rev. Proc. 2024-40 § 2.11');
    expect(r2025.foreignEarnedIncome.maxExclusionDollars.authority.citation).toContain('Rev. Proc. 2024-40 § 2.39');

    // Tier 3: Cross-Border (Form 2555, Form 1116, Form 8938) & Form 8606
    expect(r2026.foreignEarnedIncome.maxExclusionDollars.value).toBe(132_900);
    expect(r2026.foreignEarnedIncome.housingBaseAnnualDollars.value).toBe(21_264);
    expect(r2026.foreignEarnedIncome.housingStandardCapAnnualDollars.value).toBe(39_870);
    expect(r2026.foreignEarnedIncome.housingLimitByLocalityDollars.GB_LONDON.value).toBe(68_600);
    expect(r2026.foreignEarnedIncome.housingLimitByLocalityDollars.CH_ZURICH.value).toBe(67_218);
    expect(r2026.foreignEarnedIncome.housingLimitByLocalityDollars.SG_SINGAPORE.value).toBe(86_700);
    expect(r2026.foreignTaxCredit.sec904jDirectCreditCapByStatus.SINGLE.value).toBe(300);
    expect(r2026.foreignTaxCredit.sec904jDirectCreditCapByStatus.MFJ.value).toBe(600);
    expect(r2026.foreignTaxCredit.carryforwardYears.value).toBe(10);
    expect(r2026.fatcaForm8938.domesticYearEndThresholdByStatus.SINGLE.value).toBe(50_000);
    expect(r2026.fatcaForm8938.abroadAnyDayThresholdByStatus.MFJ.value).toBe(600_000);
    expect(r2026.form8606.line10RatioDecimalPlaces.value).toBe(5);
    expect(r2026.form8606.iraAnnualContributionLimitUnder50Dollars.value).toBe(7_500);
    expect(r2026.form8606.iraCatchUpAge50Dollars.value).toBe(1_100);

    expect(r2025.foreignEarnedIncome.maxExclusionDollars.value).toBe(130_000);
    expect(r2025.foreignEarnedIncome.housingBaseAnnualDollars.value).toBe(20_800);
    expect(r2025.foreignEarnedIncome.housingLimitByLocalityDollars.GB_LONDON.value).toBe(67_000);
    expect(r2025.foreignEarnedIncome.housingLimitByLocalityDollars.CH_ZURICH.value).toBe(39_219);
    expect(r2025.form8606.iraAnnualContributionLimitUnder50Dollars.value).toBe(7_000);
    expect(r2025.form8606.iraCatchUpAge50Dollars.value).toBe(1_000);

    // Tier 1: ESPP (IRC § 423 / Form 3922)
    expect(r2026.espp.qualifyingGrantHoldingYears.value).toBe(2);
    expect(r2026.espp.qualifyingTransferHoldingYears.value).toBe(1);
    expect(r2026.espp.maxStatutoryDiscountBps.value).toBe(1_500);
    expect(r2026.espp.form8949CodeBAuthority.sourceId).toBe('irs-i8949');
    expect(r2026.espp.schedule1Line8kAuthority.sourceId).toBe('irs-f1040-2026-draft');

    expect(r2025.espp.qualifyingGrantHoldingYears.value).toBe(2);
    expect(r2025.espp.qualifyingTransferHoldingYears.value).toBe(1);
    expect(r2025.espp.maxStatutoryDiscountBps.value).toBe(1_500);
    expect(r2025.espp.form8949CodeBAuthority.sourceId).toBe('irs-i8949');
    expect(r2025.espp.schedule1Line8kAuthority.sourceId).toBe('irs-f1040-2025-inst');
  });

  it('covers all FORM_IDS in CapabilityManifest and throws on unsupported tax years', () => {
    for (const year of [2025, 2026] as const) {
      const manifest = getRuleset(year).capabilityManifest;
      for (const formId of FORM_IDS) {
        expect(manifest.forms[formId]).toBeDefined();
      }
      expect(manifest.forms.F1040.status).toBe('SUPPORTED');
      expect(manifest.forms.SCH_B.status).toBe('SUPPORTED');
      expect(manifest.forms.SCH_3.status).toBe('SUPPORTED');
      expect(manifest.forms.FINCEN_114.status).toBe('WARNING_ONLY');

      for (const tier1Supported of [
        'SCH_1',
        'SCH_2',
        'SCH_A',
        'SCH_C',
        'SCH_D',
        'SCH_SE',
        'SCH_8812',
        'F8949',
        'F3922',
        'F8995',
        'F8995A',
        'F8889',
        'SCH_E',
        'F8582',
        'F8959',
        'F8960',
        'F6251',
        'F4868',
        'F1116',
        'F2555',
        'F8938',
        'F8606',
        'SCH_1A',
        'F8880',
        'SCH_EIC',
        'F4562',
        'F8829',
        'F4797',
        'SCH_K1',
        'F7203',
        'F461',
        'F3921',
        'F8801',
        'F4952',
        'F8283',
        'F4547',
      ] as const) {
        expect(manifest.forms[tier1Supported].status, `${year} ${tier1Supported}`).toBe('SUPPORTED');
      }

      for (const gated of ['F8833', 'F3800', 'SCH_F', 'SCH_H', 'F6781', 'F6252', 'F8839', 'F2210'] as const) {
        expect(manifest.forms[gated].status, `${year} ${gated}`).toBe('HARD_BLOCK');
      }
    }

    const r2025 = getRuleset(2025);
    const r2026 = getRuleset(2026);
    expect(r2025.scheduleA.gamblingLossCapRateBps.value).toBe(10_000);
    expect(r2026.scheduleA.gamblingLossCapRateBps.value).toBe(9_000);
    expect(r2025.schedule1Common.educatorExpenseMaxPerPersonDollars.value).toBe(300);
    expect(r2026.schedule1Common.educatorExpenseMaxPerPersonDollars.value).toBe(350);
    expect(r2025.schedule1Common.studentLoanInterest.phaseoutStartByStatus.MFJ.value).toBe(170_000);
    expect(r2026.schedule1Common.studentLoanInterest.phaseoutStartByStatus.MFJ.value).toBe(175_000);
    expect(r2025.saversCredit8880.agiThresholdsByStatus.MFJ.value.rate50MaxDollars).toBe(47_500);
    expect(r2026.saversCredit8880.agiThresholdsByStatus.MFJ.value.rate50MaxDollars).toBe(48_500);
    expect(r2025.eitcSchedule.byQualifyingChildren[3].value.maxCreditDollars).toBe(8_046);
    expect(r2026.eitcSchedule.byQualifyingChildren[3].value.maxCreditDollars).toBe(8_231);
    expect(r2025.passThroughLoss.excessBusinessLossLimitByStatus.SINGLE.value).toBe(313_000);
    expect(r2025.passThroughLoss.excessBusinessLossLimitByStatus.MFJ.value).toBe(626_000);
    expect(r2025.passThroughLoss.excessBusinessLossPermanentInd.value).toBe(false);
    expect(r2026.passThroughLoss.excessBusinessLossLimitByStatus.SINGLE.value).toBe(256_000);
    expect(r2026.passThroughLoss.excessBusinessLossLimitByStatus.MFJ.value).toBe(512_000);
    expect(r2026.passThroughLoss.excessBusinessLossPermanentInd.value).toBe(true);
    expect(r2025.wave7Polish.trumpAccount4547.enabled.value).toBe(false);
    expect(r2025.wave7Polish.trumpAccount4547.pilotContributionDollars.value).toBe(0);
    expect(r2026.wave7Polish.trumpAccount4547.enabled.value).toBe(true);
    expect(r2026.wave7Polish.trumpAccount4547.annualContributionLimitDollars.value).toBe(5_000);
    expect(r2026.wave7Polish.trumpAccount4547.employerSec128ExclusionLimitDollars.value).toBe(2_500);
    expect(r2026.wave7Polish.trumpAccount4547.pilotContributionDollars.value).toBe(1_000);
    expect(r2025.wave7Polish.form8801PriorYearAmt.exemptionByStatus.SINGLE.value).toBe(85_700);
    expect(r2026.wave7Polish.form8801PriorYearAmt.exemptionByStatus.SINGLE.value).toBe(88_100);
    expect(r2026.wave7Polish.form8283SectionAThresholdDollars.value).toBe(500);
    expect(r2026.wave7Polish.form8283SectionBAppraisalThresholdDollars.value).toBe(5_000);

    expect(() => getRuleset(2024 as 2025)).toThrow(RangeError);
  });
});
