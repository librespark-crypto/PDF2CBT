// =============================================================================
// PDF Text Extraction with Positions
// -----------------------------------------------------------------------------
// Extracts visible text from each page of a PDF (using the project's existing
// pdfjs-dist setup) and groups it into visual lines. Every character/item keeps
// its bounding box in PDF.js viewport point space (origin top-left, +y is down),
// matching the rest of the app's PdfCropperCoords.
// =============================================================================

import type { PDFDocumentProxy } from 'pdfjs-dist';
import { getPdfJs } from '../pdf/engine';

export type ExtractedChar = {
  l: number; // left (x)
  r: number; // right (x)
  t: number; // top (y, smaller = higher on page)
  b: number; // bottom (y, larger = lower on page)
  c: string; // text content
  baseline: number; // baseline y in viewport space (for line grouping)
};

export type ExtractedLine = {
  text: string; // chars joined left-to-right, no inserted spaces
  l: number;
  r: number;
  t: number;
  b: number;
  baseline: number;
  chars: ExtractedChar[];
  // Maps a string index in `text` back to the originating char (for match positioning).
  charIndexMap: ExtractedChar[];
};

export type ExtractedPage = {
  num: number; // 1-indexed
  w: number; // width at scale=1 (with rotation)
  h: number; // height at scale=1 (with rotation)
  lines: ExtractedLine[];
};

function buildLine(chars: ExtractedChar[]): ExtractedLine {
  const sorted = [...chars].sort((a, b) => a.l - b.l || a.baseline - b.baseline);
  let text = '';
  const indexToChar: ExtractedChar[] = [];
  let previous: ExtractedChar | undefined;
  for (const ch of sorted) {
    if (previous && ch.l - previous.r > 1.5 && !text.endsWith(' ') && !ch.c.startsWith(' ')) {
      indexToChar[text.length] = previous;
      text += ' ';
    }
    const start = text.length;
    text += ch.c;
    for (let i = 0; i < ch.c.length; i++) indexToChar[start + i] = ch;
    previous = ch;
  }
  const l = Math.min(...sorted.map((c) => c.l));
  const r = Math.max(...sorted.map((c) => c.r));
  const t = Math.min(...sorted.map((c) => c.t));
  const b = Math.max(...sorted.map((c) => c.b));
  const baseline = sorted[0]?.baseline ?? 0;
  return { text, l, r, t, b, baseline, chars: sorted, charIndexMap: indexToChar };
}

export async function extractPageText(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  rotation = 0,
  groupingRange = 8,
): Promise<ExtractedPage> {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1, rotation });
  const textContent = await page.getTextContent();
  const pdfjs = await getPdfJs();

  const extractedChars: ExtractedChar[] = [];

  for (const item of textContent.items) {
    if (!('str' in item) || !item.str) continue;
    const str = item.str;
    const tx = pdfjs.Util.transform(viewport.transform, item.transform) as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    const x = tx[4]; // left x in pdf points (scale=1)
    const baselineY = tx[5]; // y from top of viewport at scale=1

    const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(item.height) || 10;
    // PDF.js TextItem.width is already measured in viewport point units at
    // scale=1; multiplying by the font transform would apply the font size twice.
    const widthPt = item.width || str.length * fontHeight * 0.5;

    const left = x;
    const right = x + widthPt;
    const top = baselineY - fontHeight; // approximate cap height above baseline
    const bottom = baselineY + fontHeight * 0.2;

    extractedChars.push({
      l: left,
      r: right,
      t: top,
      b: bottom,
      c: str,
      baseline: baselineY,
    });
  }

  page.cleanup();

  extractedChars.sort((a, b) => a.baseline - b.baseline || a.l - b.l);
  const lineGroups: ExtractedChar[][] = [];
  const range = Math.max(0, groupingRange);
  for (const ch of extractedChars) {
    const lastGroup = lineGroups[lineGroups.length - 1];
    const baseline = lastGroup?.[0]?.baseline;
    if (lastGroup && baseline !== undefined && ch.baseline - baseline <= range) {
      lastGroup.push(ch);
    } else {
      lineGroups.push([ch]);
    }
  }
  // Top of page first (smaller baseline = higher on page).
  const lines = lineGroups.map(buildLine).sort((a, b) => a.baseline - b.baseline);

  return {
    num: pageNumber,
    w: viewport.width,
    h: viewport.height,
    lines,
  };
}
