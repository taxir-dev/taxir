export const DEFAULT_IDENTITY_SLOT_PLACEHOLDER = '[ENTER AT FILING]';

/**
 * Strictly zero-identity structural slot keys for Form 1040 header and deposit boxes.
 * External transmitters hydrate these slots strictly in RAM at filing time.
 */
export type Form1040SlotId =
  | 'f1040.header.slot_primary_name'
  | 'f1040.header.slot_primary_surname'
  | 'f1040.header.slot_primary_id'
  | 'f1040.header.slot_spouse_name'
  | 'f1040.header.slot_spouse_surname'
  | 'f1040.header.slot_spouse_id'
  | 'f1040.header.slot_residence_line1'
  | 'f1040.header.slot_residence_unit'
  | 'f1040.header.slot_residence_city'
  | 'f1040.header.slot_residence_state'
  | 'f1040.header.slot_residence_postal'
  | 'f1040.header.slot_foreign_country'
  | 'f1040.header.slot_foreign_region'
  | 'f1040.header.slot_foreign_postal'
  | 'f1040.header.slot_mfs_spouse_name'
  | 'f1040.header.slot_qualifying_child_name'
  | 'f1040.refund.slot_deposit_transit'
  | 'f1040.refund.slot_deposit_acct';

export type AcroFormBoxId = Form1040SlotId | `${string}.slot_${string}`;

export type PdfRenderMode = 'draft_watermarked' | 'clean_flattened';

export type AcroFormSlotOverlay = Readonly<Partial<Record<AcroFormBoxId, string>>>;

export interface RenderPdfOptions {
  readonly mode: PdfRenderMode;
  readonly watermarkText?: string;
  /**
   * Optional opaque text overlay for header/identity boxes.
   * Defaults to `"[ENTER AT FILING]"` for active identity slots when omitted.
   * Zero PII types exist in `@taxir/pdf`.
   */
  readonly slotOverlay?: AcroFormSlotOverlay;
  readonly defaultSlotPlaceholder?: string;
  readonly templateBytes?: Uint8Array;
}

export interface SlotDefinition {
  readonly boxId: AcroFormBoxId;
  readonly fieldName: string;
  readonly defaultPlaceholderWhenOmitted: boolean;
}

export interface ResolvedSlotValue {
  readonly boxId: AcroFormBoxId;
  readonly fieldName: string;
  readonly value: string;
}

/**
 * Resolves opaque slot values without introducing any PII fields or types.
 * Explicit `slotOverlay[boxId]` (including `""` to suppress placeholder) takes precedence;
 * omitted active slots receive `defaultPlaceholder` (`"[ENTER AT FILING]"`).
 */
export function resolveSlotOverlay(
  slots: readonly SlotDefinition[],
  slotOverlay?: AcroFormSlotOverlay,
  defaultPlaceholder: string = DEFAULT_IDENTITY_SLOT_PLACEHOLDER,
): ResolvedSlotValue[] {
  const resolved: ResolvedSlotValue[] = [];

  for (const slot of slots) {
    const hasExplicit =
      slotOverlay !== undefined && Object.prototype.hasOwnProperty.call(slotOverlay, slot.boxId);
    const explicitValue = hasExplicit ? slotOverlay?.[slot.boxId] : undefined;

    if (explicitValue !== undefined) {
      if (explicitValue.length > 0) {
        resolved.push({
          boxId: slot.boxId,
          fieldName: slot.fieldName,
          value: explicitValue,
        });
      }
      continue;
    }

    if (slot.defaultPlaceholderWhenOmitted && defaultPlaceholder.length > 0) {
      resolved.push({
        boxId: slot.boxId,
        fieldName: slot.fieldName,
        value: defaultPlaceholder,
      });
    }
  }

  return resolved;
}
