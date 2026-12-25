import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FILING_STATUSES,
  SCHEMA_VERSION,
  cents,
  depRef,
  employerRef,
  f1099rRef,
  payerRef,
  rentalRef,
  w2Ref,
  type AuthorityManifest,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { describe, expect, it } from 'vitest';
import { calculateReturn, toForm1040Tier0PdfInput } from '../src/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: 2025 | 2026): AuthorityManifest {
  const raw = readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8');
  return JSON.parse(raw) as AuthorityManifest;
}

describe('Form 1040 Tier 0 calculateReturn (TY 2026 & TY 2025)', () => {
  it('computes standard deduction across all 5 filing statuses, 65+/blind, dependent rule, and MFS spouse-itemizes', () => {
    const expectedBase2026 = {
      SINGLE: 16_100,
      MFJ: 32_200,
      QSS: 32_200,
      MFS: 16_100,
      HOH: 24_150,
    } as const;

    for (const status of FILING_STATUSES) {
      const res = calculateReturn({
        schemaVersion: SCHEMA_VERSION,
        taxYear: 2026,
        header: { filingStatus: status, taxpayerAgeBand: '24_to_54' },
      });
      expect(res.forms.f1040.line12eStandardDeduction).toBe(expectedBase2026[status]);
    }

    // MFJ both 65+ and both blind: 32,200 + 4 * 1,650 = 38,800
    const mfjAllFour = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '65_or_older',
        isBlind: true,
        spouseAgeBand: '65_or_older',
        spouseIsBlind: true,
      },
    });
    expect(mfjAllFour.forms.f1040.line12eStandardDeduction).toBe(38_800);
    expect(mfjAllFour.forms.f1040.line13aSchedule1APartV).toBe(12_000);
    expect(mfjAllFour.forms.f1040.line14TotalDeductions).toBe(50_800);

    // SINGLE 65+ & blind: 16,100 + 2 * 2,050 = 20,200 (2025: 15,750 + 2 * 2,000 = 19,750)
    const single2026SeniorBlind = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older', isBlind: true },
    });
    expect(single2026SeniorBlind.forms.f1040.line12eStandardDeduction).toBe(20_200);
    expect(single2026SeniorBlind.forms.f1040.line13aSchedule1APartV).toBe(6_000);
    expect(single2026SeniorBlind.forms.f1040.line14TotalDeductions).toBe(26_200);

    const single2025SeniorBlind = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older', isBlind: true },
    });
    expect(single2025SeniorBlind.forms.f1040.line12eStandardDeduction).toBe(19_750);
    expect(single2025SeniorBlind.forms.f1040.line13aSchedule1APartV).toBe(6_000);
    expect(single2025SeniorBlind.forms.f1040.line14TotalDeductions).toBe(25_750);

    // Dependent standard deduction: max($1,350, earnedIncome + $450) capped at base
    const depLow = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '19_to_23', canBeClaimedAsDependent: true },
      income: {
        w2: [{ w2_ref: 'w2_1', employer_ref: 'emp_1', box1WagesCents: cents(50_000) }],
      },
    });
    expect(depLow.forms.f1040.line12eStandardDeduction).toBe(1_350);

    const depMid = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '19_to_23', canBeClaimedAsDependent: true },
      income: {
        w2: [{ w2_ref: 'w2_1', employer_ref: 'emp_1', box1WagesCents: cents(500_000) }],
      },
    });
    expect(depMid.forms.f1040.line12eStandardDeduction).toBe(5_450);

    const depCapped = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '19_to_23', canBeClaimedAsDependent: true },
      income: {
        w2: [{ w2_ref: 'w2_1', employer_ref: 'emp_1', box1WagesCents: cents(2_000_000) }],
      },
    });
    expect(depCapped.forms.f1040.line12eStandardDeduction).toBe(16_100);

    // MFS spouseItemizes -> $0 standard deduction
    const mfsItemizingSpouse = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'MFS', taxpayerAgeBand: '24_to_54', spouseItemizes: true },
      income: {
        w2: [{ w2_ref: 'w2_1', employer_ref: 'emp_1', box1WagesCents: cents(5_000_000) }],
      },
    });
    expect(mfsItemizingSpouse.forms.f1040.line12eStandardDeduction).toBe(0);
    expect(mfsItemizingSpouse.forms.f1040.line15TaxableIncome).toBe(50_000);
  });

  it('computes Draft Line 12f ($1k/$2k in 2026 when attested, $0 if unattested or TY 2025)', () => {
    const single2026Attested = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: cents(150_000),
        qualifyingPublicCharityCashOnlyAttested: true,
      },
    });
    expect(single2026Attested.forms.f1040.line12fNonItemizerCharitableDeduction).toBe(1_000);
    expect(single2026Attested.forms.f1040.line14TotalDeductions).toBe(17_100);

    const mfj2026Attested = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: cents(250_000),
        qualifyingPublicCharityCashOnlyAttested: true,
      },
    });
    expect(mfj2026Attested.forms.f1040.line12fNonItemizerCharitableDeduction).toBe(2_000);
    expect(mfj2026Attested.forms.f1040.line14TotalDeductions).toBe(34_200);

    const unattested = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54' },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: cents(200_000),
        qualifyingPublicCharityCashOnlyAttested: false,
      },
    });
    expect(unattested.forms.f1040.line12fNonItemizerCharitableDeduction).toBe(0);

    const ty2025Attested = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: cents(100_000),
        qualifyingPublicCharityCashOnlyAttested: true,
      },
    });
    expect(ty2025Attested.forms.f1040.line12fNonItemizerCharitableDeduction).toBe(0);
    expect(ty2025Attested.forms.f1040.line14TotalDeductions).toBe(15_750);
  });

  it('triggers Schedule B attachment strictly above $1,500 interest/dividends or on Part III foreign flags', () => {
    const atBoundary = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        interest1099: [
          { payer_ref: payerRef('bank_1'), box1InterestIncomeCents: cents(150_000) },
        ],
        dividends1099: [
          { payer_ref: payerRef('brok_1'), box1aOrdinaryDividendsCents: cents(150_000) },
        ],
      },
    });
    expect(atBoundary.forms.scheduleB.isAttached).toBe(false);
    expect(atBoundary.attachedForms).toEqual(['F1040']);

    const overBoundary = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        interest1099: [
          { payer_ref: payerRef('bank_1'), box1InterestIncomeCents: cents(150_100) },
        ],
      },
    });
    expect(overBoundary.forms.scheduleB.isAttached).toBe(true);
    expect(overBoundary.attachedForms).toEqual(['F1040', 'SCH_B']);

    const fbarAuto = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      scheduleB: {
        maxAggregateForeignAccountValueCents: cents(1_500_000),
      },
    });
    expect(fbarAuto.forms.scheduleB.isAttached).toBe(true);
    expect(fbarAuto.forms.scheduleB.partIIIFbarRequired).toBe(true);
    expect(fbarAuto.forms.scheduleB.partIIIHasForeignAccounts).toBe(true);
  });

  it('compiles a full multi-slip return with stateHandoff, auditTrace provenance, hash invariance, and PDF mapper', () => {
    const raw: TaxIRReturnInputRaw = {
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_a'),
            employer_ref: employerRef('emp_a'),
            box1WagesCents: cents(7_000_000),
            box2FedTaxWithheldCents: cents(800_000),
            box3SsWagesCents: cents(7_000_000),
            box4SsTaxWithheldCents: cents(434_000),
            stateTaxes: [
              { stateCode: 'CA', stateWagesCents: cents(7_000_000), stateTaxWithheldCents: cents(350_000) },
            ],
          },
          {
            w2_ref: w2Ref('w2_b'),
            employer_ref: employerRef('emp_b'),
            box1WagesCents: cents(13_000_000),
            box2FedTaxWithheldCents: cents(2_000_000),
            box3SsWagesCents: cents(13_000_000),
            box4SsTaxWithheldCents: cents(806_000), // combined SS = 1,240,000 -> excess 96,100 -> $961
            stateTaxes: [
              { stateCode: 'NY', stateWagesCents: cents(13_000_000), stateTaxWithheldCents: cents(700_000) },
            ],
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('bank_1'),
            box1InterestIncomeCents: cents(100_000),
            box3UsSavingsBondsTreasuryCents: cents(20_000),
            box4FedTaxWithheldCents: cents(10_000),
            box8TaxExemptInterestCents: cents(30_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('brok_1'),
            box1aOrdinaryDividendsCents: cents(200_000),
            box1bQualifiedDividendsCents: cents(150_000),
            box2aTotalCapitalGainDistributionsCents: cents(100_000),
            box4FedTaxWithheldCents: cents(25_000),
            box12ExemptInterestDividendsCents: cents(15_000),
          },
        ],
      },
      deductions: {
        method: 'STANDARD',
        nonItemizerCashCharitableContributionsCents: cents(100_000),
        qualifyingPublicCharityCashOnlyAttested: true,
      },
      payments: {
        estimatedTaxPaymentsCents: cents(50_000),
        appliedPriorYearOverpaymentCents: cents(25_000),
        extensionPaymentCents: cents(40_000),
        otherFederalWithholdingCents: cents(15_000),
      },
      provenance: {
        '/income/w2/0/box1WagesCents': {
          source_doc_id: 'doc_1',
          box_ref: 'W-2 Box 1',
          confidence: 0.9,
          verification_status: 'extracted',
        },
      },
    };

    const computed = calculateReturn(raw);
    const f = computed.forms.f1040;

    expect(f.line1aWages).toBe(200_000);
    expect(f.line2aTaxExemptInterest).toBe(450);
    expect(f.line2bTaxableInterest).toBe(1_200);
    expect(f.line3aQualifiedDividends).toBe(1_500);
    expect(f.line3bOrdinaryDividends).toBe(2_000);
    expect(f.line7aCapitalGainDistributions).toBe(1_000);
    expect(f.line9TotalIncome).toBe(204_200);
    expect(f.line11AdjustedGrossIncome).toBe(204_200);
    expect(f.line12eStandardDeduction).toBe(16_100);
    expect(f.line12fNonItemizerCharitableDeduction).toBe(1_000);
    expect(f.line14TotalDeductions).toBe(17_100);
    expect(f.line15TaxableIncome).toBe(187_100);
    expect(f.taxComputationMethod).toBe('QDCGTW');

    expect(f.line25aWithheldW2).toBe(28_000);
    expect(f.line25bWithheld1099).toBe(350);
    expect(f.line25cWithheldOther).toBe(150);
    expect(f.line25dTotalWithheld).toBe(28_500);
    expect(f.line26EstimatedTaxPayments).toBe(750);
    expect(computed.forms.schedule3.line10ExtensionPaymentDollars).toBe(400);
    expect(computed.forms.schedule3.line11ExcessSocialSecurityWithheldDollars).toBe(961);
    expect(f.line31Schedule3Line15Payments).toBe(1_361);
    expect(f.line33TotalPayments).toBe(30_611);
    expect(computed.forms.form8960?.netInvestmentIncomeTaxLine17Dollars).toBe(160);
    expect(computed.attachedForms).toEqual(['F1040', 'SCH_B', 'SCH_3', 'SCH_2', 'F8960']);

    expect(computed.stateHandoff).toEqual({
      federalAgiDollars: 204_200,
      federalTaxableIncomeDollars: 187_100,
      byState: {
        CA: {
          stateWagesCents: 7_000_000,
          stateTaxWithheldCents: 350_000,
          localWagesCents: 0,
          localTaxWithheldCents: 0,
        },
        NY: {
          stateWagesCents: 13_000_000,
          stateTaxWithheldCents: 700_000,
          localWagesCents: 0,
          localTaxWithheldCents: 0,
        },
      },
    });

    // Verify all auditTrace authorityRefs trace to sources/2026/manifest.json
    const manifest2026 = loadManifest(2026);
    for (const entry of computed.auditTrace) {
      expect(entry.authorityRef.effectiveTaxYear).toBe(2026);
      expect(manifest2026.sources[entry.authorityRef.sourceId]).toBeDefined();
    }

    // Provenance upgrade preserves input_hash, output_hash, and draft_hash
    const verifiedComputed = calculateReturn({
      ...raw,
      provenance: {
        '/income/w2/0/box1WagesCents': {
          source_doc_id: 'doc_1',
          box_ref: 'W-2 Box 1',
          confidence: 1.0,
          verification_status: 'reviewer_verified',
        },
      },
    });
    expect(verifiedComputed.hashes).toEqual(computed.hashes);

    // Verify pure PDF data mapper
    const pdfInput = toForm1040Tier0PdfInput(computed, {
      filingStatus: 'SINGLE',
      taxpayerAgeBand: '24_to_54',
      isFullTimeStudent: false,
      spouseIsFullTimeStudent: false,
      isBlind: false,
      spouseIsBlind: false,
      canBeClaimedAsDependent: false,
      spouseCanBeClaimedAsDependent: false,
      spouseItemizes: false,
      qualifyingChildrenCount: 0,
      residencyStatus: 'US_CITIZEN_OR_RESIDENT',
      residesAbroadInd: false,
    });
    expect(pdfInput.filingStatus).toBe('SINGLE');
    expect(pdfInput.scheduleDNotRequired).toBe(true);
    expect(pdfInput.line1aWages).toBe(200_000);
    expect(pdfInput.line13bAdditionalDeductions).toBe(1_000);
    expect(pdfInput.line14TotalDeductions).toBe(17_100);
    expect(pdfInput.line16Tax).toBe(f.line16Tax);
    expect(pdfInput.line33TotalPayments).toBe(30_611);
  });

  it('reconciles Form 1099-R/8606 once in Pass 1 and propagates reconciled Line 4b into Form 8582 and Form 8960 with unique auditTrace lineIds', () => {
    const res = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(16_000_000), // $160k
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(2_000_000), // $20k
            box1bQualifiedDividendsCents: cents(2_000_000),
          },
        ],
        retirement1099R: [
          {
            f1099r_ref: f1099rRef('r_conv'),
            payer_ref: payerRef('cust_1'),
            owner: 'TAXPAYER',
            box1GrossDistributionCents: cents(4_000_000),
            box2aTaxableAmountCents: cents(4_000_000), // custodian reports full $40k taxable
            taxableAmountNotDeterminedInd: true,
            box7DistributionCodeTxt: '2',
            iraSepSimpleInd: true,
          },
        ],
        scheduleERentals: [
          {
            rental_ref: rentalRef('rent_1'),
            activeParticipationInd: true,
            rentsReceivedCents: cents(1_000_000),
            repairsCents: cents(2_500_000), // -$15k passive loss
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          priorYearTotalBasisCents: cents(1_000_000), // $10k basis -> $30k taxable conversion (not $40k or $70k!)
          totalRothConversionsCents: cents(4_000_000),
        },
      ],
    });

    expect(res.forms.f1040.line4aIraDistributions).toBe(40_000);
    expect(res.forms.f1040.line4bTaxableIraDistributions).toBe(30_000);
    // AGI = $160k + $20k + $30k = $210k (rental loss fully suspended since PAL MAGI $210k >= $150k)
    expect(res.forms.form8582?.modifiedAgiForPalDollars).toBe(210_000);
    expect(res.forms.form8582?.suspendedPassiveLossCarryforwardOutDollars).toBe(15_000);
    expect(res.forms.f1040.line11AdjustedGrossIncome).toBe(210_000);
    // Form 8960: NII = $20k (Form 8606 excluded per § 1411(c)(5)), MAGI = $210k, excess = $10k -> NIIT = $380
    expect(res.forms.form8960?.netInvestmentIncomeDollars).toBe(20_000);
    expect(res.forms.form8960?.magiWithForm2555AddBackDollars).toBe(210_000);
    expect(res.forms.form8960?.netInvestmentIncomeTaxLine17Dollars).toBe(380);
    // Strict DAG auditTrace lineId uniqueness
    const lineIds = res.auditTrace.map((t) => t.lineId);
    expect(new Set(lineIds).size).toBe(lineIds.length);
    expect(lineIds.filter((id) => id === 'f1040.line4a')).toHaveLength(1);
    expect(lineIds.filter((id) => id === 'f1040.line4b')).toHaveLength(1);
  });

  it('orders Pass 5 as Form 1116 (on Line 16) -> Form 6251 (Line 8 AMTFTC & Line 10) -> Schedule 8812 (on Line 18 - Sch 3 Line 1) with unique manifest-backed audit traces', () => {
    // MFJ TY 2025 with 2 qualifying children ($4,400 CTC), $150k W-2 + $150k PAB AMT + $20k foreign div ($5k tax)
    const mfjAmtFtcCtc = calculateReturn({
      schemaVersion: SCHEMA_VERSION,
      taxYear: 2025,
      header: {
        filingStatus: 'MFJ',
        taxpayerAgeBand: '24_to_54',
        spouseAgeBand: '24_to_54',
      },
      dependents: [
        {
          dep_ref: depRef('child_1'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
        {
          dep_ref: depRef('child_2'),
          relationshipCd: 'CHILD',
          ageTierTaxYearEnd: 'under_17',
          monthsLivedInHome: 12,
          usCitizenOrResidentInd: true,
          hasValidWorkSsnInd: true,
        },
      ],
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(15_000_000),
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('pab_1'),
            box1InterestIncomeCents: cents(0),
            box8TaxExemptInterestCents: cents(15_000_000),
            box9SpecifiedPrivateActivityBondInterestCents: cents(15_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_f'),
            box1aOrdinaryDividendsCents: cents(2_000_000),
            box7ForeignTaxPaidCents: cents(500_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
    });

    const f1040 = mfjAmtFtcCtc.forms.f1040;
    const f1116 = mfjAmtFtcCtc.forms.form1116!;
    const f6251 = mfjAmtFtcCtc.forms.form6251!;
    const sch8812 = mfjAmtFtcCtc.forms.schedule8812!;

    // Form 1116 Line 20 MUST use Line 16 regular tax ($20,298), NEVER Line 18 ($46,994)!
    // Regular TI = $170k - $31.5k = $138,500; apportioned ded = roundHalfUp($31,500 * $20k / $170k) = $3,706 -> foreign TI = $16,294
    // Regular FTC Limit = roundHalfUp($20,298 * $16,294 / $138,500) = $2,388 (carryforward $2,612)
    expect(f1040.line16Tax).toBe(20_298);
    expect(f1116.schedule3Line1ForeignTaxCreditDollars).toBe(2_388);
    expect(f1116.totalExcessCreditCarryforwardOutDollars).toBe(2_612);

    // Form 6251: AMTI = $170k + $150k = $320k; exemp = $137k; Line 6 = $183k; Line 7 = 26% * $183k = $47,580
    // AMTFTC Line 8 = roundHalfUp($47,580 * $20,000 / $320,000) = $2,974 -> Line 9 = $44,606
    // Line 10 = $20,298 - $2,388 = $17,910 -> AMT Line 11 = $44,606 - $17,910 = $26,696
    expect(f6251.amtForeignTaxCreditLine8Dollars).toBe(2_974);
    expect(f6251.tentativeMinimumTaxDollars).toBe(44_606);
    expect(f6251.regularTaxForAmtComparisonDollars).toBe(17_910);
    expect(f6251.amtTaxLine11Dollars).toBe(26_696);
    expect(f1040.line18TaxPlusSchedule2).toBe(46_994);

    // Schedule 8812 Credit Limit Worksheet A runs AFTER both Form 1116 & Form 6251 on Line 18 - Sch 3 Line 1 ($44,606)
    expect(sch8812.nonrefundableCreditLine19Dollars).toBe(4_400);
    expect(f1040.line22TaxAfterCredits).toBe(40_206); // $46,994 - $2,388 - $4,400

    // DAG auditTrace uniqueness & manifest backing
    const manifest2025 = loadManifest(2025);
    const lineIds = mfjAmtFtcCtc.auditTrace.map((t) => t.lineId);
    expect(new Set(lineIds).size).toBe(lineIds.length);
    for (const entry of mfjAmtFtcCtc.auditTrace) {
      expect(manifest2025.sources[entry.authorityRef.sourceId]).toBeDefined();
    }
    expect(lineIds).toContain('sch3.line1');
    expect(lineIds).toContain('f6251.line8');
    expect(lineIds).toContain('f6251.line9');
    expect(lineIds).toContain('f6251.line11');

    // Combined Senior + Form 2555 + AMT FEITW + Form 1116 (TY 2025 & TY 2026) emits f6251.line1a + f6251.feitw.* + f6251.line8/9 with zero duplicates
    for (const taxYear of [2025, 2026] as const) {
      const combined = calculateReturn({
        schemaVersion: SCHEMA_VERSION,
        taxYear,
        header: {
          filingStatus: 'SINGLE',
          taxpayerAgeBand: '65_or_older',
          residesAbroadInd: true,
        },
        income: {
          w2: [
            {
              w2_ref: w2Ref('w2_1'),
              employer_ref: employerRef('emp_1'),
              box1WagesCents: cents(15_000_000),
            },
          ],
          dividends1099: [
            {
              payer_ref: payerRef('div_f'),
              box1aOrdinaryDividendsCents: cents(2_000_000),
              box7ForeignTaxPaidCents: cents(400_000),
              foreignCountryCd: 'GB',
            },
          ],
        },
        amt: { otherAmtAdjustmentsCents: cents(12_000_000) },
        form2555: [
          {
            owner: 'TAXPAYER',
            employer_ref: employerRef('emp_1'),
            employerTypeCd: 'FOREIGN_ENTITY',
            taxHomeCountryCd: 'GB',
            taxHomeEstablishedDt: '2022-01-01',
            qualificationTest: 'BONA_FIDE_RESIDENCE',
            bonaFideResidenceStartDt: '2022-01-01',
            qualifyingDaysInTaxYear: 365,
            foreignEmployerWagesCents: cents(15_000_000),
            claimsHousingExclusionOrDeductionInd: false,
          },
        ],
      });
      const manifest = loadManifest(taxYear);
      const ids = combined.auditTrace.map((t) => t.lineId);
      expect(new Set(ids).size).toBe(ids.length);
      for (const entry of combined.auditTrace) {
        expect(manifest.sources[entry.authorityRef.sourceId]).toBeDefined();
      }
      expect(combined.forms.form6251?.seniorDeductionAddBackDollars).toBeGreaterThan(0);
      expect(combined.forms.form6251?.usedForeignEarnedIncomeTaxWorksheet).toBe(true);
      expect(combined.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBeGreaterThan(0);
      expect(ids).toContain('f6251.line1a');
      expect(ids).toContain('f6251.feitw.line2c');
      expect(ids).toContain('f6251.line8');
      expect(ids).toContain('f6251.line9');
      expect(ids).toContain('feitw.line6');
    }
  });
});
