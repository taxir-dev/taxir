import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  roundCentsToDollars,
  type ComputedFederalReturn,
  type LintCode,
  type LintFinding,
  type TaxIRReturnInput,
  type TaxYearRuleset,
} from '@taxir/core';

/** Wave 4 lint codes emitted by `evaluateWave4Lint`. */
export const WAVE4_LINT_CODES = [
  'WARN_FORM_2441_DCAP_WITHOUT_EXPENSES',
  'WARN_FORM_2441_PROVIDER_ID_MISSING',
  'INFO_FORM_8863_STUDENT_DISQUALIFIED',
  'WARN_FORM_8863_DUPLICATE_STUDENT_CREDIT',
  'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED',
  'WARN_FORM_8962_MISSING_SLCSP',
  'INFO_FORM_8962_TY2026_CLIFF_FULL_REPAYMENT',
  'INFO_FORM_5329_ADDITIONAL_TAX_APPLIED',
  'INFO_FORM_5329_RMD_WAIVER_STATEMENT_REQUIRED',
] as const satisfies readonly LintCode[];

export type Wave4LintCode = (typeof WAVE4_LINT_CODES)[number];

/** Evaluates Wave 4 Form 2441, Form 8863, Form 8962, and Form 5329 advisories. */
export function evaluateWave4Lint(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  computed?: ComputedFederalReturn
): LintFinding[] {
  const findings: LintFinding[] = [];

  // 1. Form 2441 advisories
  const cc = input.credits?.childCare2441;
  const totalBox10Cents = input.income.w2.reduce(
    (sum, w2) => addCents(sum, w2.box10DependentCareBenefitsCents),
    ZERO_CENTS
  );
  const totalDcapCents = addCents(totalBox10Cents, cc?.carryoverPriorYearDcapCents ?? ZERO_CENTS);
  const totalExpensesCents = (cc?.qualifyingPersons ?? []).reduce(
    (sum, p) => addCents(sum, p.expensesPaidCents),
    ZERO_CENTS
  );

  if (totalDcapCents > 0 && ((cc?.qualifyingPersons.length ?? 0) === 0 || totalExpensesCents === 0)) {
    findings.push({
      code: 'WARN_FORM_2441_DCAP_WITHOUT_EXPENSES',
      severity: 'WARNING',
      message:
        'Dependent care benefits (W-2 Box 10 / carryover) are reported without qualifying care expenses; unsubstantiated benefits become taxable on Form 1040 Line 1e.',
      pointers: ['/income/w2', '/credits/childCare2441/qualifyingPersons'],
      authorityRef: ruleset.childCare2441.dcapMaxExclusionDollars.authority,
    });
  }

  if (cc !== undefined) {
    const missingIdIdx: string[] = [];
    cc.providers.forEach((p, idx) => {
      if (!p.providerIdFurnishedInd) {
        missingIdIdx.push(`/credits/childCare2441/providers/${idx}/providerIdFurnishedInd`);
      }
    });
    if (missingIdIdx.length > 0) {
      findings.push({
        code: 'WARN_FORM_2441_PROVIDER_ID_MISSING',
        severity: 'WARNING',
        message:
          'One or more Form 2441 care providers are missing identifying numbers; due diligence documentation is required to claim the credit or DCAP exclusion.',
        pointers: missingIdIdx,
        authorityRef: ruleset.childCare2441.maxExpensesOnePersonDollars.authority,
      });
    } else if (totalExpensesCents > 0 && cc.providers.length === 0) {
      findings.push({
        code: 'WARN_FORM_2441_PROVIDER_ID_MISSING',
        severity: 'WARNING',
        message:
          'Form 2441 qualifying care expenses are reported without any care provider record in Part I.',
        pointers: ['/credits/childCare2441/providers'],
        authorityRef: ruleset.childCare2441.maxExpensesOnePersonDollars.authority,
      });
    }
  }

  // 2. Form 8863 advisories
  const ed = input.credits?.education8863;
  if (ed !== undefined && ed.students.length > 0) {
    const seenKeys = new Set<string>();
    const dupPointers: string[] = [];
    ed.students.forEach((st, idx) => {
      const key =
        st.studentRole === 'DEPENDENT' ? `DEPENDENT:${st.dep_ref ?? ''}` : st.studentRole;
      if (seenKeys.has(key)) {
        dupPointers.push(`/credits/education8863/students/${idx}`);
      } else {
        seenKeys.add(key);
      }
    });
    if (dupPointers.length > 0) {
      findings.push({
        code: 'WARN_FORM_8863_DUPLICATE_STUDENT_CREDIT',
        severity: 'WARNING',
        message:
          'More than one Form 8863 education credit claim references the same student; only one credit (AOTC or LLC) may be claimed per student per tax year.',
        pointers: dupPointers,
        authorityRef: ruleset.education8863.aotcMaxPerStudentDollars.authority,
      });
    }

    const f8863 = computed?.forms.form8863;
    const depByRef = new Map(input.dependents.map((d) => [d.dep_ref, d]));
    const requireSsn = ruleset.education8863.requireValidWorkSsnForEducationCredits.value;
    const claimantHasSsn =
      input.header.filingStatus === 'MFJ'
        ? input.header.taxpayerHasValidWorkSsnInd || input.header.spouseHasValidWorkSsnInd
        : input.header.taxpayerHasValidWorkSsnInd;
    const isClaimantDisqualified =
      input.header.filingStatus === 'MFS' ||
      input.header.canBeClaimedAsDependent ||
      (input.header.filingStatus === 'MFJ' && input.header.spouseCanBeClaimedAsDependent);

    const hasDisqualifiedStudent =
      f8863 !== undefined
        ? f8863.students.some((s) => !s.eligible)
        : ed.students.some((st) => {
            const slip =
              st.f1098t_ref !== undefined
                ? ed.form1098T.find((f) => f.f1098t_ref === st.f1098t_ref)
                : undefined;
            const dep = st.dep_ref !== undefined ? depByRef.get(st.dep_ref) : undefined;
            const studentSsn =
              st.hasValidWorkSsnInd ??
              (st.studentRole === 'TAXPAYER'
                ? input.header.taxpayerHasValidWorkSsnInd
                : st.studentRole === 'SPOUSE'
                  ? input.header.spouseHasValidWorkSsnInd
                  : (dep?.hasValidWorkSsnInd ?? true));
            const received1098T = st.receivedForm1098TInd ?? slip !== undefined;
            const hasSchoolRef = st.school_ref !== undefined || slip?.school_ref !== undefined;
            const halfTime = st.enrolledHalfTimeInd ?? slip?.box8HalfTimeStudentInd ?? true;
            const completed4Yrs =
              st.completedFirst4YearsBeforeTaxYearInd ??
              Boolean(slip?.box9GraduateStudentInd || st.priorAotcYearsClaimed >= 4);
            return (
              isClaimantDisqualified ||
              (requireSsn && (!claimantHasSsn || !studentSsn)) ||
              (!received1098T && !hasSchoolRef) ||
              (st.creditType === 'AOTC' &&
                (completed4Yrs || !halfTime || !st.pursuingDegreeInd || st.hasFelonyDrugConvictionInd))
            );
          });

    if (hasDisqualifiedStudent) {
      findings.push({
        code: 'INFO_FORM_8863_STUDENT_DISQUALIFIED',
        severity: 'INFO',
        message:
          'One or more students on Form 8863 do not meet statutory eligibility requirements (filing status, dependency, valid work SSN for TY 2026+, enrollment, 4-year limit, or Form 1098-T documentation).',
        pointers: ['/credits/education8863/students'],
        authorityRef: ruleset.education8863.requireValidWorkSsnForEducationCredits.authority,
      });
    }

    const aotcClaimed =
      f8863 !== undefined
        ? f8863.aotcClaimedCount > 0
        : !isClaimantDisqualified &&
          (!requireSsn || claimantHasSsn) &&
          ed.students.some((st) => st.creditType === 'AOTC' && !st.hasFelonyDrugConvictionInd);
    if (aotcClaimed) {
      findings.push({
        code: 'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED',
        severity: 'WARNING',
        message:
          'American Opportunity Tax Credit (Form 8863 AOTC) claims require Paid Preparer Due Diligence (Form 8867 / IRC § 6695(g)) when prepared professionally.',
        pointers: ['/credits/education8863/students'],
        authorityRef: ruleset.education8863.aotcMaxPerStudentDollars.authority,
      });
    }
  }

  // 3. Form 8962 advisories
  const aca = input.credits?.aca8962;
  if (aca !== undefined) {
    const missingSlcspPointers: string[] = [];
    aca.form1095A.forEach((slip, idx) => {
      if (slip.isVoidInd) {
        return;
      }
      if (slip.all12MonthsIdenticalInd || slip.monthlyRows.length === 0) {
        if (slip.annualEnrollmentPremiumCents > 0 && slip.annualSlcspPremiumCents === 0) {
          missingSlcspPointers.push(`/credits/aca8962/form1095A/${idx}/annualSlcspPremiumCents`);
        }
      } else {
        slip.monthlyRows.forEach((row, rIdx) => {
          if (
            !row.ineligibleForPtcMonthInd &&
            row.enrollmentPremiumCents > 0 &&
            row.slcspPremiumCents === 0
          ) {
            missingSlcspPointers.push(
              `/credits/aca8962/form1095A/${idx}/monthlyRows/${rIdx}/slcspPremiumCents`
            );
          }
        });
      }
    });
    if (missingSlcspPointers.length > 0) {
      findings.push({
        code: 'WARN_FORM_8962_MISSING_SLCSP',
        severity: 'WARNING',
        message:
          'Active Form 1095-A reports enrollment premiums with $0 SLCSP premium; verify the correct benchmark SLCSP via the Marketplace tool before finalizing Form 8962.',
        pointers: missingSlcspPointers,
        authorityRef: ruleset.acaPtc8962.enforce400FplCliff.authority,
      });
    }

    const f8962 = computed?.forms.form8962;
    if (ruleset.acaPtc8962.enforce400FplCliff.value) {
      const cliffUncapped =
        f8962 !== undefined
          ? f8962.excessAptcRepaymentLine29Dollars > 0 && f8962.repaymentCapLine28Dollars === null
          : !ruleset.acaPtc8962.repaymentCaps.value.enabled &&
            aca.form1095A.some((s) => !s.isVoidInd && s.annualAptcPaidCents > 0);
      if (cliffUncapped) {
        findings.push({
          code: 'INFO_FORM_8962_TY2026_CLIFF_FULL_REPAYMENT',
          severity: 'INFO',
          message:
            'Under TY 2026+ rules (P.L. 119-21 § 71305), excess APTC repayment is uncapped with no Table 5 repayment limitation.',
          pointers: ['/credits/aca8962/form1095A'],
          authorityRef: ruleset.acaPtc8962.repaymentCaps.authority,
        });
      }
    }
  }

  // 4. Form 5329 advisories
  const f5329Input = input.form5329;
  if (f5329Input !== undefined) {
    const f5329Computed = computed?.forms.form5329;
    const taxDollars =
      f5329Computed?.totalAdditionalTaxLine8Dollars ??
      (f5329Input.partIEarlyDistributions.length > 0 ||
      f5329Input.partIIIExcessTraditionalIra !== undefined ||
      f5329Input.partIVExcessRothIra !== undefined ||
      f5329Input.partVIIExcessHsa !== undefined ||
      (f5329Input.partIXMissedRmd !== undefined &&
        !f5329Input.partIXMissedRmd.reasonableCauseWaiverRequestedInd &&
        roundCentsToDollars(f5329Input.partIXMissedRmd.requiredMinimumDistributionCents) >
          roundCentsToDollars(f5329Input.partIXMissedRmd.actualDistributionCents))
        ? (1 as typeof ZERO_DOLLARS)
        : ZERO_DOLLARS);

    if (taxDollars > 0) {
      findings.push({
        code: 'INFO_FORM_5329_ADDITIONAL_TAX_APPLIED',
        severity: 'INFO',
        message:
          f5329Computed !== undefined
            ? `Form 5329 adds $${f5329Computed.totalAdditionalTaxLine8Dollars.toLocaleString('en-US')} to Schedule 2 Line 8 / Form 1040 Line 23.`
            : 'Form 5329 additional tax (Parts I, III, IV, VII, or IX) applies and flows to Schedule 2 Line 8 / Form 1040 Line 23.',
        pointers: ['/form5329'],
        authorityRef: ruleset.additionalTaxes5329.earlyDistributionStandardRateBps.authority,
      });
    }

    if (f5329Input.partIXMissedRmd?.reasonableCauseWaiverRequestedInd === true) {
      findings.push({
        code: 'INFO_FORM_5329_RMD_WAIVER_STATEMENT_REQUIRED',
        severity: 'INFO',
        message:
          'Form 5329 Part IX requests a reasonable-cause waiver for a missed RMD; attach a written explanation statement documenting reasonable error and corrective steps taken.',
        pointers: ['/form5329/partIXMissedRmd/reasonableCauseWaiverRequestedInd'],
        authorityRef: ruleset.additionalTaxes5329.missedRmdStandardRateBps.authority,
      });
    }
  }

  return findings;
}
