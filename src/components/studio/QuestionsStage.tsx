'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crop,
  Hash,
  ImagePlus,
  Layers,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  formatAnswerLabel,
  getCanonicalImageFilename,
  optionNumberToLabel,
} from '@/lib/pdf2cbt/schema';
import type {
  AnswerOptionsCounterType,
  QuestionDifficulty,
  QuestionType,
  StudioProject,
  StudioQuestion,
} from '@/lib/pdf2cbt/types';
import { deleteBlob, putBlob } from '@/lib/storage/db';
import { readImageDimensions } from '@/lib/pdf2cbt/zip';
import { BlobImage } from '@/components/ui/BlobImage';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { useApp } from '@/components/AppProvider';
import type { RecropRequest } from './PdfCropperStage';

interface QuestionsStageProps {
  project: StudioProject;
  onProjectChange: (next: StudioProject) => Promise<void> | void;
  onRecropPart: (req: RecropRequest) => void;
  onGoToCrop: () => void;
}

export function QuestionsStage({
  project,
  onProjectChange,
  onRecropPart,
  onGoToCrop,
}: QuestionsStageProps) {
  const { toast } = useApp();
  const [subjectFilter, setSubjectFilter] = useState<string>('ALL');
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [bulkSheetOpen, setBulkSheetOpen] = useState(false);
  const [bulkSection, setBulkSection] = useState<string>('ALL');
  const [bulkCm, setBulkCm] = useState('4');
  const [bulkPm, setBulkPm] = useState('0');
  const [bulkIm, setBulkIm] = useState('-1');

  const ordered = useMemo(
    () => [...project.questions].sort((a, b) => a.order - b.order),
    [project.questions],
  );

  const subjectsPresent = useMemo(
    () => Array.from(new Set(ordered.map((q) => q.subject))),
    [ordered],
  );

  const visible = useMemo(() => {
    const qLower = query.trim().toLowerCase();
    return ordered.filter((q) => {
      if (subjectFilter !== 'ALL' && q.subject !== subjectFilter) return false;
      if (!qLower) return true;
      return (
        `q.${q.que} q${q.que} ${q.que}`.includes(qLower) ||
        q.subject.toLowerCase().includes(qLower) ||
        q.section.toLowerCase().includes(qLower) ||
        q.type.toLowerCase().includes(qLower) ||
        (q.topic ?? '').toLowerCase().includes(qLower)
      );
    });
  }, [ordered, subjectFilter, query]);

  const updateQuestion = async (id: string, updater: (q: StudioQuestion) => StudioQuestion) => {
    const nextQs = project.questions.map((q) => (q.id === id ? updater(q) : q));
    await onProjectChange({ ...project, questions: nextQs });
  };

  const moveQuestion = async (id: string, delta: -1 | 1) => {
    const list = [...ordered];
    const idx = list.findIndex((q) => q.id === id);
    const swapIdx = idx + delta;
    if (idx < 0 || swapIdx < 0 || swapIdx >= list.length) return;
    [list[idx], list[swapIdx]] = [list[swapIdx], list[idx]];
    const reindexed = list.map((q, i) => ({ ...q, order: i }));
    await onProjectChange({ ...project, questions: reindexed });
  };

  const autoRenumber = async () => {
    const reindexed = ordered.map((q, i) => ({ ...q, order: i, que: i + 1 }));
    await onProjectChange({ ...project, questions: reindexed });
    toast('Renumbered questions sequentially 1 to ' + reindexed.length, 'success');
  };

  const handleDeleteQuestion = async (q: StudioQuestion) => {
    for (const part of q.parts) {
      if (part.blobId) await deleteBlob(part.blobId);
    }
    const remaining = ordered
      .filter((item) => item.id !== q.id)
      .map((item, idx) => ({ ...item, order: idx }));
    await onProjectChange({ ...project, questions: remaining });
    toast(`Deleted Q.${q.que}`, 'default');
  };

  const handleReplacePartImage = async (q: StudioQuestion, partId: string, file: File) => {
    try {
      const dims = await readImageDimensions(file);
      const partIdx = q.parts.findIndex((p) => p.id === partId);
      if (partIdx < 0) return;
      const oldBlobId = q.parts[partIdx].blobId;
      const newBlobId = crypto.randomUUID();
      await putBlob({
        id: newBlobId,
        projectId: project.id,
        category: 'question-image',
        mimeType: 'image/png',
        filename: getCanonicalImageFilename(q.section, q.que, partIdx + 1),
        blob: file,
      });
      if (oldBlobId) await deleteBlob(oldBlobId);
      await updateQuestion(q.id, (cur) => ({
        ...cur,
        parts: cur.parts.map((p) =>
          p.id === partId ? { ...p, blobId: newBlobId, width: dims.width, height: dims.height } : p,
        ),
      }));
      toast(`Replaced image for Q.${q.que}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Image replace failed.', 'error');
    }
  };

  const handleAddPartImage = async (q: StudioQuestion, file: File) => {
    try {
      const dims = await readImageDimensions(file);
      const newBlobId = crypto.randomUUID();
      await putBlob({
        id: newBlobId,
        projectId: project.id,
        category: 'question-image',
        mimeType: 'image/png',
        filename: getCanonicalImageFilename(q.section, q.que, q.parts.length + 1),
        blob: file,
      });
      await updateQuestion(q.id, (cur) => ({
        ...cur,
        parts: [
          ...cur.parts,
          {
            id: crypto.randomUUID(),
            blobId: newBlobId,
            coords: { page: cur.parts[0]?.coords.page ?? 1, x1: 0, y1: 0, x2: dims.width, y2: dims.height },
            role: 'diagram',
            width: dims.width,
            height: dims.height,
          },
        ],
      }));
      toast(`Added image part to Q.${q.que}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to add image part.', 'error');
    }
  };

  const handleDeletePart = async (q: StudioQuestion, partId: string) => {
    if (q.parts.length <= 1) {
      toast('A question needs at least one image. Delete the question instead.', 'warning');
      return;
    }
    const target = q.parts.find((p) => p.id === partId);
    if (target?.blobId) await deleteBlob(target.blobId);
    await updateQuestion(q.id, (cur) => ({
      ...cur,
      parts: cur.parts.filter((p) => p.id !== partId),
    }));
    toast('Removed image part', 'default');
  };

  const applyBulkMarks = async () => {
    const cm = parseFloat(bulkCm) || 0;
    const pm = parseFloat(bulkPm) || 0;
    const im = parseFloat(bulkIm) || 0;
    let count = 0;
    const nextQs = project.questions.map((q) => {
      if (bulkSection !== 'ALL' && q.section !== bulkSection) return q;
      count++;
      return { ...q, marks: { cm, pm, im } };
    });
    await onProjectChange({ ...project, questions: nextQs });
    setBulkSheetOpen(false);
    toast(`Updated marking scheme on ${count} question(s)`, 'success');
  };

  if (ordered.length === 0) {
    return (
      <div className="m3-card flex flex-col items-center p-8 text-center">
        <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--surface-container)] text-[var(--on-surface-muted)]">
          <Crop className="h-7 w-7" />
        </div>
        <h2 className="text-[16px] font-bold">No Questions Cropped Yet</h2>
        <p className="mt-1 text-[13px] text-[var(--on-surface-muted)]">
          Draw boxes on your PDF pages or use Detect Qs to build your test paper.
        </p>
        <button type="button" onClick={onGoToCrop} className="m3-btn m3-btn-primary mt-4">
          Open PDF Cropper
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Search + Utility Buttons */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--on-surface-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Q#, section, topic…"
            className="h-11 w-full rounded-full border border-[var(--outline-variant)] bg-[var(--surface-container-low)] pr-3 pl-9 text-[13px] outline-none focus:border-[var(--primary)]"
          />
        </div>
        <button
          type="button"
          onClick={() => setBulkSheetOpen(true)}
          className="flex h-11 shrink-0 items-center gap-1.5 rounded-full border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-3 text-xs font-semibold"
        >
          <Layers className="h-3.5 w-3.5" />
          Bulk Marks
        </button>
        <button
          type="button"
          onClick={autoRenumber}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--outline-variant)] bg-[var(--surface-container-low)]"
          title="Auto-renumber 1..N"
          aria-label="Auto-renumber questions"
        >
          <Hash className="h-4 w-4" />
        </button>
      </div>

      {/* Subject filter chips */}
      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
        <button
          type="button"
          onClick={() => setSubjectFilter('ALL')}
          className={`h-8 shrink-0 rounded-full px-3 text-xs font-semibold ${
            subjectFilter === 'ALL'
              ? 'bg-[var(--primary)] text-[var(--on-primary)]'
              : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
          }`}
        >
          All ({ordered.length})
        </button>
        {subjectsPresent.map((subj) => {
          const count = ordered.filter((q) => q.subject === subj).length;
          return (
            <button
              key={subj}
              type="button"
              onClick={() => setSubjectFilter(subj)}
              className={`h-8 shrink-0 rounded-full px-3 text-xs font-semibold ${
                subjectFilter === subj
                  ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                  : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
              }`}
            >
              {subj} ({count})
            </button>
          );
        })}
      </div>

      {/* Question Cards */}
      <div className="space-y-3">
        {visible.map((q) => {
          const globalIdx = ordered.findIndex((item) => item.id === q.id);
          const isExpanded = expandedId === q.id;
          const ansLabel = formatAnswerLabel(q.answerKey.correctAnswer, q.type, q.counterPrimary, q.counterSecondary);
          return (
            <article key={q.id} className="m3-card overflow-hidden">
              {/* Header row */}
              <div className="flex items-center justify-between gap-2 border-b border-[var(--outline-variant)] px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full bg-[var(--primary-container)] px-2.5 py-0.5 font-mono text-xs font-bold text-[var(--on-primary-container)]">
                      Q.{q.que}
                    </span>
                    <span className="rounded-full bg-[var(--surface-container)] px-2 py-0.5 font-mono text-[10.5px] font-bold uppercase text-[var(--on-surface-variant)]">
                      {q.type}
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-[var(--on-surface-muted)]">
                      +{q.marks.cm}
                      {q.marks.pm ? `/+${q.marks.pm}` : ''}/{q.marks.im}
                    </span>
                    {q.answerKey.correctAnswer !== null && (
                      <span
                        className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 font-mono text-[10.5px] font-bold ${
                          q.answerKey.verified
                            ? 'bg-[var(--success-container)] text-[var(--on-success-container)]'
                            : 'bg-[var(--warning-container)] text-[var(--on-warning-container)]'
                        }`}
                      >
                        {q.answerKey.verified && <CheckCircle2 className="h-3 w-3" />}
                        {ansLabel}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 truncate text-[12px] font-medium text-[var(--on-surface-muted)]">
                    {q.subject} · {q.section} · p.{q.parts[0]?.coords.page ?? 1}
                    {q.parts.length > 1 ? ` · ${q.parts.length} assets` : ''}
                  </p>
                </div>

                {/* Reorder + Expand */}
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => moveQuestion(q.id, -1)}
                    disabled={globalIdx === 0}
                    className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-[var(--surface-container)] disabled:opacity-30"
                    aria-label={`Move Q.${q.que} up`}
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveQuestion(q.id, 1)}
                    disabled={globalIdx === ordered.length - 1}
                    className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-[var(--surface-container)] disabled:opacity-30"
                    aria-label={`Move Q.${q.que} down`}
                  >
                    <ArrowDown className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : q.id)}
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-container)]"
                    aria-label={`Edit metadata for Q.${q.que}`}
                  >
                    {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {/* Independent Image Assets Preview */}
              <div className="space-y-2 p-3">
                {q.parts.map((part, pIdx) => (
                  <div key={part.id} className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-[var(--on-surface-muted)]">
                      <span className="truncate font-mono">
                        {part.role === 'option' && part.optionIndex
                          ? `Option ${optionNumberToLabel(part.optionIndex)}`
                          : pIdx === 0
                            ? 'Question Stem'
                            : `Part ${pIdx + 1}`}{' '}
                        · {part.width}×{part.height}px
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        {project.sourcePdfBlobId && (
                          <button
                            type="button"
                            onClick={() =>
                              onRecropPart({
                                questionId: q.id,
                                partId: part.id,
                                page: part.coords.page,
                                coords: part.coords,
                                rotation: part.rotation,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-container)] px-2 py-0.5 font-semibold text-[var(--primary)]"
                          >
                            <Crop className="h-3 w-3" />
                            Re-crop
                          </button>
                        )}
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--surface-container)] px-2 py-0.5 font-semibold text-[var(--on-surface-variant)]">
                          <RefreshCw className="h-3 w-3" />
                          Replace
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleReplacePartImage(q, part.id, f);
                              e.target.value = '';
                            }}
                          />
                        </label>
                        {q.parts.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeletePart(q, part.id)}
                            className="rounded-full p-1 text-[var(--error)]"
                            aria-label="Delete crop part"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <BlobImage
                      blobId={part.blobId}
                      alt={`Question ${q.que} part ${pIdx + 1}`}
                      caption={getCanonicalImageFilename(q.section, q.que, pIdx + 1)}
                      zoomable
                      className="max-h-52"
                    />
                  </div>
                ))}
              </div>

              {/* Expanded Inline Metadata Editor */}
              {isExpanded && (
                <div className="space-y-3 border-t border-[var(--outline-variant)] bg-[var(--surface-container)]/55 p-3.5">
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[var(--on-surface-muted)]">Q#</label>
                      <input
                        type="number"
                        min={1}
                        value={q.que}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10);
                          if (Number.isInteger(v) && v >= 1) {
                            updateQuestion(q.id, (c) => ({ ...c, que: v }));
                          }
                        }}
                        className="h-10 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2.5 font-mono text-sm font-bold"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[var(--on-surface-muted)]">Type</label>
                      <select
                        value={q.type}
                        onChange={(e) => {
                          const t = e.target.value as QuestionType;
                          updateQuestion(q.id, (c) => ({
                            ...c,
                            type: t,
                            answerOptions: t === 'nat' ? '' : c.answerOptions || (t === 'msm' ? '4x4' : '4'),
                          }));
                        }}
                        className="h-10 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2 text-xs font-bold uppercase"
                      >
                        <option value="mcq">MCQ</option>
                        <option value="msq">MSQ</option>
                        <option value="nat">NAT</option>
                        <option value="msm">MSM</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[var(--on-surface-muted)]">Options</label>
                      <input
                        disabled={q.type === 'nat'}
                        value={q.type === 'nat' ? '' : q.answerOptions}
                        onChange={(e) => updateQuestion(q.id, (c) => ({ ...c, answerOptions: e.target.value }))}
                        placeholder="4"
                        className="h-10 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2.5 font-mono text-sm font-semibold disabled:opacity-45"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[var(--on-surface-muted)]">Subject</label>
                      <input
                        value={q.subject}
                        onChange={(e) => updateQuestion(q.id, (c) => ({ ...c, subject: e.target.value }))}
                        className="h-10 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2.5 text-xs font-semibold"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[var(--on-surface-muted)]">Section</label>
                      <input
                        value={q.section}
                        onChange={(e) =>
                          updateQuestion(q.id, (c) => ({
                            ...c,
                            section: e.target.value.replaceAll('__--__', '-'),
                          }))
                        }
                        className="h-10 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2.5 text-xs font-semibold"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-2">
                    <div>
                      <label className="mb-1 block text-[10.5px] font-semibold text-[var(--success)]">+CM</label>
                      <input
                        type="number"
                        step="0.5"
                        value={q.marks.cm}
                        onChange={(e) =>
                          updateQuestion(q.id, (c) => ({ ...c, marks: { ...c.marks, cm: parseFloat(e.target.value) || 0 } }))
                        }
                        className="h-9 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2 font-mono text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10.5px] font-semibold text-[var(--primary)]">+PM</label>
                      <input
                        type="number"
                        step="0.5"
                        value={q.marks.pm}
                        onChange={(e) =>
                          updateQuestion(q.id, (c) => ({ ...c, marks: { ...c.marks, pm: parseFloat(e.target.value) || 0 } }))
                        }
                        className="h-9 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2 font-mono text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10.5px] font-semibold text-[var(--error)]">−IM</label>
                      <input
                        type="number"
                        step="0.5"
                        value={q.marks.im}
                        onChange={(e) =>
                          updateQuestion(q.id, (c) => ({ ...c, marks: { ...c.marks, im: parseFloat(e.target.value) || 0 } }))
                        }
                        className="h-9 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2 font-mono text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10.5px] font-semibold text-[var(--on-surface-muted)]">Labels</label>
                      <select
                        value={q.counterPrimary}
                        onChange={(e) =>
                          updateQuestion(q.id, (c) => ({ ...c, counterPrimary: e.target.value as AnswerOptionsCounterType }))
                        }
                        className="h-9 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-1 text-[11px] font-semibold"
                      >
                        <option value="upper-latin">A,B,C,D</option>
                        <option value="lower-latin">a,b,c,d</option>
                        <option value="decimal">1,2,3,4</option>
                        <option value="upper-roman">I,II,III</option>
                      </select>
                    </div>
                  </div>

                  {/* Optional Analytics Metadata (kept locally in IndexedDB, never pollutes pdf2cbt data.json) */}
                  <div className="border-t border-[var(--outline-variant)] pt-2.5">
                    <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--on-surface-muted)]">
                      Optional Study Tags (Local Only — Kept out of data.json)
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-[var(--on-surface-muted)]">
                          Difficulty
                        </label>
                        <select
                          value={q.difficulty ?? ''}
                          onChange={(e) =>
                            updateQuestion(q.id, (c) => ({
                              ...c,
                              difficulty: (e.target.value || undefined) as QuestionDifficulty | undefined,
                            }))
                          }
                          className="h-9 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2 text-xs font-medium"
                        >
                          <option value="">Not specified</option>
                          <option value="easy">Easy</option>
                          <option value="medium">Medium</option>
                          <option value="hard">Hard</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-[var(--on-surface-muted)]">
                          Topic
                        </label>
                        <input
                          value={q.topic ?? ''}
                          onChange={(e) =>
                            updateQuestion(q.id, (c) => ({ ...c, topic: e.target.value || undefined }))
                          }
                          placeholder="e.g. Electrostatics"
                          className="h-9 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2.5 text-xs"
                        />
                      </div>
                    </div>
                    <div className="mt-2">
                      <label className="mb-1 block text-[11px] font-semibold text-[var(--on-surface-muted)]">
                        Explanation / Solution (optional)
                      </label>
                      <textarea
                        rows={2}
                        value={q.explanation ?? ''}
                        onChange={(e) =>
                          updateQuestion(q.id, (c) => ({ ...c, explanation: e.target.value || undefined }))
                        }
                        placeholder="Add your verified solution note…"
                        className="w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] p-2.5 text-xs outline-none focus:border-[var(--primary)]"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--surface-container-low)] px-3 text-xs font-semibold text-[var(--primary)]">
                      <ImagePlus className="h-3.5 w-3.5" />
                      Add Part Image
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleAddPartImage(q, f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => handleDeleteQuestion(q)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--error-container)] px-3 text-xs font-semibold text-[var(--on-error-container)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete Q.{q.que}
                    </button>
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>

      {/* Bulk Edit Marks Sheet */}
      <BottomSheet
        open={bulkSheetOpen}
        onClose={() => setBulkSheetOpen(false)}
        title="Bulk Marking Scheme"
        subtitle="Apply marks across an entire section or all questions"
        footer={
          <button type="button" onClick={applyBulkMarks} className="m3-btn m3-btn-primary w-full">
            Apply Marks
          </button>
        }
      >
        <div className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--on-surface-muted)]">Target Section</label>
            <select
              value={bulkSection}
              onChange={(e) => setBulkSection(e.target.value)}
              className="h-11 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3 text-sm font-semibold"
            >
              <option value="ALL">All Sections ({ordered.length} questions)</option>
              {Array.from(new Set(ordered.map((q) => q.section))).map((sec) => (
                <option key={sec} value={sec}>{sec}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[
              { label: 'JEE Main (+4/-1)', cm: '4', pm: '0', im: '-1' },
              { label: 'NAT (+4/0)', cm: '4', pm: '0', im: '0' },
              { label: 'JEE Adv MSQ (+4/+1/-2)', cm: '4', pm: '1', im: '-2' },
              { label: 'JEE Adv MCQ (+3/-1)', cm: '3', pm: '0', im: '-1' },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setBulkCm(p.cm);
                  setBulkPm(p.pm);
                  setBulkIm(p.im);
                }}
                className="rounded-full bg-[var(--surface-container)] px-3 py-1.5 text-xs font-semibold"
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--success)]">+ Correct</label>
              <input
                type="number"
                step="0.5"
                value={bulkCm}
                onChange={(e) => setBulkCm(e.target.value)}
                className="h-11 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3 font-mono text-sm font-bold"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--primary)]">+ Partial</label>
              <input
                type="number"
                step="0.5"
                value={bulkPm}
                onChange={(e) => setBulkPm(e.target.value)}
                className="h-11 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3 font-mono text-sm font-bold"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--error)]">− Wrong</label>
              <input
                type="number"
                step="0.5"
                value={bulkIm}
                onChange={(e) => setBulkIm(e.target.value)}
                className="h-11 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3 font-mono text-sm font-bold"
              />
            </div>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
