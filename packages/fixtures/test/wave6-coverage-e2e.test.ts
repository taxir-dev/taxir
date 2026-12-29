import { describe, expect, it } from 'vitest';
import {
  SCHEMA_VERSION,
  TaxIRReturnInputSchema,
  bizRef,
  cents,
  depAssetRef,
  employerRef,
  k1Ref,
  qbiAggRef,
  w2Ref,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { calculateReturn, toForm1040Tier0PdfInput } from '@taxir/calc';
import { lintReturn } from '@taxir/lint';
import { assessIntake, getMissingInputs } from '@taxir/intake';
import { renderForm1040Pdf } from '@taxir/pdf';
import { assertAccountingConservation, assertStatutoryBounds } from '../src/index.js';

function makeRaw(raw: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInputRaw {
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

describe('Wave 6 cross-package E2E — Schedule K-1, Form 7203, Form 461, and QBI Sch B', () => {
  it('1. Active 1065 GP + Active 1120-S + Schedule C with Form 8995-A Schedule B aggregation across intake, lint, calc, and pdf', async () => {
    const raw = makeRaw({
      taxYear: 2026,
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            owner: 'TAXPAYER',
            box1WagesCents: cents(25_000_000),
            box2FedTaxWithheldCents: cents(4_500_000),
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            owner: 'TAXPAYER',
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(12_000_000),
            w2WagesPaidForQbiCents: cents(0),
            ubiaQualifiedPropertyCents: cents(0),
          },
        ],
        scheduleK1: [
          {
            k1_ref: k1Ref('k1_1065'),
            owner: 'TAXPAYER',
            entityType: 'PARTNERSHIP_1065',
            isGeneralPartnerOrActiveLlcMemberInd: true,
            ordinaryBusinessIncomeCents: cents(6_000_000),
            guaranteedPaymentsServicesCents: cents(2_000_000),
            selfEmploymentEarningsBox14ACents: cents(8_000_000),
            qbiW2WagesCents: cents(10_000_000),
            qbi_agg_ref: qbiAggRef('agg_1'),
            stockOrOutsideBasisBeforeLossCents: cents(15_000_000),
            atRiskAmountBeforeLossCents: cents(15_000_000),
          },
          {
            k1_ref: k1Ref('k1_1120s'),
            owner: 'TAXPAYER',
            entityType: 'SCORP_1120S',
            ordinaryBusinessIncomeCents: cents(5_000_000),
            qbiW2WagesCents: cents(4_000_000),
            qbi_agg_ref: qbiAggRef('agg_1'),
            stockOrOutsideBasisBeforeLossCents: cents(12_000_000),
            atRiskAmountBeforeLossCents: cents(12_000_000),
          },
        ],
      },
      qbiAggregations: [
        {
          qbi_agg_ref: qbiAggRef('agg_1'),
          bizRefs: [bizRef('biz_1')],
          k1Refs: [k1Ref('k1_1065'), k1Ref('k1_1120s')],
          samePersonOrGroup50PctOwnershipInd: true,
          meetsAtLeastTwoOperationalFactorsInd: true,
        },
      ],
      scopeTriggers: {
        hasScheduleK1: true,
      },
      selfEmployment: {
        electsAggregationScheduleBInd: true,
      },
    });

    const input = TaxIRReturnInputSchema.parse(raw);
    const intake = assessIntake(
      {
        filingStatus: 'SINGLE',
        ageBand: '24_to_54',
        hasW2Wages: true,
        hasScheduleK1: true,
        electsQbiAggregationScheduleB: true,
        residencyStatus: 'US_CITIZEN_OR_RESIDENT',
      },
      2026
    );
    expect(intake.blockedForms).toEqual([]);
    expect(intake.requiredForms.map((f) => f.formId)).toEqual(
      expect.arrayContaining(['SCH_K1', 'SCH_E', 'F8995A'])
    );

    const computed = calculateReturn(input);
    assertAccountingConservation(input, computed);
    assertStatutoryBounds(input, computed);

    expect(computed.forms.scheduleK1?.isAttached).toBe(true);
    expect(computed.forms.scheduleK1?.partIIPartnershipsSCorpsNetDollars).toBe(130_000);
    expect(computed.forms.scheduleE?.isAttached).toBe(true);
    expect(computed.forms.scheduleE?.partIIPartnershipsSCorpsNetDollars).toBe(130_000);
    expect(computed.forms.form8995?.usedScheduleBAggregation).toBe(true);
    expect(computed.forms.form8995?.qbiDeductionDollars).toBeGreaterThan(0);

    const lint = lintReturn(input, computed);
    expect(lint.hardBlocked).toBe(false);
    expect(lint.findings.some((f) => f.code === 'INFO_QBI_SCHEDULE_B_AGGREGATION_APPLIED')).toBe(
      true
    );

    const pdfInput = toForm1040Tier0PdfInput(computed);
    const rendered = await renderForm1040Pdf(pdfInput, { mode: 'clean_flattened' });
    expect(rendered.primaryPdfBytes.byteLength).toBeGreaterThan(1000);
  });

  it('2. Strict 4-layer loss stack (Form 7203 -> § 465 -> Form 8582 -> Form 461) across TY 2025 ($313k/$626k) vs TY 2026 ($256k/$512k) + W-2 exclusion', () => {
    const buildInput = (taxYear: 2025 | 2026, filingStatus: 'SINGLE' | 'MFJ') =>
      TaxIRReturnInputSchema.parse(
        makeRaw({
          taxYear,
          header: {
            filingStatus,
            taxpayerAgeBand: '24_to_54',
            spouseAgeBand: filingStatus === 'MFJ' ? '24_to_54' : undefined,
          },
          income: {
            w2: [
              {
                w2_ref: w2Ref('w2_1'),
                employer_ref: employerRef('emp_1'),
                owner: 'TAXPAYER',
                box1WagesCents: cents(90_000_000),
                box2FedTaxWithheldCents: cents(20_000_000),
              },
            ],
            scheduleK1: [
              {
                k1_ref: k1Ref('k1_active_loss'),
                owner: 'TAXPAYER',
                entityType: 'SCORP_1120S',
                ordinaryBusinessIncomeCents: cents(-80_000_000),
                stockOrOutsideBasisBeforeLossCents: cents(50_000_000),
                shareholderDebtBasisBeforeLossCents: cents(25_000_000),
                atRiskAmountBeforeLossCents: cents(70_000_000),
              },
            ],
          },
        })
      );

    // Single TY 2025 ($313k limit) vs TY 2026 ($256k limit)
    const s2025 = calculateReturn(buildInput(2025, 'SINGLE'));
    const s2026 = calculateReturn(buildInput(2026, 'SINGLE'));
    assertAccountingConservation(buildInput(2025, 'SINGLE'), s2025);
    assertAccountingConservation(buildInput(2026, 'SINGLE'), s2026);

    const k1_2025 = s2025.forms.scheduleK1!.entities[0]!;
    expect(k1_2025.form7203Attached).toBe(true);
    expect(k1_2025.form7203EndingStockBasisDollars).toBe(0);
    expect(k1_2025.form7203EndingDebtBasisDollars).toBe(0);
    expect(k1_2025.basisAllowedLossDollars).toBe(750_000);
    expect(k1_2025.basisSuspendedCarryforwardOutDollars).toBe(50_000);
    expect(k1_2025.atRiskAllowedLossDollars).toBe(700_000);
    expect(k1_2025.atRiskSuspendedCarryforwardOutDollars).toBe(50_000);

    expect(s2025.forms.form461?.filingStatusThresholdDollars).toBe(313_000);
    expect(s2025.forms.form461?.excessBusinessLossLine16Dollars).toBe(387_000);
    expect(s2025.forms.form461?.permanentRuleAppliedInd).toBe(false);
    expect(s2025.forms.schedule1.line8pExcessBusinessLossDollars).toBe(387_000);

    expect(s2026.forms.form461?.filingStatusThresholdDollars).toBe(256_000);
    expect(s2026.forms.form461?.excessBusinessLossLine16Dollars).toBe(444_000);
    expect(s2026.forms.form461?.permanentRuleAppliedInd).toBe(true);
    expect(s2026.forms.schedule1.line8pExcessBusinessLossDollars).toBe(444_000);

    // MFJ TY 2025 ($626k limit) vs TY 2026 ($512k limit)
    const mfj2025 = calculateReturn(buildInput(2025, 'MFJ'));
    const mfj2026 = calculateReturn(buildInput(2026, 'MFJ'));
    expect(mfj2025.forms.form461?.filingStatusThresholdDollars).toBe(626_000);
    expect(mfj2025.forms.form461?.excessBusinessLossLine16Dollars).toBe(74_000);
    expect(mfj2026.forms.form461?.filingStatusThresholdDollars).toBe(512_000);
    expect(mfj2026.forms.form461?.excessBusinessLossLine16Dollars).toBe(188_000);

    const lint2026 = lintReturn(buildInput(2026, 'SINGLE'), s2026);
    expect(lint2026.findings.map((f) => f.code)).toEqual(
      expect.arrayContaining([
        'INFO_FORM_7203_BASIS_LIMIT_APPLIED',
        'INFO_SEC_465_AT_RISK_LIMIT_APPLIED',
        'INFO_FORM_461_EXCESS_BUSINESS_LOSS_APPLIED',
      ])
    );

    const missing = getMissingInputs(buildInput(2026, 'SINGLE'), {
      filingStatus: 'SINGLE',
      ageBand: '24_to_54',
      hasW2Wages: true,
      hasScheduleK1: true,
      residencyStatus: 'US_CITIZEN_OR_RESIDENT',
    });
    expect(missing.resolvedForms).toEqual(expect.arrayContaining(['SCH_K1', 'SCH_E', 'F7203']));
  });

  it('3. PTP separate § 469(k) basket + final K-1 release + separate REIT/PTP QBI pool', () => {
    const ongoing = TaxIRReturnInputSchema.parse(
      makeRaw({
        taxYear: 2026,
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              owner: 'TAXPAYER',
              box1WagesCents: cents(15_000_000),
              box2FedTaxWithheldCents: cents(2_500_000),
            },
          ],
          scheduleK1: [
            {
              k1_ref: k1Ref('k1_ptp_loss'),
              entityType: 'PARTNERSHIP_1065',
              isPassiveActivityInd: true,
              isPubliclyTradedPartnershipInd: true,
              isFinalK1Ind: false,
              ordinaryBusinessIncomeCents: cents(-4_000_000),
              priorYearPassiveSuspendedLossCents: cents(1_000_000),
              qbiPtpIncomeCents: cents(-4_000_000),
              stockOrOutsideBasisBeforeLossCents: cents(10_000_000),
              atRiskAmountBeforeLossCents: cents(10_000_000),
            },
            {
              k1_ref: k1Ref('k1_other_passive'),
              entityType: 'PARTNERSHIP_1065',
              isPassiveActivityInd: true,
              ordinaryBusinessIncomeCents: cents(6_000_000),
              qbiSec199AReitDividendsCents: cents(1_500_000),
              stockOrOutsideBasisBeforeLossCents: cents(10_000_000),
              atRiskAmountBeforeLossCents: cents(10_000_000),
            },
          ],
        },
        selfEmployment: {
          priorYearReitPtpQbiLossCarryforwardCents: cents(500_000),
        },
      })
    );

    const ongoingCalc = calculateReturn(ongoing);
    assertAccountingConservation(ongoing, ongoingCalc);
    const ptpOngoing = ongoingCalc.forms.scheduleK1!.entities.find(
      (e) => e.k1_ref === k1Ref('k1_ptp_loss')
    )!;
    // Non-PTP passive income cannot offset PTP loss under § 469(k)
    expect(ptpOngoing.palAllowedNetToScheduleEDollars).toBe(0);
    expect(ptpOngoing.ptpSuspendedCarryforwardOutDollars).toBe(50_000);
    expect(ongoingCalc.forms.scheduleK1!.totalPtpSuspendedLossCarryforwardOutDollars).toBe(50_000);
    // f8995.reitAndPtpQbiNetDollars is current-year REIT ($15k) + allowed PTP ($0), before $5k prior carryforward
    expect(ongoingCalc.forms.form8995!.reitAndPtpQbiNetDollars).toBe(15_000);
    // $60k business QBI ($12k) + ($15k - $5k) REIT/PTP ($2k) = $14k (below $191k Single taxable income threshold)
    expect(ongoingCalc.forms.form8995!.qbiDeductionDollars).toBe(14_000);

    const ongoingLint = lintReturn(ongoing, ongoingCalc);
    expect(ongoingLint.findings.some((f) => f.code === 'INFO_K1_PTP_SEPARATE_PAL_BASKET_APPLIED')).toBe(
      true
    );

    // Final K-1 disposition releases entire PTP suspended loss
    const finalInput = TaxIRReturnInputSchema.parse({
      ...ongoing,
      income: {
        ...ongoing.income,
        scheduleK1: [
          { ...ongoing.income.scheduleK1[0]!, isFinalK1Ind: true },
          ongoing.income.scheduleK1[1]!,
        ],
      },
    });
    const finalCalc = calculateReturn(finalInput);
    assertAccountingConservation(finalInput, finalCalc);
    const ptpFinal = finalCalc.forms.scheduleK1!.entities.find(
      (e) => e.k1_ref === k1Ref('k1_ptp_loss')
    )!;
    expect(ptpFinal.palAllowedNetToScheduleEDollars).toBe(-50_000);
    expect(ptpFinal.ptpSuspendedCarryforwardOutDollars).toBe(0);
  });

  it('4. Estate/Trust 1041 K-1 routes to Schedule E Part III, fans out portfolio items to NIIT, and excludes from Form 461', () => {
    const input = TaxIRReturnInputSchema.parse(
      makeRaw({
        taxYear: 2026,
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              owner: 'TAXPAYER',
              box1WagesCents: cents(25_000_000),
              box2FedTaxWithheldCents: cents(4_500_000),
            },
          ],
          scheduleK1: [
            {
              k1_ref: k1Ref('k1_1041'),
              entityType: 'ESTATE_TRUST_1041',
              otherPortfolioOrOrdinaryIncomeCents: cents(2_000_000),
              interestIncomeCents: cents(1_000_000),
              ordinaryDividendsCents: cents(800_000),
              qualifiedDividendsCents: cents(600_000),
              netLongTermCapitalGainCents: cents(3_000_000),
              royaltiesCents: cents(500_000),
            },
          ],
        },
      })
    );

    const computed = calculateReturn(input);
    assertAccountingConservation(input, computed);
    assertStatutoryBounds(input, computed);

    expect(computed.forms.scheduleK1?.partIIIEstatesTrustsNetDollars).toBe(20_000);
    expect(computed.forms.scheduleK1?.totalRoyaltiesDollars).toBe(5_000);
    expect(computed.forms.scheduleK1?.partIIPartnershipsSCorpsNetDollars).toBe(0);
    expect(computed.forms.scheduleE?.partIIIEstatesTrustsNetDollars).toBe(20_000);
    expect(computed.forms.schedule1.line5RentalRealEstateRoyaltiesDollars).toBe(25_000);
    expect(computed.forms.f1040.line2bTaxableInterest).toBe(10_000);
    expect(computed.forms.f1040.line3bOrdinaryDividends).toBe(8_000);
    expect(computed.forms.f1040.line3aQualifiedDividends).toBe(6_000);
    expect(computed.forms.scheduleD?.isAttached).toBe(true);
    expect(computed.forms.form8960?.isAttached).toBe(true);
    expect(computed.forms.form461).toBeUndefined();
  });

  it('5. Full K-1 fan-out hits Schedule D 28%/1250, Form 4797 § 1231, shared Form 4562 § 179 cap, Schedule A, Form 6251, and non-bypassed Form 1116', () => {
    const input = TaxIRReturnInputSchema.parse(
      makeRaw({
        taxYear: 2026,
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              owner: 'TAXPAYER',
              box1WagesCents: cents(35_000_000),
              box2FedTaxWithheldCents: cents(7_000_000),
            },
          ],
          scheduleC: [
            {
              biz_ref: bizRef('biz_1'),
              principalBusinessActivityCd: '541511',
              grossReceiptsCents: cents(12_000_000),
            },
          ],
          scheduleK1: [
            {
              k1_ref: k1Ref('k1_fanout'),
              entityType: 'PARTNERSHIP_1065',
              isGeneralPartnerOrActiveLlcMemberInd: true,
              ordinaryBusinessIncomeCents: cents(10_000_000),
              taxExemptInterestCents: cents(400_000),
              netShortTermCapitalGainCents: cents(1_000_000),
              netLongTermCapitalGainCents: cents(4_000_000),
              collectibles28PctGainCents: cents(1_200_000),
              unrecapturedSec1250GainCents: cents(1_500_000),
              netSec1231GainCents: cents(2_000_000),
              section179DeductionCents: cents(3_000_000),
              cashCharitableContributionsCents: cents(500_000),
              nonCashCharitableContributionsCents: cents(200_000),
              investmentInterestExpenseCents: cents(300_000),
              amtAdjustmentCents: cents(1_000_000),
              privateActivityBondInterestCents: cents(500_000),
              foreignTaxesPaidCents: cents(20_000),
              foreignGrossIncomeCents: cents(1_000_000),
              foreignTaxBasket: 'PASSIVE',
              foreignCountryCd: 'DE',
              stockOrOutsideBasisBeforeLossCents: cents(20_000_000),
              atRiskAmountBeforeLossCents: cents(20_000_000),
            },
          ],
        },
        depreciation4562: {
          assets: [
            {
              dep_asset_ref: depAssetRef('a_direct'),
              activityType: 'SCHEDULE_C',
              biz_ref: bizRef('biz_1'),
              recoveryClass: '5_YR',
              placedInServiceYear: 2026,
              placedInServiceMonth: 4,
              costBasisCents: cents(2_000_000),
              electSection179Cents: cents(2_000_000),
            },
          ],
        },
        form1116: {
          electDirectCreditSec904jInd: true,
        },
      })
    );

    const computed = calculateReturn(input);
    assertAccountingConservation(input, computed);
    assertStatutoryBounds(input, computed);

    expect(computed.forms.f1040.line2aTaxExemptInterest).toBe(4_000);
    expect(computed.forms.scheduleD?.isAttached).toBe(true);
    expect(computed.forms.scheduleD?.unrecapturedSec1250GainDollars).toBe(15_000);
    expect(computed.forms.form4797?.isAttached).toBe(true);
    expect(computed.forms.form4562?.k1Sec179AllowedByRef?.[k1Ref('k1_fanout')]).toBe(30_000);
    expect(computed.forms.form6251?.isAttached).toBe(true);
    expect(computed.forms.form1116?.isAttached).toBe(true);
    expect(computed.forms.form1116?.usedSec904jDirectCreditBypass).toBe(false);
    expect(computed.forms.form1116?.schedule3Line1ForeignTaxCreditDollars).toBeGreaterThan(0);

    expect(computed.forms.form4952?.isAttached).toBe(true);
    const lint = lintReturn(input, computed);
    expect(lint.hardBlocked).toBe(false);
    expect(lint.findings.some((f) => f.code === 'ERR_UNSUPPORTED_COMPLEX_FORM')).toBe(false);
  });

  it('6. Narrow exotic K-1 hard-blocks (§ 754, Form 6198, K-3, Form 8865) and SSTB Schedule B QBI aggregation error', () => {
    const exoticInput = TaxIRReturnInputSchema.parse(
      makeRaw({
        taxYear: 2026,
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              owner: 'TAXPAYER',
              box1WagesCents: cents(10_000_000),
              box2FedTaxWithheldCents: cents(1_500_000),
            },
          ],
          scheduleK1: [
            {
              k1_ref: k1Ref('k1_754'),
              entityType: 'PARTNERSHIP_1065',
              hasSec754ElectionInd: true,
              hasComplexForm6198AtRiskInd: true,
              hasScheduleK3GiltiOrSubpartFInd: true,
              hasForm8865ForeignPartnershipInd: true,
              isSstbInd: true,
              ordinaryBusinessIncomeCents: cents(5_000_000),
              qbi_agg_ref: qbiAggRef('agg_sstb'),
            },
          ],
        },
        qbiAggregations: [
          {
            qbi_agg_ref: qbiAggRef('agg_sstb'),
            bizRefs: [],
            k1Refs: [k1Ref('k1_754')],
            samePersonOrGroup50PctOwnershipInd: true,
            meetsAtLeastTwoOperationalFactorsInd: true,
          },
        ],
      })
    );

    const lint = lintReturn(exoticInput, calculateReturn(exoticInput));
    expect(lint.hardBlocked).toBe(true);
    const codes = new Set(lint.findings.map((f) => f.code));
    expect(codes.has('ERR_UNSUPPORTED_COMPLEX_FORM')).toBe(true);
    expect(codes.has('ERR_INTL_ENTITY_OR_GIFT')).toBe(true);
    expect(codes.has('ERR_QBI_AGGREGATION_SSTB_PROHIBITED')).toBe(true);

    const intakeBlocked = assessIntake(
      {
        filingStatus: 'SINGLE',
        ageBand: '24_to_54',
        hasW2Wages: true,
        hasScheduleK1ExoticEdgeCase: true,
        residencyStatus: 'US_CITIZEN_OR_RESIDENT',
      },
      2026
    );
    expect(intakeBlocked.blockedForms).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          formId: 'SCH_K1',
          lintCode: 'ERR_UNSUPPORTED_COMPLEX_FORM',
        }),
      ])
    );
  });
});
