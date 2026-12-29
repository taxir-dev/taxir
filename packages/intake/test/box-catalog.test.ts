import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildTaxIRInputJsonSchema,
  cents,
  employerRef,
  payerRef,
  resolveJsonPointer,
  TaxIRReturnInputSchema,
  w2Ref,
  type AuthorityManifest,
  type TaxYear,
} from '@taxir/core';
import {
  F1095_A_BOX_CATALOG,
  F1098_BOX_CATALOG,
  F1098_E_BOX_CATALOG,
  F1098_T_BOX_CATALOG,
  F1098_VLI_BOX_CATALOG,
  F1099_B_BOX_CATALOG,
  F1099_DIV_BOX_CATALOG,
  F1099_G_BOX_CATALOG,
  F1099_INT_BOX_CATALOG,
  F1099_R_BOX_CATALOG,
  F3921_BOX_CATALOG,
  F3922_BOX_CATALOG,
  SSA_1099_BOX_CATALOG,
  W2_G_BOX_CATALOG,
  getBoxByPointerPattern,
  getBoxCatalog,
  getBoxesForDocument,
  TIER0_BOX_CATALOG,
  TIER1_BOX_CATALOG,
  TIER4_BOX_CATALOG,
  W2_BOX_CATALOG,
} from '../src/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../..');

function loadManifest(year: TaxYear): AuthorityManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, `sources/${year}/manifest.json`), 'utf8')
  ) as AuthorityManifest;
}

function collectLeafPointersFromSchema(
  schemaNode: Record<string, unknown>,
  prefix: string,
  out: string[]
): void {
  if (schemaNode.type === 'object' && schemaNode.properties !== undefined) {
    const props = schemaNode.properties as Record<string, Record<string, unknown>>;
    for (const [key, child] of Object.entries(props)) {
      collectLeafPointersFromSchema(child, `${prefix}/${key}`, out);
    }
    return;
  }

  if (schemaNode.type === 'array' && schemaNode.items !== undefined) {
    const indexToken = prefix.includes('{i}') ? '{j}' : '{i}';
    collectLeafPointersFromSchema(
      schemaNode.items as Record<string, unknown>,
      `${prefix}/${indexToken}`,
      out
    );
    return;
  }

  out.push(prefix);
}

describe('Tier 0 authoritative box catalog', () => {
  it('maps 100% of W-2, 1099-INT, and 1099-DIV leaf fields in TaxIRReturnInputSchema', () => {
    const jsonSchema = buildTaxIRInputJsonSchema() as Record<string, unknown>;
    const rootProps = jsonSchema.properties as Record<string, Record<string, unknown>>;
    const incomeProps = rootProps.income!.properties as Record<string, Record<string, unknown>>;

    const expectedW2Pointers: string[] = [];
    collectLeafPointersFromSchema(incomeProps.w2!, '/income/w2', expectedW2Pointers);
    expect(W2_BOX_CATALOG.map((b) => b.pointerPattern).sort()).toEqual(expectedW2Pointers.sort());

    const expectedIntPointers: string[] = [];
    collectLeafPointersFromSchema(
      incomeProps.interest1099!,
      '/income/interest1099',
      expectedIntPointers
    );
    expect(F1099_INT_BOX_CATALOG.map((b) => b.pointerPattern).sort()).toEqual(
      expectedIntPointers.sort()
    );

    const expectedDivPointers: string[] = [];
    collectLeafPointersFromSchema(
      incomeProps.dividends1099!,
      '/income/dividends1099',
      expectedDivPointers
    );
    expect(F1099_DIV_BOX_CATALOG.map((b) => b.pointerPattern).sort()).toEqual(
      expectedDivPointers.sort()
    );

    const expectedEsppPointers: string[] = [];
    collectLeafPointersFromSchema(
      incomeProps.esppDispositions!,
      '/income/esppDispositions',
      expectedEsppPointers
    );
    expect(F3922_BOX_CATALOG.map((b) => b.pointerPattern).sort()).toEqual(
      expectedEsppPointers.sort()
    );

    expect(TIER0_BOX_CATALOG).toHaveLength(
      W2_BOX_CATALOG.length + F1099_INT_BOX_CATALOG.length + F1099_DIV_BOX_CATALOG.length
    );
  });

  it('resolves every catalog pointerPattern against a populated TaxIRReturnInput via resolveJsonPointer', () => {
    const sampleReturn = TaxIRReturnInputSchema.parse({
      header: {
        filingStatus: 'SINGLE',
        taxpayerAgeBand: '24_to_54',
      },
      income: {
        w2: [
          {
            w2_ref: w2Ref('w2_1'),
            employer_ref: employerRef('emp_1'),
            box1WagesCents: cents(95_000_00),
            box12: [{ code: 'D', amountCents: cents(5_000_00) }],
            box14: [{ code: 'SDI', amountCents: cents(200_00) }],
            stateTaxes: [{ stateCode: 'CA', stateWagesCents: cents(95_000_00) }],
          },
        ],
        interest1099: [
          {
            payer_ref: payerRef('bank_1'),
            box1InterestIncomeCents: cents(250_00),
            foreignCountryCd: 'CA',
          },
        ],
        dividends1099: [
          {
            payer_ref: payerRef('brok_1'),
            box1aOrdinaryDividendsCents: cents(1_200_00),
            foreignCountryCd: 'GB',
          },
        ],
      },
    });

    for (const entry of TIER0_BOX_CATALOG) {
      const concretePointer = entry.pointerPattern.replace('{i}', '0').replace('{j}', '0');
      const resolved = resolveJsonPointer(sampleReturn, concretePointer);
      expect(resolved.ok, `Expected ${concretePointer} to resolve`).toBe(true);
      if (resolved.ok) {
        expect(resolved.isLeaf).toBe(true);
      }
    }
  });

  it('encodes required guardrails on W-2 Box 12/14, 1099-INT Box 4/6/9, and 1099-DIV Box 1b/4/5/7', () => {
    const box12Code = getBoxByPointerPattern('/income/w2/{i}/box12/{j}/code');
    expect(box12Code?.targetForms).toContain('SCH_1A');
    expect(box12Code?.guardrails.some((g) => g.lintCode === 'ERR_OBBBA_SCH1A_UNSUPPORTED')).toBe(false);
    expect(box12Code?.guardrails.some((g) => g.lintCode === 'ERR_HSA_BOX12W_DOUBLE_COUNT' && g.triggerCodes?.includes('W'))).toBe(true);

    const box14Code = getBoxByPointerPattern('/income/w2/{i}/box14/{j}/code');
    expect(box14Code?.targetForms).toContain('SCH_1A');
    expect(box14Code?.guardrails.some((g) => g.lintCode === 'ERR_OBBBA_SCH1A_UNSUPPORTED')).toBe(false);

    const intBox6 = getBoxByPointerPattern('/income/interest1099/{i}/box6ForeignTaxPaidCents');
    expect(intBox6?.guardrails.some((g) => g.lintCode === 'INFO_FORM_1116_SEC904J_DIRECT_BYPASS')).toBe(true);

    const divBox7 = getBoxByPointerPattern('/income/dividends1099/{i}/box7ForeignTaxPaidCents');
    expect(divBox7?.guardrails.some((g) => g.lintCode === 'INFO_FORM_1116_SEC904J_DIRECT_BYPASS')).toBe(true);

    const divBox1b = getBoxByPointerPattern('/income/dividends1099/{i}/box1bQualifiedDividendsCents');
    expect(divBox1b?.guardrails.some((g) => g.lintCode === 'ERR_DIV_QUALIFIED_EXCEEDS_ORDINARY')).toBe(true);

    const intBox4 = getBoxByPointerPattern('/income/interest1099/{i}/box4FedTaxWithheldCents');
    expect(intBox4?.guardrails.some((g) => g.lintCode === 'WARN_1099_WITHHOLDING_PAYER_HYDRATION_REQUIRED')).toBe(true);
  });

  it('filters by document type and validates AuthorityRefs against sources/<year>/manifest.json', () => {
    expect(getBoxesForDocument('W2')).toHaveLength(W2_BOX_CATALOG.length);
    expect(getBoxesForDocument('1099_INT')).toHaveLength(F1099_INT_BOX_CATALOG.length);
    expect(getBoxesForDocument('1099_DIV')).toHaveLength(F1099_DIV_BOX_CATALOG.length);
    expect(getBoxesForDocument('1099_R')).toHaveLength(F1099_R_BOX_CATALOG.length);
    expect(getBoxesForDocument('1099_B')).toHaveLength(F1099_B_BOX_CATALOG.length);
    expect(getBoxesForDocument('FORM_3921')).toHaveLength(F3921_BOX_CATALOG.length);
    expect(getBoxesForDocument('FORM_3922')).toHaveLength(F3922_BOX_CATALOG.length);
    expect(getBoxesForDocument('SCHEDULE_K1').length).toBeGreaterThanOrEqual(20);
    expect(getBoxesForDocument('1098_VLI')).toHaveLength(F1098_VLI_BOX_CATALOG.length);
    expect(getBoxesForDocument('1099_G')).toHaveLength(F1099_G_BOX_CATALOG.length);
    expect(getBoxesForDocument('W2_G')).toHaveLength(W2_G_BOX_CATALOG.length);
    expect(getBoxesForDocument('1098_E')).toHaveLength(F1098_E_BOX_CATALOG.length);
    expect(getBoxesForDocument('1098_T')).toHaveLength(F1098_T_BOX_CATALOG.length);
    expect(getBoxesForDocument('1095_A')).toHaveLength(F1095_A_BOX_CATALOG.length);
    expect(TIER1_BOX_CATALOG).toHaveLength(
      F1099_R_BOX_CATALOG.length +
        F1098_BOX_CATALOG.length +
        F1099_B_BOX_CATALOG.length +
        F3921_BOX_CATALOG.length +
        F3922_BOX_CATALOG.length
    );
    expect(TIER4_BOX_CATALOG).toHaveLength(
      SSA_1099_BOX_CATALOG.length +
        F1098_VLI_BOX_CATALOG.length +
        F1099_G_BOX_CATALOG.length +
        W2_G_BOX_CATALOG.length +
        F1098_E_BOX_CATALOG.length +
        F1098_T_BOX_CATALOG.length +
        F1095_A_BOX_CATALOG.length
    );

    for (const year of [2025, 2026] as const) {
      const manifest = loadManifest(year);
      const catalog = getBoxCatalog(year);
      const ids = new Set<string>();
      for (const entry of catalog) {
        expect(ids.has(entry.id)).toBe(false);
        ids.add(entry.id);
        expect(entry.authorityRef.effectiveTaxYear).toBe(year);
        expect(manifest.sources[entry.authorityRef.sourceId]).toBeDefined();
      }
    }
  });

  it('maps 100% of SSA-1099 / RRB-1099 leaf fields and resolves pointers via resolveJsonPointer', () => {
    const jsonSchema = buildTaxIRInputJsonSchema() as Record<string, unknown>;
    const rootProps = jsonSchema.properties as Record<string, Record<string, unknown>>;
    const incomeProps = rootProps.income!.properties as Record<string, Record<string, unknown>>;

    const expectedSsaPointers: string[] = [];
    collectLeafPointersFromSchema(incomeProps.ssa1099!, '/income/ssa1099', expectedSsaPointers);
    expect(SSA_1099_BOX_CATALOG.map((b) => b.pointerPattern).sort()).toEqual(
      expectedSsaPointers.sort()
    );
    expect(getBoxesForDocument('SSA_1099')).toHaveLength(SSA_1099_BOX_CATALOG.length);

    const sampleReturn = TaxIRReturnInputSchema.parse({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '65_or_older' },
      income: {
        ssa1099: [
          {
            ssa1099_ref: 'ssa_1',
            box5NetBenefitsCents: cents(2_000_000),
            box6FedTaxWithheldCents: cents(200_000),
          },
        ],
      },
    });
    for (const entry of SSA_1099_BOX_CATALOG) {
      const concrete = entry.pointerPattern.replace('{i}', '0');
      const resolved = resolveJsonPointer(sampleReturn, concrete);
      expect(resolved.ok, `Expected ${concrete} to resolve`).toBe(true);
      if (resolved.ok) {
        expect(resolved.isLeaf).toBe(true);
      }
    }
  });

  it('maps 100% of Form 1098-VLI leaf fields, resolves pointers, and carries disqualification guardrails', () => {
    const jsonSchema = buildTaxIRInputJsonSchema() as Record<string, unknown>;
    const rootProps = jsonSchema.properties as Record<string, Record<string, unknown>>;
    const dedProps = rootProps.deductions!.properties as Record<string, Record<string, unknown>>;
    const sch1AProps = dedProps.schedule1A!.properties as Record<string, Record<string, unknown>>;

    const expectedVliPointers: string[] = [];
    collectLeafPointersFromSchema(
      sch1AProps.vehicleLoanInterest!,
      '/deductions/schedule1A/vehicleLoanInterest',
      expectedVliPointers
    );
    expect(expectedVliPointers).toHaveLength(8);
    expect(F1098_VLI_BOX_CATALOG.map((b) => b.pointerPattern).sort()).toEqual(
      expectedVliPointers.sort()
    );

    const sampleReturn = TaxIRReturnInputSchema.parse({
      header: { filingStatus: 'SINGLE', taxpayerAgeBand: '24_to_54' },
      deductions: {
        schedule1A: {
          vehicleLoanInterest: [
            {
              vehicle_ref: 'veh_1',
              lender_ref: 'lender_1',
              box1InterestPaidCents: cents(350_000),
            },
          ],
        },
      },
    });
    for (const entry of F1098_VLI_BOX_CATALOG) {
      const concrete = entry.pointerPattern.replace('{i}', '0');
      const resolved = resolveJsonPointer(sampleReturn, concrete);
      expect(resolved.ok, `Expected ${concrete} to resolve`).toBe(true);
      if (resolved.ok) {
        expect(resolved.isLeaf).toBe(true);
      }
    }

    for (const pointer of [
      '/deductions/schedule1A/vehicleLoanInterest/{i}/originalUseStartsWithTaxpayerInd',
      '/deductions/schedule1A/vehicleLoanInterest/{i}/finalAssemblyInUsInd',
      '/deductions/schedule1A/vehicleLoanInterest/{i}/loanOriginatedAfter2024Ind',
    ]) {
      const entry = getBoxByPointerPattern(pointer);
      expect(
        entry?.guardrails.some((g) => g.lintCode === 'WARN_SCH1A_VEHICLE_LOAN_DISQUALIFIED')
      ).toBe(true);
    }
  });
});
