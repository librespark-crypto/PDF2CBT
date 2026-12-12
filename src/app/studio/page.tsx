'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  Check,
  Code2,
  Crop,
  Download,
  Eye,
  KeyRound,
  ListChecks,
  Loader2,
  Play,
} from 'lucide-react';
import type { StudioProject } from '@/lib/pdf2cbt/types';
import { getProject, saveProject } from '@/lib/storage/db';
import { PdfCropperStage, type RecropRequest } from '@/components/studio/PdfCropperStage';
import { QuestionsStage } from '@/components/studio/QuestionsStage';
import { AnswerKeyStage } from '@/components/studio/AnswerKeyStage';
import { JsonStudioStage } from '@/components/studio/JsonStudioStage';
import { PreviewCbtStage } from '@/components/studio/PreviewCbtStage';
import { ExportZipStage } from '@/components/studio/ExportZipStage';
import { useApp } from '@/components/AppProvider';

type StudioStep = 'crop' | 'questions' | 'answer-key' | 'json' | 'preview' | 'export';

const VALID_STEPS: StudioStep[] = ['crop', 'questions', 'answer-key', 'json', 'preview', 'export'];

function ProjectStudioInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { bumpDataVersion, toast } = useApp();

  const projectId = searchParams.get('id') ?? undefined;
  const initialStep = (searchParams.get('step') as StudioStep) || 'crop';

  const [project, setProject] = useState<StudioProject | null>(null);
  const [loading, setLoading] = useState(true);
  const [step, setStep] = useState<StudioStep>(
    VALID_STEPS.includes(initialStep) ? initialStep : 'crop',
  );
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [recropRequest, setRecropRequest] = useState<RecropRequest | null>(null);

  useEffect(() => {
    const qStep = searchParams.get('step') as StudioStep | null;
    if (qStep && VALID_STEPS.includes(qStep)) void Promise.resolve().then(() => setStep(qStep));
  }, [searchParams]);

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    void Promise.resolve().then(() => setLoading(true));
    getProject(projectId)
      .then((found) => {
        if (!cancelled) {
          setProject(found ?? null);
          setTitleDraft(found?.name ?? '');
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    if (saveState !== 'saving') return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saveState]);

  const handleProjectChange = useCallback(
    async (next: StudioProject) => {
      setProject(next);
      setSaveState('saving');
      try {
        const persisted = await saveProject(next);
        setProject(persisted);
        bumpDataVersion();
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Autosave failed.', 'error');
      } finally {
        setSaveState('saved');
      }
    },
    [bumpDataVersion, toast, setProject],
  );

  const selectStep = (next: StudioStep) => {
    setStep(next);
    router.replace(`/studio?id=${projectId}&step=${next}`, { scroll: false });
  };

  const commitTitle = () => {
    setEditingTitle(false);
    if (!project) return;
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== project.name) {
      handleProjectChange({ ...project, name: trimmed });
    } else {
      setTitleDraft(project.name);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto flex min-h-[100dvh] max-w-2xl flex-col items-center justify-center gap-3 bg-[var(--surface)]">
        <Loader2 className="h-7 w-7 animate-spin text-[var(--primary)]" />
        <p className="text-xs font-semibold text-[var(--on-surface-muted)]">Loading project from IndexedDB…</p>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="mx-auto flex min-h-[100dvh] max-w-lg flex-col items-center justify-center gap-3 bg-[var(--surface)] p-6 text-center">
        <h1 className="text-lg font-bold">Project Not Found</h1>
        <p className="text-sm text-[var(--on-surface-muted)]">
          This CBT project may have been deleted from local browser storage.
        </p>
        <Link href="/tests" className="m3-btn m3-btn-primary mt-2">
          Back to My Tests
        </Link>
      </div>
    );
  }

  const verifiedCount = project.questions.filter(
    (q) => q.answerKey.correctAnswer !== null && q.answerKey.verified,
  ).length;

  const steps: Array<{ id: StudioStep; label: string; icon: React.ComponentType<{ className?: string }>; badge?: string }> = [
    { id: 'crop', label: 'Crop PDF', icon: Crop },
    { id: 'questions', label: 'Questions', icon: ListChecks, badge: String(project.questions.length) },
    { id: 'answer-key', label: 'Keys', icon: KeyRound, badge: `${verifiedCount}/${project.questions.length}` },
    { id: 'json', label: 'JSON', icon: Code2 },
    { id: 'preview', label: 'Preview', icon: Eye },
    { id: 'export', label: 'Export', icon: Download },
  ];

  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-2xl flex-col bg-[var(--surface)] sm:border-x sm:border-[var(--outline-variant)]">
      {/* Compact Sticky Top Studio Bar */}
      <header className="sticky top-0 z-30 border-b border-[var(--outline-variant)] bg-[var(--surface)]">
        <div className="flex min-h-[54px] items-center justify-between gap-2 px-2.5 py-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <Link
              href="/tests"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-[var(--surface-container)]"
              aria-label="Back to My Tests"
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <div className="min-w-0 flex-1">
              {editingTitle ? (
                <input
                  autoFocus
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={commitTitle}
                  onKeyDown={(e) => e.key === 'Enter' && commitTitle()}
                  className="w-full rounded-lg border border-[var(--primary)] bg-[var(--surface-container-low)] px-2 py-0.5 text-[14.5px] font-bold outline-none"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingTitle(true)}
                  className="block w-full truncate text-left text-[15px] font-bold tracking-tight"
                  title="Tap to rename project"
                >
                  {project.name}
                </button>
              )}
              <p className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-[var(--on-surface-muted)]">
                {saveState === 'saving' ? (
                  <>
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    Saving…
                  </>
                ) : (
                  <>
                    <Check className="h-2.5 w-2.5 text-[var(--success)]" />
                    Saved offline
                  </>
                )}
              </p>
            </div>
          </div>

          {project.questions.length > 0 && (
            <Link
              href={`/cbt?id=${project.id}`}
              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full bg-[var(--primary)] px-3.5 text-[12px] font-bold text-[var(--on-primary)]"
            >
              <Play className="h-3 w-3 fill-current" />
              Start CBT
            </Link>
          )}
        </div>

        {/* Horizontal Scrollable Stepper Chips */}
        <div
          role="tablist"
          aria-label="CBT creation workflow steps"
          className="no-scrollbar flex items-center gap-1.5 overflow-x-auto px-3 pb-2.5"
        >
          {steps.map((s) => {
            const Icon = s.icon;
            const active = step === s.id;
            return (
              <button
                key={s.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => selectStep(s.id)}
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12px] font-bold whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[var(--primary-container)] text-[var(--on-primary-container)]'
                    : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {s.label}
                {s.badge && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums ${
                      active
                        ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                        : 'bg-[var(--surface-container-low)] text-[var(--on-surface-muted)]'
                    }`}
                  >
                    {s.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </header>

      {/* Active Studio Stage */}
      <main className="safe-pb flex-1 p-3">
        {step === 'crop' && (
          <PdfCropperStage
            project={project}
            onProjectChange={handleProjectChange}
            recropRequest={recropRequest}
            onClearRecropRequest={() => setRecropRequest(null)}
            onGoToStep={(target) => selectStep(target)}
          />
        )}
        {step === 'questions' && (
          <QuestionsStage
            project={project}
            onProjectChange={handleProjectChange}
            onRecropPart={(req) => {
              setRecropRequest(req);
              selectStep('crop');
            }}
            onGoToCrop={() => selectStep('crop')}
          />
        )}
        {step === 'answer-key' && (
          <AnswerKeyStage project={project} onProjectChange={handleProjectChange} />
        )}
        {step === 'json' && (
          <JsonStudioStage
            project={project}
            onProjectChange={handleProjectChange}
            onGoToStep={(target) => selectStep(target)}
          />
        )}
        {step === 'preview' && (
          <PreviewCbtStage
            project={project}
            onProjectChange={handleProjectChange}
            onGoToStep={(target) => selectStep(target)}
          />
        )}
        {step === 'export' && <ExportZipStage project={project} />}
      </main>
    </div>
  );
}

export default function ProjectStudioPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto flex min-h-[100dvh] max-w-2xl items-center justify-center bg-[var(--surface)]">
          <Loader2 className="h-7 w-7 animate-spin text-[var(--primary)]" />
        </div>
      }
    >
      <ProjectStudioInner />
    </Suspense>
  );
}
