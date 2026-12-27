"use client";

import { useCallback, useEffect, useId, useState, type MouseEvent as ReactMouseEvent } from "react";

import {
  runScreenshotUrl,
  type RunScreenshot,
} from "@/lib/backend";
import { screenshotCaption, stepScreenshotIndex } from "@/lib/screenshots";

function ScreenshotViewer({
  runId,
  screenshots,
  index,
  onSelect,
  onClose,
}: {
  runId: string;
  screenshots: readonly RunScreenshot[];
  index: number;
  onSelect: (index: number) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const shot = screenshots[index];
  const multiple = screenshots.length > 1;

  const step = useCallback(
    (delta: -1 | 1) => {
      onSelect(stepScreenshotIndex(index, screenshots.length, delta));
    },
    [index, onSelect, screenshots.length],
  );

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      } else if (event.key === "ArrowLeft") {
        step(-1);
      } else if (event.key === "ArrowRight") {
        step(1);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose, step]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  if (!shot) {
    return null;
  }

  const href = runScreenshotUrl(runId, shot.id);
  const caption = screenshotCaption(shot);

  return (
    <div className="fixed inset-0 z-50 flex flex-col p-3 sm:p-6">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/85"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-neutral-800 bg-neutral-950 text-neutral-100 shadow-xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
          <div className="min-w-0">
            <h2 id={titleId} className="truncate text-sm font-medium">
              {caption}
            </h2>
            <p className="text-xs tabular-nums text-neutral-400">
              {index + 1} / {screenshots.length}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="rounded-lg px-2 py-1 text-xs text-neutral-300 transition-colors hover:bg-white/10 hover:text-white"
            >
              Open original
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close image viewer"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-400 transition-colors hover:bg-white/10 hover:text-white"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-4 w-4"
                aria-hidden="true"
              >
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </button>
          </div>
        </div>

        <div className="relative flex min-h-0 flex-1 items-center justify-center p-4">
          {multiple ? (
            <button
              type="button"
              onClick={() => step(-1)}
              aria-label="Previous screenshot"
              className="absolute left-3 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/80"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-5 w-5"
                aria-hidden="true"
              >
                <path d="m15 18-6-6 6-6" />
              </svg>
            </button>
          ) : null}
          <img
            src={href}
            alt={`${caption} screenshot`}
            className="max-h-full max-w-full rounded-lg object-contain"
          />
          {multiple ? (
            <button
              type="button"
              onClick={() => step(1)}
              aria-label="Next screenshot"
              className="absolute right-3 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/80"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-5 w-5"
                aria-hidden="true"
              >
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>
          ) : null}
        </div>

        {multiple ? (
          <div className="border-t border-white/10 bg-black/30 px-4 py-3">
            <div className="flex gap-2 overflow-x-auto">
              {screenshots.map((item, itemIndex) => {
                const itemHref = runScreenshotUrl(runId, item.id);
                const itemCaption = screenshotCaption(item);
                const active = itemIndex === index;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelect(itemIndex)}
                    aria-label={`Show ${itemCaption} screenshot (${itemIndex + 1} of ${screenshots.length})`}
                    aria-current={active ? "true" : undefined}
                    className={`shrink-0 overflow-hidden rounded-lg border-2 transition-colors ${
                      active
                        ? "border-primary-400"
                        : "border-transparent opacity-70 hover:opacity-100"
                    }`}
                  >
                    <img
                      src={itemHref}
                      alt=""
                      loading="lazy"
                      className="h-14 w-24 bg-neutral-900 object-contain"
                    />
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function ScreenshotGallery({
  runId,
  screenshots = [],
  title = "Screenshots",
}: {
  runId: string;
  screenshots?: readonly RunScreenshot[];
  title?: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const closeViewer = useCallback(() => setActive(null), []);

  if (screenshots.length === 0) {
    return null;
  }

  const activeIndex =
    active === null ? null : Math.min(active, screenshots.length - 1);

  function handleThumbnailClick(
    event: ReactMouseEvent<HTMLAnchorElement>,
    index: number,
  ) {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    setActive(index);
  }

  return (
    <section>
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
        {title} ({screenshots.length})
      </p>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {screenshots.map((shot, index) => {
          const href = runScreenshotUrl(runId, shot.id);
          return (
            <a
              key={shot.id}
              href={href}
              target="_blank"
              rel="noreferrer"
              aria-haspopup="dialog"
              onClick={(event) => handleThumbnailClick(event, index)}
              className="group overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900"
            >
              <img
                src={href}
                alt={`${screenshotCaption(shot)} screenshot`}
                loading="lazy"
                className="aspect-video w-full bg-neutral-100 object-contain dark:bg-neutral-950"
              />
              <span className="flex items-center justify-between gap-2 px-2 py-1 text-[11px] text-neutral-600 dark:text-neutral-400">
                <span className="truncate">{screenshotCaption(shot)}</span>
                <span className="shrink-0 tabular-nums text-neutral-400 dark:text-neutral-500">
                  {index + 1}/{screenshots.length}
                </span>
              </span>
            </a>
          );
        })}
      </div>

      {activeIndex !== null ? (
        <ScreenshotViewer
          runId={runId}
          screenshots={screenshots}
          index={activeIndex}
          onSelect={setActive}
          onClose={closeViewer}
        />
      ) : null}
    </section>
  );
}
