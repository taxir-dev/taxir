import {
  AGE_BANDS,
  FILING_STATUSES,
  getRuleset,
  HARD_STOP_LINT_CODES,
  isOpaqueRef,
  TAX_YEAR,
  type AgeBand,
  type FilingStatus,
  type FormId,
  type HardStopLintCode,
  type TaxYear,
} from '@taxir/core';
import { getFormAuthority, makeFormLineAuthority } from '../authorities.js';
import { getInvestmentMissingInputs } from '../triggers/tier1-investments.js';
import { getObbbaItemizedMissingInputs } from '../triggers/tier1-obbba-itemized.js';
import { getTier1SeQbiCreditsMissingInputs } from '../triggers/tier1-se-qbi-credits.js';
import { getTier2RentalsPalMissingInputs } from '../triggers/tier2-rentals-pal.js';
import { getTier2SurtaxesAmtMissingInputs } from '../triggers/tier2-surtaxes-amt.js';
import { getTier3Feie2555MissingInputs } from '../triggers/tier3-feie-2555.js';
import { getTier3Ftc1116MissingInputs } from '../triggers/tier3-ftc-1116.js';
import { getTier3Form8938And8606MissingInputs } from '../triggers/tier3-8938-8606.js';
import { assessIntake } from '../triggers/tier0.js';
import type {
  IntakeSignals,
  MissingInputItem,
  MissingInputPlan,
  PrunedBranchNote,
} from '../types.js';

function asRecord(val: unknown): Record<string, unknown> | undefined {
  if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  return undefined;
}

function asArray(val: unknown): unknown[] {
  return Array.isArray(val) ? val : [];
}

function isNonNegativeInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isSafeInteger(val) && val >= 0;
}

function nonNegativeIntOrZero(val: unknown): number {
  return isNonNegativeInt(val) ? val : 0;
}

function isFilingStatus(val: unknown): val is FilingStatus {
  return typeof val === 'string' && (FILING_STATUSES as readonly string[]).includes(val);
}

function isAgeBand(val: unknown): val is AgeBand {
  return typeof val === 'string' && (AGE_BANDS as readonly string[]).includes(val);
}

function isIsoCountryCode(val: unknown): val is string {
  return typeof val === 'string' && /^[A-Z]{2}$/.test(val);
}

function isEitcChildlessAgeEligible(
  ageBand: AgeBand | undefined,
  spouseAgeBand: AgeBand | undefined,
  filingStatus: FilingStatus | undefined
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

function resolveTaxYear(partialReturn: Record<string, unknown>): TaxYear {
  const rawYear = partialReturn.taxYear;
  if (rawYear === undefined) {
    return TAX_YEAR;
  }
  // `getRuleset` validates supported tax years and throws RangeError otherwise.
  return getRuleset(rawYear as TaxYear).taxYear;
}

/**
 * Performs deterministic branch-pruned Fact-Graph completeness analysis over a
 * partial `TaxIRReturnInput` (and optional `IntakeSignals`), emitting exact RFC 6901
 * JSON Pointers for missing leaves, explicit pruned-branch diagnostics, and active
 * closed-world `HARD_STOP_LINT_CODES`.
 */
export function getMissingInputs(
  partialReturn: Record<string, unknown>,
  signals?: IntakeSignals
): MissingInputPlan {
  const taxYear = resolveTaxYear(partialReturn);
  const ruleset = getRuleset(taxYear);

  const header = asRecord(partialReturn.header);
  const income = asRecord(partialReturn.income);
  const deductions = asRecord(partialReturn.deductions);
  const payments = asRecord(partialReturn.payments);
  const scheduleB = asRecord(partialReturn.scheduleB);
  const scopeTriggers = asRecord(partialReturn.scopeTriggers);

  const missingInputs: MissingInputItem[] = [];
  const prunedBranches: PrunedBranchNote[] = [];
  const blockedSet = new Set<HardStopLintCode>();

  const f1040Auth = getFormAuthority(taxYear, 'F1040');
  const schBAuth = ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.authority;
  const sch3Auth = getFormAuthority(taxYear, 'SCH_3');
  const f1116Auth = getFormAuthority(taxYear, 'F1116');

  // 1. Header & Filing-Status / Spouse Branch
  const hasValidFilingStatus = isFilingStatus(header?.filingStatus);
  const effectiveFilingStatus: FilingStatus | undefined = hasValidFilingStatus
    ? (header!.filingStatus as FilingStatus)
    : signals?.filingStatus;

  if (!hasValidFilingStatus) {
    missingInputs.push({
      pointer: '/header/filingStatus',
      formId: 'F1040',
      required: true,
      reason: 'Filing status is required for standard deduction and tax bracket selection.',
      authorityRef: f1040Auth,
    });
  }

  const hasValidTaxpayerAgeBand = isAgeBand(header?.taxpayerAgeBand);
  if (!hasValidTaxpayerAgeBand) {
    missingInputs.push({
      pointer: '/header/taxpayerAgeBand',
      formId: 'F1040',
      required: true,
      reason: 'Non-PII taxpayer ageBand is required for age 65+ standard deduction and Kiddie Tax checks.',
      authorityRef: ruleset.standardDeduction.additionalAgedOrBlindByStatus.SINGLE.authority,
    });
  }

  if (effectiveFilingStatus === 'MFJ') {
    if (!isAgeBand(header?.spouseAgeBand)) {
      missingInputs.push({
        pointer: '/header/spouseAgeBand',
        formId: 'F1040',
        required: true,
        reason: 'Spouse ageBand is required when filingStatus is MFJ.',
        dependsOnPointers: ['/header/filingStatus'],
        authorityRef: ruleset.standardDeduction.additionalAgedOrBlindByStatus[effectiveFilingStatus].authority,
      });
    }

    prunedBranches.push({
      branchId: 'mfs_spouse_itemizes',
      prunedPointers: ['/header/spouseItemizes'],
      reason: 'IRC § 63(c)(6)(A) spouse-itemizes flag applies only to MFS returns.',
      authorityRef: ruleset.standardDeduction.mfsSpouseItemizesZeroRule.authority,
    });
  } else if (effectiveFilingStatus === 'MFS') {
    prunedBranches.push({
      branchId: 'spouse_header',
      prunedPointers: [
        '/header/spouseAgeBand',
        '/header/spouseIsFullTimeStudent',
        '/header/spouseIsBlind',
        '/header/spouseCanBeClaimedAsDependent',
      ],
      reason: 'Spouse age, student, blind, and dependent header fields do not affect MFS Tier 0 computation.',
      authorityRef: f1040Auth,
    });

    if (typeof header?.spouseItemizes !== 'boolean') {
      missingInputs.push({
        pointer: '/header/spouseItemizes',
        formId: 'F1040',
        required: false,
        reason: 'MFS requires confirming whether spouse itemizes under IRC § 63(c)(6)(A) (defaults to false).',
        dependsOnPointers: ['/header/filingStatus'],
        authorityRef: ruleset.standardDeduction.mfsSpouseItemizesZeroRule.authority,
      });
    }
  } else if (effectiveFilingStatus !== undefined) {
    prunedBranches.push({
      branchId: 'spouse_header',
      prunedPointers: [
        '/header/spouseAgeBand',
        '/header/spouseIsFullTimeStudent',
        '/header/spouseIsBlind',
        '/header/spouseCanBeClaimedAsDependent',
        '/header/spouseItemizes',
      ],
      reason: `Spouse header fields pruned for filingStatus ${effectiveFilingStatus}.`,
      authorityRef: f1040Auth,
    });
  }

  // 2. Income Branches: W-2, 1099-INT, 1099-DIV
  const w2List = asArray(income?.w2);
  const intList = asArray(income?.interest1099);
  const divList = asArray(income?.dividends1099);

  let totalW2WagesCents = 0;
  let totalSsWagesAndTipsCents = 0;
  const ssWithheldByEmployer = new Map<string, number>();

  if (w2List.length > 0) {
    w2List.forEach((rawSlip, i) => {
      const slip = asRecord(rawSlip);
      const w2Auth = makeFormLineAuthority(
        taxYear,
        'IRC § 61(a)(1); Form 1040 Line 1a / Form W-2',
        'Form 1040 Line 1a',
        'form1040'
      );

      if (!isOpaqueRef(slip?.w2_ref)) {
        missingInputs.push({
          pointer: `/income/w2/${i}/w2_ref`,
          formId: 'F1040',
          sourceDocType: 'W2',
          boxRef: 'W-2 Slip Ref',
          required: true,
          reason: 'Opaque w2_ref is required to uniquely anchor each Form W-2 slip.',
          authorityRef: w2Auth,
        });
      }

      if (!isOpaqueRef(slip?.employer_ref)) {
        missingInputs.push({
          pointer: `/income/w2/${i}/employer_ref`,
          formId: 'F1040',
          sourceDocType: 'W2',
          boxRef: 'W-2 Employer Ref',
          required: true,
          reason: 'Opaque employer_ref is required for multi-employer Excess Social Security grouping.',
          authorityRef: ruleset.payroll.oasdiMaxEmployeeWithholdingCents.authority,
        });
      }

      if (!isNonNegativeInt(slip?.box1WagesCents)) {
        missingInputs.push({
          pointer: `/income/w2/${i}/box1WagesCents`,
          formId: 'F1040',
          sourceDocType: 'W2',
          boxRef: 'W-2 Box 1',
          required: true,
          reason: 'W-2 Box 1 wages in integer cents are required for Form 1040 Line 1a.',
          authorityRef: w2Auth,
        });
      } else {
        totalW2WagesCents += slip.box1WagesCents;
      }

      const box3 = nonNegativeIntOrZero(slip?.box3SsWagesCents);
      const box4 = nonNegativeIntOrZero(slip?.box4SsTaxWithheldCents);
      const box5 = nonNegativeIntOrZero(slip?.box5MedicareWagesCents);
      const box6 = nonNegativeIntOrZero(slip?.box6MedicareTaxWithheldCents);
      const box7 = nonNegativeIntOrZero(slip?.box7SsTipsCents);
      totalSsWagesAndTipsCents += box3 + box7;

      if (box4 > 0 && slip?.box3SsWagesCents === undefined) {
        missingInputs.push({
          pointer: `/income/w2/${i}/box3SsWagesCents`,
          formId: 'SCH_3',
          sourceDocType: 'W2',
          boxRef: 'W-2 Box 3',
          required: false,
          reason: 'Box 3 Social Security wages should accompany positive Box 4 SS withholding.',
          dependsOnPointers: [`/income/w2/${i}/box4SsTaxWithheldCents`],
          authorityRef: ruleset.payroll.oasdiWageBaseDollars.authority,
        });
      }

      if (box6 > 0 && slip?.box5MedicareWagesCents === undefined) {
        missingInputs.push({
          pointer: `/income/w2/${i}/box5MedicareWagesCents`,
          formId: 'F1040',
          sourceDocType: 'W2',
          boxRef: 'W-2 Box 5',
          required: false,
          reason: 'Box 5 Medicare wages should accompany positive Box 6 Medicare withholding.',
          dependsOnPointers: [`/income/w2/${i}/box6MedicareTaxWithheldCents`],
          authorityRef: ruleset.payroll.medicareEmployeeRateBps.authority,
        });
      }

      if (isOpaqueRef(slip?.employer_ref)) {
        ssWithheldByEmployer.set(
          slip.employer_ref,
          (ssWithheldByEmployer.get(slip.employer_ref) ?? 0) + box4
        );
      }

      if (nonNegativeIntOrZero(slip?.box8AllocatedTipsCents) > 0) {
        blockedSet.add('ERR_UNSUPPORTED_COMPLEX_FORM');
      }
    });
  } else if (signals?.hasW2Wages === true) {
    const w2Auth = makeFormLineAuthority(
      taxYear,
      'IRC § 61(a)(1); Form 1040 Line 1a / Form W-2',
      'Form 1040 Line 1a',
      'form1040'
    );
    missingInputs.push(
      {
        pointer: '/income/w2/0/w2_ref',
        formId: 'F1040',
        sourceDocType: 'W2',
        boxRef: 'W-2 Slip Ref',
        required: true,
        reason: 'At least one W-2 record is expected when hasW2Wages signal is true.',
        authorityRef: w2Auth,
      },
      {
        pointer: '/income/w2/0/employer_ref',
        formId: 'F1040',
        sourceDocType: 'W2',
        boxRef: 'W-2 Employer Ref',
        required: true,
        reason: 'Opaque employer_ref is required for W-2 slip.',
        authorityRef: ruleset.payroll.oasdiMaxEmployeeWithholdingCents.authority,
      },
      {
        pointer: '/income/w2/0/box1WagesCents',
        formId: 'F1040',
        sourceDocType: 'W2',
        boxRef: 'W-2 Box 1',
        required: true,
        reason: 'W-2 Box 1 wages are required when hasW2Wages signal is true.',
        authorityRef: w2Auth,
      },
      {
        pointer: '/income/w2/0/box2FedTaxWithheldCents',
        formId: 'F1040',
        sourceDocType: 'W2',
        boxRef: 'W-2 Box 2',
        required: false,
        reason: 'W-2 Box 2 Federal withholding (defaults to 0 cents if omitted).',
        authorityRef: makeFormLineAuthority(taxYear, 'IRC § 31(a); Form 1040 Line 25a', 'Form 1040 Line 25a', 'form1040'),
      }
    );
  } else {
    prunedBranches.push({
      branchId: 'income_w2',
      prunedPointers: ['/income/w2'],
      reason: 'No W-2 slips present and hasW2Wages signal is absent/false.',
      authorityRef: f1040Auth,
    });
  }

  let taxableInterestCents = 0;
  let taxExemptInterestCents = 0;
  let ordinaryDividendsCents = 0;
  let capitalGainDistributionsCents = 0;

  if (intList.length > 0) {
    intList.forEach((rawSlip, i) => {
      const slip = asRecord(rawSlip);
      const intAuth = makeFormLineAuthority(
        taxYear,
        'IRC § 61(a)(4); Form 1040 Line 2b',
        'Form 1040 Line 2b',
        'form1040'
      );

      if (!isOpaqueRef(slip?.payer_ref)) {
        missingInputs.push({
          pointer: `/income/interest1099/${i}/payer_ref`,
          formId: 'F1040',
          sourceDocType: '1099_INT',
          boxRef: '1099-INT Payer Ref',
          required: true,
          reason: 'Opaque payer_ref is required for each Form 1099-INT slip.',
          authorityRef: schBAuth,
        });
      }

      if (!isNonNegativeInt(slip?.box1InterestIncomeCents)) {
        missingInputs.push({
          pointer: `/income/interest1099/${i}/box1InterestIncomeCents`,
          formId: 'F1040',
          sourceDocType: '1099_INT',
          boxRef: '1099-INT Box 1',
          required: true,
          reason: '1099-INT Box 1 interest income in integer cents is required.',
          authorityRef: intAuth,
        });
      } else {
        taxableInterestCents += slip.box1InterestIncomeCents;
      }

      taxableInterestCents += nonNegativeIntOrZero(slip?.box3UsSavingsBondsTreasuryCents);
      taxExemptInterestCents += nonNegativeIntOrZero(slip?.box8TaxExemptInterestCents);

      if (nonNegativeIntOrZero(slip?.box6ForeignTaxPaidCents) > 0) {
        if (!isIsoCountryCode(slip?.foreignCountryCd)) {
          missingInputs.push({
            pointer: `/income/interest1099/${i}/foreignCountryCd`,
            formId: 'F1116',
            sourceDocType: '1099_INT',
            boxRef: '1099-INT Box 7 Country',
            required: true,
            reason: 'ISO-2 foreignCountryCd is required when 1099-INT Box 6 foreign tax paid > 0.',
            dependsOnPointers: [`/income/interest1099/${i}/box6ForeignTaxPaidCents`],
            authorityRef: f1116Auth,
          });
        }
      }
    });
  } else if (signals?.hasInterestOrDividends === true && divList.length === 0) {
    const intAuth = makeFormLineAuthority(
      taxYear,
      'IRC § 61(a)(4); Form 1040 Line 2b',
      'Form 1040 Line 2b',
      'form1040'
    );
    missingInputs.push(
      {
        pointer: '/income/interest1099/0/payer_ref',
        formId: 'F1040',
        sourceDocType: '1099_INT',
        boxRef: '1099-INT Payer Ref',
        required: true,
        reason: 'Opaque payer_ref expected when interest/dividend income is signaled.',
        authorityRef: schBAuth,
      },
      {
        pointer: '/income/interest1099/0/box1InterestIncomeCents',
        formId: 'F1040',
        sourceDocType: '1099_INT',
        boxRef: '1099-INT Box 1',
        required: true,
        reason: '1099-INT Box 1 interest income expected when interest/dividend income is signaled.',
        authorityRef: intAuth,
      }
    );
  } else {
    prunedBranches.push({
      branchId: 'income_interest1099',
      prunedPointers: ['/income/interest1099'],
      reason: 'No Form 1099-INT slips present and interest/dividend discovery is satisfied or inactive.',
      authorityRef: f1040Auth,
    });
  }

  if (divList.length > 0) {
    divList.forEach((rawSlip, i) => {
      const slip = asRecord(rawSlip);
      const divAuth = makeFormLineAuthority(
        taxYear,
        'IRC § 61(a)(7); Form 1040 Line 3b',
        'Form 1040 Line 3b',
        'form1040'
      );

      if (!isOpaqueRef(slip?.payer_ref)) {
        missingInputs.push({
          pointer: `/income/dividends1099/${i}/payer_ref`,
          formId: 'F1040',
          sourceDocType: '1099_DIV',
          boxRef: '1099-DIV Payer Ref',
          required: true,
          reason: 'Opaque payer_ref is required for each Form 1099-DIV slip.',
          authorityRef: schBAuth,
        });
      }

      if (!isNonNegativeInt(slip?.box1aOrdinaryDividendsCents)) {
        missingInputs.push({
          pointer: `/income/dividends1099/${i}/box1aOrdinaryDividendsCents`,
          formId: 'F1040',
          sourceDocType: '1099_DIV',
          boxRef: '1099-DIV Box 1a',
          required: true,
          reason: '1099-DIV Box 1a ordinary dividends in integer cents are required.',
          authorityRef: divAuth,
        });
      } else {
        ordinaryDividendsCents += slip.box1aOrdinaryDividendsCents;
      }

      capitalGainDistributionsCents += nonNegativeIntOrZero(
        slip?.box2aTotalCapitalGainDistributionsCents
      );
      taxExemptInterestCents += nonNegativeIntOrZero(slip?.box12ExemptInterestDividendsCents);

      if (nonNegativeIntOrZero(slip?.box7ForeignTaxPaidCents) > 0) {
        if (!isIsoCountryCode(slip?.foreignCountryCd)) {
          missingInputs.push({
            pointer: `/income/dividends1099/${i}/foreignCountryCd`,
            formId: 'F1116',
            sourceDocType: '1099_DIV',
            boxRef: '1099-DIV Box 8 Country',
            required: true,
            reason: 'ISO-2 foreignCountryCd is required when 1099-DIV Box 7 foreign tax paid > 0.',
            dependsOnPointers: [`/income/dividends1099/${i}/box7ForeignTaxPaidCents`],
            authorityRef: f1116Auth,
          });
        }
      }
    });
  } else if (signals?.hasInterestOrDividends === true && intList.length === 0) {
    const divAuth = makeFormLineAuthority(
      taxYear,
      'IRC § 61(a)(7); Form 1040 Line 3b',
      'Form 1040 Line 3b',
      'form1040'
    );
    missingInputs.push(
      {
        pointer: '/income/dividends1099/0/payer_ref',
        formId: 'F1040',
        sourceDocType: '1099_DIV',
        boxRef: '1099-DIV Payer Ref',
        required: false,
        reason: 'Optional 1099-DIV payer_ref if dividend slips also exist.',
        authorityRef: schBAuth,
      },
      {
        pointer: '/income/dividends1099/0/box1aOrdinaryDividendsCents',
        formId: 'F1040',
        sourceDocType: '1099_DIV',
        boxRef: '1099-DIV Box 1a',
        required: false,
        reason: 'Optional 1099-DIV Box 1a ordinary dividends if dividend slips also exist.',
        authorityRef: divAuth,
      }
    );
  } else {
    prunedBranches.push({
      branchId: 'income_dividends1099',
      prunedPointers: ['/income/dividends1099'],
      reason: 'No Form 1099-DIV slips present and interest/dividend discovery is satisfied or inactive.',
      authorityRef: f1040Auth,
    });
  }

  // 3. Deductions & Draft Line 12f Charitable Branch
  const charitableEnabled = ruleset.nonItemizerCharitableCap.enabled.value;
  const deductionMethod = deductions?.method;
  const charitableCents = nonNegativeIntOrZero(
    deductions?.nonItemizerCashCharitableContributionsCents
  );

  if (deductionMethod === 'ITEMIZED') {
    prunedBranches.push({
      branchId: 'deductions_line12f_charitable',
      prunedPointers: [
        '/deductions/nonItemizerCashCharitableContributionsCents',
        '/deductions/qualifyingPublicCharityCashOnlyAttested',
      ],
      reason: 'Non-itemizer Line 12f charitable deduction is unavailable when deductions.method is ITEMIZED.',
      authorityRef: ruleset.nonItemizerCharitableCap.enabled.authority,
    });
  } else if (!charitableEnabled) {
    prunedBranches.push({
      branchId: 'deductions_line12f_charitable',
      prunedPointers: [
        '/deductions/nonItemizerCashCharitableContributionsCents',
        '/deductions/qualifyingPublicCharityCashOnlyAttested',
      ],
      reason: `IRC § 170(p) non-itemizer charitable deduction is disabled for TY ${taxYear}.`,
      authorityRef: ruleset.nonItemizerCharitableCap.enabled.authority,
    });
  } else if (charitableCents > 0) {
    if (deductions?.qualifyingPublicCharityCashOnlyAttested !== true) {
      missingInputs.push({
        pointer: '/deductions/qualifyingPublicCharityCashOnlyAttested',
        formId: 'F1040',
        sourceDocType: 'CHARITABLE_RECEIPT',
        required: true,
        reason:
          'IRC § 170(p) attestation confirming cash gifts solely to qualifying § 170(b)(1)(A) public charities is required when nonItemizerCashCharitableContributionsCents > 0.',
        dependsOnPointers: ['/deductions/nonItemizerCashCharitableContributionsCents'],
        authorityRef: ruleset.nonItemizerCharitableCap.enabled.authority,
      });
    }
  } else if (signals?.hasNonItemizerCashCharitableContributions === true) {
    missingInputs.push(
      {
        pointer: '/deductions/nonItemizerCashCharitableContributionsCents',
        formId: 'F1040',
        sourceDocType: 'CHARITABLE_RECEIPT',
        required: true,
        reason: 'Non-itemizer cash charitable contribution amount in cents is required when signaled.',
        authorityRef: ruleset.nonItemizerCharitableCap.enabled.authority,
      },
      {
        pointer: '/deductions/qualifyingPublicCharityCashOnlyAttested',
        formId: 'F1040',
        sourceDocType: 'CHARITABLE_RECEIPT',
        required: true,
        reason: 'Qualifying public-charity cash-only attestation is required for Draft Line 12f.',
        dependsOnPointers: ['/deductions/nonItemizerCashCharitableContributionsCents'],
        authorityRef: ruleset.nonItemizerCharitableCap.enabled.authority,
      }
    );
  } else {
    prunedBranches.push({
      branchId: 'deductions_line12f_attestation',
      prunedPointers: ['/deductions/qualifyingPublicCharityCashOnlyAttested'],
      reason: 'Line 12f public-charity attestation pruned because non-itemizer cash charitable contributions are 0.',
      authorityRef: ruleset.nonItemizerCharitableCap.enabled.authority,
    });
  }

  // 4. Schedule B Part III Foreign Account / Trust Branch
  const schBThresholdCents =
    ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value * 100;
  const maxForeignAccountCents = nonNegativeIntOrZero(
    scheduleB?.maxAggregateForeignAccountValueCents
  );
  const hasForeignAccountsInReturn =
    scheduleB?.hasForeignAccounts === true ||
    scheduleB?.fbarFilingRequiredInd === true ||
    maxForeignAccountCents > 0 ||
    asArray(scheduleB?.foreignAccountCountryCds).length > 0;
  const hasForeignAccountSignal =
    signals?.hasForeignFinancialAccounts === true ||
    (signals?.maxForeignAccountAggregateUsd ?? 0) > 0;
  const schBTriggered =
    taxableInterestCents > schBThresholdCents ||
    ordinaryDividendsCents > schBThresholdCents ||
    signals?.aggregateInterestOrDividendsOver1500Usd === true ||
    hasForeignAccountsInReturn ||
    hasForeignAccountSignal ||
    scheduleB?.hasForeignTrust === true ||
    signals?.hasForeignTrustOrLargeGift === true;

  if (hasForeignAccountsInReturn || hasForeignAccountSignal) {
    if (scheduleB?.hasForeignAccounts !== true) {
      missingInputs.push({
        pointer: '/scheduleB/hasForeignAccounts',
        formId: 'SCH_B',
        sourceDocType: 'FOREIGN_ACCOUNT_STATEMENT',
        required: true,
        reason: 'Schedule B Line 7a foreign account flag must be confirmed true when foreign account indicators exist.',
        authorityRef: getFormAuthority(taxYear, 'FINCEN_114'),
      });
    }

    const fbarRequired =
      scheduleB?.fbarFilingRequiredInd === true ||
      maxForeignAccountCents > 1_000_000 ||
      (signals?.maxForeignAccountAggregateUsd ?? 0) > 10_000;

    if (fbarRequired && asArray(scheduleB?.foreignAccountCountryCds).length === 0) {
      missingInputs.push({
        pointer: '/scheduleB/foreignAccountCountryCds',
        formId: 'SCH_B',
        sourceDocType: 'FOREIGN_ACCOUNT_STATEMENT',
        required: true,
        reason: 'Schedule B Line 7b ISO-2 foreignAccountCountryCds are required when FBAR filing threshold is met.',
        authorityRef: getFormAuthority(taxYear, 'FINCEN_114'),
      });
    }
  } else if (!schBTriggered) {
    prunedBranches.push({
      branchId: 'schedule_b_part_iii',
      prunedPointers: [
        '/scheduleB/hasForeignAccounts',
        '/scheduleB/fbarFilingRequiredInd',
        '/scheduleB/foreignAccountCountryCds',
        '/scheduleB/hasForeignTrust',
        '/scheduleB/maxAggregateForeignAccountValueCents',
      ],
      reason: `Schedule B / Part III pruned (interest <= $${ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value}, dividends <= $${ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value}, no foreign accounts or trusts).`,
      authorityRef: schBAuth,
    });
  }

  // 5. Kiddie Tax Fact-Graph Branch
  const unearnedIncomeCents =
    taxableInterestCents + ordinaryDividendsCents + capitalGainDistributionsCents;
  const kiddieThresholdCents =
    ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.value * 100;
  const effectiveAgeBand: AgeBand | undefined = hasValidTaxpayerAgeBand
    ? (header!.taxpayerAgeBand as AgeBand)
    : signals?.ageBand;
  const effectiveSpouseAgeBand: AgeBand | undefined = isAgeBand(header?.spouseAgeBand)
    ? (header!.spouseAgeBand as AgeBand)
    : signals?.spouseAgeBand;
  const isStudent =
    typeof header?.isFullTimeStudent === 'boolean'
      ? header.isFullTimeStudent
      : signals?.isFullTimeStudent === true;
  const isKiddieAgeCandidate =
    effectiveAgeBand === 'under_19' || (effectiveAgeBand === '19_to_23' && isStudent);
  const unearnedExceedsKiddie =
    unearnedIncomeCents > kiddieThresholdCents ||
    signals?.hasUnearnedIncomeOverKiddieThreshold === true ||
    (signals?.unearnedIncomeUsd ?? 0) * 100 > kiddieThresholdCents;

  if (effectiveFilingStatus !== 'MFJ' && isKiddieAgeCandidate && unearnedExceedsKiddie) {
    if (typeof header?.hasLivingParent !== 'boolean') {
      missingInputs.push({
        pointer: '/header/hasLivingParent',
        formId: 'F8615',
        required: true,
        reason: `IRC § 1(g) requires confirming whether a parent is alive when unearned income exceeds $${ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.value}.`,
        dependsOnPointers: ['/header/taxpayerAgeBand'],
        authorityRef: ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.authority,
      });
    }

    if (
      effectiveAgeBand === '19_to_23' &&
      typeof header?.earnedIncomeExceedsHalfSupport !== 'boolean'
    ) {
      missingInputs.push({
        pointer: '/header/earnedIncomeExceedsHalfSupport',
        formId: 'F8615',
        required: true,
        reason: 'Full-time students aged 19–23 with unearned income above the Kiddie Tax threshold must confirm whether earned income exceeds half of support.',
        dependsOnPointers: ['/header/taxpayerAgeBand', '/header/isFullTimeStudent'],
        authorityRef: ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.authority,
      });
    }
  } else {
    prunedBranches.push({
      branchId: 'kiddie_tax_facts',
      prunedPointers: ['/header/hasLivingParent', '/header/earnedIncomeExceedsHalfSupport'],
      reason: 'Kiddie Tax (Form 8615) parent and support questions pruned based on ageBand, filingStatus, or unearned income.',
      authorityRef: ruleset.scopeGates.kiddieTaxUnearnedIncomeThresholdDollars.authority,
    });
  }

  // 6. Active Closed-World Hard-Stop Detection across partialReturn + optional signals
  if (
    header?.residencyStatus === 'NRA' ||
    header?.residencyStatus === 'DUAL_STATUS' ||
    scopeTriggers?.isDualStatusYear === true ||
    scopeTriggers?.hasForm8840Or8843Or8854 === true
  ) {
    blockedSet.add('ERR_1040NR_OR_DUAL_STATUS');
  }

  const pficCeilingCents = effectiveFilingStatus === 'MFJ' ? 5_000_000 : 2_500_000;
  const aggPficCents = nonNegativeIntOrZero(scopeTriggers?.aggregatePficValueCents);
  if (
    scopeTriggers?.hasPficSaleOrDistribution === true ||
    scopeTriggers?.hasActivePficQefOrMtmElection === true ||
    (scopeTriggers?.ownsForeignPooledFundPfic === true && aggPficCents > pficCeilingCents)
  ) {
    blockedSet.add('ERR_PFIC_8621_REQUIRED');
  }

  if (
    scheduleB?.hasForeignTrust === true ||
    scopeTriggers?.ownsForeignCorp10PctPlus === true ||
    scopeTriggers?.ownsForeignPartnership10PctOr100k === true ||
    scopeTriggers?.foreignGiftExceedsThreshold === true
  ) {
    blockedSet.add('ERR_INTL_ENTITY_OR_GIFT');
  }

  const hasLivingParentResolved =
    typeof header?.hasLivingParent === 'boolean'
      ? header.hasLivingParent
      : signals?.hasLivingParent === true;
  const halfSupportDisqualified =
    effectiveAgeBand === 'under_19' ||
    (effectiveAgeBand === '19_to_23' &&
      isStudent &&
      (header?.earnedIncomeExceedsHalfSupport === false ||
        (header?.earnedIncomeExceedsHalfSupport === undefined &&
          signals?.earnedIncomeExceedsHalfSupport === false)));

  if (
    scopeTriggers?.electsForm8814 === true ||
    (effectiveFilingStatus !== 'MFJ' &&
      unearnedExceedsKiddie &&
      hasLivingParentResolved &&
      halfSupportDisqualified)
  ) {
    blockedSet.add('ERR_KIDDIE_TAX_UNSUPPORTED');
  }

  // EITC gate directly from partialReturn figures
  const canBeClaimed =
    header?.canBeClaimedAsDependent === true || signals?.canBeClaimedAsDependent === true;
  const claims2555 =
    scopeTriggers?.claimsForm2555Feie === true || asArray(partialReturn.form2555).length > 0;
  const agiApproxCents =
    totalW2WagesCents +
    taxableInterestCents +
    ordinaryDividendsCents +
    capitalGainDistributionsCents;
  const investmentIncomeCents =
    taxableInterestCents +
    taxExemptInterestCents +
    ordinaryDividendsCents +
    capitalGainDistributionsCents;

  if (
    scopeTriggers?.hasPriorEitcDisallowanceForm8862 === true ||
    scopeTriggers?.electsCombatPayForEitc === true ||
    signals?.hasPriorEitcDisallowanceForm8862 === true ||
    signals?.electsCombatPayForEitc === true
  ) {
    blockedSet.add('ERR_EIC_ELIGIBLE_UNSUPPORTED');
  }
  void effectiveFilingStatus;
  void effectiveAgeBand;
  void effectiveSpouseAgeBand;
  void canBeClaimed;
  void claims2555;
  void agiApproxCents;
  void investmentIncomeCents;
  void totalW2WagesCents;

  const creditsRec = asRecord(partialReturn.credits);
  const acaRec = asRecord(creditsRec?.aca8962);
  if (
    scopeTriggers?.hasForm8962SharedPolicyAllocation === true ||
    scopeTriggers?.electsForm8962MarriageAltCalc === true ||
    acaRec?.hasSharedPolicyAllocationPartIVInd === true ||
    acaRec?.electsYearOfMarriageAltCalcPartVInd === true ||
    signals?.hasForm8962SharedPolicyAllocation === true ||
    signals?.electsForm8962MarriageAltCalc === true
  ) {
    blockedSet.add('ERR_ACA_8962_UNSUPPORTED');
  }

  if (
    scopeTriggers?.hasForm4137UnreportedTips === true ||
    scopeTriggers?.hasSchedule1APossessionExclusion === true
  ) {
    blockedSet.add('ERR_OBBBA_SCH1A_UNSUPPORTED');
  }

  const complexTriggerKeys = [
    'hasForm8833TreatyPosition',
    'hasScheduleFOrH',
    'hasForm3800GeneralBusinessCredit',
    'hasSocialSecurityLumpSumElection',
    'hasForm6781Sec1256Contracts',
    'hasForm6252InstallmentSale',
    'hasPriorYearNolCarryover',
    'hasForm8839AdoptionCredit',
    'hasForm2210UnderpaymentPenalty',
    'hasOtherUnsupportedTaxFormOrCredit',
  ] as const;

  for (const key of complexTriggerKeys) {
    if (scopeTriggers?.[key] === true) {
      blockedSet.add('ERR_UNSUPPORTED_COMPLEX_FORM');
      break;
    }
  }
  if (
    signals?.hasForm6781Sec1256Contracts === true ||
    signals?.hasForm6252InstallmentSale === true ||
    signals?.hasPriorYearNolCarryover === true ||
    signals?.hasForm8839AdoptionCredit === true ||
    signals?.hasForm2210UnderpaymentPenalty === true ||
    signals?.hasOtherUnsupportedTaxFormOrCredit === true
  ) {
    blockedSet.add('ERR_UNSUPPORTED_COMPLEX_FORM');
  }

  // Wave 7: Forms 3921, 8801, 4952, 8283, and 4547 missing-input prompts
  const isoList = asArray(income?.isoExercises);
  if (
    (scopeTriggers?.hasForm3921IsoExercise === true || signals?.hasIsoExercise3921 === true) &&
    isoList.length === 0
  ) {
    missingInputs.push({
      pointer: '/income/isoExercises',
      required: true,
      formId: 'F3921',
      sourceDocType: 'FORM_3921',
      boxRef: 'Form 3921 Boxes 1–5',
      reason: 'Form 3921 ISO exercise/disposition entries are required when hasForm3921IsoExercise is true.',
      authorityRef: getFormAuthority(taxYear, 'F3921'),
    });
  }
  if (
    (scopeTriggers?.hasForm8801PriorYearAmtCredit === true ||
      signals?.hasForm8801PriorYearAmtCredit === true) &&
    partialReturn.form8801 === undefined
  ) {
    missingInputs.push({
      pointer: '/form8801',
      required: true,
      formId: 'F8801',
      reason: 'Form 8801 prior-year AMT paid / credit carryforward inputs are required when claiming MTC.',
      authorityRef: getFormAuthority(taxYear, 'F8801'),
    });
  }
  const itemizedRecFor4952 = asRecord(deductions?.itemized);
  if (
    signals?.hasForm4952InvestmentInterest === true &&
    partialReturn.investmentInterest4952 === undefined &&
    !isNonNegativeInt(itemizedRecFor4952?.investmentInterestCents)
  ) {
    missingInputs.push({
      pointer: '/investmentInterest4952',
      required: true,
      formId: 'F4952',
      reason: 'Form 4952 investment interest expense or prior-year disallowed carryforward inputs are required.',
      authorityRef: getFormAuthority(taxYear, 'F4952'),
    });
  }
  const gifts8283List = asArray(partialReturn.noncashCharity8283);
  if (
    (scopeTriggers?.hasNoncashCharityOver500Form8283 === true ||
      signals?.hasNoncashCharityOver500Form8283 === true) &&
    gifts8283List.length === 0
  ) {
    missingInputs.push({
      pointer: '/noncashCharity8283',
      required: true,
      formId: 'F8283',
      sourceDocType: 'CHARITABLE_RECEIPT',
      reason: 'Noncash charitable contributions over $500 require itemized Form 8283 entries in noncashCharity8283[].',
      authorityRef: getFormAuthority(taxYear, 'F8283'),
    });
  }
  const trumpAccountsList = asArray(partialReturn.trumpAccounts4547);
  if (signals?.hasForm4547TrumpAccount === true && trumpAccountsList.length === 0) {
    missingInputs.push({
      pointer: '/trumpAccounts4547',
      required: true,
      formId: 'F4547',
      reason: 'Form 4547 Trump Account election records are required when hasForm4547TrumpAccount is true.',
      authorityRef: getFormAuthority(taxYear, 'F4547'),
    });
  }

  // Wave 6: Schedule K-1 (1065 / 1120-S / 1041) missing-input checks & narrow exotic hard-blocks
  const k1List = asArray(income?.scheduleK1);
  const k1Auth = getFormAuthority(taxYear, 'SCH_K1');
  if (
    (scopeTriggers?.hasScheduleK1 === true || signals?.hasScheduleK1 === true) &&
    k1List.length === 0
  ) {
    missingInputs.push({
      pointer: '/income/scheduleK1',
      required: true,
      formId: 'SCH_K1',
      sourceDocType: 'SCHEDULE_K1',
      boxRef: 'Schedule K-1 (1065 / 1120-S / 1041)',
      reason: 'At least one Schedule K-1 entry is required when hasScheduleK1 is true.',
      authorityRef: k1Auth,
    });
  }
  if (
    signals?.hasScheduleK1ExoticEdgeCase === true ||
    signals?.hasScheduleK1UnsupportedOtherCodes === true
  ) {
    blockedSet.add('ERR_UNSUPPORTED_COMPLEX_FORM');
  }
  k1List.forEach((rawK1, i) => {
    const k1 = asRecord(rawK1);
    if (!isOpaqueRef(k1?.k1_ref)) {
      missingInputs.push({
        pointer: `/income/scheduleK1/${i}/k1_ref`,
        required: true,
        formId: 'SCH_K1',
        sourceDocType: 'SCHEDULE_K1',
        boxRef: 'Schedule K-1 Ref',
        reason: 'Opaque k1_ref is required to uniquely identify each Schedule K-1.',
        authorityRef: k1Auth,
      });
    }
    if (typeof k1?.entityType !== 'string') {
      missingInputs.push({
        pointer: `/income/scheduleK1/${i}/entityType`,
        required: true,
        formId: 'SCH_K1',
        sourceDocType: 'SCHEDULE_K1',
        boxRef: 'Schedule K-1 Form Type',
        reason: 'entityType (PARTNERSHIP_1065, SCORP_1120S, or ESTATE_TRUST_1041) is required.',
        authorityRef: k1Auth,
      });
    }
    if (
      nonNegativeIntOrZero(k1?.foreignTaxesPaidCents) > 0 &&
      !isIsoCountryCode(k1?.foreignCountryCd)
    ) {
      missingInputs.push({
        pointer: `/income/scheduleK1/${i}/foreignCountryCd`,
        required: true,
        formId: 'F1116',
        sourceDocType: 'SCHEDULE_K1',
        boxRef: 'K-1 Foreign Country',
        reason: 'ISO-2 foreignCountryCd is required when Schedule K-1 foreignTaxesPaidCents > 0.',
        dependsOnPointers: [`/income/scheduleK1/${i}/foreignTaxesPaidCents`],
        authorityRef: f1116Auth,
      });
    }
    if (
      k1?.hasSec754ElectionInd === true ||
      k1?.hasComplexForm6198AtRiskInd === true ||
      k1?.hasScheduleK3GiltiOrSubpartFInd === true ||
      k1?.hasUnsupportedK1OtherCodesInd === true
    ) {
      blockedSet.add('ERR_UNSUPPORTED_COMPLEX_FORM');
    }
    if (k1?.hasForm8865ForeignPartnershipInd === true) {
      blockedSet.add('ERR_INTL_ENTITY_OR_GIFT');
    }
  });

  // Wave 5: Form 4562, Form 8829, and Form 4797 missing-input checks
  const dep4562Rec = asRecord(partialReturn.depreciation4562);
  if (
    (scopeTriggers?.hasForm4562Depreciation === true || signals?.hasForm4562Depreciation === true) &&
    asArray(dep4562Rec?.assets).length === 0 &&
    nonNegativeIntOrZero(dep4562Rec?.priorYearSection179CarryoverCents) === 0 &&
    nonNegativeIntOrZero(dep4562Rec?.priorYearMacrsContinuingCents) === 0
  ) {
    missingInputs.push({
      pointer: '/depreciation4562/assets',
      required: true,
      formId: 'F4562',
      boxRef: 'Form 4562 Parts I–V',
      reason: 'Depreciable asset records (or prior-year § 179/MACRS carryovers) are required to compute Form 4562.',
      authorityRef: ruleset.capabilityManifest.forms.F4562.authority,
    });
  }

  if (
    (scopeTriggers?.hasForm8829HomeOffice === true || signals?.hasForm8829HomeOffice === true) &&
    asArray(partialReturn.homeOffice8829).length === 0
  ) {
    missingInputs.push({
      pointer: '/homeOffice8829',
      required: true,
      formId: 'F8829',
      boxRef: 'Form 8829 Parts I–IV',
      reason: 'Actual home office square footage and expense records are required to compute Form 8829.',
      authorityRef: ruleset.capabilityManifest.forms.F8829.authority,
    });
  }

  const sales4797Rec = asRecord(partialReturn.businessPropertySales4797);
  if (
    (scopeTriggers?.hasForm4797BusinessPropertySale === true ||
      signals?.hasForm4797BusinessPropertySale === true) &&
    asArray(sales4797Rec?.dispositions).length === 0
  ) {
    missingInputs.push({
      pointer: '/businessPropertySales4797/dispositions',
      required: true,
      formId: 'F4797',
      boxRef: 'Form 4797 Parts I–III',
      reason: 'Business property disposition details are required to compute Form 4797.',
      authorityRef: ruleset.capabilityManifest.forms.F4797.authority,
    });
  }

  // Wave 4: Form 8962 / 1095-A, Form 2441, Form 8863, and Form 5329 missing-input checks
  const active1095As = asArray(acaRec?.form1095A).filter(
    (item) => asRecord(item)?.isVoidInd !== true
  );
  if (
    (scopeTriggers?.hasForm1095A === true ||
      scopeTriggers?.receivedMarketplaceAptc === true ||
      scopeTriggers?.claimsPremiumTaxCredit === true ||
      signals?.hasMarketplaceCoverage1095A === true ||
      signals?.hasForm1095A === true) &&
    active1095As.length === 0
  ) {
    missingInputs.push({
      pointer: '/credits/aca8962/form1095A',
      required: true,
      formId: 'F8962',
      sourceDocType: '1095_A',
      boxRef: 'Form 1095-A Part III',
      reason: 'Active Form 1095-A statement data is required for Form 8962 Premium Tax Credit reconciliation.',
      authorityRef: ruleset.acaPtc8962.enforce400FplCliff.authority,
    });
  }

  const childCareRec = asRecord(creditsRec?.childCare2441);
  const hasAnyBox10Dcap = w2List.some(
    (slip) => nonNegativeIntOrZero(asRecord(slip)?.box10DependentCareBenefitsCents) > 0
  );
  if (
    (scopeTriggers?.hasForm2441ChildCareCredit === true ||
      hasAnyBox10Dcap ||
      signals?.hasForm2441ChildCare === true ||
      signals?.hasW2Box10Dcap === true) &&
    asArray(childCareRec?.qualifyingPersons).length === 0
  ) {
    missingInputs.push({
      pointer: '/credits/childCare2441/qualifyingPersons',
      required: true,
      formId: 'F2441',
      boxRef: 'Form 2441 Part II / Part III',
      reason: 'Qualifying person care expenses are required to claim the Form 2441 credit or substantiate W-2 Box 10 DCAP exclusion.',
      authorityRef: ruleset.childCare2441.dcapMaxExclusionDollars.authority,
    });
  }

  const educationRec = asRecord(creditsRec?.education8863);
  if (
    (scopeTriggers?.hasForm8863EducationCredits === true ||
      signals?.hasForm1098TEducation === true ||
      signals?.claimsEducationCredits8863 === true) &&
    asArray(educationRec?.students).length === 0
  ) {
    missingInputs.push({
      pointer: '/credits/education8863/students',
      required: true,
      formId: 'F8863',
      sourceDocType: '1098_T',
      boxRef: 'Form 1098-T / Form 8863 Part III',
      reason: 'Student credit entries and Form 1098-T tuition statement data are required to compute Form 8863 (AOTC / LLC).',
      authorityRef: ruleset.education8863.aotcMaxPerStudentDollars.authority,
    });
  }

  if (
    (scopeTriggers?.hasForm5329AdditionalTax === true ||
      signals?.hasForm5329AdditionalTax === true ||
      signals?.hasMissedRmd === true) &&
    partialReturn.form5329 === undefined
  ) {
    missingInputs.push({
      pointer: '/form5329',
      required: true,
      formId: 'F5329',
      boxRef: 'Form 5329 Parts I, III, IV, VII, IX',
      reason: 'Form 5329 input details (early distributions, excess contributions, or missed RMD) are required to compute Schedule 2 Line 8 additional taxes.',
      authorityRef: ruleset.additionalTaxes5329.earlyDistributionStandardRateBps.authority,
    });
  }

  // Wave 3: 1099-G, W-2G, 1098-E, and Traditional IRA missing-input checks
  asArray(income?.form1099G).forEach((rawSlip, i) => {
    const slip = asRecord(rawSlip);
    if (!isOpaqueRef(slip?.payer_ref)) {
      missingInputs.push({
        pointer: `/income/form1099G/${i}/payer_ref`,
        required: true,
        formId: 'SCH_1',
        sourceDocType: '1099_G',
        boxRef: '1099-G Payer Ref',
        reason: 'Opaque payer_ref is required for each Form 1099-G statement.',
        authorityRef: f1040Auth,
      });
    }
  });
  asArray(income?.gamblingW2G).forEach((rawSlip, i) => {
    const slip = asRecord(rawSlip);
    if (!isOpaqueRef(slip?.payer_ref)) {
      missingInputs.push({
        pointer: `/income/gamblingW2G/${i}/payer_ref`,
        required: true,
        formId: 'SCH_1',
        sourceDocType: 'W2_G',
        boxRef: 'W-2G Payer Ref',
        reason: 'Opaque payer_ref is required for each Form W-2G statement.',
        authorityRef: f1040Auth,
      });
    }
  });
  const wave3Adjustments = asRecord(partialReturn.adjustments);
  asArray(wave3Adjustments?.studentLoanInterest1098E).forEach((rawSlip, i) => {
    const slip = asRecord(rawSlip);
    if (!isOpaqueRef(slip?.lender_ref)) {
      missingInputs.push({
        pointer: `/adjustments/studentLoanInterest1098E/${i}/lender_ref`,
        required: true,
        formId: 'SCH_1',
        sourceDocType: '1098_E',
        boxRef: '1098-E Lender Ref',
        reason: 'Opaque lender_ref is required for each Form 1098-E statement.',
        authorityRef: ruleset.schedule1Common.studentLoanInterest.maxDeductionDollars.authority,
      });
    }
  });
  const tradIraList = asArray(wave3Adjustments?.traditionalIra);
  if (
    effectiveFilingStatus === 'MFJ' &&
    tradIraList.some((raw) => asRecord(raw)?.owner === 'SPOUSE') &&
    !header?.spouseAgeBand
  ) {
    missingInputs.push({
      pointer: '/header/spouseAgeBand',
      required: true,
      formId: 'SCH_1',
      reason: 'Spouse age band is required to determine the Traditional IRA age-50+ catch-up limit.',
      authorityRef: ruleset.schedule1Common.traditionalIra.singleOrHohOrMfsApartStartDollars.authority,
    });
  }
  tradIraList.forEach((raw, idx) => {
    const entry = asRecord(raw);
    const ownerBand =
      entry?.owner === 'SPOUSE' ? header?.spouseAgeBand : header?.taxpayerAgeBand;
    if (ownerBand === '24_to_54' && typeof entry?.age50OrOlderInd !== 'boolean') {
      missingInputs.push({
        pointer: `/adjustments/traditionalIra/${idx}/age50OrOlderInd`,
        required: false,
        formId: 'SCH_1',
        reason: 'Confirm age 50+ status within the 24_to_54 age band to apply the IRA catch-up contribution limit.',
        authorityRef: ruleset.form8606.iraCatchUpAge50Dollars.authority,
      });
    }
  });

  // Wave 1: SSA-1099 / RRB-1099 validation & lump-sum election hard-stop
  const ssa1099List = asArray(income?.ssa1099);
  ssa1099List.forEach((rawSlip, i) => {
    const slip = asRecord(rawSlip);
    if (slip?.electsLumpSumPriorYearInd === true) {
      blockedSet.add('ERR_UNSUPPORTED_COMPLEX_FORM');
    }
    if (!isOpaqueRef(slip?.ssa1099_ref)) {
      missingInputs.push({
        pointer: `/income/ssa1099/${i}/ssa1099_ref`,
        required: true,
        formId: 'F1040',
        sourceDocType: 'SSA_1099',
        boxRef: 'SSA-1099 Statement Ref',
        reason: 'Opaque ssa1099_ref identifier is required for each SSA-1099 / RRB-1099 statement.',
        authorityRef: f1040Auth,
      });
    }
    if (
      typeof slip?.box5NetBenefitsCents !== 'number' ||
      !Number.isSafeInteger(slip.box5NetBenefitsCents)
    ) {
      missingInputs.push({
        pointer: `/income/ssa1099/${i}/box5NetBenefitsCents`,
        required: true,
        formId: 'F1040',
        sourceDocType: 'SSA_1099',
        boxRef: 'SSA-1099 Box 5',
        reason: 'Net Social Security benefits (Box 5 in integer cents, may be negative) are required for Form 1040 Lines 6a/6b.',
        authorityRef: ruleset.socialSecurity.baseAmountSingleOrHohOrQssOrMfsApartDollars.authority,
      });
    }
  });
  if (
    effectiveFilingStatus === 'MFS' &&
    (ssa1099List.length > 0 || signals?.hasSocialSecurityBenefits === true) &&
    typeof header?.mfsLivedApartAllYearInd !== 'boolean' &&
    typeof asRecord(partialReturn.passiveActivity)?.mfsLivedApartAllYearInd !== 'boolean'
  ) {
    missingInputs.push({
      pointer: '/header/mfsLivedApartAllYearInd',
      required: true,
      formId: 'F1040',
      sourceDocType: 'SSA_1099',
      boxRef: 'MFS Lived Apart All Year',
      reason: 'Determines whether IRC § 86 uses the $25,000 base amount (lived apart all year) or $0 base amount (lived together) on MFS returns with Social Security benefits.',
      authorityRef: ruleset.socialSecurity.baseAmountMfsLivedTogetherDollars.authority,
    });
  }

  // Merge Wave 2 Tier 1 + Wave 3 Tier 2 + Wave 4 Tier 3 branch-pruned missing inputs
  const sePlan = getTier1SeQbiCreditsMissingInputs(partialReturn, signals);
  const obbbaPlan = getObbbaItemizedMissingInputs(partialReturn, signals);
  const investPlan = getInvestmentMissingInputs(partialReturn, signals);
  const tier2RentalsPlan = getTier2RentalsPalMissingInputs(partialReturn, signals);
  const tier2SurtaxesPlan = getTier2SurtaxesAmtMissingInputs(partialReturn, signals);
  const tier3FeiePlan = getTier3Feie2555MissingInputs(partialReturn, signals);
  const tier3FtcPlan = getTier3Ftc1116MissingInputs(partialReturn, signals);
  const tier3Form8938And8606Plan = getTier3Form8938And8606MissingInputs(partialReturn, signals);

  for (const code of [
    ...obbbaPlan.activeBlockedCodes,
    ...tier2RentalsPlan.activeBlockedCodes,
    ...tier2SurtaxesPlan.activeBlockedCodes,
    ...tier3FeiePlan.activeBlockedCodes,
    ...tier3FtcPlan.activeBlockedCodes,
    ...tier3Form8938And8606Plan.activeBlockedCodes,
  ]) {
    blockedSet.add(code);
  }

  if (signals !== undefined) {
    const assessment = assessIntake(signals, taxYear);
    for (const notice of assessment.blockedForms) {
      blockedSet.add(notice.lintCode);
    }
  }

  const seenMissingPointers = new Set(missingInputs.map((item) => item.pointer));
  for (const item of [
    ...sePlan.missingInputs,
    ...obbbaPlan.missingInputs,
    ...investPlan.missingInputs,
    ...tier2RentalsPlan.missingInputs,
    ...tier2SurtaxesPlan.missingInputs,
    ...tier3FeiePlan.missingInputs,
    ...tier3FtcPlan.missingInputs,
    ...tier3Form8938And8606Plan.missingInputs,
  ]) {
    if (!seenMissingPointers.has(item.pointer)) {
      seenMissingPointers.add(item.pointer);
      missingInputs.push(item);
    }
  }

  const seenBranchIds = new Set(prunedBranches.map((branch) => branch.branchId));
  for (const branch of [
    ...sePlan.prunedBranches,
    ...obbbaPlan.prunedBranches,
    ...investPlan.prunedBranches,
    ...tier2RentalsPlan.prunedBranches,
    ...tier2SurtaxesPlan.prunedBranches,
    ...tier3FeiePlan.prunedBranches,
    ...tier3FtcPlan.prunedBranches,
    ...tier3Form8938And8606Plan.prunedBranches,
  ]) {
    if (!seenBranchIds.has(branch.branchId)) {
      seenBranchIds.add(branch.branchId);
      prunedBranches.push(branch);
    }
  }

  const activeBlockedCodes = HARD_STOP_LINT_CODES.filter((code) => blockedSet.has(code));

  // 7. Resolved Tier 0 + Tier 1 + Tier 2 Forms
  const resolvedFormSet = new Set<FormId>();
  if (!blockedSet.has('ERR_1040NR_OR_DUAL_STATUS')) {
    resolvedFormSet.add('F1040');
  }
  if (schBTriggered) {
    resolvedFormSet.add('SCH_B');
  }

  const maxOasdiCents = ruleset.payroll.oasdiMaxEmployeeWithholdingCents.value;
  let hasMultiEmployerExcessSs = false;
  if (ssWithheldByEmployer.size >= 2) {
    let totalSsWithheld = 0;
    for (const amt of ssWithheldByEmployer.values()) {
      totalSsWithheld += amt;
    }
    if (totalSsWithheld > maxOasdiCents && totalSsWagesAndTipsCents >= 0) {
      hasMultiEmployerExcessSs = true;
    }
  }

  if (
    nonNegativeIntOrZero(payments?.extensionPaymentCents) > 0 ||
    signals?.hasExtensionPayment === true ||
    hasMultiEmployerExcessSs ||
    signals?.hasMultipleW2Employers === true
  ) {
    resolvedFormSet.add('SCH_3');
  } else {
    prunedBranches.push({
      branchId: 'schedule_3_payments',
      prunedPointers: ['/payments/extensionPaymentCents'],
      reason: 'Schedule 3 inactive (no extension payment and no multi-employer excess OASDI withholding).',
      authorityRef: sch3Auth,
    });
  }

  for (const formId of [
    ...obbbaPlan.resolvedForms,
    ...investPlan.resolvedForms,
    ...tier2RentalsPlan.resolvedForms,
    ...tier2SurtaxesPlan.resolvedForms,
    ...tier3FeiePlan.resolvedForms,
    ...tier3FtcPlan.resolvedForms,
    ...tier3Form8938And8606Plan.resolvedForms,
  ]) {
    if (formId === 'F1040' && blockedSet.has('ERR_1040NR_OR_DUAL_STATUS')) {
      continue;
    }
    resolvedFormSet.add(formId);
  }

  const schCList = asArray(income?.scheduleC);
  const dependentsList = asArray(partialReturn.dependents);
  const adjustments = asRecord(partialReturn.adjustments);
  const hsaList = asArray(adjustments?.hsa);
  const hasW2Box12W = w2List.some((rawSlip) =>
    asArray(asRecord(rawSlip)?.box12).some((rawEntry) => {
      const code = asRecord(rawEntry)?.code;
      return typeof code === 'string' && code.trim().toUpperCase() === 'W';
    })
  );

  if (schCList.length > 0 || signals?.hasSelfEmploymentIncome === true) {
    resolvedFormSet.add('SCH_C');
    resolvedFormSet.add('SCH_SE');
    resolvedFormSet.add('SCH_1');
    resolvedFormSet.add('SCH_2');
    resolvedFormSet.add('F8995');
  }
  if (
    dependentsList.length > 0 ||
    signals?.hasQualifyingChildrenOrDependents === true ||
    (signals?.qualifyingChildrenCount ?? 0) > 0
  ) {
    resolvedFormSet.add('SCH_8812');
  }
  if (hsaList.length > 0 || signals?.hasHsaActivity === true || hasW2Box12W) {
    resolvedFormSet.add('F8889');
    resolvedFormSet.add('SCH_1');
  }
  if (
    !blockedSet.has('ERR_ACA_8962_UNSUPPORTED') &&
    (active1095As.length > 0 ||
      scopeTriggers?.hasForm1095A === true ||
      scopeTriggers?.receivedMarketplaceAptc === true ||
      scopeTriggers?.claimsPremiumTaxCredit === true ||
      signals?.hasMarketplaceCoverage1095A === true ||
      signals?.hasForm1095A === true)
  ) {
    resolvedFormSet.add('F8962');
  }
  if (
    childCareRec !== undefined ||
    hasAnyBox10Dcap ||
    scopeTriggers?.hasForm2441ChildCareCredit === true ||
    signals?.hasForm2441ChildCare === true ||
    signals?.hasW2Box10Dcap === true
  ) {
    resolvedFormSet.add('F2441');
  }
  if (
    educationRec !== undefined ||
    scopeTriggers?.hasForm8863EducationCredits === true ||
    signals?.hasForm1098TEducation === true ||
    signals?.claimsEducationCredits8863 === true
  ) {
    resolvedFormSet.add('F8863');
  }
  if (
    partialReturn.form5329 !== undefined ||
    scopeTriggers?.hasForm5329AdditionalTax === true ||
    signals?.hasForm5329AdditionalTax === true ||
    signals?.hasMissedRmd === true
  ) {
    resolvedFormSet.add('F5329');
    resolvedFormSet.add('SCH_2');
  }
  if (
    asArray(dep4562Rec?.assets).length > 0 ||
    nonNegativeIntOrZero(dep4562Rec?.priorYearSection179CarryoverCents) > 0 ||
    nonNegativeIntOrZero(dep4562Rec?.priorYearMacrsContinuingCents) > 0 ||
    scopeTriggers?.hasForm4562Depreciation === true ||
    signals?.hasForm4562Depreciation === true
  ) {
    resolvedFormSet.add('F4562');
  }
  if (
    asArray(partialReturn.homeOffice8829).length > 0 ||
    scopeTriggers?.hasForm8829HomeOffice === true ||
    signals?.hasForm8829HomeOffice === true
  ) {
    resolvedFormSet.add('F8829');
  }
  if (
    asArray(sales4797Rec?.dispositions).length > 0 ||
    scopeTriggers?.hasForm4797BusinessPropertySale === true ||
    signals?.hasForm4797BusinessPropertySale === true
  ) {
    resolvedFormSet.add('F4797');
    resolvedFormSet.add('SCH_1');
  }
  if (
    k1List.length > 0 ||
    scopeTriggers?.hasScheduleK1 === true ||
    signals?.hasScheduleK1 === true
  ) {
    resolvedFormSet.add('SCH_K1');
    resolvedFormSet.add('SCH_E');
    if (
      k1List.some((raw) => {
        const k1 = asRecord(raw);
        return (
          k1?.entityType === 'SCORP_1120S' &&
          isNonNegativeInt(k1?.stockOrOutsideBasisBeforeLossCents)
        );
      })
    ) {
      resolvedFormSet.add('F7203');
    }
  }
  if (
    isoList.length > 0 ||
    scopeTriggers?.hasForm3921IsoExercise === true ||
    signals?.hasIsoExercise3921 === true
  ) {
    resolvedFormSet.add('F3921');
    resolvedFormSet.add('F6251');
  }
  if (
    partialReturn.form8801 !== undefined ||
    scopeTriggers?.hasForm8801PriorYearAmtCredit === true ||
    signals?.hasForm8801PriorYearAmtCredit === true
  ) {
    resolvedFormSet.add('F8801');
    resolvedFormSet.add('SCH_3');
  }
  if (
    partialReturn.investmentInterest4952 !== undefined ||
    signals?.hasForm4952InvestmentInterest === true
  ) {
    resolvedFormSet.add('F4952');
    resolvedFormSet.add('SCH_A');
  }
  if (
    gifts8283List.length > 0 ||
    scopeTriggers?.hasNoncashCharityOver500Form8283 === true ||
    signals?.hasNoncashCharityOver500Form8283 === true
  ) {
    resolvedFormSet.add('F8283');
    resolvedFormSet.add('SCH_A');
  }
  if (trumpAccountsList.length > 0 || signals?.hasForm4547TrumpAccount === true) {
    resolvedFormSet.add('F4547');
  }

  const resolvedForms = [...resolvedFormSet];
  const hasRequiredMissing = missingInputs.some((item) => item.required);

  return {
    taxYear,
    isCompleteForCalculation: !hasRequiredMissing && activeBlockedCodes.length === 0,
    activeBlockedCodes,
    missingInputs,
    resolvedForms,
    prunedBranches,
  };
}
