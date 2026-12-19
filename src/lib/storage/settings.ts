import type { AppSettings } from '../pdf2cbt/types';

const SETTINGS_KEY = 'pdf2cbt-android-studio-settings-v1';

export const DEFAULT_SETTINGS: AppSettings = {
  // Follow the OS preference unless the user picks a theme explicitly.
  theme: 'system',
  invertImagesInDarkExam: true,
  cropRenderScale: 2,
  defaultCropTool: 'crop',
  defaultExportMode: 'pre-generated-png',
  zipCompressionLevel: 3,
  defaultDurationMinutes: 180,
  defaultMarkingPreset: 'jee-main',
  defaultMarks: {
    cm: 4,
    pm: 0,
    im: -1,
  },
  useOnScreenNatKeypad: true,
  ai: {
    mode: 'offline',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    apiKey: '',
  },
};

export const MARKING_PRESETS: Record<
  Exclude<AppSettings['defaultMarkingPreset'], 'custom'>,
  { label: string; desc: string; marks: { cm: number; pm: number; im: number } }
> = {
  'jee-main': {
    label: 'JEE Main',
    desc: '+4 correct · -1 wrong',
    marks: { cm: 4, pm: 0, im: -1 },
  },
  'jee-adv-msq': {
    label: 'JEE Adv MSQ',
    desc: '+4 full · +1 partial · -2 wrong',
    marks: { cm: 4, pm: 1, im: -2 },
  },
  'jee-adv-mcq': {
    label: 'JEE Adv MCQ',
    desc: '+3 correct · -1 wrong',
    marks: { cm: 3, pm: 0, im: -1 },
  },
};

export function loadSettings(): AppSettings {
  if (typeof window === 'undefined') return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      defaultMarks: {
        ...DEFAULT_SETTINGS.defaultMarks,
        ...(parsed.defaultMarks ?? {}),
      },
      ai: {
        ...DEFAULT_SETTINGS.ai,
        ...(parsed.ai ?? {}),
      },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(next: AppSettings): AppSettings {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent('pdf2cbt-settings-changed', { detail: next }));
    } catch {
      // ignore quota failures for tiny preference object
    }
  }
  return next;
}

export function applyThemeToDocument(theme: AppSettings['theme']): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const shouldDark = theme === 'dark' || (theme === 'system' && prefersDark);
  root.classList.toggle('dark', shouldDark);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', shouldDark ? '#000000' : '#FFFFFF');
  }
}
