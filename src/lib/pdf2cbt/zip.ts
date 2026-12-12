'use client';

import JSZip from 'jszip';
import {
  buildCanonicalPdf2CbtJson,
  getCanonicalImageFilename,
  migrateLegacyPdf2CbtJson,
  validatePdf2CbtJson,
} from './schema';
import {
  DATA_FILE_NAMES,
  type AnswerOptionsCounterType,
  type PdfCropperJsonOutput,
  type StudioProject,
  type StudioQuestion,
  type ValidationReport,
} from './types';
import {
  createEmptyProject,
  getBlob,
  getBlobsForProject,
  putBlob,
  saveProject,
  sha256Hex,
} from '../storage/db';
import { cropPdfRegionToPngBlob, destroyPdfDoc, openPdfFromBlob } from '../pdf/engine';

export type ZipExportMode = 'pre-generated-png' | 'source-pdf';

export type ZipExportOptions = {
  mode: ZipExportMode;
  includeAnswerKey: boolean;
  onlyVerifiedKeys?: boolean;
  compressionLevel: 0 | 3 | 6;
  renderScale?: 1.5 | 2 | 2.5;
  onProgress?: (percent: number, stage: string) => void;
};

export async function inspectProjectForExport(
  project: StudioProject,
  options: { mode: ZipExportMode; includeAnswerKey: boolean; onlyVerifiedKeys?: boolean },
): Promise<{
  canonicalJson: PdfCropperJsonOutput;
  report: ValidationReport;
  manifest: Array<{ filename: string; kind: 'json' | 'png' | 'pdf'; size: number | null; note?: string }>;
}> {
  const blobs = await getBlobsForProject(project.id);
  const blobById = new Map(blobs.map((b) => [b.id, b]));
  const availableBlobsByFilename = new Map<string, { blobId: string; size: number }>();

  for (const q of project.questions) {
    q.parts.forEach((part, idx) => {
      const b = part.blobId ? blobById.get(part.blobId) : undefined;
      if (b) {
        const fname = getCanonicalImageFilename(q.section, q.que, idx + 1);
        availableBlobsByFilename.set(fname, { blobId: b.id, size: b.size });
      }
    });
  }

  const canonicalJson = buildCanonicalPdf2CbtJson(project, {
    includeAnswerKey: options.includeAnswerKey,
    onlyVerifiedKeys: options.onlyVerifiedKeys,
  });

  const requireImages = options.mode === 'pre-generated-png' && !project.sourcePdfBlobId;
  const report = validatePdf2CbtJson(canonicalJson, {
    availableBlobsByFilename,
    project,
    requireImages,
  });

  if (options.mode === 'source-pdf' && !project.sourcePdfBlobId) {
    report.errors.push({
      severity: 'error',
      code: 'MISSING_SOURCE_PDF',
      path: 'questions.pdf',
      message: 'Source PDF export requires an attached PDF. Switch to Pre-Generated PNGs mode.',
    });
    report.valid = false;
  }

  const jsonBytes = new Blob([JSON.stringify(canonicalJson, null, 2)]).size;
  const manifest: Array<{ filename: string; kind: 'json' | 'png' | 'pdf'; size: number | null; note?: string }> = [
    { filename: DATA_FILE_NAMES.DataJson, kind: 'json', size: jsonBytes },
  ];

  if (options.mode === 'source-pdf') {
    const pdfRec = project.sourcePdfBlobId ? blobById.get(project.sourcePdfBlobId) : undefined;
    manifest.push({
      filename: DATA_FILE_NAMES.QuestionsPdf,
      kind: 'pdf',
      size: pdfRec?.size ?? null,
      note: pdfRec ? undefined : 'Missing PDF blob',
    });
  } else {
    for (const item of report.assetMap) {
      manifest.push({
        filename: item.filename,
        kind: 'png',
        size: item.size ?? null,
        note: item.present
          ? undefined
          : project.sourcePdfBlobId
            ? 'Will render lazily from PDF'
            : 'Missing asset',
      });
    }
  }

  return { canonicalJson, report, manifest };
}

export async function exportProjectToPdf2CbtZip(
  project: StudioProject,
  options: ZipExportOptions,
): Promise<{ blob: Blob; report: ValidationReport; fileCount: number }> {
  const { mode, includeAnswerKey, onlyVerifiedKeys, compressionLevel, renderScale = 2, onProgress } = options;
  onProgress?.(5, 'Validating schema & asset map...');

  const { canonicalJson, report } = await inspectProjectForExport(project, {
    mode,
    includeAnswerKey,
    onlyVerifiedKeys,
  });

  if (!report.valid) {
    throw new Error(`Export blocked by ${report.errors.length} validation error(s): ${report.errors[0].message}`);
  }

  const zip = new JSZip();
  const compression = compressionLevel === 0 ? 'STORE' : 'DEFLATE';
  const compressionOptions = { level: compressionLevel };

  if (mode === 'source-pdf') {
    onProgress?.(25, 'Attaching questions.pdf...');
    if (!project.sourcePdfBlobId) throw new Error('Source PDF not attached.');
    const pdfBlob = await getBlob(project.sourcePdfBlobId);
    if (!pdfBlob) throw new Error('Source PDF blob could not be read from IndexedDB.');
    const buf = await pdfBlob.arrayBuffer();
    if (!canonicalJson.testConfig.pdfFileHash) {
      canonicalJson.testConfig.pdfFileHash = await sha256Hex(buf);
    }
    zip.file(DATA_FILE_NAMES.DataJson, JSON.stringify(canonicalJson, null, 2), {
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
    zip.file(DATA_FILE_NAMES.QuestionsPdf, buf, { compression, compressionOptions });
  } else {
    // Pre-generated PNG mode — exact root-level <section>__--__<que>__--__<i>.png
    const blobs = await getBlobsForProject(project.id);
    const blobById = new Map(blobs.map((b) => [b.id, b.blob]));

    const ordered = [...project.questions].sort((a, b) => a.order - b.order);
    const totalParts = ordered.reduce((acc, q) => acc + q.parts.length, 0);
    let processed = 0;

    let pdfDoc: Awaited<ReturnType<typeof openPdfFromBlob>> | null = null;
    try {
      for (const q of ordered) {
        for (let i = 0; i < q.parts.length; i++) {
          const part = q.parts[i];
          const filename = getCanonicalImageFilename(q.section, q.que, i + 1);
          let imgBlob = part.blobId ? blobById.get(part.blobId) ?? null : null;

          if (!imgBlob && project.sourcePdfBlobId) {
            if (!pdfDoc) {
              const sourcePdf = await getBlob(project.sourcePdfBlobId);
              if (sourcePdf) pdfDoc = await openPdfFromBlob(sourcePdf);
            }
            if (pdfDoc) {
              const rendered = await cropPdfRegionToPngBlob({
                pdf: pdfDoc,
                coords: part.coords,
                scale: renderScale,
                rotation: part.rotation ?? 0,
              });
              imgBlob = rendered.blob;
            }
          }

          if (!imgBlob) {
            throw new Error(`Missing PNG asset "${filename}" — cannot produce an incomplete pdf2cbt ZIP.`);
          }

          // Store exact original cropped PNG blob with zero quality degradation
          zip.file(filename, await imgBlob.arrayBuffer(), { compression, compressionOptions });
          processed++;
          const pct = 10 + Math.round((processed / Math.max(1, totalParts)) * 60);
          onProgress?.(pct, `Packing ${processed}/${totalParts}: Q.${q.que} part ${i + 1}`);
        }
      }
    } finally {
      if (pdfDoc) await destroyPdfDoc(pdfDoc);
    }

    zip.file(DATA_FILE_NAMES.DataJson, JSON.stringify(canonicalJson, null, 2), {
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
  }

  onProgress?.(75, 'Building ZIP archive...');
  const outBlob = await zip.generateAsync(
    {
      type: 'blob',
      compression,
      compressionOptions,
    },
    (meta) => {
      onProgress?.(75 + Math.round(meta.percent * 0.24), `Compressing ZIP (${Math.round(meta.percent)}%)...`);
    },
  );

  const fileCount = Object.keys(zip.files).length;
  onProgress?.(100, 'ZIP ready!');
  return { blob: outBlob, report, fileCount };
}

// =========================================================================
// Importer supporting both pre-generated PNG ZIPs and PDF-based pdf2cbt ZIPs
// =========================================================================

export async function importPdf2CbtZip(
  file: File | Blob,
  filenameHint = 'Imported Test.zip',
  onProgress?: (percent: number, stage: string) => void,
  renderScale: 1.5 | 2 | 2.5 = 2,
): Promise<{ project: StudioProject; warnings: string[] }> {
  onProgress?.(5, 'Reading ZIP container...');
  const zip = await JSZip.loadAsync(file);
  const warnings: string[] = [];

  // Normalize optional single wrapping directory prefix (e.g. "my-test/data.json")
  const allEntries = Object.values(zip.files).filter((f) => !f.dir);
  const dataJsonEntry = allEntries.find(
    (f) => f.name === DATA_FILE_NAMES.DataJson || f.name.endsWith(`/${DATA_FILE_NAMES.DataJson}`),
  );
  if (!dataJsonEntry) {
    throw new Error('Invalid pdf2cbt ZIP: missing required data.json file.');
  }

  const prefix = dataJsonEntry.name.slice(0, dataJsonEntry.name.length - DATA_FILE_NAMES.DataJson.length);
  const getEntry = (relName: string) => zip.file(`${prefix}${relName}`) ?? null;

  onProgress?.(15, 'Parsing & validating data.json...');
  const rawJsonText = await dataJsonEntry.async('string');
  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(rawJsonText);
  } catch (err) {
    throw new Error(`Invalid JSON inside data.json: ${err instanceof Error ? err.message : String(err)}`);
  }

  const migratedRes = migrateLegacyPdf2CbtJson(parsedRaw);
  const rawJson = migratedRes.data;
  if (migratedRes.migrated) {
    warnings.push(...migratedRes.notes);
  }

  if (!rawJson.pdfCropperData || typeof rawJson.pdfCropperData !== 'object') {
    throw new Error('data.json does not contain a valid pdfCropperData structure.');
  }

  const baseName = filenameHint.replace(/\.zip$/i, '').replace(/[_-]+/g, ' ').trim() || 'Imported CBT';
  const durationMinutes = rawJson.testConfig?.testDurationInSeconds
    ? Math.max(1, Math.round(rawJson.testConfig.testDurationInSeconds / 60))
    : 180;

  const project = createEmptyProject({
    name: rawJson.testConfig?.testName || baseName,
    durationMinutes,
    sourceMode: 'images-only',
  });

  project.pdfFileHash = rawJson.testConfig?.pdfFileHash || '';
  project.subjects = [];
  project.sections = [];

  const pdfEntry = getEntry(DATA_FILE_NAMES.QuestionsPdf);
  let pdfBlob: Blob | null = null;
  let pdfDoc: Awaited<ReturnType<typeof openPdfFromBlob>> | null = null;

  if (pdfEntry) {
    onProgress?.(24, 'Storing questions.pdf in offline storage...');
    const pdfBytes = await pdfEntry.async('arraybuffer');
    pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
    const pdfBlobId = crypto.randomUUID();
    if (!project.pdfFileHash) {
      project.pdfFileHash = await sha256Hex(pdfBytes);
    }
    pdfDoc = await openPdfFromBlob(pdfBlob);
    project.sourcePdfPageCount = pdfDoc.numPages;
    project.sourcePdfBlobId = pdfBlobId;
    project.sourcePdfName = DATA_FILE_NAMES.QuestionsPdf;
    project.sourceMode = 'pdf';
    await putBlob({
      id: pdfBlobId,
      projectId: project.id,
      category: 'source-pdf',
      mimeType: 'application/pdf',
      filename: DATA_FILE_NAMES.QuestionsPdf,
      blob: pdfBlob,
    });
  }

  // Count total crop parts for accurate progress
  const entriesToProcess: Array<{
    subject: string;
    section: string;
    qKey: string;
    qData: PdfCropperJsonOutput['pdfCropperData'][string][string][string];
  }> = [];

  for (const [subject, sectionsObj] of Object.entries(rawJson.pdfCropperData)) {
    if (!project.subjects.includes(subject)) project.subjects.push(subject);
    for (const [section, questionsObj] of Object.entries(sectionsObj)) {
      const optQ = rawJson.testConfig?.additionalData?.[subject]?.sections?.[section]?.optionalQuestions ?? 0;
      project.sections.push({ subject, section, optionalQuestions: optQ });
      const sortedQEntries = Object.entries(questionsObj).sort((a, b) => (a[1].que ?? Number(a[0])) - (b[1].que ?? Number(b[0])));
      for (const [qKey, qData] of sortedQEntries) {
        entriesToProcess.push({ subject, section, qKey, qData });
      }
    }
  }

  const questions: StudioQuestion[] = [];
  const now = Date.now();

  try {
    for (let idx = 0; idx < entriesToProcess.length; idx++) {
      const { subject, section, qKey, qData } = entriesToProcess[idx];
      const qNum = Number.isInteger(qData.que) ? qData.que : parseInt(qKey, 10) || idx + 1;
      const parts: StudioQuestion['parts'] = [];

      const coordsList = Array.isArray(qData.pdfData) ? qData.pdfData : [];
      for (let pIdx = 0; pIdx < coordsList.length; pIdx++) {
        const coords = coordsList[pIdx];
        const pngName = getCanonicalImageFilename(section, qKey, pIdx + 1);
        const altPngName = getCanonicalImageFilename(section, qNum, pIdx + 1);
        const imgEntry = getEntry(pngName) ?? getEntry(altPngName);
        let blob: Blob | null = null;
        let width = Math.max(1, Math.round(coords.x2 - coords.x1));
        let height = Math.max(1, Math.round(coords.y2 - coords.y1));

        if (imgEntry) {
          const imgBuf = await imgEntry.async('arraybuffer');
          blob = new Blob([imgBuf], { type: 'image/png' });
          const dims = await readImageDimensions(blob).catch(() => null);
          if (dims) {
            width = dims.width;
            height = dims.height;
          }
        } else if (pdfDoc) {
          const cropped = await cropPdfRegionToPngBlob({
            pdf: pdfDoc,
            coords,
            scale: renderScale,
          });
          blob = cropped.blob;
          width = cropped.width;
          height = cropped.height;
        } else {
          warnings.push(`Missing image "${pngName}" for ${section} Q.${qNum}.`);
        }

        let blobId = '';
        if (blob) {
          blobId = crypto.randomUUID();
          await putBlob({
            id: blobId,
            projectId: project.id,
            category: 'question-image',
            mimeType: 'image/png',
            filename: pngName,
            blob,
          });
        }

        parts.push({
          id: crypto.randomUUID(),
          blobId,
          coords: { ...coords },
          role: pIdx === 0 ? 'stem' : 'diagram',
          width,
          height,
          rotation: 0,
        });
      }

      const akItem =
        rawJson.testAnswerKey?.[subject]?.[section]?.[qKey] ??
        rawJson.testAnswerKey?.[subject]?.[section]?.[String(qNum)];

      const hasKey = akItem !== undefined && akItem.correctAnswer !== null && akItem.correctAnswer !== undefined;

      questions.push({
        id: crypto.randomUUID(),
        order: idx,
        que: qNum,
        subject,
        section,
        type: qData.type,
        answerOptions: qData.type === 'nat' ? '' : qData.answerOptions || (qData.type === 'msm' ? '4x4' : '4'),
        counterPrimary: (qData.answerOptionsCounterType?.primary as AnswerOptionsCounterType) || 'upper-latin',
        counterSecondary: (qData.answerOptionsCounterType?.secondary as AnswerOptionsCounterType) || 'upper-pqrs',
        marks: {
          cm: qData.marks?.cm ?? 4,
          pm: qData.marks?.pm ?? 0,
          im: qData.marks?.im ?? -1,
        },
        parts,
        answerKey: {
          correctAnswer: hasKey ? akItem.correctAnswer : null,
          detectedAnswer: hasKey ? akItem.correctAnswer : null,
          verified: hasKey,
          manuallyEdited: false,
          source: hasKey ? 'zip-import' : 'none',
          updatedAt: now,
        },
        needsManualReview: !hasKey,
      });

      const pct = 30 + Math.round(((idx + 1) / Math.max(1, entriesToProcess.length)) * 66);
      onProgress?.(pct, `Imported Q.${qNum} (${idx + 1}/${entriesToProcess.length})`);
    }
  } finally {
    if (pdfDoc) await destroyPdfDoc(pdfDoc);
  }

  if (project.subjects.length === 0) project.subjects = ['Physics', 'Chemistry', 'Mathematics'];
  project.defaultSubject = project.subjects[0];
  project.defaultSection = project.sections[0]?.section ?? `${project.defaultSubject} Section 1`;
  project.questions = questions;

  const saved = await saveProject(project);
  onProgress?.(100, 'Import complete!');
  return { project: saved, warnings };
}

export function readImageDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode image dimensions.'));
    };
    img.src = url;
  });
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
