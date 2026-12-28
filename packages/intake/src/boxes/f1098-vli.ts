import { TAX_YEAR, type TaxYear } from '@taxir/core';
import { makeFormLineAuthority } from '../authorities.js';
import type { BoxCatalogEntry } from '../types.js';

/** Form 1098-VLI box catalog entry mirroring `BoxCatalogEntry` with `docType: '1098_VLI'`. */
export type Form1098VliBoxCatalogEntry = Omit<BoxCatalogEntry, 'docType'> & {
  readonly docType: '1098_VLI';
};

/**
 * Returns the authoritative Form 1098-VLI box catalog mapping every leaf of
 * `VehicleLoanInterest1098VliSchema` to its RFC 6901 pointer pattern, unit semantics,
 * and `AuthorityRef` (zero raw VINs — anchored via opaque `vehicle_ref`).
 */
export function getForm1098VliBoxCatalog(
  taxYear: TaxYear = TAX_YEAR
): readonly Form1098VliBoxCatalogEntry[] {
  const vliAuth = (line: string, citation: string) =>
    makeFormLineAuthority(taxYear, citation, line, 'sch1a');

  return [
    {
      id: 'f1098vli_vehicle_ref',
      docType: '1098_VLI',
      boxRef: '1098-VLI Vehicle Ref',
      label: 'Opaque vehicle identifier (replaces raw VIN under zero-identity boundary)',
      pointerPattern: '/deductions/schedule1A/vehicleLoanInterest/{i}/vehicle_ref',
      unit: 'OpaqueRef',
      required: true,
      targetForms: ['SCH_1A'],
      targetFormLines: ['Schedule 1-A Part IV Line 28'],
      guardrails: [],
      authorityRef: vliAuth('Schedule 1-A Part IV Line 28', 'IRC § 163(h)(4); TaxIR Zero-Identity Ref'),
    },
    {
      id: 'f1098vli_lender_ref',
      docType: '1098_VLI',
      boxRef: '1098-VLI Lender Ref',
      label: 'Opaque lender identifier for Form 1098-VLI',
      pointerPattern: '/deductions/schedule1A/vehicleLoanInterest/{i}/lender_ref',
      unit: 'OpaqueRef',
      required: true,
      targetForms: ['SCH_1A'],
      targetFormLines: ['Schedule 1-A Part IV Line 28'],
      guardrails: [],
      authorityRef: vliAuth('Schedule 1-A Part IV Line 28', 'IRC § 163(h)(4); Form 1098-VLI'),
    },
    {
      id: 'f1098vli_owner',
      docType: '1098_VLI',
      boxRef: '1098-VLI Owner Role',
      label: 'Borrower role (TAXPAYER or SPOUSE)',
      pointerPattern: '/deductions/schedule1A/vehicleLoanInterest/{i}/owner',
      unit: 'OwnerRole',
      required: false,
      targetForms: ['SCH_1A'],
      targetFormLines: ['Schedule 1-A Part IV Line 28'],
      guardrails: [],
      authorityRef: vliAuth('Schedule 1-A Part IV Line 28', 'IRC § 163(h)(4); Schedule 1-A Part IV'),
    },
    {
      id: 'f1098vli_box1_interest',
      docType: '1098_VLI',
      boxRef: '1098-VLI Box 1',
      label: 'Total qualified passenger vehicle loan interest paid',
      pointerPattern: '/deductions/schedule1A/vehicleLoanInterest/{i}/box1InterestPaidCents',
      unit: 'Cents',
      required: true,
      targetForms: ['SCH_1A'],
      targetFormLines: ['Schedule 1-A Part IV Lines 28–29'],
      guardrails: [],
      authorityRef: vliAuth('Schedule 1-A Part IV Line 29', 'IRC § 163(h)(4); Form 1098-VLI Box 1'),
    },
    {
      id: 'f1098vli_business_deducted',
      docType: '1098_VLI',
      boxRef: '1098-VLI Col (ii)',
      label: 'Interest deducted on Schedule C, Schedule E, or Schedule F',
      pointerPattern: '/deductions/schedule1A/vehicleLoanInterest/{i}/businessDeductedInterestCents',
      unit: 'Cents',
      required: false,
      targetForms: ['SCH_1A'],
      targetFormLines: ['Schedule 1-A Part IV Line 28 Col (ii)'],
      guardrails: [],
      authorityRef: vliAuth(
        'Schedule 1-A Part IV Line 28 Col (ii)',
        'IRC § 163(h)(4); Schedule 1-A (2026 Final)'
      ),
    },
    {
      id: 'f1098vli_original_use',
      docType: '1098_VLI',
      boxRef: '1098-VLI Original Use',
      label: 'Original use of vehicle started with taxpayer (or spouse if MFJ)',
      pointerPattern: '/deductions/schedule1A/vehicleLoanInterest/{i}/originalUseStartsWithTaxpayerInd',
      unit: 'boolean',
      required: false,
      targetForms: ['SCH_1A'],
      targetFormLines: ['Schedule 1-A Part IV Line 28(1)'],
      guardrails: [
        {
          lintCode: 'WARN_SCH1A_VEHICLE_LOAN_DISQUALIFIED',
          severity: 'WARNING',
          condition: 'originalUseStartsWithTaxpayerInd === false (used vehicles do not qualify)',
        },
      ],
      authorityRef: vliAuth('Schedule 1-A Part IV Line 28(1)', 'IRC § 163(h)(4)(C)(i)'),
    },
    {
      id: 'f1098vli_us_assembly',
      docType: '1098_VLI',
      boxRef: '1098-VLI Final Assembly',
      label: 'Final assembly of vehicle occurred in the United States',
      pointerPattern: '/deductions/schedule1A/vehicleLoanInterest/{i}/finalAssemblyInUsInd',
      unit: 'boolean',
      required: false,
      targetForms: ['SCH_1A'],
      targetFormLines: ['Schedule 1-A Part IV Line 28(2)'],
      guardrails: [
        {
          lintCode: 'WARN_SCH1A_VEHICLE_LOAN_DISQUALIFIED',
          severity: 'WARNING',
          condition: 'finalAssemblyInUsInd === false (non-U.S. final assembly does not qualify)',
        },
      ],
      authorityRef: vliAuth('Schedule 1-A Part IV Line 28(2)', 'IRC § 163(h)(4)(C)(ii)'),
    },
    {
      id: 'f1098vli_post_2024_loan',
      docType: '1098_VLI',
      boxRef: '1098-VLI Origination Date',
      label: 'Vehicle loan originated after December 31, 2024',
      pointerPattern: '/deductions/schedule1A/vehicleLoanInterest/{i}/loanOriginatedAfter2024Ind',
      unit: 'boolean',
      required: false,
      targetForms: ['SCH_1A'],
      targetFormLines: ['Schedule 1-A Part IV'],
      guardrails: [
        {
          lintCode: 'WARN_SCH1A_VEHICLE_LOAN_DISQUALIFIED',
          severity: 'WARNING',
          condition: 'loanOriginatedAfter2024Ind === false (pre-2025 loans do not qualify)',
        },
      ],
      authorityRef: vliAuth('Schedule 1-A Part IV', 'IRC § 163(h)(4)(A)'),
    },
  ];
}

/** Default TY 2026 Form 1098-VLI box catalog. */
export const F1098_VLI_BOX_CATALOG: readonly Form1098VliBoxCatalogEntry[] =
  getForm1098VliBoxCatalog();
