'use client';

import { getCanonicalImageFilename } from './pdf2cbt/schema';
import { evaluateAttempt } from './pdf2cbt/scoring';
import type {
  QuestionAnswer,
  QuestionStatus,
  StudioProject,
  StudioQuestion,
  TestAttempt,
} from './pdf2cbt/types';
import {
  listProjects,
  putBlob,
  saveAttempt,
  saveProject,
  sha256Hex,
} from './storage/db';
import { releaseCanvas } from './pdf/engine';

const SEED_FLAG_KEY = 'pdf2cbt-android-studio-seeded-v1';

interface SampleQuestionDef {
  que: number;
  subject: string;
  section: string;
  type: 'mcq' | 'msq' | 'nat';
  marks: { cm: number; pm: number; im: number };
  page: number;
  coords: { x1: number; y1: number; x2: number; y2: number };
  correctAnswer: QuestionAnswer;
  titleLines: string[];
  options?: string[];
  diagram?: 'incline' | 'rc' | 'parabola';
  difficulty: 'easy' | 'medium' | 'hard';
  topic: string;
  explanation: string;
}

const SAMPLE_DEFS: SampleQuestionDef[] = [
  {
    que: 1,
    subject: 'Physics',
    section: 'Physics Section 1',
    type: 'mcq',
    marks: { cm: 4, pm: 0, im: -1 },
    page: 1,
    coords: { x1: 36, y1: 100, x2: 552, y2: 268 },
    correctAnswer: 2,
    titleLines: [
      'Q.1  A block of mass m = 2 kg is released from rest at the top',
      'of a smooth fixed inclined plane of angle 30° and vertical height',
      'h = 5 m. Taking g = 10 m/s², the speed of the block at the bottom is:',
    ],
    options: ['(A) 5 m/s', '(B) 10 m/s', '(C) 10√2 m/s', '(D) 20 m/s'],
    diagram: 'incline',
    difficulty: 'easy',
    topic: 'Work, Energy & Power',
    explanation: 'By conservation of mechanical energy on a frictionless incline: v = √(2gh) = √(2 × 10 × 5) = √100 = 10 m/s.',
  },
  {
    que: 2,
    subject: 'Physics',
    section: 'Physics Section 1',
    type: 'msq',
    marks: { cm: 4, pm: 1, im: -2 },
    page: 1,
    coords: { x1: 36, y1: 326, x2: 552, y2: 506 },
    correctAnswer: [1, 2, 4],
    titleLines: [
      'Q.2  [Multiple Select] An ideal RC charging circuit with E = 12 V,',
      'R = 2 kΩ and C = 5 μF (initially uncharged) is closed at t = 0.',
      'Which of the following statements is/are CORRECT?',
    ],
    options: [
      '(A) Time constant τ = 10 ms',
      '(B) Initial current at t = 0⁺ is 6 mA',
      '(C) Steady-state charge on C is 30 μC',
      '(D) Energy stored in C at steady state is 360 μJ',
    ],
    diagram: 'rc',
    difficulty: 'medium',
    topic: 'RC Circuits',
    explanation: 'τ = RC = 2×10³ × 5×10⁻⁶ = 10 ms (A). I₀ = E/R = 12/2000 = 6 mA (B). Q_max = CE = 60 μC (C false). U = ½CE² = 360 μJ (D).',
  },
  {
    que: 3,
    subject: 'Chemistry',
    section: 'Chemistry Section 1',
    type: 'mcq',
    marks: { cm: 4, pm: 0, im: -1 },
    page: 2,
    coords: { x1: 36, y1: 100, x2: 552, y2: 230 },
    correctAnswer: 2,
    titleLines: [
      'Q.3  Among the following species, identify the one that has a',
      'square planar molecular geometry according to VSEPR theory:',
    ],
    options: ['(A) SF₄', '(B) XeF₄', '(C) CH₄', '(D) NH₄⁺'],
    difficulty: 'easy',
    topic: 'Chemical Bonding',
    explanation: 'XeF₄ has steric number 6 (4 bond pairs + 2 lone pairs on Xe), giving sp³d² hybridization with square planar geometry.',
  },
  {
    que: 4,
    subject: 'Chemistry',
    section: 'Chemistry Section 1',
    type: 'nat',
    marks: { cm: 4, pm: 0, im: 0 },
    page: 2,
    coords: { x1: 36, y1: 312, x2: 552, y2: 432 },
    correctAnswer: '20',
    titleLines: [
      'Q.4  [Numerical Value] For a first-order reaction A → Products,',
      'the rate constant is k = 0.0693 min⁻¹. Calculate the time (in min)',
      'required for 75% of initial [A]₀ to react. (Use ln 2 = 0.693)',
    ],
    difficulty: 'medium',
    topic: 'Chemical Kinetics',
    explanation: 't₁/₂ = ln 2 / k = 0.693 / 0.0693 = 10 min. For 75% completion (two half-lives): t₇₅% = 2 × t₁/₂ = 20 min.',
  },
  {
    que: 5,
    subject: 'Mathematics',
    section: 'Mathematics Section 1',
    type: 'mcq',
    marks: { cm: 4, pm: 0, im: -1 },
    page: 3,
    coords: { x1: 36, y1: 100, x2: 552, y2: 232 },
    correctAnswer: 3,
    titleLines: [
      'Q.5  Evaluate the definite integral:',
      'I = ∫₀^(π/2) [ sin³x / (sin³x + cos³x) ] dx',
    ],
    options: ['(A) π / 6', '(B) π / 3', '(C) π / 4', '(D) π / 2'],
    difficulty: 'easy',
    topic: 'Definite Integration',
    explanation: "Using King's property f(π/2 − x): 2I = ∫₀^(π/2) 1 dx = π/2 ⇒ I = π/4.",
  },
  {
    que: 6,
    subject: 'Mathematics',
    section: 'Mathematics Section 1',
    type: 'nat',
    marks: { cm: 4, pm: 0, im: 0 },
    page: 3,
    coords: { x1: 36, y1: 312, x2: 552, y2: 468 },
    correctAnswer: '4',
    titleLines: [
      'Q.6  [Numerical Value] The area enclosed between the parabola',
      'y = x² and the straight line y = 2x is equal to A sq. units.',
      'Find the exact integer value of 3A.',
    ],
    diagram: 'parabola',
    difficulty: 'hard',
    topic: 'Area Under Curves',
    explanation: 'Intersections at x = 0 and x = 2. A = ∫₀² (2x − x²) dx = [x² − x³/3]₀² = 4 − 8/3 = 4/3. Hence 3A = 4.',
  },
];

async function renderSampleQuestionPng(def: SampleQuestionDef): Promise<{ blob: Blob; width: number; height: number }> {
  const width = 980;
  const height = def.options && def.options.length > 0 ? (def.type === 'msq' ? 380 : 310) : def.diagram ? 300 : 230;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    releaseCanvas(canvas);
    throw new Error('Canvas 2D unsupported');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // Subtle top metadata bar
  ctx.fillStyle = '#F5F7FC';
  ctx.fillRect(0, 0, width, 42);
  ctx.fillStyle = '#DDE2EE';
  ctx.fillRect(0, 41, width, 1);

  ctx.font = '700 17px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#3F51B5';
  ctx.fillText(def.section.toUpperCase(), 28, 27);

  ctx.font = '600 15px monospace';
  ctx.fillStyle = '#5B6170';
  const markStr = def.type === 'msq'
    ? `MSQ  +${def.marks.cm} / +${def.marks.pm} / ${def.marks.im}`
    : `${def.type.toUpperCase()}  +${def.marks.cm} / ${def.marks.im}`;
  ctx.fillText(markStr, width - 220, 27);

  // Question lines
  let y = 84;
  def.titleLines.forEach((line, idx) => {
    ctx.font = idx === 0
      ? '700 22px system-ui, -apple-system, sans-serif'
      : '400 21px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#181B20';
    ctx.fillText(line, 28, y);
    y += 33;
  });

  // Diagram panel if present
  if (def.diagram) {
    const dx = width - 292;
    const dy = height - 166;
    const dw = 260;
    const dh = 136;
    ctx.fillStyle = '#FAFBFD';
    ctx.strokeStyle = '#CFD6E6';
    ctx.lineWidth = 2;
    ctx.fillRect(dx, dy, dw, dh);
    ctx.strokeRect(dx, dy, dw, dh);

    if (def.diagram === 'incline') {
      ctx.strokeStyle = '#1F2430';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(dx + 32, dy + 108);
      ctx.lineTo(dx + 226, dy + 108);
      ctx.lineTo(dx + 226, dy + 32);
      ctx.stroke();

      ctx.strokeStyle = '#3F51B5';
      ctx.beginPath();
      ctx.moveTo(dx + 32, dy + 108);
      ctx.lineTo(dx + 226, dy + 32);
      ctx.stroke();

      ctx.save();
      ctx.translate(dx + 178, dy + 42);
      ctx.rotate(-0.37);
      ctx.fillStyle = '#E0E7FF';
      ctx.strokeStyle = '#3F51B5';
      ctx.lineWidth = 2;
      ctx.fillRect(-18, -12, 36, 22);
      ctx.strokeRect(-18, -12, 36, 22);
      ctx.restore();

      ctx.font = '600 14px monospace';
      ctx.fillStyle = '#3F51B5';
      ctx.fillText('m = 2 kg', dx + 128, dy + 25);
      ctx.fillStyle = '#4A5162';
      ctx.fillText('h = 5 m', dx + 162, dy + 82);
      ctx.fillText('30°', dx + 68, dy + 101);
    } else if (def.diagram === 'rc') {
      ctx.strokeStyle = '#1F2430';
      ctx.lineWidth = 2.6;
      ctx.strokeRect(dx + 44, dy + 34, 172, 74);
      ctx.fillStyle = '#E0E7FF';
      ctx.strokeStyle = '#3F51B5';
      ctx.fillRect(dx + 102, dy + 24, 58, 20);
      ctx.strokeRect(dx + 102, dy + 24, 58, 20);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(dx + 204, dy + 60, 24, 18);
      ctx.strokeStyle = '#0F766E';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(dx + 200, dy + 60);
      ctx.lineTo(dx + 232, dy + 60);
      ctx.moveTo(dx + 200, dy + 78);
      ctx.lineTo(dx + 232, dy + 78);
      ctx.stroke();
      ctx.font = '600 13px monospace';
      ctx.fillStyle = '#3F51B5';
      ctx.fillText('R = 2 kΩ', dx + 98, dy + 18);
      ctx.fillStyle = '#0F766E';
      ctx.fillText('5 μF', dx + 162, dy + 75);
      ctx.fillStyle = '#374151';
      ctx.fillText('12 V', dx + 52, dy + 75);
    } else if (def.diagram === 'parabola') {
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(dx + 30, dy + 112);
      ctx.lineTo(dx + 232, dy + 112);
      ctx.moveTo(dx + 48, dy + 124);
      ctx.lineTo(dx + 48, dy + 16);
      ctx.stroke();
      // Shade region
      ctx.fillStyle = 'rgba(63, 81, 181, 0.14)';
      ctx.beginPath();
      ctx.moveTo(dx + 48, dy + 112);
      ctx.lineTo(dx + 196, dy + 30);
      for (let i = 16; i >= 0; i--) {
        const t = i / 16;
        ctx.lineTo(dx + 48 + t * 148, dy + 112 - t * t * 82);
      }
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#0F766E';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(dx + 48, dy + 112);
      ctx.lineTo(dx + 196, dy + 30);
      ctx.stroke();
      ctx.strokeStyle = '#3F51B5';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(dx + 48, dy + 112);
      for (let i = 1; i <= 20; i++) {
        const t = i / 20;
        ctx.lineTo(dx + 48 + t * 148, dy + 112 - t * t * 82);
      }
      ctx.stroke();
      ctx.font = '600 13px monospace';
      ctx.fillStyle = '#0F766E';
      ctx.fillText('y = 2x', dx + 76, dy + 56);
      ctx.fillStyle = '#3F51B5';
      ctx.fillText('y = x²', dx + 148, dy + 94);
      ctx.fillStyle = '#475569';
      ctx.fillText('(2,4)', dx + 198, dy + 32);
    }
  }

  // Options
  if (def.options) {
    ctx.font = '500 20px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#1E2430';
    if (def.type === 'msq') {
      let oy = y + 20;
      for (const opt of def.options) {
        ctx.fillText(opt, 44, oy);
        oy += 38;
      }
    } else {
      const oy = y + 26;
      const col2 = def.diagram ? 330 : 440;
      ctx.fillText(def.options[0], 44, oy);
      ctx.fillText(def.options[1], col2, oy);
      ctx.fillText(def.options[2], 44, oy + 48);
      ctx.fillText(def.options[3], col2, oy + 48);
    }
  } else {
    ctx.fillStyle = '#F3F5FB';
    ctx.strokeStyle = '#3F51B5';
    ctx.lineWidth = 1.5;
    ctx.fillRect(44, y + 22, 340, 44);
    ctx.strokeRect(44, y + 22, 340, 44);
    ctx.font = '500 16px monospace';
    ctx.fillStyle = '#3F51B5';
    ctx.fillText('Numerical Answer Type (NAT)', 66, y + 50);
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export error'))), 'image/png');
  });
  releaseCanvas(canvas);
  return { blob, width, height };
}

export async function createSampleJeeProject(options?: { withSampleAttempt?: boolean; nameSuffix?: string }): Promise<StudioProject> {
  const projectId = crypto.randomUUID();
  const now = Date.now();

  let sourcePdfBlobId: string | null = null;
  let sourcePdfName: string | null = null;
  let sourcePdfPageCount = 3;
  let pdfFileHash = '';

  try {
    const res = await fetch('/sample-jee-paper.pdf');
    if (res.ok) {
      const buf = await res.arrayBuffer();
      const blob = new Blob([buf], { type: 'application/pdf' });
      sourcePdfBlobId = crypto.randomUUID();
      sourcePdfName = 'sample-jee-paper.pdf';
      pdfFileHash = await sha256Hex(buf);
      await putBlob({
        id: sourcePdfBlobId,
        projectId,
        category: 'source-pdf',
        mimeType: 'application/pdf',
        filename: 'questions.pdf',
        blob,
      });
    }
  } catch {
    sourcePdfPageCount = 0;
  }

  let answerKeyPdfBlobId: string | null = null;
  let answerKeyPdfName: string | null = null;
  let answerKeyPdfPageCount = 0;
  try {
    const akRes = await fetch('/sample-answer-key.pdf');
    if (akRes.ok) {
      const akBlob = await akRes.blob();
      answerKeyPdfBlobId = crypto.randomUUID();
      answerKeyPdfName = 'sample-answer-key.pdf';
      answerKeyPdfPageCount = 1;
      await putBlob({
        id: answerKeyPdfBlobId,
        projectId,
        category: 'answer-key-pdf',
        mimeType: 'application/pdf',
        filename: 'sample-answer-key.pdf',
        blob: akBlob,
      });
    }
  } catch {
    // offline without cached answer key PDF is safe
  }

  const questions: StudioQuestion[] = [];
  for (let i = 0; i < SAMPLE_DEFS.length; i++) {
    const def = SAMPLE_DEFS[i];
    const { blob, width, height } = await renderSampleQuestionPng(def);
    const blobId = crypto.randomUUID();
    await putBlob({
      id: blobId,
      projectId,
      category: 'question-image',
      mimeType: 'image/png',
      filename: getCanonicalImageFilename(def.section, def.que, 1),
      blob,
    });

    questions.push({
      id: crypto.randomUUID(),
      order: i,
      que: def.que,
      subject: def.subject,
      section: def.section,
      type: def.type,
      answerOptions: def.type === 'nat' ? '' : '4',
      counterPrimary: 'upper-latin',
      counterSecondary: 'upper-pqrs',
      marks: { ...def.marks },
      parts: [
        {
          id: crypto.randomUUID(),
          blobId,
          coords: { page: def.page, ...def.coords },
          role: 'stem',
          width,
          height,
          rotation: 0,
        },
      ],
      answerKey: {
        correctAnswer: def.correctAnswer,
        detectedAnswer: def.correctAnswer,
        verified: true,
        manuallyEdited: false,
        source: 'manual',
        updatedAt: now,
      },
      difficulty: def.difficulty,
      topic: def.topic,
      explanation: def.explanation,
    });
  }

  const project: StudioProject = {
    id: projectId,
    name: `JEE Mini Mock 2026${options?.nameSuffix ?? ' (Sample)'}`,
    description: 'Pre-cropped Physics, Chemistry & Mathematics sample with real PDF attached and verified pdf2cbt v2.6.0 answer keys.',
    durationMinutes: 30,
    sourcePdfBlobId,
    sourcePdfName,
    sourcePdfPageCount,
    pdfFileHash,
    answerKeyPdfBlobId,
    answerKeyPdfName,
    answerKeyPdfPageCount,
    defaultSubject: 'Physics',
    defaultSection: 'Physics Section 1',
    defaultMarks: { cm: 4, pm: 0, im: -1 },
    subjects: ['Physics', 'Chemistry', 'Mathematics'],
    sections: [
      { subject: 'Physics', section: 'Physics Section 1', optionalQuestions: 0 },
      { subject: 'Chemistry', section: 'Chemistry Section 1', optionalQuestions: 0 },
      { subject: 'Mathematics', section: 'Mathematics Section 1', optionalQuestions: 0 },
    ],
    questions,
    sourceMode: sourcePdfBlobId ? 'pdf' : 'images-only',
    createdAt: now - 3600_000 * 3,
    updatedAt: now - 600_000,
  };

  await saveProject(project);

  if (options?.withSampleAttempt) {
    const answers: Record<string, QuestionAnswer> = {
      [questions[0].id]: 2, // Correct (+4)
      [questions[1].id]: [1, 2], // Partial MSQ (+2)
      [questions[2].id]: 1, // Incorrect (-1)
      [questions[3].id]: '20', // Correct (+4)
      [questions[4].id]: 3, // Correct (+4)
      [questions[5].id]: null, // Unattempted (0)
    };
    const statuses: Record<string, QuestionStatus> = {
      [questions[0].id]: 'answered',
      [questions[1].id]: 'markedAnswered',
      [questions[2].id]: 'answered',
      [questions[3].id]: 'answered',
      [questions[4].id]: 'answered',
      [questions[5].id]: 'notAnswered',
    };
    const timeSpent: Record<string, number> = {
      [questions[0].id]: 68,
      [questions[1].id]: 142,
      [questions[2].id]: 45,
      [questions[3].id]: 94,
      [questions[4].id]: 77,
      [questions[5].id]: 54,
    };
    const evaluation = evaluateAttempt(project, answers, statuses, timeSpent);
    const attempt: TestAttempt = {
      id: crypto.randomUUID(),
      projectId: project.id,
      projectName: project.name,
      status: 'submitted',
      durationSeconds: 30 * 60,
      remainingSeconds: 30 * 60 - 480,
      currentQuestionIndex: 5,
      startedAt: now - 2400_000,
      updatedAt: now - 1920_000,
      submittedAt: now - 1920_000,
      answers,
      statuses,
      timeSpent,
      notes: {
        [questions[1].id]: 'Missed option (D): remember U = 1/2 * C * E^2 = 360 uJ.',
        [questions[2].id]: 'SF4 is see-saw (1 LP); XeF4 has 2 lone pairs so square planar.',
      },
      logs: [
        { timestamp: now - 2400_000, remainingSeconds: 1800, questionId: questions[0].id, action: 'started' },
        { timestamp: now - 1920_000, remainingSeconds: 1320, questionId: questions[5].id, action: 'submitted' },
      ],
      evaluation,
    };
    await saveAttempt(attempt);
  }

  return project;
}

export async function ensureSeededOnce(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (window.localStorage.getItem(SEED_FLAG_KEY) === '1') return false;
  window.localStorage.setItem(SEED_FLAG_KEY, '1');
  try {
    const existing = await listProjects();
    if (existing.length > 0) return false;
    await createSampleJeeProject({ withSampleAttempt: true });
    return true;
  } catch {
    return false;
  }
}
