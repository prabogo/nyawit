import { execFileSync } from "node:child_process";

import type { E2eFlowStoreApi } from "./e2e-flow-store";
import type { E2eFlowRunService } from "./e2e-flow-run-service";
import type { EvidenceService } from "./evidence";
import {
  buildEvidenceManifest,
  canonicalJson,
  evidenceDigest,
  sha256Hex,
} from "./evidence";
import type { E2eFlow, E2eFlowRun } from "./e2e-flow-model";
import type { SuiteStoreApi } from "./suite-store";
import type { HttpCall, Run, Spec, SpecRef } from "./suite-model";
import type { ContractGateResult } from "./contract-gate";
import type { ContractVerdict } from "./contract-model";
import {
  nextCycleAction,
  stageForCycleStatus,
  type TestCycle,
  type TestCycleDefinitionOfDone,
  type TestCycleStage,
  type TestCycleVerdict,
} from "./test-cycle-model";
import type { TestCycleService } from "./test-cycle-service";

export type VerifyChangeInput = {
  commit?: unknown;
  diff?: unknown;
  files?: unknown;
  paths?: unknown;
  specs?: unknown;
  flows?: unknown;
  environment?: string | null;
  env?: Record<string, string | number | boolean>;
  browser?: string | null;
  baseUrl?: string | null;
};

export type ChangeVerificationDeps = {
  suiteStore: SuiteStoreApi;
  e2eFlowStore: E2eFlowStoreApi;
  testCycles: TestCycleService;
  e2eFlowRuns: E2eFlowRunService;
  evidence?: EvidenceService;
  actor: string;
};

export type EvidenceInfo = {
  runId: string;
  digest: string | null;
  signed: boolean;
  verified: boolean;
  keyId: string | null;
  frozenAt: string | null;
};

export type SpecVerificationResult = {
  specId: string;
  specName: string | null;
  specPath: string | null;
  suiteKey: string | null;
  cycleId: string | null;
  status: TestCycle["status"];
  verdict: TestCycleVerdict;
  started: boolean;
  cycle: TestCycle;
  runId: string | null;
  redRunId: string | null;
  greenRunId: string | null;
  refactorRunId: string | null;
  evidenceDigest: string | null;
  evidence: EvidenceInfo | null;
  failingHttpCall: HttpCall | null;
  next: string;
  nextAction: string;
  contractVerdict?: ContractVerdict | null;
  contractReasons?: string[];
  definitionOfDone: TestCycleDefinitionOfDone;
};

export type FlowVerificationResult = {
  flowId: string;
  flowKey: string;
  flowName: string;
  key: string;
  name: string;
  specIds: string[];
  runId: string | null;
  status: E2eFlowRun["status"] | null;
  verdict: TestCycleVerdict;
  evidenceDigest: string | null;
  evidence: EvidenceInfo | null;
  failingHttpCall: HttpCall | null;
  next: string;
  nextAction: string;
  flowRun: E2eFlowRun | null;
};

export type ChangeVerificationEnvelope = {
  commit: string | null;
  files: string[];
  matched: {
    specIds: string[];
    flowIds: string[];
  };
  specs: SpecVerificationResult[];
  flows: FlowVerificationResult[];
  results: SpecVerificationResult[];
  verdicts: Record<string, TestCycleVerdict>;
  verdict: TestCycleVerdict | "no_match";
  evidenceDigest: string | null;
  evidenceDigests: Record<string, string | null>;
  failingHttpCall: HttpCall | null;
  next: string;
  nextAction: string;
  definitionOfDone: TestCycleDefinitionOfDone;
};

const DIFF_MARKERS = ["diff --git ", "--- ", "+++ "];

function looksLikeDiff(value: string): boolean {
  return DIFF_MARKERS.some((marker) => value.includes(marker)) || value.includes("\n@@");
}

function normalisePath(raw: string): string {
  let value = raw.trim();
  if (value.length === 0 || value === "/dev/null") {
    return "";
  }
  if (value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1).replace(/\\(.)/g, "$1");
  }
  value = value.replace(/\\/g, "/");
  value = value.replace(/^(?:a|b)\//, "");
  value = value.replace(/^\.\//, "");
  value = value.replace(/^\/+/, "");
  value = value.replace(/\/{2,}/g, "/");
  return value;
}

function addPath(target: Set<string>, raw: string): void {
  const path = normalisePath(raw);
  if (path.length > 0) {
    target.add(path);
  }
}

export function parseDiffPaths(diff: string): string[] {
  const paths = new Set<string>();
  for (const rawLine of diff.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (line.startsWith("diff --git ")) {
      const rest = line.slice("diff --git ".length).trim();
      const match = /^(?:"?a\/)?(.+?)"? (?:"?b\/)?(.+?)"?$/.exec(rest);
      if (match) {
        addPath(paths, match[1] ?? "");
        addPath(paths, match[2] ?? "");
      } else {
        for (const part of rest.split(/\s+/)) {
          addPath(paths, part);
        }
      }
      continue;
    }
    if (line.startsWith("--- ") || line.startsWith("+++ ")) {
      const value = line.slice(4).split("\t")[0] ?? "";
      addPath(paths, value);
      continue;
    }
    if (line.startsWith("rename from ") || line.startsWith("copy from ")) {
      addPath(paths, line.replace(/^(?:rename|copy) from /, ""));
      continue;
    }
    if (line.startsWith("rename to ") || line.startsWith("copy to ")) {
      addPath(paths, line.replace(/^(?:rename|copy) to /, ""));
    }
  }

  if (paths.size === 0) {
    for (const rawLine of diff.split(/\r?\n/)) {
      const line = rawLine.trim().replace(/^[MADRCU?]\s+/, "");
      if (
        line.length > 0 &&
        !line.includes(" ") &&
        /^[A-Za-z0-9._/@-]+$/.test(line) &&
        (line.includes("/") || /\.[A-Za-z0-9]+$/.test(line))
      ) {
        addPath(paths, line);
      }
    }
  }

  return [...paths];
}

function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === "string");
  }
  if (typeof value === "string" && value.trim().length > 0) {
    return [value];
  }
  return [];
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringField(value: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const entry = value[key];
    if (typeof entry === "string" && entry.trim().length > 0) {
      return entry.trim();
    }
  }
  return null;
}

function gitDiffForCommit(commit: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._~^@{}/-]*$/.test(commit)) {
    return "";
  }
  const args = commit.includes("..")
    ? ["diff", "--no-color", commit]
    : ["show", "--format=", "--patch", "--no-color", commit];
  try {
    return execFileSync("git", args, {
      cwd: process.cwd(),
      encoding: "utf8",
      timeout: 4000,
      maxBuffer: 5 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
}

type ChangeSource = {
  commit: string | null;
  diffText: string;
  files: string[];
  explicitSpecs: string[];
  explicitFlows: string[];
};

export function collectChangeInput(input: VerifyChangeInput): ChangeSource {
  const diffParts: string[] = [];
  const files = new Set<string>();
  let commit: string | null = null;

  const commitObject = recordOf(input.commit);
  if (typeof input.commit === "string") {
    const trimmed = input.commit.trim();
    if (looksLikeDiff(trimmed)) {
      diffParts.push(trimmed);
    } else if (trimmed.length > 0) {
      commit = trimmed;
    }
  } else if (commitObject) {
    commit = stringField(commitObject, ["sha", "ref", "id", "commit", "hash"]);
    const commitDiff = stringField(commitObject, ["diff", "patch"]);
    if (commitDiff) {
      diffParts.push(commitDiff);
    }
    for (const key of ["files", "paths", "changedFiles"]) {
      for (const path of stringArray(commitObject[key])) {
        files.add(path);
      }
    }
  } else if (Array.isArray(input.commit)) {
    for (const path of stringArray(input.commit)) {
      files.add(path);
    }
  }

  if (typeof input.diff === "string") {
    if (input.diff.trim().length > 0) {
      diffParts.push(input.diff);
    }
  } else if (Array.isArray(input.diff)) {
    for (const path of stringArray(input.diff)) {
      files.add(path);
    }
  } else {
    const diffObject = recordOf(input.diff);
    if (diffObject) {
      const diffText = stringField(diffObject, ["patch", "diff", "text"]);
      if (diffText) {
        diffParts.push(diffText);
      }
      for (const key of ["files", "paths", "changedFiles"]) {
        for (const path of stringArray(diffObject[key])) {
          files.add(path);
        }
      }
    }
  }

  for (const path of stringArray(input.files)) {
    files.add(path);
  }
  for (const path of stringArray(input.paths)) {
    files.add(path);
  }

  let diffText = diffParts.join("\n");
  const changedSet = new Set<string>();
  for (const path of files) {
    addPath(changedSet, path);
  }
  if (diffText.length > 0) {
    for (const path of parseDiffPaths(diffText)) {
      changedSet.add(path);
    }
  }
  if (changedSet.size === 0 && diffText.length === 0 && commit) {
    const fromGit = gitDiffForCommit(commit);
    if (fromGit.length > 0) {
      diffText = fromGit;
      for (const path of parseDiffPaths(fromGit)) {
        changedSet.add(path);
      }
    }
  }
  const changed = [...changedSet];

  return {
    commit,
    diffText,
    files: changed,
    explicitSpecs: stringArray(input.specs),
    explicitFlows: stringArray(input.flows),
  };
}

const TOKEN_STOP_WORDS = new Set(["spec", "test", "tests", "e2e"]);

function tokenise(value: string): string[] {
  const spaced = value.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  return spaced
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !TOKEN_STOP_WORDS.has(token));
}

function basename(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] ?? path;
}

function pathEquivalent(changed: string, candidate: string): boolean {
  const left = normalisePath(changed).toLowerCase();
  const right = normalisePath(candidate).toLowerCase();
  if (left.length === 0 || right.length === 0) {
    return false;
  }
  if (left === right) {
    return true;
  }
  if (left.endsWith(`/${right}`) || right.endsWith(`/${left}`)) {
    return true;
  }
  return basename(left) === basename(right) && right.includes(".spec.");
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

function matchEntity(input: {
  path: string | null;
  name: string | null;
  key: string | null;
  metadata: Record<string, unknown> | null;
  content?: string | null;
  files: readonly string[];
}): boolean {
  if (input.files.length === 0) {
    return false;
  }
  const entityPath = input.path ? normalisePath(input.path) : "";
  const barePath = entityPath.replace(/\.spec\.(ts|js|mts|cts)$/, "");
  const tokens = new Set([
    ...tokenise(input.name ?? ""),
    ...tokenise(input.key ?? ""),
    ...tokenise(barePath),
  ]);
  const hintText = `${input.metadata ? safeJson(input.metadata) : ""}\n${input.content ?? ""}`.toLowerCase();

  for (const file of input.files) {
    const changed = normalisePath(file);
    if (changed.length === 0) {
      continue;
    }
    if (entityPath && pathEquivalent(changed, entityPath)) {
      return true;
    }
    if (hintText.includes(changed.toLowerCase())) {
      return true;
    }
    if (tokenise(changed).some((token) => tokens.has(token))) {
      return true;
    }
  }
  return false;
}

function isFullRun(value: Run | null | undefined): boolean {
  return Boolean(
    value &&
      Array.isArray(value.tests) &&
      Array.isArray(value.screenshots) &&
      typeof value.env === "object" &&
      value.env !== null &&
      typeof value.specPath === "string",
  );
}

async function hydrateRun(
  suiteStore: SuiteStoreApi,
  run: Run | null | undefined,
): Promise<Run | null> {
  if (!run) {
    return null;
  }
  if (isFullRun(run)) {
    return run;
  }
  try {
    const stored = await suiteStore.getRun(run.id);
    if (stored) {
      return stored;
    }
  } catch {
  }
  return run;
}

function evidenceForRun(run: Run | null, service?: EvidenceService): EvidenceInfo | null {
  if (!run) {
    return null;
  }
  let digest: string | null = run.evidenceDigest ?? null;
  if (!digest && isFullRun(run)) {
    try {
      digest = evidenceDigest(buildEvidenceManifest(run));
    } catch {
      digest = null;
    }
  }
  const signed = Boolean(run.evidenceSignature);
  const verified = Boolean(
    service &&
      run.evidenceSignature &&
      digest &&
      service.verifyDigest(digest, run.evidenceSignature, run.evidenceKeyId ?? null),
  );
  return {
    runId: run.id,
    digest,
    signed,
    verified,
    keyId: run.evidenceKeyId ?? null,
    frozenAt: run.evidenceFrozenAt ?? null,
  };
}

function isFailingHttpCall(call: HttpCall): boolean {
  if (call.error) {
    return true;
  }
  return typeof call.status === "number" && call.status >= 400;
}

export function findFailingHttpCall(run: Pick<Run, "tests"> | null | undefined): HttpCall | null {
  if (!run || !Array.isArray(run.tests)) {
    return null;
  }
  const ordered = [
    ...run.tests.filter((test) => test.state === "failed"),
    ...run.tests.filter((test) => test.state !== "failed"),
  ];
  for (const test of ordered) {
    if (!Array.isArray(test.requests)) {
      continue;
    }
    const failing = test.requests.find(isFailingHttpCall);
    if (failing) {
      return failing;
    }
  }
  return null;
}

function selectFailingHttpCall(runs: readonly (Run | null)[]): HttpCall | null {
  for (const run of runs) {
    if (!run || run.status === "passed") {
      continue;
    }
    const found = findFailingHttpCall(run);
    if (found) {
      return found;
    }
  }
  for (const run of runs) {
    if (!run) {
      continue;
    }
    const found = findFailingHttpCall(run);
    if (found) {
      return found;
    }
  }
  return null;
}

function emptyDefinitionOfDone(): TestCycleDefinitionOfDone {
  return { passed: false, checks: [] };
}

function flowNext(status: E2eFlowRun["status"] | null): string {
  switch (status) {
    case "passed":
      return "Flow passed. A human can review or sign off.";
    case "failed":
      return "Fix the failing flow step, then rerun the flow.";
    case "errored":
      return "Fix the flow or harness error, then rerun the flow.";
    case "unavailable":
      return "Configure a runner; unavailable is never a pass.";
    case "cancelled":
      return "The flow was cancelled; rerun it when ready.";
    default:
      return "Run the flow to verify it.";
  }
}

function flowVerdict(status: E2eFlowRun["status"] | null): TestCycleVerdict {
  if (status === "passed") {
    return "met";
  }
  if (status === "failed") {
    return "unmet";
  }
  return "pending";
}

async function verifySpec(
  deps: ChangeVerificationDeps,
  spec: SpecRef,
  input: VerifyChangeInput,
): Promise<SpecVerificationResult> {
  const started = await deps.testCycles.start({
    specId: spec.id,
    createdBy: deps.actor,
  });
  let cycle = started.cycle;
  const stageRuns: Partial<Record<TestCycleStage, Run>> = {};
  let stage: TestCycleStage | null = stageForCycleStatus(cycle.status);
  let contract: ContractGateResult | null = null;
  let guard = 0;
  const env = input.env
    ? Object.fromEntries(
        Object.entries(input.env).map(([key, value]) => [key, String(value)]),
      )
    : undefined;

  while (stage && guard < 4) {
    guard += 1;
    const previousStatus = cycle.status;
    const result = await deps.testCycles.runStage({
      cycleId: cycle.id,
      stage,
      environment: input.environment ?? null,
      env,
      baseUrl: input.baseUrl ?? null,
      triggeredBy: deps.actor,
    });
    stageRuns[stage] = result.run;
    cycle = result.cycle;
    if (result.contract) {
      contract = result.contract;
    }
    const nextStage = stageForCycleStatus(cycle.status);

    if (stage === "red") {
      if (result.run.status !== "failed") {
        break;
      }
      if (nextStage === "green" || nextStage === "refactor") {
        stage = nextStage;
      } else if (cycle.status === previousStatus && cycle.status === "red_expected") {
        stage = "green";
      } else {
        break;
      }
      continue;
    }

    if (stage === "green") {
      if (result.run.status !== "passed") {
        break;
      }
      stage = nextStage === "refactor" ? "refactor" : null;
      continue;
    }

    break;
  }

  const rawFinalRun =
    stageRuns.refactor ?? stageRuns.green ?? stageRuns.red ?? null;
  let finalRun = await hydrateRun(deps.suiteStore, rawFinalRun);
  if (!finalRun) {
    const fallbackRunId =
      cycle.refactorRunId ?? cycle.greenRunId ?? cycle.redRunId ?? cycle.signoffRunId;
    if (fallbackRunId) {
      finalRun = await hydrateRun(
        deps.suiteStore,
        await deps.suiteStore.getRun(fallbackRunId),
      );
    }
  }

  const orderedRuns = [
    await hydrateRun(deps.suiteStore, stageRuns.refactor),
    await hydrateRun(deps.suiteStore, stageRuns.green),
    await hydrateRun(deps.suiteStore, stageRuns.red),
    finalRun,
  ];
  const evidence = evidenceForRun(finalRun, deps.evidence);
  const baseNext = nextCycleAction({
    status: cycle.status,
    verdict: cycle.verdict,
  });
  const failedContract = contract?.checked && contract.verdict !== "met" ? contract : null;
  const next = failedContract
    ? failedContract.verdict === "contract_missing"
      ? "Create the spec's contract, request human review, and wait for approval before continuing."
      : failedContract.verdict === "contract_stale"
        ? "The contract must be approved before the implementation run; request a new review and wait."
        : failedContract.verdict === "rehearsal"
          ? "Rehearsal proves only selectors and navigation; implement the real page and rerun against the application."
          : `Contract violations: ${failedContract.reasons.slice(0, 3).join("; ")}`
    : baseNext;

  return {
    specId: spec.id,
    specName: spec.name ?? cycle.specName ?? null,
    specPath: spec.path ?? cycle.specPath ?? null,
    suiteKey: spec.suiteKey ?? cycle.suiteKey ?? null,
    cycleId: cycle.id ?? null,
    status: cycle.status,
    verdict: cycle.verdict,
    started: started.created,
    cycle,
    runId: finalRun?.id ?? null,
    redRunId: cycle.redRunId ?? stageRuns.red?.id ?? null,
    greenRunId: cycle.greenRunId ?? stageRuns.green?.id ?? null,
    refactorRunId: cycle.refactorRunId ?? stageRuns.refactor?.id ?? null,
    evidenceDigest: evidence?.digest ?? null,
    evidence,
    failingHttpCall: selectFailingHttpCall(orderedRuns),
    next,
    nextAction: next,
    ...(contract ? { contractVerdict: contract.verdict, contractReasons: contract.reasons } : {}),
    definitionOfDone: cycle.definitionOfDone ?? emptyDefinitionOfDone(),
  };
}

async function verifyFlow(
  deps: ChangeVerificationDeps,
  flow: E2eFlow,
  input: VerifyChangeInput,
): Promise<FlowVerificationResult> {
  const env = input.env
    ? Object.fromEntries(
        Object.entries(input.env).map(([key, value]) => [key, String(value)]),
      )
    : undefined;
  const flowRun = await deps.e2eFlowRuns.run({
    flowId: flow.id,
    env,
    environment: input.environment ?? null,
    triggeredBy: deps.actor,
  });
  const stepRuns: { status: string; run: Run | null }[] = [];
  if (flowRun && Array.isArray(flowRun.steps)) {
    for (const step of flowRun.steps) {
      if (!step.suiteRunId) {
        continue;
      }
      const run = await hydrateRun(
        deps.suiteStore,
        await deps.suiteStore.getRun(step.suiteRunId),
      );
      stepRuns.push({ status: step.status, run });
    }
  }
  const failedStepRun =
    stepRuns.find(
      (entry) =>
        (entry.status === "failed" || entry.status === "errored") && entry.run !== null,
    )?.run ?? null;
  const relevantRun =
    failedStepRun ??
    [...stepRuns].reverse().find((entry) => entry.run !== null)?.run ??
    null;
  const evidence = evidenceForRun(relevantRun, deps.evidence);
  const orderedRuns = [
    ...stepRuns
      .filter((entry) => entry.status === "failed" || entry.status === "errored")
      .map((entry) => entry.run),
    ...stepRuns.map((entry) => entry.run),
  ];
  const status = flowRun?.status ?? null;
  const next = flowNext(status);

  return {
    flowId: flow.id,
    flowKey: flow.key,
    flowName: flow.name,
    key: flow.key,
    name: flow.name,
    specIds: flow.steps
      .map((step) => step.specId)
      .filter((id): id is string => typeof id === "string"),
    runId: flowRun?.id ?? null,
    status,
    verdict: flowVerdict(status),
    evidenceDigest: evidence?.digest ?? null,
    evidence,
    failingHttpCall: selectFailingHttpCall(orderedRuns),
    next,
    nextAction: next,
    flowRun: flowRun ?? null,
  };
}

function aggregateVerdict(
  specs: readonly SpecVerificationResult[],
  flows: readonly FlowVerificationResult[],
): TestCycleVerdict | "no_match" {
  if (specs.length === 0 && flows.length === 0) {
    return "no_match";
  }
  if (specs.length === 0) {
    return flows.every((flow) => flow.verdict === "met") ? "met" : "pending";
  }
  if (specs.length === 1 && flows.every((flow) => flow.verdict === "met" || flow.verdict === "pending")) {
    return specs[0]!.verdict;
  }
  const verdicts = new Set(specs.map((spec) => spec.verdict));
  if (verdicts.has("unmet")) return "unmet";
  if (verdicts.has("stale")) return "stale";
  if (verdicts.has("abandoned")) return "abandoned";
  if (verdicts.size === 1 && verdicts.has("met")) return "met";
  if ([...verdicts].every((verdict) => verdict === "met")) return "met";
  return "pending";
}

function combinedDigest(input: {
  specs: readonly SpecVerificationResult[];
  flows: readonly FlowVerificationResult[];
}): string | null {
  const digests = input.specs
    .filter((spec) => spec.evidenceDigest)
    .map((spec) => ({ specId: spec.specId, digest: spec.evidenceDigest }));
  if (digests.length === 0) {
    const flowDigest = input.flows.find((flow) => flow.evidenceDigest)?.evidenceDigest;
    return flowDigest ?? null;
  }
  if (digests.length === 1 && input.flows.length === 0) {
    return digests[0]!.digest;
  }
  return sha256Hex(
    canonicalJson({
      specs: digests,
      flows: input.flows.map((flow) => ({
        flowId: flow.flowId,
        digest: flow.evidenceDigest,
      })),
    }),
  );
}

function aggregateDefinitionOfDone(
  specs: readonly SpecVerificationResult[],
  flows: readonly FlowVerificationResult[],
): TestCycleDefinitionOfDone {
  if (specs.length === 1) {
    return specs[0]!.definitionOfDone;
  }
  const checks = specs.flatMap((spec) =>
    spec.definitionOfDone.checks.map((check) => ({
      ...check,
      id: `${spec.specId}:${check.id}`,
      label: `${spec.specName ?? spec.specId}: ${check.label}`,
    })),
  );
  const flowsPassed = flows.every((flow) => flow.status === "passed");
  const passed =
    specs.length > 0 &&
    specs.every((spec) => spec.definitionOfDone.passed) &&
    flowsPassed;
  return { passed, checks };
}

function aggregateNext(
  verdict: TestCycleVerdict | "no_match",
  specs: readonly SpecVerificationResult[],
  flows: readonly FlowVerificationResult[],
): string {
  if (verdict === "no_match") {
    return "No specs or flows match this change. Mention a spec path, suite key or flow key in the diff.";
  }
  const failedFlow = flows.find((flow) => flow.status !== "passed");
  if (specs.length === 0) {
    return failedFlow?.next ?? flows[0]?.next ?? "Run the matching flows to verify the change.";
  }
  const notMet = specs.find((spec) => spec.verdict !== "met");
  if (notMet) {
    return notMet.next;
  }
  if (failedFlow && failedFlow.status) {
    return failedFlow.next;
  }
  return specs[0]?.next ?? "Verification complete.";
}

export async function verifyChange(
  deps: ChangeVerificationDeps,
  input: VerifyChangeInput,
): Promise<ChangeVerificationEnvelope> {
  const source = collectChangeInput(input);
  if (
    source.files.length === 0 &&
    source.explicitSpecs.length === 0 &&
    source.explicitFlows.length === 0
  ) {
    throw new Error("verify_change requires a commit, diff, spec or flow");
  }

  const specRefs = await deps.suiteStore.listSpecs({});
  const fullSpecs = new Map<string, Spec>();
  const specMatches = new Map<string, SpecRef>();

  for (const ref of specRefs) {
    const maybeFull = ref as Partial<Spec>;
    const full =
      typeof maybeFull.content === "string"
        ? (ref as Spec)
        : await deps.suiteStore.getSpec(ref.id);
    if (full && typeof full.content === "string") {
      fullSpecs.set(ref.id, full);
    }
    if (
      matchEntity({
        path: ref.path,
        name: ref.name,
        key: ref.suiteKey ?? null,
        metadata: full?.metadata ?? null,
        content: full?.content ?? null,
        files: source.files,
      })
    ) {
      specMatches.set(ref.id, ref);
    }
  }

  for (const reference of source.explicitSpecs) {
    const lower = reference.toLowerCase();
    const found =
      specRefs.find(
        (ref) =>
          ref.id.toLowerCase() === lower ||
          ref.path.toLowerCase() === lower ||
          ref.name.toLowerCase() === lower,
      ) ?? null;
    if (found) {
      specMatches.set(found.id, found);
      continue;
    }
    const direct = await deps.suiteStore.getSpec(reference);
    if (!direct) {
      throw new Error(`No spec matching ${reference}`);
    }
    fullSpecs.set(direct.id, direct);
    specMatches.set(direct.id, direct);
  }

  const flowRefs = await deps.e2eFlowStore.listFlows({});
  const fullFlows = new Map<string, E2eFlow>();
  for (const ref of flowRefs) {
    const maybeFull = ref as Partial<E2eFlow>;
    const full = Array.isArray(maybeFull.steps)
      ? (ref as E2eFlow)
      : await deps.e2eFlowStore.getFlow(ref.id);
    if (!full) {
      continue;
    }
    fullFlows.set(ref.id, full);
    if (
      matchEntity({
        path: null,
        name: full.name,
        key: full.key,
        metadata: full.metadata ?? null,
        files: source.files,
      })
    ) {
      fullFlows.set(full.id, full);
    }
  }

  const explicitFlowRefs = new Set<string>();
  for (const reference of source.explicitFlows) {
    const lower = reference.toLowerCase();
    const found =
      [...fullFlows.values()].find(
        (flow) =>
          flow.id.toLowerCase() === lower ||
          flow.key.toLowerCase() === lower ||
          flow.name.toLowerCase() === lower,
      ) ?? null;
    if (found) {
      explicitFlowRefs.add(found.id);
      continue;
    }
    const direct = await deps.e2eFlowStore.getFlow(reference);
    if (!direct) {
      throw new Error(`No E2E flow with id or key ${reference}`);
    }
    fullFlows.set(direct.id, direct);
    explicitFlowRefs.add(direct.id);
  }

  const touchedFlowIds = new Set<string>(explicitFlowRefs);
  for (const flow of fullFlows.values()) {
    if (
      matchEntity({
        path: null,
        name: flow.name,
        key: flow.key,
        metadata: flow.metadata ?? null,
        files: source.files,
      })
    ) {
      touchedFlowIds.add(flow.id);
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const flow of fullFlows.values()) {
      const hasTouchedSpec = flow.steps.some(
        (step) => step.specId !== null && specMatches.has(step.specId),
      );
      if (hasTouchedSpec && !touchedFlowIds.has(flow.id)) {
        touchedFlowIds.add(flow.id);
        changed = true;
      }
      if (!touchedFlowIds.has(flow.id)) {
        continue;
      }
      for (const step of flow.steps) {
        if (!step.specId || specMatches.has(step.specId)) {
          continue;
        }
        const existing = specRefs.find((ref) => ref.id === step.specId);
        if (existing) {
          specMatches.set(existing.id, existing);
          changed = true;
          continue;
        }
        const direct = await deps.suiteStore.getSpec(step.specId);
        if (direct) {
          fullSpecs.set(direct.id, direct);
          specMatches.set(direct.id, direct);
          changed = true;
        }
      }
    }
  }

  const specs = [...specMatches.values()];
  const flows = [...touchedFlowIds]
    .map((id) => fullFlows.get(id))
    .filter((flow): flow is E2eFlow => Boolean(flow));

  const specResults: SpecVerificationResult[] = [];
  for (const spec of specs) {
    specResults.push(await verifySpec(deps, spec, input));
  }

  const flowResults: FlowVerificationResult[] = [];
  for (const flow of flows) {
    flowResults.push(await verifyFlow(deps, flow, input));
  }

  const verdict = aggregateVerdict(specResults, flowResults);
  const evidenceDigestValue = combinedDigest({
    specs: specResults,
    flows: flowResults,
  });
  const evidenceDigests: Record<string, string | null> = {};
  for (const spec of specResults) {
    evidenceDigests[spec.specId] = spec.evidenceDigest;
  }
  for (const flow of flowResults) {
    evidenceDigests[flow.flowId] = flow.evidenceDigest;
  }
  const failingHttpCall =
    specResults.find((spec) => spec.failingHttpCall)?.failingHttpCall ??
    flowResults.find((flow) => flow.failingHttpCall)?.failingHttpCall ??
    null;
  const next = aggregateNext(verdict, specResults, flowResults);
  const verdicts: Record<string, TestCycleVerdict> = {};
  for (const spec of specResults) {
    verdicts[spec.specId] = spec.verdict;
  }

  return {
    commit: source.commit,
    files: source.files,
    matched: {
      specIds: specResults.map((spec) => spec.specId),
      flowIds: flowResults.map((flow) => flow.flowId),
    },
    specs: specResults,
    flows: flowResults,
    results: specResults,
    verdicts,
    verdict,
    evidenceDigest: evidenceDigestValue,
    evidenceDigests,
    failingHttpCall,
    next,
    nextAction: next,
    definitionOfDone: aggregateDefinitionOfDone(specResults, flowResults),
  };
}
