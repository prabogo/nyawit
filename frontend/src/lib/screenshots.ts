import type { RunScreenshot, RunScreenshotPhase } from "./backend";

const PHASE_LABELS: Record<RunScreenshotPhase, string> = {
  before: "Before the test",
  step: "After a step",
  after: "After the test",
  failure: "At the failure",
};

export function screenshotCaption(
  shot: Pick<RunScreenshot, "phase" | "command">,
): string {
  if (shot.phase === "step" && shot.command) {
    return `After ${shot.command}`;
  }
  return PHASE_LABELS[shot.phase];
}

export function stepScreenshotIndex(
  index: number,
  count: number,
  step: -1 | 1,
): number {
  if (count <= 0) {
    return 0;
  }
  return (index + step + count) % count;
}
