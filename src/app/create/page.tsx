'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  CheckCircle2,
  FileArchive,
  FileJson,
  FileText,
  FileUp,
  KeyRound,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import { formatBytes } from '@/lib/pdf2cbt/scoring';
import { mergeCanonicalJsonIntoProject, migrateLegacyPdf2CbtJson } from '@/lib/pdf2cbt/schema';
import type { PdfCropperJsonOutput } from '@/lib/pdf2cbt/types';
import { getPdfPageCount } from '@/lib/pdf/engine';
import { createEmptyProject, putBlob, saveProject, sha256Hex } from '@/lib/storage/db';
import { MARKING_PRESETS } from '@/lib/storage/settings';
import { importPdf2CbtZip } from '@/lib/pdf2cbt/zip';
import { createSampleJeeProject } from '@/lib/sample-project';
import { MobileShell } from '@/components/MobileShell';
import { useApp } from '@/components/AppProvider';

export default function CreateCbtPage() {
  const router = useRouter();
  const { settings, bumpDataVersion, toast } = useApp();

  const [name, setName] = useState('');
  const [duration, setDuration] = useState(settings.defaultDurationMinutes);
  const [preset, setPreset] = useState(settings.defaultMarkingPreset);
  const [cm, setCm] = useState(String(settings.defaultMarks.cm));
  const [pm, setPm] = useState(String(settings.defaultMarks.pm));
  const [im, setIm] = useState(String(settings.defaultMarks.im));

  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfPages, setPdfPages] = useState<number | null>(null);
  const [keyPdfFile, setKeyPdfFile] = useState<File | null>(null);
  const [keyPdfPages, setKeyPdfPages] = useState<number | null>(null);
  const [jsonConfig, setJsonConfig] = useState<{ filename: string; data: PdfCropperJsonOutput } | null>(null);

  const [busyStage, setBusyStage] = useState<string | null>(null);
  const [busyPct, setBusyPct] = useState<number>(0);

  const handleSelectPdf = async (file: File) => {
    try {
      setBusyStage('Inspecting question paper PDF…');
      setBusyPct(30);
      const count = await getPdfPageCount(file);
      setPdfFile(file);
      setPdfPages(count);
      if (!name.trim()) {
        setName(file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim());
      }
      toast(`Ready: ${file.name} (${count} pages)`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to parse PDF file.', 'error');
    } finally {
      setBusyStage(null);
      setBusyPct(0);
    }
  };

  const handleSelectKeyPdf = async (file: File) => {
    try {
      const count = await getPdfPageCount(file);
      setKeyPdfFile(file);
      setKeyPdfPages(count);
      toast(`Attached answer key (${count} pages)`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to read answer-key PDF.', 'error');
    }
  };

  const handleImportJson = async (file: File) => {
    try {
      const text = await file.text();
      const rawParsed = JSON.parse(text);
      const { data: parsed, migrated } = migrateLegacyPdf2CbtJson(rawParsed);
      if (!parsed || typeof parsed !== 'object' || !parsed.pdfCropperData) {
        throw new Error('JSON must contain pdfCropperData (pdf2cbt data.json format).');
      }
      setJsonConfig({ filename: file.name, data: parsed });
      if (!name.trim()) {
        setName(
          parsed.testConfig?.testName ||
            file.name.replace(/\.json$/i, '').replace(/[_-]+/g, ' ').trim(),
        );
      }
      toast(migrated ? `Loaded & upgraded legacy ${file.name} to v2.6.0` : `Loaded ${file.name}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Invalid pdf2cbt JSON file.', 'error');
    }
  };

  const handleImportZip = async (file: File) => {
    try {
      setBusyStage(`Unpacking ${file.name}…`);
      setBusyPct(10);
      const { project, warnings } = await importPdf2CbtZip(
        file,
        file.name,
        (pct, stage) => {
          setBusyPct(pct);
          setBusyStage(stage);
        },
        settings.cropRenderScale,
      );
      bumpDataVersion();
      toast(
        `Imported ${project.name} (${project.questions.length} Qs)${warnings.length ? ` · ${warnings.length} warnings` : ''}`,
        warnings.length ? 'warning' : 'success',
      );
      router.push(`/studio?id=${project.id}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'ZIP import failed.', 'error');
      setBusyStage(null);
      setBusyPct(0);
    }
  };

  const handleCreateBlankWithSamplePdf = async () => {
    try {
      setBusyStage('Loading 3-page sample JEE PDF…');
      setBusyPct(45);
      const [paperRes, keyRes] = await Promise.all([
        fetch('/sample-jee-paper.pdf'),
        fetch('/sample-answer-key.pdf').catch(() => null),
      ]);
      if (!paperRes.ok) throw new Error('Sample PDF is unavailable.');
      const paperBuf = await paperRes.arrayBuffer();
      const hash = await sha256Hex(paperBuf);
      const paperBlob = new Blob([paperBuf], { type: 'application/pdf' });

      const project = createEmptyProject({
        name: 'JEE Sample Crop Practice',
        durationMinutes: 30,
        defaultMarks: { cm: 4, pm: 0, im: -1 },
      });
      const pdfId = crypto.randomUUID();
      await putBlob({
        id: pdfId,
        projectId: project.id,
        category: 'source-pdf',
        mimeType: 'application/pdf',
        filename: 'questions.pdf',
        blob: paperBlob,
      });
      project.sourcePdfBlobId = pdfId;
      project.sourcePdfName = 'sample-jee-paper.pdf';
      project.sourcePdfPageCount = 3;
      project.pdfFileHash = hash;

      if (keyRes && keyRes.ok) {
        const keyBlob = await keyRes.blob();
        const keyId = crypto.randomUUID();
        await putBlob({
          id: keyId,
          projectId: project.id,
          category: 'answer-key-pdf',
          mimeType: 'application/pdf',
          filename: 'sample-answer-key.pdf',
          blob: keyBlob,
        });
        project.answerKeyPdfBlobId = keyId;
        project.answerKeyPdfName = 'sample-answer-key.pdf';
        project.answerKeyPdfPageCount = 1;
      }

      await saveProject(project);
      bumpDataVersion();
      toast('Opened sample PDF — try Detect Qs or draw a crop box!', 'success');
      router.push(`/studio?id=${project.id}&step=crop`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not open sample PDF.', 'error');
      setBusyStage(null);
    }
  };

  const handleCreatePreCroppedDemo = async () => {
    try {
      setBusyStage('Building pre-cropped demo CBT…');
      setBusyPct(60);
      const proj = await createSampleJeeProject({ withSampleAttempt: false, nameSuffix: ' (Fresh)' });
      bumpDataVersion();
      toast('Created pre-cropped demo CBT', 'success');
      router.push(`/studio?id=${proj.id}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to build demo.', 'error');
      setBusyStage(null);
    }
  };

  const handleCreateProject = async () => {
    try {
      setBusyStage('Creating offline project…');
      setBusyPct(20);
      let project = createEmptyProject({
        name: name.trim() || 'Untitled JEE Test',
        durationMinutes: Math.max(1, duration || 180),
        defaultMarks: {
          cm: parseFloat(cm) || 0,
          pm: parseFloat(pm) || 0,
          im: parseFloat(im) || 0,
        },
        sourceMode: pdfFile ? 'pdf' : 'images-only',
      });

      if (pdfFile) {
        setBusyStage('Hashing & saving PDF to IndexedDB…');
        setBusyPct(55);
        const buf = await pdfFile.arrayBuffer();
        const hash = await sha256Hex(buf);
        const blobId = crypto.randomUUID();
        await putBlob({
          id: blobId,
          projectId: project.id,
          category: 'source-pdf',
          mimeType: 'application/pdf',
          filename: 'questions.pdf',
          blob: new Blob([buf], { type: 'application/pdf' }),
        });
        project.sourcePdfBlobId = blobId;
        project.sourcePdfName = pdfFile.name;
        project.sourcePdfPageCount = pdfPages ?? (await getPdfPageCount(pdfFile));
        project.pdfFileHash = hash;
        project.sourceMode = 'pdf';
      }

      if (keyPdfFile) {
        setBusyStage('Saving answer-key PDF…');
        setBusyPct(78);
        const keyBlobId = crypto.randomUUID();
        await putBlob({
          id: keyBlobId,
          projectId: project.id,
          category: 'answer-key-pdf',
          mimeType: 'application/pdf',
          filename: keyPdfFile.name,
          blob: keyPdfFile,
        });
        project.answerKeyPdfBlobId = keyBlobId;
        project.answerKeyPdfName = keyPdfFile.name;
        project.answerKeyPdfPageCount = keyPdfPages ?? 1;
      }

      if (jsonConfig) {
        const merged = mergeCanonicalJsonIntoProject(project, jsonConfig.data, {
          allowOverwriteManualAnswers: true,
        });
        project = merged.updatedProject;
      }

      await saveProject(project);
      bumpDataVersion();
      toast(`Created "${project.name}"`, 'success');
      router.push(`/studio?id=${project.id}&step=${jsonConfig ? 'json' : 'crop'}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to create project.', 'error');
      setBusyStage(null);
      setBusyPct(0);
    }
  };

  return (
    <MobileShell title="Create CBT" subtitle="Upload PDF, ZIP, or pdf2cbt JSON">
      <div className="space-y-4">
        {busyStage && (
          <div className="m3-card-tonal space-y-2 border border-[var(--primary)]/30 p-4">
            <div className="flex items-center justify-between text-[13px] font-semibold">
              <span className="inline-flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--primary)]" />
                {busyStage}
              </span>
              {busyPct > 0 && <span className="font-mono text-xs tabular-nums">{busyPct}%</span>}
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--outline-variant)]">
              <div
                className="h-full rounded-full bg-[var(--primary)] transition-all"
                style={{ width: `${Math.max(15, busyPct)}%` }}
              />
            </div>
          </div>
        )}

        {/* Primary Upload Dropzone: Question Paper PDF */}
        <section className="m3-card space-y-3 p-4">
          <h2 className="text-[14.5px] font-bold">1. Source Files</h2>

          {pdfFile ? (
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--success)]/40 bg-[var(--success-container)]/60 p-3 text-[var(--on-success-container)]">
              <div className="flex min-w-0 items-center gap-2.5">
                <CheckCircle2 className="h-5 w-5 shrink-0" />
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-bold">{pdfFile.name}</p>
                  <p className="font-mono text-[11px] opacity-85">
                    {pdfPages ?? '?'} pages · {formatBytes(pdfFile.size)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPdfFile(null);
                  setPdfPages(null);
                }}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-black/10"
                aria-label="Remove PDF"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--primary)]/45 bg-[var(--primary-container)]/30 px-4 py-6 text-center transition-colors hover:bg-[var(--primary-container)]/50">
              <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--primary)] text-[var(--on-primary)]">
                <FileUp className="h-6 w-6" />
              </div>
              <span className="text-[14px] font-bold text-[var(--on-surface)]">
                Upload Question Paper PDF
              </span>
              <span className="mt-0.5 text-[12px] text-[var(--on-surface-muted)]">
                Lazy single-page rendering · stays offline on your phone
              </span>
              <input
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleSelectPdf(f);
                  e.target.value = '';
                }}
              />
            </label>
          )}

          {/* Optional companion files */}
          <div className="grid grid-cols-2 gap-2">
            <label className="flex min-h-[52px] cursor-pointer items-center gap-2 rounded-2xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3 py-2 text-left">
              <KeyRound className="h-4 w-4 shrink-0 text-[var(--secondary)]" />
              <div className="min-w-0">
                <p className="truncate text-[12px] font-bold">
                  {keyPdfFile ? keyPdfFile.name : 'Answer Key PDF'}
                </p>
                <p className="text-[10.5px] text-[var(--on-surface-muted)]">
                  {keyPdfFile ? `${keyPdfPages} pg attached` : 'Optional'}
                </p>
              </div>
              <input
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleSelectKeyPdf(f);
                  e.target.value = '';
                }}
              />
            </label>

            <label className="flex min-h-[52px] cursor-pointer items-center gap-2 rounded-2xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3 py-2 text-left">
              <FileJson className="h-4 w-4 shrink-0 text-[var(--primary)]" />
              <div className="min-w-0">
                <p className="truncate text-[12px] font-bold">
                  {jsonConfig ? jsonConfig.filename : 'JSON Config'}
                </p>
                <p className="text-[10.5px] text-[var(--on-surface-muted)]">
                  {jsonConfig ? 'Loaded data.json' : 'Optional'}
                </p>
              </div>
              <input
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleImportJson(f);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </section>

        {/* Test Configuration */}
        <section className="m3-card space-y-3.5 p-4">
          <h2 className="text-[14.5px] font-bold">2. Test Details &amp; Marking</h2>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--on-surface-muted)]">
              Test / Paper Title
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. JEE Main 2026 Jan Shift 1"
              className="h-12 w-full rounded-2xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3.5 text-[14px] font-semibold outline-none focus:border-[var(--primary)]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[var(--on-surface-muted)]">
              Duration (minutes)
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              {[30, 60, 90, 180].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setDuration(m)}
                  className={`h-9 rounded-full px-3.5 font-mono text-xs font-bold ${
                    duration === m
                      ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                      : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
                  }`}
                >
                  {m}m
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={600}
                value={duration}
                onChange={(e) => setDuration(Math.max(1, parseInt(e.target.value, 10) || 1))}
                className="h-9 w-20 rounded-full border border-[var(--outline-variant)] bg-[var(--surface)] px-3 text-center font-mono text-xs font-bold"
                aria-label="Custom minutes"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[var(--on-surface-muted)]">
              Default Marking Scheme
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(Object.entries(MARKING_PRESETS) as Array<
                [keyof typeof MARKING_PRESETS, (typeof MARKING_PRESETS)[keyof typeof MARKING_PRESETS]]
              >).map(([key, info]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setPreset(key);
                    setCm(String(info.marks.cm));
                    setPm(String(info.marks.pm));
                    setIm(String(info.marks.im));
                  }}
                  className={`rounded-2xl border p-2 text-center ${
                    preset === key
                      ? 'border-[var(--primary)] bg-[var(--primary-container)] text-[var(--on-primary-container)]'
                      : 'border-[var(--outline-variant)] bg-[var(--surface)] text-[var(--on-surface-variant)]'
                  }`}
                >
                  <p className="text-[11.5px] font-bold">{info.label}</p>
                  <p className="mt-0.5 font-mono text-[10px] opacity-80">
                    +{info.marks.cm}/{info.marks.im}
                  </p>
                </button>
              ))}
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-2">
              <div>
                <label className="mb-0.5 block text-[10.5px] font-semibold text-[var(--success)]">+ Correct</label>
                <input
                  type="number"
                  step="0.5"
                  value={cm}
                  onChange={(e) => {
                    setPreset('custom');
                    setCm(e.target.value);
                  }}
                  className="h-10 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3 font-mono text-sm font-bold"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[10.5px] font-semibold text-[var(--primary)]">+ Partial</label>
                <input
                  type="number"
                  step="0.5"
                  value={pm}
                  onChange={(e) => {
                    setPreset('custom');
                    setPm(e.target.value);
                  }}
                  className="h-10 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3 font-mono text-sm font-bold"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[10.5px] font-semibold text-[var(--error)]">− Wrong</label>
                <input
                  type="number"
                  step="0.5"
                  value={im}
                  onChange={(e) => {
                    setPreset('custom');
                    setIm(e.target.value);
                  }}
                  className="h-10 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3 font-mono text-sm font-bold"
                />
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={Boolean(busyStage)}
            onClick={handleCreateProject}
            className="m3-btn m3-btn-primary mt-1 h-12 w-full text-[14.5px]"
          >
            Create &amp; Open Cropping Studio
            <ArrowRight className="h-4 w-4" />
          </button>
        </section>

        {/* Import Existing pdf2cbt ZIP */}
        <section className="m3-card p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[14px] font-bold">Have an existing pdf2cbt ZIP?</h2>
              <p className="mt-0.5 text-[12px] text-[var(--on-surface-muted)]">
                Imports pre-generated PNG archives or questions.pdf archives straight into an editable project.
              </p>
            </div>
            <label className="m3-btn m3-btn-tonal h-10 min-h-0 shrink-0 px-3.5 text-xs">
              <FileArchive className="h-4 w-4" />
              Import ZIP
              <input
                type="file"
                accept=".zip,application/zip,application/x-zip-compressed"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleImportZip(f);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </section>

        {/* Try Built-In Sample Material */}
        <section className="m3-card-tonal space-y-2.5 p-4">
          <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--on-surface-muted)]">
            <Sparkles className="h-3.5 w-3.5 text-[var(--secondary)]" />
            Quick Offline Sandbox
          </p>
          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              disabled={Boolean(busyStage)}
              onClick={handleCreateBlankWithSamplePdf}
              className="m3-btn m3-btn-outline h-11 min-h-0 w-full justify-start px-3.5 text-[12.5px]"
            >
              <FileText className="h-4 w-4 text-[var(--primary)]" />
              Open Sample 3-Page JEE PDF (Try Auto-Detect &amp; Crop)
            </button>
            <button
              type="button"
              disabled={Boolean(busyStage)}
              onClick={handleCreatePreCroppedDemo}
              className="m3-btn m3-btn-outline h-11 min-h-0 w-full justify-start px-3.5 text-[12.5px]"
            >
              <Sparkles className="h-4 w-4 text-[var(--secondary)]" />
              Create Fresh Pre-Cropped 6-Question Demo
            </button>
          </div>
        </section>
      </div>
    </MobileShell>
  );
}
