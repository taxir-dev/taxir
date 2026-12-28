import type {
  ComputedForm8863StudentTier4,
  ComputedForm8863Tier4,
  RoundingMode,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  addCents,
  addDollars,
  getRuleset,
  maxDollars,
  minDollars,
  multiplyDollarsByRateBpsToDollars,
  roundRationalHalfUp,
  subCents,
  subDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import { createDollarLineTrace, withAuthorityLine } from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';
import { DEFAULT_ROUNDING_MODE, aggregateCentsForLine } from '../engine/rounding.js';

/** Input parameters for `computeForm8863Tier4`. */
export interface Form8863Tier4Params {
  readonly input: TaxIRReturnInput;
  readonly ruleset?: TaxYearRuleset;
  readonly roundingMode?: RoundingMode;
  readonly agiDollars: WholeDollars;
  readonly form2555ExcludedDollars: WholeDollars;
  readonly taxLimitBefore8863Dollars: WholeDollars;
  readonly record?: AuditTraceRecorder;
}

function applyEducationPhaseout(
  tentativeDollars: WholeDollars,
  magiDollars: WholeDollars,
  startDollars: WholeDollars | null,
  endDollars: WholeDollars | null
): WholeDollars {
  if (tentativeDollars <= 0) {
    return ZERO_DOLLARS;
  }
  if (startDollars === null || endDollars === null) {
    return ZERO_DOLLARS;
  }
  if (magiDollars <= startDollars) {
    return tentativeDollars;
  }
  if (magiDollars >= endDollars) {
    return ZERO_DOLLARS;
  }
  const width = BigInt(endDollars) - BigInt(startDollars);
  const remaining = BigInt(endDollars) - BigInt(magiDollars);
  return minDollars(
    tentativeDollars,
    wholeDollarsFromBigInt(roundRationalHalfUp(BigInt(tentativeDollars) * remaining, width))
  );
}

/**
 * Computes Form 8863 Education Credits — American Opportunity Tax Credit (AOTC)
 * and Lifetime Learning Credit (LLC) (IRC § 25A; OBBBA § 70606 TY 2026 valid work-SSN rule).
 */
export function computeForm8863Tier4(params: Form8863Tier4Params): ComputedForm8863Tier4 {
  const { input, record } = params;
  const ruleset = params.ruleset ?? getRuleset(input.taxYear);
  const roundingMode = params.roundingMode ?? DEFAULT_ROUNDING_MODE;
  const rules = ruleset.education8863;
  const ed = input.credits?.education8863;

  if (ed === undefined || ed.students.length === 0) {
    return Object.freeze({
      isAttached: false,
      magiDollars: ZERO_DOLLARS,
      students: Object.freeze([]),
      aotcClaimedCount: 0,
      llcQualifiedExpensesDollars: ZERO_DOLLARS,
      llcTentativeCreditDollars: ZERO_DOLLARS,
      llcCreditAfterPhaseoutDollars: ZERO_DOLLARS,
      refundableAotcLine8Dollars: ZERO_DOLLARS,
      tentativeNonrefundableLine19Dollars: ZERO_DOLLARS,
      taxLimitBefore8863Dollars: params.taxLimitBefore8863Dollars,
      nonrefundableCreditLine19Dollars: ZERO_DOLLARS,
    });
  }

  const { header } = input;
  const { filingStatus } = header;
  const magiDollars = maxDollars(
    ZERO_DOLLARS,
    addDollars(params.agiDollars, params.form2555ExcludedDollars)
  );
  const phaseoutStart = rules.phaseoutStartByStatus[filingStatus].value;
  const phaseoutEnd = rules.phaseoutEndByStatus[filingStatus].value;

  const isMfs = filingStatus === 'MFS';
  const isClaimantDependent =
    header.canBeClaimedAsDependent ||
    (filingStatus === 'MFJ' && header.spouseCanBeClaimedAsDependent);

  const requireValidWorkSsn = rules.requireValidWorkSsnForEducationCredits.value;
  const claimantHasValidWorkSsn =
    filingStatus === 'MFJ'
      ? header.taxpayerHasValidWorkSsnInd || header.spouseHasValidWorkSsnInd
      : header.taxpayerHasValidWorkSsnInd;

  const f1098tByRef = new Map(ed.form1098T.map((s) => [s.f1098t_ref, s]));
  const depByRef = new Map(input.dependents.map((d) => [d.dep_ref, d]));

  const seenStudentKeys = new Set<string>();
  const computedStudents: ComputedForm8863StudentTier4[] = [];

  let aotcClaimedCount = 0;
  let totalRefundableAotcDollars = ZERO_DOLLARS;
  let totalNonrefAotcDollars = ZERO_DOLLARS;
  let llcQualifiedExpensesDollars = ZERO_DOLLARS;

  for (const student of ed.students) {
    const studentKey =
      student.studentRole === 'DEPENDENT'
        ? `DEPENDENT:${student.dep_ref ?? ''}`
        : student.studentRole;

    const slip = student.f1098t_ref !== undefined ? f1098tByRef.get(student.f1098t_ref) : undefined;
    const dep = student.dep_ref !== undefined ? depByRef.get(student.dep_ref) : undefined;

    const studentHasValidWorkSsn =
      student.hasValidWorkSsnInd ??
      (student.studentRole === 'TAXPAYER'
        ? header.taxpayerHasValidWorkSsnInd
        : student.studentRole === 'SPOUSE'
          ? header.spouseHasValidWorkSsnInd
          : (dep?.hasValidWorkSsnInd ?? true));

    const received1098T = student.receivedForm1098TInd ?? slip !== undefined;
    const hasSchoolRef = student.school_ref !== undefined || slip?.school_ref !== undefined;
    const enrolledHalfTime = student.enrolledHalfTimeInd ?? slip?.box8HalfTimeStudentInd ?? true;
    const completedFirst4Years =
      student.completedFirst4YearsBeforeTaxYearInd ??
      Boolean(slip?.box9GraduateStudentInd || student.priorAotcYearsClaimed >= 4);

    // Adjusted qualified expenses = (Box 1 - Box 5 + additionalQualified - additionalTaxFree), floored at 0.
    const grossExpensesCents = addCents(
      slip?.box1PaymentsReceivedCents ?? ZERO_CENTS,
      student.additionalQualifiedExpensesCents
    );
    const taxFreeAssistanceCents = addCents(
      slip?.box5ScholarshipsOrGrantsCents ?? ZERO_CENTS,
      student.additionalTaxFreeAssistanceCents
    );
    const netExpensesCents =
      grossExpensesCents > taxFreeAssistanceCents
        ? subCents(grossExpensesCents, taxFreeAssistanceCents)
        : ZERO_CENTS;
    const adjustedQualifiedExpensesDollars = aggregateCentsForLine(
      [netExpensesCents],
      roundingMode
    ).outputDollars;

    let disqualificationReason: ComputedForm8863StudentTier4['disqualificationReason'] = 'NONE';
    if (isMfs) {
      disqualificationReason = 'MFS';
    } else if (isClaimantDependent) {
      disqualificationReason = 'CLAIMANT_DEPENDENT';
    } else if (requireValidWorkSsn && !claimantHasValidWorkSsn) {
      disqualificationReason = 'CLAIMANT_NO_VALID_WORK_SSN';
    } else if (requireValidWorkSsn && !studentHasValidWorkSsn) {
      disqualificationReason = 'STUDENT_NO_VALID_WORK_SSN';
    } else if (seenStudentKeys.has(studentKey)) {
      disqualificationReason = 'DUPLICATE_STUDENT';
    } else if (!received1098T && !hasSchoolRef) {
      disqualificationReason = 'MISSING_1098T_OR_SCHOOL';
    } else if (student.creditType === 'AOTC' && completedFirst4Years) {
      disqualificationReason = 'AOTC_4_YEARS_COMPLETED';
    } else if (student.creditType === 'AOTC' && !enrolledHalfTime) {
      disqualificationReason = 'AOTC_NOT_HALF_TIME';
    } else if (student.creditType === 'AOTC' && !student.pursuingDegreeInd) {
      disqualificationReason = 'AOTC_NOT_DEGREE';
    } else if (student.creditType === 'AOTC' && student.hasFelonyDrugConvictionInd) {
      disqualificationReason = 'AOTC_FELONY_DRUG_CONVICTION';
    } else if (adjustedQualifiedExpensesDollars <= 0) {
      disqualificationReason = 'NO_QUALIFIED_EXPENSES';
    }

    if (disqualificationReason !== 'NONE') {
      computedStudents.push(
        Object.freeze({
          studentRole: student.studentRole,
          ...(student.dep_ref !== undefined ? { dep_ref: student.dep_ref } : {}),
          creditType: student.creditType,
          eligible: false,
          disqualificationReason,
          adjustedQualifiedExpensesDollars,
          tentativeCreditDollars: ZERO_DOLLARS,
          creditAfterPhaseoutDollars: ZERO_DOLLARS,
          refundableAotcDollars: ZERO_DOLLARS,
          nonrefundableCreditDollars: ZERO_DOLLARS,
        })
      );
      continue;
    }

    seenStudentKeys.add(studentKey);

    if (student.creditType === 'AOTC') {
      const tier1Base = minDollars(adjustedQualifiedExpensesDollars, rules.aotcTier1CapDollars.value);
      const tier2Base = minDollars(
        maxDollars(ZERO_DOLLARS, subDollars(adjustedQualifiedExpensesDollars, rules.aotcTier1CapDollars.value)),
        rules.aotcTier2CapDollars.value
      );
      const rawTentative = addDollars(
        multiplyDollarsByRateBpsToDollars(tier1Base, rules.aotcTier1RateBps.value),
        multiplyDollarsByRateBpsToDollars(tier2Base, rules.aotcTier2RateBps.value)
      );
      const tentativeCreditDollars = minDollars(rawTentative, rules.aotcMaxPerStudentDollars.value);
      const creditAfterPhaseoutDollars = applyEducationPhaseout(
        tentativeCreditDollars,
        magiDollars,
        phaseoutStart,
        phaseoutEnd
      );

      // Under-24 nonrefundable test (Form 8863 Line 7) redirects refundable 40% to nonrefundable.
      const under24Nonref =
        student.under24NonrefundableAppliesInd ??
        (student.studentRole === 'TAXPAYER' &&
          header.taxpayerAgeBand === 'under_19' &&
          header.hasLivingParent === true &&
          header.earnedIncomeExceedsHalfSupport === false);

      const refundableAotcDollars = under24Nonref
        ? ZERO_DOLLARS
        : minDollars(
            rules.aotcMaxRefundablePerStudentDollars.value,
            multiplyDollarsByRateBpsToDollars(
              creditAfterPhaseoutDollars,
              rules.aotcRefundableRateBps.value
            )
          );
      const nonrefundableCreditDollars = maxDollars(
        ZERO_DOLLARS,
        subDollars(creditAfterPhaseoutDollars, refundableAotcDollars)
      );

      if (creditAfterPhaseoutDollars > 0) {
        aotcClaimedCount += 1;
      }
      totalRefundableAotcDollars = addDollars(totalRefundableAotcDollars, refundableAotcDollars);
      totalNonrefAotcDollars = addDollars(totalNonrefAotcDollars, nonrefundableCreditDollars);

      computedStudents.push(
        Object.freeze({
          studentRole: student.studentRole,
          ...(student.dep_ref !== undefined ? { dep_ref: student.dep_ref } : {}),
          creditType: 'AOTC',
          eligible: true,
          disqualificationReason: 'NONE',
          adjustedQualifiedExpensesDollars,
          tentativeCreditDollars,
          creditAfterPhaseoutDollars,
          refundableAotcDollars,
          nonrefundableCreditDollars,
        })
      );
    } else {
      llcQualifiedExpensesDollars = addDollars(
        llcQualifiedExpensesDollars,
        adjustedQualifiedExpensesDollars
      );
      computedStudents.push(
        Object.freeze({
          studentRole: student.studentRole,
          ...(student.dep_ref !== undefined ? { dep_ref: student.dep_ref } : {}),
          creditType: 'LLC',
          eligible: true,
          disqualificationReason: 'NONE',
          adjustedQualifiedExpensesDollars,
          tentativeCreditDollars: ZERO_DOLLARS,
          creditAfterPhaseoutDollars: ZERO_DOLLARS,
          refundableAotcDollars: ZERO_DOLLARS,
          nonrefundableCreditDollars: ZERO_DOLLARS,
        })
      );
    }
  }

  // LLC combines qualified expenses across all eligible students up to $10,000 return cap.
  const cappedLlcExpenses = minDollars(
    llcQualifiedExpensesDollars,
    rules.llcMaxQualifiedExpensesReturnDollars.value
  );
  const llcTentativeCreditDollars = minDollars(
    rules.llcMaxCreditReturnDollars.value,
    multiplyDollarsByRateBpsToDollars(cappedLlcExpenses, rules.llcRateBps.value)
  );
  const llcCreditAfterPhaseoutDollars = applyEducationPhaseout(
    llcTentativeCreditDollars,
    magiDollars,
    phaseoutStart,
    phaseoutEnd
  );

  const tentativeNonrefundableLine19Dollars = addDollars(
    totalNonrefAotcDollars,
    llcCreditAfterPhaseoutDollars
  );
  const nonrefundableCreditLine19Dollars = minDollars(
    tentativeNonrefundableLine19Dollars,
    maxDollars(ZERO_DOLLARS, params.taxLimitBefore8863Dollars)
  );

  if (record !== undefined) {
    record(
      createDollarLineTrace({
        lineId: 'f8863.line8',
        outputDollars: totalRefundableAotcDollars,
        inputs: ['credits.education8863.students[*]', 'f1040.line11'],
        formulaId: 'irc_25a_aotc_refundable',
        authorityRef: withAuthorityLine(
          rules.aotcMaxPerStudentDollars.authority,
          'Form 8863 Line 8 / Form 1040 Line 29'
        ),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'f8863.line19',
        outputDollars: nonrefundableCreditLine19Dollars,
        inputs: ['credits.education8863.students[*]', 'f1040.line11'],
        formulaId: 'irc_25a_education_nonrefundable',
        authorityRef: withAuthorityLine(
          rules.llcMaxCreditReturnDollars.authority,
          'Form 8863 Line 19 / Schedule 3 Line 3'
        ),
      })
    );
  }

  return Object.freeze({
    isAttached: true,
    magiDollars,
    students: Object.freeze(computedStudents),
    aotcClaimedCount,
    llcQualifiedExpensesDollars,
    llcTentativeCreditDollars,
    llcCreditAfterPhaseoutDollars,
    refundableAotcLine8Dollars: totalRefundableAotcDollars,
    tentativeNonrefundableLine19Dollars,
    taxLimitBefore8863Dollars: params.taxLimitBefore8863Dollars,
    nonrefundableCreditLine19Dollars,
  });
}
