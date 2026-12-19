"use client";

import { useFormStatus } from "react-dom";

export function LiveBrowserPanel({
  url,
  idleHint = "The browser appears here while a run is in flight.",
}: {
  url: string | null;
  idleHint?: string;
}) {
  const { pending } = useFormStatus();

  if (!url) {
    return null;
  }

  return (
    <div className="overflow-hidden rounded-xl border border-neutral-200 bg-neutral-950 dark:border-neutral-800">
      <div className="flex items-center justify-between gap-2 border-b border-neutral-800 px-3 py-2">
        <span className="flex items-center gap-2 text-xs font-medium text-neutral-200">
          <span
            aria-hidden="true"
            className={`h-2 w-2 rounded-full ${pending ? "bg-red-500" : "bg-neutral-600"}`}
          />
          Live browser
        </span>
        <span className="text-[11px] uppercase tracking-wide text-neutral-500">
          {pending ? "Running" : "Idle"} · view only
        </span>
      </div>

      {pending ? (
        <iframe
          src={url}
          title="Live browser"
          className="aspect-video w-full bg-black"
          allow="fullscreen"
        />
      ) : (
        <div className="flex aspect-video w-full items-center justify-center px-4 text-center text-xs text-neutral-500">
          {idleHint}
        </div>
      )}
    </div>
  );
}
