import type { E2eFlowRef, E2eFlowRunRef } from "./flow-api";
import { describeStepProgress, formatFlowDuration, flowStepCounts } from "./flows";
import { formatDateTime, isoDate } from "./suite-tables";


export { formatDateTime, isoDate } from "./suite-tables";

export type FlowRow = {
  id: string;
  name: string;
  key: string;
  description: string;
  stepCount: number;
  stepCountLabel: string;
  composition: string;
  stage: string;
  status: string;
  hasRun: boolean;
  lastRunAt: string;
  lastRunAtLabel: string;
  updatedAt: string;
  updatedAtLabel: string;
};

export function flowRows(flows: readonly E2eFlowRef[]): FlowRow[] {
  return flows.map((flow) => ({
    id: flow.id,
    name: flow.name,
    key: flow.key,
    description: flow.description ?? "",
    stepCount: flow.stepCount,
    stepCountLabel: `${flow.stepCount}`,
    composition: flow.stepCount === 0 ? "no steps" : `${flow.stepCount} step${flow.stepCount === 1 ? "" : "s"}`,
    stage: flow.stage ?? "",
    status: flow.lastStatus ?? "",
    hasRun: Boolean(flow.lastStatus),
    lastRunAt: flow.lastRunAt ?? "",
    lastRunAtLabel: formatDateTime(flow.lastRunAt),
    updatedAt: flow.updatedAt ?? "",
    updatedAtLabel: formatDateTime(flow.updatedAt),
  }));
}

export type FlowRunRow = {
  id: string;
  flowId: string;
  flowName: string;
  flowLabel: string;
  flowKey: string;
  stage: string;
  status: string;
  progress: string;
  totalSteps: number;
  failedStepName: string;
  reason: string;
  durationMs: number;
  duration: string;
  startedAt: string;
  startedAtLabel: string;
  startedOn: string;
  triggeredBy: string;
};

export function flowRunRows(runs: readonly E2eFlowRunRef[]): FlowRunRow[] {
  return runs.map((run) => {
    const flowName = run.flowName ?? "Deleted flow";

    return {
      id: run.id,
      flowId: run.flowId ?? "",
      flowName,
      flowLabel: run.flowKey ? `${run.flowKey}/${flowName}` : flowName,
      flowKey: run.flowKey ?? "",
      stage: run.stage ?? "",
      status: run.status,
      progress: describeStepProgress(run),
      totalSteps: run.totalSteps,
      failedStepName: run.failedStepName ?? "",
      reason: run.error ?? "",
      durationMs: run.durationMs ?? 0,
      duration: formatFlowDuration(run.durationMs),
      startedAt: run.createdAt ?? "",
      startedAtLabel: formatDateTime(run.createdAt),
      startedOn: isoDate(run.createdAt),
      triggeredBy: run.triggeredBy ?? "",
    };
  });
}

export type FlowFilterChoice = { value: string; label: string };

export function flowDistinctChoices(
  rows: readonly Record<string, unknown>[],
  field: string,
): FlowFilterChoice[] {
  const seen = new Map<string, string>();

  for (const row of rows) {
    const raw = row[field];
    const value = typeof raw === "string" ? raw : String(raw ?? "");
    if (value === "" || seen.has(value)) {
      continue;
    }
    seen.set(value, value);
  }

  return [...seen.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function flowRunLabel(run: Pick<E2eFlowRunRef, "flowKey" | "flowName">): string {
  const name = run.flowName ?? "Deleted flow";
  return run.flowKey ? `${run.flowKey}/${name}` : name;
}

export function flowRunChoices(
  rows: readonly FlowRunRow[],
): FlowFilterChoice[] {
  const seen = new Map<string, string>();
  for (const row of rows) {
    if (row.flowLabel && !seen.has(row.flowLabel)) {
      seen.set(row.flowLabel, row.flowLabel);
    }
  }
  return [...seen.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function describeFlowComposition(
  steps: readonly { kind: string }[],
): string {
  const counts = flowStepCounts(steps);
  if (counts.specs === 0) {
    return "No steps";
  }
  return `${counts.specs} step${counts.specs === 1 ? "" : "s"}`;
}
