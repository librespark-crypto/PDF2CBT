'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Crop,
  FileUp,
  Loader2,
  Lock,
  ScanText,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  answersAreEqual,
  buildCanonicalPdf2CbtJson,
  formatAnswerLabel,
  getOptionCount,
  optionNumberToLabel,
  parseAnswerStringForType,
  parseBulkAnswerKeyText,
  type ParsedBulkAnswerRow,
} from '@/lib/pdf2cbt/schema';
import type {
  PdfCropperJsonOutput,
  QuestionAnswer,
  QuestionMsmAnswerType,
  StudioProject,
  StudioQuestion,
} from '@/lib/pdf2cbt/types';
import { deleteBlob, getBlob, putBlob } from '@/lib/storage/db';
import {
  cropPdfRegionToPngBlob,
  destroyPdfDoc,
  extractTextFromPdfPage,
  openPdfFromBlob,
  releaseCanvas,
  renderPdfPageToCanvas,
  type RenderedPageInfo,
} from '@/lib/pdf/engine';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { BlobImage } from '@/components/ui/BlobImage';
import { useApp } from '@/components/AppProvider';

interface AnswerKeyStageProps {
  project: StudioProject;
  onProjectChange: (next: StudioProject) => Promise<void> | void;
}

type KeyFilter = 'all' | 'review' | 'verified' | 'missing' | 'conflicts';
type KeyRect = { x1: number; y1: number; x2: number; y2: number };

export function AnswerKeyStage({ project, onProjectChange }: AnswerKeyStageProps) {
  const { settings, toast } = useApp();
  const [filter, setFilter] = useState<KeyFilter>('all');
  const [editingQId, setEditingQId] = useState<string | null>(null);
  const [draftAnswer, setDraftAnswer] = useState<QuestionAnswer>(null);
  const [natInput, setNatInput] = useState('');
  const [natError, setNatError] = useState<string | null>(null);
  const [draftVerified, setDraftVerified] = useState(true);

  // Bulk import sheet
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkOverwriteManual, setBulkOverwriteManual] = useState(false);
  const [lastConflicts, setLastConflicts] = useState<string[]>([]);

  // Answer-Key PDF Viewer & Region Crop Sheet
  const [pdfSheetOpen, setPdfSheetOpen] = useState(false);
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement>(null);
  const pdfTaskRef = useRef<RenderTask | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [akNumPages, setAkNumPages] = useState(project.answerKeyPdfPageCount || 0);
  const [akPage, setAkPage] = useState(1);
  const [akPageInfo, setAkPageInfo] = useState<RenderedPageInfo | null>(null);
  const [akLoading, setAkLoading] = useState(false);
  const [akRect, setAkRect] = useState<KeyRect | null>(null);
  const [aiDetecting, setAiDetecting] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; box: DOMRect } | null>(null);

  const ordered = useMemo(
    () => [...project.questions].sort((a, b) => a.order - b.order),
    [project.questions],
  );

  // Detect duplicate Q#s inside the same section automatically
  const duplicateQIds = useMemo(() => {
    const seen = new Map<string, string[]>();
    for (const q of ordered) {
      const k = `${q.section}||${q.que}`;
      const list = seen.get(k) ?? [];
      list.push(q.id);
      seen.set(k, list);
    }
    const dups = new Set<string>();
    for (const ids of seen.values()) {
      if (ids.length > 1) ids.forEach((id) => dups.add(id));
    }
    return dups;
  }, [ordered]);

  const counts = useMemo(() => {
    let verified = 0;
    let review = 0;
    let missing = 0;
    let conflicts = 0;
    for (const q of ordered) {
      const hasAns = q.answerKey.correctAnswer !== null && q.answerKey.correctAnswer !== undefined;
      if (q.answerKey.conflict || duplicateQIds.has(q.id)) conflicts++;
      if (!hasAns) missing++;
      else if (q.answerKey.verified) verified++;
      else review++;
    }
    return { all: ordered.length, verified, review, missing, conflicts };
  }, [ordered, duplicateQIds]);

  const visible = useMemo(() => {
    return ordered.filter((q) => {
      const hasAns = q.answerKey.correctAnswer !== null && q.answerKey.correctAnswer !== undefined;
      if (filter === 'verified') return hasAns && q.answerKey.verified;
      if (filter === 'review') return hasAns && !q.answerKey.verified;
      if (filter === 'missing') return !hasAns;
      if (filter === 'conflicts') return Boolean(q.answerKey.conflict) || duplicateQIds.has(q.id);
      return true;
    });
  }, [ordered, filter, duplicateQIds]);

  const editingQ: StudioQuestion | null = useMemo(
    () => ordered.find((q) => q.id === editingQId) ?? null,
    [ordered, editingQId],
  );

  const parsedBulkPreview: ParsedBulkAnswerRow[] = useMemo(
    () => (bulkText.trim() ? parseBulkAnswerKeyText(bulkText, ordered) : []),
    [bulkText, ordered],
  );

  const openEditor = (q: StudioQuestion) => {
    setEditingQId(q.id);
    setDraftAnswer(q.answerKey.correctAnswer !== null ? structuredClone(q.answerKey.correctAnswer) : null);
    setNatInput(q.type === 'nat' && typeof q.answerKey.correctAnswer === 'string' ? q.answerKey.correctAnswer : '');
    setNatError(null);
    setDraftVerified(true);
  };

  const saveManualAnswer = async (moveNext = false) => {
    if (!editingQ) return;
    let finalVal: QuestionAnswer = draftAnswer;

    if (editingQ.type === 'nat' && finalVal !== 'BONUS' && finalVal !== 'DROPPED') {
      const parsed = parseAnswerStringForType(natInput, 'nat');
      if (parsed.error) {
        setNatError(parsed.error);
        return;
      }
      finalVal = parsed.value;
    }

    const now = Date.now();
    const nextQs = project.questions.map((q) => {
      if (q.id !== editingQ.id) return q;
      return {
        ...q,
        answerKey: {
          correctAnswer: finalVal,
          detectedAnswer: q.answerKey.detectedAnswer ?? finalVal,
          verified: finalVal !== null ? draftVerified : false,
          manuallyEdited: true,
          source: 'manual' as const,
          conflict: undefined,
          note: undefined,
          updatedAt: now,
        },
        needsManualReview: finalVal === null ? true : !draftVerified,
      };
    });

    await onProjectChange({ ...project, questions: nextQs });
    if (moveNext) {
      const idx = ordered.findIndex((q) => q.id === editingQ.id);
      const nextQ = ordered[idx + 1];
      if (nextQ) {
        openEditor(nextQ);
        return;
      }
    }
    setEditingQId(null);
    toast(`Saved Q.${editingQ.que} answer key`, 'success');
  };

  const quickToggleVerify = async (q: StudioQuestion) => {
    if (q.answerKey.correctAnswer === null) {
      openEditor(q);
      return;
    }
    const nextVerified = !q.answerKey.verified;
    const nextQs = project.questions.map((item) =>
      item.id === q.id
        ? {
            ...item,
            answerKey: {
              ...item.answerKey,
              verified: nextVerified,
              manuallyEdited: true,
              updatedAt: Date.now(),
            },
            needsManualReview: !nextVerified,
          }
        : item,
    );
    await onProjectChange({ ...project, questions: nextQs });
  };

  const verifyAllPending = async () => {
    let count = 0;
    const nextQs = project.questions.map((q) => {
      if (q.answerKey.correctAnswer !== null && !q.answerKey.verified && !q.answerKey.conflict) {
        count++;
        return {
          ...q,
          answerKey: { ...q.answerKey, verified: true, manuallyEdited: true, updatedAt: Date.now() },
          needsManualReview: false,
        };
      }
      return q;
    });
    if (count === 0) {
      toast('No conflict-free pending answers to verify.', 'default');
      return;
    }
    await onProjectChange({ ...project, questions: nextQs });
    toast(`Confirmed and verified ${count} answer(s).`, 'success');
  };

  // Apply parsed bulk rows — NEVER auto-verifies detected answers, NEVER silently overwrites manual corrections
  const applyParsedRows = async (
    rows: ParsedBulkAnswerRow[],
    source: 'bulk-import' | 'pdf-extract',
    overwriteManual: boolean,
  ) => {
    const conflicts: string[] = [];
    const byId = new Map<string, ParsedBulkAnswerRow[]>();

    for (const row of rows) {
      if (!row.matchedQuestionId) {
        conflicts.push(`Q.${row.qNum}: "${row.rawAnswer}" — ${row.error || 'not in project'}`);
        continue;
      }
      const list = byId.get(row.matchedQuestionId) ?? [];
      list.push(row);
      byId.set(row.matchedQuestionId, list);
    }

    let applied = 0;
    let skippedManual = 0;
    const now = Date.now();

    const nextQs = project.questions.map((q) => {
      const hits = byId.get(q.id);
      if (!hits || hits.length === 0) return q;

      const latest = hits[hits.length - 1];
      const hasConflictingDup =
        hits.length > 1 && hits.some((h) => !answersAreEqual(h.parsedValue, latest.parsedValue));

      if (latest.error && latest.parsedValue === null) {
        conflicts.push(`Q.${q.que}: ${latest.error}`);
        return {
          ...q,
          answerKey: {
            ...q.answerKey,
            conflict: latest.error,
            updatedAt: now,
          },
          needsManualReview: true,
        };
      }

      if (q.answerKey.manuallyEdited && !overwriteManual) {
        if (!answersAreEqual(q.answerKey.correctAnswer, latest.parsedValue)) {
          skippedManual++;
          return {
            ...q,
            answerKey: {
              ...q.answerKey,
              detectedAnswer: latest.parsedValue,
              note: `Kept manual key (detected: ${formatAnswerLabel(latest.parsedValue, q.type)})`,
            },
          };
        }
        return q;
      }

      applied++;
      const conflictMsg = hasConflictingDup
        ? `Multiple conflicting keys found for Q.${q.que}; verify manually.`
        : latest.error;
      if (conflictMsg) conflicts.push(conflictMsg);

      return {
        ...q,
        answerKey: {
          correctAnswer: latest.parsedValue,
          detectedAnswer: latest.parsedValue,
          verified: false, // STRICT: never mark auto-detected answers verified automatically!
          manuallyEdited: false,
          source,
          conflict: conflictMsg,
          updatedAt: now,
        },
        needsManualReview: true,
      };
    });

    await onProjectChange({ ...project, questions: nextQs });
    setLastConflicts(conflicts);
    setBulkOpen(false);
    const msg = [
      `Detected ${applied} answer(s) — marked Pending Verification`,
      skippedManual > 0 ? `${skippedManual} manual key(s) protected` : '',
      conflicts.length > 0 ? `${conflicts.length} flagged` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    toast(msg, conflicts.length > 0 ? 'warning' : 'success');
  };

  // Answer-Key PDF upload & viewer management
  const handleUploadAnswerKeyPdf = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const blob = new Blob([buf], { type: 'application/pdf' });
      const doc = await openPdfFromBlob(blob);
      const count = doc.numPages;
      await destroyPdfDoc(doc);

      if (project.answerKeyPdfBlobId) await deleteBlob(project.answerKeyPdfBlobId);
      const blobId = crypto.randomUUID();
      await putBlob({
        id: blobId,
        projectId: project.id,
        category: 'answer-key-pdf',
        mimeType: 'application/pdf',
        filename: file.name,
        blob,
      });

      await onProjectChange({
        ...project,
        answerKeyPdfBlobId: blobId,
        answerKeyPdfName: file.name,
        answerKeyPdfPageCount: count,
      });
      setAkPage(1);
      setAkRect(null);
      setPdfSheetOpen(true);
      toast(`Attached answer key PDF (${count} page${count > 1 ? 's' : ''})`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to open answer-key PDF.', 'error');
    }
  };

  const handleLoadSampleKeyPdf = async () => {
    try {
      const res = await fetch('/sample-answer-key.pdf');
      if (!res.ok) throw new Error('Sample answer key PDF unavailable.');
      const blob = await res.blob();
      await handleUploadAnswerKeyPdf(new File([blob], 'sample-answer-key.pdf', { type: 'application/pdf' }));
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load sample answer key.', 'error');
    }
  };

  useEffect(() => {
    if (!pdfSheetOpen || !project.answerKeyPdfBlobId) return;
    let cancelled = false;
    setAkLoading(true);

    (async () => {
      try {
        const blob = await getBlob(project.answerKeyPdfBlobId!);
        if (!blob || cancelled) return;
        if (pdfDocRef.current) await destroyPdfDoc(pdfDocRef.current);
        const doc = await openPdfFromBlob(blob);
        if (cancelled) {
          await destroyPdfDoc(doc);
          return;
        }
        pdfDocRef.current = doc;
        setAkNumPages(doc.numPages);
        const targetW = Math.min(440, Math.max(280, window.innerWidth - 56));
        if (pdfCanvasRef.current) {
          const info = await renderPdfPageToCanvas({
            pdf: doc,
            pageNumber: Math.min(akPage, doc.numPages),
            canvas: pdfCanvasRef.current,
            targetCssWidth: targetW,
            previousTask: pdfTaskRef.current,
            onTaskCreated: (t) => {
              pdfTaskRef.current = t;
            },
          });
          if (!cancelled) setAkPageInfo(info);
        }
      } catch {
        // ignore cancellation
      } finally {
        if (!cancelled) setAkLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      releaseCanvas(pdfCanvasRef.current);
      if (pdfDocRef.current) {
        destroyPdfDoc(pdfDocRef.current);
        pdfDocRef.current = null;
      }
    };
  }, [pdfSheetOpen, project.answerKeyPdfBlobId, akPage]);

  const handleExtractFromKeyPdf = async (useRegion: boolean) => {
    if (!pdfDocRef.current) return;
    try {
      const region = useRegion && akRect ? akRect : undefined;
      const text = await extractTextFromPdfPage(pdfDocRef.current, akPage, region);
      if (!text.trim()) {
        toast('No selectable text in that PDF area. Use AI Detect (vision) or paste answers manually.', 'warning');
        return;
      }
      setBulkText(text);
      setPdfSheetOpen(false);
      setBulkOpen(true);
      toast('Extracted text from answer-key PDF — review before importing.', 'success');
    } catch {
      toast('Failed to read text from PDF page.', 'error');
    }
  };

  const handleAiDetectKeyRegion = async () => {
    if (settings.ai.mode === 'offline') {
      toast('AI provider is set to Offline Only. Configure an optional key in Settings or use Extract Text.', 'warning');
      return;
    }
    if (!pdfDocRef.current) return;
    setAiDetecting(true);
    try {
      const region = akRect
        ? { page: akPage, ...akRect }
        : { page: akPage, x1: 0, y1: 0, x2: akPageInfo?.baseWidth ?? 595, y2: akPageInfo?.baseHeight ?? 842 };
      const { blob } = await cropPdfRegionToPngBlob({ pdf: pdfDocRef.current, coords: region, scale: 2 });
      const dataUrl = await blobToDataUrl(blob);
      const canonical = buildCanonicalPdf2CbtJson(project, { includeAnswerKey: true });

      const res = await fetch('/api/ai/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'answer-key',
          projectSummaryJson: JSON.stringify(canonical),
          imagesBase64: [{ label: `answer-key-page-${akPage}.png`, dataUrl }],
          clientConfig: {
            useServerEnv: settings.ai.mode === 'server-env',
            baseUrl: settings.ai.baseUrl,
            model: settings.ai.model,
            apiKey: settings.ai.apiKey,
          },
        }),
      });
      const payload = (await res.json()) as {
        ok?: boolean;
        error?: string;
        result?: { pdf2cbtJson?: PdfCropperJsonOutput; conflicts?: string[] };
      };
      if (!res.ok || !payload.result?.pdf2cbtJson?.testAnswerKey) {
        throw new Error(payload.error || 'AI did not return a testAnswerKey object.');
      }

      const ak = payload.result.pdf2cbtJson.testAnswerKey;
      let updated = 0;
      let protectedCount = 0;
      const now = Date.now();
      const nextQs = project.questions.map((q) => {
        const hit = ak[q.subject]?.[q.section]?.[String(q.que)];
        if (!hit) return q;
        if (q.answerKey.manuallyEdited) {
          protectedCount++;
          return {
            ...q,
            answerKey: {
              ...q.answerKey,
              detectedAnswer: hit.correctAnswer ?? null,
              note: 'Manual answer locked; AI suggestion differed.',
            },
          };
        }
        updated++;
        return {
          ...q,
          answerKey: {
            correctAnswer: hit.correctAnswer ?? null,
            detectedAnswer: hit.correctAnswer ?? null,
            verified: false, // always require verification
            manuallyEdited: false,
            source: 'ai' as const,
            updatedAt: now,
          },
          needsManualReview: true,
        };
      });

      await onProjectChange({ ...project, questions: nextQs });
      if (payload.result.conflicts?.length) setLastConflicts(payload.result.conflicts);
      setPdfSheetOpen(false);
      toast(
        `AI detected ${updated} key(s) (Pending Verification)${protectedCount ? ` · ${protectedCount} manual locked` : ''}`,
        'success',
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'AI detection failed.', 'error');
    } finally {
      setAiDetecting(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Summary & Action Buttons */}
      <div className="m3-card space-y-3 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-bold">Answer Key Verification</h2>
            <p className="text-[12px] text-[var(--on-surface-muted)] tabular-nums">
              {counts.verified}/{counts.all} verified · {counts.review} pending · {counts.missing} missing
            </p>
          </div>
          {counts.review > 0 && (
            <button
              type="button"
              onClick={verifyAllPending}
              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full bg-[var(--success-container)] px-3 text-[11.5px] font-bold text-[var(--on-success-container)]"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Confirm All ({counts.review})
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="m3-btn m3-btn-tonal h-10 min-h-0 px-3 text-[12px]">
            <FileUp className="h-3.5 w-3.5" />
            {project.answerKeyPdfBlobId ? 'Replace Key PDF' : 'Upload Key PDF'}
            <input
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleUploadAnswerKeyPdf(f);
                e.target.value = '';
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => setBulkOpen(true)}
            className="m3-btn m3-btn-outline h-10 min-h-0 px-3 text-[12px]"
          >
            <ClipboardList className="h-3.5 w-3.5" />
            Bulk Paste Import
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {project.answerKeyPdfBlobId ? (
            <button
              type="button"
              onClick={() => setPdfSheetOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--secondary-container)] px-3 text-[11.5px] font-semibold text-[var(--on-secondary-container)]"
            >
              <Crop className="h-3.5 w-3.5" />
              Open &amp; Crop Key PDF ({project.answerKeyPdfName || 'key.pdf'})
            </button>
          ) : (
            <button
              type="button"
              onClick={handleLoadSampleKeyPdf}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--surface-container)] px-3 text-[11.5px] font-semibold text-[var(--on-surface-variant)]"
            >
              <Sparkles className="h-3 w-3" />
              Try Sample Key PDF
            </button>
          )}
        </div>
      </div>

      {/* Conflict / mismatch callout */}
      {(lastConflicts.length > 0 || duplicateQIds.size > 0) && (
        <div className="rounded-2xl border border-[var(--warning)]/40 bg-[var(--warning-container)] p-3 text-[12px] text-[var(--on-warning-container)]">
          <div className="flex items-center justify-between gap-2 font-bold">
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4" />
              Mismatches / Conflicts Detected
            </span>
            {lastConflicts.length > 0 && (
              <button type="button" onClick={() => setLastConflicts([])} className="text-[11px] underline">
                Dismiss
              </button>
            )}
          </div>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4">
            {duplicateQIds.size > 0 && (
              <li>Duplicate question numbers detected within the same section.</li>
            )}
            {lastConflicts.slice(0, 8).map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Filter pills */}
      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
        {(
          [
            ['all', `All (${counts.all})`],
            ['review', `Needs Review (${counts.review})`],
            ['verified', `Verified (${counts.verified})`],
            ['missing', `Missing (${counts.missing})`],
            ['conflicts', `Conflicts (${counts.conflicts})`],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setFilter(k)}
            className={`h-8 shrink-0 rounded-full px-3 text-[11.5px] font-semibold ${
              filter === k
                ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Verification Table: Question Number | Detected Answer | Verified Status */}
      {ordered.length === 0 ? (
        <div className="m3-card p-6 text-center text-sm text-[var(--on-surface-muted)]">
          Crop questions first to assign and verify answer keys.
        </div>
      ) : (
        <div className="m3-card overflow-hidden">
          <div className="grid grid-cols-[76px_1fr_104px] items-center border-b border-[var(--outline-variant)] bg-[var(--surface-container)] px-3.5 py-2 text-[10.5px] font-bold uppercase tracking-wider text-[var(--on-surface-muted)]">
            <span>Q. No</span>
            <span>Answer / Detected</span>
            <span className="text-right">Status</span>
          </div>

          <div className="divide-y divide-[var(--outline-variant)]">
            {visible.map((q) => {
              const hasAns = q.answerKey.correctAnswer !== null && q.answerKey.correctAnswer !== undefined;
              const currentLabel = formatAnswerLabel(q.answerKey.correctAnswer, q.type, q.counterPrimary, q.counterSecondary);
              const detectedDiffers =
                q.answerKey.detectedAnswer !== null &&
                !answersAreEqual(q.answerKey.detectedAnswer, q.answerKey.correctAnswer);
              const hasConflict = Boolean(q.answerKey.conflict) || duplicateQIds.has(q.id);

              return (
                <div
                  key={q.id}
                  className="grid grid-cols-[76px_1fr_104px] items-center gap-2 px-3.5 py-2.5"
                >
                  <button
                    type="button"
                    onClick={() => openEditor(q)}
                    className="text-left"
                  >
                    <div className="flex items-center gap-1">
                      <span className="font-mono text-[13.5px] font-bold">Q.{q.que}</span>
                    </div>
                    <span className="block font-mono text-[10px] font-semibold uppercase text-[var(--on-surface-muted)]">
                      {q.type}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openEditor(q)}
                    className="min-w-0 rounded-xl bg-[var(--surface-container)]/70 px-2.5 py-2 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`truncate font-mono text-[13px] font-bold ${
                          hasAns ? 'text-[var(--on-surface)]' : 'text-[var(--on-surface-muted)]'
                        }`}
                      >
                        {hasAns ? currentLabel : 'Tap to enter'}
                      </span>
                      {q.answerKey.manuallyEdited && (
                        <span title="Manually locked — AI will not overwrite">
                          <Lock className="h-3 w-3 shrink-0 text-[var(--primary)]" />
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[10.5px] text-[var(--on-surface-muted)]">
                      {hasConflict
                        ? q.answerKey.conflict || 'Duplicate Q#'
                        : detectedDiffers
                          ? `Detected: ${formatAnswerLabel(q.answerKey.detectedAnswer, q.type)}`
                          : q.section}
                    </p>
                  </button>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => quickToggleVerify(q)}
                      className={`inline-flex h-9 items-center gap-1 rounded-full px-2.5 text-[11px] font-bold ${
                        hasConflict
                          ? 'bg-[var(--error-container)] text-[var(--on-error-container)]'
                          : !hasAns
                            ? 'bg-[var(--surface-container)] text-[var(--on-surface-muted)]'
                            : q.answerKey.verified
                              ? 'bg-[var(--success-container)] text-[var(--on-success-container)]'
                              : 'bg-[var(--warning-container)] text-[var(--on-warning-container)]'
                      }`}
                    >
                      {hasConflict ? (
                        <>
                          <AlertTriangle className="h-3 w-3" />
                          Check
                        </>
                      ) : !hasAns ? (
                        'Missing'
                      ) : q.answerKey.verified ? (
                        <>
                          <CheckCircle2 className="h-3 w-3" />
                          Verified
                        </>
                      ) : (
                        <>
                          <Clock className="h-3 w-3" />
                          Verify
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
            {visible.length === 0 && (
              <p className="p-6 text-center text-xs text-[var(--on-surface-muted)]">
                No questions match the selected filter.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Manual Single-Question Answer Editor Bottom Sheet */}
      <BottomSheet
        open={Boolean(editingQ)}
        onClose={() => setEditingQId(null)}
        title={editingQ ? `Q.${editingQ.que} Answer Key` : ''}
        subtitle={editingQ ? `${editingQ.subject} · ${editingQ.section} · ${editingQ.type.toUpperCase()}` : ''}
        footer={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => saveManualAnswer(false)}
              className="m3-btn m3-btn-outline flex-1"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => saveManualAnswer(true)}
              className="m3-btn m3-btn-primary flex-[1.5]"
            >
              <Check className="h-4 w-4" />
              Save &amp; Next Q
            </button>
          </div>
        }
      >
        {editingQ && (
          <div className="space-y-4">
            {editingQ.parts[0]?.blobId && (
              <BlobImage
                blobId={editingQ.parts[0].blobId}
                alt={`Q.${editingQ.que}`}
                zoomable
                className="max-h-40"
              />
            )}

            {/* MCQ / MSQ option buttons */}
            {(editingQ.type === 'mcq' || editingQ.type === 'msq') && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[var(--on-surface-muted)]">
                  {editingQ.type === 'mcq'
                    ? 'Tap correct single option:'
                    : 'Tap all correct options (multiple select):'}
                </p>
                <div className="grid grid-cols-4 gap-2">
                  {Array.from({ length: getOptionCount(editingQ.answerOptions).rows }, (_, i) => i + 1).map((opt) => {
                    const selected =
                      editingQ.type === 'mcq'
                        ? draftAnswer === opt || (Array.isArray(draftAnswer) && draftAnswer.includes(opt))
                        : Array.isArray(draftAnswer) && draftAnswer.includes(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => {
                          if (editingQ.type === 'mcq') {
                            setDraftAnswer(opt);
                          } else {
                            const prev = Array.isArray(draftAnswer) ? draftAnswer : [];
                            const next = prev.includes(opt)
                              ? prev.filter((x) => x !== opt)
                              : [...prev, opt].sort((a, b) => a - b);
                            setDraftAnswer(next.length ? next : null);
                          }
                        }}
                        className={`flex h-13 items-center justify-center rounded-2xl border-2 font-mono text-base font-bold transition-colors ${
                          selected
                            ? 'border-[var(--primary)] bg-[var(--primary)] text-[var(--on-primary)]'
                            : 'border-[var(--outline-variant)] bg-[var(--surface)] text-[var(--on-surface)]'
                        }`}
                      >
                        {optionNumberToLabel(opt, editingQ.counterPrimary)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* NAT input with TO range & comma OR helpers */}
            {editingQ.type === 'nat' && (
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[var(--on-surface-muted)]">
                  Numerical Answer (exact decimal, range via TO, or comma OR list)
                </label>
                <input
                  value={natInput}
                  onChange={(e) => {
                    setNatInput(e.target.value);
                    setNatError(null);
                    if (draftAnswer === 'BONUS' || draftAnswer === 'DROPPED') setDraftAnswer(null);
                  }}
                  placeholder="e.g. 20   or   9.8 TO 9.85   or   4, 5"
                  className="h-12 w-full rounded-2xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3.5 font-mono text-base font-bold outline-none focus:border-[var(--primary)]"
                />
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setNatInput((v) => (v.trim() ? `${v.trim()} TO ` : '0 TO '))}
                    className="rounded-full bg-[var(--surface-container)] px-3 py-1 font-mono text-xs font-semibold"
                  >
                    + Range (TO)
                  </button>
                  <button
                    type="button"
                    onClick={() => setNatInput((v) => (v.trim() ? `${v.trim()}, ` : ''))}
                    className="rounded-full bg-[var(--surface-container)] px-3 py-1 font-mono text-xs font-semibold"
                  >
                    + Alt (,)
                  </button>
                </div>
                {natError && <p className="text-xs font-semibold text-[var(--error)]">{natError}</p>}
              </div>
            )}

            {/* MSM matrix */}
            {editingQ.type === 'msm' && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[var(--on-surface-muted)]">Select matrix matches:</p>
                {Array.from({ length: getOptionCount(editingQ.answerOptions).rows }, (_, rIdx) => {
                  const rNum = String(rIdx + 1);
                  const curMap =
                    draftAnswer && typeof draftAnswer === 'object' && !Array.isArray(draftAnswer)
                      ? (draftAnswer as QuestionMsmAnswerType)
                      : {};
                  const cols = curMap[rNum] ?? [];
                  return (
                    <div key={rNum} className="flex items-center gap-2">
                      <span className="w-7 font-mono text-xs font-bold">
                        {optionNumberToLabel(rIdx + 1, editingQ.counterPrimary)}:
                      </span>
                      <div className="flex flex-1 flex-wrap gap-1.5">
                        {Array.from({ length: getOptionCount(editingQ.answerOptions).cols }, (_, cIdx) => {
                          const cNum = cIdx + 1;
                          const active = cols.includes(cNum);
                          return (
                            <button
                              key={cNum}
                              type="button"
                              onClick={() => {
                                const nextCols = active
                                  ? cols.filter((x) => x !== cNum)
                                  : [...cols, cNum].sort((a, b) => a - b);
                                const nextMap = { ...curMap, [rNum]: nextCols };
                                setDraftAnswer(nextMap);
                              }}
                              className={`h-9 min-w-10 rounded-xl border font-mono text-xs font-bold ${
                                active
                                  ? 'border-[var(--primary)] bg-[var(--primary)] text-white'
                                  : 'border-[var(--outline-variant)] bg-[var(--surface)]'
                              }`}
                            >
                              {optionNumberToLabel(cNum, editingQ.counterSecondary)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* BONUS / DROPPED / Clear */}
            <div className="flex items-center gap-2">
              {(['BONUS', 'DROPPED'] as const).map((special) => (
                <button
                  key={special}
                  type="button"
                  onClick={() => {
                    setDraftAnswer(special);
                    if (editingQ.type === 'nat') setNatInput(special);
                  }}
                  className={`h-9 flex-1 rounded-full font-mono text-xs font-bold ${
                    draftAnswer === special
                      ? 'bg-[var(--secondary)] text-[var(--on-secondary)]'
                      : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
                  }`}
                >
                  {special}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setDraftAnswer(null);
                  setNatInput('');
                }}
                className="flex h-9 items-center gap-1 rounded-full bg-[var(--error-container)] px-3 text-xs font-semibold text-[var(--on-error-container)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            </div>

            <label className="flex items-center justify-between rounded-2xl bg-[var(--surface-container)] px-3.5 py-2.5 text-[13px] font-semibold">
              <span>Mark as Human-Verified &amp; Lock</span>
              <input
                type="checkbox"
                checked={draftVerified}
                onChange={(e) => setDraftVerified(e.target.checked)}
                className="h-5 w-5 accent-[var(--primary)]"
              />
            </label>
          </div>
        )}
      </BottomSheet>

      {/* Bulk Text Import Bottom Sheet */}
      <BottomSheet
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title="Bulk Answer Key Import"
        subtitle="Imported answers always start as Pending Verification"
        footer={
          <button
            type="button"
            disabled={parsedBulkPreview.length === 0}
            onClick={() => applyParsedRows(parsedBulkPreview, 'bulk-import', bulkOverwriteManual)}
            className="m3-btn m3-btn-primary w-full"
          >
            Import {parsedBulkPreview.filter((r) => r.matchedQuestionId).length} Matched Key(s)
          </button>
        }
      >
        <div className="space-y-3">
          <textarea
            rows={7}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={`Paste one per line or multi-column:\n1. B\n2. A, B, D\n3. B\n4. 20\n5. C\n6. 3.9 TO 4.1`}
            className="w-full rounded-2xl border border-[var(--outline-variant)] bg-[var(--surface)] p-3 font-mono text-[12.5px] leading-relaxed outline-none focus:border-[var(--primary)]"
          />

          <label className="flex items-center gap-2 text-xs text-[var(--on-surface-variant)]">
            <input
              type="checkbox"
              checked={bulkOverwriteManual}
              onChange={(e) => setBulkOverwriteManual(e.target.checked)}
              className="h-4 w-4 accent-[var(--primary)]"
            />
            Allow overwriting previously locked manual answers
          </label>

          {parsedBulkPreview.length > 0 && (
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-2xl border border-[var(--outline-variant)] bg-[var(--surface-container)] p-2.5 font-mono text-[11.5px]">
              {parsedBulkPreview.map((row, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2">
                  <span className="font-bold">Q.{row.qNum}</span>
                  <span className="truncate text-[var(--on-surface-muted)]">{row.rawAnswer}</span>
                  <span
                    className={`shrink-0 font-bold ${
                      row.error ? 'text-[var(--error)]' : 'text-[var(--success)]'
                    }`}
                  >
                    {row.error ? row.error.slice(0, 26) : 'Matched'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </BottomSheet>

      {/* Answer-Key PDF Viewer & Crop-to-Extract Sheet */}
      <BottomSheet
        open={pdfSheetOpen}
        onClose={() => setPdfSheetOpen(false)}
        title="Answer-Key PDF Extractor"
        subtitle="Drag to crop the key table region, or extract the full page"
        footer={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExtractFromKeyPdf(Boolean(akRect))}
              className="m3-btn m3-btn-primary h-10 min-h-0 flex-1 text-xs"
            >
              <ScanText className="h-4 w-4" />
              {akRect ? 'Extract Cropped Text' : 'Extract Page Text'}
            </button>
            <button
              type="button"
              onClick={handleAiDetectKeyRegion}
              disabled={aiDetecting}
              className="m3-btn m3-btn-secondary h-10 min-h-0 text-xs"
            >
              {aiDetecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              AI Read
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={akPage <= 1}
                onClick={() => {
                  setAkPage((p) => Math.max(1, p - 1));
                  setAkRect(null);
                }}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-container)] disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="font-mono text-xs font-bold">
                Page {akPage}/{akNumPages || 1}
              </span>
              <button
                type="button"
                disabled={akPage >= akNumPages}
                onClick={() => {
                  setAkPage((p) => Math.min(akNumPages, p + 1));
                  setAkRect(null);
                }}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-container)] disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            {akRect && (
              <button
                type="button"
                onClick={() => setAkRect(null)}
                className="text-xs font-semibold text-[var(--primary)]"
              >
                Clear box
              </button>
            )}
          </div>

          <div className="relative flex min-h-[220px] justify-center overflow-auto rounded-2xl border border-[var(--outline-variant)] bg-[var(--surface-dim)] p-2">
            {akLoading && (
              <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/15">
                <Loader2 className="h-6 w-6 animate-spin text-[var(--primary)]" />
              </div>
            )}
            <div className="relative bg-white shadow-sm">
              <canvas ref={pdfCanvasRef} className="block" />
              <div
                ref={overlayRef}
                className="absolute inset-0 cursor-crosshair touch-none"
                onPointerDown={(e) => {
                  if (!akPageInfo || !overlayRef.current) return;
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  const box = overlayRef.current.getBoundingClientRect();
                  const x = ((e.clientX - box.left) / box.width) * akPageInfo.baseWidth;
                  const y = ((e.clientY - box.top) / box.height) * akPageInfo.baseHeight;
                  dragStartRef.current = { x, y, box };
                  setAkRect({ x1: x, y1: y, x2: x + 2, y2: y + 2 });
                }}
                onPointerMove={(e) => {
                  const ds = dragStartRef.current;
                  if (!ds || !akPageInfo) return;
                  const x = Math.max(0, Math.min(akPageInfo.baseWidth, ((e.clientX - ds.box.left) / ds.box.width) * akPageInfo.baseWidth));
                  const y = Math.max(0, Math.min(akPageInfo.baseHeight, ((e.clientY - ds.box.top) / ds.box.height) * akPageInfo.baseHeight));
                  setAkRect({
                    x1: Math.min(ds.x, x),
                    y1: Math.min(ds.y, y),
                    x2: Math.max(ds.x, x),
                    y2: Math.max(ds.y, y),
                  });
                }}
                onPointerUp={() => {
                  dragStartRef.current = null;
                }}
              >
                {akRect && akPageInfo && (
                  <div
                    style={{
                      left: `${(akRect.x1 / akPageInfo.baseWidth) * 100}%`,
                      top: `${(akRect.y1 / akPageInfo.baseHeight) * 100}%`,
                      width: `${((akRect.x2 - akRect.x1) / akPageInfo.baseWidth) * 100}%`,
                      height: `${((akRect.y2 - akRect.y1) / akPageInfo.baseHeight) * 100}%`,
                    }}
                    className="absolute border-2 border-[#0F766E] bg-[#0F766E]/15"
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to encode image.'));
    reader.readAsDataURL(blob);
  });
}
