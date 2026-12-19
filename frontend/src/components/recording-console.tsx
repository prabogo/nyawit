"use client";

import { useEffect, useRef, useState } from "react";

import type { Asset, RecordedStep } from "@/lib/backend";
import {
  attachRecordingFileAction,
  saveRecordingAction,
  stopRecordingAction,
} from "@/app/dashboard/actions";
import { Input } from "./ui";
import { Combobox } from "./combobox";
import { Field, Notice } from "./management";
import { SubmitButton } from "./submit-button";

export function RecordingConsole({
  sessionId,
  viewerUrl,
  initialSteps,
  stopped,
  assets,
  localMode,
}: {
  sessionId: string;
  viewerUrl: string | null;
  initialSteps: RecordedStep[];
  stopped: boolean;
  assets: readonly Asset[];
  localMode: boolean;
}) {
  const [steps, setSteps] = useState<RecordedStep[]>(initialSteps);
  const [pendingFileChooser, setPendingFileChooser] = useState(false);
  const [done, setDone] = useState(stopped);
  const [error, setError] = useState<string | null>(null);
  const count = useRef(steps.length);

  useEffect(() => {
    count.current = steps.length;
  }, [steps.length]);

  useEffect(() => {
    if (done) return;

    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const response = await fetch(
          `/dashboard/specs/record/${encodeURIComponent(sessionId)}/events?since=${count.current}`,
          { cache: "no-store" },
        );
        if (response.redirected || response.status === 401) {
          window.location.replace("/logout?reason=session_expired");
          return;
        }
        if (!response.ok) {
          const payload = (await response.json().catch(() => ({}))) as {
            error?: string;
          };
          setError(payload.error ?? `Polling failed (${response.status})`);
          return;
        }
        const payload = (await response.json()) as {
          steps: RecordedStep[];
          pendingFileChooser: boolean;
          done: boolean;
        };
        if (cancelled) return;
        if (payload.steps.length > 0) {
          setSteps((current) => [...current, ...payload.steps]);
        }
        setPendingFileChooser(payload.pendingFileChooser);
        if (payload.done) {
          setDone(true);
        }
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "Polling failed");
        }
      }
    }, 1_500);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [done, sessionId]);

  return (
    <div className="space-y-6">
      {!done ? (
        <form
          action={stopRecordingAction}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-900"
        >
          <div>
            <p className="text-sm font-medium text-neutral-800 dark:text-neutral-200">
              Recording in progress
            </p>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              The browser closes; the steps captured so far are kept for saving.
            </p>
          </div>
          <input type="hidden" name="sessionId" value={sessionId} />
          {viewerUrl ? <input type="hidden" name="viewer" value={viewerUrl} /> : null}
          <SubmitButton variant="danger" pendingLabel="Stopping…">
            Stop recording
          </SubmitButton>
        </form>
      ) : null}

      {error ? (
        <Notice>{error}</Notice>
      ) : null}

      {!localMode ? (
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-neutral-950 dark:border-neutral-800">
          <div className="flex items-center justify-between gap-2 border-b border-neutral-800 px-3 py-2">
            <span className="flex items-center gap-2 text-xs font-medium text-neutral-200">
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${done ? "bg-neutral-600" : "bg-red-500"}`}
              />
              Recording browser
            </span>
            <span className="text-[11px] uppercase tracking-wide text-neutral-500">
              {done ? "Stopped" : "Live · input enabled"}
            </span>
          </div>
          {viewerUrl && !done ? (
            <iframe
              src={viewerUrl}
              title="Recording browser"
              className="aspect-video w-full bg-black"
              allow="fullscreen"
            />
          ) : (
            <div className="flex aspect-video w-full items-center justify-center px-4 text-center text-xs text-neutral-500">
              {done
                ? "Recording stopped. Name and save the spec below."
                : "The browser appears once the session is ready."}
            </div>
          )}
        </div>
      ) : null}

      {pendingFileChooser ? (
        <div className="rounded-xl border border-primary-200 bg-primary-50 p-4 dark:border-primary-900/60 dark:bg-primary-900/20">
          <p className="text-sm font-medium text-primary-800 dark:text-primary-200">
            The page is asking for a file
          </p>
          <p className="mt-1 text-xs text-primary-700 dark:text-primary-300">
            Choose a library file to attach. The step is recorded automatically.
          </p>
          <form
            action={attachRecordingFileAction}
            className="mt-3 flex flex-wrap items-end gap-2"
          >
            <input type="hidden" name="sessionId" value={sessionId} />
            {viewerUrl ? <input type="hidden" name="viewer" value={viewerUrl} /> : null}
            <Combobox
              name="assetId"
              options={assets.map((asset) => ({
                value: asset.id,
                label: `${asset.name} (${asset.fileName})`,
              }))}
              required
              size="sm"
              ariaLabel="File"
              searchPlaceholder="Search files…"
              className="min-w-[12rem]"
            />
            <SubmitButton size="sm" pendingLabel="Attaching…">
              Attach file
            </SubmitButton>
          </form>
        </div>
      ) : null}

      <div className="rounded-xl border border-neutral-200 p-4 dark:border-neutral-800">
        <p className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
          Recorded steps ({steps.length})
        </p>
        {steps.length === 0 ? (
          <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">
            Interact with the recording browser; actions appear here.
          </p>
        ) : (
          <ol className="mt-2 space-y-1 text-sm">
            {steps.map((step, index) => (
              <li
                key={index}
                className="flex flex-wrap items-center gap-2 text-neutral-700 dark:text-neutral-300"
              >
                <span className="w-6 text-right text-xs text-neutral-400">
                  {index + 1}
                </span>
                <span className="font-mono text-xs text-primary-600 dark:text-primary-400">
                  {step.action}
                </span>
                {step.target ? (
                  <span className="font-mono text-xs text-neutral-600 dark:text-neutral-400">
                    {step.strategy}:{step.target}
                  </span>
                ) : null}
                {step.value ? (
                  <span className="font-mono text-xs text-neutral-500 dark:text-neutral-500">
                    = {step.value}
                  </span>
                ) : null}
                {step.delaySeconds && step.delaySeconds > 0 ? (
                  <span className="text-xs text-neutral-400 dark:text-neutral-500">
                    wait {step.delaySeconds}s
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </div>

      {done ? (
        <form action={saveRecordingAction} className="space-y-4">
          <input type="hidden" name="sessionId" value={sessionId} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Spec name"
              hint="Becomes the file path and test title, e.g. Checkout flow."
            >
              <Input name="name" required placeholder="Spec name" className="mt-1.5" />
            </Field>
            <Field label="Description">
              <Input name="description" placeholder="Optional notes." className="mt-1.5" />
            </Field>
          </div>
          <SubmitButton pendingLabel="Saving…">Save spec</SubmitButton>
        </form>
      ) : null}
    </div>
  );
}
