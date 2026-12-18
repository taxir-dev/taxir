import { z } from 'zod';
import {
  DependentAgeTierSchema,
  DepRefSchema,
} from '../primitives.js';

/** Canonical non-PII dependent relationship categories. */
export const DEPENDENT_RELATIONSHIP_CODES = [
  'CHILD',
  'STEPCHILD',
  'FOSTER_CHILD',
  'SIBLING',
  'PARENT',
  'GRANDCHILD',
  'OTHER_QUALIFYING_RELATIVE',
] as const;

/** Strict zero-PII Dependent record anchored via `dep_ref`. */
export const DependentSchema = z
  .object({
    dep_ref: DepRefSchema,
    relationshipCd: z.enum(DEPENDENT_RELATIONSHIP_CODES),
    ageTierTaxYearEnd: DependentAgeTierSchema,
    monthsLivedInHome: z.int().min(0).max(12).default(12),
    usCitizenOrResidentInd: z.boolean().default(true),
    hasValidWorkSsnInd: z.boolean().default(true),
    providedOwnHalfSupportInd: z.boolean().default(false),
    fullTimeStudentInd: z.boolean().default(false),
    permanentlyAndTotallyDisabledInd: z.boolean().default(false),
  })
  .strict();

export type DependentRelationshipCd = (typeof DEPENDENT_RELATIONSHIP_CODES)[number];
export type Dependent = z.infer<typeof DependentSchema>;
