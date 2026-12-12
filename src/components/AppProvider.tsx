'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { AppSettings } from '@/lib/pdf2cbt/types';
import {
  applyThemeToDocument,
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
} from '@/lib/storage/settings';
import { ensureSeededOnce } from '@/lib/sample-project';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

type ToastVariant = 'default' | 'success' | 'error' | 'warning';

type ToastItem = {
  id: string;
  message: string;
  variant: ToastVariant;
};

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface AppContextValue {
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings> | ((prev: AppSettings) => AppSettings)) => void;
  isOnline: boolean;
  swStatus: 'idle' | 'registered' | 'unsupported' | 'error';
  canInstallPwa: boolean;
  promptInstallPwa: () => Promise<boolean>;
  dataReady: boolean;
  dataVersion: number;
  bumpDataVersion: () => void;
  toast: (message: string, variant?: ToastVariant) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [isOnline, setIsOnline] = useState(true);
  const [swStatus, setSwStatus] = useState<AppContextValue['swStatus']>('idle');
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [dataReady, setDataReady] = useState(false);
  const [dataVersion, setDataVersion] = useState(0);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const bumpDataVersion = useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  const toast = useCallback((message: string, variant: ToastVariant = 'default') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-2), { id, message, variant }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    const loaded = loadSettings();
    void Promise.resolve().then(() => setSettings(loaded));
    applyThemeToDocument(loaded.theme);

    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onMediaChange = () => {
      const latest = loadSettings();
      if (latest.theme === 'system') applyThemeToDocument('system');
    };
    media.addEventListener('change', onMediaChange);

    void Promise.resolve().then(() => setIsOnline(navigator.onLine));
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);

    // Register lightweight PWA service worker
    if ('serviceWorker' in navigator) {
      const base = process.env.NEXT_PUBLIC_BASE_PATH || '';
      const swUrl = base ? `${base}/sw.js` : '/sw.js';
      const swScope = base ? `${base}/` : '/';
      navigator.serviceWorker
        .register(swUrl, { scope: swScope })
        .then(() => setSwStatus('registered'))
        .catch(() => setSwStatus('error'));
    } else {
      void Promise.resolve().then(() => setSwStatus('unsupported'));
    }

    // Seed one inspectable sample JEE project + attempt once on first launch
    ensureSeededOnce()
      .then((didSeed) => {
        if (didSeed) setDataVersion((v) => v + 1);
      })
      .finally(() => setDataReady(true));

    return () => {
      media.removeEventListener('change', onMediaChange);
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
    };
  }, []);

  const updateSettings = useCallback(
    (patch: Partial<AppSettings> | ((prev: AppSettings) => AppSettings)) => {
      setSettings((prev) => {
        const next = typeof patch === 'function' ? patch(prev) : { ...prev, ...patch };
        saveSettings(next);
        applyThemeToDocument(next.theme);
        return next;
      });
    },
    [],
  );

  const promptInstallPwa = useCallback(async () => {
    if (!installEvent) return false;
    await installEvent.prompt();
    const res = await installEvent.userChoice;
    setInstallEvent(null);
    return res.outcome === 'accepted';
  }, [installEvent]);

  return (
    <AppContext.Provider
      value={{
        settings,
        updateSettings,
        isOnline,
        swStatus,
        canInstallPwa: Boolean(installEvent),
        promptInstallPwa,
        dataReady,
        dataVersion,
        bumpDataVersion,
        toast,
      }}
    >
      {children}

      {/* Material 3 Snackbar / Toast Host */}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-20 z-[100] mx-auto flex max-w-md flex-col gap-2 px-4"
      >
        {toasts.map((t) => {
          const icon =
            t.variant === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            ) : t.variant === 'error' ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
            ) : t.variant === 'warning' ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-amber-300" />
            ) : (
              <Info className="h-4 w-4 shrink-0 text-indigo-300" />
            );
          return (
            <div
              key={t.id}
              className="pointer-events-auto animate-sheet-up flex items-center gap-2.5 rounded-2xl bg-[#1F2430] px-4 py-3 text-[13px] font-medium text-white shadow-lg dark:bg-[#E6E8EE] dark:text-[#111318]"
            >
              {icon}
              <span className="flex-1 leading-snug">{t.message}</span>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full opacity-75 hover:opacity-100"
                aria-label="Dismiss message"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
