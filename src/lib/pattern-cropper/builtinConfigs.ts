// =============================================================================
// Built-in Pattern Configs
// -----------------------------------------------------------------------------
// These Allen DLP JEE configs reproduce the reference site's 75Q/90Q left- and
// right-column JSON. Field names and value shapes intentionally match the
// TheMoonVyy/pdf2cbt patternModeConfig format.
// =============================================================================

import type { PatternModeConfig } from './schema';

const DASHES = '[-‐‒–—―﹣－]';
const FULL_AREA = { l: '0', r: '100%', t: '0', b: '100%' };

function subjectStartRegex(subject: string): string {
  if (subject === 'Physics') return `part\\s*${DASHES}\\s*[ai1]\\s*:\\s*physics`;
  if (subject === 'Chemistry') return `part\\s*${DASHES}\\s*(?:(?:ii)|[b2])\\s*:\\s*chem`;
  return `part\\s*${DASHES}\\s*(?:(?:iii)|[c3])\\s*:\\s*math`;
}

function sectionPattern(section: 1 | 2): string {
  return section === 1
    ? `section\\s*${DASHES}\\s*[ia1]`
    : `section\\s*${DASHES}\\s*(?:(?:ii)|[b2])`;
}

function buildJeeSubject(
  subject: string,
  columnLeft: string,
  columnRight: string,
  questionCount: 75 | 90,
): PatternModeConfig['subjects'][string] {
  const sections: Record<string, unknown> = {};
  for (const sectionNumber of [1, 2] as const) {
    const sectionName = `${subject} Section ${sectionNumber}`;
    const isNat = sectionNumber === 2;
    sections[sectionName] = {
      pattern: {
        type: 'regex',
        value: sectionPattern(sectionNumber),
        isCaseSensitive: false,
      },
      searchIn: { pages: '1-L', area: FULL_AREA },
      numOfOptionalQuestions: 0,
      questions: {
        pages: '1-L',
        details: isNat
          ? { type: 'nat', marks: { cm: 4, im: -1 } }
          : { type: 'mcq', answerOptions: '4', marks: { cm: 4, im: -1 } },
        forBottomCoordinateUseBottom: ['text', 'vector', 'image'],
        forTopCoordinateLookUp: {
          by: 1,
          chainBy: 1,
          for: ['image', 'vector', 'text'],
        },
        obtainedQuestionNum: {
          nextQNumMustBeOneNumGreater: true,
          whenDuplicate: 'ignore',
        },
        columns: [
          {
            start: {
              pattern: {
                type: 'text',
                prefix: '',
                questionRange: `1-${questionCount}`,
                suffix: '.',
                isCaseSensitive: true,
                isLeadingZeroesOptional: false,
              },
              searchIn: { l: columnLeft, r: columnRight, t: '0', b: '100%' },
            },
            end: {
              pattern: {
                type: 'text',
                value: 'JOINT PACKAGE COURSE',
                isCaseSensitive: true,
              },
              searchIn: FULL_AREA,
            },
            crop: {
              within: { t: '0', b: '100%' },
              exactlyTo: { r: columnRight },
              offsetBy: { l: -3, r: -4, t: -2, b: 2 },
            },
          },
        ],
      },
    };
  }

  return {
    start: {
      pattern: {
        type: 'regex',
        value: subjectStartRegex(subject),
        isCaseSensitive: false,
      },
      searchIn: { pages: '1-L', area: FULL_AREA },
    },
    sections,
  } as PatternModeConfig['subjects'][string];
}

export function buildAllenJeeConfig(
  side: 'left' | 'right',
  questionCount: 75 | 90 = 75,
): PatternModeConfig {
  const [l, r] = side === 'left' ? ['0', '50%'] : ['50%', '100%'];
  return {
    settings: {
      ignoreElementsGoingOutsidePage: true,
      yCoordinateGroupingRangeForLine: 8,
      linesToIgnore: [],
    },
    subjects: {
      Physics: buildJeeSubject('Physics', l, r, questionCount),
      Chemistry: buildJeeSubject('Chemistry', l, r, questionCount),
      Mathematics: buildJeeSubject('Mathematics', l, r, questionCount),
    },
  };
}

export function buildBlankTemplate(): PatternModeConfig {
  return {
    settings: {
      ignoreElementsGoingOutsidePage: true,
      yCoordinateGroupingRangeForLine: 8,
      linesToIgnore: [],
    },
    subjects: {
      Physics: {
        start: {
          pattern: { type: 'text', value: 'physics', isCaseSensitive: false },
          searchIn: { pages: '1-L', area: FULL_AREA },
        },
        sections: {
          'Physics Section 1': {
            pattern: {
              type: 'text',
              value: 'physics section 1',
              isCaseSensitive: false,
            },
            searchIn: { pages: '1-L', area: FULL_AREA },
            numOfOptionalQuestions: 0,
            questions: {
              pages: '1-L',
              details: { type: 'mcq', answerOptions: '4', marks: { cm: 4, im: -1 } },
              columns: [
                {
                  start: {
                    pattern: {
                      type: 'text',
                      prefix: '',
                      questionRange: '1-90',
                      suffix: '.',
                      isCaseSensitive: true,
                      isLeadingZeroesOptional: false,
                    },
                    searchIn: { l: '0', r: '100%', t: '0', b: '100%' },
                  },
                  crop: {
                    within: { t: '0', b: '100%' },
                    exactlyTo: { l: null, r: '100%' },
                    offsetBy: { l: 0, r: 0, t: 0, b: 0 },
                  },
                },
              ],
              obtainedQuestionNum: {
                nextQNumMustBeOneNumGreater: true,
                whenDuplicate: 'ignore',
              },
            },
          },
        },
      },
    },
  };
}

export type BuiltInPatternConfig = {
  id: string;
  name: string;
  build: () => PatternModeConfig;
};

export const BUILT_IN_PATTERN_CONFIGS: BuiltInPatternConfig[] = [
  { id: 'allen-75-left', name: 'JEE Main (Allen DLP 75Q) — Left column', build: () => buildAllenJeeConfig('left', 75) },
  { id: 'allen-75-right', name: 'JEE Main (Allen DLP 75Q) — Right column', build: () => buildAllenJeeConfig('right', 75) },
  { id: 'allen-90-left', name: 'JEE Main (Allen DLP 90Q) — Left column', build: () => buildAllenJeeConfig('left', 90) },
  { id: 'allen-90-right', name: 'JEE Main (Allen DLP 90Q) — Right column', build: () => buildAllenJeeConfig('right', 90) },
  { id: 'blank', name: 'Blank template (full width)', build: () => buildBlankTemplate() },
];
