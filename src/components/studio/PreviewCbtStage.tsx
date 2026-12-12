'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Play,
  RotateCcw,
} from 'lucide-react';
import { getOptionCount } from '@/lib/pdf2cbt/schema';
import { formatDuration } from '@/lib/pdf2cbt/scoring';
import type { StudioProject, TestAttempt } from '@/lib/pdf2cbt/types';
import { listAttemptsForProject } from '@/lib/storage/db';

interface PreviewCbtStageProps {
  project: StudioProject;
  onProjectChange: (next: StudioProject) => Promise<void> | void;
  onGoToStep: (step: 'crop' | 'answer-key') => void;
}

export function PreviewCbtStage({
  project,
  onProjectChange,
  onGoToStep,
}: PreviewCbtStageProps) {
  const [inProgress, setInProgress] = useState<TestAttempt | null>(null);

  useEffect(() => {
    listAttemptsForProject(project.id).then((list) => {
      setInProgress(list.find((a) => a.status === 'in-progress') ?? null);
    });
  }, [project.id]);

  const ordered = useMemo(
    () => [...project.questions].sort((a, b) => a.order - b.order),
    [project.questions],
  );

  const summary = useMemo(() => {
    const secMap = new Map<
      string,
      { subject: string; section: string; types: Set<string>; count: number; maxMarks: number }
    >();
    let totalMax = 0;
    let keyed = 0;
    let verified = 0;

    for (const q of ordered) {
      const maxM =
        q.type === 'msm'
          ? Math.abs(q.marks.cm) * getOptionCount(q.answerOptions).rows
          : Math.abs(q.marks.cm);
      totalMax += maxM;
      if (q.answerKey.correctAnswer !== null) {
        keyed++;
        if (q.answerKey.verified) verified++;
      }
      const key = `${q.subject}||${q.section}`;
      let row = secMap.get(key);
      if (!row) {
        row = { subject: q.subject, section: q.section, types: new Set(), count: 0, maxMarks: 0 };
        secMap.set(key, row);
      }
      row.types.add(q.type.toUpperCase());
      row.count++;
      row.maxMarks += maxM;
    }

    return {
      sections: Array.from(secMap.values()),
      totalQuestions: ordered.length,
      totalMax,
      keyed,
      verified,
    };
  }, [ordered]);

  if (ordered.length === 0) {
    return (
      <div className="m3-card p-6 text-center">
        <p className="text-[15px] font-bold">Add at least one question to preview the CBT</p>
        <p className="mt-1 text-xs text-[var(--on-surface-muted)]">
          Tests launch directly from local IndexedDB storage — no ZIP export required.
        </p>
        <button type="button" onClick={() => onGoToStep('crop')} className="m3-btn m3-btn-primary mt-4">
          Go to PDF Cropper
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3.5">
      {/* Hero Launch Card */}
      <div className="m3-card space-y-4 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--secondary-container)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--on-secondary-container)]">
              <CheckCircle2 className="h-3 w-3" />
              Ready Directly Offline
            </span>
            <h2 className="mt-2 text-[19px] font-extrabold tracking-tight">{project.name}</h2>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-2xl bg-[var(--surface-container)] p-3 text-center">
            <p className="font-mono text-[19px] font-bold tabular-nums">{summary.totalQuestions}</p>
            <p className="text-[11px] font-medium text-[var(--on-surface-muted)]">Questions</p>
          </div>
          <div className="rounded-2xl bg-[var(--surface-container)] p-3 text-center">
            <p className="font-mono text-[19px] font-bold tabular-nums">{summary.totalMax}</p>
            <p className="text-[11px] font-medium text-[var(--on-surface-muted)]">Max Marks</p>
          </div>
          <div className="rounded-2xl bg-[var(--surface-container)] p-3 text-center">
            <p className="font-mono text-[19px] font-bold tabular-nums">{project.durationMinutes}m</p>
            <p className="text-[11px] font-medium text-[var(--on-surface-muted)]">Duration</p>
          </div>
        </div>

        {/* Adjustable countdown duration */}
        <div>
          <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-[var(--on-surface-muted)]">
            <Clock className="h-3.5 w-3.5" />
            Test Duration (minutes)
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            {[15, 30, 60, 90, 180].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onProjectChange({ ...project, durationMinutes: m })}
                className={`h-9 rounded-full px-3.5 font-mono text-xs font-bold ${
                  project.durationMinutes === m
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
              value={project.durationMinutes}
              onChange={(e) => {
                const v = Math.max(1, Math.min(600, parseInt(e.target.value, 10) || 1));
                onProjectChange({ ...project, durationMinutes: v });
              }}
              aria-label="Custom test duration minutes"
              className="h-9 w-20 rounded-full border border-[var(--outline-variant)] bg-[var(--surface)] px-3 text-center font-mono text-xs font-bold"
            />
          </div>
        </div>

        {summary.verified < summary.totalQuestions && (
          <div className="flex items-start justify-between gap-2 rounded-2xl bg-[var(--warning-container)] p-3 text-[12px] text-[var(--on-warning-container)]">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {summary.keyed}/{summary.totalQuestions} questions have answer keys ({summary.verified} verified). You can still attempt now and add/re-evaluate keys afterwards.
              </span>
            </div>
            <button
              type="button"
              onClick={() => onGoToStep('answer-key')}
              className="shrink-0 font-bold underline"
            >
              Keys
            </button>
          </div>
        )}

        <div className="flex flex-col gap-2">
          {inProgress && (
            <Link
              href={`/cbt?id=${project.id}&attemptId=${inProgress.id}`}
              className="m3-btn m3-btn-secondary w-full"
            >
              <RotateCcw className="h-4 w-4" />
              Resume Saved Attempt ({formatDuration(inProgress.remainingSeconds)} left)
            </Link>
          )}
          <Link href={`/cbt?id=${project.id}`} className="m3-btn m3-btn-primary w-full text-[15px]">
            <Play className="h-4 w-4 fill-current" />
            {inProgress ? 'Start New Fresh Attempt' : 'Start CBT Attempt'}
          </Link>
        </div>
      </div>

      {/* Section Breakdown Table */}
      <div className="m3-card overflow-hidden">
        <div className="border-b border-[var(--outline-variant)] bg-[var(--surface-container)] px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-[var(--on-surface-muted)]">
          Paper Structure ({summary.sections.length} Section{summary.sections.length !== 1 ? 's' : ''})
        </div>
        <div className="divide-y divide-[var(--outline-variant)]">
          {summary.sections.map((s) => (
            <div key={`${s.subject}-${s.section}`} className="flex items-center justify-between gap-2 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-[13.5px] font-bold">{s.section}</p>
                <p className="text-[11.5px] text-[var(--on-surface-muted)]">
                  {s.subject} · {[...s.types].join(', ')}
                </p>
              </div>
              <div className="shrink-0 text-right font-mono">
                <p className="text-[13px] font-bold tabular-nums">{s.count} Qs</p>
                <p className="text-[11px] text-[var(--on-surface-muted)] tabular-nums">{s.maxMarks} marks</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Palette Status Legend */}
      <div className="m3-card p-4">
        <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-[var(--on-surface-muted)]">
          Question Palette Symbols
        </h3>
        <div className="grid grid-cols-2 gap-2.5 text-[12px]">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--success)] font-mono text-xs font-bold text-white">1</span>
            <span>Answered</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--warning)] font-mono text-xs font-bold text-white">2</span>
            <span>Not Answered</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--review)] font-mono text-xs font-bold text-white">3</span>
            <span>Marked Review</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-[var(--review)] font-mono text-xs font-bold text-white">
              4
              <span className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border border-white bg-[var(--success)]" />
            </span>
            <span>MFR &amp; Answered</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--neutral-chip)] font-mono text-xs font-bold text-[var(--on-neutral-chip)]">5</span>
            <span>Not Visited</span>
          </div>
        </div>
      </div>
    </div>
  );
}
