import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addCents,
  assertNoForbiddenIdentityKeys,
  buildTaxIRInputJsonSchema,
  cents,
  computeAllDraftHashes,
  getRuleset,
  HARD_STOP_LINT_CODES,
  roundCentsToDollars,
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  wholeDollars,
  type AuthorityRef,
  type CalcOptions,
  type Cents,
  type ComputedFederalReturn,
  type FormId,
  type HardStopLintCode,
  type LintFinding,
  type LintReport,
  type TaxIRReturnInput,
} from '@taxir/core';
import {
  computeForm6251Tier2,
  computeForm8959Tier2,
  computeForm8960Tier2,
} from '@taxir/calc';
import { renderForm1040Pdf } from '@taxir/pdf';
import {
  arbitraryBoundaryProbeReturnInput,
  arbitraryOpaqueRef,
  arbitraryTier0ReturnInput,
  computeIrsTaxTableTaxDollars,
  computeQdcgtwTaxDollars,
  deleteAtJsonPointer,
  extractJsonSchemaLeafPaths,
  runWave1VerificationSuite,
  TAXIR_TIER0_FIELD_CLASSIFICATION,
  verifySchemaFieldClassification,
  verifyStratum6CatalogCoverage,
  type IntakeAssessmentLike,
  type IntakeSignalsInput,
  type MissingInputItemLike,
  type MissingInputPlanLike,
} from '../src/index.js';

const TEST_AUTHORITY: AuthorityRef = {
  citation: 'Rev. Proc. 2025-32; IRC § 1, § 3, § 63',
  sourceId: 'rev-proc-2025-32',
  effectiveTaxYear: 2026,
  status: 'STATUTORY_FINAL',
  verifiedBy: { engineer: 'fixtures-harness', taxReviewer: 'fixtures-harness' },
  verifiedAt: '2026-12-18',
};

function sumCents(values: readonly Cents[]): Cents {
  return values.length === 0 ? cents(0) : addCents(...values);
}

/**
 * Self-contained test-only Tier 0 reference implementation injected into
 * `runWave1VerificationSuite` to exercise every harness assertion, oracle delta,
 * fast-check property, Layer 5 parity gate, and `@taxir/pdf` smoke render.
 */
function referenceTier0CalculateReturn(
  input: TaxIRReturnInput,
  options: CalcOptions = {}
): ComputedFederalReturn {
  const ruleset = getRuleset(input.taxYear);
  const roundingMode = options.roundingMode ?? 'irs_whole_dollar';
  const status = input.header.filingStatus;

  const roundSlips = (values: readonly Cents[]): number => {
    if (roundingMode === 'per_document_rounding') {
      return values.reduce((acc, v) => acc + roundCentsToDollars(v), 0);
    }
    return roundCentsToDollars(sumCents(values));
  };

  const l1a = wholeDollars(roundSlips(input.income.w2.map((w) => w.box1WagesCents)));
  const l2a = wholeDollars(
    roundCentsToDollars(
      addCents(
        sumCents(input.income.interest1099.map((i) => i.box8TaxExemptInterestCents)),
        sumCents(input.income.dividends1099.map((d) => d.box12ExemptInterestDividendsCents))
      )
    )
  );
  const l2b = wholeDollars(roundSlips(input.income.interest1099.map((i) => i.box1InterestIncomeCents)));
  const l3a = wholeDollars(roundSlips(input.income.dividends1099.map((d) => d.box1bQualifiedDividendsCents)));
  const l3b = wholeDollars(roundSlips(input.income.dividends1099.map((d) => d.box1aOrdinaryDividendsCents)));
  const l7a = wholeDollars(
    roundSlips(input.income.dividends1099.map((d) => d.box2aTotalCapitalGainDistributionsCents))
  );

  const l9 = wholeDollars(l1a + l2b + l3b + l7a);
  const l10 = wholeDollars(0);
  const l11 = wholeDollars(l9 - l10);

  let l12eNum = 0;
  if (!(status === 'MFS' && input.header.spouseItemizes)) {
    const base = ruleset.standardDeduction.baseByStatus[status].value;
    const addAmt = ruleset.standardDeduction.additionalAgedOrBlindByStatus[status].value;
    let cnt = 0;
    if (input.header.taxpayerAgeBand === '65_or_older') cnt += 1;
    if (input.header.isBlind) cnt += 1;
    if (status === 'MFJ') {
      if (input.header.spouseAgeBand === '65_or_older') cnt += 1;
      if (input.header.spouseIsBlind) cnt += 1;
    }
    if (input.header.canBeClaimedAsDependent) {
      const depBase = Math.min(
        base,
        Math.max(
          ruleset.standardDeduction.dependentMinimumDollars.value,
          l1a + ruleset.standardDeduction.dependentEarnedIncomeAddonDollars.value
        )
      );
      l12eNum = depBase + cnt * addAmt;
    } else {
      l12eNum = base + cnt * addAmt;
    }
  }
  const l12e = wholeDollars(l12eNum);

  let l12fNum = 0;
  if (
    ruleset.nonItemizerCharitableCap.enabled.value &&
    input.deductions.method === 'STANDARD' &&
    input.deductions.qualifyingPublicCharityCashOnlyAttested &&
    !(status === 'MFS' && input.header.spouseItemizes)
  ) {
    l12fNum = Math.min(
      roundCentsToDollars(input.deductions.nonItemizerCashCharitableContributionsCents),
      ruleset.nonItemizerCharitableCap.byFilingStatus[status].value
    );
  }
  const l12f = wholeDollars(l12fNum);

  let l13aNum = 0;
  const seniorThresh = ruleset.seniorDeduction.magiThresholdByStatus[status].value;
  if (ruleset.seniorDeduction.enabled.value && seniorThresh !== null) {
    const tpValid = input.deductions.seniorDeduction?.hasValidSsnForSeniorDeduction ?? true;
    const spValid = input.deductions.seniorDeduction?.spouseHasValidSsnForSeniorDeduction ?? true;
    const seniorCnt =
      (input.header.taxpayerAgeBand === '65_or_older' && tpValid ? 1 : 0) +
      (status === 'MFJ' && input.header.spouseAgeBand === '65_or_older' && spValid ? 1 : 0);
    if (seniorCnt > 0) {
      const gross = seniorCnt * ruleset.seniorDeduction.amountPerQualifyingIndividualDollars.value;
      const excessMagi = Math.max(0, l11 - seniorThresh);
      const uncappedPhaseout =
        excessMagi > 0
          ? Number(
              (BigInt(excessMagi) *
                BigInt(ruleset.seniorDeduction.phaseoutRateBps.value) *
                BigInt(seniorCnt) +
                5_000n) /
                10_000n
            )
          : 0;
      l13aNum = Math.max(0, gross - Math.min(gross, uncappedPhaseout));
    }
  }
  const l13a = wholeDollars(l13aNum);
  const l14 = wholeDollars(l12e + l12f + l13a);
  const l15 = wholeDollars(Math.max(0, l11 - l14));

  const pref = wholeDollars(l3a + Math.max(0, l7a));
  const useQdcgtw = pref > 0 && l15 > 0;
  const taxComputationMethod = useQdcgtw
    ? ('QDCGTW' as const)
    : l15 >= ruleset.scopeGates.taxTableCeilingDollars.value
      ? ('TAX_COMPUTATION_WORKSHEET' as const)
      : ('TAX_TABLE' as const);

  const l16 = useQdcgtw
    ? computeQdcgtwTaxDollars({
        taxableIncomeDollars: l15,
        preferentialIncomeDollars: pref,
        filingStatus: status,
        ruleset,
        useTaxTableBelowCeiling: true,
      })
    : computeIrsTaxTableTaxDollars(l15, status, ruleset);

  const f8959 = computeForm8959Tier2({ input, ruleset });
  const f8960 = computeForm8960Tier2({
    input,
    ruleset,
    agiDollars: l11,
    taxableInterestDollars: l2b,
    ordinaryDividendsDollars: l3b,
    capitalGainDistributionsDollars: l7a,
  });
  const f6251 = computeForm6251Tier2({
    input,
    ruleset,
    agiDollars: l11,
    line3aQualifiedDividendsDollars: l3a,
    line7aCapitalGainDistributionsDollars: l7a,
    regularTaxLine16Dollars: l16,
  });
  const l17 = f6251.amtTaxLine11Dollars;
  const l18 = wholeDollars(l16 + l17);
  const l22 = l18;
  const l23 = wholeDollars(
    f8959.totalAdditionalMedicareTaxLine18Dollars + f8960.netInvestmentIncomeTaxLine17Dollars
  );
  const l24 = wholeDollars(l22 + l23);

  const l25a = wholeDollars(roundSlips(input.income.w2.map((w) => w.box2FedTaxWithheldCents)));
  const l25b = wholeDollars(
    roundCentsToDollars(
      addCents(
        sumCents(input.income.interest1099.map((i) => i.box4FedTaxWithheldCents)),
        sumCents(input.income.dividends1099.map((d) => d.box4FedTaxWithheldCents))
      )
    )
  );
  const l25c = wholeDollars(
    roundCentsToDollars(input.payments.otherFederalWithholdingCents) +
      f8959.excessBox6MedicareWithholdingCreditLine24Dollars
  );
  const l25d = wholeDollars(l25a + l25b + l25c);
  const l26 = roundCentsToDollars(
    addCents(
      input.payments.estimatedTaxPaymentsCents,
      input.payments.appliedPriorYearOverpaymentCents
    )
  );

  // Excess SS per owner grouped by employer_ref
  const maxSsCents = ruleset.payroll.oasdiMaxEmployeeWithholdingCents.value;
  const excessSsDiagnostics: NonNullable<ComputedFederalReturn['excessSsDiagnostics']> = {};
  let totalRefundableExcessSs = 0;

  for (const owner of ['TAXPAYER', 'SPOUSE'] as const) {
    const owned = input.income.w2.filter((w) => w.owner === owner);
    if (owned.length === 0) continue;
    const distinctEmps = new Set(owned.map((w) => w.employer_ref));
    const totalSsWages = sumCents(owned.map((w) => w.box3SsWagesCents));
    const totalSsWithheld = sumCents(owned.map((w) => w.box4SsTaxWithheldCents));
    const excessCents = Math.max(0, totalSsWithheld - maxSsCents);
    const refundableDollars =
      distinctEmps.size >= 2 && excessCents > 0 ? roundCentsToDollars(cents(excessCents)) : 0;
    const singleEmpOver = distinctEmps.size === 1 ? excessCents : 0;
    totalRefundableExcessSs += refundableDollars;
    (excessSsDiagnostics as Record<string, unknown>)[owner] = {
      owner,
      distinctEmployerCount: distinctEmps.size,
      totalSsWagesCents: totalSsWages,
      totalSsTaxWithheldCents: totalSsWithheld,
      maxStatutoryWithholdingCents: maxSsCents,
      excessWithheldCents: cents(excessCents),
      refundableExcessDollars: wholeDollars(refundableDollars),
      singleEmployerOverwithheldCents: cents(singleEmpOver),
    };
  }

  const s3Line10 = roundCentsToDollars(input.payments.extensionPaymentCents);
  const s3Line11 = wholeDollars(totalRefundableExcessSs);
  const s3Line15 = wholeDollars(s3Line10 + s3Line11);
  const s3Attached = s3Line15 > 0;

  const schBThresh = ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value;
  const schBAttached =
    l2b > schBThresh ||
    l3b > schBThresh ||
    Boolean(input.scheduleB?.hasForeignAccounts) ||
    Boolean(input.scheduleB?.hasForeignTrust);

  const l31 = s3Line15;
  const l32 = s3Line15;
  const l33 = wholeDollars(l25d + l26 + l32);
  const l34 = wholeDollars(Math.max(0, l33 - l24));
  const l35a = l34;
  const l37 = wholeDollars(Math.max(0, l24 - l33));

  const schAAttached = status === 'MFS' && Boolean(input.header.spouseItemizes);
  const sch2Attached = l17 > 0 || l23 > 0;
  const attachedForms: FormId[] = ['F1040'];
  if (schBAttached) attachedForms.push('SCH_B');
  if (s3Attached) attachedForms.push('SCH_3');
  if (l13a > 0) attachedForms.push('SCH_1A');
  if (sch2Attached) attachedForms.push('SCH_2');
  if (schAAttached) attachedForms.push('SCH_A');
  if (f8959.isAttached) attachedForms.push('F8959');
  if (f8960.isAttached) attachedForms.push('F8960');
  if (f6251.isAttached) attachedForms.push('F6251');

  const forms = {
    f1040: {
      line1aWages: l1a,
      line1zTotalWages: l1a,
      line2aTaxExemptInterest: l2a,
      line2bTaxableInterest: l2b,
      line3aQualifiedDividends: l3a,
      line3bOrdinaryDividends: l3b,
      line7aCapitalGainDistributions: l7a,
      line9TotalIncome: l9,
      line10AdjustmentsToIncome: l10,
      line11AdjustedGrossIncome: l11,
      line12eStandardDeduction: l12e,
      line12fNonItemizerCharitableDeduction: l12f,
      line13aSchedule1APartV: l13a,
      line13aSchedule1ATotal: l13a,
      line14TotalDeductions: l14,
      line15TaxableIncome: l15,
      line16Tax: l16,
      line17Schedule2PartITax: l17,
      line18TaxPlusSchedule2: l18,
      line22TaxAfterCredits: l22,
      line23OtherTaxes: l23,
      line24TotalTax: l24,
      line25aWithheldW2: l25a,
      line25bWithheld1099: l25b,
      line25cWithheldOther: l25c,
      line25dTotalWithheld: l25d,
      line26EstimatedTaxPayments: l26,
      line31Schedule3Line15Payments: l31,
      line32TotalOtherPayments: l32,
      line33TotalPayments: l33,
      line34Overpaid: l34,
      line35aRefunded: l35a,
      line37AmountYouOwe: l37,
      taxComputationMethod,
    },
    form8959: f8959,
    form8960: f8960,
    form6251: f6251,
    scheduleB: {
      isAttached: schBAttached,
      partITotalInterestDollars: l2b,
      partIITotalDividendsDollars: l3b,
      partIIIHasForeignAccounts: Boolean(input.scheduleB?.hasForeignAccounts),
      partIIIFbarRequired: Boolean(input.scheduleB?.fbarFilingRequiredInd),
      partIIIHasForeignTrust: Boolean(input.scheduleB?.hasForeignTrust),
    },
    schedule3: {
      isAttached: s3Attached,
      line10ExtensionPaymentDollars: s3Line10,
      line11ExcessSocialSecurityWithheldDollars: s3Line11,
      line15TotalOtherPaymentsDollars: s3Line15,
    },
  };

  const hashes = computeAllDraftHashes({
    input: input as unknown as Record<string, unknown>,
    forms,
    schemaVersion: SCHEMA_VERSION,
    calcVersion: 'ref-tier0-1.0.0',
  });

  return {
    schemaVersion: SCHEMA_VERSION,
    calcVersion: 'ref-tier0-1.0.0',
    taxYear: input.taxYear,
    filingStatus: status,
    roundingMode,
    forms,
    attachedForms,
    excessSsDiagnostics,
    stateHandoff: {
      federalAgiDollars: l11,
      federalTaxableIncomeDollars: l15,
      byState: {},
    },
    auditTrace: [],
    hashes,
  };
}

function referenceTier0LintReturn(
  input: TaxIRReturnInput,
  computed: ComputedFederalReturn = referenceTier0CalculateReturn(input)
): LintReport {
  const ruleset = getRuleset(input.taxYear);
  const findings: LintFinding[] = [];
  const triggers = input.scopeTriggers;

  const pushHardStop = (code: HardStopLintCode, message: string, pointers: string[]) => {
    findings.push({
      code,
      severity: 'HARD_BLOCK',
      message,
      pointers,
      authorityRef: TEST_AUTHORITY,
    });
  };

  if (
    input.header.residencyStatus === 'NRA' ||
    input.header.residencyStatus === 'DUAL_STATUS' ||
    triggers?.isDualStatusYear ||
    triggers?.hasForm8840Or8843Or8854
  ) {
    pushHardStop('ERR_1040NR_OR_DUAL_STATUS', 'Nonresident or dual-status return blocked', [
      '/header/residencyStatus',
    ]);
  }

  const pficLimit = input.header.filingStatus === 'MFJ' ? 5_000_000 : 2_500_000;
  if (
    triggers?.ownsForeignPooledFundPfic &&
    (triggers.aggregatePficValueCents > pficLimit ||
      triggers.hasPficSaleOrDistribution ||
      triggers.hasActivePficQefOrMtmElection)
  ) {
    pushHardStop('ERR_PFIC_8621_REQUIRED', 'PFIC Form 8621 required', [
      '/scopeTriggers/ownsForeignPooledFundPfic',
    ]);
  }

  if (
    triggers?.ownsForeignCorp10PctPlus ||
    triggers?.ownsForeignPartnership10PctOr100k ||
    triggers?.foreignGiftExceedsThreshold ||
    input.scheduleB?.hasForeignTrust
  ) {
    pushHardStop('ERR_INTL_ENTITY_OR_GIFT', 'Foreign entity/trust/gift Form 5471/8865/3520 blocked', [
      '/scopeTriggers',
    ]);
  }

  const unearnedDollars =
    computed.forms.f1040.line2bTaxableInterest +
    computed.forms.f1040.line3bOrdinaryDividends +
    computed.forms.f1040.line7aCapitalGainDistributions;
  const kiddieAge =
    input.header.taxpayerAgeBand === 'under_19' ||
    (input.header.isFullTimeStudent &&
      input.header.taxpayerAgeBand === '19_to_23' &&
      !input.header.earnedIncomeExceedsHalfSupport);
  if (
    triggers?.electsForm8814 ||
    (kiddieAge &&
      input.header.hasLivingParent &&
      input.header.filingStatus !== 'MFJ' &&
      unearnedDollars > ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.value)
  ) {
    pushHardStop('ERR_KIDDIE_TAX_UNSUPPORTED', 'Kiddie Tax Form 8615/8814 unsupported', [
      '/header/taxpayerAgeBand',
    ]);
  }

  if (
    triggers?.hasPriorEitcDisallowanceForm8862 ||
    triggers?.electsCombatPayForEitc
  ) {
    pushHardStop(
      'ERR_EIC_ELIGIBLE_UNSUPPORTED',
      'Prior EITC disallowance requiring Form 8862 or combat-pay election unsupported',
      ['/scopeTriggers']
    );
  }

  if (
    triggers?.hasForm8962SharedPolicyAllocation ||
    triggers?.electsForm8962MarriageAltCalc
  ) {
    pushHardStop('ERR_ACA_8962_UNSUPPORTED', 'ACA Form 8962 Part IV/V unsupported', [
      '/scopeTriggers/hasForm8962SharedPolicyAllocation',
    ]);
  }

  if (
    triggers?.hasForm4137UnreportedTips ||
    triggers?.hasSchedule1APossessionExclusion
  ) {
    pushHardStop('ERR_OBBBA_SCH1A_UNSUPPORTED', 'OBBBA Schedule 1-A Form 4137 / possession exclusion unsupported', [
      '/scopeTriggers',
    ]);
  }

  if (
    (input.income.scheduleK1 ?? []).some(
      (k) =>
        k.hasSec754ElectionInd ||
        k.hasComplexForm6198AtRiskInd ||
        k.hasScheduleK3GiltiOrSubpartFInd ||
        k.hasUnsupportedK1OtherCodesInd
    ) ||
    triggers?.hasForm8833TreatyPosition ||
    triggers?.hasForm3800GeneralBusinessCredit ||
    triggers?.hasForm6781Sec1256Contracts ||
    triggers?.hasForm6252InstallmentSale ||
    triggers?.hasPriorYearNolCarryover ||
    triggers?.hasForm8839AdoptionCredit ||
    triggers?.hasForm2210UnderpaymentPenalty ||
    triggers?.hasOtherUnsupportedTaxFormOrCredit
  ) {
    pushHardStop('ERR_UNSUPPORTED_COMPLEX_FORM', 'Complex form out of Tier 1 scope', [
      '/scopeTriggers',
    ]);
  }

  // Non-hard-stop diagnostics
  if (input.header.filingStatus === 'HOH') {
    findings.push({
      code: 'WARN_FORM_8867_DUE_DILIGENCE_REQUIRED',
      severity: 'WARNING',
      message: 'HOH filing status requires Form 8867 due diligence checklist',
      pointers: ['/header/filingStatus'],
      authorityRef: TEST_AUTHORITY,
    });
  }
  if (
    input.header.filingStatus === 'MFS' &&
    input.header.spouseItemizes
  ) {
    findings.push({
      code: 'INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED',
      severity: 'INFO',
      message: 'MFS spouse itemizes -> $0 standard deduction',
      pointers: ['/header/spouseItemizes'],
      authorityRef: TEST_AUTHORITY,
    });
  }

  if ((computed.excessSsDiagnostics.TAXPAYER?.singleEmployerOverwithheldCents ?? 0) > 0) {
    findings.push({
      code: 'WARN_SINGLE_EMPLOYER_EXCESS_SS',
      severity: 'WARNING',
      message: 'Single-employer excess SS withholding must be reclaimed from employer',
      pointers: ['/income/w2'],
      authorityRef: TEST_AUTHORITY,
    });
  }

  if (
    input.deductions.nonItemizerCashCharitableContributionsCents > 0 &&
    !input.deductions.qualifyingPublicCharityCashOnlyAttested
  ) {
    findings.push({
      code: 'ERR_LINE12F_ATTESTATION_REQUIRED',
      severity: 'ERROR',
      message: 'Line 12f requires qualifying public charity cash-only attestation',
      pointers: ['/deductions/qualifyingPublicCharityCashOnlyAttested'],
      authorityRef: TEST_AUTHORITY,
    });
  }

  const blockedCodes = Array.from(
    new Set(
      findings
        .filter((f) => f.severity === 'HARD_BLOCK')
        .map((f) => f.code as HardStopLintCode)
    )
  );
  const hasErrors = findings.some((f) => f.severity === 'HARD_BLOCK' || f.severity === 'ERROR');

  return {
    taxYear: input.taxYear,
    passed: !hasErrors,
    hardBlocked: blockedCodes.length > 0,
    findings,
    blockedCodes,
  };
}

function referenceAssessIntake(
  signals: IntakeSignalsInput,
  taxYear: 2025 | 2026 = 2026
): IntakeAssessmentLike {
  const blocked: Array<{ formId: FormId; lintCode: HardStopLintCode }> = [];
  if (signals.residencyStatus === 'NRA' || signals.residencyStatus === 'DUAL_STATUS') {
    blocked.push({ formId: 'F1040NR', lintCode: 'ERR_1040NR_OR_DUAL_STATUS' });
  }
  if (signals.hasPficExposure) {
    blocked.push({ formId: 'F8621', lintCode: 'ERR_PFIC_8621_REQUIRED' });
  }
  if (signals.hasScheduleK1OrForeignEntity) {
    blocked.push({ formId: 'F5471', lintCode: 'ERR_INTL_ENTITY_OR_GIFT' });
  }
  if (signals.hasScheduleK1ExoticEdgeCase || signals.hasScheduleK1UnsupportedOtherCodes) {
    blocked.push({ formId: 'SCH_K1', lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM' });
  }
  if (signals.hasForm3800GeneralBusinessCredit) {
    blocked.push({ formId: 'F3800', lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM' });
  }
  if (signals.hasForm6781Sec1256Contracts) {
    blocked.push({ formId: 'F6781', lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM' });
  }
  if (signals.hasForm6252InstallmentSale) {
    blocked.push({ formId: 'F6252', lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM' });
  }
  if (signals.hasPriorYearNolCarryover) {
    blocked.push({ formId: 'SCH_1', lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM' });
  }
  if (signals.hasForm8839AdoptionCredit) {
    blocked.push({ formId: 'F8839', lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM' });
  }
  if (signals.hasForm2210UnderpaymentPenalty) {
    blocked.push({ formId: 'F2210', lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM' });
  }
  if (signals.hasOtherUnsupportedTaxFormOrCredit) {
    blocked.push({ formId: 'F1040', lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM' });
  }
  if (signals.kiddieTaxApplies || signals.electsForm8814) {
    blocked.push({ formId: 'F8615', lintCode: 'ERR_KIDDIE_TAX_UNSUPPORTED' });
  }
  if (signals.hasPriorEitcDisallowanceForm8862 || signals.electsCombatPayForEitc) {
    blocked.push({ formId: 'SCH_EIC', lintCode: 'ERR_EIC_ELIGIBLE_UNSUPPORTED' });
  }
  if (signals.hasForm8962SharedPolicyAllocation || signals.electsForm8962MarriageAltCalc) {
    blocked.push({ formId: 'F8962', lintCode: 'ERR_ACA_8962_UNSUPPORTED' });
  }
  if (
    signals.hasForm4137UnreportedTips ||
    signals.hasSchedule1APossessionExclusion
  ) {
    blocked.push({ formId: 'SCH_1A', lintCode: 'ERR_OBBBA_SCH1A_UNSUPPORTED' });
  }

  return {
    taxYear,
    supported: blocked.length === 0,
    blockedForms: blocked,
  };
}

function referenceGetMissingInputs(
  partialReturn: Record<string, unknown>
): MissingInputPlanLike {
  const missingInputs: MissingInputItemLike[] = [];
  const header = partialReturn.header as Record<string, unknown> | undefined;
  const income = partialReturn.income as Record<string, unknown> | undefined;

  if (!header?.filingStatus) {
    missingInputs.push({
      pointer: '/header/filingStatus',
      formId: 'F1040',
      required: true,
      reason: 'Filing status required',
    });
  }
  if (!header?.taxpayerAgeBand) {
    missingInputs.push({
      pointer: '/header/taxpayerAgeBand',
      formId: 'F1040',
      required: true,
      reason: 'Taxpayer age band required',
    });
  }
  if (header?.filingStatus === 'MFJ' && !header?.spouseAgeBand) {
    missingInputs.push({
      pointer: '/header/spouseAgeBand',
      formId: 'F1040',
      required: true,
      reason: 'Spouse age band required for MFJ',
    });
  }

  const w2List = Array.isArray(income?.w2) ? (income.w2 as Record<string, unknown>[]) : [];
  w2List.forEach((w, idx) => {
    if (typeof w.box1WagesCents !== 'number') {
      missingInputs.push({
        pointer: `/income/w2/${idx}/box1WagesCents`,
        formId: 'F1040',
        required: true,
        reason: 'W-2 Box 1 wages required',
      });
    }
  });

  const intList = Array.isArray(income?.interest1099)
    ? (income.interest1099 as Record<string, unknown>[])
    : [];
  intList.forEach((item, idx) => {
    if (typeof item.box1InterestIncomeCents !== 'number') {
      missingInputs.push({
        pointer: `/income/interest1099/${idx}/box1InterestIncomeCents`,
        formId: 'F1040',
        required: true,
        reason: '1099-INT Box 1 interest required',
      });
    }
  });

  const divList = Array.isArray(income?.dividends1099)
    ? (income.dividends1099 as Record<string, unknown>[])
    : [];
  divList.forEach((item, idx) => {
    if (typeof item.box1aOrdinaryDividendsCents !== 'number') {
      missingInputs.push({
        pointer: `/income/dividends1099/${idx}/box1aOrdinaryDividendsCents`,
        formId: 'F1040',
        required: true,
        reason: '1099-DIV Box 1a ordinary dividends required',
      });
    }
  });

  let activeBlockedCodes: readonly string[] = [];
  const parsed = TaxIRReturnInputSchema.safeParse(partialReturn);
  if (parsed.success) {
    activeBlockedCodes = referenceTier0LintReturn(parsed.data).blockedCodes;
  }

  return {
    taxYear: (partialReturn.taxYear as 2025 | 2026) ?? 2026,
    isCompleteForCalculation: missingInputs.length === 0 && activeBlockedCodes.length === 0,
    activeBlockedCodes,
    missingInputs,
  };
}

describe('Fast-Check Arbitraries & Layer 5 Schema Field Parity', () => {
  it('generates 100% schema-valid zero-PII inputs from arbitraryTier0ReturnInput and arbitraryBoundaryProbeReturnInput', () => {
    fc.assert(
      fc.property(arbitraryOpaqueRef('emp'), (ref) => {
        expect(ref).toMatch(/^[a-z][a-z0-9_]{1,23}$/);
      }),
      { numRuns: 100 }
    );

    fc.assert(
      fc.property(arbitraryTier0ReturnInput(), (payload) => {
        expect(() => assertNoForbiddenIdentityKeys(payload)).not.toThrow();
        const res = TaxIRReturnInputSchema.safeParse(payload);
        expect(res.success).toBe(true);
      }),
      { numRuns: 150, seed: 20260401 }
    );

    fc.assert(
      fc.property(
        fc.constantFrom<2025 | 2026>(2025, 2026).chain((yr) =>
          arbitraryBoundaryProbeReturnInput(yr)
        ),
        (payload) => {
          expect(() => assertNoForbiddenIdentityKeys(payload)).not.toThrow();
          const res = TaxIRReturnInputSchema.safeParse(payload);
          expect(res.success).toBe(true);
        }
      ),
      { numRuns: 80, seed: 20260402 }
    );
  });

  it('classifies 100% of leaf paths in buildTaxIRInputJsonSchema() with zero omissions or stale keys', () => {
    const schema = buildTaxIRInputJsonSchema();
    const leaves = extractJsonSchemaLeafPaths(schema);
    expect(leaves.length).toBe(730);

    const report = verifySchemaFieldClassification(schema);
    expect(report.passed).toBe(true);
    expect(report.totalSchemaLeaves).toBe(730);
    expect(report.classifiedCount).toBe(730);
    expect(report.missingLeaves).toEqual([]);
    expect(report.extraRegistryEntries).toEqual([]);

    // Negative check: omitting one leaf must fail
    const { ['/income/w2/*/box1WagesCents']: _omitted, ...incomplete } =
      TAXIR_TIER0_FIELD_CLASSIFICATION;
    const neg = verifySchemaFieldClassification(schema, incomplete);
    expect(neg.passed).toBe(false);
    expect(neg.missingLeaves).toEqual(['/income/w2/*/box1WagesCents']);

    expect(verifyStratum6CatalogCoverage()).toEqual({
      passed: true,
      missingCodes: [],
    });
  });

  it('deleteAtJsonPointer cleanly removes nested array leaves for intake completeness tests', () => {
    const sample = {
      header: { filingStatus: 'SINGLE' },
      income: { w2: [{ box1WagesCents: 100 }] },
    };
    const mutated = deleteAtJsonPointer(sample, '/income/w2/0/box1WagesCents');
    expect((mutated.income as { w2: Record<string, unknown>[] }).w2[0]).not.toHaveProperty(
      'box1WagesCents'
    );
    expect(sample.income.w2[0]?.box1WagesCents).toBe(100);
  });

  it('passes runWave1VerificationSuite end-to-end with injected Tier 0 engine + real @taxir/pdf renderer', async () => {
    const report = await runWave1VerificationSuite(
      {
        calculateReturn: referenceTier0CalculateReturn,
        lintReturn: referenceTier0LintReturn,
        assessIntake: referenceAssessIntake,
        getMissingInputs: referenceGetMissingInputs,
        renderForm1040Pdf,
      },
      {
        fuzzRuns: 80,
        boundaryProbeRuns: 50,
        fuzzSeed: 20261218,
        runOracleChecks: true,
        runPdfSmokeChecks: true,
        throwOnFailure: true,
      }
    );

    expect(report.passed).toBe(true);
    expect(report.stratum1Checked).toBe(33);
    expect(report.stratum1Failures).toEqual([]);
    expect(report.stratum6Report.passed).toBe(true);
    expect(report.stratum6Report.coveredHardStopCodes).toEqual([...HARD_STOP_LINT_CODES]);
    expect(report.oracleSummary.driversChecked).toContain('reference-continuous');
    expect(report.oracleSummary.comparisonsRun).toBeGreaterThanOrEqual(33);
    expect(report.oracleSummary.failures).toEqual([]);
    expect(report.fuzzSummary.passed).toBe(true);
    expect(report.layer5Summary.schemaClassification.passed).toBe(true);
    expect(report.layer5Summary.intakeCompleteness?.passed).toBe(true);
    expect(report.pdfSmokeSummary.checkedCaseIds).toHaveLength(4);
    expect(report.pdfSmokeSummary.failures).toEqual([]);
  }, 180_000);
});
