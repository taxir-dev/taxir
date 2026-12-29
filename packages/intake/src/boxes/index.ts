import { TAX_YEAR, type TaxYear } from '@taxir/core';
import type { BoxCatalogDocType, BoxCatalogEntry } from '../types.js';
import { F1095_A_BOX_CATALOG, get1095ABoxCatalog } from './f1095-a.js';
import { F1098_BOX_CATALOG, getForm1098BoxCatalog, getForm1098BoxesByDocType } from './f1098.js';
import { F1098_E_BOX_CATALOG, get1098EBoxCatalog } from './f1098-e.js';
import { F1098_T_BOX_CATALOG, get1098TBoxCatalog } from './f1098-t.js';
import { F1098_VLI_BOX_CATALOG, getForm1098VliBoxCatalog } from './f1098-vli.js';
import { F1099_B_BOX_CATALOG, get1099BBoxCatalog } from './f1099-b.js';
import { F1099_DIV_BOX_CATALOG, get1099DivBoxCatalog } from './f1099-div.js';
import { F1099_G_BOX_CATALOG, get1099GBoxCatalog } from './f1099-g.js';
import { F1099_INT_BOX_CATALOG, get1099IntBoxCatalog } from './f1099-int.js';
import { F1099_R_BOX_CATALOG, get1099RBoxCatalog } from './f1099-r.js';
import { F3921_BOX_CATALOG, getForm3921BoxCatalog } from './f3921.js';
import { F3922_BOX_CATALOG, getForm3922BoxCatalog } from './f3922.js';
import { SCHEDULE_E_BOX_CATALOG, getScheduleEBoxCatalog } from './schedule-e.js';
import { SCHEDULE_K1_BOX_CATALOG, getScheduleK1BoxCatalog } from './schedule-k1.js';
import { SSA_1099_BOX_CATALOG, getSsa1099BoxCatalog } from './ssa-1099.js';
import { getW2BoxCatalog, W2_BOX_CATALOG } from './w2.js';
import { getW2GBoxCatalog, W2_G_BOX_CATALOG } from './w2-g.js';

export { W2_BOX_CATALOG, getW2BoxCatalog } from './w2.js';
export { F1099_INT_BOX_CATALOG, get1099IntBoxCatalog } from './f1099-int.js';
export { F1099_DIV_BOX_CATALOG, get1099DivBoxCatalog } from './f1099-div.js';
export {
  F1099_G_BOX_CATALOG,
  get1099GBoxCatalog,
  type Form1099GBoxCatalogEntry,
} from './f1099-g.js';
export {
  W2_G_BOX_CATALOG,
  getW2GBoxCatalog,
  type FormW2GBoxCatalogEntry,
} from './w2-g.js';
export {
  F1098_E_BOX_CATALOG,
  get1098EBoxCatalog,
  type Form1098EBoxCatalogEntry,
} from './f1098-e.js';
export { F1098_T_BOX_CATALOG, get1098TBoxCatalog } from './f1098-t.js';
export { F1095_A_BOX_CATALOG, get1095ABoxCatalog } from './f1095-a.js';
export {
  F1099_R_BOX_CATALOG,
  get1099RBoxCatalog,
  type Form1099RBoxCatalogEntry,
} from './f1099-r.js';
export {
  SSA_1099_BOX_CATALOG,
  getSsa1099BoxCatalog,
  type Ssa1099BoxCatalogEntry,
} from './ssa-1099.js';
export {
  F1098_BOX_CATALOG,
  getForm1098BoxCatalog,
  getForm1098BoxesByDocType,
  getForm1098BoxByPointer,
  type Form1098BoxCatalogEntry,
  type ItemizedBoxGuardrailTrigger,
  type ItemizedBoxLintCode,
} from './f1098.js';
export {
  F1098_VLI_BOX_CATALOG,
  getForm1098VliBoxCatalog,
  type Form1098VliBoxCatalogEntry,
} from './f1098-vli.js';
export {
  F1099_B_BOX_CATALOG,
  get1099BBoxCatalog,
  type Form1099BBoxCatalogEntry,
  type Form1099BBoxGuardrailTrigger,
  type Form1099BBoxUnitSemantic,
} from './f1099-b.js';
export {
  F3921_BOX_CATALOG,
  getForm3921BoxCatalog,
  type Form3921BoxCatalogEntry,
} from './f3921.js';
export {
  F3922_BOX_CATALOG,
  getForm3922BoxCatalog,
  type Form3922BoxCatalogEntry,
} from './f3922.js';
export {
  SCHEDULE_E_BOX_CATALOG,
  getScheduleEBoxCatalog,
  getScheduleEBoxByPointer,
  type ScheduleEBoxCatalogEntry,
  type ScheduleEBoxDocType,
  type ScheduleEBoxUnitSemantic,
} from './schedule-e.js';
export {
  SCHEDULE_K1_BOX_CATALOG,
  getScheduleK1BoxCatalog,
} from './schedule-k1.js';

/** Returns the complete Tier 0 + Tier 1 + Tier 2 + Tier 4 box catalog for `taxYear`. */
export function getBoxCatalog(taxYear: TaxYear = TAX_YEAR): readonly BoxCatalogEntry[] {
  return [
    ...getW2BoxCatalog(taxYear),
    ...get1099IntBoxCatalog(taxYear),
    ...get1099DivBoxCatalog(taxYear),
    ...get1099GBoxCatalog(taxYear),
    ...getW2GBoxCatalog(taxYear),
    ...get1098EBoxCatalog(taxYear),
    ...get1098TBoxCatalog(taxYear),
    ...get1095ABoxCatalog(taxYear),
    ...get1099RBoxCatalog(taxYear),
    ...getSsa1099BoxCatalog(taxYear),
    ...getForm1098BoxCatalog(taxYear),
    ...getForm1098VliBoxCatalog(taxYear),
    ...get1099BBoxCatalog(taxYear),
    ...getForm3921BoxCatalog(taxYear),
    ...getForm3922BoxCatalog(taxYear),
    ...getScheduleEBoxCatalog(taxYear),
    ...getScheduleK1BoxCatalog(taxYear),
  ];
}

/** Default TY 2026 Tier 0 box catalog across W-2, 1099-INT, and 1099-DIV. */
export const TIER0_BOX_CATALOG: readonly BoxCatalogEntry[] = [
  ...W2_BOX_CATALOG,
  ...F1099_INT_BOX_CATALOG,
  ...F1099_DIV_BOX_CATALOG,
];

/** Default TY 2026 Tier 1 box catalog across 1099-R, Form 1098 / Schedule A, 1099-B, and Form 3922. */
export const TIER1_BOX_CATALOG: readonly BoxCatalogEntry[] = [
  ...F1099_R_BOX_CATALOG,
  ...F1098_BOX_CATALOG,
  ...F1099_B_BOX_CATALOG,
  ...F3921_BOX_CATALOG,
  ...F3922_BOX_CATALOG,
];

/** Default TY 2026 Tier 2 box catalog for Schedule E rentals, Form 8582 PAL, and Schedule K-1 pass-throughs. */
export const TIER2_BOX_CATALOG: readonly BoxCatalogEntry[] = [
  ...SCHEDULE_E_BOX_CATALOG,
  ...SCHEDULE_K1_BOX_CATALOG,
];

/** Default TY 2026 Tier 4 box catalog for SSA-1099, 1098-VLI, 1099-G, W-2G, 1098-E, 1098-T, and 1095-A. */
export const TIER4_BOX_CATALOG: readonly BoxCatalogEntry[] = [
  ...SSA_1099_BOX_CATALOG,
  ...F1098_VLI_BOX_CATALOG,
  ...F1099_G_BOX_CATALOG,
  ...W2_G_BOX_CATALOG,
  ...F1098_E_BOX_CATALOG,
  ...F1098_T_BOX_CATALOG,
  ...F1095_A_BOX_CATALOG,
];

/** Returns catalog entries for a single information return or itemized receipt type. */
export function getBoxesForDocument(
  docType: BoxCatalogDocType,
  taxYear: TaxYear = TAX_YEAR
): readonly BoxCatalogEntry[] {
  switch (docType) {
    case 'W2':
      return getW2BoxCatalog(taxYear);
    case '1099_INT':
      return get1099IntBoxCatalog(taxYear);
    case '1099_DIV':
      return get1099DivBoxCatalog(taxYear);
    case '1099_G':
      return get1099GBoxCatalog(taxYear);
    case 'W2_G':
      return getW2GBoxCatalog(taxYear);
    case '1098_E':
      return get1098EBoxCatalog(taxYear);
    case '1098_T':
      return get1098TBoxCatalog(taxYear);
    case '1095_A':
      return get1095ABoxCatalog(taxYear);
    case '1099_R':
      return get1099RBoxCatalog(taxYear);
    case 'SSA_1099':
      return getSsa1099BoxCatalog(taxYear);
    case '1098_VLI':
      return getForm1098VliBoxCatalog(taxYear);
    case '1098':
    case 'CHARITABLE_RECEIPT':
    case 'PAYMENT_RECORD':
      return [
        ...getForm1098BoxesByDocType(docType, taxYear),
        ...getScheduleEBoxCatalog(taxYear).filter((entry) => entry.docType === docType),
      ];
    case '1099_B':
      return get1099BBoxCatalog(taxYear);
    case 'FORM_3921':
      return getForm3921BoxCatalog(taxYear);
    case 'FORM_3922':
      return getForm3922BoxCatalog(taxYear);
    case 'SCHEDULE_K1':
      return getScheduleK1BoxCatalog(taxYear);
  }
}

/** Looks up a box catalog entry by exact RFC 6901 pointer pattern. */
export function getBoxByPointerPattern(
  pointerPattern: string,
  taxYear: TaxYear = TAX_YEAR
): BoxCatalogEntry | undefined {
  return getBoxCatalog(taxYear).find((entry) => entry.pointerPattern === pointerPattern);
}
