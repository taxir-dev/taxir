// @taxir/pdf — Fast in-memory pdf-lib Form 1040 AcroForm filler
import { TAX_YEAR } from '@taxir/core';

export const PDF_TAX_YEAR = TAX_YEAR;

export {
  PdfTextOverflowError,
  assertNoWidgetTextWidthOverflows,
  centsToWholeDollars,
  checkWidgetTextWidthOverflows,
  finalizeXfaSafeForm,
  formatWholeDollars,
  hasRawXfa,
  loadXfaSafePdf,
  setCheckboxValue,
  setRightAlignedDollarField,
  setTextFieldValue,
  type CheckboxFieldOptions,
  type DollarFieldOptions,
  type FinalizeXfaSafeFormOptions,
  type FormatWholeDollarsOptions,
  type LoadXfaSafePdfOptions,
  type TextFieldOptions,
  type TextWidthOverflowCheckOptions,
  type TextWidthOverflowViolation,
  type XfaSafePdfHandle,
} from './render/xfa-safe.js';

export {
  DEFAULT_DRAFT_WATERMARK_TEXT,
  applyDraftWatermark,
  type WatermarkOptions,
} from './render/watermark.js';

export {
  DEFAULT_IDENTITY_SLOT_PLACEHOLDER,
  resolveSlotOverlay,
  type AcroFormBoxId,
  type AcroFormSlotOverlay,
  type Form1040SlotId,
  type PdfRenderMode,
  type RenderPdfOptions,
  type ResolvedSlotValue,
  type SlotDefinition,
} from './render/slot-overlay.js';

export {
  PdfAssembler,
  renderOverflowStatements,
  type AssembledPdfResult,
  type OverflowRenderOptions,
  type OverflowTableColumn,
  type OverflowTableSpec,
  type RenderedFormPart,
} from './render/assembler.js';

export {
  ALL_F1040_2025_MAPPED_FIELDS,
  F1040_2025_CHECKBOXES,
  F1040_2025_FILING_STATUS_CHECKBOXES,
  F1040_2025_FILING_STATUS_ON_VALUES,
  F1040_2025_LINES,
  F1040_2025_SLOTS,
  F1040_2025_TEMPLATE_META,
  type MappedFieldSpec,
} from './templates/f1040-2025-field-map.js';

export {
  loadPinnedForm1040Manifest2025,
  loadPinnedForm1040Template2025,
  renderForm1040Pdf,
  verifyTemplateSha256,
  type Form1040FilingStatus,
  type Form1040Tier0PdfInput,
  type PinnedTemplateManifest,
  type PinnedTemplateManifestEntry,
  type RenderForm1040Result,
} from './forms/f1040.js';

export {
  FORM_8949_EXCEPTION_STATEMENT_FILENAME,
  buildForm8949ExceptionStatementSpecs,
  renderForm8949ExceptionStatementPdf,
  type Form8949ExceptionStatementOptions,
  type RenderedForm8949ExceptionStatement,
} from './statements/f8949-exception-statement.js';

export {
  SCHEDULE_B_DIRECT_ROW_LIMIT,
  SCHEDULE_C_PART_V_DIRECT_ROW_LIMIT,
  buildScheduleBOverflowSpecs,
  buildScheduleCPartVOverflowSpecs,
  buildScheduleAOverflowSpecs,
  buildEsppReconciliationSpecs,
  renderTier1SupportingStatementsPdf,
  type ScheduleBPayerStatementRow,
  type ScheduleCOtherExpenseLineItem,
  type ScheduleCPartVStatementInput,
  type ScheduleASupportingRow,
  type ScheduleASupportingSectionInput,
  type Tier1SupportingStatementsInput,
  type Tier1SupportingStatementsOptions,
  type RenderedTier1SupportingStatements,
} from './forms/tier1-statements.js';

export {
  SCHEDULE_E_DIRECT_PROPERTY_LIMIT,
  SCHEDULE_E_OVERFLOW_STATEMENT_FILENAME,
  buildScheduleEOverflowSpecs,
  renderScheduleEStatementPdf,
  type BuildScheduleEOverflowSpecsParams,
  type ScheduleEOverflowStatementInput,
  type ScheduleEStatementOptions,
  type RenderedScheduleEStatement,
} from './forms/schedule-e-statement.js';
