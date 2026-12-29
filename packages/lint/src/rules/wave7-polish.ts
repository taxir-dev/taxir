import {
  computeForm3921IsoTier7,
  computeForm3921Lot,
  computeForm4547Tier7,
  computeForm4952Tier7,
  computeForm8283Tier7,
} from '@taxir/calc';
import {
  centsFromBigInt,
  dollarsToCents,
  roundCentsToDollars,
  type ComputedFederalReturn,
  type LintCode,
  type LintFinding,
  type TaxIRReturnInput,
  type TaxYearRuleset,
} from '@taxir/core';

/** All 13 Wave 7 lint codes emitted by `evaluateWave7PolishLint`. */
export const WAVE7_LINT_CODES = [
  'ERR_FORM_3921_INVALID_DATE_ORDER',
  'WARN_FORM_3921_W2_ORDINARY_INCOME_MISMATCH',
  'INFO_FORM_3921_ISO_AMT_PREFERENCE_APPLIED',
  'INFO_FORM_8801_MINIMUM_TAX_CREDIT_APPLIED',
  'INFO_FORM_8801_CARRYFORWARD_GENERATED',
  'INFO_FORM_4952_LINE4G_PREFERENTIAL_ELECTION_APPLIED',
  'INFO_FORM_4952_CARRYFORWARD_GENERATED',
  'ERR_FORM_8283_SCHEDULE_REQUIRED',
  'ERR_FORM_8283_QUALIFIED_APPRAISAL_REQUIRED',
  'WARN_FORM_8283_FORM_1098C_OR_CONDITION_MISSING',
  'ERR_FORM_4547_NOT_EFFECTIVE_BEFORE_2026',
  'ERR_FORM_4547_PILOT_INELIGIBLE',
  'WARN_FORM_4547_CONTRIBUTION_LIMIT_EXCEEDED',
] as const satisfies readonly LintCode[];

export type Wave7LintCode = (typeof WAVE7_LINT_CODES)[number];

/** Evaluates Wave 7 validation, warning, and informational rules for Forms 3921, 8801, 4952, 8283, and 4547. */
export function evaluateWave7PolishLint(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  computed?: ComputedFederalReturn
): LintFinding[] {
  const findings: LintFinding[] = [];

  const f3921Auth = ruleset.capabilityManifest.forms.F3921.authority;
  const f8801Auth = ruleset.capabilityManifest.forms.F8801.authority;
  const f4952Auth = ruleset.capabilityManifest.forms.F4952.authority;
  const f8283Auth = ruleset.capabilityManifest.forms.F8283.authority;
  const f4547Auth = ruleset.wave7Polish.trumpAccount4547.enabled.authority;

  // --- Form 3921: ISO exercise & disposition rules ---
  const isoList = input.income.isoExercises ?? [];
  if (isoList.length > 0) {
    isoList.forEach((iso, idx) => {
      const invalidExerciseOrder = iso.dateOptionExercised < iso.dateOptionGranted;
      const invalidSaleOrder =
        iso.isDisposedInTaxYearInd &&
        iso.dateSold !== undefined &&
        iso.dateSold < iso.dateOptionExercised;
      if (invalidExerciseOrder || invalidSaleOrder) {
        const pointers: string[] = [];
        if (invalidExerciseOrder) {
          pointers.push(
            `/income/isoExercises/${idx}/dateOptionGranted`,
            `/income/isoExercises/${idx}/dateOptionExercised`
          );
        }
        if (invalidSaleOrder) {
          pointers.push(`/income/isoExercises/${idx}/dateSold`);
        }
        findings.push({
          code: 'ERR_FORM_3921_INVALID_DATE_ORDER',
          severity: 'ERROR',
          message: `Form 3921 ISO lot "${iso.iso_ref}" has invalid chronological date ordering (grant <= exercise <= sale required).`,
          pointers,
          blockedFormIds: ['F3921'],
          authorityRef: f3921Auth,
        });
      }

      if (
        iso.ordinaryIncomeIncludedInW2Box1Ind &&
        iso.w2Box1ReportedOrdinaryIncomeCents !== undefined
      ) {
        const lotCalc = computeForm3921Lot(iso, input.taxYear);
        const computedOrdinaryCents = dollarsToCents(lotCalc.computed.ordinaryIncomeDollars);
        const reportedCents = iso.w2Box1ReportedOrdinaryIncomeCents;
        const diff =
          computedOrdinaryCents >= reportedCents
            ? computedOrdinaryCents - reportedCents
            : reportedCents - computedOrdinaryCents;
        // Reconcile within exact cent rounding tolerance ($1 = 100 cents for whole-dollar ordinaryIncomeDollars)
        if (diff > centsFromBigInt(100n)) {
          findings.push({
            code: 'WARN_FORM_3921_W2_ORDINARY_INCOME_MISMATCH',
            severity: 'WARNING',
            message: `Form 3921 ISO lot "${iso.iso_ref}" W-2 Box 1 reported ordinary income (${roundCentsToDollars(reportedCents)}) differs from computed disqualifying ordinary income (${lotCalc.computed.ordinaryIncomeDollars}).`,
            pointers: [`/income/isoExercises/${idx}/w2Box1ReportedOrdinaryIncomeCents`],
            authorityRef: f3921Auth,
          });
        }
      }
    });

    const form3921 = computed?.forms.form3921 ?? computeForm3921IsoTier7(input, ruleset);
    if (
      form3921.totalAmtPreferenceLine2iDollars > 0 ||
      form3921.totalAmtDispositionAdjustmentLine2kDollars !== 0
    ) {
      findings.push({
        code: 'INFO_FORM_3921_ISO_AMT_PREFERENCE_APPLIED',
        severity: 'INFO',
        message: `Form 3921 ISO AMT adjustment applied to Form 6251 (Line 2i preference: $${form3921.totalAmtPreferenceLine2iDollars}, Line 2k basis reversal: $${form3921.totalAmtDispositionAdjustmentLine2kDollars}).`,
        pointers: ['/income/isoExercises'],
        authorityRef: f3921Auth,
      });
    }
  }

  // --- Form 8801: Minimum Tax Credit (only emit info findings when computed is available) ---
  const form8801 = computed?.forms.form8801;
  if (form8801 !== undefined && form8801.isAttached) {
    if (form8801.allowableCreditLine25Dollars > 0) {
      findings.push({
        code: 'INFO_FORM_8801_MINIMUM_TAX_CREDIT_APPLIED',
        severity: 'INFO',
        message: `Form 8801 prior-year minimum tax credit of $${form8801.allowableCreditLine25Dollars} applied on Schedule 3 Line 6b (IRC § 53).`,
        pointers: ['/form8801'],
        authorityRef: f8801Auth,
      });
    }
    if (form8801.carryforwardOutLine26Dollars > 0) {
      findings.push({
        code: 'INFO_FORM_8801_CARRYFORWARD_GENERATED',
        severity: 'INFO',
        message: `Form 8801 minimum tax credit carryforward of $${form8801.carryforwardOutLine26Dollars} generated for future tax years (Line 26).`,
        pointers: ['/form8801'],
        authorityRef: f8801Auth,
      });
    }
  }

  // --- Form 4952: Investment Interest Expense Deduction ---
  const form4952 =
    computed?.forms.form4952 ??
    ((input.deductions.itemized?.investmentInterestCents ?? 0) > 0 ||
    (input.investmentInterest4952?.priorYearDisallowedInvestmentInterestCents ?? 0) > 0 ||
    (input.income.scheduleK1 ?? []).some((k) => k.investmentInterestExpenseCents > 0)
      ? computeForm4952Tier7({ input, ruleset, scheduleD: computed?.forms.scheduleD })
      : undefined);
  if (form4952 !== undefined && form4952.isAttached) {
    if (form4952.line4gElectedQualifiedDividendsAndLtcgDollars > 0) {
      findings.push({
        code: 'INFO_FORM_4952_LINE4G_PREFERENTIAL_ELECTION_APPLIED',
        severity: 'INFO',
        message: `Form 4952 Line 4g election applied ($${form4952.line4gElectedQualifiedDividendsAndLtcgDollars} of qualified dividends / LTCG taxed at ordinary rates via Schedule D Tax Worksheet).`,
        pointers: ['/investmentInterest4952/electQualifiedDividendsAndLtcgCents'],
        authorityRef: f4952Auth,
      });
    }
    if (form4952.line7DisallowedCarryforwardOutDollars > 0) {
      findings.push({
        code: 'INFO_FORM_4952_CARRYFORWARD_GENERATED',
        severity: 'INFO',
        message: `Form 4952 disallowed investment interest carryforward of $${form4952.line7DisallowedCarryforwardOutDollars} generated for future tax years (Line 7).`,
        pointers: ['/investmentInterest4952'],
        authorityRef: f4952Auth,
      });
    }
  }

  // --- Form 8283: Noncash Charitable Contributions (> $500) ---
  const gifts8283 = input.noncashCharity8283 ?? [];
  if (input.scopeTriggers?.hasNoncashCharityOver500Form8283 === true && gifts8283.length === 0) {
    findings.push({
      code: 'ERR_FORM_8283_SCHEDULE_REQUIRED',
      severity: 'ERROR',
      message:
        'Noncash charitable contributions over $500 require itemized Form 8283 entries in noncashCharity8283[].',
      pointers: ['/scopeTriggers/hasNoncashCharityOver500Form8283'],
      blockedFormIds: ['F8283'],
      authorityRef: f8283Auth,
    });
  }

  if (gifts8283.length > 0) {
    const form8283 = computed?.forms.form8283 ?? computeForm8283Tier7(input, ruleset);
    const giftCalcByRef = new Map(form8283.gifts.map((g) => [g.gift_8283_ref, g]));
    const sectionAThreshold = ruleset.wave7Polish.form8283SectionAThresholdDollars.value;

    gifts8283.forEach((g, idx) => {
      const calcGift = giftCalcByRef.get(g.gift_8283_ref);
      const netFmvDollars = calcGift?.netFmvDollars ?? 0;

      if (
        calcGift?.requiresQualifiedAppraisal === true &&
        (!g.hasQualifiedAppraisalInd || !g.hasDoneeAcknowledgmentInd)
      ) {
        const pointers: string[] = [];
        if (!g.hasQualifiedAppraisalInd) {
          pointers.push(`/noncashCharity8283/${idx}/hasQualifiedAppraisalInd`);
        }
        if (!g.hasDoneeAcknowledgmentInd) {
          pointers.push(`/noncashCharity8283/${idx}/hasDoneeAcknowledgmentInd`);
        }
        findings.push({
          code: 'ERR_FORM_8283_QUALIFIED_APPRAISAL_REQUIRED',
          severity: 'ERROR',
          message: `Form 8283 Section B gift "${g.gift_8283_ref}" (net FMV $${netFmvDollars} > $${ruleset.wave7Polish.form8283SectionBAppraisalThresholdDollars.value}) requires both a qualified appraisal and donee acknowledgment (IRC § 170(f)(11)).`,
          pointers,
          blockedFormIds: ['F8283'],
          authorityRef: f8283Auth,
        });
      }

      if (
        (g.propertyCategory === 'VEHICLE_BOAT_PLANE' &&
          netFmvDollars > sectionAThreshold &&
          !g.hasForm1098CInd) ||
        (g.propertyCategory === 'CLOTHING_HOUSEHOLD' &&
          !g.isGoodUsedConditionOrBetterInd &&
          !g.hasQualifiedAppraisalInd)
      ) {
        findings.push({
          code: 'WARN_FORM_8283_FORM_1098C_OR_CONDITION_MISSING',
          severity: 'WARNING',
          message:
            g.propertyCategory === 'VEHICLE_BOAT_PLANE'
              ? `Form 8283 vehicle/boat/plane gift "${g.gift_8283_ref}" over $${sectionAThreshold} is missing Form 1098-C acknowledgment confirmation.`
              : `Form 8283 clothing/household gift "${g.gift_8283_ref}" is not in good used condition or better and lacks a qualified appraisal; deduction reduced to $0 (IRC § 170(f)(16)).`,
          pointers: [
            g.propertyCategory === 'VEHICLE_BOAT_PLANE'
              ? `/noncashCharity8283/${idx}/hasForm1098CInd`
              : `/noncashCharity8283/${idx}/isGoodUsedConditionOrBetterInd`,
          ],
          authorityRef: f8283Auth,
        });
      }
    });
  }

  // --- Form 4547: Trump Account Elections (P.L. 119-21 § 70204) ---
  const trumpAccounts = input.trumpAccounts4547 ?? [];
  if (trumpAccounts.length > 0) {
    const enabled = ruleset.wave7Polish.trumpAccount4547.enabled.value;
    if (!enabled) {
      findings.push({
        code: 'ERR_FORM_4547_NOT_EFFECTIVE_BEFORE_2026',
        severity: 'ERROR',
        message: `Form 4547 Trump Account elections are not effective for Tax Year ${input.taxYear} (P.L. 119-21 § 70204; effective after Dec. 31, 2025).`,
        pointers: ['/trumpAccounts4547'],
        blockedFormIds: ['F4547'],
        authorityRef: f4547Auth,
      });
    } else {
      const form4547 = computed?.forms.form4547 ?? computeForm4547Tier7(input, ruleset);
      if (form4547.ineligiblePilotCount > 0) {
        const pointers: string[] = [];
        const calcByRef = new Map(form4547.accounts.map((a) => [a.trump_account_ref, a]));
        trumpAccounts.forEach((a, idx) => {
          if (
            a.electsSection6434PilotContributionInd &&
            calcByRef.get(a.trump_account_ref)?.pilotContributionEligibleInd === false
          ) {
            pointers.push(`/trumpAccounts4547/${idx}/electsSection6434PilotContributionInd`);
          }
        });
        findings.push({
          code: 'ERR_FORM_4547_PILOT_INELIGIBLE',
          severity: 'ERROR',
          message: `One or more Form 4547 accounts (${form4547.ineligiblePilotCount}) fail IRC § 6434 pilot contribution eligibility requirements (under 18, valid work SSN, born 2025–2028, U.S. citizen, no prior election).`,
          pointers: pointers.length > 0 ? pointers : ['/trumpAccounts4547'],
          blockedFormIds: ['F4547'],
          authorityRef: f4547Auth,
        });
      }

      if (
        form4547.totalExcessContributionsDollars > 0 ||
        form4547.totalEmployerExcessOverCapDollars > 0
      ) {
        findings.push({
          code: 'WARN_FORM_4547_CONTRIBUTION_LIMIT_EXCEEDED',
          severity: 'WARNING',
          message: `Form 4547 contributions exceed annual limits (excess total contributions: $${form4547.totalExcessContributionsDollars} over $${ruleset.wave7Polish.trumpAccount4547.annualContributionLimitDollars.value}; excess employer § 128: $${form4547.totalEmployerExcessOverCapDollars} over $${ruleset.wave7Polish.trumpAccount4547.employerSec128ExclusionLimitDollars.value}).`,
          pointers: ['/trumpAccounts4547'],
          authorityRef: f4547Auth,
        });
      }
    }
  }

  return findings;
}
