import type {
  Catalog,
  HttpCall,
  Suite,
  Run,
  RunRef,
  RunStatus,
  RunSummary,
} from "./backend";
import { DEFAULT_STAGE, normaliseStage, type Stage } from "./stage";
import { labelFor, parseEnvBlock } from "./format";

export {
  formatDuration,
  formatElapsedClock,
  formatEnvBlock,
  parseEnvBlock,
} from "./format";

export * from "./stage";


export type CatalogOptions = Catalog;

export const FALLBACK_CATALOG: CatalogOptions = {
  statuses: [
    { value: "queued", label: "Queued" },
    { value: "running", label: "Running" },
    { value: "passed", label: "Passed" },
    { value: "failed", label: "Failed" },
    { value: "errored", label: "Errored" },
    { value: "unavailable", label: "No runner" },
    { value: "cancelled", label: "Cancelled" },
  ],
  browsers: [
    { value: "chromium", label: "chromium" },
    { value: "firefox", label: "firefox" },
    { value: "webkit", label: "webkit" },
  ],
  stages: [
    { value: "red", label: "Red" },
    { value: "green", label: "Green" },
    { value: "refactor", label: "Refactor" },
  ],
};

export function runStatusLabel(
  status: string | null,
  catalog: CatalogOptions = FALLBACK_CATALOG,
): string {
  return labelFor(catalog.statuses, status) ?? "Unknown";
}

export type StatusTone = "neutral" | "progress" | "ok" | "bad" | "warn" | "muted";

export function runStatusTone(status: string): StatusTone {
  switch (status) {
    case "passed":
      return "ok";
    case "failed":
      return "bad";
    case "errored":
      return "warn";
    case "running":
    case "queued":
      return "progress";
    case "unavailable":
    case "cancelled":
      return "muted";
    default:
      return "neutral";
  }
}

export type StatusBadgeVariant = "default" | "success" | "warning" | "error" | "info";

export function runStatusVariant(tone: StatusTone): StatusBadgeVariant {
  switch (tone) {
    case "ok":
      return "success";
    case "bad":
      return "error";
    case "warn":
      return "warning";
    case "progress":
      return "info";
    default:
      return "default";
  }
}

export function testStateTone(state: string): StatusTone {
  if (state === "passed") return "ok";
  if (state === "failed") return "bad";
  if (state === "pending") return "warn";
  return "muted";
}

export function describeRunSummary(summary: RunSummary): string {
  if (summary.total === 0) {
    return "No run yet";
  }

  const parts = [`${summary.total} run${summary.total === 1 ? "" : "s"}`];
  if (summary.passed > 0) parts.push(`${summary.passed} passed`);
  if (summary.failed > 0) parts.push(`${summary.failed} failed`);
  if (summary.errored > 0) parts.push(`${summary.errored} errored`);
  if (summary.running > 0) parts.push(`${summary.running} in flight`);
  if (summary.unavailable > 0) parts.push(`${summary.unavailable} unavailable`);
  if (summary.cancelled > 0) parts.push(`${summary.cancelled} cancelled`);

  return parts.join(" · ");
}

export function specHealthStatus(
  spec: { lastStatus: RunStatus | null },
): RunStatus | null {
  return spec.lastStatus;
}

export function describeRunCounts(run: RunRef): string {
  if (run.status === "cancelled") {
    return "stopped";
  }
  if (run.totalTests === 0) {
    return run.status === "unavailable" ? "did not run" : "no tests";
  }

  const parts = [`${run.totalTests} test${run.totalTests === 1 ? "" : "s"}`];
  if (run.failedTests > 0) parts.push(`${run.failedTests} failed`);
  if (run.pendingTests > 0) parts.push(`${run.pendingTests} pending`);

  return parts.join(" · ");
}

export function describeRunProgress(elapsedMs: number): string {
  if (elapsedMs < 2_000) {
    return "Sending the run to the runner…";
  }
  if (elapsedMs < 15_000) {
    return "The runner is starting up…";
  }
  if (elapsedMs < 60_000) {
    return "The runner is running the spec…";
  }
  return "Still running — the report opens as soon as it finishes.";
}

export function describeHttpCall(call: HttpCall): string {
  const path = shortenUrl(call.url);
  const status = call.status === null ? "no response" : String(call.status);
  return `${call.method} ${path} → ${status}`;
}

export function shortenUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const path = `${parsed.pathname}${parsed.search}`;
    return path.length > 1 ? path : "/";
  } catch {
    return url;
  }
}

export function isProblemCall(call: HttpCall): boolean {
  if (call.error) return true;
  if (call.status === null) return true;
  return call.status >= 400;
}

export const MAX_BODY_DISPLAY = 4_000;

export function formatBody(body: string | null | undefined): string | null {
  if (!body) {
    return null;
  }
  let text: string;
  try {
    text = JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    text = body;
  }
  if (text.length <= MAX_BODY_DISPLAY) {
    return text;
  }
  return `${text.slice(0, MAX_BODY_DISPLAY)}\n… (truncated for display; the full body is in the evidence bundle)`;
}

function text(form: FormData, key: string): string | null {
  const value = form.get(key);
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export const BASE_URL_ENV_KEY = "BASE_URL";

export const SUITE_FORM_FIELDS = {
  key: "key",
  name: "name",
  stage: "stage",
  baseUrl: "baseUrl",
  baseUrlByEnvironmentPrefix: "baseUrlByEnvironment.",
  browser: "browser",
  description: "description",
  env: "env",
  envByEnvironmentPrefix: "envByEnvironment.",
  content: "content",
  specEnv: "specEnv",
  specEnvByEnvironmentPrefix: "specEnvByEnvironment.",
} as const;

export function parseEnvByEnvironment(
  form: FormData,
  prefix: string,
): Record<string, Record<string, string>> {
  const result: Record<string, Record<string, string>> = {};
  for (const [key, value] of form.entries()) {
    if (!key.startsWith(prefix) || typeof value !== "string") {
      continue;
    }
    const envKey = key.slice(prefix.length).trim();
    if (envKey === "") {
      continue;
    }
    const parsed = parseEnvBlock(value);
    if (Object.keys(parsed).length > 0) {
      result[envKey] = parsed;
    }
  }
  return result;
}

export function parseBaseUrlByEnvironment(
  form: FormData,
  prefix: string,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    if (!key.startsWith(prefix) || typeof value !== "string") {
      continue;
    }
    const environmentKey = key.slice(prefix.length).trim();
    const url = value.trim();
    if (environmentKey !== "" && url !== "") {
      result[environmentKey] = url;
    }
  }
  return result;
}

export type SuiteFormValues = {
  key: string;
  name: string;
  baseUrl: string | null;
  baseUrlByEnvironment: Record<string, string>;
  browser: string | null;
  description: string | null;
  env: Record<string, string>;
  envByEnvironment: Record<string, Record<string, string>>;
};

export function parseSuiteForm(form: FormData): SuiteFormValues {
  const key = text(form, SUITE_FORM_FIELDS.key) ?? "";

  return {
    key,
    name: text(form, SUITE_FORM_FIELDS.name) ?? key,
    baseUrl: text(form, SUITE_FORM_FIELDS.baseUrl),
    baseUrlByEnvironment: parseBaseUrlByEnvironment(
      form,
      SUITE_FORM_FIELDS.baseUrlByEnvironmentPrefix,
    ),
    browser: text(form, SUITE_FORM_FIELDS.browser),
    description: text(form, SUITE_FORM_FIELDS.description),
    env: parseEnvBlock(text(form, SUITE_FORM_FIELDS.env)),
    envByEnvironment: parseEnvByEnvironment(
      form,
      SUITE_FORM_FIELDS.envByEnvironmentPrefix,
    ),
  };
}

export function toPascalCase(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join("");
}

export function specPathFromName(value: string): string {
  return `e2e/${toPascalCase(value)}.spec.ts`;
}

export type SpecFormValues = {
  suiteId: string;
  path: string;
  name: string;
  description: string | null;
  stage: Stage;
  content: string;
  env: Record<string, string>;
  envByEnvironment: Record<string, Record<string, string>>;
};

export function parseSpecForm(form: FormData): SpecFormValues {
  const name = toPascalCase(text(form, SUITE_FORM_FIELDS.name) ?? "");

  return {
    suiteId: text(form, "suiteId") ?? "",
    path: specPathFromName(name),
    name,
    description: text(form, SUITE_FORM_FIELDS.description),
    stage: normaliseStage(
      text(form, SUITE_FORM_FIELDS.stage) ?? DEFAULT_STAGE,
    ),
    content: String(form.get(SUITE_FORM_FIELDS.content) ?? ""),
    env: parseEnvBlock(text(form, SUITE_FORM_FIELDS.specEnv)),
    envByEnvironment: parseEnvByEnvironment(
      form,
      SUITE_FORM_FIELDS.specEnvByEnvironmentPrefix,
    ),
  };
}

export function inferSuiteKey(env: Record<string, string>): string | null {
  const key = Object.keys(env).find((entry) => entry.startsWith("url_"));
  return key ? key.slice(4) : null;
}

export function missingEnvKeys(suite: Suite): string[] {
  const entries = [
    ...Object.entries(suite.env),
    ...Object.values(suite.envByEnvironment ?? {}).flatMap((env) =>
      Object.entries(env),
    ),
  ];
  return [...new Set(entries.filter(([, value]) => value.trim() === "").map(([key]) => key))]
    .sort();
}

export function runShowsScreenshots(
  run: Pick<Run, "metadata">,
): boolean {
  const metadata = run.metadata ?? {};
  const surface = metadata.specSurface ?? metadata.builder;
  return surface !== "api" && surface !== "graphql";
}

export function runReadiness(input: {
  runnerConfigured: boolean;
  suite: Pick<Suite, "env" | "envByEnvironment" | "baseUrl"> | null;
}): { ready: boolean; reason: string | null } {
  if (!input.runnerConfigured) {
    return {
      ready: false,
      reason: "No runner is configured.",
    };
  }

  if (input.suite) {
    const entries = [
      ...Object.entries(input.suite.env),
      ...Object.values(input.suite.envByEnvironment ?? {}).flatMap((env) =>
        Object.entries(env),
      ),
    ];
    const missing = entries
      .filter(([key, value]) => value.trim() === "" && /^(url|token)_/.test(key))
      .map(([key]) => key);

    if (missing.length > 0) {
      return {
        ready: false,
        reason: `Blank env keys: ${missing.join(", ")}.`,
      };
    }
  }

  return { ready: true, reason: null };
}
