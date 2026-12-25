import type { Form1040SlotId } from '../render/slot-overlay.js';

export const F1040_2025_TEMPLATE_META = {
  taxYear: 2025,
  formId: 'f1040',
  canonicalUrl: 'https://www.irs.gov/pub/irs-prior/f1040--2025.pdf',
  sha256: '3d31c226df0d189ced80e039d01cf0f8820c1019681a0f0ca6264de277b7e982',
  pageCount: 2,
  fieldCount: 199,
} as const;

export const F1040_2025_SLOTS: Readonly<Record<Form1040SlotId, string>> = {
  'f1040.header.slot_primary_name': 'topmostSubform[0].Page1[0].f1_14[0]',
  'f1040.header.slot_primary_surname': 'topmostSubform[0].Page1[0].f1_15[0]',
  'f1040.header.slot_primary_id': 'topmostSubform[0].Page1[0].f1_16[0]',
  'f1040.header.slot_spouse_name': 'topmostSubform[0].Page1[0].f1_17[0]',
  'f1040.header.slot_spouse_surname': 'topmostSubform[0].Page1[0].f1_18[0]',
  'f1040.header.slot_spouse_id': 'topmostSubform[0].Page1[0].f1_19[0]',
  'f1040.header.slot_residence_line1': 'topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_20[0]',
  'f1040.header.slot_residence_unit': 'topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_21[0]',
  'f1040.header.slot_residence_city': 'topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_22[0]',
  'f1040.header.slot_residence_state': 'topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_23[0]',
  'f1040.header.slot_residence_postal': 'topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_24[0]',
  'f1040.header.slot_foreign_country': 'topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_25[0]',
  'f1040.header.slot_foreign_region': 'topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_26[0]',
  'f1040.header.slot_foreign_postal': 'topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_27[0]',
  'f1040.header.slot_mfs_spouse_name': 'topmostSubform[0].Page1[0].Checkbox_ReadOrder[0].f1_28[0]',
  'f1040.header.slot_qualifying_child_name': 'topmostSubform[0].Page1[0].f1_29[0]',
  'f1040.refund.slot_deposit_transit': 'topmostSubform[0].Page2[0].RoutingNo[0].f2_32[0]',
  'f1040.refund.slot_deposit_acct': 'topmostSubform[0].Page2[0].AccountNo[0].f2_33[0]',
};

/**
 * Official IRS TY 2025 Form 1040 filing-status checkboxes (5 distinct single-widget
 * `PDFCheckBox` fields split across two AcroForm subform parents):
 * - `SINGLE` (`/1`), `MFJ` (`/2`), `MFS` (`/3`) live under `Page1[0].Checkbox_ReadOrder[0].c1_8[0..2]`.
 * - `HOH` (`/4`), `QSS` (`/5`) live under `Page1[0].c1_8[0..1]`.
 */
export const F1040_2025_FILING_STATUS_CHECKBOXES = {
  SINGLE: 'topmostSubform[0].Page1[0].Checkbox_ReadOrder[0].c1_8[0]',
  MFJ: 'topmostSubform[0].Page1[0].Checkbox_ReadOrder[0].c1_8[1]',
  MFS: 'topmostSubform[0].Page1[0].Checkbox_ReadOrder[0].c1_8[2]',
  HOH: 'topmostSubform[0].Page1[0].c1_8[0]',
  QSS: 'topmostSubform[0].Page1[0].c1_8[1]',
} as const;

/** Expected PDF appearance `/AP /N` `onValue` names for the 5 TY 2025 filing-status checkboxes. */
export const F1040_2025_FILING_STATUS_ON_VALUES = {
  SINGLE: '1',
  MFJ: '2',
  MFS: '3',
  HOH: '4',
  QSS: '5',
} as const;


export const F1040_2025_CHECKBOXES = {
  usMainHomeMoreThanHalfYear: 'topmostSubform[0].Page1[0].c1_5[0]',
  digitalAssetsYes: 'topmostSubform[0].Page1[0].c1_10[0]',
  digitalAssetsNo: 'topmostSubform[0].Page1[0].c1_10[1]',
  scheduleDNotRequired: 'topmostSubform[0].Page1[0].c1_43[0]',
  taxpayerCanBeClaimedAsDependent: 'topmostSubform[0].Page2[0].c2_1[0]',
  spouseCanBeClaimedAsDependent: 'topmostSubform[0].Page2[0].c2_2[0]',
  spouseItemizesSeparately: 'topmostSubform[0].Page2[0].c2_3[0]',
  dualStatusAlien: 'topmostSubform[0].Page2[0].c2_4[0]',
  taxpayerAge65OrOlder: 'topmostSubform[0].Page2[0].c2_5[0]',
  taxpayerIsBlind: 'topmostSubform[0].Page2[0].c2_6[0]',
  spouseAge65OrOlder: 'topmostSubform[0].Page2[0].c2_7[0]',
  spouseIsBlind: 'topmostSubform[0].Page2[0].c2_8[0]',
} as const;

export const F1040_2025_LINES = {
  // Page 1 — Income & AGI
  line1a: 'topmostSubform[0].Page1[0].f1_47[0]',
  line1b: 'topmostSubform[0].Page1[0].f1_48[0]',
  line1c: 'topmostSubform[0].Page1[0].f1_49[0]',
  line1d: 'topmostSubform[0].Page1[0].f1_50[0]',
  line1e: 'topmostSubform[0].Page1[0].f1_51[0]',
  line1f: 'topmostSubform[0].Page1[0].f1_52[0]',
  line1g: 'topmostSubform[0].Page1[0].f1_53[0]',
  line1h: 'topmostSubform[0].Page1[0].f1_55[0]',
  line1i: 'topmostSubform[0].Page1[0].f1_56[0]',
  line1z: 'topmostSubform[0].Page1[0].f1_57[0]',
  line2a: 'topmostSubform[0].Page1[0].f1_58[0]',
  line2b: 'topmostSubform[0].Page1[0].f1_59[0]',
  line3a: 'topmostSubform[0].Page1[0].f1_60[0]',
  line3b: 'topmostSubform[0].Page1[0].f1_61[0]',
  line4a: 'topmostSubform[0].Page1[0].f1_62[0]',
  line4b: 'topmostSubform[0].Page1[0].f1_63[0]',
  line5a: 'topmostSubform[0].Page1[0].f1_65[0]',
  line5b: 'topmostSubform[0].Page1[0].f1_66[0]',
  line6a: 'topmostSubform[0].Page1[0].f1_68[0]',
  line6b: 'topmostSubform[0].Page1[0].f1_69[0]',
  line7a: 'topmostSubform[0].Page1[0].f1_70[0]',
  line8: 'topmostSubform[0].Page1[0].f1_72[0]',
  line9: 'topmostSubform[0].Page1[0].f1_73[0]',
  line10: 'topmostSubform[0].Page1[0].f1_74[0]',
  line11a: 'topmostSubform[0].Page1[0].f1_75[0]',

  // Page 2 — Tax, Credits, Payments, Refund & Amount You Owe
  line11b: 'topmostSubform[0].Page2[0].f2_01[0]',
  line12e: 'topmostSubform[0].Page2[0].f2_02[0]',
  line13a: 'topmostSubform[0].Page2[0].f2_03[0]',
  line13b: 'topmostSubform[0].Page2[0].f2_04[0]',
  line14: 'topmostSubform[0].Page2[0].f2_05[0]',
  line15: 'topmostSubform[0].Page2[0].f2_06[0]',
  line16: 'topmostSubform[0].Page2[0].f2_08[0]',
  line17: 'topmostSubform[0].Page2[0].f2_09[0]',
  line18: 'topmostSubform[0].Page2[0].f2_10[0]',
  line19: 'topmostSubform[0].Page2[0].f2_11[0]',
  line20: 'topmostSubform[0].Page2[0].f2_12[0]',
  line21: 'topmostSubform[0].Page2[0].f2_13[0]',
  line22: 'topmostSubform[0].Page2[0].f2_14[0]',
  line23: 'topmostSubform[0].Page2[0].f2_15[0]',
  line24: 'topmostSubform[0].Page2[0].f2_16[0]',
  line25a: 'topmostSubform[0].Page2[0].f2_17[0]',
  line25b: 'topmostSubform[0].Page2[0].f2_18[0]',
  line25c: 'topmostSubform[0].Page2[0].f2_19[0]',
  line25d: 'topmostSubform[0].Page2[0].f2_20[0]',
  line26: 'topmostSubform[0].Page2[0].f2_21[0]',
  line27a: 'topmostSubform[0].Page2[0].f2_23[0]',
  line28: 'topmostSubform[0].Page2[0].f2_24[0]',
  line29: 'topmostSubform[0].Page2[0].f2_25[0]',
  line30: 'topmostSubform[0].Page2[0].f2_26[0]',
  line31: 'topmostSubform[0].Page2[0].f2_27[0]',
  line32: 'topmostSubform[0].Page2[0].f2_28[0]',
  line33: 'topmostSubform[0].Page2[0].f2_29[0]',
  line34: 'topmostSubform[0].Page2[0].f2_30[0]',
  line35a: 'topmostSubform[0].Page2[0].f2_31[0]',
  line36: 'topmostSubform[0].Page2[0].f2_34[0]',
  line37: 'topmostSubform[0].Page2[0].f2_35[0]',
  line38: 'topmostSubform[0].Page2[0].f2_36[0]',
} as const;

export interface MappedFieldSpec {
  readonly key: string;
  readonly fieldName: string;
  readonly expectedType: 'PDFTextField' | 'PDFCheckBox';
}

export const ALL_F1040_2025_MAPPED_FIELDS: readonly MappedFieldSpec[] = [
  ...Object.entries(F1040_2025_SLOTS).map(([key, fieldName]) => ({
    key,
    fieldName,
    expectedType: 'PDFTextField' as const,
  })),
  ...Object.entries(F1040_2025_FILING_STATUS_CHECKBOXES).map(([key, fieldName]) => ({
    key: `filingStatus.${key}`,
    fieldName,
    expectedType: 'PDFCheckBox' as const,
  })),
  ...Object.entries(F1040_2025_CHECKBOXES).map(([key, fieldName]) => ({
    key: `checkbox.${key}`,
    fieldName,
    expectedType: 'PDFCheckBox' as const,
  })),
  ...Object.entries(F1040_2025_LINES).map(([key, fieldName]) => ({
    key: `line.${key}`,
    fieldName,
    expectedType: 'PDFTextField' as const,
  })),
];
