'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatAnswerLabel } from '@/lib/pdf2cbt/schema';
import { evaluateAttempt, formatDuration } from '@/lib/pdf2cbt/scoring';
import type { StudioProject, StudioQuestion, TestAttempt } from '@/lib/pdf2cbt/types';
import { getAttempt, getProject, saveAttempt } from '@/lib/storage/db';
import { MobileShell } from '@/components/MobileShell';
import { BlobImage } from '@/components/ui/BlobImage';
import { useApp } from '@/components/AppProvider';

const STATUS_COLORS: Record<string, string> = {
  correct: '#1B8A5A',
  partial: '#3F51B5',
  incorrect: '#BA1A1A',
  notAnswered: '#94A3B8',
  bonus: '#0F766E',
  dropped: '#6D28D9',
  pendingKey: '#B45309',
};

const STATUS_LABELS: Record<string, string> = {
  correct: 'Correct',
  partial: 'Partial',
  incorrect: 'Incorrect',
  notAnswered: 'Unattempted',
  bonus: 'Bonus',
  dropped: 'Dropped',
  pendingKey: 'Key Pending',
};

function DetailedAnalysisInner() {
  const searchParams = useSearchParams();
  const { toast, bumpDataVersion } = useApp();
  const attemptId = searchParams.get('id') ?? undefined;

  const [attempt, setAttempt] = useState<TestAttempt | null>(null);
  const [project, setProject] = useState<StudioProject | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'overview' | 'subjects' | 'questions'>('overview');
  const [qFilter, setQFilter] = useState<string>('all');
  const [reevaluating, setReevaluating] = useState(false);

  const load = useCallback(async () => {
    if (!attemptId) return;
    try {
      const att = await getAttempt(attemptId);
      setAttempt(att ?? null);
      if (att) {
        const proj = await getProject(att.projectId);
        setProject(proj ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, [attemptId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleReevaluate = async () => {
    if (!attempt || !project) return;
    setReevaluating(true);
    try {
      const freshEval = evaluateAttempt(project, attempt.answers, attempt.statuses, attempt.timeSpent);
      const updated = await saveAttempt({ ...attempt, projectName: project.name, evaluation: freshEval });
      setAttempt(updated);
      bumpDataVersion();
      toast('Re-evaluated score against latest answer key', 'success');
    } finally {
      setReevaluating(false);
    }
  };

  const handleSaveNote = async (questionId: string, text: string) => {
    if (!attempt) return;
    const nextNotes = { ...attempt.notes, [questionId]: text };
    const updated = { ...attempt, notes: nextNotes };
    setAttempt(updated);
    await saveAttempt(updated).catch(() => undefined);
  };

  const questionById = useMemo(() => {
    const map = new Map<string, StudioQuestion>();
    for (const q of project?.questions ?? []) map.set(q.id, q);
    return map;
  }, [project]);

  const ev = attempt?.evaluation ?? null;

  const pieData = useMemo(() => {
    if (!ev) return [];
    return [
      { name: 'Correct', value: ev.correct, color: STATUS_COLORS.correct },
      { name: 'Partial', value: ev.partial, color: STATUS_COLORS.partial },
      { name: 'Incorrect', value: ev.incorrect, color: STATUS_COLORS.incorrect },
      { name: 'Unattempted', value: ev.unattempted, color: STATUS_COLORS.notAnswered },
      { name: 'Bonus/Drop', value: ev.bonus + ev.dropped, color: STATUS_COLORS.bonus },
    ].filter((d) => d.value > 0);
  }, [ev]);

  const timeChartData = useMemo(() => {
    if (!ev) return [];
    return ev.questionResults.slice(0, 30).map((r) => ({
      name: `Q${r.que}`,
      seconds: r.timeSpent,
      color: STATUS_COLORS[r.resultStatus] || '#94A3B8',
    }));
  }, [ev]);

  const filteredQuestions = useMemo(() => {
    if (!ev) return [];
    if (qFilter === 'all') return ev.questionResults;
    return ev.questionResults.filter((r) => r.resultStatus === qFilter);
  }, [ev, qFilter]);

  if (loading) {
    return (
      <MobileShell title="Test Analysis">
        <div className="flex h-64 items-center justify-center">
          <Loader2 className="h-7 w-7 animate-spin text-[var(--primary)]" />
        </div>
      </MobileShell>
    );
  }

  if (!attempt || !ev) {
    return (
      <MobileShell title="Result Not Found">
        <div className="m3-card p-6 text-center">
          <p className="text-sm font-bold">This test result could not be loaded.</p>
          <Link href="/analysis" className="m3-btn m3-btn-primary mt-4">
            Back to Analytics
          </Link>
        </div>
      </MobileShell>
    );
  }

  return (
    <MobileShell
      title="Test Analysis"
      subtitle={attempt.projectName}
      leftSlot={
        <Link
          href="/analysis"
          className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-[var(--surface-container)]"
          aria-label="Back to Analytics"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
      }
      rightSlot={
        project && (
          <Link
            href={`/cbt?id=${project.id}`}
            className="inline-flex h-9 items-center gap-1 rounded-full bg-[var(--primary-container)] px-3 text-xs font-bold text-[var(--on-primary-container)]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Retry
          </Link>
        )
      }
    >
      <div className="space-y-4">
        {/* Hero Score Card */}
        <section className="rounded-[24px] border border-[var(--outline-variant)] bg-[var(--surface-container-low)] p-4">
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--on-surface-muted)]">
                Total Score
              </p>
              <div className="mt-1 flex items-baseline gap-1.5 font-mono tabular-nums">
                <span className="text-[32px] leading-none font-extrabold text-[var(--primary)]">
                  {ev.marksObtained}
                </span>
                <span className="text-[16px] font-bold text-[var(--on-surface-muted)]">
                  / {ev.maxMarks}
                </span>
              </div>
            </div>
            <div className="text-right font-mono tabular-nums">
              <span className="inline-block rounded-full bg-[var(--primary-container)] px-3 py-1 text-[13px] font-extrabold text-[var(--on-primary-container)]">
                {ev.rawPercentage}%
              </span>
              <p className="mt-1 flex items-center justify-end gap-1 text-[11.5px] font-semibold text-[var(--on-surface-muted)]">
                <Clock className="h-3.5 w-3.5" />
                {formatDuration(ev.totalTimeSpent)}
              </p>
            </div>
          </div>

          <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-[var(--surface-container)]">
            <div
              className="h-full rounded-full bg-[var(--primary)] transition-all"
              style={{ width: `${ev.percentage}%` }}
            />
          </div>

          <div className="mt-3.5 grid grid-cols-4 gap-1.5 text-center font-mono tabular-nums">
            <div className="rounded-xl bg-[var(--success-container)] py-2 text-[var(--on-success-container)]">
              <p className="text-[15px] font-extrabold">{ev.correct}</p>
              <p className="font-sans text-[10px] font-semibold">Correct</p>
            </div>
            <div className="rounded-xl bg-[var(--error-container)] py-2 text-[var(--on-error-container)]">
              <p className="text-[15px] font-extrabold">{ev.incorrect}</p>
              <p className="font-sans text-[10px] font-semibold">Incorrect</p>
            </div>
            <div className="rounded-xl bg-[var(--surface-container)] py-2 text-[var(--on-surface-variant)]">
              <p className="text-[15px] font-extrabold">{ev.unattempted}</p>
              <p className="font-sans text-[10px] font-semibold">Skipped</p>
            </div>
            <div className="rounded-xl bg-[var(--primary-container)] py-2 text-[var(--on-primary-container)]">
              <p className="text-[15px] font-extrabold">{ev.accuracy}%</p>
              <p className="font-sans text-[10px] font-semibold">Accuracy</p>
            </div>
          </div>

          {(ev.partial > 0 || ev.bonus > 0 || ev.dropped > 0) && (
            <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-semibold">
              {ev.partial > 0 && (
                <span className="rounded-full bg-[var(--primary-container)]/70 px-2.5 py-0.5 text-[var(--on-primary-container)]">
                  Partially Correct: {ev.partial}
                </span>
              )}
              {ev.bonus > 0 && (
                <span className="rounded-full bg-[var(--secondary-container)] px-2.5 py-0.5 text-[var(--on-secondary-container)]">
                  Bonus: {ev.bonus}
                </span>
              )}
              {ev.dropped > 0 && (
                <span className="rounded-full bg-[var(--review-container)] px-2.5 py-0.5 text-[var(--on-review-container)]">
                  Dropped: {ev.dropped}
                </span>
              )}
            </div>
          )}
        </section>

        {/* Pending Keys Notice / Re-evaluate CTA */}
        {ev.pendingKeyQuestions > 0 && project && (
          <div className="flex flex-col gap-2 rounded-2xl border border-[var(--warning)]/40 bg-[var(--warning-container)] p-3 text-[12px] text-[var(--on-warning-container)]">
            <div className="flex items-start gap-2 font-semibold">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {ev.pendingKeyQuestions} question(s) did not have answer keys at submission and were excluded from incorrect penalties.
              </span>
            </div>
            <div className="flex gap-2">
              <Link
                href={`/studio?id=${project.id}&step=answer-key`}
                className="rounded-full bg-black/15 px-3 py-1.5 text-[11.5px] font-bold"
              >
                Add Answer Keys
              </Link>
              <button
                type="button"
                disabled={reevaluating}
                onClick={handleReevaluate}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--warning)] px-3 py-1.5 text-[11.5px] font-bold text-white"
              >
                <RefreshCw className={`h-3 w-3 ${reevaluating ? 'animate-spin' : ''}`} />
                Re-evaluate
              </button>
            </div>
          </div>
        )}

        {/* Segmented View Switch */}
        <div className="grid grid-cols-3 rounded-full border border-[var(--outline-variant)] bg-[var(--surface-container)] p-1 text-[12px] font-bold">
          {(
            [
              ['overview', 'Overview'],
              ['subjects', 'Subjects'],
              ['questions', `Questions (${ev.totalQuestions})`],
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

        {/* TAB 1: OVERVIEW & CHARTS */}
        {tab === 'overview' && (
          <div className="space-y-3.5">
            {/* Attempt Breakdown Donut */}
            <section className="m3-card p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-[14px] font-bold">Outcome Distribution</h2>
                <span className="font-mono text-[11.5px] font-semibold text-[var(--on-surface-muted)]">
                  {ev.attempted}/{ev.totalQuestions} attempted
                </span>
              </div>
              <div className="mt-2 grid grid-cols-[140px_1fr] items-center gap-3">
                <div className="h-36 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={pieData}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={36}
                        outerRadius={58}
                        paddingAngle={2}
                      >
                        {pieData.map((entry, idx) => (
                          <Cell key={idx} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-1.5 text-[12px]">
                  {pieData.map((d) => (
                    <div key={d.name} className="flex items-center justify-between">
                      <span className="flex items-center gap-2 font-medium">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: d.color }} />
                        {d.name}
                      </span>
                      <span className="font-mono font-bold tabular-nums">{d.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Time Spent Distribution Bar Chart */}
            <section className="m3-card p-4">
              <h2 className="text-[14px] font-bold">Time per Question (seconds)</h2>
              <p className="mb-3 text-[11.5px] text-[var(--on-surface-muted)]">
                Avg {ev.totalQuestions ? Math.round(ev.totalTimeSpent / ev.totalQuestions) : 0}s/question · colored by outcome
              </p>
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={timeChartData} margin={{ top: 4, right: 6, left: -24, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--outline-variant)" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--on-surface-muted)' }} />
                    <YAxis tick={{ fontSize: 10, fill: 'var(--on-surface-muted)' }} />
                    <Tooltip
                      formatter={(val) => [`${val}s`, 'Time spent']}
                      contentStyle={{
                        backgroundColor: 'var(--surface-container-low)',
                        border: '1px solid var(--outline-variant)',
                        borderRadius: 12,
                        fontSize: 12,
                      }}
                    />
                    <Bar dataKey="seconds" radius={[5, 5, 0, 0]}>
                      {timeChartData.map((entry, i) => (
                        <Cell key={i} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            {/* Conditional Difficulty Analysis (ONLY shown if user/paper has real metadata) */}
            {ev.byDifficulty.length > 0 && (
              <section className="m3-card space-y-2.5 p-4">
                <h2 className="text-[14px] font-bold">Difficulty-wise Performance</h2>
                {ev.byDifficulty.map((row) => (
                  <div key={row.label} className="space-y-1">
                    <div className="flex items-center justify-between text-[12.5px]">
                      <span className="font-bold">{row.label}</span>
                      <span className="font-mono text-[11.5px] text-[var(--on-surface-muted)] tabular-nums">
                        {row.marksObtained}/{row.maxMarks} · {row.accuracy}% acc · {row.correct}✓ {row.incorrect}✗
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-container)]">
                      <div className="h-full rounded-full bg-[var(--secondary)]" style={{ width: `${row.accuracy}%` }} />
                    </div>
                  </div>
                ))}
              </section>
            )}

            {/* Conditional Weak Topics (ONLY shown if topic metadata was supplied — never fabricated) */}
            {ev.byTopic.length > 0 ? (
              <section className="m3-card space-y-2.5 p-4">
                <h2 className="text-[14px] font-bold">Topic Accuracy &amp; Weak Areas</h2>
                {ev.weakTopics.length > 0 && (
                  <div className="rounded-2xl bg-[var(--error-container)]/60 p-3 text-[12px] text-[var(--on-error-container)]">
                    <p className="font-bold">Focus for revision (&lt;60% accuracy or mistakes):</p>
                    <p className="mt-0.5">{ev.weakTopics.map((t) => `${t.label} (${t.accuracy}%)`).join(', ')}</p>
                  </div>
                )}
                <div className="divide-y divide-[var(--outline-variant)] text-[12px]">
                  {ev.byTopic.map((t) => (
                    <div key={`${t.subject}-${t.label}`} className="flex items-center justify-between py-2">
                      <div className="min-w-0">
                        <p className="truncate font-bold">{t.label}</p>
                        <p className="text-[10.5px] text-[var(--on-surface-muted)]">{t.subject}</p>
                      </div>
                      <span className="shrink-0 font-mono font-bold tabular-nums">
                        {t.marksObtained}/{t.maxMarks} · {t.accuracy}%
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            ) : (
              ev.byDifficulty.length === 0 && (
                <div className="m3-card-tonal flex items-start gap-2.5 p-3.5 text-[12px] text-[var(--on-surface-muted)]">
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Difficulty and weak-topic breakdowns appear automatically only when those optional tags are entered per question in Studio → Questions. No insights are fabricated.
                  </span>
                </div>
              )
            )}
          </div>
        )}

        {/* TAB 2: SUBJECTS & SECTIONS */}
        {tab === 'subjects' && (
          <div className="space-y-3.5">
            <section className="space-y-2.5">
              <h2 className="px-0.5 text-[14px] font-bold">Subject-wise Breakdown</h2>
              {ev.bySubject.map((s) => (
                <div key={s.label} className="m3-card space-y-2 p-3.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[15px] font-bold">{s.label}</h3>
                    <span className="rounded-full bg-[var(--primary-container)] px-2.5 py-0.5 font-mono text-xs font-extrabold text-[var(--on-primary-container)] tabular-nums">
                      {s.marksObtained}/{s.maxMarks}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 text-center font-mono text-[11px] tabular-nums">
                    <div className="rounded-lg bg-[var(--surface-container)] py-1.5">
                      <span className="font-bold text-[var(--success)]">{s.correct}✓</span>
                      <span className="block font-sans text-[9.5px] text-[var(--on-surface-muted)]">Correct</span>
                    </div>
                    <div className="rounded-lg bg-[var(--surface-container)] py-1.5">
                      <span className="font-bold text-[var(--error)]">{s.incorrect}✗</span>
                      <span className="block font-sans text-[9.5px] text-[var(--on-surface-muted)]">Wrong</span>
                    </div>
                    <div className="rounded-lg bg-[var(--surface-container)] py-1.5">
                      <span className="font-bold">{s.accuracy}%</span>
                      <span className="block font-sans text-[9.5px] text-[var(--on-surface-muted)]">Accuracy</span>
                    </div>
                    <div className="rounded-lg bg-[var(--surface-container)] py-1.5">
                      <span className="font-bold">{formatDuration(s.timeSpent)}</span>
                      <span className="block font-sans text-[9.5px] text-[var(--on-surface-muted)]">Time</span>
                    </div>
                  </div>
                </div>
              ))}
            </section>

            <section className="space-y-2">
              <h2 className="px-0.5 text-[14px] font-bold">Section-wise Breakdown</h2>
              <div className="m3-card divide-y divide-[var(--outline-variant)] overflow-hidden">
                {ev.bySection.map((sec) => (
                  <div key={`${sec.subject}-${sec.label}`} className="flex items-center justify-between gap-2 px-4 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-[13.5px] font-bold">{sec.label}</p>
                      <p className="text-[11px] text-[var(--on-surface-muted)] tabular-nums">
                        {sec.subject} · {sec.correct}✓ {sec.partial > 0 ? `${sec.partial}◐ ` : ''}
                        {sec.incorrect}✗ {sec.unattempted}− · {formatDuration(sec.timeSpent)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right font-mono tabular-nums">
                      <p className="text-[13px] font-bold">
                        {sec.marksObtained}/{sec.maxMarks}
                      </p>
                      <p className="text-[10.5px] text-[var(--on-surface-muted)]">{sec.accuracy}% acc</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* TAB 3: QUESTION-WISE REVIEW */}
        {tab === 'questions' && (
          <div className="space-y-3">
            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {[
                ['all', `All (${ev.totalQuestions})`],
                ['correct', `Correct (${ev.correct})`],
                ['partial', `Partial (${ev.partial})`],
                ['incorrect', `Incorrect (${ev.incorrect})`],
                ['notAnswered', `Skipped (${ev.unattempted})`],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setQFilter(id)}
                  className={`h-8 shrink-0 rounded-full px-3 text-[11.5px] font-semibold ${
                    qFilter === id
                      ? 'bg-[var(--primary)] text-white'
                      : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {filteredQuestions.map((r) => {
              const qObj = questionById.get(r.questionId);
              const primary = qObj?.counterPrimary ?? 'upper-latin';
              const secondary = qObj?.counterSecondary ?? 'upper-pqrs';
              const badgeColor = STATUS_COLORS[r.resultStatus] || '#64748B';
              const markText = r.marksAwarded > 0 ? `+${r.marksAwarded}` : String(r.marksAwarded);

              return (
                <article key={r.questionId} className="m3-card overflow-hidden">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--outline-variant)] px-3.5 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-sm font-extrabold">Q.{r.que}</span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[10.5px] font-bold text-white"
                        style={{ backgroundColor: badgeColor }}
                      >
                        {STATUS_LABELS[r.resultStatus] || r.resultStatus}
                      </span>
                      <span className="font-mono text-[10.5px] font-semibold uppercase text-[var(--on-surface-muted)]">
                        {r.type}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 font-mono text-xs font-bold tabular-nums">
                      <span className="text-[var(--on-surface-muted)]">{formatDuration(r.timeSpent)}</span>
                      <span style={{ color: badgeColor }}>{markText}</span>
                    </div>
                  </div>

                  <div className="space-y-3 p-3">
                    {qObj ? (
                      <div className="space-y-1.5">
                        {qObj.parts.map((part, i) => (
                          <BlobImage
                            key={part.id}
                            blobId={part.blobId}
                            alt={`Q.${r.que} part ${i + 1}`}
                            caption={`Q.${r.que} · ${r.section}`}
                            zoomable
                            className="max-h-56"
                          />
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--on-surface-muted)]">
                        Original question image unavailable (source project removed).
                      </p>
                    )}

                    <div className="grid grid-cols-2 gap-2 text-[12px]">
                      <div className="rounded-xl bg-[var(--surface-container)] p-2.5">
                        <p className="text-[10.5px] font-semibold text-[var(--on-surface-muted)]">
                          Your Answer
                        </p>
                        <p className="mt-0.5 font-mono text-[13.5px] font-extrabold">
                          {formatAnswerLabel(r.userAnswer, r.type, primary, secondary)}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[var(--success-container)]/70 p-2.5 text-[var(--on-success-container)]">
                        <p className="text-[10.5px] font-semibold opacity-85">Correct Answer</p>
                        <p className="mt-0.5 font-mono text-[13.5px] font-extrabold">
                          {r.correctAnswer !== null
                            ? formatAnswerLabel(r.correctAnswer, r.type, primary, secondary)
                            : 'Not set'}
                        </p>
                      </div>
                    </div>

                    {qObj?.explanation && (
                      <div className="rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] p-3 text-[12.5px] leading-relaxed">
                        <p className="mb-0.5 text-[10.5px] font-bold uppercase tracking-wider text-[var(--primary)]">
                          Explanation
                        </p>
                        <p>{qObj.explanation}</p>
                      </div>
                    )}

                    <div>
                      <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-wider text-[var(--on-surface-muted)]">
                        Personal Revision Note (saved locally)
                      </label>
                      <textarea
                        rows={2}
                        value={attempt.notes[r.questionId] ?? ''}
                        onChange={(e) => handleSaveNote(r.questionId, e.target.value)}
                        placeholder="Write mistake takeaway or formula to revise…"
                        className="w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] p-2.5 text-[12px] outline-none focus:border-[var(--primary)]"
                      />
                    </div>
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

export default function DetailedAnalysisPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[var(--background)]">
          <Loader2 className="h-7 w-7 animate-spin text-[var(--primary)]" />
        </div>
      }
    >
      <DetailedAnalysisInner />
    </Suspense>
  );
}
