import {
  SCHEMA_VERSION,
  bizRef,
  cents,
  employerRef,
  k1Ref,
  payerRef,
  qbiAggRef,
  rentalRef,
  w2Ref,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { calculateReturn } from '../src/index.js';

function baseInput(raw: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInputRaw {
  return {
    schemaVersion: SCHEMA_VERSION,
    taxYear: raw.taxYear ?? 2026,
    header: {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      ...raw.header,
    },
    income: {
      w2: [],
      ...raw.income,
    },
    ...raw,
  };
}

describe('Wave 6 — Schedule K-1, 4-Layer Loss Stack, Form 461 & Multi-Trade QBI', () => {
  describe('Entity Routing (1065 GP, 1120-S, 1041)', () => {
    it('routes 1065 active GP ordinary + guaranteed payments - UPE, charges SE tax, excludes GP from QBI, and excludes active income from NIIT', () => {
      const result = calculateReturn(
        baseInput({
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [],
            scheduleK1: [
              {
                k1_ref: k1Ref('k1_gp_1'),
                entityType: 'PARTNERSHIP_1065',
                isPassiveActivityInd: false,
                isGeneralPartnerOrActiveLlcMemberInd: true,
                ordinaryBusinessIncomeCents: cents(15_000_000), // $150,000
                guaranteedPaymentsServicesCents: cents(5_000_000), // $50,000
                unreimbursedPartnershipExpensesCents: cents(1_000_000), // $10,000
                selfEmploymentEarningsBox14ACents: cents(20_000_000), // $200,000
                qbiW2WagesCents: cents(8_000_000),
              },
            ],
          },
        })
      );

      expect(result.attachedForms).toContain('SCH_K1');
      expect(result.attachedForms).toContain('SCH_E');
      expect(result.attachedForms).toContain('SCH_SE');
      expect(result.forms.scheduleK1?.isAttached).toBe(true);
      const ent = result.forms.scheduleK1!.entities[0]!;
      // Schedule E Part II = ordinary $150k + GP $50k - UPE $10k = $190k
      expect(ent.scheduleEPartIIOrIIINetDollars).toBe(190_000);
      expect(ent.guaranteedPaymentsTotalDollars).toBe(50_000);
      expect(ent.niitPassiveNetDollars).toBe(0);
      expect(result.forms.scheduleE?.partIIPartnershipsSCorpsNetDollars).toBe(190_000);
      // SE base = Box 14A $200k - UPE $10k = $190k -> Schedule SE attached & non-zero
      expect(result.forms.scheduleSE?.totalSelfEmploymentTaxDollars).toBeGreaterThan(0);
      // QBI excludes GP: $140k before SE adjustment allocation
      expect(ent.qbiEligibleIncomeDollars).toBe(140_000);
      expect(result.forms.form8995?.totalQualifiedBusinessIncomeDollars).toBeLessThan(140_000);
      // Form 8960 NII is $0 despite MAGI around $190k (all active)
      expect(result.forms.form8960?.netInvestmentIncomeDollars).toBe(0);
    });

    it('routes 1120-S shareholder through Form 7203 stock-then-debt basis with zero SE tax and W-2/UBIA QBI', () => {
      const result = calculateReturn(
        baseInput({
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(25_000_000),
              },
            ],
            scheduleK1: [
              {
                k1_ref: k1Ref('k1_scorp_loss'),
                entityType: 'SCORP_1120S',
                isPassiveActivityInd: false,
                ordinaryBusinessIncomeCents: cents(-10_000_000), // -$100,000 loss
                stockOrOutsideBasisBeforeLossCents: cents(4_000_000), // $40,000 stock basis
                shareholderDebtBasisBeforeLossCents: cents(3_000_000), // $30,000 debt basis
                selfEmploymentEarningsBox14ACents: cents(0),
              },
            ],
          },
        })
      );

      expect(result.attachedForms).toContain('SCH_K1');
      expect(result.attachedForms).toContain('F7203');
      const ent = result.forms.scheduleK1!.entities[0]!;
      expect(ent.form7203Attached).toBe(true);
      expect(ent.basisAllowedLossDollars).toBe(70_000);
      expect(ent.basisSuspendedCarryforwardOutDollars).toBe(30_000);
      expect(ent.form7203EndingStockBasisDollars).toBe(0);
      expect(ent.form7203EndingDebtBasisDollars).toBe(0);
      expect(ent.scheduleEPartIIOrIIINetDollars).toBe(-70_000);
      expect(result.forms.scheduleSE?.totalSelfEmploymentTaxDollars).toBe(0);
      expect(result.forms.f1040.line11AdjustedGrossIncome).toBe(180_000);
    });

    it('routes 1041 Estate/Trust K-1 to Schedule E Part III, includes portfolio in NIIT, and excludes 1041 portfolio from Form 461', () => {
      const result = calculateReturn(
        baseInput({
          taxYear: 2026,
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(30_000_000),
              },
            ],
            scheduleK1: [
              {
                k1_ref: k1Ref('k1_1041'),
                entityType: 'ESTATE_TRUST_1041',
                isPassiveActivityInd: false,
                otherPortfolioOrOrdinaryIncomeCents: cents(-40_000_000), // -$400k non-business 1041 portfolio loss
                interestIncomeCents: cents(1_000_000), // $10k
                ordinaryDividendsCents: cents(2_000_000), // $20k
                qualifiedDividendsCents: cents(1_500_000), // $15k
                netLongTermCapitalGainCents: cents(3_000_000), // $30k
              },
            ],
          },
        })
      );

      expect(result.forms.scheduleE?.partIIIEstatesTrustsNetDollars).toBe(-400_000);
      expect(result.forms.f1040.line2bTaxableInterest).toBe(10_000);
      expect(result.forms.f1040.line3bOrdinaryDividends).toBe(20_000);
      expect(result.forms.f1040.line3aQualifiedDividends).toBe(15_000);
      expect(result.forms.scheduleD?.netLongTermGainOrLossDollars).toBe(30_000);
      // 1041 portfolio loss is NOT a trade/business loss -> must NOT trigger Form 461
      expect(result.forms.form461?.isAttached ?? false).toBe(false);
      expect(result.attachedForms).not.toContain('F461');
    });

    it('includes positive 1041 portfolio income in Form 8960 NIIT', () => {
      const result = calculateReturn(
        baseInput({
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(25_000_000),
              },
            ],
            scheduleK1: [
              {
                k1_ref: k1Ref('k1_1041_pos'),
                entityType: 'ESTATE_TRUST_1041',
                isPassiveActivityInd: false,
                otherPortfolioOrOrdinaryIncomeCents: cents(5_000_000), // $50k
              },
            ],
          },
        })
      );

      expect(result.forms.scheduleK1!.entities[0]!.niitPassiveNetDollars).toBe(50_000);
      expect(result.forms.form8960?.netInvestmentIncomeDollars).toBe(50_000);
      expect(result.forms.form8960?.netInvestmentIncomeTaxLine17Dollars).toBe(1_900); // 3.8% of $50k
    });
  });

  describe('Full Schedule K-1 Fan-Out (2a–3b, Sch D, 4797, 4562, Sch A, 6251, 1116)', () => {
    it('fans out interest, tax-exempt, dividends, ST/LT/28%/1250, § 1231, § 179, Sch A charity & inv interest, and AMT PAB/adj', () => {
      const result = calculateReturn(
        baseInput({
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          deductions: {
            method: 'ITEMIZED',
            itemized: {
              stateAndLocalIncomeOrSalesTaxCents: cents(1_500_000),
              mortgageInterestLine8aCents: cents(2_000_000),
              charitableCashCurrentYearCents: cents(500_000),
              investmentInterestCents: cents(100_000),
            },
          },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(20_000_000),
              },
            ],
            scheduleK1: [
              {
                k1_ref: k1Ref('k1_fan'),
                entityType: 'PARTNERSHIP_1065',
                isPassiveActivityInd: false,
                ordinaryBusinessIncomeCents: cents(10_000_000),
                interestIncomeCents: cents(1_200_000), // $12k
                taxExemptInterestCents: cents(400_000), // $4k
                ordinaryDividendsCents: cents(800_000), // $8k
                qualifiedDividendsCents: cents(500_000), // $5k
                netShortTermCapitalGainCents: cents(600_000), // $6k
                netLongTermCapitalGainCents: cents(2_000_000), // $20k
                collectibles28PctGainCents: cents(300_000), // $3k
                unrecapturedSec1250GainCents: cents(400_000), // $4k
                netSec1231GainCents: cents(1_000_000), // $10k active § 1231
                section179DeductionCents: cents(2_500_000), // $25k § 179
                cashCharitableContributionsCents: cents(300_000), // $3k
                nonCashCharitableContributionsCents: cents(200_000), // $2k
                investmentInterestExpenseCents: cents(400_000), // $4k (total inv int = $5k <= $15k basic NII)
                amtAdjustmentCents: cents(700_000), // $7k
                privateActivityBondInterestCents: cents(250_000), // $2.5k
              },
            ],
          },
        })
      );

      // Lines 2a–3b & Schedule B
      expect(result.forms.f1040.line2aTaxExemptInterest).toBe(4_000);
      expect(result.forms.f1040.line2bTaxableInterest).toBe(12_000);
      expect(result.forms.f1040.line3aQualifiedDividends).toBe(5_000);
      expect(result.forms.f1040.line3bOrdinaryDividends).toBe(8_000);
      expect(result.forms.scheduleB.isAttached).toBe(true);

      // Form 4797 § 1231 -> Schedule D Line 11 (and excluded from NIIT because active)
      expect(result.forms.form4797?.partINetLongTermCapitalGainLine9Dollars).toBe(10_000);
      expect(result.forms.form4797?.niitForm8960AdjustmentDollars).toBe(-10_000);

      // Schedule D ST/LT/28%/1250
      expect(result.forms.scheduleD?.netShortTermGainOrLossDollars).toBe(6_000);
      expect(result.forms.scheduleD?.netLongTermGainOrLossDollars).toBe(30_000); // $20k LT + $10k § 1231
      expect(result.forms.scheduleD?.collectibles28PctGainDollars).toBe(3_000);
      expect(result.forms.scheduleD?.unrecapturedSec1250GainDollars).toBe(4_000);

      // Form 4562 K-1 § 179
      expect(result.forms.form4562?.isAttached).toBe(true);
      expect(result.forms.form4562?.k1Sec179AllowedByRef?.k1_fan).toBe(25_000);
      // Net K-1 ordinary after § 179 = $100k - $25k = $75k
      expect(result.forms.scheduleK1!.entities[0]!.scheduleEPartIIOrIIINetDollars).toBe(75_000);

      // Schedule A investment interest ($1k direct + $4k K-1 = $5k) and charitable ($5k + $3k + $2k = $10k before 0.5% floor)
      expect(result.forms.scheduleA?.deductibleInvestmentInterestDollars).toBe(5_000);
      expect(result.forms.scheduleA?.deductibleCharitableDollars).toBeGreaterThan(8_000);

      // Form 6251 PAB + AMT adj
      expect(result.forms.form6251?.privateActivityBondInterestDollars).toBe(2_500);
      expect(result.forms.form6251?.otherAmtAdjustmentsDollars).toBe(7_000);
    });

    it('never bypasses Form 1116 via IRC § 904(j) when foreign tax originates from Schedule K-1 even if <= $300', () => {
      const result = calculateReturn(
        baseInput({
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(10_000_000),
              },
            ],
            interest1099: [
              {
                payer_ref: payerRef('int_1'),
                box1InterestIncomeCents: cents(200_000),
                box6ForeignTaxPaidCents: cents(5_000), // $50
                foreignCountryCd: 'CA',
              },
            ],
            scheduleK1: [
              {
                k1_ref: k1Ref('k1_ftc'),
                entityType: 'PARTNERSHIP_1065',
                ordinaryBusinessIncomeCents: cents(500_000),
                foreignTaxBasket: 'PASSIVE',
                foreignCountryCd: 'GB',
                foreignGrossIncomeCents: cents(100_000), // $1,000
                foreignTaxesPaidCents: cents(10_000), // $100 (combined $150 <= $300 Single cap!)
              },
            ],
          },
        })
      );

      expect(result.forms.form1116?.usedSec904jDirectCreditBypass).toBe(false);
      expect(result.forms.form1116?.isAttached).toBe(true);
      expect(result.attachedForms).toContain('F1116');
      expect(result.forms.form1116?.schedule3Line1ForeignTaxCreditDollars).toBeGreaterThan(0);
    });

    it('shares Form 4562 Line 5 / Line 11 § 179 cap across direct Schedule C and K-1 § 179', () => {
      const result = calculateReturn(
        baseInput({
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(2_000_000), // $20,000 active income limit
              },
            ],
            scheduleK1: [
              {
                k1_ref: k1Ref('k1_179_cap'),
                entityType: 'PARTNERSHIP_1065',
                isPassiveActivityInd: false,
                ordinaryBusinessIncomeCents: cents(1_000_000), // $10,000 active K-1 income -> total limit $30,000
                section179DeductionCents: cents(5_000_000), // $50,000 elected -> capped at $30,000
              },
            ],
          },
        })
      );

      expect(result.forms.form4562?.section179BusinessIncomeLimitDollars).toBe(30_000);
      expect(result.forms.form4562?.k1Sec179AllowedByRef?.k1_179_cap).toBe(30_000);
      expect(result.forms.form4562?.section179CarryforwardOutDollars).toBe(20_000);
    });

    it('routes passive K-1 § 1231 loss to Form 4797 Part II Line 11 and NIIT adjustment', () => {
      const result = calculateReturn(
        baseInput({
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(25_000_000),
              },
            ],
            interest1099: [
              {
                payer_ref: payerRef('int_1'),
                box1InterestIncomeCents: cents(5_000_000), // $50k
              },
            ],
            scheduleK1: [
              {
                k1_ref: k1Ref('k1_1231_pass'),
                entityType: 'PARTNERSHIP_1065',
                isPassiveActivityInd: true,
                netSec1231GainCents: cents(-1_000_000), // -$10k passive § 1231 loss
              },
            ],
          },
        })
      );

      expect(result.forms.form4797?.partIINetSec1231LossLine11Dollars).toBe(-10_000);
      expect(result.forms.form4797?.niitForm8960AdjustmentDollars).toBe(-10_000);
      expect(result.forms.form8960?.netInvestmentIncomeDollars).toBe(40_000);
    });
  });

  describe('Strict 4-Layer Loss Stack & Form 461 (TY 2025 vs TY 2026)', () => {
    it('cascades Basis -> § 465 At-Risk -> Form 8582 PAL -> Form 461 EBL on a single K-1 return', () => {
      const result = calculateReturn(
        baseInput({
          taxYear: 2026,
          header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(60_000_000), // $600k W-2 (strictly excluded from § 461(l))
              },
            ],
            scheduleK1: [
              {
                k1_ref: k1Ref('k1_stack'),
                entityType: 'SCORP_1120S',
                isPassiveActivityInd: false, // active -> bypasses Form 8582 restriction
                ordinaryBusinessIncomeCents: cents(-50_000_000), // -$500k raw loss
                stockOrOutsideBasisBeforeLossCents: cents(40_000_000), // Layer 1 allows $400k ($100k suspended)
                atRiskAmountBeforeLossCents: cents(35_000_000), // Layer 2 allows $350k ($50k suspended)
              },
            ],
          },
        })
      );

      const ent = result.forms.scheduleK1!.entities[0]!;
      expect(ent.basisAllowedLossDollars).toBe(400_000);
      expect(ent.basisSuspendedCarryforwardOutDollars).toBe(100_000);
      expect(ent.atRiskAllowedLossDollars).toBe(350_000);
      expect(ent.atRiskSuspendedCarryforwardOutDollars).toBe(50_000);
      expect(ent.scheduleEPartIIOrIIINetDollars).toBe(-350_000);
      // TY 2026 Single § 461(l) limit = $256,000 -> excess = $350k - $256k = $94k
      expect(result.forms.form461?.isAttached).toBe(true);
      expect(result.forms.form461?.filingStatusThresholdDollars).toBe(256_000);
      expect(result.forms.form461?.permanentRuleAppliedInd).toBe(true);
      expect(result.forms.form461?.excessBusinessLossLine16Dollars).toBe(94_000);
      expect(result.forms.form461?.nolCarryforwardOutDollars).toBe(94_000);
      expect(result.forms.schedule1?.line8pExcessBusinessLossDollars).toBe(94_000);
      // AGI = $600k W-2 - $350k Sch E + $94k Line 8p = $344k (net business loss capped at $256k)
      expect(result.forms.schedule1?.line10TotalAdditionalIncomeDollars).toBe(-256_000);
      expect(result.forms.f1040.line8AdditionalIncome).toBe(-256_000);
      expect(result.forms.f1040.line9TotalIncome).toBe(344_000);
      expect(result.forms.f1040.line11AdjustedGrossIncome).toBe(344_000);
    });

    it('applies TY 2025 ($313k/$626k, non-permanent) vs TY 2026 ($256k/$512k, permanent) Form 461 limits and excludes Schedule E ROYALTIES', () => {
      const makeReturn = (taxYear: 2025 | 2026): TaxIRReturnInputRaw =>
        baseInput({
          taxYear,
          header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(90_000_000),
              },
            ],
            scheduleERentals: [
              {
                rental_ref: rentalRef('roy_1'),
                propertyType: 'ROYALTIES',
                rentsReceivedCents: cents(10_000_000), // +$100k royalties MUST NOT shelter business loss under § 461(l)
              },
            ],
            scheduleK1: [
              {
                k1_ref: k1Ref('k1_mfj_loss'),
                entityType: 'PARTNERSHIP_1065',
                isPassiveActivityInd: false,
                ordinaryBusinessIncomeCents: cents(-70_000_000), // -$700k active loss
              },
            ],
          },
        });

      const r2025 = calculateReturn(makeReturn(2025));
      expect(r2025.forms.form461?.filingStatusThresholdDollars).toBe(626_000);
      expect(r2025.forms.form461?.permanentRuleAppliedInd).toBe(false);
      // -$700k business loss (royalties +$100k excluded!) -> excess = $74,000
      expect(r2025.forms.form461?.aggregateTradeBusinessIncomeOrLossDollars).toBe(-700_000);
      expect(r2025.forms.form461?.excessBusinessLossLine16Dollars).toBe(74_000);

      const r2026 = calculateReturn(makeReturn(2026));
      expect(r2026.forms.form461?.filingStatusThresholdDollars).toBe(512_000);
      expect(r2026.forms.form461?.permanentRuleAppliedInd).toBe(true);
      expect(r2026.forms.form461?.aggregateTradeBusinessIncomeOrLossDollars).toBe(-700_000);
      expect(r2026.forms.form461?.excessBusinessLossLine16Dollars).toBe(188_000);
    });
  });

  describe('PTP Isolation & Final K-1 Release (IRC § 469(k) / § 469(g))', () => {
    it('isolates ongoing PTP loss from non-PTP passive income and releases suspended PTP loss on final K-1', () => {
      const ongoing = calculateReturn(
        baseInput({
          income: {
            w2: [],
            scheduleK1: [
              {
                k1_ref: k1Ref('k1_ptp_loss'),
                entityType: 'PARTNERSHIP_1065',
                isPassiveActivityInd: true,
                isPubliclyTradedPartnershipInd: true,
                ordinaryBusinessIncomeCents: cents(-2_000_000), // -$20k PTP loss
                priorYearPassiveSuspendedLossCents: cents(500_000), // $5k prior
              },
              {
                k1_ref: k1Ref('k1_non_ptp_inc'),
                entityType: 'PARTNERSHIP_1065',
                isPassiveActivityInd: true,
                ordinaryBusinessIncomeCents: cents(3_000_000), // +$30k passive non-PTP income
              },
            ],
          },
        })
      );

      const ptp = ongoing.forms.scheduleK1!.entities.find((e) => e.k1_ref === 'k1_ptp_loss')!;
      expect(ptp.scheduleEPartIIOrIIINetDollars).toBe(0);
      expect(ptp.ptpSuspendedCarryforwardOutDollars).toBe(25_000);
      // Non-PTP passive income is NOT offset by PTP loss
      expect(ongoing.forms.scheduleE?.partIIPartnershipsSCorpsNetDollars).toBe(30_000);

      const finalDisp = calculateReturn(
        baseInput({
          income: {
            w2: [],
            scheduleK1: [
              {
                k1_ref: k1Ref('k1_ptp_final'),
                entityType: 'PARTNERSHIP_1065',
                isPassiveActivityInd: true,
                isPubliclyTradedPartnershipInd: true,
                isFinalK1Ind: true,
                ordinaryBusinessIncomeCents: cents(-1_000_000), // -$10k current
                priorYearPassiveSuspendedLossCents: cents(1_500_000), // $15k prior suspended
              },
            ],
          },
        })
      );

      const ptpFinal = finalDisp.forms.scheduleK1!.entities[0]!;
      expect(ptpFinal.scheduleEPartIIOrIIINetDollars).toBe(-25_000);
      expect(ptpFinal.ptpSuspendedCarryforwardOutDollars).toBe(0);
    });
  });

  describe('Multi-Trade QBI, Form 8995-A Schedule B Aggregation & REIT/PTP Pool', () => {
    it('aggregates low-wage + high-wage non-SSTB trades on Schedule B to unlock higher W-2 wage limit', () => {
      const baseTrades: TaxIRReturnInputRaw['income'] = {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(40_000_000), // High income -> fully phased in on Form 8995-A
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_a'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(10_000_000), // $100k QBI, $0 W-2
          },
        ],
        scheduleK1: [
          {
            k1_ref: k1Ref('k1_b'),
            entityType: 'SCORP_1120S',
            isPassiveActivityInd: false,
            ordinaryBusinessIncomeCents: cents(10_000_000), // $100k QBI
            qbiW2WagesCents: cents(12_000_000), // $120k W-2 (50% = $60k > 20% of $200k = $40k!)
          },
        ],
      };

      const unagg = calculateReturn(baseInput({ income: baseTrades }));
      const agg = calculateReturn(
        baseInput({
          income: baseTrades,
          selfEmployment: { electsAggregationScheduleBInd: true },
          qbiAggregations: [
            {
              qbi_agg_ref: qbiAggRef('agg_1'),
              bizRefs: [bizRef('biz_a')],
              k1Refs: [k1Ref('k1_b')],
              samePersonOrGroup50PctOwnershipInd: true,
              meetsAtLeastTwoOperationalFactorsInd: true,
            },
          ],
        })
      );

      // Unaggregated: biz_a gets $0 (no W-2), k1_b gets $20k (20% of $100k) -> $20k
      expect(unagg.forms.form8995?.usedScheduleBAggregation).toBeUndefined();
      expect(unagg.forms.form8995?.qbiDeductionDollars).toBe(20_000);

      // Aggregated: combined QBI ~$192k (after SE adj), combined W-2 $120k (50% = $60k) -> ~$38.5k >> $20k
      expect(agg.forms.form8995?.formUsed).toBe('F8995A');
      expect(agg.forms.form8995?.usedScheduleBAggregation).toBe(true);
      expect(agg.forms.form8995!.qbiDeductionDollars).toBeGreaterThan(unagg.forms.form8995!.qbiDeductionDollars);
    });

    it('ignores SSTB aggregation groups and isolates REIT + PTP QBI pool with prior loss carryforward', () => {
      const result = calculateReturn(
        baseInput({
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                box1WagesCents: cents(50_000_000),
              },
            ],
            dividends1099: [
              {
                payer_ref: payerRef('div_1'),
                box1aOrdinaryDividendsCents: cents(1_000_000),
                box5Sec199ADividendsCents: cents(500_000), // $5k REIT div
              },
            ],
            scheduleK1: [
              {
                k1_ref: k1Ref('k1_sstb'),
                entityType: 'SCORP_1120S',
                isSstbInd: true,
                ordinaryBusinessIncomeCents: cents(10_000_000),
                qbiW2WagesCents: cents(10_000_000),
              },
              {
                k1_ref: k1Ref('k1_non_sstb'),
                entityType: 'SCORP_1120S',
                isSstbInd: false,
                ordinaryBusinessIncomeCents: cents(10_000_000),
              },
              {
                k1_ref: k1Ref('k1_ptp_qbi'),
                entityType: 'PARTNERSHIP_1065',
                isPubliclyTradedPartnershipInd: true,
                isPassiveActivityInd: true,
                isFinalK1Ind: true,
                ordinaryBusinessIncomeCents: cents(-1_200_000), // -$12k PTP loss
                qbiPtpIncomeCents: cents(-1_200_000),
                qbiSec199AReitDividendsCents: cents(200_000), // +$2k K-1 REIT
              },
            ],
          },
          selfEmployment: {
            priorYearReitPtpQbiLossCarryforwardCents: cents(300_000), // $3k prior REIT/PTP loss
          },
          qbiAggregations: [
            {
              qbi_agg_ref: qbiAggRef('agg_bad'),
              bizRefs: [],
              k1Refs: [k1Ref('k1_sstb'), k1Ref('k1_non_sstb')],
              samePersonOrGroup50PctOwnershipInd: true,
              meetsAtLeastTwoOperationalFactorsInd: true,
            },
          ],
        })
      );

      // Invalid SSTB group is NOT applied
      expect(result.forms.form8995?.usedScheduleBAggregation).toBeUndefined();
      // REIT+PTP net = $5k + $2k - $12k = -$5k; after -$3k prior carryforward -> $8k carried forward
      expect(result.forms.form8995?.reitAndPtpQbiNetDollars).toBe(-5_000);
      expect(result.forms.form8995?.reitAndPtpCarryforwardOutDollars).toBe(8_000);
    });
  });

  describe('Property invariants (fast-check)', () => {
    it('maintains Schedule E, Schedule 1 Line 10, Form 1040 Line 9/11 conservation and non-negative carryforwards', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 0, max: 500_000 }), // W-2 dollars
          fc.integer({ min: -400_000, max: 400_000 }), // K-1 ordinary dollars
          fc.integer({ min: 0, max: 500_000 }), // stock basis dollars
          fc.integer({ min: 0, max: 500_000 }), // at-risk dollars
          fc.boolean(), // isPassive
          fc.constantFrom<2025 | 2026>(2025, 2026),
          (w2Dollars, ordDollars, stockBasisDollars, atRiskDollars, isPassive, taxYear) => {
            const res = calculateReturn(
              baseInput({
                taxYear,
                income: {
                  w2: [
                    {
                      w2_ref: w2Ref('w2_1'),
                      employer_ref: employerRef('emp_1'),
                      box1WagesCents: cents(w2Dollars * 100),
                    },
                  ],
                  scheduleK1: [
                    {
                      k1_ref: k1Ref('k1_p'),
                      entityType: 'SCORP_1120S',
                      isPassiveActivityInd: isPassive,
                      ordinaryBusinessIncomeCents: cents(ordDollars * 100),
                      stockOrOutsideBasisBeforeLossCents: cents(stockBasisDollars * 100),
                      atRiskAmountBeforeLossCents: cents(atRiskDollars * 100),
                    },
                  ],
                },
              })
            );

            const sch1 = res.forms.schedule1!;
            const f1040 = res.forms.f1040;
            const k1 = res.forms.scheduleK1!;
            const expectedSch1Line10 =
              (sch1.line1TaxableRefundsDollars ?? 0) +
              sch1.line3BusinessIncomeOrLossDollars +
              (sch1.line4OtherGainsOrLossesDollars ?? 0) +
              sch1.line5RentalRealEstateRoyaltiesDollars +
              (sch1.line7UnemploymentCompensationDollars ?? 0) +
              (sch1.line8bGamblingIncomeDollars ?? 0) +
              sch1.line8dForeignEarnedIncomeExclusionDollars +
              sch1.line8fTaxableHsaDistributionsDollars +
              (sch1.line8kStockOptionsDollars ?? 0) +
              (sch1.line8pExcessBusinessLossDollars ?? 0) +
              (sch1.line8zOtherIncomeDollars ?? 0);

            expect(sch1.line10TotalAdditionalIncomeDollars).toBe(expectedSch1Line10);
            expect(f1040.line8AdditionalIncome).toBe(expectedSch1Line10);
            expect(f1040.line9TotalIncome).toBe(
              f1040.line1zTotalWages +
                f1040.line2bTaxableInterest +
                f1040.line3bOrdinaryDividends +
                f1040.line4bTaxableIraDistributions +
                f1040.line5bTaxablePensionsAnnuities +
                (f1040.line6bTaxableSocialSecurity ?? 0) +
                f1040.line7aCapitalGainDistributions +
                f1040.line8AdditionalIncome
            );
            expect(f1040.line11AdjustedGrossIncome).toBe(
              f1040.line9TotalIncome - f1040.line10AdjustmentsToIncome
            );
            expect(k1.totalBasisSuspendedLossCarryforwardOutDollars).toBeGreaterThanOrEqual(0);
            expect(k1.totalAtRiskSuspendedLossCarryforwardOutDollars).toBeGreaterThanOrEqual(0);
            expect(k1.totalPalSuspendedLossCarryforwardOutDollars).toBeGreaterThanOrEqual(0);
            expect(res.forms.form461?.nolCarryforwardOutDollars ?? 0).toBeGreaterThanOrEqual(0);
          }
        ),
        { numRuns: 40 }
      );
    });
  });
});
