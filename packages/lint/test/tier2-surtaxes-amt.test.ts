import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  bizRef,
  cents,
  employerRef,
  getRuleset,
  lotRef,
  payerRef,
  vehicleRef,
  w2Ref,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { calculateReturn } from '../../calc/src/forms/f1040.js';
import { computeForm6251Tier2 } from '../../calc/src/forms/f6251.js';
import { computeForm8959Tier2 } from '../../calc/src/forms/f8959.js';
import { computeForm8960Tier2 } from '../../calc/src/forms/f8960.js';
import { computeTier2BaselineIncomeSnapshot } from '../../calc/src/forms/f8960.js';
import { lintReturn } from '../src/index.js';
import {
  checkForm6251SaltDrivenAmtApplied,
  checkForm8959Qss200kThresholdApplied,
  checkForm8960Qss250kThresholdApplied,
  evaluateTier2SurtaxesAmtLint,
} from '../src/rules/tier2-surtaxes-amt.js';

function makeInput(raw: Partial<TaxIRReturnInputRaw> = {}): TaxIRReturnInput {
  return TaxIRReturnInputSchema.parse({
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
  });
}

describe('@taxir/lint Tier 2: Form 8959, Form 8960, and Form 6251 Rules', () => {
  it('emits INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED only at > $200k QSS Medicare wages/SE while NOT emitting INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED below $250k', () => {
    const ruleset2026 = getRuleset(2026);

    // QSS at $225,000 ($205,000 W-2 Box 5 + $20,000 dividends):
    // Form 8959 triggers $200k QSS threshold, while Form 8960 remains $0 under $250k QSS threshold.
    const qss225k = makeInput({
      header: { filingStatus: 'QSS', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(20_500_000),
            box5MedicareWagesCents: cents(20_500_000),
            box6MedicareTaxWithheldCents: cents(297_250),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(2_000_000),
          },
        ],
      },
    });

    const f8959 = computeForm8959Tier2({ input: qss225k, ruleset: ruleset2026 });
    const f8960 = computeForm8960Tier2({ input: qss225k, ruleset: ruleset2026 });

    const withContext = evaluateTier2SurtaxesAmtLint(qss225k, ruleset2026, {
      form8959: f8959,
      form8960: f8960,
    });
    const withoutContext = evaluateTier2SurtaxesAmtLint(qss225k, ruleset2026);

    expect(withContext.map((f) => f.code)).toEqual(['INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED']);
    expect(withoutContext.map((f) => f.code)).toEqual(['INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED']);
    expect(withContext[0]?.severity).toBe('INFO');
    expect(withContext[0]?.authorityRef).toEqual(
      ruleset2026.additionalMedicareTax.thresholdByStatus.QSS.authority
    );

    // QSS with Schedule C self-employment income pushing Medicare base over $200k ($150k W-2 + $80k Sch C -> $223,880 base)
    const qssSeInput = makeInput({
      header: { filingStatus: 'QSS', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(15_000_000),
            box5MedicareWagesCents: cents(15_000_000),
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_1'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(8_000_000),
          },
        ],
      },
    });
    expect(checkForm8959Qss200kThresholdApplied(qssSeInput, ruleset2026)?.code).toBe(
      'INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED'
    );

    // MFJ at $225,000 must NOT emit QSS threshold info code
    const mfj225k = makeInput({
      header: { filingStatus: 'MFJ', taxpayerAgeBand: '24_to_54', spouseAgeBand: '24_to_54' },
      income: qss225k.income,
    });
    expect(evaluateTier2SurtaxesAmtLint(mfj225k, ruleset2026)).toEqual([]);
  });

  it('emits INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED when QSS MAGI exceeds $250,000 with positive NII', () => {
    const ruleset2026 = getRuleset(2026);

    const qss275k = makeInput({
      header: { filingStatus: 'QSS', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(22_500_000),
            box5MedicareWagesCents: cents(22_500_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(5_000_000),
          },
        ],
      },
    });

    const f8959 = computeForm8959Tier2({ input: qss275k, ruleset: ruleset2026 });
    const f8960 = computeForm8960Tier2({ input: qss275k, ruleset: ruleset2026 });

    const withContext = evaluateTier2SurtaxesAmtLint(qss275k, ruleset2026, {
      form8959: f8959,
      form8960: f8960,
    });
    const withoutContext = evaluateTier2SurtaxesAmtLint(qss275k, ruleset2026);

    expect(withContext.map((f) => f.code)).toEqual([
      'INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED',
      'INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED',
    ]);
    expect(withoutContext.map((f) => f.code)).toEqual([
      'INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED',
      'INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED',
    ]);

    // QSS > $250k wages with $0 NII must NOT emit Form 8960 QSS finding
    const qssHighWagesOnly = makeInput({
      header: { filingStatus: 'QSS', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(30_000_000),
            box5MedicareWagesCents: cents(30_000_000),
          },
        ],
      },
    });
    expect(checkForm8960Qss250kThresholdApplied(qssHighWagesOnly, ruleset2026)).toBeNull();
  });

  it('emits INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED only when itemized Schedule A SALT causes or increases AMT', () => {
    const ruleset2026 = getRuleset(2026);
    const ruleset2025 = getRuleset(2025);

    // TY 2026 SALT-driven AMT return ($200k wages + $360k LTCG + $50k SALT paid -> $23,900 SALT cap -> $1,512 AMT)
    const saltDriven2026 = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(20_000_000),
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_1'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-15',
              dateSold: '2026-08-01',
              proceedsCents: cents(40_000_000),
              costBasisCents: cents(4_000_000),
            },
          ],
        },
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(5_000_000),
        },
      },
    });

    const snapshot = computeTier2BaselineIncomeSnapshot(saltDriven2026, ruleset2026);
    const f6251 = computeForm6251Tier2({
      input: saltDriven2026,
      ruleset: ruleset2026,
      agiDollars: snapshot.agiDollars,
      pass3: snapshot.pass3,
      scheduleD: snapshot.scheduleD,
      line3aQualifiedDividendsDollars: snapshot.line3aQualifiedDividendsDollars,
      line7aCapitalGainDistributionsDollars: snapshot.line7aDivOnlyDistributionsDollars,
    });

    const withContext = evaluateTier2SurtaxesAmtLint(saltDriven2026, ruleset2026, {
      form6251: f6251,
      pass3: snapshot.pass3,
    });
    const withoutContext = evaluateTier2SurtaxesAmtLint(saltDriven2026, ruleset2026);

    expect(withContext.map((f) => f.code)).toEqual(['INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED']);
    expect(withoutContext.map((f) => f.code)).toEqual(['INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED']);
    expect(withContext[0]?.pointers).toEqual([
      '/deductions/method',
      '/deductions/itemized/stateAndLocalIncomeOrSalesTaxCents',
    ]);
    expect(withContext[0]?.authorityRef).toEqual(ruleset2026.amt.phaseoutRateBps.authority);

    // Same input in TY 2025 (no AMT under 25% phaseout) must NOT emit INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED
    const saltDriven2025 = makeInput({
      taxYear: 2025,
      header: saltDriven2026.header,
      income: saltDriven2026.income,
      deductions: saltDriven2026.deductions,
    });
    expect(checkForm6251SaltDrivenAmtApplied(saltDriven2025, ruleset2025)).toBeNull();

    // Standard-deduction PAB-driven AMT (non-SALT) must NOT emit INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED
    const pabOnlyInput = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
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
            box1InterestIncomeCents: cents(0),
            box8TaxExemptInterestCents: cents(22_000_000),
            box9SpecifiedPrivateActivityBondInterestCents: cents(22_000_000),
          },
        ],
      },
    });
    expect(checkForm6251SaltDrivenAmtApplied(pabOnlyInput, ruleset2026)).toBeNull();
  });

  it('achieves exact standalone vs calculateReturn parity for QSS Form 8960 threshold with Form 8606 conversion and Form 2555 add-back (F4)', () => {
    const r25 = getRuleset(2025);

    // 1. QSS with $200k W-2 + $30k dividends + $40k Form 8606 taxable conversion -> MAGI $270k > $250k
    const qss8606 = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'QSS', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(20_000_000),
            box5MedicareWagesCents: cents(20_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(3_000_000),
          },
        ],
      },
      form8606: [
        {
          owner: 'TAXPAYER',
          totalRothConversionsCents: cents(4_000_000),
        },
      ],
    });
    const standalone8606 = evaluateTier2SurtaxesAmtLint(qss8606, r25);
    const full8606 = calculateReturn(qss8606);
    expect(standalone8606.map((f) => f.code)).toEqual(['INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED']);
    expect(lintReturn(qss8606).findings).toEqual(lintReturn(qss8606, full8606).findings);

    // 2. QSS expat with $240k foreign wages, $130k Form 2555 FEIE, $30k dividends -> AGI $140k, NIIT MAGI $270k > $250k
    const qss2555 = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'QSS', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_f'),
            employer_ref: employerRef('emp_f'),
            box1WagesCents: cents(24_000_000),
            box5MedicareWagesCents: cents(24_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_f'),
            box1aOrdinaryDividendsCents: cents(3_000_000),
          },
        ],
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('emp_f'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2023-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2023-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(24_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
    });
    const standalone2555 = evaluateTier2SurtaxesAmtLint(qss2555, r25);
    const full2555 = calculateReturn(qss2555);
    expect(standalone2555.map((f) => f.code)).toEqual([
      'INFO_FORM_8959_QSS_200K_THRESHOLD_APPLIED',
      'INFO_FORM_8960_QSS_250K_THRESHOLD_APPLIED',
    ]);
    expect(lintReturn(qss2555).findings).toEqual(lintReturn(qss2555, full2555).findings);
  });

  it('uses Form 2555 FEITW regular tax Line 16 in standalone checkForm6251SaltDrivenAmtApplied for exact lintReturn parity (BUG-F4-1)', () => {
    const r26 = getRuleset(2026);

    // Repro 1A: Single TY 2026, $210k W-2, $10k FEIE, $360k LTCG, $50k SALT -> FEITW Line 16 = $91,159, AMT = $0
    const feieZeroAmt = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('e1'),
            box1WagesCents: cents(21_000_000),
          },
        ],
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_1'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-15',
              dateSold: '2026-08-01',
              proceedsCents: cents(40_000_000),
              costBasisCents: cents(4_000_000),
            },
          ],
        },
      },
      form2555: [
        {
          owner: 'TAXPAYER',
          employer_ref: employerRef('e1'),
          employerTypeCd: 'FOREIGN_ENTITY',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignEmployerWagesCents: cents(1_000_000),
          claimsHousingExclusionOrDeductionInd: false,
        },
      ],
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(5_000_000),
        },
      },
    });

    const fullZeroAmt = calculateReturn(feieZeroAmt);
    expect(fullZeroAmt.forms.f1040.taxComputationMethod).toBe('FEITW');
    expect(fullZeroAmt.forms.f1040.line16Tax).toBe(91_159);
    expect(fullZeroAmt.forms.form6251?.amtTaxLine11Dollars).toBe(0);
    expect(checkForm6251SaltDrivenAmtApplied(feieZeroAmt, r26)).toBeNull();
    expect(
      evaluateTier2SurtaxesAmtLint(feieZeroAmt, r26)
    ).toEqual(
      evaluateTier2SurtaxesAmtLint(feieZeroAmt, r26, {
        form8959: fullZeroAmt.forms.form8959,
        form8960: fullZeroAmt.forms.form8960,
        form6251: fullZeroAmt.forms.form6251,
        pass3: fullZeroAmt.forms.pass3,
        agiDollars: fullZeroAmt.forms.f1040.line11AdjustedGrossIncome,
        regularTaxLine16Dollars: fullZeroAmt.forms.f1040.line16Tax,
      })
    );
    expect(
      lintReturn(feieZeroAmt).findings.filter((f) => f.code === 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED')
    ).toEqual(
      lintReturn(feieZeroAmt, fullZeroAmt).findings.filter(
        (f) => f.code === 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED'
      )
    );

    // Repro 1B: Adding $20k PAB triggers exact $7,195 AMT (under AMT FEITW Part III stacking) vs $0 without SALT add-back (both standalone and computed)
    const feieWithPab = makeInput({
      ...feieZeroAmt,
      income: {
        ...feieZeroAmt.income,
        interest1099: [
          {
            payer_ref: payerRef('pab_1'),
            box1InterestIncomeCents: cents(0),
            box8TaxExemptInterestCents: cents(2_000_000),
            box9SpecifiedPrivateActivityBondInterestCents: cents(2_000_000),
          },
        ],
      },
    });
    const fullWithPab = calculateReturn(feieWithPab);
    expect(fullWithPab.forms.form6251?.usedForeignEarnedIncomeTaxWorksheet).toBe(true);
    expect(fullWithPab.forms.form6251?.amtTaxLine11Dollars).toBe(7_195);
    const standalonePabFinding = checkForm6251SaltDrivenAmtApplied(feieWithPab, r26);
    expect(standalonePabFinding?.code).toBe('INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED');
    expect(standalonePabFinding?.message).toContain(
      '$7,195 AMT on Line 11 vs. $0 without SALT add-back'
    );
    expect(evaluateTier2SurtaxesAmtLint(feieWithPab, r26)).toEqual(
      evaluateTier2SurtaxesAmtLint(feieWithPab, r26, {
        form8959: fullWithPab.forms.form8959,
        form8960: fullWithPab.forms.form8960,
        form6251: fullWithPab.forms.form6251,
        pass3: fullWithPab.forms.pass3,
        agiDollars: fullWithPab.forms.f1040.line11AdjustedGrossIncome,
        regularTaxLine16Dollars: fullWithPab.forms.f1040.line16Tax,
      })
    );
    expect(
      lintReturn(feieWithPab).findings.filter((f) => f.code === 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED')
    ).toEqual(
      lintReturn(feieWithPab, fullWithPab).findings.filter(
        (f) => f.code === 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED'
      )
    );
  });

  it('does not double-count Senior Deduction or double-subtract FTC in checkForm6251SaltDrivenAmtApplied counterfactuals (standalone, partial context, and full lintReturn)', () => {
    const r25 = getRuleset(2025);
    const r26 = getRuleset(2026);

    // 1. Senior (65_or_older) TY 2025 itemized return with SALT-driven AMT:
    // Single age 65+, $120k W-2 ($3,300 Senior Ded), $35k SALT + $10k mortgage, $100k PAB
    // With SALT: Line 1b = $75k, AMTI = $210k, exemp = $88.1k, Line 6 = $121.9k, TMT = $31,694; Reg TI = $71.7k -> Reg Tax = $10,694 -> AMT = $21,000
    // Without SALT: AMTI = $175k (NOT $178.3k!), Line 6 = $86.9k, TMT = $22,594 -> AMT = $11,900
    const seniorSaltInput = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(12_000_000),
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('pab_1'),
            box1InterestIncomeCents: cents(0),
            box8TaxExemptInterestCents: cents(10_000_000),
            box9SpecifiedPrivateActivityBondInterestCents: cents(10_000_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(3_500_000),
          mortgageInterestLine8aCents: cents(1_000_000),
        },
      },
    });
    const fullSenior = calculateReturn(seniorSaltInput);
    expect(fullSenior.forms.form6251?.seniorDeductionAddBackDollars).toBe(3_300);

    const seniorStandalone = checkForm6251SaltDrivenAmtApplied(seniorSaltInput, r25);
    // Partial context omitting agiDollars & regularTaxLine16Dollars exercises counterfactualAgiDollars reconstruction!
    const seniorPartialCtx = checkForm6251SaltDrivenAmtApplied(seniorSaltInput, r25, {
      form6251: fullSenior.forms.form6251,
      pass3: fullSenior.forms.pass3,
    });
    const seniorFullLint = lintReturn(seniorSaltInput, fullSenior).findings.find(
      (f) => f.code === 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED'
    );
    expect(seniorStandalone?.code).toBe('INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED');
    expect(seniorStandalone?.message).toContain(
      '$21,000 AMT on Line 11 vs. $11,900 without SALT add-back'
    );
    expect(seniorPartialCtx).toEqual(seniorStandalone);
    expect(seniorFullLint).toEqual(seniorStandalone);
    expect(lintReturn(seniorSaltInput).findings).toEqual(
      lintReturn(seniorSaltInput, fullSenior).findings
    );

    // 2. SALT-driven AMT + Form 1116 FTC (TY 2026 Single):
    // $200k W-2 + $360k LTCG + $20k foreign div ($4k foreign tax) + $50k SALT
    // Counterfactual MUST use true Line 16 (NEVER Line 10 = Line 16 - FTC) so FTC is never double-subtracted!
    const saltWithFtcInput = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(20_000_000),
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
        capitalAssets: {
          lots: [
            {
              lot_ref: lotRef('lot_1'),
              boxCategory: 'D',
              term: 'LONG_TERM',
              dateAcquired: '2020-01-15',
              dateSold: '2026-08-01',
              proceedsCents: cents(40_000_000),
              costBasisCents: cents(4_000_000),
            },
          ],
        },
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(5_000_000),
        },
      },
    });
    const fullSaltFtc = calculateReturn(saltWithFtcInput);
    expect(fullSaltFtc.forms.form1116?.schedule3Line1ForeignTaxCreditDollars).toBeGreaterThan(0);
    expect(fullSaltFtc.forms.form6251?.amtForeignTaxCreditLine8Dollars).toBeGreaterThan(0);
    expect(fullSaltFtc.forms.form6251?.amtTaxLine11Dollars).toBeGreaterThan(0);

    const ftcStandalone = checkForm6251SaltDrivenAmtApplied(saltWithFtcInput, r26);
    const ftcPartialCtx = checkForm6251SaltDrivenAmtApplied(saltWithFtcInput, r26, {
      form6251: fullSaltFtc.forms.form6251,
      pass3: fullSaltFtc.forms.pass3,
    });
    const ftcFullLint = lintReturn(saltWithFtcInput, fullSaltFtc).findings.find(
      (f) => f.code === 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED'
    );
    expect(ftcStandalone?.code).toBe('INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED');
    expect(ftcPartialCtx).toEqual(ftcStandalone);
    expect(ftcFullLint).toEqual(ftcStandalone);
    expect(lintReturn(saltWithFtcInput).findings).toEqual(
      lintReturn(saltWithFtcInput, fullSaltFtc).findings
    );
  });

  it('excludes Form 2555 housing exclusion from Form 8960 QSS $250k NIIT lint threshold under IRC § 1411(d)(1)', () => {
    const r25 = getRuleset(2025);
    // QSS TY 2025: $240k foreign wages + $15k div; $130k FEIE + $39,200 London housing exclusion -> AGI = $85,800
    // Old buggy MAGI (AGI + Line 45) = $255,000 > $250k; IRC § 1411(d)(1) MAGI (AGI + Line 42) = $215,800 <= $250k -> NO NIIT!
    const qssHousing = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'QSS', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(24_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_1'),
            box1aOrdinaryDividendsCents: cents(1_500_000),
          },
        ],
      },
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
          foreignEmployerWagesCents: cents(20_000_000),
          employerProvidedHousingCents: cents(4_000_000),
          claimsHousingExclusionOrDeductionInd: true,
          housingLocalityCd: 'GB_LONDON',
          qualifiedHousingExpensesCents: cents(6_000_000),
        },
      ],
    });
    const fullQssHousing = calculateReturn(qssHousing);
    expect(fullQssHousing.forms.form8960?.magiWithForm2555AddBackDollars).toBe(215_800);
    expect(fullQssHousing.forms.form8960?.netInvestmentIncomeTaxLine17Dollars).toBe(0);
    expect(checkForm8960Qss250kThresholdApplied(qssHousing, r25)).toBeNull();
    expect(
      checkForm8960Qss250kThresholdApplied(qssHousing, r25, {
        form8960: fullQssHousing.forms.form8960,
        form2555: fullQssHousing.forms.form2555,
      })
    ).toBeNull();
    expect(lintReturn(qssHousing).findings).toEqual(
      lintReturn(qssHousing, fullQssHousing).findings
    );

    // FIX-6: Legacy input.niit.form2555ExcludedForeignIncomeCents MUST NOT override authoritative structured input.form2555
    const qssHousingWithLegacyNiit = makeInput({
      ...qssHousing,
      niit: {
        form2555ExcludedForeignIncomeCents: cents(16_920_000),
      },
    });
    const fullQssLegacy = calculateReturn(qssHousingWithLegacyNiit);
    expect(fullQssLegacy.forms.form8960?.magiWithForm2555AddBackDollars).toBe(215_800);
    expect(fullQssLegacy.forms.form8960?.netInvestmentIncomeTaxLine17Dollars).toBe(0);
    expect(checkForm8960Qss250kThresholdApplied(qssHousingWithLegacyNiit, r25)).toBeNull();
    expect(
      checkForm8960Qss250kThresholdApplied(qssHousingWithLegacyNiit, r25, {
        form2555: fullQssLegacy.forms.form2555,
      })
    ).toBeNull();
    expect(lintReturn(qssHousingWithLegacyNiit).findings).toEqual(
      lintReturn(qssHousingWithLegacyNiit, fullQssLegacy).findings
    );

    // FIX-4: Form 2555 Line 50 self-employed housing deduction + SALT-driven AMT + Form 1116 lint parity
    const line50SaltFtc = makeInput({
      taxYear: 2025,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54', residesAbroadInd: true },
      selfEmployment: {
        exemptTotalizationInd: true,
        totalizationCountryCd: 'GB',
      },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_us'),
            employer_ref: employerRef('emp_us'),
            box1WagesCents: cents(10_000_000),
          },
        ],
        scheduleC: [
          {
            biz_ref: bizRef('biz_uk'),
            principalBusinessActivityCd: '541511',
            grossReceiptsCents: cents(20_000_000),
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_gb'),
            box1aOrdinaryDividendsCents: cents(2_000_000),
            box7ForeignTaxPaidCents: cents(500_000),
            foreignCountryCd: 'GB',
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(2_000_000),
          mortgageInterestLine8aCents: cents(3_000_000),
        },
      },
      amt: { otherAmtAdjustmentsCents: cents(12_000_000) },
      form2555: [
        {
          owner: 'TAXPAYER',
          employerTypeCd: 'SELF_EMPLOYED',
          taxHomeCountryCd: 'GB',
          taxHomeEstablishedDt: '2022-01-01',
          qualificationTest: 'BONA_FIDE_RESIDENCE',
          bonaFideResidenceStartDt: '2022-01-01',
          qualifyingDaysInTaxYear: 365,
          foreignSelfEmploymentIncomeCents: cents(20_000_000),
          claimsHousingExclusionOrDeductionInd: true,
          housingLocalityCd: 'GB_LONDON',
          qualifiedHousingExpensesCents: cents(5_080_000),
        },
      ],
    });
    const fullLine50Salt = calculateReturn(line50SaltFtc);
    expect(fullLine50Salt.forms.form6251?.amtTaxLine11Dollars).toBe(14_170);
    const standaloneLine50Finding = checkForm6251SaltDrivenAmtApplied(line50SaltFtc, r25);
    const partialLine50Finding = checkForm6251SaltDrivenAmtApplied(line50SaltFtc, r25, {
      form6251: fullLine50Salt.forms.form6251,
      pass3: fullLine50Salt.forms.pass3,
    });
    expect(standaloneLine50Finding?.code).toBe('INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED');
    expect(standaloneLine50Finding?.message).toContain('$14,170 AMT on Line 11');
    expect(partialLine50Finding).toEqual(standaloneLine50Finding);
    expect(evaluateTier2SurtaxesAmtLint(line50SaltFtc, r25)).toEqual(
      evaluateTier2SurtaxesAmtLint(line50SaltFtc, r25, {
        form8959: fullLine50Salt.forms.form8959,
        form8960: fullLine50Salt.forms.form8960,
        form6251: fullLine50Salt.forms.form6251,
        form1116: fullLine50Salt.forms.form1116,
        form2555: fullLine50Salt.forms.form2555,
        pass3: fullLine50Salt.forms.pass3,
        agiDollars: fullLine50Salt.forms.f1040.line11AdjustedGrossIncome,
        regularTaxLine16Dollars: fullLine50Salt.forms.f1040.line16Tax,
      })
    );
    expect(
      lintReturn(line50SaltFtc).findings.filter(
        (f) => f.code === 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED'
      )
    ).toEqual(
      lintReturn(line50SaltFtc, fullLine50Salt).findings.filter(
        (f) => f.code === 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED'
      )
    );
  });

  it('isolates Part V Senior Deduction in checkForm6251SaltDrivenAmtApplied when Schedule 1-A Parts II-IV are active', () => {
    const r26 = getRuleset(2026);
    const input = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(12_000_000),
            box12: [
              { code: 'TP', amountCents: cents(1_000_000) },
              { code: 'TT', amountCents: cents(500_000) },
            ],
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('pab_1'),
            box1InterestIncomeCents: cents(0),
            box8TaxExemptInterestCents: cents(10_000_000),
            box9SpecifiedPrivateActivityBondInterestCents: cents(10_000_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(3_500_000),
          mortgageInterestLine8aCents: cents(1_000_000),
        },
        schedule1A: {
          vehicleLoanInterest: [
            {
              vehicle_ref: vehicleRef('veh_1'),
              lender_ref: payerRef('lend_1'),
              box1InterestPaidCents: cents(400_000),
            },
          ],
        },
      },
    });
    const full = calculateReturn(input);
    // Only Part V ($3,300) is added back on Form 6251, NOT Parts II-IV ($10k + $5k + $0 phased)!
    expect(full.forms.form6251?.seniorDeductionAddBackDollars).toBe(
      full.forms.schedule1APartV?.allowableSeniorDeductionDollars
    );
    expect(full.forms.f1040.line13aSchedule1APartV).toBeGreaterThan(
      full.forms.schedule1APartV!.allowableSeniorDeductionDollars
    );

    const standalone = checkForm6251SaltDrivenAmtApplied(input, r26);
    const partial = checkForm6251SaltDrivenAmtApplied(input, r26, {
      form6251: full.forms.form6251,
      pass3: full.forms.pass3,
    });
    const withFull = lintReturn(input, full).findings.find(
      (f) => f.code === 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED'
    );
    expect(partial).toEqual(standalone);
    expect(withFull).toEqual(standalone);
    expect(lintReturn(input).findings).toEqual(lintReturn(input, full).findings);
  });

  it('passes only Part V Senior Deduction (not tips/overtime) to Form 1116 inside standalone AMT lint', () => {
    const r26 = getRuleset(2026);
    const input = makeInput({
      taxYear: 2026,
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(12_000_000),
            box12: [
              { code: 'TP', amountCents: cents(1_000_000) },
              { code: 'TT', amountCents: cents(500_000) },
            ],
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('div_gb'),
            box1aOrdinaryDividendsCents: cents(2_000_000),
            box7ForeignTaxPaidCents: cents(500_000),
            foreignCountryCd: 'GB',
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('pab_1'),
            box1InterestIncomeCents: cents(0),
            box8TaxExemptInterestCents: cents(10_000_000),
            box9SpecifiedPrivateActivityBondInterestCents: cents(10_000_000),
          },
        ],
      },
      deductions: {
        method: 'ITEMIZED',
        itemized: {
          stateAndLocalIncomeOrSalesTaxCents: cents(3_500_000),
          mortgageInterestLine8aCents: cents(1_000_000),
        },
        schedule1A: {
          vehicleLoanInterest: [
            {
              vehicle_ref: vehicleRef('veh_1'),
              lender_ref: payerRef('lend_1'),
              box1InterestPaidCents: cents(400_000),
            },
          ],
        },
      },
    });
    const full = calculateReturn(input);
    expect(full.forms.schedule1APartV?.allowableSeniorDeductionDollars).toBeLessThan(
      full.forms.f1040.line13aSchedule1ATotal ?? full.forms.f1040.line13aSchedule1APartV!
    );
    expect(full.forms.form1116?.isAttached).toBe(true);
    expect(full.forms.form6251?.amtTaxLine11Dollars).toBeGreaterThan(0);

    const standalone = checkForm6251SaltDrivenAmtApplied(input, r26);
    const withFull = lintReturn(input, full).findings.find(
      (f) => f.code === 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED'
    );
    expect(standalone).toEqual(withFull);
    expect(
      lintReturn(input).findings.filter(
        (f) => f.code === 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED'
      )
    ).toEqual(
      lintReturn(input, full).findings.filter(
        (f) => f.code === 'INFO_FORM_6251_SALT_DRIVEN_AMT_APPLIED'
      )
    );
  });
});
