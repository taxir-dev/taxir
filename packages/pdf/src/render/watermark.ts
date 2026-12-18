import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';

export const DEFAULT_DRAFT_WATERMARK_TEXT = 'DRAFT — DO NOT FILE';

export interface WatermarkOptions {
  readonly text?: string;
  readonly opacity?: number;
  readonly angleDegrees?: number;
  readonly fontSize?: number;
  readonly colorRgb?: readonly [number, number, number];
}

/**
 * Draws a centered, diagonal, semi-transparent watermark across every page of `pdfDoc`.
 * Must be called AFTER `form.flatten()` so the watermark sits cleanly over flattened fields.
 */
export async function applyDraftWatermark(
  pdfDoc: PDFDocument,
  options: WatermarkOptions = {},
): Promise<void> {
  const text = (options.text ?? DEFAULT_DRAFT_WATERMARK_TEXT).trim();
  if (!text) return;

  const opacity = options.opacity ?? 0.18;
  const angleDegrees = options.angleDegrees ?? 45;
  const [r, g, b] = options.colorRgb ?? [0.75, 0.12, 0.12];
  const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const rad = (angleDegrees * Math.PI) / 180;

  for (const page of pdfDoc.getPages()) {
    const pageWidth = page.getWidth();
    const pageHeight = page.getHeight();
    const diagonal = Math.hypot(pageWidth, pageHeight);

    let fontSize = options.fontSize ?? 54;
    if (options.fontSize === undefined) {
      const unitWidth = font.widthOfTextAtSize(text, 1);
      if (unitWidth > 0) {
        fontSize = Math.min(54, Math.max(18, (diagonal * 0.72) / unitWidth));
      }
    }

    const textWidth = font.widthOfTextAtSize(text, fontSize);
    const textHeight = font.heightAtSize(fontSize);

    // Center the rotated text bounding box at (pageWidth / 2, pageHeight / 2)
    const x =
      pageWidth / 2 - (textWidth / 2) * Math.cos(rad) + (textHeight / 2) * Math.sin(rad);
    const y =
      pageHeight / 2 - (textWidth / 2) * Math.sin(rad) - (textHeight / 2) * Math.cos(rad);

    page.drawText(text, {
      x,
      y,
      size: fontSize,
      font,
      color: rgb(r, g, b),
      opacity,
      rotate: degrees(angleDegrees),
    });
  }
}
