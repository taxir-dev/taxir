import {
  ZERO_DOLLARS,
  type ComputedFederalReturn,
  type LintCode,
  type LintFinding,
  type TaxIRReturnInput,
  type TaxYearRuleset,
} from '@taxir/core';

/** All 10 Wave 6 lint codes emitted by `evaluateWave6PassThroughLint`. */
export const WAVE6_LINT_CODES = [
  'ERR_QBI_AGGREGATION_SSTB_PROHIBITED',
  'ERR_QBI_AGGREGATION_REQUIREMENTS_UNMET',
  'ERR_K1_QUALIFIED_EXCEEDS_ORDINARY_DIVIDENDS',
  'WARN_K1_BASIS_NOT_PROVIDED_WITH_LOSS',
  'WARN_K1_PARTNERSHIP_SE_EARNINGS_MISSING',
  'INFO_FORM_7203_BASIS_LIMIT_APPLIED',
  'INFO_SEC_465_AT_RISK_LIMIT_APPLIED',
  'INFO_K1_PTP_SEPARATE_PAL_BASKET_APPLIED',
  'INFO_FORM_461_EXCESS_BUSINESS_LOSS_APPLIED',
  'INFO_QBI_SCHEDULE_B_AGGREGATION_APPLIED',
] as const satisfies readonly LintCode[];

export type Wave6LintCode = (typeof WAVE6_LINT_CODES)[number];

/** Evaluates Wave 6 Schedule K-1, Form 7203, § 465, Form 461, and QBI Schedule B lint rules. */
export function evaluateWave6PassThroughLint(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  computed?: ComputedFederalReturn
): LintFinding[] {
  const findings: LintFinding[] = [];
  const k1List = input.income.scheduleK1 ?? [];
  const aggList = input.qbiAggregations ?? [];

  const k1Auth = ruleset.capabilityManifest.forms.SCH_K1.authority;
  const f7203Auth = ruleset.capabilityManifest.forms.F7203.authority;
  const f461Auth = ruleset.capabilityManifest.forms.F461.authority;
  const f8995AAuth = ruleset.capabilityManifest.forms.F8995A.authority;

  // --- QBI Schedule B Aggregation validation ---
  const bizByRef = new Map(input.income.scheduleC.map((b) => [b.biz_ref, b]));
  const k1ByRef = new Map(k1List.map((k) => [k.k1_ref, k]));

  aggList.forEach((group, idx) => {
    const sstbPointers: string[] = [];
    for (const ref of group.bizRefs) {
      if (bizByRef.get(ref)?.isSstbInd === true) {
        sstbPointers.push(`/qbiAggregations/${idx}/bizRefs`);
      }
    }
    for (const ref of group.k1Refs) {
      if (k1ByRef.get(ref)?.isSstbInd === true) {
        sstbPointers.push(`/qbiAggregations/${idx}/k1Refs`);
      }
    }
    if (sstbPointers.length > 0) {
      findings.push({
        code: 'ERR_QBI_AGGREGATION_SSTB_PROHIBITED',
        severity: 'ERROR',
        message: `Form 8995-A Schedule B aggregation group "${group.qbi_agg_ref}" includes a Specified Service Trade or Business (SSTB), which is prohibited under Treas. Reg. § 1.199A-4(b)(1)(iv).`,
        pointers: [...new Set(sstbPointers)],
        blockedFormIds: ['F8995A'],
        authorityRef: f8995AAuth,
      });
    }

    const totalMembers = group.bizRefs.length + group.k1Refs.length;
    if (
      !group.samePersonOrGroup50PctOwnershipInd ||
      !group.meetsAtLeastTwoOperationalFactorsInd ||
      totalMembers < 2
    ) {
      const pointers: string[] = [];
      if (!group.samePersonOrGroup50PctOwnershipInd) {
        pointers.push(`/qbiAggregations/${idx}/samePersonOrGroup50PctOwnershipInd`);
      }
      if (!group.meetsAtLeastTwoOperationalFactorsInd) {
        pointers.push(`/qbiAggregations/${idx}/meetsAtLeastTwoOperationalFactorsInd`);
      }
      if (totalMembers < 2) {
        pointers.push(`/qbiAggregations/${idx}`);
      }
      findings.push({
        code: 'ERR_QBI_AGGREGATION_REQUIREMENTS_UNMET',
        severity: 'ERROR',
        message: `Form 8995-A Schedule B aggregation group "${group.qbi_agg_ref}" must include at least 2 trades, >= 50% common ownership, and at least 2 operational factors (Treas. Reg. § 1.199A-4(b)(1)).`,
        pointers,
        blockedFormIds: ['F8995A'],
        authorityRef: f8995AAuth,
      });
    }
  });

  // --- Per-K1 input validation & warnings ---
  k1List.forEach((k1, idx) => {
    if (k1.qualifiedDividendsCents > k1.ordinaryDividendsCents) {
      findings.push({
        code: 'ERR_K1_QUALIFIED_EXCEEDS_ORDINARY_DIVIDENDS',
        severity: 'ERROR',
        message: `Schedule K-1 "${k1.k1_ref}" qualified dividends exceed ordinary dividends.`,
        pointers: [
          `/income/scheduleK1/${idx}/qualifiedDividendsCents`,
          `/income/scheduleK1/${idx}/ordinaryDividendsCents`,
        ],
        blockedFormIds: ['SCH_K1'],
        authorityRef: k1Auth,
      });
    }

    if (k1.entityType === 'PARTNERSHIP_1065' || k1.entityType === 'SCORP_1120S') {
      const netBeforeBasisBig =
        BigInt(k1.ordinaryBusinessIncomeCents) +
        BigInt(k1.netRentalRealEstateIncomeCents) +
        BigInt(k1.otherNetRentalIncomeCents) -
        BigInt(k1.unreimbursedPartnershipExpensesCents);
      if (netBeforeBasisBig < 0n && k1.stockOrOutsideBasisBeforeLossCents === undefined) {
        findings.push({
          code: 'WARN_K1_BASIS_NOT_PROVIDED_WITH_LOSS',
          severity: 'WARNING',
          message: `Schedule K-1 "${k1.k1_ref}" reports a pass-through loss without stock/outside basis; Layer 1 basis limitation (Form 7203 / § 704(d)) could not be enforced.`,
          pointers: [`/income/scheduleK1/${idx}/stockOrOutsideBasisBeforeLossCents`],
          authorityRef: k1.entityType === 'SCORP_1120S' ? f7203Auth : k1Auth,
        });
      }
    }

    if (
      k1.entityType === 'PARTNERSHIP_1065' &&
      k1.isGeneralPartnerOrActiveLlcMemberInd &&
      !k1.isPassiveActivityInd &&
      (k1.ordinaryBusinessIncomeCents > 0 || k1.guaranteedPaymentsServicesCents > 0) &&
      k1.selfEmploymentEarningsBox14ACents === 0
    ) {
      findings.push({
        code: 'WARN_K1_PARTNERSHIP_SE_EARNINGS_MISSING',
        severity: 'WARNING',
        message: `Active Form 1065 Schedule K-1 "${k1.k1_ref}" reports ordinary income or service guaranteed payments with $0 Box 14A self-employment earnings.`,
        pointers: [`/income/scheduleK1/${idx}/selfEmploymentEarningsBox14ACents`],
        authorityRef: k1Auth,
      });
    }
  });

  // --- Computed Wave 6 informational findings ---
  const k1Out = computed?.forms.scheduleK1;
  if (k1Out !== undefined && k1Out.isAttached) {
    if (k1Out.totalBasisSuspendedLossCarryforwardOutDollars > ZERO_DOLLARS) {
      findings.push({
        code: 'INFO_FORM_7203_BASIS_LIMIT_APPLIED',
        severity: 'INFO',
        message: `Layer 1 basis limitation suspended $${k1Out.totalBasisSuspendedLossCarryforwardOutDollars.toLocaleString('en-US')} of pass-through loss (carryforward out).`,
        pointers: ['/income/scheduleK1'],
        authorityRef: f7203Auth,
      });
    }
    if (k1Out.totalAtRiskSuspendedLossCarryforwardOutDollars > ZERO_DOLLARS) {
      findings.push({
        code: 'INFO_SEC_465_AT_RISK_LIMIT_APPLIED',
        severity: 'INFO',
        message: `Layer 2 IRC § 465 at-risk limitation suspended $${k1Out.totalAtRiskSuspendedLossCarryforwardOutDollars.toLocaleString('en-US')} of pass-through loss (carryforward out).`,
        pointers: ['/income/scheduleK1'],
        authorityRef: k1Auth,
      });
    }
    if (
      k1Out.totalPtpSuspendedLossCarryforwardOutDollars > ZERO_DOLLARS ||
      k1Out.entities.some((e) => e.isPubliclyTradedPartnershipInd)
    ) {
      findings.push({
        code: 'INFO_K1_PTP_SEPARATE_PAL_BASKET_APPLIED',
        severity: 'INFO',
        message:
          'Publicly Traded Partnership (PTP) activity isolated into a separate IRC § 469(k) passive loss basket.',
        pointers: ['/income/scheduleK1'],
        authorityRef: k1Auth,
      });
    }
  }

  const f461Out = computed?.forms.form461;
  if (f461Out !== undefined && f461Out.isAttached && f461Out.excessBusinessLossLine16Dollars > ZERO_DOLLARS) {
    findings.push({
      code: 'INFO_FORM_461_EXCESS_BUSINESS_LOSS_APPLIED',
      severity: 'INFO',
      message: `Form 461 (IRC § 461(l)) limited excess business loss by $${f461Out.excessBusinessLossLine16Dollars.toLocaleString('en-US')} (added back on Schedule 1 Line 8p; NOL carryforward generated).`,
      pointers: ['/excessBusinessLoss461', '/income/scheduleK1'],
      authorityRef: f461Auth,
    });
  }

  if (computed?.forms.form8995?.usedScheduleBAggregation === true) {
    findings.push({
      code: 'INFO_QBI_SCHEDULE_B_AGGREGATION_APPLIED',
      severity: 'INFO',
      message:
        'Form 8995-A Schedule B aggregation pooled QBI, W-2 wages, and UBIA across qualifying non-SSTB trades.',
      pointers: ['/qbiAggregations'],
      authorityRef: f8995AAuth,
    });
  }

  return findings;
}
