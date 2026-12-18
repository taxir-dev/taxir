import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

export function isPdftoppmAvailable(): boolean {
  const probe = spawnSync('pdftoppm', ['-v'], { encoding: 'utf8' });
  return probe.error === undefined && (probe.status === 0 || probe.status === 99);
}

export async function rasterizePdfToPngs(
  pdfBytes: Uint8Array,
  options: { dpi?: number } = {},
): Promise<Uint8Array[]> {
  const dpi = options.dpi ?? 150;
  const workDir = await mkdtemp(join(tmpdir(), 'taxir-pdf-visual-'));
  try {
    const pdfPath = join(workDir, 'input.pdf');
    const outPrefix = join(workDir, 'page');
    await writeFile(pdfPath, pdfBytes);

    const run = spawnSync('pdftoppm', ['-png', '-r', String(dpi), pdfPath, outPrefix], {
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
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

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
  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  let offset = 8; // Skip 8-byte PNG signature
  let width = 0;
  let height = 0;
  let colorType = 2;
  const idatChunks: Uint8Array[] = [];

  while (offset + 8 <= pngBytes.length) {
    const length = view.getUint32(offset);
    const type = Buffer.from(pngBytes.subarray(offset + 4, offset + 8)).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;

    if (type === 'IHDR') {
      width = view.getUint32(dataStart);
      height = view.getUint32(dataStart + 4);
      colorType = pngBytes[dataStart + 9] ?? 2;
    } else if (type === 'IDAT') {
      idatChunks.push(pngBytes.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4; // Skip CRC
  }

  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 3;
  const compressed = Buffer.concat(idatChunks);
  const raw = new Uint8Array(inflateSync(compressed));
  const stride = width * channels;
  const pixels = new Uint8Array(height * stride);

  for (let row = 0; row < height; row += 1) {
    const filterType = raw[row * (stride + 1)] ?? 0;
    const srcOffset = row * (stride + 1) + 1;
    const dstOffset = row * stride;

    for (let x = 0; x < stride; x += 1) {
      const val = raw[srcOffset + x] ?? 0;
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

export function computePngPixelDiffRatio(pngA: Uint8Array, pngB: Uint8Array): number {
  const a = decodeRgbPng(pngA);
  const b = decodeRgbPng(pngB);
  if (a.width !== b.width || a.height !== b.height || a.channels !== b.channels) {
    return 1;
  }
  const totalPixels = a.width * a.height;
  let diffPixels = 0;
  for (let p = 0; p < totalPixels; p += 1) {
    const base = p * a.channels;
    let differs = false;
    for (let ch = 0; ch < a.channels; ch += 1) {
      if (Math.abs((a.pixels[base + ch] ?? 0) - (b.pixels[base + ch] ?? 0)) > 2) {
        differs = true;
        break;
      }
    }
    if (differs) diffPixels += 1;
  }
  return totalPixels === 0 ? 0 : diffPixels / totalPixels;
}
