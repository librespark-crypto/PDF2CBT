'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  Check,
  Download,
  FileJson,
  Loader2,
  Save,
  Trash2,
  Upload,
  Eye,
  Wand2,
  AlertTriangle,
  X,
} from 'lucide-react';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { JsonCodeEditor } from '@/components/ui/JsonCodeEditor';
import {
  cropPdfRegionToPngBlob,
} from '@/lib/pdf/engine';
import { getCanonicalImageFilename } from '@/lib/pdf2cbt/schema';
import {
  previewPatternMatches,
  runPatternCrop,
  yieldToMain,
  type PatternCropProgress,
  type PatternCropResult,
  type PreviewMatch,
} from '@/lib/pattern-cropper/engine';
import {
  extractPatternModeConfig,
  patternConfigInputSchema,
  type PatternModeConfig,
} from '@/lib/pattern-cropper/schema';
import { BUILT_IN_PATTERN_CONFIGS } from '@/lib/pattern-cropper/builtinConfigs';
import {
  deletePatternConfig,
  listPatternConfigs,
  putBlob,
  savePatternConfig,
  type SavedPatternConfig,
} from '@/lib/storage/db';
import { useApp } from '@/components/AppProvider';

interface PatternCropperPanelProps {
  open: boolean;
  onClose: () => void;
  pdfDoc: PDFDocumentProxy | null;
  rotation: number;
  currentPage: number;
  projectId: string;
  cropRenderScale: number;
  onApply: (result: PatternCropResult) => void;
}

const CONFIG_SCHEMA_URL =
  'https://cdn.jsdelivr.net/gh/TheMoonVyy/pdf2cbt@prod/schema/pattern-cropper-config/v1.json';

function serializeConfig(config: PatternModeConfig): string {
  return JSON.stringify({ $schema: CONFIG_SCHEMA_URL, patternModeConfig: config }, null, 2);
}

function safeParse(text: string): { config?: PatternModeConfig; error?: string } {
  try {
    const obj = JSON.parse(text);
    const parsed = patternConfigInputSchema.parse(obj);
    return { config: extractPatternModeConfig(parsed) };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Invalid JSON' };
  }
}

export function PatternCropperPanel({
  open,
  onClose,
  pdfDoc,
  rotation,
  currentPage,
  projectId,
  cropRenderScale,
  onApply,
}: PatternCropperPanelProps) {
  const { toast } = useApp();
  const [configText, setConfigText] = useState<string>(() =>
    serializeConfig(BUILT_IN_PATTERN_CONFIGS[0].build()),
  );
  const [source, setSource] = useState<'builtin' | 'saved' | 'file'>('builtin');
  const [builtInId, setBuiltInId] = useState(BUILT_IN_PATTERN_CONFIGS[0].id);
  const [savedConfigs, setSavedConfigs] = useState<SavedPatternConfig[]>([]);
  const [savedId, setSavedId] = useState<string>('');
  const [saveName, setSaveName] = useState('');
  const [showSaveRow, setShowSaveRow] = useState(false);

  const [preview, setPreview] = useState<PreviewMatch[] | null>(null);
  const [previewSubjects, setPreviewSubjects] = useState<string[]>([]);
  const [previewing, setPreviewing] = useState(false);

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<PatternCropProgress | null>(null);

  const parsed = useMemo(() => safeParse(configText), [configText]);
  const configError = parsed.error ?? null;
  const configValid = !!parsed.config;

  const refreshSaved = useCallback(async () => {
    try {
      const list = await listPatternConfigs();
      setSavedConfigs(list);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void Promise.resolve().then(refreshSaved);
  }, [open, refreshSaved]);

  const loadBuiltIn = (id: string) => {
    const cfg = BUILT_IN_PATTERN_CONFIGS.find((b) => b.id === id);
    if (cfg) {
      setBuiltInId(id);
      setSource('builtin');
      setConfigText(serializeConfig(cfg.build()));
      setPreview(null);
    }
  };

  const loadSaved = async (id: string) => {
    const rec = await listPatternConfigs().then((l) => l.find((c) => c.id === id));
    if (rec) {
      setSavedId(id);
      setSource('saved');
      setConfigText(serializeConfig(rec.config));
      setPreview(null);
    }
  };

  const handleLoadFile = async (file: File) => {
    try {
      const text = await file.text();
      const result = safeParse(text);
      if (result.error) {
        toast(`Config error: ${result.error}`, 'error');
        return;
      }
      setSource('file');
      setConfigText(serializeConfig(result.config!));
      setPreview(null);
      toast('Config loaded from file', 'success');
    } catch {
      toast('Could not read the JSON file.', 'error');
    }
  };

  const handleSave = async () => {
    if (!configValid) {
      toast('Fix the config errors before saving.', 'error');
      return;
    }
    const name = (saveName || 'Pattern config').trim();
    await savePatternConfig({ id: crypto.randomUUID(), name, config: parsed.config! });
    setShowSaveRow(false);
    setSaveName('');
    await refreshSaved();
    toast(`Saved “${name}” to device`, 'success');
  };

  const handleExport = () => {
    if (!configValid) {
      toast('Fix the config errors before exporting.', 'error');
      return;
    }
    const blob = new Blob([serializeConfig(parsed.config!)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'pattern-cropper-config.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  const handlePreview = async () => {
    if (!pdfDoc) {
      toast('Load a PDF first.', 'error');
      return;
    }
    if (!configValid) {
      toast('Config has errors.', 'error');
      return;
    }
    setPreviewing(true);
    try {
      const res = await previewPatternMatches(parsed.config!, pdfDoc, currentPage, rotation);
      setPreviewSubjects(res.subjects);
      setPreview(res.matches);
      if (res.matches.length === 0) {
        toast('No matches on this page — adjust the config.', 'warning');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Preview failed.', 'error');
    } finally {
      setPreviewing(false);
    }
  };

  const handleRun = async () => {
    if (!pdfDoc) {
      toast('Load a PDF first.', 'error');
      return;
    }
    if (!configValid) {
      toast('Config has errors.', 'error');
      return;
    }
    setRunning(true);
    setProgress({ page: 1, totalPages: pdfDoc.numPages, stage: 'extract', message: 'Starting…' });
    try {
      const result = await runPatternCrop(parsed.config!, pdfDoc, {
        rotation,
        onProgress: (p) => setProgress(p),
      });
      const totalParts = result.questions.reduce((count, q) => count + q.parts.length, 0);
      let renderedParts = 0;
      for (const question of result.questions) {
        for (let partIndex = 0; partIndex < question.parts.length; partIndex++) {
          const part = question.parts[partIndex];
          renderedParts += 1;
          setProgress({
            page: renderedParts,
            totalPages: Math.max(1, totalParts),
            stage: 'render',
            message: `Rendering crop ${renderedParts}/${totalParts} (Q.${question.que})…`,
          });
          try {
            const rendered = await cropPdfRegionToPngBlob({
              pdf: pdfDoc,
              coords: part.coords,
              scale: cropRenderScale,
              rotation: part.rotation,
            });
            const blobId = crypto.randomUUID();
            await putBlob({
              id: blobId,
              projectId,
              category: 'question-image',
              mimeType: 'image/png',
              filename: getCanonicalImageFilename(question.section, question.que, partIndex + 1),
              blob: rendered.blob,
            });
            part.blobId = blobId;
            part.width = rendered.width;
            part.height = rendered.height;
          } catch {
            result.stats.warnings.push(`Could not render the image crop for Q.${question.que} on page ${part.coords.page}; it remains editable from the source PDF.`);
          }
          await yieldToMain();
        }
      }
      onApply(result);
      toast(
        `Detected ${result.stats.questionsDetected} questions across ${result.stats.pagesProcessed} pages.`,
        'success',
      );
      if (result.stats.warnings.length > 0) {
        toast(result.stats.warnings.join(' '), 'warning');
      }
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Cropper failed.', 'error');
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  const runPct =
    progress && progress.totalPages > 0
      ? Math.round((progress.page / progress.totalPages) * 100)
      : 0;

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Pattern Mode"
      subtitle="Text-pattern auto-crop (matches TheMoonVyy/pdf2cbt configs)"
      maxHeightClass="max-h-[92dvh]"
    >
      <div className="flex flex-col gap-3">
        {/* Config source selector */}
        <div className="flex flex-col gap-1.5">
          <label className="text-[12px] font-semibold text-[var(--on-surface-variant)]">
            Select Pattern Config
          </label>
          <select
            value={source === 'builtin' ? `b:${builtInId}` : source === 'saved' ? `s:${savedId}` : 'f'}
            onChange={(e) => {
              const v = e.target.value;
              if (v.startsWith('b:')) loadBuiltIn(v.slice(2));
              else if (v.startsWith('s:')) loadSaved(v.slice(2));
            }}
            className="h-11 rounded-2xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-3 text-[14px] font-semibold"
          >
            <optgroup label="Built-in">
              {BUILT_IN_PATTERN_CONFIGS.map((b) => (
                <option key={b.id} value={`b:${b.id}`}>
                  {b.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Saved on device">
              {savedConfigs.length === 0 && <option value="none">— none saved —</option>}
              {savedConfigs.map((c) => (
                <option key={c.id} value={`s:${c.id}`}>
                  {c.name}
                </option>
              ))}
            </optgroup>
            <option value="f">Loaded from file…</option>
          </select>
        </div>

        {/* File load */}
        <label className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-3 text-[13px] font-semibold">
          <Upload className="h-4 w-4" />
          Load Config (JSON file)
          <input
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleLoadFile(f);
              e.target.value = '';
            }}
          />
        </label>

        <button
          type="button"
          onClick={handleExport}
          disabled={!configValid}
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-3 text-[13px] font-semibold disabled:opacity-45"
        >
          <Download className="h-4 w-4" />
          Export compatible JSON
        </button>

        {/* Manage saved configs */}
        {savedConfigs.length > 0 && (
          <div className="rounded-2xl border border-[var(--outline-variant)] p-2">
            <p className="px-1 pb-1 text-[12px] font-semibold text-[var(--on-surface-variant)]">
              Manage saved configs
            </p>
            <div className="flex max-h-36 flex-col gap-1 overflow-y-auto">
              {savedConfigs.map((c) => (
                <div key={c.id} className="flex items-center gap-1.5 px-1">
                  <button
                    type="button"
                    onClick={() => loadSaved(c.id)}
                    className="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-xl bg-[var(--surface-container)] px-2.5 text-left text-[12.5px] font-semibold"
                  >
                    <FileJson className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{c.name}</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await deletePatternConfig(c.id);
                      await refreshSaved();
                      toast(`Deleted “${c.name}”`, 'default');
                    }}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-container)] text-[var(--error)]"
                    aria-label={`Delete ${c.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Editor */}
        <div>
          <div className="mb-1 flex items-center justify-between">
            <p className="text-[12px] font-semibold text-[var(--on-surface-variant)]">
              Config editor (add / edit / delete patterns)
            </p>
            <button
              type="button"
              onClick={() => setShowSaveRow((v) => !v)}
              className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--outline-variant)] px-2.5 text-[11.5px] font-semibold"
            >
              <Save className="h-3.5 w-3.5" />
              Save
            </button>
          </div>
          {showSaveRow && (
            <div className="mb-2 flex items-center gap-1.5">
              <input
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                placeholder="Config name"
                className="h-10 flex-1 rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-3 text-[13px]"
              />
              <button
                type="button"
                onClick={handleSave}
                className="h-10 rounded-xl bg-[var(--primary)] px-3 text-[12px] font-bold text-[var(--on-primary)]"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setShowSaveRow(false)}
                className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--surface-container)]"
                aria-label="Cancel save"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
          <div className="h-[300px] overflow-hidden rounded-2xl border border-[var(--outline-variant)]">
            <JsonCodeEditor
              value={configText}
              onChange={setConfigText}
              heightClass="h-[300px]"
            />
          </div>
          {configError ? (
            <p className="mt-1 flex items-start gap-1 text-[11.5px] font-medium text-[var(--error)]">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="break-words">{configError}</span>
            </p>
          ) : (
            <p className="mt-1 flex items-center gap-1 text-[11.5px] font-medium text-[var(--success)]">
              <Check className="h-3.5 w-3.5" /> Config looks valid
            </p>
          )}
        </div>

        {/* Preview of matches on current page */}
        <div className="rounded-2xl border border-[var(--outline-variant)] p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-[12.5px] font-bold">Match preview — page {currentPage}</p>
            <button
              type="button"
              onClick={handlePreview}
              disabled={!configValid || previewing || !pdfDoc}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--secondary-container)] px-3 text-[12px] font-semibold text-[var(--on-secondary-container)] disabled:opacity-50"
            >
              {previewing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
              Preview
            </button>
          </div>
          {preview && (
            <div className="flex flex-col gap-2">
              <p className="text-[12px] text-[var(--on-surface-muted)]">
                Subjects found:{' '}
                {previewSubjects.length ? previewSubjects.join(', ') : 'none'}
              </p>
              {preview.length === 0 ? (
                <p className="text-[12px] text-[var(--error)]">
                  No question matches on this page. Try another page or adjust the config
                  (subject/section/question patterns).
                </p>
              ) : (
                <div className="max-h-40 overflow-y-auto rounded-xl bg-[var(--surface-container)] p-2 text-[11.5px]">
                  {preview.slice(0, 60).map((m, i) => (
                    <div key={i} className="flex items-center gap-2 py-0.5">
                      <span className="rounded bg-[var(--primary-container)] px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-[var(--on-primary-container)]">
                        {m.subject}
                      </span>
                      <span className="text-[var(--on-surface-muted)]">{m.section}</span>
                      <span className="font-mono font-bold">Q.{m.que}</span>
                    </div>
                  ))}
                  {preview.length > 60 && (
                    <p className="pt-1 text-[11px] text-[var(--on-surface-muted)]">
                      +{preview.length - 60} more…
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Run */}
        <div className="sticky bottom-0 -mx-5 border-t border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-5 py-3">
          {running ? (
            <div className="flex flex-col gap-1.5">
              <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-container)]">
                <div
                  className="h-full rounded-full bg-[var(--primary)] transition-all"
                  style={{ width: `${runPct}%` }}
                />
              </div>
              <p className="text-center text-[12px] font-semibold text-[var(--on-surface-variant)]">
                {progress?.message ?? 'Working…'} ({runPct}%)
              </p>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleRun}
              disabled={!configValid || !pdfDoc}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[var(--primary)] text-[15px] font-bold text-[var(--on-primary)] disabled:opacity-50"
            >
              <Wand2 className="h-5 w-5" />
              Run Cropper on all pages
            </button>
          )}
        </div>
      </div>
    </BottomSheet>
  );
}
