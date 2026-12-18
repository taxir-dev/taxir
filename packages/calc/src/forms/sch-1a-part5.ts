import type {
  Cents,
  ComputedSchedule1APartVTier1,
  TaxIRReturnInput,
  TaxYearRuleset,
  WholeDollars,
} from '@taxir/core';
import {
  ZERO_CENTS,
  ZERO_DOLLARS,
  centsFromBigInt,
  maxDollars,
  minDollars,
  roundRationalHalfUp,
  subDollars,
  wholeDollars,
  wholeDollarsFromBigInt,
} from '@taxir/core';
import {
  createDollarLineTrace,
  createRoundedLineTrace,
  withAuthorityLine,
} from '../engine/audit-trace.js';
import type { AuditTraceRecorder } from '../engine/dag.js';

/**
 * Computes Tier 1 OBBBA Schedule 1-A Part V Additional Senior Deduction (`$6,000` per
 * qualifying individual age `65_or_older`, `$12,000` MFJ when both spouses are 65+):
 * - Requires valid senior deduction SSN flag (`hasValidSsnForSeniorDeduction` /
 *   `spouseHasValidSsnForSeniorDeduction`)
 * - Strictly `$0` for `MFS`
 * - `6%` (`600` bps) per qualifying individual MAGI phaseout above `$75,000` (Single/HOH,
 *   zero at `$175,000`) or `$150,000` (MFJ/QSS, zero at `$250,000`)
 * - Stacks on top of BOTH Standard Deduction and Schedule A Itemized Deductions
 */
export function computeSchedule1APartVTier1(
  input: TaxIRReturnInput,
  ruleset: TaxYearRuleset,
  magiDollars: WholeDollars,
  record?: AuditTraceRecorder
): ComputedSchedule1APartVTier1 {
  const { filingStatus, taxpayerAgeBand, spouseAgeBand } = input.header;
  const seniorRules = ruleset.seniorDeduction;
  const magiThresholdEntry = seniorRules.magiThresholdByStatus[filingStatus];
  const magiUsedDollars = wholeDollars(magiDollars);
  const seniorAuth = seniorRules.enabled.authority;

  if (!seniorRules.enabled.value || magiThresholdEntry.value === null) {
    if (record !== undefined) {
      record(
        createDollarLineTrace({
          lineId: 'sch1a.partV.gross',
          outputDollars: ZERO_DOLLARS,
          inputs: ['header.filingStatus'],
          formulaId: 'sch1a_partV_mfs_or_disabled',
          authorityRef: withAuthorityLine(seniorAuth, 'Schedule 1-A Part V'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'sch1a.partV.phaseout',
          outputDollars: ZERO_DOLLARS,
          inputs: ['sch1a.partV.gross', 'magiUsedDollars'],
          formulaId: 'sch1a_partV_mfs_or_disabled',
          authorityRef: withAuthorityLine(seniorAuth, 'Schedule 1-A Part V'),
        })
      );
      record(
        createDollarLineTrace({
          lineId: 'sch1a.partV.allowable',
          outputDollars: ZERO_DOLLARS,
          inputs: ['sch1a.partV.gross', 'sch1a.partV.phaseout'],
          formulaId: 'sch1a_partV_mfs_or_disabled',
          authorityRef: withAuthorityLine(seniorAuth, 'Schedule 1-A Part V'),
        })
      );
    }

    return Object.freeze({
      isAttached: false,
      qualifyingIndividualsCount: 0,
      grossSeniorDeductionDollars: ZERO_DOLLARS,
      magiUsedDollars,
      phaseoutReductionDollars: ZERO_DOLLARS,
      allowableSeniorDeductionDollars: ZERO_DOLLARS,
    });
  }

  const seniorFlags = input.deductions.seniorDeduction;
  const taxpayerHasValidSeniorSsn = seniorFlags?.hasValidSsnForSeniorDeduction ?? true;
  const spouseHasValidSeniorSsn = seniorFlags?.spouseHasValidSsnForSeniorDeduction ?? true;

  const taxpayerQualifies = taxpayerAgeBand === '65_or_older' && taxpayerHasValidSeniorSsn;
  const spouseQualifies =
    filingStatus === 'MFJ' && spouseAgeBand === '65_or_older' && spouseHasValidSeniorSsn;

  const qualifyingIndividualsCount = (taxpayerQualifies ? 1 : 0) + (spouseQualifies ? 1 : 0);
  const amountPerIndividual = seniorRules.amountPerQualifyingIndividualDollars.value;
  const grossSeniorDeductionDollars = wholeDollarsFromBigInt(
    BigInt(qualifyingIndividualsCount) * BigInt(amountPerIndividual)
  );

  let phaseoutReductionDollars = ZERO_DOLLARS;
  let phaseoutRawCents: Cents = ZERO_CENTS;
  let allowableSeniorDeductionDollars = ZERO_DOLLARS;

  if (qualifyingIndividualsCount > 0) {
    const excessMagi = maxDollars(ZERO_DOLLARS, subDollars(magiUsedDollars, magiThresholdEntry.value));
    if (excessMagi > 0) {
      // IRC § 151(d)(5)(C) applies 6% phaseout per qualifying individual so MFJ both-65+
      // ($12,000) phases out across $150,000 -> $250,000 ($100,000 span at 12% combined).
      const rawPhaseoutNum =
        BigInt(excessMagi) *
        BigInt(seniorRules.phaseoutRateBps.value) *
        BigInt(qualifyingIndividualsCount);
      const uncappedPhaseout = wholeDollarsFromBigInt(
        roundRationalHalfUp(rawPhaseoutNum, 10_000n)
      );
      phaseoutReductionDollars = minDollars(grossSeniorDeductionDollars, uncappedPhaseout);

      const grossCentsBig = BigInt(grossSeniorDeductionDollars) * 100n;
      const uncappedPhaseoutCentsBig = roundRationalHalfUp(rawPhaseoutNum * 100n, 10_000n);
      phaseoutRawCents = centsFromBigInt(
        uncappedPhaseoutCentsBig < grossCentsBig ? uncappedPhaseoutCentsBig : grossCentsBig
      );
    }

    allowableSeniorDeductionDollars = subDollars(
      grossSeniorDeductionDollars,
      phaseoutReductionDollars
    );
  }

  const isAttached = allowableSeniorDeductionDollars > 0;

  if (record !== undefined) {
    record(
      createDollarLineTrace({
        lineId: 'sch1a.partV.gross',
        outputDollars: grossSeniorDeductionDollars,
        inputs: [
          'header.filingStatus',
          'header.taxpayerAgeBand',
          'header.spouseAgeBand',
          'deductions.seniorDeduction',
        ],
        formulaId: 'sch1a_partV_gross_senior_deduction',
        authorityRef: withAuthorityLine(
          seniorRules.amountPerQualifyingIndividualDollars.authority,
          'Schedule 1-A Part V'
        ),
      })
    );
    record(
      createRoundedLineTrace({
        lineId: 'sch1a.partV.phaseout',
        rawValueCents: phaseoutRawCents,
        outputDollars: phaseoutReductionDollars,
        inputs: ['sch1a.partV.gross', 'magiUsedDollars'],
        formulaId: 'sch1a_partV_6pct_per_individual_phaseout',
        authorityRef: withAuthorityLine(
          seniorRules.phaseoutRateBps.authority,
          'Schedule 1-A Part V'
        ),
      })
    );
    record(
      createDollarLineTrace({
        lineId: 'sch1a.partV.allowable',
        outputDollars: allowableSeniorDeductionDollars,
        inputs: ['sch1a.partV.gross', 'sch1a.partV.phaseout'],
        formulaId: 'sch1a_partV_allowable_senior_deduction',
        authorityRef: withAuthorityLine(seniorAuth, 'Schedule 1-A Part V'),
      })
    );
  }

  return Object.freeze({
    isAttached,
    qualifyingIndividualsCount,
    grossSeniorDeductionDollars,
    magiUsedDollars,
    phaseoutReductionDollars,
    allowableSeniorDeductionDollars,
  });
}
