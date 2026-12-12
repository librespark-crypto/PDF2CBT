'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Crop,
  Eye,
  EyeOff,
  FileUp,
  Grid2x2,
  Hand,
  ImagePlus,
  Loader2,
  Maximize2,
  Move,
  Plus,
  Redo2,
  RotateCw,
  ScanSearch,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Wand2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  cropPdfRegionToPngBlob,
  destroyPdfDoc,
  detectQuestionsOnPdfPage,
  openPdfFromBlob,
  releaseCanvas,
  renderPdfPageToCanvas,
  renderPdfThumbnailDataUrl,
  type DetectedQuestionBox,
  type RenderedPageInfo,
} from '@/lib/pdf/engine';
import { getCanonicalImageFilename, optionNumberToLabel } from '@/lib/pdf2cbt/schema';
import type {
  CropPartRole,
  PdfCropperCoords,
  QuestionType,
  StudioProject,
  StudioQuestion,
} from '@/lib/pdf2cbt/types';
import { deleteBlob, getBlob, putBlob, sha256Hex } from '@/lib/storage/db';
import { readImageDimensions } from '@/lib/pdf2cbt/zip';
import { useApp } from '@/components/AppProvider';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { PatternCropperPanel } from '@/components/studio/PatternCropperPanel';
import {
  mergePatternQuestionsIntoProject,
  type PatternCropResult,
} from '@/lib/pattern-cropper/engine';

type Rect = { x1: number; y1: number; x2: number; y2: number };
type HandleKind = 'new' | 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export type RecropRequest = {
  questionId: string;
  partId: string;
  page: number;
  coords: PdfCropperCoords;
  rotation?: number;
};

interface PdfCropperStageProps {
  project: StudioProject;
  onProjectChange: (next: StudioProject) => Promise<void> | void;
  recropRequest: RecropRequest | null;
  onClearRecropRequest: () => void;
  onGoToStep: (step: 'questions' | 'answer-key' | 'json' | 'preview' | 'export') => void;
}

const MIN_RECT_PT = 16;

function normalizeRect(r: Rect, maxW: number, maxH: number): Rect {
  const x1 = Math.max(0, Math.min(maxW - MIN_RECT_PT, Math.min(r.x1, r.x2)));
  const y1 = Math.max(0, Math.min(maxH - MIN_RECT_PT, Math.min(r.y1, r.y2)));
  const x2 = Math.max(x1 + MIN_RECT_PT, Math.min(maxW, Math.max(r.x1, r.x2)));
  const y2 = Math.max(y1 + MIN_RECT_PT, Math.min(maxH, Math.max(r.y1, r.y2)));
  return {
    x1: Math.round(x1 * 10) / 10,
    y1: Math.round(y1 * 10) / 10,
    x2: Math.round(x2 * 10) / 10,
    y2: Math.round(y2 * 10) / 10,
  };
}

export function PdfCropperStage({
  project,
  onProjectChange,
  recropRequest,
  onClearRecropRequest,
  onGoToStep,
}: PdfCropperStageProps) {
  const { settings, toast } = useApp();
  const viewportWrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);

  const [pdfReady, setPdfReady] = useState(false);
  const [patternPdfDoc, setPatternPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pdfLoadingPct, setPdfLoadingPct] = useState(0);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState(project.sourcePdfPageCount || 0);
  const [pageNum, setPageNum] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [zoom, setZoom] = useState(1); // 1 = fit to container width
  const [containerWidth, setContainerWidth] = useState(360);
  const [renderingPage, setRenderingPage] = useState(false);
  const [pageInfo, setPageInfo] = useState<RenderedPageInfo | null>(null);

  const [tool, setTool] = useState<'crop' | 'pan'>(settings.defaultCropTool || 'crop');
  const [showOverlays, setShowOverlays] = useState(true);
  const [showNudge, setShowNudge] = useState(false);
  const [nudgeMode, setNudgeMode] = useState<'move' | 'expand' | 'shrink'>('move');
  const [nudgeStep, setNudgeStep] = useState<2 | 8>(2);

  // Target attachment mode
  const [targetRole, setTargetRole] = useState<CropPartRole>('stem');
  const [attachQuestionId, setAttachQuestionId] = useState<string>('');
  const [optionIndex, setOptionIndex] = useState<number>(1);

  // Active selection box + undo/redo stack
  const [activeRect, setActiveRect] = useState<Rect | null>(null);
  const [history, setHistory] = useState<Array<Rect | null>>([null]);
  const [historyIdx, setHistoryIdx] = useState(0);

  // Editing existing question part
  const [editingTarget, setEditingTarget] = useState<{ questionId: string; partId: string } | null>(null);

  // Auto-detected candidate boxes on current page
  const [detecting, setDetecting] = useState(false);
  const [detectedBoxes, setDetectedBoxes] = useState<DetectedQuestionBox[]>([]);
  const [batchCropping, setBatchCropping] = useState<string | null>(null);

  // Thumbnails & Jump drawer
  const [thumbsOpen, setThumbsOpen] = useState(false);
  const [jumpInput, setJumpInput] = useState('1');
  const [thumbCache, setThumbCache] = useState<Record<number, string>>({});

  // Save Crop confirmation bottom sheet
  const [saveSheetOpen, setSaveSheetOpen] = useState(false);

  // Pattern Mode (Text Pattern Based Auto-crop) bottom sheet
  const [patternOpen, setPatternOpen] = useState(false);
  const [previewBlob, setPreviewBlob] = useState<{ blob: Blob; url: string; width: number; height: number } | null>(null);
  const [croppingPreview, setCroppingPreview] = useState(false);
  const [savingCrop, setSavingCrop] = useState(false);

  // Form fields for crop save sheet
  const nextAutoQue = useMemo(() => {
    if (project.questions.length === 0) return 1;
    return Math.max(...project.questions.map((q) => q.que)) + 1;
  }, [project.questions]);

  const [formQue, setFormQue] = useState<string>(String(nextAutoQue));
  const [formSubject, setFormSubject] = useState(project.defaultSubject || 'Physics');
  const [formSection, setFormSection] = useState(project.defaultSection || 'Physics Section 1');
  const [newSubjectName, setNewSubjectName] = useState('');
  const [newSectionName, setNewSectionName] = useState('');
  const [addingSubject, setAddingSubject] = useState(false);
  const [addingSection, setAddingSection] = useState(false);
  const [formType, setFormType] = useState<QuestionType>('mcq');
  const [formOptions, setFormOptions] = useState('4');
  const [formCm, setFormCm] = useState(String(project.defaultMarks.cm));
  const [formPm, setFormPm] = useState(String(project.defaultMarks.pm));
  const [formIm, setFormIm] = useState(String(project.defaultMarks.im));



  // Push rect snapshot to undo stack
  const commitRectHistory = useCallback(
    (rect: Rect | null) => {
      setActiveRect(rect);
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIdx + 1);
        const next = [...sliced.slice(-24), rect];
        setHistoryIdx(next.length - 1);
        return next;
      });
    },
    [historyIdx],
  );

  const handleUndo = () => {
    if (historyIdx <= 0) return;
    const nextIdx = historyIdx - 1;
    setHistoryIdx(nextIdx);
    setActiveRect(history[nextIdx]);
  };

  const handleRedo = () => {
    if (historyIdx >= history.length - 1) return;
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    setActiveRect(history[nextIdx]);
  };

  // Measure viewer container width
  useEffect(() => {
    const el = viewportWrapRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.max(280, Math.floor(el.clientWidth - 16));
      setContainerWidth(w);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pdfReady]);

  // Open source PDF lazily whenever blobId changes
  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    void Promise.resolve().then(() => { setPdfReady(false); setPdfError(null); setPdfLoadingPct(0); setThumbCache({}); });

    const load = async () => {
      if (pdfDocRef.current) {
        await destroyPdfDoc(pdfDocRef.current);
        pdfDocRef.current = null;
      }
      if (!project.sourcePdfBlobId) {
        setNumPages(0);
        return;
      }
      try {
        const blob = await getBlob(project.sourcePdfBlobId);
        if (!blob) {
          if (!cancelled) setPdfError('Attached PDF file was not found in browser IndexedDB.');
          return;
        }
        const doc = await openPdfFromBlob(blob, (loaded, total) => {
          if (!cancelled && total > 0) setPdfLoadingPct(Math.min(99, Math.round((loaded / total) * 100)));
        });
        if (cancelled) {
          await destroyPdfDoc(doc);
          return;
        }
        pdfDocRef.current = doc;
        setPatternPdfDoc(doc);
        setNumPages(doc.numPages);
        setPageNum((p) => Math.max(1, Math.min(doc.numPages, p)));
        setPdfLoadingPct(100);
        setPdfReady(true);
      } catch (err) {
        if (!cancelled) {
          setPdfError(err instanceof Error ? err.message : 'Unable to open PDF document.');
        }
      }
    };

    load();
    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
      }
      releaseCanvas(canvas);
      if (pdfDocRef.current) {
        destroyPdfDoc(pdfDocRef.current);
        pdfDocRef.current = null;
      }
    };
  }, [project.sourcePdfBlobId]);

  // Render ONLY the current active PDF page lazily
  useEffect(() => {
    if (!pdfReady || !pdfDocRef.current || !canvasRef.current) return;
    let cancelled = false;
    setRenderingPage(true);
    const targetCssWidth = Math.round(containerWidth * zoom);

    renderPdfPageToCanvas({
      pdf: pdfDocRef.current,
      pageNumber: pageNum,
      canvas: canvasRef.current,
      targetCssWidth,
      rotation,
      previousTask: renderTaskRef.current,
      onTaskCreated: (t) => {
        renderTaskRef.current = t;
      },
    })
      .then((info) => {
        if (!cancelled) {
          setPageInfo(info);
          setRenderingPage(false);
        }
      })
      .catch((err: unknown) => {
        const name = (err as { name?: string })?.name;
        if (!cancelled && name !== 'RenderingCancelledException') {
          setRenderingPage(false);
          toast('Page render interrupted — tap Fit to reload.', 'warning');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [pdfReady, pageNum, rotation, zoom, containerWidth, toast]);

  // Honor external re-crop request coming from Questions tab
  useEffect(() => {
    if (!recropRequest) return;
    const q = project.questions.find((item) => item.id === recropRequest.questionId);
    if (q) {
      void Promise.resolve().then(() => {
      setPageNum(Math.max(1, recropRequest.page));
      setRotation(recropRequest.rotation ?? 0);
      setEditingTarget({ questionId: recropRequest.questionId, partId: recropRequest.partId });
      setFormQue(String(q.que));
      setFormSubject(q.subject);
      setFormSection(q.section);
      setFormType(q.type);
      setFormOptions(q.answerOptions || '4');
      setFormCm(String(q.marks.cm));
      setFormPm(String(q.marks.pm));
      setFormIm(String(q.marks.im));
      const rect: Rect = {
        x1: recropRequest.coords.x1,
        y1: recropRequest.coords.y1,
        x2: recropRequest.coords.x2,
        y2: recropRequest.coords.y2,
      };
      commitRectHistory(rect);
      setTool('crop');
      toast(`Adjust crop for Q.${q.que} and tap Save Crop`, 'default');
      });
    }
    onClearRecropRequest();
  }, [recropRequest, project.questions, commitRectHistory, onClearRecropRequest, toast]);

  // Clean up preview blob URL when closed/changed
  useEffect(() => {
    return () => {
      if (previewBlob?.url) URL.revokeObjectURL(previewBlob.url);
    };
  }, [previewBlob]);

  // Lazy load page thumbnails only when thumbnail drawer is open (in small sequential batches to protect RAM)
  useEffect(() => {
    if (!thumbsOpen || !pdfDocRef.current || numPages === 0) return;
    let cancelled = false;
    const renderBatch = async () => {
      const pdf = pdfDocRef.current;
      if (!pdf) return;
      const start = Math.max(1, pageNum - 6);
      const end = Math.min(numPages, start + 19);
      for (let p = start; p <= end; p++) {
        if (cancelled) return;
        if (thumbCache[p]) continue;
        try {
          const url = await renderPdfThumbnailDataUrl(pdf, p, 108);
          if (!cancelled && url) {
            setThumbCache((prev) => ({ ...prev, [p]: url }));
          }
        } catch {
          // continue gracefully
        }
      }
    };
    renderBatch();
    return () => {
      cancelled = true;
    };
  }, [thumbsOpen, numPages, pageNum, thumbCache]);

  const currentPageOverlays = useMemo(() => {
    const list: Array<{
      question: StudioQuestion;
      partIndex: number;
      part: StudioQuestion['parts'][number];
    }> = [];
    for (const q of project.questions) {
      q.parts.forEach((part, idx) => {
        if (part.coords.page === pageNum) {
          list.push({ question: q, partIndex: idx, part });
        }
      });
    }
    return list;
  }, [project.questions, pageNum]);

  // Pointer interaction state for smooth touch box drawing / dragging / resizing
  const gestureRef = useRef<{
    handle: HandleKind;
    startX: number;
    startY: number;
    orig: Rect;
    rectEl: DOMRect;
  } | null>(null);
  const overlayLayerRef = useRef<HTMLDivElement>(null);
  const pinchRef = useRef<{ dist: number; startZoom: number } | null>(null);
  const liveRectRef = useRef<Rect | null>(null);
  useEffect(() => {
    liveRectRef.current = activeRect;
  }, [activeRect]);

  const clientToPdfPt = (clientX: number, clientY: number, box: DOMRect) => {
    if (!pageInfo) return { x: 0, y: 0 };
    const x = ((clientX - box.left) / Math.max(1, box.width)) * pageInfo.baseWidth;
    const y = ((clientY - box.top) / Math.max(1, box.height)) * pageInfo.baseHeight;
    return {
      x: Math.max(0, Math.min(pageInfo.baseWidth, x)),
      y: Math.max(0, Math.min(pageInfo.baseHeight, y)),
    };
  };

  const startHandleGesture = (handle: HandleKind, e: React.PointerEvent) => {
    if (!pageInfo || !overlayLayerRef.current) return;
    if (tool !== 'crop' && handle === 'new') return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const box = overlayLayerRef.current.getBoundingClientRect();
    const pt = clientToPdfPt(e.clientX, e.clientY, box);

    if (handle === 'new') {
      setEditingTarget(null);
      const seed: Rect = { x1: pt.x, y1: pt.y, x2: pt.x + 2, y2: pt.y + 2 };
      gestureRef.current = { handle: 'new', startX: pt.x, startY: pt.y, orig: seed, rectEl: box };
      liveRectRef.current = seed;
      setActiveRect(seed);
    } else if (activeRect) {
      gestureRef.current = {
        handle,
        startX: pt.x,
        startY: pt.y,
        orig: { ...activeRect },
        rectEl: box,
      };
    }
  };

  const moveHandleGesture = (e: React.PointerEvent) => {
    const g = gestureRef.current;
    if (!g || !pageInfo) return;
    e.stopPropagation();
    const pt = clientToPdfPt(e.clientX, e.clientY, g.rectEl);
    const dx = pt.x - g.startX;
    const dy = pt.y - g.startY;
    const { orig, handle } = g;
    let next: Rect = { ...orig };

    if (handle === 'new') {
      next = {
        x1: Math.min(g.startX, pt.x),
        y1: Math.min(g.startY, pt.y),
        x2: Math.max(g.startX, pt.x),
        y2: Math.max(g.startY, pt.y),
      };
    } else if (handle === 'move') {
      const w = orig.x2 - orig.x1;
      const h = orig.y2 - orig.y1;
      const nx1 = Math.max(0, Math.min(pageInfo.baseWidth - w, orig.x1 + dx));
      const ny1 = Math.max(0, Math.min(pageInfo.baseHeight - h, orig.y1 + dy));
      next = { x1: nx1, y1: ny1, x2: nx1 + w, y2: ny1 + h };
    } else {
      if (handle.includes('w')) next.x1 = Math.max(0, Math.min(orig.x2 - MIN_RECT_PT, orig.x1 + dx));
      if (handle.includes('e')) next.x2 = Math.min(pageInfo.baseWidth, Math.max(orig.x1 + MIN_RECT_PT, orig.x2 + dx));
      if (handle.includes('n')) next.y1 = Math.max(0, Math.min(orig.y2 - MIN_RECT_PT, orig.y1 + dy));
      if (handle.includes('s')) next.y2 = Math.min(pageInfo.baseHeight, Math.max(orig.y1 + MIN_RECT_PT, orig.y2 + dy));
    }

    liveRectRef.current = next;
    setActiveRect(next);
  };

  const endHandleGesture = () => {
    const g = gestureRef.current;
    if (!g || !pageInfo) return;
    gestureRef.current = null;
    const cur = liveRectRef.current;
    if (!cur) return;
    if (cur.x2 - cur.x1 < MIN_RECT_PT || cur.y2 - cur.y1 < MIN_RECT_PT) {
      // Accidental tap — clear tiny rectangle
      setActiveRect(g.handle === 'new' ? null : g.orig);
      return;
    }
    commitRectHistory(normalizeRect(cur, pageInfo.baseWidth, pageInfo.baseHeight));
  };

  const applyNudge = (dir: 'up' | 'down' | 'left' | 'right') => {
    if (!activeRect || !pageInfo) return;
    const step = nudgeStep;
    const r = { ...activeRect };
    if (nudgeMode === 'move') {
      const d = dir === 'left' || dir === 'up' ? -step : step;
      if (dir === 'left' || dir === 'right') {
        const w = r.x2 - r.x1;
        r.x1 = Math.max(0, Math.min(pageInfo.baseWidth - w, r.x1 + d));
        r.x2 = r.x1 + w;
      } else {
        const h = r.y2 - r.y1;
        r.y1 = Math.max(0, Math.min(pageInfo.baseHeight - h, r.y1 + d));
        r.y2 = r.y1 + h;
      }
    } else if (nudgeMode === 'expand') {
      if (dir === 'left') r.x1 = Math.max(0, r.x1 - step);
      if (dir === 'right') r.x2 = Math.min(pageInfo.baseWidth, r.x2 + step);
      if (dir === 'up') r.y1 = Math.max(0, r.y1 - step);
      if (dir === 'down') r.y2 = Math.min(pageInfo.baseHeight, r.y2 + step);
    } else {
      if (dir === 'left') r.x1 = Math.min(r.x2 - MIN_RECT_PT, r.x1 + step);
      if (dir === 'right') r.x2 = Math.max(r.x1 + MIN_RECT_PT, r.x2 - step);
      if (dir === 'up') r.y1 = Math.min(r.y2 - MIN_RECT_PT, r.y1 + step);
      if (dir === 'down') r.y2 = Math.max(r.y1 + MIN_RECT_PT, r.y2 - step);
    }
    commitRectHistory(normalizeRect(r, pageInfo.baseWidth, pageInfo.baseHeight));
  };

  // Auto-detect question bounding boxes from current PDF page's text layout
  const handleAutoDetect = async () => {
    if (!pdfDocRef.current) return;
    setDetecting(true);
    try {
      const boxes = await detectQuestionsOnPdfPage(pdfDocRef.current, pageNum, rotation);
      setDetectedBoxes(boxes);
      if (boxes.length === 0) {
        toast('No selectable Q.1 / 1. anchors found on this page (scanned PDF?). Draw boxes manually.', 'warning');
      } else {
        toast(`Detected ${boxes.length} question region${boxes.length > 1 ? 's' : ''} on page ${pageNum}`, 'success');
      }
    } catch {
      toast('Auto-detection failed on this page. Use manual box cropping.', 'error');
    } finally {
      setDetecting(false);
    }
  };

  // Batch crop all auto-detected boxes on the current page
  const handleCropAllDetected = async () => {
    if (!pdfDocRef.current || detectedBoxes.length === 0) return;
    let workingQuestions = [...project.questions];
    const now = Date.now();
    try {
      for (let i = 0; i < detectedBoxes.length; i++) {
        const box = detectedBoxes[i];
        setBatchCropping(`Cropping ${i + 1}/${detectedBoxes.length} (Q.${box.que})...`);
        const { blob, width, height } = await cropPdfRegionToPngBlob({
          pdf: pdfDocRef.current,
          coords: box.coords,
          scale: settings.cropRenderScale,
          rotation,
        });

        const existingIdx = workingQuestions.findIndex(
          (q) => q.section === formSection && q.que === box.que,
        );
        const qNum = existingIdx >= 0
          ? Math.max(0, ...workingQuestions.map((q) => q.que)) + 1
          : box.que;

        const blobId = crypto.randomUUID();
        await putBlob({
          id: blobId,
          projectId: project.id,
          category: 'question-image',
          mimeType: 'image/png',
          filename: getCanonicalImageFilename(formSection, qNum, 1),
          blob,
        });

        const marks =
          box.guessedType === 'msq'
            ? { cm: 4, pm: 1, im: -2 }
            : box.guessedType === 'nat'
              ? { cm: 4, pm: 0, im: 0 }
              : { ...project.defaultMarks };

        workingQuestions = [
          ...workingQuestions,
          {
            id: crypto.randomUUID(),
            order: workingQuestions.length,
            que: qNum,
            subject: formSubject,
            section: formSection,
            type: box.guessedType,
            answerOptions: box.guessedType === 'nat' ? '' : '4',
            counterPrimary: 'upper-latin',
            counterSecondary: 'upper-pqrs',
            marks,
            parts: [
              {
                id: crypto.randomUUID(),
                blobId,
                coords: box.coords,
                role: 'stem',
                width,
                height,
                rotation,
              },
            ],
            answerKey: {
              correctAnswer: null,
              detectedAnswer: null,
              verified: false,
              manuallyEdited: false,
              source: 'none',
              updatedAt: now,
            },
          },
        ];
      }

      await onProjectChange({
        ...project,
        defaultSubject: formSubject,
        defaultSection: formSection,
        questions: workingQuestions,
      });
      setDetectedBoxes([]);
      toast(`Saved ${detectedBoxes.length} crisp questions from page ${pageNum}!`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Batch cropping failed.', 'error');
    } finally {
      setBatchCropping(null);
    }
  };

  // Open Save / Preview bottom sheet with lossless rendered crop preview
  const openSaveCropSheet = async (overrideQue?: number, overrideType?: QuestionType) => {
    if (!activeRect || !pdfDocRef.current) return;
    setCroppingPreview(true);
    setSaveSheetOpen(true);

    if (!editingTarget) {
      setFormQue(String(overrideQue ?? nextAutoQue));
      if (overrideType) {
        setFormType(overrideType);
        setFormOptions(overrideType === 'nat' ? '' : '4');
        if (overrideType === 'msq') {
          setFormCm('4');
          setFormPm('1');
          setFormIm('-2');
        } else if (overrideType === 'nat') {
          setFormCm('4');
          setFormPm('0');
          setFormIm('0');
        } else {
          setFormCm(String(project.defaultMarks.cm));
          setFormPm(String(project.defaultMarks.pm));
          setFormIm(String(project.defaultMarks.im));
        }
      }
      if (targetRole !== 'stem' && !attachQuestionId && project.questions.length > 0) {
        setAttachQuestionId(project.questions[project.questions.length - 1].id);
      }
    }

    try {
      const { blob, width, height } = await cropPdfRegionToPngBlob({
        pdf: pdfDocRef.current,
        coords: { page: pageNum, ...activeRect },
        scale: settings.cropRenderScale,
        rotation,
      });
      const url = URL.createObjectURL(blob);
      setPreviewBlob((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return { blob, url, width, height };
      });
    } catch (err) {
      setSaveSheetOpen(false);
      toast(err instanceof Error ? err.message : 'Could not crop selected area.', 'error');
    } finally {
      setCroppingPreview(false);
    }
  };

  const handleConfirmSaveCrop = async () => {
    if (!activeRect || !previewBlob) return;
    setSavingCrop(true);
    try {
      const now = Date.now();
      const coords: PdfCropperCoords = {
        page: pageNum,
        x1: Math.round(activeRect.x1 * 10) / 10,
        y1: Math.round(activeRect.y1 * 10) / 10,
        x2: Math.round(activeRect.x2 * 10) / 10,
        y2: Math.round(activeRect.y2 * 10) / 10,
      };

      // Mode 1: Updating an existing cropped part (re-crop)
      if (editingTarget) {
        const targetQ = project.questions.find((q) => q.id === editingTarget.questionId);
        if (!targetQ) throw new Error('Question no longer exists.');
        const partIdx = targetQ.parts.findIndex((p) => p.id === editingTarget.partId);
        const oldBlobId = partIdx >= 0 ? targetQ.parts[partIdx].blobId : '';
        const newBlobId = crypto.randomUUID();
        const queInt = Math.max(1, parseInt(formQue, 10) || targetQ.que);

        await putBlob({
          id: newBlobId,
          projectId: project.id,
          category: 'question-image',
          mimeType: 'image/png',
          filename: getCanonicalImageFilename(formSection, queInt, Math.max(1, partIdx + 1)),
          blob: previewBlob.blob,
        });
        if (oldBlobId) await deleteBlob(oldBlobId);

        const subjects = project.subjects.includes(formSubject)
          ? project.subjects
          : [...project.subjects, formSubject];
        const sections = project.sections.some((s) => s.subject === formSubject && s.section === formSection)
          ? project.sections
          : [...project.sections, { subject: formSubject, section: formSection, optionalQuestions: 0 }];

        const updatedQuestions = project.questions.map((q) => {
          if (q.id !== targetQ.id) return q;
          return {
            ...q,
            que: queInt,
            subject: formSubject,
            section: formSection,
            type: formType,
            answerOptions: formType === 'nat' ? '' : formOptions || '4',
            marks: {
              cm: parseFloat(formCm) || 0,
              pm: parseFloat(formPm) || 0,
              im: parseFloat(formIm) || 0,
            },
            parts: q.parts.map((p) =>
              p.id === editingTarget.partId
                ? {
                    ...p,
                    blobId: newBlobId,
                    coords,
                    width: previewBlob.width,
                    height: previewBlob.height,
                    rotation,
                  }
                : p,
            ),
          };
        });

        await onProjectChange({ ...project, subjects, sections, questions: updatedQuestions });
        setEditingTarget(null);
        commitRectHistory(null);
        setSaveSheetOpen(false);
        toast(`Updated Q.${queInt} crop`, 'success');
        return;
      }

      // Mode 2: Append diagram/part or separate Option image to an existing question
      if (targetRole !== 'stem' && attachQuestionId) {
        const targetQ = project.questions.find((q) => q.id === attachQuestionId);
        if (!targetQ) throw new Error('Select a question to attach this crop to.');
        const newBlobId = crypto.randomUUID();
        await putBlob({
          id: newBlobId,
          projectId: project.id,
          category: 'question-image',
          mimeType: 'image/png',
          filename: getCanonicalImageFilename(targetQ.section, targetQ.que, targetQ.parts.length + 1),
          blob: previewBlob.blob,
        });

        const updatedQuestions = project.questions.map((q) => {
          if (q.id !== targetQ.id) return q;
          return {
            ...q,
            parts: [
              ...q.parts,
              {
                id: crypto.randomUUID(),
                blobId: newBlobId,
                coords,
                role: targetRole,
                optionIndex: targetRole === 'option' ? optionIndex : undefined,
                width: previewBlob.width,
                height: previewBlob.height,
                rotation,
              },
            ],
          };
        });
        await onProjectChange({ ...project, questions: updatedQuestions });
        if (targetRole === 'option') setOptionIndex((n) => (n >= 4 ? 1 : n + 1));
        commitRectHistory(null);
        setSaveSheetOpen(false);
        toast(
          targetRole === 'option'
            ? `Saved Option ${optionNumberToLabel(optionIndex)} for Q.${targetQ.que}`
            : `Appended part ${targetQ.parts.length + 1} to Q.${targetQ.que}`,
          'success',
        );
        return;
      }

      // Mode 3: Create brand-new question with independent image asset
      const queInt = Math.max(1, parseInt(formQue, 10) || nextAutoQue);
      const duplicateInSection = project.questions.find(
        (q) => q.subject === formSubject && q.section === formSection && q.que === queInt,
      );
      if (duplicateInSection) {
        toast(`Q.${queInt} already exists in ${formSection}. Pick a unique number or use + Part.`, 'error');
        return;
      }

      const blobId = crypto.randomUUID();
      await putBlob({
        id: blobId,
        projectId: project.id,
        category: 'question-image',
        mimeType: 'image/png',
        filename: getCanonicalImageFilename(formSection, queInt, 1),
        blob: previewBlob.blob,
      });

      const subjects = project.subjects.includes(formSubject)
        ? project.subjects
        : [...project.subjects, formSubject];
      const sections = project.sections.some((s) => s.subject === formSubject && s.section === formSection)
        ? project.sections
        : [...project.sections, { subject: formSubject, section: formSection, optionalQuestions: 0 }];

      const newQ: StudioQuestion = {
        id: crypto.randomUUID(),
        order: project.questions.length,
        que: queInt,
        subject: formSubject,
        section: formSection,
        type: formType,
        answerOptions: formType === 'nat' ? '' : formOptions || (formType === 'msm' ? '4x4' : '4'),
        counterPrimary: 'upper-latin',
        counterSecondary: 'upper-pqrs',
        marks: {
          cm: parseFloat(formCm) || 0,
          pm: parseFloat(formPm) || 0,
          im: parseFloat(formIm) || 0,
        },
        parts: [
          {
            id: crypto.randomUUID(),
            blobId,
            coords,
            role: 'stem',
            width: previewBlob.width,
            height: previewBlob.height,
            rotation,
          },
        ],
        answerKey: {
          correctAnswer: null,
          detectedAnswer: null,
          verified: false,
          manuallyEdited: false,
          source: 'none',
          updatedAt: now,
        },
      };

      await onProjectChange({
        ...project,
        defaultSubject: formSubject,
        defaultSection: formSection,
        subjects,
        sections,
        questions: [...project.questions, newQ],
      });
      setAttachQuestionId(newQ.id);
      setFormQue(String(queInt + 1));
      commitRectHistory(null);
      setSaveSheetOpen(false);
      toast(`Saved Q.${queInt} (${formSection})`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save crop.', 'error');
    } finally {
      setSavingCrop(false);
    }
  };

  // Attach or replace source PDF right inside Studio
  const handleAttachPdf = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const hash = await sha256Hex(buf);
      const blob = new Blob([buf], { type: 'application/pdf' });
      const blobId = crypto.randomUUID();
      const doc = await openPdfFromBlob(blob);
      const pages = doc.numPages;
      await destroyPdfDoc(doc);

      if (project.sourcePdfBlobId) await deleteBlob(project.sourcePdfBlobId);
      await putBlob({
        id: blobId,
        projectId: project.id,
        category: 'source-pdf',
        mimeType: 'application/pdf',
        filename: 'questions.pdf',
        blob,
      });

      await onProjectChange({
        ...project,
        sourcePdfBlobId: blobId,
        sourcePdfName: file.name,
        sourcePdfPageCount: pages,
        pdfFileHash: hash,
        sourceMode: 'pdf',
      });
      setPageNum(1);
      toast(`Loaded ${file.name} (${pages} pages)`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not open PDF file.', 'error');
    }
  };

  const handleLoadSamplePdf = async () => {
    try {
      const res = await fetch('/sample-jee-paper.pdf');
      if (!res.ok) throw new Error('Sample PDF unavailable offline.');
      const blob = await res.blob();
      const file = new File([blob], 'sample-jee-paper.pdf', { type: 'application/pdf' });
      await handleAttachPdf(file);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load sample PDF.', 'error');
    }
  };

  // Upload a standalone image directly as a new question (handy for screenshots / no-PDF workflows)
  const handleUploadStandaloneImage = async (file: File) => {
    try {
      const dims = await readImageDimensions(file);
      const blobId = crypto.randomUUID();
      const qNum = nextAutoQue;
      await putBlob({
        id: blobId,
        projectId: project.id,
        category: 'question-image',
        mimeType: file.type || 'image/png',
        filename: getCanonicalImageFilename(formSection, qNum, 1),
        blob: file,
      });
      const newQ: StudioQuestion = {
        id: crypto.randomUUID(),
        order: project.questions.length,
        que: qNum,
        subject: formSubject,
        section: formSection,
        type: 'mcq',
        answerOptions: '4',
        counterPrimary: 'upper-latin',
        counterSecondary: 'upper-pqrs',
        marks: { ...project.defaultMarks },
        parts: [
          {
            id: crypto.randomUUID(),
            blobId,
            coords: { page: 1, x1: 0, y1: 0, x2: Math.max(10, dims.width), y2: Math.max(10, dims.height) },
            role: 'stem',
            width: dims.width,
            height: dims.height,
          },
        ],
        answerKey: {
          correctAnswer: null,
          detectedAnswer: null,
          verified: false,
          manuallyEdited: false,
          source: 'none',
          updatedAt: Date.now(),
        },
      };
      await onProjectChange({ ...project, questions: [...project.questions, newQ] });
      toast(`Added image as Q.${qNum}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not add image.', 'error');
    }
  };

  const sectionsForFormSubject = useMemo(() => {
    const filtered = project.sections.filter((s) => s.subject === formSubject).map((s) => s.section);
    if (filtered.length === 0) return [`${formSubject} Section 1`];
    return filtered;
  }, [project.sections, formSubject]);

  const toPctStyle = (r: Rect) => {
    if (!pageInfo) return {};
    return {
      left: `${(r.x1 / pageInfo.baseWidth) * 100}%`,
      top: `${(r.y1 / pageInfo.baseHeight) * 100}%`,
      width: `${((r.x2 - r.x1) / pageInfo.baseWidth) * 100}%`,
      height: `${((r.y2 - r.y1) / pageInfo.baseHeight) * 100}%`,
    };
  };

  // Empty state when project has no attached source PDF
  if (!project.sourcePdfBlobId) {
    return (
      <div className="space-y-4">
        <div className="m3-card flex flex-col items-center p-6 text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--primary-container)] text-[var(--on-primary-container)]">
            <FileUp className="h-7 w-7" />
          </div>
          <h2 className="text-[17px] font-bold">No Question Paper PDF Attached</h2>
          <p className="mt-1.5 max-w-xs text-[13px] leading-relaxed text-[var(--on-surface-muted)]">
            {project.questions.length > 0
              ? `This project already has ${project.questions.length} pre-cropped question image(s). Attach a PDF if you want to crop more pages.`
              : 'Select a JEE question paper PDF stored on your phone. Pages render lazily one at a time to protect device RAM.'}
          </p>
          <div className="mt-5 flex w-full flex-col gap-2.5">
            <label className="m3-btn m3-btn-primary w-full">
              <FileUp className="h-4 w-4" />
              Select Question Paper PDF
              <input
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleAttachPdf(f);
                  e.target.value = '';
                }}
              />
            </label>
            <button type="button" onClick={handleLoadSamplePdf} className="m3-btn m3-btn-tonal w-full">
              <Sparkles className="h-4 w-4" />
              Load Sample 3-Page JEE PDF
            </button>
            <label className="m3-btn m3-btn-outline w-full">
              <ImagePlus className="h-4 w-4" />
              Add Question Image Directly
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleUploadStandaloneImage(f);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </div>
        {project.questions.length > 0 && (
          <button
            type="button"
            onClick={() => onGoToStep('questions')}
            className="m3-btn m3-btn-secondary w-full"
          >
            Manage {project.questions.length} Existing Questions
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      {/* Row 1: Primary PDF Viewer & Tool Controls */}
      <div className="m3-card flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-2">
        {/* Page Nav */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setPageNum((p) => Math.max(1, p - 1));
              setDetectedBoxes([]);
              commitRectHistory(null);
            }}
            disabled={pageNum <= 1}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-container)] disabled:opacity-40"
            aria-label="Previous page"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setJumpInput(String(pageNum));
              setThumbsOpen(true);
            }}
            className="flex h-9 items-center gap-1 rounded-full bg-[var(--primary-container)] px-3 font-mono text-[12px] font-bold text-[var(--on-primary-container)] tabular-nums"
            aria-label="Jump to page or open thumbnails"
          >
            <Grid2x2 className="h-3.5 w-3.5" />
            {pageNum}/{numPages || '—'}
          </button>
          <button
            type="button"
            onClick={() => {
              setPageNum((p) => Math.min(numPages, p + 1));
              setDetectedBoxes([]);
              commitRectHistory(null);
            }}
            disabled={pageNum >= numPages}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-container)] disabled:opacity-40"
            aria-label="Next page"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {/* Crop / Pan / Pattern cropper mode selector */}
        <div className="flex items-center rounded-full bg-[var(--surface-container)] p-0.5">
          <button
            type="button"
            onClick={() => setTool('crop')}
            className={`flex h-8 items-center gap-1 rounded-full px-2.5 text-[12px] font-semibold transition-colors ${
              tool === 'crop'
                ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                : 'text-[var(--on-surface-variant)]'
            }`}
          >
            <Crop className="h-3.5 w-3.5" />
            Crop
          </button>
          <button
            type="button"
            onClick={() => setTool('pan')}
            className={`flex h-8 items-center gap-1 rounded-full px-2.5 text-[12px] font-semibold transition-colors ${
              tool === 'pan'
                ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                : 'text-[var(--on-surface-variant)]'
            }`}
          >
            <Hand className="h-3.5 w-3.5" />
            Pan
          </button>
          <button
            type="button"
            onClick={() => setPatternOpen(true)}
            disabled={!pdfReady}
            className="flex h-9 items-center gap-1 rounded-full px-2.5 text-[12px] font-semibold text-[var(--on-surface-variant)] disabled:opacity-40"
            aria-label="Pattern cropper mode"
          >
            <Wand2 className="h-3.5 w-3.5" />
            Pattern
          </button>
        </div>

        {/* Zoom + Rotate + Undo/Redo */}
        <div className="flex w-full items-center justify-between gap-1 border-t border-[var(--outline-variant)] pt-1.5 sm:w-auto sm:border-t-0 sm:pt-0">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.75, Math.round((z - 0.25) * 100) / 100))}
              className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-[var(--surface-container)]"
              aria-label="Zoom out"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="rounded-full bg-[var(--surface-container)] px-2 py-1 font-mono text-[11px] font-semibold tabular-nums"
              title="Fit page to width"
            >
              {zoom === 1 ? 'Fit' : `${Math.round(zoom * 100)}%`}
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100))}
              className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-[var(--surface-container)]"
              aria-label="Zoom in"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setRotation((r) => (r + 90) % 360)}
              className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-[var(--surface-container)]"
              aria-label="Rotate page 90 degrees"
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setShowOverlays((v) => !v)}
              className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-[var(--surface-container)]"
              aria-label={showOverlays ? 'Hide saved crops' : 'Show saved crops'}
              title={showOverlays ? 'Hide saved crops' : 'Show saved crops'}
            >
              {showOverlays ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4 opacity-50" />}
            </button>
            <button
              type="button"
              onClick={handleUndo}
              disabled={historyIdx <= 0}
              className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-[var(--surface-container)] disabled:opacity-35"
              aria-label="Undo crop change"
            >
              <Undo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={historyIdx >= history.length - 1}
              className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-[var(--surface-container)] disabled:opacity-35"
              aria-label="Redo crop change"
            >
              <Redo2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Row 2: Quick Action Strip (Auto-Detect, Target Role: Stem / Part / Option) */}
      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
        <button
          type="button"
          onClick={handleAutoDetect}
          disabled={!pdfReady || detecting}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[var(--secondary-container)] px-3 text-[11.5px] font-semibold text-[var(--on-secondary-container)] disabled:opacity-50"
        >
          {detecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="h-3.5 w-3.5" />}
          Detect Qs
        </button>

        {(['stem', 'diagram', 'option'] as CropPartRole[]).map((role) => (
          <button
            key={role}
            type="button"
            onClick={() => {
              setTargetRole(role);
              setEditingTarget(null);
              if (role !== 'stem' && !attachQuestionId && project.questions.length > 0) {
                setAttachQuestionId(project.questions[project.questions.length - 1].id);
              }
            }}
            className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11.5px] font-semibold ${
              targetRole === role && !editingTarget
                ? 'border-[var(--primary)] bg-[var(--primary-container)] text-[var(--on-primary-container)]'
                : 'border-[var(--outline-variant)] bg-[var(--surface-container-low)] text-[var(--on-surface-variant)]'
            }`}
          >
            {role === 'stem' ? `New Q.${nextAutoQue}` : role === 'diagram' ? '+ Part' : `+ Opt ${optionNumberToLabel(optionIndex)}`}
          </button>
        ))}

        <label className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2.5 text-[11.5px] font-semibold text-[var(--on-surface-variant)]">
          <FileUp className="h-3 w-3" />
          Swap PDF
          <input
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleAttachPdf(f);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      {/* Attachment selector when cropping extra part or option */}
      {targetRole !== 'stem' && !editingTarget && (
        <div className="flex items-center gap-2 rounded-2xl bg-[var(--surface-container)] px-3 py-2 text-[12px]">
          <span className="shrink-0 font-semibold text-[var(--on-surface-variant)]">Attach to:</span>
          {project.questions.length === 0 ? (
            <span className="text-[var(--on-surface-muted)]">Crop a question stem first.</span>
          ) : (
            <select
              value={attachQuestionId || project.questions[project.questions.length - 1].id}
              onChange={(e) => setAttachQuestionId(e.target.value)}
              className="min-w-0 flex-1 rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2 py-1 text-[12px] font-semibold"
            >
              {project.questions.map((q) => (
                <option key={q.id} value={q.id}>
                  Q.{q.que} · {q.section}
                </option>
              ))}
            </select>
          )}
          {targetRole === 'option' && (
            <div className="flex shrink-0 items-center gap-1">
              {[1, 2, 3, 4].map((idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setOptionIndex(idx)}
                  className={`h-7 w-7 rounded-full text-[11px] font-bold ${
                    optionIndex === idx
                      ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                      : 'bg-[var(--surface-container-low)] text-[var(--on-surface-variant)]'
                  }`}
                >
                  {optionNumberToLabel(idx)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Auto-detected banner */}
      {detectedBoxes.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--secondary)]/40 bg-[var(--secondary-container)] px-3.5 py-2 text-[12px] text-[var(--on-secondary-container)]">
          <span className="font-semibold">
            {batchCropping || `${detectedBoxes.length} detected — tap any dashed box or crop all`}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleCropAllDetected}
              disabled={Boolean(batchCropping)}
              className="rounded-full bg-[var(--secondary)] px-3 py-1 text-[11.5px] font-bold text-[var(--on-secondary)]"
            >
              {batchCropping ? 'Working...' : `Crop All (${detectedBoxes.length})`}
            </button>
            <button
              type="button"
              onClick={() => setDetectedBoxes([])}
              className="rounded-full px-2 py-1 text-[11.5px] font-semibold underline"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Main Scrollable / Pinch-Zoomable PDF Canvas Stage */}
      <div
        ref={viewportWrapRef}
        className="relative max-h-[58dvh] min-h-[340px] w-full overflow-auto rounded-[22px] border border-[var(--outline-variant)] bg-[var(--surface-dim)] p-2"
        onTouchStart={(e) => {
          if (e.touches.length === 2) {
            gestureRef.current = null;
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            pinchRef.current = { dist: Math.hypot(dx, dy), startZoom: zoom };
          }
        }}
        onTouchMove={(e) => {
          if (e.touches.length === 2 && pinchRef.current) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const ratio = Math.hypot(dx, dy) / Math.max(12, pinchRef.current.dist);
            const next = Math.max(0.75, Math.min(3, Math.round(pinchRef.current.startZoom * ratio * 20) / 20));
            setZoom(next);
          }
        }}
        onTouchEnd={() => {
          pinchRef.current = null;
        }}
      >
        {pdfError ? (
          <div className="flex h-[320px] flex-col items-center justify-center p-4 text-center">
            <p className="text-sm font-semibold text-[var(--error)]">{pdfError}</p>
            <button type="button" onClick={handleLoadSamplePdf} className="m3-btn m3-btn-tonal mt-3">
              Load Sample JEE PDF
            </button>
          </div>
        ) : !pdfReady ? (
          <div className="flex h-[320px] flex-col items-center justify-center gap-3 p-4">
            <Loader2 className="h-7 w-7 animate-spin text-[var(--primary)]" />
            <div className="w-48 overflow-hidden rounded-full bg-[var(--outline-variant)]">
              <div
                className="h-1.5 rounded-full bg-[var(--primary)] transition-all"
                style={{ width: `${Math.max(12, pdfLoadingPct)}%` }}
              />
            </div>
            <p className="text-xs font-medium text-[var(--on-surface-muted)] tabular-nums">
              Opening PDF lazily ({pdfLoadingPct}%)…
            </p>
          </div>
        ) : (
          <div
            className="relative mx-auto overflow-hidden rounded-xl bg-white shadow-sm"
            style={{
              width: pageInfo ? `${pageInfo.cssWidth}px` : `${Math.round(containerWidth * zoom)}px`,
              height: pageInfo ? `${pageInfo.cssHeight}px` : 'auto',
            }}
          >
            <canvas ref={canvasRef} className="block bg-white" />

            {renderingPage && (
              <div className="pointer-events-none absolute top-2 right-2 flex items-center gap-1.5 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-medium text-white">
                <Loader2 className="h-3 w-3 animate-spin" />
                Rendering
              </div>
            )}

            {/* Unified Touch + Pointer Interaction Layer */}
            <div
              ref={overlayLayerRef}
              onPointerDown={(e) => startHandleGesture('new', e)}
              onPointerMove={moveHandleGesture}
              onPointerUp={endHandleGesture}
              onPointerCancel={endHandleGesture}
              className={`absolute inset-0 select-none ${
                tool === 'crop' ? 'cursor-crosshair touch-none' : 'cursor-grab touch-pan-x touch-pan-y'
              }`}
            >
              {/* Already-saved question crop overlays on this page */}
              {showOverlays &&
                pageInfo &&
                currentPageOverlays.map(({ question, partIndex, part }) => {
                  const isBeingEdited =
                    editingTarget?.questionId === question.id && editingTarget?.partId === part.id;
                  if (isBeingEdited) return null;
                  const badge =
                    part.role === 'option' && part.optionIndex
                      ? `Q.${question.que} Opt ${optionNumberToLabel(part.optionIndex)}`
                      : partIndex > 0
                        ? `Q.${question.que} #${partIndex + 1}`
                        : `Q.${question.que}`;
                  return (
                    <button
                      key={part.id}
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingTarget({ questionId: question.id, partId: part.id });
                        setFormQue(String(question.que));
                        setFormSubject(question.subject);
                        setFormSection(question.section);
                        setFormType(question.type);
                        setFormOptions(question.answerOptions || '4');
                        setFormCm(String(question.marks.cm));
                        setFormPm(String(question.marks.pm));
                        setFormIm(String(question.marks.im));
                        commitRectHistory({
                          x1: part.coords.x1,
                          y1: part.coords.y1,
                          x2: part.coords.x2,
                          y2: part.coords.y2,
                        });
                        setTool('crop');
                      }}
                      style={toPctStyle(part.coords)}
                      className="absolute rounded-md border-2 border-[#1B8A5A] bg-[#1B8A5A]/12 text-left transition-colors hover:bg-[#1B8A5A]/20"
                      title={`Tap to re-crop ${badge}`}
                    >
                      <span className="inline-block rounded-br-md bg-[#1B8A5A] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                        {badge}
                      </span>
                    </button>
                  );
                })}

              {/* Proposed auto-detected candidate boxes */}
              {pageInfo &&
                detectedBoxes.map((box, i) => (
                  <button
                    key={`${box.que}-${i}`}
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingTarget(null);
                      setTargetRole('stem');
                      setFormQue(String(box.que));
                      setFormType(box.guessedType);
                      commitRectHistory({
                        x1: box.coords.x1,
                        y1: box.coords.y1,
                        x2: box.coords.x2,
                        y2: box.coords.y2,
                      });
                      setTool('crop');
                    }}
                    style={toPctStyle(box.coords)}
                    className="absolute rounded-md border-2 border-dashed border-[#0F766E] bg-[#0F766E]/10 text-left hover:bg-[#0F766E]/20"
                  >
                    <span className="inline-block rounded-br-md bg-[#0F766E] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                      Detected Q.{box.que} ({box.guessedType.toUpperCase()})
                    </span>
                  </button>
                ))}

              {/* Active Editable Crop Selection Box with 8 Touch-Friendly Handles */}
              {pageInfo && activeRect && (
                <div
                  style={{
                    ...toPctStyle(activeRect),
                    boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.34)',
                  }}
                  onPointerDown={(e) => startHandleGesture('move', e)}
                  className="absolute rounded-sm border-2 border-[#3F51B5] bg-[#3F51B5]/10 cursor-move touch-none"
                >
                  {/* Dimensions pill */}
                  <div className="pointer-events-none absolute -top-6 left-0 flex items-center gap-1 whitespace-nowrap rounded-full bg-[#3F51B5] px-2 py-0.5 font-mono text-[10px] font-bold text-white shadow">
                    <Move className="h-2.5 w-2.5" />
                    {editingTarget ? `Re-crop Q.${formQue}` : `${Math.round(activeRect.x2 - activeRect.x1)}×${Math.round(activeRect.y2 - activeRect.y1)} pt`}
                  </div>

                  {/* Subtle rule-of-thirds guides for alignment */}
                  <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-[#3F51B5]/35" />
                  <div className="pointer-events-none absolute inset-y-0 left-1/2 border-l border-dashed border-[#3F51B5]/35" />

                  {/* 4 Corner Handles (visual 16px, touch hit zone 36px) */}
                  {(
                    [
                      ['nw', '-top-4 -left-4 cursor-nwse-resize'],
                      ['ne', '-top-4 -right-4 cursor-nesw-resize'],
                      ['sw', '-bottom-4 -left-4 cursor-nesw-resize'],
                      ['se', '-bottom-4 -right-4 cursor-nwse-resize'],
                    ] as const
                  ).map(([h, pos]) => (
                    <div
                      key={h}
                      onPointerDown={(e) => startHandleGesture(h, e)}
                      className={`absolute ${pos} flex h-9 w-9 items-center justify-center touch-none`}
                      aria-label={`Resize ${h}`}
                    >
                      <span className="h-4 w-4 rounded-full border-2 border-white bg-[#3F51B5] shadow-md" />
                    </div>
                  ))}

                  {/* 4 Mid-Edge Handles */}
                  {(
                    [
                      ['n', '-top-3.5 left-1/2 -translate-x-1/2 cursor-ns-resize', 'h-2 w-7'],
                      ['s', '-bottom-3.5 left-1/2 -translate-x-1/2 cursor-ns-resize', 'h-2 w-7'],
                      ['w', 'top-1/2 -left-3.5 -translate-y-1/2 cursor-ew-resize', 'h-7 w-2'],
                      ['e', 'top-1/2 -right-3.5 -translate-y-1/2 cursor-ew-resize', 'h-7 w-2'],
                    ] as const
                  ).map(([h, pos, bar]) => (
                    <div
                      key={h}
                      onPointerDown={(e) => startHandleGesture(h, e)}
                      className={`absolute ${pos} flex h-8 w-8 items-center justify-center touch-none`}
                      aria-label={`Resize ${h}`}
                    >
                      <span className={`${bar} rounded-full border border-white bg-[#3F51B5] shadow`} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Contextual Action Bar for Active Crop OR Helpful Drag Hint */}
      {activeRect ? (
        <div className="m3-card space-y-2.5 p-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowNudge((v) => !v)}
              className={`inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-xs font-semibold ${
                showNudge
                  ? 'bg-[var(--primary-container)] text-[var(--on-primary-container)]'
                  : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)]'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Fine-tune
            </button>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setEditingTarget(null);
                  commitRectHistory(null);
                }}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--error-container)] text-[var(--on-error-container)]"
                aria-label="Cancel selection"
              >
                <Trash2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => openSaveCropSheet()}
                className="m3-btn m3-btn-primary h-10 min-h-0 px-4 text-[13px]"
              >
                <Check className="h-4 w-4" />
                {editingTarget ? 'Update Crop' : 'Preview & Save'}
              </button>
            </div>
          </div>

          {showNudge && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--surface-container)] p-2.5">
              <div className="flex items-center gap-1">
                {(['move', 'expand', 'shrink'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setNudgeMode(m)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize ${
                      nudgeMode === m
                        ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                        : 'bg-[var(--surface-container-low)] text-[var(--on-surface-variant)]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setNudgeStep((s) => (s === 2 ? 8 : 2))}
                  className="ml-1 rounded-full bg-[var(--surface-container-low)] px-2 py-1 font-mono text-[10.5px] font-bold"
                >
                  ±{nudgeStep}pt
                </button>
              </div>
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => applyNudge('left')} className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--surface-container-low)]" aria-label="Nudge left"><ArrowLeft className="h-4 w-4" /></button>
                <button type="button" onClick={() => applyNudge('up')} className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--surface-container-low)]" aria-label="Nudge up"><ArrowUp className="h-4 w-4" /></button>
                <button type="button" onClick={() => applyNudge('down')} className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--surface-container-low)]" aria-label="Nudge down"><ArrowDown className="h-4 w-4" /></button>
                <button type="button" onClick={() => applyNudge('right')} className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--surface-container-low)]" aria-label="Nudge right"><ArrowRight className="h-4 w-4" /></button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 rounded-2xl bg-[var(--surface-container)] px-3.5 py-2.5 text-[12px] text-[var(--on-surface-variant)]">
          <span>
            {tool === 'crop'
              ? 'Drag across the PDF to draw a crop box, or tap Detect Qs.'
              : 'Drag or pinch to zoom & pan. Switch to Crop to select a box.'}
          </span>
          <button
            type="button"
            onClick={() => onGoToStep('questions')}
            className="shrink-0 rounded-full bg-[var(--surface-container-low)] px-3 py-1 font-semibold text-[var(--primary)]"
          >
            {project.questions.length} Qs →
          </button>
        </div>
      )}

      {/* Compact cropped questions strip for quick visibility */}
      {project.questions.length > 0 && (
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto py-0.5">
          <span className="shrink-0 text-[11px] font-semibold text-[var(--on-surface-muted)]">
            Saved:
          </span>
          {[...project.questions]
            .sort((a, b) => a.order - b.order)
            .map((q) => {
              const p = q.parts[0];
              const onThisPage = q.parts.some((pt) => pt.coords.page === pageNum);
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => {
                    if (p) {
                      setPageNum(Math.max(1, Math.min(numPages || 1, p.coords.page)));
                      setEditingTarget({ questionId: q.id, partId: p.id });
                      setFormQue(String(q.que));
                      setFormSubject(q.subject);
                      setFormSection(q.section);
                      setFormType(q.type);
                      setFormOptions(q.answerOptions || '4');
                      setFormCm(String(q.marks.cm));
                      setFormPm(String(q.marks.pm));
                      setFormIm(String(q.marks.im));
                      commitRectHistory({
                        x1: p.coords.x1,
                        y1: p.coords.y1,
                        x2: p.coords.x2,
                        y2: p.coords.y2,
                      });
                    }
                  }}
                  className={`shrink-0 rounded-full border px-2.5 py-1 font-mono text-[11px] font-semibold ${
                    onThisPage
                      ? 'border-[var(--success)] bg-[var(--success-container)] text-[var(--on-success-container)]'
                      : 'border-[var(--outline-variant)] bg-[var(--surface-container-low)] text-[var(--on-surface-variant)]'
                  }`}
                >
                  Q.{q.que}
                  {q.parts.length > 1 ? ` (${q.parts.length})` : ''}
                </button>
              );
            })}
        </div>
      )}

      {/* Thumbnails & Jump-to-Page Bottom Sheet */}
      <BottomSheet
        open={thumbsOpen}
        onClose={() => setThumbsOpen(false)}
        title="Jump to Page"
        subtitle={`${project.sourcePdfName || 'questions.pdf'} · ${numPages} pages (lazy preview)`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const n = parseInt(jumpInput, 10);
            if (Number.isInteger(n) && n >= 1 && n <= numPages) {
              setPageNum(n);
              setDetectedBoxes([]);
              setThumbsOpen(false);
            }
          }}
          className="mb-4 flex items-center gap-2"
        >
          <input
            type="number"
            min={1}
            max={numPages}
            value={jumpInput}
            onChange={(e) => setJumpInput(e.target.value)}
            className="h-11 flex-1 rounded-2xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3.5 font-mono text-sm font-semibold outline-none focus:border-[var(--primary)]"
            placeholder={`1 – ${numPages}`}
          />
          <button type="submit" className="m3-btn m3-btn-primary h-11 min-h-0">
            Go
          </button>
        </form>

        <div className="grid grid-cols-3 gap-2.5">
          {Array.from({ length: numPages }, (_, i) => i + 1).map((p) => {
            const countOnPage = project.questions.filter((q) => q.parts.some((pt) => pt.coords.page === p)).length;
            const active = p === pageNum;
            return (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setPageNum(p);
                  setDetectedBoxes([]);
                  commitRectHistory(null);
                  setThumbsOpen(false);
                }}
                className={`flex flex-col overflow-hidden rounded-2xl border-2 text-left transition-colors ${
                  active
                    ? 'border-[var(--primary)] bg-[var(--primary-container)]/40'
                    : 'border-[var(--outline-variant)] bg-[var(--surface-container)]'
                }`}
              >
                <div className="relative flex aspect-[3/4] w-full items-center justify-center bg-white">
                  {thumbCache[p] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={thumbCache[p]} alt={`Page ${p}`} className="h-full w-full object-contain" />
                  ) : (
                    <span className="font-mono text-xs text-slate-400">p.{p}</span>
                  )}
                  {countOnPage > 0 && (
                    <span className="absolute top-1.5 right-1.5 rounded-full bg-[var(--success)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                      {countOnPage}Q
                    </span>
                  )}
                </div>
                <span className="py-1.5 text-center font-mono text-[11px] font-bold">
                  Page {p}
                </span>
              </button>
            );
          })}
        </div>
      </BottomSheet>

      {/* Preview & Save Cropped Question Bottom Sheet */}
      <BottomSheet
        open={saveSheetOpen}
        onClose={() => setSaveSheetOpen(false)}
        title={
          editingTarget
            ? `Update Crop · Q.${formQue}`
            : targetRole === 'option'
              ? `Save Option ${optionNumberToLabel(optionIndex)} Crop`
              : targetRole === 'diagram'
                ? 'Append Part / Diagram Crop'
                : 'Save Cropped Question'
        }
        subtitle={
          previewBlob
            ? `Lossless PNG · ${previewBlob.width}×${previewBlob.height}px (${settings.cropRenderScale}× scale)`
            : 'Rendering high-clarity crop…'
        }
        footer={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSaveSheetOpen(false)}
              className="m3-btn m3-btn-outline flex-1"
            >
              <Maximize2 className="h-4 w-4" />
              Re-crop
            </button>
            <button
              type="button"
              onClick={handleConfirmSaveCrop}
              disabled={!previewBlob || savingCrop}
              className="m3-btn m3-btn-primary flex-[1.6]"
            >
              {savingCrop ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              {editingTarget ? 'Save Changes' : 'Save Crop'}
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          {/* Crisp PNG Preview */}
          <div className="flex min-h-[110px] items-center justify-center overflow-hidden rounded-2xl border border-[var(--outline-variant)] bg-white p-2">
            {croppingPreview || !previewBlob ? (
              <div className="flex items-center gap-2 py-8 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-[#3F51B5]" />
                Generating lossless PNG preview…
              </div>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={previewBlob.url}
                alt="Cropped preview"
                className="max-h-56 w-full object-contain"
              />
            )}
          </div>

          {(targetRole === 'stem' || Boolean(editingTarget)) && (
            <>
              {/* Question Number & Type */}
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11.5px] font-semibold text-[var(--on-surface-muted)]">
                    Question #
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={formQue}
                    onChange={(e) => setFormQue(e.target.value)}
                    className="h-11 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-3 font-mono text-sm font-bold outline-none focus:border-[var(--primary)]"
                  />
                </div>
                <div className="col-span-2">
                  <label className="mb-1 block text-[11.5px] font-semibold text-[var(--on-surface-muted)]">
                    Type
                  </label>
                  <div className="grid grid-cols-4 gap-1 rounded-xl bg-[var(--surface-container)] p-1">
                    {(['mcq', 'msq', 'nat', 'msm'] as QuestionType[]).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => {
                          setFormType(t);
                          if (t === 'nat') {
                            setFormOptions('');
                            setFormPm('0');
                            setFormIm('0');
                          } else if (t === 'msq') {
                            setFormOptions(formOptions && !formOptions.includes('x') ? formOptions : '4');
                            setFormPm('1');
                            setFormIm('-2');
                          } else if (t === 'msm') {
                            setFormOptions('4x4');
                            setFormPm('0');
                          } else {
                            setFormOptions('4');
                            setFormPm('0');
                            setFormIm('-1');
                          }
                        }}
                        className={`h-9 rounded-lg text-[11.5px] font-bold uppercase ${
                          formType === t
                            ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                            : 'text-[var(--on-surface-variant)]'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Subject & Section */}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-[11.5px] font-semibold text-[var(--on-surface-muted)]">Subject</label>
                    <button
                      type="button"
                      onClick={() => setAddingSubject((v) => !v)}
                      className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[var(--primary)]"
                    >
                      <Plus className="h-3 w-3" /> New
                    </button>
                  </div>
                  {addingSubject ? (
                    <div className="flex gap-1">
                      <input
                        value={newSubjectName}
                        onChange={(e) => setNewSubjectName(e.target.value)}
                        placeholder="e.g. Biology"
                        className="h-10 min-w-0 flex-1 rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-2.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const s = newSubjectName.trim();
                          if (s) {
                            setFormSubject(s);
                            setFormSection(`${s} Section 1`);
                            setNewSubjectName('');
                            setAddingSubject(false);
                          }
                        }}
                        className="rounded-xl bg-[var(--primary)] px-2.5 text-xs font-bold text-white"
                      >
                        Add
                      </button>
                    </div>
                  ) : (
                    <select
                      value={formSubject}
                      onChange={(e) => {
                        const subj = e.target.value;
                        setFormSubject(subj);
                        const matching = project.sections.find((s) => s.subject === subj);
                        setFormSection(matching ? matching.section : `${subj} Section 1`);
                      }}
                      className="h-11 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-2.5 text-[13px] font-semibold"
                    >
                      {Array.from(new Set([...project.subjects, formSubject])).map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  )}
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-[11.5px] font-semibold text-[var(--on-surface-muted)]">Section</label>
                    <button
                      type="button"
                      onClick={() => setAddingSection((v) => !v)}
                      className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[var(--primary)]"
                    >
                      <Plus className="h-3 w-3" /> New
                    </button>
                  </div>
                  {addingSection ? (
                    <div className="flex gap-1">
                      <input
                        value={newSectionName}
                        onChange={(e) => setNewSectionName(e.target.value)}
                        placeholder="Sec name"
                        className="h-10 min-w-0 flex-1 rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-2.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const sec = newSectionName.trim().replaceAll('__--__', '-');
                          if (sec) {
                            setFormSection(sec);
                            setNewSectionName('');
                            setAddingSection(false);
                          }
                        }}
                        className="rounded-xl bg-[var(--primary)] px-2.5 text-xs font-bold text-white"
                      >
                        Add
                      </button>
                    </div>
                  ) : (
                    <select
                      value={formSection}
                      onChange={(e) => setFormSection(e.target.value)}
                      className="h-11 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-2.5 text-[13px] font-semibold"
                    >
                      {Array.from(new Set([...sectionsForFormSubject, formSection])).map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  )}
                </div>
              </div>

              {/* Marks & Options */}
              <div className="grid grid-cols-4 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--success)]">+ Correct</label>
                  <input
                    type="number"
                    step="0.5"
                    value={formCm}
                    onChange={(e) => setFormCm(e.target.value)}
                    className="h-10 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-2.5 font-mono text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--primary)]">+ Partial</label>
                  <input
                    type="number"
                    step="0.5"
                    value={formPm}
                    onChange={(e) => setFormPm(e.target.value)}
                    className="h-10 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-2.5 font-mono text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--error)]">− Wrong</label>
                  <input
                    type="number"
                    step="0.5"
                    value={formIm}
                    onChange={(e) => setFormIm(e.target.value)}
                    className="h-10 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-2.5 font-mono text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--on-surface-muted)]">Options</label>
                  <input
                    type="text"
                    disabled={formType === 'nat'}
                    value={formType === 'nat' ? '—' : formOptions}
                    onChange={(e) => setFormOptions(e.target.value)}
                    className="h-10 w-full rounded-xl border border-[var(--outline-variant)] bg-[var(--surface)] px-2.5 font-mono text-sm font-bold disabled:opacity-45"
                  />
                </div>
              </div>
            </>
          )}
        </div>
      </BottomSheet>

      <PatternCropperPanel
        open={patternOpen}
        onClose={() => setPatternOpen(false)}
        pdfDoc={patternPdfDoc}
        rotation={rotation}
        currentPage={pageNum}
        projectId={project.id}
        cropRenderScale={settings.cropRenderScale}
        onApply={(result: PatternCropResult) => {
          const merged = mergePatternQuestionsIntoProject(project, result.questions);
          onProjectChange(merged);
          toast(
            `Pattern Mode cropped ${result.questions.length} questions — review and edit them now.`,
            'success',
          );
          onGoToStep('questions');
        }}
      />
    </div>
  );
}
