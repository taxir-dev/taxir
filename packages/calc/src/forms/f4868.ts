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
  minDollars,
  roundCentsToDollars,
  subDollars,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';
import { computeRegularTax } from '../engine/tax-table.js';
import { computeForm1116Tier3 } from './f1116.js';
import {
  computeFeitwTaxTier3,
  computeForm2555Line45ExclusionDollars,
  computeForm2555NiitMagiAddBackDollars,
} from './f2555.js';
import { computeForm6251Tier2 } from './f6251.js';
import { computeForm8959Tier2 } from './f8959.js';
import { computeForm8960Tier2, computeTier2BaselineIncomeSnapshot } from './f8960.js';
import { computeQdcgtw } from './qdcgtw.js';
import { computeSchedule8812Tier1 } from './sch-8812.js';
import { computeScheduleDTaxWorksheet } from './sch-d-worksheet.js';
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
    const { filingStatus } = input.header;
    const form2555 = snapshot.form2555;
    const schD = snapshot.scheduleD;
    const taxableIncomeLine15Dollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(snapshot.agiDollars, snapshot.pass3.line14TotalDeductionsDollars)
    );
    const qdcgtwCapGain = schD.isAttached
      ? minDollars(
          maxDollars(ZERO_DOLLARS, schD.netLongTermGainOrLossDollars),
          maxDollars(ZERO_DOLLARS, schD.combinedNetGainOrLossDollars)
        )
      : maxDollars(ZERO_DOLLARS, snapshot.line7aDivOnlyDistributionsDollars);

    let regularTaxLine16Dollars: WholeDollars;
    if (taxableIncomeLine15Dollars <= 0) {
      regularTaxLine16Dollars = ZERO_DOLLARS;
    } else if (form2555.isAttached && form2555.totalNetExcludedForMagiAndFeitwDollars > 0) {
      regularTaxLine16Dollars = computeFeitwTaxTier3({
        taxableIncomeDollars: taxableIncomeLine15Dollars,
        netExcludedForeignIncomeDollars: form2555.totalNetExcludedForMagiAndFeitwDollars,
        filingStatus,
        ruleset,
        qualifiedDividendsDollars: snapshot.line3aQualifiedDividendsDollars,
        capitalGainDistributionsDollars: qdcgtwCapGain,
        scheduleDLine15Dollars: schD.isAttached ? schD.netLongTermGainOrLossDollars : undefined,
        scheduleDLine16Dollars: schD.isAttached ? schD.combinedNetGainOrLossDollars : undefined,
        scheduleDLine18Dollars: schD.isAttached ? schD.collectibles28PctGainDollars : undefined,
        scheduleDLine19Dollars: schD.isAttached ? schD.unrecapturedSec1250GainDollars : undefined,
        requiresScheduleDTaxWorksheet: schD.requiresScheduleDTaxWorksheet,
      }).line6FinalTaxDollars;
    } else if (schD.isAttached && schD.requiresScheduleDTaxWorksheet) {
      regularTaxLine16Dollars = computeScheduleDTaxWorksheet({
        taxableIncomeDollars: taxableIncomeLine15Dollars,
        qualifiedDividendsDollars: snapshot.line3aQualifiedDividendsDollars,
        scheduleDLine15Dollars: schD.netLongTermGainOrLossDollars,
        scheduleDLine16Dollars: schD.combinedNetGainOrLossDollars,
        scheduleDLine18Dollars: schD.collectibles28PctGainDollars,
        scheduleDLine19Dollars: schD.unrecapturedSec1250GainDollars,
        filingStatus,
        ruleset,
      }).line47FinalTaxDollars;
    } else if (snapshot.line3aQualifiedDividendsDollars > 0 || qdcgtwCapGain > 0) {
      regularTaxLine16Dollars = computeQdcgtw({
        taxableIncomeDollars: taxableIncomeLine15Dollars,
        qualifiedDividendsDollars: snapshot.line3aQualifiedDividendsDollars,
        capitalGainDistributionsDollars: qdcgtwCapGain,
        filingStatus,
        ruleset,
      }).line25FinalTaxDollars;
    } else {
      regularTaxLine16Dollars = computeRegularTax(
        taxableIncomeLine15Dollars,
        filingStatus,
        ruleset
      ).taxDollars;
    }

    const line9TotalIncome = addDollars(
      snapshot.pass1.totalIncomeBeforeScheduleEDollars,
      snapshot.netScheduleELine5Dollars
    );
    const worldwideGrossIncomeDollars = maxDollars(
      ZERO_DOLLARS,
      addDollars(line9TotalIncome, computeForm2555Line45ExclusionDollars(form2555))
    );

    const form8959 = computeForm8959Tier2({
      input,
      ruleset,
      roundingMode,
      scheduleSE: snapshot.scheduleSE,
    });

    // Pass 5 ordering: Form 1116 (on Line 16 regular tax) -> Form 6251 -> Schedule 8812
    const form1116 = computeForm1116Tier3({
      input,
      ruleset,
      roundingMode,
      agiDollars: snapshot.agiDollars,
      taxableIncomeLine15Dollars,
      regularTaxBeforeCreditsDollars: regularTaxLine16Dollars,
      seniorDeductionLine13aDollars: snapshot.pass3.schedule1APartV.allowableSeniorDeductionDollars,
      pass3: snapshot.pass3,
      scheduleD: snapshot.scheduleD,
      worldwideQualifiedDividendsDollars: snapshot.line3aQualifiedDividendsDollars,
      form2555,
      worldwideGrossIncomeDollars,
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
      regularTaxLine16Dollars,
      form1116,
      form2555,
      worldwideGrossIncomeDollars,
    });

    const earnedIncomeForActc = maxDollars(
      ZERO_DOLLARS,
      addDollars(
        snapshot.line1zTotalWagesDollars,
        snapshot.espp.schedule1Line8kStockOptionsDollars,
        subDollars(
          snapshot.scheduleC.totalNetProfitOrLossDollars,
          snapshot.scheduleSE.halfSeDeductionDollars
        )
      )
    );
    const line18TaxPlusSchedule2 = addDollars(
      regularTaxLine16Dollars,
      form6251.amtTaxLine11Dollars
    );
    const regularTaxAfterFtcDollars = maxDollars(
      ZERO_DOLLARS,
      subDollars(line18TaxPlusSchedule2, form1116.schedule3Line1ForeignTaxCreditDollars)
    );
    const sch8812 = computeSchedule8812Tier1(
      input,
      ruleset,
      snapshot.magiWithForm2555AddBackDollars,
      earnedIncomeForActc,
      regularTaxAfterFtcDollars,
      form2555.barsRefundableActc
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
        scheduleE: snapshot.scheduleE,
        form8582: snapshot.form8582,
        scheduleA: snapshot.pass3.scheduleA,
        netPassiveRentalAndRoyaltiesDollars: snapshot.netPassiveRentalAndRoyaltiesForNiitDollars,
        form2555ExcludedDollars: computeForm2555NiitMagiAddBackDollars(form2555),
      });

      const totalCredits = addDollars(
        sch8812.nonrefundableCreditLine19Dollars,
        form1116.schedule3Line1ForeignTaxCreditDollars
      );
      const taxAfterCredits = maxDollars(
        ZERO_DOLLARS,
        subDollars(line18TaxPlusSchedule2, totalCredits)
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
