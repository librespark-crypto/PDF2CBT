// Canonical constants and types strictly matching https://github.com/TheMoonVyy/pdf2cbt (v2.6.0)

export const PDF2CBT_APP_VERSION = '2.6.0';
export const PDF2CBT_SEPARATOR = '__--__';

export const DATA_FILE_NAMES = {
  QuestionsPdf: 'questions.pdf',
  DataJson: 'data.json',
} as const;

export const QUESTION_TYPES = ['mcq', 'msq', 'nat', 'msm'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const QUESTION_STATUS_LIST = [
  'answered',
  'markedAnswered',
  'notAnswered',
  'marked',
  'notVisited',
] as const;
export type QuestionStatus = (typeof QUESTION_STATUS_LIST)[number];

export const RESULT_STATUS_LIST = [
  'correct',
  'partial',
  'incorrect',
  'notAnswered',
  'bonus',
  'dropped',
  'notConsidered',
] as const;
export type ResultStatus = (typeof RESULT_STATUS_LIST)[number];

export const ANSWER_OPTIONS_COUNTERS = [
  'upper-latin',
  'lower-latin',
  'upper-pqrs',
  'lower-pqrs',
  'decimal',
  'upper-roman',
  'lower-roman',
] as const;
export type AnswerOptionsCounterType = (typeof ANSWER_OPTIONS_COUNTERS)[number];

export const ANSWER_COUNTER_LABELS: Record<AnswerOptionsCounterType, string[]> = {
  'upper-latin': ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
  'lower-latin': ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
  'upper-pqrs': ['P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y'],
  'lower-pqrs': ['p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y'],
  'decimal': ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'],
  'upper-roman': ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'],
  'lower-roman': ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'],
};

export const DEFAULT_SUBJECTS = [
  'Physics',
  'Chemistry',
  'Mathematics',
  'Biology',
  'English',
  'Logical Reasoning',
];

export type PdfCropperCoords = {
  page: number; // 1-indexed page number
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

export type QuestionMarks = {
  cm: number; // correct marks
  pm?: number; // partial marks (msq)
  im: number; // incorrect marks (negative or 0)
  max?: number; // max marks
};

export type CropperQuestionData = {
  que: number;
  type: QuestionType;
  answerOptions?: string;
  marks: QuestionMarks;
  pdfData: PdfCropperCoords[];
  answerOptionsCounterType?: {
    primary?: string;
    secondary?: string;
  };
};

export type GenericSubjectsTree<T> = {
  [subject: string]: {
    [section: string]: {
      [question: string]: T;
    };
  };
};

export type CropperOutputData = GenericSubjectsTree<CropperQuestionData>;

export type QuestionMsmAnswerType = {
  [rowNum: string]: number[];
};

export type QuestionAnswer =
  | number
  | number[]
  | string
  | null
  | QuestionMsmAnswerType
  | 'BONUS'
  | 'DROPPED';

export type TestAnswerKeyItem = {
  type: QuestionType;
  answerOptions?: string;
  correctAnswer: QuestionAnswer;
};

export type TestAnswerKeyData = GenericSubjectsTree<TestAnswerKeyItem>;

export type TestConfigAdditionalData = {
  [subject: string]: {
    sections: {
      [section: string]: {
        optionalQuestions: number;
        instructions?: {
          type: string;
        };
      };
    };
  };
};

export type CanonicalTestConfig = {
  pdfFileHash: string;
  zipOriginalUrl?: string;
  zipConvertedUrl?: string;
  zipUrl?: string;
  testName?: string;
  testDurationInSeconds?: number;
  testInstructions?: {
    type: string;
  };
  additionalData?: TestConfigAdditionalData;
};

export type PdfCropperJsonOutput = {
  appVersion: string;
  generatedBy: 'pdfCropperPage' | 'answerKeyPage';
  testConfig: CanonicalTestConfig;
  pdfCropperData: CropperOutputData;
  testAnswerKey?: TestAnswerKeyData;
};

// =========================================================================
// Decoupled App-Internal Offline Studio Types (stored only in IndexedDB)
// =========================================================================

export type CropPartRole = 'stem' | 'diagram' | 'option';

export type StudioCropPart = {
  id: string;
  blobId: string;
  coords: PdfCropperCoords; // exact coordinates in unscaled PDF pt space (scale=1)
  role: CropPartRole;
  optionIndex?: number; // 1-based when role === 'option' (1=A, 2=B, 3=C, 4=D)
  width: number;
  height: number;
  rotation?: number;
};

export type AnswerSource = 'manual' | 'bulk-import' | 'pdf-extract' | 'ai' | 'zip-import' | 'none';

export type StudioAnswerState = {
  correctAnswer: QuestionAnswer;
  detectedAnswer: QuestionAnswer;
  verified: boolean;
  manuallyEdited: boolean; // prevents AI or auto-parser from silently overwriting
  source: AnswerSource;
  note?: string;
  conflict?: string;
  updatedAt: number;
};

export type QuestionDifficulty = 'easy' | 'medium' | 'hard';

export type StudioQuestion = {
  id: string;
  order: number; // sequential display ordering
  que: number; // original exam question number (positive integer)
  subject: string;
  section: string;
  type: QuestionType;
  answerOptions: string; // e.g., "4" for mcq/msq, "4x4" for msm, "" for nat
  counterPrimary: AnswerOptionsCounterType;
  counterSecondary: AnswerOptionsCounterType;
  marks: {
    cm: number;
    pm: number;
    im: number;
  };
  parts: StudioCropPart[]; // 1..N ordered images -> exported as <section>__--__<que>__--__<i>.png
  answerKey: StudioAnswerState;
  // Strictly optional user-authored metadata (never fabricated)
  difficulty?: QuestionDifficulty;
  topic?: string;
  explanation?: string;
  needsManualReview?: boolean;
  reviewReason?: string;
};

export type SectionConfig = {
  subject: string;
  section: string;
  optionalQuestions: number;
};

export type StudioProject = {
  id: string;
  name: string;
  description?: string;
  durationMinutes: number;
  sourcePdfBlobId: string | null;
  sourcePdfName: string | null;
  sourcePdfPageCount: number;
  pdfFileHash: string;
  answerKeyPdfBlobId: string | null;
  answerKeyPdfName: string | null;
  answerKeyPdfPageCount: number;
  defaultSubject: string;
  defaultSection: string;
  defaultMarks: {
    cm: number;
    pm: number;
    im: number;
  };
  subjects: string[];
  sections: SectionConfig[];
  questions: StudioQuestion[];
  sourceMode: 'pdf' | 'images-only';
  lastJsonEditedAt?: number;
  createdAt: number;
  updatedAt: number;
};

export type BlobCategory = 'source-pdf' | 'answer-key-pdf' | 'question-image' | 'answer-key-crop';

export type StoredBlobRecord = {
  id: string;
  projectId: string;
  category: BlobCategory;
  mimeType: string;
  size: number;
  filename: string;
  blob: Blob;
  createdAt: number;
};

export type AttemptQuestionResult = {
  questionId: string;
  que: number;
  subject: string;
  section: string;
  type: QuestionType;
  userAnswer: QuestionAnswer;
  correctAnswer: QuestionAnswer;
  questionStatus: QuestionStatus;
  resultStatus: ResultStatus | 'pendingKey';
  marksAwarded: number;
  maxMarks: number;
  accuracyNumerator: number;
  timeSpent: number; // seconds
};

export type BreakdownRow = {
  label: string;
  subject?: string;
  totalQuestions: number;
  gradedQuestions: number;
  attempted: number;
  correct: number;
  partial: number;
  incorrect: number;
  unattempted: number;
  bonus: number;
  dropped: number;
  marksObtained: number;
  maxMarks: number;
  accuracy: number; // 0..100
  timeSpent: number; // seconds
};

export type AttemptEvaluation = {
  totalQuestions: number;
  gradedQuestions: number;
  pendingKeyQuestions: number;
  attempted: number;
  correct: number;
  partial: number;
  incorrect: number;
  unattempted: number;
  bonus: number;
  dropped: number;
  marksObtained: number;
  maxMarks: number;
  percentage: number; // 0..100 (clamped display aware, can be negative raw)
  rawPercentage: number;
  accuracy: number; // 0..100
  totalTimeSpent: number; // seconds
  questionResults: AttemptQuestionResult[];
  bySubject: BreakdownRow[];
  bySection: BreakdownRow[];
  // Strictly empty unless user tagged metadata on questions
  byDifficulty: BreakdownRow[];
  byTopic: BreakdownRow[];
  weakTopics: BreakdownRow[];
};

export type AttemptLogEntry = {
  timestamp: number;
  remainingSeconds: number;
  questionId: string;
  action: 'started' | 'resumed' | 'visited' | 'saved' | 'cleared' | 'marked' | 'submitted';
};

export type TestAttempt = {
  id: string;
  projectId: string;
  projectName: string;
  status: 'in-progress' | 'submitted';
  durationSeconds: number;
  remainingSeconds: number;
  currentQuestionIndex: number;
  startedAt: number;
  updatedAt: number;
  submittedAt: number | null;
  answers: Record<string, QuestionAnswer>; // keyed by question.id
  statuses: Record<string, QuestionStatus>; // keyed by question.id
  timeSpent: Record<string, number>; // seconds keyed by question.id
  notes: Record<string, string>; // post-test mistake / revision notes keyed by question.id
  logs: AttemptLogEntry[];
  evaluation: AttemptEvaluation | null;
};

export type ValidationIssue = {
  severity: 'error' | 'warning';
  code: string;
  path: string;
  message: string;
  questionRef?: string;
};

export type ManualReviewItem = {
  questionId?: string;
  subject: string;
  section: string;
  que: number;
  reason: string;
};

export type ValidationReport = {
  valid: boolean;
  checkedAt: number;
  totalSubjects: number;
  totalSections: number;
  totalQuestions: number;
  totalImagesExpected: number;
  totalImagesPresent: number;
  answerKeyCount: number;
  verifiedAnswerCount: number;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  manualReview: ManualReviewItem[];
  assetMap: Array<{
    filename: string;
    subject: string;
    section: string;
    que: number;
    partIndex: number;
    blobId?: string;
    present: boolean;
    size?: number;
  }>;
};

export type AiProviderMode = 'offline' | 'server-env' | 'openai-compatible';

export type AppSettings = {
  theme: 'light' | 'dark' | 'system';
  invertImagesInDarkExam: boolean;
  cropRenderScale: 1.5 | 2 | 2.5;
  defaultCropTool: 'crop' | 'pan';
  defaultExportMode: 'pre-generated-png' | 'source-pdf';
  zipCompressionLevel: 0 | 3 | 6;
  defaultDurationMinutes: number;
  defaultMarkingPreset: 'jee-main' | 'jee-adv-msq' | 'jee-adv-mcq' | 'custom';
  defaultMarks: {
    cm: number;
    pm: number;
    im: number;
  };
  useOnScreenNatKeypad: boolean;
  ai: {
    mode: AiProviderMode;
    baseUrl: string;
    model: string;
    apiKey: string;
  };
};
