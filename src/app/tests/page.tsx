'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ChevronRight,
  Clock,
  FileArchive,
  FolderOpen,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import type { StudioProject, TestAttempt } from '@/lib/pdf2cbt/types';
import { formatDuration } from '@/lib/pdf2cbt/scoring';
import { deleteAttempt, listAttempts, listProjects } from '@/lib/storage/db';
import { importPdf2CbtZip } from '@/lib/pdf2cbt/zip';
import { MobileShell } from '@/components/MobileShell';
import { formatRelativeTime, ProjectCard } from '@/components/ProjectCard';
import { useApp } from '@/components/AppProvider';

export default function MyTestsPage() {
  const router = useRouter();
  const { settings, dataReady, dataVersion, bumpDataVersion, toast } = useApp();
  const [tab, setTab] = useState<'projects' | 'in-progress' | 'completed'>('projects');
  const [query, setQuery] = useState('');
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [attempts, setAttempts] = useState<TestAttempt[]>([]);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    try {
      const [p, a] = await Promise.all([listProjects(), listAttempts()]);
      setProjects(p);
      setAttempts(a);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (dataReady) loadData();
  }, [dataReady, dataVersion, loadData]);

  const qLower = query.trim().toLowerCase();

  const filteredProjects = useMemo(
    () =>
      projects.filter(
        (p) =>
          !qLower ||
          p.name.toLowerCase().includes(qLower) ||
          p.subjects.some((s) => s.toLowerCase().includes(qLower)),
      ),
    [projects, qLower],
  );

  const inProgress = useMemo(
    () =>
      attempts.filter(
        (a) => a.status === 'in-progress' && (!qLower || a.projectName.toLowerCase().includes(qLower)),
      ),
    [attempts, qLower],
  );

  const completed = useMemo(
    () =>
      attempts.filter(
        (a) => a.status === 'submitted' && a.evaluation && (!qLower || a.projectName.toLowerCase().includes(qLower)),
      ),
    [attempts, qLower],
  );

  const handleImportZip = async (file: File) => {
    try {
      const { project } = await importPdf2CbtZip(file, file.name, undefined, settings.cropRenderScale);
      bumpDataVersion();
      toast(`Imported "${project.name}" (${project.questions.length} Qs)`, 'success');
      router.push(`/studio?id=${project.id}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'ZIP import failed.', 'error');
    }
  };

  const handleDeleteAttempt = async (id: string) => {
    await deleteAttempt(id);
    bumpDataVersion();
    loadData();
    toast('Deleted test attempt', 'default');
  };

  return (
    <MobileShell
      title="My Tests"
      subtitle="Saved papers & attempt history"
      rightSlot={
        <div className="flex items-center gap-1">
          <label
            className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-[var(--surface-container)] text-[var(--on-surface-variant)]"
            title="Import pdf2cbt ZIP"
            aria-label="Import pdf2cbt ZIP"
          >
            <FileArchive className="h-4 w-4" />
            <input
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImportZip(f);
                e.target.value = '';
              }}
            />
          </label>
          <Link
            href="/create"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--on-primary)]"
            aria-label="Create new CBT"
          >
            <Plus className="h-5 w-5" />
          </Link>
        </div>
      }
    >
      <div className="space-y-3.5">
        {/* Search */}
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--on-surface-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search saved papers or attempts…"
            className="h-11 w-full rounded-full border border-[var(--outline-variant)] bg-[var(--surface-container-low)] pr-4 pl-10 text-[13.5px] outline-none focus:border-[var(--primary)]"
          />
        </div>

        {/* Material 3 Segmented Button Tabs */}
        <div className="grid grid-cols-3 rounded-full border border-[var(--outline-variant)] bg-[var(--surface-container)] p-1 text-[12px] font-bold">
          {(
            [
              ['projects', `Papers (${projects.length})`],
              ['in-progress', `Active (${inProgress.length})`],
              ['completed', `History (${completed.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`h-9 rounded-full whitespace-nowrap transition-colors ${
                tab === id
                  ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                  : 'text-[var(--on-surface-variant)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="space-y-2.5">
            <div className="h-32 animate-pulse rounded-[20px] bg-[var(--surface-container)]" />
            <div className="h-32 animate-pulse rounded-[20px] bg-[var(--surface-container)]" />
          </div>
        ) : tab === 'projects' ? (
          filteredProjects.length === 0 ? (
            <div className="ui-card flex flex-col items-center p-8 text-center">
              <FolderOpen className="mb-2 h-8 w-8 text-[var(--on-surface-muted)]" />
              <p className="text-sm font-bold">No matching papers</p>
              <Link href="/create" className="ui-btn ui-btn-tonal mt-3 h-10 min-h-0 text-xs">
                Create New CBT
              </Link>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredProjects.map((p) => (
                <ProjectCard key={p.id} project={p} onChanged={loadData} />
              ))}
            </div>
          )
        ) : tab === 'in-progress' ? (
          inProgress.length === 0 ? (
            <div className="ui-card p-8 text-center text-sm text-[var(--on-surface-muted)]">
              No unfinished test sessions. Start any saved paper and pause/exit anytime to resume here.
            </div>
          ) : (
            <div className="space-y-2.5">
              {inProgress.map((att) => {
                const answered = Object.values(att.statuses).filter(
                  (s) => s === 'answered' || s === 'markedAnswered',
                ).length;
                return (
                  <article key={att.id} className="ui-card p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--secondary-container)] px-2 py-0.5 text-[10px] font-bold text-[var(--on-secondary-container)]">
                          <RotateCcw className="h-3 w-3" /> In Progress
                        </span>
                        <h3 className="mt-1 truncate text-[15px] font-bold">{att.projectName}</h3>
                        <p className="mt-0.5 font-mono text-[11.5px] text-[var(--on-surface-muted)] tabular-nums">
                          {answered} answered · {formatDuration(att.remainingSeconds)} left ·{' '}
                          {formatRelativeTime(att.updatedAt)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteAttempt(att.id)}
                        className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--error)] hover:bg-[var(--error-container)]/50"
                        aria-label="Discard saved attempt"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <Link
                      href={`/cbt?id=${att.projectId}&attemptId=${att.id}`}
                      className="ui-btn ui-btn-primary mt-3 h-10 min-h-0 w-full text-xs"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      Resume Test
                    </Link>
                  </article>
                );
              })}
            </div>
          )
        ) : completed.length === 0 ? (
          <div className="ui-card p-8 text-center text-sm text-[var(--on-surface-muted)]">
            No completed tests yet. Submitted attempts and detailed results stay stored offline here.
          </div>
        ) : (
          <div className="space-y-2.5">
            {completed.map((att) => {
              const ev = att.evaluation!;
              return (
                <article key={att.id} className="ui-card flex items-center justify-between gap-2 p-3.5">
                  <Link href={`/analysis/view?id=${att.id}`} className="min-w-0 flex-1">
                    <h3 className="truncate text-[14.5px] font-bold">{att.projectName}</h3>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--on-surface-muted)] tabular-nums">
                      <span className="font-mono font-bold text-[var(--primary)]">
                        {ev.marksObtained}/{ev.maxMarks}
                      </span>
                      <span>{ev.accuracy}% acc</span>
                      <span>
                        {ev.correct}✓ {ev.partial > 0 ? `${ev.partial}◐ ` : ''}
                        {ev.incorrect}✗
                      </span>
                      <span className="inline-flex items-center gap-0.5">
                        <Clock className="h-3 w-3" />
                        {formatDuration(ev.totalTimeSpent)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10.5px] text-[var(--on-surface-muted)]">
                      {new Date(att.submittedAt || att.updatedAt).toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </Link>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleDeleteAttempt(att.id)}
                      className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--on-surface-muted)] hover:bg-[var(--error-container)]/50 hover:text-[var(--error)]"
                      aria-label="Delete attempt"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                    <Link
                      href={`/analysis/view?id=${att.id}`}
                      className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-container)]"
                      aria-label="Open analysis"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </MobileShell>
  );
}
