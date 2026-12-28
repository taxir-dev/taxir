import {
  FILING_STATUSES,
  getRuleset,
  TAX_YEAR,
  type TaxYear,
} from '@taxir/core';
import { getFormAuthority } from '../authorities.js';
import { getObbbaItemizedRuleFacts } from '../triggers/tier1-obbba-itemized.js';
import { getTier2RentalsPalRuleFacts } from '../triggers/tier2-rentals-pal.js';
import { getTier2SurtaxesAmtRuleFacts } from '../triggers/tier2-surtaxes-amt.js';
import { getTier3Feie2555RuleFacts } from '../triggers/tier3-feie-2555.js';
import { getTier3Ftc1116RuleFacts } from '../triggers/tier3-ftc-1116.js';
import { getTier3Form8938And8606RuleFacts } from '../triggers/tier3-8938-8606.js';
import type { RuleFactCard, RuleFactQuery } from '../types.js';

function buildAllRuleFacts(taxYear: TaxYear): RuleFactCard[] {
  const ruleset = getRuleset(taxYear);
  const cards: RuleFactCard[] = [];

  // 1. Standard Deduction (5 per-status cards + 1 shared dependent card)
  for (const status of FILING_STATUSES) {
    const base = ruleset.standardDeduction.baseByStatus[status];
    const addl = ruleset.standardDeduction.additionalAgedOrBlindByStatus[status];
    const params: Record<string, number | string | boolean> = {
      baseStandardDeductionDollars: base.value,
      additionalAgedOrBlindPerConditionDollars: addl.value,
      dependentMinimumDollars: ruleset.standardDeduction.dependentMinimumDollars.value,
      dependentEarnedIncomeAddonDollars:
        ruleset.standardDeduction.dependentEarnedIncomeAddonDollars.value,
    };
    if (status === 'MFS') {
      params.mfsSpouseItemizesZeroRule = ruleset.standardDeduction.mfsSpouseItemizesZeroRule.value;
    }

    cards.push({
      factId: `std_ded_${taxYear}_${status.toLowerCase()}`,
      taxYear,
      topic: 'standard_deduction',
      formId: 'F1040',
      filingStatus: status,
      title: `TY ${taxYear} Standard Deduction (${status})`,
      parameters: params,
      summary:
        status === 'MFS'
          ? `Base $${base.value.toLocaleString('en-US')} (+$${addl.value.toLocaleString('en-US')} per age 65+/blind condition); drops to $0 if spouse itemizes (IRC § 63(c)(6)(A)).`
          : `Base $${base.value.toLocaleString('en-US')} (+$${addl.value.toLocaleString('en-US')} per qualifying age 65+ or blind condition).`,
      authorityRef: base.authority,
    });
  }

  cards.push({
    factId: `std_ded_${taxYear}_dependent`,
    taxYear,
    topic: 'standard_deduction',
    formId: 'F1040',
    title: `TY ${taxYear} Dependent Standard Deduction Rule`,
    parameters: {
      dependentMinimumDollars: ruleset.standardDeduction.dependentMinimumDollars.value,
      dependentEarnedIncomeAddonDollars:
        ruleset.standardDeduction.dependentEarnedIncomeAddonDollars.value,
    },
    summary: `Dependent base standard deduction is max($${ruleset.standardDeduction.dependentMinimumDollars.value.toLocaleString('en-US')}, earnedIncome + $${ruleset.standardDeduction.dependentEarnedIncomeAddonDollars.value}), capped at filing-status base.`,
    authorityRef: ruleset.standardDeduction.dependentMinimumDollars.authority,
  });

  // 2. Ordinary Income Tax Brackets & QDCGTW Thresholds (5 + 5 cards)
  for (const status of FILING_STATUSES) {
    const steps = ruleset.ordinaryBrackets[status];
    const bracketParams: Record<string, number | string | boolean> = {
      bracketCount: steps.length,
    };
    steps.forEach((step, idx) => {
      const ratePct = step.rateBps / 100;
      bracketParams[`rate${idx + 1}Pct`] = ratePct;
      bracketParams[`rate${idx + 1}MinDollars`] = step.minDollars;
      if (step.maxDollars !== null) {
        bracketParams[`rate${idx + 1}MaxDollars`] = step.maxDollars;
      }
    });

    const topBracket = steps[steps.length - 1]!;
    cards.push({
      factId: `brackets_ordinary_${taxYear}_${status.toLowerCase()}`,
      taxYear,
      topic: 'brackets',
      formId: 'F1040',
      filingStatus: status,
      title: `TY ${taxYear} Ordinary Income Tax Brackets (${status})`,
      parameters: bracketParams,
      summary: `7 ordinary brackets (10%–37%); top 37% bracket starts above $${topBracket.minDollars.toLocaleString('en-US')}.`,
      authorityRef: steps[0]!.authority,
    });

    const qdcgtw = ruleset.qdcgtw[status];
    cards.push({
      factId: `brackets_qdcgtw_${taxYear}_${status.toLowerCase()}`,
      taxYear,
      topic: 'brackets',
      formId: 'F1040',
      filingStatus: status,
      title: `TY ${taxYear} QDCGTW Preferential Rate Thresholds (${status})`,
      parameters: {
        zeroRateCeilingDollars: qdcgtw.zeroRateCeilingDollars,
        fifteenRateCeilingDollars: qdcgtw.fifteenRateCeilingDollars,
        twentyRateFloorDollars: qdcgtw.fifteenRateCeilingDollars,
      },
      summary: `Qualified dividends and long-term capital gains: 0% up to $${qdcgtw.zeroRateCeilingDollars.toLocaleString('en-US')}, 15% up to $${qdcgtw.fifteenRateCeilingDollars.toLocaleString('en-US')}, 20% above.`,
      authorityRef: qdcgtw.authority,
    });
  }

  // 3. Non-Itemizer Charitable Deduction (Draft Form 1040 Line 12f in TY 2026; $0 in TY 2025)
  for (const status of FILING_STATUSES) {
    const cap = ruleset.nonItemizerCharitableCap.byFilingStatus[status];
    const enabled = ruleset.nonItemizerCharitableCap.enabled.value;
    cards.push({
      factId: `charitable_line12f_${taxYear}_${status.toLowerCase()}`,
      taxYear,
      topic: 'charitable',
      formId: 'F1040',
      filingStatus: status,
      title: `TY ${taxYear} Non-Itemizer Cash Charitable Cap (${status})`,
      parameters: {
        enabled,
        maxDeductionDollars: cap.value,
        cashToPublicCharityOnly: true,
        reducesTaxableIncomeNotAgi: true,
      },
      summary: enabled
        ? `IRC § 170(p) / Draft Line 12f allows up to $${cap.value.toLocaleString('en-US')} for attested cash gifts to qualifying § 170(b)(1)(A) public charities (reduces taxable income, not AGI).`
        : `IRC § 170(p) non-itemizer charitable deduction is not yet effective in TY ${taxYear} ($0 cap).`,
      authorityRef: cap.authority,
    });
  }

  // 4. Payroll OASDI & Medicare Parameters (Schedule 3 Line 11)
  cards.push({
    factId: `payroll_oasdi_${taxYear}`,
    taxYear,
    topic: 'payroll',
    formId: 'SCH_3',
    title: `TY ${taxYear} OASDI Wage Base & Excess Social Security Withholding`,
    parameters: {
      oasdiWageBaseDollars: ruleset.payroll.oasdiWageBaseDollars.value,
      oasdiEmployeeRateBps: ruleset.payroll.oasdiEmployeeRateBps.value,
      oasdiMaxEmployeeWithholdingCents: ruleset.payroll.oasdiMaxEmployeeWithholdingCents.value,
      medicareEmployeeRateBps: ruleset.payroll.medicareEmployeeRateBps.value,
      excessSsRequiresDistinctEmployers: true,
    },
    summary: `OASDI wage base $${ruleset.payroll.oasdiWageBaseDollars.value.toLocaleString('en-US')} (6.2% max withholding $${(ruleset.payroll.oasdiMaxEmployeeWithholdingCents.value / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}); Schedule 3 Line 11 refund requires 2+ distinct employer_ref values.`,
    authorityRef: ruleset.payroll.oasdiMaxEmployeeWithholdingCents.authority,
  });

  // 5. FBAR (FinCEN Form 114) Advisory Threshold
  cards.push({
    factId: `fbar_threshold_${taxYear}`,
    taxYear,
    topic: 'fbar',
    formId: 'FINCEN_114',
    title: `TY ${taxYear} FinCEN Form 114 (FBAR) Advisory Threshold`,
    parameters: {
      aggregateForeignAccountThresholdUsd: 10_000,
      nonBlockingAdvisoryOnly: true,
      lintCode: 'WARN_FBAR_REQUIRED',
      triggersScheduleBPartIII: true,
    },
    summary:
      'Aggregate foreign financial account balance exceeding $10,000 triggers non-blocking WARN_FBAR_REQUIRED and requires Schedule B Part III disclosure.',
    authorityRef: getFormAuthority(taxYear, 'FINCEN_114'),
  });

  // 6. Scope Gates (Tax Table, Schedule B, Kiddie Tax, EITC)
  cards.push(
    {
      factId: `scope_gate_tax_table_${taxYear}`,
      taxYear,
      topic: 'scope_gates',
      formId: 'F1040',
      title: `TY ${taxYear} IRS Tax Table vs. Tax Computation Worksheet Split`,
      parameters: {
        taxTableCeilingDollars: ruleset.scopeGates.taxTableCeilingDollars.value,
      },
      summary: `Taxable income strictly below $${ruleset.scopeGates.taxTableCeilingDollars.value.toLocaleString('en-US')} uses the IRS Tax Table midpoint method; >= $${ruleset.scopeGates.taxTableCeilingDollars.value.toLocaleString('en-US')} uses the Tax Computation Worksheet.`,
      authorityRef: ruleset.scopeGates.taxTableCeilingDollars.authority,
    },
    {
      factId: `scope_gate_schedule_b_${taxYear}`,
      taxYear,
      topic: 'scope_gates',
      formId: 'SCH_B',
      title: `TY ${taxYear} Schedule B Attachment Threshold`,
      parameters: {
        interestOrDividendsThresholdDollars:
          ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value,
      },
      summary: `Schedule B is required when aggregate taxable interest or ordinary dividends exceed $${ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value.toLocaleString('en-US')}, or when foreign accounts/trusts apply.`,
      authorityRef: ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.authority,
    },
    {
      factId: `scope_gate_kiddie_tax_${taxYear}`,
      taxYear,
      topic: 'scope_gates',
      formId: 'F8615',
      title: `TY ${taxYear} Kiddie Tax (Form 8615) Unearned Income Gate`,
      parameters: {
        unearnedIncomeThresholdDollars:
          ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.value,
      },
      summary: `Returns with unearned income > $${ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.value.toLocaleString('en-US')} for qualifying under-19 or student under-24 filers trigger ERR_KIDDIE_TAX_UNSUPPORTED.`,
      authorityRef: ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.authority,
    },
    {
      factId: `scope_gate_eitc_${taxYear}`,
      taxYear,
      topic: 'scope_gates',
      formId: 'SCH_EIC',
      title: `TY ${taxYear} EITC Closed-World Scope-Gate Ceilings`,
      parameters: {
        investmentIncomeLimitDollars:
          ruleset.scopeGates.eitc.investmentIncomeLimitDollars.value,
        maxAgiSingle0ChildrenDollars:
          ruleset.scopeGates.eitc.maxAgiSingleOrHohOrQssDollars.value[0],
        maxAgiSingle1ChildDollars:
          ruleset.scopeGates.eitc.maxAgiSingleOrHohOrQssDollars.value[1],
        maxAgiSingle2ChildrenDollars:
          ruleset.scopeGates.eitc.maxAgiSingleOrHohOrQssDollars.value[2],
        maxAgiSingle3PlusChildrenDollars:
          ruleset.scopeGates.eitc.maxAgiSingleOrHohOrQssDollars.value[3],
        maxAgiMfj0ChildrenDollars: ruleset.scopeGates.eitc.maxAgiMfjDollars.value[0],
        maxAgiMfj1ChildDollars: ruleset.scopeGates.eitc.maxAgiMfjDollars.value[1],
        maxAgiMfj2ChildrenDollars: ruleset.scopeGates.eitc.maxAgiMfjDollars.value[2],
        maxAgiMfj3PlusChildrenDollars: ruleset.scopeGates.eitc.maxAgiMfjDollars.value[3],
      },
      summary: `Schedule EIC (IRC § 32) is supported (investment income limit $${ruleset.eitcSchedule.investmentIncomeLimitDollars.value.toLocaleString('en-US')}); only prior disallowance requiring Form 8862 or combat-pay election triggers ERR_EIC_ELIGIBLE_UNSUPPORTED.`,
      authorityRef: ruleset.eitcSchedule.investmentIncomeLimitDollars.authority,
    }
  );

  // 7. Wave 2A QBI (Form 8995 / 8995-A), Child Tax Credit (Schedule 8812), & HSA (Form 8889)
  for (const status of FILING_STATUSES) {
    const qbiThresh = ruleset.qbi.thresholdByStatus[status];
    const qbiPhaseIn = ruleset.qbi.phaseInRangeByStatus[status];
    cards.push({
      factId: `qbi_${taxYear}_${status.toLowerCase()}`,
      taxYear,
      topic: 'qbi',
      formId: 'F8995',
      filingStatus: status,
      title: `TY ${taxYear} IRC § 199A QBI Deduction Thresholds (${status})`,
      parameters: {
        deductionRateBps: ruleset.qbi.deductionRateBps.value,
        thresholdDollars: qbiThresh.value,
        phaseInRangeDollars: qbiPhaseIn.value,
        activeMinimumDeductionDollars: ruleset.qbi.activeMinimumDeductionDollars.value,
        activeMinimumQbiThresholdDollars: ruleset.qbi.activeMinimumQbiThresholdDollars.value,
      },
      summary: `20% QBI deduction below $${qbiThresh.value.toLocaleString('en-US')} (${status}, $${qbiPhaseIn.value.toLocaleString('en-US')} phase-in range for Form 8995-A); $${ruleset.qbi.activeMinimumDeductionDollars.value} active QBI minimum when QBI >= $${ruleset.qbi.activeMinimumQbiThresholdDollars.value.toLocaleString('en-US')}.`,
      authorityRef: qbiThresh.authority,
    });

    const ctcThresh = ruleset.childTaxCredit.phaseoutThresholdByStatus[status];
    cards.push({
      factId: `ctc_${taxYear}_${status.toLowerCase()}`,
      taxYear,
      topic: 'ctc',
      formId: 'SCH_8812',
      filingStatus: status,
      title: `TY ${taxYear} Child Tax Credit, ACTC & ODC (${status})`,
      parameters: {
        ctcPerChildDollars: ruleset.childTaxCredit.ctcPerChildDollars.value,
        actcMaxPerChildDollars: ruleset.childTaxCredit.actcMaxPerChildDollars.value,
        actcEarnedIncomeThresholdDollars:
          ruleset.childTaxCredit.actcEarnedIncomeThresholdDollars.value,
        actcEarnedIncomeRateBps: ruleset.childTaxCredit.actcEarnedIncomeRateBps.value,
        odcPerDependentDollars: ruleset.childTaxCredit.odcPerDependentDollars.value,
        phaseoutThresholdDollars: ctcThresh.value,
        phaseoutPerThousandDollars: ruleset.childTaxCredit.phaseoutPerThousandDollars.value,
      },
      summary: `$${ruleset.childTaxCredit.ctcPerChildDollars.value.toLocaleString('en-US')}/child ($${ruleset.childTaxCredit.actcMaxPerChildDollars.value.toLocaleString('en-US')} refundable ACTC max) and $${ruleset.childTaxCredit.odcPerDependentDollars.value} ODC; $50/$1,000 phaseout above $${ctcThresh.value.toLocaleString('en-US')} MAGI.`,
      authorityRef: ctcThresh.authority,
    });
  }

  cards.push({
    factId: `hsa_${taxYear}_limits`,
    taxYear,
    topic: 'hsa',
    formId: 'F8889',
    title: `TY ${taxYear} HSA Annual Limits & OBBBA Expansions`,
    parameters: {
      selfLimitDollars: ruleset.hsa.selfLimitDollars.value,
      familyLimitDollars: ruleset.hsa.familyLimitDollars.value,
      catchUpAge55Dollars: ruleset.hsa.catchUpAge55Dollars.value,
      dpcSelfMonthlyCapDollars: ruleset.hsa.dpcSelfMonthlyCapDollars.value,
      dpcFamilyMonthlyCapDollars: ruleset.hsa.dpcFamilyMonthlyCapDollars.value,
      acaBronzeCatastrophicEligible: ruleset.hsa.acaBronzeCatastrophicEligible.value,
    },
    summary: `HSA annual caps: $${ruleset.hsa.selfLimitDollars.value.toLocaleString('en-US')} self-only / $${ruleset.hsa.familyLimitDollars.value.toLocaleString('en-US')} family (+$${ruleset.hsa.catchUpAge55Dollars.value.toLocaleString('en-US')} catch-up age 55+); DPC & bronze/catastrophic ACA HDHP eligibility.`,
    authorityRef: ruleset.hsa.selfLimitDollars.authority,
  });

  cards.push({
    factId: `espp_sec423_${taxYear}`,
    taxYear,
    topic: 'espp',
    formId: 'F3922',
    title: `TY ${taxYear} IRC § 423 ESPP Holding Periods & Form 3922 Rules`,
    parameters: {
      qualifyingGrantHoldingYears: ruleset.espp.qualifyingGrantHoldingYears.value,
      qualifyingTransferHoldingYears: ruleset.espp.qualifyingTransferHoldingYears.value,
      maxStatutoryDiscountBps: ruleset.espp.maxStatutoryDiscountBps.value,
      unreportedOrdinaryIncomeLine: 'Schedule 1 Line 8k',
      form8949AdjustmentCode: 'B',
    },
    summary: `Qualifying ESPP disposition requires > ${ruleset.espp.qualifyingGrantHoldingYears.value} years from grant and > ${ruleset.espp.qualifyingTransferHoldingYears.value} year from transfer/exercise (max ${ruleset.espp.maxStatutoryDiscountBps.value / 100}% discount). Unreported ordinary income not in W-2 Box 1 goes on Schedule 1 Line 8k; Form 1099-B basis adjustments use Form 8949 code B.`,
    authorityRef: ruleset.espp.qualifyingGrantHoldingYears.authority,
  });

  // 8. Wave 2B, Wave 3 Tier 2 & Wave 4 Tier 3 Rule Facts
  const seenFactIds = new Set(cards.map((c) => c.factId));
  for (const card of [
    ...getObbbaItemizedRuleFacts({}, taxYear),
    ...getTier2RentalsPalRuleFacts({}, taxYear),
    ...getTier2SurtaxesAmtRuleFacts({}, taxYear),
    ...getTier3Feie2555RuleFacts({}, taxYear),
    ...getTier3Ftc1116RuleFacts({}, taxYear),
    ...getTier3Form8938And8606RuleFacts({}, taxYear),
  ]) {
    if (seenFactIds.has(card.factId)) {
      continue;
    }
    seenFactIds.add(card.factId);
    cards.push(card as RuleFactCard);
  }

  return cards;
}

/**
 * Returns compact, token-efficient threshold and rule cards derived directly
 * from `getRuleset(taxYear)` with embedded Tier-1 `AuthorityRef` provenance.
 */
export function getRuleFacts(
  query: RuleFactQuery = {},
  taxYear: TaxYear = TAX_YEAR
): RuleFactCard[] {
  const allCards = buildAllRuleFacts(taxYear);

  return allCards.filter((card) => {
    if (query.topic !== undefined && card.topic !== query.topic) {
      return false;
    }
    if (query.formId !== undefined && card.formId !== query.formId) {
      return false;
    }
    if (
      query.filingStatus !== undefined &&
      card.filingStatus !== undefined &&
      card.filingStatus !== query.filingStatus
    ) {
      return false;
    }
    return true;
  });
}
