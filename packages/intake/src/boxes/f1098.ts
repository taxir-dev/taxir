import { TAX_YEAR, getRuleset, type FormId, type LintCode, type LintSeverity, type TaxYear } from '@taxir/core';
import { makeFormLineAuthority } from '../authorities.js';
import type { BoxCatalogEntry, BoxGuardrailTrigger } from '../types.js';

/** Extended lint code union supporting Schedule A Line 8b lender ref enforcement. */
export type ItemizedBoxLintCode = LintCode | 'ERR_SCH_A_LINE8B_LENDER_REF_REQUIRED';

/** Guardrail trigger attached to a Schedule A / Form 1098 / charitable receipt box entry. */
export interface ItemizedBoxGuardrailTrigger extends Omit<BoxGuardrailTrigger, 'lintCode'> {
  readonly lintCode: ItemizedBoxLintCode;
  readonly severity: LintSeverity;
  readonly condition: string;
  readonly blockedFormIds?: readonly FormId[];
  readonly triggerCodes?: readonly string[];
}

/**
 * Authoritative Form 1098 / property tax / charitable receipt box catalog entry mapping
 * every leaf of `ScheduleAItemizedSchema` (`/deductions/itemized/*`) to its RFC 6901 pointer,
 * unit semantics, guardrails, and Tier-1 `AuthorityRef`.
 */
export interface Form1098BoxCatalogEntry
  extends Omit<BoxCatalogEntry, 'docType' | 'guardrails'> {
  readonly docType: '1098' | 'CHARITABLE_RECEIPT' | 'PAYMENT_RECORD';
  readonly guardrails: readonly ItemizedBoxGuardrailTrigger[];
}

/**
 * Returns the authoritative Form 1098, SALT / medical payment record, and charitable receipt
 * box catalog covering 100% (`14/14`) of `ScheduleAItemizedSchema` leaves for `taxYear`.
 */
export function getForm1098BoxCatalog(
  taxYear: TaxYear = TAX_YEAR
): readonly Form1098BoxCatalogEntry[] {
  const ruleset = getRuleset(taxYear);
  const schARules = ruleset.scheduleA;
  const f1098Auth = (line: string, citation: string) =>
    makeFormLineAuthority(taxYear, citation, line, 'form1040');

  const sec68Guardrail: ItemizedBoxGuardrailTrigger = {
    lintCode: 'INFO_SEC68_ITEMIZED_CAP_APPLIED',
    severity: 'INFO',
    condition: 'Taxable income before itemized exceeds 37% bracket threshold in TY 2026+ (2/37 reduction)',
  };

  const saltPhaseoutGuardrail: ItemizedBoxGuardrailTrigger = {
    lintCode: 'INFO_SALT_CAP_PHASEOUT_APPLIED',
    severity: 'INFO',
    condition: 'MAGI exceeds SALT phaseout threshold ($505k/$252.5k in 2026; $500k/$250k in 2025) and paid SALT exceeds phased cap',
  };

  const charitableAddBackGuardrail: ItemizedBoxGuardrailTrigger = {
    lintCode: 'INFO_CHARITABLE_FLOOR_CARRYOVER_ADDBACK',
    severity: 'INFO',
    condition: 'Current-year charitable gifts exceed 60%/30% AGI ceiling, triggering IRC § 170(d)(1)(C) 0.5% floor carryover add-back',
  };

  return [
    {
      id: 'sch_a_medical_dental',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule A Line 1',
      label: 'Unreimbursed medical and dental expenses',
      pointerPattern: '/deductions/itemized/medicalAndDentalExpensesCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_A'],
      targetFormLines: ['Schedule A Line 1', 'Schedule A Line 4'],
      guardrails: [sec68Guardrail],
      authorityRef: schARules.medicalFloorBps.authority,
    },
    {
      id: 'sch_a_salt_income_sales',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule A Line 5a',
      label: 'State and local income or general sales taxes',
      pointerPattern: '/deductions/itemized/stateAndLocalIncomeOrSalesTaxCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_A', 'F6251'],
      targetFormLines: ['Schedule A Line 5a', 'Schedule A Line 5e'],
      guardrails: [saltPhaseoutGuardrail, sec68Guardrail],
      authorityRef: schARules.saltBaseCapByStatus.SINGLE.authority,
    },
    {
      id: 'f1098_box10_real_estate_tax',
      docType: '1098',
      boxRef: '1098 Box 10 / Sch A Line 5b',
      label: 'State and local real estate taxes (escrowed or direct)',
      pointerPattern: '/deductions/itemized/stateAndLocalRealEstateTaxCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_A', 'F6251'],
      targetFormLines: ['Schedule A Line 5b', 'Schedule A Line 5e'],
      guardrails: [saltPhaseoutGuardrail, sec68Guardrail],
      authorityRef: schARules.saltBaseCapByStatus.SINGLE.authority,
    },
    {
      id: 'sch_a_salt_personal_property',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule A Line 5c',
      label: 'State and local personal property taxes',
      pointerPattern: '/deductions/itemized/stateAndLocalPersonalPropertyTaxCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_A', 'F6251'],
      targetFormLines: ['Schedule A Line 5c', 'Schedule A Line 5e'],
      guardrails: [saltPhaseoutGuardrail, sec68Guardrail],
      authorityRef: schARules.saltBaseCapByStatus.SINGLE.authority,
    },
    {
      id: 'f1098_box1_mortgage_interest',
      docType: '1098',
      boxRef: '1098 Box 1 / Sch A Line 8a',
      label: 'Home mortgage interest reported on Form 1098',
      pointerPattern: '/deductions/itemized/mortgageInterestLine8aCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_A'],
      targetFormLines: ['Schedule A Line 8a', 'Schedule A Line 10'],
      guardrails: [sec68Guardrail],
      authorityRef: f1098Auth('Schedule A Line 8a', 'IRC § 163(h); Form 1098 Box 1; Schedule A Line 8a'),
    },
    {
      id: 'sch_a_line8b_seller_financed_interest',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule A Line 8b',
      label: 'Home mortgage interest not reported on Form 1098 (seller-financed)',
      pointerPattern: '/deductions/itemized/mortgageInterestLine8bCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_A'],
      targetFormLines: ['Schedule A Line 8b', 'Schedule A Line 10'],
      guardrails: [
        {
          lintCode: 'ERR_SCH_A_LINE8B_LENDER_REF_REQUIRED',
          severity: 'ERROR',
          condition: 'mortgageInterestLine8bCents > 0 requires opaque line8b_lender_ref for external seller TIN/address hydration',
        },
        sec68Guardrail,
      ],
      authorityRef: f1098Auth('Schedule A Line 8b', 'IRC § 163(h); Schedule A Line 8b Instructions'),
    },
    {
      id: 'sch_a_line8b_lender_ref',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule A Line 8b Lender Ref',
      label: 'Opaque seller-financed mortgage lender identifier (replaces seller TIN/address)',
      pointerPattern: '/deductions/itemized/line8b_lender_ref',
      unit: 'OpaqueRef',
      required: false,
      targetForms: ['SCH_A'],
      targetFormLines: ['Schedule A Line 8b'],
      guardrails: [
        {
          lintCode: 'ERR_SCH_A_LINE8B_LENDER_REF_REQUIRED',
          severity: 'ERROR',
          condition: 'Required whenever mortgageInterestLine8bCents > 0',
        },
      ],
      authorityRef: f1098Auth(
        'Schedule A Line 8b',
        'Schedule A Line 8b Instructions; TaxIR Zero-Identity Ref'
      ),
    },
    {
      id: 'f1098_box6_points',
      docType: '1098',
      boxRef: '1098 Box 6 / Sch A Line 8c',
      label: 'Points paid on purchase of principal residence not reported on Form 1098 / Box 6',
      pointerPattern: '/deductions/itemized/mortgagePointsCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_A'],
      targetFormLines: ['Schedule A Line 8c', 'Schedule A Line 10'],
      guardrails: [sec68Guardrail],
      authorityRef: f1098Auth('Schedule A Line 8c', 'IRC § 461(g)(2); Form 1098 Box 6; Schedule A Line 8c'),
    },
    {
      id: 'sch_a_investment_interest',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule A Line 9',
      label: 'Investment interest expense (Form 4952)',
      pointerPattern: '/deductions/itemized/investmentInterestCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_A', 'F4952'],
      targetFormLines: ['Schedule A Line 9', 'Schedule A Line 10', 'Form 4952'],
      guardrails: [
        {
          lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
          severity: 'HARD_BLOCK',
          blockedFormIds: ['F4952'],
          condition:
            'investmentInterestCents > 0 and Form 4952 filing exception is unmet (investment interest >= basic NII from interest + non-qualified ordinary dividends, other deductible investment expenses > $0, or PAB interest > $0)',
        },
        sec68Guardrail,
      ],
      authorityRef: f1098Auth(
        'Schedule A Line 9',
        'IRC § 163(d); Schedule A Line 9; Form 4952'
      ),
    },
    {
      id: 'charity_receipt_cash_cy',
      docType: 'CHARITABLE_RECEIPT',
      boxRef: 'Charitable Receipt (Cash) / Sch A Line 11',
      label: 'Current-year charitable gifts by cash or check (0.5% AGI floor in TY 2026)',
      pointerPattern: '/deductions/itemized/charitableCashCurrentYearCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_A'],
      targetFormLines: ['Schedule A Line 11', 'Schedule A Line 14'],
      guardrails: [charitableAddBackGuardrail, sec68Guardrail],
      authorityRef: schARules.charitableCashAgiCeilingBps.authority,
    },
    {
      id: 'charity_receipt_noncash_cy',
      docType: 'CHARITABLE_RECEIPT',
      boxRef: 'Charitable Receipt (Non-Cash) / Sch A Line 12',
      label: 'Current-year non-cash charitable contributions (0.5% AGI floor in TY 2026)',
      pointerPattern: '/deductions/itemized/charitableNonCashCurrentYearCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_A'],
      targetFormLines: ['Schedule A Line 12', 'Schedule A Line 14'],
      guardrails: [charitableAddBackGuardrail, sec68Guardrail],
      authorityRef: schARules.charitableNonCashAgiCeilingBps.authority,
    },
    {
      id: 'charity_pre2026_cash_carryover',
      docType: 'CHARITABLE_RECEIPT',
      boxRef: 'Schedule A Line 13 (Pre-2026 Cash Carryover)',
      label: 'Pre-2026 cash charitable contribution carryover (exempt from 0.5% AGI floor)',
      pointerPattern: '/deductions/itemized/charitableCashPre2026CarryoverCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_A'],
      targetFormLines: ['Schedule A Line 13', 'Schedule A Line 14'],
      guardrails: [sec68Guardrail],
      authorityRef: schARules.charitableAgiFloorBps.authority,
    },
    {
      id: 'charity_pre2026_noncash_carryover',
      docType: 'CHARITABLE_RECEIPT',
      boxRef: 'Schedule A Line 13 (Pre-2026 Non-Cash Carryover)',
      label: 'Pre-2026 non-cash charitable contribution carryover (exempt from 0.5% AGI floor)',
      pointerPattern: '/deductions/itemized/charitableNonCashPre2026CarryoverCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_A'],
      targetFormLines: ['Schedule A Line 13', 'Schedule A Line 14'],
      guardrails: [sec68Guardrail],
      authorityRef: schARules.charitableAgiFloorBps.authority,
    },
    {
      id: 'sch_a_gambling_losses',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule A Line 16 (Gambling Losses)',
      label: 'Gambling losses up to wagering winnings (100% TY 2025 / 90% TY 2026 OBBBA cap)',
      pointerPattern: '/deductions/itemized/gamblingLossesCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_A'],
      targetFormLines: ['Schedule A Line 16', 'Schedule A Line 17'],
      guardrails: [sec68Guardrail],
      authorityRef: getRuleset(taxYear).scheduleA.gamblingLossCapRateBps.authority,
    },
    {
      id: 'sch_a_other_itemized',
      docType: 'PAYMENT_RECORD',
      boxRef: 'Schedule A Line 16',
      label: 'Other itemized deductions (IRC § 67(b) allowable expenses)',
      pointerPattern: '/deductions/itemized/otherItemizedDeductionsCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_A'],
      targetFormLines: ['Schedule A Line 16', 'Schedule A Line 17'],
      guardrails: [sec68Guardrail],
      authorityRef: f1098Auth('Schedule A Line 16', 'IRC § 67(b); Schedule A Line 16 Instructions'),
    },
  ];
}

/** Default TY 2026 Form 1098 / property tax / charitable receipt box catalog. */
export const F1098_BOX_CATALOG: readonly Form1098BoxCatalogEntry[] =
  getForm1098BoxCatalog(TAX_YEAR);

/** Filters `getForm1098BoxCatalog(taxYear)` by document type. */
export function getForm1098BoxesByDocType(
  docType: Form1098BoxCatalogEntry['docType'],
  taxYear: TaxYear = TAX_YEAR
): readonly Form1098BoxCatalogEntry[] {
  return getForm1098BoxCatalog(taxYear).filter((entry) => entry.docType === docType);
}

/** Looks up a Form 1098 / Schedule A box entry by exact RFC 6901 pointer pattern. */
export function getForm1098BoxByPointer(
  pointerPattern: string,
  taxYear: TaxYear = TAX_YEAR
): Form1098BoxCatalogEntry | undefined {
  return getForm1098BoxCatalog(taxYear).find((entry) => entry.pointerPattern === pointerPattern);
}
