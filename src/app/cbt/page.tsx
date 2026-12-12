'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Contrast,
  Delete,
  Eraser,
  Keyboard,
  LayoutGrid,
  Loader2,
  Pause,
  Play,
  Send,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getOptionCount, optionNumberToLabel } from '@/lib/pdf2cbt/schema';
import { evaluateAttempt, formatDuration, hasNonEmptyAnswer } from '@/lib/pdf2cbt/scoring';
import type {
  QuestionAnswer,
  QuestionMsmAnswerType,
  QuestionStatus,
  StudioProject,
  StudioQuestion,
  TestAttempt,
} from '@/lib/pdf2cbt/types';
import { getAttempt, getProject, saveAttempt } from '@/lib/storage/db';
import { BlobImage } from '@/components/ui/BlobImage';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { useApp } from '@/components/AppProvider';

function CbtEngineInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { settings, bumpDataVersion, toast } = useApp();

  const projectId = searchParams.get('id') ?? undefined;
  const resumeAttemptId = searchParams.get('attemptId');

  const [project, setProject] = useState<StudioProject | null>(null);
  const [attemptId, setAttemptId] = useState<string>('');
  const [loading, setLoading] = useState(true);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState(180 * 60);
  const [durationSeconds, setDurationSeconds] = useState(180 * 60);
  const [paused, setPaused] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [answers, setAnswers] = useState<Record<string, QuestionAnswer>>({});
  const [draftAnswer, setDraftAnswer] = useState<QuestionAnswer>(null);
  const [statuses, setStatuses] = useState<Record<string, QuestionStatus>>({});
  const [timeSpent, setTimeSpent] = useState<Record<string, number>>({});
  const [logs, setLogs] = useState<TestAttempt['logs']>([]);
  const startedAtRef = useRef<number>(0);

  const [imgZoom, setImgZoom] = useState<1 | 1.35 | 1.75>(1);
  const [invertDark, setInvertDark] = useState(settings.invertImagesInDarkExam);
  const [useCustomKeypad, setUseCustomKeypad] = useState(settings.useOnScreenNatKeypad);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteSectionFilter, setPaletteSectionFilter] = useState<string>('ALL');
  const [submitSheetOpen, setSubmitSheetOpen] = useState(false);
  const [exitSheetOpen, setExitSheetOpen] = useState(false);

  // Refs for interval autosave & timer submission without resetting 1s tick
  const stateRef = useRef({
    project,
    attemptId,
    currentIndex,
    remainingSeconds,
    durationSeconds,
    answers,
    draftAnswer,
    statuses,
    timeSpent,
    logs,
    submitting,
  });
  useEffect(() => {
    stateRef.current = {
      project,
      attemptId,
      currentIndex,
      remainingSeconds,
      durationSeconds,
      answers,
      draftAnswer,
      statuses,
      timeSpent,
      logs,
      submitting,
    };
  }, [project, attemptId, currentIndex, remainingSeconds, durationSeconds, answers, draftAnswer, statuses, timeSpent, logs, submitting]);

  const orderedQuestions: StudioQuestion[] = useMemo(
    () => (project ? [...project.questions].sort((a, b) => a.order - b.order) : []),
    [project],
  );

  const sectionsList = useMemo(() => {
    const secs: Array<{ section: string; subject: string; startIndex: number; count: number }> = [];
    orderedQuestions.forEach((q, idx) => {
      const existing = secs.find((s) => s.section === q.section && s.subject === q.subject);
      if (existing) existing.count++;
      else secs.push({ section: q.section, subject: q.subject, startIndex: idx, count: 1 });
    });
    return secs;
  }, [orderedQuestions]);

  const currentQuestion = orderedQuestions[currentIndex] ?? null;

  const persistSnapshot = useCallback(
    async (overrides?: Partial<TestAttempt>) => {
      const s = stateRef.current;
      if (!s.project || !s.attemptId) return;
      const record: TestAttempt = {
        id: s.attemptId,
        projectId: s.project.id,
        projectName: s.project.name,
        status: 'in-progress',
        durationSeconds: s.durationSeconds,
        remainingSeconds: s.remainingSeconds,
        currentQuestionIndex: s.currentIndex,
        startedAt: startedAtRef.current,
        updatedAt: Date.now(),
        submittedAt: null,
        answers: s.answers,
        statuses: s.statuses,
        timeSpent: s.timeSpent,
        notes: {},
        logs: s.logs.slice(-300),
        evaluation: null,
        ...overrides,
      };
      await saveAttempt(record).catch(() => undefined);
    },
    [],
  );

  // Load project + initialize or resume attempt
  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    void Promise.resolve().then(() => setLoading(true));

    (async () => {
      const proj = await getProject(projectId);
      if (cancelled) return;
      if (!proj) {
        setProject(null);
        setLoading(false);
        return;
      }
      const ordered = [...proj.questions].sort((a, b) => a.order - b.order);
      setProject(proj);

      if (ordered.length === 0) {
        setLoading(false);
        return;
      }

      const existing = resumeAttemptId ? await getAttempt(resumeAttemptId) : undefined;
      if (cancelled) return;

      if (existing && existing.projectId === proj.id && existing.status === 'in-progress') {
        const safeIdx = Math.max(0, Math.min(ordered.length - 1, existing.currentQuestionIndex));
        const initStatuses = { ...existing.statuses };
        for (const q of ordered) {
          if (!initStatuses[q.id]) initStatuses[q.id] = 'notVisited';
        }
        if (initStatuses[ordered[safeIdx].id] === 'notVisited') {
          initStatuses[ordered[safeIdx].id] = 'notAnswered';
        }
        startedAtRef.current = existing.startedAt;
        setAttemptId(existing.id);
        setDurationSeconds(existing.durationSeconds);
        setRemainingSeconds(existing.remainingSeconds);
        setCurrentIndex(safeIdx);
        setAnswers(existing.answers);
        setDraftAnswer(
          existing.answers[ordered[safeIdx].id] !== undefined
            ? structuredClone(existing.answers[ordered[safeIdx].id])
            : null,
        );
        setStatuses(initStatuses);
        setTimeSpent(existing.timeSpent);
        setLogs([
          ...existing.logs,
          {
            timestamp: Date.now(),
            remainingSeconds: existing.remainingSeconds,
            questionId: ordered[safeIdx].id,
            action: 'resumed',
          },
        ]);
      } else {
        const newId = crypto.randomUUID();
        const totalSec = Math.max(60, proj.durationMinutes * 60);
        const initStatuses: Record<string, QuestionStatus> = {};
        const initTime: Record<string, number> = {};
        ordered.forEach((q, idx) => {
          initStatuses[q.id] = idx === 0 ? 'notAnswered' : 'notVisited';
          initTime[q.id] = 0;
        });
        const now = Date.now();
        startedAtRef.current = now;
        const firstLogs: TestAttempt['logs'] = [
          { timestamp: now, remainingSeconds: totalSec, questionId: ordered[0].id, action: 'started' },
        ];
        setAttemptId(newId);
        setDurationSeconds(totalSec);
        setRemainingSeconds(totalSec);
        setCurrentIndex(0);
        setAnswers({});
        setDraftAnswer(null);
        setStatuses(initStatuses);
        setTimeSpent(initTime);
        setLogs(firstLogs);

        await saveAttempt({
          id: newId,
          projectId: proj.id,
          projectName: proj.name,
          status: 'in-progress',
          durationSeconds: totalSec,
          remainingSeconds: totalSec,
          currentQuestionIndex: 0,
          startedAt: now,
          updatedAt: now,
          submittedAt: null,
          answers: {},
          statuses: initStatuses,
          timeSpent: initTime,
          notes: {},
          logs: firstLogs,
          evaluation: null,
        });
        bumpDataVersion();
        router.replace(`/cbt?id=${proj.id}&attemptId=${newId}`, { scroll: false });
      }
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [projectId, resumeAttemptId, bumpDataVersion, router]);

  // Finalize & score test
  const finalizeSubmit = useCallback(
    async (isAuto = false) => {
      const s = stateRef.current;
      if (!s.project || !s.attemptId || s.submitting) return;
      setSubmitting(true);
      setSubmitSheetOpen(false);
      try {
        // Also persist the currently displayed draft answer if the student picked one without pressing Save & Next
        const activeQ = [...s.project.questions].sort((a, b) => a.order - b.order)[s.currentIndex];
        const finalAnswers = { ...s.answers };
        const finalStatuses = { ...s.statuses };
        if (activeQ && hasNonEmptyAnswer(s.draftAnswer, activeQ.type)) {
          finalAnswers[activeQ.id] = s.draftAnswer;
          if (finalStatuses[activeQ.id] === 'marked') {
            finalStatuses[activeQ.id] = 'markedAnswered';
          } else {
            finalStatuses[activeQ.id] = 'answered';
          }
        }

        const evaluation = evaluateAttempt(s.project, finalAnswers, finalStatuses, s.timeSpent);
        const now = Date.now();
        await saveAttempt({
          id: s.attemptId,
          projectId: s.project.id,
          projectName: s.project.name,
          status: 'submitted',
          durationSeconds: s.durationSeconds,
          remainingSeconds: s.remainingSeconds,
          currentQuestionIndex: s.currentIndex,
          startedAt: startedAtRef.current,
          updatedAt: now,
          submittedAt: now,
          answers: finalAnswers,
          statuses: finalStatuses,
          timeSpent: s.timeSpent,
          notes: {},
          logs: [
            ...s.logs.slice(-299),
            {
              timestamp: now,
              remainingSeconds: s.remainingSeconds,
              questionId: activeQ?.id || '',
              action: 'submitted',
            },
          ],
          evaluation,
        });
        bumpDataVersion();
        toast(isAuto ? 'Time up! Test auto-submitted.' : 'Test submitted! Viewing detailed analysis.', 'success');
        router.replace(`/analysis/view?id=${s.attemptId}`);
      } catch (err) {
        setSubmitting(false);
        toast(err instanceof Error ? err.message : 'Failed to submit test.', 'error');
      }
    },
    [bumpDataVersion, router, toast],
  );

  // 1-second exam countdown + active question stopwatch
  useEffect(() => {
    if (loading || paused || submitting || !currentQuestion) return;
    const activeQId = currentQuestion.id;
    const timer = window.setInterval(() => {
      setTimeSpent((prev) => ({ ...prev, [activeQId]: (prev[activeQId] ?? 0) + 1 }));
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          finalizeSubmit(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [loading, paused, submitting, currentQuestion, finalizeSubmit]);

  // Periodic background autosave every 5s + on visibility hidden
  useEffect(() => {
    if (loading || submitting || !attemptId) return;
    const iv = window.setInterval(() => {
      persistSnapshot();
    }, 5000);
    const onVis = () => {
      if (document.visibilityState === 'hidden') persistSnapshot();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(iv);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [loading, submitting, attemptId, persistSnapshot]);

  // Helper to commit current question transition
  const commitAndNavigate = async (
    nextIndex: number,
    mode: 'save' | 'mark' | 'jump',
  ) => {
    if (!currentQuestion) return;
    const qId = currentQuestion.id;
    const nextAnswers = { ...answers };
    const nextStatuses = { ...statuses };
    const filled = hasNonEmptyAnswer(draftAnswer, currentQuestion.type);
    let action: TestAttempt['logs'][number]['action'] = 'visited';

    if (mode === 'save') {
      nextAnswers[qId] = filled ? draftAnswer : null;
      nextStatuses[qId] = filled ? 'answered' : 'notAnswered';
      action = 'saved';
    } else if (mode === 'mark') {
      nextAnswers[qId] = filled ? draftAnswer : null;
      nextStatuses[qId] = filled ? 'markedAnswered' : 'marked';
      action = 'marked';
    } else {
      // Jumping directly via palette/section/previous keeps draft saved seamlessly if non-empty
      if (filled) {
        nextAnswers[qId] = draftAnswer;
        nextStatuses[qId] = nextStatuses[qId] === 'marked' || nextStatuses[qId] === 'markedAnswered'
          ? 'markedAnswered'
          : 'answered';
      } else if (!nextStatuses[qId] || nextStatuses[qId] === 'notVisited') {
        nextStatuses[qId] = 'notAnswered';
      }
    }

    const bounded = Math.max(0, Math.min(orderedQuestions.length - 1, nextIndex));
    const targetQ = orderedQuestions[bounded];
    if (targetQ && (!nextStatuses[targetQ.id] || nextStatuses[targetQ.id] === 'notVisited')) {
      nextStatuses[targetQ.id] = 'notAnswered';
    }

    const nextLogs = [
      ...logs.slice(-299),
      { timestamp: new Date().getTime(), remainingSeconds, questionId: qId, action },
    ];

    setAnswers(nextAnswers);
    setStatuses(nextStatuses);
    setLogs(nextLogs);
    setCurrentIndex(bounded);
    setImgZoom(1);
    setDraftAnswer(
      targetQ && nextAnswers[targetQ.id] !== undefined
        ? structuredClone(nextAnswers[targetQ.id])
        : null,
    );

    await persistSnapshot({
      answers: nextAnswers,
      statuses: nextStatuses,
      currentQuestionIndex: bounded,
      logs: nextLogs,
    });
  };

  const handleClearResponse = async () => {
    if (!currentQuestion) return;
    const qId = currentQuestion.id;
    const nextAnswers = { ...answers, [qId]: null };
    const nextStatuses: Record<string, QuestionStatus> = {
      ...statuses,
      [qId]: statuses[qId] === 'markedAnswered' ? 'marked' : 'notAnswered',
    };
    setDraftAnswer(null);
    setAnswers(nextAnswers);
    setStatuses(nextStatuses);
    await persistSnapshot({ answers: nextAnswers, statuses: nextStatuses });
  };

  const statusCounts = useMemo(() => {
    const counts: Record<QuestionStatus, number> = {
      answered: 0,
      notAnswered: 0,
      marked: 0,
      markedAnswered: 0,
      notVisited: 0,
    };
    for (const q of orderedQuestions) {
      const st = statuses[q.id] ?? 'notVisited';
      counts[st]++;
    }
    return counts;
  }, [orderedQuestions, statuses]);

  const sectionSummaryRows = useMemo(() => {
    return sectionsList.map((sec) => {
      const qs = orderedQuestions.slice(sec.startIndex, sec.startIndex + sec.count);
      let ans = 0;
      let mfr = 0;
      let mfrAns = 0;
      let notAns = 0;
      let notVis = 0;
      for (const q of qs) {
        const st = statuses[q.id] ?? 'notVisited';
        if (st === 'answered') ans++;
        else if (st === 'marked') mfr++;
        else if (st === 'markedAnswered') mfrAns++;
        else if (st === 'notAnswered') notAns++;
        else notVis++;
      }
      return { ...sec, ans, mfr, mfrAns, notAns, notVis };
    });
  }, [sectionsList, orderedQuestions, statuses]);

  if (loading) {
    return (
      <div className="mx-auto flex min-h-[100dvh] max-w-2xl flex-col items-center justify-center gap-3 bg-[var(--surface)]">
        <Loader2 className="h-7 w-7 animate-spin text-[var(--primary)]" />
        <p className="text-xs font-semibold text-[var(--on-surface-muted)]">Preparing exam engine offline…</p>
      </div>
    );
  }

  if (!project || orderedQuestions.length === 0 || !currentQuestion) {
    return (
      <div className="mx-auto flex min-h-[100dvh] max-w-lg flex-col items-center justify-center gap-3 bg-[var(--surface)] p-6 text-center">
        <h1 className="text-lg font-bold">Cannot Launch CBT</h1>
        <p className="text-sm text-[var(--on-surface-muted)]">
          This test has no cropped questions yet. Crop at least one question in Studio first.
        </p>
        <Link href={project ? `/studio?id=${project.id}` : '/'} className="m3-btn m3-btn-primary mt-2">
          {project ? 'Open Studio' : 'Go Home'}
        </Link>
      </div>
    );
  }

  const stemParts = currentQuestion.parts.filter((p) => p.role !== 'option');
  const displayParts = stemParts.length > 0 ? stemParts : currentQuestion.parts;
  const optionPartsByIdx = new Map(
    currentQuestion.parts
      .filter((p) => p.role === 'option' && p.optionIndex)
      .map((p) => [p.optionIndex!, p]),
  );

  const timerTone =
    remainingSeconds <= 120
      ? 'bg-[var(--error-container)] text-[var(--on-error-container)]'
      : remainingSeconds <= 600
        ? 'bg-[var(--warning-container)] text-[var(--on-warning-container)]'
        : 'bg-[var(--primary-container)] text-[var(--on-primary-container)]';

  const appendNatKey = (key: string) => {
    const cur = typeof draftAnswer === 'string' ? draftAnswer : '';
    if (key === 'CLEAR') {
      setDraftAnswer(null);
      return;
    }
    if (key === 'BACK') {
      const next = cur.slice(0, -1);
      setDraftAnswer(next || null);
      return;
    }
    if (key === '-') {
      setDraftAnswer(cur.startsWith('-') ? cur.slice(1) || null : `-${cur}`);
      return;
    }
    if (key === '.' && cur.includes('.')) return;
    if (cur.length >= 16) return;
    setDraftAnswer(cur + key);
  };

  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-2xl flex-col bg-[var(--surface)] sm:border-x sm:border-[var(--outline-variant)]">
      {/* Sticky Top Exam Header */}
      <header className="sticky top-0 z-30 border-b border-[var(--outline-variant)] bg-[var(--surface-container-low)]">
        <div className="flex h-[54px] items-center justify-between gap-1.5 px-2.5">
          <div className="flex min-w-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setExitSheetOpen(true)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-[var(--surface-container)]"
              aria-label="Exit and save progress"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className={`inline-flex h-8 items-center gap-1 rounded-full px-2.5 font-mono text-[13px] font-bold tabular-nums ${timerTone}`}>
              <Clock className="h-3.5 w-3.5" />
              {formatDuration(remainingSeconds)}
            </div>
            <button
              type="button"
              onClick={() => {
                setPaused((p) => !p);
                persistSnapshot();
              }}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-container)]"
              aria-label={paused ? 'Resume test timer' : 'Pause test timer'}
            >
              {paused ? <Play className="h-4 w-4 fill-current" /> : <Pause className="h-4 w-4" />}
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setPaletteSectionFilter('ALL');
                setPaletteOpen(true);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--surface-container)] px-3 font-mono text-xs font-bold tabular-nums"
              aria-label="Open question palette"
            >
              <LayoutGrid className="h-3.5 w-3.5 text-[var(--primary)]" />
              {statusCounts.answered + statusCounts.markedAnswered}/{orderedQuestions.length}
            </button>
            <button
              type="button"
              onClick={() => setSubmitSheetOpen(true)}
              className="inline-flex h-9 items-center gap-1 rounded-full bg-[var(--success)] px-3.5 text-xs font-bold text-white"
            >
              <Send className="h-3 w-3" />
              Submit
            </button>
          </div>
        </div>

        {/* Scrollable Section Navigation Strip */}
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto border-t border-[var(--outline-variant)] px-3 py-1.5">
          {sectionSummaryRows.map((sec) => {
            const active =
              currentQuestion.section === sec.section && currentQuestion.subject === sec.subject;
            return (
              <button
                key={`${sec.subject}-${sec.section}`}
                type="button"
                onClick={() => commitAndNavigate(sec.startIndex, 'jump')}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[11.5px] font-bold whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                    : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
                }`}
              >
                <span>{sec.section}</span>
                <span className="font-mono text-[10px] opacity-85 tabular-nums">
                  {sec.ans + sec.mfrAns}/{sec.count}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Question Body */}
      {paused ? (
        <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-[var(--primary-container)] text-[var(--on-primary-container)]">
            <Pause className="h-8 w-8" />
          </div>
          <div>
            <h2 className="text-xl font-extrabold">Test Paused</h2>
            <p className="mt-1 font-mono text-sm font-semibold text-[var(--on-surface-muted)] tabular-nums">
              {formatDuration(remainingSeconds)} left · Progress safely saved offline
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPaused(false)}
            className="m3-btn m3-btn-primary px-7"
          >
            <Play className="h-4 w-4 fill-current" />
            Resume Test
          </button>
        </main>
      ) : (
        <main className="flex-1 space-y-3.5 px-3 py-3 pb-36">
          {/* Question Info & Image Zoom Row */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-full bg-[var(--primary-container)] px-3 py-1 font-mono text-[12.5px] font-extrabold text-[var(--on-primary-container)] tabular-nums">
                Q.{currentQuestion.que}
              </span>
              <span className="rounded-full bg-[var(--surface-container)] px-2 py-0.5 font-mono text-[10.5px] font-bold uppercase text-[var(--on-surface-variant)]">
                {currentQuestion.type}
              </span>
              <span className="rounded-full bg-[var(--success-container)] px-2 py-0.5 font-mono text-[10.5px] font-bold text-[var(--on-success-container)] tabular-nums">
                +{currentQuestion.marks.cm}
              </span>
              {currentQuestion.type === 'msq' && currentQuestion.marks.pm > 0 && (
                <span className="rounded-full bg-[var(--primary-container)] px-2 py-0.5 font-mono text-[10.5px] font-bold text-[var(--on-primary-container)] tabular-nums">
                  +{currentQuestion.marks.pm}
                </span>
              )}
              <span className="rounded-full bg-[var(--error-container)] px-2 py-0.5 font-mono text-[10.5px] font-bold text-[var(--on-error-container)] tabular-nums">
                {currentQuestion.marks.im}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <span className="font-mono text-[11px] font-semibold text-[var(--on-surface-muted)] tabular-nums">
                {formatDuration(timeSpent[currentQuestion.id] ?? 0)}
              </span>
              <button
                type="button"
                onClick={() => setImgZoom((z) => (z === 1 ? 1.35 : z === 1.35 ? 1.75 : 1))}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-container)]"
                aria-label="Toggle question image zoom"
              >
                {imgZoom === 1.75 ? <ZoomOut className="h-3.5 w-3.5" /> : <ZoomIn className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => setInvertDark((v) => !v)}
                className="hidden h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-container)] dark:flex"
                aria-label="Invert question image colors"
              >
                <Contrast className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Crisp Question Image Container */}
          <div className="overflow-x-auto rounded-[20px] border border-[var(--outline-variant)] bg-white p-2 dark:bg-[#161920]">
            <div
              className="space-y-2 transition-all"
              style={{ width: `${Math.round(imgZoom * 100)}%` }}
            >
              {displayParts.map((part, idx) => (
                <BlobImage
                  key={part.id}
                  blobId={part.blobId}
                  alt={`Question ${currentQuestion.que} part ${idx + 1}`}
                  caption={`Q.${currentQuestion.que} · ${currentQuestion.section}`}
                  invertInDark={invertDark}
                  zoomable
                />
              ))}
            </div>
          </div>

          {/* Answer Input Zone */}
          <section className="space-y-2" aria-label="Answer choices">
            {currentQuestion.type === 'mcq' && (
              <>
                <p className="px-0.5 text-[11.5px] font-semibold text-[var(--on-surface-muted)]">
                  Choose one correct option
                </p>
                <div className="grid grid-cols-1 gap-2">
                  {Array.from(
                    { length: getOptionCount(currentQuestion.answerOptions).rows },
                    (_, i) => i + 1,
                  ).map((opt) => {
                    const selected = draftAnswer === opt;
                    const optPart = optionPartsByIdx.get(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setDraftAnswer(opt)}
                        className={`flex min-h-[54px] items-center gap-3 rounded-2xl border-2 px-3.5 py-2.5 text-left transition-colors ${
                          selected
                            ? 'border-[var(--primary)] bg-[var(--primary-container)] text-[var(--on-primary-container)]'
                            : 'border-[var(--outline-variant)] bg-[var(--surface-container-low)] text-[var(--on-surface)]'
                        }`}
                      >
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-mono text-sm font-extrabold ${
                            selected
                              ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                              : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
                          }`}
                        >
                          {optionNumberToLabel(opt, currentQuestion.counterPrimary)}
                        </span>
                        {optPart ? (
                          <div className="min-w-0 flex-1">
                            <BlobImage
                              blobId={optPart.blobId}
                              alt={`Option ${optionNumberToLabel(opt, currentQuestion.counterPrimary)}`}
                              invertInDark={invertDark}
                              className="max-h-24 object-left"
                            />
                          </div>
                        ) : (
                          <span className="text-[14.5px] font-bold">
                            Option {optionNumberToLabel(opt, currentQuestion.counterPrimary)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {currentQuestion.type === 'msq' && (
              <>
                <p className="px-0.5 text-[11.5px] font-semibold text-[var(--on-surface-muted)]">
                  Select one or more correct options
                </p>
                <div className="grid grid-cols-1 gap-2">
                  {Array.from(
                    { length: getOptionCount(currentQuestion.answerOptions).rows },
                    (_, i) => i + 1,
                  ).map((opt) => {
                    const arr = Array.isArray(draftAnswer) ? draftAnswer : [];
                    const selected = arr.includes(opt);
                    const optPart = optionPartsByIdx.get(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => {
                          const next = selected
                            ? arr.filter((x) => x !== opt)
                            : [...arr, opt].sort((a, b) => a - b);
                          setDraftAnswer(next.length ? next : null);
                        }}
                        className={`flex min-h-[54px] items-center gap-3 rounded-2xl border-2 px-3.5 py-2.5 text-left transition-colors ${
                          selected
                            ? 'border-[var(--primary)] bg-[var(--primary-container)] text-[var(--on-primary-container)]'
                            : 'border-[var(--outline-variant)] bg-[var(--surface-container-low)] text-[var(--on-surface)]'
                        }`}
                      >
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-mono text-sm font-extrabold ${
                            selected
                              ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                              : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
                          }`}
                        >
                          {selected ? <Check className="h-4 w-4 stroke-[3]" /> : optionNumberToLabel(opt, currentQuestion.counterPrimary)}
                        </span>
                        {optPart ? (
                          <div className="min-w-0 flex-1">
                            <BlobImage
                              blobId={optPart.blobId}
                              alt={`Option ${optionNumberToLabel(opt, currentQuestion.counterPrimary)}`}
                              invertInDark={invertDark}
                              className="max-h-24 object-left"
                            />
                          </div>
                        ) : (
                          <span className="text-[14.5px] font-bold">
                            Option {optionNumberToLabel(opt, currentQuestion.counterPrimary)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {currentQuestion.type === 'nat' && (
              <div className="m3-card space-y-3 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--on-surface-muted)]">
                    Numerical Answer
                  </span>
                  <button
                    type="button"
                    onClick={() => setUseCustomKeypad((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-container)] px-2.5 py-1 text-[11px] font-semibold"
                  >
                    <Keyboard className="h-3.5 w-3.5" />
                    {useCustomKeypad ? 'System Keyboard' : 'NTA Keypad'}
                  </button>
                </div>

                {useCustomKeypad ? (
                  <>
                    <div className="flex min-h-[54px] items-center justify-between rounded-2xl border-2 border-[var(--primary)] bg-[var(--surface)] px-4 font-mono text-2xl font-extrabold tracking-wider tabular-nums">
                      <span>{typeof draftAnswer === 'string' && draftAnswer ? draftAnswer : '—'}</span>
                      {typeof draftAnswer === 'string' && draftAnswer && (
                        <button
                          type="button"
                          onClick={() => appendNatKey('BACK')}
                          className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-container)]"
                          aria-label="Backspace"
                        >
                          <Delete className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {['7', '8', '9', '4', '5', '6', '1', '2', '3', '-', '0', '.'].map((k) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => appendNatKey(k)}
                          className="flex h-12 items-center justify-center rounded-2xl bg-[var(--surface-container)] font-mono text-lg font-bold active:scale-95"
                        >
                          {k}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <input
                    type="text"
                    inputMode="decimal"
                    value={typeof draftAnswer === 'string' ? draftAnswer : ''}
                    onChange={(e) => {
                      const val = e.target.value.replace(/[^0-9.\-]/g, '');
                      setDraftAnswer(val || null);
                    }}
                    placeholder="Enter numerical value…"
                    className="h-13 w-full rounded-2xl border-2 border-[var(--primary)] bg-[var(--surface)] px-4 font-mono text-xl font-bold outline-none"
                  />
                )}
              </div>
            )}

            {currentQuestion.type === 'msm' && (
              <div className="m3-card space-y-2.5 p-3.5">
                <p className="text-xs font-semibold text-[var(--on-surface-muted)]">
                  Match each row with one or more columns
                </p>
                {Array.from({ length: getOptionCount(currentQuestion.answerOptions).rows }, (_, rIdx) => {
                  const rKey = String(rIdx + 1);
                  const curMap =
                    draftAnswer && typeof draftAnswer === 'object' && !Array.isArray(draftAnswer)
                      ? (draftAnswer as QuestionMsmAnswerType)
                      : {};
                  const cols = curMap[rKey] ?? [];
                  return (
                    <div key={rKey} className="flex items-center gap-2">
                      <span className="w-8 font-mono text-sm font-extrabold">
                        {optionNumberToLabel(rIdx + 1, currentQuestion.counterPrimary)} →
                      </span>
                      <div className="flex flex-1 flex-wrap gap-1.5">
                        {Array.from({ length: getOptionCount(currentQuestion.answerOptions).cols }, (_, cIdx) => {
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
                                setDraftAnswer({ ...curMap, [rKey]: nextCols });
                              }}
                              className={`h-11 min-w-12 rounded-xl border-2 font-mono text-sm font-bold ${
                                active
                                  ? 'border-[var(--primary)] bg-[var(--primary)] text-white'
                                  : 'border-[var(--outline-variant)] bg-[var(--surface)]'
                              }`}
                            >
                              {optionNumberToLabel(cNum, currentQuestion.counterSecondary)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </main>
      )}

      {/* Sticky Dual-Row Mobile CBT Controls */}
      {!paused && (
        <footer className="safe-pb fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-2xl border-t border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-3 pt-2 pb-2 sm:border-x">
          <div className="mb-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() =>
                commitAndNavigate(
                  currentIndex < orderedQuestions.length - 1 ? currentIndex + 1 : 0,
                  'mark',
                )
              }
              className="flex h-10 items-center justify-center gap-1.5 rounded-full bg-[var(--review-container)] px-3 text-[12px] font-bold text-[var(--on-review-container)] active:scale-[0.98]"
            >
              <Bookmark className="h-3.5 w-3.5" />
              Mark &amp; Next
            </button>
            <button
              type="button"
              onClick={handleClearResponse}
              className="flex h-10 items-center justify-center gap-1.5 rounded-full bg-[var(--surface-container)] px-3 text-[12px] font-bold text-[var(--on-surface-variant)] active:scale-[0.98]"
            >
              <Eraser className="h-3.5 w-3.5" />
              Clear Response
            </button>
          </div>
          <div className="grid grid-cols-[1fr_1.7fr] gap-2">
            <button
              type="button"
              disabled={currentIndex === 0}
              onClick={() => commitAndNavigate(currentIndex - 1, 'jump')}
              className="m3-btn m3-btn-outline h-12 px-3 text-[13.5px]"
            >
              <ChevronLeft className="h-4 w-4" />
              Previous
            </button>
            <button
              type="button"
              onClick={() =>
                commitAndNavigate(
                  currentIndex < orderedQuestions.length - 1 ? currentIndex + 1 : currentIndex,
                  'save',
                )
              }
              className="m3-btn m3-btn-primary h-12 px-4 text-[14px]"
            >
              {currentIndex === orderedQuestions.length - 1 ? 'Save Response' : 'Save & Next'}
              {currentIndex < orderedQuestions.length - 1 && <ChevronRight className="h-4 w-4" />}
            </button>
          </div>
        </footer>
      )}

      {/* Question Palette Bottom Sheet */}
      <BottomSheet
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        title="Question Palette"
        subtitle={`${orderedQuestions.length} total · tap any question to jump`}
      >
        <div className="space-y-4">
          {/* 5 NTA status count summary pills */}
          <div className="grid grid-cols-3 gap-2 text-[11px] font-semibold">
            <div className="flex items-center gap-1.5 rounded-xl bg-[var(--surface-container)] px-2.5 py-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--success)] font-mono text-[10px] font-bold text-white tabular-nums">
                {statusCounts.answered}
              </span>
              <span className="truncate">Answered</span>
            </div>
            <div className="flex items-center gap-1.5 rounded-xl bg-[var(--surface-container)] px-2.5 py-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--warning)] font-mono text-[10px] font-bold text-white tabular-nums">
                {statusCounts.notAnswered}
              </span>
              <span className="truncate">Not Ans</span>
            </div>
            <div className="flex items-center gap-1.5 rounded-xl bg-[var(--surface-container)] px-2.5 py-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--review)] font-mono text-[10px] font-bold text-white tabular-nums">
                {statusCounts.marked}
              </span>
              <span className="truncate">Marked</span>
            </div>
            <div className="flex items-center gap-1.5 rounded-xl bg-[var(--surface-container)] px-2.5 py-2">
              <span className="relative flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--review)] font-mono text-[10px] font-bold text-white tabular-nums">
                {statusCounts.markedAnswered}
                <span className="absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full bg-[var(--success)]" />
              </span>
              <span className="truncate">MFR+Ans</span>
            </div>
            <div className="flex items-center gap-1.5 rounded-xl bg-[var(--surface-container)] px-2.5 py-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--neutral-chip)] font-mono text-[10px] font-bold text-[var(--on-neutral-chip)] tabular-nums">
                {statusCounts.notVisited}
              </span>
              <span className="truncate">Unvisited</span>
            </div>
          </div>

          {/* Section filter chips */}
          {sectionsList.length > 1 && (
            <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
              <button
                type="button"
                onClick={() => setPaletteSectionFilter('ALL')}
                className={`h-8 shrink-0 rounded-full px-3 text-xs font-semibold ${
                  paletteSectionFilter === 'ALL'
                    ? 'bg-[var(--primary)] text-white'
                    : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
                }`}
              >
                All
              </button>
              {sectionsList.map((sec) => (
                <button
                  key={sec.section}
                  type="button"
                  onClick={() => setPaletteSectionFilter(sec.section)}
                  className={`h-8 shrink-0 rounded-full px-3 text-xs font-semibold ${
                    paletteSectionFilter === sec.section
                      ? 'bg-[var(--primary)] text-white'
                      : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
                  }`}
                >
                  {sec.section}
                </button>
              ))}
            </div>
          )}

          {/* Spacious 5-Column Palette Grid */}
          <div className="grid grid-cols-5 gap-2.5">
            {orderedQuestions.map((q, idx) => {
              if (paletteSectionFilter !== 'ALL' && q.section !== paletteSectionFilter) return null;
              const st = statuses[q.id] ?? 'notVisited';
              const isCurrent = idx === currentIndex;
              const styleClass =
                st === 'answered'
                  ? 'rounded-xl bg-[var(--success)] text-white'
                  : st === 'notAnswered'
                    ? 'rounded-xl bg-[var(--warning)] text-white'
                    : st === 'marked' || st === 'markedAnswered'
                      ? 'rounded-full bg-[var(--review)] text-white'
                      : 'rounded-xl bg-[var(--neutral-chip)] text-[var(--on-neutral-chip)]';
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => {
                    commitAndNavigate(idx, 'jump');
                    setPaletteOpen(false);
                  }}
                  className={`relative flex h-12 items-center justify-center font-mono text-sm font-bold tabular-nums ${styleClass} ${
                    isCurrent ? 'ring-2 ring-[var(--primary)] ring-offset-2 ring-offset-[var(--surface-container-low)]' : ''
                  }`}
                >
                  {q.que}
                  {st === 'markedAnswered' && (
                    <span className="absolute right-1 bottom-1 h-2.5 w-2.5 rounded-full border border-white bg-[var(--success)]" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </BottomSheet>

      {/* Submit Confirmation Bottom Sheet */}
      <BottomSheet
        open={submitSheetOpen}
        onClose={() => !submitting && setSubmitSheetOpen(false)}
        title="Submit Test?"
        subtitle={`Time remaining: ${formatDuration(remainingSeconds)}`}
        footer={
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setSubmitSheetOpen(false)}
              className="m3-btn m3-btn-outline flex-1"
            >
              Keep Going
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => finalizeSubmit(false)}
              className="m3-btn flex-[1.4] bg-[var(--success)] text-white"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              Confirm Submit
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="overflow-hidden rounded-2xl border border-[var(--outline-variant)]">
            <table className="w-full text-left text-[12px]">
              <thead className="bg-[var(--surface-container)] text-[10.5px] font-bold uppercase text-[var(--on-surface-muted)]">
                <tr>
                  <th className="px-3 py-2">Section</th>
                  <th className="px-2 py-2 text-center">Ans</th>
                  <th className="px-2 py-2 text-center">MFR</th>
                  <th className="px-2 py-2 text-center">Left</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--outline-variant)] font-mono tabular-nums">
                {sectionSummaryRows.map((r) => (
                  <tr key={r.section}>
                    <td className="px-3 py-2.5 font-sans font-semibold">{r.section}</td>
                    <td className="px-2 py-2.5 text-center font-bold text-[var(--success)]">
                      {r.ans + r.mfrAns}
                    </td>
                    <td className="px-2 py-2.5 text-center font-bold text-[var(--review)]">
                      {r.mfr + r.mfrAns}
                    </td>
                    <td className="px-2 py-2.5 text-center text-[var(--on-surface-muted)]">
                      {r.notAns + r.notVis}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[12px] text-[var(--on-surface-muted)]">
            Questions marked as <strong>MFR &amp; Answered</strong> are evaluated using standard JEE/NTA rules.
          </p>
        </div>
      </BottomSheet>

      {/* Exit & Save Sheet */}
      <BottomSheet
        open={exitSheetOpen}
        onClose={() => setExitSheetOpen(false)}
        title="Leave Test for Now?"
        subtitle="Your timer and saved responses remain safely stored offline."
      >
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={async () => {
              await persistSnapshot();
              bumpDataVersion();
              router.push('/tests');
            }}
            className="m3-btn m3-btn-tonal w-full"
          >
            Save &amp; Exit (Resume Later)
          </button>
          <button
            type="button"
            onClick={() => setExitSheetOpen(false)}
            className="m3-btn m3-btn-outline w-full"
          >
            Return to Question
          </button>
        </div>
      </BottomSheet>
    </div>
  );
}

export default function CbtAttemptPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto flex min-h-[100dvh] max-w-2xl items-center justify-center bg-[var(--surface)]">
          <Loader2 className="h-7 w-7 animate-spin text-[var(--primary)]" />
        </div>
      }
    >
      <CbtEngineInner />
    </Suspense>
  );
}
