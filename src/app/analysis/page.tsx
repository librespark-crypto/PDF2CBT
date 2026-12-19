'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BarChart3, ChevronRight, Clock, Play } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { TestAttempt } from '@/lib/pdf2cbt/types';
import { formatDuration } from '@/lib/pdf2cbt/scoring';
import { listAttempts } from '@/lib/storage/db';
import { MobileShell } from '@/components/MobileShell';
import { useApp } from '@/components/AppProvider';

export default function AnalyticsHubPage() {
  const { dataReady, dataVersion } = useApp();
  const [attempts, setAttempts] = useState<TestAttempt[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!dataReady) return;
    listAttempts()
      .then((all) => setAttempts(all.filter((a) => a.status === 'submitted' && a.evaluation)))
      .finally(() => setLoading(false));
  }, [dataReady, dataVersion]);

  const stats = useMemo(() => {
    if (attempts.length === 0) return null;
    const totalTime = attempts.reduce((s, a) => s + (a.evaluation?.totalTimeSpent ?? 0), 0);
    const graded = attempts.filter((a) => (a.evaluation?.gradedQuestions ?? 0) > 0);
    const avgAcc = graded.length
      ? Math.round(graded.reduce((s, a) => s + (a.evaluation?.accuracy ?? 0), 0) / graded.length)
      : 0;
    const bestPct = graded.length
      ? Math.max(...graded.map((a) => a.evaluation?.rawPercentage ?? 0))
      : 0;

    // Chronological trend
    const trendData = [...attempts]
      .reverse()
      .slice(-8)
      .map((a, i) => ({
        name: `T${i + 1}`,
        label: a.projectName,
        ScorePct: Math.max(0, Math.round(a.evaluation?.rawPercentage ?? 0)),
        Accuracy: Math.round(a.evaluation?.accuracy ?? 0),
      }));

    // Subject aggregation
    const subjMap = new Map<
      string,
      { subject: string; marks: number; max: number; correct: number; partial: number; incorrect: number; time: number }
    >();
    for (const a of attempts) {
      for (const s of a.evaluation?.bySubject ?? []) {
        const cur = subjMap.get(s.label) ?? {
          subject: s.label,
          marks: 0,
          max: 0,
          correct: 0,
          partial: 0,
          incorrect: 0,
          time: 0,
        };
        cur.marks += s.marksObtained;
        cur.max += s.maxMarks;
        cur.correct += s.correct;
        cur.partial += s.partial;
        cur.incorrect += s.incorrect;
        cur.time += s.timeSpent;
        subjMap.set(s.label, cur);
      }
    }
    const subjects = Array.from(subjMap.values()).map((s) => {
      const denom = s.correct + s.partial + s.incorrect;
      return {
        ...s,
        short: s.subject.slice(0, 6),
        accuracy: denom > 0 ? Math.round(((s.correct + s.partial * 0.5) / denom) * 100) : 0,
      };
    });

    return { totalTime, avgAcc, bestPct, trendData, subjects };
  }, [attempts]);

  return (
    <MobileShell title="Analytics" subtitle="Cumulative offline test performance">
      {loading ? (
        <div className="space-y-3">
          <div className="h-24 animate-pulse rounded-[20px] bg-[var(--surface-container)]" />
          <div className="h-52 animate-pulse rounded-[20px] bg-[var(--surface-container)]" />
        </div>
      ) : !stats ? (
        <div className="ui-card flex flex-col items-center p-8 text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--primary-container)] text-[var(--on-primary-container)]">
            <BarChart3 className="h-7 w-7" />
          </div>
          <h2 className="text-[16px] font-bold">No Completed Attempts Yet</h2>
          <p className="mt-1 max-w-xs text-[13px] text-[var(--on-surface-muted)]">
            Analytics are computed strictly from your real submitted tests. Attempt a mock test to view trends and subject breakdowns.
          </p>
          <Link href="/tests" className="ui-btn ui-btn-primary mt-4">
            <Play className="h-4 w-4 fill-current" />
            Go to My Tests
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {/* 4 Summary Tiles */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="ui-card p-3.5">
              <p className="text-[11px] font-semibold text-[var(--on-surface-muted)]">Tests Submitted</p>
              <p className="mt-1 font-mono text-[22px] font-extrabold tabular-nums">{attempts.length}</p>
            </div>
            <div className="ui-card p-3.5">
              <p className="text-[11px] font-semibold text-[var(--on-surface-muted)]">Avg Accuracy</p>
              <p className="mt-1 font-mono text-[22px] font-extrabold text-[var(--primary)] tabular-nums">
                {stats.avgAcc}%
              </p>
            </div>
            <div className="ui-card p-3.5">
              <p className="text-[11px] font-semibold text-[var(--on-surface-muted)]">Best Score %</p>
              <p className="mt-1 font-mono text-[22px] font-extrabold text-[var(--success)] tabular-nums">
                {Math.round(stats.bestPct)}%
              </p>
            </div>
            <div className="ui-card p-3.5">
              <p className="text-[11px] font-semibold text-[var(--on-surface-muted)]">Time Practiced</p>
              <p className="mt-1 font-mono text-[22px] font-extrabold tabular-nums">
                {formatDuration(stats.totalTime)}
              </p>
            </div>
          </div>

          {/* Score vs Accuracy Bar Chart */}
          <section className="ui-card p-4">
            <h2 className="text-[14px] font-bold">Recent Tests: Score % vs Accuracy %</h2>
            <p className="mb-3 text-[11.5px] text-[var(--on-surface-muted)]">
              Up to last 8 submitted CBT sessions
            </p>
            <div className="h-48 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={stats.trendData} margin={{ top: 4, right: 6, left: -24, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--outline-variant)" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'var(--on-surface-muted)' }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: 'var(--on-surface-muted)' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--surface-container-low)',
                      border: '1px solid var(--outline-variant)',
                      borderRadius: 12,
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="ScorePct" name="Score %" fill="#3F51B5" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="Accuracy" name="Accuracy %" fill="#1B8A5A" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* Cumulative Subject Performance */}
          {stats.subjects.length > 0 && (
            <section className="ui-card space-y-3 p-4">
              <h2 className="text-[14px] font-bold">Subject-wise Cumulative Accuracy</h2>
              <div className="space-y-3">
                {stats.subjects.map((s) => (
                  <div key={s.subject} className="space-y-1">
                    <div className="flex items-center justify-between text-[12.5px]">
                      <span className="font-bold">{s.subject}</span>
                      <span className="font-mono text-[11.5px] font-semibold text-[var(--on-surface-muted)] tabular-nums">
                        {s.marks}/{s.max} · {s.accuracy}% · {formatDuration(s.time)}
                      </span>
                    </div>
                    <div className="h-2.5 overflow-hidden rounded-full bg-[var(--surface-container)]">
                      <div
                        className="h-full rounded-full bg-[var(--primary)]"
                        style={{ width: `${Math.max(2, s.accuracy)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Attempt Drill-down List */}
          <section className="space-y-2">
            <h2 className="px-0.5 text-[14.5px] font-bold">Detailed Reports</h2>
            {attempts.map((a) => {
              const ev = a.evaluation!;
              return (
                <Link
                  key={a.id}
                  href={`/analysis/view?id=${a.id}`}
                  className="ui-card flex items-center justify-between gap-3 p-3.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-bold">{a.projectName}</p>
                    <p className="mt-0.5 flex items-center gap-2 text-[11.5px] text-[var(--on-surface-muted)] tabular-nums">
                      <span>{ev.accuracy}% accuracy</span>
                      <span>
                        {ev.correct}✓ {ev.incorrect}✗ {ev.unattempted}−
                      </span>
                      <span className="inline-flex items-center gap-0.5">
                        <Clock className="h-3 w-3" />
                        {formatDuration(ev.totalTimeSpent)}
                      </span>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="rounded-xl bg-[var(--primary-container)] px-2.5 py-1 font-mono text-xs font-extrabold text-[var(--on-primary-container)] tabular-nums">
                      {ev.marksObtained}/{ev.maxMarks}
                    </span>
                    <ChevronRight className="h-4 w-4 text-[var(--on-surface-muted)]" />
                  </div>
                </Link>
              );
            })}
          </section>
        </div>
      )}
    </MobileShell>
  );
}
