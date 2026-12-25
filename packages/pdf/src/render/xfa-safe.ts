import { cents as makeCents, roundCentsToDollars } from '@taxir/core';
import {
  PDFDict,
  PDFDocument,
  PDFFont,
  PDFForm,
  PDFName,
  PDFTextField,
  StandardFonts,
  TextAlignment,
} from 'pdf-lib';

export interface XfaSafePdfHandle {
  readonly pdfDoc: PDFDocument;
  readonly form: PDFForm;
  readonly font: PDFFont;
  readonly hadXfa: boolean;
}

export interface LoadXfaSafePdfOptions {
  readonly font?: StandardFonts;
}

export interface FormatWholeDollarsOptions {
  readonly blankIfZero?: boolean;
  readonly negativeStyle?: 'parens' | 'minus';
}

export interface DollarFieldOptions extends FormatWholeDollarsOptions {
  readonly fontSize?: number;
}

export interface TextFieldOptions {
  readonly alignment?: TextAlignment;
  readonly fontSize?: number;
  readonly allowUncombOnOverflow?: boolean;
}

export interface CheckboxFieldOptions {
  readonly onValue?: string;
}

export interface TextWidthOverflowCheckOptions {
  readonly defaultFontSize?: number;
  readonly horizontalPaddingPt?: number;
}

export interface FinalizeXfaSafeFormOptions extends TextWidthOverflowCheckOptions {
  readonly checkOverflow?: boolean;
}

export interface TextWidthOverflowViolation {
  readonly fieldName: string;
  readonly widgetIndex: number;
  readonly value: string;
  readonly fontSize: number;
  readonly textWidthPt: number;
  readonly availableWidthPt: number;
  readonly rectWidthPt: number;
}

export class PdfTextOverflowError extends Error {
  readonly violations: readonly TextWidthOverflowViolation[];

  constructor(violations: readonly TextWidthOverflowViolation[]) {
    const preview = violations
      .slice(0, 5)
      .map(
        (v) =>
          `${v.fieldName}[widget ${v.widgetIndex}] (${v.textWidthPt.toFixed(2)}pt > ${v.availableWidthPt.toFixed(2)}pt for "${v.value}")`,
      )
      .join('; ');
    super(`PDF text width overflow detected in ${violations.length} widget(s): ${preview}`);
    this.name = 'PdfTextOverflowError';
    this.violations = violations;
  }
}

/**
 * Inspects the raw AcroForm dictionary for `/XFA` without triggering `pdf-lib`'s
 * implicit XFA-removal console warning inside `pdfDoc.getForm()`.
 */
export function hasRawXfa(pdfDoc: PDFDocument): boolean {
  const acroForm = pdfDoc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  return Boolean(acroForm?.has(PDFName.of('XFA')));
}

/**
 * Loads a PDF template with `ignoreEncryption: true`, strips any embedded Adobe XFA
 * subforms (`form.deleteXFA()`), and embeds a deterministic standard font.
 */
export async function loadXfaSafePdf(
  templateBytes: Uint8Array,
  options: LoadXfaSafePdfOptions = {},
): Promise<XfaSafePdfHandle> {
  const pdfDoc = await PDFDocument.load(templateBytes, { ignoreEncryption: true });
  const acroForm = pdfDoc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  const hadXfa = Boolean(acroForm?.has(PDFName.of('XFA')));

  if (acroForm && hadXfa) {
    acroForm.delete(PDFName.of('XFA'));
  }

  const form = pdfDoc.getForm();
  if (form.hasXFA()) {
    form.deleteXFA();
  }

  const font = await pdfDoc.embedFont(options.font ?? StandardFonts.Helvetica);

  return {
    pdfDoc,
    form,
    font,
    hadXfa,
  };
}

/**
 * Applies IRS `HALF_UP` whole-dollar rounding to an integer-cent amount.
 */
export function centsToWholeDollars(value: number): number {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`Expected safe integer cents amount, received ${String(value)}`);
  }
  return roundCentsToDollars(makeCents(value));
}

/**
 * Formats an integer whole-dollar amount deterministically without locale-dependent
 * `toLocaleString()` behavior (e.g., `85432 -> "85,432"`, `-3000 -> "(3,000)"`).
 */
export function formatWholeDollars(
  amountDollars: number,
  options: FormatWholeDollarsOptions = {},
): string {
  if (!Number.isSafeInteger(amountDollars)) {
    throw new RangeError(`Expected safe integer whole dollars, received ${String(amountDollars)}`);
  }
  if (amountDollars === 0 && options.blankIfZero) {
    return '';
  }

  const negative = amountDollars < 0;
  const digits = Math.abs(amountDollars).toString(10);
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

  if (!negative) {
    return grouped;
  }
  return options.negativeStyle === 'minus' ? `-${grouped}` : `(${grouped})`;
}

/**
 * Sets a monetary AcroForm text field as right-aligned whole dollars.
 */
export function setRightAlignedDollarField(
  form: PDFForm,
  fieldName: string,
  amountDollars: number,
  options: DollarFieldOptions = {},
): string {
  const formatted = formatWholeDollars(amountDollars, options);
  const field = form.getTextField(fieldName);
  field.setAlignment(TextAlignment.Right);
  field.setFontSize(options.fontSize ?? 9);
  field.setText(formatted);
  return formatted;
}

/**
 * Sets an AcroForm text field value, optionally disabling combing/maxLength when
 * injecting non-PII placeholders (e.g., `"[ENTER AT FILING]"`) into fixed-comb boxes.
 */
export function setTextFieldValue(
  form: PDFForm,
  fieldName: string,
  text: string,
  options: TextFieldOptions = {},
): void {
  const field = form.getTextField(fieldName);
  const maxLength = field.getMaxLength();
  if (maxLength !== undefined && text.length > maxLength) {
    if (options.allowUncombOnOverflow !== false) {
      if (field.isCombed()) {
        field.disableCombing();
      }
      field.setMaxLength(undefined);
    } else {
      throw new RangeError(
        `Text length ${text.length} exceeds maxLength ${maxLength} on field "${fieldName}"`,
      );
    }
  }

  field.setAlignment(options.alignment ?? TextAlignment.Left);
  field.setFontSize(options.fontSize ?? 8);
  field.setText(text);
}

/**
 * Deterministically toggles an AcroForm checkbox via `.check()` or `.uncheck()`.
 * When `options.onValue` is supplied, validates at runtime that the checkbox exposes
 * the expected `/AP /N` on-state name and safely handles multi-widget checkboxes
 * (bypassing `pdf-lib`'s `widgets[0]`-only `PDFAcroCheckBox.setValue` constraint
 * without clobbering already-selected sibling widgets).
 */
export function setCheckboxValue(
  form: PDFForm,
  fieldName: string,
  checked: boolean,
  options?: CheckboxFieldOptions,
): void {
  const checkBox = form.getCheckBox(fieldName);
  const expectedOnValue = options?.onValue;

  if (expectedOnValue === undefined) {
    if (checked) {
      checkBox.check();
    } else {
      checkBox.uncheck();
    }
    return;
  }

  const targetName = PDFName.of(expectedOnValue);
  const widgets = checkBox.acroField.getWidgets();
  const hasMatchingWidget = widgets.some((widget) => widget.getOnValue() === targetName);
  if (!hasMatchingWidget) {
    const discovered = widgets
      .map((widget) => widget.getOnValue()?.decodeText() ?? '(none)')
      .join(', ');
    throw new Error(
      `Checkbox "${fieldName}" does not expose expected onValue "${expectedOnValue}" (found: [${discovered}])`,
    );
  }

  if (widgets.length <= 1) {
    if (checked) {
      checkBox.check();
    } else {
      checkBox.uncheck();
    }
    return;
  }

  // Multi-widget checkbox: manage `/V` and per-widget `/AS` directly so non-first
  // widgets can be selected and unchecking a sibling never clears an active sibling.
  const offName = PDFName.of('Off');
  if (checked) {
    checkBox.acroField.dict.set(PDFName.of('V'), targetName);
    for (const widget of widgets) {
      widget.setAppearanceState(widget.getOnValue() === targetName ? targetName : offName);
    }
    form.markFieldAsDirty(checkBox.ref);
  } else if (checkBox.acroField.getValue() === targetName) {
    checkBox.uncheck();
  }
}

function resolveFieldFontSize(field: PDFTextField, fallbackFontSize: number): number {
  const da = field.acroField.getDefaultAppearance();
  if (!da) return fallbackFontSize;

  let lastSize: number | undefined;
  const tfRe = /\b([\d.]+)\s+Tf\b/g;
  let match: RegExpExecArray | null;
  while ((match = tfRe.exec(da)) !== null) {
    const parsed = Number.parseFloat(match[1] ?? '');
    if (Number.isFinite(parsed) && parsed > 0) {
      lastSize = parsed;
    }
  }
  return lastSize ?? fallbackFontSize;
}

/**
 * Verifies pre-flatten that every filled `PDFTextField` widget fits within its bounding box.
 */
export function checkWidgetTextWidthOverflows(
  form: PDFForm,
  font: PDFFont,
  options: TextWidthOverflowCheckOptions = {},
): TextWidthOverflowViolation[] {
  const defaultFontSize = options.defaultFontSize ?? 9;
  const horizontalPaddingPt = options.horizontalPaddingPt ?? 2;
  const violations: TextWidthOverflowViolation[] = [];

  for (const field of form.getFields()) {
    if (!(field instanceof PDFTextField)) continue;
    const value = field.getText();
    if (!value) continue;

    const fontSize = resolveFieldFontSize(field, defaultFontSize);
    const lines = value.split(/\r?\n/);
    const maxLineWidth = lines.reduce(
      (max, line) => Math.max(max, font.widthOfTextAtSize(line, fontSize)),
      0,
    );

    const widgets = field.acroField.getWidgets();
    widgets.forEach((widget, widgetIndex) => {
      const rect = widget.getRectangle();
      const availableWidthPt = Math.max(0, rect.width - 2 * horizontalPaddingPt);
      if (maxLineWidth > availableWidthPt) {
        violations.push({
          fieldName: field.getName(),
          widgetIndex,
          value,
          fontSize,
          textWidthPt: Math.round(maxLineWidth * 100) / 100,
          availableWidthPt: Math.round(availableWidthPt * 100) / 100,
          rectWidthPt: Math.round(rect.width * 100) / 100,
        });
      }
    });
  }

  return violations;
}

/**
 * Throws `PdfTextOverflowError` if any filled widget text exceeds its bounding box width.
 */
export function assertNoWidgetTextWidthOverflows(
  form: PDFForm,
  font: PDFFont,
  options: TextWidthOverflowCheckOptions = {},
): void {
  const violations = checkWidgetTextWidthOverflows(form, font, options);
  if (violations.length > 0) {
    throw new PdfTextOverflowError(violations);
  }
}

/**
 * Checks widget text-width bounds, regenerates appearances with `font`, and flattens
 * the AcroForm irreversibly into static page content streams.
 */
export function finalizeXfaSafeForm(
  form: PDFForm,
  font: PDFFont,
  options: FinalizeXfaSafeFormOptions = {},
): TextWidthOverflowViolation[] {
  const violations = checkWidgetTextWidthOverflows(form, font, options);
  if (options.checkOverflow !== false && violations.length > 0) {
    throw new PdfTextOverflowError(violations);
  }

  form.updateFieldAppearances(font);
  form.flatten({ updateFieldAppearances: false });
  return violations;
}
