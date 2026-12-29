import { z } from 'zod';
import { findForbiddenIdentityKeys } from '../boundary/index.js';
import { SCHEMA_VERSION, TAX_YEAR } from '../types/index.js';
import { SchemaVersionSchema, TaxYearSchema } from './primitives.js';
import { ProvenanceMapSchema, validateProvenanceAgainstPayload } from './provenance.js';
import {
  AdjustmentsSliceSchema,
  CapitalAssetsSliceSchema,
  CreditsSliceSchema,
  DeductionsSchema,
  DependentSchema,
  Dividends1099Schema,
  EsppDispositionSchema,
  ExcessBusinessLoss461OptionsSchema,
  Form1099GSchema,
  Form1116SliceSchema,
  Form2555FilingSchema,
  Form4547TrumpAccountElectionSchema,
  Form4562DepreciationSchema,
  Form4797SliceSchema,
  Form4868ExtensionSchema,
  Form4952InvestmentInterestSchema,
  Form5329AdditionalTaxesSchema,
  Form6251CoreAmtOptionsSchema,
  Form8283NoncashGiftSchema,
  Form8606FilingSchema,
  Form8801PriorYearAmtSchema,
  Form8829HomeOfficeSchema,
  Form8938SliceSchema,
  Form8960OptionsSchema,
  GamblingW2GSchema,
  HeaderSchema,
  Interest1099Schema,
  IsoExercise3921Schema,
  OtherIncomeSliceSchema,
  PassiveActivityOptionsSchema,
  PaymentsSchema,
  QbiAggregationGroupSchema,
  Retirement1099RSchema,
  ScheduleBPartIIISchema,
  ScheduleCSchema,
  ScheduleERentalPropertySchema,
  ScheduleK1Schema,
  ScheduleSEOptionsSchema,
  ScopeTriggersSchema,
  Ssa1099Schema,
  W2Schema,
} from './slices/index.js';

function enforceUniqueRefs<K extends string>(
  items: ReadonlyArray<Record<K, string>>,
  refKey: K,
  basePath: readonly PropertyKey[],
  ctx: z.RefinementCtx
): void {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    const val = item[refKey];
    if (seen.has(val)) {
      ctx.addIssue({
        code: 'custom',
        path: [...basePath, index, refKey],
        message: `Duplicate ${refKey} "${val}"`,
      });
    } else {
      seen.add(val);
    }
  });
}

/** Strict Tier 0 + Tier 1 income container. */
export const TaxIRIncomeSchema = z
  .object({
    w2: z.array(W2Schema).default([]),
    interest1099: z.array(Interest1099Schema).default([]),
    dividends1099: z.array(Dividends1099Schema).default([]),
    retirement1099R: z.array(Retirement1099RSchema).default([]),
    ssa1099: z.array(Ssa1099Schema).default([]),
    form1099G: z.array(Form1099GSchema).default([]),
    gamblingW2G: z.array(GamblingW2GSchema).default([]),
    otherIncome: OtherIncomeSliceSchema.optional(),
    scheduleC: z.array(ScheduleCSchema).default([]),
    scheduleERentals: z.array(ScheduleERentalPropertySchema).default([]),
    scheduleK1: z.array(ScheduleK1Schema).default([]),
    capitalAssets: CapitalAssetsSliceSchema.optional(),
    esppDispositions: z.array(EsppDispositionSchema).default([]),
    isoExercises: z.array(IsoExercise3921Schema).default([]),
  })
  .strict();

export type TaxIRIncome = z.infer<typeof TaxIRIncomeSchema>;

/**
 * Canonical zero-PII `TaxIRReturnInput` Zod v4 schema (Tier 0 + Tier 1).
 * Enforces `.strict()`, unique `*_ref` identifiers, sidecar RFC 6901 `provenance`
 * leaf validation, and recursive zero-identity key rejection.
 */
export const TaxIRReturnInputSchema = z
  .object({
    schemaVersion: SchemaVersionSchema.default(SCHEMA_VERSION),
    taxYear: TaxYearSchema.default(TAX_YEAR),
    header: HeaderSchema,
    dependents: z.array(DependentSchema).default([]),
    income: TaxIRIncomeSchema.default({
      w2: [],
      interest1099: [],
      dividends1099: [],
      retirement1099R: [],
      ssa1099: [],
      form1099G: [],
      gamblingW2G: [],
      scheduleC: [],
      scheduleERentals: [],
      scheduleK1: [],
      esppDispositions: [],
      isoExercises: [],
    }),
    selfEmployment: ScheduleSEOptionsSchema.optional(),
    passiveActivity: PassiveActivityOptionsSchema.optional(),
    adjustments: AdjustmentsSliceSchema.optional(),
    deductions: DeductionsSchema.default({
      method: 'STANDARD',
      nonItemizerCashCharitableContributionsCents: 0 as never,
      qualifyingPublicCharityCashOnlyAttested: false,
    }),
    credits: CreditsSliceSchema.optional(),
    payments: PaymentsSchema.default({
      estimatedTaxPaymentsCents: 0 as never,
      appliedPriorYearOverpaymentCents: 0 as never,
      extensionPaymentCents: 0 as never,
      otherFederalWithholdingCents: 0 as never,
    }),
    amt: Form6251CoreAmtOptionsSchema.optional(),
    niit: Form8960OptionsSchema.optional(),
    extension4868: Form4868ExtensionSchema.optional(),
    form2555: z.array(Form2555FilingSchema).max(2).optional(),
    form1116: Form1116SliceSchema.optional(),
    form8938: Form8938SliceSchema.optional(),
    form8606: z.array(Form8606FilingSchema).max(2).optional(),
    form5329: Form5329AdditionalTaxesSchema.optional(),
    depreciation4562: Form4562DepreciationSchema.optional(),
    homeOffice8829: z.array(Form8829HomeOfficeSchema).optional(),
    businessPropertySales4797: Form4797SliceSchema.optional(),
    qbiAggregations: z.array(QbiAggregationGroupSchema).optional(),
    excessBusinessLoss461: ExcessBusinessLoss461OptionsSchema.optional(),
    form8801: Form8801PriorYearAmtSchema.optional(),
    investmentInterest4952: Form4952InvestmentInterestSchema.optional(),
    noncashCharity8283: z.array(Form8283NoncashGiftSchema).optional(),
    trumpAccounts4547: z.array(Form4547TrumpAccountElectionSchema).optional(),
    scheduleB: ScheduleBPartIIISchema.optional(),
    scopeTriggers: ScopeTriggersSchema.optional(),
    provenance: ProvenanceMapSchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    enforceUniqueRefs(data.dependents, 'dep_ref', ['dependents'], ctx);
    enforceUniqueRefs(data.income.w2, 'w2_ref', ['income', 'w2'], ctx);
    enforceUniqueRefs(data.income.retirement1099R, 'f1099r_ref', ['income', 'retirement1099R'], ctx);
    enforceUniqueRefs(data.income.ssa1099, 'ssa1099_ref', ['income', 'ssa1099'], ctx);
    if (data.header.filingStatus !== 'MFJ') {
      data.income.ssa1099.forEach((entry, index) => {
        if (entry.owner === 'SPOUSE') {
          ctx.addIssue({
            code: 'custom',
            path: ['income', 'ssa1099', index, 'owner'],
            message: 'SPOUSE SSA-1099 / RRB-1099 slip is only allowed when filingStatus is MFJ',
          });
        }
      });
    }
    enforceUniqueRefs(data.income.scheduleC, 'biz_ref', ['income', 'scheduleC'], ctx);
    enforceUniqueRefs(
      data.income.scheduleERentals,
      'rental_ref',
      ['income', 'scheduleERentals'],
      ctx
    );
    if (data.income.capitalAssets !== undefined) {
      enforceUniqueRefs(
        data.income.capitalAssets.lots,
        'lot_ref',
        ['income', 'capitalAssets', 'lots'],
        ctx
      );
    }
    enforceUniqueRefs(
      data.income.esppDispositions,
      'espp_ref',
      ['income', 'esppDispositions'],
      ctx
    );
    if (data.income.capitalAssets !== undefined && data.income.esppDispositions.length > 0) {
      const lotRefs = new Set<string>(data.income.capitalAssets.lots.map((lot) => lot.lot_ref));
      data.income.esppDispositions.forEach((espp, index) => {
        if (lotRefs.has(espp.espp_ref)) {
          ctx.addIssue({
            code: 'custom',
            path: ['income', 'esppDispositions', index, 'espp_ref'],
            message: `espp_ref "${espp.espp_ref}" collides with existing capitalAssets lot_ref`,
          });
        }
      });
    }

    if (data.form2555 !== undefined) {
      enforceUniqueRefs(data.form2555, 'owner', ['form2555'], ctx);
      if (data.header.filingStatus !== 'MFJ') {
        data.form2555.forEach((entry, index) => {
          if (entry.owner === 'SPOUSE') {
            ctx.addIssue({
              code: 'custom',
              path: ['form2555', index, 'owner'],
              message: 'SPOUSE Form 2555 filing is only allowed when filingStatus is MFJ',
            });
          }
        });
      }
    }

    if (data.form1116 !== undefined) {
      enforceUniqueRefs(data.form1116.baskets, 'incomeCategoryCd', ['form1116', 'baskets'], ctx);
    }

    if (data.form8938 !== undefined) {
      enforceUniqueRefs(data.form8938.assets, 'asset_ref', ['form8938', 'assets'], ctx);
    }

    if (data.form8606 !== undefined) {
      enforceUniqueRefs(data.form8606, 'owner', ['form8606'], ctx);
      if (data.header.filingStatus !== 'MFJ') {
        data.form8606.forEach((entry, index) => {
          if (entry.owner === 'SPOUSE') {
            ctx.addIssue({
              code: 'custom',
              path: ['form8606', index, 'owner'],
              message: 'SPOUSE Form 8606 filing is only allowed when filingStatus is MFJ',
            });
          }
        });
      }
    }

    if (data.deductions.schedule1A !== undefined) {
      const sch1A = data.deductions.schedule1A;
      enforceUniqueRefs(
        sch1A.vehicleLoanInterest,
        'vehicle_ref',
        ['deductions', 'schedule1A', 'vehicleLoanInterest'],
        ctx
      );
      if (sch1A.tips !== undefined) {
        enforceUniqueRefs(
          sch1A.tips.businessTips,
          'biz_ref',
          ['deductions', 'schedule1A', 'tips', 'businessTips'],
          ctx
        );
        const scheduleCBizRefs = new Set<string>(data.income.scheduleC.map((b) => b.biz_ref));
        sch1A.tips.businessTips.forEach((entry, index) => {
          if (!scheduleCBizRefs.has(entry.biz_ref)) {
            ctx.addIssue({
              code: 'custom',
              path: ['deductions', 'schedule1A', 'tips', 'businessTips', index, 'biz_ref'],
              message: `Schedule 1-A businessTips biz_ref "${entry.biz_ref}" must reference an existing income.scheduleC business`,
            });
          }
        });
      }
      if (data.header.filingStatus !== 'MFJ') {
        sch1A.overtime?.nonEmployeeOvertime.forEach((entry, index) => {
          if (entry.owner === 'SPOUSE') {
            ctx.addIssue({
              code: 'custom',
              path: ['deductions', 'schedule1A', 'overtime', 'nonEmployeeOvertime', index, 'owner'],
              message: 'SPOUSE Schedule 1-A non-employee overtime entry is only allowed when filingStatus is MFJ',
            });
          }
        });
        sch1A.vehicleLoanInterest.forEach((entry, index) => {
          if (entry.owner === 'SPOUSE') {
            ctx.addIssue({
              code: 'custom',
              path: ['deductions', 'schedule1A', 'vehicleLoanInterest', index, 'owner'],
              message: 'SPOUSE Form 1098-VLI vehicle loan interest entry is only allowed when filingStatus is MFJ',
            });
          }
        });
      }
    }

    enforceUniqueRefs(data.income.form1099G, 'f1099g_ref', ['income', 'form1099G'], ctx);
    enforceUniqueRefs(data.income.gamblingW2G, 'w2g_ref', ['income', 'gamblingW2G'], ctx);
    if (data.adjustments !== undefined) {
      enforceUniqueRefs(
        data.adjustments.studentLoanInterest1098E,
        'f1098e_ref',
        ['adjustments', 'studentLoanInterest1098E'],
        ctx
      );
      enforceUniqueRefs(
        data.adjustments.traditionalIra,
        'owner',
        ['adjustments', 'traditionalIra'],
        ctx
      );
    }
    if (data.header.filingStatus !== 'MFJ') {
      data.income.form1099G.forEach((entry, index) => {
        if (entry.owner === 'SPOUSE') {
          ctx.addIssue({
            code: 'custom',
            path: ['income', 'form1099G', index, 'owner'],
            message: 'SPOUSE Form 1099-G entry is only allowed when filingStatus is MFJ',
          });
        }
      });
      data.income.gamblingW2G.forEach((entry, index) => {
        if (entry.owner === 'SPOUSE') {
          ctx.addIssue({
            code: 'custom',
            path: ['income', 'gamblingW2G', index, 'owner'],
            message: 'SPOUSE Form W-2G entry is only allowed when filingStatus is MFJ',
          });
        }
      });
      data.adjustments?.traditionalIra.forEach((entry, index) => {
        if (entry.owner === 'SPOUSE') {
          ctx.addIssue({
            code: 'custom',
            path: ['adjustments', 'traditionalIra', index, 'owner'],
            message: 'SPOUSE Traditional IRA entry is only allowed when filingStatus is MFJ',
          });
        }
      });
    }

    // Wave 4: Forms 2441, 8863/1098-T, 8962/1095-A, and 5329 integrity checks
    const dependentRefs = new Set<string>(data.dependents.map((d) => d.dep_ref));
    if (data.credits?.childCare2441 !== undefined) {
      enforceUniqueRefs(
        data.credits.childCare2441.providers,
        'care_provider_ref',
        ['credits', 'childCare2441', 'providers'],
        ctx
      );
      data.credits.childCare2441.qualifyingPersons.forEach((person, index) => {
        if (person.dep_ref !== undefined && !dependentRefs.has(person.dep_ref)) {
          ctx.addIssue({
            code: 'custom',
            path: ['credits', 'childCare2441', 'qualifyingPersons', index, 'dep_ref'],
            message: `Form 2441 qualifying person dep_ref "${person.dep_ref}" must reference an existing dependent`,
          });
        }
      });
    }

    if (data.credits?.education8863 !== undefined) {
      const ed = data.credits.education8863;
      enforceUniqueRefs(ed.form1098T, 'f1098t_ref', ['credits', 'education8863', 'form1098T'], ctx);
      const form1098TRefs = new Set<string>(ed.form1098T.map((s) => s.f1098t_ref));
      ed.form1098T.forEach((slip, index) => {
        if (slip.studentRole === 'DEPENDENT') {
          if (slip.dep_ref === undefined) {
            ctx.addIssue({
              code: 'custom',
              path: ['credits', 'education8863', 'form1098T', index, 'dep_ref'],
              message: 'Form 1098-T with studentRole DEPENDENT requires dep_ref',
            });
          } else if (!dependentRefs.has(slip.dep_ref)) {
            ctx.addIssue({
              code: 'custom',
              path: ['credits', 'education8863', 'form1098T', index, 'dep_ref'],
              message: `Form 1098-T dep_ref "${slip.dep_ref}" must reference an existing dependent`,
            });
          }
        }
        if (slip.studentRole === 'SPOUSE' && data.header.filingStatus !== 'MFJ') {
          ctx.addIssue({
            code: 'custom',
            path: ['credits', 'education8863', 'form1098T', index, 'studentRole'],
            message: 'SPOUSE Form 1098-T entry is only allowed when filingStatus is MFJ',
          });
        }
      });
      ed.students.forEach((student, index) => {
        if (student.studentRole === 'DEPENDENT') {
          if (student.dep_ref === undefined) {
            ctx.addIssue({
              code: 'custom',
              path: ['credits', 'education8863', 'students', index, 'dep_ref'],
              message: 'Form 8863 student with studentRole DEPENDENT requires dep_ref',
            });
          } else if (!dependentRefs.has(student.dep_ref)) {
            ctx.addIssue({
              code: 'custom',
              path: ['credits', 'education8863', 'students', index, 'dep_ref'],
              message: `Form 8863 student dep_ref "${student.dep_ref}" must reference an existing dependent`,
            });
          }
        }
        if (student.studentRole === 'SPOUSE' && data.header.filingStatus !== 'MFJ') {
          ctx.addIssue({
            code: 'custom',
            path: ['credits', 'education8863', 'students', index, 'studentRole'],
            message: 'SPOUSE Form 8863 student entry is only allowed when filingStatus is MFJ',
          });
        }
        if (student.f1098t_ref !== undefined && !form1098TRefs.has(student.f1098t_ref)) {
          ctx.addIssue({
            code: 'custom',
            path: ['credits', 'education8863', 'students', index, 'f1098t_ref'],
            message: `Form 8863 student f1098t_ref "${student.f1098t_ref}" must reference an existing Form 1098-T`,
          });
        }
      });
    }

    if (data.credits?.aca8962 !== undefined) {
      enforceUniqueRefs(
        data.credits.aca8962.form1095A,
        'f1095a_ref',
        ['credits', 'aca8962', 'form1095A'],
        ctx
      );
      data.credits.aca8962.form1095A.forEach((slip, slipIdx) => {
        const seenMonths = new Set<number>();
        slip.monthlyRows.forEach((row, rowIdx) => {
          if (seenMonths.has(row.month)) {
            ctx.addIssue({
              code: 'custom',
              path: ['credits', 'aca8962', 'form1095A', slipIdx, 'monthlyRows', rowIdx, 'month'],
              message: `Duplicate Form 1095-A month ${row.month}`,
            });
          } else {
            seenMonths.add(row.month);
          }
        });
      });
    }

    if (data.form5329 !== undefined && data.header.filingStatus !== 'MFJ') {
      data.form5329.partIEarlyDistributions.forEach((item, index) => {
        if (item.owner === 'SPOUSE') {
          ctx.addIssue({
            code: 'custom',
            path: ['form5329', 'partIEarlyDistributions', index, 'owner'],
            message: 'SPOUSE Form 5329 Part I entry is only allowed when filingStatus is MFJ',
          });
        }
      });
    }

    if (data.depreciation4562 !== undefined) {
      enforceUniqueRefs(
        data.depreciation4562.assets,
        'dep_asset_ref',
        ['depreciation4562', 'assets'],
        ctx
      );
    }

    if (data.homeOffice8829 !== undefined) {
      enforceUniqueRefs(data.homeOffice8829, 'home_office_ref', ['homeOffice8829'], ctx);
      enforceUniqueRefs(data.homeOffice8829, 'biz_ref', ['homeOffice8829'], ctx);
    }

    if (data.businessPropertySales4797 !== undefined) {
      enforceUniqueRefs(
        data.businessPropertySales4797.dispositions,
        'prop_disp_ref',
        ['businessPropertySales4797', 'dispositions'],
        ctx
      );
    }

    enforceUniqueRefs(data.income.scheduleK1, 'k1_ref', ['income', 'scheduleK1'], ctx);
    if (data.header.filingStatus !== 'MFJ') {
      data.income.scheduleK1.forEach((entry, index) => {
        if (entry.owner === 'SPOUSE') {
          ctx.addIssue({
            code: 'custom',
            path: ['income', 'scheduleK1', index, 'owner'],
            message: 'SPOUSE Schedule K-1 entry is only allowed when filingStatus is MFJ',
          });
        }
      });
    }

    if (data.qbiAggregations !== undefined) {
      enforceUniqueRefs(data.qbiAggregations, 'qbi_agg_ref', ['qbiAggregations'], ctx);
      const validBizRefs = new Set<string>(data.income.scheduleC.map((b) => b.biz_ref));
      const validK1Refs = new Set<string>(data.income.scheduleK1.map((k) => k.k1_ref));
      const seenBizInAgg = new Set<string>();
      const seenK1InAgg = new Set<string>();

      data.qbiAggregations.forEach((group, groupIdx) => {
        group.bizRefs.forEach((ref, refIdx) => {
          if (!validBizRefs.has(ref)) {
            ctx.addIssue({
              code: 'custom',
              path: ['qbiAggregations', groupIdx, 'bizRefs', refIdx],
              message: `QBI aggregation group "${group.qbi_agg_ref}" references unknown Schedule C biz_ref "${ref}"`,
            });
          } else if (seenBizInAgg.has(ref)) {
            ctx.addIssue({
              code: 'custom',
              path: ['qbiAggregations', groupIdx, 'bizRefs', refIdx],
              message: `Schedule C biz_ref "${ref}" cannot belong to more than one QBI aggregation group`,
            });
          } else {
            seenBizInAgg.add(ref);
          }
        });
        group.k1Refs.forEach((ref, refIdx) => {
          if (!validK1Refs.has(ref)) {
            ctx.addIssue({
              code: 'custom',
              path: ['qbiAggregations', groupIdx, 'k1Refs', refIdx],
              message: `QBI aggregation group "${group.qbi_agg_ref}" references unknown Schedule K-1 k1_ref "${ref}"`,
            });
          } else if (seenK1InAgg.has(ref)) {
            ctx.addIssue({
              code: 'custom',
              path: ['qbiAggregations', groupIdx, 'k1Refs', refIdx],
              message: `Schedule K-1 k1_ref "${ref}" cannot belong to more than one QBI aggregation group`,
            });
          } else {
            seenK1InAgg.add(ref);
          }
        });
      });
    }

    enforceUniqueRefs(data.income.isoExercises, 'iso_ref', ['income', 'isoExercises'], ctx);
    {
      const existingLotOrEsppRefs = new Set<string>([
        ...(data.income.capitalAssets?.lots.map((lot) => lot.lot_ref) ?? []),
        ...data.income.esppDispositions.map((espp) => espp.espp_ref),
      ]);
      data.income.isoExercises.forEach((iso, index) => {
        if (existingLotOrEsppRefs.has(iso.iso_ref)) {
          ctx.addIssue({
            code: 'custom',
            path: ['income', 'isoExercises', index, 'iso_ref'],
            message: `iso_ref "${iso.iso_ref}" collides with existing lot_ref or espp_ref`,
          });
        }
        if (data.header.filingStatus !== 'MFJ' && iso.owner === 'SPOUSE') {
          ctx.addIssue({
            code: 'custom',
            path: ['income', 'isoExercises', index, 'owner'],
            message: 'SPOUSE Form 3921 ISO entry is only allowed when filingStatus is MFJ',
          });
        }
        if (iso.isDisposedInTaxYearInd) {
          if (iso.dateSold === undefined) {
            ctx.addIssue({
              code: 'custom',
              path: ['income', 'isoExercises', index, 'dateSold'],
              message: `Form 3921 ISO "${iso.iso_ref}" requires dateSold when isDisposedInTaxYearInd is true`,
            });
          }
          if (iso.proceedsCents === undefined) {
            ctx.addIssue({
              code: 'custom',
              path: ['income', 'isoExercises', index, 'proceedsCents'],
              message: `Form 3921 ISO "${iso.iso_ref}" requires proceedsCents when isDisposedInTaxYearInd is true`,
            });
          }
        }
      });
    }

    if (data.noncashCharity8283 !== undefined) {
      enforceUniqueRefs(data.noncashCharity8283, 'gift_8283_ref', ['noncashCharity8283'], ctx);
    }

    if (data.trumpAccounts4547 !== undefined) {
      enforceUniqueRefs(data.trumpAccounts4547, 'trump_account_ref', ['trumpAccounts4547'], ctx);
      const validDepRefs = new Set<string>(data.dependents.map((d) => d.dep_ref));
      data.trumpAccounts4547.forEach((acct, index) => {
        if (data.header.filingStatus !== 'MFJ' && acct.owner === 'SPOUSE') {
          ctx.addIssue({
            code: 'custom',
            path: ['trumpAccounts4547', index, 'owner'],
            message: 'SPOUSE Form 4547 Trump Account entry is only allowed when filingStatus is MFJ',
          });
        }
        if (acct.dep_ref !== undefined && !validDepRefs.has(acct.dep_ref)) {
          ctx.addIssue({
            code: 'custom',
            path: ['trumpAccounts4547', index, 'dep_ref'],
            message: `Form 4547 Trump Account "${acct.trump_account_ref}" references unknown dep_ref "${acct.dep_ref}"`,
          });
        }
      });
    }

    if (data.provenance !== undefined) {
      validateProvenanceAgainstPayload(data, data.provenance, ctx, ['provenance']);
    }

    const identityViolations = findForbiddenIdentityKeys(data);
    for (const violation of identityViolations) {
      ctx.addIssue({
        code: 'custom',
        path: [violation.path],
        message: `Forbidden identity key "${violation.key}" (matches rule "${violation.matchedRule}")`,
      });
    }
  });

/** Parsed and defaulted `TaxIRReturnInput` output type. */
export type TaxIRReturnInput = z.infer<typeof TaxIRReturnInputSchema>;

/** Raw input type accepted by `TaxIRReturnInputSchema` prior to applying defaults. */
export type TaxIRReturnInputRaw = z.input<typeof TaxIRReturnInputSchema>;
