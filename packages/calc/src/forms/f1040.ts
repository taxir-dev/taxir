import type {
  CalcOptions,
  Cents,
  Computed1099RSummaryTier1,
  ComputedEsppSummaryTier1,
  ComputedFederalReturn,
  ComputedForm1040Tier0,
  ComputedForm1116Tier3,
  ComputedForm2441PartIIIDcap,
  ComputedForm2441Tier4,
  ComputedForm2555Tier3,
  ComputedForm3921Tier7,
  ComputedForm4547Tier7,
  ComputedForm4562Tier5,
  ComputedForm461Tier6,
  ComputedForm4797Tier5,
  ComputedForm4868Tier2,
  ComputedForm4952Tier7,
  ComputedForm5329Tier4,
  ComputedForm6251Tier2,
  ComputedForm8283Tier7,
  ComputedForm8582Tier2,
  ComputedForm8606Tier3,
  ComputedForm8801Tier7,
  ComputedForm8829Tier5,
  ComputedForm8863Tier4,
  ComputedForm8880Tier4,
  ComputedForm8889Tier1,
  ComputedForm8938Tier3,
  ComputedForm8949Tier1,
  ComputedForm8959Tier2,
  ComputedForm8960Tier2,
  ComputedForm8962Tier4,
  ComputedForm8995Tier1,
  ComputedPass3DeductionsTier1,
  ComputedSchedule1APartVTier1,
  ComputedSchedule1ATier4,
  ComputedSchedule1Tier1,
  ComputedSchedule2Tier1,
  ComputedSchedule3Tier0,
  ComputedSchedule8812Tier1,
  ComputedScheduleATier1,
  ComputedScheduleBTier0,
  ComputedScheduleCTier1,
  ComputedScheduleDTier1,
  ComputedScheduleEicTier4,
  ComputedScheduleETier2,
  ComputedScheduleK1Tier6,
  ComputedScheduleSETier1,
  ComputedSocialSecuritySummary,
  ComputedStudentLoanInterestTier4,
  ComputedTraditionalIraTier4,
  ExcessSsDiagnostic,
  FilingStatus,
  FormId,
  Header,
  OwnerRole,
  RoundingMode,
  StateHandoffSummary,
  StateTaxSummary,
  TaxComputationMethod,
  TaxIRReturnInput,
  TaxIRReturnInputRaw,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  TaxIRReturnInputSchema,
  ZERO_CENTS,
  ZERO_DOLLARS,
  addDollars,
  canonicalizeRefArrays,
  cents,
  centsFromBigInt,
  compareUtf16CodeUnits,
  computeAllDraftHashes,
  getRuleset,
  maxDollars,
  minCents,
  minDollars,
  roundCentsToDollars,
  subDollars,
  wholeDollars,
} from '@taxir/core';
import {
  createDollarLineTrace,
  createRoundedLineTrace,
  withAuthorityLine,
} from '../engine/audit-trace.js';
import { type DagPassNode, runDagPasses } from '../engine/dag.js';
import {
  areWholeDollarVectorsConverged,
  runBoundedFixedPoint,
} from '../engine/fixed-point.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';
import { computeRegularTax } from '../engine/tax-table.js';
import { merge1099RIntoStateHandoff } from './f1099-r.js';
import { computeForm1116Tier3 } from './f1116.js';
import {
  type Form2441EarnedIncomeByOwner,
  computeForm2441PartIICredit,
} from './f2441.js';
import {
  computeFeitwTaxTier3,
  computeForm2555Line45ExclusionDollars,
  computeForm2555NiitMagiAddBackDollars,
} from './f2555.js';
import { computeForm4547Tier7 } from './f4547.js';
import { computeForm461Tier6 } from './f461.js';
import { computeForm4868Tier2 } from './f4868.js';
import { computeForm4952Tier7 } from './f4952.js';
import { computeForm5329Tier4 } from './f5329.js';
import { computeForm6251Tier2 } from './f6251.js';
import { computeForm8283Tier7 } from './f8283.js';
import { computeForm8582Tier2 } from './f8582.js';
import { computeForm8801Tier7 } from './f8801.js';
import { computeForm8863Tier4 } from './f8863.js';
import { computeForm8880Tier4 } from './f8880.js';
import { computeForm8938Tier3 } from './f8938.js';
import { computeForm8959Tier2 } from './f8959.js';
import { computeForm8960Tier2 } from './f8960.js';
import { computeForm8962Tier4 } from './f8962.js';
import { computeForm8995Tier1 } from './f8995.js';
import { computePass1Baseline } from './pass1-baseline.js';
import { computePass3DeductionsTier1 } from './pass3-deductions.js';
import { computeQdcgtw } from './qdcgtw.js';
import { computePass1PostScheduleESequence } from './sch1-adjustments.js';
import { computeSchedule8812Tier1 } from './sch-8812.js';
import { computeScheduleDTaxWorksheet } from './sch-d-worksheet.js';
import { computeScheduleDTier1 } from './sch-d.js';
import { computeEitcInvestmentIncomeDollars, computeScheduleEicTier4 } from './sch-eic.js';
import { computeScheduleETier2 } from './sch-e.js';
import { finalizeScheduleK1WithPal } from './sch-k1.js';
import { computeScheduleSETier1 } from './sch-se.js';
import { computeSchedule3Tier0 } from './schedule3.js';

/** Version stamp emitted in `ComputedFederalReturn.calcVersion` and `draft_hash`. */
export const CALC_VERSION = '2026.0.0-rc.1' as const;

const FBAR_THRESHOLD_CENTS: Cents = cents(1_000_000);

interface CalcContext {
  readonly input: TaxIRReturnInput;
  readonly ruleset: TaxYearRuleset;
  readonly roundingMode: RoundingMode;
}

interface CalcWorkingState {
  // Pass 1: Income, Schedule B, 1099-R, Form 8949, Schedule D, Schedule C, Schedule SE, Form 8889, Schedule 1
  line1aWages: WholeDollars;
  line1bHouseholdWages: WholeDollars;
  line1cTipIncome: WholeDollars;
  line1eDependentCareBenefits: WholeDollars;
  line1hOtherEarnedIncome: WholeDollars;
  line1zTotalWages: WholeDollars;
  line2aTaxExemptInterest: WholeDollars;
  line2bTaxableInterest: WholeDollars;
  line3aQualifiedDividends: WholeDollars;
  line3bOrdinaryDividends: WholeDollars;
  line4aIraDistributions: WholeDollars;
  line4bTaxableIraDistributions: WholeDollars;
  line5aPensionsAnnuities: WholeDollars;
  line5bTaxablePensionsAnnuities: WholeDollars;
  line6aSocialSecurityBenefits: WholeDollars;
  line6bTaxableSocialSecurity: WholeDollars;
  line7aCapitalGainDistributions: WholeDollars;
  line8AdditionalIncome: WholeDollars;
  line9TotalIncome: WholeDollars;
  line10AdjustmentsToIncome: WholeDollars;
  line11AdjustedGrossIncome: WholeDollars;
  scheduleB?: ComputedScheduleBTier0;
  schedule1?: ComputedSchedule1Tier1;
  scheduleC?: ComputedScheduleCTier1;
  scheduleSE?: ComputedScheduleSETier1;
  form8889?: ComputedForm8889Tier1;
  form1099R?: Computed1099RSummaryTier1;
  socialSecurity?: ComputedSocialSecuritySummary;
  espp?: ComputedEsppSummaryTier1;
  form3921?: ComputedForm3921Tier7;
  form8949?: ComputedForm8949Tier1;
  scheduleD?: ComputedScheduleDTier1;
  scheduleE?: ComputedScheduleETier2;
  form8582?: ComputedForm8582Tier2;
  form2555?: ComputedForm2555Tier3;
  form2441PartIII?: ComputedForm2441PartIIIDcap;
  form2441EarnedIncomeByOwner?: Form2441EarnedIncomeByOwner;
  form8938?: ComputedForm8938Tier3;
  form8606?: ComputedForm8606Tier3;
  form8962?: ComputedForm8962Tier4;
  form4562?: ComputedForm4562Tier5;
  form8829?: ComputedForm8829Tier5;
  form4797?: ComputedForm4797Tier5;
  scheduleK1?: ComputedScheduleK1Tier6;
  form461?: ComputedForm461Tier6;
  form4952?: ComputedForm4952Tier7;
  form8283?: ComputedForm8283Tier7;
  form4547?: ComputedForm4547Tier7;
  traditionalIra?: ComputedTraditionalIraTier4;
  studentLoanInterest?: ComputedStudentLoanInterestTier4;
  netPassiveRentalAndRoyaltiesForNiitDollars: WholeDollars;

  // Pass 3: Deductions, Schedule A, Schedule 1-A Part V & QBI (Form 8995 / 8995-A)
  line12eStandardDeduction: WholeDollars;
  line12eDeductionMethod: 'STANDARD' | 'ITEMIZED';
  line12fNonItemizerCharitableDeduction: WholeDollars;
  line13aSchedule1APartV: WholeDollars;
  line13bQbiDeduction: WholeDollars;
  line14TotalDeductions: WholeDollars;
  line15TaxableIncome: WholeDollars;
  scheduleA?: ComputedScheduleATier1;
  schedule1APartV?: ComputedSchedule1APartVTier1;
  schedule1A?: ComputedSchedule1ATier4;
  pass3?: ComputedPass3DeductionsTier1;
  form8995?: ComputedForm8995Tier1;

  // Pass 4 & Pass 5: Tax, AMT, Schedule 8812 Credits & Schedule 2 Taxes (SE, 8959, 8960, 5329, 8962 repayment)
  line16Tax: WholeDollars;
  line17Schedule2PartITax: WholeDollars;
  line18TaxPlusSchedule2: WholeDollars;
  line19ChildTaxCredit: WholeDollars;
  line20Schedule3NonrefundableCredits: WholeDollars;
  line21TotalCredits: WholeDollars;
  line22TaxAfterCredits: WholeDollars;
  line23OtherTaxes: WholeDollars;
  line24TotalTax: WholeDollars;
  taxComputationMethod: TaxComputationMethod;
  form1116?: ComputedForm1116Tier3;
  form2441?: ComputedForm2441Tier4;
  form8863?: ComputedForm8863Tier4;
  form8880?: ComputedForm8880Tier4;
  form8801?: ComputedForm8801Tier7;
  schedule8812?: ComputedSchedule8812Tier1;
  schedule2?: ComputedSchedule2Tier1;
  form5329?: ComputedForm5329Tier4;
  form8959?: ComputedForm8959Tier2;
  form8960?: ComputedForm8960Tier2;
  form6251?: ComputedForm6251Tier2;
  form4868?: ComputedForm4868Tier2;

  // Pass 7: Payments, Schedule 3, EIC Line 27, ACTC Line 28, AOTC Line 29 & Refund / Owed
  line25aWithheldW2: WholeDollars;
  line25bWithheld1099: WholeDollars;
  line25cWithheldOther: WholeDollars;
  line25dTotalWithheld: WholeDollars;
  line26EstimatedTaxPayments: WholeDollars;
  line27EarnedIncomeCredit: WholeDollars;
  line28AdditionalChildTaxCredit: WholeDollars;
  line29AmericanOpportunityCredit: WholeDollars;
  line31Schedule3Line15Payments: WholeDollars;
  line32TotalOtherPayments: WholeDollars;
  line33TotalPayments: WholeDollars;
  line34Overpaid: WholeDollars;
  line35aRefunded: WholeDollars;
  line37AmountYouOwe: WholeDollars;
  schedule3?: ComputedSchedule3Tier0;
  scheduleEic?: ComputedScheduleEicTier4;
  excessSsDiagnostics: Readonly<Partial<Record<OwnerRole, ExcessSsDiagnostic>>>;
}

/**
 * Pure structural mirror of `@taxir/pdf`'s `Form1040Tier0PdfInput` so `@taxir/calc`
 * carries zero build or runtime dependency on `@taxir/pdf`.
 */
export interface Form1040Tier0PdfMappedInput {
  readonly filingStatus: FilingStatus;
  readonly scheduleDNotRequired?: boolean;
  readonly taxpayerCanBeClaimedAsDependent?: boolean;
  readonly spouseCanBeClaimedAsDependent?: boolean;
  readonly spouseItemizesSeparately?: boolean;
  readonly dualStatusAlien?: boolean;
  readonly taxpayerAge65OrOlder?: boolean;
  readonly taxpayerIsBlind?: boolean;
  readonly spouseAge65OrOlder?: boolean;
  readonly spouseIsBlind?: boolean;
  readonly line1aWages: number;
  readonly line1bHouseholdWages?: number;
  readonly line1cTipIncome?: number;
  readonly line1eDependentCareBenefits?: number;
  readonly line1hOtherEarnedIncome?: number;
  readonly line1zTotalWages: number;
  readonly line2aTaxExemptInterest: number;
  readonly line2bTaxableInterest: number;
  readonly line3aQualifiedDividends: number;
  readonly line3bOrdinaryDividends: number;
  readonly line4aIraDistributions?: number;
  readonly line4bTaxableIraDistributions?: number;
  readonly line5aPensionsAnnuities?: number;
  readonly line5bTaxablePensionsAnnuities?: number;
  readonly line6aSocialSecurityBenefits?: number;
  readonly line6bTaxableSocialSecurity?: number;
  readonly line7aCapitalGainOrLoss: number;
  readonly line8AdditionalIncome: number;
  readonly line9TotalIncome: number;
  readonly line10AdjustmentsToIncome: number;
  readonly line11aAdjustedGrossIncome: number;
  readonly line11bAdjustedGrossIncome: number;
  readonly line12eDeductions: number;
  readonly line13aQbiDeduction: number;
  readonly line13bAdditionalDeductions: number;
  readonly line14TotalDeductions: number;
  readonly line15TaxableIncome: number;
  readonly line16Tax: number;
  readonly line17Schedule2Line3Tax: number;
  readonly line18TaxPlusSchedule2: number;
  readonly line19ChildTaxCredit: number;
  readonly line20Schedule3Line8Credits: number;
  readonly line21TotalCredits: number;
  readonly line22TaxAfterCredits: number;
  readonly line23OtherTaxes: number;
  readonly line24TotalTax: number;
  readonly line25aWithheldW2: number;
  readonly line25bWithheld1099: number;
  readonly line25cWithheldOther: number;
  readonly line25dTotalWithheld: number;
  readonly line26EstimatedTaxPayments: number;
  readonly line27aEarnedIncomeCredit?: number;
  readonly line29AmericanOpportunityCredit?: number;
  readonly line31Schedule3Line15Payments: number;
  readonly line32TotalOtherPayments: number;
  readonly line33TotalPayments: number;
  readonly line34Overpaid: number;
  readonly line35aRefunded: number;
  readonly line28AdditionalChildTaxCredit?: number;
  readonly line36AppliedToNextYearEstimatedTax: number;
  readonly line37AmountYouOwe: number;
  readonly line38EstimatedTaxPenalty: number;
}

function buildStateHandoff(
  input: TaxIRReturnInput,
  federalAgiDollars: WholeDollars,
  federalTaxableIncomeDollars: WholeDollars
): StateHandoffSummary {
  const accumulators = new Map<
    string,
    { stateWages: bigint; stateWithheld: bigint; localWages: bigint; localWithheld: bigint }
  >();

  for (const w2 of input.income.w2) {
    for (const st of w2.stateTaxes) {
      let acc = accumulators.get(st.stateCode);
      if (acc === undefined) {
        acc = { stateWages: 0n, stateWithheld: 0n, localWages: 0n, localWithheld: 0n };
        accumulators.set(st.stateCode, acc);
      }
      acc.stateWages += BigInt(st.stateWagesCents);
      acc.stateWithheld += BigInt(st.stateTaxWithheldCents);
      acc.localWages += BigInt(st.localWagesCents);
      acc.localWithheld += BigInt(st.localTaxWithheldCents);
    }
  }

  const byState: Record<string, StateTaxSummary> = {};
  const sortedStateCodes = Array.from(accumulators.keys()).sort(compareUtf16CodeUnits);
  for (const code of sortedStateCodes) {
    const acc = accumulators.get(code)!;
    byState[code] = Object.freeze({
      stateWagesCents: centsFromBigInt(acc.stateWages),
      stateTaxWithheldCents: centsFromBigInt(acc.stateWithheld),
      localWagesCents: centsFromBigInt(acc.localWages),
      localTaxWithheldCents: centsFromBigInt(acc.localWithheld),
    });
  }

  return Object.freeze({
    federalAgiDollars,
    federalTaxableIncomeDollars,
    byState: Object.freeze(byState),
  });
}

const TIER0_DAG_PASSES: readonly DagPassNode<CalcContext, CalcWorkingState>[] = [
  {
    id: 'pass1_income',
    dependsOn: [],
    run: ({ input, ruleset, roundingMode }, state, record) => {
      const f1040Auth = ruleset.capabilityManifest.forms.F1040.authority;
      const schBThreshAuth = ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.authority;
      const sch1Auth = ruleset.capabilityManifest.forms.SCH_1.authority;

      const pass1 = computePass1Baseline({ input, ruleset, roundingMode, record });

      const line1a = pass1.line1aWagesAgg;
      state.line1aWages = pass1.line1aWagesDollars;
      state.line1bHouseholdWages = pass1.line1bHouseholdWagesDollars;
      state.line1cTipIncome = pass1.line1cTipIncomeDollars;
      state.line1eDependentCareBenefits = pass1.line1eDependentCareBenefitsDollars;
      state.line1hOtherEarnedIncome = pass1.line1hOtherEarnedIncomeDollars;
      state.line1zTotalWages = pass1.line1zTotalWagesDollars;
      state.form2441PartIII = pass1.form2441PartIII;
      state.form2441EarnedIncomeByOwner = pass1.form2441EarnedIncomeByOwner;

      const line2a = pass1.line2aTaxExemptInterestAgg;
      state.line2aTaxExemptInterest = pass1.line2aTaxExemptInterestDollars;

      const line2b = pass1.line2bTaxableInterestAgg;
      state.line2bTaxableInterest = pass1.line2bTaxableInterestDollars;

      const earlyWithdrawalPenalty = pass1.earlyWithdrawalPenaltyAgg;

      const line3a = pass1.line3aQualifiedDividendsAgg;
      state.line3aQualifiedDividends = pass1.line3aQualifiedDividendsDollars;

      const line3b = pass1.line3bOrdinaryDividendsAgg;
      state.line3bOrdinaryDividends = pass1.line3bOrdinaryDividendsDollars;

      state.form1099R = pass1.form1099R;
      state.form8606 = pass1.form8606;
      state.line4aIraDistributions = pass1.line4aIraDistributionsDollars;
      state.line4bTaxableIraDistributions = pass1.line4bTaxableIraDistributionsDollars;
      state.line5aPensionsAnnuities = pass1.line5aPensionsAnnuitiesDollars;
      state.line5bTaxablePensionsAnnuities = pass1.line5bTaxablePensionsAnnuitiesDollars;

      const line7aDivOnly = pass1.line7aDivOnlyAgg;
      state.espp = pass1.espp;
      state.form3921 = pass1.form3921;
      state.form8949 = pass1.form8949;
      state.scheduleD = pass1.initialScheduleD;
      state.line7aCapitalGainDistributions = pass1.line7aCapitalGainOrLossDollars;

      state.scheduleC = pass1.scheduleC;
      state.scheduleSE = pass1.scheduleSE;
      state.form4562 = pass1.form4562;
      state.form8829 = pass1.form8829;
      state.form4797 = pass1.form4797;
      state.form8889 = pass1.form8889;
      state.form2555 = pass1.form2555;
      state.form8283 = computeForm8283Tier7(input, ruleset, record);
      state.form4547 = computeForm4547Tier7(input, ruleset, record);

      const form8938 = computeForm8938Tier3({
        input,
        ruleset,
        roundingMode,
        form2555: pass1.form2555,
        record,
      });
      state.form8938 = form8938;

      const schEResult = computeScheduleETier2(input, ruleset, record, pass1.form4562);

      const f8582Result = computeForm8582Tier2(
        input,
        ruleset,
        schEResult,
        {
          roundingMode,
          pass1Baseline: pass1,
          ...(pass1.k1Layers1And2.hasEntities ? { k1Layers1And2: pass1.k1Layers1And2 } : {}),
        },
        record
      );
      const scheduleK1 = pass1.k1Layers1And2.hasEntities
        ? finalizeScheduleK1WithPal(pass1.k1Layers1And2, f8582Result, ruleset, record)
        : undefined;
      if (scheduleK1?.isAttached) {
        state.scheduleK1 = scheduleK1;
        state.scheduleE = Object.freeze({
          ...schEResult.summary,
          isAttached: true,
          partIIPartnershipsSCorpsNetDollars: scheduleK1.partIIPartnershipsSCorpsNetDollars,
          partIIIEstatesTrustsNetDollars: scheduleK1.partIIIEstatesTrustsNetDollars,
        });
      } else {
        state.scheduleE = schEResult.summary;
      }

      state.form8582 = f8582Result.summary;
      state.netPassiveRentalAndRoyaltiesForNiitDollars =
        f8582Result.netPassiveRentalAndRoyaltiesForNiitDollars;

      let schERoyaltiesFor461Dollars = ZERO_DOLLARS;
      for (const prop of schEResult.propertyDetails) {
        if (prop.propertyType === 'ROYALTIES' && !prop.isDeMinimis15DayExcluded) {
          schERoyaltiesFor461Dollars = addDollars(
            schERoyaltiesFor461Dollars,
            prop.netIncomeOrLossBeforePalDollars
          );
        }
      }
      const schEBusinessNetFor461Dollars = subDollars(
        f8582Result.netScheduleEToSchedule1Line5Dollars,
        addDollars(
          schERoyaltiesFor461Dollars,
          pass1.k1Layers1And2.k1RoyaltiesTotalDollars,
          pass1.k1Layers1And2.estate1041PortfolioNetTotalDollars
        )
      );
      const form461 = computeForm461Tier6({
        input,
        ruleset,
        scheduleC: pass1.scheduleC,
        form4797: pass1.form4797,
        scheduleEBusinessNetDollars: schEBusinessNetFor461Dollars,
        scheduleD: pass1.initialScheduleD,
        record,
      });
      state.form461 = form461;
      const sch1Line8p = form461.excessBusinessLossLine16Dollars;
      const hasK1Se =
        pass1.k1Layers1And2.fanOut.seEarningsByOwner.TAXPAYER !== 0 ||
        pass1.k1Layers1And2.fanOut.seEarningsByOwner.SPOUSE !== 0;

      const sch1Line1 = pass1.schedule1Line1TaxableRefundsDollars;
      const sch1Line3 = pass1.schedule1Line3BusinessIncomeDollars;
      const sch1Line4 = pass1.schedule1Line4OtherGainsOrLossesDollars;
      const sch1Line5 = f8582Result.netScheduleEToSchedule1Line5Dollars;
      const sch1Line7 = pass1.schedule1Line7UnemploymentDollars;
      const sch1Line8b = pass1.schedule1Line8bGamblingIncomeDollars;
      const sch1Line8d = pass1.schedule1Line8dForeignExclusionDollars;
      const sch1Line8f = pass1.schedule1Line8fTaxableHsaDollars;
      const sch1Line8k = pass1.schedule1Line8kStockOptionsDollars;
      const sch1Line8z = pass1.schedule1Line8zOtherIncomeDollars;
      const sch1Line11 = pass1.schedule1Line11EducatorExpensesDollars;
      const sch1Line13 = pass1.schedule1Line13HsaDeductionDollars;
      const sch1Line15 = pass1.schedule1Line15HalfSeDeductionDollars;
      const sch1Line16 = pass1.schedule1Line16SepDeductionDollars;
      let sch1Line17 = pass1.schedule1Line17SehiDeductionDollars;
      const sch1Line18 = pass1.schedule1Line18EarlyWithdrawalPenaltyDollars;
      const sch1Line24j = pass1.schedule1Line24jForeignHousingDeductionDollars;

      const acaInput = input.credits?.aca8962;
      const hasActive1095A = Boolean(acaInput?.form1095A.some((s) => !s.isVoidInd));
      const baseNonMarketplaceSehiDollars = roundCentsToDollars(
        input.adjustments?.seHealthInsurancePremiumsCents ?? ZERO_CENTS
      );
      const shouldRunSehiPtcLoop = Boolean(
        acaInput?.marketplacePremiumsEligibleForSehiInd &&
          hasActive1095A &&
          pass1.scheduleC.totalNetProfitOrLossDollars > 0
      );

      let postSchE = computePass1PostScheduleESequence({
        input,
        ruleset,
        roundingMode,
        pass1,
        netScheduleELine5Dollars: sch1Line5,
        excessBusinessLossLine8pDollars: sch1Line8p,
        record: shouldRunSehiPtcLoop ? undefined : record,
      });

      const untaxedSsFromPostSchE = (
        p: typeof postSchE
      ): WholeDollars =>
        maxDollars(
          ZERO_DOLLARS,
          subDollars(p.line6aSocialSecurityBenefitsDollars, p.line6bTaxableSocialSecurityDollars)
        );

      let form8962 = computeForm8962Tier4({
        input,
        ruleset,
        roundingMode,
        agiDollars: postSchE.agiDollars,
        line2aTaxExemptInterestDollars: pass1.line2aTaxExemptInterestDollars,
        untaxedSocialSecurityDollars: untaxedSsFromPostSchE(postSchE),
        form2555ExcludedDollars: pass1.form2555.totalNetExcludedForMagiAndFeitwDollars,
        record: shouldRunSehiPtcLoop ? undefined : record,
      });

      if (shouldRunSehiPtcLoop) {
        interface SehiPtcState {
          readonly sehiDeductionDollars: WholeDollars;
          readonly ptcLine24Dollars: WholeDollars;
          readonly scheduleSE: ComputedScheduleSETier1;
          readonly postSchE: typeof postSchE;
          readonly form8962: ComputedForm8962Tier4;
        }
        const enrollmentDollars = form8962.totalEnrollmentPremiumsDollars;
        const totalPremiumPool = addDollars(baseNonMarketplaceSehiDollars, enrollmentDollars);
        const evaluateAtSehiPremiums = (candidateSehiPremiums: WholeDollars): SehiPtcState => {
          const nextScheduleSE = computeScheduleSETier1(
            input,
            ruleset,
            pass1.scheduleC,
            undefined,
            candidateSehiPremiums,
            hasK1Se ? pass1.k1Layers1And2.fanOut.seEarningsByOwner : undefined
          );
          const nextSehi = nextScheduleSE.seHealthInsuranceDeductionDollars;
          const sehiDelta = subDollars(nextSehi, pass1.schedule1Line17SehiDeductionDollars);
          const adjustedPass1 =
            sehiDelta === 0
              ? pass1
              : Object.freeze({
                  ...pass1,
                  scheduleSE: nextScheduleSE,
                  schedule1Line17SehiDeductionDollars: nextSehi,
                  schedule1Line26TotalAdjustmentsDollars: addDollars(
                    pass1.schedule1Line26TotalAdjustmentsDollars,
                    sehiDelta
                  ),
                  preScheduleEAgiDollars: subDollars(pass1.preScheduleEAgiDollars, sehiDelta),
                });
          const nextPostSchE = computePass1PostScheduleESequence({
            input,
            ruleset,
            roundingMode,
            pass1: adjustedPass1,
            netScheduleELine5Dollars: sch1Line5,
            excessBusinessLossLine8pDollars: sch1Line8p,
          });
          const nextForm8962 = computeForm8962Tier4({
            input,
            ruleset,
            roundingMode,
            agiDollars: nextPostSchE.agiDollars,
            line2aTaxExemptInterestDollars: pass1.line2aTaxExemptInterestDollars,
            untaxedSocialSecurityDollars: untaxedSsFromPostSchE(nextPostSchE),
            form2555ExcludedDollars: pass1.form2555.totalNetExcludedForMagiAndFeitwDollars,
          });
          return Object.freeze({
            sehiDeductionDollars: nextSehi,
            ptcLine24Dollars: nextForm8962.totalPtcLine24Dollars,
            scheduleSE: nextScheduleSE,
            postSchE: nextPostSchE,
            form8962: nextForm8962,
          });
        };

        const loopRun = runBoundedFixedPoint<SehiPtcState>({
          maxIterations: 10,
          initialState: Object.freeze({
            sehiDeductionDollars: pass1.schedule1Line17SehiDeductionDollars,
            ptcLine24Dollars: form8962.totalPtcLine24Dollars,
            scheduleSE: pass1.scheduleSE,
            postSchE,
            form8962,
          }),
          step: (current) =>
            evaluateAtSehiPremiums(
              maxDollars(ZERO_DOLLARS, subDollars(totalPremiumPool, current.ptcLine24Dollars))
            ),
          isConverged: (prev, next) =>
            areWholeDollarVectorsConverged(
              [prev.sehiDeductionDollars, prev.ptcLine24Dollars],
              [next.sehiDeductionDollars, next.ptcLine24Dollars],
              1
            ),
        });

        let finalState = loopRun.state;
        let finalConvergence = loopRun.convergence;
        if (!loopRun.convergence.converged) {
          // Discrete bisection guarantees exact convergence across Form 8962 FPL% integer
          // jump discontinuities and the TY 2026 400% FPL cliff without period-2 oscillation.
          let lo = 0;
          let hi: number = evaluateAtSehiPremiums(totalPremiumPool).sehiDeductionDollars;
          let bestState = evaluateAtSehiPremiums(ZERO_DOLLARS);
          let bisectionSteps = 0;
          while (lo < hi) {
            bisectionSteps += 1;
            const mid = Math.floor((lo + hi + 1) / 2);
            const st = evaluateAtSehiPremiums(wholeDollars(mid));
            const lawfulCap = maxDollars(
              ZERO_DOLLARS,
              subDollars(totalPremiumPool, st.ptcLine24Dollars)
            );
            if (st.sehiDeductionDollars <= lawfulCap) {
              lo = mid;
              bestState = st;
            } else {
              hi = mid - 1;
            }
          }
          finalState = bestState;
          finalConvergence = Object.freeze({
            iterations: bisectionSteps,
            converged: true,
            maxIterations: 24,
          });
        }

        const convergedSehi = finalState.sehiDeductionDollars;
        const finalDelta = subDollars(convergedSehi, pass1.schedule1Line17SehiDeductionDollars);
        const finalPass1 =
          finalDelta === 0
            ? pass1
            : Object.freeze({
                ...pass1,
                scheduleSE: finalState.scheduleSE,
                schedule1Line17SehiDeductionDollars: convergedSehi,
                schedule1Line26TotalAdjustmentsDollars: addDollars(
                  pass1.schedule1Line26TotalAdjustmentsDollars,
                  finalDelta
                ),
                preScheduleEAgiDollars: subDollars(pass1.preScheduleEAgiDollars, finalDelta),
              });
        state.scheduleSE = finalState.scheduleSE;
        sch1Line17 = convergedSehi;
        postSchE = computePass1PostScheduleESequence({
          input,
          ruleset,
          roundingMode,
          pass1: finalPass1,
          netScheduleELine5Dollars: sch1Line5,
          excessBusinessLossLine8pDollars: sch1Line8p,
          record,
        });
        form8962 = computeForm8962Tier4({
          input,
          ruleset,
          roundingMode,
          agiDollars: postSchE.agiDollars,
          line2aTaxExemptInterestDollars: pass1.line2aTaxExemptInterestDollars,
          untaxedSocialSecurityDollars: untaxedSsFromPostSchE(postSchE),
          form2555ExcludedDollars: pass1.form2555.totalNetExcludedForMagiAndFeitwDollars,
          sehiPtcConvergence: finalConvergence,
          record,
        });
      }

      state.form8962 = form8962;
      state.socialSecurity = postSchE.socialSecurity;
      state.line6aSocialSecurityBenefits = postSchE.line6aSocialSecurityBenefitsDollars;
      state.line6bTaxableSocialSecurity = postSchE.line6bTaxableSocialSecurityDollars;
      state.traditionalIra = postSchE.traditionalIra;
      state.studentLoanInterest = postSchE.studentLoanInterest;

      const sch1Line10 = postSchE.schedule1Line10TotalAdditionalIncomeDollars;
      const sch1Line20 = postSchE.traditionalIra.totalDeductibleIraDollars;
      const sch1Line21 = postSchE.studentLoanInterest.deductibleInterestDollars;
      const sch1Line26 = postSchE.schedule1Line26TotalAdjustmentsDollars;
      const sch1Attached =
        pass1.scheduleC.isAttached ||
        sch1Line1 > 0 ||
        sch1Line4 !== 0 ||
        sch1Line5 !== 0 ||
        sch1Line7 > 0 ||
        sch1Line8b > 0 ||
        sch1Line8d !== 0 ||
        sch1Line8f > 0 ||
        sch1Line8k > 0 ||
        sch1Line8p > 0 ||
        sch1Line8z > 0 ||
        sch1Line26 > 0;

      state.schedule1 = Object.freeze({
        isAttached: sch1Attached,
        ...(sch1Line1 > 0 ? { line1TaxableRefundsDollars: sch1Line1 } : {}),
        line3BusinessIncomeOrLossDollars: sch1Line3,
        ...(sch1Line4 !== 0 ? { line4OtherGainsOrLossesDollars: sch1Line4 } : {}),
        line5RentalRealEstateRoyaltiesDollars: sch1Line5,
        ...(sch1Line7 > 0 ? { line7UnemploymentCompensationDollars: sch1Line7 } : {}),
        ...(sch1Line8b > 0 ? { line8bGamblingIncomeDollars: sch1Line8b } : {}),
        line8dForeignEarnedIncomeExclusionDollars: sch1Line8d,
        line8fTaxableHsaDistributionsDollars: sch1Line8f,
        ...(sch1Line8k > 0 ? { line8kStockOptionsDollars: sch1Line8k } : {}),
        ...(sch1Line8p > 0 ? { line8pExcessBusinessLossDollars: sch1Line8p } : {}),
        ...(sch1Line8z > 0 ? { line8zOtherIncomeDollars: sch1Line8z } : {}),
        line10TotalAdditionalIncomeDollars: sch1Line10,
        ...(sch1Line11 > 0 ? { line11EducatorExpensesDollars: sch1Line11 } : {}),
        line13HsaDeductionDollars: sch1Line13,
        line15DeductiblePartOfSeTaxDollars: sch1Line15,
        line16SepSimpleQualifiedPlansDollars: sch1Line16,
        line17SelfEmployedHealthInsuranceDollars: sch1Line17,
        line18EarlyWithdrawalPenaltyDollars: sch1Line18,
        ...(sch1Line20 > 0 ? { line20IraDeductionDollars: sch1Line20 } : {}),
        ...(sch1Line21 > 0 ? { line21StudentLoanInterestDollars: sch1Line21 } : {}),
        line24jForeignHousingDeductionDollars: sch1Line24j,
        line26TotalAdjustmentsDollars: sch1Line26,
      });
      state.line8AdditionalIncome = sch1Line10;

      const partIIIFbarRequired =
        Boolean(input.scheduleB?.fbarFilingRequiredInd) ||
        (input.scheduleB?.maxAggregateForeignAccountValueCents ?? ZERO_CENTS) > FBAR_THRESHOLD_CENTS ||
        form8938.requiresFbarWarning;
      const partIIIHasForeignAccounts =
        Boolean(input.scheduleB?.hasForeignAccounts) ||
        partIIIFbarRequired ||
        (input.scheduleB?.foreignAccountCountryCds.length ?? 0) > 0 ||
        (input.scheduleB?.maxAggregateForeignAccountValueCents ?? ZERO_CENTS) > 0 ||
        form8938.isAttached;
      const partIIIHasForeignTrust = Boolean(input.scheduleB?.hasForeignTrust);

      const schBThresholdDollars =
        ruleset.scopeGates.scheduleBInterestOrDividendsThresholdDollars.value;
      const schBAttached =
        state.line2bTaxableInterest > schBThresholdDollars ||
        state.line3bOrdinaryDividends > schBThresholdDollars ||
        partIIIHasForeignAccounts ||
        partIIIFbarRequired ||
        partIIIHasForeignTrust;

      state.scheduleB = Object.freeze({
        isAttached: schBAttached,
        partITotalInterestDollars: state.line2bTaxableInterest,
        partIITotalDividendsDollars: state.line3bOrdinaryDividends,
        partIIIHasForeignAccounts,
        partIIIFbarRequired,
        partIIIHasForeignTrust,
      });

      state.line9TotalIncome = postSchE.line9TotalIncomeDollars;
      state.line10AdjustmentsToIncome = postSchE.line10AdjustmentsToIncomeDollars;
      state.line11AdjustedGrossIncome = postSchE.agiDollars;

      if (sch1Line18 > 0) {
        record(
          createRoundedLineTrace({
            lineId: 'sch1.line18',
            rawValueCents: earlyWithdrawalPenalty.rawValueCents,
            outputDollars: sch1Line18,
            inputs: ['income.interest1099[*].box2EarlyWithdrawalPenaltyCents'],
            formulaId: `aggregate(${roundingMode})`,
            authorityRef: withAuthorityLine(sch1Auth, 'Schedule 1 Line 18'),
          })
        );
      }

      if (sch1Attached) {
        record(
          createDollarLineTrace({
            lineId: 'f1040.line8',
            outputDollars: state.line8AdditionalIncome,
            inputs: [
              'schC.totalNetProfit',
              ...(sch1Line4 !== 0 ? ['f4797.line18b'] : []),
              'sch1.line5',
              'f8889.line16.taxableDistributions',
              ...(sch1Line8k > 0 ? ['sch1.line8k'] : []),
              ...(sch1Line8p > 0 ? ['f461.line16'] : []),
            ],
            formulaId: 'schedule_1_line10_additional_income',
            authorityRef: withAuthorityLine(sch1Auth, 'Schedule 1 Line 10 / Form 1040 Line 8'),
          })
        );
      }

      const line7a = line7aDivOnly;

      record(
        createRoundedLineTrace({
          lineId: 'f1040.line1a',
          rawValueCents: line1a.rawValueCents,
          outputDollars: state.line1aWages,
          inputs: ['income.w2[*].box1WagesCents'],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 1a'),
        })
      );
      if (state.line1eDependentCareBenefits > 0) {
        record(
          createDollarLineTrace({
            lineId: 'f1040.line1e',
            outputDollars: state.line1eDependentCareBenefits,
            inputs: ['f2441.partIII.line26'],
            formulaId: 'carry_form2441_line26',
            authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 1e'),
          })
        );
      }
      record(
        createDollarLineTrace({
          lineId: 'f1040.line1z',
          outputDollars: state.line1zTotalWages,
          inputs: [
            'f1040.line1a',
            ...(state.line1eDependentCareBenefits > 0 ? ['f1040.line1e'] : []),
          ],
          formulaId: state.line1eDependentCareBenefits > 0 ? 'sum_wages_lines_1a_to_1h' : 'identity',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 1z'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line2a',
          rawValueCents: line2a.rawValueCents,
          outputDollars: state.line2aTaxExemptInterest,
          inputs: [
            'income.interest1099[*].box8TaxExemptInterestCents',
            'income.dividends1099[*].box12ExemptInterestDividendsCents',
          ],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 2a'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line2b',
          rawValueCents: line2b.rawValueCents,
          outputDollars: state.line2bTaxableInterest,
          inputs: [
            'income.interest1099[*].box1InterestIncomeCents',
            'income.interest1099[*].box3UsSavingsBondsTreasuryCents',
          ],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 2b'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line3a',
          rawValueCents: line3a.rawValueCents,
          outputDollars: state.line3aQualifiedDividends,
          inputs: ['income.dividends1099[*].box1bQualifiedDividendsCents'],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 3a'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line3b',
          rawValueCents: line3b.rawValueCents,
          outputDollars: state.line3bOrdinaryDividends,
          inputs: ['income.dividends1099[*].box1aOrdinaryDividendsCents'],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 3b'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line7a',
          rawValueCents: line7a.rawValueCents,
          outputDollars: state.line7aCapitalGainDistributions,
          inputs: state.scheduleD.isAttached
            ? ['schD.line16', 'income.dividends1099[*].box2aTotalCapitalGainDistributionsCents']
            : ['income.dividends1099[*].box2aTotalCapitalGainDistributionsCents'],
          formulaId: state.scheduleD.isAttached ? 'schedule_d_line21' : `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 7a'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'schB.partI.totalInterest',
          rawValueCents: line2b.rawValueCents,
          outputDollars: state.scheduleB.partITotalInterestDollars,
          inputs: ['f1040.line2b'],
          formulaId: 'schedule_b_part_i_sum',
          authorityRef: withAuthorityLine(schBThreshAuth, 'Schedule B Part I Line 4'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'schB.partII.totalDividends',
          rawValueCents: line3b.rawValueCents,
          outputDollars: state.scheduleB.partIITotalDividendsDollars,
          inputs: ['f1040.line3b'],
          formulaId: 'schedule_b_part_ii_sum',
          authorityRef: withAuthorityLine(schBThreshAuth, 'Schedule B Part II Line 6'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line9',
          outputDollars: state.line9TotalIncome,
          inputs: [
            'f1040.line1z',
            'f1040.line2b',
            'f1040.line3b',
            'f1040.line4b',
            'f1040.line5b',
            ...(state.socialSecurity!.hasBenefits ? ['f1040.line6b'] : []),
            'f1040.line7a',
            'f1040.line8',
          ],
          formulaId: 'sum_total_income',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 9'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line10',
          outputDollars: state.line10AdjustmentsToIncome,
          inputs: ['f8889.line13.deductible', 'schSE.halfSeDeduction', 'pub560.sepDeduction', 'f7206.sehiDeduction', 'sch1.line18'],
          formulaId: sch1Line26 > 0 ? 'schedule_1_line26_adjustments' : 'zero_adjustments',
          authorityRef: withAuthorityLine(sch1Auth, 'Schedule 1 Line 26 / Form 1040 Line 10'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line11',
          outputDollars: state.line11AdjustedGrossIncome,
          inputs: ['f1040.line9', 'f1040.line10'],
          formulaId: 'sub_agi',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 11'),
        })
      );
    },
  },
  {
    id: 'pass3_deductions',
    dependsOn: ['pass1_income'],
    run: ({ input, ruleset, roundingMode }, state, record) => {
      const f1040Auth = ruleset.capabilityManifest.forms.F1040.authority;
      const schC = state.scheduleC!;
      const schSE = state.scheduleSE!;
      const schD = state.scheduleD!;

      const dependentEarnedIncome = addDollars(
        state.line1zTotalWages,
        state.schedule1?.line8kStockOptionsDollars ?? ZERO_DOLLARS,
        maxDollars(ZERO_DOLLARS, subDollars(schC.totalNetProfitOrLossDollars, schSE.halfSeDeductionDollars))
      );

      const qbiNetCapitalGainDollars = addDollars(
        state.line3aQualifiedDividends,
        schD.isAttached
          ? minDollars(
              maxDollars(ZERO_DOLLARS, schD.netLongTermGainOrLossDollars),
              maxDollars(ZERO_DOLLARS, schD.combinedNetGainOrLossDollars)
            )
          : maxDollars(ZERO_DOLLARS, state.line7aCapitalGainDistributions)
      );

      const form2555ExcludedDollars = state.form2555!.totalNetExcludedForMagiAndFeitwDollars;
      const magiWithForm2555AddBack = addDollars(
        state.line11AdjustedGrossIncome,
        form2555ExcludedDollars
      );

      const form4952 = computeForm4952Tier7({
        input,
        ruleset,
        roundingMode,
        scheduleD: schD,
        ...(!schD.isAttached
          ? { line7aDivOnlyDistributionsDollars: state.line7aCapitalGainDistributions }
          : {}),
        record,
      });
      state.form4952 = form4952;

      const pass3 = computePass3DeductionsTier1({
        input,
        ruleset,
        agiDollars: state.line11AdjustedGrossIncome,
        magiDollars: magiWithForm2555AddBack,
        scheduleC: schC,
        ...(state.form8829?.isAttached ? { form8829: state.form8829 } : {}),
        ...(form4952.isAttached ? { form4952 } : {}),
        ...(state.form8283 !== undefined && state.form8283.gifts.length > 0
          ? { form8283: state.form8283 }
          : {}),
        form2555ExcludedDollars,
        gamblingWinningsLine8bDollars: state.schedule1?.line8bGamblingIncomeDollars ?? ZERO_DOLLARS,
        earnedIncomeDollars: dependentEarnedIncome,
        roundingMode,
        computeQbiDeduction: (tiBeforeQbi) =>
          computeForm8995Tier1(
            input,
            ruleset,
            schC,
            schSE,
            tiBeforeQbi,
            qbiNetCapitalGainDollars,
            undefined,
            state.scheduleK1
          ).qbiDeductionDollars,
        record,
      });

      const convergedTiBeforeQbi = maxDollars(
        ZERO_DOLLARS,
        subDollars(
          state.line11AdjustedGrossIncome,
          addDollars(
            pass3.line12eDeductionDollars,
            pass3.line12fNonItemizerCharitableDollars,
            pass3.line13aSchedule1APartVDollars
          )
        )
      );
      state.form8995 = computeForm8995Tier1(
        input,
        ruleset,
        schC,
        schSE,
        convergedTiBeforeQbi,
        qbiNetCapitalGainDollars,
        record,
        state.scheduleK1
      );

      state.pass3 = pass3;
      state.scheduleA = pass3.scheduleA;
      state.schedule1APartV = pass3.schedule1APartV;
      state.schedule1A = pass3.schedule1A;
      state.line12eStandardDeduction = pass3.line12eDeductionDollars;
      state.line12eDeductionMethod = pass3.selectedMethod;
      state.line12fNonItemizerCharitableDeduction = pass3.line12fNonItemizerCharitableDollars;
      state.line13aSchedule1APartV = pass3.line13aSchedule1APartVDollars;
      state.line13bQbiDeduction = pass3.line13bQbiDeductionDollars;
      state.line14TotalDeductions = pass3.line14TotalDeductionsDollars;

      const unflooredTaxableIncomeDollars = subDollars(
        state.line11AdjustedGrossIncome,
        state.line14TotalDeductions
      );
      state.line15TaxableIncome = maxDollars(ZERO_DOLLARS, unflooredTaxableIncomeDollars);

      record(
        createDollarLineTrace({
          lineId: 'f1040.line15',
          outputDollars: state.line15TaxableIncome,
          inputs: ['f1040.line11', 'f1040.line14'],
          formulaId: 'max_zero_agi_minus_deductions',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 15'),
        })
      );

      const finalSchD = computeScheduleDTier1(input, ruleset, state.form8949, {
        unflooredTaxableIncomeDollars,
        ...(state.form4797?.isAttached ? { form4797: state.form4797 } : {}),
        ...(state.scheduleK1?.isAttached ? { k1FanOut: state.scheduleK1.fanOut } : {}),
      });
      state.scheduleD = finalSchD.summary;
      if (finalSchD.isAttached) {
        for (const entry of finalSchD.auditTrace) {
          record(entry);
        }
      }
    },
  },
  {
    id: 'pass4_tax',
    dependsOn: ['pass3_deductions'],
    run: ({ input, ruleset }, state, record) => {
      const { filingStatus } = input.header;
      const schD = state.scheduleD!;
      const qdcgtwCapGainDollars = schD.isAttached
        ? minDollars(
            maxDollars(ZERO_DOLLARS, schD.netLongTermGainOrLossDollars),
            maxDollars(ZERO_DOLLARS, schD.combinedNetGainOrLossDollars)
          )
        : maxDollars(ZERO_DOLLARS, state.line7aCapitalGainDistributions);
      const hasPreferentialIncome =
        state.line15TaxableIncome > 0 &&
        (state.line3aQualifiedDividends > 0 || qdcgtwCapGainDollars > 0);
      const hasForm4952Line4gElection = Boolean(
        state.form4952?.isAttached &&
          state.form4952.line4gElectedQualifiedDividendsAndLtcgDollars > 0
      );
      const f4952Line4gDollars = hasForm4952Line4gElection
        ? state.form4952!.line4gElectedQualifiedDividendsAndLtcgDollars
        : undefined;
      const f4952Line4eDollars = hasForm4952Line4gElection
        ? state.form4952!.line4eNetLongTermCapitalGainDollars
        : undefined;

      if (
        state.form2555!.isAttached &&
        state.form2555!.totalNetExcludedForMagiAndFeitwDollars > 0 &&
        state.line15TaxableIncome > 0
      ) {
        const feitw = computeFeitwTaxTier3({
          taxableIncomeDollars: state.line15TaxableIncome,
          netExcludedForeignIncomeDollars: state.form2555!.totalNetExcludedForMagiAndFeitwDollars,
          filingStatus,
          ruleset,
          qualifiedDividendsDollars: state.line3aQualifiedDividends,
          capitalGainDistributionsDollars: qdcgtwCapGainDollars,
          scheduleDLine15Dollars: schD.isAttached
            ? schD.netLongTermGainOrLossDollars
            : hasForm4952Line4gElection
              ? state.line7aCapitalGainDistributions
              : undefined,
          scheduleDLine16Dollars: schD.isAttached
            ? schD.combinedNetGainOrLossDollars
            : hasForm4952Line4gElection
              ? state.line7aCapitalGainDistributions
              : undefined,
          scheduleDLine18Dollars: schD.isAttached ? schD.collectibles28PctGainDollars : undefined,
          scheduleDLine19Dollars: schD.isAttached ? schD.unrecapturedSec1250GainDollars : undefined,
          ...(f4952Line4gDollars !== undefined ? { form4952Line4gDollars: f4952Line4gDollars } : {}),
          ...(f4952Line4eDollars !== undefined ? { form4952Line4eDollars: f4952Line4eDollars } : {}),
          requiresScheduleDTaxWorksheet:
            schD.requiresScheduleDTaxWorksheet || hasForm4952Line4gElection,
          record,
        });
        state.taxComputationMethod = 'FEITW';
        state.line16Tax = feitw.line6FinalTaxDollars;
        record(
          createRoundedLineTrace({
            lineId: 'f1040.line16',
            rawValueCents: feitw.finalTaxRawCents,
            outputDollars: state.line16Tax,
            inputs: ['f1040.line15', 'f2555.totalNetExcludedForMagiAndFeitw'],
            formulaId: 'feitw_irc_911f',
            authorityRef: withAuthorityLine(feitw.authorityRef, 'Form 1040 Line 16'),
          })
        );
      } else if (
        state.line15TaxableIncome > 0 &&
        (schD.requiresScheduleDTaxWorksheet || hasForm4952Line4gElection)
      ) {
        const ws = computeScheduleDTaxWorksheet({
          taxableIncomeDollars: state.line15TaxableIncome,
          qualifiedDividendsDollars: state.line3aQualifiedDividends,
          scheduleDLine15Dollars: schD.isAttached
            ? schD.netLongTermGainOrLossDollars
            : state.line7aCapitalGainDistributions,
          scheduleDLine16Dollars: schD.isAttached
            ? schD.combinedNetGainOrLossDollars
            : state.line7aCapitalGainDistributions,
          scheduleDLine18Dollars: schD.isAttached ? schD.collectibles28PctGainDollars : ZERO_DOLLARS,
          scheduleDLine19Dollars: schD.isAttached
            ? schD.unrecapturedSec1250GainDollars
            : ZERO_DOLLARS,
          ...(f4952Line4gDollars !== undefined ? { form4952Line4gDollars: f4952Line4gDollars } : {}),
          ...(f4952Line4eDollars !== undefined ? { form4952Line4eDollars: f4952Line4eDollars } : {}),
          filingStatus,
          ruleset,
        });
        state.taxComputationMethod = 'SCHEDULE_D_TAX_WORKSHEET';
        state.line16Tax = ws.line47FinalTaxDollars;
        for (const entry of ws.auditTrace) {
          record(entry);
        }
        record(
          createRoundedLineTrace({
            lineId: 'f1040.line16',
            rawValueCents: ws.finalTaxRawCents,
            outputDollars: state.line16Tax,
            inputs: ['schDWorksheet.line47'],
            formulaId: 'schedule_d_tax_worksheet',
            authorityRef: withAuthorityLine(ws.authorityRef, 'Form 1040 Line 16'),
          })
        );
      } else if (hasPreferentialIncome) {
        const qdcgtw = computeQdcgtw({
          taxableIncomeDollars: state.line15TaxableIncome,
          qualifiedDividendsDollars: state.line3aQualifiedDividends,
          capitalGainDistributionsDollars: qdcgtwCapGainDollars,
          filingStatus,
          ruleset,
        });

        state.taxComputationMethod = 'QDCGTW';
        state.line16Tax = qdcgtw.line25FinalTaxDollars;

        record(
          createDollarLineTrace({
            lineId: 'qdcgtw.line5',
            outputDollars: qdcgtw.line5OrdinaryIncome,
            inputs: ['f1040.line15', 'f1040.line3a', 'f1040.line7a'],
            formulaId: 'qdcgtw_ordinary_income',
            authorityRef: withAuthorityLine(qdcgtw.authorityRef, 'QDCGTW Line 5'),
          })
        );
        record(
          createDollarLineTrace({
            lineId: 'qdcgtw.line9',
            outputDollars: qdcgtw.line9TaxedAt0Pct,
            inputs: ['f1040.line15', 'qdcgtw.line5'],
            formulaId: 'qdcgtw_zero_pct_slice',
            authorityRef: withAuthorityLine(qdcgtw.authorityRef, 'QDCGTW Line 9'),
          })
        );
        record(
          createDollarLineTrace({
            lineId: 'qdcgtw.line17',
            outputDollars: qdcgtw.line17TaxedAt15Pct,
            inputs: ['f1040.line15', 'qdcgtw.line5', 'qdcgtw.line9'],
            formulaId: 'qdcgtw_fifteen_pct_slice',
            authorityRef: withAuthorityLine(qdcgtw.authorityRef, 'QDCGTW Line 17'),
          })
        );
        record(
          createDollarLineTrace({
            lineId: 'qdcgtw.line20',
            outputDollars: qdcgtw.line20TaxedAt20Pct,
            inputs: ['f1040.line15', 'qdcgtw.line9', 'qdcgtw.line17'],
            formulaId: 'qdcgtw_twenty_pct_slice',
            authorityRef: withAuthorityLine(qdcgtw.authorityRef, 'QDCGTW Line 20'),
          })
        );
        record(
          createRoundedLineTrace({
            lineId: 'qdcgtw.line22',
            rawValueCents: qdcgtw.line22OrdinaryTaxResult.rawValueCents,
            outputDollars: qdcgtw.line22OrdinaryTaxResult.taxDollars,
            inputs: ['qdcgtw.line5'],
            formulaId: `qdcgtw_ordinary_${qdcgtw.line22OrdinaryTaxResult.method.toLowerCase()}`,
            authorityRef: withAuthorityLine(
              qdcgtw.line22OrdinaryTaxResult.authorityRef,
              'QDCGTW Line 22'
            ),
          })
        );
        record(
          createRoundedLineTrace({
            lineId: 'qdcgtw.line24',
            rawValueCents: qdcgtw.line24RegularTaxAllIncomeResult.rawValueCents,
            outputDollars: qdcgtw.line24RegularTaxAllIncomeResult.taxDollars,
            inputs: ['f1040.line15'],
            formulaId: `qdcgtw_all_income_${qdcgtw.line24RegularTaxAllIncomeResult.method.toLowerCase()}`,
            authorityRef: withAuthorityLine(
              qdcgtw.line24RegularTaxAllIncomeResult.authorityRef,
              'QDCGTW Line 24'
            ),
          })
        );
        record(
          createRoundedLineTrace({
            lineId: 'qdcgtw.line25',
            rawValueCents: qdcgtw.finalTaxRawCents,
            outputDollars: qdcgtw.line25FinalTaxDollars,
            inputs: ['qdcgtw.line22', 'qdcgtw.line17', 'qdcgtw.line20', 'qdcgtw.line24'],
            formulaId: 'qdcgtw_min_worksheet_or_regular',
            authorityRef: withAuthorityLine(qdcgtw.authorityRef, 'QDCGTW Line 25'),
          })
        );
        record(
          createRoundedLineTrace({
            lineId: 'f1040.line16',
            rawValueCents: qdcgtw.finalTaxRawCents,
            outputDollars: state.line16Tax,
            inputs: ['qdcgtw.line25'],
            formulaId: 'qdcgtw',
            authorityRef: withAuthorityLine(qdcgtw.authorityRef, 'Form 1040 Line 16'),
          })
        );
      } else {
        const reg = computeRegularTax(state.line15TaxableIncome, filingStatus, ruleset);
        state.taxComputationMethod = reg.method;
        state.line16Tax = reg.taxDollars;

        record(
          createRoundedLineTrace({
            lineId: 'f1040.line16',
            rawValueCents: reg.rawValueCents,
            outputDollars: state.line16Tax,
            inputs: ['f1040.line15'],
            formulaId:
              reg.method === 'TAX_TABLE'
                ? 'irc_3_tax_table_midpoint'
                : 'tax_computation_worksheet',
            authorityRef: withAuthorityLine(reg.authorityRef, 'Form 1040 Line 16'),
          })
        );
      }
    },
  },
  {
    id: 'pass5_credits_and_other_taxes',
    dependsOn: ['pass1_income', 'pass3_deductions', 'pass4_tax'],
    run: ({ input, ruleset, roundingMode }, state, record) => {
      const f1040Auth = ruleset.capabilityManifest.forms.F1040.authority;
      const sch2Auth = ruleset.capabilityManifest.forms.SCH_2.authority;
      const schC = state.scheduleC!;
      const schSE = state.scheduleSE!;

      const form2555 = state.form2555!;
      const magiWithForm2555AddBack = addDollars(
        state.line11AdjustedGrossIncome,
        form2555.totalNetExcludedForMagiAndFeitwDollars
      );
      // Form 1040 Line 9 subtracted ONLY Form 2555 Line 45 (Schedule 1 Line 8d), never Line 50
      // (Schedule 1 Line 24j); add back Line 45 before flooring at $0.
      const worldwideGrossIncomeDollars = maxDollars(
        ZERO_DOLLARS,
        addDollars(state.line9TotalIncome, computeForm2555Line45ExclusionDollars(form2555))
      );

      // Pass 5 ordering:
      // 1. Form 1116 regular FTC runs FIRST against Form 1040 Line 16 regular tax (excluding AMT)
      // 2. Form 6251 AMT runs SECOND using Form 1040 Line 16, Form 1116 (Line 8 AMTFTC & Line 10), and Form 2555 (AMT FEITW)
      // 3. Schedule 8812 Credit Limit Worksheet A runs THIRD on max(0, Line 18 - Schedule 3 Line 1)
      const form1116 = computeForm1116Tier3({
        input,
        ruleset,
        roundingMode,
        agiDollars: state.line11AdjustedGrossIncome,
        taxableIncomeLine15Dollars: state.line15TaxableIncome,
        regularTaxBeforeCreditsDollars: state.line16Tax,
        seniorDeductionLine13aDollars:
          state.pass3!.schedule1APartV.allowableSeniorDeductionDollars,
        pass3: state.pass3!,
        scheduleD: state.scheduleD!,
        worldwideQualifiedDividendsDollars: state.line3aQualifiedDividends,
        form2555,
        worldwideGrossIncomeDollars,
        record,
      });
      state.form1116 = form1116;
      state.line20Schedule3NonrefundableCredits = form1116.schedule3Line1ForeignTaxCreditDollars;

      const form6251 = computeForm6251Tier2({
        input,
        ruleset,
        roundingMode,
        agiDollars: state.line11AdjustedGrossIncome,
        pass3: state.pass3!,
        scheduleD: state.scheduleD!,
        line3aQualifiedDividendsDollars: state.line3aQualifiedDividends,
        line7aCapitalGainDistributionsDollars: state.line7aCapitalGainDistributions,
        regularTaxLine16Dollars: state.line16Tax,
        form1116,
        form2555,
        worldwideGrossIncomeDollars,
        form4562AmtDepreciationAdjustmentDollars: state.form4562!.amtDepreciationAdjustmentLine2lDollars,
        record,
      });
      state.form6251 = form6251;
      const sch2Line1 = form6251.amtTaxLine11Dollars;
      const sch2Line1a = state.form8962!.excessAptcRepaymentLine29Dollars;
      state.line17Schedule2PartITax = addDollars(sch2Line1, sch2Line1a);
      state.line18TaxPlusSchedule2 = addDollars(state.line16Tax, state.line17Schedule2PartITax);

      const earnedIncomeForActc = maxDollars(
        ZERO_DOLLARS,
        addDollars(
          state.line1zTotalWages,
          state.schedule1?.line8kStockOptionsDollars ?? ZERO_DOLLARS,
          subDollars(schC.totalNetProfitOrLossDollars, schSE.halfSeDeductionDollars)
        )
      );

      // Unified Pass 5 credit ordering (Credit Limit Worksheet):
      // Form 1116 (Sch 3 Line 1) -> Form 2441 (Sch 3 Line 2) -> Form 8863 nonref (Sch 3 Line 3)
      // -> Form 8880 (Sch 3 Line 4) -> Schedule 8812 CTC/ODC (Form 1040 Line 19)
      const taxLimitBefore2441Dollars = maxDollars(
        ZERO_DOLLARS,
        subDollars(state.line18TaxPlusSchedule2, form1116.schedule3Line1ForeignTaxCreditDollars)
      );
      const form2441 = computeForm2441PartIICredit({
        input,
        ruleset,
        roundingMode,
        partIII: state.form2441PartIII!,
        agiDollars: state.line11AdjustedGrossIncome,
        taxLimitBefore2441Dollars,
        earnedIncomeByOwner: state.form2441EarnedIncomeByOwner!,
        record,
      });
      state.form2441 = form2441;

      const taxLimitBefore8863Dollars = maxDollars(
        ZERO_DOLLARS,
        subDollars(taxLimitBefore2441Dollars, form2441.allowableCreditLine11Dollars)
      );
      const form8863 = computeForm8863Tier4({
        input,
        ruleset,
        roundingMode,
        agiDollars: state.line11AdjustedGrossIncome,
        form2555ExcludedDollars: form2555.totalNetExcludedForMagiAndFeitwDollars,
        taxLimitBefore8863Dollars,
        record,
      });
      state.form8863 = form8863;

      const taxLimitBeforeSaversDollars = maxDollars(
        ZERO_DOLLARS,
        subDollars(taxLimitBefore8863Dollars, form8863.nonrefundableCreditLine19Dollars)
      );
      const form8880 = computeForm8880Tier4({
        input,
        ruleset,
        roundingMode,
        agiDollars: state.line11AdjustedGrossIncome,
        form2555ExcludedDollars: form2555.totalNetExcludedForMagiAndFeitwDollars,
        taxLimitBeforeSaversDollars,
        record,
      });
      state.form8880 = form8880;

      const taxLimitBefore8801Dollars = maxDollars(
        ZERO_DOLLARS,
        subDollars(taxLimitBeforeSaversDollars, form8880.allowableCreditLine12Dollars)
      );
      const form8801 = computeForm8801Tier7({
        input,
        ruleset,
        form6251,
        line22RegularTaxReducedByOtherCreditsDollars: maxDollars(
          ZERO_DOLLARS,
          subDollars(taxLimitBefore8801Dollars, form6251.amtTaxLine11Dollars)
        ),
        record,
      });
      state.form8801 = form8801;

      state.line20Schedule3NonrefundableCredits = addDollars(
        form1116.schedule3Line1ForeignTaxCreditDollars,
        form2441.allowableCreditLine11Dollars,
        form8863.nonrefundableCreditLine19Dollars,
        form8880.allowableCreditLine12Dollars,
        form8801.allowableCreditLine25Dollars
      );

      const regularTaxAfterSch3CreditsDollars = maxDollars(
        ZERO_DOLLARS,
        subDollars(state.line18TaxPlusSchedule2, state.line20Schedule3NonrefundableCredits)
      );

      const sch8812 = computeSchedule8812Tier1(
        input,
        ruleset,
        magiWithForm2555AddBack,
        earnedIncomeForActc,
        regularTaxAfterSch3CreditsDollars,
        form2555.barsRefundableActc,
        record
      );
      state.schedule8812 = sch8812;

      state.line19ChildTaxCredit = sch8812.nonrefundableCreditLine19Dollars;
      state.line21TotalCredits = addDollars(
        state.line19ChildTaxCredit,
        state.line20Schedule3NonrefundableCredits
      );
      state.line22TaxAfterCredits = maxDollars(
        ZERO_DOLLARS,
        subDollars(state.line18TaxPlusSchedule2, state.line21TotalCredits)
      );

      const form5329 = computeForm5329Tier4({
        input,
        ruleset,
        form8889: state.form8889!,
        traditionalIra: state.traditionalIra!,
        form8606: state.form8606!,
        record,
      });
      state.form5329 = form5329;

      const form8959 = computeForm8959Tier2({
        input,
        ruleset,
        roundingMode,
        scheduleSE: schSE,
        record,
      });
      state.form8959 = form8959;

      const form8960 = computeForm8960Tier2({
        input,
        ruleset,
        roundingMode,
        agiDollars: state.line11AdjustedGrossIncome,
        taxableInterestDollars: state.line2bTaxableInterest,
        ordinaryDividendsDollars: state.line3bOrdinaryDividends,
        capitalGainDistributionsDollars: state.line7aCapitalGainDistributions,
        scheduleD: state.scheduleD!,
        scheduleE: state.scheduleE!,
        form8582: state.form8582!,
        scheduleA: state.scheduleA!,
        ...(state.form4952?.isAttached ? { form4952: state.form4952 } : {}),
        netPassiveRentalAndRoyaltiesDollars: state.netPassiveRentalAndRoyaltiesForNiitDollars,
        form2555ExcludedDollars: computeForm2555NiitMagiAddBackDollars(form2555),
        form4797NiitAdjustmentDollars: state.form4797!.niitForm8960AdjustmentDollars,
        record,
      });
      state.form8960 = form8960;

      const sch2Line3 = state.line17Schedule2PartITax;
      const sch2Line4 = schSE.totalSelfEmploymentTaxDollars;
      const sch2Line8 = form5329.totalAdditionalTaxLine8Dollars;
      const sch2Line11 = form8959.totalAdditionalMedicareTaxLine18Dollars;
      const sch2Line12 = form8960.netInvestmentIncomeTaxLine17Dollars;
      const sch2Line17c = state.form8889!.additionalTaxLine17bDollars;
      const sch2Line21 = addDollars(sch2Line4, sch2Line8, sch2Line11, sch2Line12, sch2Line17c);
      state.schedule2 = Object.freeze({
        isAttached: sch2Line3 > 0 || sch2Line21 > 0,
        line1AmtTaxDollars: sch2Line1,
        ...(sch2Line1a > 0 ? { line1aExcessAptcRepaymentDollars: sch2Line1a } : {}),
        line3PartITotalDollars: sch2Line3,
        line4SelfEmploymentTaxDollars: sch2Line4,
        ...(sch2Line8 > 0 ? { line8AdditionalTaxPlansDollars: sch2Line8 } : {}),
        line11AdditionalMedicareTaxDollars: sch2Line11,
        line12NetInvestmentIncomeTaxDollars: sch2Line12,
        ...(sch2Line17c > 0 ? { line17cHsaAdditionalTaxDollars: sch2Line17c } : {}),
        line21TotalOtherTaxesDollars: sch2Line21,
      });

      state.line23OtherTaxes = sch2Line21;
      state.line24TotalTax = addDollars(state.line22TaxAfterCredits, state.line23OtherTaxes);

      if (state.line17Schedule2PartITax > 0) {
        record(
          createDollarLineTrace({
            lineId: 'f1040.line17',
            outputDollars: state.line17Schedule2PartITax,
            inputs: [
              'f6251.amtTaxLine11',
              ...(sch2Line1a > 0 ? ['f8962.line29'] : []),
            ],
            formulaId: sch2Line1a > 0 ? 'carry_schedule2_part_i_amt_and_aptc' : 'carry_schedule2_part_i_amt',
            authorityRef: withAuthorityLine(sch2Auth, 'Schedule 2 Line 3 / Form 1040 Line 17'),
          })
        );
      }

      record(
        createDollarLineTrace({
          lineId: 'f1040.line18',
          outputDollars: state.line18TaxPlusSchedule2,
          inputs: ['f1040.line16', 'f1040.line17'],
          formulaId: 'sum_tax_plus_schedule2_part_i',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 18'),
        })
      );

      if (sch8812.isAttached || state.line19ChildTaxCredit > 0) {
        record(
          createDollarLineTrace({
            lineId: 'f1040.line19',
            outputDollars: state.line19ChildTaxCredit,
            inputs: ['sch8812.line14.nonrefundableLine19'],
            formulaId: 'carry_schedule8812_line14',
            authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 19'),
          })
        );
      }

      record(
        createDollarLineTrace({
          lineId: 'f1040.line22',
          outputDollars: state.line22TaxAfterCredits,
          inputs: ['f1040.line18', 'f1040.line21'],
          formulaId: 'max_zero_tax_minus_credits',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 22'),
        })
      );

      if (state.line23OtherTaxes > 0) {
        record(
          createDollarLineTrace({
            lineId: 'f1040.line23',
            outputDollars: state.line23OtherTaxes,
            inputs: [
              'schSE.totalTax',
              ...(sch2Line8 > 0 ? ['f5329.line8'] : []),
              'f8959.line18',
              'f8960.line17',
              ...(sch2Line17c > 0 ? ['f8889.line17b.additionalTax'] : []),
            ],
            formulaId: 'schedule_2_line21_other_taxes',
            authorityRef: withAuthorityLine(sch2Auth, 'Schedule 2 Line 21 / Form 1040 Line 23'),
          })
        );
      }

      record(
        createDollarLineTrace({
          lineId: 'f1040.line24',
          outputDollars: state.line24TotalTax,
          inputs: ['f1040.line22', 'f1040.line23'],
          formulaId: 'sum_total_tax',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 24'),
        })
      );
    },
  },
  {
    id: 'pass7_payments',
    dependsOn: ['pass1_income', 'pass5_credits_and_other_taxes'],
    run: ({ input, ruleset, roundingMode }, state, record) => {
      const f1040Auth = ruleset.capabilityManifest.forms.F1040.authority;
      const sch3Auth = ruleset.capabilityManifest.forms.SCH_3.authority;
      const oasdiAuth = ruleset.payroll.oasdiMaxEmployeeWithholdingCents.authority;

      const line25a = aggregateCentsForLine(
        input.income.w2.map((slip) => slip.box2FedTaxWithheldCents),
        roundingMode
      );
      state.line25aWithheldW2 = line25a.outputDollars;

      const line25b = aggregateCentsForLine(
        [
          ...input.income.interest1099.map((slip) => slip.box4FedTaxWithheldCents),
          ...input.income.dividends1099.map((slip) => slip.box4FedTaxWithheldCents),
          ...input.income.retirement1099R.map((slip) => slip.box4FedTaxWithheldCents),
          ...input.income.ssa1099.map((slip) => slip.box6FedTaxWithheldCents),
          ...input.income.form1099G.map((slip) => slip.box4FedTaxWithheldCents),
          ...input.income.gamblingW2G.map((slip) => slip.box4FedTaxWithheldCents),
        ],
        roundingMode
      );
      state.line25bWithheld1099 = line25b.outputDollars;

      const line25c = aggregateCentsForLine(
        [input.payments.otherFederalWithholdingCents],
        roundingMode
      );
      const excessMedicareCredit =
        state.form8959!.excessBox6MedicareWithholdingCreditLine24Dollars;
      state.line25cWithheldOther = addDollars(line25c.outputDollars, excessMedicareCredit);

      state.line25dTotalWithheld = addDollars(
        state.line25aWithheldW2,
        state.line25bWithheld1099,
        state.line25cWithheldOther
      );

      const line26 = aggregateCentsForLine(
        [
          input.payments.estimatedTaxPaymentsCents,
          input.payments.appliedPriorYearOverpaymentCents,
        ],
        roundingMode
      );
      state.line26EstimatedTaxPayments = line26.outputDollars;

      const effectiveExtensionPaymentCents =
        input.payments.extensionPaymentCents > 0
          ? input.payments.extensionPaymentCents
          : (input.extension4868?.amountPaidWithExtensionCents ?? ZERO_CENTS);

      const sch3Result = computeSchedule3Tier0({
        w2s: input.income.w2,
        extensionPaymentCents: effectiveExtensionPaymentCents,
        ruleset,
        roundingMode,
      });
      const line1ForeignTaxCreditDollars =
        state.form1116!.schedule3Line1ForeignTaxCreditDollars;
      const line2ChildDependentCareCreditDollars = state.form2441!.allowableCreditLine11Dollars;
      const line3EducationCreditsDollars = state.form8863!.nonrefundableCreditLine19Dollars;
      const line4SaversCreditDollars = state.form8880!.allowableCreditLine12Dollars;
      const line6bMinimumTaxCreditDollars = state.form8801!.allowableCreditLine25Dollars;
      const line8TotalNonrefundableCreditsDollars = state.line20Schedule3NonrefundableCredits;
      const line9NetPremiumTaxCreditDollars = state.form8962!.netPremiumTaxCreditLine26Dollars;
      const line15TotalOtherPaymentsDollars = addDollars(
        sch3Result.schedule3.line15TotalOtherPaymentsDollars,
        line9NetPremiumTaxCreditDollars
      );
      state.schedule3 = Object.freeze({
        ...sch3Result.schedule3,
        isAttached:
          sch3Result.schedule3.isAttached ||
          line8TotalNonrefundableCreditsDollars > 0 ||
          line9NetPremiumTaxCreditDollars > 0,
        line1ForeignTaxCreditDollars,
        ...(line2ChildDependentCareCreditDollars > 0
          ? { line2ChildDependentCareCreditDollars }
          : {}),
        ...(line3EducationCreditsDollars > 0 ? { line3EducationCreditsDollars } : {}),
        ...(line4SaversCreditDollars > 0 ? { line4SaversCreditDollars } : {}),
        ...(line6bMinimumTaxCreditDollars > 0 ? { line6bMinimumTaxCreditDollars } : {}),
        line8TotalNonrefundableCreditsDollars,
        ...(line9NetPremiumTaxCreditDollars > 0 ? { line9NetPremiumTaxCreditDollars } : {}),
        line15TotalOtherPaymentsDollars,
      });
      state.excessSsDiagnostics = sch3Result.excessSsDiagnostics;

      const w2Box11NonqualifiedDollars = aggregateCentsForLine(
        input.income.w2.map((w2) => minCents(w2.box1WagesCents, w2.box11NonqualifiedPlansCents)),
        roundingMode
      ).outputDollars;
      const eitcEarnedIncomeDollars = maxDollars(
        ZERO_DOLLARS,
        addDollars(
          subDollars(state.line1zTotalWages, w2Box11NonqualifiedDollars),
          state.schedule1?.line8kStockOptionsDollars ?? ZERO_DOLLARS,
          subDollars(
            state.scheduleC!.totalNetProfitOrLossDollars,
            state.scheduleSE!.halfSeDeductionDollars
          )
        )
      );
      const eitcInvestmentIncomeDollars = computeEitcInvestmentIncomeDollars({
        line2aTaxExemptInterestDollars: state.line2aTaxExemptInterest,
        line2bTaxableInterestDollars: state.line2bTaxableInterest,
        line3bOrdinaryDividendsDollars: state.line3bOrdinaryDividends,
        line7aCapitalGainOrLossDollars: state.line7aCapitalGainDistributions,
        netPassiveRentalAndRoyaltiesDollars: state.netPassiveRentalAndRoyaltiesForNiitDollars,
      });
      const scheduleEic = computeScheduleEicTier4({
        input,
        ruleset,
        earnedIncomeDollars: eitcEarnedIncomeDollars,
        agiDollars: state.line11AdjustedGrossIncome,
        investmentIncomeDollars: eitcInvestmentIncomeDollars,
        form2555: state.form2555,
        record,
      });
      state.scheduleEic = scheduleEic;
      state.line27EarnedIncomeCredit = scheduleEic.creditDollars;

      state.line28AdditionalChildTaxCredit = state.schedule8812!.additionalChildTaxCreditLine28Dollars;
      state.line29AmericanOpportunityCredit = state.form8863!.refundableAotcLine8Dollars;
      state.line31Schedule3Line15Payments = line15TotalOtherPaymentsDollars;
      state.line32TotalOtherPayments = addDollars(
        state.line27EarnedIncomeCredit,
        state.line28AdditionalChildTaxCredit,
        state.line29AmericanOpportunityCredit,
        state.line31Schedule3Line15Payments
      );
      state.line33TotalPayments = addDollars(
        state.line25dTotalWithheld,
        state.line26EstimatedTaxPayments,
        state.line32TotalOtherPayments
      );

      const preExtensionPaymentsFor4868 = addDollars(
        state.line25dTotalWithheld,
        state.line26EstimatedTaxPayments,
        state.line27EarnedIncomeCredit,
        state.line28AdditionalChildTaxCredit,
        state.line29AmericanOpportunityCredit,
        line9NetPremiumTaxCreditDollars,
        sch3Result.schedule3.line11ExcessSocialSecurityWithheldDollars
      );
      state.form4868 = computeForm4868Tier2({
        input,
        ruleset,
        roundingMode,
        totalTaxLine24Dollars: state.line24TotalTax,
        totalPaymentsExcludingExtensionDollars: preExtensionPaymentsFor4868,
        record,
      });

      if (state.line33TotalPayments > state.line24TotalTax) {
        state.line34Overpaid = subDollars(state.line33TotalPayments, state.line24TotalTax);
        state.line35aRefunded = state.line34Overpaid;
        state.line37AmountYouOwe = ZERO_DOLLARS;
      } else {
        state.line34Overpaid = ZERO_DOLLARS;
        state.line35aRefunded = ZERO_DOLLARS;
        state.line37AmountYouOwe = subDollars(state.line24TotalTax, state.line33TotalPayments);
      }

      record(
        createRoundedLineTrace({
          lineId: 'f1040.line25a',
          rawValueCents: line25a.rawValueCents,
          outputDollars: state.line25aWithheldW2,
          inputs: ['income.w2[*].box2FedTaxWithheldCents'],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 25a'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line25b',
          rawValueCents: line25b.rawValueCents,
          outputDollars: state.line25bWithheld1099,
          inputs: [
            'income.interest1099[*].box4FedTaxWithheldCents',
            'income.dividends1099[*].box4FedTaxWithheldCents',
            'income.retirement1099R[*].box4FedTaxWithheldCents',
            'income.ssa1099[*].box6FedTaxWithheldCents',
            'income.form1099G[*].box4FedTaxWithheldCents',
            'income.gamblingW2G[*].box4FedTaxWithheldCents',
          ],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 25b'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line25c',
          rawValueCents: line25c.rawValueCents,
          outputDollars: state.line25cWithheldOther,
          inputs: ['payments.otherFederalWithholdingCents'],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 25c'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line25d',
          outputDollars: state.line25dTotalWithheld,
          inputs: ['f1040.line25a', 'f1040.line25b', 'f1040.line25c'],
          formulaId: 'sum_total_withheld',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 25d'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'f1040.line26',
          rawValueCents: line26.rawValueCents,
          outputDollars: state.line26EstimatedTaxPayments,
          inputs: [
            'payments.estimatedTaxPaymentsCents',
            'payments.appliedPriorYearOverpaymentCents',
          ],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 26'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'sch3.line10',
          rawValueCents: sch3Result.line10RawValueCents,
          outputDollars: sch3Result.schedule3.line10ExtensionPaymentDollars,
          inputs: ['payments.extensionPaymentCents'],
          formulaId: `aggregate(${roundingMode})`,
          authorityRef: withAuthorityLine(sch3Auth, 'Schedule 3 Line 10'),
        })
      );
      record(
        createRoundedLineTrace({
          lineId: 'sch3.line11',
          rawValueCents: sch3Result.line11RawValueCents,
          outputDollars: sch3Result.schedule3.line11ExcessSocialSecurityWithheldDollars,
          inputs: ['income.w2[*].employer_ref', 'income.w2[*].box4SsTaxWithheldCents'],
          formulaId: 'excess_ss_multi_employer_by_owner',
          authorityRef: withAuthorityLine(oasdiAuth, 'Schedule 3 Line 11'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'sch3.line15',
          outputDollars: state.schedule3.line15TotalOtherPaymentsDollars,
          inputs: [
            ...(line9NetPremiumTaxCreditDollars > 0 ? ['f8962.line26'] : []),
            'sch3.line10',
            'sch3.line11',
          ],
          formulaId: 'sum_schedule_3_part_ii',
          authorityRef: withAuthorityLine(sch3Auth, 'Schedule 3 Line 15'),
        })
      );
      if (state.line29AmericanOpportunityCredit > 0) {
        record(
          createDollarLineTrace({
            lineId: 'f1040.line29',
            outputDollars: state.line29AmericanOpportunityCredit,
            inputs: ['f8863.line8'],
            formulaId: 'carry_form8863_line8',
            authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 29'),
          })
        );
      }
      record(
        createDollarLineTrace({
          lineId: 'f1040.line31',
          outputDollars: state.line31Schedule3Line15Payments,
          inputs: ['sch3.line15'],
          formulaId: 'carry_schedule3_line15',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 31'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line32',
          outputDollars: state.line32TotalOtherPayments,
          inputs: [
            ...(state.line27EarnedIncomeCredit > 0 ? ['f1040.line27'] : []),
            'f1040.line28',
            ...(state.line29AmericanOpportunityCredit > 0 ? ['f1040.line29'] : []),
            'f1040.line31',
          ],
          formulaId: 'sum_other_payments',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 32'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line33',
          outputDollars: state.line33TotalPayments,
          inputs: ['f1040.line25d', 'f1040.line26', 'f1040.line32'],
          formulaId: 'sum_total_payments',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 33'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line34',
          outputDollars: state.line34Overpaid,
          inputs: ['f1040.line33', 'f1040.line24'],
          formulaId: 'max_zero_payments_minus_tax',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 34'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line35a',
          outputDollars: state.line35aRefunded,
          inputs: ['f1040.line34'],
          formulaId: 'refund_all_overpaid',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 35a'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'f1040.line37',
          outputDollars: state.line37AmountYouOwe,
          inputs: ['f1040.line24', 'f1040.line33'],
          formulaId: 'max_zero_tax_minus_payments',
          authorityRef: withAuthorityLine(f1040Auth, 'Form 1040 Line 37'),
        })
      );
    },
  },
];

/**
 * Compiles a raw or parsed zero-PII `TaxIRReturnInput` through the deterministic
 * Tier 0 calculation DAG (`Pass 0 -> Pass 1 -> Pass 3 -> Pass 4 -> Pass 7`),
 * producing an immutable `ComputedFederalReturn` with `AuditTrace` and three-tier `hashes`.
 */
export function calculateReturn(
  rawInput: TaxIRReturnInputRaw | TaxIRReturnInput,
  options?: CalcOptions
): ComputedFederalReturn {
  // Pass 0: Validate via @taxir/core schema and canonicalize *_ref arrays
  const parsed = TaxIRReturnInputSchema.parse(rawInput);
  const input = canonicalizeRefArrays(parsed);
  const ruleset = getRuleset(input.taxYear);
  const roundingMode = options?.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const calcVersion = options?.calcVersion ?? CALC_VERSION;

  const initialState: CalcWorkingState = {
    line1aWages: ZERO_DOLLARS,
    line1bHouseholdWages: ZERO_DOLLARS,
    line1cTipIncome: ZERO_DOLLARS,
    line1eDependentCareBenefits: ZERO_DOLLARS,
    line1hOtherEarnedIncome: ZERO_DOLLARS,
    line1zTotalWages: ZERO_DOLLARS,
    line2aTaxExemptInterest: ZERO_DOLLARS,
    line2bTaxableInterest: ZERO_DOLLARS,
    line3aQualifiedDividends: ZERO_DOLLARS,
    line3bOrdinaryDividends: ZERO_DOLLARS,
    line4aIraDistributions: ZERO_DOLLARS,
    line4bTaxableIraDistributions: ZERO_DOLLARS,
    line5aPensionsAnnuities: ZERO_DOLLARS,
    line5bTaxablePensionsAnnuities: ZERO_DOLLARS,
    line6aSocialSecurityBenefits: ZERO_DOLLARS,
    line6bTaxableSocialSecurity: ZERO_DOLLARS,
    line7aCapitalGainDistributions: ZERO_DOLLARS,
    line8AdditionalIncome: ZERO_DOLLARS,
    line9TotalIncome: ZERO_DOLLARS,
    line10AdjustmentsToIncome: ZERO_DOLLARS,
    line11AdjustedGrossIncome: ZERO_DOLLARS,
    line12eStandardDeduction: ZERO_DOLLARS,
    line12eDeductionMethod: 'STANDARD',
    line12fNonItemizerCharitableDeduction: ZERO_DOLLARS,
    line13aSchedule1APartV: ZERO_DOLLARS,
    line13bQbiDeduction: ZERO_DOLLARS,
    line14TotalDeductions: ZERO_DOLLARS,
    line15TaxableIncome: ZERO_DOLLARS,
    line16Tax: ZERO_DOLLARS,
    line17Schedule2PartITax: ZERO_DOLLARS,
    line18TaxPlusSchedule2: ZERO_DOLLARS,
    line19ChildTaxCredit: ZERO_DOLLARS,
    line20Schedule3NonrefundableCredits: ZERO_DOLLARS,
    line21TotalCredits: ZERO_DOLLARS,
    line22TaxAfterCredits: ZERO_DOLLARS,
    line23OtherTaxes: ZERO_DOLLARS,
    line24TotalTax: ZERO_DOLLARS,
    taxComputationMethod: 'TAX_TABLE',
    netPassiveRentalAndRoyaltiesForNiitDollars: ZERO_DOLLARS,
    line25aWithheldW2: ZERO_DOLLARS,
    line25bWithheld1099: ZERO_DOLLARS,
    line25cWithheldOther: ZERO_DOLLARS,
    line25dTotalWithheld: ZERO_DOLLARS,
    line26EstimatedTaxPayments: ZERO_DOLLARS,
    line27EarnedIncomeCredit: ZERO_DOLLARS,
    line28AdditionalChildTaxCredit: ZERO_DOLLARS,
    line29AmericanOpportunityCredit: ZERO_DOLLARS,
    line31Schedule3Line15Payments: ZERO_DOLLARS,
    line32TotalOtherPayments: ZERO_DOLLARS,
    line33TotalPayments: ZERO_DOLLARS,
    line34Overpaid: ZERO_DOLLARS,
    line35aRefunded: ZERO_DOLLARS,
    line37AmountYouOwe: ZERO_DOLLARS,
    excessSsDiagnostics: Object.freeze({}),
  };

  const dagResult = runDagPasses(
    TIER0_DAG_PASSES,
    { input, ruleset, roundingMode },
    initialState
  );

  const s = dagResult.state;
  const f1040: ComputedForm1040Tier0 = Object.freeze({
    line1aWages: s.line1aWages,
    ...(s.line1bHouseholdWages > 0 ? { line1bHouseholdWages: s.line1bHouseholdWages } : {}),
    ...(s.line1cTipIncome > 0 ? { line1cTipIncome: s.line1cTipIncome } : {}),
    ...(s.line1eDependentCareBenefits > 0
      ? { line1eDependentCareBenefits: s.line1eDependentCareBenefits }
      : {}),
    ...(s.line1hOtherEarnedIncome > 0 ? { line1hOtherEarnedIncome: s.line1hOtherEarnedIncome } : {}),
    line1zTotalWages: s.line1zTotalWages,
    line2aTaxExemptInterest: s.line2aTaxExemptInterest,
    line2bTaxableInterest: s.line2bTaxableInterest,
    line3aQualifiedDividends: s.line3aQualifiedDividends,
    line3bOrdinaryDividends: s.line3bOrdinaryDividends,
    line4aIraDistributions: s.line4aIraDistributions,
    line4bTaxableIraDistributions: s.line4bTaxableIraDistributions,
    line5aPensionsAnnuities: s.line5aPensionsAnnuities,
    line5bTaxablePensionsAnnuities: s.line5bTaxablePensionsAnnuities,
    ...(s.socialSecurity!.hasBenefits
      ? {
          line6aSocialSecurityBenefits: s.line6aSocialSecurityBenefits,
          line6bTaxableSocialSecurity: s.line6bTaxableSocialSecurity,
        }
      : {}),
    line7aCapitalGainDistributions: s.line7aCapitalGainDistributions,
    line8AdditionalIncome: s.line8AdditionalIncome,
    line9TotalIncome: s.line9TotalIncome,
    line10AdjustmentsToIncome: s.line10AdjustmentsToIncome,
    line11AdjustedGrossIncome: s.line11AdjustedGrossIncome,
    line12eStandardDeduction: s.line12eStandardDeduction,
    line12eDeductionMethod: s.line12eDeductionMethod,
    line12fNonItemizerCharitableDeduction: s.line12fNonItemizerCharitableDeduction,
    line13aSchedule1APartV: s.line13aSchedule1APartV,
    line13aSchedule1ATotal: s.line13aSchedule1APartV,
    line13bQbiDeduction: s.line13bQbiDeduction,
    line14TotalDeductions: s.line14TotalDeductions,
    line15TaxableIncome: s.line15TaxableIncome,
    line16Tax: s.line16Tax,
    line17Schedule2PartITax: s.line17Schedule2PartITax,
    line18TaxPlusSchedule2: s.line18TaxPlusSchedule2,
    line19ChildTaxCredit: s.line19ChildTaxCredit,
    line20Schedule3NonrefundableCredits: s.line20Schedule3NonrefundableCredits,
    line21TotalCredits: s.line21TotalCredits,
    line22TaxAfterCredits: s.line22TaxAfterCredits,
    line23OtherTaxes: s.line23OtherTaxes,
    line24TotalTax: s.line24TotalTax,
    line25aWithheldW2: s.line25aWithheldW2,
    line25bWithheld1099: s.line25bWithheld1099,
    line25cWithheldOther: s.line25cWithheldOther,
    line25dTotalWithheld: s.line25dTotalWithheld,
    line26EstimatedTaxPayments: s.line26EstimatedTaxPayments,
    ...(s.line27EarnedIncomeCredit > 0 ? { line27EarnedIncomeCredit: s.line27EarnedIncomeCredit } : {}),
    line28AdditionalChildTaxCredit: s.line28AdditionalChildTaxCredit,
    ...(s.line29AmericanOpportunityCredit > 0
      ? { line29AmericanOpportunityCredit: s.line29AmericanOpportunityCredit }
      : {}),
    line31Schedule3Line15Payments: s.line31Schedule3Line15Payments,
    line32TotalOtherPayments: s.line32TotalOtherPayments,
    line33TotalPayments: s.line33TotalPayments,
    line34Overpaid: s.line34Overpaid,
    line35aRefunded: s.line35aRefunded,
    line37AmountYouOwe: s.line37AmountYouOwe,
    taxComputationMethod: s.taxComputationMethod,
  });

  const scheduleB = s.scheduleB!;
  const schedule3 = s.schedule3!;
  const schedule1 = s.schedule1!;
  const schedule2 = s.schedule2!;
  const scheduleA = s.scheduleA!;
  const schedule1APartV = s.schedule1APartV!;
  const pass3 = s.pass3!;
  const scheduleC = s.scheduleC!;
  const scheduleSE = s.scheduleSE!;
  const form8995 = s.form8995!;
  const schedule8812 = s.schedule8812!;
  const form8889 = s.form8889!;
  const form1099R = s.form1099R!;
  const form8949 = s.form8949!;
  const scheduleD = s.scheduleD!;
  const scheduleE = s.scheduleE!;
  const form8582 = s.form8582!;
  const form8959 = s.form8959!;
  const form8960 = s.form8960!;
  const form6251 = s.form6251!;
  const form4868 = s.form4868!;
  const form2555 = s.form2555!;
  const form1116 = s.form1116!;
  const form8938 = s.form8938!;
  const form8606 = s.form8606!;
  const espp = s.espp!;
  const socialSecurity = s.socialSecurity!;
  const traditionalIra = s.traditionalIra!;
  const studentLoanInterest = s.studentLoanInterest!;
  const form8880 = s.form8880!;
  const scheduleEic = s.scheduleEic!;
  const form2441 = s.form2441!;
  const form8863 = s.form8863!;
  const form8962 = s.form8962!;
  const form5329 = s.form5329!;
  const form4562 = s.form4562!;
  const form8829 = s.form8829!;
  const form4797 = s.form4797!;
  const scheduleK1 = s.scheduleK1;
  const form461 = s.form461;
  const form3921 = s.form3921;
  const form8801 = s.form8801;
  const form4952 = s.form4952;
  const form8283 = s.form8283;
  const form4547 = s.form4547;

  const forms = Object.freeze({
    f1040,
    scheduleB,
    schedule3,
    schedule1,
    schedule2,
    scheduleA,
    schedule1APartV,
    pass3,
    scheduleC,
    scheduleSE,
    form8995,
    schedule8812,
    form8889,
    form1099R,
    form8949,
    scheduleD,
    scheduleE,
    form8582,
    form8959,
    form8960,
    form6251,
    form4868,
    form2555,
    form1116,
    form8938,
    form8606,
    ...(espp.isAttached ? { espp } : {}),
    ...(socialSecurity.hasBenefits ? { socialSecurity } : {}),
    ...(s.schedule1A !== undefined ? { schedule1A: s.schedule1A } : {}),
    ...(traditionalIra.isActive ? { traditionalIra } : {}),
    ...(studentLoanInterest.isActive ? { studentLoanInterest } : {}),
    ...(form8880.isAttached || input.credits?.saversCredit8880 !== undefined ? { form8880 } : {}),
    ...(scheduleEic.creditDollars > 0 ? { scheduleEic } : {}),
    ...(form2441.isAttached ? { form2441 } : {}),
    ...(form8863.isAttached ? { form8863 } : {}),
    ...(form8962.isAttached ? { form8962 } : {}),
    ...(form5329.isAttached ? { form5329 } : {}),
    ...(form4562.isAttached ? { form4562 } : {}),
    ...(form8829.isAttached ? { form8829 } : {}),
    ...(form4797.isAttached ? { form4797 } : {}),
    ...(scheduleK1?.isAttached ? { scheduleK1 } : {}),
    ...(form461?.isAttached ? { form461 } : {}),
    ...(form3921?.isAttached ? { form3921 } : {}),
    ...(form8801?.isAttached ? { form8801 } : {}),
    ...(form4952?.isAttached ? { form4952 } : {}),
    ...(form8283?.isAttached ? { form8283 } : {}),
    ...(form4547?.isAttached ? { form4547 } : {}),
  });

  const attachedFormsList: FormId[] = ['F1040'];
  if (scheduleB.isAttached) {
    attachedFormsList.push('SCH_B');
  }
  if (schedule3.isAttached) {
    attachedFormsList.push('SCH_3');
  }
  if (schedule1.isAttached) {
    attachedFormsList.push('SCH_1');
  }
  if (schedule1APartV.isAttached || (s.schedule1A?.isAttached ?? false)) {
    attachedFormsList.push('SCH_1A');
  }
  if (schedule2.isAttached) {
    attachedFormsList.push('SCH_2');
  }
  if (scheduleA.isAttached) {
    attachedFormsList.push('SCH_A');
  }
  if (scheduleC.isAttached) {
    attachedFormsList.push('SCH_C');
  }
  if (scheduleD.isAttached) {
    attachedFormsList.push('SCH_D');
  }
  if (scheduleE.isAttached) {
    attachedFormsList.push('SCH_E');
  }
  if (scheduleK1?.isAttached) {
    attachedFormsList.push('SCH_K1');
  }
  if ((scheduleK1?.totalForm7203Attached ?? 0) > 0) {
    attachedFormsList.push('F7203');
  }
  if (form461?.isAttached) {
    attachedFormsList.push('F461');
  }
  if (form3921?.isAttached) {
    attachedFormsList.push('F3921');
  }
  if (form8801?.isAttached) {
    attachedFormsList.push('F8801');
  }
  if (form4952?.isAttached) {
    attachedFormsList.push('F4952');
  }
  if (form8283?.isAttached) {
    attachedFormsList.push('F8283');
  }
  if (form4547?.isAttached) {
    attachedFormsList.push('F4547');
  }
  if (scheduleSE.isAttached) {
    attachedFormsList.push('SCH_SE');
  }
  if (schedule8812.isAttached) {
    attachedFormsList.push('SCH_8812');
  }
  if (form2441.isAttached) {
    attachedFormsList.push('F2441');
  }
  if (form8863.isAttached) {
    attachedFormsList.push('F8863');
  }
  if (form8880.isAttached) {
    attachedFormsList.push('F8880');
  }
  if (scheduleEic.isAttached) {
    attachedFormsList.push('SCH_EIC');
  }
  if (form8962.isAttached) {
    attachedFormsList.push('F8962');
  }
  if (form5329.isAttached) {
    attachedFormsList.push('F5329');
  }
  if (form4562.isAttached) {
    attachedFormsList.push('F4562');
  }
  if (form8829.isAttached) {
    attachedFormsList.push('F8829');
  }
  if (form4797.isAttached) {
    attachedFormsList.push('F4797');
  }
  if (form8949.isAttached) {
    attachedFormsList.push('F8949');
  }
  if (form8995.isAttached) {
    attachedFormsList.push(form8995.formUsed === 'F8995A' ? 'F8995A' : 'F8995');
  }
  if (form8889.isAttached) {
    attachedFormsList.push('F8889');
  }
  if (form8582.isAttached) {
    attachedFormsList.push('F8582');
  }
  if (form8959.isAttached) {
    attachedFormsList.push('F8959');
  }
  if (form8960.isAttached) {
    attachedFormsList.push('F8960');
  }
  if (form6251.isAttached) {
    attachedFormsList.push('F6251');
  }
  if (form4868.isAttached) {
    attachedFormsList.push('F4868');
  }
  if (form2555.isAttached) {
    attachedFormsList.push('F2555');
  }
  if (form1116.isAttached) {
    attachedFormsList.push('F1116');
  }
  if (form8938.isAttached) {
    attachedFormsList.push('F8938');
  }
  if (form8606.isAttached) {
    attachedFormsList.push('F8606');
  }

  const baseStateHandoff = buildStateHandoff(
    input,
    f1040.line11AdjustedGrossIncome,
    f1040.line15TaxableIncome
  );
  const stateHandoff = Object.freeze({
    ...baseStateHandoff,
    byState: merge1099RIntoStateHandoff(baseStateHandoff.byState, input),
  });

  const hashes = computeAllDraftHashes({
    input: input as Record<string, unknown>,
    forms,
    schemaVersion: input.schemaVersion,
    calcVersion,
  });

  const unresolvedLineList: string[] = [];
  if (forms.scheduleE?.unresolvedLines !== undefined && forms.scheduleE.unresolvedLines.length > 0) {
    unresolvedLineList.push(...forms.scheduleE.unresolvedLines);
    unresolvedLineList.push('sch1.line5', 'f1040.line8', 'f1040.line9', 'f1040.line11');
    if (
      input.deductions.method === 'ITEMIZED' ||
      f1040.line12eDeductionMethod === 'ITEMIZED'
    ) {
      unresolvedLineList.push('f1040.line12e', 'f1040.line14');
    }
    if (
      (f1040.line13aSchedule1ATotal !== undefined && f1040.line13aSchedule1ATotal > 0) ||
      forms.schedule1A?.isAttached
    ) {
      unresolvedLineList.push('f1040.line13a', 'f1040.line14');
    }
    if (
      (f1040.line13bQbiDeduction !== undefined && f1040.line13bQbiDeduction > 0) ||
      forms.form8995?.isAttached
    ) {
      unresolvedLineList.push('f1040.line13b', 'f1040.line14');
    }
    unresolvedLineList.push('f1040.line15', 'f1040.line16');
    if (forms.schedule2?.isAttached) {
      unresolvedLineList.push('f1040.line17', 'f1040.line23');
    }
    unresolvedLineList.push('f1040.line18');
    if (
      forms.schedule8812?.isAttached ||
      (forms.schedule3?.line8TotalNonrefundableCreditsDollars ?? 0) > 0
    ) {
      unresolvedLineList.push('f1040.line19', 'f1040.line20', 'f1040.line21');
    }
    unresolvedLineList.push('f1040.line22', 'f1040.line24');
    if (
      forms.scheduleEic?.isAttached ||
      forms.schedule8812?.isAttached ||
      forms.form8863?.isAttached ||
      forms.form8962?.isAttached
    ) {
      unresolvedLineList.push(
        'f1040.line27',
        'f1040.line28',
        'f1040.line29',
        'f1040.line31',
        'f1040.line32',
        'f1040.line33'
      );
    }
    unresolvedLineList.push('f1040.line34', 'f1040.line35a', 'f1040.line37');
  }
  const unresolvedLines = Array.from(new Set(unresolvedLineList));

  return Object.freeze({
    schemaVersion: input.schemaVersion,
    calcVersion,
    taxYear: input.taxYear,
    filingStatus: input.header.filingStatus,
    roundingMode,
    forms,
    attachedForms: Object.freeze(attachedFormsList),
    excessSsDiagnostics: s.excessSsDiagnostics,
    stateHandoff,
    auditTrace: dagResult.auditTrace,
    hashes: Object.freeze(hashes),
    ...(unresolvedLines.length > 0 ? { unresolvedLines: Object.freeze(unresolvedLines) } : {}),
  });
}

/**
 * Pure data mapper converting a `ComputedFederalReturn` (and optional `Header` for
 * age/blind/dependent/MFS checkboxes) into a plain object structurally matching
 * `@taxir/pdf`'s `Form1040Tier0PdfInput` without coupling `@taxir/calc` to `@taxir/pdf`.
 */
export function toForm1040Tier0PdfInput(
  computed: ComputedFederalReturn,
  header?: Header
): Form1040Tier0PdfMappedInput {
  const { f1040 } = computed.forms;

  return Object.freeze({
    filingStatus: computed.filingStatus,
    scheduleDNotRequired:
      !(computed.forms.scheduleD?.isAttached ?? false) && f1040.line7aCapitalGainDistributions > 0,
    ...(header !== undefined
      ? {
          taxpayerCanBeClaimedAsDependent: header.canBeClaimedAsDependent,
          spouseCanBeClaimedAsDependent: header.spouseCanBeClaimedAsDependent,
          spouseItemizesSeparately: header.spouseItemizes,
          dualStatusAlien: header.residencyStatus === 'DUAL_STATUS',
          taxpayerAge65OrOlder: header.taxpayerAgeBand === '65_or_older',
          taxpayerIsBlind: header.isBlind,
          spouseAge65OrOlder: header.spouseAgeBand === '65_or_older',
          spouseIsBlind: header.spouseIsBlind,
        }
      : {}),
    line1aWages: f1040.line1aWages,
    ...(f1040.line1bHouseholdWages !== undefined
      ? { line1bHouseholdWages: f1040.line1bHouseholdWages }
      : {}),
    ...(f1040.line1cTipIncome !== undefined ? { line1cTipIncome: f1040.line1cTipIncome } : {}),
    ...(f1040.line1eDependentCareBenefits !== undefined
      ? { line1eDependentCareBenefits: f1040.line1eDependentCareBenefits }
      : {}),
    ...(f1040.line1hOtherEarnedIncome !== undefined
      ? { line1hOtherEarnedIncome: f1040.line1hOtherEarnedIncome }
      : {}),
    line1zTotalWages: f1040.line1zTotalWages,
    line2aTaxExemptInterest: f1040.line2aTaxExemptInterest,
    line2bTaxableInterest: f1040.line2bTaxableInterest,
    line3aQualifiedDividends: f1040.line3aQualifiedDividends,
    line3bOrdinaryDividends: f1040.line3bOrdinaryDividends,
    line4aIraDistributions: f1040.line4aIraDistributions ?? 0,
    line4bTaxableIraDistributions: f1040.line4bTaxableIraDistributions ?? 0,
    line5aPensionsAnnuities: f1040.line5aPensionsAnnuities ?? 0,
    line5bTaxablePensionsAnnuities: f1040.line5bTaxablePensionsAnnuities ?? 0,
    line6aSocialSecurityBenefits: f1040.line6aSocialSecurityBenefits ?? 0,
    line6bTaxableSocialSecurity: f1040.line6bTaxableSocialSecurity ?? 0,
    line7aCapitalGainOrLoss: f1040.line7aCapitalGainDistributions,
    line8AdditionalIncome: f1040.line8AdditionalIncome ?? 0,
    line9TotalIncome: f1040.line9TotalIncome,
    line10AdjustmentsToIncome: f1040.line10AdjustmentsToIncome,
    line11aAdjustedGrossIncome: f1040.line11AdjustedGrossIncome,
    line11bAdjustedGrossIncome: f1040.line11AdjustedGrossIncome,
    line12eDeductions: f1040.line12eStandardDeduction,
    line13aQbiDeduction: f1040.line13bQbiDeduction ?? 0,
    line13bAdditionalDeductions:
      f1040.line12fNonItemizerCharitableDeduction + (f1040.line13aSchedule1APartV ?? 0),
    line14TotalDeductions: f1040.line14TotalDeductions,
    line15TaxableIncome: f1040.line15TaxableIncome,
    line16Tax: f1040.line16Tax,
    line17Schedule2Line3Tax: f1040.line17Schedule2PartITax ?? 0,
    line18TaxPlusSchedule2: f1040.line18TaxPlusSchedule2 ?? f1040.line16Tax,
    line19ChildTaxCredit: f1040.line19ChildTaxCredit ?? 0,
    line20Schedule3Line8Credits: f1040.line20Schedule3NonrefundableCredits ?? 0,
    line21TotalCredits: f1040.line21TotalCredits ?? 0,
    line22TaxAfterCredits: f1040.line22TaxAfterCredits ?? f1040.line16Tax,
    line23OtherTaxes: f1040.line23OtherTaxes ?? 0,
    line24TotalTax: f1040.line24TotalTax,
    line25aWithheldW2: f1040.line25aWithheldW2,
    line25bWithheld1099: f1040.line25bWithheld1099,
    line25cWithheldOther: f1040.line25cWithheldOther,
    line25dTotalWithheld: f1040.line25dTotalWithheld,
    line26EstimatedTaxPayments: f1040.line26EstimatedTaxPayments,
    ...(f1040.line27EarnedIncomeCredit !== undefined
      ? { line27aEarnedIncomeCredit: f1040.line27EarnedIncomeCredit }
      : {}),
    line28AdditionalChildTaxCredit: f1040.line28AdditionalChildTaxCredit ?? 0,
    ...(f1040.line29AmericanOpportunityCredit !== undefined
      ? { line29AmericanOpportunityCredit: f1040.line29AmericanOpportunityCredit }
      : {}),
    line31Schedule3Line15Payments: f1040.line31Schedule3Line15Payments,
    line32TotalOtherPayments: f1040.line32TotalOtherPayments,
    line33TotalPayments: f1040.line33TotalPayments,
    line34Overpaid: f1040.line34Overpaid,
    line35aRefunded: f1040.line35aRefunded,
    line36AppliedToNextYearEstimatedTax: 0,
    line37AmountYouOwe: f1040.line37AmountYouOwe,
    line38EstimatedTaxPenalty: 0,
  });
}
