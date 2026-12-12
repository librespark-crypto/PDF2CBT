// Scoring logic strictly matching TheMoonVyy/pdf2cbt utilGetQuestionResult.ts

import { getOptionCount } from './schema';
import type {
  AttemptEvaluation,
  AttemptQuestionResult,
  BreakdownRow,
  QuestionAnswer,
  QuestionMsmAnswerType,
  QuestionStatus,
  StudioProject,
  StudioQuestion,
} from './types';

export function evaluateSingleQuestion(
  question: StudioQuestion,
  userAnswer: QuestionAnswer,
  status: QuestionStatus,
  timeSpent: number,
): AttemptQuestionResult {
  const { type, answerOptions } = question;
  const cm = Math.abs(question.marks.cm);
  const pm = Math.abs(question.marks.pm ?? 0);
  const im = Math.abs(question.marks.im) * -1;
  const maxMarks = type === 'msm' ? cm * getOptionCount(answerOptions).rows : cm;

  const correctAnswer = question.answerKey.correctAnswer;

  const base: AttemptQuestionResult = {
    questionId: question.id,
    que: question.que,
    subject: question.subject,
    section: question.section,
    type,
    userAnswer: userAnswer ?? null,
    correctAnswer: correctAnswer ?? null,
    questionStatus: status,
    resultStatus: 'notAnswered',
    marksAwarded: 0,
    maxMarks,
    accuracyNumerator: 0,
    timeSpent: Math.max(0, Math.round(timeSpent || 0)),
  };

  if (correctAnswer === 'DROPPED') {
    base.marksAwarded = maxMarks;
    base.resultStatus = 'dropped';
    return base;
  }

  const isSubmittedAnswer =
    (status === 'answered' || status === 'markedAnswered') && hasNonEmptyAnswer(userAnswer, type);

  if (correctAnswer === null || correctAnswer === undefined || correctAnswer === '') {
    base.resultStatus = 'pendingKey';
    return base;
  }

  if (!isSubmittedAnswer) {
    base.resultStatus = 'notAnswered';
    return base;
  }

  if (correctAnswer === 'BONUS') {
    base.marksAwarded = maxMarks;
    base.resultStatus = 'bonus';
    return base;
  }

  if (type === 'mcq') {
    const matched =
      userAnswer === correctAnswer ||
      (Array.isArray(correctAnswer) && correctAnswer.includes(userAnswer as number));
    if (matched) {
      base.marksAwarded = cm;
      base.resultStatus = 'correct';
      base.accuracyNumerator = 1;
    } else {
      base.marksAwarded = im;
      base.resultStatus = 'incorrect';
    }
    return base;
  }

  if (type === 'nat') {
    const ansFloat = parseFloat(String(userAnswer));
    if (Number.isNaN(ansFloat)) {
      base.marksAwarded = im;
      base.resultStatus = 'incorrect';
      return base;
    }
    const parts = String(correctAnswer)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    for (const part of parts) {
      if (/\bTO\b/i.test(part)) {
        const [loStr, hiStr] = part.split(/\bTO\b/i).map((s) => s.trim());
        const lo = parseFloat(loStr);
        const hi = parseFloat(hiStr);
        if (Number.isFinite(lo) && Number.isFinite(hi) && ansFloat >= lo && ansFloat <= hi) {
          base.marksAwarded = cm;
          base.resultStatus = 'correct';
          base.accuracyNumerator = 1;
          return base;
        }
      } else {
        const target = parseFloat(part);
        if (Number.isFinite(target) && Math.abs(ansFloat - target) <= 1e-9) {
          base.marksAwarded = cm;
          base.resultStatus = 'correct';
          base.accuracyNumerator = 1;
          return base;
        }
      }
    }
    base.marksAwarded = im;
    base.resultStatus = 'incorrect';
    return base;
  }

  if (type === 'msm') {
    const userEntries = Object.entries((userAnswer as QuestionMsmAnswerType) || {}).filter(
      ([, cols]) => Array.isArray(cols) && cols.length > 0,
    );
    const correctEntries = Object.entries((correctAnswer as QuestionMsmAnswerType) || {}).filter(
      ([, cols]) => Array.isArray(cols) && cols.length > 0,
    );
    const correctMap = Object.fromEntries(correctEntries);
    const denom = correctEntries.length || 1;
    let partialNum = 0;
    const rowStatuses = new Set<'correct' | 'incorrect'>();

    for (const [rKey, uCols] of userEntries) {
      const cCols = correctMap[rKey];
      const uSet = new Set(uCols);
      const cSet = cCols ? new Set(cCols) : null;
      if (cSet && cSet.size === uSet.size && [...cSet].every((c) => uSet.has(c))) {
        base.marksAwarded += cm;
        rowStatuses.add('correct');
        partialNum++;
      } else {
        base.marksAwarded += im;
        rowStatuses.add('incorrect');
      }
    }

    if (rowStatuses.size === 1) {
      base.resultStatus = [...rowStatuses][0];
    } else if (rowStatuses.size > 1) {
      base.resultStatus = 'partial';
    }

    if (base.resultStatus === 'correct') {
      base.accuracyNumerator = 1;
    } else if (base.resultStatus === 'partial') {
      base.accuracyNumerator = Math.round((partialNum / denom) * 100) / 100;
    }
    return base;
  }

  // MSQ — JEE Advanced partial marking parity
  const userSet = new Set(Array.isArray(userAnswer) ? userAnswer : []);
  const correctSet = new Set(Array.isArray(correctAnswer) ? correctAnswer : []);
  if (userSet.size === 0) {
    base.resultStatus = 'notAnswered';
    return base;
  }
  const isSubset = [...userSet].every((a) => correctSet.has(a));
  if (isSubset) {
    if (userSet.size === correctSet.size) {
      base.marksAwarded = cm;
      base.resultStatus = 'correct';
      base.accuracyNumerator = 1;
    } else {
      base.marksAwarded = pm * userSet.size;
      base.resultStatus = 'partial';
      base.accuracyNumerator = Math.round((userSet.size / Math.max(1, correctSet.size)) * 100) / 100;
    }
  } else {
    base.marksAwarded = im;
    base.resultStatus = 'incorrect';
  }
  return base;
}

export function hasNonEmptyAnswer(answer: QuestionAnswer, type: StudioQuestion['type']): boolean {
  if (answer === null || answer === undefined) return false;
  if (type === 'mcq') return typeof answer === 'number' && answer >= 1;
  if (type === 'msq') return Array.isArray(answer) && answer.length > 0;
  if (type === 'nat') return typeof answer === 'string' && answer.trim().length > 0;
  if (type === 'msm') {
    return (
      typeof answer === 'object' &&
      !Array.isArray(answer) &&
      Object.values(answer).some((arr) => Array.isArray(arr) && arr.length > 0)
    );
  }
  return false;
}

function aggregateRows(
  items: Array<{ key: string; label: string; subject?: string; result: AttemptQuestionResult }>,
): BreakdownRow[] {
  const map = new Map<
    string,
    BreakdownRow & { accSum: number }
  >();

  for (const item of items) {
    let row = map.get(item.key);
    if (!row) {
      row = {
        label: item.label,
        subject: item.subject,
        totalQuestions: 0,
        gradedQuestions: 0,
        attempted: 0,
        correct: 0,
        partial: 0,
        incorrect: 0,
        unattempted: 0,
        bonus: 0,
        dropped: 0,
        marksObtained: 0,
        maxMarks: 0,
        accuracy: 0,
        timeSpent: 0,
        accSum: 0,
      };
      map.set(item.key, row);
    }

    const r = item.result;
    row.totalQuestions++;
    row.timeSpent += r.timeSpent;
    row.marksObtained += r.marksAwarded;

    if (r.resultStatus !== 'pendingKey') {
      row.gradedQuestions++;
      row.maxMarks += r.maxMarks;
    }

    if (r.resultStatus === 'correct') {
      row.attempted++;
      row.correct++;
      row.accSum += r.accuracyNumerator;
    } else if (r.resultStatus === 'partial') {
      row.attempted++;
      row.partial++;
      row.accSum += r.accuracyNumerator;
    } else if (r.resultStatus === 'incorrect') {
      row.attempted++;
      row.incorrect++;
    } else if (r.resultStatus === 'bonus') {
      row.attempted++;
      row.bonus++;
    } else if (r.resultStatus === 'dropped') {
      row.dropped++;
    } else if (r.resultStatus === 'notAnswered') {
      row.unattempted++;
    } else {
      // pendingKey — still count attempt status transparently without penalizing accuracy
      if (r.questionStatus === 'answered' || r.questionStatus === 'markedAnswered') {
        row.attempted++;
      } else {
        row.unattempted++;
      }
    }
  }

  return Array.from(map.values()).map((r) => {
    const gradedAttempts = r.correct + r.partial + r.incorrect;
    return {
      label: r.label,
      subject: r.subject,
      totalQuestions: r.totalQuestions,
      gradedQuestions: r.gradedQuestions,
      attempted: r.attempted,
      correct: r.correct,
      partial: r.partial,
      incorrect: r.incorrect,
      unattempted: r.unattempted,
      bonus: r.bonus,
      dropped: r.dropped,
      marksObtained: Math.round(r.marksObtained * 100) / 100,
      maxMarks: Math.round(r.maxMarks * 100) / 100,
      accuracy: gradedAttempts > 0 ? Math.round((r.accSum / gradedAttempts) * 1000) / 10 : 0,
      timeSpent: r.timeSpent,
    };
  });
}

export function evaluateAttempt(
  project: StudioProject,
  answers: Record<string, QuestionAnswer>,
  statuses: Record<string, QuestionStatus>,
  timeSpent: Record<string, number>,
): AttemptEvaluation {
  const ordered = [...project.questions].sort((a, b) => a.order - b.order);
  const questionResults = ordered.map((q) =>
    evaluateSingleQuestion(
      q,
      answers[q.id] ?? null,
      statuses[q.id] ?? 'notVisited',
      timeSpent[q.id] ?? 0,
    ),
  );

  const bySubject = aggregateRows(
    questionResults.map((r) => ({ key: r.subject, label: r.subject, result: r })),
  );
  const bySection = aggregateRows(
    questionResults.map((r) => ({
      key: `${r.subject}||${r.section}`,
      label: r.section,
      subject: r.subject,
      result: r,
    })),
  );

  // Conditional metadata-driven breakdowns — never fabricated when absent
  const diffItems: Array<{ key: string; label: string; result: AttemptQuestionResult }> = [];
  const topicItems: Array<{ key: string; label: string; subject: string; result: AttemptQuestionResult }> = [];

  ordered.forEach((q, idx) => {
    const result = questionResults[idx];
    if (q.difficulty) {
      const label = q.difficulty.charAt(0).toUpperCase() + q.difficulty.slice(1);
      diffItems.push({ key: q.difficulty, label, result });
    }
    if (q.topic && q.topic.trim()) {
      const t = q.topic.trim();
      topicItems.push({ key: `${q.subject}||${t.toLowerCase()}`, label: t, subject: q.subject, result });
    }
  });

  const byDifficulty = aggregateRows(diffItems);
  const byTopic = aggregateRows(topicItems);
  const weakTopics = byTopic
    .filter((t) => t.gradedQuestions > 0 && (t.incorrect > 0 || (t.attempted > 0 && t.accuracy < 60)))
    .sort((a, b) => a.accuracy - b.accuracy || b.incorrect - a.incorrect);

  let gradedQuestions = 0;
  let pendingKeyQuestions = 0;
  let attempted = 0;
  let correct = 0;
  let partial = 0;
  let incorrect = 0;
  let unattempted = 0;
  let bonus = 0;
  let dropped = 0;
  let marksObtained = 0;
  let maxMarks = 0;
  let accSum = 0;
  let totalTimeSpent = 0;

  for (const r of questionResults) {
    totalTimeSpent += r.timeSpent;
    marksObtained += r.marksAwarded;
    if (r.resultStatus === 'pendingKey') {
      pendingKeyQuestions++;
      if (r.questionStatus === 'answered' || r.questionStatus === 'markedAnswered') attempted++;
      else unattempted++;
    } else {
      gradedQuestions++;
      maxMarks += r.maxMarks;
      if (r.resultStatus === 'correct') {
        attempted++;
        correct++;
        accSum += r.accuracyNumerator;
      } else if (r.resultStatus === 'partial') {
        attempted++;
        partial++;
        accSum += r.accuracyNumerator;
      } else if (r.resultStatus === 'incorrect') {
        attempted++;
        incorrect++;
      } else if (r.resultStatus === 'bonus') {
        attempted++;
        bonus++;
      } else if (r.resultStatus === 'dropped') {
        dropped++;
      } else {
        unattempted++;
      }
    }
  }

  const gradedAttempts = correct + partial + incorrect;
  const rawPercentage = maxMarks > 0 ? Math.round((marksObtained / maxMarks) * 1000) / 10 : 0;

  return {
    totalQuestions: questionResults.length,
    gradedQuestions,
    pendingKeyQuestions,
    attempted,
    correct,
    partial,
    incorrect,
    unattempted,
    bonus,
    dropped,
    marksObtained: Math.round(marksObtained * 100) / 100,
    maxMarks: Math.round(maxMarks * 100) / 100,
    percentage: Math.max(0, Math.min(100, rawPercentage)),
    rawPercentage,
    accuracy: gradedAttempts > 0 ? Math.round((accSum / gradedAttempts) * 1000) / 10 : 0,
    totalTimeSpent,
    questionResults,
    bySubject,
    bySection,
    byDifficulty,
    byTopic,
    weakTopics,
  };
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
