"use client";

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { highlightSource, type SourceTokenKind } from "@/lib/highlight";


const TOKEN_CLASS: Record<SourceTokenKind, string> = {
  comment: "italic text-neutral-400 dark:text-neutral-500",
  string: "text-success-700 dark:text-success-300",
  template: "text-success-700 dark:text-success-300",
  regex: "text-secondary-700 dark:text-secondary-400",
  number: "text-accent-600 dark:text-accent-400",
  keyword: "font-medium text-primary-600 dark:text-primary-300",
  literal: "text-accent-700 dark:text-accent-300",
  function: "text-secondary-600 dark:text-secondary-300",
  property: "text-neutral-700 dark:text-neutral-300",
  punctuation: "text-neutral-500 dark:text-neutral-400",
  plain: "",
};

const SHARED_TEXT_CLASS = "py-3 pl-14 pr-4 font-mono text-xs leading-5";

export function SourceEditor({
  name,
  defaultValue,
  placeholder,
  rows = 20,
  label,
  info,
}: {
  name: string;
  defaultValue?: string | null;
  placeholder?: string;
  rows?: number;
  label?: string;
  info?: ReactNode;
}) {
  const [value, setValue] = useState(defaultValue ?? "");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const lines = highlightSource(value);

  const syncScroll = useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) {
      return;
    }
    const { scrollTop, scrollLeft } = textarea;
    if (highlightRef.current) {
      highlightRef.current.style.transform = `translate(${-scrollLeft}px, ${-scrollTop}px)`;
    }
    if (gutterRef.current) {
      gutterRef.current.style.transform = `translateY(${-scrollTop}px)`;
    }
  }, []);

  useLayoutEffect(syncScroll, [syncScroll, value]);

  return (
    <div className="mt-1.5 space-y-2">
      {info ? (
        <div className="rounded-lg border border-info-200 bg-info-50 px-3 py-2 text-xs leading-5 text-info-900 dark:border-info-900/60 dark:bg-info-900/20 dark:text-info-100">
          {info}
        </div>
      ) : null}
      <div className="relative overflow-hidden rounded-lg border border-neutral-300 bg-white transition-colors focus-within:border-primary-500 focus-within:ring-1 focus-within:ring-primary-500 dark:border-neutral-700 dark:bg-neutral-900">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 z-10 w-12 select-none overflow-hidden border-r border-neutral-200 bg-neutral-50 py-3 text-right font-mono text-xs leading-5 text-neutral-400 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-600"
        >
          <div ref={gutterRef}>
            {lines.map((_, index) => (
              <div key={index} className="pr-2">
                {index + 1}
              </div>
            ))}
          </div>
        </div>

        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <pre
            ref={highlightRef}
            style={{ tabSize: 2 }}
            className={`absolute left-0 top-0 w-max whitespace-pre text-neutral-900 dark:text-neutral-100 ${SHARED_TEXT_CLASS}`}
          >
            {lines.map((line, index) => (
              <div key={index} className="min-h-5">
                {line.length === 0
                  ? "\u200b"
                  : line.map((token, position) => (
                      <span key={position} className={TOKEN_CLASS[token.kind]}>
                        {token.value}
                      </span>
                    ))}
              </div>
            ))}
          </pre>
        </div>

        <textarea
          ref={textareaRef}
          name={name}
          aria-label={label}
          rows={rows}
          value={value}
          placeholder={placeholder}
          onChange={(event) => setValue(event.target.value)}
          onScroll={syncScroll}
          wrap="off"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          autoComplete="off"
          style={{ tabSize: 2 }}
          className={`relative block w-full resize-y bg-transparent text-transparent caret-neutral-900 outline-none placeholder:text-neutral-400 selection:bg-primary-500/25 dark:caret-neutral-100 dark:placeholder:text-neutral-500 dark:selection:bg-primary-400/30 ${SHARED_TEXT_CLASS}`}
        />
      </div>
    </div>
  );
}
