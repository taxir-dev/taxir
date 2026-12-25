import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;

export function isPdftoppmAvailable(): boolean {
  const probe = spawnSync('pdftoppm', ['-v'], { encoding: 'utf8' });
  return probe.error === undefined && (probe.status === 0 || probe.status === 99);
}

export function getPdftoppmVersion(): string | undefined {
  const probe = spawnSync('pdftoppm', ['-v'], { encoding: 'utf8' });
  if (probe.error !== undefined) {
    return undefined;
  }
  const combined = `${probe.stderr ?? ''}\n${probe.stdout ?? ''}`.trim();
  const match = combined.match(/pdftoppm version\s+([^\s\r\n]+)/i);
  return match?.[1] ?? (combined.split(/\r?\n/)[0]?.trim() || undefined);
}

export interface RasterizePdfOptions {
  readonly dpi?: number;
  readonly firstPage?: number;
  readonly lastPage?: number;
}

function parsePageIndex(fileName: string): number {
  const match = /^page-(\d+)\.png$/.exec(fileName);
  if (!match) {
    return Number.MAX_SAFE_INTEGER;
  }
  return Number.parseInt(match[1] ?? '0', 10);
}

export async function rasterizePdfToPngs(
  pdfBytes: Uint8Array,
  options: RasterizePdfOptions = {},
): Promise<Uint8Array[]> {
  const dpi = options.dpi ?? 150;
  const workDir = await mkdtemp(join(tmpdir(), 'taxir-pdf-visual-'));
  try {
    const pdfPath = join(workDir, 'input.pdf');
    const outPrefix = join(workDir, 'page');
    await writeFile(pdfPath, pdfBytes);

    const args = ['-png', '-r', String(dpi)];
    if (options.firstPage !== undefined) {
      args.push('-f', String(options.firstPage));
    }
    if (options.lastPage !== undefined) {
      args.push('-l', String(options.lastPage));
    }
    args.push(pdfPath, outPrefix);

    const run = spawnSync('pdftoppm', args, {
      encoding: 'utf8',
    });
    if (run.error) {
      throw run.error;
    }
    if (run.status !== 0) {
      throw new Error(`pdftoppm exited with code ${run.status}: ${run.stderr}`);
    }

    const files = (await readdir(workDir))
      .filter((name) => /^page-\d+\.png$/.test(name))
      .sort((a, b) => parsePageIndex(a) - parsePageIndex(b));

    if (files.length === 0) {
      throw new Error(
        `pdftoppm produced zero PNG pages (args=${JSON.stringify(args)}, stderr=${run.stderr?.trim() ?? ''})`,
      );
    }

    return Promise.all(files.map(async (f) => new Uint8Array(await readFile(join(workDir, f)))));
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

export interface DecodedPng {
  readonly width: number;
  readonly height: number;
  readonly channels: number;
  readonly pixels: Uint8Array;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodeRgbPng(pngBytes: Uint8Array): DecodedPng {
  if (pngBytes.length < 33) {
    throw new Error(`Invalid PNG buffer: length ${pngBytes.length} is too short`);
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (pngBytes[i] !== PNG_SIGNATURE[i]) {
      throw new Error(`Invalid PNG signature at byte ${i}`);
    }
  }

  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  let offset = 8; // Skip 8-byte PNG signature
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let interlace = -1;
  let sawIhdr = false;
  const idatChunks: Uint8Array[] = [];

  while (offset + 8 <= pngBytes.length) {
    const length = view.getUint32(offset);
    const type = Buffer.from(pngBytes.subarray(offset + 4, offset + 8)).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > pngBytes.length) {
      throw new Error(`Truncated PNG chunk "${type}" at offset ${offset}`);
    }

    if (type === 'IHDR') {
      width = view.getUint32(dataStart);
      height = view.getUint32(dataStart + 4);
      bitDepth = pngBytes[dataStart + 8] ?? 0;
      colorType = pngBytes[dataStart + 9] ?? -1;
      interlace = pngBytes[dataStart + 12] ?? -1;
      sawIhdr = true;
    } else if (type === 'IDAT') {
      idatChunks.push(pngBytes.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4; // Skip CRC
  }

  if (!sawIhdr || width <= 0 || height <= 0) {
    throw new Error(`Invalid PNG IHDR metadata (width=${width}, height=${height})`);
  }
  if (bitDepth !== 8) {
    throw new Error(`Unsupported PNG bitDepth=${bitDepth} (only 8-bit PNGs are supported)`);
  }
  if (interlace !== 0) {
    throw new Error(`Unsupported PNG interlace=${interlace} (only non-interlaced PNGs are supported)`);
  }

  let channels: number;
  switch (colorType) {
    case 0:
      channels = 1;
      break;
    case 2:
      channels = 3;
      break;
    case 4:
      channels = 2;
      break;
    case 6:
      channels = 4;
      break;
    default:
      throw new Error(`Unsupported PNG colorType=${colorType} (expected 0, 2, 4, or 6)`);
  }

  const compressed = Buffer.concat(idatChunks);
  const raw = new Uint8Array(inflateSync(compressed));
  const stride = width * channels;
  const expectedRawLength = height * (stride + 1);
  if (raw.length < expectedRawLength) {
    throw new Error(
      `Truncated PNG scanline data: got ${raw.length} bytes, expected at least ${expectedRawLength} (${width}x${height}, channels=${channels})`,
    );
  }
  const pixels = new Uint8Array(height * stride);

  for (let row = 0; row < height; row += 1) {
    const filterType = raw[row * (stride + 1)]!;
    if (filterType < 0 || filterType > 4) {
      throw new Error(`Unsupported PNG filterType=${filterType} at row ${row} (expected 0..4)`);
    }
    const srcOffset = row * (stride + 1) + 1;
    const dstOffset = row * stride;

    for (let x = 0; x < stride; x += 1) {
      const val = raw[srcOffset + x]!;
      const a = x >= channels ? (pixels[dstOffset + x - channels] ?? 0) : 0;
      const b = row > 0 ? (pixels[dstOffset - stride + x] ?? 0) : 0;
      const c = row > 0 && x >= channels ? (pixels[dstOffset - stride + x - channels] ?? 0) : 0;

      let recon = val;
      if (filterType === 1) recon = (val + a) & 0xff;
      else if (filterType === 2) recon = (val + b) & 0xff;
      else if (filterType === 3) recon = (val + Math.floor((a + b) / 2)) & 0xff;
      else if (filterType === 4) recon = (val + paethPredictor(a, b, c)) & 0xff;

      pixels[dstOffset + x] = recon;
    }
  }

  return { width, height, channels, pixels };
}

export interface PngDiffReport {
  readonly diffRatio: number;
  readonly diffPixels: number;
  readonly highContrastDiffPixels: number;
  readonly totalPixels: number;
  readonly maxChannelDelta: number;
  readonly dimensionMismatch: boolean;
  readonly actualWidth: number;
  readonly actualHeight: number;
  readonly expectedWidth: number;
  readonly expectedHeight: number;
}

export function comparePngBuffers(
  pngA: Uint8Array,
  pngB: Uint8Array,
  options: { readonly channelTolerance?: number; readonly highContrastThreshold?: number } = {},
): PngDiffReport {
  const channelTolerance = options.channelTolerance ?? 2;
  const highContrastThreshold = options.highContrastThreshold ?? 32;
  const a = decodeRgbPng(pngA);
  const b = decodeRgbPng(pngB);
  const totalPixels = Math.max(a.width * a.height, b.width * b.height);

  if (a.width !== b.width || a.height !== b.height || a.channels !== b.channels) {
    return {
      diffRatio: 1,
      diffPixels: totalPixels,
      highContrastDiffPixels: totalPixels,
      totalPixels,
      maxChannelDelta: 255,
      dimensionMismatch: true,
      actualWidth: a.width,
      actualHeight: a.height,
      expectedWidth: b.width,
      expectedHeight: b.height,
    };
  }

  let diffPixels = 0;
  let highContrastDiffPixels = 0;
  let maxChannelDelta = 0;
  for (let p = 0; p < totalPixels; p += 1) {
    const base = p * a.channels;
    let differs = false;
    let highContrast = false;
    for (let ch = 0; ch < a.channels; ch += 1) {
      const delta = Math.abs((a.pixels[base + ch] ?? 0) - (b.pixels[base + ch] ?? 0));
      if (delta > maxChannelDelta) {
        maxChannelDelta = delta;
      }
      if (delta > channelTolerance) {
        differs = true;
      }
      if (delta > highContrastThreshold) {
        highContrast = true;
      }
    }
    if (differs) {
      diffPixels += 1;
    }
    if (highContrast) {
      highContrastDiffPixels += 1;
    }
  }

  return {
    diffRatio: totalPixels === 0 ? 0 : diffPixels / totalPixels,
    diffPixels,
    highContrastDiffPixels,
    totalPixels,
    maxChannelDelta,
    dimensionMismatch: false,
    actualWidth: a.width,
    actualHeight: a.height,
    expectedWidth: b.width,
    expectedHeight: b.height,
  };
}

export function computePngPixelDiffRatio(pngA: Uint8Array, pngB: Uint8Array): number {
  return comparePngBuffers(pngA, pngB).diffRatio;
}

export interface PdfRectInkOptions {
  readonly dpi?: number;
  readonly pageHeightPt?: number;
  readonly insetPx?: number;
  readonly darkLumaThreshold?: number;
}

/**
 * Computes the fraction of dark ink pixels strictly inside a PDF-coordinate rectangle
 * `[x, y, width, height]` (in bottom-left PDF points, default US Letter 792pt height).
 * Useful for proving visually that a specific `8x8pt` checkbox interior contains a
 * rendered checkmark glyph (`> 0.10`) while inactive boxes remain blank (`< 0.01`).
 */
export function computeDarkPixelRatioInPdfRect(
  pngBytes: Uint8Array,
  pdfRectPt: readonly [x: number, y: number, width: number, height: number],
  options: PdfRectInkOptions = {},
): number {
  const dpi = options.dpi ?? 150;
  const pageHeightPt = options.pageHeightPt ?? 792;
  const insetPx = options.insetPx ?? 3;
  const darkLumaThreshold = options.darkLumaThreshold ?? 200;

  const decoded = decodeRgbPng(pngBytes);
  const [xPt, yPt, wPt, hPt] = pdfRectPt;

  const rawX = Math.floor((xPt / 72) * dpi) + insetPx;
  const rawY = Math.floor(((pageHeightPt - (yPt + hPt)) / 72) * dpi) + insetPx;
  const rawW = Math.max(1, Math.ceil((wPt / 72) * dpi) - 2 * insetPx);
  const rawH = Math.max(1, Math.ceil((hPt / 72) * dpi) - 2 * insetPx);

  const startX = Math.max(0, Math.min(decoded.width - 1, rawX));
  const startY = Math.max(0, Math.min(decoded.height - 1, rawY));
  const endX = Math.max(startX + 1, Math.min(decoded.width, rawX + rawW));
  const endY = Math.max(startY + 1, Math.min(decoded.height, rawY + rawH));

  let darkCount = 0;
  let totalCount = 0;

  for (let py = startY; py < endY; py += 1) {
    for (let px = startX; px < endX; px += 1) {
      const idx = (py * decoded.width + px) * decoded.channels;
      let luma: number;
      if (decoded.channels >= 3) {
        const r = decoded.pixels[idx] ?? 255;
        const g = decoded.pixels[idx + 1] ?? 255;
        const b = decoded.pixels[idx + 2] ?? 255;
        luma = 0.299 * r + 0.587 * g + 0.114 * b;
      } else {
        luma = decoded.pixels[idx] ?? 255;
      }
      if (luma < darkLumaThreshold) {
        darkCount += 1;
      }
      totalCount += 1;
    }
  }

  return totalCount === 0 ? 0 : darkCount / totalCount;
}
