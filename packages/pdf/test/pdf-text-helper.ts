import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  decodePDFRawStream,
} from 'pdf-lib';

const WINANSI_HIGH_MAP: Record<number, string> = {
  0x80: '\u20AC',
  0x82: '\u201A',
  0x83: '\u0192',
  0x84: '\u201E',
  0x85: '\u2026',
  0x86: '\u2020',
  0x87: '\u2021',
  0x88: '\u02C6',
  0x89: '\u2030',
  0x8a: '\u0160',
  0x8b: '\u2039',
  0x8c: '\u0152',
  0x8e: '\u017D',
  0x91: '\u2018',
  0x92: '\u2019',
  0x93: '\u201C',
  0x94: '\u201D',
  0x95: '\u2022',
  0x96: '\u2013',
  0x97: '\u2014',
  0x98: '\u02DC',
  0x99: '\u2122',
  0x9a: '\u0161',
  0x9b: '\u203A',
  0x9c: '\u0153',
  0x9e: '\u017E',
  0x9f: '\u0178',
};

function decodeWinAnsiBytes(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    if (byte >= 0x80 && byte <= 0x9f && WINANSI_HIGH_MAP[byte]) {
      out += WINANSI_HIGH_MAP[byte];
    } else {
      out += String.fromCharCode(byte);
    }
  }
  return out;
}

function extractStringsFromContentStream(streamText: string): string[] {
  const results: string[] = [];
  const tokenRe = /<([0-9A-Fa-f\s]+)>\s*(?:Tj|'|")|\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(streamText)) !== null) {
    if (match[1] !== undefined) {
      const hex = match[1].replace(/\s+/g, '');
      const bytes = new Uint8Array(Math.floor(hex.length / 2));
      for (let i = 0; i < bytes.length; i += 1) {
        bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      }
      results.push(decodeWinAnsiBytes(bytes));
    } else if (match[2] !== undefined) {
      results.push(
        match[2].replace(/\\([()\\nrtbf])/g, (_all, esc: string) => {
          switch (esc) {
            case 'n':
              return '\n';
            case 'r':
              return '\r';
            case 't':
              return '\t';
            default:
              return esc;
          }
        }),
      );
    }
  }
  return results;
}

function collectStreamTexts(
  pdfDoc: PDFDocument,
  dict: PDFDict,
  visited = new Set<object>(),
): string[] {
  if (visited.has(dict)) return [];
  visited.add(dict);

  const chunks: string[] = [];
  const resources = dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
  const xObjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  if (xObjects) {
    for (const [, valRef] of xObjects.entries()) {
      const obj = pdfDoc.context.lookup(valRef);
      if (obj instanceof PDFRawStream) {
        const subType = obj.dict.lookup(PDFName.of('Subtype'));
        if (subType === PDFName.of('Form')) {
          const decoded = Buffer.from(decodePDFRawStream(obj).decode()).toString('latin1');
          chunks.push(...extractStringsFromContentStream(decoded));
          chunks.push(...collectStreamTexts(pdfDoc, obj.dict, visited));
        }
      }
    }
  }
  return chunks;
}

export async function extractPageTextTokens(
  pdfBytes: Uint8Array,
  pageIndex: number,
): Promise<string[]> {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const page = pdfDoc.getPage(pageIndex);
  const tokens: string[] = [];

  const contents = page.node.lookup(PDFName.of('Contents'));
  const streams: PDFRawStream[] = [];
  if (contents instanceof PDFRawStream) {
    streams.push(contents);
  } else if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i += 1) {
      const item = pdfDoc.context.lookup(contents.get(i));
      if (item instanceof PDFRawStream) {
        streams.push(item);
      }
    }
  }

  for (const stream of streams) {
    const raw = Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
    tokens.push(...extractStringsFromContentStream(raw));
  }

  tokens.push(...collectStreamTexts(pdfDoc, page.node));
  return tokens;
}
