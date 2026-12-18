import { describe, expect, it } from 'vitest';
import {
  TaxIRReturnInputSchema,
  bizRef,
  cents,
  employerRef,
  getRuleset,
  lotRef,
  payerRef,
  w2Ref,
  type TaxIRReturnInput,
  type TaxIRReturnInputRaw,
} from '@taxir/core';
import { computeForm6251Tier2 } from '../../calc/src/forms/f6251.js';
import { computeForm8959Tier2 } from '../../calc/src/forms/f8959.js';
import { computeForm8960Tier2 } from '../../calc/src/forms/f8960.js';
import { computeTier2BaselineIncomeSnapshot } from '../../calc/src/forms/f8960.js';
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
});
