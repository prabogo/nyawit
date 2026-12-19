import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

import { fetchRun, fetchRunTrace, runTraceUrl } from "@/lib/backend";
import { parseTraceZip, type TraceEvent } from "@/lib/trace";
import { requirePortalSession } from "@/server/session";
import { Button, Card as UiCard, CardBody } from "@/components/ui";
import { PortalPageShell } from "@/components/suite-page";

export const metadata: Metadata = {
  title: "Trace",
};

export const dynamic = "force-dynamic";

const KIND_TONE: Record<TraceEvent["kind"], string> = {
  action: "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300",
  console: "bg-primary-100 text-primary-800 dark:bg-primary-900/40 dark:text-primary-200",
  error: "bg-error-100 text-error-800 dark:bg-error-900/40 dark:text-error-200",
  network: "bg-warning-100 text-warning-800 dark:bg-warning-900/40 dark:text-warning-200",
  log: "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400",
};

function formatOffset(at: number | null, base: number | null): string {
  if (at === null) return "—";
  if (base === null) return `${Math.round(at)}ms`;
  return `+${Math.max(0, Math.round(at - base))}ms`;
}

export default async function TraceViewerPage({
  params,
}: {
  params: Promise<{ runId: string; traceId: string }>;
}) {
  const session = await requirePortalSession();
  const { runId, traceId } = await params;

  const runResult = await fetchRun(session.accessToken, runId);
  if (!runResult.ok) {
    if (runResult.status === 404) notFound();
    return (
      <PortalPageShell session={session} section="runs" title="Trace" error={runResult.error}>
        {null}
      </PortalPageShell>
    );
  }

  const run = runResult.data;
  const trace = (run.traces ?? []).find((entry) => entry.id === traceId);
  const upstream = await fetchRunTrace(session.accessToken, runId, traceId);
  if (!upstream) {
    notFound();
  }

  const bytes = new Uint8Array(await upstream.arrayBuffer());
  const view = parseTraceZip(bytes);
  const base = view.events.find((event) => event.at !== null)?.at ?? null;

  return (
    <PortalPageShell
      session={session}
      section="runs"
      trailing={trace?.fileName ?? "trace.zip"}
      title="Embedded trace"
      description={
        <span className="block truncate font-mono text-xs">
          {run.specName ?? "Deleted spec"} · {trace?.fileName ?? "trace.zip"}
        </span>
      }
      actions={
        <>
          <Button asChild variant="outline">
            <Link href={`/dashboard/runs/${encodeURIComponent(runId)}`}>Back to run</Link>
          </Button>
          <Button asChild variant="outline">
            <a href={runTraceUrl(runId, traceId)}>Download raw trace</a>
          </Button>
        </>
      }
    >
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <Stat label="Timeline events" value={String(view.events.length)} />
        <Stat label="Console" value={String(view.consoleCount)} />
        <Stat label="Errors" value={String(view.errorCount)} tone={view.errorCount > 0 ? "bad" : "ok"} />
        <Stat label="Failed calls" value={String(view.networkCount)} />
      </div>

      <UiCard variant="filled">
        <CardBody className="pt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                Playwright timeline
              </h2>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                {view.browserName ? `${view.browserName} · ` : ""}
                {view.events.length >= 500
                  ? "Showing the first 500 events. Download the raw trace for the full inspector."
                  : "Actions, console output and failed requests captured at the failure."}
              </p>
            </div>
            <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
              {view.files.length} files in trace
            </span>
          </div>

          {view.events.length === 0 ? (
            <p className="mt-4 rounded-xl border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-600 dark:border-neutral-700 dark:text-neutral-400">
              This trace has no readable timeline entries. Download the raw trace to open it in
              the Playwright trace viewer.
            </p>
          ) : (
            <ol className="mt-4 space-y-2">
              {view.events.map((event, index) => (
                <li
                  key={`${event.kind}-${index}`}
                  className="rounded-lg border border-neutral-200 bg-white p-2 dark:border-neutral-800 dark:bg-neutral-900"
                >
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="w-16 shrink-0 font-mono text-[11px] tabular-nums text-neutral-500 dark:text-neutral-400">
                      {formatOffset(event.at, base)}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-medium ${KIND_TONE[event.kind]}`}
                    >
                      {event.kind === "console" && event.level ? event.level : event.kind}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono text-neutral-700 dark:text-neutral-300">
                      {event.title}
                    </span>
                    {event.durationMs !== null ? (
                      <span className="shrink-0 text-[11px] tabular-nums text-neutral-500 dark:text-neutral-400">
                        {Math.round(event.durationMs)}ms
                      </span>
                    ) : null}
                  </div>
                  {event.detail ? (
                    <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-neutral-50 p-2 font-mono text-[11px] text-neutral-700 dark:bg-neutral-950 dark:text-neutral-300">
                      {event.detail}
                    </pre>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </CardBody>
      </UiCard>

      <UiCard variant="filled" className="mt-6">
        <CardBody className="pt-6">
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            The raw trace is also included in the signed evidence bundle. Open it with
            <code className="mx-1 rounded bg-neutral-200 px-1 py-0.5 dark:bg-neutral-800">
              npx playwright show-trace trace.zip
            </code>
            for DOM snapshots and the full network inspector.
          </p>
        </CardBody>
      </UiCard>
    </PortalPageShell>
  );
}

function Stat({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: string;
  tone?: "neutral" | "ok" | "bad";
}) {
  const toneClass =
    tone === "ok"
      ? "text-success-700 dark:text-success-300"
      : tone === "bad"
        ? "text-error-700 dark:text-error-300"
        : "text-neutral-800 dark:text-neutral-100";
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-900">
      <p className="text-[11px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
        {label}
      </p>
      <p className={`mt-1 text-lg font-semibold tabular-nums ${toneClass}`}>{value}</p>
    </div>
  );
}
