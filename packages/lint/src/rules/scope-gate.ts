import {
  addCents,
  addDollars,
  cents,
  getRuleset,
  maxDollars,
  minCents,
  minDollars,
  roundCentsToDollars,
  roundRationalHalfUp,
  subCents,
  subDollars,
  TAX_YEAR,
  wholeDollarsFromBigInt,
  ZERO_CENTS,
  ZERO_DOLLARS,
  type AuthorityRef,
  type ComputedFederalReturn,
  type FormId,
  type HardStopLintCode,
  type LintFinding,
  type ScopeTriggers,
  type TaxIRReturnInput,
  type TaxYearRuleset,
  type WholeDollars,
} from '@taxir/core';
import { computeBasicNetInvestmentIncomeDollars } from '@taxir/calc';
import { form1040Authority, obbbaSch1AAuthority } from '../authorities.js';

/** PFIC Form 8621 aggregate value threshold for MFJ ($50,000 in cents). */
export const PFIC_THRESHOLD_MFJ_CENTS = cents(5_000_000);

/** PFIC Form 8621 aggregate value threshold for Single/HOH/QSS/MFS ($25,000 in cents). */
export const PFIC_THRESHOLD_OTHER_CENTS = cents(2_500_000);

/** Metadata entry describing a canonical closed-world hard-stop lint rule. */
export interface ScopeGateCatalogEntry {
  readonly code: HardStopLintCode;
  readonly severity: 'HARD_BLOCK';
  readonly title: string;
  readonly summary: string;
  readonly blockedFormIds: readonly FormId[];
  readonly authorityRef: AuthorityRef;
}

/** Derived Tier 0 whole-dollar income figures used by Kiddie Tax & EITC scope gates. */
export interface Tier0IncomeDollarsSummary {
  readonly earnedIncomeDollars: WholeDollars;
  readonly taxExemptInterestDollars: WholeDollars;
  readonly taxableInterestDollars: WholeDollars;
  readonly ordinaryDividendsDollars: WholeDollars;
  readonly capGainDistributionsDollars: WholeDollars;
  readonly agiDollars: WholeDollars;
  readonly netUnearnedIncomeDollars: WholeDollars;
  readonly eitcInvestmentIncomeDollars: WholeDollars;
}

const DEFAULT_RULESET = getRuleset(TAX_YEAR);

/** Static catalog mapping every `HardStopLintCode` to its blocked forms and Tier-1 `AuthorityRef`. */
export const SCOPE_GATE_CATALOG: Readonly<Record<HardStopLintCode, ScopeGateCatalogEntry>> = {
  ERR_1040NR_OR_DUAL_STATUS: {
    code: 'ERR_1040NR_OR_DUAL_STATUS',
    severity: 'HARD_BLOCK',
    title: 'Nonresident Alien (Form 1040-NR) or Dual-Status Alien Return',
    summary:
      'Nonresident alien (Form 1040-NR), dual-status alien, and Forms 8840/8843/8854 returns are outside Tier 0–3 Form 1040 scope.',
    blockedFormIds: ['F1040NR'],
    authorityRef: form1040Authority(
      TAX_YEAR,
      'IRC § 871, § 7701(b); Form 1040-NR & Dual-Status Alien Instructions',
      'Form 1040-NR'
    ),
  },
  ERR_PFIC_8621_REQUIRED: {
    code: 'ERR_PFIC_8621_REQUIRED',
    severity: 'HARD_BLOCK',
    title: 'Passive Foreign Investment Company (Form 8621)',
    summary:
      'Foreign pooled fund / PFIC holdings exceeding $25,000 ($50,000 MFJ), or any PFIC sale, distribution, or QEF/MTM election, require Form 8621.',
    blockedFormIds: ['F8621'],
    authorityRef: form1040Authority(
      TAX_YEAR,
      'IRC § 1291–1298; Treas. Reg. § 1.1298-1(c)(2); Form 8621 Instructions',
      'Form 8621'
    ),
  },
  ERR_INTL_ENTITY_OR_GIFT: {
    code: 'ERR_INTL_ENTITY_OR_GIFT',
    severity: 'HARD_BLOCK',
    title: 'Foreign Corporation, Partnership, Trust, or Large Foreign Gift (5471 / 8865 / 3520)',
    summary:
      'Controlled foreign corporation (Form 5471), foreign partnership (Form 8865), or foreign trust / reportable foreign gift (Form 3520) filings are out of scope.',
    blockedFormIds: ['F5471', 'F8865', 'F3520'],
    authorityRef: form1040Authority(
      TAX_YEAR,
      'IRC § 6038, § 6038B, § 6039F, § 6048; Forms 5471 / 8865 / 3520 Instructions',
      'Forms 5471 / 8865 / 3520'
    ),
  },
  ERR_KIDDIE_TAX_UNSUPPORTED: {
    code: 'ERR_KIDDIE_TAX_UNSUPPORTED',
    severity: 'HARD_BLOCK',
    title: 'Kiddie Tax (Form 8615 / Form 8814)',
    summary:
      'Unearned income of certain children/students exceeding the statutory threshold requires Form 8615 (or parent election Form 8814), which is out of scope.',
    blockedFormIds: ['F8615', 'F8814'],
    authorityRef: DEFAULT_RULESET.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.authority,
  },
  ERR_EIC_ELIGIBLE_UNSUPPORTED: {
    code: 'ERR_EIC_ELIGIBLE_UNSUPPORTED',
    severity: 'HARD_BLOCK',
    title: 'Earned Income Credit Out-of-Scope Edge Cases (Form 8862 / Combat Pay Election)',
    summary:
      'Schedule EIC (IRC § 32) is supported; prior EITC disallowance requiring Form 8862 and nontaxable combat-pay elections remain blocked.',
    blockedFormIds: ['SCH_EIC'],
    authorityRef: DEFAULT_RULESET.eitcSchedule.investmentIncomeLimitDollars.authority,
  },
  ERR_ACA_8962_UNSUPPORTED: {
    code: 'ERR_ACA_8962_UNSUPPORTED',
    severity: 'HARD_BLOCK',
    title: 'ACA Form 8962 Out-of-Scope Edge Cases (Part IV Shared Policy / Part V Marriage Alt Calc)',
    summary:
      'Form 8962 Parts I–III (annual & monthly PTC reconciliation, Table 5 caps, and TY 2026 400% cliff) are supported; Part IV shared-policy allocations and Part V year-of-marriage alternative calculations remain blocked.',
    blockedFormIds: ['F8962'],
    authorityRef: form1040Authority(
      TAX_YEAR,
      'IRC § 36B; Form 8962 Parts IV–V Instructions; IRS MeF Rule F8962-070',
      'Form 8962 Parts IV / V'
    ),
  },
  ERR_OBBBA_SCH1A_UNSUPPORTED: {
    code: 'ERR_OBBBA_SCH1A_UNSUPPORTED',
    severity: 'HARD_BLOCK',
    title: 'OBBBA Schedule 1-A Out-of-Scope Edge Cases (Form 4137 / Possession Exclusions)',
    summary:
      'Schedule 1-A Parts I–VI (Qualified Tips § 224, Qualified Overtime § 225, Vehicle Loan Interest § 163(h)(4), and Senior Deduction § 151(d)(5)) are supported; Form 4137 unreported tips and Puerto Rico / Form 4563 possession exclusions remain blocked.',
    blockedFormIds: ['SCH_1A'],
    authorityRef: obbbaSch1AAuthority(
      TAX_YEAR,
      'P.L. 119-21 (OBBBA); IRC § 224, § 225, § 163(h)(4); Schedule 1-A (2026 Final)',
      'Schedule 1-A Part I Lines 2a/2d & Part II Line 4 Col (iv)'
    ),
  },
  ERR_UNSUPPORTED_COMPLEX_FORM: {
    code: 'ERR_UNSUPPORTED_COMPLEX_FORM',
    severity: 'HARD_BLOCK',
    title: 'Unsupported Complex Form or Schedule (Tier 3–4)',
    summary:
      'Return involves one or more Tier 3–4 schedules, deductions, credits, or cross-border forms outside the supported calculation engine.',
    blockedFormIds: [
      'F1116',
      'F2555',
      'F8938',
      'F8606',
      'F3921',
      'F8801',
      'F4952',
      'F8833',
      'SCH_F',
      'SCH_H',
      'SCH_K1',
      'F8283',
      'F3800',
    ],
    authorityRef: form1040Authority(
      TAX_YEAR,
      'Form 1040 Instructions & TaxIR Closed-World Capability Manifest',
      'Form 1040 Schedules 1–3 & Ancillary Forms'
    ),
  },
};

/**
 * Derives Tier 0 whole-dollar income totals from `computed` when present, or directly
 * from `input` using exact integer-cents aggregation followed by IRS `HALF_UP` rounding.
 */
export function deriveTier0IncomeDollars(
  input: TaxIRReturnInput,
  computed?: ComputedFederalReturn
): Tier0IncomeDollarsSummary {
  if (computed !== undefined) {
    const f1040 = computed.forms.f1040;
    const schCNetDollars = computed.forms.scheduleC?.totalNetProfitOrLossDollars ?? ZERO_DOLLARS;
    const halfSeDollars = computed.forms.scheduleSE?.halfSeDeductionDollars ?? ZERO_DOLLARS;
    const earnedIncomeDollars = maxDollars(
      ZERO_DOLLARS,
      addDollars(f1040.line1zTotalWages, subDollars(schCNetDollars, halfSeDollars))
    );
    const capGainNetDollars = maxDollars(ZERO_DOLLARS, f1040.line7aCapitalGainDistributions);
    const taxableSsDollars = f1040.line6bTaxableSocialSecurity ?? ZERO_DOLLARS;
    const netUnearnedIncomeDollars = addDollars(
      f1040.line2bTaxableInterest,
      f1040.line3bOrdinaryDividends,
      capGainNetDollars,
      taxableSsDollars
    );
    const eitcInvestmentIncomeDollars = addDollars(
      f1040.line2aTaxExemptInterest,
      f1040.line2bTaxableInterest,
      f1040.line3bOrdinaryDividends,
      capGainNetDollars
    );
    return {
      earnedIncomeDollars,
      taxExemptInterestDollars: f1040.line2aTaxExemptInterest,
      taxableInterestDollars: f1040.line2bTaxableInterest,
      ordinaryDividendsDollars: f1040.line3bOrdinaryDividends,
      capGainDistributionsDollars: capGainNetDollars,
      agiDollars: f1040.line11AdjustedGrossIncome,
      netUnearnedIncomeDollars,
      eitcInvestmentIncomeDollars,
    };
  }

  let earnedCents = ZERO_CENTS;
  for (const w2 of input.income.w2) {
    earnedCents = addCents(earnedCents, w2.box1WagesCents, w2.box8AllocatedTipsCents);
  }
  const otherInc = input.income.otherIncome;
  if (otherInc !== undefined) {
    earnedCents = addCents(
      earnedCents,
      otherInc.householdEmployeeWagesLine1bCents,
      otherInc.unreportedTipIncomeLine1cCents,
      otherInc.otherEarnedIncomeLine1hCents
    );
  }

  let wave3Sch1PartICents = ZERO_CENTS;
  for (const slip of input.income.form1099G) {
    const netUnemp = subCents(
      slip.box1UnemploymentCompensationCents,
      minCents(slip.repaidUnemploymentCents, slip.box1UnemploymentCompensationCents)
    );
    const taxableRefund = slip.priorYearItemizedDeductionsInd
      ? slip.taxableStateRefundOverrideCents !== undefined
        ? minCents(slip.taxableStateRefundOverrideCents, slip.box2StateOrLocalTaxRefundCents)
        : slip.box2StateOrLocalTaxRefundCents
      : ZERO_CENTS;
    wave3Sch1PartICents = addCents(wave3Sch1PartICents, netUnemp, taxableRefund);
  }
  for (const slip of input.income.gamblingW2G) {
    wave3Sch1PartICents = addCents(wave3Sch1PartICents, slip.box1GrossWinningsCents);
  }
  if (otherInc !== undefined) {
    wave3Sch1PartICents = addCents(
      wave3Sch1PartICents,
      otherInc.nonW2GGamblingWinningsCents,
      otherInc.otherIncomeLine8zCents
    );
  }
  const wave3Sch1PartIDollars = roundCentsToDollars(wave3Sch1PartICents);

  const ruleset = getRuleset(input.taxYear);
  const ed = input.adjustments?.educatorExpenses;
  let educatorDollars = ZERO_DOLLARS;
  if (ed !== undefined) {
    const maxEd = ruleset.schedule1Common.educatorExpenseMaxPerPersonDollars.value;
    const tpEd = ed.taxpayerIsEligibleEducatorInd
      ? minDollars(roundCentsToDollars(ed.taxpayerEducatorExpensesCents), maxEd)
      : ZERO_DOLLARS;
    const spEd =
      input.header.filingStatus === 'MFJ' && ed.spouseIsEligibleEducatorInd
        ? minDollars(roundCentsToDollars(ed.spouseEducatorExpensesCents), maxEd)
        : ZERO_DOLLARS;
    educatorDollars = addDollars(tpEd, spEd);
  }
  const homeOfficeRateCents = BigInt(
    ruleset.selfEmployment.simplifiedHomeOfficeRatePerSqFtDollars.value * 100
  );
  const homeOfficeMaxSqFt = ruleset.selfEmployment.simplifiedHomeOfficeMaxSqFt.value;
  let scheduleCNetBig = 0n;
  for (const biz of input.income.scheduleC) {
    const grossCents =
      BigInt(biz.grossReceiptsCents) -
      BigInt(biz.returnsAndAllowancesCents) -
      BigInt(biz.costOfGoodsSoldCents) +
      BigInt(biz.otherIncomeCents);
    const expensesCents =
      BigInt(biz.advertisingExpensesCents) +
      BigInt(biz.carAndTruckExpensesCents) +
      BigInt(biz.contractLaborExpensesCents) +
      BigInt(biz.insuranceExpensesCents) +
      BigInt(biz.interestExpensesCents) +
      BigInt(biz.legalAndProfessionalExpensesCents) +
      BigInt(biz.officeExpensesCents) +
      BigInt(biz.rentOrLeaseExpensesCents) +
      BigInt(biz.repairsAndMaintenanceCents) +
      BigInt(biz.suppliesExpensesCents) +
      BigInt(biz.taxesAndLicensesExpensesCents) +
      BigInt(biz.travelAndMealsDeductibleCents) +
      BigInt(biz.utilitiesExpensesCents) +
      BigInt(biz.wagesPaidExpenseCents) +
      BigInt(biz.otherExpensesCents);
    const sqFt = Math.min(biz.simplifiedHomeOfficeSqFt, homeOfficeMaxSqFt);
    const homeOfficeCents = BigInt(sqFt) * homeOfficeRateCents;
    scheduleCNetBig += grossCents - expensesCents - homeOfficeCents;
  }
  const scheduleCDollars = wholeDollarsFromBigInt(roundRationalHalfUp(scheduleCNetBig, 100n));

  let taxableRetirementCents = ZERO_CENTS;
  for (const slip of input.income.retirement1099R) {
    if (!slip.isRolloverInd) {
      taxableRetirementCents = addCents(taxableRetirementCents, slip.box2aTaxableAmountCents);
    }
  }
  const taxableRetirementDollars = roundCentsToDollars(taxableRetirementCents);

  let taxExemptInterestCents = ZERO_CENTS;
  let taxableInterestCents = ZERO_CENTS;
  for (const slip of input.income.interest1099) {
    taxableInterestCents = addCents(
      taxableInterestCents,
      slip.box1InterestIncomeCents,
      slip.box3UsSavingsBondsTreasuryCents
    );
    taxExemptInterestCents = addCents(taxExemptInterestCents, slip.box8TaxExemptInterestCents);
  }

  let ordinaryDividendsCents = ZERO_CENTS;
  let capGainDistributionsCents = ZERO_CENTS;
  for (const slip of input.income.dividends1099) {
    ordinaryDividendsCents = addCents(ordinaryDividendsCents, slip.box1aOrdinaryDividendsCents);
    capGainDistributionsCents = addCents(
      capGainDistributionsCents,
      slip.box2aTotalCapitalGainDistributionsCents
    );
    taxExemptInterestCents = addCents(taxExemptInterestCents, slip.box12ExemptInterestDividendsCents);
  }

  const w2EarnedIncomeDollars = roundCentsToDollars(earnedCents);
  const earnedIncomeDollars = maxDollars(
    ZERO_DOLLARS,
    addDollars(w2EarnedIncomeDollars, scheduleCDollars)
  );
  const taxExemptInterestDollars = roundCentsToDollars(taxExemptInterestCents);
  const taxableInterestDollars = roundCentsToDollars(taxableInterestCents);
  const ordinaryDividendsDollars = roundCentsToDollars(ordinaryDividendsCents);
  const capGainDistributionsDollars = roundCentsToDollars(capGainDistributionsCents);
  const baseInvestmentIncomeDollars = addDollars(
    taxableInterestDollars,
    ordinaryDividendsDollars,
    capGainDistributionsDollars
  );
  const eitcInvestmentIncomeDollars = addDollars(
    taxExemptInterestDollars,
    baseInvestmentIncomeDollars
  );

  // Estimate IRC § 86 taxable Social Security benefits when `computed` is absent
  let taxableSsDollars = ZERO_DOLLARS;
  if (input.income.ssa1099.length > 0) {
    let ssNetBig = 0n;
    for (const slip of input.income.ssa1099) {
      ssNetBig += BigInt(slip.box5NetBenefitsCents);
    }
    const ssNetDollars =
      ssNetBig > 0n ? wholeDollarsFromBigInt(roundRationalHalfUp(ssNetBig, 100n)) : ZERO_DOLLARS;
    if (ssNetDollars > 0) {
      const ssRules = ruleset.socialSecurity;
      const tier1Rate = BigInt(ssRules.tier1RateBps.value);
      const tier2Rate = BigInt(ssRules.tier2RateBps.value);
      const halfSs = wholeDollarsFromBigInt(roundRationalHalfUp(BigInt(ssNetDollars) * tier1Rate, 10_000n));
      const provBig =
        BigInt(halfSs) +
        BigInt(w2EarnedIncomeDollars) +
        BigInt(scheduleCDollars) +
        BigInt(wave3Sch1PartIDollars) +
        BigInt(taxableRetirementDollars) +
        BigInt(baseInvestmentIncomeDollars) +
        BigInt(taxExemptInterestDollars) -
        BigInt(educatorDollars);
      const provDollars = provBig > 0n ? wholeDollarsFromBigInt(provBig) : ZERO_DOLLARS;
      if (provDollars > 0) {
        const cap85 = wholeDollarsFromBigInt(roundRationalHalfUp(BigInt(ssNetDollars) * tier2Rate, 10_000n));
        const mfsApart = Boolean(
          input.header.mfsLivedApartAllYearInd ?? input.passiveActivity?.mfsLivedApartAllYearInd
        );
        if (input.header.filingStatus === 'MFS' && !mfsApart) {
          const line15 = wholeDollarsFromBigInt(roundRationalHalfUp(BigInt(provDollars) * tier2Rate, 10_000n));
          taxableSsDollars = line15 < cap85 ? line15 : cap85;
        } else {
          const base =
            input.header.filingStatus === 'MFJ'
              ? ssRules.baseAmountMfjDollars.value
              : ssRules.baseAmountSingleOrHohOrQssOrMfsApartDollars.value;
          const gap =
            input.header.filingStatus === 'MFJ'
              ? ssRules.tier2GapMfjDollars.value
              : ssRules.tier2GapSingleOrHohOrQssOrMfsApartDollars.value;
          const l9 = maxDollars(ZERO_DOLLARS, subDollars(provDollars, base));
          if (l9 > 0) {
            const l11 = maxDollars(ZERO_DOLLARS, subDollars(l9, gap));
            const l12 = l9 < gap ? l9 : gap;
            const l13 = wholeDollarsFromBigInt(roundRationalHalfUp(BigInt(l12) * tier1Rate, 10_000n));
            const l14 = halfSs < l13 ? halfSs : l13;
            const l15 = wholeDollarsFromBigInt(roundRationalHalfUp(BigInt(l11) * tier2Rate, 10_000n));
            const l16 = addDollars(l14, l15);
            taxableSsDollars = l16 < cap85 ? l16 : cap85;
          }
        }
      }
    }
  }

  const netUnearnedIncomeDollars = addDollars(baseInvestmentIncomeDollars, taxableSsDollars);
  const agiDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(
      addDollars(
        w2EarnedIncomeDollars,
        scheduleCDollars,
        wave3Sch1PartIDollars,
        taxableRetirementDollars,
        netUnearnedIncomeDollars
      ),
      educatorDollars
    )
  );

  return {
    earnedIncomeDollars,
    taxExemptInterestDollars,
    taxableInterestDollars,
    ordinaryDividendsDollars,
    capGainDistributionsDollars,
    agiDollars,
    netUnearnedIncomeDollars,
    eitcInvestmentIncomeDollars,
  };
}

function dedupeFormIds(forms: readonly FormId[]): FormId[] {
  return [...new Set(forms)];
}

/** Evaluates `ERR_1040NR_OR_DUAL_STATUS` for NRA, dual-status, or Forms 8840/8843/8854. */
export function checkResidencyAndDualStatus(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): LintFinding | null {
  const pointers: string[] = [];
  const { residencyStatus } = input.header;
  if (residencyStatus === 'NRA' || residencyStatus === 'DUAL_STATUS') {
    pointers.push('/header/residencyStatus');
  }
  if (input.scopeTriggers?.isDualStatusYear === true) {
    pointers.push('/scopeTriggers/isDualStatusYear');
  }
  if (input.scopeTriggers?.hasForm8840Or8843Or8854 === true) {
    pointers.push('/scopeTriggers/hasForm8840Or8843Or8854');
  }
  if (pointers.length === 0) {
    return null;
  }

  return {
    code: 'ERR_1040NR_OR_DUAL_STATUS',
    severity: 'HARD_BLOCK',
    message:
      'Nonresident alien (Form 1040-NR), dual-status alien, or Forms 8840/8843/8854 returns are outside Form 1040 Tier 0 scope.',
    pointers,
    blockedFormIds: ['F1040NR'],
    authorityRef: form1040Authority(
      input.taxYear,
      'IRC § 871, § 7701(b); Form 1040-NR & Dual-Status Alien Instructions',
      'Form 1040-NR'
    ),
  };
}

/** Evaluates `ERR_PFIC_8621_REQUIRED` for Form 8621 PFIC thresholds, sales, or elections. */
export function checkPficGate(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): LintFinding | null {
  const triggers = input.scopeTriggers;
  if (triggers?.ownsForeignPooledFundPfic !== true) {
    return null;
  }

  const thresholdCents =
    input.header.filingStatus === 'MFJ' ? PFIC_THRESHOLD_MFJ_CENTS : PFIC_THRESHOLD_OTHER_CENTS;
  const exceedsThreshold = triggers.aggregatePficValueCents > thresholdCents;
  const hasSaleOrDist = triggers.hasPficSaleOrDistribution;
  const hasElection = triggers.hasActivePficQefOrMtmElection;

  if (!exceedsThreshold && !hasSaleOrDist && !hasElection) {
    return null;
  }

  const pointers: string[] = ['/scopeTriggers/ownsForeignPooledFundPfic'];
  if (exceedsThreshold) {
    pointers.push('/scopeTriggers/aggregatePficValueCents');
  }
  if (hasSaleOrDist) {
    pointers.push('/scopeTriggers/hasPficSaleOrDistribution');
  }
  if (hasElection) {
    pointers.push('/scopeTriggers/hasActivePficQefOrMtmElection');
  }

  return {
    code: 'ERR_PFIC_8621_REQUIRED',
    severity: 'HARD_BLOCK',
    message:
      'Foreign pooled fund holdings trigger Form 8621 PFIC reporting (aggregate value exceeds statutory threshold, or PFIC sale/distribution/election present).',
    pointers,
    blockedFormIds: ['F8621'],
    authorityRef: form1040Authority(
      input.taxYear,
      'IRC § 1291–1298; Treas. Reg. § 1.1298-1(c)(2); Form 8621 Instructions',
      'Form 8621'
    ),
  };
}

/** Evaluates `ERR_INTL_ENTITY_OR_GIFT` for Forms 5471, 8865, and 3520. */
export function checkIntlEntityOrGiftGate(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): LintFinding | null {
  const pointers: string[] = [];
  const blockedForms: FormId[] = [];

  if (input.scopeTriggers?.ownsForeignCorp10PctPlus === true) {
    pointers.push('/scopeTriggers/ownsForeignCorp10PctPlus');
    blockedForms.push('F5471');
  }
  if (input.scopeTriggers?.ownsForeignPartnership10PctOr100k === true) {
    pointers.push('/scopeTriggers/ownsForeignPartnership10PctOr100k');
    blockedForms.push('F8865');
  }
  (input.income.scheduleK1 ?? []).forEach((k1, idx) => {
    if (k1.hasForm8865ForeignPartnershipInd === true) {
      pointers.push(`/income/scheduleK1/${idx}/hasForm8865ForeignPartnershipInd`);
      blockedForms.push('F8865');
    }
  });
  if (input.scheduleB?.hasForeignTrust === true) {
    pointers.push('/scheduleB/hasForeignTrust');
    blockedForms.push('F3520');
  }
  if (input.scopeTriggers?.foreignGiftExceedsThreshold === true) {
    pointers.push('/scopeTriggers/foreignGiftExceedsThreshold');
    blockedForms.push('F3520');
  }

  if (pointers.length === 0) {
    return null;
  }

  return {
    code: 'ERR_INTL_ENTITY_OR_GIFT',
    severity: 'HARD_BLOCK',
    message:
      'International entity ownership, foreign trust involvement, or reportable foreign gifts require Forms 5471, 8865, or 3520, which are out of scope.',
    pointers,
    blockedFormIds: dedupeFormIds(blockedForms),
    authorityRef: form1040Authority(
      input.taxYear,
      'IRC § 6038, § 6038B, § 6039F, § 6048; Forms 5471 / 8865 / 3520 Instructions',
      'Forms 5471 / 8865 / 3520'
    ),
  };
}

/** Evaluates `ERR_KIDDIE_TAX_UNSUPPORTED` for Form 8615 unearned income and Form 8814 election. */
export function checkKiddieTaxGate(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  incomeSummary: Tier0IncomeDollarsSummary
): LintFinding | null {
  const { header, scopeTriggers } = input;
  const electsForm8814 = scopeTriggers?.electsForm8814 === true;

  const isUnder19 = header.taxpayerAgeBand === 'under_19';
  const isStudent19To23 =
    header.isFullTimeStudent &&
    header.taxpayerAgeBand === '19_to_23' &&
    header.earnedIncomeExceedsHalfSupport !== true;
  const ageAndSupportQualify = isUnder19 || isStudent19To23;
  const parentAndStatusQualify =
    header.hasLivingParent !== false && header.filingStatus !== 'MFJ';
  const thresholdDollars = ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.value;
  const exceedsUnearnedThreshold = incomeSummary.netUnearnedIncomeDollars > thresholdDollars;
  const triggersForm8615 = ageAndSupportQualify && parentAndStatusQualify && exceedsUnearnedThreshold;

  if (!electsForm8814 && !triggersForm8615) {
    return null;
  }

  const pointers: string[] = [];
  const blockedForms: FormId[] = [];

  if (triggersForm8615) {
    blockedForms.push('F8615');
    pointers.push('/header/taxpayerAgeBand');
    if (isStudent19To23) {
      pointers.push('/header/isFullTimeStudent');
    }
    if (input.income.interest1099.length > 0) {
      pointers.push('/income/interest1099');
    }
    if (input.income.dividends1099.length > 0) {
      pointers.push('/income/dividends1099');
    }
  }

  if (electsForm8814) {
    blockedForms.push('F8814');
    pointers.push('/scopeTriggers/electsForm8814');
  }

  return {
    code: 'ERR_KIDDIE_TAX_UNSUPPORTED',
    severity: 'HARD_BLOCK',
    message: `Kiddie Tax applies (Form 8615 unearned income > $${thresholdDollars.toLocaleString('en-US')} or Form 8814 election), which is unsupported in Tier 0.`,
    pointers,
    blockedFormIds: dedupeFormIds(blockedForms),
    authorityRef: ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.authority,
  };
}

/** Evaluates `ERR_EIC_ELIGIBLE_UNSUPPORTED` for out-of-scope EITC edge cases (Form 8862 / combat pay). */
export function checkEitcGate(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  _incomeSummary: Tier0IncomeDollarsSummary
): LintFinding | null {
  const pointers: string[] = [];
  const triggers = input.scopeTriggers;
  if (triggers?.hasPriorEitcDisallowanceForm8862 === true) {
    pointers.push('/scopeTriggers/hasPriorEitcDisallowanceForm8862');
  }
  if (triggers?.electsCombatPayForEitc === true) {
    pointers.push('/scopeTriggers/electsCombatPayForEitc');
  }
  if (pointers.length === 0) {
    return null;
  }

  return {
    code: 'ERR_EIC_ELIGIBLE_UNSUPPORTED',
    severity: 'HARD_BLOCK',
    message:
      'Prior EITC disallowance requiring Form 8862 and nontaxable combat-pay elections remain out of scope.',
    pointers,
    blockedFormIds: ['SCH_EIC'],
    authorityRef: ruleset.eitcSchedule.investmentIncomeLimitDollars.authority,
  };
}

/** Evaluates `ERR_ACA_8962_UNSUPPORTED` for out-of-scope Form 8962 Part IV / Part V edge cases. */
export function checkAca8962Gate(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): LintFinding | null {
  const triggers = input.scopeTriggers;
  const aca = input.credits?.aca8962;
  const pointers: string[] = [];

  if (triggers?.hasForm8962SharedPolicyAllocation === true) {
    pointers.push('/scopeTriggers/hasForm8962SharedPolicyAllocation');
  }
  if (triggers?.electsForm8962MarriageAltCalc === true) {
    pointers.push('/scopeTriggers/electsForm8962MarriageAltCalc');
  }
  if (aca?.hasSharedPolicyAllocationPartIVInd === true) {
    pointers.push('/credits/aca8962/hasSharedPolicyAllocationPartIVInd');
  }
  if (aca?.electsYearOfMarriageAltCalcPartVInd === true) {
    pointers.push('/credits/aca8962/electsYearOfMarriageAltCalcPartVInd');
  }

  if (pointers.length === 0) {
    return null;
  }

  return {
    code: 'ERR_ACA_8962_UNSUPPORTED',
    severity: 'HARD_BLOCK',
    message:
      'Form 8962 Part IV shared-policy allocations and Part V year-of-marriage alternative calculations remain out of scope.',
    pointers,
    blockedFormIds: ['F8962'],
    authorityRef: form1040Authority(
      input.taxYear,
      'IRC § 36B; Form 8962 Parts IV–V Instructions; IRS MeF Rule F8962-070',
      'Form 8962 Parts IV / V'
    ),
  };
}

/** Evaluates `ERR_OBBBA_SCH1A_UNSUPPORTED` for narrowed out-of-scope Schedule 1-A edge cases (Form 4137 / possession exclusions). */
export function checkObbbaSch1AGate(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): LintFinding | null {
  const pointers: string[] = [];
  const triggers = input.scopeTriggers;
  if (triggers?.hasForm4137UnreportedTips === true) {
    pointers.push('/scopeTriggers/hasForm4137UnreportedTips');
  }
  if (triggers?.hasSchedule1APossessionExclusion === true) {
    pointers.push('/scopeTriggers/hasSchedule1APossessionExclusion');
  }

  if (pointers.length === 0) {
    return null;
  }

  return {
    code: 'ERR_OBBBA_SCH1A_UNSUPPORTED',
    severity: 'HARD_BLOCK',
    message:
      'Form 4137 unreported tips and Puerto Rico / Form 4563 possession exclusions on Schedule 1-A remain out of scope.',
    pointers,
    blockedFormIds: ['SCH_1A'],
    authorityRef: obbbaSch1AAuthority(
      input.taxYear,
      'P.L. 119-21 (OBBBA); IRC § 224, § 225, § 163(h)(4); Schedule 1-A (2026 Final)',
      'Schedule 1-A Part I Lines 2a/2d & Part II Line 4 Col (iv)'
    ),
  };
}

type BooleanComplexScopeTriggerKey = {
  [K in keyof ScopeTriggers]-?: ScopeTriggers[K] extends boolean ? K : never;
}[keyof ScopeTriggers];

const COMPLEX_SCOPE_TRIGGER_MAPPINGS: ReadonlyArray<{
  readonly key: Exclude<
    BooleanComplexScopeTriggerKey,
    | 'isDualStatusYear'
    | 'hasForm8840Or8843Or8854'
    | 'ownsForeignPooledFundPfic'
    | 'hasPficSaleOrDistribution'
    | 'hasActivePficQefOrMtmElection'
    | 'ownsForeignCorp10PctPlus'
    | 'ownsForeignPartnership10PctOr100k'
    | 'foreignGiftExceedsThreshold'
    | 'electsForm8814'
    | 'hasForm1095A'
    | 'receivedMarketplaceAptc'
    | 'claimsPremiumTaxCredit'
    | 'hasForm8962SharedPolicyAllocation'
    | 'electsForm8962MarriageAltCalc'
    | 'hasForm5329AdditionalTax'
    | 'hasForm8863EducationCredits'
    | 'hasForm2441ChildCareCredit'
    | 'claimsSeniorDeductionSchedule1A'
    | 'claimsSelfEmployedTipsDeduction'
    | 'claimsOvertimeDeduction'
    | 'claimsVehicleLoanInterestDeduction'
    | 'hasForm4137UnreportedTips'
    | 'hasSchedule1APossessionExclusion'
    | 'hasScheduleC'
    | 'hasCapitalAssetSales'
    | 'hasRetirementDistributions1099R'
    | 'hasHsaActivity8889'
    | 'hasItemizedDeductionsScheduleA'
    | 'claimsChildOrDependentCredits8812'
    | 'hasQbiDeduction8995'
    | 'hasRentalOrRoyaltyScheduleE'
    | 'hasAdditionalMedicareTax8959'
    | 'hasNiit8960'
    | 'hasAmtPreferenceItems6251'
    | 'claimsForm2555Feie'
    | 'claimsForm1116Ftc'
    | 'hasForm8938SpecifiedForeignAssets'
    | 'hasForm8606NondeductibleIra'
    | 'hasStudentLoanInterest1098E'
    | 'hasUnemployment1099G'
    | 'hasEducatorExpenses'
    | 'hasDeductibleTraditionalIra'
    | 'hasStateTaxRefund1099G'
    | 'hasGamblingW2G'
    | 'hasOtherIncomeSch1Line8z'
    | 'claimsSaversCredit8880'
    | 'hasPriorEitcDisallowanceForm8862'
    | 'electsCombatPayForEitc'
    | 'hasForm4562Depreciation'
    | 'hasForm8829HomeOffice'
    | 'hasForm4797BusinessPropertySale'
    | 'hasScheduleK1'
  >;
  readonly forms: readonly FormId[];
}> = [
  { key: 'hasForm3921IsoExercise', forms: ['F3921'] },
  { key: 'hasForm8801PriorYearAmtCredit', forms: ['F8801'] },
  { key: 'hasForm8833TreatyPosition', forms: ['F8833'] },
  { key: 'hasScheduleFOrH', forms: ['SCH_F', 'SCH_H'] },
  { key: 'hasNoncashCharityOver500Form8283', forms: ['F8283'] },
  { key: 'hasForm3800GeneralBusinessCredit', forms: ['F3800'] },
  { key: 'hasSocialSecurityLumpSumElection', forms: ['F1040'] },
];

/** Evaluates `ERR_UNSUPPORTED_COMPLEX_FORM` for all remaining Tier 4 triggers and box gates. */
export function checkUnsupportedComplexFormsGate(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): LintFinding | null {
  const pointers: string[] = [];
  const blockedForms: FormId[] = [];

  input.income.ssa1099.forEach((slip, idx) => {
    if (slip.electsLumpSumPriorYearInd === true) {
      pointers.push(`/income/ssa1099/${idx}/electsLumpSumPriorYearInd`);
      blockedForms.push('F1040');
    }
  });

  const k1List = input.income.scheduleK1 ?? [];
  k1List.forEach((k1, idx) => {
    if (k1.hasSec754ElectionInd === true) {
      pointers.push(`/income/scheduleK1/${idx}/hasSec754ElectionInd`);
      blockedForms.push('SCH_K1');
    }
    if (k1.hasComplexForm6198AtRiskInd === true) {
      pointers.push(`/income/scheduleK1/${idx}/hasComplexForm6198AtRiskInd`);
      blockedForms.push('SCH_K1');
    }
    if (k1.hasScheduleK3GiltiOrSubpartFInd === true) {
      pointers.push(`/income/scheduleK1/${idx}/hasScheduleK3GiltiOrSubpartFInd`);
      blockedForms.push('SCH_K1');
    }
  });

  const rawInvestmentInterestCents = addCents(
    input.deductions.itemized?.investmentInterestCents ?? ZERO_CENTS,
    ...k1List.map((k1) => k1.investmentInterestExpenseCents)
  );
  if (rawInvestmentInterestCents > 0) {
    const rawInvestmentInterestDollars = roundCentsToDollars(rawInvestmentInterestCents);
    const basicNiiDollars = computeBasicNetInvestmentIncomeDollars(input);
    const hasOtherInvestmentExpenses =
      (input.niit?.investmentExpensesAllocableToNiiCents ?? ZERO_CENTS) > 0;
    const hasPrivateActivityBondInterest =
      input.income.interest1099.some(
        (slip) => slip.box9SpecifiedPrivateActivityBondInterestCents > 0
      ) || k1List.some((k1) => k1.privateActivityBondInterestCents > 0);
    // IRS Form 4952 Page 2 "Who Must File — Exception" requires basic investment income
    // (interest + non-qualified ordinary dividends) to be strictly "more than" investment
    // interest expense (whereas Schedule A Line 9 Instructions say "not more than"). The
    // closed-world gate conservatively blocks `>=` (plus other investment expenses or PAB
    // interest requiring AMT Form 4952), while `sch-a.ts` caps via statutory `min(raw, basicNii)`
    // per IRC § 163(d)(1).
    if (
      rawInvestmentInterestDollars >= basicNiiDollars ||
      hasOtherInvestmentExpenses ||
      hasPrivateActivityBondInterest
    ) {
      if ((input.deductions.itemized?.investmentInterestCents ?? ZERO_CENTS) > 0) {
        pointers.push('/deductions/itemized/investmentInterestCents');
      }
      k1List.forEach((k1, idx) => {
        if (k1.investmentInterestExpenseCents > 0) {
          pointers.push(`/income/scheduleK1/${idx}/investmentInterestExpenseCents`);
        }
      });
      blockedForms.push('F4952');
    }
  }

  const triggers = input.scopeTriggers;
  if (triggers !== undefined) {
    for (const mapping of COMPLEX_SCOPE_TRIGGER_MAPPINGS) {
      if (triggers[mapping.key] === true) {
        pointers.push(`/scopeTriggers/${mapping.key}`);
        blockedForms.push(...mapping.forms);
      }
    }
  }

  if (pointers.length === 0) {
    return null;
  }

  const dedupedForms = dedupeFormIds(blockedForms);
  return {
    code: 'ERR_UNSUPPORTED_COMPLEX_FORM',
    severity: 'HARD_BLOCK',
    message: `Return requires unsupported Tier 4 form(s): ${dedupedForms.join(', ')}.`,
    pointers,
    blockedFormIds: dedupedForms,
    authorityRef: form1040Authority(
      input.taxYear,
      'Form 1040 Instructions & TaxIR Closed-World Capability Manifest',
      dedupedForms.join(', ')
    ),
  };
}

/**
 * Evaluates all 8 closed-world hard-stop scope gates in canonical `HARD_STOP_LINT_CODES` order.
 */
export function evaluateScopeGates(
  input: TaxIRReturnInput,
  computed?: ComputedFederalReturn
): LintFinding[] {
  const ruleset = getRuleset(input.taxYear);
  const incomeSummary = deriveTier0IncomeDollars(input, computed);

  const candidates: Array<LintFinding | null> = [
    checkResidencyAndDualStatus(input, ruleset),
    checkPficGate(input, ruleset),
    checkIntlEntityOrGiftGate(input, ruleset),
    checkKiddieTaxGate(input, ruleset, incomeSummary),
    checkEitcGate(input, ruleset, incomeSummary),
    checkAca8962Gate(input, ruleset),
    checkObbbaSch1AGate(input, ruleset),
    checkUnsupportedComplexFormsGate(input, ruleset),
  ];

  return candidates.filter((finding): finding is LintFinding => finding !== null);
}
