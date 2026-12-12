'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FileUp,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Wand2,
} from 'lucide-react';
import {
  buildCanonicalPdf2CbtJson,
  getCanonicalImageFilename,
  mergeCanonicalJsonIntoProject,
  migrateLegacyPdf2CbtJson,
  PDF2CBT_AI_SYSTEM_PROMPT,
  PDF2CBT_SCHEMA_SUMMARY,
  validatePdf2CbtJson,
} from '@/lib/pdf2cbt/schema';
import { formatBytes } from '@/lib/pdf2cbt/scoring';
import type { PdfCropperJsonOutput, StudioProject } from '@/lib/pdf2cbt/types';
import { getBlob, getBlobsForProject } from '@/lib/storage/db';
import { triggerFileDownload } from '@/lib/pdf2cbt/zip';
import { extractJsonErrorLine, JsonCodeEditor } from '@/components/ui/JsonCodeEditor';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { useApp } from '@/components/AppProvider';

interface JsonStudioStageProps {
  project: StudioProject;
  onProjectChange: (next: StudioProject) => Promise<void> | void;
  onGoToStep: (step: 'answer-key' | 'questions') => void;
}

export function JsonStudioStage({
  project,
  onProjectChange,
  onGoToStep,
}: JsonStudioStageProps) {
  const { settings, toast } = useApp();
  const [jsonText, setJsonText] = useState('');
  const [dirty, setDirty] = useState(false);
  const [diagTab, setDiagTab] = useState<'validation' | 'review' | 'assets'>('validation');
  const [allowOverwriteManual, setAllowOverwriteManual] = useState(false);
  const [blobMap, setBlobMap] = useState<Map<string, { blobId: string; size: number }>>(new Map());

  // AI Assistant Sheet
  const [aiSheetOpen, setAiSheetOpen] = useState(false);
  const [aiRunning, setAiRunning] = useState(false);
  const [aiNotesInput, setAiNotesInput] = useState('');
  const [aiPasteResponse, setAiPasteResponse] = useState('');
  const [selectedQs, setSelectedQs] = useState<number[]>([]);
  const [includeCropImages, setIncludeCropImages] = useState(false);
  const [showSystemPrompt, setShowSystemPrompt] = useState(false);

  const canonicalString = useMemo(() => {
    const obj = buildCanonicalPdf2CbtJson(project, { includeAnswerKey: true });
    return JSON.stringify(obj, null, 2);
  }, [project]);

  useEffect(() => {
    if (!dirty) {
      setJsonText(canonicalString);
    }
  }, [canonicalString, dirty]);

  useEffect(() => {
    let cancelled = false;
    getBlobsForProject(project.id).then((records) => {
      if (cancelled) return;
      const byId = new Map(records.map((r) => [r.id, r]));
      const byName = new Map<string, { blobId: string; size: number }>();
      for (const q of project.questions) {
        q.parts.forEach((p, idx) => {
          const rec = p.blobId ? byId.get(p.blobId) : undefined;
          if (rec) {
            byName.set(getCanonicalImageFilename(q.section, q.que, idx + 1), {
              blobId: rec.id,
              size: rec.size,
            });
          }
        });
      }
      setBlobMap(byName);
    });
    return () => {
      cancelled = true;
    };
  }, [project]);

  const parsedState = useMemo(() => {
    try {
      const value = JSON.parse(jsonText) as PdfCropperJsonOutput;
      const report = validatePdf2CbtJson(value, {
        availableBlobsByFilename: blobMap,
        project,
        requireImages: !project.sourcePdfBlobId,
      });
      return { ok: true as const, value, syntaxError: null, report };
    } catch (err) {
      const syntaxError = extractJsonErrorLine(
        jsonText,
        err instanceof Error ? err.message : 'Invalid JSON syntax',
      );
      return { ok: false as const, value: null, syntaxError, report: null };
    }
  }, [jsonText, blobMap, project]);

  const handleFormat = () => {
    if (!parsedState.ok) {
      toast('Fix the JSON syntax error before formatting.', 'error');
      return;
    }
    setJsonText(JSON.stringify(parsedState.value, null, 2));
    toast('Formatted JSON', 'success');
  };

  const handleSyncFromProject = () => {
    setJsonText(canonicalString);
    setDirty(false);
    toast('Regenerated canonical pdf2cbt v2.6.0 JSON from project', 'success');
  };

  const handleApplyToProject = async () => {
    if (!parsedState.ok || !parsedState.report?.valid) {
      toast('Resolve schema errors before applying JSON to project.', 'error');
      return;
    }
    const { updatedProject, protectedManualCount, appliedQuestionCount } =
      mergeCanonicalJsonIntoProject(project, parsedState.value, {
        allowOverwriteManualAnswers: allowOverwriteManual,
      });
    await onProjectChange(updatedProject);
    setDirty(false);
    toast(
      `Applied ${appliedQuestionCount} question(s)${
        protectedManualCount > 0 ? ` · Protected ${protectedManualCount} manually edited answer(s)` : ''
      }`,
      'success',
    );
  };

  const handleImportJsonFile = async (file: File) => {
    try {
      const text = await file.text();
      const raw = JSON.parse(text);
      const { data, migrated } = migrateLegacyPdf2CbtJson(raw);
      setJsonText(JSON.stringify(migrated ? data : raw, null, 2));
      setDirty(true);
      toast(
        migrated
          ? `Upgraded legacy ${file.name} to v2.6.0 — review & tap Apply`
          : `Loaded ${file.name} into editor — review & tap Apply`,
        'success',
      );
    } catch {
      toast('Selected file is not valid JSON.', 'error');
    }
  };

  const handleExportJson = () => {
    const slug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pdf2cbt-data';
    triggerFileDownload(new Blob([jsonText], { type: 'application/json' }), `${slug}-data.json`);
    toast('Downloaded data.json', 'success');
  };

  const buildExternalPromptText = () => {
    return [
      '=== SYSTEM PROMPT ===',
      PDF2CBT_AI_SYSTEM_PROMPT,
      '',
      '=== CANONICAL PDF2CBT V2.6.0 SCHEMA ===',
      JSON.stringify(PDF2CBT_SCHEMA_SUMMARY, null, 2),
      '',
      selectedQs.length > 0
        ? `=== TARGET QUESTIONS TO REGENERATE: ${selectedQs.join(', ')} ===`
        : '=== TARGET: ALL QUESTIONS ===',
      '',
      '=== CURRENT DATA.JSON ===',
      jsonText || canonicalString,
      aiNotesInput.trim() ? `\n=== ADDITIONAL SOURCE NOTES / TEXT ===\n${aiNotesInput.trim()}` : '',
    ].join('\n');
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(buildExternalPromptText());
      toast('Copied grounded pdf2cbt AI prompt to clipboard', 'success');
    } catch {
      toast('Clipboard permission unavailable in this browser.', 'warning');
    }
  };

  const applyAiOutputPayload = async (rawStr: string) => {
    const cleaned = rawStr
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    let obj: unknown;
    try {
      obj = JSON.parse(cleaned);
    } catch {
      toast('Pasted AI output is not valid parseable JSON.', 'error');
      return;
    }
    const candidate =
      obj && typeof obj === 'object' && 'pdf2cbtJson' in obj
        ? (obj as { pdf2cbtJson: PdfCropperJsonOutput }).pdf2cbtJson
        : (obj as PdfCropperJsonOutput);

    if (!candidate || typeof candidate !== 'object' || !candidate.pdfCropperData) {
      toast('JSON missing pdfCropperData property required by pdf2cbt.', 'error');
      return;
    }

    // If user selected specific questions to regenerate, splice ONLY those questions safely
    let finalJson: PdfCropperJsonOutput = candidate;
    if (selectedQs.length > 0 && parsedState.ok && parsedState.value) {
      const base = structuredClone(parsedState.value);
      const selectedSet = new Set(selectedQs);
      for (const [subj, secs] of Object.entries(candidate.pdfCropperData)) {
        for (const [sec, qs] of Object.entries(secs)) {
          for (const [qKey, qData] of Object.entries(qs)) {
            if (selectedSet.has(qData.que)) {
              base.pdfCropperData[subj] ??= {};
              base.pdfCropperData[subj][sec] ??= {};
              base.pdfCropperData[subj][sec][qKey] = qData;
              const ak = candidate.testAnswerKey?.[subj]?.[sec]?.[qKey];
              if (ak) {
                base.testAnswerKey ??= {};
                base.testAnswerKey[subj] ??= {};
                base.testAnswerKey[subj][sec] ??= {};
                base.testAnswerKey[subj][sec][qKey] = ak;
              }
            }
          }
        }
      }
      finalJson = base;
    }

    // Preserve any manually locked answers silently inside generated editor preview
    for (const q of project.questions) {
      if (q.answerKey.manuallyEdited && q.answerKey.correctAnswer !== null) {
        finalJson.testAnswerKey ??= {};
        finalJson.testAnswerKey[q.subject] ??= {};
        finalJson.testAnswerKey[q.subject][q.section] ??= {};
        finalJson.testAnswerKey[q.subject][q.section][String(q.que)] = {
          type: q.type,
          ...(q.type !== 'nat' ? { answerOptions: q.answerOptions || '4' } : {}),
          correctAnswer: q.answerKey.correctAnswer,
        };
      }
    }

    setJsonText(JSON.stringify(finalJson, null, 2));
    setDirty(true);
    setAiSheetOpen(false);
    toast('Loaded generated JSON into editor (manual answers protected). Review & tap Apply.', 'success');
  };

  const handleRunAiGenerate = async () => {
    if (settings.ai.mode === 'offline') {
      handleSyncFromProject();
      setAiSheetOpen(false);
      return;
    }
    setAiRunning(true);
    try {
      const imagesBase64: Array<{ label: string; dataUrl: string }> = [];
      if (includeCropImages) {
        const pool = selectedQs.length
          ? project.questions.filter((q) => selectedQs.includes(q.que))
          : project.questions;
        for (const q of pool.slice(0, 4)) {
          const blobId = q.parts[0]?.blobId;
          if (!blobId) continue;
          const blob = await getBlob(blobId);
          if (!blob) continue;
          const dataUrl = await new Promise<string>((res, rej) => {
            const fr = new FileReader();
            fr.onload = () => res(String(fr.result));
            fr.onerror = () => rej(new Error('Image encode error'));
            fr.readAsDataURL(blob);
          });
          imagesBase64.push({
            label: getCanonicalImageFilename(q.section, q.que, 1),
            dataUrl,
          });
        }
      }

      const res = await fetch('/api/ai/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'json-assist',
          projectSummaryJson: jsonText || canonicalString,
          rawTextInput: aiNotesInput.trim() || undefined,
          selectedQuestionNumbers: selectedQs.length ? selectedQs : undefined,
          imagesBase64: imagesBase64.length ? imagesBase64 : undefined,
          clientConfig: {
            useServerEnv: settings.ai.mode === 'server-env',
            baseUrl: settings.ai.baseUrl,
            model: settings.ai.model,
            apiKey: settings.ai.apiKey,
          },
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; result?: unknown };
      if (!res.ok || !data.result) {
        throw new Error(data.error || 'AI generation failed.');
      }
      await applyAiOutputPayload(JSON.stringify(data.result));
    } catch (err) {
      toast(err instanceof Error ? err.message : 'AI request failed.', 'error');
    } finally {
      setAiRunning(false);
    }
  };

  const report = parsedState.report;
  const errorCount = parsedState.syntaxError ? 1 : report?.errors.length ?? 0;
  const warningCount = report?.warnings.length ?? 0;

  return (
    <div className="space-y-3">
      {/* Status Strip */}
      <div className="m3-card flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          {errorCount === 0 ? (
            <CheckCircle2 className="h-5 w-5 text-[var(--success)]" />
          ) : (
            <AlertCircle className="h-5 w-5 text-[var(--error)]" />
          )}
          <div>
            <p className="text-[13px] font-bold">
              {errorCount === 0
                ? 'Valid pdf2cbt v2.6.0 Schema'
                : parsedState.syntaxError
                  ? `JSON Syntax Error (Line ${parsedState.syntaxError.line ?? '?'})`
                  : `${errorCount} Schema Error${errorCount > 1 ? 's' : ''}`}
            </p>
            <p className="text-[11px] text-[var(--on-surface-muted)]">
              {warningCount} warning{warningCount !== 1 ? 's' : ''} · {report?.manualReview.length ?? 0} manual review
              {dirty ? ' · Unapplied edits' : ' · Synced'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setAiSheetOpen(true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--secondary-container)] px-3 text-xs font-bold text-[var(--on-secondary-container)]"
        >
          <Sparkles className="h-3.5 w-3.5" />
          AI Assist
        </button>
      </div>

      {/* Editor Toolbar */}
      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
        <button
          type="button"
          onClick={handleSyncFromProject}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-[var(--primary-container)] px-3 text-xs font-semibold text-[var(--on-primary-container)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Generate JSON
        </button>
        <button
          type="button"
          onClick={handleFormat}
          className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-3 text-xs font-semibold"
        >
          <Wand2 className="h-3.5 w-3.5" />
          Format
        </button>
        <label className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-3 text-xs font-semibold">
          <FileUp className="h-3.5 w-3.5" />
          Import
          <input
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImportJsonFile(f);
              e.target.value = '';
            }}
          />
        </label>
        <button
          type="button"
          onClick={handleExportJson}
          className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-3 text-xs font-semibold"
        >
          <Download className="h-3.5 w-3.5" />
          Export
        </button>
      </div>

      {/* Lightweight Syntax-Highlighted Editor */}
      <JsonCodeEditor
        value={jsonText}
        onChange={(next) => {
          setJsonText(next);
          setDirty(true);
        }}
        errorLine={parsedState.syntaxError?.line ?? null}
        heightClass="h-[310px]"
      />

      {dirty && (
        <div className="m3-card-tonal flex flex-col gap-2.5 p-3">
          <label className="flex items-center gap-2 text-[11.5px] font-medium text-[var(--on-surface-variant)]">
            <input
              type="checkbox"
              checked={allowOverwriteManual}
              onChange={(e) => setAllowOverwriteManual(e.target.checked)}
              className="h-4 w-4 accent-[var(--primary)]"
            />
            Allow overwriting locked manually verified answer keys
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSyncFromProject}
              className="m3-btn m3-btn-outline h-10 min-h-0 flex-1 text-xs"
            >
              Discard
            </button>
            <button
              type="button"
              disabled={!parsedState.ok || !parsedState.report?.valid}
              onClick={handleApplyToProject}
              className="m3-btn m3-btn-primary h-10 min-h-0 flex-[1.5] text-xs"
            >
              <Check className="h-4 w-4" />
              Apply JSON to Project
            </button>
          </div>
        </div>
      )}

      {/* Diagnostics Tabs: Validation | Manual Review | Asset Map */}
      <div className="m3-card overflow-hidden">
        <div className="grid grid-cols-3 border-b border-[var(--outline-variant)] bg-[var(--surface-container)] p-1 text-[11.5px] font-bold">
          {(
            [
              ['validation', `Issues (${errorCount + warningCount})`],
              ['review', `Review (${report?.manualReview.length ?? 0})`],
              ['assets', `Assets (${report?.assetMap.length ?? 0})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setDiagTab(id)}
              className={`h-8 rounded-xl transition-colors ${
                diagTab === id
                  ? 'bg-[var(--surface-container-low)] text-[var(--primary)] shadow-xs'
                  : 'text-[var(--on-surface-variant)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="max-h-56 overflow-y-auto p-3 text-[12px]">
          {diagTab === 'validation' && (
            <div className="space-y-2">
              {parsedState.syntaxError && (
                <div className="rounded-xl bg-[var(--error-container)] p-2.5 text-[var(--on-error-container)]">
                  <p className="font-mono text-[11px] font-bold">
                    Line {parsedState.syntaxError.line ?? '?'}, Col {parsedState.syntaxError.column ?? '?'}
                  </p>
                  <p className="mt-0.5">{parsedState.syntaxError.message}</p>
                </div>
              )}
              {report?.errors.map((e, i) => (
                <div key={`e-${i}`} className="rounded-xl bg-[var(--error-container)] p-2.5 text-[var(--on-error-container)]">
                  <p className="font-mono text-[10.5px] font-bold">{e.path}</p>
                  <p className="mt-0.5">{e.message}</p>
                </div>
              ))}
              {report?.warnings.map((w, i) => (
                <div key={`w-${i}`} className="flex items-start gap-2 rounded-xl bg-[var(--warning-container)] p-2.5 text-[var(--on-warning-container)]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <div className="min-w-0">
                    <p className="truncate font-mono text-[10.5px] font-bold">{w.path}</p>
                    <p>{w.message}</p>
                  </div>
                </div>
              ))}
              {errorCount === 0 && warningCount === 0 && (
                <p className="py-4 text-center text-xs font-medium text-[var(--success)]">
                  All strict pdf2cbt v2.6.0 schema checks passed with zero issues.
                </p>
              )}
            </div>
          )}

          {diagTab === 'review' && (
            <div className="space-y-2">
              {report?.manualReview.length ? (
                report.manualReview.map((item, i) => (
                  <div
                    key={i}
                    className="flex items-start justify-between gap-2 rounded-xl bg-[var(--surface-container)] p-2.5"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-[11.5px] font-bold">
                        Q.{item.que} · {item.section}
                      </p>
                      <p className="mt-0.5 text-[11.5px] text-[var(--on-surface-muted)]">{item.reason}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onGoToStep('answer-key')}
                      className="shrink-0 rounded-full bg-[var(--primary-container)] px-2.5 py-1 text-[11px] font-bold text-[var(--on-primary-container)]"
                    >
                      Fix
                    </button>
                  </div>
                ))
              ) : (
                <p className="py-4 text-center text-xs font-medium text-[var(--success)]">
                  No questions flagged for manual review.
                </p>
              )}
            </div>
          )}

          {diagTab === 'assets' && (
            <div className="space-y-1.5">
              {report?.assetMap.length ? (
                report.assetMap.map((a, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between gap-2 rounded-xl bg-[var(--surface-container)] px-2.5 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[var(--on-surface-muted)]" />
                      <span className="truncate font-mono text-[11px]">{a.filename}</span>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                        a.present
                          ? 'bg-[var(--success-container)] text-[var(--on-success-container)]'
                          : project.sourcePdfBlobId
                            ? 'bg-[var(--warning-container)] text-[var(--on-warning-container)]'
                            : 'bg-[var(--error-container)] text-[var(--on-error-container)]'
                      }`}
                    >
                      {a.present ? formatBytes(a.size || 0) : project.sourcePdfBlobId ? 'From PDF' : 'Missing'}
                    </span>
                  </div>
                ))
              ) : (
                <p className="py-4 text-center text-xs text-[var(--on-surface-muted)]">
                  No cropped assets mapped yet.
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* AI JSON Generation Assistant Sheet */}
      <BottomSheet
        open={aiSheetOpen}
        onClose={() => setAiSheetOpen(false)}
        title="AI JSON Generation Assistant"
        subtitle={
          settings.ai.mode === 'offline'
            ? 'Offline Mode — copy schema-grounded prompt or paste JSON below'
            : `Connected (${settings.ai.mode === 'server-env' ? 'Server key' : settings.ai.model})`
        }
        footer={
          <div className="flex items-center gap-2">
            <button type="button" onClick={handleCopyPrompt} className="m3-btn m3-btn-outline flex-1 text-xs">
              <ClipboardCopy className="h-3.5 w-3.5" />
              Copy Prompt
            </button>
            <button
              type="button"
              onClick={handleRunAiGenerate}
              disabled={aiRunning}
              className="m3-btn m3-btn-primary flex-[1.4] text-xs"
            >
              {aiRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {settings.ai.mode === 'offline' ? 'Assemble Offline' : 'Run AI Assist'}
            </button>
          </div>
        }
      >
        <div className="space-y-3.5">
          <div className="flex items-start gap-2 rounded-2xl bg-[var(--primary-container)]/60 p-3 text-[12px] text-[var(--on-primary-container)]">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Manually verified answers are automatically protected and will never be silently modified by AI regeneration.
            </span>
          </div>

          {/* Select specific questions to regenerate */}
          {project.questions.length > 0 && (
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--on-surface-muted)]">
                  Regenerate selected questions (empty = all)
                </span>
                {selectedQs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedQs([])}
                    className="text-[11px] font-semibold text-[var(--primary)]"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {project.questions.map((q) => {
                  const active = selectedQs.includes(q.que);
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() =>
                        setSelectedQs((prev) =>
                          prev.includes(q.que) ? prev.filter((x) => x !== q.que) : [...prev, q.que],
                        )
                      }
                      className={`h-8 rounded-full px-2.5 font-mono text-xs font-bold ${
                        active
                          ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                          : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
                      }`}
                    >
                      Q.{q.que}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--on-surface-muted)]">
              Optional raw source text / answer key notes
            </label>
            <textarea
              rows={3}
              value={aiNotesInput}
              onChange={(e) => setAiNotesInput(e.target.value)}
              placeholder="Paste raw question metadata, marking edits, or answer key hints…"
              className="w-full rounded-2xl border border-[var(--outline-variant)] bg-[var(--surface)] p-2.5 text-xs outline-none focus:border-[var(--primary)]"
            />
          </div>

          {settings.ai.mode !== 'offline' && (
            <label className="flex items-center gap-2 text-xs font-medium text-[var(--on-surface-variant)]">
              <input
                type="checkbox"
                checked={includeCropImages}
                onChange={(e) => setIncludeCropImages(e.target.checked)}
                className="h-4 w-4 accent-[var(--primary)]"
              />
              Attach cropped question PNGs (up to 4 images) for vision analysis
            </label>
          )}

          {/* Paste external LLM JSON result (great for offline/free workflow) */}
          <div className="space-y-1.5 border-t border-[var(--outline-variant)] pt-3">
            <label className="block text-xs font-semibold text-[var(--on-surface-muted)]">
              Or paste raw JSON response from an external AI
            </label>
            <textarea
              rows={3}
              value={aiPasteResponse}
              onChange={(e) => setAiPasteResponse(e.target.value)}
              placeholder='Paste parseable JSON ({ "appVersion": "2.6.0", "pdfCropperData": ... })'
              className="w-full rounded-2xl border border-[var(--outline-variant)] bg-[var(--surface)] p-2.5 font-mono text-[11px] outline-none focus:border-[var(--primary)]"
            />
            {aiPasteResponse.trim() && (
              <button
                type="button"
                onClick={() => applyAiOutputPayload(aiPasteResponse)}
                className="m3-btn m3-btn-tonal h-9 min-h-0 w-full text-xs"
              >
                Load &amp; Validate Pasted AI JSON
              </button>
            )}
          </div>

          {/* Toggleable exact system prompt */}
          <div className="border-t border-[var(--outline-variant)] pt-2">
            <button
              type="button"
              onClick={() => setShowSystemPrompt((v) => !v)}
              className="text-xs font-semibold text-[var(--primary)]"
            >
              {showSystemPrompt ? 'Hide' : 'Inspect'} embedded pdf2cbt AI system prompt
            </button>
            {showSystemPrompt && (
              <pre className="mt-2 max-h-44 overflow-y-auto whitespace-pre-wrap rounded-xl bg-[var(--surface-container)] p-2.5 font-mono text-[10.5px] leading-relaxed text-[var(--on-surface-variant)]">
                {PDF2CBT_AI_SYSTEM_PROMPT}
              </pre>
            )}
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
