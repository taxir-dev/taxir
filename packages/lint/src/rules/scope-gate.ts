import {
  addCents,
  addDollars,
  cents,
  getRuleset,
  maxDollars,
  roundCentsToDollars,
  roundRationalHalfUp,
  subDollars,
  TAX_YEAR,
  wholeDollarsFromBigInt,
  ZERO_CENTS,
  ZERO_DOLLARS,
  type AgeBand,
  type AuthorityRef,
  type ComputedFederalReturn,
  type EitcQualifyingChildrenBucket,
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
    title: 'Earned Income Tax Credit Eligibility (Schedule EIC)',
    summary:
      'Taxpayer appears eligible for the Earned Income Credit (IRC § 32 / Schedule EIC); return is blocked so EITC is never silently omitted.',
    blockedFormIds: ['SCH_EIC'],
    authorityRef: DEFAULT_RULESET.scopeGates.eitc.investmentIncomeLimitDollars.authority,
  },
  ERR_ACA_8962_UNSUPPORTED: {
    code: 'ERR_ACA_8962_UNSUPPORTED',
    severity: 'HARD_BLOCK',
    title: 'ACA Premium Tax Credit Reconciliation (Form 8962 / Form 1095-A)',
    summary:
      'Marketplace Form 1095-A, Advance PTC, or Premium Tax Credit claims require Form 8962 reconciliation and are blocked in V1.',
    blockedFormIds: ['F8962'],
    authorityRef: form1040Authority(
      TAX_YEAR,
      'IRC § 36B; Form 8962 Instructions; IRS MeF Rule F8962-070',
      'Form 8962 / Schedule 3'
    ),
  },
  ERR_OBBBA_SCH1A_UNSUPPORTED: {
    code: 'ERR_OBBBA_SCH1A_UNSUPPORTED',
    severity: 'HARD_BLOCK',
    title: 'OBBBA Schedule 1-A Parts II–IV Deductions (Tips / Overtime / Auto Loan Interest)',
    summary:
      'Schedule 1-A Parts II–IV deductions under P.L. 119-21 (Qualified Tips TP/TTOC, Overtime TT, or Auto Loan Interest) remain blocked; Part V Senior Deduction is supported in Tier 1.',
    blockedFormIds: ['SCH_1A'],
    authorityRef: obbbaSch1AAuthority(
      TAX_YEAR,
      'P.L. 119-21 (OBBBA); IRC § 224, § 225, § 163(h)(4); Schedule 1-A (2026 Draft)',
      'Schedule 1-A Parts II–IV / Form 1040 (2026) Line 13a (Schedule 1-A Line 44)'
    ),
  },
  ERR_UNSUPPORTED_COMPLEX_FORM: {
    code: 'ERR_UNSUPPORTED_COMPLEX_FORM',
    severity: 'HARD_BLOCK',
    title: 'Unsupported Complex Form or Schedule (Tier 3–4)',
    summary:
      'Return involves one or more Tier 3–4 schedules, deductions, credits, or cross-border forms outside the Tier 0–2 calculation engine.',
    blockedFormIds: [
      'F1116',
      'F2555',
      'F8938',
      'F8606',
      'F3921',
      'F8801',
      'F4562',
      'F4952',
      'F8829',
      'F5329',
      'F8833',
      'F8863',
      'F2441',
      'SCH_F',
      'SCH_H',
      'SCH_K1',
      'F8880',
      'F4797',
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

  const ruleset = getRuleset(input.taxYear);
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
        BigInt(taxableRetirementDollars) +
        BigInt(baseInvestmentIncomeDollars) +
        BigInt(taxExemptInterestDollars);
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
    addDollars(
      w2EarnedIncomeDollars,
      scheduleCDollars,
      taxableRetirementDollars,
      netUnearnedIncomeDollars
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

function isEitcChildlessAgeBand(band: AgeBand | undefined): boolean {
  return band === '24_to_54' || band === '55_to_64';
}

/** Evaluates `ERR_EIC_ELIGIBLE_UNSUPPORTED` against year-parameterized Rev. Proc. EITC ceilings. */
export function checkEitcGate(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  incomeSummary: Tier0IncomeDollarsSummary
): LintFinding | null {
  const { header, scopeTriggers } = input;
  if (
    scopeTriggers?.claimsForm2555Feie === true ||
    (input.form2555?.length ?? 0) > 0 ||
    header.filingStatus === 'MFS'
  ) {
    return null;
  }
  if (
    header.canBeClaimedAsDependent ||
    (header.filingStatus === 'MFJ' && header.spouseCanBeClaimedAsDependent)
  ) {
    return null;
  }

  const { eitc } = ruleset.scopeGates;
  if (incomeSummary.eitcInvestmentIncomeDollars > eitc.investmentIncomeLimitDollars.value) {
    return null;
  }
  if (incomeSummary.earnedIncomeDollars <= 0) {
    return null;
  }

  const childrenBucket: EitcQualifyingChildrenBucket =
    header.qualifyingChildrenCount >= 3 ? 3 : (header.qualifyingChildrenCount as 0 | 1 | 2);

  if (childrenBucket === 0) {
    const ageEligible =
      header.filingStatus === 'MFJ'
        ? isEitcChildlessAgeBand(header.taxpayerAgeBand) ||
          isEitcChildlessAgeBand(header.spouseAgeBand)
        : isEitcChildlessAgeBand(header.taxpayerAgeBand);
    if (!ageEligible) {
      return null;
    }
  }

  const maxEitcAgi =
    header.filingStatus === 'MFJ'
      ? eitc.maxAgiMfjDollars.value[childrenBucket]
      : eitc.maxAgiSingleOrHohOrQssDollars.value[childrenBucket];

  if (incomeSummary.agiDollars > maxEitcAgi) {
    return null;
  }

  return {
    code: 'ERR_EIC_ELIGIBLE_UNSUPPORTED',
    severity: 'HARD_BLOCK',
    message: `Taxpayer appears eligible for Earned Income Credit (AGI $${incomeSummary.agiDollars.toLocaleString('en-US')} <= $${maxEitcAgi.toLocaleString('en-US')} ceiling for ${header.filingStatus} with ${childrenBucket === 3 ? '3+' : String(childrenBucket)} qualifying children); Schedule EIC is not supported in Tier 0.`,
    pointers: ['/header/filingStatus', '/header/qualifyingChildrenCount', '/income/w2'],
    blockedFormIds: ['SCH_EIC'],
    authorityRef: eitc.investmentIncomeLimitDollars.authority,
  };
}

/** Evaluates `ERR_ACA_8962_UNSUPPORTED` for Form 1095-A, Marketplace APTC, or PTC claims. */
export function checkAca8962Gate(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): LintFinding | null {
  const triggers = input.scopeTriggers;
  const pointers: string[] = [];

  if (triggers?.hasForm1095A === true) {
    pointers.push('/scopeTriggers/hasForm1095A');
  }
  if (triggers?.receivedMarketplaceAptc === true) {
    pointers.push('/scopeTriggers/receivedMarketplaceAptc');
  }
  if (triggers?.claimsPremiumTaxCredit === true) {
    pointers.push('/scopeTriggers/claimsPremiumTaxCredit');
  }

  if (pointers.length === 0) {
    return null;
  }

  return {
    code: 'ERR_ACA_8962_UNSUPPORTED',
    severity: 'HARD_BLOCK',
    message:
      'Marketplace Form 1095-A / Advance PTC / Premium Tax Credit requires Form 8962 reconciliation and is blocked in V1.',
    pointers,
    blockedFormIds: ['F8962'],
    authorityRef: form1040Authority(
      input.taxYear,
      'IRC § 36B; Form 8962 Instructions; IRS MeF Rule F8962-070',
      'Form 8962'
    ),
  };
}

/** Evaluates `ERR_OBBBA_SCH1A_UNSUPPORTED` for Schedule 1-A Parts II–IV deductions and W-2 TP/TT/TTOC codes. */
export function checkObbbaSch1AGate(
  input: TaxIRReturnInput,
  _ruleset: TaxYearRuleset
): LintFinding | null {
  const pointers: string[] = [];

  input.income.w2.forEach((slip, w2Idx) => {
    slip.box12.forEach((entry, boxIdx) => {
      if (entry.code === 'TP' || entry.code === 'TT') {
        pointers.push(`/income/w2/${w2Idx}/box12/${boxIdx}/code`);
      }
    });
    slip.box14.forEach((entry, boxIdx) => {
      const normalized = entry.code.trim().toUpperCase();
      if (normalized === 'TTOC' || /^TTOC(?:[\s:_-]|$)/.test(normalized)) {
        pointers.push(`/income/w2/${w2Idx}/box14/${boxIdx}/code`);
      }
    });
  });

  const triggers = input.scopeTriggers;
  if (triggers?.claimsSelfEmployedTipsDeduction === true) {
    pointers.push('/scopeTriggers/claimsSelfEmployedTipsDeduction');
  }
  if (triggers?.claimsOvertimeDeduction === true) {
    pointers.push('/scopeTriggers/claimsOvertimeDeduction');
  }
  if (triggers?.claimsVehicleLoanInterestDeduction === true) {
    pointers.push('/scopeTriggers/claimsVehicleLoanInterestDeduction');
  }

  if (pointers.length === 0) {
    return null;
  }

  return {
    code: 'ERR_OBBBA_SCH1A_UNSUPPORTED',
    severity: 'HARD_BLOCK',
    message:
      'OBBBA Schedule 1-A Parts II–IV deductions (Qualified Tips TP/TTOC, Overtime TT, or Vehicle Loan Interest) are not supported yet; Part V Senior Deduction is supported in Tier 1.',
    pointers,
    blockedFormIds: ['SCH_1A'],
    authorityRef: obbbaSch1AAuthority(
      input.taxYear,
      'P.L. 119-21 (OBBBA); IRC § 224, § 225, § 163(h)(4); Schedule 1-A (2026 Draft)',
      'Schedule 1-A Parts II–IV / Form 1040 (2026) Line 13a (Schedule 1-A Line 44)'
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
    | 'claimsSeniorDeductionSchedule1A'
    | 'claimsSelfEmployedTipsDeduction'
    | 'claimsOvertimeDeduction'
    | 'claimsVehicleLoanInterestDeduction'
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
  >;
  readonly forms: readonly FormId[];
}> = [
  { key: 'hasScheduleK1', forms: ['SCH_K1'] },
  { key: 'hasForm3921IsoExercise', forms: ['F3921'] },
  { key: 'hasForm8801PriorYearAmtCredit', forms: ['F8801'] },
  { key: 'hasForm4562Depreciation', forms: ['F4562'] },
  { key: 'hasForm8829HomeOffice', forms: ['F8829'] },
  { key: 'hasForm5329AdditionalTax', forms: ['F5329'] },
  { key: 'hasForm8833TreatyPosition', forms: ['F8833'] },
  { key: 'hasForm8863EducationCredits', forms: ['F8863'] },
  { key: 'hasForm2441ChildCareCredit', forms: ['F2441'] },
  { key: 'hasScheduleFOrH', forms: ['SCH_F', 'SCH_H'] },
  { key: 'hasStudentLoanInterest1098E', forms: ['SCH_1'] },
  { key: 'hasUnemployment1099G', forms: ['SCH_1'] },
  { key: 'hasEducatorExpenses', forms: ['SCH_1'] },
  { key: 'hasDeductibleTraditionalIra', forms: ['SCH_1'] },
  { key: 'hasStateTaxRefund1099G', forms: ['SCH_1'] },
  { key: 'hasGamblingW2G', forms: ['SCH_1'] },
  { key: 'hasOtherIncomeSch1Line8z', forms: ['SCH_1'] },
  { key: 'claimsSaversCredit8880', forms: ['F8880'] },
  { key: 'hasForm4797BusinessPropertySale', forms: ['F4797'] },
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

  input.income.w2.forEach((slip, w2Idx) => {
    if (slip.box10DependentCareBenefitsCents > 0) {
      pointers.push(`/income/w2/${w2Idx}/box10DependentCareBenefitsCents`);
      blockedForms.push('F2441');
    }
  });

  input.income.ssa1099.forEach((slip, idx) => {
    if (slip.electsLumpSumPriorYearInd === true) {
      pointers.push(`/income/ssa1099/${idx}/electsLumpSumPriorYearInd`);
      blockedForms.push('F1040');
    }
  });

  input.income.scheduleERentals.forEach((prop, idx) => {
    if (prop.newCurrentYearDepreciableAssetInd === true) {
      pointers.push(`/income/scheduleERentals/${idx}/newCurrentYearDepreciableAssetInd`);
      blockedForms.push('F4562');
    }
  });

  const rawInvestmentInterestCents =
    input.deductions.itemized?.investmentInterestCents ?? ZERO_CENTS;
  if (rawInvestmentInterestCents > 0) {
    const rawInvestmentInterestDollars = roundCentsToDollars(rawInvestmentInterestCents);
    const basicNiiDollars = computeBasicNetInvestmentIncomeDollars(input);
    const hasOtherInvestmentExpenses =
      (input.niit?.investmentExpensesAllocableToNiiCents ?? ZERO_CENTS) > 0;
    const hasPrivateActivityBondInterest = input.income.interest1099.some(
      (slip) => slip.box9SpecifiedPrivateActivityBondInterestCents > 0
    );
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
      pointers.push('/deductions/itemized/investmentInterestCents');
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
