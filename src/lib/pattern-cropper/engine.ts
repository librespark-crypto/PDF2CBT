// =============================================================================
// Pattern Based Auto-crop Engine
// -----------------------------------------------------------------------------
// Turns a PatternModeConfig (100% compatible with TheMoonVyy/pdf2cbt) into
// crop regions, then converts them into the app's existing crop data structure
// (StudioQuestion with parts[].coords) so "Finish Cropping" and ZIP export keep
// working unchanged.
//
// Matching model (faithful to the reference; coordinates use the app's top-left
// viewport space so the resulting regions can be consumed directly by pdf.js):
//   - A subject starts where its `start` pattern matches (within pages + area).
//   - Within a subject, a section starts where its `pattern` matches.
//   - Within a section, each column defines a question `start` pattern. A match
//     begins a new question (auto-filled Subject / Section / Question Number /
//     Question Type from the config). The question runs until the next start
//     match, the column's `end` pattern, or the column's bottom limit.
//   - Same Subject + Section + Question Number across pages/columns => ONE
//     question with multiple regions (merged).
//   - Left/right margins come from the column's `crop.exactlyTo`; top/bottom are
//     clamped to `crop.within`, with an optional `offsetBy`.
//
// Runs in chunks (page-by-page with yields) so the phone UI never freezes.
// =============================================================================

import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PatternModeConfig, PatternModeSubjectConfig } from './schema';
import {
  compileQuestionStart,
  compileTextOrRegex,
  extractPatternModeConfig,
  parsePageSpec,
  resolveCoord,
  type CompiledPattern,
} from './schema';
import { extractPageText, type ExtractedLine, type ExtractedPage } from './extract';
import type {
  QuestionType,
  StudioProject,
  StudioQuestion,
  CropPartRole,
  PdfCropperCoords,
} from '../pdf2cbt/types';

const SEPARATOR = '__--__';
const MIN_REGION_PT = 8;

export type PatternCropProgress = {
  page: number;
  totalPages: number;
  stage: 'extract' | 'match' | 'render' | 'done';
  message: string;
};

export type PatternCropStats = {
  pagesProcessed: number;
  questionsDetected: number;
  warnings: string[];
};

export type PatternCropResult = {
  questions: StudioQuestion[];
  stats: PatternCropStats;
};

// -----------------------------------------------------------------------------
// Runtime (precompiled) config structures
// -----------------------------------------------------------------------------

type CompiledAreaPattern = {
  regex: RegExp;
  isGlobal: boolean;
};

type CompiledColumn = {
  startCompiled: CompiledPattern;
  endCompiled: CompiledAreaPattern | null;
  searchInArea: { l: string; r: string; t: string; b: string };
  within: { t: string; b: string };
  exactlyTo: { l: string | null; r: string | null };
  offsetBy: { l: number; r: number; t: number; b: number };
};

type CompiledQuestions = {
  pagesSet: Set<number>;
  details: PatternModeConfig['subjects'][string] extends infer _ ? any : never;
  columns: CompiledColumn[];
  nextQNumMustBeOneNumGreater: boolean;
  whenDuplicate: 'ignore' | 'merge' | 'replace';
  splitBy: Set<'pages' | 'columns'>;
  bottomUsesText: boolean;
  topLookUp: { by: number; chainBy: number; usesText: boolean } | null;
};

type CompiledSection = {
  name: string;
  pattern: CompiledAreaPattern;
  pagesSet: Set<number>;
  area: { l: string; r: string; t: string; b: string };
  questions: CompiledQuestions;
};

type CompiledSubject = {
  name: string;
  start: CompiledAreaPattern;
  startPagesSet: Set<number>;
  startArea: { l: string; r: string; t: string; b: string };
  end: CompiledAreaPattern | null;
  endPagesSet: Set<number> | null;
  endArea: { l: string; r: string; t: string; b: string } | null;
  hasSections: boolean;
  sections: CompiledSection[];
  // for subjects without sections
  questions: CompiledQuestions | null;
};

type RuntimeConfig = {
  subjects: CompiledSubject[];
};

function nonGlobal(re: RegExp): RegExp {
  return new RegExp(re.source, re.flags.replace('g', ''));
}

function compileQuestions(q: any, totalPages: number): CompiledQuestions {
  const oqn = q.obtainedQuestionNum ?? {};
  const merge = q.mergeQuestions ?? {};
  return {
    pagesSet: parsePageSpec(q.pages, totalPages),
    details: q.details,
    columns: (q.columns as any[]).map((col) => ({
      startCompiled: compileQuestionStart(col.start),
      endCompiled: col.end
        ? { regex: compileTextOrRegex(col.end.pattern), isGlobal: false }
        : null,
      searchInArea: col.start.searchIn,
      within: col.crop.within,
      exactlyTo: col.crop.exactlyTo,
      offsetBy: col.crop.offsetBy ?? { l: 0, r: 0, t: 0, b: 0 },
    })),
    nextQNumMustBeOneNumGreater: oqn.nextQNumMustBeOneNumGreater !== false,
    whenDuplicate: (oqn.whenDuplicate as any) ?? 'ignore',
    splitBy: new Set((merge.splitBy as ('pages' | 'columns')[]) ?? []),
    bottomUsesText: (q.forBottomCoordinateUseBottom as string[] | undefined)?.includes('text') ?? false,
    topLookUp: q.forTopCoordinateLookUp
      ? {
          by: q.forTopCoordinateLookUp.by,
          chainBy: q.forTopCoordinateLookUp.chainBy ?? 0,
          usesText: (q.forTopCoordinateLookUp.for as string[]).includes('text'),
        }
      : null,
  };
}

function compileSubject(
  name: string,
  subject: PatternModeSubjectConfig,
  totalPages: number,
): CompiledSubject {
  const anySub = subject as any;
  const hasSections = !!(anySub.sections && Object.keys(anySub.sections).length > 0);
  const sections: CompiledSection[] = hasSections
    ? Object.entries<any>(anySub.sections).map(([secName, sec]) => ({
        name: secName,
        pattern: { regex: compileTextOrRegex(sec.pattern), isGlobal: false },
        pagesSet: parsePageSpec(sec.searchIn?.pages, totalPages),
        area: sec.searchIn?.area ?? { l: '0', r: '100%', t: '0', b: '100%' },
        questions: compileQuestions(sec.questions, totalPages),
      }))
    : [];
  return {
    name,
    start: { regex: compileTextOrRegex(anySub.start.pattern), isGlobal: false },
    startPagesSet: parsePageSpec(anySub.start.searchIn?.pages, totalPages),
    startArea: anySub.start.searchIn?.area ?? { l: '0', r: '100%', t: '0', b: '100%' },
    end: anySub.end ? { regex: compileTextOrRegex(anySub.end.pattern), isGlobal: false } : null,
    endPagesSet: anySub.end ? parsePageSpec(anySub.end.searchIn?.pages, totalPages) : null,
    endArea: anySub.end?.searchIn?.area ?? null,
    hasSections,
    sections,
    questions: hasSections ? null : compileQuestions(anySub.questions, totalPages),
  };
}

function buildRuntime(config: PatternModeConfig, totalPages: number): RuntimeConfig {
  return {
    subjects: Object.entries(config.subjects).map(([name, sub]) =>
      compileSubject(name, sub, totalPages),
    ),
  };
}

// -----------------------------------------------------------------------------
// Matching helpers
// -----------------------------------------------------------------------------

function resolveArea(
  area: { l: string; r: string; t: string; b: string },
  w: number,
  h: number,
) {
  return {
    l: resolveCoord(area.l, w),
    r: resolveCoord(area.r, w),
    t: resolveCoord(area.t, h),
    b: resolveCoord(area.b, h),
  };
}

function lineInArea(
  line: ExtractedLine,
  area: { l: number; r: number; t: number; b: number },
): boolean {
  // app coordinates: t = top (small), b = bottom (large)
  return (
    line.r >= area.l &&
    line.l <= area.r &&
    line.b >= area.t &&
    line.t <= area.b
  );
}

function resolveVertical(within: { t: string; b: string }, h: number) {
  return { l: 0, r: Number.MAX_SAFE_INTEGER, t: resolveCoord(within.t, h), b: resolveCoord(within.b, h) };
}

function patternMatches(line: ExtractedLine, p: CompiledAreaPattern, area: { l: number; r: number; t: number; b: number }): boolean {
  if (!lineInArea(line, area)) return false;
  const re = nonGlobal(p.regex);
  re.lastIndex = 0;
  return re.test(line.text);
}

type StartMatch = { qNum: number; charLeft: number; lineTop: number } | null;

function matchQuestionStart(line: ExtractedLine, compiled: CompiledPattern): StartMatch {
  const re = compiled.regex;
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line.text)) !== null) {
    let qNum: number;
    const cap = m[1];
    if (cap !== undefined && cap !== '') {
      qNum = parseInt(cap, 10);
    } else {
      const dig = m[0].match(/\d+/);
      qNum = dig ? parseInt(dig[0], 10) : NaN;
    }
    const rawNumber = cap ?? m[0].match(/\\d+/)?.[0] ?? '';
    const inRange =
      compiled.min === undefined ||
      compiled.max === undefined ||
      (!Number.isNaN(qNum) &&
        qNum >= compiled.min &&
        qNum <= compiled.max &&
        (compiled.isLeadingZeroesOptional || rawNumber.length <= 1 || !rawNumber.startsWith('0')));
    if (!inRange) {
      if (m.index === re.lastIndex) re.lastIndex++;
      continue;
    }
    const ch = line.charIndexMap[m.index];
    return {
      qNum,
      charLeft: ch ? ch.l : line.l,
      lineTop: line.t,
    };
  }
  return null;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function lookUpTextTop(
  page: ExtractedPage,
  beforeLine: number,
  initialTop: number,
  area: { l: number; r: number; t: number; b: number },
  lookup: { by: number; chainBy: number },
): number {
  let top = initialTop;
  let cursor = beforeLine;
  let step = lookup.by;
  for (let chain = 0; chain < 100 && step > 0; chain++) {
    const upper = Math.max(0, top - step);
    let foundIndex = -1;
    let foundTop = top;
    for (let i = cursor - 1; i >= 0; i--) {
      const line = page.lines[i];
      if (line.b < upper) break;
      if (line.t >= top || line.b < upper || !line.text.trim()) continue;
      if (lineInArea(line, area) && line.t < foundTop) {
        foundTop = line.t;
        foundIndex = i;
      }
    }
    if (foundIndex < 0 || foundTop >= top) break;
    top = foundTop;
    cursor = foundIndex;
    step = lookup.chainBy;
  }
  return top;
}

type LineCtx = { subject: string | null; section: string | null };

// Determine which subject/section is active at each line (global to the page).
function detectLineContext(
  page: ExtractedPage,
  runtime: RuntimeConfig,
  pageNum: number,
  initial: LineCtx = { subject: null, section: null },
): LineCtx[] {
  const lineContext: LineCtx[] = new Array(page.lines.length);
  const remainingSubjects = [...runtime.subjects];
  let curSubject: CompiledSubject | null =
    runtime.subjects.find((s) => s.name === initial.subject) ?? null;
  let curSectionName: string | null = initial.section;

  for (let li = 0; li < page.lines.length; li++) {
    const line = page.lines[li];
    for (let si = 0; si < remainingSubjects.length; si++) {
      const sub = remainingSubjects[si];
      if (
        sub.startPagesSet.has(pageNum) &&
        patternMatches(line, sub.start, resolveArea(sub.startArea, page.w, page.h))
      ) {
        curSubject = sub;
        curSectionName = null;
        remainingSubjects.splice(si, 1);
        break;
      }
    }
    if (
      curSubject?.end &&
      curSubject.endPagesSet?.has(pageNum) &&
      patternMatches(line, curSubject.end, resolveArea(curSubject.endArea!, page.w, page.h))
    ) {
      curSubject = null;
      curSectionName = null;
    }
    if (curSubject?.hasSections && curSubject.sections.length > 0) {
      for (const sec of curSubject.sections) {
        if (
          sec.pagesSet.has(pageNum) &&
          patternMatches(line, sec.pattern, resolveArea(sec.area, page.w, page.h))
        ) {
          curSectionName = sec.name;
          break;
        }
      }
    }
    lineContext[li] = { subject: curSubject?.name ?? null, section: curSectionName };
  }
  return lineContext;
}

// -----------------------------------------------------------------------------
// Region accumulation
// -----------------------------------------------------------------------------

type PendingQuestion = {
  key: string;
  subject: string;
  section: string;
  que: number;
  details: any;
  top: number;
  leftChar: number;
  within: { t: number; b: number };
  exactlyTo: { l: number | null; r: number | null };
  offset: { l: number; r: number; t: number; b: number };
  searchArea: { l: number; r: number; t: number; b: number };
  bottomUsesText: boolean;
};

type AccumulatedQuestion = {
  subject: string;
  section: string;
  que: number;
  details: any;
  regions: PdfCropperCoords[];
};

export async function yieldToMain(ms = 0): Promise<void> {
  if (typeof window === 'undefined') return;
  await new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame !== 'undefined') requestAnimationFrame(() => resolve());
    else setTimeout(resolve, ms || 0);
  });
}

async function runPatternCropWithExtractor(
  rawConfig: unknown,
  totalPages: number,
  extractPage: (pageNumber: number) => Promise<ExtractedPage>,
  opts: {
    rotation?: number;
    onProgress?: (p: PatternCropProgress) => void;
  } = {},
): Promise<PatternCropResult> {
  const rotation = opts.rotation ?? 0;
  const config = extractPatternModeConfig(rawConfig);
  const runtime = buildRuntime(config, totalPages);
  const ignoredPatterns = (config.settings.linesToIgnore ?? []).map((p) =>
    nonGlobal(compileTextOrRegex(p)),
  );
  const warnings: string[] = [];
  const warned = new Set<string>();
  const warnOnce = (message: string) => {
    if (!warned.has(message)) {
      warned.add(message);
      warnings.push(message);
    }
  };
  for (const subject of Object.values(config.subjects)) {
    const subjectConfig = subject as any;
    const questionConfigs = subjectConfig.sections
      ? Object.values<any>(subjectConfig.sections).map((section) => section.questions)
      : [subjectConfig.questions];
    for (const questions of questionConfigs) {
      if (!questions) continue;
      if (questions.paragraphQuestions) {
        warnOnce('Paragraph/table shared-question patterns are not supported yet; those shared regions were skipped.');
      }
      const needsGraphics =
        (questions.forBottomCoordinateUseBottom ?? []).some((kind: string) => kind !== 'text') ||
        (questions.forTopCoordinateLookUp?.for ?? []).some((kind: string) => kind !== 'text');
      if (needsGraphics) {
        warnOnce('This PDF.js text-only engine cannot inspect image/vector boundaries; configured image/vector crop hints were ignored.');
      }
    }
  }

  const questionMap = new Map<string, AccumulatedQuestion>();
  const lastQNumBySection = new Map<string, number>();
  const crossPageCarry = new Map<string, PendingQuestion>();
  let previousPageContext: LineCtx = { subject: null, section: null };

  const getQuestion = (key: string, subject: string, section: string, que: number, details: any) => {
    let q = questionMap.get(key);
    if (!q) {
      q = { subject, section, que, details, regions: [] };
      questionMap.set(key, q);
    }
    return q;
  };

  const closeQuestion = (
    open: PendingQuestion,
    closeTop: number,
    page: ExtractedPage,
  ) => {
    const within = open.within;
    const leftX = open.exactlyTo.l == null ? open.leftChar : open.exactlyTo.l;
    const rightX = open.exactlyTo.r == null ? page.w : open.exactlyTo.r;

    let y1 = Math.max(within.t, open.top) + open.offset.t;
    const lastTextLine = open.bottomUsesText
      ? page.lines
          .filter(
            (line) =>
              lineInArea(line, open.searchArea) &&
              line.t >= open.top &&
              line.b <= closeTop &&
              line.text.trim().length > 0,
          )
          .at(-1)
      : undefined;
    let y2 = Math.min(within.b, lastTextLine?.b ?? closeTop) + open.offset.b;
    let x1 = leftX + open.offset.l;
    let x2 = rightX + open.offset.r;

    x1 = clamp(x1, 0, page.w);
    x2 = clamp(x2, 0, page.w);
    y1 = clamp(y1, 0, page.h);
    y2 = clamp(y2, 0, page.h);

    if (x2 - x1 < MIN_REGION_PT || y2 - y1 < MIN_REGION_PT) return;

    const q = getQuestion(open.key, open.subject, open.section, open.que, open.details);
    q.regions.push({ page: page.num, x1, y1, x2, y2 });
  };

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    opts.onProgress?.({
      page: pageNum,
      totalPages,
      stage: 'extract',
      message: `Reading page ${pageNum}/${totalPages}…`,
    });
    const extracted = await extractPage(pageNum);
    const page: ExtractedPage = {
      ...extracted,
      lines: extracted.lines.filter((line) => {
        if (ignoredPatterns.some((pattern) => pattern.test(line.text))) return false;
        if (!config.settings.ignoreElementsGoingOutsidePage) return true;
        return line.chars.every(
          (ch) => ch.l >= 0 && ch.t >= 0 && ch.r <= extracted.w && ch.b <= extracted.h,
        );
      }),
    };
    await yieldToMain();

    opts.onProgress?.({
      page: pageNum,
      totalPages,
      stage: 'match',
      message: `Matching patterns on page ${pageNum}/${totalPages}…`,
    });

    // 1) Determine active subject/section for each line (global to the page).
    const lineContext = detectLineContext(page, runtime, pageNum, previousPageContext);
    if (lineContext.length > 0) {
      previousPageContext = lineContext[lineContext.length - 1];
      const activeKeys = new Set(
        lineContext
          .filter((ctx) => ctx.subject)
          .map((ctx) => `${ctx.subject}${SEPARATOR}${ctx.section ?? ctx.subject}`),
      );
      for (const key of crossPageCarry.keys()) {
        if (!activeKeys.has(key)) crossPageCarry.delete(key);
      }
    }

    // 2) Per-column question scanning. A configured splitBy `pages` continuation
    //    is resumed by section on the next page and emitted as another region.
    const subjectsOnPage = new Set(
      lineContext.filter((c) => c.subject).map((c) => c.subject as string),
    );

    for (const subjName of subjectsOnPage) {
      const subj = runtime.subjects.find((s) => s.name === subjName);
      if (!subj) continue;

      // We process columns for each section (or the subject's own questions).
      const processQuestionsFor = (
        questions: CompiledQuestions,
        sectionName: string | null,
      ) => {
        const sectionKey = `${subj.name}${SEPARATOR}${sectionName ?? subj.name}`;
        let open: PendingQuestion | null = crossPageCarry.get(sectionKey) ?? null;
        crossPageCarry.delete(sectionKey);
        if (open) open = { ...open, top: open.within.t };

        for (let colIndex = 0; colIndex < questions.columns.length; colIndex++) {
          const colCfg = questions.columns[colIndex];
          const colArea = resolveArea(colCfg.searchInArea, page.w, page.h);
          const within = resolveVertical(colCfg.within, page.h);
          const exactlyTo = {
            l: colCfg.exactlyTo.l == null ? null : resolveCoord(colCfg.exactlyTo.l, page.w),
            r: colCfg.exactlyTo.r == null ? null : resolveCoord(colCfg.exactlyTo.r, page.w),
          };
          const offset = colCfg.offsetBy;
          const mergeColumns = questions.splitBy.has('columns');

          for (let li = 0; li < page.lines.length; li++) {
            const ctx = lineContext[li];
            if (!ctx.subject || ctx.subject !== subj.name) continue;
            if (sectionName !== null && ctx.section !== sectionName) continue;
            if (!questions.pagesSet.has(pageNum)) continue;
            const line = page.lines[li];
            if (!lineInArea(line, colArea)) continue;

            // column end pattern
            if (colCfg.endCompiled && open) {
              if (patternMatches(line, colCfg.endCompiled, colArea)) {
                closeQuestion(open, line.t, page);
                open = null;
                continue;
              }
            }

            const m = matchQuestionStart(line, colCfg.startCompiled);
            if (m) {
              const seqKey = sectionKey;
              if (
                questions.nextQNumMustBeOneNumGreater &&
                lastQNumBySection.has(seqKey) &&
                m.qNum !== lastQNumBySection.get(seqKey)! + 1
              ) {
                continue;
              }
              if (open) {
                closeQuestion(open, m.lineTop, page);
                open = null;
              }
              const key = `${seqKey}${SEPARATOR}${m.qNum}`;
              const existing = questionMap.get(key);
              if (existing) {
                if (questions.whenDuplicate === 'ignore') continue;
                if (questions.whenDuplicate === 'replace') existing.regions = [];
                // 'merge' falls through and appends another region to the same key.
              }
              const startTop = questions.topLookUp?.usesText
                ? lookUpTextTop(page, li, m.lineTop, colArea, questions.topLookUp)
                : m.lineTop;
              open = {
                key,
                subject: subj.name,
                section: sectionName ?? subj.name,
                que: m.qNum,
                details: questions.details,
                top: startTop,
                leftChar: m.charLeft,
                within,
                exactlyTo,
                offset,
                searchArea: colArea,
                bottomUsesText: questions.bottomUsesText,
              };
              lastQNumBySection.set(seqKey, m.qNum);
            }
          }

          // column end
          if (open) {
            closeQuestion(open, within.b, page);
            if (mergeColumns && colIndex < questions.columns.length - 1) {
              // Start a distinct region at the next column while retaining the
              // same question identity for the resulting multi-region question.
              const next = questions.columns[colIndex + 1];
              const nextWithin = resolveVertical(next.within, page.h);
              const nextArea = resolveArea(next.searchInArea, page.w, page.h);
              open = {
                ...open,
                top: nextWithin.t,
                leftChar: nextArea.l,
                within: nextWithin,
                exactlyTo: {
                  l: next.exactlyTo.l == null ? null : resolveCoord(next.exactlyTo.l, page.w),
                  r: next.exactlyTo.r == null ? null : resolveCoord(next.exactlyTo.r, page.w),
                },
                offset: next.offsetBy,
                searchArea: nextArea,
                bottomUsesText: questions.bottomUsesText,
              };
            } else if (questions.splitBy.has('pages')) {
              // Preserve the open question identity; the next page contributes a
              // second region from its configured top boundary to the next start.
              open = { ...open, top: within.t, within };
            } else {
              open = null;
            }
          }
        }
        if (open && questions.splitBy.has('pages')) {
          crossPageCarry.set(sectionKey, open);
        }
      };

      if (subj.hasSections) {
        for (const sec of subj.sections) {
          if (sec.pagesSet.has(pageNum)) {
            processQuestionsFor(sec.questions, sec.name);
          }
        }
      } else if (subj.questions) {
        if (subj.questions.pagesSet.has(pageNum)) {
          processQuestionsFor(subj.questions, null);
        }
      }
    }

    await yieldToMain();
  }

  // 4) Convert accumulated regions into StudioQuestions.
  const questions: StudioQuestion[] = [];
  const now = Date.now();
  const keys = Array.from(questionMap.keys()).sort((a, b) => {
    const [sa, sea, qa] = a.split(SEPARATOR);
    const [sb, seb, qb] = b.split(SEPARATOR);
    if (sa !== sb) return sa < sb ? -1 : 1;
    if (sea !== seb) return sea < seb ? -1 : 1;
    return Number(qa) - Number(qb);
  });

  for (const key of keys) {
    const acc = questionMap.get(key)!;
    if (acc.regions.length === 0) continue;
    const regions = [...acc.regions].sort((a, b) => a.page - b.page || a.y1 - b.y1);
    const details = acc.details;
    const type = (details.type as QuestionType) ?? 'mcq';
    const answerOptions =
      type === 'nat'
        ? ''
        : details.answerOptions || (type === 'msm' ? '4x4' : '4');
    const primary = details.answerOptionsCounterType?.primary || 'upper-latin';
    const secondary = details.answerOptionsCounterType?.secondary || 'upper-pqrs';
    const parts = regions.map((coords, idx) => ({
      id: crypto.randomUUID(),
      blobId: '',
      coords,
      role: (idx === 0 ? 'stem' : 'diagram') as CropPartRole,
      width: Math.max(1, Math.round(coords.x2 - coords.x1)),
      height: Math.max(1, Math.round(coords.y2 - coords.y1)),
      rotation,
    }));
    questions.push({
      id: crypto.randomUUID(),
      order: 0,
      que: acc.que,
      subject: acc.subject,
      section: acc.section,
      type,
      answerOptions,
      counterPrimary: primary as StudioQuestion['counterPrimary'],
      counterSecondary: secondary as StudioQuestion['counterSecondary'],
      marks: {
        cm: details.marks?.cm ?? 4,
        pm: type === 'msq' ? details.marks?.pm ?? 0 : 0,
        im: details.marks?.im ?? -1,
      },
      parts,
      answerKey: {
        correctAnswer: null,
        detectedAnswer: null,
        verified: false,
        manuallyEdited: false,
        source: 'none',
        updatedAt: now,
      },
      needsManualReview: false,
    });
  }

  return {
    questions,
    stats: {
      pagesProcessed: totalPages,
      questionsDetected: questions.length,
      warnings,
    },
  };
}

export function runPatternCrop(
  rawConfig: unknown,
  pdf: PDFDocumentProxy,
  opts: {
    rotation?: number;
    onProgress?: (p: PatternCropProgress) => void;
  } = {},
): Promise<PatternCropResult> {
  const config = extractPatternModeConfig(rawConfig);
  return runPatternCropWithExtractor(
    config,
    pdf.numPages,
    (pageNumber) =>
      extractPageText(
        pdf,
        pageNumber,
        opts.rotation ?? 0,
        config.settings.yCoordinateGroupingRangeForLine,
      ),
    opts,
  );
}

// Pure extraction-injected entry point used for deterministic fixtures and tests.
export function runPatternCropOnPages(
  rawConfig: unknown,
  pages: ExtractedPage[],
  opts: { rotation?: number; onProgress?: (p: PatternCropProgress) => void } = {},
): Promise<PatternCropResult> {
  const byNumber = new Map(pages.map((page) => [page.num, page]));
  return runPatternCropWithExtractor(rawConfig, pages.length, async (pageNumber) => {
    const page = byNumber.get(pageNumber);
    if (!page) throw new Error(`Missing extracted page ${pageNumber}`);
    return page;
  }, opts);
}

export type PreviewMatch = {
  subject: string;
  section: string;
  que: number;
  topY: number;
};

// Lightweight single-page preview: returns the matched subject/section headers and
// the detected question numbers (so the user can verify a config before running
// the full cropper).
export async function previewPatternMatches(
  rawConfig: unknown,
  pdf: PDFDocumentProxy,
  pageNumber: number,
  rotation = 0,
): Promise<{ subjects: string[]; matches: PreviewMatch[] }> {
  const config = extractPatternModeConfig(rawConfig);
  const runtime = buildRuntime(config, pdf.numPages);
  const page = await extractPageText(
    pdf,
    pageNumber,
    rotation,
    config.settings.yCoordinateGroupingRangeForLine,
  );
  const lineContext = detectLineContext(page, runtime, pageNumber);

  const subjectsFound = Array.from(
    new Set(lineContext.filter((c) => c.subject).map((c) => c.subject as string)),
  );

  const matches: PreviewMatch[] = [];
  const seen = new Set<string>();

  for (const subj of runtime.subjects) {
    const runFor = (questions: CompiledQuestions, sectionName: string | null) => {
      for (const colCfg of questions.columns) {
        const colArea = resolveArea(colCfg.searchInArea, page.w, page.h);
        for (let li = 0; li < page.lines.length; li++) {
          const ctx = lineContext[li];
          if (!ctx.subject || ctx.subject !== subj.name) continue;
          if (sectionName !== null && ctx.section !== sectionName) continue;
          if (!questions.pagesSet.has(pageNumber)) continue;
          const line = page.lines[li];
          if (!lineInArea(line, colArea)) continue;
          const m = matchQuestionStart(line, colCfg.startCompiled);
          if (m) {
            const key = `${subj.name}${SEPARATOR}${sectionName ?? subj.name}${SEPARATOR}${m.qNum}`;
            if (seen.has(key)) continue;
            seen.add(key);
            matches.push({
              subject: subj.name,
              section: sectionName ?? subj.name,
              que: m.qNum,
              topY: m.lineTop,
            });
          }
        }
      }
    };

    if (subj.hasSections) {
      for (const sec of subj.sections) {
        if (sec.pagesSet.has(pageNumber)) runFor(sec.questions, sec.name);
      }
    } else if (subj.questions) {
      if (subj.questions.pagesSet.has(pageNumber)) runFor(subj.questions, null);
    }
  }

  matches.sort((a, b) =>
    a.subject === b.subject
      ? a.section === b.section
        ? a.que - b.que
        : a.section.localeCompare(b.section)
      : a.subject.localeCompare(b.subject),
  );

  return { subjects: subjectsFound, matches };
}

// -----------------------------------------------------------------------------
// Merge pattern results into an existing StudioProject (idempotent re-runs).
// -----------------------------------------------------------------------------

export function mergePatternQuestionsIntoProject(
  project: StudioProject,
  detected: StudioQuestion[],
): StudioProject {
  const existingByKey = new Map<string, StudioQuestion>();
  for (const q of project.questions) {
    existingByKey.set(`${q.subject}${SEPARATOR}${q.section}${SEPARATOR}${q.que}`, q);
  }

  const subjectSet = new Set(project.subjects);
  const sectionMap = new Map<string, { subject: string; section: string; optionalQuestions: number }>();
  for (const s of project.sections) sectionMap.set(`${s.subject}${SEPARATOR}${s.section}`, { ...s });

  let order = project.questions.length;
  const nextQuestions: StudioQuestion[] = [...project.questions];

  for (const dq of detected) {
    subjectSet.add(dq.subject);
    const secKey = `${dq.subject}${SEPARATOR}${dq.section}`;
    if (!sectionMap.has(secKey)) {
      sectionMap.set(secKey, { subject: dq.subject, section: dq.section, optionalQuestions: 0 });
    }
    const key = `${dq.subject}${SEPARATOR}${dq.section}${SEPARATOR}${dq.que}`;
    const existing = existingByKey.get(key);
    if (existing) {
      // Preserve id + manual answer edits; refresh geometry/details from detection.
      nextQuestions[nextQuestions.indexOf(existing)] = {
        ...existing,
        parts: dq.parts,
        type: dq.type,
        answerOptions: dq.answerOptions,
        counterPrimary: dq.counterPrimary,
        counterSecondary: dq.counterSecondary,
        marks: dq.marks,
        needsManualReview: false,
      };
    } else {
      nextQuestions.push({ ...dq, order: order++ });
    }
  }

  // Reassign sequential order
  nextQuestions.sort((a, b) => {
    if (a.subject !== b.subject) return a.subject < b.subject ? -1 : 1;
    if (a.section !== b.section) return a.section < b.section ? -1 : 1;
    return a.que - b.que;
  });
  nextQuestions.forEach((q, i) => (q.order = i));

  return {
    ...project,
    subjects: Array.from(subjectSet),
    sections: Array.from(sectionMap.values()),
    questions: nextQuestions,
    updatedAt: Date.now(),
  };
}
