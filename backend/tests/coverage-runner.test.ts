import { describe, expect, it, spyOn } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  UNAVAILABLE_RUNNER,
  createHttpRunner,
  createProcessRunner,
  killProcessTree,
  toEnvArgument,
  truncateOutput,
  type RunnerRequest,
} from "../src/lib/runner";

const baseRequest: RunnerRequest = {
  runId: "run_test",
  files: [],
  spec: "e2e/spec.spec.ts",
  env: {},
  browser: "chromium",
  baseUrl: null,
  timeoutMs: 20,
};

function urlOf(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function payload(): Record<string, unknown> {
  return {
    exitCode: 0,
    output: "1 passing",
    report: { browserName: "chromium", suites: [] },
    httpCalls: [],
    console: [],
    screenshots: [],
    traces: [],
  };
}

describe("http runner error paths", () => {
  it("reports submission errors with and without response details", async () => {
    const withDetail = createHttpRunner(
      { url: "http://runner/", token: "tok", pollIntervalMs: 1 },
      (async () => new Response("detail text", { status: 500 })) as unknown as typeof fetch,
    );
    const result = await withDetail.execute(baseRequest);
    expect(result.error).toBe("Runner responded with 500: detail text");

    const noDetail = createHttpRunner(
      { url: "http://runner", token: null, pollIntervalMs: 1 },
      (async () => ({
        ok: false,
        status: 502,
        text: async () => {
          throw new Error("no body");
        },
      })) as unknown as typeof fetch,
    );
    const second = await noDetail.execute(baseRequest);
    expect(second.error).toBe("Runner responded with 502");
  });

  it("cancels a remote run and tolerates cancellation failures", async () => {
    const calls: Array<{ url: string; headers: unknown }> = [];
    const runner = createHttpRunner(
      { url: "http://runner///", token: "secret", pollIntervalMs: 1 },
      (async (input: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: urlOf(input), headers: init?.headers });
        return new Response("", { status: 200 });
      }) as unknown as typeof fetch,
    );
    expect(await runner.cancel!("run/1")).toBe(true);
    expect(calls[0]!.url).toBe("http://runner/run/run%2F1/cancel");
    expect(calls[0]!.headers).toEqual({ "x-runner-token": "secret" });

    const failed = createHttpRunner(
      { url: "http://runner", token: null, pollIntervalMs: 1 },
      (async () => new Response("no", { status: 500 })) as unknown as typeof fetch,
    );
    expect(await failed.cancel!("run_test")).toBe(false);

    const thrown = createHttpRunner(
      { url: "http://runner", token: null, pollIntervalMs: 1 },
      (async () => {
        throw new Error("down");
      }) as unknown as typeof fetch,
    );
    expect(await thrown.cancel!("run_test")).toBe(false);
  });

  it("handles 202 fallbacks, poll failures and terminal statuses", async () => {
    const polledUrls: string[] = [];
    const fallback = createHttpRunner(
      { url: "http://runner", token: null, pollIntervalMs: 1 },
      (async (input: string | URL | Request, init?: RequestInit) => {
        const url = urlOf(input);
        polledUrls.push(url);
        if (init?.method === "POST") {
          return new Response("not-json", { status: 202 });
        }
        if (url.includes("/run/run_test")) {
          return Response.json({ status: "finished", result: payload() });
        }
        return Response.json({ status: "finished", result: payload() });
      }) as unknown as typeof fetch,
    );
    const accepted = await fallback.execute({ ...baseRequest, runId: "run_test" });
    expect(accepted.exitCode).toBe(0);
    expect(polledUrls[1]).toContain("/run/run_test");

    const emptyId = createHttpRunner(
      { url: "http://runner", token: null, pollIntervalMs: 1 },
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (init?.method === "POST") {
          return Response.json({ runId: "" }, { status: 202 });
        }
        expect(urlOf(input)).toContain("/run/req_2");
        return Response.json({ status: "finished", result: payload() });
      }) as unknown as typeof fetch,
    );
    expect((await emptyId.execute({ ...baseRequest, runId: "req_2" })).exitCode).toBe(0);

    const statusError = createHttpRunner(
      { url: "http://runner", token: null, pollIntervalMs: 1 },
      (async (_input: string | URL | Request, init?: RequestInit) => {
        if (init?.method === "POST") {
          return Response.json({ runId: "r" }, { status: 202 });
        }
        return new Response("busy", { status: 503 });
      }) as unknown as typeof fetch,
    );
    expect((await statusError.execute(baseRequest)).error).toBe(
      "Runner responded with 503: busy",
    );

    const statusErrorNoBody = createHttpRunner(
      { url: "http://runner", token: null, pollIntervalMs: 1 },
      (async (_input: string | URL | Request, init?: RequestInit) => {
        if (init?.method === "POST") {
          return Response.json({ runId: "r" }, { status: 202 });
        }
        return {
          ok: false,
          status: 504,
          text: async () => {
            throw new Error("gone");
          },
        } as unknown as Response;
      }) as unknown as typeof fetch,
    );
    expect((await statusErrorNoBody.execute(baseRequest)).error).toBe(
      "Runner responded with 504",
    );

    const noResult = createHttpRunner(
      { url: "http://runner", token: null, pollIntervalMs: 1 },
      (async (_input: string | URL | Request, init?: RequestInit) => {
        if (init?.method === "POST") {
          return Response.json({ runId: "r" }, { status: 202 });
        }
        return Response.json({ status: "finished", result: null });
      }) as unknown as typeof fetch,
    );
    expect((await noResult.execute(baseRequest)).error).toBe(
      "Runner finished without a result",
    );

    const unexpected = createHttpRunner(
      { url: "http://runner", token: null, pollIntervalMs: 1 },
      (async (_input: string | URL | Request, init?: RequestInit) => {
        if (init?.method === "POST") {
          return Response.json({ runId: "r" }, { status: 202 });
        }
        return Response.json({ status: "exploded" });
      }) as unknown as typeof fetch,
    );
    expect((await unexpected.execute(baseRequest)).error).toBe(
      "Runner returned an unexpected status: exploded",
    );
  });

  it("times out a running poll, cancels it and handles unreachable polls", async () => {
    const realNow = Date.now;
    let offset = 0;
    const nowSpy = spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    try {
      let polls = 0;
      const cancelCalls: string[] = [];
      const timedOutRunner = createHttpRunner(
        { url: "http://runner", token: null, pollIntervalMs: 1 },
        (async (input: string | URL | Request, init?: RequestInit) => {
          const url = urlOf(input);
          if (init?.method === "POST" && url.endsWith("/cancel")) {
            cancelCalls.push(url);
            return Response.json({ ok: true });
          }
          if (init?.method === "POST") {
            return Response.json({ runId: "r1" }, { status: 202 });
          }
          polls += 1;
          if (polls === 1) {
            return Response.json({ status: "running" });
          }
          offset = 100_000;
          return Response.json({ status: "running" });
        }) as unknown as typeof fetch,
      );
      const timedOut = await timedOutRunner.execute({ ...baseRequest, timeoutMs: 2000 });
      expect(timedOut.timedOut).toBe(true);
      expect(timedOut.error).toContain("did not finish within 2s");
      expect(cancelCalls).toHaveLength(1);

      let unreachablePolls = 0;
      offset = 0;
      const unreachableCalls: string[] = [];
      const unreachable = createHttpRunner(
        { url: "http://runner", token: null, pollIntervalMs: 1 },
        (async (input: string | URL | Request, init?: RequestInit) => {
          const url = urlOf(input);
          if (init?.method === "POST" && url.endsWith("/cancel")) {
            unreachableCalls.push(url);
            return Response.json({ ok: true });
          }
          if (init?.method === "POST") {
            return Response.json({ runId: "r2" }, { status: 202 });
          }
          unreachablePolls += 1;
          if (unreachablePolls === 1) {
            return Response.json({ status: "running" });
          }
          offset = 100_000;
          throw new Error("socket closed");
        }) as unknown as typeof fetch,
      );
      const lost = await unreachable.execute({ ...baseRequest, timeoutMs: 2000 });
      expect(lost.timedOut).toBe(true);
      expect(lost.error).toBe("Runner unreachable: socket closed");
      expect(unreachableCalls).toHaveLength(1);

      let jsonPolls = 0;
      offset = 0;
      const jsonFailure = createHttpRunner(
        { url: "http://runner", token: null, pollIntervalMs: 1 },
        (async (_input: string | URL | Request, init?: RequestInit) => {
          if (init?.method === "POST") {
            return Response.json({ runId: "r3" }, { status: 202 });
          }
          jsonPolls += 1;
          if (jsonPolls === 1) {
            return Response.json({ status: "running" });
          }
          offset = 100_000;
          return new Response("not-json", { status: 200 });
        }) as unknown as typeof fetch,
      );
      const brokenJson = await jsonFailure.execute({ ...baseRequest, timeoutMs: 2000 });
      expect(brokenJson.timedOut).toBe(true);
      expect(brokenJson.error).toContain("Runner unreachable:");

      offset = 0;
      const outerPlain = createHttpRunner(
        { url: "http://runner", token: null, pollIntervalMs: 1 },
        (async () => {
          const failure = { toString: () => "plain failure" } as unknown as Error;
          throw failure;
        }) as unknown as typeof fetch,
      );
      const unreachableInitial = await outerPlain.execute(baseRequest);
      expect(unreachableInitial.timedOut).toBe(false);
      expect(unreachableInitial.error).toBe("Runner unreachable: plain failure");
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("parses synchronous result payloads with defaults", async () => {
    const runner = createHttpRunner(
      { url: "http://runner", token: null, pollIntervalMs: 1 },
      (async () =>
        Response.json({
          output: "Cannot find module 'missing'",
          report: { suites: [] },
          httpCalls: "bad",
          traces: "bad",
        })) as unknown as typeof fetch,
    );
    const result = await runner.execute(baseRequest);
    expect(result.exitCode).toBeNull();
    expect(result.timedOut).toBe(false);
    expect(result.cancelled).toBe(false);
    expect(result.traces).toEqual([]);
    expect(result.error).toContain("Cannot find module");
  });
});

function makeFakeBinary(): { dir: string; binary: string; plainBinary: string } {
  const dir = mkdtempSync(join(tmpdir(), "nyawit-runner-"));
  mkdirSync(join(dir, "node_modules"), { recursive: true });
  const script = `#!/usr/bin/env bun
const fs = require("node:fs");
const path = require("node:path");
const cwd = process.cwd();
const mode = process.env.FAKE_MODE || "ok";
const marker = process.env.FAKE_MARKER;
if (marker) fs.writeFileSync(marker, "started");
function write(rel, data) {
  const target = path.join(cwd, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, data);
}
if (mode === "hang") {
  console.log("Test timed out");
  setInterval(() => {}, 1000);
} else if (mode === "fail") {
  console.log("Error: boom\\n    at x");
  process.exit(1);
} else if (mode === "timeout") {
  console.log("Test timed out");
  process.exit(1);
} else if (mode === "badjson") {
  write(".qa-run/report.json", "{bad");
  write(".qa-run/http-calls.json", "{bad");
  write(".qa-run/console.json", "{bad");
  write(".qa-run/screenshots.json", "{bad");
  write(".qa-run/screenshots/broken.png", Buffer.from([1, 2]));
  console.log("hello");
} else if (mode === "many") {
  const attachments = [];
  for (let i = 0; i < 25; i += 1) {
    attachments.push({ name: "trace", body: Buffer.from("trace" + i).toString("base64") });
  }
  write(".qa-run/report.json", JSON.stringify({
    browserName: "chromium",
    suites: [{ title: "Root", specs: [{ title: "Tests", tests: [
      { status: "expected", results: [{ status: "passed", attachments }] }
    ]}]}]
  }));
  for (let i = 0; i < 161; i += 1) {
    write(".qa-run/screenshots/qa-" + String(i).padStart(4, "0") + ".png", Buffer.from([i % 255]));
  }
  console.log("many");
} else if (mode === "lockdir") {
  write(".qa-run/report.json", JSON.stringify({ browserName: "chromium", suites: [] }));
  fs.chmodSync(path.dirname(cwd), 0o555);
  console.log("locked");
} else if (mode === "huge") {
  write(".qa-run/screenshots/huge.png", Buffer.alloc(61 * 1024 * 1024));
  write(".qa-run/report.json", JSON.stringify({ browserName: "chromium", suites: [] }));
  console.log("huge");
} else if (mode === "artifacts") {
  const attachments = [
    { name: "shot", contentType: "text/plain", path: "foo.txt" },
    { name: "trace-file", contentType: "application/zip", path: "traces/qa-0001-trace.zip" },
    { name: "trace-missing", contentType: "application/zip", path: "traces/missing.zip" },
    { name: "trace-evil", contentType: "application/zip", path: "../escape.zip" },
    { name: "trace-empty", contentType: "application/zip" },
    { name: "trace-body", contentType: "application/zip", body: "aGVsbG8=" },
    { name: "trace-dupe", contentType: "application/zip", body: "aGVsbG8=" },
  ];
  write(".qa-run/report.json", JSON.stringify({
    browserName: "chromium",
    suites: [{ title: "Root", specs: [{ title: "Tests", tests: [
      { status: "expected", results: [{ status: "passed", duration: 5, startTime: "2026-01-01T00:00:00.000Z", attachments }] }
    ]}]}]
  }));
  write(".qa-run/http-calls.json", JSON.stringify([{ method: "GET", url: "https://x", status: 200, durationMs: 1, titlePath: ["Root", "Tests"] }]));
  write(".qa-run/console.json", JSON.stringify([{ kind: "console", level: "info", text: "hi", titlePath: ["Root", "Tests"] }]));
  write(".qa-run/screenshots.json", JSON.stringify([
    null,
    { index: 1, phase: "step", command: "cmd", titlePath: ["Root", "Tests"], at: "2026-01-01T00:00:00.000Z" },
    { index: 999, phase: "step" },
    { phase: "failure" }
  ]));
  write(".qa-run/screenshots/qa-0001.png", Buffer.from([1, 2, 3]));
  write(".qa-run/screenshots/nested/other (failed).png", Buffer.from([4, 5]));
  write(".qa-run/screenshots/nested/ignore.txt", "x");
  write("traces/qa-0001-trace.zip", Buffer.from("trace"));
  try { fs.symlinkSync("missing-target.png", path.join(cwd, ".qa-run/screenshots/dangling.png")); } catch {}
  console.log("e2e/fake.spec.ts\\n\\"Tests\\"\\n" + process.env.QA_BROWSER + " " + process.env.QA_BASE_URL + " " + process.env.QA_PLAYWRIGHT_MODULE + " " + process.argv.slice(2).join(" "));
} else {
  write(".qa-run/report.json", JSON.stringify({ browserName: "chromium", suites: [] }));
  console.log("ok " + process.env.QA_PLAYWRIGHT_MODULE + " " + process.argv.slice(2).join(" "));
}
`;
  const binary = join(dir, "node_modules", "fake-runner");
  writeFileSync(binary, script);
  chmodSync(binary, 0o755);
  const plainBinary = join(dir, "plain-runner");
  writeFileSync(plainBinary, script);
  chmodSync(plainBinary, 0o755);
  return { dir, binary, plainBinary };
}

describe("process runner", () => {
  it("runs a fake local runner and reads artifacts", async () => {
    const fake = makeFakeBinary();
    const workDir = join(fake.dir, "work");
    try {
      const runner = createProcessRunner({ binary: fake.binary, workDir });
      expect(runner.kind).toBe("local");
      const request: RunnerRequest = {
        ...baseRequest,
        runId: "run_artifacts",
        timeoutMs: 5000,
        env: { FAKE_MODE: "artifacts" },
        baseUrl: "https://example.test",
        browser: null,
        files: [{ path: "e2e/spec.spec.ts", content: "test content" }],
      };
      const result = await runner.execute(request);

      expect(result.exitCode).toBe(0);
      expect(result.cancelled).toBe(false);
      expect(result.timedOut).toBe(false);
      expect(result.error).toBeNull();
      expect(result.output).toContain("e2e/fake.spec.ts");
      expect(result.output).toContain("chromium");
      expect(result.output).toContain("https://example.test");
      expect(result.output).toContain(
        `${fake.dir}/node_modules/@playwright/test`,
      );
      expect(result.report.tests).toHaveLength(1);
      expect(result.report.tests[0]!.requests).toHaveLength(1);
      expect(result.report.tests[0]!.console?.[0]!.text).toBe("hi");
      expect(result.report.screenshots.length).toBeGreaterThanOrEqual(2);
      expect(result.report.screenshots[0]).toMatchObject({
        command: "cmd",
        phase: "step",
      });
      expect(
        result.report.screenshots.some((shot) => shot.phase === "failure"),
      ).toBe(true);
      expect(result.traces).toHaveLength(2);
      expect(result.traces![0]!.fileName).toBe("qa-0001-trace.zip");
      expect(result.traces![1]!.dataBase64).toBe("aGVsbG8=");

      const plain = createProcessRunner({ binary: fake.plainBinary, workDir });
      const plainResult = await plain.execute({
        ...baseRequest,
        runId: "run_plain",
        timeoutMs: 5000,
      });
      expect(plainResult.output).toContain("@playwright/test");

      const override = process.env.QA_PLAYWRIGHT_MODULE;
      process.env.QA_PLAYWRIGHT_MODULE = "custom-playwright";
      try {
        const customResult = await plain.execute({
          ...baseRequest,
          runId: "run_override",
          timeoutMs: 5000,
        });
        expect(customResult.output).toContain("custom-playwright");
      } finally {
        if (override === undefined) {
          delete process.env.QA_PLAYWRIGHT_MODULE;
        } else {
          process.env.QA_PLAYWRIGHT_MODULE = override;
        }
      }
    } finally {
      rmSync(fake.dir, { recursive: true, force: true });
    }
  });

  it("handles invalid json artifacts and failure output", async () => {
    const fake = makeFakeBinary();
    const workDir = join(fake.dir, "work");
    try {
      const runner = createProcessRunner({ binary: fake.binary, workDir });

      const bad = await runner.execute({
        ...baseRequest,
        runId: "run_badjson",
        timeoutMs: 5000,
        env: { FAKE_MODE: "badjson" },
      });
      expect(bad.report.tests).toEqual([]);
      expect(bad.report.screenshots).toHaveLength(1);
      expect(bad.report.screenshots[0]!.phase).toBe("step");

      const failed = await runner.execute({
        ...baseRequest,
        runId: "run_fail",
        timeoutMs: 5000,
        env: { FAKE_MODE: "fail" },
      });
      expect(failed.exitCode).toBe(1);
      expect(failed.error).toBe("Error: boom");
      expect(failed.report.tests).toEqual([]);

      const timedOut = await runner.execute({
        ...baseRequest,
        runId: "run_timeout_output",
        timeoutMs: 5000,
        env: { FAKE_MODE: "timeout" },
      });
      expect(timedOut.exitCode).toBe(1);
      expect(timedOut.timedOut).toBe(true);
      expect(timedOut.error).toBeNull();

      const truncated = await runner.execute({
        ...baseRequest,
        runId: "run_many",
        timeoutMs: 10_000,
        env: { FAKE_MODE: "many" },
      });
      expect(truncated.report.screenshots).toHaveLength(160);
      expect(truncated.traces).toHaveLength(20);

      const huge = await runner.execute({
        ...baseRequest,
        runId: "run_huge",
        timeoutMs: 10_000,
        env: { FAKE_MODE: "huge" },
      });
      expect(huge.report.screenshots).toHaveLength(0);

      const lockedWorkDir = join(fake.dir, "locked-work");
      mkdirSync(lockedWorkDir, { recursive: true });
      const lockRunner = createProcessRunner({
        binary: fake.binary,
        workDir: lockedWorkDir,
      });
      const locked = await lockRunner.execute({
        ...baseRequest,
        runId: "run_locked",
        timeoutMs: 5000,
        env: { FAKE_MODE: "lockdir" },
      });
      expect(locked.exitCode).toBe(0);
      chmodSync(lockedWorkDir, 0o755);
    } finally {
      rmSync(fake.dir, { recursive: true, force: true });
    }
  });

  it("handles cancellation before start, after spawn and while running", async () => {
    const fake = makeFakeBinary();
    const workDir = join(fake.dir, "work");
    try {
      const runner = createProcessRunner({ binary: fake.binary, workDir });

      const beforeStart = runner.execute({
        ...baseRequest,
        runId: "run_before_start",
        timeoutMs: 5000,
      });
      expect(await runner.cancel!("run_before_start")).toBe(true);
      const cancelled = await beforeStart;
      expect(cancelled.cancelled).toBe(true);
      expect(cancelled.error).toBe("The run was cancelled before it started.");
      expect(await runner.cancel!("missing")).toBe(false);

      const marker = join(fake.dir, "started.marker");
      const runningPromise = runner.execute({
        ...baseRequest,
        runId: "run_running",
        timeoutMs: 5000,
        env: { FAKE_MODE: "hang", FAKE_MARKER: marker },
      });
      for (let i = 0; i < 200 && !existsSync(marker); i += 1) {
        await Bun.sleep(3);
      }
      expect(existsSync(marker)).toBe(true);
      expect(await runner.cancel!("run_running")).toBe(true);
      const stopped = await runningPromise;
      expect(stopped.cancelled).toBe(true);
      expect(stopped.error).toBe("The run was stopped before it finished.");

      const originalSpawn = Bun.spawn;
      const spawnAny = originalSpawn as unknown as (
        ...args: unknown[]
      ) => ReturnType<typeof Bun.spawn>;
      let wrapped = false;
      Bun.spawn = ((...args: unknown[]) => {
        const child = spawnAny(...args);
        if (!wrapped) {
          wrapped = true;
          void runner.cancel!("run_after_spawn");
        }
        return child;
      }) as typeof Bun.spawn;
      try {
        const afterSpawn = await runner.execute({
          ...baseRequest,
          runId: "run_after_spawn",
          timeoutMs: 5000,
          env: { FAKE_MODE: "hang" },
        });
        expect(afterSpawn.cancelled).toBe(true);
      } finally {
        Bun.spawn = originalSpawn;
      }
    } finally {
      rmSync(fake.dir, { recursive: true, force: true });
    }
  });

  it("kills timed out processes and killProcessTree fallbacks", async () => {
    const fake = makeFakeBinary();
    const workDir = join(fake.dir, "work");
    try {
      const runner = createProcessRunner({ binary: fake.binary, workDir });
      const started = Date.now();
      const result = await runner.execute({
        ...baseRequest,
        runId: "run_hang",
        timeoutMs: 120,
        env: { FAKE_MODE: "hang" },
      });
      expect(Date.now() - started).toBeLessThan(3000);
      expect(result.cancelled).toBe(false);
      expect(result.timedOut).toBe(true);

      const child = Bun.spawn(["sleep", "5"], {
        stdout: "ignore",
        stderr: "ignore",
      });
      killProcessTree(child);
      await child.exited;

      const fakeChild = {
        pid: 2_147_483_647,
        kill() {
          throw new Error("kill failed");
        },
      } as unknown as ReturnType<typeof Bun.spawn>;
      expect(() => killProcessTree(fakeChild)).not.toThrow();

      const platform = Object.getOwnPropertyDescriptor(process, "platform");
      try {
        Object.defineProperty(process, "platform", {
          value: "win32",
          configurable: true,
        });
        expect(() => killProcessTree(fakeChild)).not.toThrow();
      } finally {
        if (platform) {
          Object.defineProperty(process, "platform", platform);
        }
      }

      const noPid = { pid: 0, kill() {} } as unknown as ReturnType<typeof Bun.spawn>;
      expect(() => killProcessTree(noPid)).not.toThrow();
    } finally {
      rmSync(fake.dir, { recursive: true, force: true });
    }
  });


  it("returns an error when the runner cannot start", async () => {
    const fake = makeFakeBinary();
    const workDir = join(fake.dir, "work");
    const filePath = join(fake.dir, "not-a-directory");
    writeFileSync(filePath, "x");
    try {
      const badDir = createProcessRunner({ binary: fake.binary, workDir: filePath });
      const result = await badDir.execute({
        ...baseRequest,
        runId: "run_bad_dir",
        timeoutMs: 5000,
      });
      expect(result.exitCode).toBeNull();
      expect(result.error).toContain("not-a-directory");

      const runner = createProcessRunner({ binary: fake.binary, workDir });
      const originalSpawn = Bun.spawn;
      Bun.spawn = () => {
        const failure = { toString: () => "spawn failed" } as unknown as Error;
        throw failure;
      };
      try {
        const stringError = await runner.execute({
          ...baseRequest,
          runId: "run_string_error",
          timeoutMs: 5000,
        });
        expect(stringError.error).toBe("Could not start the runner");
      } finally {
        Bun.spawn = originalSpawn;
      }
    } finally {
      rmSync(fake.dir, { recursive: true, force: true });
    }
  });

  it("exposes helpers and the unavailable runner", async () => {
    const result = await UNAVAILABLE_RUNNER.execute(baseRequest);
    expect(UNAVAILABLE_RUNNER.kind).toBe("none");
    expect(result.error).toContain("No runner is configured");
    expect(result.report.tests).toEqual([]);

    expect(toEnvArgument({ A: "1", B: "x,y", "": "skip" })).toBe(
      'A=1,B="x,y"',
    );
    expect(truncateOutput("short")).toBe("short");
    expect(truncateOutput("abcdef", 3)).toContain("def");
  });
});
