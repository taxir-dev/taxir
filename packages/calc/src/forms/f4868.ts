import type {
  ComputedForm4868Tier2,
  RoundingMode,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addDollars,
  getRuleset,
  maxDollars,
  roundCentsToDollars,
  subDollars,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';
import { computeForm6251Tier2 } from './f6251.js';
import { computeForm8959Tier2 } from './f8959.js';
import { computeForm8960Tier2, computeTier2BaselineIncomeSnapshot } from './f8960.js';
import { computeSchedule8812Tier1 } from './sch-8812.js';
import { computeSchedule3Tier0 } from './schedule3.js';

/** Input parameters for `computeForm4868Tier2`. */
export interface Form4868Tier2Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly totalTaxLine24Dollars?: WholeDollars;
  readonly totalPaymentsExcludingExtensionDollars?: WholeDollars;
  readonly record?: AuditTraceRecorder;
}

/**
 * Computes Tier 2 Form 4868 Application for Automatic Extension of Time To File
 * U.S. Individual Income Tax Return:
 * - Line 4 (`estimatedTotalTaxDollars`): `extension4868.estimatedTotalTaxLiabilityCents`
 *   when explicitly supplied, or fallback to computed Form 1040 Line 24 total tax
 * - Line 5 (`totalPaymentsDollars`): total withholding (`25a–25c` incl. Form 8959 Line 24),
 *   estimated payments (`Line 26`), refundable ACTC (`Line 28`), and Schedule 3 Line 11
 *   multi-employer excess Social Security withholding (excluding Line 10 extension payment)
 * - Line 6 (`balanceDueDollars`): `max(0, estimatedTotalTaxDollars - totalPaymentsDollars)`
 * - Line 7 (`amountPayingWithExtensionDollars`): `extension4868.amountPaidWithExtensionCents`
 * - Line 8 (`outOfCountryOnDueDateInd`): automatic 2-month out-of-country extension indicator.
 */
export function computeForm4868Tier2(params: Form4868Tier2Params): ComputedForm4868Tier2 {
  const { input } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const ext = input.extension4868;

  const outOfCountryOnDueDateInd = Boolean(ext?.outOfCountryOnDueDateInd);
  const amountPayingWithExtensionDollars = roundCentsToDollars(
    ext?.amountPaidWithExtensionCents ?? ZERO_CENTS
  );
  const isAttached = Boolean(
    ext?.requestingExtensionInd ||
      outOfCountryOnDueDateInd ||
      amountPayingWithExtensionDollars > 0 ||
      ext?.estimatedTotalTaxLiabilityCents !== undefined
  );

  if (!isAttached) {
    return Object.freeze({
      isAttached: false,
      estimatedTotalTaxDollars: ZERO_DOLLARS,
      totalPaymentsDollars: ZERO_DOLLARS,
      balanceDueDollars: ZERO_DOLLARS,
      amountPayingWithExtensionDollars: ZERO_DOLLARS,
      outOfCountryOnDueDateInd: false,
    });
  }

  const needTaxFallback =
    params.totalTaxLine24Dollars === undefined &&
    ext?.estimatedTotalTaxLiabilityCents === undefined;
  const needPaymentsFallback = params.totalPaymentsExcludingExtensionDollars === undefined;

  let estimatedTotalTaxDollars =
    ext?.estimatedTotalTaxLiabilityCents !== undefined
      ? roundCentsToDollars(ext.estimatedTotalTaxLiabilityCents)
      : (params.totalTaxLine24Dollars ?? ZERO_DOLLARS);

  let totalPaymentsDollars = params.totalPaymentsExcludingExtensionDollars ?? ZERO_DOLLARS;

  if (needTaxFallback || needPaymentsFallback) {
    const snapshot = computeTier2BaselineIncomeSnapshot(input, ruleset, roundingMode);
    const form8959 = computeForm8959Tier2({
      input,
      ruleset,
      roundingMode,
      scheduleSE: snapshot.scheduleSE,
    });
    const form6251 = computeForm6251Tier2({
      input,
      ruleset,
      roundingMode,
      agiDollars: snapshot.agiDollars,
      pass3: snapshot.pass3,
      scheduleD: snapshot.scheduleD,
      line3aQualifiedDividendsDollars: snapshot.line3aQualifiedDividendsDollars,
      line7aCapitalGainDistributionsDollars: snapshot.line7aDivOnlyDistributionsDollars,
    });

    const earnedIncomeForActc = maxDollars(
      ZERO_DOLLARS,
      addDollars(
        snapshot.line1zTotalWagesDollars,
        subDollars(
          snapshot.scheduleC.totalNetProfitOrLossDollars,
          snapshot.scheduleSE.halfSeDeductionDollars
        )
      )
    );
    const taxBeforeCredits = addDollars(
      form6251.regularTaxForAmtComparisonDollars,
      form6251.amtTaxLine11Dollars
    );
    const sch8812 = computeSchedule8812Tier1(
      input,
      ruleset,
      snapshot.agiDollars,
      earnedIncomeForActc,
      taxBeforeCredits
    );

    if (needTaxFallback) {
      const form8960 = computeForm8960Tier2({
        input,
        ruleset,
        roundingMode,
        agiDollars: snapshot.agiDollars,
        taxableInterestDollars: snapshot.line2bTaxableInterestDollars,
        ordinaryDividendsDollars: snapshot.line3bOrdinaryDividendsDollars,
        capitalGainDistributionsDollars: snapshot.line7aDivOnlyDistributionsDollars,
        scheduleD: snapshot.scheduleD,
        scheduleA: snapshot.pass3.scheduleA,
      });

      const taxAfterCredits = maxDollars(
        ZERO_DOLLARS,
        subDollars(taxBeforeCredits, sch8812.nonrefundableCreditLine19Dollars)
      );
      const otherTaxes = addDollars(
        snapshot.scheduleSE.totalSelfEmploymentTaxDollars,
        form8959.totalAdditionalMedicareTaxLine18Dollars,
        form8960.netInvestmentIncomeTaxLine17Dollars
      );
      estimatedTotalTaxDollars = addDollars(taxAfterCredits, otherTaxes);
    }

    if (needPaymentsFallback) {
      const withheldW2 = aggregateCentsForLine(
        input.income.w2.map((slip) => slip.box2FedTaxWithheldCents),
        roundingMode
      ).outputDollars;
      const withheld1099 = aggregateCentsForLine(
        [
          ...input.income.interest1099.map((slip) => slip.box4FedTaxWithheldCents),
          ...input.income.dividends1099.map((slip) => slip.box4FedTaxWithheldCents),
          ...input.income.retirement1099R.map((slip) => slip.box4FedTaxWithheldCents),
        ],
        roundingMode
      ).outputDollars;
      const withheldOther = addDollars(
        aggregateCentsForLine([input.payments.otherFederalWithholdingCents], roundingMode)
          .outputDollars,
        form8959.excessBox6MedicareWithholdingCreditLine24Dollars
      );
      const estimatedPayments = aggregateCentsForLine(
        [
          input.payments.estimatedTaxPaymentsCents,
          input.payments.appliedPriorYearOverpaymentCents,
        ],
        roundingMode
      ).outputDollars;
      const sch3 = computeSchedule3Tier0({
        w2s: input.income.w2,
        extensionPaymentCents: ZERO_CENTS,
        ruleset,
        roundingMode,
      });

      totalPaymentsDollars = addDollars(
        withheldW2,
        withheld1099,
        withheldOther,
        estimatedPayments,
        sch8812.additionalChildTaxCreditLine28Dollars,
        sch3.schedule3.line11ExcessSocialSecurityWithheldDollars
      );
    }
  }

  const balanceDueDollars = maxDollars(
    ZERO_DOLLARS,
    subDollars(estimatedTotalTaxDollars, totalPaymentsDollars)
  );

  const result: ComputedForm4868Tier2 = Object.freeze({
    isAttached: true,
    estimatedTotalTaxDollars,
    totalPaymentsDollars,
    balanceDueDollars,
    amountPayingWithExtensionDollars,
    outOfCountryOnDueDateInd,
  });

  if (params.record !== undefined) {
    const f4868Auth = ruleset.capabilityManifest.forms.F4868.authority;

    params.record(
      createDollarLineTrace({
        lineId: 'f4868.line4',
        outputDollars: estimatedTotalTaxDollars,
        inputs:
          ext?.estimatedTotalTaxLiabilityCents !== undefined
            ? ['extension4868.estimatedTotalTaxLiabilityCents']
            : ['f1040.line24'],
        formulaId:
          ext?.estimatedTotalTaxLiabilityCents !== undefined
            ? 'f4868_explicit_estimated_total_tax'
            : 'f4868_computed_total_tax',
        authorityRef: withAuthorityLine(f4868Auth, 'Form 4868 Line 4'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f4868.line5',
        outputDollars: totalPaymentsDollars,
        inputs: ['f1040.line25d', 'f1040.line26', 'f1040.line28', 'sch3.line11'],
        formulaId: 'f4868_total_payments_excluding_extension',
        authorityRef: withAuthorityLine(f4868Auth, 'Form 4868 Line 5'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f4868.line6',
        outputDollars: balanceDueDollars,
        inputs: ['f4868.line4', 'f4868.line5'],
        formulaId: 'f4868_max_zero_tax_minus_payments',
        authorityRef: withAuthorityLine(f4868Auth, 'Form 4868 Line 6'),
      })
    );
    params.record(
      createDollarLineTrace({
        lineId: 'f4868.line7',
        outputDollars: amountPayingWithExtensionDollars,
        inputs: ['extension4868.amountPaidWithExtensionCents'],
        formulaId: 'f4868_amount_paying',
        authorityRef: withAuthorityLine(f4868Auth, 'Form 4868 Line 7'),
      })
    );
  }

  return result;
}
