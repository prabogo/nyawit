import {
  EXPECTATION_LABELS,
  expectationForStage,
  expectationTone,
  stageLabel,
  type Expectation,
} from "@/lib/stage";
import {
  testCycleStatusLabel,
  testCycleStatusTone,
  type TestCycleStatus,
} from "@/lib/test-cycle";
import { Badge } from "./ui";

type BadgeVariant = "default" | "success" | "warning" | "error" | "info";

function stageVariant(stage: string | null | undefined): BadgeVariant {
  switch (stage) {
    case "red":
      return "warning";
    case "green":
      return "success";
    case "refactor":
      return "info";
    default:
      return "default";
  }
}

export function StageBadge({
  stage,
}: {
  stage: string | null | undefined;
}) {
  return <Badge variant={stageVariant(stage)}>{stageLabel(stage)}</Badge>;
}

function expectationVariant(expectation: Expectation): BadgeVariant {
  const tone = expectationTone(expectation);
  if (tone === "ok") {
    return "success";
  }
  if (tone === "bad") {
    return "error";
  }
  return "default";
}

export function ExpectationBadge({
  expectation,
  stage,
  status,
}: {
  expectation?: Expectation | null;
  stage?: string | null;
  status: string;
}) {
  const resolved = expectation ?? expectationForStage(stage, status);

  return (
    <Badge variant={expectationVariant(resolved)}>
      {EXPECTATION_LABELS[resolved]}
    </Badge>
  );
}

export function TestCycleStatusBadge({ status }: { status: TestCycleStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${testCycleStatusTone(status)}`}
    >
      {testCycleStatusLabel(status)}
    </span>
  );
}
