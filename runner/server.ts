import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

import { createBrowserSetup } from "./browser-setup";
import { createRecorder } from "./recorder";

const PORT = Number(process.env.RUNNER_PORT ?? 8090);
const HOST = process.env.RUNNER_HOST ?? "0.0.0.0";
const WORK_DIR = process.env.RUNNER_WORK_DIR ?? "/tmp/runs";
const TOKEN = (process.env.RUNNER_TOKEN ?? "").trim();
const LOCAL_MODE = process.env.RUNNER_LOCAL_MODE === "true";
const MAX_OUTPUT = 60_000;
const MAX_SCREENSHOTS = Number(process.env.RUNNER_MAX_SCREENSHOTS ?? 160);
const MAX_SCREENSHOT_BYTES = Number(
  process.env.RUNNER_MAX_SCREENSHOT_BYTES ?? 60 * 1024 * 1024,
);
const MAX_TRACE_BYTES = Number(
  process.env.RUNNER_MAX_TRACE_BYTES ?? 30 * 1024 * 1024,
);
const MAX_TRACES = Number(process.env.RUNNER_MAX_TRACES ?? 20);

const LIVE_ENABLED = process.env.LIVE_ENABLED === "true";
const LIVE_PORT = Number(process.env.LIVE_PORT ?? 6080);
const LIVE_VNC_PORT = Number(process.env.LIVE_VNC_PORT ?? 5900);
const LIVE_DISPLAY = process.env.LIVE_DISPLAY ?? ":99";
const LIVE_VNC_PASSWORD = process.env.LIVE_VNC_PASSWORD ?? "";

const DISPLAY_MODE =
  (process.env.RUNNER_DISPLAY_MODE ?? "").toLowerCase() === "host"
    ? "host"
    : "vnc";
const VNC_ENABLED = LIVE_ENABLED && DISPLAY_MODE !== "host";
const HEADED = DISPLAY_MODE === "host" || VNC_ENABLED;
const HOST_DISPLAY = process.env.DISPLAY ?? "";

const RECORD_ENABLED = HEADED && process.env.RECORD_ENABLED !== "false";
const LIVE_RECORD_PORT = Number(process.env.LIVE_RECORD_PORT ?? 6081);
const LIVE_RECORD_VNC_PORT = Number(process.env.LIVE_RECORD_VNC_PORT ?? 5901);
const RECORD_TIMEOUT_SECONDS = Number(process.env.RECORD_TIMEOUT_SECONDS ?? 600);
const RECORD_MAX_STEPS = Number(process.env.RECORD_MAX_STEPS ?? 200);
const DEFAULT_BROWSER = process.env.RUNNER_DEFAULT_BROWSER?.trim() || "chromium";

export const browsers = createBrowserSetup();
const AUTO_INSTALL_BROWSER = process.env.RUNNER_AUTO_INSTALL_BROWSER !== "false";

export const recorder = createRecorder({
  display: DISPLAY_MODE === "host" ? HOST_DISPLAY || undefined : LIVE_DISPLAY,
  enabled: RECORD_ENABLED,
  timeoutSeconds: RECORD_TIMEOUT_SECONDS,
  maxSteps: RECORD_MAX_STEPS,
  ensureBrowser: (browser) => browsers.ensure(browser),
});

const MAX_CONCURRENT = VNC_ENABLED
  ? 1
  : Number(process.env.RUNNER_CONCURRENCY ?? 1);

export type WorkspaceFile = { path: string; content: string };

export type RunnerRequest = {
  runId?: string;
  files: WorkspaceFile[];
  spec: string;
  env: Record<string, string>;
  browser: string | null;
  baseUrl: string | null;
  timeoutMs: number;
};

export type RunnerResponse = {
  exitCode: number | null;
  output: string;
  report: unknown;
  httpCalls: unknown[];
  console: unknown[];
  screenshots: unknown[];
  traces: unknown[];
  timedOut: boolean;
  cancelled: boolean;
  error: string | null;
};

type Waiter = { resolve: (acquired: boolean) => void };

export type RunControl = {
  cancelled: boolean;
  child: ReturnType<typeof Bun.spawn> | null;
  waiter: Waiter | null;
};

export type RunState = {
  runId: string;
  status: "queued" | "running" | "finished";
  queuedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  result: RunnerResponse | null;
};

const RUN_STATE_TTL_MS = 10 * 60_000;

let running = 0;
const waiting: Waiter[] = [];
const activeRuns = new Map<string, RunControl>();
const runStates = new Map<string, RunState>();
const pendingCancels = new Set<string>();

export function pruneRunStates(): void {
  const cutoff = Date.now() - RUN_STATE_TTL_MS;
  for (const [runId, state] of runStates) {
    if (state.status === "finished" && (state.finishedAt ?? 0) < cutoff) {
      runStates.delete(runId);
    }
  }
}

export function finishRun(runId: string, result: RunnerResponse): void {
  const state = runStates.get(runId);
  if (state) {
    state.status = "finished";
    state.finishedAt = Date.now();
    state.result = result;
  }
}

export async function acquire(control: RunControl): Promise<boolean> {
  if (control.cancelled) {
    return false;
  }
  if (running < MAX_CONCURRENT) {
    running += 1;
    return true;
  }
  return new Promise<boolean>((resolve) => {
    control.waiter = { resolve };
    waiting.push(control.waiter);
  });
}

export function release(): void {
  const next = waiting.shift();
  if (next) {
    next.resolve(true);
  } else {
    running -= 1;
  }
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

export function stopActiveRuns(): void {
  for (const control of activeRuns.values()) {
    control.cancelled = true;
    if (control.child) {
      killProcessTree(control.child);
    }
  }
}

export function cancelledResponse(error: string): RunnerResponse {
  return {
    exitCode: null,
    output: "",
    report: null,
    httpCalls: [],
    console: [],
    screenshots: [],
    traces: [],
    timedOut: false,
    cancelled: true,
    error,
  };
}

export function cancelRun(runId: string): boolean {
  const control = activeRuns.get(runId);
  if (!control) {
    pendingCancels.add(runId);
    setTimeout(() => pendingCancels.delete(runId), 60_000);
    return true;
  }

  control.cancelled = true;

  if (control.waiter) {
    const index = waiting.indexOf(control.waiter);
    if (index >= 0) {
      waiting.splice(index, 1);
    }
    const waiter = control.waiter;
    control.waiter = null;
    waiter.resolve(false);
  }

  if (control.child) {
    killProcessTree(control.child);
  }

  return true;
}

export async function startRun(
  payload: RunnerRequest,
  control: RunControl,
  runId: string,
  timeoutMs: number,
): Promise<void> {
  let acquired = false;
  try {
    acquired = await acquire(control);
    control.waiter = null;
    if (!acquired) {
      finishRun(runId, cancelledResponse("The run was cancelled before it started."));
      return;
    }

    const state = runStates.get(runId);
    if (state) {
      state.status = "running";
      state.startedAt = Date.now();
    }

    const result = await execute(
      {
        runId,
        files: payload.files,
        spec: payload.spec,
        env: payload.env ?? {},
        browser: payload.browser ?? null,
        baseUrl: payload.baseUrl ?? null,
        timeoutMs,
      },
      control,
    );

    console.log(
      JSON.stringify({
        level: "info",
        message: result.cancelled ? "run cancelled" : "run finished",
        spec: payload.spec,
        runId,
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        error: result.error,
        timestamp: new Date().toISOString(),
      }),
    );

    finishRun(runId, result);
  } catch (error) {
    finishRun(runId, {
      exitCode: null,
      output: "",
      report: null,
      httpCalls: [],
      console: [],
      screenshots: [],
      traces: [],
      timedOut: false,
      cancelled: control.cancelled,
      error: error instanceof Error ? error.message : "Runner failed to start",
    });
  } finally {
    activeRuns.delete(runId);
    if (acquired) {
      release();
    }
  }
}


type LiveStack = { ready: boolean; error: string | null };

const live: LiveStack = { ready: false, error: null };
const liveChildren: ReturnType<typeof Bun.spawn>[] = [];

export function spawnLiveProcess(label: string, command: string[]): boolean {
  try {
    const child = Bun.spawn(command, {
      stdout: "inherit",
      stderr: "inherit",
      env: process.env,
    });
    liveChildren.push(child);

    child.exited
      .then((code) => {
        if (!live.ready) {
          return;
        }
        console.error(
          JSON.stringify({
            level: "error",
            message: "live view process exited",
            process: label,
            code,
            timestamp: new Date().toISOString(),
          }),
        );
      })
      .catch(() => undefined);

    return true;
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        message: "live view process failed to start",
        process: label,
        error: error instanceof Error ? error.message : String(error),
        timestamp: new Date().toISOString(),
      }),
    );
    return false;
  }
}

export async function writeVncPassword(password: string): Promise<string> {
  const file = "/tmp/x11vnc.pass";
  const child = Bun.spawn(["x11vnc", "-storepasswd", password, file], {
    stdout: "ignore",
    stderr: "ignore",
  });
  await child.exited;
  return file;
}

export type LiveConfig = {
  displayMode: "host" | "vnc";
  headed: boolean;
  vncEnabled: boolean;
  liveDisplay: string;
  hostDisplay: string;
  livePort: number;
  liveVncPort: number;
  liveVncPassword: string;
  recordEnabled: boolean;
  liveRecordPort: number;
  liveRecordVncPort: number;
};

const LIVE_CONFIG: LiveConfig = {
  displayMode: DISPLAY_MODE,
  headed: HEADED,
  vncEnabled: VNC_ENABLED,
  liveDisplay: LIVE_DISPLAY,
  hostDisplay: HOST_DISPLAY,
  livePort: LIVE_PORT,
  liveVncPort: LIVE_VNC_PORT,
  liveVncPassword: LIVE_VNC_PASSWORD,
  recordEnabled: RECORD_ENABLED,
  liveRecordPort: LIVE_RECORD_PORT,
  liveRecordVncPort: LIVE_RECORD_VNC_PORT,
};

export async function startLiveStack(
  config: LiveConfig = LIVE_CONFIG,
): Promise<void> {
  if (config.displayMode === "host") {
    live.ready = config.headed;
    console.log(
      JSON.stringify({
        level: "info",
        message: "running headed on the host display",
        display: config.hostDisplay || "(inherited)",
        timestamp: new Date().toISOString(),
      }),
    );
    return;
  }

  if (!config.vncEnabled) {
    return;
  }

  try {
    if (
      !spawnLiveProcess("xvfb", [
        "Xvfb",
        config.liveDisplay,
        "-screen",
        "0",
        "1280x800x24",
        "-nolisten",
        "tcp",
        "-ac",
      ])
    ) {
      throw new Error("Xvfb is not available");
    }
    await Bun.sleep(400);

    const auth =
      config.liveVncPassword.length > 0
        ? ["-rfbauth", await writeVncPassword(config.liveVncPassword)]
        : ["-nopw"];

    if (
      !spawnLiveProcess("x11vnc", [
        "x11vnc",
        "-display",
        config.liveDisplay,
        "-forever",
        "-shared",
        "-viewonly",
        "-localhost",
        "-rfbport",
        String(config.liveVncPort),
        ...auth,
      ])
    ) {
      throw new Error("x11vnc is not available");
    }
    await Bun.sleep(400);

    if (
      !spawnLiveProcess("websockify", [
        "websockify",
        "--web=/usr/share/novnc",
        `0.0.0.0:${config.livePort}`,
        `127.0.0.1:${config.liveVncPort}`,
      ])
    ) {
      throw new Error("websockify is not available");
    }
    await Bun.sleep(400);

    if (config.recordEnabled) {
      const recordAuth =
        config.liveVncPassword.length > 0
          ? ["-rfbauth", await writeVncPassword(config.liveVncPassword)]
          : ["-nopw"];

      if (
        spawnLiveProcess("x11vnc-record", [
          "x11vnc",
          "-display",
          config.liveDisplay,
          "-forever",
          "-shared",
          "-localhost",
          "-rfbport",
          String(config.liveRecordVncPort),
          ...recordAuth,
        ])
      ) {
        await Bun.sleep(400);
        if (
          !spawnLiveProcess("websockify-record", [
            "websockify",
            "--web=/usr/share/novnc",
            `0.0.0.0:${config.liveRecordPort}`,
            `127.0.0.1:${config.liveRecordVncPort}`,
          ])
        ) {
          console.error(
            JSON.stringify({
              level: "error",
              message: "recording viewer could not start; recording stays unavailable",
              timestamp: new Date().toISOString(),
            }),
          );
        }
      }
      await Bun.sleep(200);
    }

    live.ready = true;
    console.log(
      JSON.stringify({
        level: "info",
        message: "live browser view ready",
        display: config.liveDisplay,
        port: config.livePort,
        viewOnly: true,
        password: config.liveVncPassword.length > 0,
        timestamp: new Date().toISOString(),
      }),
    );
  } catch (error) {
    live.error = error instanceof Error ? error.message : String(error);
    console.error(
      JSON.stringify({
        level: "error",
        message: "live browser view disabled",
        error: live.error,
        timestamp: new Date().toISOString(),
      }),
    );
  }
}

export function stopLiveStack(): void {
  for (const child of liveChildren) {
    try {
      child.kill();
    } catch {
    }
  }
}

export async function findRunnerBinary(
  candidates: readonly string[],
): Promise<string> {
  for (const candidate of candidates) {
    if (!candidate.includes("/")) {
      return candidate;
    }
    const file = Bun.file(candidate);
    if (await file.exists()) {
      return candidate;
    }
  }

  throw new Error(
    "No Playwright CLI found. Set RUNNER_BIN, or build this service from the " +
      "Playwright image (see runner/Dockerfile).",
  );
}

async function runnerBinary(): Promise<string> {
  const candidates = [
    process.env.RUNNER_BIN,
    "/app/node_modules/.bin/playwright",
    "/usr/local/bin/playwright",
    "playwright",
  ].filter((entry): entry is string => Boolean(entry));

  return findRunnerBinary(candidates);
}

export function playwrightModuleFor(binary: string): string {
  const override = process.env.QA_PLAYWRIGHT_MODULE?.trim();
  if (override) {
    return override;
  }
  const normalized = binary.replace(/\\/g, "/");
  const marker = normalized.indexOf("/node_modules/");
  if (marker >= 0) {
    return `${normalized.slice(0, marker)}/node_modules/@playwright/test`;
  }
  return "@playwright/test";
}

export function truncate(value: string, limit = 2_000): string {
  return value.length > limit ? value.slice(0, limit) + "…" : value;
}

export function failureFromOutput(output: string): string | null {
  const patterns = [
    /^\s{0,4}(?:Error|TypeError|ReferenceError|SyntaxError):.*$/m,
    /Cannot find module[^\n]*/m,
    /No tests found[\s\S]*?$/m,
    /Executable doesn't exist[\s\S]*?$/m,
    /browserType\.launch:[\s\S]*?$/m,
    /Playwright Test did not expect test\(\) to be called here[^\n]*/m,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(output);
    if (match) {
      const text = (match[1] ?? match[0]).trim();
      if (text.length > 0) return truncate(text);
    }
  }

  return null;
}

export function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function tokenForIndex(index: number): string {
  return `qa-${String(index).padStart(4, "0")}`;
}

export async function readScreenshots(
  dir: string,
  maxScreenshots = MAX_SCREENSHOTS,
  maxScreenshotBytes = MAX_SCREENSHOT_BYTES,
): Promise<unknown[]> {
  const root = join(dir, ".qa-run", "screenshots");

  const manifestRaw = await readFile(join(dir, ".qa-run", "screenshots.json"), "utf8")
    .then(safeJson)
    .catch(() => null);
  const manifest = Array.isArray(manifestRaw)
    ? manifestRaw.filter(isRecord)
    : [];

  const files: string[] = [];
  try {
    for await (const entry of new Bun.Glob("**/*.png").scan({
      cwd: root,
      onlyFiles: true,
    })) {
      files.push(entry);
    }
  } catch {
  }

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
    if (out.length >= maxScreenshots) {
      return;
    }
    const data = await readFile(join(root, file))
      .then((buffer) => buffer.toString("base64"))
      .catch(() => null);
    if (data === null) {
      return;
    }
    const size = Math.floor((data.length * 3) / 4);
    if (bytes + size > maxScreenshotBytes) {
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
    const token = index === null ? null : tokenForIndex(index);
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

type TraceAttachment = {
  title: string | null;
  titlePath: string[];
  fileName: string;
  contentType: string;
  path: string | null;
  bodyBase64: string | null;
  capturedAt: string | null;
};

export function textValue(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function collectTraceAttachments(report: unknown): TraceAttachment[] {
  if (!isRecord(report)) {
    return [];
  }

  const out: TraceAttachment[] = [];

  const walk = (suite: Record<string, unknown>, trail: string[]): void => {
    const title = textValue(suite.title);
    const path = title ? [...trail, title] : trail;

    if (Array.isArray(suite.specs)) {
      for (const spec of suite.specs) {
        if (!isRecord(spec)) continue;
        const specTitle = textValue(spec.title) ?? "(untitled)";
        const titlePath = [...path, specTitle];
        const tests = Array.isArray(spec.tests) ? spec.tests.filter(isRecord) : [];

        for (const test of tests) {
          const results = Array.isArray(test.results)
            ? test.results.filter(isRecord)
            : [];
          for (const result of results) {
            const attachments = Array.isArray(result.attachments)
              ? result.attachments.filter(isRecord)
              : [];
            const capturedAt = textValue(result.startTime);

            for (const attachment of attachments) {
              const name = textValue(attachment.name);
              const contentType = textValue(attachment.contentType);
              const attachmentPath = textValue(attachment.path);
              const body = textValue(attachment.body);
              const isTrace =
                (name?.toLowerCase().includes("trace") ?? false) ||
                (contentType === "application/zip" &&
                  (attachmentPath?.toLowerCase().includes("trace") ?? false)) ||
                (attachmentPath?.toLowerCase().endsWith("trace.zip") ?? false);
              if (!isTrace) continue;
              out.push({
                title: specTitle,
                titlePath,
                fileName: attachmentPath
                  ? attachmentPath.split(/[\\/]/).pop() || "trace.zip"
                  : "trace.zip",
                contentType: contentType ?? "application/zip",
                path: attachmentPath,
                bodyBase64: body,
                capturedAt,
              });
            }
          }
        }
      }
    }

    if (Array.isArray(suite.suites)) {
      for (const child of suite.suites) {
        if (isRecord(child)) {
          walk(child, path);
        }
      }
    }
  };

  if (Array.isArray(report.suites)) {
    for (const suite of report.suites) {
      if (isRecord(suite)) {
        walk(suite, []);
      }
    }
  }

  return out;
}

export async function readTraces(
  dir: string,
  report: unknown,
  maxTraces = MAX_TRACES,
  maxTraceBytes = MAX_TRACE_BYTES,
): Promise<unknown[]> {
  const root = resolve(dir);
  const out: unknown[] = [];
  const seen = new Set<string>();
  let bytes = 0;

  for (const attachment of collectTraceAttachments(report)) {
    if (out.length >= maxTraces) break;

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

    if (!dataBase64 || seen.has(dataBase64)) continue;
    seen.add(dataBase64);

    byteSize = byteSize || Math.floor((dataBase64.length * 3) / 4);
    if (bytes + byteSize > maxTraceBytes) break;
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

export async function execute(
  request: RunnerRequest,
  control: RunControl,
): Promise<RunnerResponse> {
  const empty: RunnerResponse = {
    exitCode: null,
    output: "",
    report: null,
    httpCalls: [],
    console: [],
    screenshots: [],
    traces: [],
    timedOut: false,
    cancelled: false,
    error: null,
  };

  if (control.cancelled) {
    return { ...empty, cancelled: true, error: "The run was cancelled before it started." };
  }

  for (const file of request.files) {
    if (file.path.includes("..") || file.path.startsWith("/")) {
      return { ...empty, error: `Refusing to write an unsafe path: ${file.path}` };
    }
  }
  if (request.spec.includes("..") || request.spec.startsWith("/")) {
    return { ...empty, error: `Refusing to run an unsafe spec path: ${request.spec}` };
  }

  let dir: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  try {
    await mkdir(WORK_DIR, { recursive: true });
    dir = await mkdtemp(join(WORK_DIR, "run-"));

    for (const file of request.files) {
      const target = join(dir, file.path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, file.content, "utf8");
    }

    const runBrowser = request.browser?.trim() || DEFAULT_BROWSER;
    try {
      await browsers.ensure(runBrowser);
    } catch (error) {
      return {
        ...empty,
        error: `The ${runBrowser} browser is not ready: ${
          error instanceof Error ? error.message : String(error)
        }`,
      };
    }

    if (control.cancelled) {
      return {
        ...empty,
        cancelled: true,
        error: "The run was cancelled before it started.",
      };
    }

    const cli = process.env.RUNNER_CLI?.trim();
    const binary = cli ? process.env.RUNNER_BUN?.trim() || "bun" : await runnerBinary();
    const testArgs = ["test", request.spec];
    const args = cli ? [cli, ...testArgs] : testArgs;
    const moduleSource = cli || binary;

    const child = Bun.spawn([binary, ...args], {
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
        QA_PLAYWRIGHT_MODULE: playwrightModuleFor(moduleSource),
        QA_HEADED: HEADED ? "1" : "0",
        ...(cli ? { PW_DISABLE_TS_ESM: "1" } : {}),
        ...(VNC_ENABLED && live.ready ? { DISPLAY: LIVE_DISPLAY } : {}),
      },
    });
    control.child = child;

    if (control.cancelled) {
      killProcessTree(child);
    }

    let timedOut = false;
    timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, request.timeoutMs);

    const [stdout, stderr] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    const exitCode = await child.exited;

    if (timer) {
      clearTimeout(timer);
      timer = null;
    }

    const combined = `${stdout}\n${stderr}`.trim();
    const output =
      combined.length > MAX_OUTPUT
        ? `… (truncated, showing the last ${MAX_OUTPUT} characters)\n${combined.slice(-MAX_OUTPUT)}`
        : combined;

    const report = await readFile(join(dir, ".qa-run/report.json"), "utf8")
      .then(safeJson)
      .catch(() => null);

    const httpCalls = await readFile(join(dir, ".qa-run/http-calls.json"), "utf8")
      .then((text) => {
        const parsed = safeJson(text);
        return Array.isArray(parsed) ? (parsed as unknown[]) : [];
      })
      .catch(() => [] as unknown[]);

    const consoleMessages = await readFile(join(dir, ".qa-run/console.json"), "utf8")
      .then((text) => {
        const parsed = safeJson(text);
        return Array.isArray(parsed) ? (parsed as unknown[]) : [];
      })
      .catch(() => [] as unknown[]);

    const screenshots = await readScreenshots(dir);
    const traces = await readTraces(dir, report);
    const cancelled = control.cancelled;

    return {
      exitCode,
      output,
      report,
      httpCalls,
      console: consoleMessages,
      screenshots,
      traces,
      timedOut: cancelled ? false : timedOut,
      cancelled,
      error: cancelled
        ? "The run was stopped before it finished."
        : report === null
          ? failureFromOutput(output)
          : null,
    };
  } catch (error) {
    return {
      ...empty,
      cancelled: control.cancelled,
      error: error instanceof Error ? error.message : "Runner failed to start",
    };
  } finally {
    control.child = null;
    if (timer) {
      clearTimeout(timer);
    }
    if (dir) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

export function isRunnerAuthorized(
  header: string | null,
  token = TOKEN,
  localMode = LOCAL_MODE,
): boolean {
  if (token.length > 0) {
    return header === token;
  }
  return localMode;
}

export function assertRunnerAuthConfig(
  token = TOKEN,
  localMode = LOCAL_MODE,
): void {
  if (token.length === 0 && !localMode) {
    throw new Error(
      "RUNNER_TOKEN is required outside local desktop mode. Run " +
        "scripts/init-env.sh to generate one, or set RUNNER_LOCAL_MODE=true " +
        "only for the local desktop build.",
    );
  }
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export async function readJsonBody(
  request: Request,
): Promise<Record<string, unknown> | null> {
  try {
    const value = (await request.json()) as unknown;
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export async function handleRecord(request: Request, url: URL): Promise<Response> {
  const writePaths = ["/record/start", "/record/file", "/record/stop"];
  if (writePaths.includes(url.pathname) && request.method !== "POST") {
    return json({ error: "Use POST for this recording action" }, 405);
  }

  if (url.pathname === "/record/start") {
    if (running > 0 || waiting.length > 0) {
      return json({ error: "A run is in progress; recording waits" }, 409);
    }
    const body = await readJsonBody(request);
    if (!body || typeof body.url !== "string") {
      return json({ error: "Expected { url }" }, 422);
    }

    const result = await recorder.start({
      url: body.url,
      browser: typeof body.browser === "string" ? body.browser : null,
      timeoutSeconds:
        typeof body.timeoutSeconds === "number" ? body.timeoutSeconds : undefined,
      maxSteps: typeof body.maxSteps === "number" ? body.maxSteps : undefined,
    });

    return result.ok
      ? json({ sessionId: result.id, viewerPort: LIVE_RECORD_PORT }, 201)
      : json({ error: result.error }, result.status);
  }

  if (url.pathname === "/record/status" || url.pathname === "/record/events") {
    const since = Number(url.searchParams.get("since") ?? 0);
    return json(recorder.events(Number.isFinite(since) ? Math.max(0, since) : 0));
  }

  if (url.pathname === "/record/file") {
    const body = await readJsonBody(request);
    if (
      !body ||
      typeof body.fileName !== "string" ||
      typeof body.dataBase64 !== "string" ||
      typeof body.assetId !== "string"
    ) {
      return json({ error: "Expected { fileName, dataBase64, assetId }" }, 422);
    }
    const result = await recorder.setFile({
      fileName: body.fileName,
      dataBase64: body.dataBase64,
      assetId: body.assetId,
    });
    return result.ok ? json({ ok: true }) : json({ error: result.error }, result.status);
  }

  if (url.pathname === "/record/stop") {
    const result = await recorder.stop();
    return json(result);
  }

  return json({ error: "Not found" }, 404);
}

export async function handle(request: Request): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === "GET" && url.pathname === "/health") {
    return json({
      status: "ok",
      ready: true,
      running,
      queued: waiting.length,
      concurrency: MAX_CONCURRENT,
      displayMode: DISPLAY_MODE,
      headed: HEADED,
      browser: await browsers.status(DEFAULT_BROWSER),
      live: {
        enabled: VNC_ENABLED,
        ready: live.ready,
        port: VNC_ENABLED ? LIVE_PORT : null,
        viewOnly: true,
        error: live.error,
      },
      recording: {
        enabled: RECORD_ENABLED,
        active: recorder.active,
        port: VNC_ENABLED ? LIVE_RECORD_PORT : null,
        viewOnly: false,
      },
      timestamp: new Date().toISOString(),
    });
  }

  if (url.pathname.startsWith("/record/")) {
    if (!isRunnerAuthorized(request.headers.get("x-runner-token"))) {
      return json({ error: "Invalid runner token" }, 401);
    }
    if (request.method !== "POST" && request.method !== "GET") {
      return json({ error: "Not found" }, 404);
    }
    return handleRecord(request, url);
  }

  const statusMatch = /^\/run\/([^/]+)$/.exec(url.pathname);
  if (request.method === "GET" && statusMatch) {
    if (!isRunnerAuthorized(request.headers.get("x-runner-token"))) {
      return json({ error: "Invalid runner token" }, 401);
    }
    const runId = decodeURIComponent(statusMatch[1]!);
    pruneRunStates();
    const state = runStates.get(runId);
    if (!state) {
      return json({ error: "Run not found" }, 404);
    }
    return json({
      runId: state.runId,
      status: state.status,
      queuedAt: new Date(state.queuedAt).toISOString(),
      startedAt:
        state.startedAt === null ? null : new Date(state.startedAt).toISOString(),
      finishedAt:
        state.finishedAt === null
          ? null
          : new Date(state.finishedAt).toISOString(),
      ...(state.status === "finished" ? { result: state.result } : {}),
    });
  }

  if (request.method !== "POST") {
    return json({ error: "Not found" }, 404);
  }

  if (!isRunnerAuthorized(request.headers.get("x-runner-token"))) {
    return json({ error: "Invalid runner token" }, 401);
  }

  const cancelMatch = /^\/run\/([^/]+)\/cancel$/.exec(url.pathname);
  if (cancelMatch) {
    return json({ ok: true, cancelled: cancelRun(decodeURIComponent(cancelMatch[1]!)) });
  }

  if (url.pathname !== "/run") {
    return json({ error: "Not found" }, 404);
  }

  if (recorder.active) {
    return json({ error: "A recording session is active" }, 409);
  }

  let payload: RunnerRequest;
  try {
    payload = (await request.json()) as RunnerRequest;
  } catch {
    return json({ error: "Body must be valid JSON" }, 400);
  }

  if (!Array.isArray(payload.files) || typeof payload.spec !== "string") {
    return json({ error: "Expected { files, spec }" }, 422);
  }

  const timeoutMs =
    typeof payload.timeoutMs === "number" && payload.timeoutMs > 0
      ? payload.timeoutMs
      : 300_000;

  const runId =
    typeof payload.runId === "string" && payload.runId.length > 0
      ? payload.runId
      : crypto.randomUUID();

  pruneRunStates();
  const control: RunControl = {
    cancelled: pendingCancels.delete(runId),
    child: null,
    waiter: null,
  };
  activeRuns.set(runId, control);
  runStates.set(runId, {
    runId,
    status: "queued",
    queuedAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    result: null,
  });

  void startRun(payload, control, runId, timeoutMs);

  return json({ runId, status: "queued" }, 202);
}

export async function startServer(): Promise<void> {
  assertRunnerAuthConfig();

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      void recorder
        .shutdown()
        .catch(() => undefined)
        .finally(() => {
          stopActiveRuns();
          stopLiveStack();
          process.exit(0);
        });
    });
  }

  await startLiveStack();

  if (AUTO_INSTALL_BROWSER) {
    void browsers.ensure(DEFAULT_BROWSER).catch((error) => {
      console.error(
        JSON.stringify({
          level: "error",
          message: "browser download failed",
          browser: DEFAULT_BROWSER,
          error: error instanceof Error ? error.message : String(error),
          timestamp: new Date().toISOString(),
        }),
      );
    });
  }

  const server = Bun.serve({
    hostname: HOST,
    port: PORT,
    fetch: handle,
    maxRequestBodySize: 32 * 1024 * 1024,
  });

  console.log(
    JSON.stringify({
      level: TOKEN.length > 0 ? "info" : "warn",
      message:
        TOKEN.length > 0
          ? "runner listening"
          : "runner listening WITHOUT a token in local desktop mode",
      url: server.url.toString(),
      concurrency: MAX_CONCURRENT,
      workDir: WORK_DIR,
      displayMode: DISPLAY_MODE,
      headed: HEADED,
      liveEnabled: VNC_ENABLED,
      liveReady: live.ready,
      livePort: VNC_ENABLED ? LIVE_PORT : null,
      recordEnabled: RECORD_ENABLED,
      recordPort: RECORD_ENABLED && VNC_ENABLED ? LIVE_RECORD_PORT : null,
      timestamp: new Date().toISOString(),
    }),
  );
}

if (import.meta.main) await startServer();
