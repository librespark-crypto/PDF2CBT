// =============================================================================
// Pattern Cropper Config Schema
// -----------------------------------------------------------------------------
// This schema is intentionally 100% compatible with the "Text Pattern Based
// Auto-crop" config used by https://github.com/TheMoonVyy/pdf2cbt so that
// pattern configs can be shared freely between both sites.
//
// The JSON is wrapped as: { "$schema": "...", "patternModeConfig": { ... } }
// or supplied as a bare `patternModeConfig` object.
//
// We are *lenient readers*: unknown keys are tolerated so that configs authored
// on the reference site always parse here. When we export a config we emit the
// exact same field names/types the reference site expects.
// =============================================================================

import { z } from 'zod';
import { ANSWER_OPTIONS_COUNTERS } from '../pdf2cbt/types';

const answerOptionsCounterTypeValues = ANSWER_OPTIONS_COUNTERS as readonly string[];

const patternRegexOrTextSchema = z.object({
  type: z.enum(['text', 'regex']),
  value: z.string().default(''),
  isCaseSensitive: z.boolean().default(false),
});

const areaSchema = z.object({
  l: z.string().default('0'),
  r: z.string().default('100%'),
  t: z.string().default('0'),
  b: z.string().default('100%'),
});

const offsetBySchema = z.object({
  l: z.number().default(0),
  r: z.number().default(0),
  t: z.number().default(0),
  b: z.number().default(0),
});

const withinSchema = z.object({
  t: z.string().default('0'),
  b: z.string().default('100%'),
});

const exactlyToSchema = z.object({
  l: z.string().nullable().optional(),
  r: z.string().nullable().optional(),
});

const cropSchema = z.object({
  within: withinSchema,
  exactlyTo: exactlyToSchema,
  offsetBy: offsetBySchema.optional(),
});

const questionStartTextSchema = z.object({
  type: z.literal('text'),
  prefix: z.string().default(''),
  questionRange: z.string().default('1-300'),
  suffix: z.string().default(''),
  isLeadingZeroesOptional: z.boolean().default(false),
  isCaseSensitive: z.boolean().default(false),
});

const questionStartRegexSchema = z.object({
  type: z.literal('regex'),
  value: z.string().default(''),
  isCaseSensitive: z.boolean().default(false),
});

const questionStartSchema = z.union([
  questionStartTextSchema,
  questionStartRegexSchema,
]);

const columnSchema = z.object({
  start: z.object({
    pattern: questionStartSchema,
    searchIn: areaSchema,
  }),
  end: z
    .object({
      pattern: patternRegexOrTextSchema,
      searchIn: areaSchema,
    })
    .optional(),
  crop: cropSchema,
});

const optionalCounterSchema = z
  .object({
    primary: z.enum(answerOptionsCounterTypeValues as [string, ...string[]]).optional(),
    secondary: z.enum(answerOptionsCounterTypeValues as [string, ...string[]]).optional(),
  })
  .optional();

const regularMarksSchema = z.object({
  cm: z.number().default(4),
  im: z.number().default(-1),
});

const detailsSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('mcq'),
    answerOptions: z.string().default('4'),
    answerOptionsCounterType: optionalCounterSchema,
    marks: regularMarksSchema,
  }),
  z.object({
    type: z.literal('msq'),
    answerOptions: z.string().default('4'),
    answerOptionsCounterType: optionalCounterSchema,
    marks: z.object({
      cm: z.number().default(4),
      pm: z.number().default(0),
      im: z.number().default(-1),
    }),
  }),
  z.object({
    type: z.literal('nat'),
    marks: regularMarksSchema,
  }),
  z.object({
    type: z.literal('msm'),
    answerOptions: z.string().default('4x4'),
    answerOptionsCounterType: optionalCounterSchema,
    marks: regularMarksSchema,
  }),
]);

const questionsSchema = z.object({
  pages: z.string().default('1-L'),
  details: detailsSchema,
  columns: z.array(columnSchema).min(1),
  forBottomCoordinateUseBottom: z
    .array(z.enum(['text', 'image', 'vector']))
    .optional(),
  forTopCoordinateLookUp: z
    .object({
      by: z.number().default(0),
      chainBy: z.number().default(0),
      for: z.array(z.enum(['text', 'image', 'vector'])).default([]),
    })
    .optional(),
  obtainedQuestionNum: z
    .object({
      nextQNumMustBeOneNumGreater: z.boolean().default(true),
      whenDuplicate: z.enum(['ignore', 'merge', 'replace']).default('ignore'),
    })
    .optional(),
  mergeQuestions: z
    .object({
      splitBy: z.array(z.enum(['pages', 'columns'])).default([]),
      mergeOnlyIfContainsAny: z
        .array(z.enum(['text', 'image', 'vector']))
        .default([]),
    })
    .optional(),
  paragraphQuestions: z.any().optional(),
});

const sectionSchema = z.object({
  pattern: patternRegexOrTextSchema,
  searchIn: z.object({
    pages: z.string().default('1-L'),
    area: areaSchema,
  }),
  numOfOptionalQuestions: z.number().default(0),
  instructions: z.any().optional(),
  questions: questionsSchema,
});

const subjectWithSectionsSchema = z.object({
  start: z.object({
    pattern: patternRegexOrTextSchema,
    searchIn: z.object({
      pages: z.string().default('1-L'),
      area: areaSchema,
    }),
  }),
  end: z
    .object({
      pattern: patternRegexOrTextSchema,
      searchIn: z.object({
        pages: z.string().default('1-L'),
        area: areaSchema,
      }),
    })
    .optional(),
  columnDividers: z.string().optional(),
  sections: z.record(z.string(), sectionSchema),
});

const subjectWithoutSectionsSchema = z.object({
  start: z.object({
    pattern: patternRegexOrTextSchema,
    searchIn: z.object({
      pages: z.string().default('1-L'),
      area: areaSchema,
    }),
  }),
  end: z
    .object({
      pattern: patternRegexOrTextSchema,
      searchIn: z.object({
        pages: z.string().default('1-L'),
        area: areaSchema,
      }),
    })
    .optional(),
  columnDividers: z.string().optional(),
  instructions: z.any().optional(),
  questions: questionsSchema,
});

const subjectSchema = z.union([
  subjectWithSectionsSchema,
  subjectWithoutSectionsSchema,
]);

const settingsSchema = z.object({
  yCoordinateGroupingRangeForLine: z.number().default(8),
  ignoreElementsGoingOutsidePage: z.boolean().default(true),
  calculateCharacterBoundariesPrecisely: z.boolean().optional(),
  linesToIgnore: z.array(patternRegexOrTextSchema).default([]),
  splitPageWhenSubjectIsFound: z.boolean().optional(),
}).default({
  yCoordinateGroupingRangeForLine: 8,
  ignoreElementsGoingOutsidePage: true,
  linesToIgnore: [],
});

export const patternModeConfigSchema = z.object({
  settings: settingsSchema,
  subjects: z.record(z.string().min(1), subjectSchema),
});

export const patternConfigFileSchema = z.object({
  $schema: z.string().optional(),
  patternModeConfig: patternModeConfigSchema,
});

// Accept either the wrapped file form or a bare patternModeConfig object.
export const patternConfigInputSchema = z.union([
  patternConfigFileSchema,
  patternModeConfigSchema,
]);

export type PatternModeConfig = z.infer<typeof patternModeConfigSchema>;
export type PatternModeSubjectConfig = PatternModeConfig['subjects'][string];
export type PatternModeSectionConfig = z.infer<typeof sectionSchema>;
export type PatternModeQuestionsConfig = z.infer<typeof questionsSchema>;

export function extractPatternModeConfig(input: unknown): PatternModeConfig {
  const parsed = patternConfigInputSchema.parse(input);
  if ('patternModeConfig' in parsed && parsed.patternModeConfig) {
    return patternModeConfigSchema.parse(parsed.patternModeConfig);
  }
  return parsed as PatternModeConfig;
}

// -----------------------------------------------------------------------------
// Helpers for parsing the config into runtime structures used by the engine.
// -----------------------------------------------------------------------------

export type CompiledPattern = {
  regex: RegExp;
  // For text question starts, the allowed numeric range (inclusive).
  min?: number;
  max?: number;
  isLeadingZeroesOptional?: boolean;
};

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function compileTextOrRegex(
  pattern: { type: 'text' | 'regex'; value?: string; isCaseSensitive?: boolean },
): RegExp {
  const flags = `g${pattern.isCaseSensitive ? '' : 'i'}`;
  if (pattern.type === 'regex') {
    return new RegExp(pattern.value ?? '', flags);
  }
  return new RegExp(escapeRegExp(pattern.value ?? ''), flags);
}

function parseRange(range: string): { min: number; max: number } {
  const m = range.trim().match(/^(\d+)\s*-\s*(\d+)$/);
  if (m) {
    return { min: parseInt(m[1], 10), max: parseInt(m[2], 10) };
  }
  const single = range.trim().match(/^(\d+)$/);
  if (single) {
    const n = parseInt(single[1], 10);
    return { min: n, max: n };
  }
  return { min: 1, max: 300 };
}

export function compileQuestionStart(
  pattern: z.infer<typeof questionStartSchema>,
): CompiledPattern {
  if (pattern.type === 'regex') {
    const flags = `g${pattern.isCaseSensitive ? '' : 'i'}`;
    return { regex: new RegExp(pattern.value ?? '', flags) };
  }
  const { min, max } = parseRange(pattern.questionRange || '1-300');
  const prefix = escapeRegExp(pattern.prefix || '');
  const suffix = escapeRegExp(pattern.suffix || '');
  const flags = `g${pattern.isCaseSensitive ? '' : 'i'}`;
  // ^\s* avoids catching option numbers that appear mid-line.
  const source = `^\\s*${prefix}(\\d+)${suffix}`;
  return {
    regex: new RegExp(source, flags),
    min,
    max,
    isLeadingZeroesOptional: pattern.isLeadingZeroesOptional,
  };
}

// Parse a page spec like "1-L", "1-3", "L", "L2", "1,3,5-7" into a Set of pages.
export function parsePageSpec(spec: string | undefined, totalPages: number): Set<number> {
  const out = new Set<number>();
  if (!spec) {
    for (let i = 1; i <= totalPages; i++) out.add(i);
    return out;
  }
  const tokens = spec.split(',').map((t) => t.trim()).filter(Boolean);
  const resolveSingle = (tok: string): number | null => {
    if (tok === 'L') return totalPages;
    const lm = tok.match(/^L(\d+)$/);
    if (lm) return Math.max(1, totalPages - (parseInt(lm[1], 10) - 1));
    if (/^\d+$/.test(tok)) return parseInt(tok, 10);
    return null;
  };
  for (const tok of tokens) {
    const range = tok.match(/^(L\d*|\d+)\s*-\s*(L\d*|\d+)$/i);
    if (range) {
      const a = resolveSingle(range[1].toUpperCase());
      const b = resolveSingle(range[2].toUpperCase());
      if (a !== null && b !== null) {
        for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.add(i);
      }
      continue;
    }
    const r = resolveSingle(tok.toUpperCase());
    if (r !== null) out.add(r);
  }
  return out;
}

// Resolve an absolute-or-relative coordinate ("50%" or "297") to points.
export function resolveCoord(coord: string | null | undefined, sideLength: number): number {
  if (coord == null) return 0;
  const s = coord.trim();
  if (s.endsWith('%')) {
    return Math.round((parseFloat(s) / 100) * sideLength);
  }
  const n = parseFloat(s);
  return Number.isFinite(n) ? Math.round(n) : 0;
}
