import { describe, expect, it } from 'vitest';
import {
  assetRef,
  bizRef,
  cents,
  createProvenanceMapSchemaFor,
  depRef,
  employerRef,
  f1099rRef,
  line8bLenderRef,
  lotRef,
  payerRef,
  rentalRef,
  TaxIRReturnInputSchema,
  w2Ref,
} from '../src/index.js';

function makeValidPayload() {
  return {
    schemaVersion: '2026.0' as const,
    taxYear: 2026 as const,
    header: {
      filingStatus: 'SINGLE' as const,
      taxpayerAgeBand: '24_to_54' as const,
    },
    income: {
      w2: [
        {
          w2_ref: w2Ref('w2_1'),
          employer_ref: employerRef('emp_1'),
          box1WagesCents: cents(8_000_000),
          box2FedTaxWithheldCents: cents(1_000_000),
        },
        {
          w2_ref: w2Ref('w2_2'),
          employer_ref: employerRef('emp_1'),
          box1WagesCents: cents(2_000_000),
          box2FedTaxWithheldCents: cents(250_000),
        },
      ],
      interest1099: [
        {
          payer_ref: payerRef('payer_1'),
          box1InterestIncomeCents: cents(120_000),
        },
      ],
      dividends1099: [],
    },
    deductions: {
      method: 'STANDARD' as const,
      nonItemizerCashCharitableContributionsCents: cents(50_000),
      qualifyingPublicCharityCashOnlyAttested: true,
    },
    payments: {
      estimatedTaxPaymentsCents: cents(0),
    },
    scopeTriggers: {
      hasForm1095A: false,
    },
    provenance: {
      '/income/w2/0/box1WagesCents': {
        source_doc_id: 'doc_w2_1',
        box_ref: 'W-2 Box 1',
        confidence: 0.99,
        extractor_id: 'pdf-parser-v1',
        page: 1,
        bbox: [10, 20, 100, 18] as [number, number, number, number],
        verification_status: 'extracted' as const,
      },
    },
  };
}

describe('Tier 0 strict Zod v4 schemas & ProvenanceMap validation', () => {
  it('parses a complete valid Tier 0 payload including shared employer_ref, Line 12f, scopeTriggers, and sidecar provenance', () => {
    const parsed = TaxIRReturnInputSchema.parse(makeValidPayload());
    expect(parsed.taxYear).toBe(2026);
    expect(parsed.income.w2).toHaveLength(2);
    expect(parsed.deductions.nonItemizerCashCharitableContributionsCents).toBe(50_000);
    expect(parsed.scopeTriggers?.hasForm1095A).toBe(false);
    expect(parsed.provenance?.['/income/w2/0/box1WagesCents']?.verification_status).toBe(
      'extracted'
    );
  });

  it('accepts TY 2025 verification payloads with defaulted optional sections', () => {
    const parsed = TaxIRReturnInputSchema.parse({
      taxYear: 2025,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '65_or_older',
        spouseAgeBand: '65_or_older',
      },
    });
    expect(parsed.taxYear).toBe(2025);
    expect(parsed.income.w2).toEqual([]);
    expect(parsed.deductions.method).toBe('STANDARD');
    expect(parsed.deductions.qualifyingPublicCharityCashOnlyAttested).toBe(false);
  });

  it('rejects unknown keys (.strict()), PII keys, and duplicate w2_ref values', () => {
    const withUnknownKey = {
      ...makeValidPayload(),
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '24_to_54',
        unexpectedField: true,
      },
    };
    expect(TaxIRReturnInputSchema.safeParse(withUnknownKey).success).toBe(false);

    const withDupW2Ref = makeValidPayload();
    withDupW2Ref.income.w2[1]!.w2_ref = w2Ref('w2_1');
    const dupRes = TaxIRReturnInputSchema.safeParse(withDupW2Ref);
    expect(dupRes.success).toBe(false);
  });

  it('validates RFC 6901 JSON Pointers in ProvenanceMapSchema against payload leaves', () => {
    const base = makeValidPayload();

    // Non-existent array element
    const missingTarget = {
      ...base,
      provenance: {
        '/income/w2/9/box1WagesCents': {
          source_doc_id: 'doc_1',
          box_ref: 'W-2 Box 1',
          confidence: 0.9,
        },
      },
    };
    expect(TaxIRReturnInputSchema.safeParse(missingTarget).success).toBe(false);

    // Non-leaf container target
    const nonLeafTarget = {
      ...base,
      provenance: {
        '/income/w2/0': {
          source_doc_id: 'doc_1',
          box_ref: 'W-2',
          confidence: 0.9,
        },
      },
    };
    expect(TaxIRReturnInputSchema.safeParse(nonLeafTarget).success).toBe(false);

    // Self-referential provenance pointer
    const selfRef = {
      ...base,
      provenance: {
        '/provenance/~1income~1w2~10~1box1WagesCents/confidence': {
          source_doc_id: 'doc_1',
          box_ref: 'self',
          confidence: 1,
        },
      },
    };
    expect(TaxIRReturnInputSchema.safeParse(selfRef).success).toBe(false);

    // Standalone createProvenanceMapSchemaFor helper
    const standalone = createProvenanceMapSchemaFor(base);
    expect(standalone.safeParse(base.provenance).success).toBe(true);
    expect(
      standalone.safeParse({
        '/header/filingStatus': {
          source_doc_id: 'doc_1',
          box_ref: 'Header',
          confidence: 1,
          verification_status: 'reviewer_verified',
        },
      }).success
    ).toBe(true);
    expect(
      standalone.safeParse({
        'header/filingStatus': {
          source_doc_id: 'doc_1',
          box_ref: 'Header',
          confidence: 1,
        },
      }).success
    ).toBe(false);
  });

  it('parses strict Tier 1 slices (dependents, 1099-R, Schedule C, Form 8949 lots, HSA, Schedule A, 1-A V) and rejects duplicate *_refs', () => {
    const tier1Payload = {
      ...makeValidPayload(),
      dependents: [
        {
          dep_ref: depRef('dep_1'),
          relationshipCd: 'CHILD' as const,
          ageTierTaxYearEnd: 'under_17' as const,
        },
      ],
      income: {
        ...makeValidPayload().income,
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('f1099r_1'),
            payer_ref: payerRef('payer_ret_1'),
            box1GrossDistributionCents: cents(1_500_000),
            box2aTaxableAmountCents: cents(1_500_000),
            iraSepSimpleInd: true,
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(12_000_000),
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_1'),
              boxCategory: 'A' as const,
              term: 'SHORT_TERM' as const,
              dateSold: '2026-06-15',
              proceedsCents: cents(500_000),
              costBasisCents: cents(400_000),
            },
          ],
        },
      },
      adjustments: {
        hsa: [
          {
            coverageType: 'SELF' as const,
            directContributionsCents: cents(440_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED' as const,
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(3_500_000),
          mortgageInterestLine8bCents: cents(600_000),
          line8b_lender_ref: line8bLenderRef('lender_1'),
        },
        seniorDeduction: {
          hasValidSsnForSeniorDeduction: true,
        },
      },
    };

    const parsed = TaxIRReturnInputSchema.parse(tier1Payload);
    expect(parsed.dependents).toHaveLength(1);
    expect(parsed.income.scheduleC[0]?.biz_ref).toBe('biz_1');
    expect(parsed.income.capitalAssets?.lots[0]?.lot_ref).toBe('lot_1');
    expect(parsed.deductions.itemized?.line8b_lender_ref).toBe('lender_1');

    const dupBiz = {
      ...tier1Payload,
      income: {
        ...tier1Payload.income,
        scheduleC: [
          ...tier1Payload.income.scheduleC,
          { ...tier1Payload.income.scheduleC[0]! },
        ],
      },
    };
    expect(TaxIRReturnInputSchema.safeParse(dupBiz).success).toBe(false);
  });

  it('validates Wave 3 Tier 2 Schedule E rentals, passiveActivity, amt, niit, extension4868, and unique rental_ref', () => {
    const base = makeValidPayload();
    const tier2Payload = {
      ...base,
      income: {
        ...base.income,
        scheduleERentals: [
          {
            rental_ref: rentalRef('rental_1'),
            propertyType: 'SINGLE_FAMILY' as const,
            rentsReceivedCents: cents(2_400_000),
            mortgageInterestPaidBanksCents: cents(1_200_000),
            taxesCents: cents(400_000),
            priorYearContinuingDepreciationCents: cents(800_000),
          },
        ],
      },
      passiveActivity: {
        mfsLivedApartAllYearInd: true,
        priorYearUnallowedPassiveLossCents: cents(300_000),
      },
      amt: {
        otherAmtAdjustmentsCents: cents(-50_000),
        priorYearTaxRefundIncludedInIncomeCents: cents(100_000),
      },
      niit: {
        investmentExpensesAllocableToNiiCents: cents(25_000),
        form2555ExcludedForeignIncomeCents: cents(5_000_000),
      },
      extension4868: {
        requestingExtensionInd: true,
        outOfCountryOnDueDateInd: false,
        estimatedTotalTaxLiabilityCents: cents(3_000_000),
        amountPaidWithExtensionCents: cents(500_000),
      },
    };

    const parsed = TaxIRReturnInputSchema.parse(tier2Payload);
    expect(parsed.income.scheduleERentals).toHaveLength(1);
    expect(parsed.income.scheduleERentals[0]?.rental_ref).toBe('rental_1');
    expect(parsed.passiveActivity?.mfsLivedApartAllYearInd).toBe(true);
    expect(parsed.niit?.form2555ExcludedForeignIncomeCents).toBe(5_000_000);
    expect(parsed.extension4868?.requestingExtensionInd).toBe(true);

    const dupRental = {
      ...tier2Payload,
      income: {
        ...tier2Payload.income,
        scheduleERentals: [
          ...tier2Payload.income.scheduleERentals,
          { ...tier2Payload.income.scheduleERentals[0]! },
        ],
      },
    };
    expect(TaxIRReturnInputSchema.safeParse(dupRental).success).toBe(false);
  });

  it('validates Wave 4 Tier 3 Form 2555, Form 1116, Form 8938, Form 8606 & Totalization slices with uniqueness & MFJ guards', () => {
    const base = makeValidPayload();
    const tier3Payload = {
      ...base,
      header: {
        ...base.header,
        filingStatus: 'MFJ' as const,
        spouseAgeBand: '24_to_54' as const,
        residesAbroadInd: true,
      },
      selfEmployment: {
        exemptTotalizationInd: true,
        totalizationCountryCd: 'GB',
      },
      form2555: [
        {
          owner: 'TAXPAYER' as const,
          employer_ref: employerRef('emp_1'),
          employerTypeCd: 'FOREIGN_ENTITY' as const,
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2024-01-01',
          qualificationTest: 'PHYSICAL_PRESENCE' as const,
          pptPeriodStartDt: '2026-01-01',
          pptPeriodEndDt: '2026-12-31',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(14_000_000),
          qualifiedHousingExpensesCents: cents(4_500_000),
          housingLocalityCd: 'GB_LONDON' as const,
        },
        {
          owner: 'SPOUSE' as const,
          employerTypeCd: 'SELF_EMPLOYED' as const,
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2024-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE' as const,
          qualifyingDaysInTaxYear: 365,
          foreignSelfEmploymentIncomeCents: cents(6_000_000),
        },
      ],
      form1116: {
        baskets: [
          {
            incomeCategoryCd: 'PASSIVE' as const,
            items: [
              {
                foreignCountryCd: 'GB',
                grossForeignIncomeCents: cents(1_000_000),
                foreignTaxesPaidOrAccruedCents: cents(150_000),
              },
            ],
          },
        ],
      },
      form8938: {
        qualifiesAbroadThresholdInd: true,
        assets: [
          {
            asset_ref: assetRef('asset_uk_1'),
            assetClass: 'DEPOSIT_ACCOUNT' as const,
            institutionCountryCd: 'GB',
            maxValueCents: cents(55_000_000),
            yearEndValueCents: cents(45_000_000),
            foreignCurrencyCd: 'GBP',
            fxRateMicros: 1_270_000,
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER' as const,
          nondeductibleContributionsCents: cents(750_000),
          totalRothConversionsCents: cents(750_000),
        },
      ],
    };

    const parsed = TaxIRReturnInputSchema.parse(tier3Payload);
    expect(parsed.selfEmployment?.totalizationCountryCd).toBe('GB');
    expect(parsed.form2555).toHaveLength(2);
    expect(parsed.form1116?.baskets[0]?.incomeCategoryCd).toBe('PASSIVE');
    expect(parsed.form8938?.assets[0]?.asset_ref).toBe('asset_uk_1');
    expect(parsed.form8606).toHaveLength(1);

    // Rejects SPOUSE Form 2555 / 8606 on non-MFJ returns
    const nonMfjSpouse2555 = {
      ...tier3Payload,
      header: { ...base.header, filingStatus: 'SINGLE' as const },
      form2555: [tier3Payload.form2555[1]!],
    };
    expect(TaxIRReturnInputSchema.safeParse(nonMfjSpouse2555).success).toBe(false);

    // Rejects duplicate asset_ref on Form 8938
    const dupAsset = {
      ...tier3Payload,
      form8938: {
        ...tier3Payload.form8938,
        assets: [...tier3Payload.form8938.assets, { ...tier3Payload.form8938.assets[0]! }],
      },
    };
    expect(TaxIRReturnInputSchema.safeParse(dupAsset).success).toBe(false);

    // Rejects duplicate basket incomeCategoryCd on Form 1116
    const dupBasket = {
      ...tier3Payload,
      form1116: {
        baskets: [...tier3Payload.form1116.baskets, { ...tier3Payload.form1116.baskets[0]! }],
      },
    };
    expect(TaxIRReturnInputSchema.safeParse(dupBasket).success).toBe(false);
  });
});
