'use client';

import React, { useRef, useState } from 'react';
import { ImageOff, Maximize2, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useBlobUrl } from '@/lib/storage/useBlobUrl';

interface BlobImageProps {
  blobId: string | null | undefined;
  alt: string;
  className?: string;
  invertInDark?: boolean;
  zoomable?: boolean;
  caption?: string;
}

export function BlobImage({
  blobId,
  alt,
  className = '',
  invertInDark = false,
  zoomable = false,
  caption,
}: BlobImageProps) {
  const url = useBlobUrl(blobId);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  if (!blobId) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--outline-variant)] bg-[var(--surface-container)] px-4 py-6 text-xs text-[var(--on-surface-muted)]">
        <ImageOff className="h-4 w-4" />
        <span>Image asset not attached</span>
      </div>
    );
  }

  if (!url) {
    return (
      <div
        className={`min-h-[88px] w-full animate-pulse rounded-xl bg-[var(--surface-container)] ${className}`}
        aria-label="Loading image"
      />
    );
  }

  return (
    <>
      <div className="group relative overflow-hidden rounded-xl border border-[var(--outline-variant)] bg-white">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt={alt}
          loading="lazy"
          decoding="async"
          onClick={zoomable ? () => setLightboxOpen(true) : undefined}
          className={`block h-auto w-full object-contain ${invertInDark ? 'exam-img-invert' : ''} ${zoomable ? 'cursor-zoom-in' : ''} ${className}`}
        />
        {zoomable && (
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            className="absolute right-2 bottom-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white shadow-sm"
            aria-label="Zoom image fullscreen"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {lightboxOpen && (
        <ImageLightbox
          src={url}
          alt={alt}
          caption={caption}
          invertInDark={invertInDark}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </>
  );
}

interface ImageLightboxProps {
  src: string;
  alt: string;
  caption?: string;
  invertInDark?: boolean;
  onClose: () => void;
}

export function ImageLightbox({
  src,
  alt,
  caption,
  invertInDark = false,
  onClose,
}: ImageLightboxProps) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const pinchRef = useRef<{ dist: number; startScale: number } | null>(null);

  const clampScale = (s: number) => Math.max(1, Math.min(4, Math.round(s * 100) / 100));

  const reset = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex flex-col bg-black/95 text-white"
      role="dialog"
      aria-modal="true"
      aria-label={alt}
    >
      <div className="flex items-center justify-between gap-2 border-b border-white/15 px-3 py-2.5">
        <span className="truncate text-xs font-medium text-white/85">{caption || alt}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setScale((s) => clampScale(s - 0.5))}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10"
            aria-label="Zoom out"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <span className="w-11 text-center font-mono text-xs tabular-nums">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => clampScale(s + 0.5))}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10"
            aria-label="Zoom in"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={reset}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10"
            aria-label="Reset zoom"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="ml-1 flex h-10 w-10 items-center justify-center rounded-full bg-white/20"
            aria-label="Close fullscreen preview"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div
        className="flex flex-1 items-center justify-center overflow-hidden p-3 touch-none"
        onDoubleClick={() => (scale > 1.1 ? reset() : setScale(2.2))}
        onTouchStart={(e) => {
          if (e.touches.length === 2) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            pinchRef.current = { dist: Math.hypot(dx, dy), startScale: scale };
          } else if (e.touches.length === 1 && scale > 1) {
            dragRef.current = {
              x: e.touches[0].clientX,
              y: e.touches[0].clientY,
              ox: offset.x,
              oy: offset.y,
            };
          }
        }}
        onTouchMove={(e) => {
          if (e.touches.length === 2 && pinchRef.current) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const ratio = Math.hypot(dx, dy) / Math.max(10, pinchRef.current.dist);
            setScale(clampScale(pinchRef.current.startScale * ratio));
          } else if (e.touches.length === 1 && dragRef.current) {
            setOffset({
              x: dragRef.current.ox + (e.touches[0].clientX - dragRef.current.x),
              y: dragRef.current.oy + (e.touches[0].clientY - dragRef.current.y),
            });
          }
        }}
        onTouchEnd={() => {
          pinchRef.current = null;
          dragRef.current = null;
        }}
      >
        <div
          className="max-w-full rounded-lg bg-white p-1"
          style={{
            transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
            transformOrigin: 'center center',
            transition: dragRef.current || pinchRef.current ? 'none' : 'transform 120ms ease-out',
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={alt}
            draggable={false}
            className={`max-h-[82dvh] max-w-[94vw] object-contain ${invertInDark ? 'exam-img-invert' : ''}`}
          />
        </div>
      </div>
    </div>
  );
}
