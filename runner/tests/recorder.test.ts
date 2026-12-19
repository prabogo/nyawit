import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { chmod, readFile, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";

import type { PlaywrightModule } from "../browser-setup";
import {
  createRecorder,
  type RecordedStep,
  type RecorderOptions,
} from "../recorder";

function throwValue(value: unknown): never {
  throw value as Error;
}

type NodeLike = {
  getAttribute?: (name: string) => string | null;
  id?: string;
};

type EvaluateCallback = (node: NodeLike) => unknown;

type FakeElement = {
  evaluate: (fn: EvaluateCallback) => Promise<unknown>;
};

type FakeChooser = {
  element: () => FakeElement | null;
  setFiles: (path: string) => Promise<void>;
};

type Binding = (source: unknown, step: RecordedStep) => void;

type SessionRecord = {
  launchOptions: unknown;
  contextOptions: unknown;
  binding: Binding | null;
  initScript: string | null;
  goto: Array<{ url: string; options: unknown }>;
  chooserHandler: ((chooser: FakeChooser) => void) | null;
  contextClosed: number;
  browserClosed: number;
};

type HarnessOptions = {
  launchError?: unknown;
  gotoError?: unknown;
  contextCloseError?: unknown;
  browserCloseError?: unknown;
  omitBrowsers?: string[];
};

type Harness = {
  module: PlaywrightModule;
  sessions: SessionRecord[];
  launches: unknown[];
};

function createHarness(options: HarnessOptions = {}): Harness {
  const sessions: SessionRecord[] = [];
  const launches: unknown[] = [];

  const launch = async (launchOptions?: unknown): Promise<unknown> => {
    launches.push(launchOptions);
    if (options.launchError !== undefined) {
      throwValue(options.launchError);
    }

    const session: SessionRecord = {
      launchOptions,
      contextOptions: null,
      binding: null,
      initScript: null,
      goto: [],
      chooserHandler: null,
      contextClosed: 0,
      browserClosed: 0,
    };

    const page = {
      goto: async (url: string, gotoOptions?: unknown): Promise<void> => {
        session.goto.push({ url, options: gotoOptions });
        if (options.gotoError !== undefined) {
          throwValue(options.gotoError);
        }
      },
      on: (event: string, handler: (chooser: FakeChooser) => void): void => {
        if (event === "filechooser") {
          session.chooserHandler = handler;
        }
      },
    };

    const context = {
      newPage: async (): Promise<unknown> => page,
      exposeBinding: async (_name: string, handler: Binding): Promise<void> => {
        session.binding = handler;
      },
      addInitScript: async (script: string): Promise<void> => {
        session.initScript = script;
      },
      close: async (): Promise<void> => {
        session.contextClosed += 1;
        if (options.contextCloseError !== undefined) {
          throwValue(options.contextCloseError);
        }
      },
    };

    const browser = {
      newContext: async (contextOptions?: unknown): Promise<unknown> => {
        session.contextOptions = contextOptions;
        return context;
      },
      close: async (): Promise<void> => {
        session.browserClosed += 1;
        if (options.browserCloseError !== undefined) {
          throwValue(options.browserCloseError);
        }
      },
    };

    sessions.push(session);
    return browser;
  };

  const entry = { launch };
  const module: Record<string, { launch: (options?: unknown) => Promise<unknown> }> = {
    chromium: entry,
    firefox: entry,
    webkit: entry,
  };
  for (const name of options.omitBrowsers ?? []) {
    delete module[name];
  }

  return {
    module,
    sessions,
    launches: launches,
  };
}

function fakeTimers() {
  const callbacks = new Map<unknown, () => void>();
  const handlers: Array<() => void> = [];
  let nextId = 1;
  spyOn(globalThis, "setInterval").mockImplementation(
    ((handler: unknown) => {
      const id = nextId;
      nextId += 1;
      if (typeof handler === "function") {
        const callback = handler as () => void;
        callbacks.set(id, callback);
        handlers.push(callback);
      }
      return id as unknown as ReturnType<typeof setInterval>;
    }) as unknown as typeof setInterval,
  );
  spyOn(globalThis, "clearInterval").mockImplementation((id: unknown) => {
    callbacks.delete(id);
  });
  return {
    callbacks,
    handlers,
    runAll(): void {
      for (const callback of [...callbacks.values()]) {
        callback();
      }
    },
  };
}

function fakeClock(initial: number) {
  let now = initial;
  spyOn(Date, "now").mockImplementation(() => now);
  return {
    advance(ms: number): void {
      now += ms;
    },
  };
}

function makeChooser(
  node: NodeLike | null,
  setFilesImpl?: (path: string) => Promise<void>,
  evaluateError?: unknown,
) {
  const setFilesCalls: string[] = [];
  const element: FakeElement | null =
    node === null
      ? null
      : {
          evaluate: async (fn: EvaluateCallback): Promise<unknown> => {
            if (evaluateError !== undefined) {
              throwValue(evaluateError);
            }
            return fn(node);
          },
        };
  const chooser: FakeChooser = {
    element: () => element,
    setFiles: async (path: string): Promise<void> => {
      setFilesCalls.push(path);
      if (setFilesImpl) {
        await setFilesImpl(path);
      }
    },
  };
  return { chooser, setFilesCalls };
}

function recorderWith(
  harness: Harness,
  overrides: Partial<RecorderOptions> = {},
): ReturnType<typeof createRecorder> {
  return createRecorder({
    enabled: true,
    timeoutSeconds: 10,
    maxSteps: 100,
    loadPlaywright: async () => harness.module,
    ...overrides,
  });
}

async function emitStep(session: SessionRecord, step: RecordedStep): Promise<void> {
  if (!session.binding) {
    throw new Error("binding was not exposed");
  }
  session.binding(null, step);
}

async function openSession(
  recorder: ReturnType<typeof createRecorder>,
  harness: Harness,
  input: { url?: string; browser?: string | null; timeoutSeconds?: number } = {},
) {
  const result = await recorder.start({
    url: input.url ?? "http://example.com/app",
    browser: input.browser ?? "chromium",
    ...(input.timeoutSeconds === undefined
      ? {}
      : { timeoutSeconds: input.timeoutSeconds }),
  });
  expect(result.ok).toBe(true);
  const session = harness.sessions[harness.sessions.length - 1];
  if (!session) {
    throw new Error("session was not created");
  }
  return session;
}

afterEach(() => {
  mock.restore();
});

describe("recorder lifecycle", () => {
  test("handles disabled, empty, and no-session calls", async () => {
    const recorder = createRecorder({
      enabled: false,
      timeoutSeconds: 10,
      maxSteps: 10,
    });
    expect(recorder.active).toBe(false);
    expect(await recorder.start({ url: "http://example.com" })).toEqual({
      ok: false,
      status: 404,
      error: "Recording is disabled on this runner",
    });
    expect(recorder.events(0)).toEqual({
      steps: [],
      pendingFileChooser: false,
      done: true,
    });
    expect(
      await recorder.setFile({
        fileName: "a.txt",
        dataBase64: "aGVsbG8=",
        assetId: "asset-1",
      }),
    ).toEqual({
      ok: false,
      status: 409,
      error: "No active recording session",
    });
    expect(await recorder.stop()).toEqual({ steps: [] });
    await recorder.shutdown();
  });

  test("validates start input and browser setup failures", async () => {
    const harness = createHarness();
    const recorder = recorderWith(harness);

    expect(await recorder.start({ url: "not a url" })).toEqual({
      ok: false,
      status: 422,
      error: "Recording URL must be an http(s) URL",
    });
    expect(await recorder.start({ url: "ftp://example.com" })).toEqual({
      ok: false,
      status: 422,
      error: "Recording URL must be an http(s) URL",
    });

    const rejectedError = recorderWith(harness, {
      ensureBrowser: async () => {
        throw new Error("not installed");
      },
    });
    expect(await rejectedError.start({ url: "http://example.com", browser: "firefox" })).toEqual({
      ok: false,
      status: 503,
      error: "The firefox browser is not ready: not installed",
    });

    const rejectedString = recorderWith(harness, {
      ensureBrowser: async () => {
        throwValue("raw failure");
      },
    });
    expect(await rejectedString.start({ url: "http://example.com", browser: "firefox" })).toEqual({
      ok: false,
      status: 503,
      error: "The firefox browser is not ready: raw failure",
    });

    const missingBrowser = recorderWith(createHarness({ omitBrowsers: ["webkit"] }));
    expect(await missingBrowser.start({ url: "http://example.com", browser: "webkit" })).toEqual({
      ok: false,
      status: 422,
      error: "Unsupported browser: webkit",
    });

    const launchError = recorderWith(createHarness({ launchError: new Error("launch failed") }));
    expect(await launchError.start({ url: "http://example.com" })).toEqual({
      ok: false,
      status: 422,
      error: "launch failed",
    });

    const launchString = recorderWith(createHarness({ launchError: "cannot launch" }));
    expect(await launchString.start({ url: "http://example.com" })).toEqual({
      ok: false,
      status: 422,
      error: "Could not launch a browser",
    });
  });

  test("starts, records, coalesces, deduplicates, and stops", async () => {
    const timers = fakeTimers();
    const clock = fakeClock(100_000);
    const harness = createHarness();
    const recorder = recorderWith(harness, { display: ":42", maxSteps: 50 });

    const result = await recorder.start({
      url: "http://example.com/path?x=1",
      browser: "firefox",
      timeoutSeconds: 3,
    });
    expect(result.ok).toBe(true);
    expect(recorder.active).toBe(true);
    timers.handlers[0]?.();
    expect(await recorder.start({ url: "http://example.com" })).toEqual({
      ok: false,
      status: 409,
      error: "A recording session is already active",
    });

    const session = harness.sessions[0];
    if (!session) {
      throw new Error("missing session");
    }
    expect(session.contextOptions).toEqual({ viewport: { width: 1280, height: 800 } });
    expect(session.initScript).toContain("__qaRecord");
    expect(session.goto).toEqual([
      {
        url: "http://example.com/path?x=1",
        options: { waitUntil: "domcontentloaded" },
      },
    ]);
    const launchOptions = session.launchOptions as {
      headless: boolean;
      args: string[];
      env: Record<string, string>;
    };
    expect(launchOptions.headless).toBe(false);
    expect(launchOptions.args).toEqual(["--no-sandbox", "--disable-dev-shm-usage"]);
    expect(launchOptions.env.DISPLAY).toBe(":42");

    expect(recorder.events(-5)).toEqual({
      steps: [
        {
          action: "goto",
          strategy: "testid",
          target: "",
          value: "http://example.com/path?x=1",
          present: true,
          delaySeconds: 0,
        },
      ],
      pendingFileChooser: false,
      done: false,
    });

    clock.advance(3_400);
    await emitStep(session, {
      action: "fill",
      strategy: "css",
      target: '[name="email"]',
      value: "a@b.com",
      present: true,
    });
    await emitStep(session, {
      action: "fill",
      strategy: "css",
      target: '[name="email"]',
      value: "a@b.com",
      present: true,
    });
    await emitStep(session, {
      action: "click",
      strategy: "testid",
      target: "submit",
      value: "",
      present: true,
    });
    clock.advance(2_000);
    await emitStep(session, {
      action: "dblclick",
      strategy: "testid",
      target: "submit",
      value: "",
      present: true,
    });
    await emitStep(session, {
      action: "dblclick",
      strategy: "testid",
      target: "solo",
      value: "",
      present: true,
    });
    await emitStep(session, {
      action: "press",
      strategy: "testid",
      target: "submit",
      value: "Enter",
      present: true,
    });

    const events = recorder.events(0);
    expect(events.steps.map((step) => [step.action, step.target, step.delaySeconds])).toEqual([
      ["goto", "", 0],
      ["fill", '[name="email"]', 3],
      ["dblclick", "submit", 2],
      ["dblclick", "solo", 0],
      ["press", "submit", 0],
    ]);

    const stopped = await recorder.stop();
    expect(stopped.steps).toHaveLength(5);
    expect(recorder.active).toBe(false);
    expect(session.contextClosed).toBe(1);
    expect(session.browserClosed).toBe(1);
  });

  test("ignores steps beyond maxSteps", async () => {
    fakeTimers();
    fakeClock(500_000);
    const harness = createHarness();
    const recorder = recorderWith(harness, { maxSteps: 2 });
    const session = await openSession(recorder, harness);

    await emitStep(session, {
      action: "fill",
      strategy: "css",
      target: "#a",
      value: "1",
      present: true,
    });
    await emitStep(session, {
      action: "fill",
      strategy: "css",
      target: "#b",
      value: "2",
      present: true,
    });

    expect(recorder.events(0).steps).toHaveLength(2);
    await recorder.shutdown();
    expect(recorder.active).toBe(false);
  });

  test("handles file chooser events and idle timeout cleanup", async () => {
    const timers = fakeTimers();
    const clock = fakeClock(700_000);
    const harness = createHarness();
    const recorder = recorderWith(harness, { timeoutSeconds: 1 });
    const session = await openSession(recorder, harness, { timeoutSeconds: 0.5 });

    const { chooser } = makeChooser({});
    if (!session.chooserHandler) {
      throw new Error("filechooser handler was not registered");
    }
    session.chooserHandler(chooser);
    expect(recorder.events(0).pendingFileChooser).toBe(true);

    timers.runAll();
    expect(recorder.active).toBe(true);

    clock.advance(2_000);
    timers.runAll();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(recorder.active).toBe(false);
    expect(recorder.events(0).done).toBe(true);
    expect(session.contextClosed).toBe(1);
    expect(session.browserClosed).toBe(1);

    timers.runAll();
  });

  test("returns an error and cleans up when navigation fails", async () => {
    fakeTimers();
    const harness = createHarness({ gotoError: new Error("navigation failed") });
    const recorder = recorderWith(harness);
    expect(await recorder.start({ url: "http://example.com" })).toEqual({
      ok: false,
      status: 422,
      error: "navigation failed",
    });
    expect(recorder.active).toBe(false);
    expect(harness.sessions[0]?.contextClosed).toBe(1);
    expect(harness.sessions[0]?.browserClosed).toBe(1);

    const stringHarness = createHarness({ gotoError: "bad navigation" });
    const stringRecorder = recorderWith(stringHarness);
    expect(await stringRecorder.start({ url: "http://example.com" })).toEqual({
      ok: false,
      status: 422,
      error: "Could not open the URL",
    });
  });

  test("cleans up even when closing resources and removing files fail", async () => {
    fakeTimers();
    const harness = createHarness({
      contextCloseError: new Error("context close failed"),
      browserCloseError: new Error("browser close failed"),
    });
    const recorder = recorderWith(harness);
    const session = await openSession(recorder, harness);
    const { chooser, setFilesCalls } = makeChooser(
      { getAttribute: () => null },
      async (path) => {
        await readFile(path, "utf8");
      },
    );
    session.chooserHandler?.(chooser);
    expect(
      await recorder.setFile({
        fileName: "evidence.txt",
        dataBase64: Buffer.from("hello").toString("base64"),
        assetId: "asset-1",
      }),
    ).toEqual({ ok: true });

    const filePath = setFilesCalls[0];
    if (!filePath) {
      throw new Error("no file path written");
    }
    const dir = dirname(filePath);
    await chmod(dir, 0o500);
    try {
      const stopped = await recorder.stop();
      expect(stopped.steps).toHaveLength(2);
      expect(session.contextClosed).toBe(1);
      expect(session.browserClosed).toBe(1);
    } finally {
      await chmod(dir, 0o700);
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("recorder setFile", () => {
  test("uses each selector strategy and reuses the upload directory", async () => {
    fakeTimers();
    const harness = createHarness();
    const recorder = recorderWith(harness);
    const session = await openSession(recorder, harness);

    expect(
      await recorder.setFile({
        fileName: "early.txt",
        dataBase64: "aGVsbG8=",
        assetId: "early",
      }),
    ).toEqual({ ok: false, status: 409, error: "No file chooser is waiting" });

    const cases: Array<{ node: NodeLike | null; strategy: string; target: string }> = [
      {
        node: { getAttribute: (name) => (name === "data-testid" ? "upload-input" : null) },
        strategy: "testid",
        target: "upload-input",
      },
      {
        node: { getAttribute: (name) => (name === "aria-label" ? "Choose file" : null) },
        strategy: "label",
        target: "Choose file",
      },
      {
        node: { id: "file-id", getAttribute: () => null },
        strategy: "id",
        target: "file-id",
      },
      {
        node: { getAttribute: (name) => (name === "name" ? "resume" : null) },
        strategy: "css",
        target: '[name="resume"]',
      },
      {
        node: {},
        strategy: "css",
        target: "input[type=file]",
      },
      {
        node: null,
        strategy: "css",
        target: "input[type=file]",
      },
    ];

    const directories = new Set<string>();
    for (const [index, entry] of cases.entries()) {
      const { chooser, setFilesCalls } = makeChooser(entry.node);
      session.chooserHandler?.(chooser);
      const result = await recorder.setFile({
        fileName: index === 0 ? "" : `upload-${index}.txt`,
        dataBase64: Buffer.from(`file-${index}`).toString("base64"),
        assetId: `asset-${index}`,
      });
      expect(result).toEqual({ ok: true });
      const path = setFilesCalls[0];
      if (!path) {
        throw new Error("missing upload path");
      }
      directories.add(dirname(path));
      expect(await readFile(path, "utf8")).toBe(`file-${index}`);
      expect(path.endsWith(index === 0 ? "upload.bin" : `upload-${index}.txt`)).toBe(true);
      expect(recorder.events(0).pendingFileChooser).toBe(false);
    }

    const { chooser: rejectedEvaluator, setFilesCalls: rejectedPaths } = makeChooser(
      { getAttribute: () => "ignored" },
      undefined,
      new Error("evaluate failed"),
    );
    session.chooserHandler?.(rejectedEvaluator);
    expect(
      await recorder.setFile({
        fileName: "rejected eval.txt",
        dataBase64: "aGVsbG8=",
        assetId: "asset-eval",
      }),
    ).toEqual({ ok: true });
    const rejectedPath = rejectedPaths[0];
    if (rejectedPath) {
      directories.add(dirname(rejectedPath));
    }

    expect(directories.size).toBe(1);
    const steps = recorder.events(0).steps;
    const uploadSteps = steps.filter((step) => step.action === "uploadFile");
    expect(uploadSteps.map((step) => [step.strategy, step.target])).toEqual([
      ...cases.map((entry) => [entry.strategy, entry.target]),
      ["css", "input[type=file]"],
    ]);
    expect(uploadSteps[0]?.value).toBe("upload.bin");
    expect(uploadSteps[0]?.assetId).toBe("asset-0");

    const stopped = await recorder.stop();
    expect(stopped.steps.length).toBeGreaterThan(0);
    expect(recorder.active).toBe(false);
  });

  test("returns errors when attaching files fails", async () => {
    fakeTimers();
    const harness = createHarness();
    const recorder = recorderWith(harness);
    const session = await openSession(recorder, harness);

    const errorChooser = makeChooser({}, async () => {
      throw new Error("disk full");
    });
    session.chooserHandler?.(errorChooser.chooser);
    expect(
      await recorder.setFile({
        fileName: "evidence.bin",
        dataBase64: "aGVsbG8=",
        assetId: "asset-1",
      }),
    ).toEqual({ ok: false, status: 422, error: "disk full" });
    expect(recorder.events(0).pendingFileChooser).toBe(false);

    const stringChooser = makeChooser({}, async () => {
      throwValue("setFiles failed");
    });
    session.chooserHandler?.(stringChooser.chooser);
    expect(
      await recorder.setFile({
        fileName: "evidence.bin",
        dataBase64: "aGVsbG8=",
        assetId: "asset-2",
      }),
    ).toEqual({
      ok: false,
      status: 422,
      error: "Could not attach the file",
    });

    const stopped = await recorder.stop();
    expect(stopped.steps).toHaveLength(1);
    for (const path of [...errorChooser.setFilesCalls, ...stringChooser.setFilesCalls]) {
      const dir = dirname(path);
      try {
        await stat(dir);
        await rm(dir, { recursive: true, force: true });
      } catch {
        continue;
      }
    }
  });
});
