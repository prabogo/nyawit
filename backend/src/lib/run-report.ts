import {
  RUN_SCREENSHOT_PHASES,
  type CapturedConsoleMessage,
  type CapturedScreenshot,
  type CapturedTrace,
  type HttpCall,
  type RunConsoleKind,
  type RunConsoleMessage,
  type RunScreenshotPhase,
  type RunTestState,
} from "./suite-model";


export type TraceAttachment = {
  title: string;
  fullTitle: string;
  titlePath: string[];
  fileName: string;
  contentType: string;
  path: string | null;
  bodyBase64: string | null;
  capturedAt: string | null;
};

export type ParsedRunResult = {
  tests: {
    title: string;
    fullTitle: string | null;
    state: RunTestState;
    durationMs: number | null;
    errorMessage: string | null;
    errorStack: string | null;
    requests: HttpCall[];
    console?: RunConsoleMessage[];
  }[];
  missingTests: number;
  browser: string | null;
  durationMs: number | null;
  screenshots: CapturedScreenshot[];
  traceAttachments?: TraceAttachment[];
};

type Unknown = Record<string, unknown>;

function isObject(value: unknown): value is Unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

function stateOf(test: Unknown): RunTestState {
  const status = typeof test.status === "string" ? test.status.toLowerCase() : "";

  if (status === "expected" || status === "flaky") return "passed";
  if (status === "unexpected") return "failed";
  if (status === "skipped") return "skipped";

  const results = Array.isArray(test.results) ? test.results.filter(isObject) : [];
  const last = results[results.length - 1];
  const raw = typeof last?.status === "string" ? last.status.toLowerCase() : "";
  if (raw === "passed") return "passed";
  if (raw === "failed" || raw === "timedout" || raw === "interrupted") return "failed";
  if (raw === "skipped") return "skipped";

  const legacy = typeof test.state === "string" ? test.state.toLowerCase() : "";
  if (legacy === "passed") return "passed";
  if (legacy === "failed") return "failed";
  if (legacy === "pending") return "pending";
  return "skipped";
}

type CollectedTest = {
  title: string;
  fullTitle: string;
  titlePath: string[];
  test: Unknown;
};

function collectTests(result: unknown): CollectedTest[] {
  if (!isObject(result)) {
    return [];
  }

  const collected: CollectedTest[] = [];

  const walk = (suite: Unknown, trail: string[]): void => {
    const title = str(suite.title);
    const path = title ? [...trail, title] : trail;

    if (Array.isArray(suite.specs)) {
      for (const spec of suite.specs) {
        if (!isObject(spec)) continue;
        const specTitle = str(spec.title) ?? "(untitled)";
        const titlePath = [...path, specTitle];
        const fullTitle = titlePath.join(" › ");
        const tests = Array.isArray(spec.tests) ? spec.tests.filter(isObject) : [];

        if (tests.length === 0) {
          collected.push({
            title: specTitle,
            fullTitle,
            titlePath,
            test: { status: spec.ok === true ? "expected" : "skipped" },
          });
          continue;
        }

        for (const test of tests) {
          collected.push({ title: specTitle, fullTitle, titlePath, test });
        }
      }
    }

    if (Array.isArray(suite.suites)) {
      for (const child of suite.suites) {
        if (isObject(child)) {
          walk(child, path);
        }
      }
    }
  };

  if (Array.isArray(result.suites)) {
    for (const suite of result.suites) {
      if (isObject(suite)) {
        walk(suite, []);
      }
    }
  }

  return collected;
}

function matchRequests(
  calls: readonly (HttpCall & { titlePath?: unknown })[],
  fullTitle: string,
  title: string,
): HttpCall[] {
  const composed = fullTitle.split(" › ");

  const matched = calls.filter((call) => {
    if (!Array.isArray(call.titlePath)) {
      return false;
    }
    const path = call.titlePath.filter((entry): entry is string => typeof entry === "string");
    if (path.length === 0) return false;
    if (path[path.length - 1] !== title) return false;
    if (path.length === composed.length) {
      return path.join(" › ") === composed.join(" › ");
    }
    return true;
  });

  return matched.map(({ titlePath: _ignored, ...call }) => call);
}

function matchConsole(
  messages: readonly CapturedConsoleMessage[],
  fullTitle: string,
  title: string,
): RunConsoleMessage[] {
  const composed = fullTitle.split(" › ");

  return messages
    .filter((message) => {
      const path = message.titlePath;
      if (path.length === 0) return false;
      if (path[path.length - 1] !== title) return false;
      if (path.length === composed.length) {
        return path.join(" › ") === composed.join(" › ");
      }
      return true;
    })
    .map(({ titlePath: _ignored, ...message }) => message);
}

function consoleKind(value: unknown): RunConsoleKind {
  return value === "pageerror" ? "pageerror" : "console";
}

export function parseConsoleMessages(raw: unknown): CapturedConsoleMessage[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const out: CapturedConsoleMessage[] = [];

  for (const entry of raw) {
    if (!isObject(entry)) {
      continue;
    }
    const kind = consoleKind(entry.kind);
    const text = textOf(entry.text);
    out.push({
      kind,
      level: str(entry.level) ?? (kind === "pageerror" ? "error" : "log"),
      text,
      location: str(entry.location),
      stack: str(entry.stack),
      at: str(entry.at),
      titlePath: Array.isArray(entry.titlePath)
        ? entry.titlePath.filter((part): part is string => typeof part === "string")
        : [],
    });
  }

  return out;
}

export function parseCapturedTraces(raw: unknown): CapturedTrace[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const out: CapturedTrace[] = [];

  for (const entry of raw) {
    if (!isObject(entry)) {
      continue;
    }
    const dataBase64 = str(entry.dataBase64);
    if (!dataBase64) {
      continue;
    }
    out.push({
      title: str(entry.title),
      titlePath: Array.isArray(entry.titlePath)
        ? entry.titlePath.filter((part): part is string => typeof part === "string")
        : [],
      fileName: str(entry.fileName) ?? "trace.zip",
      contentType: str(entry.contentType) ?? "application/zip",
      byteSize: num(entry.byteSize) ?? Math.floor((dataBase64.length * 3) / 4),
      dataBase64,
      capturedAt: str(entry.capturedAt),
    });
  }

  return out;
}

function basename(value: string): string {
  const parts = value.split(/[\\/]/);
  return parts[parts.length - 1] || "trace.zip";
}

function isTraceAttachment(
  name: string | null,
  contentType: string | null,
  path: string | null,
): boolean {
  if (name?.toLowerCase().includes("trace")) return true;
  if (contentType === "application/zip" && (path?.toLowerCase().includes("trace") ?? false)) {
    return true;
  }
  return path?.toLowerCase().endsWith("trace.zip") ?? false;
}

function traceAttachmentsOf(collected: readonly CollectedTest[]): TraceAttachment[] {
  const out: TraceAttachment[] = [];

  for (const { title, fullTitle, titlePath, test } of collected) {
    const results = Array.isArray(test.results) ? test.results.filter(isObject) : [];

    for (const result of results) {
      const attachments = Array.isArray(result.attachments)
        ? result.attachments.filter(isObject)
        : [];
      const capturedAt = str(result.startTime);

      for (const attachment of attachments) {
        const name = str(attachment.name);
        const contentType = str(attachment.contentType);
        const path = str(attachment.path);
        const body = str(attachment.body);
        if (!isTraceAttachment(name, contentType, path)) {
          continue;
        }
        out.push({
          title,
          fullTitle,
          titlePath,
          fileName: path ? basename(path) : "trace.zip",
          contentType: contentType ?? "application/zip",
          path,
          bodyBase64: body,
          capturedAt,
        });
      }
    }
  }

  return out;
}

function failureOf(test: Unknown): { message: string | null; stack: string | null } {
  const results = Array.isArray(test.results) ? test.results.filter(isObject) : [];
  const last = results[results.length - 1] ?? test;

  const candidates: Unknown[] = [];
  if (isObject(last.error)) candidates.push(last.error);
  if (Array.isArray(last.errors)) {
    candidates.push(...last.errors.filter(isObject));
  }
  if (isObject(test.err)) candidates.push(test.err);
  if (isObject(test.error)) candidates.push(test.error);

  for (const error of candidates) {
    const message = str(error.message);
    const stack = str(error.stack);
    if (message || stack) {
      return { message, stack };
    }
  }

  const display = str(last.displayError) ?? (typeof last.err === "string" ? last.err : null);
  if (!display) {
    return { message: null, stack: null };
  }

  const newline = display.indexOf("\n");
  if (newline === -1) {
    return { message: display, stack: null };
  }
  return {
    message: display.slice(0, newline).trim() || null,
    stack: display.slice(newline + 1).trim() || null,
  };
}

function roundDuration(value: number | null): number | null {
  return value === null ? null : Math.round(value);
}

function durationOf(test: Unknown): number | null {
  if (Array.isArray(test.results) && test.results.length > 0) {
    let total = 0;
    let seen = false;
    for (const result of test.results) {
      if (isObject(result) && typeof result.duration === "number") {
        total += result.duration;
        seen = true;
      }
    }
    if (seen) return total;
  }
  return num(test.duration);
}

function phaseOf(value: unknown): RunScreenshotPhase {
  return typeof value === "string" &&
    (RUN_SCREENSHOT_PHASES as readonly string[]).includes(value)
    ? (value as RunScreenshotPhase)
    : "step";
}

export function parseScreenshots(raw: unknown): CapturedScreenshot[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const out: CapturedScreenshot[] = [];

  for (const entry of raw) {
    if (!isObject(entry)) {
      continue;
    }
    const dataBase64 = str(entry.dataBase64);
    if (!dataBase64) {
      continue;
    }

    const titlePath = Array.isArray(entry.titlePath)
      ? entry.titlePath.filter((part): part is string => typeof part === "string")
      : [];
    const byteSize =
      num(entry.byteSize) ?? Math.floor((dataBase64.length * 3) / 4);

    out.push({
      phase: phaseOf(entry.phase),
      command: str(entry.command),
      titlePath,
      contentType: str(entry.contentType) ?? "image/png",
      width: num(entry.width),
      height: num(entry.height),
      byteSize,
      dataBase64,
      capturedAt: str(entry.capturedAt),
    });
  }

  return out;
}

export function parseRunReport(
  report: unknown,
  httpCalls: readonly (HttpCall & { titlePath?: unknown })[] = [],
  rawScreenshots: unknown = [],
  rawConsole: unknown = [],
): ParsedRunResult {
  const collected = collectTests(report);
  const consoleMessages = parseConsoleMessages(rawConsole);
  const tests = collected.map(({ title, fullTitle, test }) => {
    const failure = failureOf(test);

    return {
      title,
      fullTitle,
      state: stateOf(test),
      durationMs: roundDuration(durationOf(test)),
      errorMessage: failure.message,
      errorStack: failure.stack,
      requests: matchRequests(httpCalls, fullTitle, title),
      console: matchConsole(consoleMessages, fullTitle, title),
    };
  });

  let browser: string | null = null;
  let durationMs: number | null = null;
  let declared: number | null = null;

  if (isObject(report)) {
    browser = str(report.browserName) ?? str(report.browser);

    const config = isObject(report.config) ? report.config : null;
    if (!browser && config && isObject(config.use)) {
      browser = str(config.use.browserName);
    }
    if (!browser && config && Array.isArray(config.projects) && config.projects.length > 0) {
      const project: unknown = config.projects[0];
      if (isObject(project)) {
        const use = isObject(project.use) ? project.use : null;
        browser = str(use?.browserName) ?? str(project.name);
      }
    }

    const stats = isObject(report.stats) ? report.stats : null;
    durationMs = roundDuration(
      num(stats?.duration) ?? num(report.totalDuration) ?? num(report.duration),
    );

    if (stats) {
      const parts = [num(stats.expected), num(stats.unexpected), num(stats.flaky), num(stats.skipped)];
      if (parts.some((value) => value !== null)) {
        declared = parts.reduce<number>((sum, value) => sum + (value ?? 0), 0);
      }
    }
    declared = declared ?? num(report.totalTests) ?? null;
  }

  const missingTests = declared !== null ? Math.max(0, declared - tests.length) : 0;

  return {
    tests,
    missingTests,
    browser,
    durationMs,
    screenshots: parseScreenshots(rawScreenshots),
    traceAttachments: traceAttachmentsOf(collected),
  };
}

export function extractRunFailure(output: string): string | null {
  const patterns = [
    /^\s{0,4}(?:Error|TypeError|ReferenceError|SyntaxError):.*$/m,
    /Cannot find module[^\n]*/m,
    /No tests found[\s\S]*?$/m,
    /Executable doesn't exist[\s\S]*?$/m,
    /browserType\.launch:[\s\S]*?$/m,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(output);
    if (match) {
      const text = (match[1] ?? match[0]).trim();
      if (text.length > 0) return text.slice(0, 2_000);
    }
  }

  return null;
}
