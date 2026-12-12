'use client';

import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import type { PdfCropperCoords } from '../pdf2cbt/types';
import { withBasePath } from '../basePath';

let pdfjsLibPromise: Promise<typeof import('pdfjs-dist')> | null = null;

export async function getPdfJs(): Promise<typeof import('pdfjs-dist')> {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('pdfjs-dist').then((mod) => {
      // Dedicated local worker script copied into /public for 100% offline mobile support
      mod.GlobalWorkerOptions.workerSrc = withBasePath('/pdf.worker.min.mjs');
      return mod;
    });
  }
  return pdfjsLibPromise;
}

export async function openPdfFromBlob(
  blob: Blob,
  onProgress?: (loaded: number, total: number) => void,
): Promise<PDFDocumentProxy> {
  const pdfjs = await getPdfJs();
  const data = new Uint8Array(await blob.arrayBuffer());
  const loadingTask = pdfjs.getDocument({
    data,
    // Keep RAM usage tight on 3–4 GB Android devices
    disableAutoFetch: true,
    disableStream: false,
    useSystemFonts: true,
    maxImageSize: 4096 * 4096,
  });

  if (onProgress) {
    loadingTask.onProgress = (p: { loaded: number; total: number }) => {
      onProgress(p.loaded, p.total || data.byteLength);
    };
  }

  return loadingTask.promise;
}

export async function destroyPdfDoc(doc: PDFDocumentProxy | null | undefined): Promise<void> {
  if (!doc) return;
  try {
    await doc.cleanup();
  } catch {
    // ignore cleanup failure
  }
  const destroyable = doc as PDFDocumentProxy & { destroy?: () => Promise<void> };
  if (typeof destroyable.destroy === 'function') {
    await destroyable.destroy().catch(() => undefined);
  }
}

export async function getPdfPageCount(blob: Blob): Promise<number> {
  const doc = await openPdfFromBlob(blob);
  const count = doc.numPages;
  await destroyPdfDoc(doc);
  return count;
}

export function releaseCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  // Explicitly set 0x0 so Chrome Android frees underlying bitmap buffer immediately
  canvas.width = 0;
  canvas.height = 0;
}

export type RenderedPageInfo = {
  pageNumber: number;
  baseWidth: number; // width at scale=1 (with rotation)
  baseHeight: number; // height at scale=1 (with rotation)
  cssWidth: number;
  cssHeight: number;
  renderScale: number;
  rotation: number;
};

export async function renderPdfPageToCanvas(params: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  canvas: HTMLCanvasElement;
  targetCssWidth: number;
  rotation?: number;
  maxPixelRatio?: number;
  previousTask?: RenderTask | null;
  onTaskCreated?: (task: RenderTask) => void;
}): Promise<RenderedPageInfo> {
  const {
    pdf,
    pageNumber,
    canvas,
    targetCssWidth,
    rotation = 0,
    maxPixelRatio = 2,
    previousTask,
    onTaskCreated,
  } = params;

  if (previousTask) {
    try {
      previousTask.cancel();
      await previousTask.promise.catch(() => undefined);
    } catch {
      // expected CancellationException
    }
  }

  const page: PDFPageProxy = await pdf.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1, rotation });
  const cssScale = Math.max(0.25, targetCssWidth / baseViewport.width);
  const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, maxPixelRatio);

  // Guard maximum backing pixel area (~12 MP) to avoid Android Chrome OOM crashes
  let effectiveScale = cssScale * dpr;
  const pixelArea = baseViewport.width * effectiveScale * (baseViewport.height * effectiveScale);
  const maxPixels = 12_000_000;
  if (pixelArea > maxPixels) {
    effectiveScale *= Math.sqrt(maxPixels / pixelArea);
  }

  const renderViewport = page.getViewport({ scale: effectiveScale, rotation });
  const cssWidth = Math.round(baseViewport.width * cssScale);
  const cssHeight = Math.round(baseViewport.height * cssScale);

  canvas.width = Math.max(1, Math.floor(renderViewport.width));
  canvas.height = Math.max(1, Math.floor(renderViewport.height));
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Unable to acquire 2D rendering context.');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const renderTask = page.render({
    canvasContext: ctx,
    canvas,
    viewport: renderViewport,
  });
  onTaskCreated?.(renderTask);

  try {
    await renderTask.promise;
  } finally {
    // Release operator list resources for the rendered page when finished
    page.cleanup();
  }

  return {
    pageNumber,
    baseWidth: baseViewport.width,
    baseHeight: baseViewport.height,
    cssWidth,
    cssHeight,
    renderScale: effectiveScale,
    rotation,
  };
}

// High-DPI lossless region crop using pdf.js Viewport transform so we only allocate memory for the cropped rectangle!
export async function cropPdfRegionToPngBlob(params: {
  pdf: PDFDocumentProxy;
  coords: PdfCropperCoords; // in base scale=1 viewport coordinates (with applied rotation)
  scale?: number; // 1.5 | 2 | 2.5
  rotation?: number;
}): Promise<{ blob: Blob; width: number; height: number }> {
  const { pdf, coords, scale = 2, rotation = 0 } = params;
  const page = await pdf.getPage(coords.page);
  const baseViewport = page.getViewport({ scale: 1, rotation });

  const x1 = Math.max(0, Math.min(baseViewport.width - 1, coords.x1));
  const y1 = Math.max(0, Math.min(baseViewport.height - 1, coords.y1));
  const x2 = Math.max(x1 + 2, Math.min(baseViewport.width, coords.x2));
  const y2 = Math.max(y1 + 2, Math.min(baseViewport.height, coords.y2));

  const cropBaseW = x2 - x1;
  const cropBaseH = y2 - y1;

  // Keep maximum single crop bitmap within 8 MP while staying crisp & readable
  let effectiveScale = scale;
  const maxCropPixels = 8_000_000;
  if (cropBaseW * effectiveScale * (cropBaseH * effectiveScale) > maxCropPixels) {
    effectiveScale *= Math.sqrt(maxCropPixels / (cropBaseW * effectiveScale * (cropBaseH * effectiveScale)));
  }

  const outW = Math.max(1, Math.round(cropBaseW * effectiveScale));
  const outH = Math.max(1, Math.round(cropBaseH * effectiveScale));

  const offscreen = document.createElement('canvas');
  offscreen.width = outW;
  offscreen.height = outH;

  const ctx = offscreen.getContext('2d', { alpha: false });
  if (!ctx) {
    releaseCanvas(offscreen);
    throw new Error('Failed to create offscreen crop canvas.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outW, outH);

  const viewport = page.getViewport({
    scale: effectiveScale,
    rotation,
    offsetX: -x1 * effectiveScale,
    offsetY: -y1 * effectiveScale,
  });

  try {
    const task = page.render({
      canvasContext: ctx,
      canvas: offscreen,
      viewport,
    });
    await task.promise;

    const blob = await new Promise<Blob>((resolve, reject) => {
      offscreen.toBlob((b) => {
        if (b) resolve(b);
        else reject(new Error('PNG encoding failed on canvas.'));
      }, 'image/png');
    });

    return { blob, width: outW, height: outH };
  } finally {
    page.cleanup();
    releaseCanvas(offscreen);
  }
}

export async function renderPdfThumbnailDataUrl(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  thumbWidth = 108,
): Promise<string> {
  const page = await pdf.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.max(0.1, thumbWidth / base.width);
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(vp.width));
  canvas.height = Math.max(1, Math.round(vp.height));
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    releaseCanvas(canvas);
    return '';
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  try {
    await page.render({ canvasContext: ctx, canvas, viewport: vp }).promise;
    return canvas.toDataURL('image/jpeg', 0.72);
  } finally {
    page.cleanup();
    releaseCanvas(canvas);
  }
}

// =========================================================================
// Lightweight On-Device Question Bounding-Box Auto-Detector
// =========================================================================

export type DetectedQuestionBox = {
  que: number;
  coords: PdfCropperCoords;
  previewText: string;
  guessedType: 'mcq' | 'msq' | 'nat';
};

export async function detectQuestionsOnPdfPage(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  rotation = 0,
): Promise<DetectedQuestionBox[]> {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1, rotation });
  const textContent = await page.getTextContent();
  const pdfjs = await getPdfJs();

  type LineItem = { x: number; y: number; right: number; bottom: number; text: string };
  const rawItems: LineItem[] = [];

  for (const item of textContent.items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const tx = pdfjs.Util.transform(viewport.transform, item.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(item.height) || 10;
    const x = tx[4];
    const baselineY = tx[5];
    const topY = baselineY - fontHeight;
    const width = (item.width || item.str.length * fontHeight * 0.5) * viewport.scale;
    rawItems.push({
      x,
      y: topY,
      right: x + width,
      bottom: baselineY + fontHeight * 0.25,
      text: item.str,
    });
  }

  page.cleanup();
  if (rawItems.length === 0) return [];

  // Group spans into visual text lines
  rawItems.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: LineItem[] = [];
  for (const span of rawItems) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - span.y) <= 6) {
      const gap = span.x - last.right;
      last.text += gap > 6 ? '  ' + span.text : ' ' + span.text;
      last.right = Math.max(last.right, span.right);
      last.bottom = Math.max(last.bottom, span.bottom);
    } else {
      lines.push({ ...span, text: span.text.trim() });
    }
  }

  // Detect question anchor lines: "Q.1", "Q1.", "Question 1", "1." on left margin
  const anchors: Array<{ lineIdx: number; que: number; x: number; y: number }> = [];
  const qRegex = /^(?:Q(?:uestion)?\.?\s*(\d{1,3})\b[.):\-]?|(\d{1,3})\.\s+\S)/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Skip page headers & footers
    if (line.y < viewport.height * 0.06 || line.y > viewport.height * 0.93) continue;
    const match = line.text.trim().match(qRegex);
    if (!match) continue;
    const qNum = parseInt(match[1] || match[2], 10);
    if (!Number.isInteger(qNum) || qNum <= 0 || qNum > 300) continue;
    // Left side anchor (avoids catching inline numbered text mid-line)
    if (line.x < viewport.width * 0.35) {
      anchors.push({ lineIdx: i, que: qNum, x: line.x, y: line.y });
    }
  }

  if (anchors.length === 0) return [];

  const boxes: DetectedQuestionBox[] = [];
  const padX = 16;
  const padTop = 12;
  const padBottom = 18;

  for (let a = 0; a < anchors.length; a++) {
    const curr = anchors[a];
    const next = anchors[a + 1];
    const endIdx = next ? next.lineIdx - 1 : lines.length - 1;

    let minX = curr.x;
    let maxX = viewport.width - 36;
    let maxY = curr.y + 70;
    const textSnippets: string[] = [];

    for (let i = curr.lineIdx; i <= endIdx; i++) {
      const ln = lines[i];
      if (ln.y > viewport.height * 0.92) break;
      minX = Math.min(minX, ln.x);
      maxX = Math.max(maxX, ln.right);
      maxY = Math.max(maxY, ln.bottom);
      textSnippets.push(ln.text);
    }

    const joined = textSnippets.join(' ');
    let guessedType: 'mcq' | 'msq' | 'nat' = 'mcq';
    if (/multiple\s+select|one\s+or\s+more|is\/are\s+correct|msq/i.test(joined)) {
      guessedType = 'msq';
    } else if (/numerical|integer\s+value|enter\s+integer|round\s+off|nat\b/i.test(joined) && !/\(A\)/i.test(joined)) {
      guessedType = 'nat';
    }

    const upperBoundY = next ? Math.min(maxY + padBottom, next.y - 10) : Math.min(viewport.height - 46, maxY + padBottom + 16);

    boxes.push({
      que: curr.que,
      coords: {
        page: pageNumber,
        x1: Math.max(8, Math.round(minX - padX)),
        y1: Math.max(8, Math.round(curr.y - padTop)),
        x2: Math.min(viewport.width - 8, Math.round(maxX + padX)),
        y2: Math.max(curr.y + 40, Math.round(upperBoundY)),
      },
      previewText: joined.slice(0, 120),
      guessedType,
    });
  }

  return boxes;
}

// Extract readable line-ordered text from an entire PDF page or a cropped rectangle (for Answer-Key PDFs)
export async function extractTextFromPdfPage(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  region?: Omit<PdfCropperCoords, 'page'>,
  rotation = 0,
): Promise<string> {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1, rotation });
  const textContent = await page.getTextContent();
  const pdfjs = await getPdfJs();

  const spans: Array<{ x: number; y: number; text: string }> = [];
  for (const item of textContent.items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const tx = pdfjs.Util.transform(viewport.transform, item.transform);
    const x = tx[4];
    const y = tx[5];
    if (region) {
      if (x < region.x1 - 8 || x > region.x2 + 8 || y < region.y1 - 8 || y > region.y2 + 8) {
        continue;
      }
    }
    spans.push({ x, y, text: item.str.trim() });
  }
  page.cleanup();

  spans.sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: Array<{ y: number; parts: string[] }> = [];
  for (const s of spans) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(last.y - s.y) <= 6) {
      last.parts.push(s.text);
    } else {
      rows.push({ y: s.y, parts: [s.text] });
    }
  }
  return rows.map((r) => r.parts.join(' ')).join('\n');
}
