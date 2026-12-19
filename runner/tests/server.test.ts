import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { RunControl, RunnerRequest, RunnerResponse } from "../server";

const envKeys = [
  "RUNNER_CLI",
  "RUNNER_BUN",
  "RUNNER_BIN",
  "QA_PLAYWRIGHT_MODULE",
  "RUNNER_WORK_DIR",
  "RUNNER_TOKEN",
  "RUNNER_LOCAL_MODE",
  "LIVE_ENABLED",
  "RUNNER_DISPLAY_MODE",
  "RUNNER_AUTO_INSTALL_BROWSER",
  "RUNNER_PORT",
  "RUNNER_HOST",
] as const;

const originalEnv: Partial<Record<(typeof envKeys)[number], string>> = {};
for (const key of envKeys) {
  const value = process.env[key];
  if (value !== undefined) {
    originalEnv[key] = value;
  }
}

const tempRoot = await mkdtemp(join(tmpdir(), "runner-server-test-"));
const workDir = join(tempRoot, "runs");
process.env.RUNNER_WORK_DIR = workDir;
process.env.RUNNER_TOKEN = "secret";
delete process.env.RUNNER_LOCAL_MODE;
delete process.env.RUNNER_CLI;
delete process.env.RUNNER_BUN;
delete process.env.RUNNER_BIN;
delete process.env.QA_PLAYWRIGHT_MODULE;
delete process.env.LIVE_ENABLED;
process.env.RUNNER_DISPLAY_MODE = "host";
delete process.env.RUNNER_AUTO_INSTALL_BROWSER;
process.env.RUNNER_PORT = "0";
process.env.RUNNER_HOST = "127.0.0.1";

const server = await import("../server");

const AUTH = { "x-runner-token": "secret" };

function throwValue(value: unknown): never {
  throw value as Error;
}

function fakeChild(options: {
  stdout?: string;
  stderr?: string;
  exit?: number;
  exited?: Promise<number>;
  pid?: number;
  kill?: () => void;
} = {}): ReturnType<typeof Bun.spawn> {
  const stdout = new Response(options.stdout ?? "").body ?? new ReadableStream<Uint8Array>();
  const stderr = new Response(options.stderr ?? "").body ?? new ReadableStream<Uint8Array>();
  return {
    pid: options.pid ?? 0,
    stdout,
    stderr,
    exited: options.exited ?? Promise.resolve(options.exit ?? 0),
    kill: () => {
      options.kill?.();
    },
  } as unknown as ReturnType<typeof Bun.spawn>;
}

function spawnSpy(
  implementation: (command: string[], options?: unknown) => ReturnType<typeof Bun.spawn>,
) {
  return spyOn(Bun, "spawn").mockImplementation(
    implementation as unknown as typeof Bun.spawn,
  );
}

function appRequest(path: string, init: RequestInit = {}): Request {
  return new Request(new URL(path, "http://runner.test"), init);
}

function jsonRequest(
  path: string,
  body: unknown,
  method = "POST",
  headers: Record<string, string> = {},
): Request {
  return appRequest(path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function responseJson<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

async function waitForRun(runId: string): Promise<{
  runId: string;
  status: string;
  startedAt: string | null;
  finishedAt: string | null;
  result?: RunnerResponse;
}> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const response = await server.handle(
      appRequest(`/run/${encodeURIComponent(runId)}`, { method: "GET", headers: AUTH }),
    );
    const body = await responseJson<{
      runId: string;
      status: string;
      startedAt: string | null;
      finishedAt: string | null;
      result?: RunnerResponse;
    }>(response);
    if (body.status === "finished") {
      return body;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 2);
    });
  }
  throw new Error(`run ${runId} did not finish`);
}

async function waitForStatus(runId: string, status: string): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const response = await server.handle(
      appRequest(`/run/${encodeURIComponent(runId)}`, { method: "GET", headers: AUTH }),
    );
    const body = await responseJson<Record<string, unknown>>(response);
    if (body.status === status) {
      return body;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 2);
    });
  }
  throw new Error(`run ${runId} did not reach ${status}`);
}

function emptyControl(overrides: Partial<RunControl> = {}): RunControl {
  return { cancelled: false, child: null, waiter: null, ...overrides };
}

function baseRequest(overrides: Partial<RunnerRequest> = {}): RunnerRequest {
  return {
    files: [{ path: "specs/demo.spec.ts", content: "test('x', () => {});" }],
    spec: "specs/demo.spec.ts",
    env: {},
    browser: null,
    baseUrl: null,
    timeoutMs: 5_000,
    ...overrides,
  };
}

function liveConfig(
  overrides: Partial<import("../server").LiveConfig> = {},
): import("../server").LiveConfig {
  return {
    displayMode: "vnc",
    headed: true,
    vncEnabled: true,
    liveDisplay: ":99",
    hostDisplay: ":0",
    livePort: 6080,
    liveVncPort: 5900,
    liveVncPassword: "",
    recordEnabled: false,
    liveRecordPort: 6081,
    liveRecordVncPort: 5901,
    ...overrides,
  };
}

beforeEach(() => {
  delete process.env.RUNNER_CLI;
  delete process.env.RUNNER_BUN;
  delete process.env.RUNNER_BIN;
  delete process.env.QA_PLAYWRIGHT_MODULE;
});

afterEach(() => {
  mock.restore();
});

afterAll(async () => {
  await rm(tempRoot, { recursive: true, force: true });
  for (const key of envKeys) {
    const original = originalEnv[key];
    if (original === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = original;
    }
  }
});

describe("runner helpers", () => {
  test("acquires and releases concurrency slots", async () => {
    const first = emptyControl();
    const second = emptyControl();
    expect(await server.acquire(emptyControl({ cancelled: true }))).toBe(false);
    expect(await server.acquire(first)).toBe(true);
    const pending = server.acquire(second);
    expect(second.waiter).not.toBeNull();
    server.release();
    expect(await pending).toBe(true);
    server.release();
  });

  test("finishes run states defensively", () => {
    const response: RunnerResponse = {
      exitCode: 0,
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
    server.finishRun("missing-state", response);
    server.pruneRunStates();
  });

  test("cancels a run that has not been seen yet", () => {
    const callbacks: Array<() => void> = [];
    spyOn(globalThis, "setTimeout").mockImplementation(
      ((handler: unknown) => {
        if (typeof handler === "function") {
          callbacks.push(handler as () => void);
        }
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }) as unknown as typeof setTimeout,
    );
    expect(server.cancelRun("never-seen-cancel")).toBe(true);
    expect(callbacks).toHaveLength(1);
    callbacks[0]?.();
  });

  test("kills process trees on all platforms and swallows failures", () => {
    const calls: Array<{ pid: number; signal: string }> = [];
    const killSpy = spyOn(process, "kill").mockImplementation(((
      pid: number,
      signal?: string | number,
    ) => {
      calls.push({ pid, signal: String(signal) });
      return true;
    }) as unknown as typeof process.kill);
    const childKill = { count: 0 };
    server.killProcessTree(
      fakeChild({
        pid: 4242,
        kill: () => {
          childKill.count += 1;
        },
      }),
    );
    expect(calls).toEqual([{ pid: -4242, signal: "SIGKILL" }]);
    expect(childKill.count).toBe(0);
    killSpy.mockRestore();

    spyOn(process, "kill").mockImplementation(() => {
      throw new Error("no process");
    });
    server.killProcessTree(
      fakeChild({
        pid: 4242,
        kill: () => {
          childKill.count += 1;
        },
      }),
    );
    expect(childKill.count).toBe(1);

    const platformDescriptor = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
    const spawnCalls: string[][] = [];
    spawnSpy((command) => {
      spawnCalls.push(command);
      return fakeChild();
    });
    server.killProcessTree(fakeChild({ pid: 77 }));
    expect(spawnCalls[0]?.slice(0, 2)).toEqual(["taskkill", "/pid"]);

    mock.restore();
    spyOn(process, "kill").mockImplementation(() => {
      throw new Error("no process");
    });
    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
    spawnSpy(() => {
      throw new Error("taskkill missing");
    });
    server.killProcessTree(
      fakeChild({
        pid: 88,
        kill: () => {
          childKill.count += 1;
        },
      }),
    );
    expect(childKill.count).toBe(2);

    Object.defineProperty(process, "platform", {
      value: platformDescriptor?.value ?? "linux",
      configurable: true,
    });
    mock.restore();
    spyOn(process, "kill").mockImplementation(() => true);
    server.killProcessTree(
      fakeChild({
        pid: 0,
        kill: () => {
          throw new Error("child kill failed");
        },
      }),
    );
  });

  test("stops and cancels responses", () => {
    expect(server.cancelledResponse("stop")).toEqual({
      exitCode: null,
      output: "",
      report: null,
      httpCalls: [],
      console: [],
      screenshots: [],
      traces: [],
      timedOut: false,
      cancelled: true,
      error: "stop",
    });
  });
});

describe("server helpers", () => {
  test("requires a runner token outside local desktop mode", () => {
    expect(server.isRunnerAuthorized("secret", "secret", false)).toBe(true);
    expect(server.isRunnerAuthorized(null, "secret", false)).toBe(false);
    expect(server.isRunnerAuthorized("wrong", "secret", true)).toBe(false);
    expect(server.isRunnerAuthorized(null, "", true)).toBe(true);
    expect(server.isRunnerAuthorized(null, "", false)).toBe(false);
    expect(() => server.assertRunnerAuthConfig("", false)).toThrow(
      "RUNNER_TOKEN is required",
    );
    expect(() => server.assertRunnerAuthConfig("", true)).not.toThrow();
    expect(() => server.assertRunnerAuthConfig("secret", false)).not.toThrow();
  });

  test("truncates strings, parses JSON, and recognizes records", () => {
    expect(server.truncate("short")).toBe("short");
    expect(server.truncate("abcdef", 3)).toBe("abc…");
    expect(server.safeJson('{"a":1}')).toEqual({ a: 1 });
    expect(server.safeJson("{bad")).toBeNull();
    expect(server.isRecord({})).toBe(true);
    expect(server.isRecord(null)).toBe(false);
    expect(server.isRecord([])).toBe(false);
    expect(server.tokenForIndex(7)).toBe("qa-0007");
    expect(server.textValue("x")).toBe("x");
    expect(server.textValue("")).toBeNull();
    expect(server.textValue(3)).toBeNull();
  });

  test("extracts failure text from process output", () => {
    expect(server.failureFromOutput("Error: broken\nmore")).toBe("Error: broken");
    expect(server.failureFromOutput("Cannot find module 'x'")).toBe(
      "Cannot find module 'x'",
    );
    expect(server.failureFromOutput("No tests found in file")).toBe(
      "No tests found in file",
    );
    expect(server.failureFromOutput("Executable doesn't exist at /x")).toContain(
      "Executable doesn't exist",
    );
    expect(server.failureFromOutput("browserType.launch: timeout")).toContain(
      "browserType.launch",
    );
    expect(
      server.failureFromOutput("Playwright Test did not expect test() to be called here"),
    ).toContain("Playwright Test did not expect");
    expect(server.failureFromOutput("all good")).toBeNull();
  });

  test("computes playwright module paths", () => {
    expect(server.playwrightModuleFor("/repo/node_modules/.bin/playwright")).toBe(
      "/repo/node_modules/@playwright/test",
    );
    expect(server.playwrightModuleFor("C:\\repo\\node_modules\\.bin\\playwright")).toBe(
      "C:/repo/node_modules/@playwright/test",
    );
    expect(server.playwrightModuleFor("playwright")).toBe("@playwright/test");
    process.env.QA_PLAYWRIGHT_MODULE = " custom/module ";
    expect(server.playwrightModuleFor("anything")).toBe("custom/module");
    delete process.env.QA_PLAYWRIGHT_MODULE;
  });

  test("finds runner binaries and validates JSON request bodies", async () => {
    const existing = join(tempRoot, "playwright-bin");
    await writeFile(existing, "#!/bin/sh\n");
    expect(await server.findRunnerBinary(["playwright"])).toBe("playwright");
    expect(await server.findRunnerBinary([existing])).toBe(existing);
    expect(await server.findRunnerBinary([join(tempRoot, "missing"), "playwright"])).toBe(
      "playwright",
    );
    let findError: unknown;
    try {
      await server.findRunnerBinary([]);
    } catch (error) {
      findError = error;
    }
    expect(findError).toBeInstanceOf(Error);
    expect((findError as Error).message).toContain("No Playwright CLI found");

    expect(
      await server.readJsonBody(
        appRequest("/", { method: "POST", body: JSON.stringify({ a: 1 }) }),
      ),
    ).toEqual({ a: 1 });
    expect(
      await server.readJsonBody(
        appRequest("/", { method: "POST", body: JSON.stringify([1, 2]) }),
      ),
    ).toBeNull();
    expect(
      await server.readJsonBody(appRequest("/", { method: "POST", body: "{bad" })),
    ).toBeNull();
    expect(server.json({ ok: true }, 202).status).toBe(202);
  });
});

describe("live stack", () => {
  test("spawns live processes and handles exits and start failures", async () => {
    await server.startLiveStack(liveConfig({ displayMode: "host", headed: false }));
    const deferred: Array<{
      resolve: (code: number) => void;
      reject: (error: unknown) => void;
      child: ReturnType<typeof Bun.spawn>;
    }> = [];
    spawnSpy(() => {
      let resolve: (code: number) => void = () => undefined;
      let reject: (error: unknown) => void = () => undefined;
      const exited = new Promise<number>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      const child = fakeChild({ exited });
      deferred.push({ resolve, reject, child });
      return child;
    });

    expect(server.spawnLiveProcess("xvfb", ["Xvfb"])).toBe(true);
    deferred[0]?.resolve(0);
    await Promise.resolve();
    await Promise.resolve();

    expect(server.spawnLiveProcess("xvfb", ["Xvfb"])).toBe(true);
    deferred[1]?.reject(new Error("exited early"));
    await Promise.resolve();
    await Promise.resolve();

    const errorSpy = spyOn(console, "error").mockImplementation(() => undefined);
    spawnSpy(() => {
      throw new Error("missing binary");
    });
    expect(server.spawnLiveProcess("xvfb", ["missing"])).toBe(false);
    spawnSpy(() => throwValue("string failure"));
    expect(server.spawnLiveProcess("xvfb", ["missing"])).toBe(false);
    expect(errorSpy).toHaveBeenCalled();

    await server.startLiveStack(
      liveConfig({ displayMode: "host", headed: true, hostDisplay: "" }),
    );
    spawnSpy(() => {
      let resolve: (code: number) => void = () => undefined;
      const exited = new Promise<number>((res) => {
        resolve = res;
      });
      const child = fakeChild({ exited });
      deferred.push({ resolve, reject: () => undefined, child });
      return child;
    });
    expect(server.spawnLiveProcess("ready", ["cmd"])).toBe(true);
    deferred[deferred.length - 1]?.resolve(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(console.error).toHaveBeenCalled();
  });

  test("writes the VNC password and stops live children", async () => {
    const commands: string[][] = [];
    spawnSpy((command) => {
      commands.push(command);
      return fakeChild({ exit: 0 });
    });
    expect(await server.writeVncPassword("secret")).toBe("/tmp/x11vnc.pass");
    expect(commands).toEqual([["x11vnc", "-storepasswd", "secret", "/tmp/x11vnc.pass"]]);

    let killed = 0;
    const first = fakeChild({
      kill: () => {
        killed += 1;
      },
    });
    const second = fakeChild({
      kill: () => {
        killed += 1;
        throw new Error("already gone");
      },
    });
    const queued = [first, second];
    spawnSpy(() => queued.shift() ?? fakeChild());
    server.spawnLiveProcess("one", ["cmd"]);
    server.spawnLiveProcess("two", ["cmd"]);
    server.stopLiveStack();
    expect(killed).toBe(2);
  });

  test("handles host display and disabled VNC modes", async () => {
    const logSpy = spyOn(console, "log").mockImplementation(() => undefined);
    await server.startLiveStack(liveConfig({ displayMode: "host", headed: true }));
    await server.startLiveStack(liveConfig({ displayMode: "host", headed: false }));
    await server.startLiveStack(liveConfig({ displayMode: "vnc", vncEnabled: false }));
    expect(logSpy).toHaveBeenCalled();
  });

  test("starts the full live stack with recording and passwords", async () => {
    const commands: string[][] = [];
    const deferred: Array<{ resolve: (code: number) => void }> = [];
    spyOn(console, "log").mockImplementation(() => undefined);
    const errorSpy = spyOn(console, "error").mockImplementation(() => undefined);
    spyOn(Bun, "sleep").mockImplementation(() => Promise.resolve());
    spawnSpy((command) => {
      commands.push(command);
      if (command[1] === "-storepasswd") {
        return fakeChild({ exit: 0 });
      }
      let resolve: (code: number) => void = () => undefined;
      const exited = new Promise<number>((res) => {
        resolve = res;
      });
      const child = fakeChild({ exited });
      deferred.push({ resolve });
      return child;
    });

    await server.startLiveStack(
      liveConfig({ recordEnabled: true, liveVncPassword: "secret" }),
    );
    expect(commands.filter((command) => command[0] === "Xvfb")).toHaveLength(1);
    expect(commands.filter((command) => command[0] === "x11vnc")).toHaveLength(4);
    expect(
      commands.filter((command) => command[0] === "x11vnc" && command[1] === "-storepasswd"),
    ).toHaveLength(2);
    expect(commands.filter((command) => command[0] === "websockify")).toHaveLength(2);
    expect(
      commands.find((command) => command[0] === "x11vnc" && command.includes("-viewonly")),
    ).toContain("-rfbauth");
    expect(
      commands.find((command) => command[0] === "websockify"),
    ).toContain("0.0.0.0:6080");
    expect(
      commands.find(
        (command) => command[0] === "websockify" && command.includes("0.0.0.0:6081"),
      ),
    ).toBeDefined();
    deferred[deferred.length - 1]?.resolve(0);
    await Promise.resolve();
    await Promise.resolve();
    expect(errorSpy).toHaveBeenCalled();

    commands.length = 0;
    spawnSpy((command) => {
      commands.push(command);
      if (command[0] === "websockify" && command.includes("0.0.0.0:6081")) {
        throw new Error("record viewer missing");
      }
      return fakeChild({ exit: 0 });
    });
    await server.startLiveStack(
      liveConfig({ recordEnabled: true, liveVncPassword: "" }),
    );
    expect(
      commands.find((command) => command[0] === "x11vnc" && command.includes("-viewonly")),
    ).toContain("-nopw");
    expect(errorSpy).toHaveBeenCalled();
  });

  test("logs live stack startup failures", async () => {
    spyOn(console, "log").mockImplementation(() => undefined);
    const errorSpy = spyOn(console, "error").mockImplementation(() => undefined);
    spyOn(Bun, "sleep").mockImplementation(() => Promise.resolve());
    spawnSpy(() => fakeChild({ exit: 0 }));

    const failures: Array<{ match: string; error: unknown }> = [
      { match: "Xvfb", error: "raw xvfb failure" },
      { match: "x11vnc", error: new Error("x11vnc absent") },
      { match: "websockify", error: new Error("websockify absent") },
    ];

    for (const failure of failures) {
      spawnSpy((command) => {
        if (command[0] === failure.match) {
          throw failure.error;
        }
        return fakeChild({ exit: 0 });
      });
      await server.startLiveStack(liveConfig({ liveVncPassword: "" }));
      const calls = errorSpy.mock.calls.map((call) => String(call[0]));
      expect(calls.some((line) => line.includes("live browser view disabled"))).toBe(true);
    }
  });
});

describe("screenshots and traces", () => {
  test("returns no screenshots when there are none", async () => {
    const dir = join(tempRoot, "shots-empty");
    await mkdir(dir, { recursive: true });
    expect(await server.readScreenshots(dir)).toEqual([]);
  });

  test("reads screenshot manifests, fallbacks, unreadable files, and limits", async () => {
    const dir = join(tempRoot, "shots");
    const root = join(dir, ".qa-run", "screenshots");
    await mkdir(join(root, "nested"), { recursive: true });
    await writeFile(join(root, "qa-0001.png"), "one");
    await writeFile(join(root, "qa-0002.png"), "two");
    await writeFile(join(root, "qa-0003.png"), "three");
    await writeFile(join(root, "qa-0009.png"), "blocked");
    await writeFile(join(root, "nested", "shot (failed).png"), "fail");
    await writeFile(join(root, "plain.png"), "plain");
    await chmod(join(root, "qa-0009.png"), 0o000);
    await writeFile(
      join(dir, ".qa-run", "screenshots.json"),
      JSON.stringify([
        {
          index: 1,
          phase: "setup",
          command: "click",
          titlePath: ["A", "B"],
          at: "2024-01-01T00:00:00Z",
        },
        { index: 9 },
        { index: 2 },
        { phase: "no-index" },
        { index: "not-a-number" },
        { index: 99 },
        "not-a-record",
      ]),
    );

    const shots = await server.readScreenshots(dir) as Array<Record<string, unknown>>;
    const phases = shots.map((shot) => shot.phase);
    expect(phases).toContain("setup");
    expect(phases).toContain("failure");
    expect(phases).toContain("step");
    expect(shots.some((shot) => shot.phase === "setup" && shot.command === "click")).toBe(
      true,
    );
    expect(shots.filter((shot) => shot.phase === "step").length).toBeGreaterThan(0);
    expect(
      shots.every(
        (shot) =>
          shot.contentType === "image/png" &&
          typeof shot.dataBase64 === "string" &&
          typeof shot.byteSize === "number",
      ),
    ).toBe(true);

    const limited = await server.readScreenshots(dir, 1, 1_000_000);
    expect(limited).toHaveLength(1);
    const tooLarge = await server.readScreenshots(dir, 10, 1);
    expect(tooLarge).toEqual([]);

    const invalidManifestDir = join(tempRoot, "shots-invalid");
    await mkdir(join(invalidManifestDir, ".qa-run"), { recursive: true });
    await writeFile(join(invalidManifestDir, ".qa-run", "screenshots.json"), "{}");
    expect(await server.readScreenshots(invalidManifestDir)).toEqual([]);
  });

  test("collects nested trace attachments from reports", () => {
    const report = {
      suites: [
        "bad-suite",
        {
          title: "Root",
          specs: [
            "bad-spec",
            {
              title: "spec",
              tests: [
                "bad-test",
                {
                  results: [
                    "bad-result",
                    {
                      startTime: "2024-01-01T00:00:00Z",
                      attachments: [
                        "bad-attachment",
                        { name: "Playwright Trace", body: "aGVsbG8=" },
                        { name: "other", contentType: "text/plain" },
                        {
                          name: "snapshot",
                          contentType: "application/zip",
                          path: "../trace.zip",
                        },
                        {
                          name: "trace",
                          path: "missing/trace.zip",
                        },
                        { name: "trace", path: "." },
                        {
                          name: "snapshot",
                          contentType: "application/zip",
                          path: "traces/existing.zip",
                        },
                        { name: "trace", path: "dir/", body: "ZGly" },
                        { name: "trace" },
                        {
                          name: "snapshot",
                          path: "C:\\tmp\\win-trace.zip",
                        },
                      ],
                    },
                  ],
                },
              ],
            },
            {
              tests: [
                {
                  results: [
                    {
                      attachments: [{ name: "trace", contentType: "application/zip" }],
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          title: "",
          specs: [
            {
              tests: [{ results: [{ attachments: [] }] }],
            },
          ],
        },
      ],
    };
    const reportWithNested = {
      ...report,
      suites: [
        ...report.suites,
        {
          title: "Parent",
          suites: [
            "bad-child",
            {
              title: "Child",
              specs: [
                {
                  title: "child spec",
                  tests: [
                    {
                      results: [
                        {
                          startTime: "now",
                          attachments: [{ name: "my trace", path: "child/trace.zip", body: "" }],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    expect(server.collectTraceAttachments(null)).toEqual([]);
    expect(server.collectTraceAttachments({ suites: "bad" })).toEqual([]);
    const collected = server.collectTraceAttachments(reportWithNested);
    expect(collected.length).toBeGreaterThan(4);
    expect(collected.some((trace) => trace.fileName === "trace.zip")).toBe(true);
    expect(collected.some((trace) => trace.fileName === "existing.zip")).toBe(true);
    expect(collected.some((trace) => trace.title === "(untitled)")).toBe(true);
    expect(collected.some((trace) => trace.capturedAt === "now")).toBe(true);
    expect(collected.some((trace) => trace.contentType === "application/zip")).toBe(true);
  });

  test("reads trace bodies and files with path and size limits", async () => {
    const dir = join(tempRoot, "traces");
    await mkdir(join(dir, "traces"), { recursive: true });
    await writeFile(join(dir, "traces", "existing.zip"), "zip-data");

    const report = {
      suites: [
        {
          title: "Suite",
          specs: [
            {
              title: "Spec",
              tests: [
                {
                  results: [
                    {
                      startTime: "time",
                      attachments: [
                        { name: "Playwright Trace", body: "aGVsbG8=" },
                        { name: "Playwright Trace", body: "aGVsbG8=" },
                        { name: "trace" },
                        { name: "other", contentType: "text/plain" },
                        {
                          name: "snapshot",
                          contentType: "application/zip",
                          path: "../trace.zip",
                        },
                        { name: "trace", path: "missing/trace.zip" },
                        { name: "trace", path: "." },
                        {
                          name: "trace",
                          path: "traces/existing.zip",
                        },
                        { name: "trace", body: "d29ybGQ=" },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const traces = await server.readTraces(dir, report, 2) as Array<Record<string, unknown>>;
    expect(traces).toHaveLength(2);
    expect(traces[0]?.dataBase64).toBe("aGVsbG8=");
    expect(traces[0]?.byteSize).toBeGreaterThan(0);
    expect(traces[1]?.dataBase64).toBe(Buffer.from("zip-data").toString("base64"));
    expect(traces[1]?.fileName).toBe("existing.zip");

    const limited = await server.readTraces(dir, report, 10, 1);
    expect(limited).toEqual([]);
  });
});

describe("execute", () => {
  test("rejects cancelled and unsafe requests before starting", async () => {
    const cancelled = await server.execute(
      baseRequest(),
      emptyControl({ cancelled: true }),
    );
    expect(cancelled).toMatchObject({
      cancelled: true,
      error: "The run was cancelled before it started.",
    });

    const unsafeFile = await server.execute(
      baseRequest({ files: [{ path: "../escape.ts", content: "" }] }),
      emptyControl(),
    );
    expect(unsafeFile.error).toContain("Refusing to write an unsafe path");

    const absoluteFile = await server.execute(
      baseRequest({ files: [{ path: "/tmp/escape.ts", content: "" }] }),
      emptyControl(),
    );
    expect(absoluteFile.error).toContain("Refusing to write an unsafe path");

    const unsafeSpec = await server.execute(
      baseRequest({ spec: "../escape.spec.ts" }),
      emptyControl(),
    );
    expect(unsafeSpec.error).toContain("Refusing to run an unsafe spec path");

    const absoluteSpec = await server.execute(
      baseRequest({ spec: "/tmp/escape.spec.ts" }),
      emptyControl(),
    );
    expect(absoluteSpec.error).toContain("Refusing to run an unsafe spec path");
  });

  test("reports browser setup failures and cancellation after setup", async () => {
    spyOn(server.browsers, "ensure").mockRejectedValue(new Error("missing browser"));
    const missing = await server.execute(baseRequest(), emptyControl());
    expect(missing.error).toBe("The chromium browser is not ready: missing browser");

    mock.restore();
    spyOn(server.browsers, "ensure").mockImplementation(async () => {
      throwValue("raw browser error");
    });
    const raw = await server.execute(baseRequest(), emptyControl());
    expect(raw.error).toBe("The chromium browser is not ready: raw browser error");

    mock.restore();
    const control = emptyControl();
    spyOn(server.browsers, "ensure").mockImplementation(async () => {
      control.cancelled = true;
    });
    const cancelled = await server.execute(baseRequest(), control);
    expect(cancelled).toMatchObject({
      cancelled: true,
      error: "The run was cancelled before it started.",
    });
  });

  test("runs a CLI child with grep, files, environment, and reports", async () => {
    process.env.RUNNER_CLI = "/opt/qa/cli.js";
    process.env.RUNNER_BUN = "/opt/bun";
    spyOn(server.browsers, "ensure").mockResolvedValue(undefined);
    const calls: Array<{
      command: string[];
      options: { cwd: string; env: Record<string, string> };
    }> = [];
    let written = "";
    spawnSpy((command, options) => {
      const typed = options as { cwd: string; env: Record<string, string> };
      calls.push({ command, options: typed });
      written = readFileSync(join(typed.cwd, "specs/demo.spec.ts"), "utf8");
      const qaDir = join(typed.cwd, ".qa-run");
      mkdirSync(qaDir, { recursive: true });
      writeFileSync(join(qaDir, "report.json"), JSON.stringify({ suites: [] }));
      writeFileSync(join(qaDir, "http-calls.json"), JSON.stringify([{ url: "/a" }]));
      writeFileSync(join(qaDir, "console.json"), JSON.stringify([{ type: "log" }]));
      return fakeChild({ stdout: "hello", stderr: "warn", exit: 0 });
    });

    const result = await server.execute(
      baseRequest({
        env: { EXTRA: "1" },
      }),
      emptyControl(),
    );

    expect(result.exitCode).toBe(0);
    expect(result.output).toBe("hello\nwarn");
    expect(result.report).toEqual({ suites: [] });
    expect(result.httpCalls).toEqual([{ url: "/a" }]);
    expect(result.console).toEqual([{ type: "log" }]);
    expect(result.error).toBeNull();
    expect(written).toBe("test('x', () => {});");
    expect(calls[0]?.command).toEqual([
      "/opt/bun",
      "/opt/qa/cli.js",
      "test",
      "specs/demo.spec.ts",
    ]);
    expect(calls[0]?.options.env.EXTRA).toBe("1");
    expect(calls[0]?.options.env.CI).toBe("1");
    expect(calls[0]?.options.env.NO_COLOR).toBe("1");
    expect(calls[0]?.options.env.QA_BASE_URL).toBe("");
    expect(calls[0]?.options.env.QA_BROWSER).toBe("chromium");
    expect(calls[0]?.options.env.QA_TIMEOUT_MS).toBe("5000");
    expect(calls[0]?.options.env.QA_PLAYWRIGHT_MODULE).toBe("@playwright/test");
    expect(calls[0]?.options.env.QA_HEADED).toBe("1");
    expect(calls[0]?.options.env.PW_DISABLE_TS_ESM).toBe("1");
  });

  test("uses runnerBinary and reports failures without a report", async () => {
    spyOn(server.browsers, "ensure").mockResolvedValue(undefined);
    const commands: string[][] = [];
    process.env.RUNNER_BIN = "/missing/runner-bin";
    spawnSpy((command) => {
      commands.push(command);
      return fakeChild({ stdout: "Error: boom", stderr: "", exit: 1 });
    });

    const result = await server.execute(
      baseRequest({ browser: "  ", baseUrl: "https://app.test" }),
      emptyControl(),
    );
    expect(commands[0]).toEqual(["playwright", "test", "specs/demo.spec.ts"]);
    expect(result.report).toBeNull();
    expect(result.error).toBe("Error: boom");
    expect(result.httpCalls).toEqual([]);
    expect(result.console).toEqual([]);
    expect(result.traces).toEqual([]);
    expect(result.screenshots).toEqual([]);
  });

  test("truncates large child output", async () => {
    spyOn(server.browsers, "ensure").mockResolvedValue(undefined);
    spawnSpy((_command, options) => {
      const cwd = (options as { cwd: string }).cwd;
      mkdirSync(join(cwd, ".qa-run"), { recursive: true });
      writeFileSync(join(cwd, ".qa-run", "report.json"), "{}");
      writeFileSync(join(cwd, ".qa-run", "http-calls.json"), "{}");
      writeFileSync(join(cwd, ".qa-run", "console.json"), "{bad");
      return fakeChild({ stdout: "x".repeat(60_005), stderr: "", exit: 0 });
    });
    const result = await server.execute(baseRequest(), emptyControl());
    expect(result.output.startsWith("… (truncated, showing the last 60000 characters)\n")).toBe(
      true,
    );
    expect(result.output.length).toBeGreaterThan(60_000);
  });

  test("kills the child on timeout and respects cancellation after spawn", async () => {
    spyOn(server.browsers, "ensure").mockResolvedValue(undefined);
    let resolveExit: (code: number) => void = () => undefined;
    const exited = new Promise<number>((resolve) => {
      resolveExit = resolve;
    });
    let kills = 0;
    spawnSpy(() =>
      fakeChild({
        exited,
        kill: () => {
          kills += 1;
          resolveExit(137);
        },
      }),
    );
    const timedOut = await server.execute(
      baseRequest({ timeoutMs: 5 }),
      emptyControl(),
    );
    expect(timedOut.timedOut).toBe(true);
    expect(timedOut.exitCode).toBe(137);
    expect(kills).toBeGreaterThan(0);

    mock.restore();
    spyOn(server.browsers, "ensure").mockResolvedValue(undefined);
    const control = emptyControl();
    let cancelKills = 0;
    spawnSpy(() => {
      control.cancelled = true;
      return fakeChild({
        kill: () => {
          cancelKills += 1;
        },
      });
    });
    const cancelled = await server.execute(baseRequest(), control);
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.timedOut).toBe(false);
    expect(cancelled.error).toBe("The run was stopped before it finished.");
    expect(cancelKills).toBeGreaterThan(0);
  });

  test("reports thrown errors and clears timers in finally", async () => {
    spyOn(server.browsers, "ensure").mockResolvedValue(undefined);
    const writeError = await server.execute(
      baseRequest({ files: [{ path: "", content: "x" }] }),
      emptyControl(),
    );
    expect(writeError.exitCode).toBeNull();
    expect(writeError.error).toContain("EISDIR");

    mock.restore();
    spyOn(server.browsers, "ensure").mockResolvedValue(undefined);
    spawnSpy(() => throwValue("spawn string failure"));
    const stringError = await server.execute(baseRequest(), emptyControl());
    expect(stringError.error).toBe("Runner failed to start");

    mock.restore();
    spyOn(server.browsers, "ensure").mockResolvedValue(undefined);
    let runDir = "";
    spawnSpy((_command, options) => {
      runDir = (options as { cwd: string }).cwd;
      writeFileSync(join(runDir, "extra.txt"), "keep");
      chmodSync(runDir, 0o500);
      let rejectExit: (error: unknown) => void = () => undefined;
      const exited = new Promise<number>((_resolve, reject) => {
        rejectExit = reject;
      });
      setTimeout(() => rejectExit(new Error("exit failed")), 0);
      return fakeChild({ exited });
    });
    try {
      const exitError = await server.execute(baseRequest(), emptyControl());
      expect(exitError.error).toBe("exit failed");
      expect(exitError.cancelled).toBe(false);
    } finally {
      if (runDir) {
        await chmod(runDir, 0o700);
        await rm(runDir, { recursive: true, force: true });
      }
    }
  });
});

describe("record routes", () => {
  test("validates methods, tokens, bodies, and delegates to the recorder", async () => {
    const startSpy = spyOn(server.recorder, "start");
    const eventsSpy = spyOn(server.recorder, "events");
    const setFileSpy = spyOn(server.recorder, "setFile");
    const stopSpy = spyOn(server.recorder, "stop");
    eventsSpy.mockImplementation((since) => ({
      steps: [
        {
          action: "goto",
          strategy: "testid",
          target: "",
          value: String(since),
          present: true,
        },
      ],
      pendingFileChooser: false,
      done: false,
    }));

    expect((await server.handle(appRequest("/record/status"))).status).toBe(401);
    expect(
      (
        await server.handle(
          appRequest("/record/status", { headers: { "x-runner-token": "wrong" } }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await server.handle(
          appRequest("/record/status", { method: "PUT", headers: AUTH }),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await server.handle(
          appRequest("/record/start", { method: "GET", headers: AUTH }),
        )
      ).status,
    ).toBe(405);

    expect(
      (
        await server.handle(
          jsonRequest("/record/start", "{bad", "POST", AUTH),
        )
      ).status,
    ).toBe(422);
    expect(
      (
        await server.handle(
          jsonRequest("/record/start", {}, "POST", AUTH),
        )
      ).status,
    ).toBe(422);

    startSpy.mockResolvedValueOnce({ ok: true, id: "rec-1" });
    const started = await server.handle(
      jsonRequest("/record/start", { url: "http://example.com" }, "POST", AUTH),
    );
    expect(started.status).toBe(201);
    expect(await responseJson(started)).toEqual({ sessionId: "rec-1", viewerPort: 6081 });
    expect(startSpy).toHaveBeenLastCalledWith({
      url: "http://example.com",
      browser: null,
      timeoutSeconds: undefined,
      maxSteps: undefined,
    });

    startSpy.mockResolvedValueOnce({
      ok: false,
      status: 409,
      error: "recording busy",
    });
    const busy = await server.handle(
      jsonRequest(
        "/record/start",
        {
          url: "http://example.com",
          browser: "firefox",
          timeoutSeconds: 5,
          maxSteps: 10,
        },
        "POST",
        AUTH,
      ),
    );
    expect(busy.status).toBe(409);
    expect(await responseJson(busy)).toEqual({ error: "recording busy" });
    expect(startSpy).toHaveBeenLastCalledWith({
      url: "http://example.com",
      browser: "firefox",
      timeoutSeconds: 5,
      maxSteps: 10,
    });

    const held = emptyControl();
    expect(await server.acquire(held)).toBe(true);
    const inProgress = await server.handle(
      jsonRequest("/record/start", { url: "http://example.com" }, "POST", AUTH),
    );
    expect(inProgress.status).toBe(409);
    expect(await responseJson(inProgress)).toEqual({
      error: "A run is in progress; recording waits",
    });
    server.release();

    for (const path of [
      "/record/status?since=5",
      "/record/events?since=abc",
      "/record/events?since=-3",
    ]) {
      const response = await server.handle(
        appRequest(path, { headers: AUTH }),
      );
      expect(response.status).toBe(200);
      expect((await responseJson<{ steps: Array<{ value: string }> }>(response)).steps[0]?.value).toBeDefined();
    }
    expect(eventsSpy.mock.calls.map((call) => call[0])).toEqual([5, 0, 0]);

    expect(
      (
        await server.handle(
          jsonRequest("/record/file", "{bad", "POST", AUTH),
        )
      ).status,
    ).toBe(422);
    expect(
      (
        await server.handle(
          jsonRequest("/record/file", {}, "POST", AUTH),
        )
      ).status,
    ).toBe(422);
    expect(
      (
        await server.handle(
          jsonRequest("/record/file", { fileName: "a" }, "POST", AUTH),
        )
      ).status,
    ).toBe(422);
    expect(
      (
        await server.handle(
          jsonRequest(
            "/record/file",
            { fileName: "a", dataBase64: "b" },
            "POST",
            AUTH,
          ),
        )
      ).status,
    ).toBe(422);

    setFileSpy.mockResolvedValueOnce({ ok: true });
    const fileOk = await server.handle(
      jsonRequest(
        "/record/file",
        { fileName: "a", dataBase64: "b", assetId: "c" },
        "POST",
        AUTH,
      ),
    );
    expect(fileOk.status).toBe(200);
    expect(await responseJson(fileOk)).toEqual({ ok: true });
    expect(setFileSpy).toHaveBeenLastCalledWith({
      fileName: "a",
      dataBase64: "b",
      assetId: "c",
    });

    setFileSpy.mockResolvedValueOnce({
      ok: false,
      status: 422,
      error: "bad file",
    });
    const fileBad = await server.handle(
      jsonRequest(
        "/record/file",
        { fileName: "a", dataBase64: "b", assetId: "c" },
        "POST",
        AUTH,
      ),
    );
    expect(fileBad.status).toBe(422);
    expect(await responseJson(fileBad)).toEqual({ error: "bad file" });

    stopSpy.mockResolvedValueOnce({ steps: [] });
    const stopped = await server.handle(
      jsonRequest("/record/stop", {}, "POST", AUTH),
    );
    expect(await responseJson(stopped)).toEqual({ steps: [] });

    const missing = await server.handle(
      appRequest("/record/unknown", { headers: AUTH }),
    );
    expect(missing.status).toBe(404);
  });
  test("delegates recorder browser setup to the shared browser setup", async () => {
    const ensureSpy = spyOn(server.browsers, "ensure").mockRejectedValue(
      new Error("missing browser"),
    );
    expect(await server.recorder.start({ url: "http://example.com", browser: "firefox" })).toEqual({
      ok: false,
      status: 503,
      error: "The firefox browser is not ready: missing browser",
    });
    expect(ensureSpy).toHaveBeenCalledWith("firefox");
  });
});

describe("run routes", () => {
  test("validates run requests, auth, and paths", async () => {
    expect(
      (
        await server.handle(
          jsonRequest("/run", { files: [], spec: "a.spec.ts" }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await server.handle(
          jsonRequest("/run", "{bad", "POST", AUTH),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await server.handle(
          jsonRequest("/run", { files: null, spec: "a.spec.ts" }, "POST", AUTH),
        )
      ).status,
    ).toBe(422);
    expect(
      (
        await server.handle(
          jsonRequest("/run", { files: [], spec: 5 }, "POST", AUTH),
        )
      ).status,
    ).toBe(422);

    expect(
      (
        await server.handle(
          appRequest("/unknown", { headers: AUTH }),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await server.handle(
          jsonRequest("/unknown", {}, "POST", AUTH),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await server.handle(
          jsonRequest("/run/abc", {}, "POST", AUTH),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await server.handle(
          appRequest("/run/missing"),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await server.handle(
          appRequest("/run/missing", { headers: AUTH }),
        )
      ).status,
    ).toBe(404);

    const activeDescriptor = Object.getOwnPropertyDescriptor(server.recorder, "active");
    Object.defineProperty(server.recorder, "active", {
      configurable: true,
      get: () => true,
    });
    try {
      const activeResponse = await server.handle(
        jsonRequest("/run", { files: [], spec: "a.spec.ts" }, "POST", AUTH),
      );
      expect(activeResponse.status).toBe(409);
      expect(await responseJson(activeResponse)).toEqual({
        error: "A recording session is active",
      });
    } finally {
      if (activeDescriptor) {
        Object.defineProperty(server.recorder, "active", activeDescriptor);
      }
    }

    const callbacks: Array<() => void> = [];
    const timerSpy = spyOn(globalThis, "setTimeout").mockImplementation(
      ((handler: unknown) => {
        if (typeof handler === "function") {
          callbacks.push(handler as () => void);
        }
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }) as unknown as typeof setTimeout,
    );
    const cancelResponse = await server.handle(
      jsonRequest("/run/cancel-route-missing/cancel", {}, "POST", AUTH),
    );
    expect(cancelResponse.status).toBe(200);
    expect(await responseJson(cancelResponse)).toEqual({ ok: true, cancelled: true });
    timerSpy.mockRestore();
    callbacks[0]?.();
  });

  test("runs queued jobs, reports status, and prunes old states", async () => {
    const ensureSpy = spyOn(server.browsers, "ensure").mockResolvedValue(undefined);
    let resolveFirst: (code: number) => void = () => undefined;
    const firstExited = new Promise<number>((resolve) => {
      resolveFirst = resolve;
    });
    let spawnCount = 0;
    spawnSpy((_command, options) => {
      spawnCount += 1;
      const cwd = (options as { cwd: string }).cwd;
      const qaDir = join(cwd, ".qa-run");
      mkdirSync(qaDir, { recursive: true });
      writeFileSync(join(qaDir, "report.json"), JSON.stringify({ suites: [] }));
      writeFileSync(join(qaDir, "http-calls.json"), JSON.stringify([]));
      writeFileSync(join(qaDir, "console.json"), JSON.stringify([]));
      return fakeChild({ exited: firstExited, stdout: "ok", stderr: "" });
    });
    ensureSpy.mockResolvedValue(undefined);

    const firstResponse = await server.handle(
      jsonRequest(
        "/run",
        {
          runId: "run-active-1",
          files: [{ path: "specs/demo.spec.ts", content: "x" }],
          spec: "specs/demo.spec.ts",
          env: {},
          browser: "chromium",
          baseUrl: "https://app.test",
          timeoutMs: 5_000,
        },
        "POST",
        AUTH,
      ),
    );
    expect(firstResponse.status).toBe(202);
    expect(await responseJson(firstResponse)).toEqual({
      runId: "run-active-1",
      status: "queued",
    });
    const running = await waitForStatus("run-active-1", "running");
    expect(typeof running.startedAt).toBe("string");
    expect(running.finishedAt).toBeNull();
    expect(running.result).toBeUndefined();

    const secondResponse = await server.handle(
      jsonRequest(
        "/run",
        {
          files: [],
          spec: "specs/demo.spec.ts",
          env: {},
          browser: null,
          baseUrl: null,
        },
        "POST",
        AUTH,
      ),
    );
    expect(secondResponse.status).toBe(202);
    const secondBody = await responseJson<{ runId: string }>(secondResponse);
    expect(secondBody.runId.length).toBeGreaterThan(0);
    const queued = await waitForStatus(secondBody.runId, "queued");
    expect(queued.startedAt).toBeNull();
    expect(queued.finishedAt).toBeNull();

    const cancelSecond = await server.handle(
      jsonRequest(`/run/${encodeURIComponent(secondBody.runId)}/cancel`, {}, "POST", AUTH),
    );
    expect(cancelSecond.status).toBe(200);
    const cancelledSecond = await waitForRun(secondBody.runId);
    expect(cancelledSecond.result).toMatchObject({
      cancelled: true,
      error: "The run was cancelled before it started.",
    });

    resolveFirst(0);
    const finished = await waitForRun("run-active-1");
    expect(typeof finished.startedAt).toBe("string");
    expect(typeof finished.finishedAt).toBe("string");
    expect(finished.result).toMatchObject({
      exitCode: 0,
      output: "ok",
      report: { suites: [] },
      timedOut: false,
      cancelled: false,
      error: null,
    });
    expect(spawnCount).toBe(1);

    const now = Date.now();
    const clock = spyOn(Date, "now").mockReturnValue(now + 11 * 60_000);
    server.pruneRunStates();
    clock.mockRestore();
    const pruned = await server.handle(
      appRequest("/run/run-active-1", { headers: AUTH }),
    );
    expect(pruned.status).toBe(404);
  });

  test("honors a cancel requested before the run arrives", async () => {
    const callbacks: Array<() => void> = [];
    const timerSpy = spyOn(globalThis, "setTimeout").mockImplementation(
      ((handler: unknown) => {
        if (typeof handler === "function") {
          callbacks.push(handler as () => void);
        }
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }) as unknown as typeof setTimeout,
    );
    expect(server.cancelRun("pre-cancel-run")).toBe(true);
    const response = await server.handle(
      jsonRequest(
        "/run",
        {
          runId: "pre-cancel-run",
          files: [],
          spec: "specs/demo.spec.ts",
          env: {},
          browser: null,
          baseUrl: null,
          timeoutMs: 1000,
        },
        "POST",
        AUTH,
      ),
    );
    timerSpy.mockRestore();
    callbacks[0]?.();
    expect(response.status).toBe(202);
    const finished = await waitForRun("pre-cancel-run");
    expect(finished.result).toMatchObject({
      cancelled: true,
      error: "The run was cancelled before it started.",
    });
  });

  test("cancels an active run and stops queued work", async () => {
    spyOn(server.browsers, "ensure").mockResolvedValue(undefined);
    let resolveExit: (code: number) => void = () => undefined;
    const exited = new Promise<number>((resolve) => {
      resolveExit = resolve;
    });
    let killed = 0;
    let markSpawned: () => void = () => undefined;
    const spawned = new Promise<void>((resolve) => {
      markSpawned = resolve;
    });
    spawnSpy(() => {
      markSpawned();
      return fakeChild({
        exited,
        kill: () => {
          killed += 1;
          resolveExit(0);
        },
      });
    });

    const first = await server.handle(
      jsonRequest(
        "/run",
        {
          runId: "stop-running-1",
          files: [],
          spec: "specs/demo.spec.ts",
          env: {},
          browser: null,
          baseUrl: null,
          timeoutMs: 5_000,
        },
        "POST",
        AUTH,
      ),
    );
    expect(first.status).toBe(202);
    await spawned;

    const second = await server.handle(
      jsonRequest(
        "/run",
        {
          runId: "stop-queued-2",
          files: [],
          spec: "specs/demo.spec.ts",
          env: {},
          browser: null,
          baseUrl: null,
          timeoutMs: 5_000,
        },
        "POST",
        AUTH,
      ),
    );
    expect(second.status).toBe(202);
    await waitForStatus("stop-queued-2", "queued");

    expect(server.cancelRun("stop-running-1")).toBe(true);
    server.stopActiveRuns();
    expect(killed).toBeGreaterThan(0);

    const firstDone = await waitForRun("stop-running-1");
    const secondDone = await waitForRun("stop-queued-2");
    expect(firstDone.result).toMatchObject({ cancelled: true });
    expect(secondDone.result).toMatchObject({ cancelled: true });
  });

  test("reports errors thrown while logging a finished run", async () => {
    spyOn(server.browsers, "ensure").mockResolvedValue(undefined);
    const logSpy = spyOn(console, "log").mockImplementation(() => {
      throw new Error("log failed");
    });
    spawnSpy(() => fakeChild({ exit: 0 }));

    await server.startRun(
      baseRequest(),
      emptyControl(),
      "start-run-catch-1",
      1_000,
    );
    logSpy.mockImplementation(() => {
      throwValue("log failed raw");
    });
    await server.startRun(
      baseRequest(),
      emptyControl(),
      "start-run-catch-2",
      1_000,
    );
    expect(logSpy).toHaveBeenCalledTimes(2);
  });
});

describe("startServer", () => {
  test("starts the HTTP server, installs signal handlers, and logs startup", async () => {
    const serveCalls: Array<Record<string, unknown>> = [];
    const serveSpy = spyOn(Bun, "serve").mockImplementation(
      ((options: unknown) => {
        serveCalls.push(options as Record<string, unknown>);
        return { url: new URL("http://127.0.0.1:8090") };
      }) as unknown as typeof Bun.serve,
    );
    const logSpy = spyOn(console, "log").mockImplementation(() => undefined);
    const errorSpy = spyOn(console, "error").mockImplementation(() => undefined);
    const ensureSpy = spyOn(server.browsers, "ensure").mockRejectedValue(
      new Error("download failed"),
    );
    const shutdownSpy = spyOn(server.recorder, "shutdown");
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => undefined) as unknown as typeof process.exit,
    );

    type SignalListener = (...args: unknown[]) => void;
    const signals = ["SIGINT", "SIGTERM"] as const;
    const before = new Map<string, SignalListener[]>();
    for (const signal of signals) {
      before.set(signal, process.listeners(signal) as unknown as SignalListener[]);
    }

    await server.startServer();
    await Promise.resolve();
    await Promise.resolve();

    expect(serveCalls).toHaveLength(1);
    expect(serveCalls[0]?.hostname).toBe("127.0.0.1");
    expect(serveCalls[0]?.port).toBe(0);
    expect(serveCalls[0]?.fetch).toBe(server.handle);
    expect(serveCalls[0]?.maxRequestBodySize).toBe(32 * 1024 * 1024);
    expect(ensureSpy).toHaveBeenCalled();
    expect(errorSpy.mock.calls.map((call) => String(call[0])).join("\n")).toContain(
      "browser download failed",
    );
    expect(logSpy.mock.calls.map((call) => String(call[0])).join("\n")).toContain(
      "runner listening",
    );

    const added = new Map<string, SignalListener>();
    for (const signal of signals) {
      const previous = before.get(signal) ?? [];
      const listeners = process.listeners(signal) as unknown as SignalListener[];
      const listener = listeners.find((entry) => !previous.includes(entry));
      if (listener) {
        added.set(signal, listener);
      }
    }
    expect(added.size).toBe(2);

    shutdownSpy.mockRejectedValueOnce(new Error("shutdown failed"));
    added.get("SIGINT")?.();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(exitSpy).toHaveBeenCalledWith(0);

    shutdownSpy.mockResolvedValueOnce(undefined);
    added.get("SIGTERM")?.();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(exitSpy).toHaveBeenCalledTimes(2);

    for (const [signal, listener] of added) {
      process.off(signal, listener);
    }
    serveSpy.mockRestore();
  });
});

describe("health route", () => {
  test("reports browser, live view, and recording status", async () => {
    spyOn(server.browsers, "status").mockResolvedValue({
      browser: "chromium",
      installed: true,
      installing: false,
      executablePath: "/bin/chromium",
      error: null,
    });
    const response = await server.handle(appRequest("/health"));
    expect(response.status).toBe(200);
    const body = await responseJson<{
      status: string;
      ready: boolean;
      running: number;
      queued: number;
      concurrency: number;
      displayMode: string;
      headed: boolean;
      browser: { installed: boolean };
      live: { enabled: boolean; port: number | null; viewOnly: boolean };
      recording: { enabled: boolean; active: boolean; port: number | null; viewOnly: boolean };
      timestamp: string;
    }>(response);
    expect(body.status).toBe("ok");
    expect(body.ready).toBe(true);
    expect(body.running).toBe(0);
    expect(body.queued).toBe(0);
    expect(body.concurrency).toBe(1);
    expect(body.displayMode).toBe("host");
    expect(body.headed).toBe(true);
    expect(body.browser.installed).toBe(true);
    expect(body.live.enabled).toBe(false);
    expect(body.live.port).toBeNull();
    expect(body.live.viewOnly).toBe(true);
    expect(body.recording.enabled).toBe(true);
    expect(body.recording.active).toBe(false);
    expect(body.recording.port).toBeNull();
    expect(body.recording.viewOnly).toBe(false);
    expect(typeof body.timestamp).toBe("string");
  });
});
