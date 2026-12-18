import { TAX_YEAR, type TaxYear } from '@taxir/core';
import type { BoxCatalogEntry } from '../types.js';
import { F1099_DIV_BOX_CATALOG, get1099DivBoxCatalog } from './f1099-div.js';
import { F1099_INT_BOX_CATALOG, get1099IntBoxCatalog } from './f1099-int.js';
import { getW2BoxCatalog, W2_BOX_CATALOG } from './w2.js';

export { W2_BOX_CATALOG, getW2BoxCatalog } from './w2.js';
export { F1099_INT_BOX_CATALOG, get1099IntBoxCatalog } from './f1099-int.js';
export { F1099_DIV_BOX_CATALOG, get1099DivBoxCatalog } from './f1099-div.js';

/** Returns the complete Tier 0 box catalog for `taxYear`. */
export function getBoxCatalog(taxYear: TaxYear = TAX_YEAR): readonly BoxCatalogEntry[] {
  return [
    ...getW2BoxCatalog(taxYear),
    ...get1099IntBoxCatalog(taxYear),
    ...get1099DivBoxCatalog(taxYear),
  ];
}

/** Default TY 2026 Tier 0 box catalog across W-2, 1099-INT, and 1099-DIV. */
export const TIER0_BOX_CATALOG: readonly BoxCatalogEntry[] = [
  ...W2_BOX_CATALOG,
  ...F1099_INT_BOX_CATALOG,
  ...F1099_DIV_BOX_CATALOG,
];

/** Returns catalog entries for a single Tier 0 information return type. */
export function getBoxesForDocument(
  docType: 'W2' | '1099_INT' | '1099_DIV',
  taxYear: TaxYear = TAX_YEAR
): readonly BoxCatalogEntry[] {
  switch (docType) {
    case 'W2':
      return getW2BoxCatalog(taxYear);
    case '1099_INT':
      return get1099IntBoxCatalog(taxYear);
    case '1099_DIV':
      return get1099DivBoxCatalog(taxYear);
  }
}

/** Looks up a box catalog entry by exact RFC 6901 pointer pattern. */
export function getBoxByPointerPattern(
  pointerPattern: string,
  taxYear: TaxYear = TAX_YEAR
): BoxCatalogEntry | undefined {
  return getBoxCatalog(taxYear).find((entry) => entry.pointerPattern === pointerPattern);
}
