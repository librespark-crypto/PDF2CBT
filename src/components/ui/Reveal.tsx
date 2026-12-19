'use client';

import React, { useEffect, useRef, useState } from 'react';

export interface RevealProps {
  children: React.ReactNode;
  className?: string;
  /** Extra distance to travel, in px. */
  y?: number;
  /** Stagger delay in ms. */
  delay?: number;
  as?: React.ElementType;
}

/**
 * Scroll reveal: fade in with a slight translate-up, once.
 * Honours prefers-reduced-motion by showing content immediately.
 */
export function Reveal({
  children,
  className = '',
  y = 16,
  delay = 0,
  as,
}: RevealProps) {
  const ref = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    // prefers-reduced-motion is handled entirely in theme.css, so there is
    // nothing to decide here — only whether an observer is available at all.
    if (typeof IntersectionObserver === 'undefined') {
      el.classList.add('is-visible');
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.disconnect();
          }
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -6% 0px' },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const Tag = (as ?? 'div') as React.ElementType;

  return (
    <Tag
      ref={ref as never}
      className={`reveal ${visible ? 'is-visible' : ''} ${className}`.trim()}
      style={
        {
          '--reveal-y': `${y}px`,
          '--reveal-delay': delay ? `${delay}ms` : undefined,
        } as React.CSSProperties
      }
    >
      {children}
    </Tag>
  );
}
