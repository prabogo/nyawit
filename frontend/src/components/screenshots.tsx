import {
  runScreenshotUrl,
  type RunScreenshot,
  type RunScreenshotPhase,
} from "@/lib/backend";

const PHASE_LABELS: Record<RunScreenshotPhase, string> = {
  before: "Before the test",
  step: "After a step",
  after: "After the test",
  failure: "At the failure",
};

function caption(shot: RunScreenshot): string {
  if (shot.phase === "step" && shot.command) {
    return `After ${shot.command}`;
  }
  return PHASE_LABELS[shot.phase];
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
  if (screenshots.length === 0) {
    return null;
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
              className="group overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900"
            >
              <img
                src={href}
                alt={`${caption(shot)} screenshot`}
                loading="lazy"
                className="aspect-video w-full bg-neutral-100 object-contain dark:bg-neutral-950"
              />
              <span className="flex items-center justify-between gap-2 px-2 py-1 text-[11px] text-neutral-600 dark:text-neutral-400">
                <span className="truncate">{caption(shot)}</span>
                <span className="shrink-0 tabular-nums text-neutral-400 dark:text-neutral-500">
                  {index + 1}/{screenshots.length}
                </span>
              </span>
            </a>
          );
        })}
      </div>
    </section>
  );
}
