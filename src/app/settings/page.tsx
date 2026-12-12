'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCopy,
  Download,
  HardDrive,
  Monitor,
  Moon,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { PDF2CBT_AI_SYSTEM_PROMPT, PDF2CBT_SCHEMA_SUMMARY } from '@/lib/pdf2cbt/schema';
import { formatBytes } from '@/lib/pdf2cbt/scoring';
import type { AiProviderMode, AppSettings } from '@/lib/pdf2cbt/types';
import {
  clearAllData,
  clearOrphanBlobs,
  getStorageUsage,
  type StorageUsageStats,
} from '@/lib/storage/db';
import { triggerFileDownload } from '@/lib/pdf2cbt/zip';
import { createSampleJeeProject } from '@/lib/sample-project';
import { MobileShell } from '@/components/MobileShell';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { useApp } from '@/components/AppProvider';

export default function SettingsPage() {
  const {
    settings,
    updateSettings,
    isOnline,
    swStatus,
    canInstallPwa,
    promptInstallPwa,
    bumpDataVersion,
    toast,
  } = useApp();

  const [usage, setUsage] = useState<StorageUsageStats | null>(null);
  const [serverAiAvailable, setServerAiAvailable] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);

  const refreshUsage = useCallback(async () => {
    const u = await getStorageUsage().catch(() => null);
    setUsage(u);
  }, []);

  useEffect(() => {
    refreshUsage();
    if (process.env.NEXT_PUBLIC_STATIC_EXPORT === 'true') return;
    fetch('/api/ai/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { serverConfigured?: boolean } | null) => {
        if (d?.serverConfigured) setServerAiAvailable(true);
      })
      .catch(() => undefined);
  }, [refreshUsage]);

  const quotaPct =
    usage?.browserQuotaBytes && usage.browserUsageBytes !== null
      ? Math.min(100, Math.round((usage.browserUsageBytes / usage.browserQuotaBytes) * 1000) / 10)
      : 0;

  const handleCleanOrphans = async () => {
    const res = await clearOrphanBlobs();
    await refreshUsage();
    toast(
      res.removedCount > 0
        ? `Cleaned ${res.removedCount} unreferenced blob(s) (${formatBytes(res.freedBytes)} freed)`
        : 'Storage is already clean — zero orphan assets.',
      'success',
    );
  };

  const handleClearAll = async () => {
    await clearAllData();
    bumpDataVersion();
    await refreshUsage();
    setConfirmClearOpen(false);
    toast('Cleared all local projects, PDFs, images, and attempts', 'default');
  };

  const handleInstallSample = async () => {
    await createSampleJeeProject({ withSampleAttempt: true });
    bumpDataVersion();
    await refreshUsage();
    toast('Added sample JEE Mini Mock project', 'success');
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(PDF2CBT_AI_SYSTEM_PROMPT);
      toast('Copied AI system prompt', 'success');
    } catch {
      toast('Clipboard unavailable.', 'warning');
    }
  };

  return (
    <MobileShell title="Settings" subtitle="Offline storage, performance & preferences">
      <div className="space-y-4">
        {/* Offline & PWA Status */}
        <section className="m3-card space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div
                className={`flex h-10 w-10 items-center justify-center rounded-2xl ${
                  isOnline
                    ? 'bg-[var(--success-container)] text-[var(--on-success-container)]'
                    : 'bg-[var(--secondary-container)] text-[var(--on-secondary-container)]'
                }`}
              >
                {isOnline ? <Wifi className="h-5 w-5" /> : <WifiOff className="h-5 w-5" />}
              </div>
              <div>
                <h2 className="text-[14.5px] font-bold">
                  {isOnline ? 'Online · Offline Ready' : 'Running Fully Offline'}
                </h2>
                <p className="text-[11.5px] text-[var(--on-surface-muted)]">
                  Service worker:{' '}
                  {swStatus === 'registered'
                    ? 'Active & caching assets'
                    : swStatus === 'unsupported'
                      ? 'Not supported in this browser'
                      : 'Initializing…'}
                </p>
              </div>
            </div>
          </div>

          {canInstallPwa ? (
            <button
              type="button"
              onClick={async () => {
                const ok = await promptInstallPwa();
                if (ok) toast('pdf2cbt Studio installed!', 'success');
              }}
              className="m3-btn m3-btn-tonal h-10 min-h-0 w-full text-xs"
            >
              <Smartphone className="h-4 w-4" />
              Install Android App (PWA)
            </button>
          ) : (
            <p className="rounded-xl bg-[var(--surface-container)] px-3 py-2 text-[11.5px] text-[var(--on-surface-muted)]">
              On Android Chrome, tap menu (⋮) → <strong>Add to Home screen</strong> for full-screen standalone offline mode.
            </p>
          )}
        </section>

        {/* Storage Usage Breakdown */}
        <section className="m3-card space-y-3 p-4">
          <div className="flex items-center justify-between">
            <h2 className="inline-flex items-center gap-2 text-[14.5px] font-bold">
              <HardDrive className="h-4 w-4 text-[var(--primary)]" />
              On-Device Storage (IndexedDB)
            </h2>
            <span className="font-mono text-xs font-bold text-[var(--primary)] tabular-nums">
              {usage ? formatBytes(usage.totalAppBytes) : '…'}
            </span>
          </div>

          {usage?.browserQuotaBytes && (
            <div className="space-y-1">
              <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-container)]">
                <div
                  className="h-full rounded-full bg-[var(--primary)]"
                  style={{ width: `${Math.max(1, quotaPct)}%` }}
                />
              </div>
              <p className="font-mono text-[11px] text-[var(--on-surface-muted)] tabular-nums">
                Origin quota used: {formatBytes(usage.browserUsageBytes ?? 0)} / {formatBytes(usage.browserQuotaBytes)} ({quotaPct}%)
              </p>
            </div>
          )}

          {usage && (
            <div className="grid grid-cols-2 gap-2 text-[12px]">
              <div className="rounded-xl bg-[var(--surface-container)] p-2.5">
                <span className="text-[10.5px] text-[var(--on-surface-muted)]">PDF Files ({usage.pdfCount})</span>
                <p className="font-mono font-bold tabular-nums">{formatBytes(usage.pdfBytes)}</p>
              </div>
              <div className="rounded-xl bg-[var(--surface-container)] p-2.5">
                <span className="text-[10.5px] text-[var(--on-surface-muted)]">Cropped PNGs ({usage.imageCount})</span>
                <p className="font-mono font-bold tabular-nums">{formatBytes(usage.imageBytes)}</p>
              </div>
              <div className="rounded-xl bg-[var(--surface-container)] p-2.5">
                <span className="text-[10.5px] text-[var(--on-surface-muted)]">Projects</span>
                <p className="font-mono font-bold tabular-nums">{usage.projectCount}</p>
              </div>
              <div className="rounded-xl bg-[var(--surface-container)] p-2.5">
                <span className="text-[10.5px] text-[var(--on-surface-muted)]">Test Attempts</span>
                <p className="font-mono font-bold tabular-nums">{usage.attemptCount}</p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={handleCleanOrphans} className="m3-btn m3-btn-outline h-9 min-h-0 flex-1 text-xs">
              Clean Orphans
            </button>
            <button type="button" onClick={handleInstallSample} className="m3-btn m3-btn-tonal h-9 min-h-0 flex-1 text-xs">
              <Sparkles className="h-3.5 w-3.5" />
              Add Sample
            </button>
          </div>

          <button
            type="button"
            onClick={() => setConfirmClearOpen(true)}
            className="m3-btn m3-btn-danger h-10 min-h-0 w-full text-xs"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear All Local Data
          </button>
        </section>

        {/* Appearance */}
        <section className="m3-card space-y-3 p-4">
          <h2 className="text-[14.5px] font-bold">Appearance</h2>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                ['light', 'Light', Sun],
                ['dark', 'Dark', Moon],
                ['system', 'System', Monitor],
              ] as const
            ).map(([val, label, Icon]) => (
              <button
                key={val}
                type="button"
                onClick={() => updateSettings({ theme: val })}
                className={`flex h-11 items-center justify-center gap-1.5 rounded-2xl text-xs font-bold ${
                  settings.theme === val
                    ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                    : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
          <label className="flex items-center justify-between text-[13px] font-medium">
            <span>Invert question images in Dark Mode</span>
            <input
              type="checkbox"
              checked={settings.invertImagesInDarkExam}
              onChange={(e) => updateSettings({ invertImagesInDarkExam: e.target.checked })}
              className="h-5 w-5 accent-[var(--primary)]"
            />
          </label>
          <label className="flex items-center justify-between text-[13px] font-medium">
            <span>Use NTA on-screen keypad for NAT questions</span>
            <input
              type="checkbox"
              checked={settings.useOnScreenNatKeypad}
              onChange={(e) => updateSettings({ useOnScreenNatKeypad: e.target.checked })}
              className="h-5 w-5 accent-[var(--primary)]"
            />
          </label>
        </section>

        {/* Low-RAM Performance & Export Defaults */}
        <section className="m3-card space-y-3.5 p-4">
          <div>
            <h2 className="text-[14.5px] font-bold">Performance &amp; Image Quality</h2>
            <p className="text-[11.5px] text-[var(--on-surface-muted)]">
              Tuned for Android Chrome devices with 3–4 GB RAM
            </p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[var(--on-surface-muted)]">
              Cropped PNG Export Scale
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  [1.5, '1.5× Light'],
                  [2, '2.0× Crisp'],
                  [2.5, '2.5× Ultra'],
                ] as Array<[AppSettings['cropRenderScale'], string]>
              ).map(([sc, label]) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => updateSettings({ cropRenderScale: sc })}
                  className={`h-10 rounded-xl font-mono text-xs font-bold ${
                    settings.cropRenderScale === sc
                      ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                      : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[var(--on-surface-muted)]">
              Default ZIP Export Mode
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => updateSettings({ defaultExportMode: 'pre-generated-png' })}
                className={`h-10 rounded-xl text-xs font-bold ${
                  settings.defaultExportMode === 'pre-generated-png'
                    ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                    : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
                }`}
              >
                Pre-Generated PNGs
              </button>
              <button
                type="button"
                onClick={() => updateSettings({ defaultExportMode: 'source-pdf' })}
                className={`h-10 rounded-xl text-xs font-bold ${
                  settings.defaultExportMode === 'source-pdf'
                    ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                    : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
                }`}
              >
                Source PDF + JSON
              </button>
            </div>
          </div>
        </section>

        {/* Optional AI Provider */}
        <section className="m3-card space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[14.5px] font-bold">AI Assistant (Optional)</h2>
              <p className="text-[11.5px] text-[var(--on-surface-muted)]">
                App works 100% offline without any AI key configured.
              </p>
            </div>
            <span className="rounded-full bg-[var(--surface-container)] px-2.5 py-0.5 text-[10.5px] font-bold uppercase text-[var(--on-surface-variant)]">
              {settings.ai.mode === 'offline' ? 'Off' : 'Active'}
            </span>
          </div>

          <select
            value={settings.ai.mode}
            onChange={(e) =>
              updateSettings((prev) => ({
                ...prev,
                ai: { ...prev.ai, mode: e.target.value as AiProviderMode },
              }))
            }
            className="h-11 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3 text-[13px] font-semibold"
          >
            <option value="offline">Offline / Manual Only (Zero External Requests)</option>
            {serverAiAvailable && <option value="server-env">Configured Server Environment Key</option>}
            <option value="openai-compatible">Custom OpenAI-Compatible Endpoint</option>
          </select>

          {settings.ai.mode === 'openai-compatible' && (
            <div className="space-y-2.5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--on-surface-muted)]">Base URL</label>
                <input
                  value={settings.ai.baseUrl}
                  onChange={(e) =>
                    updateSettings((prev) => ({ ...prev, ai: { ...prev.ai, baseUrl: e.target.value } }))
                  }
                  placeholder="https://api.openai.com/v1"
                  className="h-10 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--on-surface-muted)]">Model</label>
                <input
                  value={settings.ai.model}
                  onChange={(e) =>
                    updateSettings((prev) => ({ ...prev, ai: { ...prev.ai, model: e.target.value } }))
                  }
                  placeholder="gpt-4o-mini"
                  className="h-10 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--on-surface-muted)]">
                  API Key (stored strictly in local browser storage)
                </label>
                <input
                  type="password"
                  value={settings.ai.apiKey}
                  onChange={(e) =>
                    updateSettings((prev) => ({ ...prev, ai: { ...prev.ai, apiKey: e.target.value } }))
                  }
                  placeholder="sk-…"
                  className="h-10 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3 font-mono text-xs"
                />
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => setShowPrompt((v) => !v)}
              className="text-xs font-semibold text-[var(--primary)]"
            >
              {showPrompt ? 'Hide' : 'View'} pdf2cbt AI system prompt
            </button>
            <button
              type="button"
              onClick={handleCopyPrompt}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-container)] px-3 py-1 text-xs font-semibold"
            >
              <ClipboardCopy className="h-3 w-3" />
              Copy
            </button>
          </div>
          {showPrompt && (
            <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-xl bg-[var(--surface-container)] p-3 font-mono text-[10.5px] leading-relaxed text-[var(--on-surface-variant)]">
              {PDF2CBT_AI_SYSTEM_PROMPT}
            </pre>
          )}
        </section>

        {/* Reference Compatibility Info */}
        <section className="m3-card space-y-2.5 p-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[var(--success)]" />
            <div>
              <h2 className="text-[14px] font-bold">TheMoonVyy/pdf2cbt v2.6.0 Compatible</h2>
              <p className="text-[11.5px] text-[var(--on-surface-muted)]">
                Exact root <code className="font-mono">data.json</code> &amp;{' '}
                <code className="font-mono">&lt;section&gt;__--__&lt;q&gt;__--__&lt;i&gt;.png</code> specification
              </p>
            </div>
          </div>
          <ul className="space-y-1 text-[12px] text-[var(--on-surface-variant)]">
            <li className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-[var(--success)]" />
              Supports MCQ, MSQ (partial marking), NAT (decimals &amp; TO ranges), MSM
            </li>
            <li className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-[var(--success)]" />
              Imports &amp; exports both pre-generated PNG ZIPs and PDF ZIPs
            </li>
          </ul>
          <button
            type="button"
            onClick={() => {
              triggerFileDownload(
                new Blob([JSON.stringify(PDF2CBT_SCHEMA_SUMMARY, null, 2)], {
                  type: 'application/json',
                }),
                'pdf2cbt-v2.6.0-schema-reference.json',
              );
              toast('Downloaded schema reference JSON', 'success');
            }}
            className="m3-btn m3-btn-outline h-9 min-h-0 w-full text-xs"
          >
            <Download className="h-3.5 w-3.5" />
            Download Schema Reference JSON
          </button>
        </section>
      </div>

      {/* Confirm Clear All Data Sheet */}
      <BottomSheet
        open={confirmClearOpen}
        onClose={() => setConfirmClearOpen(false)}
        title="Clear All Offline Data?"
        subtitle="Export any ZIP backups first — this cannot be undone."
      >
        <div className="space-y-4">
          <p className="text-[13px] leading-relaxed text-[var(--on-surface-variant)]">
            This will remove every project, uploaded PDF, cropped PNG image, and submitted test attempt stored in IndexedDB on this device.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setConfirmClearOpen(false)}
              className="m3-btn m3-btn-outline flex-1"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleClearAll}
              className="m3-btn m3-btn-danger flex-1"
            >
              Yes, Erase All
            </button>
          </div>
        </div>
      </BottomSheet>
    </MobileShell>
  );
}
