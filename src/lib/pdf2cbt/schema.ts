import { z } from 'zod';
import {
  ANSWER_COUNTER_LABELS,
  PDF2CBT_APP_VERSION,
  PDF2CBT_SEPARATOR,
  type AnswerOptionsCounterType,
  type CropperOutputData,
  type CropperQuestionData,
  type ManualReviewItem,
  type PdfCropperJsonOutput,
  type QuestionAnswer,
  type QuestionMsmAnswerType,
  type QuestionType,
  type StudioProject,
  type StudioQuestion,
  type TestAnswerKeyData,
  type ValidationIssue,
  type ValidationReport,
} from './types';

// Verbatim AI system prompt required by specification (Section 5)
export const PDF2CBT_AI_SYSTEM_PROMPT = `You are an expert examination-paper digitization and pdf2cbt JSON generation assistant.
Your task is to convert cropped examination questions, options, question metadata and answer keys into valid JSON compatible with the original pdf2cbt repository.
STRICT RULES:
First understand the exact JSON schema used by the reference repository.
Never invent JSON properties or change existing property names.
Preserve the original question numbering.
Correctly identify question types:
MCQ: Single correct option.
MSQ: Multiple correct options.
NAT: Numerical answer.
Identify options A, B, C and D correctly.
Preserve mathematical notation, chemical formulas, units and symbols.
Keep question images and option images associated with the correct question.
Map answer keys to their corresponding question numbers.
Support positive and negative marking.
Never assume an answer when the source is unclear.
If an answer is missing or ambiguous, mark it for manual verification.
Never fabricate solutions or explanations.
Validate all generated JSON against the actual repository schema.
Ensure every image reference points to an existing asset.
Produce valid, parseable JSON without Markdown wrappers.
For answer keys:
Support single-option answers.
Support multiple correct options.
Support numerical answers.
Preserve decimal values and acceptable ranges where supported.
Detect question-number mismatches.
Flag conflicting or unreadable answers.
OUTPUT: Generate the exact compatible JSON structure, associated image assets mapping, validation report and a list of questions requiring manual review.`;

export const PDF2CBT_SCHEMA_SUMMARY = {
  referenceRepo: 'https://github.com/TheMoonVyy/pdf2cbt',
  appVersion: PDF2CBT_APP_VERSION,
  zipFiles: {
    manifest: 'data.json',
    sourcePdf: 'questions.pdf',
    imagePattern: '<section>__--__<questionNumber>__--__<1-based-index>.png',
    separator: PDF2CBT_SEPARATOR,
  },
  rootAllowedKeys: ['appVersion', 'generatedBy', 'testConfig', 'pdfCropperData', 'testAnswerKey'],
  questionAllowedKeys: ['que', 'type', 'answerOptions', 'marks', 'pdfData', 'answerOptionsCounterType'],
  answerKeyAllowedKeys: ['type', 'answerOptions', 'correctAnswer'],
  answerEncoding: {
    mcq: '1-based option integer (1=A, 2=B, 3=C, 4=D), number[] for multiple single keys, "BONUS", "DROPPED", or null',
    msq: 'sorted 1-based integer array (e.g. [1, 3]), "BONUS", "DROPPED", or null',
    nat: 'string numeric value, comma OR list, or "min TO max" range (e.g. "20", "1.4 TO 1.6"), "BONUS", "DROPPED", or null',
    msm: 'record mapping 1-based row strings to sorted 1-based col arrays (e.g. {"1": [1, 3]}), "BONUS", "DROPPED", or null',
  },
};

export function getCanonicalImageFilename(
  section: string,
  questionNumber: number | string,
  oneBasedIndex: number,
): string {
  return `${section}${PDF2CBT_SEPARATOR}${questionNumber}${PDF2CBT_SEPARATOR}${oneBasedIndex}.png`;
}

export function optionNumberToLabel(
  num: number,
  counter: AnswerOptionsCounterType = 'upper-latin',
): string {
  const table = ANSWER_COUNTER_LABELS[counter] || ANSWER_COUNTER_LABELS['upper-latin'];
  return table[num - 1] ?? String.fromCharCode(64 + num);
}

export function getOptionCount(answerOptions?: string): { rows: number; cols: number } {
  if (!answerOptions || !answerOptions.trim()) return { rows: 4, cols: 4 };
  const cleaned = answerOptions.trim().toLowerCase();
  if (cleaned.includes('x')) {
    const [r, c] = cleaned.split('x').map((n) => parseInt(n, 10));
    return {
      rows: Number.isFinite(r) && r > 0 ? r : 4,
      cols: Number.isFinite(c) && c > 0 ? c : 4,
    };
  }
  const n = parseInt(cleaned, 10);
  return { rows: Number.isFinite(n) && n > 0 ? n : 4, cols: 4 };
}

export function formatAnswerLabel(
  answer: QuestionAnswer,
  type: QuestionType,
  counterPrimary: AnswerOptionsCounterType = 'upper-latin',
  counterSecondary: AnswerOptionsCounterType = 'upper-pqrs',
): string {
  if (answer === null || answer === undefined || answer === '') return '—';
  if (typeof answer === 'string') {
    const up = answer.trim().toUpperCase();
    if (up === 'BONUS') return 'BONUS';
    if (up === 'DROPPED') return 'DROPPED';
    if (type === 'nat') {
      return answer
        .replace(/TO/gi, ' to ')
        .replace(/\s+/g, ' ')
        .replace(/,\s*/g, ' or ')
        .trim();
    }
    return answer.trim();
  }
  if (typeof answer === 'number') {
    return optionNumberToLabel(answer, counterPrimary);
  }
  if (Array.isArray(answer)) {
    if (answer.length === 0) return '—';
    const sorted = [...answer].sort((a, b) => a - b);
    const sep = type === 'mcq' ? ' or ' : ', ';
    return sorted.map((n) => optionNumberToLabel(n, counterPrimary)).join(sep);
  }
  if (type === 'msm' && typeof answer === 'object') {
    const parts: string[] = [];
    for (const [row, cols] of Object.entries(answer)) {
      if (Array.isArray(cols) && cols.length > 0) {
        const rLabel = optionNumberToLabel(Number(row), counterPrimary);
        const cLabel = [...cols]
          .sort((a, b) => a - b)
          .map((c) => optionNumberToLabel(c, counterSecondary))
          .join(',');
        parts.push(`${rLabel}→${cLabel}`);
      }
    }
    return parts.length ? parts.join(' · ') : '—';
  }
  return '—';
}

export function answersAreEqual(a: QuestionAnswer, b: QuestionAnswer): boolean {
  return JSON.stringify(normalizeAnswerForComparison(a)) === JSON.stringify(normalizeAnswerForComparison(b));
}

function normalizeAnswerForComparison(a: QuestionAnswer): unknown {
  if (a === undefined || a === '') return null;
  if (Array.isArray(a)) return [...a].sort((x, y) => x - y);
  if (a && typeof a === 'object') {
    const out: Record<string, number[]> = {};
    for (const k of Object.keys(a).sort()) {
      out[k] = [...a[k]].sort((x, y) => x - y);
    }
    return out;
  }
  if (typeof a === 'string') return a.trim().toUpperCase();
  return a;
}

// Parse a single raw option letter/digit token into 1-based option index
function tokenToOptionNum(token: string, maxOptions: number): number | null {
  const clean = token.trim().replace(/[()[\].]/g, '').toUpperCase();
  if (!clean) return null;
  if (/^[A-J]$/.test(clean)) {
    const idx = clean.charCodeAt(0) - 64;
    return idx >= 1 && idx <= maxOptions ? idx : null;
  }
  if (/^[P-Y]$/.test(clean)) {
    const idx = clean.charCodeAt(0) - 79;
    return idx >= 1 && idx <= maxOptions ? idx : null;
  }
  if (/^\d+$/.test(clean)) {
    const idx = parseInt(clean, 10);
    return idx >= 1 && idx <= maxOptions ? idx : null;
  }
  return null;
}

export function parseAnswerStringForType(
  raw: string,
  type: QuestionType,
  answerOptions?: string,
): { value: QuestionAnswer; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-' || trimmed === '—' || trimmed.toLowerCase() === 'null') {
    return { value: null };
  }
  const upper = trimmed.toUpperCase();
  if (upper === 'BONUS') return { value: 'BONUS' };
  if (upper === 'DROPPED' || upper === 'DROP') return { value: 'DROPPED' };

  const { rows, cols } = getOptionCount(answerOptions);

  if (type === 'mcq') {
    // Handle "A or B" or "A/B" for alternate valid MCQ keys
    const alts = upper.split(/\s+OR\s+|[/,|]+/).map((s) => s.trim()).filter(Boolean);
    if (alts.length === 1) {
      const n = tokenToOptionNum(alts[0], rows);
      if (n === null) return { value: null, error: `Invalid MCQ option "${trimmed}" (expected A-${optionNumberToLabel(rows)})` };
      return { value: n };
    }
    const nums: number[] = [];
    for (const part of alts) {
      const n = tokenToOptionNum(part, rows);
      if (n === null) return { value: null, error: `Invalid MCQ option "${part}"` };
      if (!nums.includes(n)) nums.push(n);
    }
    nums.sort((a, b) => a - b);
    return { value: nums.length === 1 ? nums[0] : nums };
  }

  if (type === 'msq') {
    // Support "A, B, D", "ABD", "A B D", "1,3"
    let tokens = upper.split(/[\s,;/+|&]+/).filter(Boolean);
    if (tokens.length === 1 && /^[A-J]{2,}$/.test(tokens[0])) {
      tokens = tokens[0].split('');
    }
    const nums: number[] = [];
    for (const tok of tokens) {
      const n = tokenToOptionNum(tok, rows);
      if (n === null) return { value: null, error: `Invalid MSQ option "${tok}" (expected A-${optionNumberToLabel(rows)})` };
      if (!nums.includes(n)) nums.push(n);
    }
    if (nums.length === 0) return { value: null, error: `No valid MSQ options in "${trimmed}"` };
    nums.sort((a, b) => a - b);
    return { value: nums };
  }

  if (type === 'nat') {
    // Normalize ranges: "1.2 - 1.5" or "1.2 to 1.5" -> "1.2 TO 1.5", alternatives via "," or "or"
    const segments = trimmed
      .replace(/\bor\b/gi, ',')
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const normalized: string[] = [];
    for (const seg of segments) {
      const rangeMatch = seg.match(/^(-?\d+(?:\.\d+)?)\s*(?:to|–|—|~|(?<=\d)\s*-\s*(?=-?\d))\s*(-?\d+(?:\.\d+)?)$/i);
      if (rangeMatch) {
        const lo = parseFloat(rangeMatch[1]);
        const hi = parseFloat(rangeMatch[2]);
        if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) {
          return { value: null, error: `Invalid NAT range "${seg}" (min must be <= max)` };
        }
        normalized.push(`${rangeMatch[1]} TO ${rangeMatch[2]}`);
      } else if (/^-?\d+(?:\.\d+)?$/.test(seg)) {
        normalized.push(seg);
      } else {
        return { value: null, error: `Unreadable NAT number "${seg}"` };
      }
    }
    return { value: normalized.length ? normalized.join(', ') : null };
  }

  // MSM e.g. "A:P,Q; B:R"
  const msm: QuestionMsmAnswerType = {};
  const rowParts = upper.split(/[;\n]+/).map((s) => s.trim()).filter(Boolean);
  for (const rp of rowParts) {
    const [rk, rv] = rp.split(/[:=\-→]+/).map((s) => s.trim());
    if (!rk || !rv) return { value: null, error: `Invalid matrix mapping "${rp}"` };
    const rNum = tokenToOptionNum(rk, rows);
    if (!rNum) return { value: null, error: `Invalid matrix row "${rk}"` };
    const colTokens = rv.split(/[\s,]+/).filter(Boolean);
    const colNums: number[] = [];
    for (const ct of colTokens) {
      const cNum = tokenToOptionNum(ct, cols);
      if (!cNum) return { value: null, error: `Invalid matrix col "${ct}"` };
      if (!colNums.includes(cNum)) colNums.push(cNum);
    }
    colNums.sort((a, b) => a - b);
    msm[String(rNum)] = colNums;
  }
  return { value: Object.keys(msm).length ? msm : null };
}

export type ParsedBulkAnswerRow = {
  qNum: number;
  rawAnswer: string;
  matchedQuestionId: string | null;
  parsedValue: QuestionAnswer;
  error?: string;
  duplicate?: boolean;
};

export function parseBulkAnswerKeyText(
  text: string,
  questions: StudioQuestion[],
): ParsedBulkAnswerRow[] {
  const byQue = new Map<number, StudioQuestion[]>();
  for (const q of questions) {
    const list = byQue.get(q.que) ?? [];
    list.push(q);
    byQue.set(q.que, list);
  }

  const results: ParsedBulkAnswerRow[] = [];
  const seenQ = new Set<number>();

  // Split lines; also expand multi-column lines like "1. (A)   2. (B)   3. (C)"
  const rawLines = text
    .split(/\r?\n/)
    .flatMap((line) => line.split(/\s{3,}(?=(?:Q\.?\s*)?\d+\s*[.):\-–])/i))
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of rawLines) {
    // Skip table header lines
    if (/^(q\.?\s*no|question|section|official\s+answer|import\s+or\s+crop)/i.test(line)) {
      continue;
    }

    // Format 1: structured PDF table line: "1. Physics Section 1 MCQ B"
    const tableMatch = line.match(/^(?:Q\.?\s*)?(\d+)\.?\s+.*?\b(?:MCQ|MSQ|NAT|MSM)\b\s+(.+)$/i);
    // Format 2: concise line: "1. B", "Q2: A, B, D", "3 - 20", "4) 1.2 TO 1.5", "5\tC"
    const simpleMatch = line.match(/^(?:Q\.?\s*)?(\d+)\s*(?:[.):\-–—=]+|\t|\s+)\s*(.+)$/i);
    const match = tableMatch ?? simpleMatch;
    if (!match) continue;

    const qNum = parseInt(match[1], 10);
    if (!Number.isInteger(qNum) || qNum <= 0) continue;

    const rawAnswer = match[2].trim().replace(/^\(([A-Ja-j])\)$/, '$1');
    const duplicate = seenQ.has(qNum);
    seenQ.add(qNum);

    const candidates = byQue.get(qNum);
    if (!candidates || candidates.length === 0) {
      results.push({
        qNum,
        rawAnswer,
        matchedQuestionId: null,
        parsedValue: null,
        error: `Q.${qNum} does not exist in this project`,
        duplicate,
      });
      continue;
    }

    const target = candidates[0];
    const parsed = parseAnswerStringForType(rawAnswer, target.type, target.answerOptions);
    const conflictError =
      candidates.length > 1
        ? `Duplicate Q.${qNum} across multiple sections — matched ${target.section}`
        : undefined;

    results.push({
      qNum,
      rawAnswer,
      matchedQuestionId: target.id,
      parsedValue: parsed.value,
      error: parsed.error ?? conflictError ?? (duplicate ? `Conflicting duplicate entry for Q.${qNum}` : undefined),
      duplicate,
    });
  }

  return results;
}

// =========================================================================
// Strict pdf2cbt v2.6.0 Project -> Canonical JSON Serializer
// =========================================================================

export function buildCanonicalPdf2CbtJson(
  project: StudioProject,
  options: { includeAnswerKey?: boolean; onlyVerifiedKeys?: boolean } = {},
): PdfCropperJsonOutput {
  const { includeAnswerKey = true, onlyVerifiedKeys = false } = options;

  const pdfCropperData: CropperOutputData = {};
  const testAnswerKey: TestAnswerKeyData = {};
  let hasAnyAnswerKey = false;

  const sortedQuestions = [...project.questions].sort((a, b) => a.order - b.order);

  for (const q of sortedQuestions) {
    if (!pdfCropperData[q.subject]) pdfCropperData[q.subject] = {};
    if (!pdfCropperData[q.subject][q.section]) pdfCropperData[q.subject][q.section] = {};

    const marks: CropperQuestionData['marks'] = {
      cm: q.marks.cm,
      im: q.marks.im,
    };
    if (q.type === 'msq' || q.marks.pm !== 0) {
      marks.pm = q.marks.pm;
    }
    if (q.type === 'msm') {
      const { rows } = getOptionCount(q.answerOptions);
      marks.max = Math.abs(q.marks.cm) * rows;
    }

    const qEntry: CropperQuestionData = {
      que: q.que,
      type: q.type,
      marks,
      pdfData: q.parts.map((p) => ({
        page: Math.max(1, Math.round(p.coords.page)),
        x1: Math.round(p.coords.x1 * 100) / 100,
        y1: Math.round(p.coords.y1 * 100) / 100,
        x2: Math.round(p.coords.x2 * 100) / 100,
        y2: Math.round(p.coords.y2 * 100) / 100,
      })),
    };

    if (q.type !== 'nat') {
      qEntry.answerOptions = q.answerOptions || (q.type === 'msm' ? '4x4' : '4');
    }

    if (q.counterPrimary !== 'upper-latin' || (q.type === 'msm' && q.counterSecondary !== 'upper-pqrs')) {
      qEntry.answerOptionsCounterType = {
        primary: q.counterPrimary,
        ...(q.type === 'msm' ? { secondary: q.counterSecondary } : {}),
      };
    }

    pdfCropperData[q.subject][q.section][String(q.que)] = qEntry;

    const effectiveAnswer = onlyVerifiedKeys
      ? q.answerKey.verified
        ? q.answerKey.correctAnswer
        : null
      : q.answerKey.correctAnswer;

    if (includeAnswerKey && effectiveAnswer !== null && effectiveAnswer !== undefined) {
      hasAnyAnswerKey = true;
      if (!testAnswerKey[q.subject]) testAnswerKey[q.subject] = {};
      if (!testAnswerKey[q.subject][q.section]) testAnswerKey[q.subject][q.section] = {};
      testAnswerKey[q.subject][q.section][String(q.que)] = {
        type: q.type,
        ...(q.type !== 'nat' ? { answerOptions: qEntry.answerOptions } : {}),
        correctAnswer: effectiveAnswer,
      };
    }
  }

  const additionalData: NonNullable<PdfCropperJsonOutput['testConfig']['additionalData']> = {};
  for (const sec of project.sections) {
    if (sec.optionalQuestions > 0) {
      if (!additionalData[sec.subject]) additionalData[sec.subject] = { sections: {} };
      additionalData[sec.subject].sections[sec.section] = {
        optionalQuestions: sec.optionalQuestions,
      };
    }
  }

  const output: PdfCropperJsonOutput = {
    appVersion: PDF2CBT_APP_VERSION,
    generatedBy: hasAnyAnswerKey ? 'answerKeyPage' : 'pdfCropperPage',
    testConfig: {
      pdfFileHash: project.pdfFileHash || '',
      ...(Object.keys(additionalData).length > 0 ? { additionalData } : {}),
    },
    pdfCropperData,
  };

  if (hasAnyAnswerKey) {
    output.testAnswerKey = testAnswerKey;
  }

  return output;
}

// =========================================================================
// Strict Zod Schema Validator for TheMoonVyy/pdf2cbt v2.6.0
// =========================================================================

const coordsSchema = z
  .object({
    page: z.number().int().min(1),
    x1: z.number().finite().min(0),
    y1: z.number().finite().min(0),
    x2: z.number().finite(),
    y2: z.number().finite(),
  })
  .strict()
  .refine((c) => c.x2 > c.x1 && c.y2 > c.y1, {
    message: 'Crop box must have x2 > x1 and y2 > y1',
  });

const marksSchema = z
  .object({
    cm: z.number().finite(),
    pm: z.number().finite().optional(),
    im: z.number().finite(),
    max: z.number().finite().optional(),
  })
  .strict();

const questionSchema = z
  .object({
    que: z.number().int().min(1),
    type: z.enum(['mcq', 'msq', 'nat', 'msm']),
    answerOptions: z.string().min(1).optional(),
    marks: marksSchema,
    pdfData: z.array(coordsSchema).min(1),
    answerOptionsCounterType: z
      .object({
        primary: z.string().optional(),
        secondary: z.string().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const answerValueSchema = z.union([
  z.number().int().min(1),
  z.array(z.number().int().min(1)).min(1),
  z.string(),
  z.record(z.string(), z.array(z.number().int().min(1))),
  z.null(),
]);

const answerKeyItemSchema = z
  .object({
    type: z.enum(['mcq', 'msq', 'nat', 'msm']),
    answerOptions: z.string().optional(),
    correctAnswer: answerValueSchema,
  })
  .strict();

const canonicalRootSchema = z
  .object({
    appVersion: z.string().optional(),
    generatedBy: z
      .enum(['pdfCropperPage', 'answerKeyPage', 'testInterfacePage', 'testResultsPage'])
      .optional(),
    testConfig: z
      .object({
        pdfFileHash: z.string().optional(),
        zipOriginalUrl: z.string().optional(),
        zipConvertedUrl: z.string().optional(),
        zipUrl: z.string().optional(),
        testName: z.string().optional(),
        testDurationInSeconds: z.number().optional(),
        testInstructions: z.object({ type: z.string() }).strict().optional(),
        additionalData: z
          .record(
            z.string(),
            z
              .object({
                sections: z.record(
                  z.string(),
                  z
                    .object({
                      optionalQuestions: z.number().int().min(0),
                      instructions: z.object({ type: z.string() }).strict().optional(),
                    })
                    .strict(),
                ),
              })
              .strict(),
          )
          .optional(),
      })
      .strict(),
    pdfCropperData: z.record(z.string(), z.record(z.string(), z.record(z.string(), questionSchema))),
    testAnswerKey: z
      .record(z.string(), z.record(z.string(), z.record(z.string(), answerKeyItemSchema)))
      .optional(),
  })
  .strict();

/**
 * Normalizes legacy pdf2cbt v1 JSON exports (e.g. raw answer values in testAnswerKey,
 * options/totalOptions field names, generatedBasedOn) to canonical v2.6.0 format,
 * matching upstream TheMoonVyy/pdf2cbt migrate-json-data.ts.
 */
export function migrateLegacyPdf2CbtJson(raw: unknown): {
  data: PdfCropperJsonOutput;
  migrated: boolean;
  notes: string[];
} {
  const input = structuredClone(raw) as Record<string, unknown>;
  const notes: string[] = [];
  let migrated = false;

  if (!input.appVersion) {
    input.appVersion = PDF2CBT_APP_VERSION;
    migrated = true;
    notes.push(`Upgraded missing appVersion to ${PDF2CBT_APP_VERSION}.`);
  }

  if ('generatedBasedOn' in input) {
    delete input.generatedBasedOn;
    migrated = true;
    notes.push('Stripped legacy root key "generatedBasedOn".');
  }

  const tc = (input.testConfig && typeof input.testConfig === 'object'
    ? (input.testConfig as Record<string, unknown>)
    : {}) as Record<string, unknown>;
  if ('pdfFileHash' in input && typeof input.pdfFileHash === 'string' && !tc.pdfFileHash) {
    tc.pdfFileHash = input.pdfFileHash;
    delete input.pdfFileHash;
    migrated = true;
  }
  if (typeof tc.pdfFileHash !== 'string') tc.pdfFileHash = '';
  input.testConfig = tc;

  const cropper = input.pdfCropperData as Record<
    string,
    Record<string, Record<string, Record<string, unknown>>>
  > | undefined;

  if (cropper && typeof cropper === 'object') {
    for (const sections of Object.values(cropper)) {
      if (!sections || typeof sections !== 'object') continue;
      for (const questions of Object.values(sections)) {
        if (!questions || typeof questions !== 'object') continue;
        for (const q of Object.values(questions)) {
          if (!q || typeof q !== 'object') continue;
          if (q.type === 'mcq' || q.type === 'msq') {
            if ('options' in q) {
              q.answerOptions = String(q.options || 4);
              delete q.options;
              migrated = true;
            } else if ('totalOptions' in q) {
              q.answerOptions = String(q.totalOptions || 4);
              delete q.totalOptions;
              migrated = true;
            } else if (q.answerOptions !== undefined && typeof q.answerOptions !== 'string') {
              q.answerOptions = String(q.answerOptions);
              migrated = true;
            }
          }
        }
      }
    }
  }

  const rawAk = input.testAnswerKey as Record<
    string,
    Record<string, Record<string, unknown>>
  > | undefined;

  if (rawAk && typeof rawAk === 'object') {
    let wrappedCount = 0;
    for (const [subj, sections] of Object.entries(rawAk)) {
      if (!sections || typeof sections !== 'object') continue;
      for (const [sec, questions] of Object.entries(sections)) {
        if (!questions || typeof questions !== 'object') continue;
        for (const [qKey, val] of Object.entries(questions)) {
          const isV2Object =
            val !== null &&
            typeof val === 'object' &&
            !Array.isArray(val) &&
            'type' in val &&
            'correctAnswer' in val;
          if (!isV2Object) {
            const qMeta = cropper?.[subj]?.[sec]?.[qKey];
            const qType = (qMeta?.type as QuestionType) || (Array.isArray(val) ? 'msq' : typeof val === 'string' ? 'nat' : 'mcq');
            const answerOptions = qMeta?.answerOptions ? String(qMeta.answerOptions) : undefined;
            questions[qKey] = {
              type: qType,
              ...(qType !== 'nat' && answerOptions ? { answerOptions } : {}),
              correctAnswer: val as QuestionAnswer,
            };
            wrappedCount++;
            migrated = true;
          }
        }
      }
    }
    if (wrappedCount > 0) {
      notes.push(`Migrated ${wrappedCount} legacy v1 testAnswerKey entries to v2.6.0 format.`);
    }
  }

  if (!input.generatedBy) {
    input.generatedBy = input.testAnswerKey ? 'answerKeyPage' : 'pdfCropperPage';
  }

  return { data: input as unknown as PdfCropperJsonOutput, migrated, notes };
}

export function validatePdf2CbtJson(
  raw: unknown,
  context?: {
    availableBlobsByFilename?: Map<string, { blobId: string; size: number }>;
    project?: StudioProject;
    requireImages?: boolean;
    allowLegacyMigration?: boolean;
  },
): ValidationReport {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const manualReview: ManualReviewItem[] = [];
  const assetMap: ValidationReport['assetMap'] = [];

  let totalSubjects = 0;
  let totalSections = 0;
  let totalQuestions = 0;
  let totalImagesExpected = 0;
  let totalImagesPresent = 0;
  let answerKeyCount = 0;
  let verifiedAnswerCount = 0;

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      valid: false,
      checkedAt: Date.now(),
      totalSubjects: 0,
      totalSections: 0,
      totalQuestions: 0,
      totalImagesExpected: 0,
      totalImagesPresent: 0,
      answerKeyCount: 0,
      verifiedAnswerCount: 0,
      errors: [
        {
          severity: 'error',
          code: 'INVALID_ROOT',
          path: '$',
          message: 'Root JSON value must be an object matching pdf2cbt data.json format.',
        },
      ],
      warnings,
      manualReview,
      assetMap,
    };
  }

  let targetRaw: unknown = raw;
  if (context?.allowLegacyMigration) {
    const migrated = migrateLegacyPdf2CbtJson(raw);
    targetRaw = migrated.data;
    for (const note of migrated.notes) {
      warnings.push({
        severity: 'warning',
        code: 'LEGACY_V1_MIGRATED',
        path: '$',
        message: note,
      });
    }
  }

  const parsed = canonicalRootSchema.safeParse(targetRaw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push({
        severity: 'error',
        code: 'SCHEMA_VIOLATION',
        path: issue.path.length ? issue.path.join('.') : '$',
        message: issue.message,
      });
    }
  }

  const obj = targetRaw as Partial<PdfCropperJsonOutput>;
  if (!obj.appVersion) {
    warnings.push({
      severity: 'warning',
      code: 'MISSING_APP_VERSION',
      path: 'appVersion',
      message: `Recommended appVersion "${PDF2CBT_APP_VERSION}" is omitted.`,
    });
  }
  if (!obj.generatedBy) {
    warnings.push({
      severity: 'warning',
      code: 'MISSING_GENERATED_BY',
      path: 'generatedBy',
      message: 'Recommended generatedBy ("pdfCropperPage" or "answerKeyPage") is omitted.',
    });
  }

  const cropper = obj.pdfCropperData;
  const answerKey = obj.testAnswerKey;
  const seenQuestionKeys = new Set<string>();
  const projectMap = new Map<string, StudioQuestion>();

  if (context?.project) {
    for (const q of context.project.questions) {
      projectMap.set(`${q.subject}||${q.section}||${q.que}`, q);
    }
  }

  if (cropper && typeof cropper === 'object') {
    const subjects = Object.entries(cropper);
    totalSubjects = subjects.length;

    if (totalSubjects === 0) {
      errors.push({
        severity: 'error',
        code: 'EMPTY_TEST',
        path: 'pdfCropperData',
        message: 'pdfCropperData contains no subjects or cropped questions.',
      });
    }

    for (const [subject, sectionsObj] of subjects) {
      if (!sectionsObj || typeof sectionsObj !== 'object') continue;
      for (const [section, questionsObj] of Object.entries(sectionsObj)) {
        totalSections++;
        if (section.includes(PDF2CBT_SEPARATOR)) {
          errors.push({
            severity: 'error',
            code: 'INVALID_SECTION_NAME',
            path: `pdfCropperData.${subject}.${section}`,
            message: `Section name cannot contain reserved separator "${PDF2CBT_SEPARATOR}".`,
          });
        }
        if (!questionsObj || typeof questionsObj !== 'object') continue;

        for (const [qKey, qData] of Object.entries(questionsObj)) {
          totalQuestions++;
          const keyId = `${subject}||${section}||${qKey}`;
          seenQuestionKeys.add(keyId);
          const qRef = `${section} Q.${qKey}`;

          if (String(qData.que) !== qKey) {
            errors.push({
              severity: 'error',
              code: 'QNUM_MISMATCH',
              path: `pdfCropperData.${subject}.${section}.${qKey}.que`,
              message: `Key "${qKey}" does not match inner que value ${qData.que}.`,
              questionRef: qRef,
            });
          }

          if ((qData.type === 'mcq' || qData.type === 'msq') && !qData.answerOptions) {
            warnings.push({
              severity: 'warning',
              code: 'MISSING_OPTIONS_COUNT',
              path: `pdfCropperData.${subject}.${section}.${qKey}.answerOptions`,
              message: `${qRef}: missing answerOptions; defaults to "4".`,
              questionRef: qRef,
            });
          }

          if (qData.type === 'msq' && qData.marks && qData.marks.pm === undefined) {
            warnings.push({
              severity: 'warning',
              code: 'MISSING_MSQ_PARTIAL',
              path: `pdfCropperData.${subject}.${section}.${qKey}.marks.pm`,
              message: `${qRef}: MSQ partial mark (pm) omitted; defaults to 0.`,
              questionRef: qRef,
            });
          }

          if (qData.marks && qData.marks.im > 0) {
            warnings.push({
              severity: 'warning',
              code: 'POSITIVE_NEGATIVE_MARK',
              path: `pdfCropperData.${subject}.${section}.${qKey}.marks.im`,
              message: `${qRef}: incorrect mark (im) is positive (${qData.marks.im}); pdf2cbt negates it during scoring.`,
              questionRef: qRef,
            });
          }

          const pdfDataArr = Array.isArray(qData.pdfData) ? qData.pdfData : [];
          pdfDataArr.forEach((_, idx) => {
            totalImagesExpected++;
            const filename = getCanonicalImageFilename(section, qKey, idx + 1);
            const blobMeta = context?.availableBlobsByFilename?.get(filename);
            const present = context?.availableBlobsByFilename ? Boolean(blobMeta) : true;
            if (present) totalImagesPresent++;
            assetMap.push({
              filename,
              subject,
              section,
              que: qData.que,
              partIndex: idx + 1,
              blobId: blobMeta?.blobId,
              present,
              size: blobMeta?.size,
            });
            if (context?.requireImages && !present) {
              errors.push({
                severity: 'error',
                code: 'MISSING_IMAGE_ASSET',
                path: `assets.${filename}`,
                message: `Missing cropped PNG asset "${filename}" for ${qRef}.`,
                questionRef: qRef,
              });
            }
          });

          const akItem = answerKey?.[subject]?.[section]?.[qKey];
          const studioQ = projectMap.get(keyId);

          if (!akItem || akItem.correctAnswer === null || akItem.correctAnswer === undefined) {
            manualReview.push({
              questionId: studioQ?.id,
              subject,
              section,
              que: qData.que,
              reason: 'Missing answer key — enter and verify before final scoring.',
            });
          } else {
            answerKeyCount++;
            if (akItem.type !== qData.type) {
              errors.push({
                severity: 'error',
                code: 'ANSWER_TYPE_MISMATCH',
                path: `testAnswerKey.${subject}.${section}.${qKey}.type`,
                message: `${qRef}: answer key type "${akItem.type}" differs from question type "${qData.type}".`,
                questionRef: qRef,
              });
            }
            const akIssue = validateSingleAnswerValue(
              akItem.correctAnswer,
              qData.type,
              qData.answerOptions,
            );
            if (akIssue) {
              errors.push({
                severity: 'error',
                code: 'INVALID_ANSWER_VALUE',
                path: `testAnswerKey.${subject}.${section}.${qKey}.correctAnswer`,
                message: `${qRef}: ${akIssue}`,
                questionRef: qRef,
              });
              manualReview.push({
                questionId: studioQ?.id,
                subject,
                section,
                que: qData.que,
                reason: akIssue,
              });
            } else if (studioQ) {
              if (studioQ.answerKey.verified) {
                verifiedAnswerCount++;
              } else {
                manualReview.push({
                  questionId: studioQ.id,
                  subject,
                  section,
                  que: qData.que,
                  reason: `Answer (${formatAnswerLabel(akItem.correctAnswer, qData.type)}) detected via ${studioQ.answerKey.source} — awaiting manual verification.`,
                });
              }
            }
          }

          if (studioQ?.needsManualReview) {
            manualReview.push({
              questionId: studioQ.id,
              subject,
              section,
              que: qData.que,
              reason: studioQ.reviewReason || 'Flagged for manual review.',
            });
          }
        }
      }
    }
  }

  // Detect orphan answer keys referencing nonexistent questions
  if (answerKey && typeof answerKey === 'object') {
    for (const [subject, sectionsObj] of Object.entries(answerKey)) {
      if (!sectionsObj || typeof sectionsObj !== 'object') continue;
      for (const [section, questionsObj] of Object.entries(sectionsObj)) {
        if (!questionsObj || typeof questionsObj !== 'object') continue;
        for (const qKey of Object.keys(questionsObj)) {
          if (!seenQuestionKeys.has(`${subject}||${section}||${qKey}`)) {
            warnings.push({
              severity: 'warning',
              code: 'ORPHAN_ANSWER_KEY',
              path: `testAnswerKey.${subject}.${section}.${qKey}`,
              message: `Answer key exists for ${section} Q.${qKey}, which is not in pdfCropperData.`,
              questionRef: `${section} Q.${qKey}`,
            });
          }
        }
      }
    }
  }

  // Check if source PDF hash exists when no images are required
  if (!context?.requireImages && context?.project?.sourcePdfBlobId && !obj.testConfig?.pdfFileHash) {
    warnings.push({
      severity: 'warning',
      code: 'MISSING_PDF_HASH',
      path: 'testConfig.pdfFileHash',
      message: 'pdfFileHash is empty; it will be calculated automatically during ZIP export.',
    });
  }

  return {
    valid: errors.length === 0,
    checkedAt: Date.now(),
    totalSubjects,
    totalSections,
    totalQuestions,
    totalImagesExpected,
    totalImagesPresent,
    answerKeyCount,
    verifiedAnswerCount,
    errors,
    warnings,
    manualReview,
    assetMap,
  };
}

export function validateSingleAnswerValue(
  answer: QuestionAnswer,
  type: QuestionType,
  answerOptions?: string,
): string | null {
  if (answer === null || answer === undefined) return null;
  if (answer === 'BONUS' || answer === 'DROPPED') return null;
  const { rows, cols } = getOptionCount(answerOptions);

  if (type === 'mcq') {
    if (typeof answer === 'number') {
      if (!Number.isInteger(answer) || answer < 1 || answer > rows) {
        return `MCQ option ${answer} out of range 1..${rows}.`;
      }
      return null;
    }
    if (Array.isArray(answer)) {
      if (answer.length === 0) return 'MCQ option array cannot be empty.';
      for (const n of answer) {
        if (!Number.isInteger(n) || n < 1 || n > rows) {
          return `MCQ option ${n} out of range 1..${rows}.`;
        }
      }
      return null;
    }
    return `MCQ correctAnswer must be an integer (1..${rows}) or integer array.`;
  }

  if (type === 'msq') {
    if (!Array.isArray(answer) || answer.length === 0) {
      return `MSQ correctAnswer must be a non-empty array of integers (1..${rows}).`;
    }
    for (const n of answer) {
      if (!Number.isInteger(n) || n < 1 || n > rows) {
        return `MSQ option ${n} out of range 1..${rows}.`;
      }
    }
    return null;
  }

  if (type === 'nat') {
    if (typeof answer !== 'string' || !answer.trim()) {
      return 'NAT correctAnswer must be a numeric string (e.g. "20" or "1.4 TO 1.6").';
    }
    const { error } = parseAnswerStringForType(answer, 'nat');
    return error ?? null;
  }

  if (type === 'msm') {
    if (!answer || typeof answer !== 'object' || Array.isArray(answer)) {
      return 'MSM correctAnswer must be an object mapping row keys to column number arrays.';
    }
    for (const [rKey, colArr] of Object.entries(answer)) {
      const r = Number(rKey);
      if (!Number.isInteger(r) || r < 1 || r > rows) return `MSM row ${rKey} out of range 1..${rows}.`;
      if (!Array.isArray(colArr)) return `MSM row ${rKey} must map to an array of columns.`;
      for (const c of colArr) {
        if (!Number.isInteger(c) || c < 1 || c > cols) return `MSM column ${c} out of range 1..${cols}.`;
      }
    }
    return null;
  }

  return null;
}

// Compute diffs before overwriting any manually edited answer
export function mergeCanonicalJsonIntoProject(
  project: StudioProject,
  incoming: PdfCropperJsonOutput,
  options: { allowOverwriteManualAnswers?: boolean } = {},
): {
  updatedProject: StudioProject;
  protectedManualCount: number;
  appliedQuestionCount: number;
} {
  const { allowOverwriteManualAnswers = false } = options;
  const existingByKey = new Map<string, StudioQuestion>();
  const existingByQue = new Map<number, StudioQuestion>();
  for (const q of project.questions) {
    existingByKey.set(`${q.subject}||${q.section}||${q.que}`, q);
    if (!existingByQue.has(q.que)) existingByQue.set(q.que, q);
  }

  const nextQuestions: StudioQuestion[] = [];
  const subjectSet = new Set<string>(project.subjects);
  const sectionMap = new Map<string, { subject: string; section: string; optionalQuestions: number }>();
  for (const s of project.sections) {
    sectionMap.set(`${s.subject}||${s.section}`, { ...s });
  }

  let protectedManualCount = 0;
  let order = 0;
  const now = Date.now();

  for (const [subject, sectionsObj] of Object.entries(incoming.pdfCropperData)) {
    subjectSet.add(subject);
    for (const [section, questionsObj] of Object.entries(sectionsObj)) {
      const optQ = incoming.testConfig.additionalData?.[subject]?.sections?.[section]?.optionalQuestions ?? 0;
      sectionMap.set(`${subject}||${section}`, { subject, section, optionalQuestions: optQ });

      for (const qData of Object.values(questionsObj)) {
        const existing =
          existingByKey.get(`${subject}||${section}||${qData.que}`) ?? existingByQue.get(qData.que);
        const incomingAk = incoming.testAnswerKey?.[subject]?.[section]?.[String(qData.que)];

        const parts = qData.pdfData.map((coords, idx) => {
          const prevPart = existing?.parts[idx];
          return {
            id: prevPart?.id ?? crypto.randomUUID(),
            blobId: prevPart?.blobId ?? '',
            coords: { ...coords },
            role: prevPart?.role ?? (idx === 0 ? 'stem' : 'diagram'),
            optionIndex: prevPart?.optionIndex,
            width: prevPart?.width ?? Math.max(1, Math.round(coords.x2 - coords.x1)),
            height: prevPart?.height ?? Math.max(1, Math.round(coords.y2 - coords.y1)),
            rotation: prevPart?.rotation ?? 0,
          };
        });

        let nextAnswerKey = existing?.answerKey ?? {
          correctAnswer: null,
          detectedAnswer: null,
          verified: false,
          manuallyEdited: false,
          source: 'none' as const,
          updatedAt: now,
        };

        if (incomingAk !== undefined) {
          const incomingVal = incomingAk.correctAnswer ?? null;
          const isDifferent = !answersAreEqual(incomingVal, nextAnswerKey.correctAnswer);
          if (isDifferent) {
            if (nextAnswerKey.manuallyEdited && !allowOverwriteManualAnswers) {
              protectedManualCount++;
              nextAnswerKey = {
                ...nextAnswerKey,
                detectedAnswer: incomingVal,
                note: 'Manual answer preserved; incoming JSON differed.',
              };
            } else {
              nextAnswerKey = {
                correctAnswer: incomingVal,
                detectedAnswer: incomingVal,
                verified: false, // require explicit confirmation after JSON edit/import
                manuallyEdited: allowOverwriteManualAnswers,
                source: 'manual',
                updatedAt: now,
              };
            }
          }
        }

        const primary = (qData.answerOptionsCounterType?.primary ??
          existing?.counterPrimary ??
          'upper-latin') as AnswerOptionsCounterType;
        const secondary = (qData.answerOptionsCounterType?.secondary ??
          existing?.counterSecondary ??
          'upper-pqrs') as AnswerOptionsCounterType;

        nextQuestions.push({
          id: existing?.id ?? crypto.randomUUID(),
          order: order++,
          que: qData.que,
          subject,
          section,
          type: qData.type,
          answerOptions:
            qData.type === 'nat'
              ? ''
              : qData.answerOptions || existing?.answerOptions || (qData.type === 'msm' ? '4x4' : '4'),
          counterPrimary: primary,
          counterSecondary: secondary,
          marks: {
            cm: qData.marks.cm,
            pm: qData.marks.pm ?? 0,
            im: qData.marks.im,
          },
          parts,
          answerKey: nextAnswerKey,
          difficulty: existing?.difficulty,
          topic: existing?.topic,
          explanation: existing?.explanation,
          needsManualReview: incomingAk?.correctAnswer === null || existing?.needsManualReview,
          reviewReason: existing?.reviewReason,
        });
      }
    }
  }

  return {
    updatedProject: {
      ...project,
      pdfFileHash: incoming.testConfig.pdfFileHash ?? project.pdfFileHash,
      subjects: Array.from(subjectSet),
      sections: Array.from(sectionMap.values()),
      questions: nextQuestions,
      lastJsonEditedAt: now,
      updatedAt: now,
    },
    protectedManualCount,
    appliedQuestionCount: nextQuestions.length,
  };
}
