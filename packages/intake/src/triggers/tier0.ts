import {
  getRuleset,
  TAX_YEAR,
  type AgeBand,
  type AuthorityRef,
  type FormId,
  type HardStopLintCode,
  type TaxYear,
} from '@taxir/core';
import {
  dedupeAuthorityRefs,
  getFormAuthority,
  makeFormLineAuthority,
} from '../authorities.js';
import type {
  BlockedFormNotice,
  DeclarativeFormTrigger,
  FormRequirement,
  IntakeAssessment,
  IntakeSignals,
  IntakeWarning,
  SourceDocumentRequirement,
  SourceDocumentType,
} from '../types.js';
import {
  assessTier1InvestmentsIntake,
  buildTier1InvestmentFormTriggers,
} from './tier1-investments.js';
import {
  assessObbbaItemizedIntake,
  buildTier1ObbbaItemizedFormTriggers,
} from './tier1-obbba-itemized.js';
import {
  assessTier1SeQbiCreditsIntake,
  buildTier1SeQbiCreditsFormTriggers,
} from './tier1-se-qbi-credits.js';
import {
  assessTier2RentalsPalIntake,
  buildTier2RentalsPalFormTriggers,
} from './tier2-rentals-pal.js';
import {
  assessTier2SurtaxesAmtIntake,
  buildTier2SurtaxesAmtFormTriggers,
} from './tier2-surtaxes-amt.js';
import {
  assessTier3Feie2555Intake,
  buildTier3Feie2555FormTriggers,
} from './tier3-feie-2555.js';
import {
  assessTier3Ftc1116Intake,
  buildTier3Ftc1116FormTriggers,
} from './tier3-ftc-1116.js';
import {
  assessTier3Form8938And8606Intake,
  buildTier3Form8938And8606FormTriggers,
} from './tier3-8938-8606.js';

function normalizeCodes(codes: readonly string[] | undefined): Set<string> {
  const result = new Set<string>();
  if (!codes) return result;
  for (const code of codes) {
    const trimmed = code.trim().toUpperCase();
    if (trimmed.length > 0) {
      result.add(trimmed);
    }
  }
  return result;
}

function isEitcChildlessAgeEligible(
  ageBand: AgeBand | undefined,
  spouseAgeBand: AgeBand | undefined,
  filingStatus: IntakeSignals['filingStatus']
): boolean {
  const isWithin25to64 = (band: AgeBand | undefined): boolean =>
    band === undefined ||
    band === '25_to_49' ||
    band === '50_to_54' ||
    band === '24_to_54' ||
    band === '55_to_64';

  if (filingStatus === 'MFJ') {
    return isWithin25to64(ageBand) || isWithin25to64(spouseAgeBand);
  }
  return isWithin25to64(ageBand);
}

/**
 * Performs deterministic Tier 0 form discovery, source-document triage,
 * and closed-world scope gating over zero-PII `IntakeSignals`.
 */
export function assessIntake(
  signals: IntakeSignals,
  taxYear: TaxYear = TAX_YEAR
): IntakeAssessment {
  const ruleset = getRuleset(taxYear);
  const box12Codes = normalizeCodes(signals.hasW2Box12Codes);
  const box14Codes = normalizeCodes(signals.hasW2Box14Codes);

  const requiredForms: FormRequirement[] = [];
  const requiredFormIds = new Set<FormId>();
  const optionalForms: FormRequirement[] = [];
  const optionalFormIds = new Set<FormId>();
  const blockedForms: BlockedFormNotice[] = [];
  const blockedKeys = new Set<string>();
  const warnings: IntakeWarning[] = [];
  const warningKeys = new Set<string>();
  const requiredDocuments: SourceDocumentRequirement[] = [];
  const docTypesSeen = new Set<SourceDocumentType>();

  const addWarning = (warning: IntakeWarning): void => {
    const key = `${warning.code}:${warning.formId ?? ''}`;
    if (warningKeys.has(key)) return;
    warningKeys.add(key);
    warnings.push(warning);
  };

  const addRequiredForm = (formId: FormId, reason: string, authorityRef: AuthorityRef): void => {
    if (requiredFormIds.has(formId)) return;
    requiredFormIds.add(formId);
    requiredForms.push({ formId, required: true, reason, authorityRef });
  };

  const addOptionalForm = (formId: FormId, reason: string, authorityRef: AuthorityRef): void => {
    if (requiredFormIds.has(formId) || optionalFormIds.has(formId)) return;
    optionalFormIds.add(formId);
    optionalForms.push({ formId, required: false, reason, authorityRef });
  };

  const addBlockedForm = (
    formId: FormId,
    lintCode: HardStopLintCode,
    reason: string,
    authorityRef: AuthorityRef
  ): void => {
    const key = `${formId}:${lintCode}`;
    if (blockedKeys.has(key)) return;
    blockedKeys.add(key);
    blockedForms.push({ formId, lintCode, reason, authorityRef });
  };

  const addDocument = (
    docType: SourceDocumentType,
    required: boolean,
    targetForms: readonly FormId[],
    reason: string,
    authorityRef: AuthorityRef
  ): void => {
    if (docTypesSeen.has(docType)) return;
    docTypesSeen.add(docType);
    requiredDocuments.push({ docType, required, targetForms, reason, authorityRef });
  };

  // 1. Core Form 1040 vs. Form 1040-NR / Dual-Status hard stop
  const isNonresidentOrDual =
    signals.residencyStatus === 'NRA' ||
    signals.residencyStatus === 'DUAL_STATUS' ||
    signals.hasForm8840Or8843Or8854 === true;

  if (isNonresidentOrDual) {
    addBlockedForm(
      'F1040NR',
      'ERR_1040NR_OR_DUAL_STATUS',
      'Nonresident alien, dual-status year, or Form 8840/8843/8854 treaty/exempt filing requires Form 1040-NR or paper dual-status return.',
      getFormAuthority(taxYear, 'F1040NR')
    );
  } else {
    addRequiredForm(
      'F1040',
      'Primary U.S. Individual Income Tax Return for U.S. citizens and resident aliens.',
      getFormAuthority(taxYear, 'F1040')
    );
  }

  // 2. Schedule B & Schedule 3 Tier 0 triggers
  const hasForeignAccountSignal =
    signals.hasForeignFinancialAccounts === true ||
    (signals.maxForeignAccountAggregateUsd ?? 0) > 0;

  if (
    signals.aggregateInterestOrDividendsOver1500Usd === true ||
    hasForeignAccountSignal ||
    signals.hasForeignTrustOrLargeGift === true
  ) {
    addRequiredForm(
      'SCH_B',
      `Required when taxable interest or ordinary dividends exceed $${ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value} or foreign accounts/trusts are present (Part III).`,
      ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.authority
    );
  } else if (signals.hasInterestOrDividends === true) {
    addOptionalForm(
      'SCH_B',
      `Attached only if aggregate taxable interest or ordinary dividends exceed $${ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value}.`,
      ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.authority
    );
  }

  if (signals.hasExtensionPayment === true || signals.hasMultipleW2Employers === true) {
    addRequiredForm(
      'SCH_3',
      'Required for Form 4868 extension payments (Part II Line 10) or multi-employer excess Social Security withholding (Part II Line 11).',
      getFormAuthority(taxYear, 'SCH_3')
    );
  } else if (signals.hasW2Wages === true) {
    addOptionalForm(
      'SCH_3',
      'Required only if extension payments or multi-employer excess OASDI withholding apply.',
      ruleset.payroll.oasdiMaxEmployeeWithholdingCents.authority
    );
  }

  // 3. PFIC (Form 8621) -> ERR_PFIC_8621_REQUIRED
  const pficThresholdUsd = signals.filingStatus === 'MFJ' ? 50_000 : 25_000;
  const triggersPfic =
    signals.hasPficSaleOrDistribution === true ||
    signals.hasActivePficElection === true ||
    (signals.hasForeignPooledFundPfic === true &&
      (signals.aggregatePficValueUsd === undefined ||
        signals.aggregatePficValueUsd > pficThresholdUsd));

  if (triggersPfic) {
    addBlockedForm(
      'F8621',
      'ERR_PFIC_8621_REQUIRED',
      `PFIC reporting (Form 8621) is triggered above $${pficThresholdUsd.toLocaleString('en-US')} aggregate value or on sale/distribution/election and is out of V1 scope.`,
      getFormAuthority(taxYear, 'F8621')
    );
  }

  // 4. Foreign Entities / Trusts / Large Foreign Gifts -> ERR_INTL_ENTITY_OR_GIFT
  if (signals.hasScheduleK1OrForeignEntity === true) {
    addBlockedForm(
      'F5471',
      'ERR_INTL_ENTITY_OR_GIFT',
      'Foreign corporation ownership/control reporting (Form 5471) is out of scope.',
      getFormAuthority(taxYear, 'F5471')
    );
    addBlockedForm(
      'F8865',
      'ERR_INTL_ENTITY_OR_GIFT',
      'Foreign partnership reporting (Form 8865) is out of scope.',
      getFormAuthority(taxYear, 'F8865')
    );
    addBlockedForm(
      'F3520',
      'ERR_INTL_ENTITY_OR_GIFT',
      'Foreign trust or large foreign gift reporting (Form 3520) is out of scope.',
      getFormAuthority(taxYear, 'F3520')
    );
  }

  if (signals.ownsForeignCorporationOrPartnership === true) {
    addBlockedForm(
      'F5471',
      'ERR_INTL_ENTITY_OR_GIFT',
      'Foreign corporation ownership reporting (Form 5471) is out of scope.',
      getFormAuthority(taxYear, 'F5471')
    );
    addBlockedForm(
      'F8865',
      'ERR_INTL_ENTITY_OR_GIFT',
      'Foreign partnership reporting (Form 8865) is out of scope.',
      getFormAuthority(taxYear, 'F8865')
    );
  }

  if (signals.hasForeignTrustOrLargeGift === true) {
    addBlockedForm(
      'F3520',
      'ERR_INTL_ENTITY_OR_GIFT',
      'Foreign trust transactions or large foreign gifts (Form 3520) are out of scope.',
      getFormAuthority(taxYear, 'F3520')
    );
  }

  // 5. Kiddie Tax (Form 8615 / Form 8814) -> ERR_KIDDIE_TAX_UNSUPPORTED
  if (signals.electsForm8814 === true) {
    addBlockedForm(
      'F8814',
      'ERR_KIDDIE_TAX_UNSUPPORTED',
      'Parent election to report child interest and dividends (Form 8814) is out of scope.',
      getFormAuthority(taxYear, 'F8814')
    );
  }

  const kiddieThresholdUsd = ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.value;
  const isKiddieAge =
    signals.ageBand === 'under_19' ||
    (signals.ageBand === '19_to_23' &&
      signals.isFullTimeStudent === true &&
      signals.earnedIncomeExceedsHalfSupport !== true);
  const hasUnearnedOverKiddieThreshold =
    signals.hasUnearnedIncomeOverKiddieThreshold === true ||
    (signals.unearnedIncomeUsd !== undefined && signals.unearnedIncomeUsd > kiddieThresholdUsd);

  if (
    isKiddieAge &&
    signals.filingStatus !== 'MFJ' &&
    signals.hasLivingParent !== false &&
    hasUnearnedOverKiddieThreshold
  ) {
    addBlockedForm(
      'F8615',
      'ERR_KIDDIE_TAX_UNSUPPORTED',
      `Kiddie Tax (Form 8615) applies when unearned income exceeds $${kiddieThresholdUsd} for an under-19 filer or qualifying full-time student under 24.`,
      ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.authority
    );
  }

  // 6. Earned Income Credit (Schedule EIC — SUPPORTED in Wave 3)
  // Only prior EITC disallowance requiring Form 8862 and combat-pay election remain gated.
  if (
    signals.hasPriorEitcDisallowanceForm8862 === true ||
    signals.electsCombatPayForEitc === true
  ) {
    addBlockedForm(
      'SCH_EIC',
      'ERR_EIC_ELIGIBLE_UNSUPPORTED',
      'Prior EITC disallowance requiring Form 8862 and nontaxable combat-pay elections remain out of scope.',
      ruleset.eitcSchedule.investmentIncomeLimitDollars.authority
    );
  } else {
    const canEvaluateEitc =
      signals.filingStatus !== 'MFS' &&
      signals.hasForeignEarnedIncomeOrPresence !== true &&
      signals.canBeClaimedAsDependent !== true;

    if (canEvaluateEitc) {
      let eitcTriggered = signals.potentiallyEitcEligible === true;

      if (!eitcTriggered && signals.earnedIncomeUsd !== undefined && signals.earnedIncomeUsd > 0) {
        const childCount =
          signals.qualifyingChildrenCount ??
          (signals.hasQualifyingChildrenOrDependents === true ? 1 : 0);
        const bucket = Math.min(3, Math.max(0, childCount)) as 0 | 1 | 2 | 3;
        const maxAgi =
          signals.filingStatus === 'MFJ'
            ? ruleset.scopeGates.eitc.maxAgiMfjDollars.value[bucket]
            : ruleset.scopeGates.eitc.maxAgiSingleOrHohOrQssDollars.value[bucket];
        const maxInv = ruleset.scopeGates.eitc.investmentIncomeLimitDollars.value;
        const agiUsd = signals.approximateAgiUsd ?? signals.earnedIncomeUsd;
        const invUsd = signals.investmentIncomeUsd ?? 0;
        const ageOk =
          bucket > 0 ||
          isEitcChildlessAgeEligible(signals.ageBand, signals.spouseAgeBand, signals.filingStatus);

        if (ageOk && invUsd <= maxInv && agiUsd <= maxAgi) {
          eitcTriggered = true;
        }
      }

      if (eitcTriggered) {
        addRequiredForm(
          'SCH_EIC',
          'Schedule EIC / Form 1040 Line 27 computes the Earned Income Credit (IRC § 32).',
          getFormAuthority(taxYear, 'SCH_EIC')
        );
      }
    }
  }

  // 7. ACA Marketplace Coverage (Form 8962 Parts I–III SUPPORTED; Parts IV–V hard-stopped)
  if (signals.hasMarketplaceCoverage1095A === true || signals.hasForm1095A === true) {
    addRequiredForm(
      'F8962',
      'Form 8962 reconciles Marketplace Form 1095-A Premium Tax Credit and APTC (Parts I–III supported; flows to Schedule 2 Line 1a / Schedule 3 Line 9).',
      getFormAuthority(taxYear, 'F8962')
    );
  }
  if (
    signals.hasForm8962SharedPolicyAllocation === true ||
    signals.electsForm8962MarriageAltCalc === true
  ) {
    addBlockedForm(
      'F8962',
      'ERR_ACA_8962_UNSUPPORTED',
      'Form 8962 Part IV shared-policy allocations and Part V year-of-marriage alternative calculations remain hard-stopped.',
      getFormAuthority(taxYear, 'F8962')
    );
  }

  // 7b. Wave 4 Credits & Additional Taxes (Form 2441, Form 8863, Form 5329)
  if (signals.hasForm2441ChildCare === true || signals.hasW2Box10Dcap === true) {
    addRequiredForm(
      'F2441',
      'Form 2441 computes Child & Dependent Care Credit (Schedule 3 Line 2) and Part III DCAP exclusion (Form 1040 Line 1e).',
      getFormAuthority(taxYear, 'F2441')
    );
  }
  if (signals.hasForm1098TEducation === true || signals.claimsEducationCredits8863 === true) {
    addRequiredForm(
      'F8863',
      'Form 8863 computes AOTC (Form 1040 Line 29 / Schedule 3 Line 3) and LLC (Schedule 3 Line 3).',
      getFormAuthority(taxYear, 'F8863')
    );
    addDocument(
      '1098_T',
      true,
      ['F8863', 'SCH_3', 'F1040'],
      'Form 1098-T Tuition Statement for Form 8863 education credits.',
      makeFormLineAuthority(
        taxYear,
        'IRC § 25A; Form 1098-T; Form 8863 Instructions',
        'Form 8863 / Schedule 3 Line 3 / Form 1040 Line 29',
        'form1040'
      )
    );
  }
  if (signals.hasForm5329AdditionalTax === true || signals.hasMissedRmd === true) {
    addRequiredForm(
      'F5329',
      'Form 5329 computes additional taxes on early distributions, excess contributions, and missed RMDs (Schedule 2 Line 8).',
      getFormAuthority(taxYear, 'F5329')
    );
  }

  // 8. OBBBA Schedule 1-A Parts II–IV Worker / Auto Deductions (SUPPORTED)
  // Only Form 4137 unreported tips and IRC § 931/933/937 possession exclusions remain gated.
  const hasObbbaW2Codes =
    box12Codes.has('TP') || box12Codes.has('TT') || box14Codes.has('TTOC');

  if (
    hasObbbaW2Codes ||
    signals.claimsSelfEmployedTipsOrOvertimeOrAutoInterest === true ||
    signals.hasVehicleLoanInterest1098Vli === true
  ) {
    addRequiredForm(
      'SCH_1A',
      'Schedule 1-A Parts II–IV (Qualified Tips, Qualified Overtime, and Passenger Vehicle Loan Interest) flow to Form 1040 Line 13a.',
      getFormAuthority(taxYear, 'SCH_1A')
    );
  }

  if (signals.hasVehicleLoanInterest1098Vli === true) {
    addDocument(
      '1098_VLI',
      true,
      ['SCH_1A'],
      'Form 1098-VLI passenger vehicle loan interest statement for Schedule 1-A Part IV.',
      ruleset.schedule1A.vehicleLoanInterest.enabled.authority
    );
  }

  if (
    signals.hasForm4137UnreportedTips === true ||
    signals.hasSchedule1APossessionExclusion === true
  ) {
    addBlockedForm(
      'SCH_1A',
      'ERR_OBBBA_SCH1A_UNSUPPORTED',
      'Schedule 1-A Form 4137 unreported tips and IRC §§ 931/933/937 possession-income exclusions remain hard-stopped.',
      getFormAuthority(taxYear, 'SCH_1A')
    );
  }

  // 9. Schedule K-1 (SUPPORTED in Wave 6) + Complex Out-of-Scope Tier 4 Forms -> ERR_UNSUPPORTED_COMPLEX_FORM
  if (signals.hasScheduleK1 === true) {
    addRequiredForm(
      'SCH_K1',
      'Schedule K-1 (Forms 1065 / 1120-S / 1041) pass-through routing, Form 7203 basis, § 465 at-risk, and Form 461 EBL.',
      getFormAuthority(taxYear, 'SCH_K1')
    );
    addRequiredForm(
      'SCH_E',
      'Schedule E Parts II–III report Schedule K-1 partnership, S-Corp, and estate/trust income and losses.',
      getFormAuthority(taxYear, 'SCH_E')
    );
  }
  if (
    signals.hasScheduleK1ExoticEdgeCase === true ||
    signals.hasScheduleK1UnsupportedOtherCodes === true
  ) {
    addBlockedForm(
      'SCH_K1',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Exotic Schedule K-1 edge cases (§ 754 elections, complex Form 6198 at-risk, Schedule K-3 GILTI/Subpart F, or unsupported Box 13/15/17/20 other codes) remain out of scope.',
      getFormAuthority(taxYear, 'SCH_K1')
    );
  }

  if (signals.electsSocialSecurityLumpSumPriorYear === true) {
    addBlockedForm(
      'F1040',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'IRS Pub. 915 prior-year lump-sum Social Security election is gated out of scope.',
      getFormAuthority(taxYear, 'F1040')
    );
  }

  if (
    signals.hasStudentLoanInterest1098E === true ||
    signals.hasUnemployment1099G === true ||
    signals.hasEducatorExpenses === true ||
    signals.hasDeductibleTraditionalIra === true ||
    signals.hasStateTaxRefund1099G === true ||
    signals.hasGamblingW2G === true ||
    signals.hasOtherIncomeSch1Line8z === true
  ) {
    addRequiredForm(
      'SCH_1',
      'Schedule 1 reports 1099-G refunds/unemployment, W-2G gambling, Line 8z other income, educator expenses, deductible Traditional IRA, and 1098-E student loan interest.',
      getFormAuthority(taxYear, 'SCH_1')
    );
  }

  if (signals.hasUnemployment1099G === true || signals.hasStateTaxRefund1099G === true) {
    addDocument(
      '1099_G',
      true,
      ['SCH_1', 'F1040'],
      'Form 1099-G for unemployment compensation, state/local tax refunds, and Box 4 federal withholding.',
      makeFormLineAuthority(taxYear, 'IRC § 85, § 111; Form 1099-G', 'Schedule 1 Lines 1 & 7', 'form1040')
    );
  }

  if (signals.hasGamblingW2G === true) {
    addDocument(
      'W2_G',
      true,
      ['SCH_1', 'F1040'],
      'Form W-2G for gambling winnings and Box 4 federal withholding.',
      makeFormLineAuthority(taxYear, 'IRC § 61(a), § 165(d); Form W-2G', 'Schedule 1 Line 8b', 'form1040')
    );
  }

  if (signals.hasStudentLoanInterest1098E === true) {
    addDocument(
      '1098_E',
      true,
      ['SCH_1'],
      'Form 1098-E student loan interest statement for Schedule 1 Line 21.',
      ruleset.schedule1Common.studentLoanInterest.maxDeductionDollars.authority
    );
  }

  if (signals.claimsSaversCredit8880 === true) {
    addRequiredForm(
      'F8880',
      "Form 8880 computes the Saver's Credit (IRC § 25B) flowing to Schedule 3 Line 4.",
      getFormAuthority(taxYear, 'F8880')
    );
    addRequiredForm(
      'SCH_3',
      "Schedule 3 Line 4 carries the nonrefundable Saver's Credit from Form 8880.",
      getFormAuthority(taxYear, 'SCH_3')
    );
  }

  if (signals.hasForm4562Depreciation === true) {
    addRequiredForm(
      'F4562',
      'Form 4562 computes depreciation, § 179 expensing, bonus depreciation, and AMT Line 2l adjustments.',
      getFormAuthority(taxYear, 'F4562')
    );
  }

  if (signals.hasForm8829HomeOffice === true) {
    addRequiredForm(
      'F8829',
      'Form 8829 computes actual expenses for business use of a home (Schedule C Line 30).',
      getFormAuthority(taxYear, 'F8829')
    );
  }

  if (signals.hasForm4797BusinessPropertySale === true) {
    addRequiredForm(
      'F4797',
      'Form 4797 computes ordinary recapture (§ 1245/§ 1250) and § 1231 netting flowing to Schedule 1 Line 4 and Schedule D.',
      getFormAuthority(taxYear, 'F4797')
    );
    addRequiredForm(
      'SCH_1',
      'Schedule 1 Line 4 reports ordinary gains or losses carried from Form 4797 Line 18b.',
      getFormAuthority(taxYear, 'SCH_1')
    );
  }

  if (signals.hasNoncashCharityOver500Form8283 === true) {
    addRequiredForm(
      'F8283',
      'Form 8283 reports noncash charitable contributions over $500 (Sections A and B, appraisal check, and IRC § 170(e) limits).',
      getFormAuthority(taxYear, 'F8283')
    );
    addRequiredForm(
      'SCH_A',
      'Schedule A Line 12 carries deductible Form 8283 noncash charitable contributions.',
      getFormAuthority(taxYear, 'SCH_A')
    );
  }

  if (signals.hasForm4952InvestmentInterest === true) {
    addRequiredForm(
      'F4952',
      'Form 4952 computes IRC § 163(d) investment interest expense deduction, carryforward, Line 4g election, and AMT Line 2c.',
      getFormAuthority(taxYear, 'F4952')
    );
    addRequiredForm(
      'SCH_A',
      'Schedule A Line 9 carries deductible investment interest expense from Form 4952 Line 8.',
      getFormAuthority(taxYear, 'SCH_A')
    );
  }

  if (signals.hasForm4547TrumpAccount === true) {
    addRequiredForm(
      'F4547',
      'Form 4547 reports informational Trump Account elections (P.L. 119-21 § 70204; effective TY 2026+).',
      getFormAuthority(taxYear, 'F4547')
    );
  }

  if (signals.hasForm3800GeneralBusinessCredit === true) {
    addBlockedForm(
      'F3800',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'General business credit (Form 3800) is out of scope.',
      getFormAuthority(taxYear, 'F3800')
    );
  }

  if (signals.hasForm6781Sec1256Contracts === true) {
    addBlockedForm(
      'F6781',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Section 1256 contracts and straddles (Form 6781, IRC § 1256) are out of scope.',
      getFormAuthority(taxYear, 'F6781')
    );
  }

  if (signals.hasForm6252InstallmentSale === true) {
    addBlockedForm(
      'F6252',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Installment sale income (Form 6252, IRC § 453) is out of scope.',
      getFormAuthority(taxYear, 'F6252')
    );
  }

  if (signals.hasPriorYearNolCarryover === true) {
    addBlockedForm(
      'SCH_1',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Prior-year Net Operating Loss carryover (IRC § 172, Schedule 1 Line 8a) is out of scope.',
      getFormAuthority(taxYear, 'SCH_1')
    );
  }

  if (signals.hasForm8839AdoptionCredit === true) {
    addBlockedForm(
      'F8839',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Qualified Adoption Expenses credit (Form 8839, IRC § 23) is out of scope.',
      getFormAuthority(taxYear, 'F8839')
    );
  }

  if (signals.hasForm2210UnderpaymentPenalty === true) {
    addBlockedForm(
      'F2210',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Estimated tax underpayment penalty and annualized income installment method (Form 2210, IRC § 6654) are out of scope.',
      getFormAuthority(taxYear, 'F2210')
    );
  }

  if (signals.hasOtherUnsupportedTaxFormOrCredit === true) {
    addBlockedForm(
      'F1040',
      'ERR_UNSUPPORTED_COMPLEX_FORM',
      'Other unsupported specialized tax forms or credits (e.g., Form 8824, 8853, 8885, 8910, 5405) are out of scope.',
      getFormAuthority(taxYear, 'F1040')
    );
  }

  // 10. Non-blocking Warnings & Informational Notices
  const fbarRequired =
    signals.hasForeignFinancialAccounts === true ||
    (signals.maxForeignAccountAggregateUsd ?? 0) > 10_000;

  if (fbarRequired) {
    addWarning({
      code: 'WARN_FBAR_REQUIRED',
      severity: 'WARNING',
      formId: 'FINCEN_114',
      message:
        'Foreign financial account signals or aggregate balance > $10,000 require separate FinCEN Form 114 (FBAR) filing and Schedule B Part III disclosure.',
      authorityRef: getFormAuthority(taxYear, 'FINCEN_114'),
    });
  }

  if (signals.filingStatus === 'MFS' && signals.spouseItemizes === true) {
    addWarning({
      code: 'INFO_MFS_SPOUSE_ITEMIZES_ZERO_STD_DED',
      severity: 'INFO',
      formId: 'F1040',
      message:
        'Married Filing Separately with spouse itemizing sets standard deduction to $0 under IRC § 63(c)(6)(A).',
      authorityRef: ruleset.standardDeduction.mfsSpouseItemizesZeroRule.authority,
    });
  }

  // 11. Source Document Requirements
  if (signals.hasW2Wages === true || box12Codes.size > 0 || box14Codes.size > 0) {
    addDocument(
      'W2',
      true,
      signals.hasMultipleW2Employers === true ? ['F1040', 'SCH_3'] : ['F1040'],
      'Wage and tax withholding statements anchored by w2_ref and employer_ref.',
      makeFormLineAuthority(taxYear, 'Form 1040 Line 1a / Form W-2', 'Form 1040 Line 1a', 'form1040')
    );
  }

  if (
    signals.hasInterestOrDividends === true ||
    signals.aggregateInterestOrDividendsOver1500Usd === true
  ) {
    addDocument(
      '1099_INT',
      false,
      requiredFormIds.has('SCH_B') ? ['F1040', 'SCH_B'] : ['F1040'],
      'Interest income statements (Form 1099-INT) anchored by payer_ref.',
      makeFormLineAuthority(taxYear, 'Form 1040 Line 2a/2b', 'Form 1040 Line 2b', 'form1040')
    );
    addDocument(
      '1099_DIV',
      false,
      requiredFormIds.has('SCH_B') ? ['F1040', 'SCH_B'] : ['F1040'],
      'Dividend and distribution statements (Form 1099-DIV) anchored by payer_ref.',
      makeFormLineAuthority(taxYear, 'Form 1040 Line 3a/3b', 'Form 1040 Line 3b', 'form1040')
    );
  }

  if (signals.hasSocialSecurityBenefits === true) {
    addDocument(
      'SSA_1099',
      true,
      ['F1040'],
      'Social Security or Tier 1 Railroad Retirement benefit statement (SSA-1099 / RRB-1099) anchored by ssa1099_ref.',
      ruleset.socialSecurity.baseAmountSingleOrHohOrQssOrMfsApartDollars.authority
    );
  }

  if (
    signals.hasNonItemizerCashCharitableContributions === true &&
    ruleset.nonItemizerCharitableCap.enabled.value
  ) {
    addDocument(
      'CHARITABLE_RECEIPT',
      true,
      ['F1040'],
      'Substantiation for qualifying § 170(b)(1)(A) public-charity cash contributions (Draft Line 12f).',
      ruleset.nonItemizerCharitableCap.enabled.authority
    );
  }

  if (signals.hasExtensionPayment === true) {
    addDocument(
      'PAYMENT_RECORD',
      true,
      ['SCH_3', 'F1040'],
      'Confirmation of Form 4868 extension or estimated tax payment amounts.',
      getFormAuthority(taxYear, 'SCH_3')
    );
  }

  if (fbarRequired || hasForeignAccountSignal) {
    addDocument(
      'FOREIGN_ACCOUNT_STATEMENT',
      true,
      ['SCH_B', 'FINCEN_114'],
      'Foreign account maximum aggregate value and country codes for Schedule B Part III and FBAR triage.',
      getFormAuthority(taxYear, 'FINCEN_114')
    );
  }

  if (signals.hasMarketplaceCoverage1095A === true || signals.hasForm1095A === true) {
    addDocument(
      '1095_A',
      true,
      ['F8962', 'SCH_2', 'SCH_3'],
      'Health Insurance Marketplace Statement for Form 8962 Parts I–III Premium Tax Credit reconciliation.',
      getFormAuthority(taxYear, 'F8962')
    );
  }

  if (signals.hasScheduleK1OrForeignEntity === true || signals.hasScheduleK1 === true) {
    addDocument(
      'SCHEDULE_K1',
      true,
      ['SCH_K1', 'SCH_E', 'F1040'],
      'Pass-through Schedule K-1 statements (Forms 1065 / 1120-S / 1041) for Schedule E Parts II–III and fan-out lines.',
      getFormAuthority(taxYear, 'SCH_K1')
    );
  }

  // 12. Merge Wave 2 Tier 1 + Wave 3 Tier 2 + Wave 4 Tier 3 discovery modules
  const seQbiAssessment = assessTier1SeQbiCreditsIntake(signals, taxYear);
  const obbbaAssessment = assessObbbaItemizedIntake(signals, taxYear);
  const investAssessment = assessTier1InvestmentsIntake(signals, taxYear);
  const tier2RentalsAssessment = assessTier2RentalsPalIntake(signals, taxYear);
  const tier2SurtaxesAssessment = assessTier2SurtaxesAmtIntake(signals, taxYear);
  const tier3FeieAssessment = assessTier3Feie2555Intake(signals, taxYear);
  const tier3FtcAssessment = assessTier3Ftc1116Intake(signals, taxYear);
  const tier3Form8938And8606Assessment = assessTier3Form8938And8606Intake(signals, taxYear);

  for (const reqForm of [
    ...seQbiAssessment.requiredForms,
    ...obbbaAssessment.requiredForms,
    ...investAssessment.requiredForms,
    ...tier2RentalsAssessment.requiredForms,
    ...tier2SurtaxesAssessment.requiredForms,
    ...tier3FeieAssessment.requiredForms,
    ...tier3FtcAssessment.requiredForms,
    ...tier3Form8938And8606Assessment.requiredForms,
  ]) {
    if (reqForm.formId === 'F1040' && isNonresidentOrDual) {
      continue;
    }
    addRequiredForm(reqForm.formId, reqForm.reason, reqForm.authorityRef);
  }

  for (const optForm of [
    ...seQbiAssessment.optionalForms,
    ...obbbaAssessment.optionalForms,
    ...investAssessment.optionalForms,
    ...tier2RentalsAssessment.optionalForms,
    ...tier2SurtaxesAssessment.optionalForms,
    ...tier3FeieAssessment.optionalForms,
    ...tier3FtcAssessment.optionalForms,
    ...tier3Form8938And8606Assessment.optionalForms,
  ]) {
    addOptionalForm(optForm.formId, optForm.reason, optForm.authorityRef);
  }

  for (const blocked of [
    ...obbbaAssessment.blockedForms,
    ...tier2RentalsAssessment.blockedForms,
    ...tier2SurtaxesAssessment.blockedForms,
    ...tier3FeieAssessment.blockedForms,
    ...tier3FtcAssessment.blockedForms,
    ...tier3Form8938And8606Assessment.blockedForms,
  ]) {
    addBlockedForm(blocked.formId, blocked.lintCode, blocked.reason, blocked.authorityRef);
  }

  for (const warn of [
    ...seQbiAssessment.warnings,
    ...obbbaAssessment.warnings,
    ...investAssessment.warnings,
    ...tier2RentalsAssessment.warnings,
    ...tier2SurtaxesAssessment.warnings,
    ...tier3FeieAssessment.warnings,
    ...tier3FtcAssessment.warnings,
    ...tier3Form8938And8606Assessment.warnings,
  ]) {
    addWarning(warn);
  }

  for (const doc of [
    ...seQbiAssessment.requiredDocuments,
    ...obbbaAssessment.requiredDocuments,
    ...investAssessment.requiredDocuments,
    ...tier2RentalsAssessment.requiredDocuments,
    ...tier2SurtaxesAssessment.requiredDocuments,
    ...tier3FeieAssessment.requiredDocuments,
    ...tier3FtcAssessment.requiredDocuments,
    ...tier3Form8938And8606Assessment.requiredDocuments,
  ]) {
    addDocument(doc.docType, doc.required, doc.targetForms, doc.reason, doc.authorityRef);
  }

  const authorityRefs = dedupeAuthorityRefs([
    ...requiredForms.map((f) => f.authorityRef),
    ...optionalForms.map((f) => f.authorityRef),
    ...blockedForms.map((b) => b.authorityRef),
    ...warnings.map((w) => w.authorityRef),
    ...requiredDocuments.map((d) => d.authorityRef),
  ]);

  return {
    taxYear,
    supported: blockedForms.length === 0,
    requiredForms,
    optionalForms,
    blockedForms,
    warnings,
    requiredDocuments,
    authorityRefs,
  };
}

/**
 * Builds the declarative form-trigger table exported inside the static intake manifest.
 * Covers all Tier 0 supported forms, FBAR advisory warning, and all 8 `HARD_STOP_LINT_CODES`.
 */
export function buildTier0FormTriggers(
  taxYear: TaxYear = TAX_YEAR
): readonly DeclarativeFormTrigger[] {
  const ruleset = getRuleset(taxYear);

  return [
    {
      triggerId: 'tier0_f1040_resident',
      formId: 'F1040',
      disposition: 'REQUIRED',
      signalPredicates: [
        "residencyStatus !== 'NRA'",
        "residencyStatus !== 'DUAL_STATUS'",
        'hasForm8840Or8843Or8854 !== true',
      ],
      reason: 'Base Federal individual income tax return for U.S. citizens and resident aliens.',
      authorityRef: getFormAuthority(taxYear, 'F1040'),
    },
    {
      triggerId: 'tier0_sch_b_threshold_or_foreign',
      formId: 'SCH_B',
      disposition: 'REQUIRED',
      signalPredicates: [
        'aggregateInterestOrDividendsOver1500Usd === true',
        'hasForeignFinancialAccounts === true',
        'maxForeignAccountAggregateUsd > 0',
        'hasForeignTrustOrLargeGift === true',
      ],
      reason: `Attached when taxable interest or ordinary dividends exceed $${ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value} or foreign accounts/trusts exist.`,
      authorityRef: ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.authority,
    },
    {
      triggerId: 'tier0_sch_3_payments_or_excess_ss',
      formId: 'SCH_3',
      disposition: 'REQUIRED',
      signalPredicates: ['hasExtensionPayment === true', 'hasMultipleW2Employers === true'],
      reason: 'Attached for extension payments (Line 10) or multi-employer excess OASDI withholding (Line 11).',
      authorityRef: getFormAuthority(taxYear, 'SCH_3'),
    },
    {
      triggerId: 'tier0_fbar_advisory',
      formId: 'FINCEN_114',
      disposition: 'WARNING',
      lintCode: 'WARN_FBAR_REQUIRED',
      signalPredicates: [
        'hasForeignFinancialAccounts === true',
        'maxForeignAccountAggregateUsd > 10000',
      ],
      reason: 'Non-blocking FBAR advisory and Schedule B Part III disclosure flag.',
      authorityRef: getFormAuthority(taxYear, 'FINCEN_114'),
    },
    {
      triggerId: 'gate_1040nr_or_dual_status',
      formId: 'F1040NR',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_1040NR_OR_DUAL_STATUS',
      signalPredicates: [
        "residencyStatus === 'NRA'",
        "residencyStatus === 'DUAL_STATUS'",
        'hasForm8840Or8843Or8854 === true',
      ],
      reason: 'Nonresident and dual-status returns are out of Form 1040 e-file scope.',
      authorityRef: getFormAuthority(taxYear, 'F1040NR'),
    },
    {
      triggerId: 'gate_pfic_8621',
      formId: 'F8621',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_PFIC_8621_REQUIRED',
      signalPredicates: [
        'hasPficSaleOrDistribution === true',
        'hasActivePficElection === true',
        'hasForeignPooledFundPfic === true && aggregatePficValueUsd > (MFJ ? 50000 : 25000)',
      ],
      reason: 'Passive Foreign Investment Company reporting (Form 8621) is hard-stopped.',
      authorityRef: getFormAuthority(taxYear, 'F8621'),
    },
    {
      triggerId: 'gate_intl_entity_or_gift',
      formId: 'F5471',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_INTL_ENTITY_OR_GIFT',
      signalPredicates: [
        'hasScheduleK1OrForeignEntity === true',
        'ownsForeignCorporationOrPartnership === true',
        'hasForeignTrustOrLargeGift === true',
      ],
      reason: 'Foreign corporations, foreign partnerships, foreign trusts, and large foreign gifts (5471/8865/3520) are hard-stopped.',
      authorityRef: getFormAuthority(taxYear, 'F5471'),
    },
    {
      triggerId: 'gate_kiddie_tax',
      formId: 'F8615',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_KIDDIE_TAX_UNSUPPORTED',
      signalPredicates: [
        'electsForm8814 === true',
        `(ageBand === 'under_19' || (ageBand === '19_to_23' && isFullTimeStudent && !earnedIncomeExceedsHalfSupport)) && filingStatus !== 'MFJ' && unearnedIncomeUsd > ${ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.value}`,
      ],
      reason: 'Kiddie Tax (Form 8615 / Form 8814) is out of scope.',
      authorityRef: ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.authority,
    },
    {
      triggerId: 'wave3_sch_eic',
      formId: 'SCH_EIC',
      disposition: 'REQUIRED',
      signalPredicates: [
        'potentiallyEitcEligible === true',
        `filingStatus !== 'MFS' && !hasForeignEarnedIncomeOrPresence && !canBeClaimedAsDependent && earnedIncomeUsd > 0 && investmentIncomeUsd <= ${ruleset.eitcSchedule.investmentIncomeLimitDollars.value} && agi <= eitcMaxAgi`,
      ],
      reason: 'Schedule EIC / Form 1040 Line 27 computes the Earned Income Credit (IRC § 32).',
      authorityRef: getFormAuthority(taxYear, 'SCH_EIC'),
    },
    {
      triggerId: 'gate_eitc_eligible',
      formId: 'SCH_EIC',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_EIC_ELIGIBLE_UNSUPPORTED',
      signalPredicates: [
        'hasPriorEitcDisallowanceForm8862 === true',
        'electsCombatPayForEitc === true',
      ],
      reason: 'Prior EITC disallowance requiring Form 8862 and nontaxable combat-pay elections remain out of scope.',
      authorityRef: ruleset.eitcSchedule.investmentIncomeLimitDollars.authority,
    },
    {
      triggerId: 'wave4_f8962_aca_ptc',
      formId: 'F8962',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasMarketplaceCoverage1095A === true',
        'hasForm1095A === true',
        'receivedMarketplaceAptc === true',
        'claimsPremiumTaxCredit === true',
      ],
      reason: 'Form 8962 Parts I–III reconcile ACA Marketplace Form 1095-A Premium Tax Credit and advance payments (flowing to Schedule 3 Line 9 or Schedule 2 Line 1a).',
      authorityRef: getFormAuthority(taxYear, 'F8962'),
    },
    {
      triggerId: 'gate_aca_8962',
      formId: 'F8962',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_ACA_8962_UNSUPPORTED',
      signalPredicates: [
        'hasForm8962SharedPolicyAllocation === true',
        'electsForm8962MarriageAltCalc === true',
      ],
      reason: 'Form 8962 Part IV (shared policy allocation) and Part V (alternative calculation for year of marriage) remain hard-stopped.',
      authorityRef: getFormAuthority(taxYear, 'F8962'),
    },
    {
      triggerId: 'wave4_f2441_child_care',
      formId: 'F2441',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasForm2441ChildCare === true',
        'hasW2Box10Dcap === true',
      ],
      reason: 'Form 2441 computes the Child and Dependent Care Credit (Schedule 3 Line 2) and Dependent Care Benefits exclusion (Form 1040 Line 1e).',
      authorityRef: getFormAuthority(taxYear, 'F2441'),
    },
    {
      triggerId: 'wave4_f8863_education',
      formId: 'F8863',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasForm1098TEducation === true',
        'claimsEducationCredits8863 === true',
      ],
      reason: 'Form 8863 computes the American Opportunity Tax Credit (Form 1040 Line 29 / Schedule 3 Line 3) and Lifetime Learning Credit (Schedule 3 Line 3).',
      authorityRef: getFormAuthority(taxYear, 'F8863'),
    },
    {
      triggerId: 'wave4_f5329_additional_taxes',
      formId: 'F5329',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasForm5329AdditionalTax === true',
        'hasMissedRmd === true',
      ],
      reason: 'Form 5329 Parts I, III, IV, VII, and IX compute additional taxes on qualified retirement plans, IRAs, and HSAs (Schedule 2 Line 8).',
      authorityRef: getFormAuthority(taxYear, 'F5329'),
    },
    {
      triggerId: 'wave2_sch1a_parts_2_to_4',
      formId: 'SCH_1A',
      disposition: 'REQUIRED',
      signalPredicates: [
        "hasW2Box12Codes includes 'TP' | 'TT'",
        "hasW2Box14Codes includes 'TTOC'",
        'claimsSelfEmployedTipsOrOvertimeOrAutoInterest === true',
        'hasVehicleLoanInterest1098Vli === true',
      ],
      reason: 'Schedule 1-A Parts II–IV (Qualified Tips, Qualified Overtime, and Passenger Vehicle Loan Interest) flow to Form 1040 Line 13a.',
      authorityRef: getFormAuthority(taxYear, 'SCH_1A'),
    },
    {
      triggerId: 'gate_obbba_sch1a',
      formId: 'SCH_1A',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_OBBBA_SCH1A_UNSUPPORTED',
      signalPredicates: [
        'hasForm4137UnreportedTips === true',
        'hasSchedule1APossessionExclusion === true',
      ],
      reason: 'Schedule 1-A Form 4137 unreported tips and IRC §§ 931/933/937 possession-income exclusions remain hard-stopped.',
      authorityRef: getFormAuthority(taxYear, 'SCH_1A'),
    },
    {
      triggerId: 'wave6_sch_k1',
      formId: 'SCH_K1',
      disposition: 'REQUIRED',
      signalPredicates: ['hasScheduleK1 === true'],
      reason: 'Schedule K-1 (Forms 1065 / 1120-S / 1041) pass-through routing, Form 7203 basis, § 465 at-risk, and Form 461 EBL.',
      authorityRef: getFormAuthority(taxYear, 'SCH_K1'),
    },
    {
      triggerId: 'gate_complex_forms',
      formId: 'SCH_K1',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
      signalPredicates: [
        'hasScheduleK1ExoticEdgeCase === true',
        'hasScheduleK1UnsupportedOtherCodes === true',
      ],
      reason: 'Exotic Schedule K-1 edge cases (§ 754, complex Form 6198, K-3 GILTI/Subpart F, unsupported Box 13/15/17/20 other codes) and remaining tail Tier 4 forms remain deterministically blocked.',
      authorityRef: getFormAuthority(taxYear, 'SCH_K1'),
    },
    {
      triggerId: 'wave3_f8880_savers_credit',
      formId: 'F8880',
      disposition: 'REQUIRED',
      signalPredicates: ['claimsSaversCredit8880 === true'],
      reason: "Form 8880 computes the Saver's Credit (IRC § 25B) flowing to Schedule 3 Line 4.",
      authorityRef: getFormAuthority(taxYear, 'F8880'),
    },
    {
      triggerId: 'wave5_f4562_depreciation',
      formId: 'F4562',
      disposition: 'REQUIRED',
      signalPredicates: ['hasForm4562Depreciation === true'],
      reason: 'Form 4562 computes depreciation, § 179, bonus, § 280F limits, and AMT Line 2l.',
      authorityRef: getFormAuthority(taxYear, 'F4562'),
    },
    {
      triggerId: 'wave5_f8829_home_office',
      formId: 'F8829',
      disposition: 'REQUIRED',
      signalPredicates: ['hasForm8829HomeOffice === true'],
      reason: 'Form 8829 computes actual expenses for business use of a home.',
      authorityRef: getFormAuthority(taxYear, 'F8829'),
    },
    {
      triggerId: 'wave0_f4797_business_property',
      formId: 'F4797',
      disposition: 'REQUIRED',
      signalPredicates: ['hasForm4797BusinessPropertySale === true'],
      reason: 'Sales of business property (Form 4797) flow to Schedule 1 Line 4 and Schedule D.',
      authorityRef: getFormAuthority(taxYear, 'F4797'),
    },
    {
      triggerId: 'wave7_f8283_noncash_charity',
      formId: 'F8283',
      disposition: 'REQUIRED',
      signalPredicates: ['hasNoncashCharityOver500Form8283 === true'],
      reason: 'Noncash charitable contributions > $500 (Form 8283) flow to Schedule A Line 12.',
      authorityRef: getFormAuthority(taxYear, 'F8283'),
    },
    {
      triggerId: 'wave7_f4952_investment_interest',
      formId: 'F4952',
      disposition: 'REQUIRED',
      signalPredicates: ['hasForm4952InvestmentInterest === true'],
      reason: 'Investment interest expense deduction (Form 4952) flows to Schedule A Line 9, Form 6251 Line 2c, and Form 8960.',
      authorityRef: getFormAuthority(taxYear, 'F4952'),
    },
    {
      triggerId: 'wave7_f8801_prior_year_mtc',
      formId: 'F8801',
      disposition: 'REQUIRED',
      signalPredicates: ['hasForm8801PriorYearAmtCredit === true'],
      reason: 'Prior-year minimum tax credit (Form 8801) flows to Schedule 3 Line 6b.',
      authorityRef: getFormAuthority(taxYear, 'F8801'),
    },
    {
      triggerId: 'wave7_f4547_trump_accounts',
      formId: 'F4547',
      disposition: 'REQUIRED',
      signalPredicates: ['hasForm4547TrumpAccount === true'],
      reason: 'Informational Trump Account election (Form 4547; P.L. 119-21 § 70204, effective TY 2026+).',
      authorityRef: getFormAuthority(taxYear, 'F4547'),
    },
    {
      triggerId: 'wave0_f3800_general_business_credit',
      formId: 'F3800',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
      signalPredicates: ['hasForm3800GeneralBusinessCredit === true'],
      reason: 'General business credit (Form 3800) is out of scope.',
      authorityRef: getFormAuthority(taxYear, 'F3800'),
    },
    {
      triggerId: 'wave3_sch1_common_items',
      formId: 'SCH_1',
      disposition: 'REQUIRED',
      signalPredicates: [
        'hasStudentLoanInterest1098E === true',
        'hasUnemployment1099G === true',
        'hasEducatorExpenses === true',
        'hasDeductibleTraditionalIra === true',
        'hasStateTaxRefund1099G === true',
        'hasGamblingW2G === true',
        'hasOtherIncomeSch1Line8z === true',
      ],
      reason: 'Schedule 1 reports 1099-G refunds/unemployment, W-2G gambling, Line 8z other income, educator expenses, deductible Traditional IRA, and 1098-E student loan interest.',
      authorityRef: getFormAuthority(taxYear, 'SCH_1'),
    },
    {
      triggerId: 'wave1_ssa1099_lump_sum_gate',
      formId: 'F1040',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
      signalPredicates: ['electsSocialSecurityLumpSumPriorYear === true'],
      reason: 'IRS Pub. 915 prior-year lump-sum Social Security election is hard-stopped.',
      authorityRef: getFormAuthority(taxYear, 'F1040'),
    },
    {
      triggerId: 'silent_tail_f6781_sec1256',
      formId: 'F6781',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
      signalPredicates: ['hasForm6781Sec1256Contracts === true'],
      reason: 'Section 1256 contracts and straddles (Form 6781, IRC § 1256) are hard-stopped out of scope.',
      authorityRef: getFormAuthority(taxYear, 'F6781'),
    },
    {
      triggerId: 'silent_tail_f6252_installment',
      formId: 'F6252',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
      signalPredicates: ['hasForm6252InstallmentSale === true'],
      reason: 'Installment sale income (Form 6252, IRC § 453) is hard-stopped out of scope.',
      authorityRef: getFormAuthority(taxYear, 'F6252'),
    },
    {
      triggerId: 'silent_tail_nol_carryover',
      formId: 'SCH_1',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
      signalPredicates: ['hasPriorYearNolCarryover === true'],
      reason: 'Prior-year Net Operating Loss carryover (IRC § 172, Schedule 1 Line 8a) is hard-stopped out of scope.',
      authorityRef: getFormAuthority(taxYear, 'SCH_1'),
    },
    {
      triggerId: 'silent_tail_f8839_adoption',
      formId: 'F8839',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
      signalPredicates: ['hasForm8839AdoptionCredit === true'],
      reason: 'Qualified Adoption Expenses credit (Form 8839, IRC § 23) is hard-stopped out of scope.',
      authorityRef: getFormAuthority(taxYear, 'F8839'),
    },
    {
      triggerId: 'silent_tail_f2210_underpayment',
      formId: 'F2210',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
      signalPredicates: ['hasForm2210UnderpaymentPenalty === true'],
      reason: 'Estimated tax underpayment penalty and annualized income installment method (Form 2210, IRC § 6654) are hard-stopped out of scope.',
      authorityRef: getFormAuthority(taxYear, 'F2210'),
    },
    {
      triggerId: 'silent_tail_other_unsupported_form',
      formId: 'F1040',
      disposition: 'HARD_BLOCK',
      lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
      signalPredicates: ['hasOtherUnsupportedTaxFormOrCredit === true'],
      reason: 'Other unsupported specialized tax forms or credits (e.g., Form 8824, 8853, 8885, 8910, 5405) are hard-stopped out of scope.',
      authorityRef: getFormAuthority(taxYear, 'F1040'),
    },
  ];
}

/**
 * Builds the complete declarative form-trigger catalog across Tier 0, Tier 1,
 * and Tier 2 schedules and advisories, deduplicated by `triggerId`.
 */
export function buildAllFormTriggers(
  taxYear: TaxYear = TAX_YEAR
): readonly DeclarativeFormTrigger[] {
  const seen = new Set<string>();
  const combined: DeclarativeFormTrigger[] = [];

  for (const trigger of [
    ...buildTier0FormTriggers(taxYear),
    ...buildTier1SeQbiCreditsFormTriggers(taxYear),
    ...buildTier1ObbbaItemizedFormTriggers(taxYear),
    ...buildTier1InvestmentFormTriggers(taxYear),
    ...buildTier2RentalsPalFormTriggers(taxYear),
    ...buildTier2SurtaxesAmtFormTriggers(taxYear),
    ...buildTier3Feie2555FormTriggers(taxYear),
    ...buildTier3Ftc1116FormTriggers(taxYear),
    ...buildTier3Form8938And8606FormTriggers(taxYear),
  ]) {
    if (seen.has(trigger.triggerId)) {
      continue;
    }
    seen.add(trigger.triggerId);
    combined.push(trigger);
  }

  return combined;
}
