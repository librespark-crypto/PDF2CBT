'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ChevronRight,
  FileArchive,
  FolderOpen,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { StudioProject, TestAttempt } from '@/lib/pdf2cbt/types';
import { formatDuration } from '@/lib/pdf2cbt/scoring';
import { listAttempts, listProjects } from '@/lib/storage/db';
import { importPdf2CbtZip } from '@/lib/pdf2cbt/zip';
import { createSampleJeeProject } from '@/lib/sample-project';
import { MobileShell } from '@/components/MobileShell';
import { formatRelativeTime, ProjectCard } from '@/components/ProjectCard';
import { useApp } from '@/components/AppProvider';

export default function HomeDashboardPage() {
  const router = useRouter();
  const { settings, dataReady, dataVersion, bumpDataVersion, toast } = useApp();
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [attempts, setAttempts] = useState<TestAttempt[]>([]);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState<{ pct: number; stage: string } | null>(null);
  const [seeding, setSeeding] = useState(false);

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
    if (dataReady) {
      loadData();
    }
  }, [dataReady, dataVersion, loadData]);

  const inProgressAttempt = useMemo(
    () => attempts.find((a) => a.status === 'in-progress') ?? null,
    [attempts],
  );

  const submittedAttempts = useMemo(
    () => attempts.filter((a) => a.status === 'submitted' && a.evaluation),
    [attempts],
  );

  const avgAccuracy = useMemo(() => {
    const graded = submittedAttempts.filter((a) => (a.evaluation?.gradedQuestions ?? 0) > 0);
    if (graded.length === 0) return null;
    const sum = graded.reduce((acc, a) => acc + (a.evaluation?.accuracy ?? 0), 0);
    return Math.round(sum / graded.length);
  }, [submittedAttempts]);

  const handleImportZip = async (file: File) => {
    setImporting({ pct: 5, stage: `Reading ${file.name}…` });
    try {
      const { project, warnings } = await importPdf2CbtZip(
        file,
        file.name,
        (pct, stage) => setImporting({ pct, stage }),
        settings.cropRenderScale,
      );
      bumpDataVersion();
      toast(
        `Imported "${project.name}" (${project.questions.length} Qs)${warnings.length ? ` · ${warnings.length} warning(s)` : ''}`,
        warnings.length ? 'warning' : 'success',
      );
      router.push(`/studio?id=${project.id}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'ZIP import failed.', 'error');
      setImporting(null);
    }
  };

  const handleLoadSample = async () => {
    setSeeding(true);
    try {
      await createSampleJeeProject({ withSampleAttempt: true });
      bumpDataVersion();
      toast('Loaded sample JEE Mini Mock project', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not create sample.', 'error');
    } finally {
      setSeeding(false);
    }
  };

  return (
    <MobileShell
      title="pdf2cbt"
      subtitle="Offline JEE CBT Studio"
      showBrandMark
      rightSlot={
        <Link
          href="/settings"
          className="rounded-full bg-[var(--surface-container)] px-2.5 py-1 font-mono text-[10.5px] font-bold text-[var(--on-surface-variant)]"
          title="Compatible with TheMoonVyy/pdf2cbt v2.6.0"
        >
          v2.6.0
        </Link>
      }
    >
      <div className="space-y-5">
        {/* Expressive Material 3 Primary Action Card */}
        <section className="rounded-[26px] border border-[var(--outline-variant)] bg-[var(--surface-container-low)] p-4.5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--secondary-container)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--on-secondary-container)]">
            100% On-Device · No Login
          </span>
          <h2 className="mt-2.5 text-[21px] leading-[1.2] font-extrabold tracking-tight text-[var(--on-surface)]">
            Turn JEE PDFs into interactive mock tests
          </h2>
          <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--on-surface-muted)]">
            Crop questions cleanly, verify keys, launch CBT straight from local storage, and export compatible ZIP archives.
          </p>

          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <Link href="/create" className="m3-btn m3-btn-primary h-12 px-3 text-[13.5px]">
              <Plus className="h-4 w-4 stroke-[2.5]" />
              Create CBT
            </Link>
            <label className="m3-btn m3-btn-tonal h-12 px-3 text-[13.5px]">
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

          {importing && (
            <div className="mt-3.5 space-y-1.5 rounded-2xl bg-[var(--surface-container)] p-3">
              <div className="flex items-center justify-between text-[12px] font-semibold">
                <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--primary)]" />
                  <span className="truncate">{importing.stage}</span>
                </span>
                <span className="font-mono tabular-nums">{importing.pct}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-[var(--outline-variant)]">
                <div
                  className="h-full rounded-full bg-[var(--primary)] transition-all"
                  style={{ width: `${importing.pct}%` }}
                />
              </div>
            </div>
          )}
        </section>

        {/* Compact 3-Column KPI Strip */}
        <section aria-label="Study overview" className="grid grid-cols-3 gap-2.5">
          <div className="m3-card-tonal px-3 py-3 text-center">
            <p className="font-mono text-[20px] font-extrabold text-[var(--on-surface)] tabular-nums">
              {submittedAttempts.length}
            </p>
            <p className="mt-0.5 text-[11px] font-semibold text-[var(--on-surface-muted)]">
              Attempted
            </p>
          </div>
          <div className="m3-card-tonal px-3 py-3 text-center">
            <p className="font-mono text-[20px] font-extrabold text-[var(--on-surface)] tabular-nums">
              {projects.length}
            </p>
            <p className="mt-0.5 text-[11px] font-semibold text-[var(--on-surface-muted)]">
              Saved Papers
            </p>
          </div>
          <div className="m3-card-tonal px-3 py-3 text-center">
            <p className="font-mono text-[20px] font-extrabold text-[var(--primary)] tabular-nums">
              {avgAccuracy !== null ? `${avgAccuracy}%` : '—'}
            </p>
            <p className="mt-0.5 text-[11px] font-semibold text-[var(--on-surface-muted)]">
              Avg Accuracy
            </p>
          </div>
        </section>

        {/* Conditional Resume Banner for Unfinished Test */}
        {inProgressAttempt && (
          <section className="rounded-[22px] border border-[var(--secondary)]/35 bg-[var(--secondary-container)] p-3.5 text-[var(--on-secondary-container)]">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider">
                  <RotateCcw className="h-3 w-3" />
                  Test In Progress
                </p>
                <h3 className="mt-0.5 truncate text-[15px] font-bold">
                  {inProgressAttempt.projectName}
                </h3>
                <p className="font-mono text-[12px] font-semibold opacity-85 tabular-nums">
                  {formatDuration(inProgressAttempt.remainingSeconds)} remaining
                </p>
              </div>
              <Link
                href={`/cbt?id=${inProgressAttempt.projectId}&attemptId=${inProgressAttempt.id}`}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-[var(--secondary)] px-4 text-xs font-bold text-[var(--on-secondary)]"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Resume
              </Link>
            </div>
          </section>
        )}

        {/* Recent Projects */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between px-0.5">
            <h2 className="text-[15.5px] font-bold tracking-tight">Recent Projects</h2>
            {projects.length > 0 && (
              <Link
                href="/tests"
                className="inline-flex items-center gap-0.5 text-[12.5px] font-semibold text-[var(--primary)]"
              >
                View all
                <ChevronRight className="h-4 w-4" />
              </Link>
            )}
          </div>

          {loading ? (
            <div className="space-y-2.5">
              <div className="h-32 animate-pulse rounded-[20px] bg-[var(--surface-container)]" />
            </div>
          ) : projects.length === 0 ? (
            <div className="m3-card flex flex-col items-center p-6 text-center">
              <div className="mb-2.5 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--surface-container)] text-[var(--on-surface-muted)]">
                <FolderOpen className="h-6 w-6" />
              </div>
              <h3 className="text-[15px] font-bold">No saved question papers</h3>
              <p className="mt-1 max-w-xs text-[12.5px] text-[var(--on-surface-muted)]">
                Upload a JEE PDF, import an existing pdf2cbt ZIP, or load our offline sample mock to try the studio.
              </p>
              <button
                type="button"
                disabled={seeding}
                onClick={handleLoadSample}
                className="m3-btn m3-btn-tonal mt-4 h-10 min-h-0 text-xs"
              >
                {seeding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                Load Sample JEE Mock
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {projects.slice(0, 4).map((p) => (
                <ProjectCard key={p.id} project={p} onChanged={loadData} />
              ))}
            </div>
          )}
        </section>

        {/* Recent Performance / Submitted Tests */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between px-0.5">
            <h2 className="text-[15.5px] font-bold tracking-tight">Recent Tests</h2>
            {submittedAttempts.length > 0 && (
              <Link
                href="/analysis"
                className="inline-flex items-center gap-0.5 text-[12.5px] font-semibold text-[var(--primary)]"
              >
                Analytics
                <ChevronRight className="h-4 w-4" />
              </Link>
            )}
          </div>

          {submittedAttempts.length === 0 ? (
            <div className="m3-card-tonal flex items-center gap-3 p-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--surface-container-low)] text-[var(--on-surface-muted)]">
                <TrendingUp className="h-5 w-5" />
              </div>
              <p className="text-[12.5px] leading-snug text-[var(--on-surface-muted)]">
                Complete your first CBT attempt to track accuracy, subject scores, and time per question.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {submittedAttempts.slice(0, 3).map((att) => {
                const ev = att.evaluation!;
                return (
                  <Link
                    key={att.id}
                    href={`/analysis/view?id=${att.id}`}
                    className="m3-card flex items-center justify-between gap-3 p-3.5 hover:bg-[var(--surface-container)]/45"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[14px] font-bold">{att.projectName}</p>
                      <p className="mt-0.5 text-[11.5px] text-[var(--on-surface-muted)] tabular-nums">
                        {ev.accuracy}% acc · {ev.correct}✓ {ev.incorrect}✗ ·{' '}
                        {formatDuration(ev.totalTimeSpent)} ·{' '}
                        {formatRelativeTime(att.submittedAt || att.updatedAt)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <div className="rounded-xl bg-[var(--primary-container)] px-2.5 py-1.5 text-right font-mono">
                        <span className="text-[13px] font-extrabold text-[var(--on-primary-container)] tabular-nums">
                          {ev.marksObtained}/{ev.maxMarks}
                        </span>
                      </div>
                      <ChevronRight className="h-4 w-4 text-[var(--on-surface-muted)]" />
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </MobileShell>
  );
}
