'use client';

import React, { useMemo, useRef } from 'react';

interface JsonCodeEditorProps {
  value: string;
  onChange: (next: string) => void;
  errorLine?: number | null;
  heightClass?: string;
  readOnly?: boolean;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function highlightJsonLine(line: string): string {
  const escaped = escapeHtml(line);
  return escaped.replace(
    /(&quot;|")(\\.|[^"\\])*(&quot;|")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
    (match) => {
      if (match.startsWith('"')) {
        if (match.endsWith(':')) {
          const colonIdx = match.lastIndexOf(':');
          return `<span style="color:var(--syntax-key);font-weight:600">${match.slice(0, colonIdx)}</span>:`;
        }
        return `<span style="color:var(--syntax-string)">${match}</span>`;
      }
      if (match === 'true' || match === 'false') {
        return `<span style="color:var(--syntax-boolean);font-weight:600">${match}</span>`;
      }
      if (match === 'null') {
        return `<span style="color:var(--syntax-null);font-weight:600">${match}</span>`;
      }
      return `<span style="color:var(--syntax-number)">${match}</span>`;
    },
  );
}

export function JsonCodeEditor({
  value,
  onChange,
  errorLine,
  heightClass = 'h-[360px]',
  readOnly = false,
}: JsonCodeEditorProps) {
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  const lines = useMemo(() => value.split('\n'), [value]);
  const highlightedLines = useMemo(() => lines.map((ln) => highlightJsonLine(ln) || ' '), [lines]);

  const handleScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    const { scrollTop, scrollLeft } = e.currentTarget;
    if (preRef.current) {
      preRef.current.scrollTop = scrollTop;
      preRef.current.scrollLeft = scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = scrollTop;
    }
  };

  return (
    <div
      className={`relative flex overflow-hidden rounded-2xl border ${
        errorLine ? 'border-[var(--error)]' : 'border-[var(--outline-variant)]'
      } bg-[var(--surface-container-low)] font-mono text-[12px] leading-[1.55] ${heightClass}`}
    >
      {/* Line numbers gutter */}
      <div
        ref={gutterRef}
        aria-hidden="true"
        className="w-10 shrink-0 select-none overflow-hidden border-r border-[var(--outline-variant)] bg-[var(--surface-container)] py-3 pr-2 text-right text-[11px] text-[var(--on-surface-muted)] tabular-nums"
      >
        {lines.map((_, i) => {
          const ln = i + 1;
          const isErr = errorLine === ln;
          return (
            <div
              key={ln}
              className={`leading-[1.55] ${isErr ? 'font-bold text-[var(--error)]' : ''}`}
            >
              {ln}
            </div>
          );
        })}
      </div>

      {/* Synchronized Highlight Layer + Editable Textarea */}
      <div className="relative flex-1 overflow-hidden">
        <pre
          ref={preRef}
          aria-hidden="true"
          className="pointer-events-none m-0 h-full w-full overflow-hidden whitespace-pre p-3 font-mono text-[12px] leading-[1.55] text-[var(--on-surface)]"
        >
          {highlightedLines.map((html, i) => {
            const isErr = errorLine === i + 1;
            return (
              <div
                key={i}
                className={isErr ? '-mx-3 bg-[var(--error-container)]/65 px-3' : ''}
                dangerouslySetInnerHTML={{ __html: html }}
              />
            );
          })}
        </pre>

        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onScroll={handleScroll}
          readOnly={readOnly}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          aria-label="pdf2cbt data.json editor"
          className="absolute inset-0 h-full w-full resize-none overflow-auto whitespace-pre bg-transparent p-3 font-mono text-[12px] leading-[1.55] text-transparent caret-[var(--primary)] outline-none selection:bg-[var(--primary-container)]/70"
        />
      </div>
    </div>
  );
}

export function extractJsonErrorLine(text: string, errMessage: string): { message: string; line: number | null; column: number | null } {
  // Chromium / V8 format: "... at position 123 (line 8 column 5)"
  const lineCol = errMessage.match(/line\s+(\d+)\s+column\s+(\d+)/i);
  if (lineCol) {
    return {
      message: errMessage,
      line: parseInt(lineCol[1], 10),
      column: parseInt(lineCol[2], 10),
    };
  }
  const posMatch = errMessage.match(/position\s+(\d+)/i);
  if (posMatch) {
    const pos = Math.min(text.length, parseInt(posMatch[1], 10));
    const slice = text.slice(0, pos);
    const parts = slice.split('\n');
    return {
      message: errMessage,
      line: parts.length,
      column: parts[parts.length - 1].length + 1,
    };
  }
  return { message: errMessage, line: 1, column: 1 };
}
