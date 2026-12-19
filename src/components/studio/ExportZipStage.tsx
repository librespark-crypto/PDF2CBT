'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileArchive,
  FileJson,
  FileText,
  Image as ImageIcon,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { formatBytes } from '@/lib/pdf2cbt/scoring';
import type { StudioProject, ValidationReport } from '@/lib/pdf2cbt/types';
import {
  exportProjectToPdf2CbtZip,
  inspectProjectForExport,
  triggerFileDownload,
  type ZipExportMode,
} from '@/lib/pdf2cbt/zip';
import { useApp } from '@/components/AppProvider';

interface ExportZipStageProps {
  project: StudioProject;
}

export function ExportZipStage({ project }: ExportZipStageProps) {
  const { settings, toast } = useApp();
  const [mode, setMode] = useState<ZipExportMode>(
    project.sourcePdfBlobId ? settings.defaultExportMode : 'pre-generated-png',
  );
  const [includeAnswerKey, setIncludeAnswerKey] = useState(true);
  const [onlyVerifiedKeys, setOnlyVerifiedKeys] = useState(false);
  const [compression, setCompression] = useState<0 | 3 | 6>(settings.zipCompressionLevel);
  const [filename, setFilename] = useState(
    () =>
      project.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '') || 'pdf2cbt_test',
  );

  const [report, setReport] = useState<ValidationReport | null>(null);
  const [manifest, setManifest] = useState<
    Array<{ filename: string; kind: 'json' | 'png' | 'pdf'; size: number | null; note?: string }>
  >([]);
  const [jsonSnapshot, setJsonSnapshot] = useState<string>('');
  const [showManifest, setShowManifest] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState({ pct: 0, stage: '' });

  useEffect(() => {
    let cancelled = false;
    inspectProjectForExport(project, { mode, includeAnswerKey, onlyVerifiedKeys }).then((res) => {
      if (cancelled) return;
      setReport(res.report);
      setManifest(res.manifest);
      setJsonSnapshot(JSON.stringify(res.canonicalJson, null, 2));
    });
    return () => {
      cancelled = true;
    };
  }, [project, mode, includeAnswerKey, onlyVerifiedKeys]);

  const totalEstBytes = manifest.reduce((acc, m) => acc + (m.size ?? 0), 0);

  const handleDownloadZip = async () => {
    setExporting(true);
    setProgress({ pct: 4, stage: 'Starting compatibility validation…' });
    try {
      const { blob, fileCount } = await exportProjectToPdf2CbtZip(project, {
        mode,
        includeAnswerKey,
        onlyVerifiedKeys,
        compressionLevel: compression,
        renderScale: settings.cropRenderScale,
        onProgress: (pct, stage) => setProgress({ pct, stage }),
      });
      const safeName = filename.trim().replace(/\.zip$/i, '') || 'pdf2cbt_test';
      triggerFileDownload(blob, `${safeName}.zip`);
      toast(`Exported ${safeName}.zip (${fileCount} files · ${formatBytes(blob.size)})`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'ZIP export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadJsonOnly = () => {
    if (!jsonSnapshot) return;
    const safeName = filename.trim().replace(/\.zip$/i, '') || 'pdf2cbt_test';
    triggerFileDownload(new Blob([jsonSnapshot], { type: 'application/json' }), `${safeName}_data.json`);
    toast('Downloaded standalone data.json', 'success');
  };

  const checks = [
    {
      label: 'Strict pdf2cbt v2.6.0 data.json schema (no invented keys)',
      pass: Boolean(report?.errors.every((e) => e.code !== 'SCHEMA_VIOLATION')),
    },
    {
      label: 'Contains at least one cropped question & marking scheme',
      pass: (report?.totalQuestions ?? 0) > 0,
    },
    {
      label: 'Flat root naming convention (<section>__--__<que>__--__<i>.png)',
      pass: Boolean(report?.errors.every((e) => e.code !== 'INVALID_SECTION_NAME' && e.code !== 'QNUM_MISMATCH')),
    },
    {
      label:
        mode === 'source-pdf'
          ? 'Source questions.pdf blob readable & hash-ready'
          : `All ${report?.totalImagesExpected ?? 0} image assets verified (${report?.totalImagesPresent ?? 0} cached PNGs)`,
      pass:
        mode === 'source-pdf'
          ? Boolean(project.sourcePdfBlobId)
          : Boolean(report?.errors.every((e) => e.code !== 'MISSING_IMAGE_ASSET')),
    },
    {
      label: includeAnswerKey
        ? `Answer key mapping valid (${report?.answerKeyCount ?? 0}/${report?.totalQuestions ?? 0} keys included)`
        : 'Answer key intentionally excluded (generatedBy: pdfCropperPage)',
      pass: Boolean(report?.errors.every((e) => e.code !== 'INVALID_ANSWER_VALUE' && e.code !== 'ANSWER_TYPE_MISMATCH')),
    },
  ];

  return (
    <div className="space-y-3.5">
      {/* Export Format Picker */}
      <div className="ui-card space-y-3 p-4">
        <div className="flex items-center gap-2">
          <FileArchive className="h-5 w-5 text-[var(--primary)]" />
          <div>
            <h2 className="text-[15.5px] font-bold">Export pdf2cbt ZIP Archive</h2>
            <p className="text-[11.5px] text-[var(--on-surface-muted)]">
              100% compatible with TheMoonVyy/pdf2cbt v2.6.0
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2">
          <button
            type="button"
            onClick={() => setMode('pre-generated-png')}
            className={`rounded-2xl border-2 p-3 text-left transition-colors ${
              mode === 'pre-generated-png'
                ? 'border-[var(--primary)] bg-[var(--primary-container)]/40'
                : 'border-[var(--outline-variant)] bg-[var(--surface)]'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[13.5px] font-bold">Pre-Generated Lossless PNGs</span>
              <span className="rounded-full bg-[var(--secondary-container)] px-2 py-0.5 text-[10px] font-bold text-[var(--on-secondary-container)]">
                Recommended
              </span>
            </div>
            <p className="mt-1 text-[11.5px] text-[var(--on-surface-muted)]">
              Packs <code className="font-mono">data.json</code> + crisp PNG files for instant mobile opening without re-rendering a PDF.
            </p>
          </button>

          <button
            type="button"
            disabled={!project.sourcePdfBlobId}
            onClick={() => setMode('source-pdf')}
            className={`rounded-2xl border-2 p-3 text-left transition-colors disabled:opacity-45 ${
              mode === 'source-pdf'
                ? 'border-[var(--primary)] bg-[var(--primary-container)]/40'
                : 'border-[var(--outline-variant)] bg-[var(--surface)]'
            }`}
          >
            <span className="text-[13.5px] font-bold">Source PDF + Coordinates</span>
            <p className="mt-1 text-[11.5px] text-[var(--on-surface-muted)]">
              {project.sourcePdfBlobId
                ? 'Packs data.json + original questions.pdf with SHA-256 pdfFileHash.'
                : 'Unavailable because this project has no source PDF attached.'}
            </p>
          </button>
        </div>

        {/* Options */}
        <div className="space-y-2 border-t border-[var(--outline-variant)] pt-3">
          <label className="flex items-center justify-between text-[13px] font-medium">
            <span>Include answer key in data.json</span>
            <input
              type="checkbox"
              checked={includeAnswerKey}
              onChange={(e) => setIncludeAnswerKey(e.target.checked)}
              className="h-5 w-5 accent-[var(--primary)]"
            />
          </label>
          {includeAnswerKey && (
            <label className="flex items-center justify-between text-[12.5px] text-[var(--on-surface-variant)]">
              <span>Include only verified answers</span>
              <input
                type="checkbox"
                checked={onlyVerifiedKeys}
                onChange={(e) => setOnlyVerifiedKeys(e.target.checked)}
                className="h-4 w-4 accent-[var(--primary)]"
              />
            </label>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2.5 border-t border-[var(--outline-variant)] pt-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--on-surface-muted)]">
              Archive Filename
            </label>
            <div className="flex items-center rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] pr-3">
              <input
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                className="h-10 min-w-0 flex-1 bg-transparent px-3 font-mono text-[13px] font-semibold outline-none"
              />
              <span className="font-mono text-xs font-bold text-[var(--on-surface-muted)]">.zip</span>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--on-surface-muted)]">
              Compression Level (PNG/PDF are already compressed)
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  [0, 'Store (Fastest)'],
                  [3, 'Balanced (3)'],
                  [6, 'Compact (6)'],
                ] as const
              ).map(([lvl, label]) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setCompression(lvl)}
                  className={`h-9 rounded-xl text-[11.5px] font-semibold ${
                    compression === lvl
                      ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                      : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Integrity & Compatibility Validation Checklist */}
      <div className="ui-card p-4">
        <div className="mb-2.5 flex items-center justify-between">
          <h3 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--on-surface-muted)]">
            <ShieldCheck className="h-4 w-4 text-[var(--primary)]" />
            Pre-Export Integrity Check
          </h3>
          {report && (
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-bold ${
                report.valid
                  ? 'bg-[var(--success-container)] text-[var(--on-success-container)]'
                  : 'bg-[var(--error-container)] text-[var(--on-error-container)]'
              }`}
            >
              {report.valid ? 'Passed' : `${report.errors.length} Error(s)`}
            </span>
          )}
        </div>
        <ul className="space-y-2 text-[12.5px]">
          {checks.map((c, i) => (
            <li key={i} className="flex items-start gap-2">
              {c.pass ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--success)]" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--error)]" />
              )}
              <span className={c.pass ? 'text-[var(--on-surface)]' : 'font-semibold text-[var(--error)]'}>
                {c.label}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {/* Collapsible File Manifest */}
      <div className="ui-card overflow-hidden">
        <button
          type="button"
          onClick={() => setShowManifest((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-[13px] font-bold"
        >
          <span>
            ZIP Root Manifest ({manifest.length} file{manifest.length !== 1 ? 's' : ''} · ~{formatBytes(totalEstBytes)})
          </span>
          {showManifest ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>
        {showManifest && (
          <div className="max-h-52 divide-y divide-[var(--outline-variant)] overflow-y-auto border-t border-[var(--outline-variant)] px-4 py-1 font-mono text-[11px]">
            {manifest.map((m, i) => (
              <div key={i} className="flex items-center justify-between gap-2 py-2">
                <span className="flex min-w-0 items-center gap-1.5">
                  {m.kind === 'json' ? (
                    <FileJson className="h-3.5 w-3.5 shrink-0 text-[var(--primary)]" />
                  ) : m.kind === 'pdf' ? (
                    <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--error)]" />
                  ) : (
                    <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[var(--secondary)]" />
                  )}
                  <span className="truncate">{m.filename}</span>
                </span>
                <span className="shrink-0 text-[var(--on-surface-muted)]">
                  {m.size !== null ? formatBytes(m.size) : m.note}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Progress Bar */}
      {exporting && (
        <div className="ui-card-tonal space-y-1.5 p-3.5">
          <div className="flex items-center justify-between text-xs font-semibold">
            <span className="truncate">{progress.stage}</span>
            <span className="font-mono tabular-nums">{progress.pct}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-[var(--outline-variant)]">
            <div
              className="h-full rounded-full bg-[var(--primary)] transition-all"
              style={{ width: `${progress.pct}%` }}
            />
          </div>
        </div>
      )}

      {/* Download Buttons */}
      <div className="flex flex-col gap-2">
        <button
          type="button"
          disabled={!report?.valid || exporting}
          onClick={handleDownloadZip}
          className="ui-btn ui-btn-primary w-full text-[15px]"
        >
          {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          Validate &amp; Download ZIP
        </button>
        <button
          type="button"
          disabled={!jsonSnapshot}
          onClick={handleDownloadJsonOnly}
          className="ui-btn ui-btn-outline w-full text-[13px]"
        >
          <FileJson className="h-4 w-4" />
          Download data.json Only
        </button>
      </div>
    </div>
  );
}
