'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Edit3,
  Eye,
  FileText,
  Loader2,
  MoreVertical,
  Play,
  Trash2,
} from 'lucide-react';
import type { StudioProject } from '@/lib/pdf2cbt/types';
import { deleteProject, duplicateProject } from '@/lib/storage/db';
import { exportProjectToPdf2CbtZip, triggerFileDownload } from '@/lib/pdf2cbt/zip';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { useApp } from '@/components/AppProvider';

interface ProjectCardProps {
  project: StudioProject;
  onChanged: () => void;
}

export function formatRelativeTime(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function ProjectCard({ project, onChanged }: ProjectCardProps) {
  const { settings, toast } = useApp();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const qCount = project.questions.length;
  const verifiedCount = project.questions.filter(
    (q) => q.answerKey.correctAnswer !== null && q.answerKey.verified,
  ).length;
  const subjects = Array.from(new Set(project.questions.map((q) => q.subject)));

  const handleDuplicate = async () => {
    setBusy('Duplicating…');
    try {
      const copy = await duplicateProject(project.id);
      if (copy) {
        toast(`Created "${copy.name}"`, 'success');
        onChanged();
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to duplicate.', 'error');
    } finally {
      setBusy(null);
      setMenuOpen(false);
    }
  };

  const handleQuickExport = async () => {
    setBusy('Exporting ZIP…');
    try {
      const mode = project.sourcePdfBlobId ? settings.defaultExportMode : 'pre-generated-png';
      const { blob } = await exportProjectToPdf2CbtZip(project, {
        mode,
        includeAnswerKey: true,
        compressionLevel: settings.zipCompressionLevel,
        renderScale: settings.cropRenderScale,
      });
      const slug =
        project.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_|_$/g, '') || 'pdf2cbt_test';
      triggerFileDownload(blob, `${slug}.zip`);
      toast(`Downloaded ${slug}.zip`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Export blocked — inspect Export tab in Studio.', 'error');
    } finally {
      setBusy(null);
      setMenuOpen(false);
    }
  };

  const handleDelete = async () => {
    setBusy('Deleting…');
    try {
      await deleteProject(project.id);
      toast(`Deleted "${project.name}"`, 'default');
      setConfirmDelete(false);
      setMenuOpen(false);
      onChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed.', 'error');
      setBusy(null);
    }
  };

  return (
    <>
      <article className="m3-card p-3.5 transition-colors">
        <div className="flex items-start justify-between gap-2">
          <Link href={`/studio?id=${project.id}`} className="min-w-0 flex-1">
            <h3 className="truncate text-[15px] font-bold tracking-tight text-[var(--on-surface)]">
              {project.name}
            </h3>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] font-medium text-[var(--on-surface-muted)]">
              <span className="inline-flex items-center gap-1 tabular-nums">
                <FileText className="h-3.5 w-3.5" />
                {qCount} Q{qCount !== 1 ? 's' : ''}
              </span>
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Clock className="h-3.5 w-3.5" />
                {project.durationMinutes}m
              </span>
              {qCount > 0 && (
                <span
                  className={`inline-flex items-center gap-0.5 tabular-nums ${
                    verifiedCount === qCount
                      ? 'font-semibold text-[var(--success)]'
                      : 'text-[var(--on-surface-muted)]'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {verifiedCount}/{qCount} keys
                </span>
              )}
              <span>· {formatRelativeTime(project.updatedAt)}</span>
            </div>
          </Link>

          <button
            type="button"
            onClick={() => {
              setConfirmDelete(false);
              setMenuOpen(true);
            }}
            className="-mt-1 -mr-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--on-surface-variant)] hover:bg-[var(--surface-container)]"
            aria-label={`More actions for ${project.name}`}
          >
            <MoreVertical className="h-4 w-4" />
          </button>
        </div>

        {subjects.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1">
            {subjects.slice(0, 4).map((s) => (
              <span
                key={s}
                className="rounded-full bg-[var(--surface-container)] px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--on-surface-variant)]"
              >
                {s}
              </span>
            ))}
            {project.sourcePdfBlobId && (
              <span className="rounded-full bg-[var(--primary-container)]/65 px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--on-primary-container)]">
                PDF
              </span>
            )}
          </div>
        )}

        <div className="mt-3 flex items-center gap-2">
          <Link
            href={`/studio?id=${project.id}`}
            className="m3-btn m3-btn-outline h-10 min-h-0 flex-1 px-3 text-[12.5px]"
          >
            <Edit3 className="h-3.5 w-3.5" />
            Edit Studio
          </Link>
          {qCount > 0 ? (
            <Link
              href={`/cbt?id=${project.id}`}
              className="m3-btn m3-btn-tonal h-10 min-h-0 flex-1 px-3 text-[12.5px]"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Attempt CBT
            </Link>
          ) : (
            <Link
              href={`/studio?id=${project.id}&step=crop`}
              className="m3-btn m3-btn-tonal h-10 min-h-0 flex-1 px-3 text-[12.5px]"
            >
              Crop PDF
            </Link>
          )}
        </div>
      </article>

      <BottomSheet
        open={menuOpen}
        onClose={() => !busy && setMenuOpen(false)}
        title={project.name}
        subtitle={`${qCount} question${qCount !== 1 ? 's' : ''} · Saved offline on device`}
      >
        {confirmDelete ? (
          <div className="space-y-4">
            <p className="text-[13.5px] leading-relaxed text-[var(--on-surface-variant)]">
              Permanently delete <strong>{project.name}</strong> along with its stored PDF, cropped images, and past test attempts from this browser?
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="m3-btn m3-btn-outline flex-1"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={handleDelete}
                className="m3-btn m3-btn-danger flex-1"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                Delete
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            {busy && (
              <div className="mb-2 flex items-center gap-2 rounded-2xl bg-[var(--primary-container)] px-3.5 py-2.5 text-xs font-semibold text-[var(--on-primary-container)]">
                <Loader2 className="h-4 w-4 animate-spin" />
                {busy}
              </div>
            )}
            <Link
              href={`/studio?id=${project.id}`}
              onClick={() => setMenuOpen(false)}
              className="flex h-12 items-center gap-3 rounded-2xl px-3.5 text-sm font-semibold hover:bg-[var(--surface-container)]"
            >
              <Edit3 className="h-4 w-4 text-[var(--primary)]" />
              Open in Cropping Studio
            </Link>
            <Link
              href={`/studio?id=${project.id}&step=preview`}
              onClick={() => setMenuOpen(false)}
              className="flex h-12 items-center gap-3 rounded-2xl px-3.5 text-sm font-semibold hover:bg-[var(--surface-container)]"
            >
              <Eye className="h-4 w-4 text-[var(--secondary)]" />
              Preview CBT Instructions
            </Link>
            <button
              type="button"
              disabled={Boolean(busy) || qCount === 0}
              onClick={handleQuickExport}
              className="flex h-12 w-full items-center gap-3 rounded-2xl px-3.5 text-left text-sm font-semibold hover:bg-[var(--surface-container)] disabled:opacity-40"
            >
              <Download className="h-4 w-4 text-[var(--on-surface-variant)]" />
              Export pdf2cbt ZIP
            </button>
            <Link
              href={`/studio?id=${project.id}&step=export`}
              onClick={() => setMenuOpen(false)}
              className="flex h-12 items-center gap-3 rounded-2xl px-3.5 text-sm font-semibold hover:bg-[var(--surface-container)]"
            >
              <FileText className="h-4 w-4 text-[var(--on-surface-variant)]" />
              Export Options &amp; Manifest
            </Link>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={handleDuplicate}
              className="flex h-12 w-full items-center gap-3 rounded-2xl px-3.5 text-left text-sm font-semibold hover:bg-[var(--surface-container)] disabled:opacity-40"
            >
              <Copy className="h-4 w-4 text-[var(--on-surface-variant)]" />
              Duplicate Project
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => setConfirmDelete(true)}
              className="flex h-12 w-full items-center gap-3 rounded-2xl px-3.5 text-left text-sm font-semibold text-[var(--error)] hover:bg-[var(--error-container)]/45"
            >
              <Trash2 className="h-4 w-4" />
              Delete Project
            </button>
          </div>
        )}
      </BottomSheet>
    </>
  );
}
