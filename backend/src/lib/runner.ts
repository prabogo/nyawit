import { mkdtemp, rm, writeFile, mkdir, readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

import type { WorkspaceFile } from "./workspace";
import {
  CONSOLE_FILE,
  HTTP_CALLS_FILE,
  REPORT_FILE,
  SCREENSHOTS_DIR,
  SCREENSHOTS_FILE,
} from "./workspace";
import {
  extractRunFailure,
  parseCapturedTraces,
  parseRunReport,
  type ParsedRunResult,
  type TraceAttachment,
} from "./run-report";
import type { CapturedTrace } from "./suite-model";


export type RunnerRequest = {
  runId: string;
  files: readonly WorkspaceFile[];
  spec: string;
  env: Record<string, string>;
  browser: string | null;
  baseUrl: string | null;
  timeoutMs: number;
};

export type RunnerResult = {
  exitCode: number | null;
  output: string;
  report: ParsedRunResult;
  traces?: CapturedTrace[];
  timedOut: boolean;
  cancelled: boolean;
  error: string | null;
};

export type Runner = {
  readonly kind: "http" | "local" | "none";
  execute(request: RunnerRequest): Promise<RunnerResult>;
  cancel?(runId: string): Promise<boolean>;
};

export type HttpRunnerConfig = {
  url: string;
  token: string | null;
  pollIntervalMs?: number;
};

export type ProcessRunnerConfig = {
  binary: string;
  workDir: string;
};

type RunnerPayload = {
  exitCode?: number | null;
  output?: string;
  report?: unknown;
  httpCalls?: unknown;
  console?: unknown;
  screenshots?: unknown;
  traces?: unknown;
  timedOut?: boolean;
  cancelled?: boolean;
  error?: string | null;
};

type RunStatusPayload = {
  runId?: string;
  status?: string;
  result?: RunnerPayload | null;
};

const RUNNER_REQUEST_TIMEOUT_GRACE_MS = 30_000;
const RUNNER_STATUS_TIMEOUT_MS = 30_000;
const RUNNER_CANCEL_TIMEOUT_MS = 10_000;
const DEFAULT_POLL_INTERVAL_MS = 250;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function failedResult(
  error: string,
  timedOut = false,
  cancelled = false,
): RunnerResult {
  return {
    exitCode: null,
    output: "",
    report: emptyReport(),
    traces: [],
    timedOut,
    cancelled,
    error,
  };
}

function resultFromPayload(payload: RunnerPayload): RunnerResult {
  const httpCalls = Array.isArray(payload.httpCalls) ? payload.httpCalls : [];
  const report = parseRunReport(
    payload.report,
    httpCalls as never[],
    payload.screenshots,
    payload.console,
  );

  return {
    exitCode: typeof payload.exitCode === "number" ? payload.exitCode : null,
    output: typeof payload.output === "string" ? payload.output : "",
    report,
    traces: parseCapturedTraces(payload.traces),
    timedOut: payload.timedOut === true,
    cancelled: payload.cancelled === true,
    error: payload.error ?? extractRunFailure(payload.output ?? ""),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createHttpRunner(
  config: HttpRunnerConfig,
  fetchImpl: typeof fetch = fetch,
): Runner {
  const base = config.url.replace(/\/+$/, "");
  const authHeaders: Record<string, string> = config.token
    ? { "x-runner-token": config.token }
    : {};

  async function cancelRemote(runId: string): Promise<boolean> {
    try {
      const response = await fetchImpl(
        `${base}/run/${encodeURIComponent(runId)}/cancel`,
        {
          method: "POST",
          headers: authHeaders,
          signal: AbortSignal.timeout(RUNNER_CANCEL_TIMEOUT_MS),
        },
      );
      return response.ok;
    } catch {
      return false;
    }
  }

  return {
    kind: "http",

    async execute(request) {
      let runningSince: number | null = null;

      try {
        const response = await fetchImpl(`${base}/run`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...authHeaders,
          },
          body: JSON.stringify({
            runId: request.runId,
            files: request.files,
            spec: request.spec,
            env: request.env,
            browser: request.browser,
            baseUrl: request.baseUrl,
            timeoutMs: request.timeoutMs,
          }),
          signal: AbortSignal.timeout(
            request.timeoutMs + RUNNER_REQUEST_TIMEOUT_GRACE_MS,
          ),
        });

        if (!response.ok) {
          const detail = await response
            .text()
            .then((text) => text.slice(0, 500))
            .catch(() => "");

          return failedResult(
            `Runner responded with ${response.status}${detail ? `: ${detail}` : ""}`,
          );
        }

        if (response.status === 202) {
          const accepted = (await response.json().catch(() => null)) as {
            runId?: unknown;
          } | null;
          const runId =
            accepted && typeof accepted.runId === "string" && accepted.runId.length > 0
              ? accepted.runId
              : request.runId;
          const pollIntervalMs = config.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
          let finishedResult: RunnerResult | null = null;

          while (true) {
            await sleep(pollIntervalMs);

            let statusResponse: Response;
            try {
              statusResponse = await fetchImpl(
                `${base}/run/${encodeURIComponent(runId)}`,
                {
                  method: "GET",
                  headers: authHeaders,
                  signal: AbortSignal.timeout(RUNNER_STATUS_TIMEOUT_MS),
                },
              );
            } catch (error) {
              const timedOut =
                runningSince !== null &&
                Date.now() - runningSince >
                  request.timeoutMs + RUNNER_REQUEST_TIMEOUT_GRACE_MS;
              if (timedOut) {
                await cancelRemote(runId);
              }
              return failedResult(
                `Runner unreachable: ${errorMessage(error)}`,
                timedOut,
              );
            }

            if (!statusResponse.ok) {
              const detail = await statusResponse
                .text()
                .then((text) => text.slice(0, 500))
                .catch(() => "");
              return failedResult(
                `Runner responded with ${statusResponse.status}${detail ? `: ${detail}` : ""}`,
              );
            }

            const statusPayload = (await statusResponse.json()) as RunStatusPayload;

            if (statusPayload.status === "running" && runningSince === null) {
              runningSince = Date.now();
            }

            if (statusPayload.status === "finished") {
              if (!statusPayload.result) {
                return failedResult("Runner finished without a result");
              }
              finishedResult = resultFromPayload(statusPayload.result);
              break;
            }

            if (
              statusPayload.status !== "queued" &&
              statusPayload.status !== "running"
            ) {
              return failedResult(
                `Runner returned an unexpected status: ${String(statusPayload.status)}`,
              );
            }

            if (
              runningSince !== null &&
              Date.now() - runningSince >
                request.timeoutMs + RUNNER_REQUEST_TIMEOUT_GRACE_MS
            ) {
              await cancelRemote(runId);
              return failedResult(
                `Runner did not finish within ${Math.round(request.timeoutMs / 1000)}s`,
                true,
              );
            }
          }
          return finishedResult;
        }

        return resultFromPayload((await response.json()) as RunnerPayload);
      } catch (error) {
        const timedOut =
          runningSince !== null &&
          Date.now() - runningSince >
            request.timeoutMs + RUNNER_REQUEST_TIMEOUT_GRACE_MS;
        return failedResult(
          `Runner unreachable: ${errorMessage(error)}`,
          timedOut,
        );
      }
    },

    cancel: cancelRemote,
  };
}

export function createProcessRunner(config: ProcessRunnerConfig): Runner {
  const children = new Map<
    string,
    { child: ReturnType<typeof Bun.spawn> | null; cancelled: boolean }
  >();

  return {
    kind: "local",

    async execute(request) {
      let dir: string | null = null;
      const control: {
        child: ReturnType<typeof Bun.spawn> | null;
        cancelled: boolean;
      } = { child: null, cancelled: false };
      children.set(request.runId, control);

      try {
        await mkdir(config.workDir, { recursive: true });
        dir = await mkdtemp(join(config.workDir, "run-"));

        for (const file of request.files) {
          const target = join(dir, file.path);
          await mkdir(dirname(target), { recursive: true });
          await writeFile(target, file.content, "utf8");
        }

        if (control.cancelled) {
          return cancelledResult("The run was cancelled before it started.");
        }

        const args = ["test", request.spec];

        const child = Bun.spawn([config.binary, ...args], {
          cwd: dir,
          stdout: "pipe",
          stderr: "pipe",
          detached: process.platform !== "win32",
          env: {
            ...process.env,
            ...request.env,
            CI: "1",
            NO_COLOR: "1",
            QA_BASE_URL: request.baseUrl ?? "",
            QA_BROWSER: request.browser ?? "chromium",
            QA_TIMEOUT_MS: String(request.timeoutMs),
            QA_PLAYWRIGHT_MODULE: playwrightModuleFor(config.binary),
          },
        });
        control.child = child;

        if (control.cancelled) {
          killProcessTree(child);
        }

        const timer = setTimeout(() => {
          killProcessTree(child);
        }, request.timeoutMs);

        const [stdout, stderr] = await Promise.all([
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
        ]);
        const exitCode = await child.exited;
        clearTimeout(timer);

        if (control.cancelled) {
          return cancelledResult("The run was stopped before it finished.");
        }

        const output = truncateOutput(`${stdout}\n${stderr}`.trim());
        const reportRaw = await readFile(join(dir, REPORT_FILE), "utf8").catch(() => null);
        const callsRaw = await readFile(join(dir, HTTP_CALLS_FILE), "utf8").catch(() => null);
        const consoleRaw = await readFile(join(dir, CONSOLE_FILE), "utf8").catch(() => null);
        const screenshotsRaw = await readScreenshots(dir);

        const report = parseRunReport(
          reportRaw ? safeJson(reportRaw) : null,
          (callsRaw ? safeJson(callsRaw) : []) as never[],
          screenshotsRaw,
          consoleRaw ? safeJson(consoleRaw) : [],
        );
        const traces = await readTraces(dir, report.traceAttachments);

        const timedOut = exitCode !== 0 && report.tests.length === 0 && /timed? ?out/i.test(output);

        return {
          exitCode,
          output,
          report,
          traces,
          timedOut,
          cancelled: false,
          error: report.tests.length === 0 ? extractRunFailure(output) : null,
        };
      } catch (error) {
        return {
          exitCode: null,
          output: "",
          report: emptyReport(),
          traces: [],
          timedOut: false,
          cancelled: false,
          error: error instanceof Error ? error.message : "Could not start the runner",
        };
      } finally {
        children.delete(request.runId);
        if (dir) {
          await rm(dir, { recursive: true, force: true }).catch(() => undefined);
        }
      }
    },

    async cancel(runId) {
      const control = children.get(runId);
      if (!control) {
        return false;
      }
      control.cancelled = true;
      if (control.child) {
        killProcessTree(control.child);
      }
      return true;
    },
  };
}

export const UNAVAILABLE_RUNNER: Runner = {
  kind: "none",
  async execute() {
    return {
      exitCode: null,
      output: "",
      report: emptyReport(),
      traces: [],
      timedOut: false,
      cancelled: false,
      error:
        "No runner is configured. Set RUNNER_URL to a runner service, " +
        "or RUNNER_MODE=local with RUNNER_BIN for a local install.",
    };
  },
};

function cancelledResult(error: string): RunnerResult {
  return {
    exitCode: null,
    output: "",
    report: emptyReport(),
    traces: [],
    timedOut: false,
    cancelled: true,
    error,
  };
}

export function killProcessTree(child: ReturnType<typeof Bun.spawn>): void {
  try {
    if (process.platform !== "win32" && child.pid) {
      process.kill(-child.pid, "SIGKILL");
      return;
    }
  } catch {
  }

  try {
    if (process.platform === "win32" && child.pid) {
      Bun.spawn(["taskkill", "/pid", String(child.pid), "/T", "/F"], {
        stdout: "ignore",
        stderr: "ignore",
      });
      return;
    }
  } catch {
  }

  try {
    child.kill("SIGKILL");
  } catch {
  }
}

function emptyReport(): ParsedRunResult {
  return {
    tests: [],
    missingTests: 0,
    browser: null,
    durationMs: null,
    screenshots: [],
    traceAttachments: [],
  };
}

function playwrightModuleFor(binary: string): string {
  const override = process.env.QA_PLAYWRIGHT_MODULE?.trim();
  if (override) {
    return override;
  }
  const marker = binary.indexOf("/node_modules/");
  if (marker >= 0) {
    return `${binary.slice(0, marker)}/node_modules/@playwright/test`;
  }
  return "@playwright/test";
}

export function toEnvArgument(env: Record<string, string>): string {
  return Object.entries(env)
    .filter(([key]) => key.length > 0)
    .map(([key, value]) => `${key}=${value.includes(",") ? JSON.stringify(value) : value}`)
    .join(",");
}

export function truncateOutput(output: string, limit = 60_000): string {
  if (output.length <= limit) {
    return output;
  }
  return `… (truncated, showing the last ${limit} characters)\n${output.slice(-limit)}`;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function listPngFiles(root: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(join(root, prefix), { withFileTypes: true }).catch(
    () => [],
  );
  const files: string[] = [];

  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...(await listPngFiles(root, relative)));
    } else if (entry.name.toLowerCase().endsWith(".png")) {
      files.push(relative);
    }
  }

  return files;
}

async function readScreenshots(dir: string): Promise<unknown[]> {
  const root = join(dir, SCREENSHOTS_DIR);
  const manifestRaw = await readFile(join(dir, SCREENSHOTS_FILE), "utf8")
    .then(safeJson)
    .catch(() => null);
  const manifest = Array.isArray(manifestRaw)
    ? manifestRaw.filter(isRecord)
    : [];

  const files = await listPngFiles(root);
  if (files.length === 0) {
    return [];
  }

  const byToken = new Map<string, string>();
  for (const file of files) {
    const base = file.split("/").pop() ?? file;
    const match = /qa-([0-9]+)/.exec(base);
    if (match) {
      byToken.set(`qa-${match[1]}`, file);
    }
  }

  const used = new Set<string>();
  const out: Array<Record<string, unknown>> = [];
  let bytes = 0;

  async function push(file: string, meta: Record<string, unknown>): Promise<void> {
    if (out.length >= MAX_SCREENSHOTS) {
      return;
    }
    const data = await readFile(join(root, file))
      .then((buffer) => buffer.toString("base64"))
      .catch(() => null);
    if (data === null) {
      return;
    }
    const size = Math.floor((data.length * 3) / 4);
    if (bytes + size > MAX_SCREENSHOT_BYTES) {
      return;
    }

    bytes += size;
    used.add(file);
    out.push({
      phase: typeof meta.phase === "string" ? meta.phase : "step",
      command: typeof meta.command === "string" ? meta.command : null,
      titlePath: Array.isArray(meta.titlePath) ? meta.titlePath : [],
      contentType: "image/png",
      width: null,
      height: null,
      byteSize: size,
      dataBase64: data,
      capturedAt: typeof meta.at === "string" ? meta.at : null,
    });
  }

  for (const entry of manifest) {
    const index = typeof entry.index === "number" ? entry.index : null;
    const token = index === null ? null : `qa-${String(index).padStart(4, "0")}`;
    const file = token ? byToken.get(token) : undefined;
    if (file) {
      await push(file, entry);
    }
  }

  for (const file of files) {
    if (used.has(file)) {
      continue;
    }
    await push(file, {
      phase: file.includes("(failed)") ? "failure" : "step",
      command: null,
      titlePath: [],
    });
  }

  return out;
}

const MAX_TRACE_BYTES = Number(
  process.env.RUNNER_MAX_TRACE_BYTES ?? 30 * 1024 * 1024,
);
const MAX_TRACES = Number(process.env.RUNNER_MAX_TRACES ?? 20);

async function readTraces(
  dir: string,
  attachments: readonly TraceAttachment[] | undefined,
): Promise<CapturedTrace[]> {
  if (!attachments || attachments.length === 0) {
    return [];
  }
  const root = resolve(dir);
  const out: CapturedTrace[] = [];
  let bytes = 0;
  const seen = new Set<string>();

  for (const attachment of attachments) {
    if (out.length >= MAX_TRACES) break;

    let dataBase64 = attachment.bodyBase64;
    let byteSize = 0;

    if (!dataBase64 && attachment.path) {
      const target = resolve(root, attachment.path);
      if (target !== root && !target.startsWith(root + sep)) {
        continue;
      }
      const data = await readFile(target).catch(() => null);
      if (!data) continue;
      dataBase64 = data.toString("base64");
      byteSize = data.byteLength;
    }

    if (!dataBase64) continue;
    if (seen.has(dataBase64)) continue;
    seen.add(dataBase64);

    byteSize = byteSize || Math.floor((dataBase64.length * 3) / 4);
    if (bytes + byteSize > MAX_TRACE_BYTES) break;
    bytes += byteSize;

    out.push({
      title: attachment.title,
      titlePath: attachment.titlePath,
      fileName: attachment.fileName,
      contentType: attachment.contentType,
      byteSize,
      dataBase64,
      capturedAt: attachment.capturedAt,
    });
  }

  return out;
}

const MAX_SCREENSHOTS = Number(process.env.RUNNER_MAX_SCREENSHOTS ?? 160);
const MAX_SCREENSHOT_BYTES = Number(
  process.env.RUNNER_MAX_SCREENSHOT_BYTES ?? 60 * 1024 * 1024,
);
